import { beforeAll, describe, expect, it } from "vitest";
import { bundledPackDirs, loadPackDir } from "../../../packs/_tools/load.ts";
import { createSession } from "../mapping/index.ts";
import { PackRegistry, type ActiveRule } from "../registry/index.ts";
import { reidentify } from "../reidentify/index.ts";
import { transform } from "../transform/index.ts";
import { createAnalyzer, type Analyzer } from "./analyzer.ts";

let analyzer: Analyzer;
beforeAll(() => {
  const registry = new PackRegistry();
  for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
  analyzer = createAnalyzer(registry.activeRules());
});
const masking = { mode: "masking", defaultOperator: "categorize" } as const;
const pseudo = { mode: "pseudonymization", defaultOperator: "pseudonymize" } as const;
async function clean(text: string) {
  const result = await analyzer.analyze(text);
  return transform(text, result.detections, masking).text;
}

// Données fictives : IBAN d'exemple de la norme, AVS et téléphones inventés à clé valide.
describe("identifiants aux séparateurs inhabituels avec les packs livrés (constat 6)", () => {
  it("joint les séparateurs Unicode et les lignes en positions UTF-16", async () => {
    const text = "😀 Tél. 079‑123‑\n45‑67.";
    const result = await analyzer.analyze(text);
    expect(result.detections.map((d) => [d.start, d.end, text.slice(d.start, d.end)])).toEqual([
      [8, 22, "079‑123‑\n45‑67"],
    ]);
    const session = createSession();
    const out = transform(text, result.detections, pseudo, session);
    expect(out.text).toBe("😀 Tél. TELEPHONE_001.");
    expect(reidentify(out.text, session).text).toBe(text);
  });
  it("partage le repère IBAN entre espaces et tirets Unicode", async () => {
    const text = "CH93–0076–2011–6238–5295–7 ; CH93 0076 2011 6238 5295 7";
    const result = await analyzer.analyze(text);
    expect(transform(text, result.detections, pseudo, createSession()).text).toBe(
      "IBAN_001 ; IBAN_001",
    );
  });
  it.each([
    ["IBAN CH93 0076 2011\n6238 5295 7.", "IBAN [IBAN]."],
    ["IBAN CH93 0076 2011 \r\n 6238 5295 7.", "IBAN [IBAN]."],
    ["IBAN CH93\u20090076\u20092011\u20096238\u20095295\u20097.", "IBAN [IBAN]."],
    ["IBAN CH93 00\u00ad76 2011 6238 5295 7.", "IBAN [IBAN]."],
    ["AVS 756.1234.\n5678.97.", "AVS [AVS]."],
    ["AVS 756\u20111234\u20115678\u201197.", "AVS [AVS]."],
    ["AVS 756\u20131234\u20135678\u201397.", "AVS [AVS]."],
    ["AVS 756.12\u200b34.5678.97.", "AVS [AVS]."],
    ["Tél. 079 123\n45 67.", "Tél. [TELEPHONE]."],
    ["Téléphone : 079\u2011123\u201145\u201167.", "Téléphone : [TELEPHONE]."],
    ["Téléphone : 06\u201312\u201334\u201356\u201378.", "Téléphone : [TELEPHONE]."],
    ["Carte 4111\u20131111\u20131111\u20131111.", "Carte [CARTE]."],
  ])("remplace en entier %j", async (text, expected) => {
    expect(await clean(text)).toBe(expected);
  });

  it.each([
    // Clé fausse : le validateur reste le garde-fou, même sur la vue normalisée.
    "AVS 756\u20111234\u20115678\u201198.",
    "IBAN CH93 0076 2011\n6238 5295 8.",
    // Saut de ligne double : deux paragraphes, pas un identifiant.
    "Réf. 079 123\n\n45 67.",
    // Plages et intervalles en prose.
    "Années 2019–2021, pages 12–14.",
  ])("ne crée pas de détection pour %j", async (text) => {
    const result = await analyzer.analyze(text);
    const ids = result.detections.filter((d) =>
      ["IBAN", "CH_AVS", "PHONE", "CREDIT_CARD"].includes(d.entityType),
    );
    expect(ids).toEqual([]);
  });

  it("garde l'IBAN d'une ligne suivie d'une ligne de chiffres", async () => {
    expect(await clean("IBAN CH93 0076 2011 6238 5295 7\n12 personnes")).toBe(
      "IBAN [IBAN]\n12 personnes",
    );
  });

  it("rend l'intervalle d'origine et restitue le texte exact au retour", async () => {
    const text = "Versement sur CH93 0076 2011\n6238 5295 7 (AVS 756\u20111234\u20115678\u201197).";
    const result = await analyzer.analyze(text);
    const values = result.detections.map((d) => text.slice(d.start, d.end));
    expect(values).toEqual(["CH93 0076 2011\n6238 5295 7", "756\u20111234\u20115678\u201197"]);
    const session = createSession();
    const out = transform(text, result.detections, pseudo, session);
    expect(out.text).toBe("Versement sur IBAN_001 (AVS AVS_001).");
    expect(reidentify(out.text, session).text).toBe(text);
  });

  it("rattache un identifiant écrit avec des séparateurs Unicode à sa forme usuelle", async () => {
    const text = "AVS 756\u20111234\u20115678\u201197, rappel : 756.1234.5678.97.";
    const result = await analyzer.analyze(text);
    const out = transform(text, result.detections, pseudo, createSession());
    expect(out.text).toBe("AVS AVS_001, rappel : AVS_001.");
  });

  it.each([
    [
      "Tél. 079\u2011123\u201145\u201167\n022\u2011345\u201167\u201189.",
      "Tél. [TELEPHONE]\n[TELEPHONE].",
    ],
    ["AVS 756\u20111234\u20115678\u201197\n756\u20119217\u20110769\u201185.", "AVS [AVS]\n[AVS]."],
    // IBAN belge : dernier groupe de 4, suivi d'une ligne de 4 chiffres.
    ["IBAN BE68\u20095390\u20090754\u20097034\n1234 dossiers.", "IBAN [IBAN]\n1234 dossiers."],
  ])("garde chaque identifiant de deux lignes voisines %j", async (text, expected) => {
    expect(await clean(text)).toBe(expected);
  });

  it("n'évince pas une détection d'origine par une lecture à cheval sur deux lignes", async () => {
    const rule: ActiveRule = {
      globalId: "essai/groupes",
      packId: "essai",
      rule: {
        kind: "pattern",
        id: "groupes",
        entityType: "PHONE",
        score: 0.9,
        pattern: "(?<![0-9])[0-9]{3} [0-9]{3}(?![0-9])",
      },
    };
    const text = "Lot 111\n222 333.";
    const result = await createAnalyzer([rule]).analyze(text);
    expect(result.detections.map((d) => text.slice(d.start, d.end))).toEqual(["222 333"]);
    expect(result.discarded).toEqual([]);
  });

  it("une détection d'origine non validée n'écarte pas une lecture validée", async () => {
    const rules: ActiveRule[] = [
      {
        globalId: "essai/fin",
        packId: "essai",
        rule: {
          kind: "pattern",
          id: "fin",
          entityType: "PHONE",
          score: 0.9,
          pattern: "(?<![0-9])[0-9]{4} 99(?![0-9])",
        },
      },
      {
        globalId: "essai/carte",
        packId: "essai",
        rule: {
          kind: "pattern",
          id: "carte",
          entityType: "CREDIT_CARD",
          score: 0.6,
          pattern: "(?<![0-9])[0-9]{4}(?: [0-9]{4}){3}(?![0-9])",
          validator: "luhn",
        },
      },
    ];
    // Numéro de carte d'essai (Luhn valide), coupé par un saut de ligne.
    const text = "Carte 4111 1111\n1111 1111 99.";
    const result = await createAnalyzer(rules).analyze(text);
    expect(result.detections.map((d) => [d.entityType, text.slice(d.start, d.end)])).toEqual([
      ["CREDIT_CARD", "4111 1111\n1111 1111"],
    ]);
  });

  it("une détection d'origine qui exige un contexte absent n'écarte rien, même validée", async () => {
    const rules: ActiveRule[] = [
      {
        globalId: "essai/reference",
        packId: "essai",
        rule: {
          kind: "pattern",
          id: "reference",
          entityType: "FR_SIREN",
          score: 0.9,
          pattern: "(?<![0-9])[0-9]{4} [0-9]{5}(?![0-9])",
          validator: "fr_siren_luhn",
          context: { words: { fr: ["siren"], en: ["siren"] }, required: true },
        },
      },
      {
        globalId: "essai/carte",
        packId: "essai",
        rule: {
          kind: "pattern",
          id: "carte",
          entityType: "CREDIT_CARD",
          score: 0.6,
          pattern: "(?<![0-9])[0-9]{4}(?: [0-9]{4}){3}(?![0-9])",
          validator: "luhn",
        },
      },
    ];
    // Carte d'essai coupée par un saut de ligne ; « 0006 00007 » passe aussi la clé du SIREN. Le
    // mot de contexte est présent dans le texte, mais loin : la référence est écartée ensuite.
    const text = `Aucun SIREN.${" Texte.".repeat(20)}\nCarte 4111 1111\n1111 0006 00007.`;
    const result = await createAnalyzer(rules).analyze(text);
    expect(result.detections.map((d) => [d.entityType, text.slice(d.start, d.end)])).toEqual([
      ["CREDIT_CARD", "4111 1111\n1111 0006"],
    ]);
  });
});

it.each([
  "\u2009",
  "\u200b",
  "\u2000",
  "\u3000",
  "\u00ad",
  "\u200c",
  "\u200d",
  "\u2060",
  "\ufeff",
  "\u2011",
  "\u2013",
  "\u2212",
  "\ufe58",
  "\ufe63",
  "\uff0d",
  "\u205f",
  "\t",
  "\u00a0",
  "\u202f",
])("joint la ligne suivie du séparateur %j", async (separator) => {
  const value = "079 123\n" + separator + "45 67";
  const text = "😀 Tél. " + value + ".";
  const result = await analyzer.analyze(text);
  expect(result.detections.map((d) => [d.start, d.end])).toEqual([[8, 8 + value.length]]);
  const session = createSession();
  const out = transform(text, result.detections, pseudo, session);
  expect(out.text).toBe("😀 Tél. TELEPHONE_001.");
  expect(reidentify(out.text, session).text).toBe(text);
});
