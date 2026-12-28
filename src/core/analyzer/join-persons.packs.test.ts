/**
 * Noms composés, personnes éclatées et faux positifs des majuscules avec les packs livrés, en mode
 * règles seules (audit, constats 4, 12 et 13). Noms inventés : aucune donnée réelle (R10).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { bundledPackDirs, loadPackDir } from "../../../packs/_tools/load.ts";
import { PackRegistry } from "../registry/index.ts";
import { createSession } from "../mapping/index.ts";
import { transform } from "../transform/index.ts";
import type { Detection, TransformPlan } from "../types/index.ts";
import { createAnalyzer, type Analyzer } from "./analyzer.ts";
import { JOINED_RECOGNIZER_ID } from "./join-persons.ts";

const pseudo: TransformPlan = { mode: "pseudonymization", defaultOperator: "pseudonymize" };

let analyzer: Analyzer;

beforeAll(() => {
  const registry = new PackRegistry();
  for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
  analyzer = createAnalyzer(registry.activeRules());
});

async function pseudonymize(text: string): Promise<string> {
  const { detections } = await analyzer.analyze(text, { language: "fr" });
  return transform(text, detections, pseudo, createSession()).text;
}

describe("noms composés (constat 4)", () => {
  it.each([
    ["| Nom | MARCHISET-DUBOSSON Solène |", "| Nom | PERSONNE_001 |"],
    ["Rapport de Jean-Pierre de La Fontaine", "Rapport de PERSONNE_001"],
    ["Signé : Marie-Claire Dubois-Ferrière", "Signé : PERSONNE_001"],
    ["Le dossier de Mme Rochat-Zbinden est prêt.", "Le dossier de Mme PERSONNE_001 est prêt."],
  ])("remplace %j en entier", async (text, expected) => {
    expect(await pseudonymize(text)).toBe(expected);
  });

  it("garde l'intervalle d'origine et une seule détection pour le nom composé", async () => {
    const text = "| Nom | MARCHISET-DUBOSSON Solène |";
    const { detections } = await analyzer.analyze(text, { language: "fr" });
    const persons = detections.filter((d) => d.entityType === "PERSON");
    expect(persons).toHaveLength(1);
    expect(text.slice(persons[0]?.start, persons[0]?.end)).toBe("MARCHISET-DUBOSSON Solène");
  });

  it.each([
    ["J'ajoute Sandrine Fumeaux en copie.", "J'ajoute PERSONNE_001 en copie."],
    ["Charles de Gaulle a dit non.", "PERSONNE_001 a dit non."],
    ["Maria de Montclar Pereira a signé.", "PERSONNE_001 a signé."],
    ["Oumou de Kervadec Diallo a signé.", "PERSONNE_001 a signé."],
    ["Merci à Jean d'Ormesson", "Merci à PERSONNE_001"],
    // Trait d'union espacé : un tiret de liste, pas un nom composé.
    ["Signé Paul Favre - Direction", "Signé PERSONNE_001 - Direction"],
    // Mot en minuscules accolé : pas étendu.
    ["Signé Paul Favre-ci", "Signé PERSONNE_001-ci"],
  ])("n'étend pas %j au-delà du nom", async (text, expected) => {
    expect(await pseudonymize(text)).toBe(expected);
  });

  it("ne laisse pas la suite sans tête en clair si le nom entier est écarté", async () => {
    const text = "Maria de Montclar Pereira est venue.";
    const strict = await analyzer.analyze(text, { language: "fr", minScore: 0.55 });
    const masked = strict.detections.map((d) => text.slice(d.start, d.end));
    expect(masked.some((v) => v.includes("Pereira"))).toBe(true);
    const manual: Detection = {
      id: "manuel",
      start: 0,
      end: 5,
      entityType: "PERSON",
      score: 1,
      recognizerId: "manual",
      packId: "manual",
      source: "manual",
      explanation: ["ajout manuel"],
    };
    const withManual = await analyzer.analyze(text, { language: "fr", manual: [manual] });
    const values = withManual.detections.map((d) => text.slice(d.start, d.end));
    expect(values).toContain("Maria");
    expect(values.some((v) => v.includes("Pereira"))).toBe(true);
  });
});

describe("une personne, un repère (constat 13)", () => {
  it.each([
    ["2009", "\u2009"],
    ["3000", "\u3000"],
    ["2007", "\u2007"],
    ["200A", "\u200A"],
  ])("réunit un prénom et un nom séparés par U+%s", async (_code, space) => {
    expect(await pseudonymize(`Signé Paul${space}Favre`)).toBe("Signé PERSONNE_001");
  });

  it("donne le même repère aux occurrences d'un nom composé", async () => {
    expect(await pseudonymize("Mme Rochat-Zbinden appelle. Mme Rochat-Zbinden rappelle.")).toBe(
      "Mme PERSONNE_001 appelle. Mme PERSONNE_001 rappelle.",
    );
  });

  it.each([
    [
      "Paul Favre, Claire Martin et Luc Rochat sont là.",
      "PERSONNE_001, PERSONNE_002 et PERSONNE_003 sont là.",
    ],
    ["Signé Paul Favre\nClaire Martin", "Signé PERSONNE_001\nPERSONNE_002"],
  ])("ne réunit pas deux personnes distinctes : %j", async (text, expected) => {
    const { detections } = await analyzer.analyze(text, { language: "fr" });
    expect(detections.some((d) => d.recognizerId === JOINED_RECOGNIZER_ID)).toBe(false);
    expect(await pseudonymize(text)).toBe(expected);
  });
});

describe("faux positifs des majuscules (constat 12, #32)", () => {
  it("garde le libellé « Numéro AVS » après une formule d'appel", async () => {
    expect(await pseudonymize("Madame, Monsieur,\nNuméro AVS : 756.1234.5678.97")).toBe(
      "Madame, Monsieur,\nNuméro AVS : AVS_001",
    );
  });

  it.each(["Salle Rhône réservée.", "Bâtiment Léman fermé.", "Room Everest is booked."])(
    "laisse %j lisible",
    async (text) => {
      expect(await pseudonymize(text)).toBe(text);
    },
  );

  it("détecte toujours un nom après ces mots", async () => {
    expect(await pseudonymize("Salle réservée par Paul Favre.")).toBe(
      "Salle réservée par PERSONNE_001.",
    );
    expect(await pseudonymize("Numéro de Paul Favre : inconnu.")).toBe(
      "Numéro de PERSONNE_001 : inconnu.",
    );
  });
});

it.each([
  ["Je quitte la salle Naïma Valcourt arrive.", "Naïma Valcourt"],
  ["Appelez ce numéro Elina Valcourt répondra.", "Elina Valcourt"],
])("préserve le nom après un mot de libellé : %s", async (text, name) => {
  const result = await analyzer.analyze(text, { language: "fr" });
  expect(result.detections.some((d) => text.slice(d.start, d.end) === name)).toBe(true);
});
