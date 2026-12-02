/**
 * Harness expérimental sans dépendance : parité complète puis mesures sérialisées.
 * Usage : node tools/perf-rust/compare.ts --ts-root <checkout-optimisé> --json <nouveau.json>
 * Options : --sizes 0.001,1,10 --processes 3 --rounds 5 --parity-only
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXPECTED_PATTERN, regexIntervals, scannerIntervals } from "./scanner.ts";
import { median } from "./statistics.ts";

const here = dirname(fileURLToPath(import.meta.url));
const options = new Map<string, string>();
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i]!;
  if (key === "--parity-only") options.set(key, "true");
  else {
    if (!['--ts-root', '--json', '--sizes', '--processes', '--rounds'].includes(key) || !process.argv[i + 1] || options.has(key)) {
      throw new Error("Arguments du harness invalides.");
    }
    options.set(key, process.argv[++i]!);
  }
}
const tsRoot = resolve(options.get("--ts-root") ?? join(here, "../.."));
const json = options.get("--json");
const sizes = (options.get("--sizes") ?? "0.001,1,10").split(",").map(Number);
const processes = Number(options.get("--processes") ?? 3);
const rounds = Number(options.get("--rounds") ?? 5);
if (!json || sizes.some((n) => !Number.isFinite(n) || n <= 0 || n > 100) || !Number.isInteger(processes) || processes < 1 || processes > 10 || !Number.isInteger(rounds) || rounds < 1 || rounds > 100) {
  throw new Error("Paramètres de mesure invalides.");
}
const pack = join(tsRoot, "packs/dates/rules/timestamps.json");
const packBytes = readFileSync(pack);
const data = JSON.parse(packBytes.toString("utf8")) as {
  rules: { id: string; pattern: string; flags: string }[];
};
const rule = data.rules.find((r) => r.id === "timestamp-iso-utc-fraction");
if (!rule || rule.pattern !== EXPECTED_PATTERN || rule.flags !== "i") {
  throw new Error("Le motif source diffère du sous-ensemble déclaré ; comparaison refusée.");
}
const binary = join(here, "target/release/lessive-perf-rust");
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const regex = new RegExp(rule.pattern, "ig");
const { patternPrefilter } = await import(
  pathToFileURL(join(tsRoot, "src/core/recognizers/pattern-prefilter.ts")).href
) as { patternPrefilter: (source: string, flags: string) => RegExp | undefined };
const optimizedPrefilter = patternPrefilter(rule.pattern, "ig");
const stamp = "2026-12-01T12:34:56.123Z";
const cases: string[] = ["", stamp, `😀é ${stamp}`, `é😀 ${stamp}`, stamp + " " + stamp, stamp + stamp];
const pad = (n: number) => String(n).padStart(2, "0");
// Tous les jours syntaxiquement valides sur 200 années (y compris les dates non calendaires).
for (let year = 1900; year <= 2099; year++) {
  for (let month = 1; month <= 12; month++) {
    for (let day = 1; day <= 31; day++) cases.push(`${year}-${pad(month)}-${pad(day)}T12:34:56.1Z`);
  }
}
// Tous les horaires valides, séparément des dates : pas de produit cartésien de tous les champs.
for (let hour = 0; hour < 24; hour++) {
  for (let minute = 0; minute < 60; minute++) {
    for (let second = 0; second < 60; second++) cases.push(`2000-02-31T${pad(hour)}:${pad(minute)}:${pad(second)}.123456789Z`);
  }
}
// Domaines invalides des champs numériques et bornes de fractions.
for (let year = 0; year < 10000; year++) cases.push(`${String(year).padStart(4, "0")}-01-01T00:00:00.1Z`);
for (const [at, width] of [[5, 2], [8, 2], [11, 2], [14, 2], [17, 2]] as const) {
  for (let n = 0; n < 100; n++) cases.push(stamp.slice(0, at) + pad(n) + stamp.slice(at + width));
}
for (let n = 0; n <= 12; n++) {
  for (const t of ["T", "t", "x"]) {
    for (const z of ["Z", "z", "x"]) cases.push(`2026-12-01${t}12:34:56.${"1".repeat(n)}${z}`);
  }
}
// Toutes les paires de bornes ASCII, et Unicode non latin / combinant / astral.
for (let left = 0; left < 128; left++) {
  for (let right = 0; right < 128; right++) cases.push(String.fromCharCode(left) + stamp + String.fromCharCode(right));
}
for (const prefix of ["é", "e\u0301", "K", "ſ", "東京", "😀", "𐐀"]) {
  for (const suffix of ["é", "e\u0301", "K", "ſ", "東京", "😀", ".1", ".x", "/"]) cases.push(prefix + stamp + suffix);
}
// Chaque position du motif remplacée successivement par chaque caractère ASCII.
for (let at = 0; at < stamp.length; at++) {
  for (let c = 0; c < 128; c++) cases.push(stamp.slice(0, at) + String.fromCharCode(c) + stamp.slice(at + 1));
}
const parityText = cases.join("\n");
const expected = regexIntervals(parityText, regex);
const tsScanner = scannerIntervals(parityText);
const tsOptimized = optimizedPrefilter && !optimizedPrefilter.test(parityText)
  ? []
  : regexIntervals(parityText, new RegExp(rule.pattern, "ig"));
const prefilterRejectedPositiveCases = cases.filter((text) =>
  optimizedPrefilter && !optimizedPrefilter.test(text) && regexIntervals(text, regex).length > 0,
).length;
const native = spawnSync(binary, ["--spans"], { input: parityText, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
if (native.status !== 0 || native.error) throw new Error("Le prototype Rust n'a pas terminé la parité.");
const nativeSpans = JSON.parse(native.stdout.toString("utf8")) as [number, number][];
const expectedSerialized = JSON.stringify(expected);
const parity = {
  cases: cases.length,
  inputBytes: Buffer.byteLength(parityText),
  inputUtf16Units: parityText.length,
  matches: expected.length,
  spansSha256: sha(expectedSerialized),
  tsScannerEqual: JSON.stringify(tsScanner) === expectedSerialized,
  tsOptimizedEqual: JSON.stringify(tsOptimized) === expectedSerialized,
  prefilterRejectedPositiveCases,
  rustScannerEqual: JSON.stringify(nativeSpans) === expectedSerialized,
  note: "Exhaustif par domaine déclaré, sans produit cartésien date×heure×fraction×bornes.",
};
if (!parity.tsScannerEqual || !parity.tsOptimizedEqual || !parity.rustScannerEqual || prefilterRejectedPositiveCases !== 0) throw new Error("Parité exacte du sous-ensemble échouée.");
process.stderr.write(`Parité : ${parity.cases} cas, ${parity.matches} intervalles, accord exact.\n`);

interface KernelMetrics {
  engine: string;
  initializationMs: number;
  inputReadDecodeMs: number;
  warmupMs: number;
  processingMs: number[];
  count: number;
  checksum: number;
}
interface Measurement {
  engine: string;
  processRound: number;
  sizeMb: number;
  inputBytes: number;
  inputUtf16Units: number;
  inputSha256: string;
  utf8EncodingMs: number;
  wallMs: number;
  inputEnqueueMs: number;
  maxRssKiB: number;
  status: number | null;
  metrics: KernelMetrics;
}
async function measure(engine: string, input: Buffer) {
  const args = engine === "rust-scanner"
    ? [binary, "--bench", String(rounds)]
    : [process.execPath, join(here, "kernel-worker.ts"), engine, tsRoot, String(rounds)];
  const start = performance.now();
  const child = spawn("/usr/bin/time", [platform() === "darwin" ? "-l" : "-v", ...args], { stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  let inputEnqueueMs = 0;
  child.stdout.setEncoding("utf8").on("data", (part: string) => { stdout += part; });
  child.stderr.setEncoding("utf8").on("data", (part: string) => { stderr += part; });
  child.stdin.on("error", () => undefined);
  child.stdin.end(input, () => { inputEnqueueMs = performance.now() - start; });
  const status = await new Promise<number | null>((res, rej) => {
    child.on("error", () => rej(new Error("Impossible de lancer une mesure locale.")));
    child.on("close", res);
  });
  const wallMs = performance.now() - start;
  if (status !== 0) throw new Error("Une mesure locale a échoué.");
  const rss = platform() === "darwin"
    ? /(\d+)\s+maximum resident set size/u.exec(stderr)
    : /Maximum resident set size \(kbytes\):\s*(\d+)/u.exec(stderr);
  if (!rss) throw new Error("Pic RSS non disponible dans la sortie de time.");
  return {
    wallMs,
    inputEnqueueMs,
    status,
    maxRssKiB: Number(rss[1]) / (platform() === "darwin" ? 1024 : 1),
    metrics: JSON.parse(stdout) as KernelMetrics,
  };
}
function synthetic(targetBytes: number): string {
  let state = 20261201;
  const rows: string[] = [];
  let bytes = 0;
  let n = 0;
  while (bytes < targetBytes) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const fraction = String(state).slice(0, (n % 9) + 1);
    const date = `2026-12-${pad((n % 31) + 1)}T${pad(n % 24)}:${pad(n % 60)}:${pad((n * 7) % 60)}.${fraction}Z`;
    const value = n % 7 === 0 ? "2026-13-01T24:60:60.123Z" : n % 7 === 1 ? "scheduler tick" : n % 7 === 2 ? "a" + date : date;
    const line = `${n % 3 ? "" : "😀é "}${value} INFO worker=default queue=synthetic duration=123ms\n`;
    rows.push(line);
    bytes += Buffer.byteLength(line);
    n++;
  }
  return rows.join("");
}
const measurements: Measurement[] = [];
const corpusParities: {
  sizeMb: number;
  inputBytes: number;
  inputUtf16Units: number;
  matches: number;
  spansSha256: string;
  tsScannerEqual: boolean;
  tsOptimizedEqual: boolean;
  rustScannerEqual: boolean;
}[] = [];
if (!options.has("--parity-only")) {
  for (const sizeMb of sizes) {
    const text = synthetic(sizeMb * 1_000_000);
    const encode = performance.now();
    const input = Buffer.from(text);
    const utf8EncodingMs = performance.now() - encode;
    const inputSha256 = sha(input);
    // Passe exacte distincte avant tout chronométrage de cette taille. Aucun tableau de positions
    // du parent n'entre dans le processus dont le temps et le RSS seront mesurés ensuite.
    const expectedSpans = regexIntervals(text, regex);
    const serialized = JSON.stringify(expectedSpans);
    const nativeParity = spawnSync(binary, ["--spans"], {
      input,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 60_000,
    });
    if (nativeParity.status !== 0 || nativeParity.error) {
      throw new Error("Le prototype Rust n'a pas terminé la parité du corpus mesuré.");
    }
    const corpusParity = {
      sizeMb,
      inputBytes: input.length,
      inputUtf16Units: text.length,
      matches: expectedSpans.length,
      spansSha256: sha(serialized),
      tsScannerEqual: JSON.stringify(scannerIntervals(text)) === serialized,
      tsOptimizedEqual: JSON.stringify(
        optimizedPrefilter && !optimizedPrefilter.test(text)
          ? []
          : regexIntervals(text, new RegExp(rule.pattern, "ig")),
      ) === serialized,
      rustScannerEqual: JSON.stringify(JSON.parse(nativeParity.stdout.toString("utf8"))) === serialized,
    };
    if (!corpusParity.tsScannerEqual || !corpusParity.tsOptimizedEqual || !corpusParity.rustScannerEqual) {
      throw new Error("Parité exacte du corpus mesuré échouée.");
    }
    corpusParities.push(corpusParity);
    for (let round = 0; round < processes; round++) {
      const engines = round % 2 ? ["rust-scanner", "ts-scanner", "ts-optimized", "ts-regex"] : ["ts-regex", "ts-optimized", "ts-scanner", "rust-scanner"];
      for (const engine of engines) {
        process.stderr.write(`Mesure ${sizeMb} Mo, tour ${round + 1}, ${engine}.\n`);
        const measured = await measure(engine, input);
        measurements.push({ engine, processRound: round + 1, sizeMb, inputBytes: input.length, inputUtf16Units: text.length, inputSha256, utf8EncodingMs, ...measured });
      }
    }
    const group = measurements.filter((m) => m.sizeMb === sizeMb);
    if (new Set(group.map((m) => `${m.metrics.count}:${m.metrics.checksum}`)).size !== 1) {
      throw new Error("Les mesures ne produisent pas les mêmes compteurs et sommes de contrôle.");
    }
  }
}
const summaries = sizes.flatMap((sizeMb) => ["ts-regex", "ts-optimized", "ts-scanner", "rust-scanner"].flatMap((engine) => {
  const selected = measurements.filter((m) => m.sizeMb === sizeMb && m.engine === engine);
  if (!selected.length) return [];
  const processMedians = selected.map((m) => median(m.metrics.processingMs));
  return [{
    sizeMb,
    engine,
    processes: selected.length,
    roundsPerProcess: rounds,
    processingProcessMediansMs: processMedians,
    processingMedianMs: median(processMedians),
    processingMedianMinMs: Math.min(...processMedians),
    processingMedianMaxMs: Math.max(...processMedians),
    wallMedianMs: median(selected.map((m) => m.wallMs)),
    maxRssKiB: Math.max(...selected.map((m) => m.maxRssKiB)),
  }];
}));
const commandOutput = (command: string, args: string[], cwd?: string) => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
};
writeFileSync(resolve(json), JSON.stringify({
  formatVersion: 1,
  date: new Date().toISOString(),
  environment: { node: process.version, rustc: commandOutput("rustc", ["--version", "--verbose"]), cargo: commandOutput("cargo", ["--version", "--verbose"]), expectedBuildCommand: "cargo build --release --offline --verbose", profile: "release", rustflags: process.env.RUSTFLAGS ?? null, cargoEncodedRustflags: process.env.CARGO_ENCODED_RUSTFLAGS ?? null, platform: platform(), cpu: cpus()[0]?.model, cpuCount: cpus().length, totalMemoryBytes: totalmem(), installedTargets: commandOutput("rustup", ["target", "list", "--installed"]) },
  reference: { tsRoot, tsSha: commandOutput("git", ["rev-parse", "HEAD"], tsRoot), tsModified: commandOutput("git", ["status", "--porcelain"], tsRoot) !== "", prototypeSha: commandOutput("git", ["rev-parse", "HEAD"], here), prototypeModified: commandOutput("git", ["status", "--porcelain"], here) !== "", packSha256: sha(packBytes), patternSha256: sha(rule.pattern), optimizedPrefilterSha256: sha(readFileSync(join(tsRoot, "src/core/recognizers/pattern-prefilter.ts"))), nativeBinarySha256: sha(readFileSync(binary)), prototypeSourcesSha256: Object.fromEntries(["Cargo.toml", "Cargo.lock", "src/lib.rs", "src/main.rs", "scanner.ts", "statistics.ts", "statistics.test.ts", "kernel-worker.ts", "compare.ts"].map((path) => [path, sha(readFileSync(join(here, path)))])) },
  protocol: { operation: "Tous les intervalles UTF-16 du seul motif timestamp-iso-utc-fraction, puis checksum u32 ; aucun contexte, métadonnée Detection, décodage URL ni transformation CLI.", seed: 20261201, sizesMb: sizes, processes, measuredRoundsPerProcess: rounds, warmupRoundsPerProcess: 1, order: "regex,prefiltre+regex optimisé,scannerTS,Rust aux tours impairs ; inverse aux tours pairs", rss: "Pic processus entier via /usr/bin/time, normalisé Kio", transfer: "UTF-8 encodé une fois par taille ; stdin, lecture+décodage et sorties numériques inclus dans wallMs. inputEnqueueMs mesure la fin d'écriture du parent, pas un coût de copie pur.", wasm: "Non mesuré : cible absente ; aucune installation.", units: { times: "ms", memory: "KiB", sizeMb: "1000000 bytes", positions: "UTF-16 code units" } },
  parity,
  corpusParities,
  measurements,
  summaries,
}, null, 2) + "\n", { flag: "wx", mode: 0o600 });
process.stdout.write(JSON.stringify({ parity, summaries }) + "\n");
