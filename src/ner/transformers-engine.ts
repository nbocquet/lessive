/**
 * Moteur NER fondé sur Transformers.js (`NerEngine`, T3.1 et T3.2).
 *
 * Les modèles sont lus uniquement depuis les fichiers locaux de l'application (R4). Le pipeline
 * est appelé sans `aggregation_strategy` : les jetons bruts sont regroupés par contiguïté
 * (`postprocess.ts`), puis les positions sont reconstruites sur le texte original (R7).
 */
import type { AnalysisContext, Detection, NerEngine } from "../core/types/index.ts";
import { AbortError } from "../core/recognizers/errors.ts";
import {
  DEFAULT_LOCAL_MODEL_PATH,
  DEFAULT_MIN_SCORE,
  DEFAULT_NER_MODEL,
  type NerWasmPaths,
  type TransformersNerEngineOptions,
} from "./options.ts";
import { LOCAL_MODEL_ID, createLocalModelCache } from "./local-files.ts";
import {
  buildDetections,
  createProgressTracker,
  recognizeSegments,
  type Classifier,
  type LoadProgressEvent,
  type RawToken,
  type SegmentedOptions,
} from "./postprocess.ts";

export { DEFAULT_NER_MODEL } from "./options.ts";

/** Marque l'enveloppe de `env.fetch` posée une seule fois (voir `blockLocalModelRequests`). */
let fetchGuarded = false;
let modelSequence = 0;
let initializationQueue: Promise<void> = Promise.resolve();

/** `env` appartient au module Transformers.js, pas à une instance de moteur. */
function initializeExclusively(task: () => Promise<void>): Promise<void> {
  const pending = initializationQueue.then(task);
  initializationQueue = pending.catch(() => undefined);
  return pending;
}

/**
 * Avec des fichiers fournis par l'utilisateur, un fichier facultatif absent (par exemple
 * `special_tokens_map.json`) ferait tomber Transformers.js sur une requête vers
 * `<localModelPath>/lessive/local-model/…`. On la remplace par un 404 local : aucune requête ne part,
 * et le fichier est traité comme absent. Les autres requêtes passent par le `fetch` d'origine.
 */
function blockLocalModelRequests(env: {
  fetch: (input: never, init?: never) => Promise<Response>;
}) {
  if (fetchGuarded) return;
  fetchGuarded = true;
  const original = env.fetch;
  env.fetch = ((input: unknown, init?: unknown) =>
    typeof input === "string" && /(?:^|\/)lessive\/local-model(?:-\d+)?\//.test(input)
      ? Promise.resolve(new Response(null, { status: 404 }))
      : original(input as never, init as never)) as typeof env.fetch;
}

/** Sous-ensemble du pipeline utilisé ici (les types de Transformers.js sont trop larges). */
interface TokenClassificationPipeline {
  (text: string): Promise<RawToken[]>;
  dispose?: () => Promise<void>;
  /** Tokeniseur du modèle : sert à ne jamais dépasser sa fenêtre (le pipeline tronque en silence). */
  tokenizer?: {
    (text: string): { input_ids: { dims: readonly number[]; data?: ArrayLike<bigint | number> } };
    decode?: (ids: number[], options: { skip_special_tokens: boolean }) => string;
    model_max_length?: number;
  };
}

/**
 * Fenêtre du modèle en jetons, jetons spéciaux compris, si le tokeniseur la déclare. Une valeur
 * démesurée (sentinelle des tokeniseurs sans limite) revient à ne pas redécouper.
 */
function tokenWindow(
  pipe: TokenClassificationPipeline,
): Pick<SegmentedOptions, "countTokens" | "maxTokens"> {
  const tokenizer = pipe.tokenizer;
  const max = tokenizer?.model_max_length;
  if (!tokenizer || typeof max !== "number" || !Number.isFinite(max) || max < 8 || max > 1e6) {
    return {};
  }
  return {
    countTokens: (text) => tokenizer(text).input_ids.dims.at(-1) ?? 0,
    maxTokens: max,
  };
}

/** Fichiers WASM servis par l'origine courante, si on tourne dans un navigateur ou un worker. */
function defaultWasmPaths(): NerWasmPaths | undefined {
  const loc = (globalThis as { location?: { origin?: string; protocol?: string } }).location;
  if (!loc?.origin || !/^https?:$/.test(loc.protocol ?? "")) return undefined;
  const file = (ext: string) =>
    new URL(`/ort/ort-wasm-simd-threaded.asyncify.${ext}`, loc.origin).href;
  return { mjs: file("mjs"), wasm: file("wasm") };
}

/** Morceaux de texte des jetons, décodés comme par le pipeline (vides s'ils sont inconnus). */
function tokenPieces(pipe: TokenClassificationPipeline): Pick<SegmentedOptions, "tokenPieces"> {
  const tokenizer = pipe.tokenizer;
  if (!tokenizer?.decode) return {};
  return {
    tokenPieces: (text) =>
      Array.from(tokenizer(text).input_ids.data ?? [], (id) =>
        tokenizer.decode!([Number(id)], { skip_special_tokens: true }),
      ),
  };
}

export class TransformersNerEngine implements NerEngine {
  readonly modelId: string;
  private readonly options: TransformersNerEngineOptions;
  private pipe: TokenClassificationPipeline | null = null;
  private loading: Promise<void> | null = null;
  private revision = 0;
  /** Clé interne unique : les lectures tardives d'un pipeline échoué ne peuvent viser une autre source. */
  private readonly resourceModelId: string;

  constructor(options: TransformersNerEngineOptions = {}) {
    this.options = options;
    this.modelId = options.modelFiles ? LOCAL_MODEL_ID : (options.modelId ?? DEFAULT_NER_MODEL);
    this.resourceModelId = options.modelFiles
      ? `${LOCAL_MODEL_ID}-${++modelSequence}`
      : this.modelId;
  }

  load(onProgress?: (progress: number) => void): Promise<void> {
    if (this.pipe) {
      onProgress?.(1);
      return Promise.resolve();
    }
    if (!this.loading) {
      const revision = this.revision;
      const pending = initializeExclusively(async () => {
        if (revision !== this.revision) throw new AbortError();
        await this.doLoad(revision, onProgress);
      }).catch((error: unknown) => {
        if (this.loading === pending) this.loading = null;
        throw error;
      });
      this.loading = pending;
    }
    return this.loading;
  }

  private async doLoad(revision: number, onProgress?: (progress: number) => void): Promise<void> {
    const { pipeline, env } = await import("@huggingface/transformers");
    const previous = {
      localModelPath: env.localModelPath,
      useCustomCache: env.useCustomCache,
      customCache: env.customCache,
      useBrowserCache: env.useBrowserCache,
      useWasmCache: env.useWasmCache,
    };
    const wasm = env.backends.onnx.wasm;
    const previousWasm = wasm
      ? { wasmPaths: wasm.wasmPaths, numThreads: wasm.numThreads }
      : undefined;
    try {
      // R4 : jamais de téléchargement de modèle.
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = this.options.localModelPath ?? DEFAULT_LOCAL_MODEL_PATH;
      if (this.options.modelFiles) {
        // Fichiers choisis par l'utilisateur : lus par le cache personnalisé, jamais par le réseau (ADR 0003).
        env.useCustomCache = true;
        env.customCache = createLocalModelCache(this.options.modelFiles, this.resourceModelId);
        env.useBrowserCache = false;
        blockLocalModelRequests(env as never);
      } else {
        env.useCustomCache = false;
        env.customCache = null;
      }
      // R1 : les fichiers WASM d'ONNX Runtime viennent de l'origine locale, pas du CDN par défaut.
      const wasmPaths = this.options.wasmPaths ?? defaultWasmPaths();
      if (wasmPaths !== undefined && wasm) wasm.wasmPaths = wasmPaths;
      if ((this.options.device ?? "wasm") !== "cpu") {
        env.useWasmCache = false;
        if (wasm) wasm.numThreads = 1;
      }

      const track = createProgressTracker();
      onProgress?.(0);
      const device = this.options.device ?? "wasm";
      const threads = this.options.intraOpNumThreads;
      const pipe = (await pipeline("token-classification", this.resourceModelId, {
        dtype: this.options.dtype ?? "q8",
        device,
        // Fils d'ONNX Runtime : uniquement sous Node (`cpu`) ; le chemin navigateur reste inchangé.
        ...(device === "cpu" && threads !== undefined
          ? { session_options: { intraOpNumThreads: threads } }
          : {}),
        progress_callback: (event: LoadProgressEvent) => {
          const p = track(event);
          if (p !== null) onProgress?.(p);
        },
      })) as unknown as TokenClassificationPipeline;
      if (revision !== this.revision) {
        await pipe.dispose?.();
        throw new AbortError();
      }
      this.pipe = pipe;
      onProgress?.(1);
    } finally {
      Object.assign(env, previous);
      if (wasm && previousWasm) Object.assign(wasm, previousWasm);
    }
  }

  async recognize(text: string, ctx: AnalysisContext): Promise<Detection[]> {
    const pipe = this.pipe;
    if (!pipe) throw new Error("Le modèle NER n'est pas chargé : appeler load() d'abord.");
    // Sans agrégation : voir le commentaire du module.
    const classify: Classifier = (segment) => pipe(segment);
    const spans = await recognizeSegments(text, classify, {
      maxChars: this.options.segmentChars,
      overlap: this.options.segmentOverlap,
      minScore: this.options.minScore ?? DEFAULT_MIN_SCORE,
      signal: ctx.signal,
      ...tokenWindow(pipe),
      ...tokenPieces(pipe),
    });
    return buildDetections(spans, this.options.modelLabel ?? this.modelId, ctx.nextId);
  }

  async dispose(): Promise<void> {
    this.revision++;
    const loading = this.loading;
    const pipe = this.pipe;
    this.pipe = null;
    this.loading = null;
    // Une annulation ne libère pas le verrou pendant que la bibliothèque lit encore ses fichiers.
    await loading?.catch(() => undefined);
    await pipe?.dispose?.();
  }
}
