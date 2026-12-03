import { describe, expect, it, vi } from "vitest";
import { createBatchingClassifier, planBatches } from "./batch-classifier.ts";
import type { RawToken } from "./postprocess.ts";

/** Jeton factice qui rappelle la longueur du segment reçu (aucune valeur de texte). */
const tokensFor = (text: string): RawToken[] => [
  { entity: "I-PER", word: "x", score: text.length / 1000, index: 1 },
];

function recorder() {
  const batches: string[][] = [];
  let active = 0;
  let maxActive = 0;
  const run = vi.fn(async (texts: string[]) => {
    batches.push(texts);
    maxActive = Math.max(maxActive, ++active);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    active--;
    return texts.map(tokensFor);
  });
  return { run, batches, maxActive: () => maxActive };
}

describe("planBatches", () => {
  const items = (lengths: number[]) => lengths.map((n) => ({ text: "x".repeat(n) }));
  const sizes = (batches: { text: string }[][]) => batches.map((b) => b.map((i) => i.text.length));

  it("découpe par nombre de segments", () => {
    expect(sizes(planBatches(items([1, 2, 3, 4, 5]), 2))).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("borne la taille complétée au plus long segment du lot", () => {
    // 3 × 30 = 90 > 80 : le troisième segment ouvre un nouveau lot.
    expect(sizes(planBatches(items([10, 20, 30, 30, 100]), 8, 80))).toEqual([
      [10, 20],
      [30, 30],
      [100],
    ]);
  });
});

describe("createBatchingClassifier", () => {
  it("regroupe les demandes d'un même tour, triées par longueur, et rend chacune à son appelant", async () => {
    const { run, batches } = recorder();
    const classify = createBatchingClassifier(run, { maxBatch: 8 });
    const texts = ["ccc", "a", "bbbbb", "dd"];
    const results = await Promise.all(texts.map((t) => classify(t)));
    expect(batches).toEqual([["a", "dd", "ccc", "bbbbb"]]);
    expect(results.map((r) => r[0]!.score * 1000)).toEqual([3, 1, 5, 2]);
  });

  it("respecte la taille de lot et n'appelle jamais le modèle en parallèle", async () => {
    const { run, batches, maxActive } = recorder();
    const classify = createBatchingClassifier(run, { maxBatch: 3 });
    const texts = Array.from({ length: 10 }, (_, i) => "x".repeat(i + 1));
    const results = await Promise.all(texts.map((t) => classify(t)));
    expect(batches.map((b) => b.length)).toEqual([3, 3, 3, 1]);
    expect(maxActive()).toBe(1);
    expect(results.map((r) => Math.round(r[0]!.score * 1000))).toEqual(texts.map((t) => t.length));
  });

  it("traite dans un lot suivant les demandes arrivées pendant un appel", async () => {
    const { run, batches } = recorder();
    const classify = createBatchingClassifier(run, { maxBatch: 8 });
    const first = classify("un");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const second = Promise.all([classify("deux"), classify("trois")]);
    await Promise.all([first, second]);
    expect(batches).toEqual([["un"], ["deux", "trois"]]);
    // La file est vide : une nouvelle demande programme un nouveau vidage.
    await classify("quatre");
    expect(batches).toHaveLength(3);
  });

  it("rejette seulement les demandes du lot en échec", async () => {
    const classify = createBatchingClassifier(
      async (texts) => {
        if (texts.includes("ko")) throw new Error("ECHEC_SYNTHETIQUE");
        return texts.map(tokensFor);
      },
      { maxBatch: 1 },
    );
    const [ok, ko] = await Promise.allSettled([classify("ok"), classify("ko")]);
    expect(ok.status).toBe("fulfilled");
    expect(ko.status).toBe("rejected");
  });

  it("rejette un lot dont le nombre de réponses ne correspond pas", async () => {
    const classify = createBatchingClassifier(async () => [], { maxBatch: 4 });
    await expect(classify("texte")).rejects.toThrow("BATCH_SIZE_MISMATCH");
  });

  it("refuse une taille de lot invalide", () => {
    const run = async () => [];
    expect(() => createBatchingClassifier(run, { maxBatch: 0 })).toThrow(RangeError);
    expect(() => createBatchingClassifier(run, { maxBatch: 1.5 })).toThrow(RangeError);
    expect(() => createBatchingClassifier(run, { maxBatch: 2, maxBatchChars: 0 })).toThrow(
      RangeError,
    );
  });
});
