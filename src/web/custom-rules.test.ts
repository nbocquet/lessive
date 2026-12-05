import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  createAnalyzer,
  createSession,
  parsePack,
  ENGINE_VERSION,
  transform,
} from "../core/index.ts";
import { guidedPatternSource, readGuidedPattern } from "../core/registry/guided-pattern.ts";
import {
  CUSTOM_PACK_ID,
  MAX_RULE_FILE_BYTES,
  customActiveRules,
  exportCustomRules,
  importCustomRules,
  makeCustomRule,
  validateCustomRules,
} from "./custom-rules.ts";
import { loadBundledRegistry } from "./packs.ts";

const form = {
  name: "Référence fictive",
  entityType: "USERNAME" as const,
  prefix: "CLT-",
  digits: 6,
  contexts: [] as string[],
};
const rule = makeCustomRule(form, "reference-1");
const external = makeCustomRule({ ...form, format: "external", prefix: "CLI-" }, "external");
const analyzer = (rules = [rule]) => createAnalyzer(customActiveRules({ rules }));

describe("règles guidées #77", () => {
  it("reconnaît les logins externes complets entre ponctuations, avec positions UTF-16", async () => {
    const invited = makeCustomRule({ ...form, format: "external", prefix: "INV-" }, "invited");
    const text =
      "😀 (CLI-Externe.demo), INV-EXEMPLE.TEST. CLI-a1.B2 ; CLI-" +
      "a".repeat(40) +
      "." +
      "9".repeat(40) +
      "!";
    const result = await analyzer([external, invited]).analyze(text);
    expect(result.detections.map((d) => text.slice(d.start, d.end))).toEqual([
      "CLI-Externe.demo",
      "INV-EXEMPLE.TEST",
      "CLI-a1.B2",
      "CLI-" + "a".repeat(40) + "." + "9".repeat(40),
    ]);
    expect(result.detections[0]!.start).toBe(4);
    expect(readGuidedPattern(external.pattern)).toEqual({
      prefix: "CLI-",
      contexts: [],
      format: "external",
    });
  });

  it("ne prend aucune sous-chaîne des logins trop longs, segments invalides ou extensions", async () => {
    const invalid = [
      "XCLI-a.b",
      "éCLI-a.b",
      "_CLI-a.b",
      ".CLI-a.b",
      "-CLI-a.b",
      "CLI-.demo",
      "CLI-demo.",
      "CLI-a..b",
      "CLI-a.b.c",
      "CLI-a.b_",
      "CLI-a.b-c",
      "CLI-é.b",
      "CLI-a.é",
      "CLI-a.bé",
      "CLI-a.b\u0301",
      "CLI-a_b.c",
      "CLI-a-b.c",
      "CLI-" + "a".repeat(41) + ".b",
      "CLI-a." + "b".repeat(41),
    ];
    for (const text of invalid)
      expect((await analyzer([external]).analyze(text)).detections, text).toEqual([]);
  });

  it("conserve le contexte et les deux transformations des trois formes après réimport", async () => {
    const rules = [
      makeCustomRule({ ...form, contexts: ["compte"] }, "number"),
      makeCustomRule(
        { ...form, format: "external", prefix: "CLI-", contexts: ["compte"] },
        "external",
      ),
      makeCustomRule(
        { ...form, format: "external", prefix: "INV-", contexts: ["compte"] },
        "invited",
      ),
    ];
    const text =
      "compte : CLI-Externe.demo ; compte INV-EXEMPLE.TEST ; compte CLT-004271. CLI-Externe.demo INV-EXEMPLE.TEST CLT-004271";
    for (const list of [rules, importCustomRules(exportCustomRules(rules))]) {
      const result = await analyzer(list).analyze(text);
      expect(result.detections).toHaveLength(3);
      const pseudo = transform(
        text,
        result.detections,
        { mode: "pseudonymization", defaultOperator: "pseudonymize" },
        createSession(),
      );
      expect(pseudo.text).toBe(
        "compte : LOGIN_001 ; compte LOGIN_002 ; compte LOGIN_003. CLI-Externe.demo INV-EXEMPLE.TEST CLT-004271",
      );
      const masked = transform(text, result.detections, {
        mode: "masking",
        defaultOperator: "mask",
      });
      expect(masked.text).toBe(
        "compte : **************** ; compte **************** ; compte **********. CLI-Externe.demo INV-EXEMPLE.TEST CLT-004271",
      );
    }
  });

  it("accepte tous les séparateurs de contexte configurés sans consommer le contexte", async () => {
    const r = makeCustomRule(
      { ...form, format: "external", prefix: "CLI-", contexts: ["compte"] },
      "external",
    );
    for (const separator of [" ", "\t", "\u00a0", ":", "=", "-", " : "]) {
      const text = "compte" + separator + "CLI-Externe.demo";
      const result = await analyzer([r]).analyze(text);
      expect(result.detections.map((d) => text.slice(d.start, d.end))).toEqual([
        "CLI-Externe.demo",
      ]);
    }
    expect(importCustomRules(exportCustomRules([r]))).toEqual([r]);
  });
  it("respecte les limites Unicode et les chiffres exacts, devant une ponctuation", async () => {
    const text =
      "😀 CLT-004271, CLT-00427 CLT-0042719 XCLT-004271 éCLT-004271 _CLT-004271 CLT-004271.";
    const result = await analyzer().analyze(text);
    expect(result.detections.map((d) => text.slice(d.start, d.end))).toEqual([
      "CLT-004271",
      "CLT-004271",
    ]);
    expect(result.detections[0]!.start).toBe(3);
    const pseudo = transform(
      text,
      result.detections,
      { mode: "pseudonymization", defaultOperator: "pseudonymize" },
      createSession(),
    );
    expect(pseudo.applied[0]!.replacement).toBe(pseudo.applied[1]!.replacement);
    const masked = transform(text, result.detections, {
      mode: "masking",
      defaultOperator: "categorize",
    });
    expect(masked.text.match(/\[LOGIN\]/g)).toHaveLength(2);
  });

  it("échappe tout préfixe et contexte, y compris accents, regex et emoji", async () => {
    const input = { ...form, prefix: "😀[C].+", contexts: ["réf. client", "dossier (test)"] };
    const r = makeCustomRule(input, "literal");
    expect(readGuidedPattern(r.pattern)).toEqual({
      prefix: input.prefix,
      digits: 6,
      contexts: input.contexts,
    });
    const text = "réf. client 😀[C].+004271, dossier (test):😀[C].+004271. 😀[C].+004271";
    const result = await analyzer([r]).analyze(text);
    expect(result.detections.map((d) => text.slice(d.start, d.end))).toEqual([
      "😀[C].+004271",
      "😀[C].+004271",
    ]);
  });

  it("exige un contexte immédiatement avant, avec séparateur explicite, sans le remplacer", async () => {
    const r = makeCustomRule({ ...form, contexts: ["réf. client"] }, "context");
    const text =
      "réf. client CLT-004271 ; CLT-004271 ; réf. clientCLT-004271 ; réf. client autre CLT-004271 ; aréf. client CLT-004271 ; réf. client: CLT-004271";
    const result = await analyzer([r]).analyze(text);
    expect(result.detections).toHaveLength(2);
    const output = transform(text, result.detections, {
      mode: "masking",
      defaultOperator: "categorize",
    });
    expect(output.text.startsWith("réf. client [LOGIN]")).toBe(true);
    expect(output.text.endsWith("réf. client: [LOGIN]")).toBe(true);
  });

  it("reste interopérable avec parsePack et conserve les détections après export/import", async () => {
    const original = [rule, makeCustomRule({ ...form, contexts: ["réf. client"] }, "context")];
    const json = exportCustomRules(original);
    const imported = importCustomRules(json);
    expect(imported).toEqual(original);
    const text = "CLT-004271 et réf. client CLT-004271.";
    expect(await analyzer(imported).analyze(text)).toEqual(await analyzer(original).analyze(text));
    expect(
      parsePack(
        {
          id: "exemple",
          name: "Exemple",
          type: "domain",
          version: "1.0.0",
          engineVersion: ENGINE_VERSION,
          rules: ["rules.json"],
        },
        { "rules.json": JSON.parse(json) },
        ENGINE_VERSION,
      ).ok,
    ).toBe(true);
    expect(Object.keys(JSON.parse(json))).toEqual(["rules"]);
  });

  it("arbitre avec les vrais packs, y compris une URL englobante", async () => {
    const registry = loadBundledRegistry();
    const text = "https://example.org/CLT-004271";
    const result = await createAnalyzer([
      ...registry.activeRules(),
      ...customActiveRules({ rules: [rule] }),
    ]).analyze(text);
    expect(
      result.detections.some(
        (d) => d.entityType === "URL" && d.start === 0 && d.end === text.length,
      ),
    ).toBe(true);
    expect(result.detections.some((d) => d.packId === CUSTOM_PACK_ID)).toBe(false);
    expect(result.discarded.some((d) => d.packId === CUSTOM_PACK_ID)).toBe(true);
  });

  it("refuse les motifs non guidés avant compilation", () => {
    const spy = vi.spyOn(globalThis, "RegExp");
    try {
      for (const pattern of [
        "(a+)+$",
        "[",
        "a{999999999}",
        "CLT-[0-9]{6}",
        rule.pattern + "|.*",
        external.pattern + "|.*",
        external.pattern.replaceAll("{1,40}", "{1,41}"),
        external.pattern.replace("[A-Za-z0-9]", "[A-Za-z0-9]*"),
      ]) {
        expect(() => validateCustomRules({ rules: [{ ...rule, pattern }] })).toThrow(
          "motif non pris en charge",
        );
      }
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("borne tous les champs et indique l’index de la règle en cause", () => {
    for (const input of [
      { ...form, prefix: "" },
      { ...form, prefix: "x".repeat(41) },
      { ...form, prefix: "\n" },
      { ...form, name: "x".repeat(81) },
      { ...form, digits: 0 },
      { ...form, digits: 1.5 },
      { ...form, digits: 19 },
      { ...form, contexts: Array(6).fill("client") },
      { ...form, contexts: ["x".repeat(41)] },
    ]) {
      expect(() => makeCustomRule(input, "test")).toThrow();
    }
    for (const extra of [
      { score: 1 },
      { enabled: false },
      { flags: "g" },
      { flags: "uu" },
      { languages: ["fr"] },
      { context: { words: { any: ["client"] } } },
      { validator: "luhn" },
      { entityType: "OTHER" },
      { unexpected: true },
      { description: "" },
      { id: "a".repeat(81) },
    ]) {
      expect(() =>
        validateCustomRules({ rules: [rule, { ...rule, id: "second", ...extra }] }),
      ).toThrow(/Règle n° 2/);
    }
    expect(() => validateCustomRules({ rules: [rule, rule] })).toThrow(/double/);
    expect(() => validateCustomRules({ rules: Array(26).fill(rule) })).toThrow(/25 règles/);
    expect(() => importCustomRules(" ".repeat(MAX_RULE_FILE_BYTES + 1))).toThrow(/volumineux/);
    expect(() => importCustomRules("é".repeat(MAX_RULE_FILE_BYTES))).toThrow(/volumineux/);
    expect(() => importCustomRules("{")).toThrow(/illisible/);
    expect(() => importCustomRules('{"rules":[],"example":"texte"}')).toThrow();
  });

  it("partage le contrôle check-pattern et reste rapide sur les entrées adverses", () => {
    const extreme = makeCustomRule(
      {
        ...form,
        prefix: "a".repeat(40),
        digits: 18,
        contexts: Array.from({ length: 5 }, (_, i) => "a".repeat(39) + i),
      },
      "extreme",
    );
    const extremeLogin = makeCustomRule(
      {
        ...form,
        format: "external",
        prefix: "a".repeat(40),
        contexts: Array.from({ length: 5 }, (_, i) => "a".repeat(39) + i),
      },
      "extreme-login",
    );
    for (const r of [rule, extreme, external, extremeLogin]) {
      const check = spawnSync(
        process.execPath,
        [
          new URL("../../packs/_tools/check-pattern.ts", import.meta.url).pathname,
          JSON.stringify({
            pattern: `^(?:${r.pattern})`,
            timeout: 10000,
            unicode: true,
            caseInsensitive: false,
            multiLine: false,
            dotAll: false,
          }),
        ],
        { encoding: "utf8", timeout: 15000 },
      );
      expect(check.status, check.stderr).toBe(0);
      expect(check.stdout).toBe("true");
      const re = new RegExp(r.pattern, "ug");
      for (const seed of ["a", "0", " ", "CLT-", "CLI-a.", "compte CLI-", "réf. client "]) {
        const start = performance.now();
        const text = seed.repeat(Math.ceil(20000 / seed.length)) + "!";
        while (re.exec(text) !== null) {
          /* Parcours complet comme dans le moteur. */
        }
        expect(performance.now() - start).toBeLessThan(150);
      }
    }
    expect(readGuidedPattern(guidedPatternSource({ ...form, digits: 99 }))).toBeNull();
  });
});
