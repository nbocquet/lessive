import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SKIP_MESSAGE, Session, chromeOrNull } from "./harness.ts";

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
