/** Sous-processus séparé : aucune table de comptage dans le CLI dont on mesure le RSS. */
import process from "node:process";
import { createHash } from "node:crypto";
import { createAnalyzer } from "../../src/core/analyzer/index.ts";
import { loadRules } from "../../src/cli/packs.ts";
import { CardinalityCounter } from "./cardinality.ts";
import { LogGen, type LogVariation, type Planted } from "./synthetic-logs.ts";

const config = JSON.parse(process.argv[2]!) as {
  seed: number;
  ratio: number;
  distinct: number;
  lines: number;
  variation: LogVariation;
};
const generator = new LogGen(config.seed, config.ratio, config.distinct, false, config.variation);
const analyzer = createAnalyzer(await loadRules(true));
const counter = new CardinalityCounter();
const hash = createHash("sha256");
for (let i = 0; i < config.lines; i++) {
  const planted: Planted[] = [];
  const line = generator.next(planted);
  hash.update(line + "\n");
  counter.addGenerated(planted);
  counter.addDetected(line, (await analyzer.analyze(line, {})).detections);
}
process.stdout.write(
  JSON.stringify({
    processId: process.pid,
    exact: true,
    sampled: false,
    lines: config.lines,
    inputSha256: hash.digest("hex"),
    byType: counter.result(),
  }) + "\n",
);
