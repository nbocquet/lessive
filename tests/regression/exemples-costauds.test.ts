/**
 * Les exemples « costauds » de docs/exemples/ (08 à 11) : données entièrement inventées (R10),
 * clés de contrôle valides, et ce que les règles seules en retirent. Sans modèle NER : les
 * résultats avec le modèle sont décrits dans docs/exemples/README.md, mesurés à la main.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createAnalyzer,
  createSession,
  PackRegistry,
  transform,
  validators,
  type Detection,
  type EntityType,
} from "../../src/core/index.ts";
import { bundledPackDirs, loadPackDir } from "../../packs/_tools/load.ts";

const registry = new PackRegistry();
for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
const analyzer = createAnalyzer(registry.activeRules());

const DIR = new URL("../../docs/exemples/", import.meta.url);
const FILES = [
  "08-fil-courriels-incident.txt",
  "09-dossier-sinistre.md",
  "10-ticket-incident-technique.md",
  "11-proces-verbal-conseil.md",
] as const;
type Name = (typeof FILES)[number];

const texts = Object.fromEntries(
  FILES.map((f) => [f, readFileSync(new URL(f, DIR), "utf8")]),
) as Record<Name, string>;

/**
 * Valeurs que les règles seules doivent détecter, par fichier (aucun modèle) : le type attendu et
 * la valeur. Chaque occurrence dans le texte doit être couverte par une détection de ce type (à
 * l'intervalle exact, sauf pour les noms, où le titre ou le prénom peut s'ajouter).
 */
const MUST_DETECT: Record<Name, ReadonlyArray<readonly [EntityType, string]>> = {
  "08-fil-courriels-incident.txt": [
    ["EMAIL", "claire.martin@transcotiere.example.org"],
    ["EMAIL", "karim.benhalima@chablais-numerique.example.org"],
    ["PHONE", "+41 25 555 01 12"],
    ["PHONE", "04 65 71 20 33"],
    ["PHONE", "06 39 98 21 47"],
    ["CH_UID", "CHE-003.141.507"],
    ["FR_SIRET", "001 234 509 00014"],
    ["IBAN", "CH52 0000 0000 0123 4567 8"],
    ["IP_ADDRESS", "198.51.100.23"],
    ["IP_ADDRESS", "2001:db8:4f2::58"],
    ["URL", "https://supervision.datalpe.example.com/d/billetterie-prod"],
    ["PERSON", "DUPONT Jean"],
    ["PERSON", "Claire Martin"],
    ["PERSON", "Camille Martin"],
    ["PERSON", "Noémie Pasquerel"],
    ["PERSON", "Rochaix"],
  ],
  "09-dossier-sinistre.md": [
    ["CH_AVS", "756.1234.5678.97"],
    ["CH_AVS", "756.9217.0769.85"],
    ["FR_NIR", "2 87 03 74 999 201 85"],
    ["FR_NIR", "1 84 09 74 999 317 68"],
    ["CH_UID", "CHE-000.314.154"],
    ["FR_SIRET", "009 876 509 00010"],
    ["FR_SIRET", "003 141 595 00011"],
    ["IBAN", "CH76 0000 0000 0112 2334 4"],
    ["IBAN", "FR93 0000 0000 0011 2233 4455 667"],
    ["IBAN", "FR14 2004 1010 0505 0001 3M02 606"],
    ["IBAN", "CH56 0483 5012 3456 7800 9"],
    ["CREDIT_CARD", "4012 8888 8888 1881"],
    ["CREDIT_CARD", "5105 1051 0510 5100"],
    ["IP_ADDRESS", "198.51.100.77"],
    ["URL", "https://intranet.assurances-boutdulac.example.org/sinistres/2026-004417"],
    ["PERSON", "Rémi Chatelanat"],
    ["PERSON", "Bastien Marchiset"],
  ],
  "10-ticket-incident-technique.md": [
    ["EMAIL", "fatou.diagne@example.org"],
    ["IBAN", "CH93 0076 2011 6238 5295 7"],
    ["IP_ADDRESS", "203.0.113.77"],
    ["IP_ADDRESS", "2001:db8:9a::5e"],
    ["SECRET", "Zt4$kP9vN2wQ"],
    ["SECRET", "Rm8#xYc41Lbd"],
    ["SECRET", "Xp3!mWv88Qzr"],
    ["SECRET", "svc_orders:Hq7!dLw29xZ"],
    ["USERNAME", "pengelmann"],
    ["PERSON", "Romain Valtier"],
    ["PERSON", "Priscille Engelmann"],
  ],
  "11-proces-verbal-conseil.md": [
    ["CH_UID", "CHE-001.234.500"],
    ["CH_AVS", "756.1234.5678.97"],
    ["IBAN", "CH86 0000 0000 0556 6778 8"],
    ["IBAN", "FR96 0000 0000 0009 8765 4321 098"],
    ["EMAIL", "greffe@regie-eaux.example.org"],
    ["EMAIL", "celia.pittet@example.org"],
    ["PERSON", "RAVESSOUD Odile"],
    ["PERSON", "Théo Ansermet"],
  ],
};

/**
 * Numéros à clé de contrôle : type attendu, validateur et forme. Les SIREN sont ceux qui ne
 * suivent pas un NIC ; les cartes ne sont pas prises dans un IBAN.
 */
const KEYED: ReadonlyArray<[EntityType, keyof typeof validators, RegExp]> = [
  ["CH_AVS", "ean13", /\b756\.\d{4}\.\d{4}\.\d{2}\b/gu],
  ["FR_NIR", "fr_nir_key", /\b[12] \d{2} \d{2} \d{2} \d{3} \d{3} \d{2}\b/gu],
  ["CH_UID", "ch_uid_mod11", /\bCHE-\d{3}\.\d{3}\.\d{3}\b/gu],
  ["IBAN", "iban_mod97", /\b(?:CH|FR)\d{2}(?: ?[0-9A-Z]{4}){4,6} ?[0-9A-Z]{1,4}\b/gu],
  ["FR_SIRET", "fr_siret_luhn", /\b\d{3} \d{3} \d{3} \d{5}\b/gu],
  ["FR_SIREN", "fr_siren_luhn", /\b\d{3} \d{3} \d{3}\b(?! \d{5})/gu],
  ["CREDIT_CARD", "luhn", /(?<!\b(?:CH|FR)\d{2}[\d ]*)\b\d{4} \d{4} \d{4} \d{4}\b/gu],
];

/** Numéros de chapitre de l'exemple 11, écrits comme des adresses IP (piège voulu). */
const NUMEROTATIONS = new Set(["4.12.3.1", "3.2.1.4"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

async function analyze(name: Name): Promise<{ text: string; detections: Detection[] }> {
  const text = texts[name];
  const { detections } = await analyzer.analyze(text);
  return { text, detections };
}

describe.each(FILES)("exemple %s", (name) => {
  it("détecte, avec les règles seules, chaque occurrence attendue, au bon type et au bon intervalle", async () => {
    const { text, detections } = await analyze(name);
    for (const [type, value] of MUST_DETECT[name]) {
      const starts = [...text.matchAll(new RegExp(escapeRegExp(value), "gu"))].map((m) => m.index);
      expect(starts.length, `${value} présent dans le texte`).toBeGreaterThan(0);
      for (const start of starts) {
        const end = start + value.length;
        const covering = detections.find(
          (d) =>
            d.entityType === type &&
            (type === "PERSON"
              ? d.start <= start && d.end >= end
              : d.start === start && d.end === end),
        );
        expect(covering, `${value} (${type}) à ${start}`).toBeDefined();
      }
    }
  });

  it("remplace ces valeurs en masquage et en pseudonymisation", async () => {
    const { text, detections } = await analyze(name);
    for (const mode of ["masking", "pseudonymization"] as const) {
      const out = transform(
        text,
        detections,
        { mode, defaultOperator: mode === "masking" ? "categorize" : "pseudonymize" },
        createSession(),
      );
      expect(out.errors).toEqual([]);
      const leaks = MUST_DETECT[name]
        .map(([, value]) => value)
        .filter((value) => out.text.includes(value));
      expect(leaks, `valeurs restées en clair (${mode})`).toEqual([]);
    }
  });

  it("n'utilise que des domaines et des adresses IP réservés à la documentation (R10)", () => {
    const text = texts[name];
    for (const [, host] of text.matchAll(/[\w.+-]+@([\w.-]+\.[a-z]{2,})/gu)) {
      expect(host, "domaine de courriel").toMatch(/(?:^|\.)example\.(?:org|com)$/u);
    }
    for (const [, host] of text.matchAll(/https?:\/\/([\w.-]+)/gu)) {
      expect(host, "domaine d'URL").toMatch(/(?:^|\.)example\.(?:org|com)$|^10\./u);
    }
    for (const [ip] of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/gu)) {
      if (NUMEROTATIONS.has(ip)) continue;
      expect(ip, "IPv4").toMatch(/^(?:192\.0\.2|198\.51\.100|203\.0\.113|10)\./u);
    }
    expect(text).not.toMatch(/anonymis/iu);
  });

  it("n'utilise que des numéros français des plages de fiction de l'ARCEP", () => {
    // Plan national de numérotation : 04 65 71 et 06 39 98 (01 99 00, 02 61 91, 03 53 01, 05 36 49).
    const fiction = /^0(?:199 ?00|261 ?91|353 ?01|465 ?71|536 ?49|639 ?98)/u;
    const found = [...texts[name].matchAll(/(?:\+33 ?|\b0)[1-9](?: ?\d{2}){4}\b/gu)];
    for (const [phone] of found) {
      const national = phone.replace(/^\+33 ?/u, "0").replace(/\s/gu, "");
      expect(national, `${phone} (numéro français)`).toMatch(fiction);
    }
  });

  it("n'utilise que des numéros suisses d'indicatifs sans service au plan E.164, tous détectés", async () => {
    // Tableau de répartition des plages (RS 784.101.113/2.2, 8e éd., en vigueur au 1.3.2024) :
    // 023, 025 et 070 n'ont aucun type de service, donc aucun bloc n'y est attribuable.
    const sansService = /^0(?:23|25|70)\d{7}$/u;
    const { text, detections } = await analyze(name);
    const found = [
      ...text.matchAll(
        /\+41[ ]?\d{2}(?:[ ]?\d{2,3}){3}(?!\d)|(?<![\d+] ?)\b0(?:2\d|7\d) \d{3} \d{2} \d{2}\b/gu,
      ),
    ];
    for (const m of found) {
      const national = m[0].replace(/^\+41 ?/u, "0").replace(/\s/gu, "");
      expect(national, `${m[0]} (numéro suisse)`).toMatch(sansService);
      const d = detections.find(
        (x) => x.entityType === "PHONE" && x.start === m.index && x.end === m.index + m[0].length,
      );
      expect(d, `${m[0]} détecté comme PHONE`).toBeDefined();
    }
    if (name.startsWith("08") || name.startsWith("11")) expect(found.length).toBeGreaterThan(0);
  });

  it("ne contient que des numéros à clé valide, tous détectés comme tels", async () => {
    const { text, detections } = await analyze(name);
    for (const [type, validator, shape] of KEYED) {
      for (const [value] of text.matchAll(shape)) {
        expect(validators[validator](value), `${value} (${type})`).toBe(true);
        const found = detections.find(
          (d) => d.entityType === type && text.slice(d.start, d.end) === value,
        );
        expect(found, `${value} détecté comme ${type}`).toBeDefined();
        expect(found?.validated).toBe(true);
      }
    }
  });
});

describe("exemple 08 : variantes d'une même personne", () => {
  it("rattache « DUPONT Jean » à « Jean Dupont » et sépare les deux Martin", async () => {
    const { text, detections } = await analyze("08-fil-courriels-incident.txt");
    const session = createSession();
    transform(
      text,
      detections,
      { mode: "pseudonymization", defaultOperator: "pseudonymize" },
      session,
    );
    const persons = session.entities().filter((e) => e.entityType === "PERSON");
    const owner = (form: string) => persons.find((e) => e.surfaceForms.includes(form));
    const dupont = owner("Jean Dupont");
    expect(dupont).toBeDefined();
    expect(owner("DUPONT Jean")).toBe(dupont);
    const claire = owner("Claire Martin");
    const camille = owner("Camille Martin");
    expect(claire).toBeDefined();
    expect(camille).toBeDefined();
    expect(claire).not.toBe(camille);
    // L'identifiant CMARTIN peut désigner l'une ou l'autre : il ne se rattache à aucune.
    const login = owner("CMARTIN");
    expect(login).not.toBe(claire);
    expect(login).not.toBe(camille);
  });

  it("compte vingt-deux messages, au moins dix personnes et onze courriels distincts", async () => {
    const { text, detections } = await analyze("08-fil-courriels-incident.txt");
    expect(text.match(/^Message \d+\/22$/gmu)).toHaveLength(22);
    const emails = new Set(
      detections
        .filter((d) => d.entityType === "EMAIL")
        .map((d) => text.slice(d.start, d.end).toLowerCase()),
    );
    expect(emails.size).toBeGreaterThanOrEqual(11);
    const session = createSession();
    transform(
      text,
      detections,
      { mode: "pseudonymization", defaultOperator: "pseudonymize" },
      session,
    );
    expect(
      session.entities().filter((e) => e.entityType === "PERSON").length,
    ).toBeGreaterThanOrEqual(10);
  });
});

describe("exemples 08 et 10 : constats #72, #73 et #74", () => {
  it("exemple 10 : ni le mot de passe de l'URL de connexion, ni le nom du chemin, ni celui de sudo ne fuient", async () => {
    const { text, detections } = await analyze("10-ticket-incident-technique.md");
    const out = transform(
      text,
      detections,
      { mode: "masking", defaultOperator: "mask" },
      undefined,
    ).text;
    for (const secret of ["Hq7!", "dLw29xZ", "pengelmann", "Xp3!mWv88Qzr"]) {
      expect(out, secret).not.toContain(secret);
    }
    // PWD n'est plus un mot de passe : la clé reste lisible, seul le compte du chemin est remplacé.
    expect(out).toMatch(/PWD=\/home\/[^\s;]+ ; USER=root ;/u);
  });

  it("exemple 08 : « Re: » d'un objet reste lisible, CMARTIN reste détecté", async () => {
    const { text, detections } = await analyze("08-fil-courriels-incident.txt");
    const found = detections.map((d) => text.slice(d.start, d.end));
    expect(found).not.toContain("Re:");
    expect(found).toContain("CMARTIN");
  });
});

describe("tous les exemples de docs/exemples/", () => {
  it("n'utilisent ni example.fr ni example.ch, domaines enregistrés par des tiers", () => {
    for (const file of readdirSync(DIR).filter((f) => !f.endsWith("README.md"))) {
      expect(readFileSync(new URL(file, DIR), "utf8"), file).not.toMatch(/example\.(?:fr|ch)\b/u);
    }
  });

  it("l'exemple 04 a un NIR à clé valide et à commune 999, détecté", async () => {
    const text = readFileSync(new URL("04-dossier-administratif-fr.txt", DIR), "utf8");
    const nir = /\b[12] \d{2} \d{2} \d{2} (\d{3}) \d{3} \d{2}\b/u.exec(text);
    expect(nir).not.toBeNull();
    expect(nir?.[1]).toBe("999");
    expect(validators.fr_nir_key(nir![0])).toBe(true);
    const { detections } = await analyzer.analyze(text);
    const found = detections.find(
      (d) => d.entityType === "FR_NIR" && text.slice(d.start, d.end) === nir![0],
    );
    expect(found?.validated).toBe(true);
  });
});
