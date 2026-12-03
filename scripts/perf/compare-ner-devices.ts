/**
 * Essai local du NER par appareil (cpu, webgpu, coreml) et par taille de lot : aucun
 * téléchargement, texte synthétique uniquement (R10). Voir docs/performances-cli.md.
 *
 *   node scripts/perf/compare-ner-devices.ts cpu                     # lignes de 999 caractères
 *   node scripts/perf/compare-ner-devices.ts cpu --corpus logs --batch 32
 *   node scripts/perf/compare-ner-devices.ts parity --batch 8
 *   node scripts/perf/compare-ner-devices.ts parity --device coreml --batch 8
 *
 * Mesure : une seule configuration par processus (le pic RSS est celui du processus). Les lignes
 * sont envoyées par fenêtres de `--window` appels `recognize` concurrents, comme le CLI ; sans
 * `--batch`, une ligne après l'autre, comme le CLI d'avant l'étape 7.3. Le rapport JSON ne contient
 * que des durées, des compteurs et des positions, jamais de texte.
 *
 * Parité : compare, ligne par ligne, les détections (début, fin, type) d'un moteur candidat
 * (`--device`, `--batch`) à celles du moteur de référence (CPU, sans lot) sur le corpus
 * d'évaluation et les logs synthétiques. Les écarts sont imprimés sur stderr pour relecture : les
 * corpus sont synthétiques et versionnés ou générés.
 */
import { env, LogLevel, pipeline } from "@huggingface/transformers";
import { listSupportedBackends } from "onnxruntime-node";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createModelFileSource } from "../../src/cli/ner.ts";
import type { AnalysisContext, Detection, NerEngine } from "../../src/core/types/index.ts";
import { createLocalModelCache, LOCAL_MODEL_ID } from "../../src/ner/local-files.ts";
import type { NerDevice } from "../../src/ner/options.ts";
import type { RawToken } from "../../src/ner/postprocess.ts";
import { TransformersNerEngine } from "../../src/ner/transformers-engine.ts";
import { createBatchingClassifier, recognizeInBatches } from "./ner-batch.ts";
import { LogGen } from "./synthetic-logs.ts";

/** Racine du dépôt : le corpus et le modèle par défaut n'y sont pas relatifs au dossier courant. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * `coreml` (fournisseur CoreML d'onnxruntime-node, macOS) n'est pas un `NerDevice` du produit :
 * l'étape 7.4 n'a pas montré de gain, l'option n'existe pas dans le CLI. Le script le transmet tel
 * quel à Transformers.js, qui le connaît.
 */
const DEVICES = ["cpu", "webgpu", "coreml"] as const;
const USAGE =
  "Usage : node scripts/perf/compare-ner-devices.ts cpu|webgpu|coreml|parity [dossier] " +
  "[--device D] [--corpus long|logs|eval] [--batch N] [--batch-chars N] [--window N] " +
  "[--lines N] [--rounds N] [--logs N] [--threads N]";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    device: { type: "string" },
    corpus: { type: "string", default: "long" },
    batch: { type: "string" },
    "batch-chars": { type: "string" },
    window: { type: "string", default: "256" },
    lines: { type: "string" },
    rounds: { type: "string", default: "3" },
    logs: { type: "string", default: "2000" },
    threads: { type: "string" },
  },
});
const mode = positionals[0];
const parity = mode === "parity";
const device = (parity ? (values.device ?? "cpu") : mode) as NerDevice;
if (!DEVICES.includes(device as (typeof DEVICES)[number])) throw new Error(USAGE);
const int = (value: string | undefined, name: string): number | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} : entier positif attendu. ${USAGE}`);
  return n;
};
const batchSize = int(values.batch, "--batch");
const batchChars = int(values["batch-chars"], "--batch-chars");
const windowLines = int(values.window, "--window")!;
const rounds = int(values.rounds, "--rounds")!;
const threads = int(values.threads, "--threads");
// Seul le moteur livré (CPU, sans lot) transmet `intraOpNumThreads` à ONNX Runtime : refuser ailleurs
// évite un rapport qui afficherait un réglage que ce chemin ignore.
if (threads !== undefined && (device !== "cpu" || batchSize !== undefined)) {
  throw new Error(
    `--threads exige l'appareil cpu et l'absence de --batch (moteur livré). ${USAGE}`,
  );
}
const corpusName = values.corpus!;
if (!["long", "logs", "eval"].includes(corpusName)) throw new Error(USAGE);

env.allowRemoteModels = false;
env.useFS = false;
env.useFSCache = false;
env.useBrowserCache = false;
env.logLevel = LogLevel.NONE;
env.fetch = () => Promise.resolve(new Response(null, { status: 404 }));
globalThis.fetch = () => Promise.reject(new Error("NETWORK_FORBIDDEN"));

// Un dossier donné en argument est relatif au dossier courant ; le défaut, à la racine du dépôt.
const modelFiles = await createModelFileSource(
  positionals[1] === undefined
    ? resolve(ROOT, "models/Xenova/camembert-ner")
    : resolve(positionals[1]),
);

// ---------- Corpus synthétiques ----------

/** Même ligne (sans LF) que measure-cli.ts : 999 caractères, un courriel et du remplissage. */
function longLines(n: number): string[] {
  const prefix = "event probe@example.org ";
  return Array.from({ length: n }, () => prefix + "x".repeat(999 - prefix.length));
}
/** Logs du banc (`bench-cli.ts`, scénario `logs`) : graine 20261201, 50 % de lignes avec données. */
function logLines(n: number): string[] {
  const gen = new LogGen(20261201, 0.5, 20000);
  return Array.from({ length: n }, () => gen.next());
}
/** Phrases du corpus d'évaluation (`corpus/ner-*.jsonl`, synthétique et versionné). */
function evalLines(): string[] {
  return ["fr", "en"].flatMap((lang) =>
    readFileSync(resolve(ROOT, `corpus/ner-${lang}.jsonl`), "utf8")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => (JSON.parse(l) as { text: string }).text),
  );
}
function corpus(name: string, lines: number | undefined): string[] {
  if (name === "long") return longLines(lines ?? 20);
  if (name === "logs") return logLines(lines ?? 2048);
  const all = evalLines();
  return lines === undefined ? all : all.slice(0, lines);
}

// ---------- Moteur ----------

/** Sous-ensemble du pipeline `token-classification` sans agrégation, appelé sur un lot. */
type BatchPipeline = ((texts: string[]) => Promise<RawToken[][]>) & {
  dispose?: () => Promise<void>;
};

/**
 * Moteur de mesure par lots (étape 7.3), propre à ce script : même chargement local que
 * `TransformersNerEngine` (fichiers lus par `createModelFileSource`, aucune requête), puis les
 * segments des appels `recognize` concurrents partent en lots (`ner-batch.ts`).
 */
class BatchedNerEngine implements NerEngine {
  private pipe: BatchPipeline | null = null;
  private classify: ((text: string) => Promise<readonly RawToken[]>) | null = null;
  private readonly options: { device: NerDevice; batchSize: number; batchChars?: number };

  constructor(options: { device: NerDevice; batchSize: number; batchChars?: number }) {
    this.options = options;
  }

  async load(): Promise<void> {
    const { batchSize, batchChars, device } = this.options;
    // Le classifieur valide la taille de lot avant tout chargement : aucun état partiel sur erreur.
    let loaded: BatchPipeline | null = null;
    const classify = createBatchingClassifier(
      (texts) => {
        if (!loaded) throw new Error("NOT_LOADED");
        return loaded(texts);
      },
      { maxBatch: batchSize, ...(batchChars === undefined ? {} : { maxBatchChars: batchChars }) },
    );
    env.allowLocalModels = true;
    env.localModelPath = "/models/";
    env.useCustomCache = true;
    env.customCache = createLocalModelCache(modelFiles) as never;
    loaded = (await pipeline("token-classification", LOCAL_MODEL_ID, {
      dtype: "q8",
      device,
    })) as unknown as BatchPipeline;
    this.pipe = loaded;
    this.classify = classify;
  }

  recognize(text: string, ctx: AnalysisContext): Promise<Detection[]> {
    if (!this.classify) throw new Error("NOT_LOADED");
    return recognizeInBatches(text, this.classify, LOCAL_MODEL_ID, ctx.nextId);
  }

  async dispose(): Promise<void> {
    const pipe = this.pipe;
    this.pipe = null;
    this.classify = null;
    await pipe?.dispose?.();
  }
}

/** Sans `--batch` : le moteur livré, un appel du modèle par segment (référence). */
function createEngine(options: {
  device: NerDevice;
  batchSize?: number;
  batchChars?: number;
  threads?: number;
}): NerEngine {
  if (options.batchSize === undefined) {
    return new TransformersNerEngine({
      modelFiles,
      device: options.device,
      dtype: "q8",
      ...(options.threads === undefined ? {} : { intraOpNumThreads: options.threads }),
    });
  }
  return new BatchedNerEngine({
    device: options.device,
    batchSize: options.batchSize,
    ...(options.batchChars === undefined ? {} : { batchChars: options.batchChars }),
  });
}

let ids = 0;
const context = () => ({ nextId: () => `d${++ids}` });

/** Analyse comme le CLI : fenêtres concurrentes avec lots, sinon une ligne après l'autre. */
async function recognizeAll(
  engine: NerEngine,
  lines: readonly string[],
  batched: boolean,
): Promise<Detection[][]> {
  const out: Detection[][] = [];
  if (!batched) {
    for (const line of lines) out.push(await engine.recognize(line, context()));
    return out;
  }
  for (let i = 0; i < lines.length; i += windowLines) {
    const window = lines.slice(i, i + windowLines);
    out.push(...(await Promise.all(window.map((line) => engine.recognize(line, context())))));
  }
  return out;
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const key = (d: Detection) => `${d.start}:${d.end}:${d.entityType}`;

// ---------- Mesure de débit ----------

async function measure(): Promise<void> {
  const engine = createEngine({ device, batchSize, batchChars, threads });
  let phase = "LOAD";
  const start = performance.now();
  try {
    await engine.load();
    const loadMs = performance.now() - start;
    phase = "RECOGNIZE";
    const first = performance.now();
    const probe = await engine.recognize("Le docteur Lorian Valtorin arrive.", context());
    const firstInferenceMs = performance.now() - first;
    if (!probe.some((d) => d.entityType === "PERSON")) throw new Error("PERSON_NOT_FOUND");
    const lines = corpus(corpusName, int(values.lines, "--lines"));
    const batched = batchSize !== undefined;
    // Échauffement : une fenêtre (ou une ligne sans lot).
    await recognizeAll(engine, lines.slice(0, batched ? windowLines : 1), batched);
    const millisecondsPerLineByRound: number[] = [];
    let detections = 0;
    for (let round = 0; round < rounds; round++) {
      const measured = performance.now();
      const result = await recognizeAll(engine, lines, batched);
      millisecondsPerLineByRound.push((performance.now() - measured) / lines.length);
      detections = result.reduce((n, d) => n + d.length, 0);
    }
    const ms = median(millisecondsPerLineByRound);
    const chars = lines.reduce((n, l) => n + l.length + 1, 0);
    process.stdout.write(
      JSON.stringify(
        {
          node: process.version,
          device,
          dtype: "q8",
          backends: listSupportedBackends(),
          corpus: corpusName,
          lines: lines.length,
          meanLineChars: Math.round(chars / lines.length),
          batchSize: batchSize ?? null,
          batchChars: batchChars ?? null,
          intraOpNumThreads: threads ?? null,
          windowLines: batched ? windowLines : 1,
          loadMs,
          firstInferenceMs,
          personDetected: true,
          detectionsPerRound: detections,
          millisecondsPerLineByRound,
          medianMillisecondsPerLine: ms,
          linesPerSecond: 1000 / ms,
          kilobytesPerSecond: chars / lines.length / ms,
          maxRssKiB: process.resourceUsage().maxRSS,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    // Essai de développement sur données synthétiques ; la cause permet d'identifier un opérateur incompatible.
    process.stderr.write(
      JSON.stringify({ device, phase, error: error instanceof Error ? error.message : "UNKNOWN" }) +
        "\n",
    );
    process.exitCode = 1;
  } finally {
    await engine.dispose();
  }
}

// ---------- Parité ----------

async function compareParity(): Promise<void> {
  const reference = createEngine({ device: "cpu" });
  // Le candidat reçoit `--threads` ; la référence garde le réglage par défaut d'ONNX Runtime.
  const candidate = createEngine({ device, batchSize, batchChars, threads });
  try {
    await reference.load();
    await candidate.load();
    const report: Record<string, unknown> = {
      node: process.version,
      reference: { device: "cpu", batchSize: null },
      candidate: {
        device,
        batchSize: batchSize ?? null,
        batchChars: batchChars ?? null,
        intraOpNumThreads: threads ?? null,
      },
      windowLines,
    };
    const logs = int(values.logs, "--logs")!;
    for (const [name, lines] of [
      ["eval", evalLines()],
      ["logs", logLines(logs)],
      ["long", longLines(16)],
    ] as const) {
      const ref = await recognizeAll(reference, lines, false);
      const cand = await recognizeAll(candidate, lines, batchSize !== undefined);
      let common = 0;
      let refOnly = 0;
      let candOnly = 0;
      let differingLines = 0;
      for (let i = 0; i < lines.length; i++) {
        const a = new Set(ref[i]!.map(key));
        const b = new Set(cand[i]!.map(key));
        const onlyA = [...a].filter((k) => !b.has(k));
        const onlyB = [...b].filter((k) => !a.has(k));
        common += a.size - onlyA.length;
        refOnly += onlyA.length;
        candOnly += onlyB.length;
        if (onlyA.length || onlyB.length) {
          differingLines++;
          // Relecture manuelle : corpus synthétique uniquement (R10).
          const show = (k: string) => {
            const [s, e, t] = k.split(":");
            return `${t} « ${lines[i]!.slice(Number(s), Number(e))} »`;
          };
          process.stderr.write(
            `${name} ligne ${i + 1} : référence seule [${onlyA.map(show).join(", ")}] ; ` +
              `candidat seul [${onlyB.map(show).join(", ")}]\n`,
          );
        }
      }
      const union = common + refOnly + candOnly;
      report[name] = {
        lines: lines.length,
        referenceSpans: common + refOnly,
        candidateSpans: common + candOnly,
        common,
        referenceOnly: refOnly,
        candidateOnly: candOnly,
        differingLines,
        agreement: union === 0 ? 1 : common / union,
      };
    }
    report.maxRssKiB = process.resourceUsage().maxRSS;
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    await reference.dispose();
    await candidate.dispose();
  }
}

await (parity ? compareParity() : measure());
