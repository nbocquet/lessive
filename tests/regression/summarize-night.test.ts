import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { statistics, summarize, variantLabel } from "../../scripts/perf/summarize-night.ts";

type Source = Parameters<typeof summarize>[0][number];
function source(label: string, seconds: number[], hash = "a".repeat(64)): Source {
  const inferred = variantLabel(label);
  return {
    label,
    variant: inferred.variant,
    externalWarmup: inferred.warmup,
    externalScale: inferred.scale,
    excluded: false,
    reportSha256: "b".repeat(64),
    report: {
      formatVersion: 2,
      benchmark: { sha: "benchmark", dirty: false },
      product: { sha: "product", dirty: false, binarySha256: "binary" },
      node: "v26.13.1",
      cpu: "synthetic CPU",
      seed: 20261201,
      parameters: { binary: "/tmp/synthetic-cli", variation: "both", ratio: 0.5, distinct: 20000 },
      corpora: [
        {
          scenario: "logs-10",
          sha256: hash,
          bytes: 10000000,
          lines: 100000,
          seed: 20261201,
          ratio: 0.5,
          distinct: 20000,
          variation: "both",
        },
      ],
      rawRuns: seconds.map((value) => ({
        caseId: "logs-10",
        arguments: ["clean", "/tmp/private/input.log"],
        phase: "measurement",
        seconds: value,
        maxRssKiB: value * 1000,
        outBytes: 1234,
        status: 0,
      })),
    },
  };
}

describe("synthèse de campagne", () => {
  it("calcule la médiane paire, MAD, bornes et effectif réels", () => {
    expect(statistics([10, 4, 6, 8])).toEqual({ n: 4, median: 7, mad: 2, min: 4, max: 10 });
    expect(() => statistics([])).toThrow();
  });

  it("agrège les passages bruts sans médiane de médianes ni mélange de commandes", () => {
    const first = source("reference-0", [4, 2]);
    const second = source("reference-1", [100]);
    const wash = source("reference-2", [7]);
    wash.report.rawRuns[0]!.arguments[0] = "wash";
    const result = summarize([first, second, wash]);
    expect(result.results).toHaveLength(2);
    expect(result.results.find((group) => group.command === "clean")?.seconds).toEqual({
      n: 3,
      median: 4,
      mad: 2,
      min: 2,
      max: 100,
    });
    expect(result.valid).toBe(true);
    expect(JSON.stringify(result)).not.toContain("/tmp/private/input.log");
  });

  it("sépare warmup, vérification d'échelle et témoin exclu des mesures décisives", () => {
    const excluded = source("compact-0", [50]);
    excluded.excluded = true;
    const internalWarmup = source("compact-2", [30]);
    internalWarmup.report.rawRuns[0]!.phase = "warmup";
    const scaleWarmup = source("compact-scale", [40]);
    scaleWarmup.report.rawRuns[0]!.phase = "warmup";
    const result = summarize([
      source("compact-1", [3]),
      source("warmup-compact", [100]),
      source("scale-compact", [200]),
      excluded,
      internalWarmup,
      scaleWarmup,
    ]);
    expect(result.results.map((group) => [group.phase, group.n])).toEqual([
      ["excluded", 1],
      ["measurement", 1],
      ["scale", 1],
      ["warmup", 3],
    ]);
    expect(variantLabel("compact-scale")).toEqual({
      variant: "compact",
      warmup: false,
      scale: true,
    });
  });

  it("invalide une comparaison à corpus différents et conserve les échecs", () => {
    const other = source("compact-0", [1], "c".repeat(64));
    other.report.rawRuns[0]!.status = 2;
    const result = summarize([source("reference-0", [2]), other]);
    expect(result.valid).toBe(false);
    expect(result.corpusChecks[0]).toMatchObject({
      identical: false,
      comparedAcrossVariants: true,
    });
    expect(result.results.find((group) => group.variant === "compact")).toMatchObject({
      n: 1,
      failed: 1,
      statuses: [2],
    });
  });

  it("lit les dossiers et applique les labels externes sans relancer le produit", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-summary-"));
    const script = fileURLToPath(new URL("../../scripts/perf/summarize-night.ts", import.meta.url));
    try {
      for (const [index, label] of [
        "reference-0",
        "compact-0",
        "compact-scale",
        "warmup-compact",
      ].entries()) {
        const value = source(label, [2 + index]);
        if (label.includes("compact"))
          value.report.parameters.binary = "/tmp/synthetic-compact-cli";
        await writeFile(join(directory, `${label}.json`), JSON.stringify(value.report));
      }
      const { stdout } = await promisify(execFile)(process.execPath, [
        script,
        "--input",
        directory,
        "--exclude",
        "compact-0",
        "--variant",
        "custom=/tmp/synthetic-compact-cli",
      ]);
      const result = JSON.parse(stdout) as ReturnType<typeof summarize>;
      expect(result.results.find((group) => group.variant === "reference")).toMatchObject({
        phase: "measurement",
        n: 1,
      });
      expect(
        result.results
          .filter((group) => group.variant === "custom")
          .map((group) => group.phase)
          .sort(),
      ).toEqual(["excluded", "scale", "warmup"]);
      await expect(
        promisify(execFile)(process.execPath, [
          script,
          "--input",
          directory,
          "--exclude",
          "missing-label",
        ]),
      ).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("sépare les environnements et signale les corpus non vérifiables", () => {
    const first = source("reference-0", [2]);
    first.report.corpora = [];
    const second = source("reference-1", [3]);
    second.report.node = "different";
    const result = summarize([first, second]);
    expect(result.results).toHaveLength(2);
    expect(result.warnings).toHaveLength(1);
  });
});
