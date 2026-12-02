import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("../../scripts/perf/night-compare.ts", import.meta.url));
const execute = promisify(execFile);

describe("orchestration des comparaisons de nuit", () => {
  it("alterne les variantes, sépare échauffement/échelle et ne recompte que la référence", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-matrix-"));
    const bench = join(directory, "fake-bench.mjs");
    const reports = join(directory, "reports");
    try {
      await writeFile(
        bench,
        'import{writeFileSync}from"node:fs";writeFileSync(process.argv[process.argv.indexOf("--json")+1],JSON.stringify({rawRuns:[{status:0}]}));',
      );
      await execute(process.execPath, [
        runner,
        reports,
        "/tmp/reference.js",
        "pref=/tmp/pref.js,norm=/tmp/norm.js",
        bench,
        "exact",
      ]);
      const manifest = JSON.parse(await readFile(join(reports, "manifest.json"), "utf8"));
      expect(manifest.manifest.map((x: { label: string }) => x.label)).toEqual([
        "warmup-reference",
        "warmup-pref",
        "warmup-norm",
        "reference-0",
        "pref-0",
        "norm-0",
        "norm-1",
        "pref-1",
        "reference-1",
        "reference-2",
        "pref-2",
        "norm-2",
        "reference-scale",
        "pref-scale",
        "norm-scale",
      ]);
      for (const job of manifest.manifest) {
        expect(job.status).toBe(0);
        const at = job.arguments.indexOf("--cardinality");
        expect(job.arguments[at + 1]).toBe(
          ["reference-0", "reference-scale"].includes(job.label) ? "exact" : "skip",
        );
        expect(job.arguments[job.arguments.indexOf("--repeat") + 1]).toBe("1");
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 15000);

  it("refuse les noms dupliqués et s'arrête au premier banc échoué", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-matrix-failure-"));
    const bench = join(directory, "failed.mjs");
    const reports = join(directory, "reports");
    try {
      await writeFile(bench, "process.exit(3);");
      await expect(
        execute(process.execPath, [
          runner,
          reports,
          "/tmp/ref.js",
          "reference=/tmp/fake.js",
          bench,
        ]),
      ).rejects.toThrow();
      expect(await readdir(directory)).toEqual(["failed.mjs"]);
      await expect(
        execute(process.execPath, [runner, reports, "/tmp/ref.js", "/tmp/candidate.js", bench]),
      ).rejects.toThrow();
      const manifest = JSON.parse(await readFile(join(reports, "manifest.json"), "utf8"));
      expect(manifest.manifest).toHaveLength(1);
      expect(manifest.manifest[0]).toMatchObject({ label: "warmup-reference", status: 3 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
