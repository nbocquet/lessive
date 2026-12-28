import { describe, expect, it } from "vitest";
import type { AnalysisContext, Detection } from "../types/index.ts";
import { JOINED_RECOGNIZER_ID, joinPersonParts } from "./join-persons.ts";

let n = 0;
const ctx: AnalysisContext = { nextId: () => `j${++n}` };
const CAPITALIZED = "lang-fr-en/noms-majuscules";
const isCapitalized = (d: Detection) => d.recognizerId === CAPITALIZED;

function det(text: string, value: string, extra: Partial<Detection> = {}, from = 0): Detection {
  const start = text.indexOf(value, from);
  return {
    id: `d${start}`,
    start,
    end: start + value.length,
    entityType: "PERSON",
    score: 0.95,
    recognizerId: "ner/test",
    packId: "ner",
    source: "ner",
    explanation: ["modèle"],
    ...extra,
  };
}

const spans = (text: string, ds: readonly Detection[]) => ds.map((d) => text.slice(d.start, d.end));

describe("joinPersonParts", () => {
  it("réunit deux morceaux voisins d'un même nom (« Van » + « der Berg »)", () => {
    const t = "Lettre de M. Van der Berg.";
    const a = det(t, "Van");
    const b = det(t, "der Berg");
    const out = joinPersonParts(t, [a, b], [], isCapitalized, ctx);
    expect(spans(t, out.kept)).toEqual(["Van der Berg"]);
    expect(out.kept[0]?.recognizerId).toBe(JOINED_RECOGNIZER_ID);
    expect(out.discarded.map((d) => d.supersededBy)).toEqual([out.kept[0]?.id, out.kept[0]?.id]);
  });

  it("réunit à travers un trait d'union ou une espace fine", () => {
    for (const [t, x, y] of [
      ["Rochat-Zbinden a signé.", "Rochat", "Zbinden"],
      ["Paul\u2009Favre a signé.", "Paul", "Favre"],
    ] as const) {
      const out = joinPersonParts(t, [det(t, x), det(t, y)], [], isCapitalized, ctx);
      expect(spans(t, out.kept), t).toEqual([t.slice(0, t.indexOf(" a "))]);
    }
  });

  it("étend une personne aux mots à majuscule accolés par un trait d'union", () => {
    const t = "| Nom | MARCHISET-DUBOSSON Solène |";
    const out = joinPersonParts(t, [det(t, "DUBOSSON Solène")], [], isCapitalized, ctx);
    expect(spans(t, out.kept)).toEqual(["MARCHISET-DUBOSSON Solène"]);
    const r = "Signé Marie-Claire Dubois-Ferrière.";
    const right = joinPersonParts(r, [det(r, "Marie-Claire Dubois")], [], isCapitalized, ctx);
    expect(spans(r, right.kept)).toEqual(["Marie-Claire Dubois-Ferrière"]);
  });

  it("n'étend ni à un mot en minuscules, ni à travers un tiret espacé, ni sur une voisine", () => {
    for (const t of ["Paul Favre-ci", "Paul Favre - Direction", "ex-Paul Favre"]) {
      const out = joinPersonParts(t, [det(t, "Paul Favre")], [], isCapitalized, ctx);
      expect(spans(t, out.kept), t).toEqual(["Paul Favre"]);
    }
    const t = "Genève-Paul Favre";
    const loc = det(t, "Genève", { entityType: "LOCATION" });
    const out = joinPersonParts(t, [loc, det(t, "Paul Favre")], [], isCapitalized, ctx);
    expect(spans(t, out.kept)).toEqual(["Genève", "Paul Favre"]);
  });

  it("ne réunit pas à travers une virgule, un mot ou un saut de ligne", () => {
    for (const t of [
      "Paul Favre, Claire Martin",
      "Paul Favre et Claire Martin",
      "Paul Favre\nClaire Martin",
    ]) {
      const out = joinPersonParts(
        t,
        [det(t, "Paul Favre"), det(t, "Claire Martin")],
        [],
        isCapitalized,
        ctx,
      );
      expect(out.kept, t).toHaveLength(2);
    }
  });

  it("ne touche ni aux noms par les majuscules (ADR 0006, point 5) ni aux ajouts manuels", () => {
    const t = "Rochat-Zbinden Salle-Rhône";
    const cap = det(t, "Rochat", { recognizerId: CAPITALIZED, source: "pattern" });
    const manual = det(t, "Zbinden", { source: "manual" });
    const out = joinPersonParts(t, [cap, manual], [], isCapitalized, ctx);
    expect(spans(t, out.kept)).toEqual(["Rochat", "Zbinden"]);
    const s = "Salle-Rhône Favre";
    const capOnly = det(s, "Rhône Favre", { recognizerId: CAPITALIZED, source: "pattern" });
    expect(spans(s, joinPersonParts(s, [capOnly], [], isCapitalized, ctx).kept)).toEqual([
      "Rhône Favre",
    ]);
  });

  it("ne cite aucune valeur dans les explications", () => {
    const t = "M. Van der Berg";
    const out = joinPersonParts(t, [det(t, "Van"), det(t, "der Berg")], [], isCapitalized, ctx);
    for (const d of [...out.kept, ...out.discarded]) {
      for (const e of d.explanation) expect(e).not.toMatch(/Van|Berg/u);
    }
  });
});

it("garde deux noms complets reliés par un tiret", () => {
  const text = "Participants : Nour Belkacem-Chinwe Adeyemi";
  const result = joinPersonParts(
    text,
    [det(text, "Nour Belkacem"), det(text, "Chinwe Adeyemi")],
    [],
    isCapitalized,
    ctx,
  );
  expect(spans(text, result.kept)).toEqual(["Nour Belkacem", "Chinwe Adeyemi"]);
});
