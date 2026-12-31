/**
 * Modèle fourni (ADR 0004), dans Chrome headless : rien n'est téléchargé avant le clic, l'installation
 * passe par la même origine, le NER pseudonymise ensuite le nom, et aucun texte n'est stocké.
 *
 * Le test ajoute le modèle à `dist/` (comme le build de publication avec `LESSIVE_BUNDLED_MODEL`) puis
 * le retire. Sauté si `Xenova/camembert-ner` n'est pas sur disque.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeBundle } from "../../scripts/bundled-model.ts";
import {
  DIST,
  NEEDLES,
  RESULT_PREVIEW,
  SENSITIVE,
  SKIP_MESSAGE,
  Session,
  chromeOrNull,
} from "./harness.ts";

const chrome = chromeOrNull();
const MODEL_DIR = [
  join(DIST, "..", "models", "Xenova", "camembert-ner"),
  "/mnt/user-data/uploads/lessive/models/Xenova/camembert-ner",
].find((d) => existsSync(join(d, "onnx", "model_quantized.onnx")));
const BUNDLE = join(DIST, "models");

const skip = !chrome ? SKIP_MESSAGE : !MODEL_DIR ? "Xenova/camembert-ner absent du disque" : false;

describe("modèle fourni (e2e)", { skip }, () => {
  let s: Session;

  before(async () => {
    writeBundle(DIST, MODEL_DIR ?? "");
    s = await Session.start();
  });

  after(async () => {
    await s?.close();
    rmSync(BUNDLE, { recursive: true, force: true });
  });

  it("propose le modèle sans le télécharger, l'installe au clic, puis s'en sert", async () => {
    await s.navigate("/");
    await s.waitFor(
      `document.body.textContent.includes("Installer le modèle fourni")`,
      "proposition du modèle fourni",
    );
    const before = s.server.requests.filter((p) => p.startsWith("/models/"));
    assert.deepEqual(
      before,
      ["/models/bundled/bundle.json"],
      "seule la fiche est lue avant le clic",
    );

    await s.clickButton("Installer le modèle fourni");
    await s.waitFor(
      `document.querySelector(".model .info")?.textContent.includes("Xenova/camembert-ner")`,
      "installation du modèle fourni",
      120_000,
    );
    assert.ok(
      s.server.requests.includes("/models/bundled/onnx/model_quantized.onnx"),
      "le modèle vient de l'origine de l'application",
    );

    const ner = await s.runJourney({ ner: true });
    assert.ok(!ner.transformed.includes(SENSITIVE.name), "nom non remplacé avec le NER");
    assert.ok(ner.reidentified.includes(SENSITIVE.name), "nom non réidentifié");

    // Le vocabulaire du modèle contient des suites de chiffres (« 7569217 ») : un fragment déjà présent
    // dans les fichiers du modèle ne prouve rien, on ne le cherche pas.
    const vocab = readFileSync(join(MODEL_DIR ?? "", "tokenizer.json"), "utf8");
    const needles = [...NEEDLES, SENSITIVE.name].filter((n) => !vocab.includes(n));
    assert.ok(needles.includes(SENSITIVE.name) && needles.length >= NEEDLES.length - 2);
    const report = await s.inspectStorage(needles);
    assert.deepEqual(report.hits, [], "valeur du texte retrouvée dans un stockage");
    assert.ok(
      report.cache.some((c) => c.name === "lessive-models-v1"),
      "modèle conservé dans le cache de l'application",
    );
    assert.deepEqual(s.foreign, []);
  });

  it("ne laisse aucun prénom en clair et sépare deux personnes du même nom (#98)", async () => {
    // Scores propres à ONNX Runtime Web : le même modèle sous Node ne montrait pas le défaut.
    const cases: [string, string][] = [
      [
        "Claire Martin et Paul Martin arrivent. Mme Martin signe.",
        "PERSONNE_a et PERSONNE_b arrivent. Mme PERSONNE_c signe.",
      ],
      [
        "Rose Müller et Chinwe Müller arrivent. Mme Müller repart.",
        "PERSONNE_a et PERSONNE_b arrivent. Mme PERSONNE_c repart.",
      ],
    ];
    for (const [text, expected] of cases) {
      const last = text.slice(text.lastIndexOf(" ") + 1);
      await s.type("#source-text", text);
      await s.waitFor(
        `document.querySelector(${JSON.stringify(RESULT_PREVIEW)})?.innerText.includes(${JSON.stringify(last)})`,
        "analyse des homonymes",
        60_000,
      );
      const names = new Map<string, string>();
      const shape = (await s.text(RESULT_PREVIEW)).trim().replace(/PERSONNE_\d{3}/g, (token) => {
        if (!names.has(token)) names.set(token, `PERSONNE_${"abc"[names.size] ?? "?"}`);
        return names.get(token) as string;
      });
      assert.equal(shape, expected);
    }
    assert.deepEqual(s.foreign, []);
  });

  it("lit la fin d'un morceau dense qui dépasse la fenêtre de 512 jetons du modèle", async () => {
    // Données inventées : 900 caractères de références (plus de 512 jetons), puis un nom que seul
    // le modèle reconnaît. Le pipeline tronquait ce morceau en silence (audit, constat 1).
    const dense = "a1-b2-c3-d4 ".repeat(80).slice(0, 900);
    await s.type("#source-text", `${dense}\nVu avec Chinwe Adeyemi ce matin.`);
    await s.waitFor(
      `document.querySelector(${JSON.stringify(RESULT_PREVIEW)})?.innerText.includes("ce matin")`,
      "analyse du texte dense",
      180_000,
    );
    const transformed = await s.text(RESULT_PREVIEW);
    assert.ok(!transformed.includes("Adeyemi"), "nom en fin de morceau dense laissé en clair");
    assert.match(transformed, /Vu avec PERSONNE_\d{3} ce matin/);
    assert.deepEqual(s.foreign, []);
  });
});
