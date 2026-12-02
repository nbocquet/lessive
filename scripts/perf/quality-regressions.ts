/**
 * Sérialise le banc CLI figé pour les courriels et lignes longues, sans toucher au produit.
 *
 * node scripts/perf/quality-regressions.ts --benchmark /checkout/banc/scripts/perf/bench-cli.ts \
 *   --variants reference=/checkout/ref/dist-cli/src/cli/main.js,prefiltres=/checkout/pref/dist-cli/src/cli/main.js,normalisation=/checkout/norm/dist-cli/src/cli/main.js,combinaison=/checkout/combi/dist-cli/src/cli/main.js \
 *   --out /dossier/prive
 *
 * Trois tours, ordre direct/inverse/direct. Les mesures moteur internes au banc sont ignorées :
 * seul le binaire CLI externe change. Aucun texte traité ni clé de session n'est conservé ici.
 */
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface RawRun {
  sequence: number;
  caseId: string;
  arguments: string[];
  phase: string;
  seconds: number;
  maxRssKiB: number;
  outBytes: number;
  status: number;
  exitCode: number | null;
  signal: string | null;
}
export interface QualityReport {
  formatVersion: number;
  seed: number;
  product?: { binarySha256: string };
  rawRuns: RawRun[];
  engineMeasurements?: unknown[];
  parameters: {
    scenarios: string[];
    threadsPerLanguage: number;
    repeat: number;
    warmup: number;
    commands: string[];
    cardinality: string;
    ner: boolean;
    ratio: number;
    distinct: number;
    binary?: string;
  };
  sections: { id: string; rows: (string | number)[][] }[];
}
export interface CliSample {
  key: string;
  kind: "thread" | "longline";
  command: "wash" | "clean";
  language?: "fr" | "en";
  inputId: string;
  seconds: number;
  maxRssKiB: number;
  outBytes: number;
}
export interface Batch {
  key: string;
  kind: "threads-batch" | "longline";
  command: "wash" | "clean";
  language?: "fr" | "en";
  inputIds: string[];
  seconds: number;
  maxRssKiB: number;
  outBytes: number;
}
function reject(message: string): never {
  throw new Error(`Rapport CLI incompatible : ${message}.`);
}
/** Garde de structure explicite : ne pas confondre des cas ni des données différentes. */
export function decodeQualityReport(report: QualityReport, threadsPerLanguage = 10) {
  const p = report.parameters;
  if (
    report.formatVersion !== 2 ||
    report.seed !== 20261201 ||
    p.ratio !== 0.5 ||
    p.distinct !== 20000 ||
    p.threadsPerLanguage !== threadsPerLanguage ||
    p.repeat !== 1 ||
    p.warmup !== 0 ||
    p.cardinality !== "skip" ||
    p.ner ||
    JSON.stringify(p.commands) !== JSON.stringify(["wash", "clean"]) ||
    JSON.stringify(p.scenarios) !== JSON.stringify(["threads", "longlines"])
  )
    reject("paramètres inattendus");
  if (report.rawRuns.length !== threadsPerLanguage * 4 + 3) reject("nombre de processus inattendu");
  const samples: CliSample[] = [];
  const seen = new Set<string>();
  const longRows = report.sections.find((s) => s.id === "longlines")?.rows;
  const longLabels = ["dense, wash", "dense, clean", "remplissage sans entité, wash"];
  if (!longRows || longRows.length !== 3 || longRows.some((r, i) => r[0] !== longLabels[i])) {
    reject("ordre ou libellés des lignes longues modifiés");
  }
  let longIndex = 0;
  for (const [index, run] of report.rawRuns.entries()) {
    if (
      run.sequence !== index + 1 ||
      run.phase !== "measurement" ||
      run.status !== 0 ||
      run.exitCode !== 0 ||
      run.signal !== null ||
      !Number.isFinite(run.seconds) ||
      run.seconds <= 0 ||
      !Number.isFinite(run.maxRssKiB) ||
      run.maxRssKiB <= 0 ||
      !Number.isInteger(run.outBytes) ||
      run.outBytes < 0
    )
      reject("processus échoué, incomplet ou non mesuré");
    const [command, input] = run.arguments;
    if ((command !== "wash" && command !== "clean") || !input || run.arguments.length !== 2) {
      reject("arguments CLI inattendus");
    }
    const metrics = { seconds: run.seconds, maxRssKiB: run.maxRssKiB, outBytes: run.outBytes };
    let sample: CliSample;
    if (run.caseId === "threads") {
      if (longIndex !== 0) reject("fil après les lignes longues");
      const match = /^fil-(fr|en)-(\d{3})\.txt$/.exec(basename(input));
      if (!match) reject("identifiant de fil absent");
      const language = match[1] as "fr" | "en";
      const thread = Number(match[2]);
      if (thread >= threadsPerLanguage * 2 || language !== (thread % 2 === 0 ? "fr" : "en")) {
        reject("identifiant ou langue de fil incohérents");
      }
      const inputId = basename(input);
      sample = {
        key: `threads:${command}:${inputId}`,
        kind: "thread",
        command,
        language,
        inputId,
        ...metrics,
      };
    } else if (run.caseId === "longlines") {
      if (samples.filter((s) => s.kind === "thread").length !== threadsPerLanguage * 4) {
        reject("fils manquants avant les lignes longues");
      }
      const expectedCommand = ["wash", "clean", "wash"][longIndex];
      if (command !== expectedCommand || basename(input) !== "longue.txt")
        reject("ordre des lignes longues invalide");
      const inputId = ["dense-wash", "dense-clean", "plain-wash"][longIndex++];
      if (!inputId) reject("ligne longue supplémentaire");
      sample = { key: `longlines:${inputId}`, kind: "longline", command, inputId, ...metrics };
    } else reject("scénario CLI inattendu");
    if (seen.has(sample.key)) reject("cas dupliqué");
    seen.add(sample.key);
    samples.push(sample);
  }
  if (longIndex !== 3) reject("ligne longue manquante");
  const batches: Batch[] = [];
  for (const command of ["wash", "clean"] as const) {
    for (const language of ["fr", "en"] as const) {
      const group = samples.filter(
        (s) => s.kind === "thread" && s.command === command && s.language === language,
      );
      if (group.length !== threadsPerLanguage) reject("batch de fils incomplet");
      const expectedIds = Array.from(
        { length: threadsPerLanguage },
        (_, i) =>
          `fil-${language}-${String(i * 2 + (language === "en" ? 1 : 0)).padStart(3, "0")}.txt`,
      );
      if (JSON.stringify(group.map((s) => s.inputId).sort()) !== JSON.stringify(expectedIds))
        reject("fils distincts incorrects");
      batches.push({
        key: `threads:${command}:${language}`,
        kind: "threads-batch",
        command,
        language,
        inputIds: expectedIds,
        seconds: group.reduce((sum, s) => sum + s.seconds, 0),
        maxRssKiB: Math.max(...group.map((s) => s.maxRssKiB)),
        outBytes: group.reduce((sum, s) => sum + s.outBytes, 0),
      });
    }
    const allThreads = samples.filter((s) => s.kind === "thread" && s.command === command);
    batches.push({
      key: `threads:${command}:all`,
      kind: "threads-batch",
      command,
      inputIds: allThreads.map((s) => s.inputId).sort(),
      seconds: allThreads.reduce((sum, s) => sum + s.seconds, 0),
      maxRssKiB: Math.max(...allThreads.map((s) => s.maxRssKiB)),
      outBytes: allThreads.reduce((sum, s) => sum + s.outBytes, 0),
    });
  }
  for (const sample of samples.filter((s) => s.kind === "longline")) {
    batches.push({
      key: sample.key,
      kind: "longline",
      command: sample.command,
      inputIds: [sample.inputId],
      seconds: sample.seconds,
      maxRssKiB: sample.maxRssKiB,
      outBytes: sample.outBytes,
    });
  }
  return { samples, batches, ignoredEngineMeasurements: report.engineMeasurements?.length ?? 0 };
}
export function describeValues(values: readonly number[]) {
  if (!values.length || values.some((n) => !Number.isFinite(n)))
    throw new Error("Série numérique invalide.");
  const median = (input: readonly number[]) => {
    const sorted = [...input].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  };
  const mid = median(values);
  return {
    n: values.length,
    values: [...values],
    median: mid,
    min: Math.min(...values),
    max: Math.max(...values),
    mad: median(values.map((v) => Math.abs(v - mid))),
  };
}
interface Collected {
  label: string;
  round: number;
  samples: CliSample[];
  batches: Batch[];
}
/** Chaque observation est un batch identique d'un tour, jamais un autre fil du même tour. */
export function summarizeQuality(
  collected: readonly Collected[],
  labels: readonly string[],
  rounds = 3,
) {
  const expectedKeys = collected[0]?.batches.map((b) => b.key);
  if (!expectedKeys || labels.length < 2 || new Set(labels).size !== labels.length)
    reject("campagne vide");
  const summaries = labels.flatMap((label) =>
    expectedKeys.map((key) => {
      const selected = collected.filter((r) => r.label === label).sort((a, b) => a.round - b.round);
      if (selected.length !== rounds || selected.some((r, i) => r.round !== i + 1))
        reject("tours manquants ou dupliqués");
      const groups = selected.map((r) => r.batches.find((b) => b.key === key));
      if (
        groups.some((g) => !g) ||
        selected.some(
          (r) => JSON.stringify(r.batches.map((b) => b.key)) !== JSON.stringify(expectedKeys),
        )
      )
        reject("cas différents entre tours");
      const values = groups as Batch[];
      if (values.some((g) => JSON.stringify(g.inputIds) !== JSON.stringify(values[0]!.inputIds)))
        reject("données différentes entre tours");
      if (new Set(values.map((g) => g.outBytes)).size !== 1) reject("taille de sortie instable");
      return {
        label,
        key,
        kind: values[0]!.kind,
        inputIds: values[0]!.inputIds,
        seconds: describeValues(values.map((g) => g.seconds)),
        maxRssKiB: describeValues(values.map((g) => g.maxRssKiB)),
        outBytes: values[0]!.outBytes,
      };
    }),
  );
  const comparisons = summaries
    .filter((s) => s.label !== labels[0])
    .map((candidate) => {
      const reference = summaries.find((s) => s.label === labels[0] && s.key === candidate.key)!;
      if (candidate.outBytes !== reference.outBytes)
        reject("taille de sortie différente entre variantes");
      return {
        label: candidate.label,
        reference: labels[0]!,
        key: candidate.key,
        timeChangePercent: (candidate.seconds.median / reference.seconds.median - 1) * 100,
        referenceMedianSeconds: reference.seconds.median,
        candidateMedianSeconds: candidate.seconds.median,
      };
    });
  const threadKeys = collected[0]!.samples.filter((s) => s.kind === "thread").map((s) => s.key);
  const perThread = labels.flatMap((label) =>
    threadKeys.map((key) => {
      const values = collected
        .filter((r) => r.label === label)
        .sort((a, b) => a.round - b.round)
        .map((r) => r.samples.find((s) => s.key === key));
      if (values.length !== rounds || values.some((s) => !s))
        reject("répétition d'un fil manquante");
      return { label, key, seconds: describeValues(values.map((s) => s!.seconds)) };
    }),
  );
  return { summaries, comparisons, perThread };
}
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
async function fingerprint(path: string) {
  const bytes = await readFile(path);
  return { path, bytes: bytes.length, sha256: hash(bytes) };
}
async function inventory(root: string): Promise<{ path: string; bytes: number; sha256: string }[]> {
  const entries: { path: string; bytes: number; sha256: string }[] = [];
  const visit = async (directory: string) => {
    for (const name of (await readdir(directory)).sort()) {
      const path = join(directory, name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error("Lien symbolique dans le build à mesurer.");
      if (info.isDirectory()) await visit(path);
      else if (info.isFile())
        entries.push({ ...(await fingerprint(path)), path: relative(root, path) });
    }
  };
  await visit(root);
  return entries;
}
function git(root: string) {
  try {
    const call = (...args: string[]) =>
      execFileSync("git", ["-C", root, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return { sha: call("rev-parse", "HEAD"), dirty: call("status", "--porcelain").length > 0 };
  } catch {
    return { sha: null, dirty: null };
  }
}
export async function runQuality(argv: readonly string[]) {
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]!;
    const value = argv[i + 1];
    if (!["--benchmark", "--variants", "--out"].includes(key) || !value || options.has(key))
      throw new Error("Options invalides (--benchmark, --variants, --out requis).");
    options.set(key, value);
  }
  if (options.size !== 3) throw new Error("Options incomplètes.");
  const benchmark = resolve(options.get("--benchmark")!);
  const specs = options
    .get("--variants")!
    .split(",")
    .map((value) => {
      const at = value.indexOf("=");
      if (at < 1 || at === value.length - 1) throw new Error("Variantes invalides.");
      return { label: value.slice(0, at), binary: resolve(value.slice(at + 1)) };
    });
  if (
    specs.length !== 4 ||
    new Set(specs.map((s) => s.label)).size !== 4 ||
    specs.some((s) => !/^[a-z0-9_-]+$/i.test(s.label))
  )
    throw new Error("Quatre variantes distinctes nommées sont requises, référence en premier.");
  const parent = resolve(options.get("--out")!);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const info = await lstat(parent);
  if (
    !info.isDirectory() ||
    (process.getuid && info.uid !== process.getuid()) ||
    (info.mode & 0o022) !== 0
  )
    throw new Error("Dossier parent non privé ou non possédé.");
  const directory = await mkdtemp(join(parent, "lessive-quality-"));
  const dataParent = join(directory, "data");
  await mkdir(dataParent, { mode: 0o700 });
  const cwd = resolve(dirname(benchmark), "../..");
  const sourcePaths = [benchmark, join(dirname(benchmark), "synthetic-logs.ts")];
  const sourceManifest = await Promise.all(sourcePaths.map(fingerprint));
  const products = [];
  for (const spec of specs) {
    if (!spec.binary.endsWith("/dist-cli/src/cli/main.js"))
      throw new Error("Le chemin doit viser dist-cli/src/cli/main.js.");
    const buildRoot = resolve(dirname(spec.binary), "../..");
    const files = await inventory(buildRoot);
    products.push({
      ...spec,
      git: git(dirname(buildRoot)),
      files,
      graphSha256: hash(JSON.stringify(files)),
    });
  }
  const startedAt = new Date().toISOString();
  const helperSource = await fingerprint(fileURLToPath(import.meta.url));
  const artifacts: Awaited<ReturnType<typeof fingerprint>>[] = [];
  const invocations: {
    label: string;
    round: number;
    position: number;
    executable: string;
    arguments: string[];
    cwd: string;
    start: string;
    end: string;
    exitCode: number | null;
    signal: string | null;
    ignoredEngineMeasurements?: number;
  }[] = [];
  const collected: Collected[] = [];
  for (let round = 1; round <= 3; round++) {
    const order = round % 2 === 1 ? products : [...products].reverse();
    for (const [position, product] of order.entries()) {
      const prefix = join(directory, `${round}-${position + 1}-${product.label}`);
      const jsonPath = `${prefix}.json`;
      const stdoutPath = `${prefix}.stdout.log`;
      const stderrPath = `${prefix}.stderr.log`;
      const args = [
        benchmark,
        "--scenarios",
        "threads,longlines",
        "--threads",
        "10",
        "--commands",
        "wash,clean",
        "--repeat",
        "1",
        "--warmup",
        "0",
        "--cardinality",
        "skip",
        "--seed",
        "20261201",
        "--binary",
        product.binary,
        "--dir",
        dataParent,
        "--json",
        jsonPath,
      ];
      process.stderr.write(`Qualité CLI : tour ${round}/3, ${product.label}.\n`);
      const stdout = await open(stdoutPath, "wx", 0o600);
      const stderr = await open(stderrPath, "wx", 0o600);
      const start = new Date().toISOString();
      let termination: { exitCode: number | null; signal: string | null };
      try {
        const child = spawn(process.execPath, args, {
          cwd,
          stdio: ["ignore", stdout.fd, stderr.fd],
        });
        termination = await new Promise<{ exitCode: number | null; signal: string | null }>(
          (res, rej) => {
            child.on("error", () => rej(new Error("Impossible de lancer le banc figé.")));
            child.on("close", (exitCode, signal) => res({ exitCode, signal }));
          },
        );
      } finally {
        await stdout.close();
        await stderr.close();
      }
      const end = new Date().toISOString();
      invocations.push({
        label: product.label,
        round,
        position: position + 1,
        executable: process.execPath,
        arguments: args,
        cwd,
        start,
        end,
        ...termination,
      });
      await writeFile(
        join(directory, "progress.json"),
        JSON.stringify({ startedAt, invocations }, null, 2) + "\n",
        { mode: 0o600 },
      );
      if (termination.exitCode !== 0 || termination.signal !== null)
        throw new Error("Le banc figé a échoué ; détails privés dans le dossier de campagne.");
      const report = JSON.parse(await readFile(jsonPath, "utf8")) as QualityReport;
      const decoded = decodeQualityReport(report);
      const binaryHash = product.files.find((f) => f.path === "src/cli/main.js")?.sha256;
      if (
        report.parameters.binary !== product.binary ||
        report.product?.binarySha256 !== binaryHash
      )
        throw new Error("Le banc ne confirme pas le binaire CLI demandé.");
      collected.push({
        label: product.label,
        round,
        samples: decoded.samples,
        batches: decoded.batches,
      });
      invocations[invocations.length - 1] = {
        ...invocations[invocations.length - 1]!,
        ignoredEngineMeasurements: decoded.ignoredEngineMeasurements,
      };
      artifacts.push(...(await Promise.all([jsonPath, stdoutPath, stderrPath].map(fingerprint))));
    }
  }
  if (
    JSON.stringify(helperSource) !==
    JSON.stringify(await fingerprint(fileURLToPath(import.meta.url)))
  )
    throw new Error("Helper modifié pendant la campagne.");
  const finalSources = await Promise.all(sourcePaths.map(fingerprint));
  if (JSON.stringify(sourceManifest) !== JSON.stringify(finalSources))
    throw new Error("Sources du banc modifiées pendant la campagne.");
  for (const product of products) {
    const current = await inventory(resolve(dirname(product.binary), "../.."));
    if (JSON.stringify(current) !== JSON.stringify(product.files))
      throw new Error("Build candidat modifié pendant la campagne.");
  }
  const analysis = summarizeQuality(
    collected,
    products.map((p) => p.label),
  );
  const result = {
    formatVersion: 1,
    startedAt,
    finishedAt: new Date().toISOString(),
    node: process.version,
    helperSource,
    benchmark: { path: benchmark, git: git(cwd), sourceManifest },
    products,
    protocol: {
      scope: "CLI-only",
      rounds: 3,
      order: "direct/inverse/direct",
      seed: 20261201,
      commands: ["wash", "clean"],
      threadsPerLanguage: 10,
      cliRepeatWithinInvocation: 1,
      cliWarmup: 0,
      engineMeasurementsIgnored: true,
      inferenceUnit:
        "batch des mêmes 20 fils par commande et sous-batchs de 10 par langue, ou même cas de ligne longue ; trois observations issues de trois tours",
      outputParity:
        "Les tailles sont contrôlées ; leur égalité ne prouve pas l'égalité octet pour octet.",
      inputSha256: null,
      inputSha256UnavailableReason:
        "Le banc figé ne publie pas d'empreinte pour threads/longlines et supprime les entrées ; aucune empreinte de données n'est inventée. Source figée, paramètres et identifiants de fils contrôlés.",
      units: {
        seconds: "s",
        maxRssKiB: "KiB",
        outBytes: "byte",
        timeChangePercent: "% (positif = ralentissement)",
      },
    },
    invocations,
    collected,
    ...analysis,
    artifacts,
  };
  const resultPath = join(directory, "resultats.json");
  await writeFile(resultPath, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const manifestPath = join(directory, "manifest.json");
  await writeFile(
    manifestPath,
    JSON.stringify(
      {
        result: await fingerprint(resultPath),
        artifacts,
        benchmarkSources: sourceManifest,
        helper: helperSource,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  process.stdout.write(
    JSON.stringify(
      { directory, resultPath, manifestPath, comparisons: analysis.comparisons },
      null,
      2,
    ) + "\n",
  );
  return result;
}
if (
  process.argv[1] &&
  (await realpath(process.argv[1]).catch(() => undefined)) === fileURLToPath(import.meta.url)
) {
  await runQuality(process.argv.slice(2));
}
