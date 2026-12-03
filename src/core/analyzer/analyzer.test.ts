import { describe, expect, it } from "vitest";
import { PackRegistry, parsePack, type ActiveRule } from "../registry/index.ts";
import type { AnalysisContext, Detection, NerEngine, Pack } from "../types/index.ts";
import { AbortError } from "../recognizers/index.ts";
import { createAnalyzer } from "./analyzer.ts";

function pack(): Pack {
  const res = parsePack(
    {
      id: "essai",
      version: "1.0.0",
      engineVersion: "0.1.0",
      type: "domain",
      name: "Pack d'essai",
      rules: ["rules/r.json"],
    },
    {
      "rules/r.json": {
        rules: [
          {
            kind: "pattern",
            id: "carte",
            entityType: "CREDIT_CARD",
            score: 0.3,
            pattern: "\\b\\d{4}(?: ?\\d{4}){3}\\b",
            validator: "luhn",
          },
          {
            kind: "pattern",
            id: "code",
            entityType: "SECRET",
            score: 0.3,
            pattern: "\\bZX-\\d{4}\\b",
            context: { words: { fr: ["code"], en: ["code"] } },
          },
          {
            kind: "dictionary",
            id: "villes",
            entityType: "LOCATION",
            score: 0.6,
            terms: ["Lausanne"],
            languages: ["fr"],
          },
        ],
      },
    },
    "0.1.0",
  );
  if (!res.ok) throw new Error(res.errors.join("\n"));
  return res.pack;
}

function analyzer() {
  const reg = new PackRegistry();
  reg.register(pack());
  return createAnalyzer(reg.activeRules());
}

const fakeNer = (spans: Array<[number, number]>): NerEngine => ({
  load: async () => {},
  dispose: async () => {},
  recognize: async (_text: string, ctx: AnalysisContext): Promise<Detection[]> =>
    spans.map(([start, end]) => ({
      id: ctx.nextId(),
      start,
      end,
      entityType: "PERSON",
      score: 0.9,
      recognizerId: "ner/fake",
      packId: "ner",
      source: "ner",
      explanation: ["NER factice"],
    })),
});

describe("createAnalyzer", () => {
  it("applique validateur, contexte, seuil et NER", async () => {
    const text = "Léa paie avec 4111 1111 1111 1111, code ZX-1234, à Lausanne. Ref ZX-9999.";
    const res = await analyzer().analyze(text, { language: "fr", ner: fakeNer([[0, 3]]) });
    const found = res.detections.map((d) => [d.entityType, text.slice(d.start, d.end)]);
    expect(found).toEqual([
      ["PERSON", "Léa"],
      ["CREDIT_CARD", "4111 1111 1111 1111"],
      ["SECRET", "ZX-1234"],
      ["LOCATION", "Lausanne"],
    ]);
    // ZX-9999 sans mot de contexte reste sous le seuil.
    expect(res.discarded.some((d) => text.slice(d.start, d.end) === "ZX-9999")).toBe(true);
    expect(res.warnings).toEqual([]);
  });

  it("filtre les détecteurs par langue", async () => {
    const res = await analyzer().analyze("Lausanne", { language: "en" });
    expect(res.detections).toEqual([]);
  });

  it("signale l'absence de NER", async () => {
    const res = await analyzer().analyze("rien");
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("seules les règles intégrées");
    expect(res.warnings[0]).toContain("peuvent rester en clair");
  });

  it("donne la priorité aux ajouts manuels", async () => {
    const text = "à Lausanne";
    const manual: Detection = {
      id: "m1",
      start: 2,
      end: 10,
      entityType: "ORGANIZATION",
      score: 1,
      recognizerId: "manual",
      packId: "manual",
      source: "manual",
      explanation: ["ajout manuel"],
    };
    const res = await analyzer().analyze(text, { language: "fr", manual: [manual] });
    expect(res.detections.map((d) => d.entityType)).toEqual(["ORGANIZATION"]);
  });

  it("refuse un texte trop long et respecte l'annulation", async () => {
    await expect(analyzer().analyze("a".repeat(200_001))).rejects.toThrow(RangeError);
    const ac = new AbortController();
    ac.abort();
    await expect(analyzer().analyze("texte", { signal: ac.signal })).rejects.toThrow();
  });

  it("ne met aucune valeur originale dans les explications ni les avertissements", async () => {
    const text = "carte 4111 1111 1111 1111 à Lausanne";
    const res = await analyzer().analyze(text, { language: "fr" });
    const dump = JSON.stringify(res);
    expect(dump).not.toContain("4111 1111");
    expect(dump).not.toContain("Lausanne");
  });

  const manualAt = (start: number, end: number, id = "m1"): Detection => ({
    id,
    start,
    end,
    entityType: "ORGANIZATION",
    score: 1,
    recognizerId: "manual",
    packId: "manual",
    source: "manual",
    explanation: ["ajout manuel"],
  });

  it("rejette les détections manuelles aux bornes invalides, sans valeur dans le message", async () => {
    const text = "secret 😀 fin";
    const bad: Array<[number, number]> = [
      [0, text.length + 1],
      [-1, 3],
      [3, 3],
      [5, 2],
      [0.5, 3],
      [8, 9], // coupe la paire de substitution (début)
      [0, 8], // coupe la paire de substitution (fin)
    ];
    for (const [s, e] of bad) {
      const err = await analyzer()
        .analyze(text, { manual: [manualAt(s, e)] })
        .catch((x: unknown) => x);
      expect(err, `${s}-${e}`).toBeInstanceOf(RangeError);
      expect((err as Error).message).not.toContain("secret");
    }
    const ok = await analyzer().analyze(text, { manual: [manualAt(7, 9)] });
    expect(ok.detections).toHaveLength(1);
  });

  it("réattribue des identifiants uniques aux détections manuelles", async () => {
    const text = "à Lausanne, Zurich";
    const res = await analyzer().analyze(text, {
      language: "fr",
      manual: [manualAt(12, 18, "d1"), manualAt(0, 1, "d1")],
    });
    const ids = [...res.detections, ...res.discarded].map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const manual = res.detections.filter((d) => d.source === "manual");
    expect(manual.map((d) => d.id).sort()).toEqual(["m1", "m2"]);
  });

  it("NER en échec : avertissement et détections par règles conservées", async () => {
    const ner: NerEngine = {
      load: async () => {},
      dispose: async () => {},
      recognize: async () => {
        throw new Error("boum");
      },
    };
    const res = await analyzer().analyze("à Lausanne", { language: "fr", ner });
    expect(res.detections.map((d) => d.entityType)).toEqual(["LOCATION"]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("reconnaissance des noms a échoué");
    expect(res.warnings[0]).not.toContain("boum");
  });

  it("relaie une AbortError venue du NER", async () => {
    const ner: NerEngine = {
      load: async () => {},
      dispose: async () => {},
      recognize: async () => {
        throw new AbortError();
      },
    };
    await expect(analyzer().analyze("à Lausanne", { language: "fr", ner })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("minScore : relève ou abaisse le seuil", async () => {
    const text = "à Lausanne"; // LOCATION à 0,6
    const low = await analyzer().analyze(text, { language: "fr", minScore: 0.5 });
    expect(low.detections).toHaveLength(1);
    const high = await analyzer().analyze(text, { language: "fr", minScore: 0.7 });
    expect(high.detections).toEqual([]);
    expect(high.discarded).toHaveLength(1);
  });
});

describe("noms par les majuscules (#37)", () => {
  // Noms inventés (R10). Le prénom « Oumou » et le nom « Krasniqi » sont dans le dictionnaire.
  function capsAnalyzer() {
    const res = parsePack(
      {
        id: "noms",
        version: "1.0.0",
        engineVersion: "0.1.0",
        type: "language",
        name: "Noms d'essai",
        rules: ["rules/r.json"],
      },
      {
        "rules/r.json": {
          rules: [
            {
              kind: "dictionary",
              id: "prenoms",
              entityType: "PERSON",
              score: 0.45,
              terms: ["Oumou", "Ivana"],
              context: { words: { fr: ["bonjour"] } },
            },
            {
              kind: "dictionary",
              id: "noms",
              entityType: "PERSON",
              score: 0.4,
              terms: ["Krasniqi", "Varlemont"],
            },
            {
              kind: "capitalized",
              id: "majuscules",
              entityType: "PERSON",
              score: 0.45,
              languages: ["fr"],
              stopwords: ["et", "je", "merci", "voir"],
              particles: ["de"],
              notAfter: ["la"],
              notBefore: ["sa"],
            },
          ],
        },
      },
      "0.1.0",
    );
    if (!res.ok) throw new Error(res.errors.join("\n"));
    const reg = new PackRegistry();
    reg.register(res.pack);
    return createAnalyzer(reg.activeRules());
  }
  const TEXT = "J'ai reçu Oumou Diakhaté et Bekim Krasniqi ce matin.";
  const kept = (text: string, ds: readonly Detection[]) =>
    ds.map((d) => text.slice(d.start, d.end));

  it("sans NER : retient les suites qui contiennent un prénom ou un nom connu", async () => {
    const res = await capsAnalyzer().analyze(TEXT, { language: "fr" });
    expect(kept(TEXT, res.detections)).toEqual(["Oumou Diakhaté", "Bekim Krasniqi"]);
    const [d] = res.detections;
    expect(d?.recognizerId).toBe("noms/majuscules");
    expect(d?.score).toBe(0.6);
    expect(d?.explanation.join(" ")).toContain("déjà reconnu");
    expect(d?.explanation.join(" ")).not.toContain("Oumou");
  });

  it("sans NER : une suite sans nom connu reste proposée sous le seuil", async () => {
    const text = "Merci à Chinwe Adeyemi pour le devis.";
    const res = await capsAnalyzer().analyze(text, { language: "fr" });
    expect(res.detections).toEqual([]);
    expect(kept(text, res.discarded)).toEqual(["Chinwe Adeyemi"]);
    expect(res.discarded[0]?.score).toBe(0.45);
  });

  it("avec un NER qui répond : ne s'exécute pas", async () => {
    const res = await capsAnalyzer().analyze(TEXT, { language: "fr", ner: fakeNer([]) });
    expect([...res.detections, ...res.discarded].map((d) => d.recognizerId)).not.toContain(
      "noms/majuscules",
    );
  });

  it("avec un NER en échec : le supplée", async () => {
    const ner: NerEngine = {
      load: async () => {},
      dispose: async () => {},
      recognize: async () => {
        throw new Error("boum");
      },
    };
    const res = await capsAnalyzer().analyze(TEXT, { language: "fr", ner });
    expect(kept(TEXT, res.detections)).toEqual(["Oumou Diakhaté", "Bekim Krasniqi"]);
    expect(res.warnings[0]).toContain("reconnaissance des noms a échoué");
  });

  it("ne masque pas la réunion d'un prénom et d'un nom des dictionnaires", async () => {
    // En début de phrase, la suite à majuscule (0,35 + 0,15) est moins bien notée que la fusion.
    const text = "Ivana Varlemont signe le bail.";
    const res = await capsAnalyzer().analyze(text, { language: "fr" });
    expect(kept(text, res.detections)).toEqual(["Ivana Varlemont"]);
    expect(res.detections[0]?.recognizerId).not.toBe("noms/majuscules");
    expect(res.detections[0]?.score).toBe(0.8);
  });

  it("ne sert pas de source à la propagation des noms", async () => {
    // « Oumou Diakhaté » n'est retenu que par l'heuristique : « Diakhaté » seul reste en clair.
    const text = "Merci à Oumou Diakhaté. Voir Diakhaté demain.";
    const res = await capsAnalyzer().analyze(text, { language: "fr" });
    expect(kept(text, res.detections)).toEqual(["Oumou Diakhaté"]);
  });

  it("NER qui répond sur une URL à paramètres : jamais rappelée par la passe URL", async () => {
    // Régression : la seconde passe URL rappelle les détecteurs qui annoncent le type URL. Le
    // schéma limite ces règles à PERSON ; un type URL forcé hors schéma reste ignoré.
    // La passe URL relit le texte original entier : le nom hors de l'URL y serait trouvé.
    const text = "Merci à Jane Doe, voir https://example.org/search?q=Jane+Doe pour le détail.";
    const caps: ActiveRule = {
      globalId: "noms/majuscules-url",
      packId: "noms",
      rule: {
        kind: "capitalized",
        id: "majuscules-url",
        entityType: "URL" as "PERSON",
        score: 0.9,
        stopwords: [],
        particles: [],
        notAfter: [],
        notBefore: [],
      },
    };
    const forced = await createAnalyzer([caps]).analyze(text, { ner: fakeNer([]) });
    expect([...forced.detections, ...forced.discarded]).toEqual([]);
    const res = await capsAnalyzer().analyze(text, { language: "fr", ner: fakeNer([]) });
    expect([...res.detections, ...res.discarded].map((d) => d.recognizerId)).not.toContain(
      "noms/majuscules",
    );
    // Sans NER, la règle PERSON voit bien le nom décodé dans la vue des paramètres.
    const without = await createAnalyzer([
      { ...caps, rule: { ...caps.rule, entityType: "PERSON" } },
    ]).analyze(text);
    expect(without.detections.map((d) => text.slice(d.start, d.end))).toEqual([
      "Jane Doe",
      "Jane+Doe",
    ]);
  });

  it("une langue non couverte n'exécute pas la règle", async () => {
    const res = await capsAnalyzer().analyze(TEXT, { language: "en" });
    expect(res.detections.map((d) => d.recognizerId)).not.toContain("noms/majuscules");
  });
});
