/** Options du moteur NER. Sérialisables, sauf `modelFiles` : elles transitent par `postMessage` vers le worker. */
import type { LocalModelFileSource } from "./local-files.ts";

export type NerDtype = "q8" | "int8" | "uint8" | "fp16" | "fp32";

/** `cpu` sert sous Node (onnxruntime-node) ; dans le navigateur, `wasm` ou `webgpu`. */
export type NerDevice = "wasm" | "webgpu" | "cpu";

/** Chemins des fichiers WASM d'ONNX Runtime Web. */
export type NerWasmPaths = string | { mjs: string; wasm: string };

export interface TransformersNerEngineOptions {
  /** Identifiant du modèle, relatif à `localModelPath`. Défaut : `DEFAULT_NER_MODEL`. */
  modelId?: string;
  /** Dossier des modèles, servi par l'application elle-même (R4). Défaut : `/models/`. */
  localModelPath?: string;
  /** Précision des poids. Défaut : `q8`. */
  dtype?: NerDtype;
  /** Défaut : `wasm`. */
  device?: NerDevice;
  /** Score moyen minimal d'une entité, entre 0 et 1. Défaut : 0,5. */
  minScore?: number;
  /** Taille maximale d'un segment, en unités UTF-16. Défaut : 1000. */
  segmentChars?: number;
  /** Recouvrement entre segments, en unités UTF-16. Défaut : 100. */
  segmentOverlap?: number;
  /**
   * Emplacement des fichiers WASM d'ONNX Runtime Web (R1).
   *
   * Par défaut, Transformers.js les télécharge depuis un CDN (cdn.jsdelivr.net) : c'est interdit.
   * Il faut les servir depuis l'origine de l'application et les désigner ici, par exemple
   * `{ mjs: "https://app.example/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: ".../....wasm" }`
   * (URL absolues). Si l'option est omise et qu'on s'exécute dans un navigateur ou un worker, le
   * moteur utilise `<origine>/ort/ort-wasm-simd-threaded.asyncify.{mjs,wasm}`. Sous Node, l'option
   * est ignorée tant qu'elle n'est pas donnée.
   */
  wasmPaths?: NerWasmPaths;
  /**
   * Fichiers du modèle fournis par l'utilisateur (ADR 0003). Quand cette source est donnée, `modelId`
   * et `localModelPath` sont ignorés : Transformers.js lit chaque fichier par ce biais (`env.customCache`)
   * et ne fait aucune requête. **Non sérialisable** : ne transite pas par `postMessage` (donc pas par
   * `worker-client.ts`).
   */
  modelFiles?: LocalModelFileSource;
  /** Nom du modèle repris dans `recognizerId` (défaut : `modelId`). Utile avec `modelFiles`. */
  modelLabel?: string;
  /**
   * Regroupe en un seul appel du modèle, par lots d'au plus `batchSize` segments, les segments
   * demandés par des appels `recognize` concurrents (voir `batch-classifier.ts`). Absent : un
   * appel du modèle par segment. Réservé aux mesures : le CLI et l'application web ne l'activent
   * pas, car les détections changent avec la composition du lot (étape 7.3, abandonnée).
   */
  batchSize?: number;
  /**
   * Avec `batchSize` : taille maximale d'un lot complété au segment le plus long (segments ×
   * longueur), en unités UTF-16. Défaut : sans limite.
   */
  batchChars?: number;
}

export const DEFAULT_NER_MODEL = "Xenova/distilbert-base-multilingual-cased-ner-hrl";
export const DEFAULT_LOCAL_MODEL_PATH = "/models/";
export const DEFAULT_MIN_SCORE = 0.5;
