import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { parseMemoryOptions, type memoryDimensions } from "../../scripts/perf/memory-dimensions.ts";

type Report = Awaited<ReturnType<typeof memoryDimensions>>;
const execute = promisify(execFile);
const script = fileURLToPath(new URL("../../scripts/perf/memory-dimensions.ts", import.meta.url));

describe("dimensions mémoire de clean", () => {
  it("fixe les paramètres reproductibles et refuse les répétitions ambiguës", () => {
    expect(parseMemoryOptions(["--json", "/tmp/report.json"])).toMatchObject({
      lines: 100000,
      repeat: 3,
      warmupLines: 1000,
      seed: 20261201,
      distinct: 20000,
      keep: false,
    });
    expect(() => parseMemoryOptions([])).toThrow();
    expect(() => parseMemoryOptions(["--json", "/tmp/report.json", "--repeat", "1.5"])).toThrow();
    expect(() => parseMemoryOptions(["--json", "/tmp/report.json", "--lines", "0"])).toThrow();
  });

  it("alterne trois tours, isole comptage et échauffement, vérifie la parité et nettoie son seul dossier", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-memory-contract-"));
    const binaries = join(directory, "binaries");
    const parent = join(directory, "data");
    const json = join(directory, "result.json");
    try {
      await mkdir(binaries);
      await mkdir(parent, { mode: 0o700 });
      await writeFile(join(parent, "existing.txt"), "témoin synthétique");
      const reference = join(binaries, "reference.mjs");
      const compact = join(binaries, "compact.mjs");
      const fake =
        'import{writeFileSync}from"node:fs";process.stderr.write("diagnostic-prive-a-ne-pas-recopier\\n");writeFileSync(process.argv[process.argv.indexOf("-o")+1],"synthetic output\\n",{mode:0o600});';
      await writeFile(reference, fake);
      await writeFile(compact, fake);
      await execute(
        process.execPath,
        [
          script,
          "--reference",
          reference,
          "--compact",
          compact,
          "--json",
          json,
          "--dir",
          parent,
          "--lines",
          "12",
          "--distinct",
          "4",
          "--repeat",
          "3",
          "--warmup-lines",
          "3",
        ],
        { maxBuffer: 1000000 },
      );
      const text = await readFile(json, "utf8");
      const report = JSON.parse(text) as Report;
      expect(report).toMatchObject({ completed: true, valid: true, generatedDataRemoved: true });
      expect(report.rawRuns.filter((run) => run.phase === "measurement")).toHaveLength(36);
      expect(report.rawRuns.filter((run) => run.phase === "warmup")).toHaveLength(12);
      expect(report.summaries).toHaveLength(12);
      expect(
        report.summaries.every(
          (summary) =>
            summary.repetitions === 3 && summary.seconds.n === 3 && summary.maxRssKiB?.n === 3,
        ),
      ).toBe(true);
      for (const variation of ["identities", "dates", "both"]) {
        const sequence = report.rawRuns
          .filter(
            (run) =>
              run.phase === "measurement" && run.variation === variation && run.command === "clean",
          )
          .map((run) => [run.round, run.variant]);
        expect(sequence).toEqual([
          [0, "reference"],
          [0, "compact"],
          [1, "compact"],
          [1, "reference"],
          [2, "reference"],
          [2, "compact"],
        ]);
        const corpus = report.corpora.find(
          (value) => value.variation === variation && value.phase === "measurement",
        )!;
        const count = report.cardinalities.find((value) => value.variation === variation)!;
        expect(count).toMatchObject({
          exact: true,
          sampled: false,
          lines: 12,
          inputSha256: corpus.sha256,
          status: 0,
        });
        expect(count.byType.DATE?.generatedOccurrences).toBe(12);
        expect(report.rawRuns.every((run) => run.processId !== count.processId)).toBe(true);
      }
      expect(
        report.parity.every((value) => value.identical && value.variants === 2 && value.runs === 6),
      ).toBe(true);
      expect(
        report.rawRuns.every(
          (run) =>
            run.status === 0 &&
            run.exitCode === 0 &&
            run.maxRssKiB! > 0 &&
            run.outputHashSeconds >= 0,
        ),
      ).toBe(true);
      expect(report.products.reference.graphSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(report.memoryRatios).toHaveLength(6);
      expect(text).not.toContain("diagnostic-prive-a-ne-pas-recopier");
      expect(text).not.toContain("synthetic output");
      expect(text).not.toContain("example.org");
      expect(await readdir(parent)).toEqual(["existing.txt"]);
      expect(await readFile(join(parent, "existing.txt"), "utf8")).toBe("témoin synthétique");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30000);

  it("conserve les codes d’échec sans recopier stderr ni laisser les fichiers de données", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-memory-failure-"));
    const bin = join(directory, "bin");
    const parent = join(directory, "data");
    try {
      await mkdir(bin);
      await mkdir(parent, { mode: 0o700 });
      const fake = join(bin, "failure.mjs");
      await writeFile(
        fake,
        'process.stderr.write("diagnostic-prive-interdit");process.exitCode=2;',
      );
      const json = join(directory, "result.json");
      await expect(
        execute(process.execPath, [
          script,
          "--reference",
          fake,
          "--compact",
          fake,
          "--json",
          json,
          "--dir",
          parent,
          "--lines",
          "2",
          "--repeat",
          "1",
          "--warmup-lines",
          "0",
        ]),
      ).rejects.toThrow();
      const text = await readFile(json, "utf8");
      const report = JSON.parse(text) as Report;
      expect(report).toMatchObject({
        valid: false,
        completed: false,
        error: true,
        generatedDataRemoved: true,
      });
      expect(report.rawRuns).toHaveLength(1);
      expect(report.rawRuns[0]).toMatchObject({ status: 2, exitCode: 2, outSha256: null });
      expect(text).not.toContain("diagnostic-prive-interdit");
      expect(await readdir(parent)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 10000);

  it("conserve les données uniquement avec --keep dans son sous-dossier privé", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-memory-keep-"));
    const bin = join(directory, "bin");
    const parent = join(directory, "data");
    try {
      await mkdir(bin);
      await mkdir(parent, { mode: 0o700 });
      const fake = join(bin, "fake.mjs");
      await writeFile(
        fake,
        'import{writeFileSync}from"node:fs";writeFileSync(process.argv[process.argv.indexOf("-o")+1],"",{mode:0o600});',
      );
      const json = join(directory, "result.json");
      await execute(process.execPath, [
        script,
        "--reference",
        fake,
        "--compact",
        fake,
        "--json",
        json,
        "--dir",
        parent,
        "--lines",
        "2",
        "--repeat",
        "1",
        "--warmup-lines",
        "0",
        "--keep",
      ]);
      const report = JSON.parse(await readFile(json, "utf8")) as Report & { keptDirectory: string };
      expect(report).toMatchObject({ valid: true, generatedDataRemoved: false });
      expect(report.keptDirectory).toMatch(/lessive-memory-dimensions-/);
      expect((await stat(report.keptDirectory)).mode & 0o777).toBe(0o700);
      expect(await readFile(join(report.keptDirectory, ".gitignore"), "utf8")).toBe("*\n");
      for (const name of ["identities.log", "dates.log", "both.log"])
        expect((await stat(join(report.keptDirectory, name))).mode & 0o777).toBe(0o600);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 20000);
});
