import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/perf/compare-ner-devices.ts", import.meta.url));
const run = (args: string[], cwd?: string) =>
  promisify(execFile)(process.execPath, [script, ...args], { timeout: 120_000, cwd });
// Modèle déposé à la main, jamais téléchargé (models/README.md) : test sauté en son absence.
const hasModel = existsSync(resolve("models/Xenova/camembert-ner/onnx/model_quantized.onnx"));

describe("compare-ner-devices", () => {
  it("refuse un appareil ou une taille de lot invalides avant de charger un modèle", async () => {
    await expect(run(["gpu"])).rejects.toMatchObject({ stderr: /Usage/ });
    await expect(run(["cpu", "--batch", "0"])).rejects.toMatchObject({ stderr: /--batch/ });
  });

  it.skipIf(!hasModel)(
    "mesure des lots sur les logs synthétiques sans imprimer de texte",
    async () => {
      const { stdout } = await run([
        "cpu",
        ...["--corpus", "logs", "--lines", "16", "--rounds", "1", "--batch", "4", "--window", "8"],
      ]);
      const report = JSON.parse(stdout) as Record<string, unknown>;
      expect(report).toMatchObject({ corpus: "logs", lines: 16, batchSize: 4, windowLines: 8 });
      expect(report.medianMillisecondsPerLine).toBeGreaterThan(0);
      expect(report.maxRssKiB).toBeGreaterThan(0);
      // Seuls des durées et des compteurs sortent : aucun fragment des logs générés.
      expect(stdout).not.toMatch(/example\.org|sshd|INFO/);
    },
    120_000,
  );

  it.skipIf(!hasModel)(
    "un lot d'un segment donne exactement les détections de la référence",
    async () => {
      // Lancé hors du dépôt : corpus et modèle par défaut sont lus depuis la racine du dépôt.
      const { stdout } = await run(
        ["parity", "--batch", "1", "--logs", "32", "--window", "8"],
        tmpdir(),
      );
      const report = JSON.parse(stdout) as Record<string, { agreement: number; lines: number }>;
      for (const corpus of ["eval", "logs", "long"]) expect(report[corpus]!.agreement).toBe(1);
      expect(report.eval!.lines).toBe(313);
    },
    120_000,
  );
});
