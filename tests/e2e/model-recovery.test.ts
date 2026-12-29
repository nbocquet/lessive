/**
 * Modèle local réel, sans fenêtre : repli mémoire, redémarrage après erreur ou annulation,
 * puis perte effective du cache. LESSIVE_TEST_MODEL permet de désigner un modèle hors dépôt.
 * Les pannes sont injectées côté page ; les vrais workers et le vrai moteur NER sont utilisés.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { DIST, Session, RESULT_PREVIEW, SKIP_MESSAGE, chromeOrNull } from "./harness.ts";

const model = process.env["LESSIVE_TEST_MODEL"] ?? join(DIST, "..", "models/Xenova/camembert-ner");
const skip = !chromeOrNull()
  ? SKIP_MESSAGE
  : !existsSync(join(model, "onnx/model_quantized.onnx"))
    ? "Xenova/camembert-ner absent : définir LESSIVE_TEST_MODEL"
    : false;

// Ne conserve que les types de messages, jamais le texte original (R5).
const instrumentWorkers = `
  window.workers = [];
  window.stall = false;
  window.blocked = 0;
  const Original = window.Worker;
  window.Worker = class extends Original {
    constructor(...args) {
      super(...args);
      window.workers.push(this);
      this.messages = [];
      const send = this.postMessage.bind(this);
      this.postMessage = (m) => {
        this.messages.push({ type: m.type, kind: m.model?.kind });
        if (window.stall && m.type === 'analyze') { window.blocked++; return; }
        return send(m);
      };
      const terminate = this.terminate.bind(this);
      this.terminate = () => { this.terminated = true; terminate(); };
    }
  };
`;

async function pickModel(s: Session): Promise<void> {
  const doc = await s.send("DOM.getDocument");
  const found = await s.send("DOM.querySelector", {
    nodeId: (doc["root"] as { nodeId: number }).nodeId,
    selector: "input[webkitdirectory]",
  });
  await s.send("DOM.setFileInputFiles", { nodeId: found["nodeId"], files: [model] });
  // Le composant vide le sélecteur après validation, sans garder ses FileList.
  await s.waitFor(
    `document.querySelector('.model .info') && !document.querySelector('input[webkitdirectory]').value`,
    "sélection du modèle terminée",
  );
}

async function analyze(s: Session, ending: string): Promise<void> {
  await s.type("#source-text", `Vu avec Chinwe Adeyemi ${ending}.`);
  await s.waitFor(
    `document.querySelector(${JSON.stringify(RESULT_PREVIEW)})?.innerText.includes(${JSON.stringify(ending)})`,
    "résultat NER",
    180_000,
  );
  assert.equal(
    await s.evaluate(`document.querySelector('.model .status').dataset.status`),
    "ready",
  );
  assert.ok(!(await s.text(RESULT_PREVIEW)).includes("Adeyemi"), "nom laissé en clair");
}

for (const storage of ["refused", "absent", "cache"] as const) {
  it(
    `conserve le modèle après remplacement, erreur et annulation forcée (${storage})`,
    { skip },
    async () => {
      const s = await Session.start();
      try {
        const refusal =
          storage === "refused"
            ? `CacheStorage.prototype.open = async () => { throw new DOMException('Refus synthétique', 'SecurityError'); };`
            : storage === "absent"
              ? `Object.defineProperty(window, 'caches', { value: undefined });`
              : "";
        await s.send("Page.addScriptToEvaluateOnNewDocument", {
          source: instrumentWorkers + refusal,
        });
        await s.navigate();
        await pickModel(s);
        assert.ok(
          (await s.evaluate<string>(`document.querySelector('.model .info').textContent`)).includes(
            storage === "cache" ? "cache local" : "Mémoire",
          ),
        );
        await analyze(s, "ce matin");
        await analyze(s, "demain");
        // Déclenche le gestionnaire d'erreur réel du client, qui termine effectivement le worker.
        await s.evaluate(`window.workers.at(-1).onerror(new Event('error'))`);
        await analyze(s, "vendredi");
        await s.evaluate(`window.stall = true`);
        await s.type("#source-text", "Vu avec Chinwe Adeyemi lundi.");
        await s.waitFor(`window.blocked === 1`, "analyse rendue muette");
        assert.equal(await s.evaluate(`document.activeElement.id`), "source-text");
        assert.equal(
          await s.evaluate(
            `[...document.querySelectorAll('#resultat button')].some(b => /Copier|Télécharger/.test(b.textContent) && !b.disabled)`,
          ),
          false,
        );
        await s.type("#source-text", "Vu avec Chinwe Adeyemi mardi.");
        await s.waitFor(`window.workers.at(-1).terminated`, "délai d'annulation et arrêt forcé");
        await s.evaluate(`window.stall = false`);
        await analyze(s, "mercredi");
        assert.equal(await s.evaluate(`window.workers.length`), 3);
        assert.deepEqual(
          await s.evaluate(`window.workers.map(w => w.messages[0])`),
          Array.from({ length: 3 }, () => ({
            type: "set-model",
            kind: storage === "cache" ? "cache" : "memory",
          })),
        );
        assert.deepEqual(s.foreign, []);
      } finally {
        await s.close();
      }
    },
  );
}

it("arrête la sortie après éviction du cache et redémarrage du worker", { skip }, async () => {
  const s = await Session.start();
  try {
    await s.send("Page.addScriptToEvaluateOnNewDocument", { source: instrumentWorkers });
    await s.navigate();
    await s.setMode("pseudonymization");
    await pickModel(s);
    await analyze(s, "ce matin");
    const previous = await s.text(RESULT_PREVIEW);
    assert.match(previous, /PERSONNE_\d{3}/);
    await s.clickLabelled("J'ai relu le résultat");
    assert.ok(
      await s.evaluate(
        `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === "Copier le texte pour l'IA" && !b.disabled)`,
      ),
    );
    await s.evaluate(`caches.delete('lessive-models-v1')`);
    await s.evaluate(`window.workers.at(-1).onerror(new Event('error'))`);
    await s.type("#source-text", "Vu avec Orvalys demain.");
    await s.waitFor(
      `document.querySelector('.model .status').dataset.status === 'absent'`,
      "modèle absent",
    );
    assert.equal(
      await s.evaluate(`Boolean(document.querySelector(${JSON.stringify(RESULT_PREVIEW)}))`),
      false,
    );
    await s.waitFor(
      `document.querySelector('#resultat [role=alert]')?.textContent.includes("l'analyse est arrêtée")`,
      "sortie arrêtée",
    );
    const message = await s.text("#resultat [role=alert]");
    assert.ok(message.includes("Votre texte original et vos correspondances sont conservés"));
    assert.ok(message.includes("Recharger le modèle"));
    assert.ok(message.includes("Continuer avec les règles seules"));
    assert.equal(
      await s.evaluate(`document.querySelector('#source-text').value`),
      "Vu avec Orvalys demain.",
    );
    assert.equal(
      await s.evaluate(
        `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === "Copier le texte pour l'IA" && !b.disabled)`,
      ),
      false,
    );
    // Les repères du résultat précédent restent réidentifiables malgré l'arrêt.
    await s.type("#llm-response", previous);
    await s.waitFor(
      `document.querySelector('#reponse .restored')?.textContent.includes('Chinwe Adeyemi')`,
      "correspondances préservées",
    );
    // Le bouton placé à la place du résultat ouvre directement le sélecteur du modèle.
    await s.clickButton("Recharger le modèle");
    assert.equal(await s.evaluate(`document.querySelector('details.settings').open`), true);
    assert.equal(await s.evaluate(`document.activeElement.id`), "settings-model");
    await pickModel(s);
    await s.waitForResult(180_000);
    assert.equal(
      await s.evaluate(`document.querySelector('.model .status').dataset.status`),
      "ready",
    );
    assert.equal(
      await s.evaluate(`document.querySelector('#source-text').value`),
      "Vu avec Orvalys demain.",
    );
    // Oublier le modèle ne vaut pas accord pour produire une sortie dégradée.
    await s.clickButton("Oublier le modèle");
    await s.waitFor(
      `document.querySelector('#resultat [role=alert]')?.textContent.includes("l'analyse est arrêtée")`,
      "nouvelle sortie arrêtée",
    );
    // L'utilisateur peut choisir de continuer explicitement par les règles seules.
    await s.clickButton("Continuer avec les règles seules");
    await s.waitForResult();
    assert.ok((await s.text(RESULT_PREVIEW)).includes("demain."));
    assert.equal(
      await s.evaluate(
        `[...document.querySelectorAll('label')].find(l => l.textContent.includes('Reconnaître les noms'))?.querySelector('input').checked`,
      ),
      false,
    );
    assert.deepEqual(s.foreign, []);
  } finally {
    await s.close();
  }
});
