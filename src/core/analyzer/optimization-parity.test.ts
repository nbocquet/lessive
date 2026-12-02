/** Parité différentielle : mêmes règles, optimisations désactivées côté témoin. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundledPackDirs, loadPackDir } from "../../../packs/_tools/load.ts";
import { createSession } from "../mapping/index.ts";
import { PackRegistry } from "../registry/index.ts";
import { DictionaryRecognizer, PatternRecognizer } from "../recognizers/index.ts";
import { DICTIONARY_INPUTS } from "../recognizers/dictionary-input.ts";
import { transform } from "../transform/index.ts";
import type { Language, TransformPlan } from "../types/index.ts";
import { createAnalyzer, type AnalyzeOptions } from "./analyzer.ts";

interface Case {
  id: string;
  text: string;
  language?: Language;
  enableRules?: string[];
}

const dirs = bundledPackDirs();
const packs = dirs.map(loadPackDir);
const pairs = new Map<string, ReturnType<typeof makePair>>();
function makePair(optional: readonly string[]) {
  const registry = new PackRegistry();
  for (const pack of packs) registry.register(pack);
  registry.setPackEnabled("dates", true);
  for (const globalId of optional) {
    const [pack, rule] = globalId.split("/");
    registry.setRuleEnabled(pack!, rule!, true);
  }
  const optimized = createAnalyzer(registry.activeRules());
  const reference = createAnalyzer(registry.activeRules());
  for (const r of reference.recognizers) {
    if (r instanceof PatternRecognizer) {
      // Témoin : lance systématiquement le motif natif, sans préfiltre.
      Reflect.set(r, "prefilter", undefined);
    } else if (r instanceof DictionaryRecognizer) {
      const analyze = r.analyze.bind(r);
      r.analyze = (text, ctx) => {
        // Témoin : chaque dictionnaire replie et découpe son entrée séparément.
        const local = { ...ctx };
        Reflect.deleteProperty(local, DICTIONARY_INPUTS);
        return analyze(text, local);
      };
    }
  }
  return { optimized, reference };
}
function pair(optional: readonly string[] = []) {
  const key = [...optional].sort().join(",");
  let value = pairs.get(key);
  if (!value) pairs.set(key, (value = makePair(optional)));
  return value;
}

const plans: TransformPlan[] = [
  { mode: "masking", defaultOperator: "categorize" },
  { mode: "pseudonymization", defaultOperator: "pseudonymize" },
];
async function compare(c: Case, extra: AnalyzeOptions = {}) {
  const { optimized, reference } = pair(c.enableRules);
  const options = { ...(c.language ? { language: c.language } : {}), ...extra };
  const left = await reference.analyze(c.text, options);
  const right = await optimized.analyze(c.text, options);
  expect(right, c.id).toEqual(left);
  for (const plan of plans) {
    expect(transform(c.text, right.detections, plan, createSession()), c.id).toEqual(
      transform(c.text, left.detections, plan, createSession()),
    );
  }
}

describe("parité des optimisations du moteur", () => {
  it("conserve résultats complets et transformations sur tous les cas de packs", async () => {
    for (const dir of dirs) {
      for (const file of ["cases.json", "cross.json"]) {
        const path = join(dir, "tests", file);
        if (!existsSync(path)) continue;
        const cases = (JSON.parse(readFileSync(path, "utf8")) as { cases: Case[] }).cases;
        for (const c of cases) await compare(c);
      }
    }
    const cross = new URL("../../../packs/_tools/cross-cases.json", import.meta.url);
    for (const c of (JSON.parse(readFileSync(cross, "utf8")) as { cases: Case[] }).cases) {
      await compare(c);
    }
  });

  it("conserve UTF-16, URL décodée, variante EMAIL, texte long et corrections manuelles", async () => {
    const texts = [
      "😀 Hélène œuvre ﬃ Straße 東京 عربية Zoé İstanbul e\u0301 fin",
      "/r?name=H%C3%A9l%C3%A8ne+Durand&email=compte+alias%40example.org&ip=2001%3Adb8%3A%3A1",
      "😀 Été : 2026-12-01T22:03:04.123Z contact=compte@example.org",
      "œuvre 東京 😀 ".repeat(1000) + " 2026-12-01 198.18.0.1",
    ];
    for (const [i, text] of texts.entries()) await compare({ id: `unicode-${i}`, text });
    const text = "😀 Hélène Durand contacte compte@example.org";
    await compare(
      { id: "manual", text },
      {
        manual: [
          {
            id: "m-original",
            start: 3,
            end: 16,
            entityType: "PERSON",
            score: 1,
            recognizerId: "manual",
            packId: "manual",
            source: "manual",
            explanation: ["ajout manuel synthétique"],
          },
        ],
      },
    );
    for (let i = 0; i < 300; i++) {
      await compare({
        id: `log-${i}`,
        text: `2026-12-01T22:${String(i % 60).padStart(2, "0")}:01.123Z INFO user=compte${i} email=compte${i}@example.org ip=198.18.${i % 256}.1`,
      });
    }
  });

  it("préserve concurrence et annulation de l'analyseur entier", async () => {
    const { optimized, reference } = pair();
    const texts = ["😀 Hélène Durand", "compte@example.org", "/?email=a+alias%40example.org"];
    expect(await Promise.all(texts.map((text) => optimized.analyze(text)))).toEqual(
      await Promise.all(texts.map((text) => reference.analyze(text))),
    );
    for (const analyzer of [reference, optimized]) {
      await expect(
        analyzer.analyze(texts[0]!, { signal: AbortSignal.abort() }),
      ).rejects.toMatchObject({
        name: "AbortError",
      });
    }
  });
});
