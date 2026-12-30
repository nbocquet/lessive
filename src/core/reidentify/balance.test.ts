import { describe, expect, it } from "vitest";
import { createSession } from "../mapping/session.ts";
import type { TransformResult } from "../types/index.ts";
import { sentPseudonyms, tokenBalance } from "./balance.ts";
import { reidentify } from "./reidentify.ts";

function setup() {
  const session = createSession();
  // Ordre voulu : l'organisation d'abord, pour vérifier que les personnes remontent.
  session.resolve("Société Factice", "ORGANIZATION");
  session.resolve("Mme Alice Exemple", "PERSON");
  session.resolve("Bruno Inventé", "PERSON");
  const sent = ["ORGANISATION_001", "PERSONNE_001", "PERSONNE_002"];
  const balance = (response: string) => tokenBalance(sent, response, reidentify(response, session));
  return { session, sent, balance };
}

describe("tokenBalance", () => {
  it("ne trouve aucun disparu dans une réponse complète, variantes comprises", () => {
    const { balance, sent } = setup();
    const b = balance("personne_001, PERSON_002 et [ORGANISATION_001] de nouveau PERSONNE_001.");
    expect(b).toEqual({
      sent,
      found: sent,
      deformed: [],
      glued: [],
      missing: [],
      unknown: [],
    });
  });

  it("liste les repères omis, les personnes en premier", () => {
    const { balance } = setup();
    expect(balance("Rien à signaler.").missing).toEqual([
      "PERSONNE_001",
      "PERSONNE_002",
      "ORGANISATION_001",
    ]);
    expect(balance("PERSONNE_001 seule.").missing).toEqual(["PERSONNE_002", "ORGANISATION_001"]);
  });

  it("signale comme disparu le second de deux repères fusionnés", () => {
    const { balance } = setup();
    expect(balance("PERSONNE_001/002, ORGANISATION_001.").missing).toEqual(["PERSONNE_002"]);
  });

  it("compte un repère inventé comme inconnu, sans masquer le disparu", () => {
    const { balance } = setup();
    const b = balance("PERSONNE_001, PERSONNE_099 (PERSONNE_099), ORGANISATION_001.");
    expect(b.unknown).toEqual(["PERSONNE_099"]);
    expect(b.missing).toEqual(["PERSONNE_002"]);
  });

  it("range un repère déformé à part, pas parmi les disparus", () => {
    const { balance } = setup();
    const b = balance("PERSONNES_001, Person 2 et ORGANISATION_001.");
    expect(b.deformed).toEqual(["PERSONNE_001", "PERSONNE_002"]);
    expect(b.missing).toEqual([]);
    // Une forme reconnue ailleurs l'emporte.
    expect(balance("PERSONNE_001 puis PERSONNES_001.").deformed).toEqual([]);
  });

  it("tient pour présent un repère laissé en place : ambigu ou civilité contraire", () => {
    const session = createSession();
    session.resolve("Mme Alice Exemple", "PERSON");
    const civility = reidentify("M. PERSONNE_001 arrive.", session);
    expect(civility.civility).toHaveLength(1);
    expect(tokenBalance(["PERSONNE_001"], "M. PERSONNE_001 arrive.", civility).missing).toEqual([]);

    const merged = createSession();
    const a = merged.resolve("Alice Exemple", "PERSON");
    const b = merged.resolve("Bruno Factice", "PERSON");
    const c = merged.resolve("Carole Demo", "PERSON");
    merged.merge(b.id, c.id);
    merged.merge(a.id, b.id);
    merged.split(a.id, "Carole Demo");
    const response = `${b.pseudonym} confirme.`;
    const ambiguous = reidentify(response, merged);
    expect(ambiguous.ambiguous).toHaveLength(1);
    expect(tokenBalance([b.pseudonym], response, ambiguous).found).toEqual([b.pseudonym]);
  });

  it("met à part un repère collé à un mot : ni retrouvé, ni disparu", () => {
    const { balance } = setup();
    const b = balance("HYPERPERSONNE_001 et ORGANISATION_001.");
    expect(b.glued).toEqual(["PERSONNE_001"]);
    expect(b.found).toEqual(["ORGANISATION_001"]);
    expect(b.missing).toEqual(["PERSONNE_002"]);
    expect(balance("refPERSONNE_0019").missing).toContain("PERSONNE_001");
  });
});

describe("sentPseudonyms", () => {
  const result = (text: string, replaced: string[] = []): TransformResult => ({
    text,
    errors: [],
    applied: replaced.map((p) => ({
      detectionId: p,
      replacement: p,
      entityType: "PERSON",
      operator: "pseudonymize",
      originalStart: 0,
      originalEnd: 1,
      outputStart: text.indexOf(p),
      outputEnd: text.indexOf(p) + p.length,
    })),
  });

  it("retient les repères écrits et recopiés, pas toute la session ni les inconnus", () => {
    const { session } = setup();
    const text = "PERSONNE_001 et PERSONNE_001 ; gabarit PERSONNE_099.";
    expect(sentPseudonyms(result(text, ["PERSONNE_001"]), session)).toEqual(["PERSONNE_001"]);
    expect(sentPseudonyms(result("déjà là : PERSONNE_002"), session)).toEqual(["PERSONNE_002"]);
    expect(sentPseudonyms(result("aucun repère"), session)).toEqual([]);
  });

  it("limite à une sélection, sans les repères coupés", () => {
    const { session } = setup();
    const text = "PERSONNE_001 puis PERSONNE_002.";
    const r = result(text, ["PERSONNE_001", "PERSONNE_002"]);
    expect(sentPseudonyms(r, session, { start: 0, end: text.length - 3 })).toEqual([
      "PERSONNE_001",
    ]);
    expect(sentPseudonyms(r, session, { start: 3, end: text.length })).toEqual(["PERSONNE_002"]);
  });

  it("compte un repère sélectionné sans ses crochets, pas un repère au chiffre coupé", () => {
    const { session } = setup();
    for (const [open, close] of [
      ["[", "]"],
      ["[[ ", " ]]"],
      ["⟦", "⟧"],
    ]) {
      const text = `${open}PERSONNE_001${close} et un texte`;
      const start = open!.length;
      const end = start + "PERSONNE_001".length;
      expect(sentPseudonyms(result(text), session, { start, end })).toEqual(["PERSONNE_001"]);
      expect(sentPseudonyms(result(text), session, { start, end: end - 1 })).toEqual([]);
      expect(sentPseudonyms(result(text), session)).toEqual(["PERSONNE_001"]);
    }
  });
});
