/**
 * Agrège les rapports JSON v2 du banc sans relancer de mesure.
 *
 * node scripts/perf/summarize-night.ts --input /tmp/campagne --json /tmp/synthese.json
 * node scripts/perf/summarize-night.ts --input /tmp/campagne --variant reference=/tmp/ref/dist-cli/src/cli/main.js
 *
 * --exclude compact-0 conserve ce témoin dans une phase séparée. Les labels scale-*
 * ou *-scale sont séparés des répétitions décisives. Plusieurs --input sont acceptés.
 *
 * Seuls les temps/RSS bruts CLI sont agrégés ; aucune médiane de médianes. Les fichiers
 * warmup-* et les phases warmup restent séparés. Les mesures moteur en processus ne sont
 * pas agrégées ici. Aucun argument CLI, texte traité ou clé de session n'est recopié.
 */
import process from "node:process";
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

interface RawRun {
  caseId: string;
  arguments: string[];
  phase: "measurement" | "warmup";
  seconds: number;
  maxRssKiB: number;
  outBytes: number;
  status: number;
}
interface Corpus {
  scenario: string;
  sha256: string;
  bytes: number;
  lines: number;
  seed: number;
  ratio: number;
  distinct: number;
  variation: string;
}
interface Report {
  formatVersion: number;
  rawRuns: RawRun[];
  corpora: Corpus[];
  benchmark: { sha: string | null; dirty: boolean | null };
  product: { sha: string | null; dirty: boolean | null; binarySha256: string };
  node: string;
  cpu: string;
  platform?: string;
  release?: string;
  cpuCount?: number;
  totalMemoryBytes?: number;
  parameters: { binary: string; variation?: string; ratio?: number; distinct?: number };
  seed: number;
}
interface Source {
  label: string;
  variant: string;
  externalWarmup: boolean;
  externalScale: boolean;
  excluded: boolean;
  report: Report;
  reportSha256: string;
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const keyOf = (value: unknown) => JSON.stringify(value);

export function statistics(values: readonly number[]) {
  if (!values.length) throw new Error("Une statistique exige au moins une mesure.");
  const sorted = [...values].sort((a, b) => a - b);
  const medianOf = (s: number[]) => {
    const middle = Math.floor(s.length / 2);
    return s.length % 2 ? s[middle]! : (s[middle - 1]! + s[middle]!) / 2;
  };
  const median = medianOf(sorted);
  const deviations = values.map((value) => Math.abs(value - median)).sort((a, b) => a - b);
  return {
    n: values.length,
    median,
    mad: medianOf(deviations),
    min: sorted[0]!,
    max: sorted.at(-1)!,
  };
}

/** Convention des manifestes de la campagne ; une variante explicite est prioritaire. */
export function variantLabel(label: string): { variant: string; warmup: boolean; scale: boolean } {
  const warmup = label.startsWith("warmup-");
  const variant = label
    .replace(/^warmup-/, "")
    .replace(/^scale-/, "")
    .replace(/-scale$/, "")
    .replace(/-\d+$/, "");
  return { variant, warmup, scale: label.startsWith("scale-") || label.endsWith("-scale") };
}

export function summarize(sources: readonly Source[]) {
  type Group = {
    variant: string;
    caseId: string;
    command: string;
    phase: "measurement" | "warmup" | "scale" | "excluded";
    parameters: unknown;
    optionSha256: string;
    corpusSha256: string | null;
    environment: {
      node: string;
      cpu: string;
      platform?: string;
      release?: string;
      cpuCount?: number;
      totalMemoryBytes?: number;
    };
    runs: RawRun[];
    sources: Set<string>;
    productShas: Set<string | null>;
    benchmarkShas: Set<string | null>;
    dirtyProduct: boolean;
    dirtyBenchmark: boolean;
  };
  const groups = new Map<string, Group>();
  const corpora = new Map<
    string,
    { scenario: string; parameters: unknown; hashes: Set<string>; variants: Set<string> }
  >();
  const warnings = new Set<string>();
  for (const source of sources) {
    const { report } = source;
    if (report.formatVersion !== 2) throw new Error("Format de rapport non pris en charge.");
    const seen = new Set<string>();
    for (const run of report.rawRuns) {
      if (!["wash", "clean", "tidy", "--help", "--version"].includes(run.arguments[0]!))
        throw new Error("Commande CLI inconnue dans un rapport.");
      if (
        !Number.isFinite(run.seconds) ||
        !Number.isFinite(run.maxRssKiB) ||
        !Number.isFinite(run.outBytes)
      )
        throw new Error("Mesure numérique absente ou invalide.");
      if (run.phase !== "measurement" && run.phase !== "warmup")
        throw new Error("Phase de mesure inconnue.");
      const corpus = report.corpora.find((item) => item.scenario === run.caseId);
      const parameters = corpus
        ? {
            seed: corpus.seed,
            ratio: corpus.ratio,
            distinct: corpus.distinct,
            variation: corpus.variation,
          }
        : {
            seed: report.seed,
            variation: report.parameters.variation,
            ratio: report.parameters.ratio,
            distinct: report.parameters.distinct,
          };
      const corpusKey = keyOf({ scenario: run.caseId, parameters });
      if (corpus) {
        if (!/^[a-f0-9]{64}$/.test(corpus.sha256)) throw new Error("Empreinte de corpus invalide.");
        if (!seen.has(corpusKey)) {
          const check = corpora.get(corpusKey) ?? {
            scenario: run.caseId,
            parameters,
            hashes: new Set<string>(),
            variants: new Set<string>(),
          };
          check.hashes.add(corpus.sha256);
          check.variants.add(source.variant);
          corpora.set(corpusKey, check);
          seen.add(corpusKey);
        }
      } else
        warnings.add(
          `Empreinte de corpus absente pour ${run.caseId} ; identité des données non vérifiée.`,
        );
      const phase = source.excluded
        ? "excluded"
        : source.externalWarmup || run.phase === "warmup"
          ? "warmup"
          : source.externalScale
            ? "scale"
            : "measurement";
      // L'entrée est toujours le deuxième argument pour wash/clean/tidy. Son dossier privé
      // change à chaque passage ; il ne fait pas partie de l'opération à comparer.
      const optionSha256 = digest(keyOf(run.arguments.slice(2)));
      const environment = {
        node: report.node,
        cpu: report.cpu,
        platform: report.platform,
        release: report.release,
        cpuCount: report.cpuCount,
        totalMemoryBytes: report.totalMemoryBytes,
      };
      const key = keyOf({
        variant: source.variant,
        caseId: run.caseId,
        command: run.arguments[0],
        phase,
        optionSha256,
        parameters,
        environment,
        corpusVerified: corpus !== undefined,
      });
      const group: Group = groups.get(key) ?? {
        variant: source.variant,
        caseId: run.caseId,
        command: run.arguments[0]!,
        phase,
        parameters,
        optionSha256,
        corpusSha256: corpus?.sha256 ?? null,
        environment,
        runs: [],
        sources: new Set<string>(),
        productShas: new Set<string | null>(),
        benchmarkShas: new Set<string | null>(),
        dirtyProduct: false,
        dirtyBenchmark: false,
      };
      const target = group;
      target.runs.push(run);
      target.sources.add(source.label);
      target.productShas.add(report.product.sha);
      target.benchmarkShas.add(report.benchmark.sha);
      target.dirtyProduct ||= report.product.dirty !== false;
      target.dirtyBenchmark ||= report.benchmark.dirty !== false;
      groups.set(key, target);
    }
  }
  const corpusChecks = [...corpora.values()].map((item) => ({
    scenario: item.scenario,
    parameters: item.parameters,
    sha256: [...item.hashes].sort(),
    variants: [...item.variants].sort(),
    identical: item.hashes.size === 1,
    comparedAcrossVariants: item.variants.size > 1,
  }));
  const results = [...groups.values()]
    .map((group) => ({
      variant: group.variant,
      caseId: group.caseId,
      command: group.command,
      phase: group.phase,
      environment: group.environment,
      parameters: group.parameters,
      optionSha256: group.optionSha256,
      corpusSha256: group.corpusSha256,
      n: group.runs.length,
      successful: group.runs.filter((run) => run.status === 0).length,
      failed: group.runs.filter((run) => run.status !== 0).length,
      statuses: group.runs.map((run) => run.status),
      seconds: statistics(group.runs.map((run) => run.seconds)),
      maxRssKiB: statistics(group.runs.map((run) => run.maxRssKiB)),
      outBytes: statistics(group.runs.map((run) => run.outBytes)),
      sources: [...group.sources].sort(),
      productShas: [...group.productShas].sort(),
      benchmarkShas: [...group.benchmarkShas].sort(),
      dirtyProduct: group.dirtyProduct,
      dirtyBenchmark: group.dirtyBenchmark,
    }))
    .sort((a, b) =>
      keyOf([a.phase, a.caseId, a.command, a.variant]).localeCompare(
        keyOf([b.phase, b.caseId, b.command, b.variant]),
      ),
    );
  return {
    formatVersion: 1,
    scope:
      "CLI raw runs only; startup included; warmup, scale and excluded labels separate; failed runs retained and counted; no product gain inferred",
    units: { seconds: "s", maxRssKiB: "KiB", outBytes: "byte", n: "count" },
    allCorporaVerified: results.every((group) => group.corpusSha256 !== null),
    valid:
      corpusChecks.every((item) => item.identical) && results.every((group) => group.failed === 0),
    reports: sources.map((source) => ({
      label: source.label,
      variant: source.variant,
      sha256: source.reportSha256,
      externalWarmup: source.externalWarmup,
      externalScale: source.externalScale,
      excluded: source.excluded,
    })),
    corpusChecks,
    warnings: [...warnings],
    results,
  };
}

async function main() {
  const inputs: string[] = [];
  const overrides = new Map<string, string>();
  const exclusions = new Set<string>();
  let output: string | undefined;
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    const value = process.argv[++i];
    if (!value) throw new Error("Valeur d'option manquante.");
    if (arg === "--input") inputs.push(resolve(value));
    else if (arg === "--json") output = resolve(value);
    else if (arg === "--exclude") exclusions.add(value);
    else if (arg === "--variant") {
      const at = value.indexOf("=");
      if (at < 1) throw new Error("--variant attend nom=chemin-du-binaire.");
      const binary = value.slice(at + 1);
      overrides.set(await realpath(binary).catch(() => resolve(binary)), value.slice(0, at));
    } else throw new Error("Option inconnue.");
  }
  if (!inputs.length) throw new Error("Indiquer au moins un --input dossier-de-campagne.");
  const sources: Source[] = [];
  const seenPaths = new Set<string>();
  const seenHashes = new Set<string>();
  for (const directory of inputs) {
    let manifest: { manifest?: { label: string; arguments: string[] }[] } = {};
    try {
      manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw new Error("Manifeste illisible.", { cause: error });
    }
    for (const filename of (await readdir(directory))
      .filter((name) => name.endsWith(".json"))
      .sort()) {
      const path = await realpath(join(directory, filename));
      if (seenPaths.has(path) || filename === "manifest.json") continue;
      const text = await readFile(path, "utf8");
      let report: Report;
      try {
        report = JSON.parse(text) as Report;
      } catch {
        throw new Error("Rapport JSON illisible.");
      }
      if (!Array.isArray(report.rawRuns)) continue;
      if (output && path === (await realpath(output).catch(() => resolve(output!))))
        throw new Error("La sortie ne doit pas remplacer un rapport source.");
      const reportSha256 = digest(text);
      if (seenHashes.has(reportSha256)) throw new Error("Rapport dupliqué : effectifs ambigus.");
      seenHashes.add(reportSha256);
      const entry = manifest.manifest?.find((item) => {
        const at = item.arguments.lastIndexOf("--json");
        return at >= 0 && basename(item.arguments[at + 1]!) === filename;
      });
      const label = entry?.label ?? filename.replace(/\.json$/, "");
      const inferred = variantLabel(label);
      const binary = await realpath(report.parameters.binary).catch(() =>
        resolve(report.parameters.binary),
      );
      sources.push({
        label,
        variant: overrides.get(binary) ?? inferred.variant,
        externalWarmup: inferred.warmup,
        externalScale: inferred.scale,
        excluded: exclusions.has(label),
        report,
        reportSha256,
      });
      seenPaths.add(path);
    }
  }
  if (!sources.length) throw new Error("Aucun rapport v2 trouvé.");
  for (const label of exclusions)
    if (!sources.some((source) => source.label === label))
      throw new Error("Un label à exclure est introuvable.");
  const result = summarize(sources);
  const json = JSON.stringify(result, null, 2) + "\n";
  if (output) await writeFile(output, json, { mode: 0o600 });
  else process.stdout.write(json);
  if (!result.valid) process.exitCode = 1;
}

if (import.meta.main)
  main().catch(() => {
    process.stderr.write(
      "Échec de la synthèse : vérifier options, rapports et empreintes de corpus.\n",
    );
    process.exitCode = 1;
  });
