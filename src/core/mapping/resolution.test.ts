import { describe, expect, it } from "vitest";
import { createSession } from "./session.ts";
import {
  civilityOf,
  familyNameOf,
  normalizeForm,
  titleBefore,
  withoutTitles,
} from "./resolution.ts";
import { run } from "./test-helpers.ts";
import { reidentify } from "../reidentify/reidentify.ts";
import { restoreSession, serializeSession } from "./snapshot.ts";

function ids(forms: string[], type: "PERSON" | "ORGANIZATION" | "LOCATION" = "PERSON") {
  const s = createSession();
  return { s, ids: forms.map((f) => s.resolve(f, type).id) };
}

describe("normalizeForm", () => {
  it("normalise casse, accents, espaces, ponctuation et titres", () => {
    expect(normalizeForm("  Mme   Élodie  Brun. ", "PERSON")).toBe("elodie brun");
    expect(normalizeForm("Dr. Brun", "PERSON")).toBe("brun");
    expect(normalizeForm("Maître Brun,", "PERSON")).toBe("brun");
    expect(normalizeForm("Professeur Madame Brun", "PERSON")).toBe("brun");
    expect(normalizeForm("Mr Brun", "PERSON")).toBe("brun");
    expect(normalizeForm("Ms Brun", "PERSON")).toBe("brun");
  });
  it("garde un titre isolé", () => {
    expect(normalizeForm("Docteur", "PERSON")).toBe("docteur");
  });
  it("normalise légèrement les autres types", () => {
    expect(normalizeForm(" Jo@Exemple.TEST ", "EMAIL")).toBe("jo@exemple.test");
    expect(normalizeForm("xx00 1111 2222", "IBAN")).toBe("XX0011112222");
    expect(normalizeForm("+00 11 222 33 44", "PHONE")).toBe("+00112223344");
    expect(normalizeForm("111.2222.3333.44", "CH_AVS")).toBe(
      normalizeForm("111 2222 3333 44", "CH_AVS"),
    );
    expect(normalizeForm("AbC  def", "SECRET")).toBe("AbC def");
  });
});

describe("résolution des personnes", () => {
  it.each([
    ["Jean Dupont", "DUPONT Jean"],
    ["DUPONT Jean", "Jean Dupont"],
    ["Mme Éloïse d’Aubigné", "D'AUBIGNE Eloise"],
    ["Jean-Pierre de La Tour", "TOUR Jean-Pierre"],
    ["Claire Anne Martin", "Martin Claire Anne"],
  ])("rattache les mots de %s dans l’ordre %s, avec revue", (first, reversed) => {
    const { s, ids: resolved } = ids([first, reversed]);
    expect(resolved[0]).toBe(resolved[1]);
    expect(s.entities()).toHaveLength(1);
    expect(s.entities()[0]?.needsReview).toBe(true);
    expect(s.entities()[0]?.surfaceForms).toEqual([first, reversed]);
  });

  it("respecte la séparation manuelle des ordres et ne choisit pas entre deux candidats", () => {
    const s = createSession();
    const first = s.resolve("Claire Anne Martin", "PERSON");
    s.resolve("Martin Claire Anne", "PERSON");
    const second = s.split(first.id, "Martin Claire Anne");
    expect(s.resolve("Mme Martin Claire Anne", "PERSON").id).toBe(second.id);
    expect(s.resolve("CLAIRE ANNE MARTIN", "PERSON").id).toBe(first.id);
    const ambiguous = s.resolve("Anne Martin Claire", "PERSON");
    expect(ambiguous.id).not.toBe(first.id);
    expect(ambiguous.id).not.toBe(second.id);
    expect(ambiguous.needsReview).toBe(true);
    expect(s.entities()).toHaveLength(3);
  });

  it.each([
    ["Claire Martin", "Martin C."],
    ["Claire Martin", "Paul Martin"],
    ["Jean Jean Martin", "Jean Martin Martin"],
    ["Claire Martin", "Claire Anne Martin"],
    ["Jean-Pierre Martin", "Jean Pierre Martin"],
    ["Agent007 Martin", "Martin Agent007"],
  ])("ne rapproche pas %s de %s par une simple ressemblance", (first, other) => {
    const { ids: resolved } = ids([first, other]);
    expect(resolved[0]).not.toBe(resolved[1]);
  });

  it("rattache les variantes d'une même personne à une seule entité", () => {
    const { s, ids: r } = ids([
      "Claire Martin",
      "Mme Martin",
      "Claire",
      "C. Martin",
      "CLAIRE MARTIN",
      "Mme Claire Martin",
    ]);
    expect(new Set(r).size).toBe(1);
    const [e] = s.entities();
    expect(s.entities()).toHaveLength(1);
    expect(e?.needsReview).toBe(true);
    expect(e?.pseudonym).toBe("PERSONNE_001");
  });

  it("ne marque pas needsReview quand seules des formes identiques sont rencontrées", () => {
    const { s } = ids(["Claire Martin", "CLAIRE MARTIN", "Mme Claire Martin", "claire  martin."]);
    expect(s.entities()).toHaveLength(1);
    expect(s.entities()[0]?.needsReview).toBe(false);
  });

  it("garde les prénoms différents de même nom séparés, sans revue", () => {
    const { s } = ids(["Paul Martin", "Claire Martin"]);
    expect(s.entities().map((e) => e.needsReview)).toEqual([false, false]);
    expect(s.entities()).toHaveLength(2);
  });

  it("crée une nouvelle entité à vérifier pour un nom partagé par deux entités", () => {
    const { s, ids: r } = ids(["Paul Martin", "Claire Martin", "Martin"]);
    expect(new Set(r).size).toBe(3);
    const third = s.entities()[2];
    expect(third?.needsReview).toBe(true);
    expect(third?.pseudonym).toBe("PERSONNE_003");
    // La forme ambiguë suivante retombe sur cette même entité.
    expect(s.resolve("Martin", "PERSON").id).toBe(third?.id);
    expect(s.resolve("M. Martin", "PERSON").id).toBe(third?.id);
  });

  it("gère les homonymes exacts comme une seule entité", () => {
    const { s } = ids(["Paul Martin", "Paul Martin"]);
    expect(s.entities()).toHaveLength(1);
  });

  it("rattache un prénom ou un nom seul à l'unique entité connue", () => {
    const s = createSession();
    const a = s.resolve("Claire Martin", "PERSON");
    expect(s.resolve("Martin", "PERSON").id).toBe(a.id);
    expect(s.entities()[0]?.needsReview).toBe(true);
    const b = s.resolve("Paul Durand", "PERSON");
    expect(s.resolve("Paul", "PERSON").id).toBe(b.id);
  });

  it("ne rattache pas un prénom correspondant à deux entités", () => {
    const s = createSession();
    s.resolve("Claire Martin", "PERSON");
    s.resolve("Claire Durand", "PERSON");
    const c = s.resolve("Claire", "PERSON");
    expect(c.pseudonym).toBe("PERSONNE_003");
    expect(c.needsReview).toBe(true);
  });

  it("traite « C. Martin » : une initiale, un seul candidat", () => {
    const s = createSession();
    const a = s.resolve("Claire Martin", "PERSON");
    s.resolve("Paul Martin", "PERSON");
    expect(s.resolve("C. Martin", "PERSON").id).toBe(a.id);
    expect(s.entities()).toHaveLength(2);
    expect(s.entities()[0]?.needsReview).toBe(true);
    expect(s.entities()[1]?.needsReview).toBe(false);
  });

  it("traite « C. Martin » : initiale ambiguë ou inconnue", () => {
    const s = createSession();
    s.resolve("Claire Martin", "PERSON");
    s.resolve("Camille Martin", "PERSON");
    const amb = s.resolve("C. Martin", "PERSON");
    expect(amb.needsReview).toBe(true);
    expect(amb.pseudonym).toBe("PERSONNE_003");
    const unknown = s.resolve("P. Martin", "PERSON");
    expect(unknown.needsReview).toBe(false);
    expect(unknown.pseudonym).toBe("PERSONNE_004");
  });

  it("gère noms composés et particules", () => {
    const s = createSession();
    const a = s.resolve("Jean-Pierre de La Tour", "PERSON");
    expect(s.resolve("de La Tour", "PERSON").id).toBe(a.id);
    expect(s.resolve("La Tour", "PERSON").id).toBe(a.id);
    expect(s.resolve("Tour", "PERSON").id).toBe(a.id);
    expect(s.resolve("M. de la Tour", "PERSON").id).toBe(a.id);
    expect(s.resolve("Jean-Pierre", "PERSON").id).toBe(a.id);
    expect(s.resolve("J. de la Tour", "PERSON").id).toBe(a.id);
    expect(s.entities()).toHaveLength(1);
    // limite documentée : « Jean » seul n'est pas rattaché à « Jean-Pierre ».
    expect(s.resolve("Jean", "PERSON").id).not.toBe(a.id);
  });

  it("gère l'apostrophe typographique et les accents", () => {
    const s = createSession();
    const a = s.resolve("Éloïse d’Aubigné", "PERSON");
    expect(s.resolve("D'AUBIGNE", "PERSON").id).toBe(a.id);
    expect(s.resolve("eloise d'aubigne", "PERSON").id).toBe(a.id);
  });

  it("distingue deux familles à particules", () => {
    const s = createSession();
    const a = s.resolve("Anne de La Tour", "PERSON");
    const b = s.resolve("Marc Tour", "PERSON");
    const c = s.resolve("La Tour", "PERSON");
    expect(c.id).not.toBe(a.id);
    expect(c.id).not.toBe(b.id);
    expect(c.needsReview).toBe(true);
  });

  it("refuse une forme vide", () => {
    expect(() => createSession().resolve("  ", "PERSON")).toThrow();
    expect(() => createSession().resolve("...", "PERSON")).toThrow();
  });
});

describe("identifiants dérivés de personnes (#13)", () => {
  it.each([
    ["Claire Martin", "CMARTIN"],
    ["Élodie Morel", "EMOREL"],
    ["Jean-Pierre Lambert", "JPLAMBERT"],
    ["Claire Martin", "claire.martin"],
    ["Claire Martin", "claire_martin"],
    ["Claire Martin", "claire-martin"],
    ["Claire Martin", "martinc"],
    ["Claire Martin", "clairem"],
    ["Claire Martin", "martin.c"],
    ["Claire Martin", "c.martin"],
    ["Claire Martin", "martin.claire"],
    ["Claire Martin", "clairemartin"],
    ["Jean-Pierre Lambert", "lambert.jp"],
    ["Jean-Pierre Lambert", "jeanpierrel"],
    ["Jean-Pierre Lambert", "jeanpierre.lambert"],
    ["Marc de La Tour", "MDELATOUR"],
    ["Marc de La Tour", "mlatour"],
    ["Anne d’Aubigné", "ADAUBIGNE"],
    ["Anne d’Aubigné", "aaubigne"],
  ])("rattache %s et %s avec une revue humaine", (name, login) => {
    const session = createSession();
    const person = session.resolve(name, "PERSON");
    const account = session.resolve(login, "PERSON");
    expect(account.id).toBe(person.id);
    expect(account.needsReview).toBe(true);
    expect(account.surfaceForms).toEqual([name, login]);
    expect(session.entities()).toHaveLength(1);
  });

  it("ne choisit pas entre deux personnes partageant l’identifiant dérivé", () => {
    const session = createSession();
    session.resolve("Claire Martin", "PERSON");
    session.resolve("Camille Martin", "PERSON");
    const account = session.resolve("CMARTIN", "PERSON");
    expect(account.pseudonym).toBe("PERSONNE_003");
    expect(account.needsReview).toBe(true);
    expect(session.entities()).toHaveLength(3);
  });

  it("garde l’ambiguïté entre un patronyme et l’identifiant d’une autre personne", () => {
    const session = createSession();
    session.resolve("Claire Martin", "PERSON");
    session.resolve("Paul Cmartin", "PERSON");
    const account = session.resolve("CMARTIN", "PERSON");
    expect(account.pseudonym).toBe("PERSONNE_003");
    expect(account.needsReview).toBe(true);
  });

  it("ne rattache ni une initiale seule ni un identifiant seulement ressemblant", () => {
    const session = createSession();
    const person = session.resolve("Jean-Pierre Lambert", "PERSON");
    for (const value of ["JP", "JLAMBERT", "JPLAMBERT2", "JPLAMBERTX", "XJPLAMBERT"]) {
      expect(session.resolve(value, "PERSON").id).not.toBe(person.id);
    }
  });

  it("respecte la séparation manuelle d’un login déjà rattaché", () => {
    const session = createSession();
    const person = session.resolve("Claire Martin", "PERSON");
    session.resolve("CMARTIN", "PERSON");
    const account = session.split(person.id, "CMARTIN");
    expect(session.resolve("cmartin", "PERSON").id).toBe(account.id);
    expect(session.resolve("Claire Martin", "PERSON").id).toBe(person.id);
  });

  it.each([
    ["Agent007 Bond", "ABOND"],
    [`Claire${"x".repeat(80)} Martin`, "CMARTIN"],
    ["Claire de de de de de de Martin", "CDEDEDEDEDEDEMARTIN"],
  ])("ne dérive pas depuis une forme hors du périmètre des noms sûrs : %s", (name, login) => {
    const session = createSession();
    const person = session.resolve(name, "PERSON");
    expect(session.resolve(login, "PERSON").id).not.toBe(person.id);
  });

  it("ne dérive pas un identifiant depuis une simple initiale ou un nom trop court", () => {
    const session = createSession();
    const initial = session.resolve("C. Martin", "PERSON");
    expect(session.resolve("CMARTIN", "PERSON").id).not.toBe(initial.id);
    const short = session.resolve("Claire Li", "PERSON");
    expect(session.resolve("CLI", "PERSON").id).not.toBe(short.id);
  });
});

describe("autres types", () => {
  it("organisations et lieux : correspondance après normalisation uniquement", () => {
    const o = ids(["Société Alpha SA", "SOCIETE ALPHA SA.", "Alpha"], "ORGANIZATION");
    expect(o.ids[0]).toBe(o.ids[1]);
    expect(o.ids[2]).not.toBe(o.ids[0]);
    const l = ids(["Genève", "geneve", "Mme Genève"], "LOCATION");
    expect(l.ids[0]).toBe(l.ids[1]);
    expect(l.ids[2]).not.toBe(l.ids[0]);
    expect(ids(["Alpha Beta", "Beta Alpha"], "ORGANIZATION").s.entities()).toHaveLength(2);
    expect(ids(["Alpha Beta", "Beta Alpha"], "LOCATION").s.entities()).toHaveLength(2);
  });

  it("courriel, IBAN, téléphone, AVS", () => {
    const s = createSession();
    expect(s.resolve("Jo@Exemple.test", "EMAIL").id).toBe(s.resolve("jo@exemple.TEST", "EMAIL").id);
    expect(s.resolve("XX00 1111 2222", "IBAN").id).toBe(s.resolve("XX0011112222", "IBAN").id);
    expect(s.resolve("+00 11 222 33 44", "PHONE").id).toBe(s.resolve("+00112223344", "PHONE").id);
    expect(s.resolve("111.2222.3333.44", "CH_AVS").id).toBe(
      s.resolve("111 2222 3333 44", "CH_AVS").id,
    );
    expect(s.resolve("Abc", "SECRET").id).not.toBe(s.resolve("abc", "SECRET").id);
    expect(s.resolve("a@b.test", "EMAIL").pseudonym).toBe("EMAIL_002");
  });

  it("ne mélange pas les types", () => {
    const s = createSession();
    const p = s.resolve("Alpha", "PERSON");
    const o = s.resolve("Alpha", "ORGANIZATION");
    expect(p.id).not.toBe(o.id);
    expect(o.pseudonym).toBe("ORGANISATION_001");
  });
});

describe("civilités (#75)", () => {
  const people = (text: string, items: string[]) => {
    const s = createSession();
    const out = run(
      s,
      text,
      items.map((v) => [v, "PERSON"]),
    );
    return { s, out };
  };

  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const cases = [
    [
      "mention neutre du même nom complet",
      [
        ["Mme Claire Marchiset a écrit.", "Claire Marchiset"],
        ["Claire Marchiset a appelé.", "Claire Marchiset"],
        ["M. Claire Marchiset a répondu.", "Claire Marchiset"],
      ],
    ],
    [
      "candidate restante sans civilité",
      [
        ["Mme Anne Marchiset a écrit.", "Anne Marchiset"],
        ["Claire Marchiset a appelé.", "Claire Marchiset"],
        ["M. Marchiset a répondu.", "Marchiset"],
      ],
    ],
  ] as const;
  for (const [label, sentences] of cases) {
    it.each(orders)(
      `${label} : trois entités et aucun titre inventé, ordre %j %j %j`,
      (...order) => {
        const parts = order.map((i) => sentences[i]!);
        const text = parts.map(([t]) => t).join(" ");
        const { s, out } = people(
          text,
          parts.map(([, v]) => v),
        );
        expect(s.entities(), text).toHaveLength(3);
        expect(
          s.entities().every((e) => e.needsReview),
          text,
        ).toBe(true);
        expect(reidentify(out, s).text, text).toBe(text);
        expect(reidentify(out, restoreSession(serializeSession(s))).text, text).toBe(text);
      },
    );
  }

  it("le filtre ne choisit pas la seule candidate sans civilité après en avoir écarté une autre", () => {
    const s = createSession();
    const anne = s.resolve("Mme Anne Marchiset", "PERSON");
    const claire = s.resolve("Claire Marchiset", "PERSON");
    const partial = s.resolve("M. Marchiset", "PERSON");
    expect(partial.id).not.toBe(anne.id);
    expect(partial.id).not.toBe(claire.id);
    expect(partial.needsReview).toBe(true);
    expect(s.resolve("M. Marchiset", "PERSON").id).toBe(partial.id);
  });

  it("« Mme Marchiset » puis « M. Marchiset » (titres hors de l'intervalle) : deux repères à vérifier", () => {
    const { s, out } = people("Mme Marchiset a appelé. M. Marchiset a répondu.", [
      "Marchiset",
      "Marchiset",
    ]);
    expect(out).toBe("Mme PERSONNE_001 a appelé. M. PERSONNE_002 a répondu.");
    expect(s.entities().map((e) => [e.surfaceForms, e.needsReview])).toEqual([
      [["Mme Marchiset"], true],
      [["M. Marchiset"], true],
    ]);
  });

  it.each([
    ["Madame Marchiset", "Monsieur Marchiset"],
    ["Mrs Marchiset", "Mr Marchiset"],
    ["Mlle Marchiset", "M. Marchiset"],
    ["MADAME Marchiset", "MONSIEUR Marchiset"],
  ])("formes titrées : %s et %s ne partagent pas un repère", (a, b) => {
    const { ids: got, s } = ids([a, b]);
    expect(got[0]).not.toBe(got[1]);
    expect(s.entities()[1]!.needsReview).toBe(true);
  });

  it("critère 2 de #75 : « Claire Marchiset » puis « Mme Marchiset » restent rattachées", () => {
    const { s, out } = people("Claire Marchiset a écrit. Mme Marchiset a rappelé.", [
      "Claire Marchiset",
      "Marchiset",
    ]);
    expect(out).toBe("PERSONNE_001 a écrit. Mme PERSONNE_001 a rappelé.");
    expect(s.entities()).toHaveLength(1);
  });

  it("constat 7 : « Mme », « M. » et « Claire Marchiset » : trois repères à vérifier, quel que soit l'ordre", () => {
    const sentences = [
      ["Mme Marchiset a appelé.", "Marchiset"],
      ["M. Marchiset a répondu.", "Marchiset"],
      ["Claire Marchiset a rappelé.", "Claire Marchiset"],
    ] as const;
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const parts = order.map((i) => sentences[i]!);
      const text = parts.map(([t]) => t).join(" ");
      const { s, out } = people(
        text,
        parts.map(([, v]) => v),
      );
      const forms = s
        .entities()
        .map((e) => [e.surfaceForms.join(" | "), e.needsReview])
        .sort();
      expect(forms).toEqual([
        ["Claire Marchiset", true],
        ["M. Marchiset", true],
        ["Mme Marchiset", true],
      ]);
      // Le retour du texte transformé redonne exactement le texte d'origine.
      expect(reidentify(out, s).text).toBe(text);
    }
  });

  it.each([
    ["MME Marchiset a appelé. M. Marchiset a répondu."],
    ["Mme Marchiset a appelé. MONSIEUR Marchiset a répondu."],
    ["mme Marchiset a appelé. mr Marchiset a répondu."],
    ["Mme\nMarchiset a appelé. M.\nMarchiset a répondu."],
    ["Mme **Marchiset** a appelé. M.Marchiset a répondu."],
  ])("titre en toute casse, sur la ligne précédente, habillé ou collé : %j", (text) => {
    const { s, out } = people(text, ["Marchiset", "Marchiset"]);
    expect(out).toMatch(/PERSONNE_001[^]*PERSONNE_002/u);
    expect(s.entities().every((e) => e.needsReview)).toBe(true);
  });

  it("même forme sans titre après Mme et M. : une entité à vérifier, réutilisée ensuite", () => {
    const { ids: got, s } = ids(["Mme Martin", "M. Martin", "Martin", "Martin", "Mme Martin"]);
    expect(new Set(got.slice(0, 3)).size).toBe(3);
    expect(got[3]).toBe(got[2]);
    expect(got[4]).toBe(got[0]);
    expect(s.entities()[2]!.needsReview).toBe(true);
  });

  it("cas négatifs : titres sans civilité ou de même civilité, rattachement inchangé", () => {
    expect(new Set(ids(["Mme Martin", "Madame Martin", "Martin"]).ids).size).toBe(1);
    expect(new Set(ids(["Dr Martin", "M. Martin"]).ids).size).toBe(1);
    expect(new Set(ids(["Claire Martin", "C. Martin", "Mme Martin"]).ids).size).toBe(1);
    // Personne sans civilité connue : un seul titre suffit à la rattacher.
    expect(new Set(ids(["Paul Durand", "M. Durand"]).ids).size).toBe(1);
  });

  it("outils : civilité d'une forme, titre qui précède, nom de famille", () => {
    expect(civilityOf("Mme Martin")).toBe("f");
    expect(civilityOf("Monsieur Martin")).toBe("m");
    expect(civilityOf("Dr Martin")).toBeUndefined();
    expect(civilityOf("Martin")).toBeUndefined();
    expect(civilityOf("M.")).toBeUndefined();
    expect(titleBefore("Voir Mme Martin", 9)).toBe("Mme");
    expect(titleBefore("Voir M. Martin", 8)).toBe("M.");
    expect(titleBefore("Voir Madame\u00a0Martin", 12)).toBe("Madame");
    expect(titleBefore("Voir LMme Martin", 10)).toBeUndefined();
    expect(titleBefore("Voir P.M. Martin", 10)).toBeUndefined();
    expect(titleBefore("le film M Martin", 10)).toBeUndefined();
    expect(titleBefore("MME Martin", 4)).toBe("MME");
    expect(titleBefore("Mme\nMartin", 4)).toBe("Mme");
    expect(titleBefore("Mme\n\nMartin", 5)).toBeUndefined();
    expect(titleBefore("M.Martin", 2)).toBe("M.");
    expect(titleBefore("MmeMartin", 3)).toBeUndefined();
    expect(withoutTitles("Mme Claire Martin")).toBe("Claire Martin");
    expect(familyNameOf("Mme Claire de La Tour")).toBeUndefined();
    expect(familyNameOf("Claire García López")).toBeUndefined();
    expect(familyNameOf("Claire Martin")).toBe("Martin");
    expect(familyNameOf("Martin")).toBe("Martin");
  });
});

describe("retour et civilités (#75)", () => {
  function session() {
    const s = createSession();
    run(s, "Mme Claire Marchiset et M. Paul Favre, avec Anne Roux.", [
      ["Claire Marchiset", "PERSON"],
      ["Paul Favre", "PERSON"],
      ["Anne Roux", "PERSON"],
    ]);
    return s; // PERSONNE_001 : Mme ; PERSONNE_002 : M. ; PERSONNE_003 : civilité inconnue
  }

  it("jamais une civilité incompatible : le repère reste tel quel et il est signalé", () => {
    const r = reidentify("M. PERSONNE_001 et Mme PERSONNE_002.", session());
    expect(r.text).toBe("M. PERSONNE_001 et Mme PERSONNE_002.");
    expect(r.civility.map((t) => t.pseudonym)).toEqual(["PERSONNE_001", "PERSONNE_002"]);
    expect(r.replacements).toEqual([]);
  });

  it("civilité compatible : forme complète sans double titre ; sans titre devant, aucun ajouté", () => {
    const r = reidentify("Mme PERSONNE_001, Monsieur PERSONNE_002, PERSONNE_001.", session());
    expect(r.text).toBe("Mme Claire Marchiset, Monsieur Paul Favre, Claire Marchiset.");
    expect(r.civility).toEqual([]);
  });

  it("civilité inconnue et nom de famille incertain : le repère reste, signalé", () => {
    const s = createSession();
    run(s, "Claire García López et Anne de La Tour.", [
      ["Claire García López", "PERSON"],
      ["Anne de La Tour", "PERSON"],
    ]);
    const r = reidentify("Mme PERSONNE_001 et Mme PERSONNE_002 ; PERSONNE_001.", s);
    expect(r.text).toBe("Mme PERSONNE_001 et Mme PERSONNE_002 ; Claire García López.");
    expect(r.civility.map((t) => t.pseudonym)).toEqual(["PERSONNE_001", "PERSONNE_002"]);
  });

  it("civilité inconnue de la personne : seul le nom de famille suit le titre", () => {
    const r = reidentify("M. PERSONNE_003 et PERSONNE_003.", session());
    expect(r.text).toBe("M. Roux et Anne Roux.");
  });

  it("personne vue avec les deux civilités (fusion manuelle) : à vérifier après un titre", () => {
    const s = session();
    const [a, b] = s.entities();
    s.merge(a!.id, b!.id);
    const r = reidentify("Mme PERSONNE_001 et PERSONNE_001.", s);
    expect(r.civility.map((t) => t.pseudonym)).toEqual(["PERSONNE_001"]);
    expect(r.text.startsWith("Mme PERSONNE_001 et ")).toBe(true);
  });
});

describe("retour : titres croisés avec l'habillage Markdown (#75)", () => {
  // PERSONNE_001 : vue avec « Mme ». Réponses avec un titre masculin, sous toutes ses formes.
  const session = () => {
    const s = createSession();
    run(s, "Mme Claire Marchiset a écrit.", [["Claire Marchiset", "PERSON"]]);
    return s;
  };
  const male = ["M.", "m.", "M", "Monsieur", "MONSIEUR", "monsieur", "Mr", "mr", "MR.", "Mr."];
  const female = ["Mme", "MME", "mme", "Madame", "MADAME", "Mrs", "mrs", "Mlle", "Ms"];
  const wraps = [
    (t: string) => t,
    (t: string) => `**${t}**`,
    (t: string) => `*${t}*`,
    (t: string) => `_${t}_`,
    (t: string) => `\`${t}\``,
    (t: string) => `[${t}]`,
    (t: string) => `«${t}»`,
    (t: string) => `« ${t} »`,
    (t: string) => `"${t}"`,
    (t: string) => `${t}'s`,
  ];
  const separators = [" ", "\u00a0", "\n", ""];

  it("une civilité masculine ne précède jamais le nom d'une personne vue avec « Mme »", () => {
    const s = session();
    for (const title of male) {
      for (const sep of separators) {
        // Collé : seulement après un titre abrégé par un point.
        if (sep === "" && !title.endsWith(".")) continue;
        for (const wrap of wraps) {
          const response = `${title}${sep}${wrap("PERSONNE_001")} a répondu.`;
          const out = reidentify(response, s).text;
          // « M » sans point n'est pas lu comme un titre : le nom complet est rendu sans civilité lue.
          if (title === "M") continue;
          expect(out, response).not.toContain("Claire");
          expect(out, response).toContain("PERSONNE_001");
        }
      }
    }
  });

  it("une civilité féminine précède le nom complet, sans double titre", () => {
    const s = session();
    for (const title of female) {
      for (const wrap of wraps) {
        const response = `${title} ${wrap("PERSONNE_001")} a répondu.`;
        const out = reidentify(response, s).text;
        expect(out, response).toContain("Claire Marchiset");
        // Les crochets ajoutés autour d'un repère sont avalés (voir tokens.ts).
        expect(out, response).toBe(
          response
            .replace("[PERSONNE_001]", "Claire Marchiset")
            .replace("PERSONNE_001", "Claire Marchiset"),
        );
        expect(out, response).not.toMatch(/(?:Mme|Madame)\W+(?:Mme|Madame)/iu);
      }
    }
  });
});
