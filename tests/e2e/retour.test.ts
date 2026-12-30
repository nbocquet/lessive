import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { RESULT_PREVIEW, SKIP_MESSAGE, Session, chromeOrNull } from "./harness.ts";

const text = (selector: string) =>
  `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '')`;

describe(
  "retour fidèle : repères déjà présents et repères déformés (constats 2 et 11)",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    before(async () => {
      s = await Session.start();
      await s.navigate("/");
      await s.evaluate(`(() => {
        const select = document.querySelector('.compact-mode select');
        select.value = 'pseudonymization';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await s.type("#source-text", "Le gabarit cite PERSONNE_001. Contact : exemple@example.org.");
      await s.waitForResult();
    });
    after(async () => {
      await s?.close();
    });

    it("avertit qu'un repère figure déjà dans le texte", async () => {
      await s.waitFor(
        `${text('section[aria-label="À savoir avant de copier"]')}.includes('Le texte contient déjà 1 repère de la forme PERSONNE_001')`,
        "avertissement sur le repère d'origine",
      );
    });

    it("ne remplace pas ce repère au retour et signale le repère déformé", async () => {
      await s.type("#llm-response", "PERSONNE_001 écrit à EMAIL_001 ; voir EMAILS_001.");
      await s.waitFor(
        `${text(".restored")}.includes('PERSONNE_001 écrit à exemple@example.org ; voir EMAILS_001.')`,
        "réidentification sans remplacement du repère d'origine",
      );
      const restored = await s.evaluate<string>(text(".restored"));
      assert.match(restored, /1 repère du texte d'origine laissé tel quel/);
      assert.match(restored, /1 repère possible non reconnu/);
      assert.deepEqual(s.foreign, []);
    });
  },
);

// Noms inventés, absents des dictionnaires pour le patronyme ; adresses `example.org`.
const PERSON = "Zéphyrin Vandelbrouck";
const EMAIL = "zephyrin@example.org";

/** Intercepte le presse-papiers et les téléchargements : rien ne sort du test. */
const CAPTURE = `(() => {
  window.__clip = [];
  window.__blobs = [];
  navigator.clipboard.writeText = async (t) => { window.__clip.push(t); };
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { window.__blobs.push(blob); return create(blob); };
  HTMLAnchorElement.prototype.click = function () {};
  window.__logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    console[level] = (...args) => window.__logs.push(args.join(" "));
  }
})()`;

describe(
  "bilan des repères au retour (#96)",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    const summary = () => s.evaluate<string>(text(".balance [role=status]"));
    const waitSummary = (part: string) =>
      s.waitFor(
        `${text(".balance [role=status]")}.includes(${JSON.stringify(part)})`,
        `bilan « ${part} »`,
      );
    const respond = (value: string) => s.type("#llm-response", value);
    const copy = async () => {
      await s.setChecked("J'ai relu le résultat", true);
      await s.clickButton("Copier le texte pour l'IA");
      await s.waitFor(
        `${text('section[aria-label="Validation et copie"]')}.includes("Texte copié")`,
        "copie du texte",
      );
    };
    const source = async (value: string, marker: string) => {
      await s.type("#source-text", value);
      await s.waitFor(
        `${text(RESULT_PREVIEW)}.includes(${JSON.stringify(marker)})`,
        "aperçu du document",
      );
    };

    before(async () => {
      s = await Session.start();
      await s.navigate("/");
      await s.evaluate(CAPTURE);
      await s.setMode("pseudonymization");
      await source(`M. ${PERSON} écrit à ${EMAIL} et à copie@example.org.`, "EMAIL_002");
    });
    after(async () => {
      await s?.close();
    });

    it("n'annonce aucun disparu tant que rien n'est copié", async () => {
      await respond("Rien.");
      await waitSummary("non disponible");
      assert.doesNotMatch(await s.evaluate<string>(text(".balance")), /disparu|Vandelbrouck/);
    });

    it("tient en une ligne pour une réponse complète", async () => {
      await copy();
      await respond("PERSONNE_001 (EMAIL_001, EMAIL_002) confirme.");
      await waitSummary("3 repères envoyés, 3 retrouvés, aucun disparu.");
      assert.equal(await s.evaluate(`document.querySelector(".balance ul")`), null);
    });

    it("liste un repère omis avec sa valeur, sans la mettre dans la réponse copiée", async () => {
      await respond("Le message vient de EMAIL_001, EMAIL_002, voir PERSONNE_009.");
      await waitSummary("1 disparu, 1 inconnu");
      const list = await s.evaluate<string>(text(".balance ul"));
      assert.match(list, /PERSONNE_001\s*\(Zéphyrin Vandelbrouck\)/);
      // Liste atteignable au clavier et nommée pour un lecteur d'écran.
      assert.equal(await s.evaluate(`document.querySelector(".balance [role=group]").tabIndex`), 0);
      await s.clickButton("Copier la réponse");
      const copied = await s.evaluate<string>(`window.__clip.at(-1)`);
      assert.equal(copied, `Le message vient de ${EMAIL}, copie@example.org, voir PERSONNE_009.`);
    });

    it("tient pour présent un repère laissé à cause de la civilité", async () => {
      await respond("Mme PERSONNE_001 : EMAIL_001, EMAIL_002.");
      await waitSummary("3 retrouvés, aucun disparu.");
      assert.match(await s.evaluate<string>(text(".restored")), /à cause de la civilité/);
    });

    it("fait ressortir le repère absent de deux repères fusionnés", async () => {
      await respond("PERSONNE_001 écrit à EMAIL_001/002.");
      await waitSummary("2 retrouvés, 1 disparu.");
      assert.match(await s.evaluate<string>(text(".balance ul")), /EMAIL_002.*copie@example\.org/s);
    });

    it("range un repère déformé à part", async () => {
      await respond("PERSONNES_001 écrit à EMAIL_001 et EMAIL_002.");
      await waitSummary("2 retrouvés, 1 déformé (PERSONNE_001), aucun disparu.");
    });

    it("garde le dernier texte copié tant que le nouveau n'est pas copié", async () => {
      await source("Écrire à second@example.org.", "EMAIL_003");
      await respond("EMAIL_003 noté.");
      await waitSummary("3 repères envoyés, 0 retrouvés, 3 disparus.");
      await copy();
      await waitSummary("1 repère envoyé, 1 retrouvé, aucun disparu.");
      // La consigne copiée cite PERSONNE_001 en exemple : elle ne compte pas comme envoyée.
      assert.match(await s.evaluate<string>(`window.__clip.at(-1)`), /PERSONNE_001/);
      assert.match(await summary(), /1 repère envoyé/);
    });

    it("compte aussi un téléchargement", async () => {
      await source("Écrire à troisieme@example.org.", "EMAIL_004");
      await s.setChecked("J'ai relu le résultat", true);
      await s.clickButton("Télécharger (.txt)");
      await waitSummary("1 repère envoyé, 0 retrouvés, 1 disparu.");
    });

    it("n'écrit aucune valeur dans un journal ou un stockage et ne contacte personne", async () => {
      assert.deepEqual(await s.evaluate(`window.__logs`), []);
      const storage = await s.inspectStorage(["Vandelbrouck", "zephyrin"]);
      assert.deepEqual(storage.hits, []);
      assert.deepEqual(s.foreign, []);
    });

    it("ne l'annonce plus disponible après la réouverture de la table", async () => {
      const passphrase = "phrase de passe inventée";
      await s.evaluate(`document.querySelector("details.session-file").open = true`);
      await s.evaluate(`(() => {
        for (const input of document.querySelectorAll('[aria-labelledby="h-export"] input')) {
          input.value = ${JSON.stringify(passphrase)};
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        window.__blobs = [];
      })()`);
      await s.clickButton("Exporter le fichier chiffré");
      await s.waitFor(`window.__blobs.length === 1`, "export chiffré");
      const exported = await s.evaluate<string>(`window.__blobs[0].text()`);
      await s.reload();
      await s.evaluate(`document.querySelector("details.resume").open = true`);
      await s.evaluate(`(() => {
        const section = document.querySelector("details.resume");
        const transfer = new DataTransfer();
        transfer.items.add(new File([${JSON.stringify(exported)}], "table.json"));
        const file = section.querySelector('input[type="file"]');
        file.files = transfer.files;
        file.dispatchEvent(new Event("change", { bubbles: true }));
        const password = section.querySelector('input[type="password"]');
        password.value = ${JSON.stringify(passphrase)};
        password.dispatchEvent(new Event("input", { bubbles: true }));
        section.querySelector("form").requestSubmit();
      })()`);
      await s.waitFor(
        `document.querySelector("#reponse").textContent.includes("Session importée") || document.querySelector("#llm-response")`,
        "import",
      );
      await s.waitFor(
        `!document.querySelector("details.resume")`,
        "table rouverte dans la session",
      );
      await respond("EMAIL_001 seul.");
      await waitSummary("non disponible");
      assert.doesNotMatch(await s.evaluate<string>(text(".balance")), /disparu/);
    });
  },
);
