/**
 * Prénom laissé en clair et étiquette partagée avec le modèle de noms (#98). Textes inventés.
 *
 * Les jetons `RAW` sont ceux observés avec CamemBERT q8 sous ONNX Runtime Web (WASM), comme dans le
 * navigateur : ces tests n'ont pas besoin du modèle. Sous Node (CPU), les mêmes poids donnent des
 * scores plus élevés et la première cause ne se voit pas ; la dernière partie, avec le modèle s'il est
 * sur le disque, couvre surtout la seconde. Le parcours WASM réel est dans
 * `tests/e2e/bundled-model.test.ts`.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createAnalyzer,
  createSession,
  PackRegistry,
  reidentify,
  sentPseudonyms,
  tokenBalance,
  transform,
  type NerEngine,
  type Session,
  type TransformResult,
} from "../../src/core/index.ts";
import { buildDetections, recognizeSegments, type RawToken } from "../../src/ner/postprocess.ts";
import { TransformersNerEngine } from "../../src/ner/transformers-engine.ts";
import { bundledPackDirs, loadPackDir } from "../../packs/_tools/load.ts";

const registry = new PackRegistry();
for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
const analyzer = createAnalyzer(registry.activeRules());

/** Jetons observés, « index:mot:score » ; tous étaient étiquetés I-PER. */
const RAW: Readonly<Record<string, string>> = {
  "Claire Martin et Paul Martin arrivent. Mme Martin signe.":
    "1:Claire:.602 2:Martin:.840 4:Paul:.644 5:Martin:.927 9:Martin:.949",
  "Claire Martin et Paul Martin arrivent. Mme Martin signe, puis M. Martin repart.":
    "1:Claire:.602 2:Martin:.787 4:Paul:.640 5:Martin:.927 8:Mme:.582 9:Martin:.960 13:M:.519 14:.:.610 15:Martin:.964",
  "Claire Bernard et Paul Bernard arrivent. Mme Bernard signe.":
    "1:Claire:.634 2:Bernard:.842 4:Paul:.773 5:Bernard:.930 8:Mme:.647 9:Bernard:.963",
  "Claire Martin, Paul Durand et Rose Girard arrivent. Mme Girard signe.":
    "2:Martin:.625 4:Paul:.607 5:Durand:.777 7:Rose:.919 8:Girard:.958 12:Girard:.967",
  "Rose Müller et Chinwe Müller arrivent. Mme Müller signe.":
    "1:Rose:.928 2:M:.970 4:ller:.987 6:Ch:.995 7:in:.994 8:we:.995 9:M:.992 11:ller:.994 14:Mme:.700 15:M:.991 17:ller:.994",
  "Présents : LEFÈVRE Chinwe, Paul Lefèvre.":
    "4:L:.870 5:EF:.704 7:V:.889 8:RE:.834 9:Ch:.984 10:in:.980 11:we:.976 13:Paul:.878 14:Le:.978 15:f:.958 16:èvre:.987",
  "Claire Marchiset-Dubosson et Paul Marchiset-Dubosson arrivent.":
    "1:Claire:.994 2:March:.996 3:is:.996 4:et:.996 5:-:.996 6:Du:.997 7:bo:.994 8:sson:.997 10:Paul:.991 11:March:.996 12:is:.996 13:et:.996 14:-:.990 15:Du:.996 16:bo:.994 17:sson:.994",
  "Claire Martin arrive. Mme Martin signe.": "1:Claire:.476 2:Martin:.654 6:Martin:.916",
  "Claire Martin arrive. C. Martin signe.": "1:Claire:.729 2:Martin:.860 7:Martin:.887",
  "MARTIN Claire arrive. Mme Martin signe.": "1:MARTIN:.690 2:Claire:.431 6:Martin:.901",
  "Claire Martin et Paul Martin arrivent.": "1:Claire:.812 2:Martin:.804 4:Paul:.840 5:Martin:.941",
  "Mme Martin signe.": "2:Martin:.922",
};

const observed: NerEngine = {
  load: () => Promise.resolve(),
  dispose: () => Promise.resolve(),
  async recognize(text, ctx) {
    const raw = RAW[text];
    if (raw === undefined) throw new Error("Jetons non relevés pour ce texte.");
    const tokens = raw.split(" ").map((t): RawToken => {
      const [index, word, score] = t.split(":") as [string, string, string];
      return { entity: "I-PER", word, score: Number(score), index: Number(index) };
    });
    const spans = await recognizeSegments(text, () => Promise.resolve(tokens), { minScore: 0.5 });
    return buildDetections(spans, "observé", ctx.nextId);
  },
};

async function pseudonymize(
  text: string,
  ner?: NerEngine,
  session: Session = createSession(),
): Promise<TransformResult> {
  const knownPersons = session
    .entities()
    .filter((e) => e.entityType === "PERSON")
    .flatMap((e) => e.surfaceForms);
  const { detections, warnings } = await analyzer.analyze(text, {
    knownPersons,
    ...(ner ? { ner } : {}),
  });
  if (ner) expect(warnings).toEqual([]);
  return transform(
    text,
    detections,
    { mode: "pseudonymization", defaultOperator: "pseudonymize" },
    session,
  );
}

/** Les phrases de l'issue et leurs voisines : même sortie avec et sans le modèle. */
const DISTINCT: [string, string][] = [
  [
    "Claire Martin et Paul Martin arrivent. Mme Martin signe.",
    "PERSONNE_001 et PERSONNE_002 arrivent. Mme PERSONNE_003 signe.",
  ],
  [
    "Claire Martin et Paul Martin arrivent. Mme Martin signe, puis M. Martin repart.",
    "PERSONNE_001 et PERSONNE_002 arrivent. Mme PERSONNE_003 signe, puis M. PERSONNE_004 repart.",
  ],
  [
    "Claire Bernard et Paul Bernard arrivent. Mme Bernard signe.",
    "PERSONNE_001 et PERSONNE_002 arrivent. Mme PERSONNE_003 signe.",
  ],
  [
    "Claire Martin, Paul Durand et Rose Girard arrivent. Mme Girard signe.",
    "PERSONNE_001, PERSONNE_002 et PERSONNE_003 arrivent. Mme PERSONNE_003 signe.",
  ],
  [
    "Rose Müller et Chinwe Müller arrivent. Mme Müller signe.",
    "PERSONNE_001 et PERSONNE_002 arrivent. Mme PERSONNE_003 signe.",
  ],
  ["Présents : LEFÈVRE Chinwe, Paul Lefèvre.", "Présents : PERSONNE_001, PERSONNE_002."],
  [
    "Claire Marchiset-Dubosson et Paul Marchiset-Dubosson arrivent.",
    "PERSONNE_001 et PERSONNE_002 arrivent.",
  ],
];

/** Déjà corrects avant #98 : une seule personne, un seul repère. */
const SAME: [string, string][] = [
  ["Claire Martin arrive. Mme Martin signe.", "PERSONNE_001 arrive. Mme PERSONNE_001 signe."],
  ["Claire Martin arrive. C. Martin signe.", "PERSONNE_001 arrive. C. PERSONNE_001 signe."],
  ["MARTIN Claire arrive. Mme Martin signe.", "PERSONNE_001 arrive. Mme PERSONNE_001 signe."],
];

describe("aucun prénom en clair ni étiquette partagée (#98)", () => {
  it.each([...DISTINCT, ...SAME])("détections observées : %s", async (text, expected) => {
    expect((await pseudonymize(text, observed)).text).toBe(expected);
  });

  it.each([...DISTINCT, ...SAME])("sans modèle : %s", async (text, expected) => {
    expect((await pseudonymize(text)).text).toBe(expected);
  });

  it("plusieurs documents : « Mme Martin » reste à part après deux personnes du même nom", async () => {
    const session = createSession();
    const first = await pseudonymize("Claire Martin et Paul Martin arrivent.", observed, session);
    const second = await pseudonymize("Mme Martin signe.", observed, session);
    expect(first.text).toBe("PERSONNE_001 et PERSONNE_002 arrivent.");
    expect(second.text).toBe("Mme PERSONNE_003 signe.");
    expect(session.entities().find((e) => e.pseudonym === "PERSONNE_003")?.needsReview).toBe(true);
  });

  it("plusieurs documents : « Mme Martin » suit la seule personne connue", async () => {
    const session = createSession();
    await pseudonymize("Claire Martin arrive. Mme Martin signe.", observed, session);
    expect((await pseudonymize("Mme Martin signe.", observed, session)).text).toBe(
      "Mme PERSONNE_001 signe.",
    );
  });

  it("le retour rend chaque personne et le bilan compte trois repères", async () => {
    const text = "Claire Martin et Paul Martin arrivent. Mme Martin signe.";
    const session = createSession();
    const result = await pseudonymize(text, observed, session);
    const sent = sentPseudonyms(result, session);
    expect(sent).toEqual(["PERSONNE_001", "PERSONNE_002", "PERSONNE_003"]);

    const full = reidentify(result.text, session);
    expect(full.text).toBe(text);
    expect(tokenBalance(sent, result.text, full).missing).toEqual([]);

    const partial = "PERSONNE_002 confirme.";
    const back = reidentify(partial, session);
    expect(back.text).toBe("Paul Martin confirme.");
    const balance = tokenBalance(sent, partial, back);
    expect(balance.found).toEqual(["PERSONNE_002"]);
    expect(balance.missing).toEqual(["PERSONNE_001", "PERSONNE_003"]);
    expect(balance.unknown).toEqual([]);
  });
});

const modelPath = fileURLToPath(new URL("../../models/", import.meta.url));
const modelId = "Xenova/camembert-ner";
const hasModel = existsSync(`${modelPath}${modelId}/onnx/model_quantized.onnx`);

describe.skipIf(!hasModel)("aucun prénom en clair : CamemBERT local (#98)", () => {
  const engine = new TransformersNerEngine({ modelId, localModelPath: modelPath, device: "cpu" });
  beforeAll(() => engine.load(), 120_000);
  afterAll(() => engine.dispose());

  it.each([...DISTINCT, ...SAME])("%s", async (text, expected) => {
    // Le modèle natif inclut l'initiale (« C. Martin ») dans le nom : même repère, « C. » en moins.
    const withoutInitial = (value: string) => value.replace("C. PERSONNE", "PERSONNE");
    const { text: output } = await pseudonymize(text, engine);
    expect(withoutInitial(output)).toBe(withoutInitial(expected));
  });

  it.each([
    "Le code Ådelval est valide. Delval signe.",
    "Delval signe. Le code Ådelval est valide.",
    "Le code Évandelbrouck est valide. Vandelbrouck signe.",
    "Le code Orvalysé est invalide. Orvalys a signé.",
    "Orvalys a signé. Le code Orvalysé est invalide. Orvalys confirme.",
  ])("un mot voisin plus long ne découvre pas le nom : %s", async (text) => {
    const { text: output } = await pseudonymize(text, engine);
    expect(output).not.toMatch(/(?<!\p{L})(?:Delval|Vandelbrouck|Orvalys)(?!\p{L})/u);
  });
});
