import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

describe("language-loss", () => {
  it("compte les cas des packs par groupe de langue, sans imprimer de texte", async () => {
    const script = fileURLToPath(new URL("../../scripts/perf/language-loss.ts", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [script]);
    const report = JSON.parse(stdout) as {
      filtres: Record<string, Record<string, { cas: number; différents: number }>>;
      perdusMêmeLangue: Record<string, Record<string, number>>;
    };
    for (const language of ["fr", "en"]) {
      const groups = report.filtres[language]!;
      expect(groups["même langue"]!.cas).toBeGreaterThan(100);
      expect(groups["autre langue"]!.cas).toBeGreaterThan(100);
      // Un filtre de langue ne doit presque rien changer sur un texte de sa propre langue…
      expect(groups["même langue"]!.différents / groups["même langue"]!.cas).toBeLessThan(0.02);
      // …et il doit perdre des détections sur l'autre langue, sinon la mesure ne mesure rien.
      expect(groups["autre langue"]!.différents).toBeGreaterThan(0);
    }
    // Seuls des compteurs et des identifiants de règles sortent, jamais un texte de cas.
    expect(stdout).not.toMatch(/Né le|Rendez-vous/);
    for (const rules of Object.values(report.perdusMêmeLangue))
      for (const id of Object.keys(rules)) expect(id).toMatch(/^[a-z-]+\/[a-z0-9-]+$/);
  }, 60000);
});
