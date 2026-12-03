import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CardinalityCounter, normalizedKey } from "../../scripts/perf/cardinality.ts";
import { LogGen, type Planted } from "../../scripts/perf/synthetic-logs.ts";
import { createAnalyzer } from "../../src/core/analyzer/index.ts";
import { transform } from "../../src/core/transform/index.ts";
import { loadRules } from "../../src/cli/packs.ts";
import type { Detection, EntityType } from "../../src/core/types/index.ts";

function detection(text: string, value: string, type: EntityType, id: string): Detection {
  const start = text.indexOf(value);
  return {
    id,
    start,
    end: start + value.length,
    entityType: type,
    score: 1,
    source: "manual",
    recognizerId: "manual",
    packId: "manual",
    explanation: [],
  };
}

describe("métrologie du CLI", () => {
  it("compte dates, répétitions et deux écritures d'une même IPv6", () => {
    const counter = new CardinalityCounter();
    const rows: [EntityType, string][] = [
      ["DATE", "2026-11-01"],
      ["DATE", "2026-11-01"],
      ["DATE", "2026-11-02"],
      ["IP_ADDRESS", "2001:db8::1"],
      ["IP_ADDRESS", "2001:0db8:0:0:0:0:0:1"],
      ["EMAIL", "Alpha@example.org"],
      ["EMAIL", "alpha@example.org"],
      ["USERNAME", "Alpha"],
      ["USERNAME", "alpha"],
    ];
    for (const [type, value] of rows) {
      counter.addGenerated([{ type, value }]);
      counter.addDetected(value, [detection(value, value, type, "d1")]);
    }
    expect(counter.result()).toMatchObject({
      DATE: {
        generatedOccurrences: 3,
        generatedDistinctRawValues: 2,
        detectedOccurrences: 3,
        sessionEntries: 2,
      },
      IP_ADDRESS: {
        generatedOccurrences: 2,
        generatedDistinctRawValues: 2,
        generatedDistinctNormalizedForms: 1,
        detectedDistinctNormalizedForms: 1,
        sessionEntries: 1,
      },
      EMAIL: {
        generatedDistinctRawValues: 2,
        generatedDistinctNormalizedForms: 1,
        sessionEntries: 1,
      },
      USERNAME: { sessionEntries: 2 },
    });
    expect(Object.values(counter.result()).reduce((n, c) => n + c.sessionEntries, 0)).toBe(6);
    expect(normalizedKey("fr14 2004 1010", "IBAN")).toBe("FR1420041010");
  });

  it("préserve le corpus contrôlé de référence après instrumentation des URL", () => {
    // Empreinte du warmup-reference.json de la campagne initiale, banc 9ef7180.
    const generator = new LogGen(20261201, 0.5, 20000);
    const hash = createHash("sha256");
    let bytes = 0;
    while (bytes < 1000000) {
      const line = generator.next() + "\n";
      bytes += Buffer.byteLength(line);
      hash.update(line);
    }
    expect(hash.digest("hex")).toBe(
      "be42a755ed53bf75e5acca2ba57e972757982efe6ef64e2c58c0709548c975eb",
    );
  });

  it("compte les URL générées sans modifier le texte ni le PRNG", () => {
    const generator = new LogGen(20261201, 1, 20000);
    const untracked = new LogGen(20261201, 1, 20000);
    const counter = new CardinalityCounter();
    let renderedOccurrences = 0;
    for (let i = 0; i < 200; i++) {
      const planted: Planted[] = [];
      const line = generator.next(planted);
      expect(line).toBe(untracked.next());
      renderedOccurrences += line.includes("https://app.example.org/") ? 1 : 0;
      counter.addGenerated(planted);
    }
    expect(renderedOccurrences).toBeGreaterThan(0);
    expect(counter.result().URL).toMatchObject({
      generatedOccurrences: renderedOccurrences,
      generatedDistinctRawValues: 1,
      generatedDistinctNormalizedForms: 1,
      detectedOccurrences: 0,
    });
    const known = new CardinalityCounter();
    known.addGenerated(
      Array.from({ length: 3 }, () => ({ type: "URL", value: "https://app.example.org/" })),
    );
    expect(known.result().URL).toMatchObject({
      generatedOccurrences: 3,
      generatedDistinctRawValues: 1,
    });
  });

  it("distingue formes normalisées de noms et entités réellement résolues", () => {
    const counter = new CardinalityCounter();
    // La forme partielle précède le nom complet : reproduire le pré-rattachement de transform.
    const text = "Claire puis Claire Brumelune";
    counter.addDetected(text, [
      detection(text, "Claire", "PERSON", "d1"),
      detection(text, "Claire Brumelune", "PERSON", "d2"),
    ]);
    expect(counter.result().PERSON).toMatchObject({
      detectedOccurrences: 2,
      detectedDistinctNormalizedForms: 2,
      sessionEntries: 1,
    });
    counter.addDetected("motdepasse", [detection("motdepasse", "motdepasse", "SECRET", "d3")]);
    expect(counter.result().SECRET!.sessionEntries).toBe(0);
  });

  it("trace toutes les dates émises et isole les dimensions sans perturber le PRNG", () => {
    for (const variation of ["both", "dates", "identities"] as const) {
      const generator = new LogGen(20261201, 1, 1000, false, variation);
      const second = new LogGen(20261201, 1, 1000, false, variation);
      const dates = new Set<string>();
      const logins = new Set<string>();
      for (let i = 0; i < 200; i++) {
        const planted: Planted[] = [];
        const line = generator.next(planted);
        expect(second.next()).toBe(line);
        const stamps = planted.filter((p) => p.type === "DATE");
        expect(stamps).toHaveLength(1);
        for (const p of planted) expect(line).toContain(p.value);
        stamps.forEach((p) => dates.add(p.value));
        planted.filter((p) => p.type === "LOGIN").forEach((p) => logins.add(p.value));
      }
      if (variation === "identities") expect(dates.size).toBe(3);
      else expect(dates.size).toBeGreaterThan(100);
      if (variation === "dates") expect(logins.size).toBe(1);
      else expect(logins.size).toBeGreaterThan(20);
    }
  });

  it("sépare FR/CH couverts, +44 hors périmètre et noms sans NER, sans fragments de login", async () => {
    const analyzer = createAnalyzer(await loadRules(true));
    const lines = [
      "Tél. : +33 1 99 00 12 34",
      "Tél. : +41 79 412 58 03",
      "Phone: +44 7700 900123",
      "Zorélie Brumelune",
      "user=DOMAIN\\alice",
      `user=${"a".repeat(64)}1`,
    ];
    const outputs = [];
    for (const line of lines)
      outputs.push(
        transform(line, (await analyzer.analyze(line, {})).detections, {
          mode: "masking",
          defaultOperator: "categorize",
        }).text,
      );
    expect(outputs).toEqual([
      "Tél. : [TELEPHONE]",
      "Tél. : [TELEPHONE]",
      lines[2],
      lines[3],
      "user=[LOGIN]",
      "user=[LOGIN]",
    ]);
    expect(outputs[4]).not.toContain("alice");
    expect(outputs[5]).not.toContain("a1");
  });

  it("isole le comptage, répète vraiment les logs et préserve le dossier parent", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-bench-metrics-"));
    const parent = join(directory, "parent");
    const binary = join(directory, "fake-cli.mjs");
    const json = join(directory, "report.json");
    const bench = fileURLToPath(new URL("../../scripts/perf/bench-cli.ts", import.meta.url));
    try {
      await mkdir(parent, { mode: 0o700 });
      await writeFile(join(parent, "existant.txt"), "témoin synthétique");
      await writeFile(
        binary,
        'import {writeFileSync} from "node:fs"; const at=process.argv.indexOf("-o"); if(at>=0)writeFileSync(process.argv[at+1], "");',
      );
      const args = [
        bench,
        "--sizes",
        "0.001",
        "--scenarios",
        "logs",
        "--commands",
        "wash,clean",
        "--repeat",
        "2",
        "--warmup",
        "1",
        "--binary",
        binary,
        "--dir",
        parent,
        "--json",
        json,
      ];
      await promisify(execFile)(process.execPath, args);
      const report = JSON.parse(await readFile(json, "utf8"));
      expect(report.formatVersion).toBe(2);
      expect(report.rawRuns).toHaveLength(6);
      expect(
        report.rawRuns.filter((r: { phase: string }) => r.phase === "measurement"),
      ).toHaveLength(4);
      expect(report.summaries).toHaveLength(2);
      for (const summary of report.summaries) {
        const runs = report.rawRuns.filter(
          (r: { phase: string; arguments: string[] }) =>
            r.phase === "measurement" && r.arguments[0] === summary.arguments[0],
        );
        expect(summary.seconds.median).toBe((runs[0].seconds + runs[1].seconds) / 2);
      }
      expect(report.summaries.every((s: { repetitions: number }) => s.repetitions === 2)).toBe(
        true,
      );
      expect(
        report.rawRuns.every(
          (r: { seconds: unknown; maxRssKiB: number; status: number }) =>
            typeof r.seconds === "number" && r.maxRssKiB > 0 && r.status === 0,
        ),
      ).toBe(true);
      expect(report.cardinalities).toHaveLength(1);
      expect(report.cardinalities[0]).toMatchObject({
        exact: true,
        sampled: false,
        byType: { DATE: { generatedOccurrences: expect.any(Number) } },
      });
      expect(
        report.rawRuns.every(
          (r: { processId: number }) => r.processId !== report.cardinalities[0].processId,
        ),
      ).toBe(true);
      expect(await readdir(parent)).toEqual(["existant.txt"]);
      expect(await readFile(join(parent, "existant.txt"), "utf8")).toBe("témoin synthétique");
      await promisify(execFile)(process.execPath, [
        ...args,
        "--repeat",
        "1",
        "--warmup",
        "0",
        "--cardinality",
        "skip",
      ]);
      expect(JSON.parse(await readFile(json, "utf8")).cardinalities).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 20000);
  it("mesure le coût de chaque règle, sans valeur dans le rapport", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-bench-rules-"));
    const json = join(directory, "rules.json");
    const binary = join(directory, "fake-cli.mjs");
    const bench = fileURLToPath(new URL("../../scripts/perf/bench-cli.ts", import.meta.url));
    try {
      // Le scénario ne lance pas le CLI, mais le banc exige un binaire existant.
      await writeFile(binary, "");
      await promisify(execFile)(process.execPath, [
        bench,
        "--scenarios",
        "rules",
        "--binary",
        binary,
        "--sample-lines",
        "200",
        "--dir",
        directory,
        "--json",
        json,
      ]);
      const report = JSON.parse(await readFile(json, "utf8"));
      const detail = report.engineMeasurements.filter(
        (m: { scenario: string }) => m.scenario === "rules-detail",
      );
      const registry = await loadRules(true);
      expect(detail).toHaveLength(registry.length);
      for (const m of detail) {
        expect(m.label).toMatch(/^[a-z-]+\/[a-z0-9-]+$/);
        expect(m.values).toHaveLength(3);
        expect(m.values.every((v: number) => v >= 0)).toBe(true);
      }
      const section = report.sections.find((s: { id: string }) => s.id === "rules-detail");
      expect(section.rows.length).toBeLessThanOrEqual(25);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 60000);
});
