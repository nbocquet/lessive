/**
 * Comparaison isolée de l'analyse TypeScript, hors CLI, NER et entrées/sorties.
 *
 * node scripts/perf/compare-engine.ts \
 *   --generator /chemin/banc/scripts/perf/synthetic-logs.ts \
 *   --variants reference=/chemin/reference,prefiltres=/chemin/prefiltres,normalisation=/chemin/normalisation,combinaison=/chemin/combinaison \
 *   --json /chemin/resultats.json
 *
 * Un seul processus, aucune mesure RSS revendiquée. Corpus synthétique commun en mémoire,
 * sans écriture de texte ni de table de correspondance. Les vérifications de parité complète
 * et les transformations sont exécutées après tous les chronométrages.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { cpus, loadavg, platform, release, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AnalysisResult, TransformPlan } from "../../src/core/types/index.ts";

type Engine = typeof import("../../src/core/index.ts");
type Packs = typeof import("../../packs/_tools/load.ts");
interface GeneratorModule {
  LogGen: new (
    seed: number,
    ratio: number,
    distinct: number,
    trackIndices: boolean,
    variation: "both",
  ) => { next(): string };
}
interface Variant {
  label: string;
  root: string;
  git: ReturnType<typeof gitState>;
  engine: Engine;
  analyzer: ReturnType<Engine["createAnalyzer"]>;
  initialization: { moduleLoadMs: number; packLoadMs: number; analyzerConstructionMs: number };
}
const usage = `Usage : node scripts/perf/compare-engine.ts
  --generator <synthetic-logs.ts>   générateur du banc figé, obligatoire
  --variants nom=racine,...        au moins deux worktrees, référence en premier
  --lines <n>                      lignes synthétiques communes (défaut 30000)
  --warmup-lines <n>               lignes par variante, hors mesure (défaut 3000)
  --rounds <n>                     tours alternant ordre direct/inverse (défaut 3)
  --seed <n>                       graine (défaut 20261201)
  --ratio <0..1>                   densité d'identités (défaut 0.5)
  --distinct <n>                   indices possibles (défaut 20000)
  --json <chemin>                  rapport agrégé, obligatoire
`;
function fail(): never {
  throw new Error(usage);
}
const args = new Map<string, string>();
const known = new Set([
  "--generator",
  "--variants",
  "--lines",
  "--warmup-lines",
  "--rounds",
  "--seed",
  "--ratio",
  "--distinct",
  "--json",
]);
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]!;
  const value = process.argv[i + 1];
  if (!known.has(key) || value === undefined || args.has(key)) fail();
  args.set(key, value);
}
function number(name: string, fallback: number, min: number, max: number, integer = true) {
  const value = Number(args.get(name) ?? fallback);
  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  )
    fail();
  return value;
}
if (!args.has("--generator") || !args.has("--variants") || !args.has("--json")) fail();
const parameters = {
  lines: number("--lines", 30000, 1, 5_000_000),
  warmupLines: number("--warmup-lines", 3000, 0, 5_000_000),
  rounds: number("--rounds", 3, 1, 50),
  seed: number("--seed", 20261201, 0, 2 ** 31),
  ratio: number("--ratio", 0.5, 0, 1, false),
  distinct: number("--distinct", 20000, 1, 5_000_000),
};
const specs = args
  .get("--variants")!
  .split(",")
  .map((spec) => {
    const at = spec.indexOf("=");
    if (at < 1 || at === spec.length - 1) fail();
    return { label: spec.slice(0, at), root: resolve(spec.slice(at + 1)) };
  });
if (specs.length < 2 || new Set(specs.map((s) => s.label)).size !== specs.length) fail();
const generatorPath = resolve(args.get("--generator")!);
const jsonPath = resolve(args.get("--json")!);
const startedAt = new Date().toISOString();
const startedLoadAverage = loadavg();
function gitState(root: string) {
  try {
    const git = (...flags: string[]) =>
      execFileSync("git", ["-C", root, ...flags], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return { sha: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain").length > 0 };
  } catch {
    return { sha: null, dirty: null };
  }
}
function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[at]! : (sorted[at - 1]! + sorted[at]!) / 2;
}
function summary(values: readonly number[]) {
  const mid = median(values);
  return {
    median: mid,
    min: Math.min(...values),
    max: Math.max(...values),
    mad: median(values.map((v) => Math.abs(v - mid))),
  };
}
const generator = (await import(pathToFileURL(generatorPath).href)) as GeneratorModule;
const gen = new generator.LogGen(
  parameters.seed,
  parameters.ratio,
  parameters.distinct,
  false,
  "both",
);
const texts: string[] = [];
const inputHash = createHash("sha256");
let inputBytes = 0;
for (let i = 0; i < parameters.lines; i++) {
  const text = gen.next();
  texts.push(text);
  inputHash.update(text + "\n");
  inputBytes += Buffer.byteLength(text + "\n");
}
const variants: Variant[] = [];
for (const spec of specs) {
  const t0 = performance.now();
  const engine = (await import(pathToFileURL(join(spec.root, "src/core/index.ts")).href)) as Engine;
  const packs = (await import(
    pathToFileURL(join(spec.root, "packs/_tools/load.ts")).href
  )) as Packs;
  const t1 = performance.now();
  const registry = new engine.PackRegistry();
  for (const dir of packs.bundledPackDirs()) registry.register(packs.loadPackDir(dir));
  registry.setPackEnabled("dates", true);
  const rules = registry.activeRules();
  const t2 = performance.now();
  const analyzer = engine.createAnalyzer(rules);
  const t3 = performance.now();
  variants.push({
    ...spec,
    git: gitState(spec.root),
    engine,
    analyzer,
    initialization: {
      moduleLoadMs: t1 - t0,
      packLoadMs: t2 - t1,
      analyzerConstructionMs: t3 - t2,
    },
  });
}
const warmup: { label: string; lines: number; milliseconds: number }[] = [];
for (const variant of variants) {
  const start = performance.now();
  for (let i = 0; i < parameters.warmupLines; i++) {
    await variant.analyzer.analyze(texts[i % texts.length]!);
  }
  warmup.push({
    label: variant.label,
    lines: parameters.warmupLines,
    milliseconds: performance.now() - start,
  });
}
const runs: {
  round: number;
  order: number;
  label: string;
  milliseconds: number;
  detections: number;
}[] = [];
for (let round = 0; round < parameters.rounds; round++) {
  const order = round % 2 === 0 ? variants : [...variants].reverse();
  for (const [index, variant] of order.entries()) {
    process.stderr.write(`Analyse : tour ${round + 1}/${parameters.rounds}, ${variant.label}.\n`);
    let detections = 0;
    const start = performance.now();
    for (const text of texts)
      detections += (await variant.analyzer.analyze(text)).detections.length;
    runs.push({
      round: round + 1,
      order: index + 1,
      label: variant.label,
      milliseconds: performance.now() - start,
      detections,
    });
  }
}
// Hors chronométrage : résultats complets et transformations, sans conserver les valeurs.
const edgeTexts = [
  "😀 Hélène œuvre ﬃ Straße 東京 عربية Zoé İstanbul e\u0301 fin",
  "/r?name=H%C3%A9l%C3%A8ne+Durand&email=compte+alias%40example.org&ip=2001%3Adb8%3A%3A1",
  "😀 Été : 2026-12-01T22:03:04.123Z contact=compte@example.org",
  "œuvre 東京 😀 ".repeat(1000) + " 2026-12-01 198.18.0.1",
];
const plans: TransformPlan[] = [
  { mode: "masking", defaultOperator: "categorize" },
  { mode: "pseudonymization", defaultOperator: "pseudonymize" },
];
const hashes = variants.map(() => ({
  analysis: createHash("sha256"),
  transformed: createHash("sha256"),
}));
let parityCases = 0;
for (const text of [...texts, ...edgeTexts]) {
  let referenceResult: string | undefined;
  let referenceTransforms: string | undefined;
  for (const [index, variant] of variants.entries()) {
    const result: AnalysisResult = await variant.analyzer.analyze(text);
    const serialized = JSON.stringify(result);
    const transformed = JSON.stringify(
      plans.map((plan) =>
        variant.engine.transform(text, result.detections, plan, variant.engine.createSession()),
      ),
    );
    if (index === 0) {
      referenceResult = serialized;
      referenceTransforms = transformed;
    } else if (serialized !== referenceResult || transformed !== referenceTransforms) {
      // Aucun texte ni résultat transformé dans les diagnostics.
      throw new Error(`Parité refusée : cas ${parityCases + 1}, variante ${index + 1}.`);
    }
    hashes[index]!.analysis.update(serialized + "\n");
    hashes[index]!.transformed.update(transformed + "\n");
  }
  parityCases++;
}
const result = {
  formatVersion: 1,
  scope: "analysis-only-no-ner-no-cli-no-rss",
  startedAt,
  finishedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: platform(),
    release: release(),
    cpu: cpus()[0]?.model,
    cpuCount: cpus().length,
    totalMemoryBytes: totalmem(),
    startedLoadAverage,
    finishedLoadAverage: loadavg(),
  },
  benchmark: {
    git: gitState(fileURLToPath(new URL("../../", import.meta.url))),
    sourceSha256: createHash("sha256")
      .update(await readFile(fileURLToPath(import.meta.url)))
      .digest("hex"),
  },
  parameters,
  generator: {
    path: generatorPath,
    sourceSha256: createHash("sha256")
      .update(await readFile(generatorPath))
      .digest("hex"),
  },
  corpus: {
    lines: texts.length,
    bytes: inputBytes,
    sha256: inputHash.digest("hex"),
    edgeCases: edgeTexts.length,
  },
  protocol: {
    unit: "ms",
    timing: "batch-analysis-including-await-and-counting-detections",
    order: "direct-reverse-alternating",
    parityTiming: "after-all-timed-runs",
    rssMeasured: false,
    initializationRepeated: false,
  },
  variants: variants.map(({ label, root, git, initialization }) => ({
    label,
    root,
    git,
    initialization,
  })),
  warmup,
  runs,
  summaries: variants.map(({ label }) => ({
    label,
    repetitions: parameters.rounds,
    milliseconds: summary(runs.filter((r) => r.label === label).map((r) => r.milliseconds)),
  })),
  parity: {
    passed: true,
    cases: parityCases,
    transformationsPerCase: plans.length,
    variants: variants.map(({ label }, index) => ({
      label,
      analysisSha256: hashes[index]!.analysis.digest("hex"),
      transformationsSha256: hashes[index]!.transformed.digest("hex"),
    })),
  },
};
await writeFile(jsonPath, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
process.stdout.write(
  JSON.stringify(
    { report: jsonPath, summaries: result.summaries, parity: { passed: true, cases: parityCases } },
    null,
    2,
  ) + "\n",
);
