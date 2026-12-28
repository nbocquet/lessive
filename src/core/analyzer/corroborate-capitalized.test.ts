import { describe, expect, it } from "vitest";
import type { Detection } from "../types/index.ts";
import {
  CAPITALIZED_CORROBORATION_BOOST,
  corroborateCapitalized,
} from "./corroborate-capitalized.ts";

// Noms inventés (R10).
const TEXT = "Merci à Oumou Diakhaté et à Saint-Maurice.";

function det(start: number, end: number, extra: Partial<Detection> = {}): Detection {
  return {
    id: `d${start}`,
    start,
    end,
    entityType: "PERSON",
    score: 0.45,
    recognizerId: "pk/prenoms",
    packId: "pk",
    source: "dictionary",
    explanation: ["dictionnaire"],
    ...extra,
  };
}
const caps = (start: number, end: number, score = 0.45) =>
  det(start, end, {
    recognizerId: "pk/majuscules",
    source: "pattern",
    explanation: ["suite"],
    score,
  });
const isCaps = (d: Detection) => d.recognizerId === "pk/majuscules";

describe("corroborateCapitalized", () => {
  it("rehausse une suite qui contient un prénom ou un nom plus court", () => {
    const suite = caps(8, 22); // « Oumou Diakhaté »
    const [out, prenom] = corroborateCapitalized(TEXT, [suite, det(8, 13)], isCaps);
    expect(out?.score).toBe(0.45 + CAPITALIZED_CORROBORATION_BOOST);
    expect(out?.explanation).toHaveLength(2);
    expect(out?.explanation.join(" ")).not.toContain("Oumou");
    expect(prenom?.score).toBe(0.45);
    expect(suite.score).toBe(0.45); // entrée non modifiée
  });

  it("ignore une détection d'un autre type, de même étendue ou hors de la suite", () => {
    const suite = caps(8, 22);
    const others = [det(8, 13, { entityType: "LOCATION" }), det(8, 22), det(20, 30), det(0, 5)];
    const [out] = corroborateCapitalized(TEXT, [suite, ...others], isCaps);
    expect(out?.score).toBe(0.45);
  });

  it("ne corrobore pas un mot composé seul par l'une de ses parties", () => {
    const start = TEXT.indexOf("Saint-Maurice");
    const mot = caps(start, start + "Saint-Maurice".length);
    const [out] = corroborateCapitalized(TEXT, [mot, det(start + 6, mot.end)], isCaps);
    expect(out?.score).toBe(0.45);
  });

  it("plafonne le score à 1", () => {
    const suite = { ...caps(8, 22), score: 0.95 };
    const [out] = corroborateCapitalized(TEXT, [suite, det(14, 22)], isCaps);
    expect(out?.score).toBe(1);
  });

  it("donne au nom entier le score de la suite sans tête si la tête est un prénom", () => {
    const t = "Maria de Montclar Pereira a signé.";
    const full = caps(0, 25, 0.35); // pénalité de début de phrase
    const tail = caps(9, 25); // « Montclar Pereira »
    const [outFull, outTail] = corroborateCapitalized(
      t,
      [full, tail, det(0, 5), det(18, 25)],
      isCaps,
    );
    expect(outTail?.score).toBe(0.45 + CAPITALIZED_CORROBORATION_BOOST);
    expect(outFull?.score).toBe(outTail?.score); // la suite courte reste candidate
    expect(outFull?.explanation.join(" ")).not.toMatch(/Maria|Pereira/u);
  });

  it("n'aligne pas le score quand le mot de tête n'est pas un nom (« Rapport de … »)", () => {
    const t = "Rapport de Jean-Pierre de La Fontaine";
    const full = caps(0, 37, 0.35);
    const tail = caps(11, 37);
    const [outFull, outTail] = corroborateCapitalized(t, [full, tail, det(11, 22)], isCaps);
    expect(outTail?.score).toBe(0.45 + CAPITALIZED_CORROBORATION_BOOST);
    expect(outFull?.score).toBe(0.35 + CAPITALIZED_CORROBORATION_BOOST);
    expect(outFull!.score).toBeLessThan(outTail!.score);
  });
});
