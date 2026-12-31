import { describe, expect, it } from "vitest";
import { nextSent, sameTokens, type CopiedText, type SentSnapshot } from "./sent-tokens.ts";
import type { PersonName } from "../core/index.ts";

const copy = (tokens: string[], extra: Partial<CopiedText> = {}): CopiedText => ({
  tokens: tokens.map((pseudonym) => ({ pseudonym })),
  complete: false,
  word: false,
  document: 1,
  ...extra,
});
const ids = (s: SentSnapshot | null) =>
  s?.uncertain ? "incertain" : s?.tokens.map((t) => t.pseudonym);
const chain = (...copies: CopiedText[]) =>
  copies.reduce<SentSnapshot | null>((sent, c) => nextSent(sent, c), null);

const A = "PERSONNE_001";
const B = "PERSONNE_002";

describe("nextSent", () => {
  it("retient la dernière copie entière, même après des morceaux", () => {
    const full = copy([A, B], { complete: true });
    expect(ids(chain(copy([A]), copy([B]), full))).toEqual([A, B]);
    expect(ids(chain(full, copy([A])))).toEqual([A]);
  });

  it("ne sait plus après deux morceaux différents du même document", () => {
    expect(ids(chain(copy([A]), copy([B])))).toBe("incertain");
    expect(ids(chain(copy([A]), copy([B]), copy([B])))).toBe("incertain");
    // Un morceau qui reprend le précédent le remplace sans risque.
    expect(ids(chain(copy([A]), copy([A, B])))).toEqual([A, B]);
    // Le morceau d'un autre document est le nouvel envoi.
    expect(ids(chain(copy([A]), copy([B], { document: 2 })))).toEqual([B]);
  });

  it("n'efface pas un envoi connu pour un mot ou un passage sans repère", () => {
    const full = copy([A], { complete: true });
    expect(ids(chain(full, copy([])))).toEqual([A]);
    expect(ids(chain(full, copy([], { document: 2, word: true })))).toEqual([A]);
    expect(ids(chain(full, copy([], { document: 2 })))).toBe("incertain");
    expect(chain(copy([]))).toBeNull();
  });
});

describe("sameTokens", () => {
  const name: PersonName = { families: ["martin"], givens: ["claire"], civilities: ["f"] };
  const sent = (extra: Partial<PersonName> = {}) => [
    { pseudonym: A, value: "Claire Martin", name: { ...name, ...extra } },
  ];

  it("distingue deux envois dont le nom ou la civilité figés diffèrent", () => {
    expect(sameTokens(sent(), sent())).toBe(true);
    expect(sameTokens(sent(), sent({ civilities: ["f", "m"] }))).toBe(false);
    expect(sameTokens(sent(), sent({ families: ["martin", "favre"] }))).toBe(false);
    expect(sameTokens(sent(), sent({ givens: [] }))).toBe(false);
  });

  it("ignore l'ordre des repères, des formes et des civilités", () => {
    const two = sent({ civilities: ["f", "m"], families: ["martin", "favre"] });
    const reordered = sent({ civilities: ["m", "f"], families: ["favre", "martin"] });
    expect(sameTokens(two, reordered)).toBe(true);
  });
});
