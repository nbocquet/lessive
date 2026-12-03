/**
 * Outil de mesure de l'étape 7.3 de docs/pistes-performances.md (NER par lots, abandonnée) : seul
 * `compare-ner-devices.ts --batch` s'en sert. Ni le CLI, ni l'application web, ni le moteur
 * `TransformersNerEngine` n'en dépendent ; le moteur livré reste un appel du modèle par segment.
 *
 * `createBatchingClassifier` : les segments demandés pendant un même tour de la boucle
 * d'événements sont triés par longueur puis découpés en lots d'au plus `maxBatch` segments et
 * `maxBatchChars` unités UTF-16 une fois complétés à la longueur du plus long (le pipeline complète
 * chaque lot au plus long : trier limite ce remplissage). Les lots partent l'un après l'autre,
 * jamais en parallèle. Aucun texte n'est retenu après la réponse.
 *
 * `recognizeInBatches` : même traitement que `recognizeSegments` (src/ner/postprocess.ts), mais
 * tous les segments d'un texte sont demandés sans attendre chaque réponse, pour être regroupés.
 *
 * Le résultat d'un segment diffère d'un appel isolé dès que le lot contient d'autres segments : avec
 * les poids q8, la quantification des activations est calculée sur tout le lot. L'écart, mesuré
 * dans docs/performances-cli.md (étape 7.3), est la raison principale de l'abandon.
 */
import type { AnalysisContext, Detection } from "../../src/core/types/index.ts";
import { filterContextualFalsePositives } from "../../src/ner/context-filter.ts";
import { DEFAULT_MIN_SCORE } from "../../src/ner/options.ts";
import {
  buildDetections,
  dedupeSpans,
  groupRawTokens,
  locateGroups,
  segmentText,
  type Classifier,
  type NerSpan,
  type RawToken,
} from "../../src/ner/postprocess.ts";

/** Appel du modèle sur plusieurs segments ; une liste de jetons bruts par segment, dans l'ordre. */
export type BatchRunner = (texts: string[]) => Promise<readonly (readonly RawToken[])[]>;

export interface BatchingClassifierOptions {
  /** Nombre maximal de segments par appel du modèle (entier ≥ 1). */
  maxBatch: number;
  /**
   * Taille maximale d'un lot complété (nombre de segments × longueur du plus long), en unités
   * UTF-16. Un segment plus long que cette limite part seul. Défaut : sans limite.
   */
  maxBatchChars?: number;
  /** Programme le vidage de la file ; défaut : `setImmediate`, ou `setTimeout(0)` à défaut. */
  schedule?: (callback: () => void) => void;
}

interface Pending {
  text: string;
  resolve: (tokens: readonly RawToken[]) => void;
  reject: (error: unknown) => void;
}

const defaultSchedule = (callback: () => void): void => {
  const immediate = (globalThis as { setImmediate?: (cb: () => void) => void }).setImmediate;
  if (immediate) immediate(callback);
  else setTimeout(callback, 0);
};

/** Découpe une file triée par longueur croissante en lots bornés. */
export function planBatches<T extends { text: string }>(
  sorted: readonly T[],
  maxBatch: number,
  maxBatchChars = Number.POSITIVE_INFINITY,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  for (const item of sorted) {
    // Trié par longueur croissante : le dernier ajouté est le plus long du lot.
    const padded = (current.length + 1) * item.text.length;
    if (current.length > 0 && (current.length >= maxBatch || padded > maxBatchChars)) {
      batches.push(current);
      current = [];
    }
    current.push(item);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** Classifieur qui regroupe les demandes reçues pendant un même tour de boucle. */
export function createBatchingClassifier(
  run: BatchRunner,
  options: BatchingClassifierOptions,
): Classifier {
  const { maxBatch, maxBatchChars, schedule = defaultSchedule } = options;
  if (!Number.isInteger(maxBatch) || maxBatch < 1) {
    throw new RangeError("La taille de lot doit être un entier d'au moins 1.");
  }
  if (maxBatchChars !== undefined && !(maxBatchChars > 0)) {
    throw new RangeError("La taille maximale d'un lot doit être positive.");
  }
  let queue: Pending[] = [];
  let scheduled = false;

  const drain = async (): Promise<void> => {
    while (queue.length > 0) {
      const taken = queue;
      queue = [];
      // Tri stable : à longueur égale, l'ordre d'arrivée est conservé.
      const sorted = [...taken].sort((a, b) => a.text.length - b.text.length);
      for (const batch of planBatches(sorted, maxBatch, maxBatchChars)) {
        try {
          const results = await run(batch.map((p) => p.text));
          if (results.length !== batch.length) throw new Error("BATCH_SIZE_MISMATCH");
          batch.forEach((p, i) => p.resolve(results[i] as readonly RawToken[]));
        } catch (error) {
          for (const p of batch) p.reject(error);
        }
      }
    }
    scheduled = false;
  };

  return (text) =>
    new Promise<readonly RawToken[]>((resolve, reject) => {
      queue.push({ text, resolve, reject });
      if (!scheduled) {
        scheduled = true;
        schedule(() => void drain());
      }
    });
}

/**
 * Détections NER d'un texte, comme `TransformersNerEngine.recognize` avec ses options par défaut
 * (segments de 1 000 unités, recouvrement de 100, score minimal 0,5), segments demandés ensemble.
 */
export async function recognizeInBatches(
  text: string,
  classify: Classifier,
  modelLabel: string,
  nextId: AnalysisContext["nextId"],
): Promise<Detection[]> {
  const segments = segmentText(text).filter((segment) => segment.text.trim() !== "");
  const results = await Promise.all(segments.map((segment) => classify(segment.text)));
  const all: NerSpan[] = [];
  segments.forEach((segment, i) => {
    const { spans } = locateGroups(segment.text, groupRawTokens(results[i] as readonly RawToken[]));
    for (const s of spans) {
      if (s.score < DEFAULT_MIN_SCORE) continue;
      all.push({ ...s, start: s.start + segment.offset, end: s.end + segment.offset });
    }
  });
  return buildDetections(
    filterContextualFalsePositives(text, dedupeSpans(all)),
    modelLabel,
    nextId,
  );
}
