import { describe, expect, it } from "vitest";
import { findPseudonymsInOriginal, findSuspectTokens, findTokens } from "./tokens.ts";
import { createSession } from "../mapping/session.ts";

describe("recouvrement des repères d'origine", () => {
  it("accepte des détections non triées, imbriquées et adjacentes sans modifier l'entrée", () => {
    const text = "PERSONNE_001 PERSONNE_002 PERSONNE_003 PERSONNE_004";
    const detections = [
      { start: 26, end: 38 },
      { start: 0, end: 4 },
      { start: 4, end: 12 },
      { start: 2, end: 3 },
    ];
    const before = structuredClone(detections);
    expect(findPseudonymsInOriginal(text, detections).map((t) => t.canonical)).toEqual([
      "PERSONNE_002",
      "PERSONNE_004",
    ]);
    expect(detections).toEqual(before);
  });

  it("signale seulement les suspects hors des zones reconnues, même si les zones ne sont pas triées", () => {
    const session = createSession();
    session.resolve("Paul Favre", "PERSON");
    const text = "PERSONNE_001 PERSONNES_001 PERSONNE_001";
    expect(
      findSuspectTokens(text, session, findTokens(text, session).reverse()).map((t) => t.start),
    ).toEqual([13]);
  });
});
