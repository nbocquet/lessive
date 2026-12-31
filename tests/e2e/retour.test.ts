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

    it("ne signale rien tant que rien n'est copié", async () => {
      await respond("Rien.");
      await waitSummary("non disponible");
      assert.doesNotMatch(await s.evaluate<string>(text(".balance")), /à vérifier|Vandelbrouck/);
    });

    it("tient en une ligne pour une réponse complète", async () => {
      await copy();
      await respond("PERSONNE_001 (EMAIL_001, EMAIL_002) confirme.");
      await waitSummary("3 repères envoyés, 3 retrouvés, aucun à vérifier.");
      assert.equal(await s.evaluate(`document.querySelector(".balance ul")`), null);
    });

    it("liste un repère omis avec sa valeur, sans la mettre dans la réponse copiée", async () => {
      await respond("Le message vient de EMAIL_001, EMAIL_002, voir PERSONNE_009.");
      await waitSummary("1 à vérifier, 1 inconnu");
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
      await waitSummary("3 retrouvés, aucun à vérifier.");
      assert.match(await s.evaluate<string>(text(".restored")), /à cause de la civilité/);
    });

    it("fait ressortir le repère absent de deux repères fusionnés", async () => {
      await respond("PERSONNE_001 écrit à EMAIL_001/002.");
      await waitSummary("2 retrouvés, 1 à vérifier.");
      assert.match(await s.evaluate<string>(text(".balance ul")), /EMAIL_002.*copie@example\.org/s);
    });

    it("range un repère déformé à part", async () => {
      await respond("PERSONNES_001 écrit à EMAIL_001 et EMAIL_002.");
      await waitSummary("2 retrouvés, 1 déformé (PERSONNE_001), aucun à vérifier.");
    });

    it("garde le dernier texte copié tant que le nouveau n'est pas copié", async () => {
      await source("Écrire à second@example.org.", "EMAIL_003");
      await respond("EMAIL_003 noté.");
      await waitSummary("3 repères envoyés, 0 retrouvés, 3 à vérifier.");
      await copy();
      await waitSummary("1 repère envoyé, 1 retrouvé, aucun à vérifier.");
      // La consigne copiée cite PERSONNE_001 en exemple : elle ne compte pas comme envoyée.
      assert.match(await s.evaluate<string>(`window.__clip.at(-1)`), /PERSONNE_001/);
      assert.match(await summary(), /1 repère envoyé/);
    });

    it("compte aussi un téléchargement", async () => {
      await source("Écrire à troisieme@example.org.", "EMAIL_004");
      await s.setChecked("J'ai relu le résultat", true);
      await s.clickButton("Télécharger (.txt)");
      await waitSummary("1 repère envoyé, 0 retrouvés, 1 à vérifier.");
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
      assert.doesNotMatch(await s.evaluate<string>(text(".balance")), /à vérifier/);
    });
  },
);

const PREVIEW = `document.querySelector(${JSON.stringify(RESULT_PREVIEW)})`;

/** Sélectionne `from`…`to` (positions dans le texte de l'aperçu) puis copie, comme avec Ctrl+C. */
const copySelection = (from: string, to: string) => `(() => {
  const root = ${PREVIEW};
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const all = nodes.map((n) => n.data).join("");
  const at = (offset) => {
    for (const node of nodes) {
      if (offset <= node.data.length) return [node, offset];
      offset -= node.data.length;
    }
  };
  const start = all.indexOf(${JSON.stringify(from)});
  const end = all.indexOf(${JSON.stringify(to)}, start) + ${JSON.stringify(to)}.length;
  root.focus();
  const range = document.createRange();
  range.setStart(...at(start));
  range.setEnd(...at(end));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  document.execCommand("copy");
})()`;

describe(
  "bilan des repères : ce qui est réellement parti (relecture de #96)",
  { skip: chromeOrNull() ? false : SKIP_MESSAGE },
  () => {
    let s: Session;
    const line = ".balance [role=status]";
    const waitSummary = (part: string) =>
      s.waitFor(`${text(line)}.includes(${JSON.stringify(part)})`, `bilan « ${part} »`, 5000);
    const respond = (value: string) => s.type("#llm-response", value);
    const source = async (value: string, marker: string) => {
      await s.type("#source-text", value);
      await s.waitFor(`${text(RESULT_PREVIEW)}.includes(${JSON.stringify(marker)})`, "aperçu");
    };
    const validate = () => s.setChecked("J'ai relu le résultat", true);
    const copy = async () => {
      await validate();
      await s.clickButton("Copier le texte pour l'IA");
    };
    /** Page neuve : aucune session ni envoi d'un essai précédent. */
    const fresh = async () => {
      await s.reload();
      await s.evaluate(CAPTURE);
      await s.setMode("pseudonymization");
    };
    const two = async () => {
      await fresh();
      await source("Écrire à un@example.org et à deux@example.org.", "EMAIL_002");
    };

    before(async () => {
      s = await Session.start();
      await s.navigate("/");
    });
    after(async () => {
      await s?.close();
    });

    it("compte une copie faite à la main depuis l'aperçu", async () => {
      await two();
      await copy();
      await source("Écrire à trois@example.org.", "EMAIL_003");
      await s.evaluate(copySelection("Écrire", "EMAIL_003."));
      await respond("EMAIL_003 reçu.");
      await waitSummary("1 repère envoyé, 1 retrouvé, aucun à vérifier.");
    });

    it("ne retient que les repères entiers de la sélection, et ignore un mot isolé", async () => {
      await two();
      await s.evaluate(copySelection("Écrire", "EMAIL_0"));
      await respond("rien");
      await waitSummary("non disponible");
      // EMAIL_002 est coupé par la sélection.
      await s.evaluate(copySelection("Écrire", "et à EMAIL_00"));
      await waitSummary("1 repère envoyé, 0 retrouvés, 1 à vérifier.");
      await s.evaluate(copySelection("Écrire", "Écrire"));
      await waitSummary("1 repère envoyé");
    });

    it("n'annonce rien après deux copies partielles différentes du même document", async () => {
      await two();
      await s.evaluate(copySelection("Écrire", "EMAIL_001"));
      await respond("EMAIL_002 seul.");
      await waitSummary("1 repère envoyé");
      await s.evaluate(copySelection("et à", "EMAIL_002."));
      await respond("EMAIL_002 seul.");
      await waitSummary("non disponible");
      await copy();
      await waitSummary("2 repères envoyés, 1 retrouvé, 1 à vérifier.");
    });

    it("ne retient du champ de repli que la sélection, sans la consigne", async () => {
      await two();
      await s.evaluate(
        `navigator.clipboard.writeText = async () => { throw new Error("refusé"); }`,
      );
      await copy();
      await s.waitFor(`document.querySelector(".fallback textarea")`, "champ de repli");
      const select = (marker: string) => `(() => {
        const field = document.querySelector(".fallback textarea");
        const from = field.value.lastIndexOf("Écrire");
        const to = field.value.indexOf(${JSON.stringify(marker)}, from) + ${marker.length};
        field.focus();
        field.setSelectionRange(from, to);
        document.execCommand("copy");
      })()`;
      // La consigne seule ne compte pas, ni ses exemples de repères.
      await s.evaluate(`(() => {
        const field = document.querySelector(".fallback textarea");
        field.focus();
        field.setSelectionRange(0, field.value.lastIndexOf("Écrire"));
        document.execCommand("copy");
      })()`);
      await respond("rien");
      await waitSummary("non disponible");
      await s.evaluate(select("EMAIL_001"));
      await waitSummary("1 repère envoyé, 0 retrouvés, 1 à vérifier.");
      // Sans validation, le champ de repli disparaît comme les autres sorties.
      await s.setChecked("J'ai relu le résultat", false);
      await s.waitFor(`!document.querySelector(".fallback textarea")`, "champ de repli retiré");
    });

    const people = async (value: string) => {
      await fresh();
      await source(value, "PERSONNE_00");
      await copy();
    };
    const missing = () => s.evaluate<string>(text(".balance ul"));

    it("affiche la valeur envoyée après une fusion", async () => {
      await people("Mme Alexandra Fictive et M. Bob Exemple arrivent.");
      await s.evaluate(`(() => {
        const select = document.querySelectorAll("select.merge")[1];
        select.value = [...select.options].at(-1).value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await respond("rien");
      await waitSummary("2 à vérifier");
      const list = await missing();
      assert.match(list, /PERSONNE_001\s*\(Alexandra Fictive\)/);
      assert.match(list, /PERSONNE_002\s*\(Bob Exemple\)/);
    });

    it("affiche la valeur envoyée après une séparation", async () => {
      await people("Mme Alexandra Fictive arrive. Mme Fictive repart.");
      await s.clickButton("Séparer");
      await respond("rien");
      await waitSummary("à vérifier");
      assert.match(await missing(), /PERSONNE_001\s*\(Alexandra Fictive\)/);
    });

    it("dit qu'il porte sur le dernier texte envoyé, même après un nouveau document", async () => {
      await two();
      await copy();
      await source("Autre document pour trois@example.org.", "EMAIL_003");
      await respond("rien");
      await waitSummary("dernier texte copié ou téléchargé");
    });

    it("signale à part un repère collé à un autre mot", async () => {
      await people("M. Bob Exemple arrive.");
      await respond("HYPERPERSONNE_001 arrive.");
      await waitSummary("0 retrouvés, 1 collé à un autre mot (PERSONNE_001)");
    });

    it("compte les inconnus même quand l'envoi ne contenait aucun repère", async () => {
      await two();
      await source("Rien de personnel ici.", "Rien de personnel");
      await copy();
      await respond("Voir PERSONNE_099.");
      await waitSummary("aucun repère");
      assert.match(await s.evaluate<string>(text(line)), /1 inconnu/);
    });

    /** Les demandes de presse-papiers restent en attente jusqu'à `window.__pending[i]()`. */
    const holdClipboard = () =>
      s.evaluate(`(() => {
        window.__pending = [];
        navigator.clipboard.writeText = () =>
          new Promise((resolve) => window.__pending.push(resolve));
      })()`);
    const release = (i: number) => s.evaluate(`window.__pending[${i}]()`);
    const merge = () =>
      s.evaluate(`(() => {
        const select = document.querySelectorAll("select.merge")[1];
        select.value = [...select.options].at(-1).value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);

    it("fige les valeurs au déclenchement d'une copie restée en attente", async () => {
      await fresh();
      await source("Mme Alexandra Fictive et M. Bob Exemple arrivent.", "PERSONNE_002");
      await holdClipboard();
      await copy();
      await merge();
      await release(0);
      await respond("rien");
      await waitSummary("2 à vérifier");
      const list = await missing();
      assert.match(list, /PERSONNE_001\s*\(Alexandra Fictive\)/);
      assert.match(list, /PERSONNE_002\s*\(Bob Exemple\)/);
    });

    it("n'annonce rien quand deux copies différentes aboutissent dans le désordre", async () => {
      await two();
      await holdClipboard();
      await copy();
      await source("Écrire à trois@example.org.", "EMAIL_003");
      await copy();
      await release(1);
      await respond("EMAIL_003 reçu.");
      await waitSummary("1 repère envoyé, 1 retrouvé, aucun à vérifier.");
      await release(0);
      await waitSummary("non disponible");
      // Une copie nouvelle rétablit le bilan.
      await copy();
      await release(2);
      await waitSummary("1 repère envoyé, 1 retrouvé, aucun à vérifier.");
    });

    it("garde le bilan quand la même copie, lancée deux fois, aboutit dans le désordre", async () => {
      await two();
      await holdClipboard();
      await copy();
      await copy();
      await release(1);
      await release(0);
      await respond("rien");
      await waitSummary("2 repères envoyés, 0 retrouvés, 2 à vérifier.");
    });

    it("ne laisse pas une copie en retard remplacer un téléchargement", async () => {
      await two();
      await holdClipboard();
      await copy();
      await source("Écrire à trois@example.org.", "EMAIL_003");
      await validate();
      await s.clickButton("Télécharger (.txt)");
      await release(0);
      await respond("EMAIL_003 reçu.");
      await waitSummary("non disponible");
    });

    it("annule la copie du champ de repli dès que la validation est retirée", async () => {
      await two();
      await s.evaluate(
        `navigator.clipboard.writeText = async () => { throw new Error("refusé"); }`,
      );
      await copy();
      await s.waitFor(`document.querySelector(".fallback textarea")`, "champ de repli");
      // Tout dans la même tâche : le champ est encore là, l'affichage n'a pas suivi.
      const state = await s.evaluate<{ connected: boolean; prevented: boolean }>(`(() => {
        const field = document.querySelector(".fallback textarea");
        field.focus();
        field.select();
        [...document.querySelectorAll("label")]
          .find((l) => l.textContent.includes("J'ai relu le résultat"))
          .querySelector("input")
          .click();
        const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true });
        const connected = field.isConnected;
        field.dispatchEvent(event);
        return { connected, prevented: event.defaultPrevented };
      })()`);
      assert.deepEqual(state, { connected: true, prevented: true });
      await respond("rien");
      await waitSummary("non disponible");
    });

    it("met à part une personne peut-être déjà retrouvée, sans rien fusionner", async () => {
      await fresh();
      await source("Mme Martin arrive lundi.", "PERSONNE_001");
      await source("Claire Martin arrive. Mme Martin repart.", "PERSONNE_002");
      await copy();
      await respond("PERSONNE_002 confirme.");
      await waitSummary("2 repères envoyés, 1 retrouvé, 1 peut-être la même personne.");
      const same = await s.evaluate<string>(`document.querySelector(".balance .same").innerText`);
      assert.match(
        same.replace(/\s+/g, " "),
        /PERSONNE_001 \(Martin\) n'apparaît pas : peut-être la même personne que PERSONNE_002 \(Claire Martin\)\./,
      );
      assert.equal(await s.evaluate(`document.querySelector(".balance .persons")`), null);
    });

    it("garde à vérifier une personne du même nom au prénom différent", async () => {
      await people("Claire Martin et Paul Martin arrivent.");
      await respond("PERSONNE_001 confirme.");
      await waitSummary("1 retrouvé, 1 à vérifier.");
      assert.match(await missing(), /PERSONNE_002\s*\(Paul Martin\)/);
      assert.equal(await s.evaluate(`document.querySelector(".balance .same")`), null);
    });

    it("replie les autres types, avec leur nombre, dépliables au clavier", async () => {
      await fresh();
      await source("M. Bob Exemple écrit à un@example.org et à deux@example.org.", "EMAIL_002");
      await copy();
      await respond("rien");
      await waitSummary("3 à vérifier");
      const details = `document.querySelector(".balance details")`;
      assert.match(await missing(), /Bob Exemple/);
      assert.equal(await s.evaluate(`${details}.open`), false);
      assert.equal(
        await s.evaluate(`${details}.querySelector("summary").textContent`),
        "Autres repères à vérifier (2)",
      );
      /** État annoncé au lecteur d'écran. */
      const expanded = async () => {
        const { nodes } = (await s.send("Accessibility.getFullAXTree")) as {
          nodes: {
            name?: { value: string };
            properties?: { name: string; value: { value: unknown } }[];
          }[];
        };
        const node = nodes.find(
          (n) =>
            n.name?.value === "Autres repères à vérifier (2)" &&
            n.properties?.some((p) => p.name === "expanded"),
        );
        return node?.properties?.find((p) => p.name === "expanded")?.value.value;
      };
      assert.equal(await expanded(), false);
      await s.evaluate(`${details}.querySelector("summary").focus()`);
      for (const type of ["keyDown", "keyUp"]) {
        await s.send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        });
      }
      await s.waitFor(`${details}.open`, "liste dépliée au clavier", 5000);
      assert.equal(await expanded(), true);
    });
  },
);
