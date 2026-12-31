import { describe, expect, it } from "vitest";
import { createSession, personName, reidentify, type InMemorySession } from "../../core/index.ts";
import { uncertainSend, type SentToken } from "../sent-tokens.ts";
import {
  BALANCE_UNAVAILABLE,
  BALANCE_UNCERTAIN,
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
  const empty = { sent: [], found: [], deformed: [], glued: [], missing: [], unknown: [] };
  const none = { persons: [], others: [], maybeSame: [] };
  const sent = (...tokens: SentToken[]) => ({ tokens, partial: false, document: 1 });
  const LEAD = "Bilan du dernier texte copié ou téléchargé : ";

  it("tient en une ligne quand rien n'est à vérifier", () => {
    const p = "PERSONNE_001";
    expect(
      prepareBalance({ ...empty, sent: [p], found: [p] }, sent({ pseudonym: p, value: "A" })),
    ).toEqual({ summary: `${LEAD}1 repère envoyé, 1 retrouvé, aucun à vérifier.`, ...none });
  });

  it("sépare personnes et autres types, avec la valeur retenue à l'envoi", () => {
    const view = prepareBalance(
      {
        ...empty,
        sent: ["PERSONNE_001", "PERSONNE_009", "LIEU_001", "LIEU_002", "EMAIL_001"],
        deformed: ["LIEU_001"],
        glued: ["LIEU_002"],
        missing: ["PERSONNE_001", "PERSONNE_009", "EMAIL_001"],
        unknown: ["PERSONNE_050"],
      },
      sent({ pseudonym: "PERSONNE_001", value: "Alice Exemple" }, { pseudonym: "PERSONNE_009" }),
    );
    expect(view.summary).toBe(
      `${LEAD}5 repères envoyés, 0 retrouvés, 1 déformé (LIEU_001), 1 collé à un autre mot (LIEU_002), 3 à vérifier, 1 inconnu.`,
    );
    expect(view.persons).toEqual([
      { pseudonym: "PERSONNE_001", value: "Alice Exemple" },
      { pseudonym: "PERSONNE_009" },
    ]);
    expect(view.others).toEqual([{ pseudonym: "EMAIL_001" }]);
  });

  /** Envoie les deux formes dans deux entités distinctes ; seule la seconde est retrouvée. */
  function compare(absent: string | readonly string[], found: string | readonly string[]) {
    const token = (pseudonym: string, form: string | readonly string[]): SentToken => {
      const surfaceForms = typeof form === "string" ? [form] : [...form];
      return {
        pseudonym,
        value: surfaceForms[0]!,
        name: personName({
          id: pseudonym,
          entityType: "PERSON",
          pseudonym,
          surfaceForms,
          needsReview: false,
        }),
      };
    };
    return prepareBalance(
      {
        ...empty,
        sent: ["PERSONNE_001", "PERSONNE_002"],
        found: ["PERSONNE_002"],
        missing: ["PERSONNE_001"],
      },
      sent(token("PERSONNE_001", absent), token("PERSONNE_002", found)),
    );
  }

  it.each([
    ["Mme Martin", "Claire Martin"],
    ["Claire Martin", "Mme Martin"],
    ["M. MARTIN", "Paul martin"],
    ["C. Martin", "Claire Martin"],
    ["MARTIN Claire", "Claire Martin"],
    ["Mme Müller", "Zoé MULLER"],
    ["Mme Dubosson", "Claire Marchiset-Dubosson"],
    ["Claire Marchiset-Dubosson", "Mme Marchiset"],
    ["Mme de La Tour", "Anne de la Tour"],
  ])("met à part « %s », peut-être la même personne que « %s »", (absent, found) => {
    const view = compare(absent, found);
    expect(view.maybeSame.map((m) => [m.token.value, m.candidates.map((c) => c.value)])).toEqual([
      [absent, [found]],
    ]);
    expect(view.persons).toEqual([]);
    expect(view.summary).toBe(
      `${LEAD}2 repères envoyés, 1 retrouvé, 1 peut-être la même personne.`,
    );
  });

  it.each([
    ["Claire Martin", "Paul Martin"],
    ["M. Martin", "Mme Martin"],
    ["Mme Martin", "Monsieur Paul Martin"],
    ["Jean Favre", "Jean-Pierre Favre"],
    ["Jean", "Jean-Pierre Favre"],
    ["Claire", "Claire Martin"],
    ["Claire Martinet", "Mme Martin"],
    ["Claire Marchiset-Dubosson", "Claire Dubosson-Favre"],
    // Un mot isolé, sans civilité, peut être un prénom.
    ["Jean", "Paul Jean"],
    ["Martin", "Claire Martin"],
    ["Claire García López", "Mme García"],
    ["García López", "Claire García López"],
  ])("laisse « %s » à vérifier face à « %s »", (absent, found) => {
    const view = compare(absent, found);
    expect(view.maybeSame).toEqual([]);
    expect(view.persons.map((t) => t.value)).toEqual([absent]);
    expect(view.summary).toBe(`${LEAD}2 repères envoyés, 1 retrouvé, 1 à vérifier.`);
  });

  it("traite le trait d'union insécable comme un trait d'union", () => {
    const view = compare("Anne\u2011Marie Martin", "Anne-Marie Martin");
    expect(view.maybeSame).toHaveLength(1);
  });

  it("laisse à vérifier une entrée aux civilités contradictoires", () => {
    for (const [absent, found] of [
      [["Mme Martin", "M. Martin"], ["Claire Martin"]],
      [["Mme Martin"], ["Claire Martin", "Mme Martin", "M. Martin"]],
    ] as const) {
      const view = compare(absent, found);
      expect(view.maybeSame).toEqual([]);
      expect(view.persons).toHaveLength(1);
    }
  });

  it("tient pour patronyme un mot isolé qu'une autre forme montre avec une civilité", () => {
    expect(compare(["Martin", "Mme Martin"], "Claire Martin").maybeSame).toHaveLength(1);
  });

  it("ne signale rien sans envoi connu ou sûr", () => {
    expect(prepareBalance(null, null)).toEqual({ summary: BALANCE_UNAVAILABLE, ...none });
    expect(prepareBalance(null, uncertainSend(1))).toEqual({
      summary: BALANCE_UNCERTAIN,
      ...none,
    });
  });

  it("compte les inconnus même quand l'envoi ne contenait aucun repère", () => {
    expect(prepareBalance(empty, sent()).summary).toMatch(/ne contenait aucun repère\.$/);
    expect(prepareBalance({ ...empty, unknown: ["PERSONNE_099"] }, sent()).summary).toMatch(
      /aucun repère, 1 inconnu dans la réponse\.$/,
    );
  });
});
