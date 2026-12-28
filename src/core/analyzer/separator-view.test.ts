import { describe, expect, it, vi } from "vitest";
import { separatorView } from "./separator-view.ts";

describe("separatorView (constat 6 de l'audit)", () => {
  it("renvoie null sans rien à normaliser", () => {
    expect(separatorView("IBAN CH93 0076 2011 6238 5295 7\nMerci.")).toBeNull();
    expect(separatorView("Ligne 1\nLigne 2")).toBeNull();
  });

  it("remplace tirets et espaces Unicode par une espace, de même longueur", () => {
    const text = "756\u20111234\u20135678\u200997";
    const view = separatorView(text)!;
    expect(view.text).toBe("756 1234 5678 97");
    expect(view.originalRange({ start: 0, end: view.text.length })).toEqual({
      start: 0,
      end: text.length,
    });
  });

  it("retire les invisibles et rend l'intervalle d'origine qui les contient", () => {
    const text = "x CH93\u00ad0076 2011\u200b6238 y";
    const view = separatorView(text)!;
    expect(view.text).toBe("x CH930076 20116238 y");
    const start = view.text.indexOf("CH93");
    const end = view.text.indexOf(" y");
    expect(view.originalRange({ start, end })).toEqual({ start: 2, end: text.indexOf(" y") });
    expect(view.crossesChange({ start, end })).toBe(true);
    // Un intervalle qui commence juste après un invisible ne le traverse pas.
    const after = view.text.indexOf("0076");
    expect(view.crossesChange({ start: after, end: after + 4 })).toBe(false);
  });

  it("joint un saut de ligne unique entre chiffres, ou après un point, avec les espaces voisines", () => {
    const text = "CH93 0076 2011 \r\n 6238 / 756.1234.\n5678.97";
    const view = separatorView(text)!;
    expect(view.text).toBe("CH93 0076 2011 6238 / 756.1234.5678.97");
    const iban = { start: 0, end: view.text.indexOf(" /") };
    expect(view.originalRange(iban)).toEqual({ start: 0, end: text.indexOf(" /") });
    expect(view.crossesChange(iban)).toBe(true);
  });

  it("garde les sauts de ligne hors chiffres et les lignes vides", () => {
    const text = "Nom\n079 123\n\n45 67 et 12–\nabc";
    const view = separatorView(text)!;
    expect(view.text).toBe("Nom\n079 123\n\n45 67 et 12 \nabc");
  });

  it("ne marque pas un intervalle intact", () => {
    const view = separatorView("079 123 45 67 – 756.1234.5678.97")!;
    expect(view.crossesChange({ start: 0, end: 13 })).toBe(false);
  });

  it("garde les sauts de ligne sans joinLines, et renvoie null s'il n'y a rien d'autre", () => {
    expect(separatorView("079 123\n45 67", undefined, { joinLines: false })).toBeNull();
    const view = separatorView("079\u2011123\n45 67", undefined, { joinLines: false })!;
    expect(view.text).toBe("079 123\n45 67");
  });
});

it.each([" ", "\n", "\u200b", "\u2011", " \n\u200b\u2009"])(
  "borne linéairement les examens de séparateurs répétés %j",
  (separator) => {
    const text = "079‑123‑45‑67\n" + separator.repeat(2000) + "fin";
    const originalTest = RegExp.prototype.test;
    let calls = 0;
    const spy = vi.spyOn(RegExp.prototype, "test").mockImplementation(function (
      this: RegExp,
      value: string,
    ) {
      calls++;
      return originalTest.call(this, value);
    });
    try {
      separatorView(text);
      expect(calls).toBeLessThan(30 * text.length);
    } finally {
      spy.mockRestore();
    }
  },
);
