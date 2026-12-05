/** #77 : données fictives, vrais fichiers locaux, worker et parcours web hors ligne. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { DIST, RESULT_PREVIEW, SKIP_MESSAGE, Session, chromeOrNull, distFiles } from "./harness.ts";

const EXAMPLE_SENTINEL = "qzv-example-31987";
const SOURCE_SENTINEL = "qzv-source-86429";
const RULE_SENTINEL = "qzv-rule-97531";
const SENTINELS = [EXAMPLE_SENTINEL, SOURCE_SENTINEL, RULE_SENTINEL];
const TEXT = "CLT-008693, CLT-008693. CLT-00427 CLT-0086939 XCLT-008693";

/** Un modèle déjà sur disque peut être fourni explicitement, sans aucun téléchargement. */
const MODEL_DIR = [
  process.env["LESSIVE_TEST_NER_DIR"],
  join(DIST, "..", "models", "Xenova", "camembert-ner"),
  "/mnt/user-data/uploads/lessive/models/Xenova/camembert-ner",
].find((path): path is string => !!path && existsSync(join(path, "onnx", "model_quantized.onnx")));

function assertStaticRequests(s: Session): void {
  const known = new Set(distFiles().map((f) => `${s.origin}/${f}`));
  known.add(s.origin + "/");
  // Sonde statique facultative : elle peut répondre 404 quand aucun modèle n'est fourni.
  known.add(s.origin + "/models/bundled/bundle.json");
  for (const request of s.net) {
    assert.equal(new URL(request.url).origin, s.origin);
    assert.ok(
      known.has(request.url),
      `URL absente des ressources de l'application : ${request.url}`,
    );
    assert.equal(request.method, "GET");
    assert.equal(request.postData, undefined);
    const dump = decodeURIComponent(JSON.stringify(request));
    for (const sentinel of SENTINELS)
      assert.ok(!dump.includes(sentinel), "sentinelle envoyée sur le réseau");
  }
  assert.deepEqual(s.foreign, []);
}

describe(
  "activation visible et logins externes sur Texte à protéger (#77)",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    let exported: string;
    const text =
      "compte : CLI-Externe.demo ; compte INV-EXEMPLE.TEST ; compte CLT-004271. CLI-Externe.demo INV-EXEMPLE.TEST CLT-004271 " +
      SOURCE_SENTINEL;
    const suffix = " CLI-Externe.demo INV-EXEMPLE.TEST CLT-004271 " + SOURCE_SENTINEL;
    const masked =
      "compte : **************** ; compte **************** ; compte **********." + suffix;
    const pseudo = "compte : LOGIN_001 ; compte LOGIN_002 ; compte LOGIN_003." + suffix;
    const click = (id: string) =>
      s.evaluate(`document.querySelector(${JSON.stringify(id)}).click()`);
    const open = () =>
      s.evaluate(
        `document.querySelector('details.settings').open = true; document.querySelector('details.custom-rules').open = true`,
      );
    const verifyModes = async () => {
      for (const [mode, expected] of [
        ["masking", masked],
        ["pseudonymization", pseudo],
      ] as const) {
        await s.setMode(mode);
        await s.waitFor(
          `document.querySelector('${RESULT_PREVIEW}')?.textContent === ${JSON.stringify(expected)}`,
          `résultat principal en ${mode}`,
        );
      }
    };
    before(async () => {
      s = await Session.start();
      await s.navigate("/");
      await open();
    });
    after(async () => {
      await s?.close();
    });

    it("enregistre une liste inactive, distingue l’aperçu puis active les trois formes sur le champ principal", async () => {
      for (const [prefix, format] of [
        ["CLI-", "external"],
        ["INV-", "external"],
        ["CLT-", "digits"],
      ]) {
        await s.type("#custom-name", "Règle fictive " + prefix);
        await s.type("#custom-prefix", prefix!);
        await s.type("#custom-contexts", "compte");
        await s.evaluate(
          `(() => { const el = document.querySelector('#custom-format'); el.value = ${JSON.stringify(format)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
        );
        await click("#custom-save");
      }
      assert.ok((await s.text("#custom-state")).includes("0 règles actives"));
      assert.ok((await s.text(".custom-rules summary")).includes("modifications non activées"));
      await s.type("#source-text", text);
      await s.waitForResult();
      assert.equal(await s.text(RESULT_PREVIEW), text);
      await s.type("#custom-example", text);
      await click("#custom-test");
      await s.waitFor(
        `document.querySelector('#custom-preview pre')?.textContent === ${JSON.stringify(pseudo)}`,
        "aperçu indépendant",
      );
      assert.equal(await s.text(RESULT_PREVIEW), text);
      await click("#custom-activate");
      await verifyModes();
      assert.ok((await s.text("#verifier")).includes("CLI-Externe.demo"));
      assert.ok((await s.text("#custom-state")).includes("3 règles actives"));
      assert.equal(await s.evaluate(`document.querySelector('#custom-activate').disabled`), true);
      await s.evaluate(`(() => {
        const create = URL.createObjectURL;
        URL.createObjectURL = (blob) => { globalThis.exportedRuleBlob = blob; return create.call(URL, blob); };
        document.addEventListener('click', (e) => { if (e.target instanceof HTMLAnchorElement && e.target.download === 'lessive-regles.json') e.preventDefault(); });
      })()`);
      await click("#custom-export");
      exported = await s.evaluate<string>(`globalThis.exportedRuleBlob.text()`);
      assert.equal(JSON.parse(exported).rules.length, 3);
      assert.ok(!exported.includes("Externe.demo"));
      await s.clickButton("Modifier Règle fictive CLI-");
      assert.equal(await s.evaluate(`document.querySelector('#custom-format').value`), "external");
      assert.equal(await s.evaluate(`document.querySelector('#custom-contexts').value`), "compte");
      assert.equal(await s.evaluate(`document.querySelector('#custom-digits')`), null);
      await s.clickButton("Annuler la modification");
      await s.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: true,
      });
      assert.equal(await s.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
      assert.equal(
        await s.evaluate(
          `getComputedStyle(document.querySelector('.custom-count')).display !== 'none'`,
        ),
        true,
      );
      await s.waitFor(`document.querySelector('.offline.ready')`, "préparation hors ligne");
      assertStaticRequests(s);
    });

    it("réimporte hors ligne après rechargement et reproduit les deux modes après activation explicite", async () => {
      await s.setOffline(true);
      await s.reload();
      await open();
      await s.evaluate(`(() => {
        const data = new DataTransfer(); data.items.add(new File([${JSON.stringify(exported)}], 'exemple.json', {type:'application/json'}));
        const input = document.querySelector('#custom-import'); input.files = data.files;
        input.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await s.waitFor(
        `document.querySelector('#custom-state')?.textContent.includes('modifications non activées')`,
        "import en attente d’activation",
      );
      await s.type("#source-text", text);
      await s.waitForResult();
      assert.equal(await s.text(RESULT_PREVIEW), text);
      const baseline = s.net.length;
      await click("#custom-activate");
      await verifyModes();
      assert.deepEqual(s.net.slice(baseline), []);
      assert.deepEqual(s.foreign, []);
      const storage = await s.inspectStorage([text, SOURCE_SENTINEL, "Règle fictive"]);
      assert.deepEqual(storage.hits, []);
      assert.equal(storage.localStorage, 0);
      assert.equal(storage.sessionStorage, 0);
      assert.deepEqual(storage.indexedDbs, []);
      for (const prefix of ["CLI-", "INV-", "CLT-"])
        await s.clickButton("Retirer Règle fictive " + prefix);
      assert.ok((await s.text("#custom-state")).includes("3 règles actives"));
      await click("#custom-activate");
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent === ${JSON.stringify(text)}`,
        "désactivation explicite de la liste vide",
      );
      assert.ok((await s.text("#custom-state")).includes("0 règles actives"));
    });
  },
);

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
      await s.type("#custom-name", RULE_SENTINEL);
      await click("#custom-save");
      await s.type("#custom-example", TEXT + " " + EXAMPLE_SENTINEL);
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
      assert.ok(exported.includes(RULE_SENTINEL));
      assert.ok(!exported.includes(EXAMPLE_SENTINEL));
      assert.ok(!exported.includes(SOURCE_SENTINEL));
    });

    it("active, vérifie les deux occurrences et applique les deux modes", async () => {
      await s.type("#source-text", TEXT + " " + SOURCE_SENTINEL);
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
      assert.ok(
        (await s.text(RESULT_PREVIEW)).endsWith(
          "CLT-00427 CLT-0086939 XCLT-008693 " + SOURCE_SENTINEL,
        ),
      );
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
      await s.type("#source-text", TEXT + ". " + SOURCE_SENTINEL);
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
      await s.clickButton("Modifier " + RULE_SENTINEL);
      await s.type("#custom-contexts", "réf. client");
      await click("#custom-save");
      const text = "réf. client CLT-008693 ; CLT-008693";
      await s.type("#custom-example", text + " " + EXAMPLE_SENTINEL);
      await click("#custom-test");
      await s.waitFor(
        `document.querySelector('#custom-preview')?.textContent.includes('1 occurrences retenues')`,
        "aperçu avec contexte",
      );
      assert.ok(
        (await s.text("#custom-preview pre")).includes("réf. client LOGIN_001 ; CLT-008693"),
      );
      await click("#custom-activate");
      await s.type("#source-text", text + " " + SOURCE_SENTINEL);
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
      const storage = await s.inspectStorage(SENTINELS);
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
      await s.type("#source-text", TEXT + " " + SOURCE_SENTINEL);
      await s.waitFor(
        `document.querySelector('${RESULT_PREVIEW}')?.textContent.startsWith('**********, **********.')`,
        "application après réimport hors ligne",
      );
      assert.deepEqual(s.foreign, []);
    });
  },
);

describe(
  "règles personnalisées en ligne : ressources et données distinctes",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    before(async () => {
      s = await Session.start();
      await s.navigate("/");
    });
    after(async () => {
      await s?.close();
    });

    it("autorise uniquement les ressources statiques de même origine, sans envoyer les trois sentinelles", async () => {
      await s.evaluate(
        `document.querySelector('details.settings').open = true; document.querySelector('details.custom-rules').open = true`,
      );
      await s.type("#custom-name", RULE_SENTINEL);
      await s.type("#custom-example", EXAMPLE_SENTINEL + " CLT-008693");
      await s.evaluate(`document.querySelector('#custom-save').click()`);
      await s.evaluate(`document.querySelector('#custom-test').click()`);
      await s.waitFor(
        `document.querySelector('#custom-preview')?.textContent.includes('LOGIN_001')`,
        "premier aperçu en ligne avec chargement du worker",
      );
      await s.evaluate(`(() => {
        const create = URL.createObjectURL;
        URL.createObjectURL = (blob) => { globalThis.exportedRuleBlob = blob; return create.call(URL, blob); };
        document.addEventListener('click', (e) => { if (e.target instanceof HTMLAnchorElement && e.target.download === 'lessive-regles.json') e.preventDefault(); });
        document.querySelector('#custom-export').click();
      })()`);
      const json = await s.evaluate<string>(`globalThis.exportedRuleBlob.text()`);
      assert.ok(json.includes(RULE_SENTINEL));
      assert.ok(!json.includes(EXAMPLE_SENTINEL));
      assert.ok(!json.includes(SOURCE_SENTINEL));
      await s.evaluate(`(() => {
        const data = new DataTransfer();
        data.items.add(new File([${JSON.stringify(json)}], 'exemple.json', {type:'application/json'}));
        const input = document.querySelector('#custom-import'); input.files = data.files;
        input.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await s.waitFor(
        `document.querySelector('.custom-rules [role=status]')?.textContent.includes('Fichier ouvert')`,
        "réimport local en ligne",
      );
      await s.evaluate(`document.querySelector('#custom-activate').click()`);
      await s.type("#source-text", SOURCE_SENTINEL + " CLT-008693");
      await s.waitForResult();
      await s.waitFor(
        `document.querySelector('.offline.ready')`,
        "préparation des ressources statiques",
        30000,
      );
      assert.ok(
        s.net.some((r) => /\/assets\/analysis\.worker-[^/]+\.js$/.test(r.url)),
        "chargement initial du worker observé",
      );
      assertStaticRequests(s);
      const storage = await s.inspectStorage(SENTINELS);
      assert.deepEqual(
        storage.hits,
        [],
        "sentinelle du texte d'exemple, du texte traité ou de la règle dans un stockage",
      );
      assert.equal(storage.localStorage, 0);
      assert.equal(storage.sessionStorage, 0);
      assert.deepEqual(storage.indexedDbs, []);
    });
  },
);

/** Pas d'inférence : le worker contrôlé retarde ses réponses pour reproduire une course de modèle. */
describe(
  "aperçu : révision du modèle avec NER toujours coché",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    const click = (id: string) =>
      s.evaluate(`document.querySelector(${JSON.stringify(id)}).click()`);
    const reply = (index: number) =>
      s.evaluate(`(() => {
    const { worker, request } = globalThis.previewRequests[${index}];
    worker.onmessage(new MessageEvent('message', { data: { type: 'result', id: request.id, result: { detections: [], discarded: [], warnings: [] } } }));
  })()`);
    const selectModel = async () => {
      await s.evaluate(`(() => {
      const data = new DataTransfer();
      for (const [name, content] of [
        ['config.json', JSON.stringify({ _name_or_path: 'fixture/exemple', id2label: {0:'O',1:'B-PER'} })],
        ['tokenizer.json', '{}'], ['tokenizer_config.json', '{}'],
        ['model_quantized.onnx', new Uint8Array(2048)]
      ]) data.items.add(new File([content], name));
      const input = document.querySelector('.model input[type=file]:not([webkitdirectory])');
      input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
      await s.waitFor(
        `document.querySelector('.model [data-status=stored]')`,
        "source de modèle adoptée",
      );
    };
    before(async () => {
      s = await Session.start();
      await s.navigate("/");
      await s.evaluate(`(() => {
      document.querySelector('details.settings').open = true;
      document.querySelector('details.custom-rules').open = true;
      globalThis.previewRequests = [];
      const NativeWorker = Worker;
      globalThis.Worker = class extends NativeWorker {
        postMessage(request) {
          if (request.type === 'analyze') { globalThis.previewRequests.push({worker: this, request}); return; }
          // Répond aux annulations pour conserver le worker ; les réponses tardives seront injectées par le test.
          if (request.type === 'cancel') { this.onmessage(new MessageEvent('message', {data: {type: 'cancelled', id: request.id}})); return; }
          super.postMessage(request);
        }
      };
    })()`);
      await s.setChecked("Reconnaître les noms", true);
    });
    after(async () => {
      await s?.close();
    });

    it("efface un aperçu calculé au chargement, au remplacement et à l'oubli du modèle", async () => {
      for (let i = 0; i < 3; i++) {
        await click("#custom-test");
        await s.waitFor(`globalThis.previewRequests.length === ${i + 1}`, "aperçu en attente");
        await reply(i);
        await s.waitFor(`document.querySelector('#custom-preview')`, "aperçu affiché");
        if (i < 2) await selectModel();
        else await s.clickButton("Oublier le modèle");
        await s.waitFor(`!document.querySelector('#custom-preview')`, "aperçu périmé effacé");
        assert.equal(
          await s.evaluate<boolean>(
            `document.querySelector('[aria-describedby="settings-ner-help"]').checked`,
          ),
          true,
        );
      }
    });

    it("annule aussi l'ancien calcul en cours et ignore sa réponse tardive", async () => {
      await click("#custom-test");
      await s.waitFor(`globalThis.previewRequests.length === 4`, "ancien calcul en cours");
      await selectModel();
      await s.waitFor(`!document.querySelector('#custom-test').disabled`, "ancien aperçu annulé");
      await reply(3);
      assert.equal(await s.evaluate<boolean>(`!!document.querySelector('#custom-preview')`), false);
      assert.equal(
        await s.evaluate<boolean>(
          `document.querySelector('[aria-describedby="settings-ner-help"]').checked`,
        ),
        true,
      );
      await click("#custom-test");
      await s.waitFor(`globalThis.previewRequests.length === 5`, "nouveau calcul");
      await reply(4);
      await s.waitFor(`document.querySelector('#custom-preview')`, "nouvelle révision utilisable");
    });
  },
);

describe(
  "règles personnalisées avec inférence NER réelle",
  {
    skip: !chromeOrNull()
      ? SKIP_MESSAGE
      : !MODEL_DIR
        ? "Modèle local absent : renseigner LESSIVE_TEST_NER_DIR ou models/Xenova/camembert-ner"
        : false,
  },
  () => {
    let s: Session;
    before(async () => {
      s = await Session.start();
      await s.navigate("/");
    });
    after(async () => {
      await s?.close();
    });

    it("charge le moteur en ligne sans données utilisateur, puis réanalyse hors ligne sans requête", async () => {
      await s.evaluate(
        `document.querySelector('details.settings').open = true; document.querySelector('details.custom-rules').open = true`,
      );
      const { root } = (await s.send("DOM.getDocument", { depth: 0 })) as {
        root: { nodeId: number };
      };
      const { nodeId } = (await s.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: ".model input[type=file][webkitdirectory]",
      })) as { nodeId: number };
      await s.send("DOM.setFileInputFiles", { nodeId, files: [MODEL_DIR!] });
      await s.waitFor(
        `document.querySelector('.model [data-status=stored]')`,
        "modèle local adopté",
        120000,
      );
      await s.type("#custom-name", RULE_SENTINEL);
      await s.type("#custom-example", EXAMPLE_SENTINEL + " CLT-008693");
      await s.evaluate(`document.querySelector('#custom-save').click()`);
      await s.evaluate(`document.querySelector('#custom-test').click()`);
      await s.waitFor(
        `document.querySelector('#custom-preview')`,
        "premier aperçu avec le vrai moteur NER",
        180000,
      );
      await s.evaluate(`document.querySelector('#custom-activate').click()`);
      await s.setMode("pseudonymization");
      const source = SOURCE_SENTINEL + " CLT-008693. Bonjour, je suis Zéphyrin Vandelbrouck.";
      await s.type("#source-text", source);
      await s.waitForResult(180000);
      await s.waitFor(
        `document.querySelector('.model [data-status=ready]')`,
        "inférence NER réussie",
        180000,
      );
      assert.ok(!(await s.text(RESULT_PREVIEW)).includes("Zéphyrin Vandelbrouck"));
      await s.waitFor(
        `document.querySelector('.offline.ready')`,
        "ressources hors ligne prêtes",
        30000,
      );
      assertStaticRequests(s);
      assert.ok(
        s.net.some((r) => /\/assets\/transformers\.web-[^/]+\.js$/.test(r.url)),
        "runtime NER statique observé",
      );
      assert.ok(
        s.net.some((r) => /\/ort\/.*\.wasm$/.test(r.url)),
        "ressource WASM observée",
      );
      const baseline = s.net.length;
      await s.setOffline(true);
      await s.evaluate(`document.querySelector('#custom-test').click()`);
      await s.waitFor(`document.querySelector('#custom-preview')`, "aperçu NER hors ligne", 180000);
      await s.type("#source-text", source + " Suite fictive.");
      await s.waitForResult(180000);
      assert.ok((await s.text(RESULT_PREVIEW)).includes("Suite fictive."));
      assert.ok(!(await s.text(RESULT_PREVIEW)).includes("Zéphyrin Vandelbrouck"));
      assert.deepEqual(
        s.net.slice(baseline),
        [],
        "requête pendant la nouvelle analyse NER hors ligne",
      );
      const storage = await s.inspectStorage(SENTINELS);
      assert.deepEqual(
        storage.hits,
        [],
        "sentinelle enregistrée, y compris dans le cache du modèle",
      );
      assert.equal(storage.localStorage, 0);
      assert.equal(storage.sessionStorage, 0);
      assert.deepEqual(storage.indexedDbs, []);
      assert.ok(storage.cache.some((c) => c.name === "lessive-models-v1"));
    });
  },
);
