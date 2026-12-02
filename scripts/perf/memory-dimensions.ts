/**
 * Contrôle mémoire isolé de clean : identités, dates, puis les deux variables.
 *
 * node scripts/perf/memory-dimensions.ts --json /tmp/memory-dimensions.json
 * Options : --reference <CLI>, --compact <CLI>, --dir <parent privé>, --keep,
 * --lines 100000, --repeat 3, --seed 20261201, --distinct 20000, --warmup-lines 1000.
 * Aucun build ni téléchargement. Les textes synthétiques restent dans un dossier privé
 * supprimé par défaut ; seuls compteurs, empreintes, durées et métadonnées sortent du dossier.
 */
import process from "node:process";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { cpus, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LogGen, type LogVariation } from "./synthetic-logs.ts";
import { statistics } from "./summarize-night.ts";
import type { TypeCardinality } from "./cardinality.ts";

const VARIATIONS: readonly LogVariation[] = ["identities", "dates", "both"];
const COMMANDS = ["wash", "clean"] as const;
const MARK = "LESSIVE_BENCH_RSS_KIB=";
const rssHookUrl =
  "data:text/javascript," +
  encodeURIComponent(
    `process.on("exit", () => process.stderr.write("${MARK}" + process.resourceUsage().maxRSS + "\\n"));`,
  );
interface Options {
  reference: string;
  compact: string;
  json: string;
  dir?: string;
  keep: boolean;
  lines: number;
  repeat: number;
  warmupLines: number;
  seed: number;
  distinct: number;
}
interface Corpus {
  variation: LogVariation;
  phase: "measurement" | "warmup";
  lines: number;
  bytes: number;
  sha256: string;
}
interface Counts {
  processId: number;
  exact: boolean;
  sampled: boolean;
  lines: number;
  inputSha256: string;
  byType: Record<string, TypeCardinality>;
}
interface Run {
  sequence: number;
  variation: LogVariation;
  variant: "reference" | "compact";
  command: "wash" | "clean";
  phase: "measurement" | "warmup";
  round: number;
  processId: number;
  seconds: number;
  maxRssKiB: number | null;
  exitCode: number | null;
  signal: string | null;
  status: number;
  inputSha256: string;
  outBytes: number | null;
  outSha256: string | null;
  outputHashSeconds: number;
}

export function parseMemoryOptions(argv: readonly string[]): Options {
  const values = new Map<string, string>();
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    const option = argv[i]!;
    if (option === "--keep") {
      keep = true;
      continue;
    }
    if (
      ![
        "--reference",
        "--compact",
        "--json",
        "--dir",
        "--lines",
        "--repeat",
        "--warmup-lines",
        "--seed",
        "--distinct",
      ].includes(option)
    )
      throw new Error("Option inconnue.");
    const value = argv[++i];
    if (value === undefined) throw new Error("Valeur d'option manquante.");
    values.set(option, value);
  }
  const number = (option: string, fallback: number, min: number, max: number) => {
    const value = Number(values.get(option) ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max)
      throw new Error("Paramètre numérique invalide.");
    return value;
  };
  if (!values.has("--json")) throw new Error("--json est obligatoire.");
  return {
    reference: resolve(
      values.get("--reference") ?? "/tmp/lessive-perf-nuit-ref/dist-cli/src/cli/main.js",
    ),
    compact: resolve(
      values.get("--compact") ?? "/tmp/lessive-perf-nuit-b/dist-cli/src/cli/main.js",
    ),
    json: resolve(values.get("--json")!),
    ...(values.has("--dir") ? { dir: resolve(values.get("--dir")!) } : {}),
    keep,
    lines: number("--lines", 100000, 1, 5000000),
    repeat: number("--repeat", 3, 1, 50),
    warmupLines: number("--warmup-lines", 1000, 0, 100000),
    seed: number("--seed", 20261201, 0, 2 ** 31),
    distinct: number("--distinct", 20000, 1, 5000000),
  };
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
function gitMetadata(directory: string) {
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", directory, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return { sha: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain").length > 0 };
  } catch {
    return { sha: null, dirty: null };
  }
}
async function productMetadata(binary: string) {
  const path = await realpath(binary);
  const root =
    basename(dirname(path)) === "cli" && basename(dirname(dirname(path))) === "src"
      ? dirname(dirname(dirname(path)))
      : dirname(path);
  const files: string[] = [];
  async function walk(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const child = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Lien symbolique inattendu dans le build.");
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) files.push(child);
    }
  }
  await walk(root);
  const graph = createHash("sha256");
  for (const file of files.sort())
    graph.update(`${relative(root, file)}\0${await hashFile(file)}\n`);
  return {
    binary: path,
    root,
    git: gitMetadata(root),
    entrySha256: await hashFile(path),
    graphSha256: graph.digest("hex"),
    fileCount: files.length,
  };
}

async function generate(
  path: string,
  variation: LogVariation,
  lines: number,
  opt: Options,
): Promise<Corpus> {
  const generator = new LogGen(opt.seed, 1, opt.distinct, false, variation);
  const file = await open(path, "wx", 0o600);
  let batch = "";
  try {
    for (let i = 0; i < lines; i++) {
      batch += generator.next() + "\n";
      if (batch.length >= 1 << 20) {
        await file.writeFile(batch);
        batch = "";
      }
    }
    if (batch) await file.writeFile(batch);
  } finally {
    await file.close();
  }
  return {
    variation,
    phase: "measurement",
    lines,
    bytes: (await stat(path)).size,
    sha256: await hashFile(path),
  };
}

async function runCli(binary: string, command: string, input: string, output: string) {
  const started = performance.now();
  const child = spawn(
    process.execPath,
    ["--import", rssHookUrl, binary, command, input, "-o", output],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-65536);
  });
  const termination = await new Promise<{ exitCode: number | null; signal: string | null }>(
    (done, reject) => {
      child.on("error", () => reject(new Error("Impossible de démarrer le CLI.")));
      child.on("close", (exitCode, signal) => done({ exitCode, signal }));
    },
  );
  const seconds = (performance.now() - started) / 1000;
  const rss = new RegExp(`${MARK}(\\d+)`, "u").exec(diagnostics);
  const hashStarted = performance.now();
  const outBytes = await stat(output).then(
    (info) => info.size,
    () => null,
  );
  const outSha256 = outBytes === null ? null : await hashFile(output);
  const outputHashSeconds = (performance.now() - hashStarted) / 1000;
  await rm(output, { force: true });
  return {
    processId: child.pid!,
    seconds,
    maxRssKiB: rss ? Number(rss[1]) : null,
    ...termination,
    status: termination.exitCode ?? 1,
    outBytes,
    outSha256,
    outputHashSeconds,
  };
}

async function count(corpus: Corpus, opt: Options) {
  const started = performance.now();
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./count-logs.ts", import.meta.url)),
      JSON.stringify({
        seed: opt.seed,
        ratio: 1,
        distinct: opt.distinct,
        lines: corpus.lines,
        variation: corpus.variation,
      }),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  child.stderr.resume();
  const status = await new Promise<number>((done, reject) => {
    child.on("error", () => reject(new Error("Impossible de démarrer le comptage.")));
    child.on("close", (code) => done(code ?? 1));
  });
  if (status !== 0) throw new Error("Échec du comptage séparé.");
  const result = JSON.parse(output) as Counts;
  if (
    !result.exact ||
    result.sampled ||
    result.lines !== corpus.lines ||
    result.inputSha256 !== corpus.sha256
  )
    throw new Error("Le comptage ne correspond pas au corpus mesuré.");
  return {
    ...result,
    variation: corpus.variation,
    seconds: (performance.now() - started) / 1000,
    status,
  };
}

export async function memoryDimensions(opt: Options) {
  const startedAt = new Date().toISOString();
  const products = {
    reference: await productMetadata(opt.reference),
    compact: await productMetadata(opt.compact),
  };
  if (opt.dir) {
    await mkdir(opt.dir, { recursive: true, mode: 0o700 });
    const info = await lstat(opt.dir);
    if (
      !info.isDirectory() ||
      (process.getuid && info.uid !== process.getuid()) ||
      (platform() !== "win32" && (info.mode & 0o022) !== 0)
    )
      throw new Error("Le parent doit être un dossier privé appartenant à l'utilisateur.");
  }
  const directory = await mkdtemp(join(opt.dir ?? tmpdir(), "lessive-memory-dimensions-"));
  await writeFile(join(directory, ".gitignore"), "*\n", { mode: 0o600 });
  const rawRuns: Run[] = [];
  const corpora: Corpus[] = [];
  const cardinalities: Awaited<ReturnType<typeof count>>[] = [];
  let completed = false;
  const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
  const metadata = {
    startedAt,
    source: gitMetadata(sourceRoot),
    node: process.version,
    platform: platform(),
    release: release(),
    cpu: cpus()[0]?.model,
    cpuCount: cpus().length,
    totalMemoryBytes: totalmem(),
    initialLoad: loadavg(),
    graphAlgorithm: "SHA-256(relative path + NUL + file SHA-256 + LF), lexical order",
    products,
    parameters: {
      lines: opt.lines,
      repeat: opt.repeat,
      warmupLines: Math.min(opt.lines, opt.warmupLines),
      seed: opt.seed,
      distinct: opt.distinct,
      ratio: 1,
      variations: VARIATIONS,
      commands: COMMANDS,
    },
  };
  const snapshot = async (error: boolean, cleaned: boolean) => {
    const summaries = VARIATIONS.flatMap((variation) =>
      ["reference", "compact"].flatMap((variant) =>
        COMMANDS.flatMap((command) => {
          const runs = rawRuns.filter(
            (run) =>
              run.variation === variation &&
              run.variant === variant &&
              run.command === command &&
              run.phase === "measurement",
          );
          if (!runs.length) return [];
          return [
            {
              variation,
              variant,
              command,
              repetitions: runs.length,
              seconds: statistics(runs.map((run) => run.seconds)),
              maxRssKiB: runs.every((run) => run.maxRssKiB !== null)
                ? statistics(runs.map((run) => run.maxRssKiB!))
                : null,
              statuses: runs.map((run) => run.status),
            },
          ];
        }),
      ),
    );
    const parity = VARIATIONS.flatMap((variation) =>
      COMMANDS.map((command) => {
        const runs = rawRuns.filter(
          (run) =>
            run.variation === variation && run.command === command && run.phase === "measurement",
        );
        const hashes = new Set(runs.map((run) => run.outSha256));
        return {
          variation,
          command,
          runs: runs.length,
          variants: new Set(runs.map((run) => run.variant)).size,
          hashes: [...hashes],
          identical: runs.length > 0 && !hashes.has(null) && hashes.size === 1,
        };
      }),
    );
    const memoryRatios = cardinalities.flatMap((counts) =>
      ["reference", "compact"].map((variant) => {
        const select = (command: string) =>
          summaries.find(
            (summary) =>
              summary.variation === counts.variation &&
              summary.variant === variant &&
              summary.command === command,
          )?.maxRssKiB?.median;
        const wash = select("wash");
        const clean = select("clean");
        const sessionEntries = Object.values(counts.byType).reduce(
          (sum, value) => sum + value.sessionEntries,
          0,
        );
        const delta = wash === undefined || clean === undefined ? null : (clean - wash) * 1024;
        return {
          variation: counts.variation,
          variant,
          sessionEntries,
          medianRssDeltaBytes: delta,
          descriptiveRssDeltaBytesPerEntry:
            delta === null || sessionEntries === 0 ? null : delta / sessionEntries,
        };
      }),
    );
    const valid =
      completed &&
      !error &&
      rawRuns.every(
        (run) => run.status === 0 && run.maxRssKiB !== null && run.outSha256 !== null,
      ) &&
      parity.every((item) => item.identical && item.variants === 2) &&
      summaries.every((item) => item.repetitions === opt.repeat) &&
      cardinalities.length === VARIATIONS.length;
    const report = {
      formatVersion: 1,
      ...metadata,
      endedAt: new Date().toISOString(),
      finalLoad: loadavg(),
      completed,
      valid,
      error,
      units: { seconds: "s", maxRssKiB: "KiB", bytes: "byte", cardinalities: "count" },
      protocol: {
        timing:
          "Fresh CLI child process; startup included; output hashing, generation, metadata and counting excluded",
        order:
          "Alternating AB, BA, AB per variation (continued if repeat > 3); wash then clean; then separate exact counting; A reference, B compact",
        counting:
          "Separate child regenerates corpus; SHA-256 checked against actual input file; source core rules; no counters in measured CLI",
        warmup: "Separate shorter corpus, first lines of same generator; excluded from summaries",
        parity:
          "All measured output file SHA-256 values equal per variation and command, across variants and repetitions",
        memoryRatio:
          "Descriptive difference of independent median peak RSS values divided by actual clean session entries; not an allocation measurement",
        confidentiality:
          "Synthetic input/output files only in unique private directory; no original values, diagnostics or session mappings in report",
      },
      corpora,
      rawRuns,
      summaries,
      parity,
      cardinalities,
      memoryRatios,
      generatedDataRemoved: cleaned,
      ...(opt.keep ? { keptDirectory: directory } : {}),
    };
    await writeFile(opt.json, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    return report;
  };
  let finalReport: Awaited<ReturnType<typeof snapshot>>;
  try {
    for (const variation of VARIATIONS) {
      const input = join(directory, `${variation}.log`);
      const corpus = await generate(input, variation, opt.lines, opt);
      corpora.push(corpus);
      const execute = async (
        variant: "reference" | "compact",
        command: (typeof COMMANDS)[number],
        round: number,
        phase: Run["phase"],
        path: string,
        hash: string,
      ) => {
        process.stdout.write(`${variation} ${phase} ${variant} ${command} ${round}\n`);
        const run = await runCli(
          products[variant].binary,
          command,
          path,
          join(directory, "output.log"),
        );
        rawRuns.push({
          ...run,
          sequence: rawRuns.length + 1,
          variation,
          variant,
          command,
          round,
          phase,
          inputSha256: hash,
        });
        await snapshot(false, false);
        if (run.status !== 0 || run.maxRssKiB === null || run.outSha256 === null)
          throw new Error("Mesure CLI incomplète ou en échec.");
      };
      if (opt.warmupLines > 0) {
        const warmupInput = join(directory, `${variation}-warmup.log`);
        const warmup = await generate(
          warmupInput,
          variation,
          Math.min(opt.lines, opt.warmupLines),
          opt,
        );
        warmup.phase = "warmup";
        corpora.push(warmup);
        for (const variant of ["reference", "compact"] as const)
          for (const command of COMMANDS)
            await execute(variant, command, -1, "warmup", warmupInput, warmup.sha256);
        await rm(warmupInput);
      }
      for (let round = 0; round < opt.repeat; round++)
        for (const variant of (round % 2 ? ["compact", "reference"] : ["reference", "compact"]) as (
          "reference" | "compact"
        )[])
          for (const command of COMMANDS)
            await execute(variant, command, round, "measurement", input, corpus.sha256);
      if ((await hashFile(input)) !== corpus.sha256)
        throw new Error("Le fichier d’entrée a changé pendant les mesures.");
      process.stdout.write(`${variation} comptage exact séparé\n`);
      cardinalities.push(await count(corpus, opt));
      await snapshot(false, false);
      if (!opt.keep) await rm(input);
    }
    completed = true;
    await snapshot(false, false);
  } catch (error) {
    await snapshot(true, false);
    throw error;
  } finally {
    if (!opt.keep) await rm(directory, { recursive: true, force: true });
    finalReport = await snapshot(!completed, !opt.keep);
  }
  return finalReport;
}

if (import.meta.main)
  Promise.resolve()
    .then(() => memoryDimensions(parseMemoryOptions(process.argv.slice(2))))
    .then((report) => {
      if (!report.valid) process.exitCode = 1;
    })
    .catch(() => {
      process.stderr.write("Échec du contrôle mémoire ; consulter les agrégats disponibles.\n");
      process.exitCode = 1;
    });
