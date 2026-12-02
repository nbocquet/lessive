import { describe, expect, it } from "vitest";
import { patternPrefilter } from "./pattern-prefilter.ts";

// Toute correspondance de l'expression complète doit passer le préfiltre.
function assertNecessary(source: string, flags: string, texts: readonly string[]): void {
  const original = new RegExp(source, flags);
  const prefilter = patternPrefilter(source, flags);
  for (const text of texts) {
    if (original.test(text)) expect(prefilter?.test(text) ?? true, source).toBe(true);
  }
}

describe("préfiltre des littéraux nécessaires", () => {
  it("écarte une chaîne quand un fragment nécessaire manque", () => {
    const filter = patternPrefilter("(?<![a-z])gh[pousr]_[A-Za-z0-9]{36,255}", "");
    expect(filter?.test("journal ordinaire")).toBe(false);
    expect(filter?.test("ghp_" + "a".repeat(40))).toBe(true);
    expect(patternPrefilter("[a-z]+@[a-z]+", "")?.test("sans arobase")).toBe(false);
  });

  it("respecte branches vides, quantificateurs optionnels et assertions", () => {
    const sources = [
      "(?:abc|def)",
      "(?:abc|)",
      "abc?",
      "abc*",
      "(?:abc){0,3}",
      "(?:abc){00,3}",
      "(?:abc){000}",
      "(?:abc){1,3}",
      "(?:abc)+?",
      "(?:abc)?def",
      "(?:abc|de)?f",
      "(?<!abc)def",
      "(?=abc)abc",
      "(?!abc)def",
      "(?<=abc)def",
      "(?<name>abc)\\k<name>",
      "(abc)\\1",
      "abc$|^def",
      "a[bc]d",
      "a[\\]x]d",
      "a\\x62c",
      "a\\u0062c",
      "a\\u{62}c",
      "a\\cBc",
      "a\\123c",
      "a\\pc",
      "\\uZZ|abc",
      "x\\x|abc",
      "x\\c|abc",
      "x\\k<|abc>",
      "\\p{Letter}+abc",
      "\\babc\\b",
      "a.b",
    ];
    const texts = [
      "",
      "a",
      "ab",
      "abc",
      "abcd",
      "abcc",
      "def",
      "abcdef",
      "uZZ",
      "abc>",
      "abcabc",
      "aaadef",
      "f",
      "a]d",
      "a\\d",
      "aSd",
      "a\u0002c",
      "\nabc\ndef",
      "😀 abc",
    ];
    for (const source of sources) {
      for (const flags of ["", "i", "u", "iu"]) {
        try {
          new RegExp(source, flags);
        } catch {
          continue;
        }
        assertNecessary(source, flags, texts);
      }
    }
  });

  it("vérifie la condition nécessaire sur des compositions générées", () => {
    const atoms = ["a", "bc", "[ab]", "\\d", "(?:ab|cd)", "(?:a|)", "(?=a)", "(?!b)"];
    const quantifiers = ["", "?", "*", "+", "{0,2}", "{1,2}"];
    const texts = [""];
    for (let n = 0; n < 4; n++) {
      for (const prefix of texts.filter((s) => s.length === n)) {
        for (const c of ["a", "b", "c", "d", "1"]) texts.push(prefix + c);
      }
    }
    for (const a of atoms) {
      for (const b of atoms) {
        for (const q of quantifiers) {
          assertNecessary(`(?:${a})${q}${b}`, "u", texts);
          assertNecessary(`(?:${a})${q}|${b}`, "u", texts);
        }
      }
    }
  });

  it("conserve i/u et les unités UTF-16 des littéraux", () => {
    for (const source of ["Kelvin", "ſuite", "Été", "😀abc", "İabc", "œuvre"]) {
      for (const flags of ["", "i", "u", "iu"]) {
        assertNecessary(source, flags, [
          source,
          source.toUpperCase(),
          source.toLowerCase(),
          "😀" + source,
        ]);
      }
    }
  });

  it("laisse les assemblages de substitutions UTF-16 au moteur natif", () => {
    for (const source of [
      "\\uD83D\\uDE00",
      "\\uD83D" + String.fromCharCode(0xde00),
      String.fromCharCode(0xd83d) + "\\uDE00",
      "\\u{1f600}",
    ]) {
      assertNecessary(source, "u", ["😀", "😀abc"]);
      expect(patternPrefilter(source, "u")).toBeUndefined();
    }
  });

  it("se désactive quand une branche n'impose aucun littéral", () => {
    expect(patternPrefilter("abc|[0-9]+", "")).toBeUndefined();
    expect(patternPrefilter("(?:abc)?", "")).toBeUndefined();
    expect(patternPrefilter("(?<=abc)[0-9]+", "")).toBeUndefined();
    expect(patternPrefilter("[a-z]+", "")).toBeUndefined();
    expect(patternPrefilter("a".repeat(16_385), "")).toBeUndefined();
    expect(patternPrefilter("(".repeat(40) + "a" + ")".repeat(40), "")).toBeUndefined();
  });
});
