import { describe, expect, it } from "vitest";
import { guidedPatternSource, readGuidedPattern, validLiteral } from "./guided-pattern.ts";

describe("garde-fou structurel des motifs guidés", () => {
  it("reconnaît la forme canonique sans compiler le motif reçu", () => {
    for (const prefix of ["CLT-", "[x].*(a+)+$", "😀", "é", "\\u0000"]) {
      for (const contexts of [[], ["réf. client"], ["a", "ab", "abc", "abcd", "abcde"]]) {
        const input = { prefix, digits: 18, contexts };
        expect(readGuidedPattern(guidedPatternSource(input))).toEqual(input);
      }
    }
  });

  it("refuse les dépassements, les littéraux invalides et toute extension de grammaire", () => {
    const form = { prefix: "CLT-", digits: 6, contexts: [] as string[] };
    const source = guidedPatternSource(form);
    for (const pattern of [
      source + "|.*",
      source.slice(1),
      source.replace("{6}", "{06}"),
      source.replace("{6}", "{19}"),
      source.replace("{6}", "{1,6}"),
      source.replace("\\u0043", "C"),
      source.replace("\\u0043", "\\u004A"),
      "(a+)+$",
      "x".repeat(2001),
      guidedPatternSource({ ...form, prefix: "" }),
      guidedPatternSource({ ...form, prefix: "x".repeat(41) }),
      guidedPatternSource({ ...form, prefix: "\n" }),
      guidedPatternSource({ ...form, prefix: "\ud800" }),
      guidedPatternSource({ ...form, contexts: [""] }),
      guidedPatternSource({ ...form, contexts: Array(6).fill("client") }),
      guidedPatternSource({ ...form, contexts: ["x".repeat(41)] }),
      guidedPatternSource({ ...form, contexts: ["client"] }).replace(")(?<!", "(?<!"),
    ])
      expect(readGuidedPattern(pattern), pattern).toBeNull();
    expect(validLiteral("😀")).toBe(true);
    expect(validLiteral("   ")).toBe(false);
    expect(validLiteral("\udc00")).toBe(false);
  });
});
