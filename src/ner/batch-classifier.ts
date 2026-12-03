/**
 * Regroupement des segments en lots pour le pipeline `token-classification` (étape 7.3 de
 * docs/pistes-performances.md, abandonnée : le CLI et l'application web ne s'en servent pas ; seul
 * `scripts/perf/compare-ner-devices.ts --batch` l'active, pour que la mesure reste reproductible).
 * Le contrat `NerEngine.recognize` reste inchangé (R11) : chaque
 * appel du classifieur rend une promesse, mais les segments demandés pendant un même tour de la
 * boucle d'événements sont envoyés ensemble au modèle.
 *
 * Les segments en attente sont triés par longueur puis découpés en lots d'au plus `maxBatch`
 * segments et `maxBatchChars` unités UTF-16 une fois complétés à la longueur du plus long (le
 * pipeline complète chaque lot au plus long : trier limite ce remplissage). Les lots partent l'un
 * après l'autre, jamais en parallèle. Aucun texte n'est retenu après la réponse.
 *
 * Le résultat d'un segment ne dépend pas de l'ordre des réponses, mais il diffère d'un appel isolé
 * dès que le lot contient d'autres segments : avec les poids q8, la quantification des activations
 * est calculée sur tout le lot. L'écart, mesuré dans docs/performances-cli.md (étape 7.3), est la
 * raison principale de l'abandon.
 */
import type { Classifier, RawToken } from "./postprocess.ts";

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
