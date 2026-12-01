import { createAnalyzer } from "../analyzer/analyzer.ts";
import type { ActiveRule } from "../registry/index.ts";
import { describe, expect, it } from "vitest";
import {
  DictionaryInput,
  DictionaryInputs,
  DICTIONARY_INPUTS,
  type DictionaryAnalysisContext,
} from "./dictionary-input.ts";
import { DictionaryRecognizer } from "./dictionary-recognizer.ts";
import type { DictionaryRule } from "../types/index.ts";

const context = (inputs?: DictionaryInputs): DictionaryAnalysisContext => {
  let id = 0;
  return { nextId: () => `d${++id}`, ...(inputs ? { [DICTIONARY_INPUTS]: inputs } : {}) };
};

function recognizer(caseSensitive: boolean): DictionaryRecognizer {
  const rule: DictionaryRule = {
    kind: "dictionary",
    id: "names",
    entityType: "PERSON",
    score: 0.6,
    terms: ["Hélène", "œuvre", "ffi", "Straße", "東京", "عربية", "Zoé", "İstanbul"],
    caseSensitive,
  };
  return new DictionaryRecognizer(rule, "test");
}

describe("vues partagées des dictionnaires", () => {
  it("partage chaque mode et sépare les analyses et modes de casse", () => {
    const input = new DictionaryInput("Été 😀 œuvre café");
    expect(input.forCase(true)).toBe(input.forCase(true));
    expect(input.forCase(false)).toBe(input.forCase(false));
    expect(input.forCase(true)).not.toBe(input.forCase(false));
    expect(new DictionaryInput(input.text).forCase(true)).not.toBe(input.forCase(true));
    const inputs = new DictionaryInputs();
    expect(inputs.forText(input.text)).toBe(inputs.forText(input.text));
    expect(inputs.forText(input.text)).not.toBe(inputs.forText("autre texte"));
  });

  it("conserve résultats complets et positions sur les écritures Unicode", async () => {
    const text = "😀 HÉLÈNE Hélène œuvre ﬃ Straße 東京 عربية Zoé İstanbul fin";
    const inputs = new DictionaryInputs();
    for (const sensitive of [false, true]) {
      const r = recognizer(sensitive);
      const alone = await r.analyze(text, context());
      expect(await r.analyze(text, context(inputs))).toEqual(alone);
      for (const d of alone) expect(text.slice(d.start, d.end).length).toBeGreaterThan(0);
    }
  });

  it("sépare les textes et préserve la concurrence", async () => {
    const r = recognizer(false);
    const a = "😀 œuvre";
    const b = "Hélène Zoé";
    const [left, right] = await Promise.all([
      r.analyze(a, context(new DictionaryInputs())),
      r.analyze(b, context(new DictionaryInputs())),
    ]);
    expect(left).toEqual(await r.analyze(a, context()));
    expect(right).toEqual(await r.analyze(b, context()));
    expect(await r.analyze(b, context(new DictionaryInputs()))).toEqual(right);
  });

  it("respecte l'annulation même avec une vue déjà préparée", async () => {
    const text = "Hélène ".repeat(200);
    const inputs = new DictionaryInputs();
    inputs.forText(text).forCase(true);
    const signal = AbortSignal.abort();
    await expect(
      recognizer(false).analyze(text, { ...context(inputs), signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
  it("isole les analyses simultanées et la variante EMAIL des URL décodées", async () => {
    const rules: ActiveRule[] = [
      {
        globalId: "test/names",
        packId: "test",
        rule: {
          kind: "dictionary",
          id: "names",
          entityType: "PERSON",
          score: 0.9,
          terms: ["Hélène", "œuvre"],
        },
      },
      {
        globalId: "test/exact",
        packId: "test",
        rule: {
          kind: "dictionary",
          id: "exact",
          entityType: "LOCATION",
          score: 0.8,
          terms: ["Zoé"],
          caseSensitive: true,
        },
      },
      {
        globalId: "test/mail",
        packId: "test",
        rule: {
          kind: "dictionary",
          id: "mail",
          entityType: "EMAIL",
          score: 0.9,
          terms: ["compte+alias@example.org"],
        },
      },
    ];
    const analyzer = createAnalyzer(rules);
    const texts = [
      "😀 HÉLÈNE œuvre",
      "Zoé zoé",
      "/r?name=H%C3%A9l%C3%A8ne&email=compte+alias%40example.org",
      "漢字 عربية ﬃ",
    ];
    const sequential = [];
    for (const text of texts) sequential.push(await analyzer.analyze(text));
    expect(await Promise.all(texts.map((text) => analyzer.analyze(text)))).toEqual(sequential);
    const encoded = texts[2]!;
    expect(
      sequential[2]!.detections.some(
        (d) =>
          d.entityType === "EMAIL" &&
          encoded.slice(d.start, d.end) === "compte+alias%40example.org",
      ),
    ).toBe(true);
  });
});
