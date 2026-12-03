import { describe, expect, it } from "vitest";
import { MAX_INPUT_LENGTH, type AnalysisContext, type CapitalizedRule } from "../types/index.ts";
import {
  CapitalizedRecognizer,
  SENTENCE_START_PENALTY,
  UPPERCASE_CAPITALIZED_PENALTY,
} from "./capitalized-recognizer.ts";
import { AbortError } from "./errors.ts";

// Noms inventés (R10).
function makeCtx(signal?: AbortSignal): AnalysisContext {
  let n = 0;
  return { nextId: () => `d${++n}`, ...(signal ? { signal } : {}) };
}

const rule = (over: Partial<CapitalizedRule> = {}): CapitalizedRule => ({
  kind: "capitalized",
  id: "majuscules",
  entityType: "PERSON",
  score: 0.45,
  stopwords: ["et", "à", "merci", "avec", "dossier", "vu", "je", "the", "and", "Bonjour", "Excel"],
  particles: ["de", "de la", "van der", "von der", "da"],
  notAfter: ["la", "l", "the", "a", "Banque", "Office"],
  notBefore: ["SA", "Ltd"],
  ...over,
});

async function found(text: string, over: Partial<CapitalizedRule> = {}) {
  const r = new CapitalizedRecognizer(rule(over), "pk");
  const ds = await r.analyze(text, makeCtx());
  return ds.map((d) => [text.slice(d.start, d.end), d.score] as const);
}

const values = async (text: string, over: Partial<CapitalizedRule> = {}) =>
  (await found(text, over)).map(([v]) => v);

describe("CapitalizedRecognizer", () => {
  it("propose les suites de mots à majuscule hors début de phrase (exemple de #37)", async () => {
    expect(await found("J'ai reçu Oumou Diakhaté et Bekim Krasniqi ce matin.")).toEqual([
      ["Oumou Diakhaté", 0.45],
      ["Bekim Krasniqi", 0.45],
    ]);
  });

  it("renseigne la détection sans citer la valeur (R5)", async () => {
    const r = new CapitalizedRecognizer(rule(), "pk");
    const [d] = await r.analyze("Merci à Oumou Diakhaté.", makeCtx());
    expect(d).toMatchObject({
      start: 8,
      end: 22,
      entityType: "PERSON",
      score: 0.45,
      recognizerId: "pk/majuscules",
      packId: "pk",
      source: "pattern",
    });
    const explanation = d?.explanation.join(" ") ?? "";
    expect(explanation).toContain("2 mots");
    expect(explanation).not.toMatch(/Oumou|Diakhaté/);
  });

  it("abaisse le score en début de phrase ou de ligne, sans compter une initiale", async () => {
    const low = 0.45 - SENTENCE_START_PENALTY;
    expect(await found("Oumou Diakhaté arrive. Bekim Krasniqi aussi !")).toEqual([
      ["Oumou Diakhaté", low],
      ["Bekim Krasniqi", low],
    ]);
    expect(await found("Liste :\n- Oumou Diakhaté\n« Bekim Krasniqi »")).toEqual([
      ["Oumou Diakhaté", low],
      ["Bekim Krasniqi", low],
    ]);
    // Après un deux-points, une virgule ou une initiale, la phrase continue.
    expect(await found("Locataire : Oumou Diakhaté, J. Bekim Krasniqi")).toEqual([
      ["Oumou Diakhaté", 0.45],
      ["Bekim Krasniqi", 0.45],
    ]);
  });

  it("ne propose ni un mot seul ni un sigle seul", async () => {
    expect(await values("Il habite à Genève et travaille pour la CAF.")).toEqual([]);
    expect(await values("Oumou est arrivée hier à Lausanne.")).toEqual([]);
  });

  it("abaisse le score d'une suite entièrement en capitales", async () => {
    expect(await found("Dossier de OUMOU DIAKHATÉ reçu.")).toEqual([
      ["OUMOU DIAKHATÉ", 0.45 - UPPERCASE_CAPITALIZED_PENALTY],
    ]);
    // Un nom de famille en capitales suivi du prénom garde le score plein.
    expect(await found("Locataire : KRASNIQI Bekim.")).toEqual([["KRASNIQI Bekim", 0.45]]);
  });

  it("admet des particules après un premier mot seulement", async () => {
    expect(
      await values("Avec Charles de Gaulle, Ursula von der Leyen et Jan van der Berg."),
    ).toEqual(["Charles de Gaulle", "Ursula von der Leyen", "Jan van der Berg"]);
    expect(await values("Merci à Anne de la Fontaine.")).toEqual(["Anne de la Fontaine"]);
    // Après deux mots, « de » introduit plutôt un lieu : la suite s'arrête.
    expect(await values("Merci à Joaquim Ferreira de Lausanne.")).toEqual(["Joaquim Ferreira"]);
    // Une particule doit être suivie d'un mot à majuscule.
    expect(await values("Merci à Charles de la part de tous.")).toEqual([]);
  });

  it("garde l'élision d'un nom à particule et ignore celle d'un article", async () => {
    expect(await values("Le livre de Jean d'Ormesson et l'Europe Centrale.")).toEqual([
      "Jean d'Ormesson",
    ]);
    expect(await values("La venue d'Oumou Diakhaté.")).toEqual(["Oumou Diakhaté"]);
  });

  it("coupe sur les mots exclus, la ponctuation et les sauts de ligne", async () => {
    expect(await values("Merci Bonjour Oumou Diakhaté, Excel Bekim Krasniqi.")).toEqual([
      "Oumou Diakhaté",
      "Bekim Krasniqi",
    ]);
    expect(await values("Vu avec Oumou\nDiakhaté et Bekim, Krasniqi.")).toEqual([]);
    // Les mots se comparent sans casse, mais avec leurs accents : « à » n'est pas l'article « a ».
    expect(await values("Merci à Oumou Diakhaté")).toEqual(["Oumou Diakhaté"]);
    expect(await values("MERCI À Oumou Diakhaté")).toEqual(["Oumou Diakhaté"]);
    expect(await values("I met a Oumou Diakhaté")).toEqual([]);
  });

  it("ne propose pas une suite après un mot bloquant ni avant une forme juridique", async () => {
    expect(await values("Compte à la Banque Cantonale Vaudoise et à l'Office Fédéral.")).toEqual(
      [],
    );
    expect(await values("Le devis de Riverside Analytics Ltd et Alpimex Conseil SA.")).toEqual([]);
    expect(await values("The report by the Steering Committee.")).toEqual([]);
  });

  it("accepte les espaces insécables et refuse plus de deux espaces", async () => {
    expect(await values("Merci à Oumou\u00a0Diakhaté et Bekim\u202fKrasniqi.")).toEqual([
      "Oumou\u00a0Diakhaté",
      "Bekim\u202fKrasniqi",
    ]);
    expect(await values("Merci à Oumou   Diakhaté.")).toEqual([]);
  });

  it("donne des positions UTF-16 sur le texte original, emoji compris", async () => {
    const text = "🎉 Bravo à Oumou Diakhaté 👍";
    const r = new CapitalizedRecognizer(rule(), "pk");
    const [d] = await r.analyze(text, makeCtx());
    expect(text.slice(d!.start, d!.end)).toBe("Oumou Diakhaté");
    expect(d!.start).toBe(text.indexOf("Oumou"));
  });

  it("ignore les mots sans majuscule initiale (iPhone, eBay) et les noms composés restent un mot", async () => {
    expect(await values("Merci à iPhone Store et eBay Kleinanzeigen.")).toEqual([]);
    expect(await values("Merci à Jean-Pierre Oulevay.")).toEqual(["Jean-Pierre Oulevay"]);
  });

  it("refuse un texte trop long et respecte l'annulation", async () => {
    const r = new CapitalizedRecognizer(rule(), "pk");
    await expect(r.analyze("a".repeat(MAX_INPUT_LENGTH + 1), makeCtx())).rejects.toThrow(
      RangeError,
    );
    const ac = new AbortController();
    ac.abort();
    await expect(r.analyze("Merci à Oumou Diakhaté", makeCtx(ac.signal))).rejects.toThrow(
      AbortError,
    );
  });
});
