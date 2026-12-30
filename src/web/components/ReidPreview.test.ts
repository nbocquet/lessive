import { describe, expect, it } from "vitest";
import { createSession, reidentify, type InMemorySession } from "../../core/index.ts";
import {
  BALANCE_UNAVAILABLE,
  countLabel,
  prepareBalance,
  prepareReidentifyPreview,
} from "./ReidPreview.ts";

function setup() {
  const session = createSession();
  const person = session.resolve("Alice Exemple", "PERSON");
  const org = session.resolve("Société Factice", "ORGANIZATION");
  return { session, person, org };
}

describe("prepareReidentifyPreview", () => {
  it("découpe le texte et marque les noms remis", () => {
    const { session, person, org } = setup();
    const text = `Bonjour ${person.pseudonym}, ${org.pseudonym} vous répond. ${person.pseudonym} aussi.`;
    const preview = prepareReidentifyPreview(reidentify(text, session));
    expect(preview.segments.map((s) => s.text).join("")).toBe(
      "Bonjour Alice Exemple, Société Factice vous répond. Alice Exemple aussi.",
    );
    const marked = preview.segments.filter((s) => s.pseudonym !== undefined);
    expect(marked.map((s) => s.text)).toEqual([
      "Alice Exemple",
      "Société Factice",
      "Alice Exemple",
    ]);
    expect(preview.replacedCount).toBe(3);
    expect(preview.entityCount).toBe(2);
    expect(preview.unknownCount).toBe(0);
    expect(preview.ambiguousCount).toBe(0);
  });

  it("regroupe les jetons inconnus par pseudonyme", () => {
    const { session, person } = setup();
    const text = `${person.pseudonym}, PERSONNE_099 puis PERSONNE_099 et LIEU_007.`;
    const preview = prepareReidentifyPreview(reidentify(text, session));
    expect(preview.replacedCount).toBe(1);
    expect(preview.unknownCount).toBe(3);
    expect(preview.unknown).toEqual([
      { pseudonym: "PERSONNE_099", occurrences: 2 },
      { pseudonym: "LIEU_007", occurrences: 1 },
    ]);
  });

  it("signale les jetons ambigus après une scission partielle", () => {
    const session = createSession();
    const a = session.resolve("Alice Exemple", "PERSON");
    const b = session.resolve("Bruno Factice", "PERSON");
    const c = session.resolve("Carole Demo", "PERSON");
    session.merge(b.id, c.id);
    session.merge(a.id, b.id);
    session.split(a.id, "Bruno Factice");
    const preview = prepareReidentifyPreview(reidentify(`${b.pseudonym} a écrit.`, session));
    expect(preview.ambiguousCount).toBe(1);
    expect(preview.ambiguous[0]?.pseudonym).toBe(b.pseudonym);
    expect(preview.replacedCount).toBe(0);
    expect(preview.segments.map((s) => s.text).join("")).toBe(`${b.pseudonym} a écrit.`);
  });

  it("signale les repères du texte d'origine et les repères déformés, sans les remplacer", () => {
    const { session, person } = setup();
    (session as InMemorySession).noteOriginalPseudonyms([
      { canonical: "PERSONNE_099", underscore: true },
    ]);
    const text = `PERSONNE_099, ${person.pseudonym}s et ${person.pseudonym}e.`;
    const preview = prepareReidentifyPreview(reidentify(text, session));
    expect(preview.originalCount).toBe(1);
    expect(preview.original).toEqual([{ pseudonym: "PERSONNE_099", occurrences: 1 }]);
    expect(preview.suspectCount).toBe(1);
    expect(preview.suspect).toEqual([{ pseudonym: person.pseudonym, occurrences: 1 }]);
    expect(preview.unknownCount).toBe(0);
    // Le pluriel accolé reste un repère reconnu ; seule la forme à lettre accolée est suspecte.
    expect(preview.replacedCount).toBe(1);
  });

  it("signale un repère de la session recollé dans un texte suivant, remplacé (à vérifier)", () => {
    const { session, person } = setup();
    (session as InMemorySession).noteOriginalPseudonyms([
      { canonical: person.pseudonym, underscore: true },
    ]);
    const preview = prepareReidentifyPreview(reidentify(`${person.pseudonym} écrit.`, session));
    expect(preview.replacedCount).toBe(1);
    expect(preview.pastedCount).toBe(1);
    expect(preview.pasted).toEqual([{ pseudonym: person.pseudonym, occurrences: 1 }]);
    expect(preview.originalCount).toBe(0);
  });

  it("signale un repère précédé d'une civilité incompatible, sans le remplacer (#75)", () => {
    const session = createSession();
    const person = session.resolve("Mme Alice Exemple", "PERSON");
    const preview = prepareReidentifyPreview(
      reidentify(`M. ${person.pseudonym} et Mme ${person.pseudonym}.`, session),
    );
    expect(preview.civilityCount).toBe(1);
    expect(preview.civility).toEqual([{ pseudonym: person.pseudonym, occurrences: 1 }]);
    expect(preview.segments.map((s) => s.text).join("")).toBe(
      `M. ${person.pseudonym} et Mme Alice Exemple.`,
    );
  });

  it("renvoie un seul segment sans jeton, et aucun pour un texte vide", () => {
    const { session } = setup();
    expect(prepareReidentifyPreview(reidentify("Rien à remplacer.", session)).segments).toEqual([
      { text: "Rien à remplacer." },
    ]);
    expect(prepareReidentifyPreview(reidentify("", session)).segments).toEqual([]);
  });

  it("ne produit que des segments de texte (pas de balisage interprété)", () => {
    const { session, person } = setup();
    const text = `<img src=x onerror=alert(1)> ${person.pseudonym}`;
    const preview = prepareReidentifyPreview(reidentify(text, session));
    expect(preview.segments[0]?.text).toBe("<img src=x onerror=alert(1)> ");
  });
});

describe("countLabel", () => {
  it("accorde au singulier et au pluriel", () => {
    expect(countLabel(1, "jeton", "jetons")).toBe("1 jeton");
    expect(countLabel(0, "jeton", "jetons")).toBe("0 jetons");
    expect(countLabel(3, "jeton", "jetons")).toBe("3 jetons");
  });
});

describe("prepareBalance", () => {
  const empty = { sent: [], found: [], deformed: [], missing: [], unknown: [] };

  it("tient en une ligne quand rien ne manque", () => {
    const { session, person } = setup();
    const p = person.pseudonym;
    expect(prepareBalance({ ...empty, sent: [p], found: [p] }, session)).toEqual({
      summary: "Bilan : 1 repère envoyé, 1 retrouvé, aucun disparu.",
      missing: [],
    });
  });

  it("donne la valeur d'origine sans titre, et rien pour un repère qui ne désigne plus rien", () => {
    const session = createSession();
    session.resolve("Mme Alice Exemple", "PERSON");
    const view = prepareBalance(
      {
        sent: ["PERSONNE_001", "PERSONNE_009", "LIEU_001"],
        found: [],
        deformed: ["LIEU_001"],
        missing: ["PERSONNE_001", "PERSONNE_009"],
        unknown: ["PERSONNE_050"],
      },
      session,
    );
    expect(view.summary).toBe(
      "Bilan : 3 repères envoyés, 0 retrouvés, 1 déformé (LIEU_001), 2 disparus, 1 inconnu.",
    );
    expect(view.missing).toEqual([
      { pseudonym: "PERSONNE_001", value: "Alice Exemple" },
      { pseudonym: "PERSONNE_009" },
    ]);
  });

  it("n'annonce aucun disparu sans texte envoyé connu, ni pour un texte sans repère", () => {
    const { session } = setup();
    expect(prepareBalance(null, session)).toEqual({ summary: BALANCE_UNAVAILABLE, missing: [] });
    expect(prepareBalance(empty, session).summary).toMatch(/ne contenait aucun repère/);
  });
});
