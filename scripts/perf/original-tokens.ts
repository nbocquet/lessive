/** Mesure synthétique des repères d'origine, sans NER : node scripts/perf/original-tokens.ts. */
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import {
  findPseudonymsInOriginal,
  findSuspectTokens,
  findTokens,
} from "../../src/core/reidentify/tokens.ts";
import { createSession } from "../../src/core/mapping/session.ts";

function measure(label: string, run: () => number) {
  run();
  const samples = Array.from({ length: 5 }, () => {
    const start = performance.now();
    const count = run();
    return { ms: performance.now() - start, count };
  }).sort((a, b) => a.ms - b.ms);
  process.stdout.write(
    JSON.stringify({ label, medianMs: +samples[2]!.ms.toFixed(2), count: samples[2]!.count }) +
      "\n",
  );
}

const text = "PERSONNE_001 ".repeat(Math.ceil(200_000 / 13)).slice(0, 200_000);
const intervals = Array.from(text.matchAll(/PERSONNE_001/g), (m) => ({
  start: m.index + 12,
  end: m.index + 13,
}));
const session = createSession();
session.resolve("Paul Favre", "PERSON");
const matches = findTokens(text, session);
measure("original/200000 chars/no detections", () => findPseudonymsInOriginal(text).length);
measure(
  "original/200000 chars/15384 detections",
  () => findPseudonymsInOriginal(text, intervals).length,
);
measure(
  "suspect/200000 chars/15384 matches",
  () => findSuspectTokens(text, session, matches).length,
);

// Vrai sous-processus CLI : numéros tous différents, réservations conservées entre lignes.
for (const size of [1000, 10000, 20000]) {
  const input = Array.from({ length: size }, (_, i) => `IP_${i + 1} EMAIL_${i + 1}\n`).join("");
  measure(`CLI clean/${size} lines/${2 * size} numbers`, () => {
    const result = spawnSync(process.execPath, ["dist-cli/src/cli/main.js", "clean"], {
      input,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.status !== 0 || result.stdout !== input)
      throw new Error("Échec CLI ou sortie différente.");
    return size;
  });
}
