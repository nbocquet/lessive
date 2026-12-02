/** Regroupement métrologique : pas de build, de CLI produit ni de données traitées. */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeQualityReport,
  describeValues,
  runQuality,
  summarizeQuality,
  type QualityReport,
  type RawRun,
} from "../../scripts/perf/quality-regressions.ts";

function fixture(): QualityReport {
  const rawRuns: RawRun[] = [];
  for (const command of ["wash", "clean"]) {
    for (let index = 0; index < 20; index++) {
      const language = index % 2 === 0 ? "fr" : "en";
      rawRuns.push({
        sequence: rawRuns.length + 1,
        caseId: "threads",
        arguments: [
          command,
          `/private/synthetic/threads/fil-${language}-${String(index).padStart(3, "0")}.txt`,
        ],
        phase: "measurement",
        seconds: rawRuns.length + 1,
        maxRssKiB: 1000 + rawRuns.length,
        outBytes: 100 + index,
        status: 0,
        exitCode: 0,
        signal: null,
      });
    }
  }
  for (const [index, command] of ["wash", "clean", "wash"].entries()) {
    rawRuns.push({
      sequence: rawRuns.length + 1,
      caseId: "longlines",
      arguments: [command, "/private/synthetic/longue.txt"],
      phase: "measurement",
      seconds: 50 + index,
      maxRssKiB: 2000 + index,
      outBytes: 9000 + index,
      status: 0,
      exitCode: 0,
      signal: null,
    });
  }
  return {
    formatVersion: 2,
    seed: 20261201,
    rawRuns,
    // Ces nombres ne doivent jamais être attribués au candidat CLI.
    engineMeasurements: [{ scenario: "threads-engine", values: [999999] }],
    parameters: {
      scenarios: ["threads", "longlines"],
      threadsPerLanguage: 10,
      repeat: 1,
      warmup: 0,
      commands: ["wash", "clean"],
      cardinality: "skip",
      ner: false,
      ratio: 0.5,
      distinct: 20000,
    },
    sections: [
      {
        id: "longlines",
        rows: [["dense, wash"], ["dense, clean"], ["remplissage sans entité, wash"]],
      },
    ],
  };
}

function campaign() {
  return ["reference", "candidate"].flatMap((label) =>
    [1, 2, 3].map((round) => {
      const decoded = decodeQualityReport(fixture());
      const scale = round * (label === "reference" ? 1 : 0.8);
      for (const sample of decoded.samples) sample.seconds *= scale;
      for (const batch of decoded.batches) batch.seconds *= scale;
      return { label, round, samples: decoded.samples, batches: decoded.batches };
    }),
  );
}

describe("mesures CLI des courriels et lignes longues", () => {
  it("sépare chaque fil, les langues et les trois cas longs malgré leur caseId commun", () => {
    const decoded = decodeQualityReport(fixture());
    expect(decoded.samples).toHaveLength(43);
    expect(decoded.batches).toHaveLength(9);
    expect(decoded.ignoredEngineMeasurements).toBe(1);
    expect(decoded.batches.map((b) => b.key)).toEqual([
      "threads:wash:fr",
      "threads:wash:en",
      "threads:wash:all",
      "threads:clean:fr",
      "threads:clean:en",
      "threads:clean:all",
      "longlines:dense-wash",
      "longlines:dense-clean",
      "longlines:plain-wash",
    ]);
    expect(decoded.batches[0]).toMatchObject({ seconds: 100, outBytes: 1090 });
    expect(decoded.batches[1]).toMatchObject({ seconds: 110, outBytes: 1100 });
    expect(decoded.batches[2]!.seconds).toBe(210);
    expect(decoded.batches[3]!.seconds).toBe(300);
    expect(decoded.batches[4]!.seconds).toBe(310);
    expect(decoded.batches[5]!.seconds).toBe(610);
    expect(decoded.batches.slice(6).map((b) => b.seconds)).toEqual([50, 51, 52]);
    expect(new Set(decoded.samples.map((s) => s.key)).size).toBe(43);
  });

  it("refuse doublons, données manquantes, dérive des paramètres et ordre long ambigu", () => {
    const duplicate = fixture();
    duplicate.rawRuns[2]!.arguments[1] = duplicate.rawRuns[0]!.arguments[1]!;
    expect(() => decodeQualityReport(duplicate)).toThrow("cas dupliqué");
    const missing = fixture();
    missing.rawRuns.pop();
    expect(() => decodeQualityReport(missing)).toThrow("nombre de processus");
    const reordered = fixture();
    reordered.rawRuns[41]!.arguments[0] = "wash";
    expect(() => decodeQualityReport(reordered)).toThrow("ordre des lignes longues");
    const labels = fixture();
    labels.sections[0]!.rows.reverse();
    expect(() => decodeQualityReport(labels)).toThrow("ordre ou libellés");
    const warmup = fixture();
    warmup.parameters.warmup = 1;
    expect(() => decodeQualityReport(warmup)).toThrow("paramètres inattendus");
    const failed = fixture();
    failed.rawRuns[0]!.status = 1;
    expect(() => decodeQualityReport(failed)).toThrow("processus échoué");
  });

  it("calcule n=3 batchs répétés, sans prendre les dix fils pour dix répétitions", () => {
    const summary = summarizeQuality(campaign(), ["reference", "candidate"]);
    expect(summary.summaries).toHaveLength(18);
    const reference = summary.summaries.find(
      (s) => s.label === "reference" && s.key === "threads:wash:fr",
    )!;
    expect(reference.seconds).toEqual({
      n: 3,
      values: [100, 200, 300],
      median: 200,
      min: 100,
      max: 300,
      mad: 100,
    });
    expect(summary.comparisons).toHaveLength(9);
    expect(summary.comparisons[0]!.timeChangePercent).toBeCloseTo(-20, 10);
    expect(summary.perThread).toHaveLength(80);
    expect(
      summary.perThread.find(
        (s) => s.label === "reference" && s.key === "threads:wash:fil-fr-000.txt",
      )!.seconds.values,
    ).toEqual([1, 2, 3]);
    expect(
      summary.perThread.find(
        (s) => s.label === "reference" && s.key === "threads:wash:fil-fr-002.txt",
      )!.seconds.values,
    ).toEqual([3, 6, 9]);
  });

  it("rejette des tours incomplets ou des entrées/sorties différentes", () => {
    const missing = campaign();
    missing.pop();
    expect(() => summarizeQuality(missing, ["reference", "candidate"])).toThrow("tours manquants");
    const inputs = campaign();
    inputs[1]!.batches[0]!.inputIds = ["autre-identifiant"];
    expect(() => summarizeQuality(inputs, ["reference", "candidate"])).toThrow(
      "données différentes",
    );
    const output = campaign();
    output[1]!.batches[0]!.outBytes++;
    expect(() => summarizeQuality(output, ["reference", "candidate"])).toThrow(
      "taille de sortie instable",
    );
  });

  it("calcule aussi les médianes paires et rejette les options avant tout lancement", async () => {
    expect(describeValues([3, 1])).toEqual({
      n: 2,
      values: [3, 1],
      median: 2,
      min: 1,
      max: 3,
      mad: 1,
    });
    await expect(runQuality(["--benchmark", "absent"])).rejects.toThrow("Options incomplètes");
    await expect(runQuality(["--inconnue", "1"])).rejects.toThrow("Options invalides");
  });
  it("exécute aussi le point d'entrée CLI appelé par un lien symbolique", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-quality-entry-"));
    try {
      const link = join(dir, "quality-link.ts");
      await symlink(
        fileURLToPath(new URL("../../scripts/perf/quality-regressions.ts", import.meta.url)),
        link,
      );
      const result = spawnSync(process.execPath, [link], { encoding: "utf8", timeout: 10_000 });
      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Options incomplètes");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
