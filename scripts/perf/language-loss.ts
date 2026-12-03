/**
 * Effet de `--language` sur les détections : rejoue les cas des packs (`tests/cases.json`, textes
 * synthétiques versionnés) avec le filtre de langue du CLI et compte ceux dont les détections changent.
 *
 * node scripts/perf/language-loss.ts
 *
 * Aucun texte n'est imprimé : seuls des compteurs par groupe (cas de la même langue que le filtre,
 * d'une autre langue, ou sans langue) et par type de détection perdu.
 */
import { readdir, readFile } from "node:fs/promises";
import { createAnalyzer } from "../../src/core/analyzer/index.ts";
import { loadRules } from "../../src/cli/packs.ts";
import type { Detection } from "../../src/core/types/index.ts";

interface PackCase {
  text?: unknown;
  language?: unknown;
}

const analyzer = createAnalyzer(await loadRules(true));
let id = 0;
const context = (language?: "fr" | "en") => ({
  nextId: () => `d${++id}`,
  ...(language ? { language } : {}),
});
const same = (a: Detection, b: Detection) =>
  a.entityType === b.entityType && a.start === b.start && a.end === b.end;

const groups = ["même langue", "autre langue", "sans langue"] as const;
const result: Record<string, Record<string, { cas: number; différents: number }>> = {};
const lost: Record<string, Record<string, number>> = { fr: {}, en: {} };
const root = new URL("../../packs/", import.meta.url);
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
  let cases: PackCase[];
  try {
    const file = await readFile(new URL(`${entry.name}/tests/cases.json`, root), "utf8");
    cases = (JSON.parse(file) as { cases?: PackCase[] }).cases ?? [];
  } catch {
    continue;
  }
  for (const item of cases) {
    if (typeof item.text !== "string") continue;
    const all = (await analyzer.analyze(item.text, context())).detections;
    for (const language of ["fr", "en"] as const) {
      const filtered = (await analyzer.analyze(item.text, context(language))).detections;
      const group =
        item.language === language
          ? groups[0]
          : item.language === undefined
            ? groups[2]
            : groups[1];
      const bucket = ((result[language] ??= {})[group] ??= { cas: 0, différents: 0 });
      bucket.cas++;
      const missing = all.filter((d) => !filtered.some((f) => same(d, f)));
      if (missing.length > 0 || filtered.length !== all.length) bucket.différents++;
      if (group === groups[0])
        for (const d of missing)
          lost[language]![d.recognizerId] = (lost[language]![d.recognizerId] ?? 0) + 1;
    }
  }
}
process.stdout.write(`${JSON.stringify({ filtres: result, perdusMêmeLangue: lost }, null, 2)}\n`);
