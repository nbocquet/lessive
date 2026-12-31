import { describe, expect, it } from "vitest";
import type { AnalysisContext, Detection } from "../types/index.ts";
import { mergeAdjacentPersons, preferFullNames } from "./merge-persons.ts";

let n = 0;
const ctx: AnalysisContext = { nextId: () => `m${++n}` };

function person(text: string, value: string, score: number, from = 0): Detection {
  const start = text.indexOf(value, from);
  return {
    id: `p${start}`,
    start,
    end: start + value.length,
    entityType: "PERSON",
    score,
    recognizerId: "lang-fr-en/prenoms",
    packId: "lang-fr-en",
    source: "dictionary",
    explanation: ["dictionnaire"],
  };
}

describe("mergeAdjacentPersons", () => {
  it("réunit prénom et nom séparés par une espace", () => {
    const t = "Hier, Claire Müller a appelé.";
    const out = mergeAdjacentPersons(t, [person(t, "Claire", 0.45), person(t, "Müller", 0.4)], ctx);
    expect(out).toHaveLength(1);
    expect(t.slice(out[0]!.start, out[0]!.end)).toBe("Claire Müller");
    expect(out[0]!.score).toBeCloseTo(0.8);
  });

  it("réunit une suite de trois éléments", () => {
    const t = "Anne Marie Dubois";
    const out = mergeAdjacentPersons(
      t,
      [person(t, "Anne", 0.45), person(t, "Marie", 0.45), person(t, "Dubois", 0.4)],
      ctx,
    );
    expect(out.map((d) => t.slice(d.start, d.end))).toEqual(["Anne Marie Dubois"]);
  });

  it("ne réunit pas à travers une ponctuation, un mot ou un retour à la ligne", () => {
    for (const t of ["Claire, Müller", "Claire et Müller", "Claire\nMüller"]) {
      const out = mergeAdjacentPersons(
        t,
        [person(t, "Claire", 0.45), person(t, "Müller", 0.4)],
        ctx,
      );
      expect(out, t).toEqual([]);
    }
  });

  it("ignore les autres types et les détections isolées", () => {
    const t = "Claire Genève";
    const loc: Detection = { ...person(t, "Genève", 0.6), entityType: "LOCATION" };
    expect(mergeAdjacentPersons(t, [person(t, "Claire", 0.45), loc], ctx)).toEqual([]);
  });

  it("ne cite aucune valeur dans l'explication", () => {
    const t = "Claire Müller";
    const out = mergeAdjacentPersons(t, [person(t, "Claire", 0.45), person(t, "Müller", 0.4)], ctx);
    expect(JSON.stringify(out)).not.toMatch(/Claire|Müller/);
  });

  it("source mixte : recognizerId neutre, source et packId du premier élément", () => {
    const t = "Claire Müller";
    const ner: Detection = {
      ...person(t, "Müller", 0.9),
      recognizerId: "ner/fake",
      packId: "ner",
      source: "ner",
    };
    const out = mergeAdjacentPersons(t, [person(t, "Claire", 0.45), ner], ctx);
    expect(out).toHaveLength(1);
    expect(out[0]!.recognizerId).toBe("core/adjacent-persons");
    expect(out[0]!.source).toBe("dictionary");
    expect(out[0]!.packId).toBe("lang-fr-en");
  });

  it("même source : garde le recognizerId du premier", () => {
    const t = "Claire Müller";
    const out = mergeAdjacentPersons(t, [person(t, "Claire", 0.45), person(t, "Müller", 0.4)], ctx);
    expect(out[0]!.recognizerId).toBe("lang-fr-en/prenoms");
  });
});

describe("preferFullNames (#98)", () => {
  const ner = (text: string, value: string, score: number): Detection => ({
    ...person(text, value, score),
    recognizerId: "ner/fake",
    packId: "ner",
    source: "ner",
  });
  const scores = (text: string, detections: Detection[]) =>
    preferFullNames(text, detections).map((d) => d.score);

  it("donne au nom complet du modèle le score de son morceau mieux noté", () => {
    const t = "Hier, Claire Martin arrive.";
    const input = [ner(t, "Claire Martin", 0.72), person(t, "Martin", 0.8)];
    const out = preferFullNames(t, input);
    expect(out.map((d) => d.score)).toEqual([0.8, 0.8]);
    expect(out[0]!.explanation).toHaveLength(2);
    expect(JSON.stringify(out)).not.toMatch(/Claire|Martin/);
    // Entrée intacte.
    expect(input[0]!.score).toBe(0.72);
  });

  it("vaut aussi pour un nom composé, à particule ou aux espaces insécables", () => {
    for (const [name, part] of [
      ["Anne-Marie Favre-Müller", "Favre-Müller"],
      ["Rose de La Tour", "Rose"],
      ["Élodie\u00a0D’Épinay", "D’Épinay"],
    ] as const) {
      const t = `${name} arrive.`;
      expect(scores(t, [ner(t, name, 0.6), person(t, part, 0.8)]), name).toEqual([0.8, 0.8]);
    }
  });

  it("laisse un titre lisible : « Mme Martin » ne prend pas le score de « Martin »", () => {
    for (const title of ["Mme", "M.", "Dre", "Pr. Dr"]) {
      const t = `${title} Martin`;
      expect(scores(t, [ner(t, t, 0.7), person(t, "Martin", 0.8)]), title).toEqual([0.7, 0.8]);
    }
  });

  it("ne renforce ni deux personnes, ni une suite avec ponctuation ou chiffre", () => {
    for (const t of ["Claire et Paul Martin", "Claire, Martin", "Claire 2 Martin"]) {
      expect(scores(t, [ner(t, t, 0.6), person(t, "Martin", 0.8)]), t).toEqual([0.6, 0.8]);
    }
  });

  it("ne touche ni aux autres types, ni aux autres sources, ni face à un ajout manuel", () => {
    const t = "Claire Martin";
    const part = person(t, "Martin", 0.8);
    const org: Detection = { ...ner(t, t, 0.6), entityType: "ORGANIZATION" };
    expect(scores(t, [org, part])).toEqual([0.6, 0.8]);
    expect(scores(t, [person(t, t, 0.6), part])).toEqual([0.6, 0.8]);
    expect(scores(t, [ner(t, t, 0.6), { ...part, source: "manual", score: 1 }])).toEqual([0.6, 1]);
  });
});
