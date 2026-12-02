/** Processus TS isolé ; entrée UTF-8 sur stdin, sortie numérique uniquement. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checksum, EXPECTED_PATTERN, regexIntervals, scannerIntervals } from "./scanner.ts";

const init = performance.now();
const [engine, tsRoot, rawRounds] = process.argv.slice(2);
const rounds = Number(rawRounds);
if ((engine !== "ts-regex" && engine !== "ts-optimized" && engine !== "ts-scanner") || !tsRoot || !Number.isInteger(rounds) || rounds < 1 || rounds > 100) {
  throw new Error("Arguments du worker invalides.");
}
const pack = join(tsRoot, "packs/dates/rules/timestamps.json");
const data = JSON.parse(readFileSync(pack, "utf8")) as {
  rules: { id: string; pattern: string; flags: string }[];
};
const rule = data.rules.find((r) => r.id === "timestamp-iso-utc-fraction");
if (!rule || rule.pattern !== EXPECTED_PATTERN || rule.flags !== "i") {
  throw new Error("Le motif du pack ne correspond pas au sous-ensemble déclaré.");
}
const regex = new RegExp(rule.pattern, rule.flags + "g");
// Rejoue l'étape de filtrage et la création de RegExp du reconnaisseur optimisé, sur la même
// opération d'intervalles uniquement. Les objets Detection et le contexte restent hors périmètre.
let prefilter: RegExp | undefined;
if (engine === "ts-optimized") {
  const { patternPrefilter } = await import(
    pathToFileURL(join(tsRoot, "src/core/recognizers/pattern-prefilter.ts")).href
  ) as { patternPrefilter: (source: string, flags: string) => RegExp | undefined };
  prefilter = patternPrefilter(rule.pattern, rule.flags + "g");
}
const operation = engine === "ts-regex"
  ? (text: string) => regexIntervals(text, regex)
  : engine === "ts-optimized"
    ? (text: string) => prefilter && !prefilter.test(text)
      ? []
      : regexIntervals(text, new RegExp(rule.pattern, rule.flags + "g"))
    : scannerIntervals;
const initializationMs = performance.now() - init;
const read = performance.now();
const text = readFileSync(0, "utf8");
const inputReadDecodeMs = performance.now() - read;
const warmup = performance.now();
let spans = operation(text);
let count = spans.length;
let sum = checksum(spans);
spans = [];
const warmupMs = performance.now() - warmup;
const processingMs: number[] = [];
for (let i = 0; i < rounds; i++) {
  const start = performance.now();
  spans = operation(text);
  count = spans.length;
  sum = checksum(spans);
  spans = [];
  processingMs.push(performance.now() - start);
}
process.stdout.write(
  JSON.stringify({ engine, initializationMs, inputReadDecodeMs, warmupMs, processingMs, count, checksum: sum }) + "\n",
);
