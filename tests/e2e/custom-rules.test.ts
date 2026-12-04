/** #77 : données fictives, vrais fichiers locaux, worker et parcours web hors ligne. */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { RESULT_PREVIEW, SKIP_MESSAGE, Session, chromeOrNull } from "./harness.ts";

const TEXT = "CLT-008693, CLT-008693. CLT-00427 CLT-0086939 XCLT-008693";

describe(
  "règles personnalisées hors ligne (#77)",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    let exported: string;
    let baseline = 0;
    const click = (id: string) =>
      s.evaluate(`document.querySelector(${JSON.stringify(id)}).click()`);
    const importJson = (json: string) =>
      s.evaluate(`(() => {
    const file = new File([${JSON.stringify(json)}], 'exemple.json', { type: 'application/json' });
    const transfer = new DataTransfer(); transfer.items.add(file);
    const input = document.querySelector('#custom-import'); input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);

    before(async () => {
      s = await Session.start();
      await s.navigate("/");
      await s.evaluate(
        `document.querySelector('details.settings').open = true; document.querySelector('details.custom-rules').open = true`,
      );
      // Charge le worker de l'application avant de couper le réseau.
      await click("#custom-test");
      await s.waitFor(`document.querySelector('#custom-preview')`, "premier aperçu");
      await s.waitFor(
        `document.querySelector('.offline.ready')`,
        "préchargement hors ligne terminé",
        30000,
      );
      await s.setOffline(true);
      baseline = s.net.length;
    });
    after(async () => {
      await s?.close();
    });

    it("génère et teste la règle avec le moteur, puis exporte les seules règles", async () => {
      await click("#custom-save");
      await s.type("#custom-example", TEXT);
      await click("#custom-test");
      await s.waitFor(
        `document.querySelector('#custom-preview')?.textContent.includes('2 occurrences retenues')`,
        "deux occurrences dans l’aperçu",
      );
      const preview = await s.text("#custom-preview");
      assert.ok(preview.includes("2 occurrence(s) → LOGIN_001"));
      await s.evaluate(`(() => {
      const original = URL.createObjectURL;
      URL.createObjectURL = (blob) => { globalThis.exportedRuleBlob = blob; return original.call(URL, blob); };
      document.addEventListener('click', (e) => { if (e.target instanceof HTMLAnchorElement && e.target.download === 'lessive-regles.json') e.preventDefault(); });
    })()`);
      await click("#custom-export");
      exported = await s.evaluate<string>(`globalThis.exportedRuleBlob.text()`);
      assert.deepEqual(Object.keys(JSON.parse(exported)), ["rules"]);
      assert.equal(JSON.parse(exported).rules.length, 1);
      assert.ok(!exported.includes("008693"));
    });

    it("active, vérifie les deux occurrences et applique les deux modes", async () => {
      await s.type("#source-text", TEXT);
      await s.waitForResult();
      await click("#custom-activate");
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.startsWith('**********, **********.')`,
        "application après nouvelle analyse",
      );
      const review = await s.text("#verifier");
      assert.ok(review.includes("CLT-008693"));
      await s.setMode("pseudonymization");
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.startsWith('LOGIN_001, LOGIN_001.')`,
        "même repère pour les deux occurrences",
      );
      assert.ok((await s.text(RESULT_PREVIEW)).endsWith("CLT-00427 CLT-0086939 XCLT-008693"));
      await s.clickLabelled("J'ai relu le résultat");
    });

    it("un import invalide et un motif hors format conservent les règles actives", async () => {
      await importJson("{");
      await s.waitFor(
        `document.querySelector('.custom-rules [role=alert]')?.textContent.includes('illisible')`,
        "erreur JSON",
      );
      assert.ok((await s.text(".custom-rules summary")).includes("1 actives"));
      const bad = JSON.parse(exported);
      bad.rules[0].pattern = "(a+)+$";
      await importJson(JSON.stringify(bad));
      await s.waitFor(
        `document.querySelector('.custom-rules [role=alert]')?.textContent.includes('Règle n° 1')`,
        "règle hors format signalée",
      );
      await s.type("#source-text", TEXT + ".");
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.startsWith('LOGIN_001, LOGIN_001.')`,
        "règles actives conservées",
      );
    });

    it("réimporte le JSON exporté et reproduit le même aperçu", async () => {
      await importJson(exported);
      await s.waitFor(
        `document.querySelector('.custom-rules [role=status]')?.textContent.includes('Fichier ouvert')`,
        "import du JSON exporté",
      );
      await click("#custom-test");
      await s.waitFor(
        `document.querySelector('#custom-preview')?.textContent.includes('2 occurrence(s) → LOGIN_001')`,
        "aperçu identique après réimport",
      );
      await click("#custom-activate");
      await s.waitForResult();
    });

    it("exige le contexte immédiatement avant et ne remplace que la référence", async () => {
      await s.clickButton("Modifier Référence client");
      await s.type("#custom-contexts", "réf. client");
      await click("#custom-save");
      const text = "réf. client CLT-008693 ; CLT-008693";
      await s.type("#custom-example", text);
      await click("#custom-test");
      await s.waitFor(
        `document.querySelector('#custom-preview')?.textContent.includes('1 occurrences retenues')`,
        "aperçu avec contexte",
      );
      assert.ok(
        (await s.text("#custom-preview pre")).includes("réf. client LOGIN_001 ; CLT-008693"),
      );
      await click("#custom-activate");
      await s.type("#source-text", text);
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.includes('réf. client LOGIN_001 ; CLT-008693')`,
        "contexte dans le traitement final",
      );
    });

    it("ne fait aucune requête et ne stocke ni règles ni textes pendant le parcours", async () => {
      assert.deepEqual(s.foreign, []);
      assert.deepEqual(
        s.net.slice(baseline),
        [],
        "requête pendant la génération, aperçu, import, export ou application hors ligne",
      );
      const storage = await s.inspectStorage(["CLT-008693", "réf. client CLT-008693"]);
      assert.deepEqual(storage.hits, []);
      assert.equal(storage.localStorage, 0);
      assert.equal(storage.sessionStorage, 0);
      assert.deepEqual(storage.indexedDbs, []);
    });
    it("efface les règles au rechargement et permet de réimporter hors ligne", async () => {
      await s.reload();
      assert.equal(await s.evaluate<string>(`document.querySelector('#source-text').value`), "");
      await s.evaluate(
        `document.querySelector('details.settings').open = true; document.querySelector('details.custom-rules').open = true`,
      );
      assert.ok((await s.text(".custom-rules summary")).includes("0 actives"));
      await importJson(exported);
      await s.waitFor(
        `document.querySelector('.custom-rules [role=status]')?.textContent.includes('Fichier ouvert')`,
        "réimport après rechargement",
      );
      await click("#custom-activate");
      await s.type("#source-text", TEXT);
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.startsWith('**********, **********.')`,
        "application après réimport hors ligne",
      );
      assert.deepEqual(s.foreign, []);
    });
  },
);
