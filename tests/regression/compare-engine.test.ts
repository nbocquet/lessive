/** Contrat du harnais : sources TS uniquement, aucune compilation du CLI. */
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/perf/compare-engine.ts");
const run = (args: string[]) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 2 * 1024 * 1024,
  });

interface Report {
  scope: string;
  parameters: { lines: number; warmupLines: number; rounds: number };
  protocol: { unit: string; rssMeasured: boolean };
  corpus: { lines: number; edgeCases: number; bytes: number; sha256: string };
  warmup: { label: string; lines: number; milliseconds: number }[];
  runs: { label: string; round: number; order: number; milliseconds: number }[];
  summaries: {
    label: string;
    repetitions: number;
    milliseconds: { median: number; min: number; max: number; mad: number };
  }[];
  parity: {
    passed: boolean;
    cases: number;
    transformationsPerCase: number;
    variants: { label: string; analysisSha256: string; transformationsSha256: string }[];
  };
}

describe("comparaison isolée des moteurs", () => {
  it("rapporte les tours réels et une parité complète sans exposer de texte", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-compare-engine-"));
    try {
      const generator = join(dir, "generator.mjs");
      const json = join(dir, "report.json");
      // Petit générateur de contrat : valeurs synthétiques, aucune dépendance au build.
      await writeFile(
        generator,
        'export class LogGen { i = 0; next() { return "2026-12-01T22:03:04.123Z compte" + this.i++ + "@example.org"; } }\n',
        { mode: 0o600 },
      );
      const result = run([
        "--generator",
        generator,
        "--variants",
        `reference=${root},temoin=${root}`,
        "--lines",
        "20",
        "--warmup-lines",
        "5",
        "--rounds",
        "2",
        "--json",
        json,
      ]);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      const serialized = await readFile(json, "utf8");
      const report = JSON.parse(serialized) as Report;
      expect(report.scope).toBe("analysis-only-no-ner-no-cli-no-rss");
      expect(report.parameters).toMatchObject({ lines: 20, warmupLines: 5, rounds: 2 });
      expect(report.protocol).toMatchObject({ unit: "ms", rssMeasured: false });
      expect(report.corpus).toMatchObject({ lines: 20, edgeCases: 4 });
      expect(report.corpus.bytes).toBeGreaterThan(0);
      expect(report.corpus.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(report.warmup.map((r) => [r.label, r.lines])).toEqual([
        ["reference", 5],
        ["temoin", 5],
      ]);
      expect(report.runs.map((r) => [r.label, r.round, r.order])).toEqual([
        ["reference", 1, 1],
        ["temoin", 1, 2],
        ["temoin", 2, 1],
        ["reference", 2, 2],
      ]);
      expect(report.summaries).toHaveLength(2);
      for (const summary of report.summaries) {
        expect(summary.repetitions).toBe(2);
        const times = report.runs
          .filter((r) => r.label === summary.label)
          .map((r) => r.milliseconds);
        expect(times.every((n) => Number.isFinite(n) && n >= 0)).toBe(true);
        expect(summary.milliseconds.median).toBe((times[0]! + times[1]!) / 2);
        expect(summary.milliseconds.mad).toBeCloseTo(Math.abs(times[0]! - times[1]!) / 2, 10);
        expect(summary.milliseconds.min).toBe(Math.min(...times));
        expect(summary.milliseconds.max).toBe(Math.max(...times));
      }
      expect(report.parity).toMatchObject({ passed: true, cases: 24, transformationsPerCase: 2 });
      expect(report.parity.variants).toHaveLength(2);
      const [reference, witness] = report.parity.variants;
      expect(reference!.analysisSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(reference!.transformationsSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(reference!.analysisSha256).toBe(witness!.analysisSha256);
      expect(reference!.transformationsSha256).toBe(witness!.transformationsSha256);
      for (const value of ["compte0@example.org", "Hélène", "œuvre", "198.18.0.1"]) {
        expect(serialized).not.toContain(value);
        expect(result.stdout).not.toContain(value);
        expect(result.stderr).not.toContain(value);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejette les options invalides avant de charger un moteur ou écrire un rapport", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-compare-engine-invalid-"));
    try {
      const json = join(dir, "absent.json");
      const base = [
        "--generator",
        join(dir, "absent.mjs"),
        "--variants",
        "reference=/absent,temoin=/absent",
        "--json",
        json,
      ];
      for (const args of [
        [...base, "--lines", "0"],
        [...base, "--rounds", "1.5"],
        [...base, "--inconnue", "1"],
        ["--generator", "absent", "--variants", "meme=/absent,meme=/absent", "--json", json],
      ]) {
        const result = run(args);
        expect(result.error).toBeUndefined();
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("Usage : node scripts/perf/compare-engine.ts");
        await expect(readFile(json)).rejects.toMatchObject({ code: "ENOENT" });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
