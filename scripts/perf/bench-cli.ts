/**
 * Banc de mesure du CLI et du moteur sur données synthétiques.
 *
 *   npm run build:cli
 *   node scripts/perf/bench-cli.ts --quick
 *   node scripts/perf/bench-cli.ts --sizes 10 --json bench.json
 *   node scripts/perf/bench-cli.ts --full            # logs de 10, 100 et 300 Mo (long)
 *
 * Options : voir `--help`. Sans dépendance, sans réseau. Les données (fils de courriels, logs)
 * sont fabriquées à l'exécution avec une graine fixe : noms inventés, adresses `example.org`,
 * plages IP de documentation ou de test, IBAN à clés de contrôle calculées. Aucune chaîne en
 * forme de secret n'est écrite dans ce fichier (AGENTS.md, « Pièges connus »).
 *
 * Confidentialité (R5) : les diagnostics et le rapport ne contiennent que des compteurs, des
 * durées et des tailles, jamais une ligne ni une valeur générée.
 */
import { createHash } from "node:crypto";
import process from "node:process";
import { spawn, execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import {
  access,
  constants,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { once } from "node:events";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENGINE_VERSION,
  PackRegistry,
  createAnalyzer,
  createSession,
  reidentify,
  transform,
  type TransformPlan,
} from "../../src/core/index.ts";
import { bundledPackDirs, loadPackDir } from "../../packs/_tools/load.ts";

import type { TypeCardinality } from "./cardinality.ts";
import {
  rng,
  person,
  ip4,
  ip6,
  FIRST,
  LogGen,
  type Planted,
  type LogVariation,
} from "./synthetic-logs.ts";

// ---------- arguments ----------

const USAGE = `Usage : node scripts/perf/bench-cli.ts [options]

  --quick                 validation rapide (logs de 1 Mo, petits échantillons)
  --full                  logs de 10, 100 et 300 Mo (long : à demander explicitement)
  --sizes 10,100          tailles des logs en Mo décimaux (défaut : 10 ; prime sur --full)
  --scenarios a,b         threads, logs, extras, ou un nom parmi : memory, rules, latency,
                          coldstart, longlines, language, io, leak, consistency
                          (défaut : threads,logs,extras)
  --dir <dossier>         parent du dossier privé de cette exécution (défaut : <tmp>)
  --keep                  conserve les fichiers générés : logs, fils, échantillon (supprimés sinon)
  --json <fichier>        écrit aussi le rapport en JSON
  --seed <n>              graine (défaut : 20261201)
  --ratio <0..1>          proportion de lignes de log contenant des données (défaut : 0.5)
  --distinct <n>          indices possibles des identités/IP (défaut : 20000 ; dates indépendantes)
  --threads <n>           fils de 10 courriels par langue (défaut : 10)
  --sample-lines <n>      lignes de l'échantillon des mesures annexes (défaut : 30000)
  --repeat <n>            répétitions logs, mémoire et petites mesures CLI (défaut : 3 ; fils : un passage par fil)
  --commands a,b         commandes logs/fils : wash,tidy,clean (défaut : les trois)
  --binary <chemin>      binaire CLI compilé à mesurer (défaut : dist-cli local)
  --cardinality <mode>   exact (défaut), skip ; passe séparée hors temps/RSS du CLI
  --warmup <n>           passages CLI exclus avant chaque cas répété (défaut : 0)
  --variation <mode>     both (défaut), dates, identities : dimensions variables des logs
  --ner <dossier>         modèle NER local : ajoute des lignes « +NER » si le dossier est lisible
  --ner-max-mb <n>        taille maximale des logs mesurés avec NER (défaut : 1)
  --help                  cette aide
`;

interface Options {
  commands: ("wash" | "tidy" | "clean")[];
  binary: string;
  cardinality: "exact" | "skip";
  warmup: number;
  variation: LogVariation;
  quick: boolean;
  sizes: number[];
  scenarios: Set<string>;
  dir: string;
  /** Vrai si `--dir` est fourni ; sinon un dossier privé unique est créé par `mkdtemp`. */
  dirGiven: boolean;
  keep: boolean;
  json?: string;
  seed: number;
  ratio: number;
  distinct: number;
  threads: number;
  sampleLines: number;
  repeat: number;
  ner?: string;
  nerMaxMb: number;
}

const EXTRAS = [
  "memory",
  "rules",
  "latency",
  "coldstart",
  "longlines",
  "language",
  "io",
  "leak",
  "consistency",
];

function fail(message: string): never {
  process.stderr.write(`${message}\n${USAGE}`);
  process.exit(2);
}

function parseOptions(argv: string[]): Options {
  const flags = new Set(["--quick", "--full", "--keep", "--help"]);
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (flags.has(arg)) {
      values.set(arg, "1");
    } else if (
      [
        "--commands",
        "--binary",
        "--cardinality",
        "--warmup",
        "--variation",
        "--sizes",
        "--scenarios",
        "--dir",
        "--json",
        "--seed",
        "--ratio",
        "--distinct",
        "--threads",
        "--sample-lines",
        "--repeat",
        "--ner",
        "--ner-max-mb",
      ].includes(arg)
    ) {
      const value = argv[++i];
      if (value === undefined) fail(`Valeur manquante pour ${arg}.`);
      values.set(arg, value);
    } else fail(`Option inconnue : ${arg}.`);
  }
  if (values.has("--help")) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  const quick = values.has("--quick");
  const num = (name: string, fallback: number, min: number, max: number): number => {
    const raw = values.get(name);
    const value = raw === undefined ? fallback : Number(raw);
    if (!Number.isFinite(value) || value < min || value > max) fail(`Valeur invalide : ${name}.`);
    return value;
  };
  let sizes = quick ? [1] : [10];
  if (values.has("--full")) sizes = [10, 100, 300];
  const rawSizes = values.get("--sizes");
  if (rawSizes !== undefined) {
    sizes = rawSizes.split(",").map(Number);
    if (sizes.some((s) => !Number.isFinite(s) || s <= 0 || s > 10_000))
      fail("Tailles invalides (Mo décimaux, de 0 exclu à 10 000).");
  }
  const rawScenarios = (values.get("--scenarios") ?? "threads,logs,extras").split(",");
  const scenarios = new Set<string>();
  for (const name of rawScenarios) {
    if (name === "extras") EXTRAS.forEach((e) => scenarios.add(e));
    else if (name === "threads" || name === "logs" || EXTRAS.includes(name)) scenarios.add(name);
    else fail(`Scénario inconnu : ${name}.`);
  }
  const commands = (values.get("--commands") ?? "wash,tidy,clean").split(",");
  if (!commands.length || commands.some((c) => !["wash", "tidy", "clean"].includes(c)))
    fail("Commandes invalides.");
  const cardinality = values.get("--cardinality") ?? "exact";
  if (cardinality !== "exact" && cardinality !== "skip") fail("Mode de cardinalité invalide.");
  const variation = values.get("--variation") ?? "both";
  if (!["both", "dates", "identities"].includes(variation)) fail("Variation invalide.");
  return {
    commands: commands as Options["commands"],
    binary: values.has("--binary")
      ? resolve(values.get("--binary")!)
      : fileURLToPath(new URL("../../dist-cli/src/cli/main.js", import.meta.url)),
    cardinality,
    warmup: Math.floor(num("--warmup", 0, 0, 20)),
    variation: variation as LogVariation,
    quick,
    sizes,
    scenarios,
    dir: values.has("--dir") ? resolve(values.get("--dir")!) : "",
    dirGiven: values.has("--dir"),
    keep: values.has("--keep"),
    ...(values.has("--json") ? { json: resolve(values.get("--json")!) } : {}),
    seed: num("--seed", 20261201, 0, 2 ** 31),
    ratio: num("--ratio", 0.5, 0, 1),
    distinct: Math.floor(num("--distinct", quick ? 2000 : 20000, 1, 5_000_000)),
    threads: Math.floor(num("--threads", quick ? 2 : 10, 1, 500)),
    sampleLines: Math.floor(num("--sample-lines", quick ? 3000 : 30000, 100, 5_000_000)),
    repeat: Math.floor(num("--repeat", quick ? 1 : 3, 1, 50)),
    ...(values.has("--ner") ? { ner: resolve(values.get("--ner")!) } : {}),
    nerMaxMb: num("--ner-max-mb", 1, 0, 10_000),
  };
}

const startedAt = new Date().toISOString();
const opt = parseOptions(process.argv.slice(2));
const log = (message: string) => process.stderr.write(`${message}\n`);

// ---------- utilitaires ----------

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const fmt = (n: number, digits = 2) =>
  Number.isFinite(n) ? n.toLocaleString("fr-FR", { maximumFractionDigits: digits }) : "—";
const mb = (bytes: number) => bytes / 1_000_000;

interface Section {
  id: string;
  title: string;
  note: string;
  headers: string[];
  rows: (string | number)[][];
}
const report: Section[] = [];
const engineMeasurements: {
  scenario: string;
  label: string;
  unit: "ms" | "us";
  values: number[];
  phase: "measurement" | "warmup";
}[] = [];

function emit(section: Section): void {
  report.push(section);
  const out: string[] = [`\n## ${section.title}\n`, `${section.note}\n`];
  out.push(`| ${section.headers.join(" | ")} |`);
  out.push(`|${section.headers.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`);
  for (const row of section.rows) out.push(`| ${row.join(" | ")} |`);
  process.stdout.write(out.join("\n") + "\n");
}

// ---------- lancement du CLI ----------

const binary = opt.binary;
const gitState = (directory: string) => {
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", directory, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return { sha: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain").length > 0 };
  } catch {
    return { sha: null, dirty: null };
  }
};
const benchmarkGit = gitState(fileURLToPath(new URL("../../", import.meta.url)));
const productGit = gitState(dirname(binary));
const rawRuns: (CliRun & {
  sequence: number;
  caseId: string;
  arguments: string[];
  phase: "measurement" | "warmup";
})[] = [];
const summaries: {
  caseId: string;
  arguments: string[];
  repetitions: number;
  seconds: { median: number; min: number; max: number; mad: number };
  maxRssKiB: { median: number; min: number; max: number };
  statuses: number[];
}[] = [];
let phase: "measurement" | "warmup" = "measurement";
let caseId = "";
const corpora: {
  scenario: string;
  bytes: number;
  lines: number;
  sha256: string;
  seed: number;
  ratio: number;
  distinct: number;
  variation: LogVariation;
}[] = [];
const cardinalities: {
  scenario: string;
  countingSeconds: number;
  engine: ReturnType<typeof gitState>;
  inputSha256: string;
  lines: number;
  exact: true;
  sampled: false;
  byType: Record<string, TypeCardinality>;
}[] = [];

interface CliRun {
  processId: number;
  exitCode: number | null;
  signal: string | null;
  seconds: number;
  maxRssKiB: number;
  status: number;
  outBytes: number;
}

const MARK = "LESSIVE_BENCH_RSS_KIB=";
// Module de mesure passé en ligne (URL data:) : aucun fichier exécutable n'est écrit sur disque,
// donc rien ne peut être substitué dans un dossier partagé entre l'écriture et le lancement.
const rssHookUrl =
  "data:text/javascript," +
  encodeURIComponent(
    `process.on("exit", () => process.stderr.write("${MARK}" + process.resourceUsage().maxRSS + "\\n"));`,
  );

/**
 * Lance le CLI dans un nouveau processus. Pic RSS : un module chargé par `--import` lit
 * `process.resourceUsage().maxRSS` (Kio, normalisé par Node sur macOS et Linux) à la sortie du
 * processus enfant et l'écrit sur stderr, que le parent filtre. Choix portable, sans dépendre de
 * `/usr/bin/time` (`-l` sur macOS, `-v` sur Linux, formats différents).
 */
async function runCli(
  cliArgs: string[],
  io: { stdinFile?: string; output?: string } = {},
): Promise<CliRun> {
  if (io.output) await rm(io.output, { force: true });
  const start = performance.now();
  const child = spawn(
    process.execPath,
    ["--import", rssHookUrl, binary, ...cliArgs, ...(io.output ? ["-o", io.output] : [])],
    { stdio: [io.stdinFile ? "pipe" : "ignore", "ignore", "pipe"] },
  );
  let diagnostics = "";
  child.stderr!.setEncoding("utf8").on("data", (c: string) => (diagnostics += c));
  if (io.stdinFile) {
    const { createReadStream } = await import("node:fs");
    const source = createReadStream(io.stdinFile);
    source.on("error", () => child.stdin!.destroy());
    child.stdin!.on("error", () => undefined);
    source.pipe(child.stdin!);
  }
  const termination = await new Promise<{ exitCode: number | null; signal: string | null }>(
    (res, rej) => {
      child.on("error", () => rej(new Error("Impossible de lancer le binaire compilé.")));
      child.on("close", (code, signal) => res({ exitCode: code, signal }));
    },
  );
  const status = termination.exitCode ?? 1;
  const seconds = (performance.now() - start) / 1000;
  const rss = new RegExp(`${MARK}(\\d+)`, "u").exec(diagnostics);
  let outBytes = 0;
  if (io.output)
    outBytes = await stat(io.output).then(
      (s) => s.size,
      () => 0,
    );
  const run = {
    processId: child.pid!,
    ...termination,
    seconds,
    maxRssKiB: rss ? Number(rss[1]) : NaN,
    status,
    outBytes,
  };
  rawRuns.push({ ...run, caseId, sequence: rawRuns.length + 1, arguments: cliArgs, phase });
  return run;
}

/** Répète une mesure et retient la médiane de la durée (et le pic RSS le plus haut). */
async function runCliMedian(
  cliArgs: string[],
  io: { stdinFile?: string; output?: string } = {},
  n = opt.repeat,
): Promise<CliRun> {
  const runs: CliRun[] = [];
  phase = "warmup";
  for (let i = 0; i < opt.warmup; i++) await runCli(cliArgs, io);
  phase = "measurement";
  for (let i = 0; i < n; i++) runs.push(await runCli(cliArgs, io));
  const seconds = runs.map((r) => r.seconds);
  const rss = runs.map((r) => r.maxRssKiB);
  const mid = median(seconds);
  summaries.push({
    caseId,
    arguments: cliArgs,
    repetitions: n,
    seconds: {
      median: mid,
      min: Math.min(...seconds),
      max: Math.max(...seconds),
      mad: median(seconds.map((s) => Math.abs(s - mid))),
    },
    maxRssKiB: { median: median(rss), min: Math.min(...rss), max: Math.max(...rss) },
    statuses: runs.map((r) => r.status),
  });
  return {
    processId: runs[0]!.processId,
    exitCode: runs.find((r) => r.status !== 0)?.exitCode ?? runs[0]!.exitCode,
    signal: runs.find((r) => r.signal !== null)?.signal ?? null,
    seconds: median(runs.map((r) => r.seconds)),
    maxRssKiB: Math.max(...runs.map((r) => r.maxRssKiB)),
    status: runs.find((r) => r.status !== 0)?.status ?? 0,
    outBytes: runs[0]!.outBytes,
  };
}

// ---------- NER facultatif ----------

let nerDir: string | undefined;
async function checkNer(): Promise<void> {
  if (!opt.ner) return;
  try {
    await access(opt.ner, constants.R_OK | constants.X_OK);
    if (!(await stat(opt.ner)).isDirectory()) throw new Error("not a directory");
    nerDir = opt.ner;
  } catch {
    log("NER ignoré : le dossier fourni par --ner est absent ou illisible.");
  }
}

// ---------- générateur de valeurs synthétiques ----------

function mod97(digits: string): number {
  let r = 0;
  for (const c of digits) r = (r * 10 + Number(c)) % 97;
  return r;
}
const letterDigits = (s: string) =>
  [...s].map((c) => (/[A-Z]/u.test(c) ? String(c.charCodeAt(0) - 55) : c)).join("");
function ibanWith(country: string, bban: string): string {
  const check = 98 - mod97(letterDigits(bban + country) + "00");
  return `${country}${String(check).padStart(2, "0")}${bban}`;
}
const group4 = (s: string) => s.replace(/(.{4})(?=.)/gu, "$1 ");
const digitsOf = (r: () => number, n: number) =>
  Array.from({ length: n }, () => Math.floor(r() * 10)).join("");

function ibanFr(r: () => number): string {
  const bank = digitsOf(r, 5);
  const branch = digitsOf(r, 5);
  const account = digitsOf(r, 11);
  const key = 97 - Number((89n * BigInt(bank) + 15n * BigInt(branch) + 3n * BigInt(account)) % 97n);
  return group4(ibanWith("FR", bank + branch + account + String(key).padStart(2, "0")));
}
function ibanGb(r: () => number): string {
  const letters = Array.from({ length: 4 }, () =>
    String.fromCharCode(65 + Math.floor(r() * 26)),
  ).join("");
  return group4(ibanWith("GB", letters + digitsOf(r, 14)));
}

// ---------- fils de courriels ----------

interface Thread {
  language: "fr" | "en";
  text: string;
  planted: Planted[];
}

const STREETS_FR = [
  "rue des Lilas",
  "avenue du Parc",
  "chemin des Vignes",
  "boulevard Voltaire",
  "impasse du Moulin",
];
const CITIES_FR = [
  ["75011", "Paris"],
  ["69003", "Lyon"],
  ["31000", "Toulouse"],
  ["44000", "Nantes"],
];
const STREETS_EN = ["Oak Lane", "Mill Road", "Harbour Street", "Station Avenue"];
const CITIES_EN = [
  ["M1 4BT", "Manchester"],
  ["LS1 4AP", "Leeds"],
  ["BS1 5TR", "Bristol"],
  ["EH1 1YZ", "Edinburgh"],
];
const MONTHS_FR = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SUBJECTS_FR = [
  "Dossier de facturation",
  "Point sur la migration",
  "Réunion de suivi",
  "Question sur le contrat",
  "Livraison du lot 2",
];
const SUBJECTS_EN = [
  "Invoice follow-up",
  "Migration status",
  "Weekly sync",
  "Contract question",
  "Delivery of batch 2",
];
const BODY_FR = [
  "Merci pour votre retour. Je reviens vers vous après la réunion de demain.",
  "Pouvez-vous confirmer les éléments ci-dessous avant la fin de semaine ?",
  "Le virement a bien été émis, je vous laisse vérifier la réception.",
  "Je transmets le dossier à l'équipe technique pour traitement.",
  "Bien noté, nous planifions l'intervention pour la semaine prochaine.",
];
const BODY_EN = [
  "Thanks for getting back to me. I will follow up after tomorrow's meeting.",
  "Could you please confirm the items below before the end of the week?",
  "The transfer has been issued, please check that it arrived.",
  "I am forwarding the file to the technical team for processing.",
  "Noted, we will schedule the intervention for next week.",
];

function makeThread(index: number, language: "fr" | "en", seed: number): Thread {
  const r = rng(seed + index * 7919 + (language === "fr" ? 0 : 104729));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  const people = Array.from({ length: 4 }, () => person(Math.floor(r() * 4096 * FIRST.length * 3)));
  const profile = people.map((p) => {
    const [zip, city] = language === "fr" ? pick(CITIES_FR) : pick(CITIES_EN);
    const num = 1 + Math.floor(r() * 120);
    const address =
      language === "fr"
        ? `${num} ${pick(STREETS_FR)}, ${zip} ${city}`
        : `${num} ${pick(STREETS_EN)}, ${city} ${zip}`;
    const phone =
      language === "fr"
        ? `+33 1 99 00 ${digitsOf(r, 2)} ${digitsOf(r, 2)}`
        : `+44 7700 900${digitsOf(r, 3)}`;
    const iban = language === "fr" ? ibanFr(r) : ibanGb(r);
    return { p, address, phone, iban };
  });
  const planted: Planted[] = [];
  const seen = new Set<string>();
  const plant = (type: string, value: string) => {
    if (!seen.has(type + value)) {
      seen.add(type + value);
      planted.push({ type, value });
    }
  };
  const subject = pick(language === "fr" ? SUBJECTS_FR : SUBJECTS_EN);
  const mails: string[][] = [];
  let day = 3 + Math.floor(r() * 10);
  const month = Math.floor(r() * 12);
  for (let k = 0; k < 10; k++) {
    const from = profile[k % 4]!;
    const to = profile[(k + 1) % 4]!;
    day += 1;
    const hh = String(8 + Math.floor(r() * 10)).padStart(2, "0");
    const mm = String(Math.floor(r() * 60)).padStart(2, "0");
    const dateHeader =
      language === "fr"
        ? `${day} ${MONTHS_FR[month]} 2026 ${hh}:${mm}`
        : `${DAYS_EN[day % 7]}, ${day} ${MONTHS_EN[month]!.slice(0, 3)} 2026 ${hh}:${mm}:00 +0000`;
    plant("PERSON", from.p.last);
    plant("EMAIL", from.p.email);
    plant("EMAIL", to.p.email);
    plant("LOGIN", from.p.login);
    plant("PHONE", from.phone);
    plant("IBAN", from.iban);
    const lines =
      language === "fr"
        ? [
            `De : ${from.p.first} ${from.p.last} <${from.p.email}>`,
            `À : ${to.p.first} ${to.p.last} <${to.p.email}>`,
            `Objet : ${k ? "RE : " : ""}${subject}`,
            `Date : ${dateHeader}`,
            "",
            `Bonjour ${to.p.first},`,
            pick(BODY_FR),
            `Mon IBAN pour le remboursement : ${from.iban}`,
            "",
            "Cordialement,",
            `${from.p.first} ${from.p.last}`,
            `Tél. : ${from.phone}`,
            `${from.address}`,
            `Identifiant : ${from.p.login} — ${from.p.email}`,
          ]
        : [
            `From: ${from.p.first} ${from.p.last} <${from.p.email}>`,
            `To: ${to.p.first} ${to.p.last} <${to.p.email}>`,
            `Subject: ${k ? "Re: " : ""}${subject}`,
            `Date: ${dateHeader}`,
            "",
            `Hello ${to.p.first},`,
            pick(BODY_EN),
            `My IBAN for the refund: ${from.iban}`,
            "",
            "Best regards,",
            `${from.p.first} ${from.p.last}`,
            `Phone: ${from.phone}`,
            `${from.address}`,
            `Username: ${from.p.login} - ${from.p.email}`,
          ];
    mails.push(lines);
  }
  // Chaque courriel cite les précédents, de plus en plus imbriqués (profondeur 3 au plus).
  const out: string[] = [];
  for (let k = 0; k < 10; k++) {
    out.push(...mails[k]!, "");
    for (let depth = 1; depth <= Math.min(3, k); depth++) {
      const cited = mails[k - depth]!;
      const quoter = profile[(k - depth) % 4]!.p;
      out.push(
        language === "fr"
          ? `${">".repeat(depth)} Le ${day} ${MONTHS_FR[month]} 2026 à 10:00, ${quoter.first} ${quoter.last} a écrit :`
          : `${">".repeat(depth)} On ${day} ${MONTHS_EN[month]} 2026 at 10:00, ${quoter.first} ${quoter.last} wrote:`,
      );
      for (const l of cited) out.push(`${">".repeat(depth)} ${l}`.trimEnd());
    }
    out.push("", "-".repeat(40), "");
  }
  return { language, text: out.join("\n") + "\n", planted };
}

// ---------- générateur de logs ----------

/** Écrit un fichier de logs en flux, jusqu'à la taille voulue (lignes entières). Jamais tout en mémoire. */
async function writeLogs(
  path: string,
  gen: LogGen,
  limit: { bytes?: number; lines?: number },
): Promise<{ bytes: number; lines: number; sha256: string }> {
  const hash = createHash("sha256");
  const out = createWriteStream(path, { mode: 0o600 });
  let bytes = 0;
  let lines = 0;
  let batch: string[] = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!batchBytes) return;
    if (!out.write(batch.join(""))) await once(out, "drain");
    batch = [];
    batchBytes = 0;
  };
  while (
    (limit.bytes === undefined || bytes < limit.bytes) &&
    (limit.lines === undefined || lines < limit.lines)
  ) {
    const line = gen.next() + "\n";
    hash.update(line);
    const size = Buffer.byteLength(line);
    batch.push(line);
    batchBytes += size;
    bytes += size;
    lines++;
    if (batchBytes >= 1 << 20) await flush();
  }
  await flush();
  out.end();
  await once(out, "close");
  return { bytes, lines, sha256: hash.digest("hex") };
}

// ---------- moteur en processus ----------

function loadEngine() {
  const registry = new PackRegistry();
  for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
  registry.setPackEnabled("dates", true);
  return registry;
}

const washPlan: TransformPlan = { mode: "masking", defaultOperator: "categorize" };
const pseudoPlan: TransformPlan = { mode: "pseudonymization", defaultOperator: "pseudonymize" };

async function countLogs(
  scenario: string,
  info: { lines: number; sha256: string },
  seed: number,
  ratio: number,
  distinct: number,
  variation: LogVariation,
) {
  log(`  Comptage exact séparé (${scenario})…`);
  const started = performance.now();
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./count-logs.ts", import.meta.url)),
      JSON.stringify({ seed, ratio, distinct, lines: info.lines, variation }),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (c: string) => {
    output += c;
  });
  child.stderr.resume(); // Aucun diagnostic externe ne doit recopier une valeur.
  const status = await new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (c) => resolve(c ?? 1));
  });
  if (status !== 0) throw new Error("Échec du comptage séparé.");
  const counts = JSON.parse(output) as Omit<(typeof cardinalities)[number], "scenario">;
  if (counts.inputSha256 !== info.sha256)
    throw new Error("Le corpus de comptage diffère du corpus mesuré.");
  cardinalities.push({
    scenario,
    ...counts,
    countingSeconds: (performance.now() - started) / 1000,
    engine: benchmarkGit,
  });
  emit({
    id: `cardinality-${scenario}`,
    title: `Cardinalités exactes — ${scenario}`,
    note: "Passe distincte, hors chronométrage et hors RSS du CLI, sans échantillonnage. Détections retenues après seuil et conflits, comme le CLI. SHA-256 du corpus régénéré identique au fichier mesuré. Les formes de noms ne sont pas des entrées supplémentaires ; la résolution est comptée séparément. Les secrets ne reçoivent pas de repère.",
    headers: [
      "Type",
      "Occurrences générées",
      "Valeurs brutes générées",
      "Formes normalisées générées",
      "Détections",
      "Formes normalisées détectées",
      "Entrées de session",
    ],
    rows: Object.entries(counts.byType).map(([type, c]) => [
      type,
      c.generatedOccurrences,
      c.generatedDistinctRawValues,
      c.generatedDistinctNormalizedForms,
      c.detectedOccurrences,
      c.detectedDistinctNormalizedForms,
      c.sessionEntries,
    ]),
  });
  return counts;
}

// ---------- scénarios ----------

if (opt.dirGiven) {
  await mkdir(opt.dir, { recursive: true });
  // Un dossier partagé ou appartenant à un autre compte pourrait être manipulé pendant la mesure.
  const info = await lstat(opt.dir);
  const uid = process.getuid?.();
  if (
    !info.isDirectory() ||
    (uid !== undefined && info.uid !== uid) ||
    (platform() !== "win32" && (info.mode & 0o022) !== 0)
  ) {
    fail("--dir doit être un vrai dossier, à vous, non modifiable par le groupe ni les autres.");
  }
}
// Même avec --dir, tous les fichiers appartiennent à un sous-dossier privé de cette exécution.
// Le nettoyage ne doit jamais atteindre les fichiers préexistants du dossier parent.
opt.dir = await mkdtemp(join(opt.dirGiven ? opt.dir : tmpdir(), "lessive-bench-"));
if (opt.keep) log(`Fichiers conservés dans ${opt.dir}.`);
await writeFile(join(opt.dir, ".gitignore"), "*\n");
await checkNer();
process.stdout.write(
  `# Banc du CLI Lessive\n\nMoteur ${ENGINE_VERSION}, Node ${process.version}, ${platform()} ${release()}, ` +
    `${cpus()[0]?.model ?? "CPU inconnu"} (${cpus().length} cœurs), ${new Date().toISOString()}, graine ${opt.seed}` +
    `${opt.quick ? ", mode rapide" : ""}${nerDir ? ", NER activé" : ", sans NER"}.\n`,
);
try {
  await access(binary, constants.R_OK);
} catch {
  fail("dist-cli/ est absent : lancez d'abord npm run build:cli.");
}
const created: string[] = [];
const keepers = new Set<string>();

const COMMANDS = opt.commands;

async function sampleFile(): Promise<{ path: string; lines: string[]; planted: Planted[][] }> {
  const gen = new LogGen(opt.seed + 1, opt.ratio, opt.distinct);
  const lines: string[] = [];
  const planted: Planted[][] = [];
  for (let i = 0; i < opt.sampleLines; i++) {
    const p: Planted[] = [];
    lines.push(gen.next(p));
    planted.push(p);
  }
  const path = join(opt.dir, "sample.log");
  await writeFile(path, lines.join("\n") + "\n", { mode: 0o600 });
  created.push(path);
  return { path, lines, planted };
}

// 1. Fils de 10 courriels -------------------------------------------------

if (opt.scenarios.has("threads")) {
  caseId = "threads";
  log(`Fils de courriels : ${opt.threads * 2} fils de 10 courriels…`);
  const threads: Thread[] = [];
  for (let i = 0; i < opt.threads; i++) {
    threads.push(makeThread(i, "fr", opt.seed), makeThread(i, "en", opt.seed));
  }
  const dir = join(opt.dir, "threads");
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (const [i, t] of threads.entries()) {
    const path = join(dir, `fil-${t.language}-${String(i).padStart(3, "0")}.txt`);
    await writeFile(path, t.text, { mode: 0o600 });
    files.push(path);
    created.push(path);
  }
  const totalBytes = threads.reduce((s, t) => s + Buffer.byteLength(t.text), 0);
  const avgLines = threads.reduce((s, t) => s + t.text.split("\n").length - 1, 0) / threads.length;

  // CLI : un fil = un fichier = un processus. La durée inclut donc le démarrage de Node et des packs.
  const cliRows: (string | number)[][] = [];
  const leakByType = new Map<string, { planted: number; leaked: number }>();
  const variants: { label: string; ner: boolean }[] = [{ label: "", ner: false }];
  if (nerDir) variants.push({ label: " +NER", ner: true });
  for (const v of variants) {
    for (const command of COMMANDS) {
      const subset = v.ner ? threads.slice(0, 4) : threads;
      const times: number[] = [];
      const rss: number[] = [];
      let failed = 0;
      for (const [i, t] of subset.entries()) {
        const output = join(dir, `sortie-${command}.txt`);
        const run = await runCli([command, files[i]!, ...(v.ner ? ["--ner", nerDir!] : [])], {
          output,
        });
        if (run.status !== 0) failed++;
        times.push(run.seconds * 1000);
        rss.push(run.maxRssKiB);
        if (command === "wash" && !v.ner && run.status === 0) {
          // Taux de fuite : valeurs fabriquées encore présentes dans la sortie de wash.
          const text = await readFile(output, "utf8");
          for (const p of t.planted) {
            const scope =
              p.type === "PHONE"
                ? t.language === "fr"
                  ? "PHONE_FR_couvert"
                  : "PHONE_GB_hors_perimetre"
                : p.type;
            const e = leakByType.get(scope) ?? { planted: 0, leaked: 0 };
            e.planted++;
            if (text.includes(p.value)) e.leaked++;
            leakByType.set(scope, e);
          }
        }
        await rm(output, { force: true });
      }
      const sorted = [...times].sort((a, b) => a - b);
      cliRows.push([
        `${command}${v.label}`,
        subset.length,
        failed,
        fmt(percentile(sorted, 50), 0),
        fmt(percentile(sorted, 95), 0),
        fmt(times.reduce((a, b) => a + b, 0) / 1000),
        fmt(Math.max(...rss), 0),
      ]);
    }
  }
  emit({
    id: "threads-cli",
    title: "Fils de 10 courriels — CLI",
    note:
      `${threads.length} fils (${opt.threads} fr, ${opt.threads} en), ${fmt(totalBytes / threads.length / 1000, 1)} Ko et ` +
      `${fmt(avgLines, 0)} lignes en moyenne. Chaque ligne : un processus CLI par fil (fichier d'entrée, \`-o\`), ` +
      "donc démarrage de Node et des packs inclus dans chaque durée (voir le démarrage à froid). " +
      "p50 et p95 sont calculés sur les durées par fil, en ms ; « Total » est la somme, en s ; le pic RSS est le plus haut observé.",
    headers: ["Commande", "Fils", "Échecs", "p50 (ms)", "p95 (ms)", "Total (s)", "Pic RSS (Kio)"],
    rows: cliRows,
  });

  // Moteur en processus : sans démarrage, règles seules, fil entier d'un bloc.
  const registry = loadEngine();
  const analyzer = createAnalyzer(registry.activeRules());
  const reps = opt.quick ? 1 : 5;
  const per: { a: number[]; t: number[]; r: number[]; all: number[]; exact: number } = {
    a: [],
    t: [],
    r: [],
    all: [],
    exact: 0,
  };
  const roundTripFail: string[] = [];
  let totalLines = 0;
  let diffLines = 0;
  await analyzer.analyze(threads[0]!.text, {}); // échauffement
  for (const [i, t] of threads.entries()) {
    const a: number[] = [];
    const tr: number[] = [];
    const re: number[] = [];
    const all: number[] = [];
    let exact = false;
    for (let k = 0; k < reps; k++) {
      const t0 = performance.now();
      const res = await analyzer.analyze(t.text, {});
      const t1 = performance.now();
      const session = createSession();
      const pseudo = transform(t.text, res.detections, pseudoPlan, session);
      const t2 = performance.now();
      const back = reidentify(pseudo.text, session);
      const t3 = performance.now();
      a.push(t1 - t0);
      tr.push(t2 - t1);
      re.push(t3 - t2);
      all.push(t3 - t0);
      exact = back.text === t.text;
      if (k === reps - 1) {
        const x = t.text.split("\n");
        const y = back.text.split("\n");
        totalLines += x.length;
        diffLines += x.filter((l, n) => l !== y[n]).length;
      }
    }
    for (const [label, values] of [
      ["analyze", a],
      ["transform", tr],
      ["reidentify", re],
      ["complete", all],
    ] as const)
      engineMeasurements.push({
        scenario: "threads-engine",
        label: `${i}:${label}`,
        unit: "ms",
        values,
        phase: "measurement",
      });
    per.a.push(median(a));
    per.t.push(median(tr));
    per.r.push(median(re));
    per.all.push(median(all));
    if (exact) per.exact++;
    else roundTripFail.push(String(i));
  }
  const row = (label: string, values: number[]) => {
    const s = [...values].sort((x, y) => x - y);
    return [
      label,
      fmt(percentile(s, 50), 1),
      fmt(percentile(s, 95), 1),
      fmt(
        values.reduce((x, y) => x + y, 0),
        0,
      ),
    ];
  };
  emit({
    id: "threads-engine",
    title: "Fils de 10 courriels — moteur en processus",
    note:
      "API de src/core, règles seules (sans NER), un fil entier traité d'un bloc, sans démarrage de processus ni I/O ; " +
      `médiane de ${reps} répétition(s) par fil après échauffement ; p50/p95 sur les fils, durées en ms. ` +
      "« Analyse » = `analyzer.analyze` (tous packs, dates comprises). « Pseudonymisation » = `transform` en mode pseudonymisation " +
      "avec une session neuve. « Réidentification » = `reidentify` du texte pseudonymisé avec cette session (cas le plus chargé : " +
      "chaque repère est présent). « Parcours complet » = les trois enchaînés. " +
      `Aller-retour : ${per.exact}/${threads.length} fils identiques à l'original ; ${fmt((100 * diffLines) / totalLines, 1)} % des lignes ` +
      "diffèrent (ce n'est pas une erreur de mesure : `reidentify` restitue par défaut la forme la plus longue d'une personne, " +
      "donc un prénom seul redevient « prénom nom »).",
    headers: ["Étape", "p50 (ms)", "p95 (ms)", "Somme (ms)"],
    rows: [
      row("Analyse", per.a),
      row("Pseudonymisation", per.t),
      row("Réidentification", per.r),
      row("Parcours complet", per.all),
    ],
  });

  emit({
    id: "threads-leak",
    title: "Fils de 10 courriels — valeurs fabriquées restant dans la sortie de wash",
    note:
      "Sortie CLI `wash` sans NER ; une valeur fuit si sa chaîne exacte figure encore dans la sortie. Les noms de famille " +
      "(`PERSON`) sont attendus en clair sans NER (le CLI l'avertit) ; les autres types dépendent des règles. " +
      "Valeurs comptées une fois par fil. PHONE_FR : pack FR couvert ; PHONE_GB (+44) : hors périmètre des packs FR/CH. Aucun cas CH n’est généré dans ces fils. Recherche de chaîne entière uniquement : ce taux ne prouve pas l’absence de fragments en clair.",
    headers: ["Type", "Valeurs fabriquées", "Restées en clair", "Taux de fuite (%)"],
    rows: [...leakByType.entries()].map(([type, e]) => [
      type,
      e.planted,
      e.leaked,
      fmt((100 * e.leaked) / e.planted, 1),
    ]),
  });
}

// 2. Logs ---------------------------------------------------------------

if (opt.scenarios.has("logs")) {
  caseId = "logs";
  const rows: (string | number)[][] = [];
  const skipped: string[] = [];
  for (const size of opt.sizes) {
    caseId = `logs-${size}`;
    const path = join(opt.dir, `logs-${size}mb.log`);
    log(
      `Logs : génération de ${size} Mo (graine ${opt.seed}, ratio ${opt.ratio}, ${opt.distinct} indices possibles ; dates indépendantes)…`,
    );
    const gen = new LogGen(opt.seed, opt.ratio, opt.distinct, true, opt.variation);
    const info = await writeLogs(path, gen, { bytes: size * 1_000_000 });
    corpora.push({
      scenario: `logs-${size}`,
      ...info,
      seed: opt.seed,
      ratio: opt.ratio,
      distinct: opt.distinct,
      variation: opt.variation,
    });
    created.push(path);
    if (opt.keep) keepers.add(path);
    const variants: { label: string; ner: boolean }[] = [{ label: "", ner: false }];
    if (nerDir) {
      if (size <= opt.nerMaxMb) variants.push({ label: " +NER", ner: true });
      else skipped.push(`${size} Mo`);
    }
    for (const v of variants) {
      for (const command of COMMANDS) {
        log(`  ${command}${v.label} sur ${size} Mo…`);
        const output = join(opt.dir, `logs-sortie-${command}.log`);
        const run = await runCliMedian([command, path, ...(v.ner ? ["--ner", nerDir!] : [])], {
          output,
        });
        await rm(output, { force: true });
        rows.push([
          `${size} Mo`,
          `${command}${v.label}`,
          run.status === 0 ? "ok" : `code ${run.status}`,
          fmt(run.seconds),
          fmt(mb(info.bytes) / run.seconds),
          fmt(info.lines / run.seconds, 0),
          fmt(run.maxRssKiB, 0),
          fmt(mb(run.outBytes), 1),
        ]);
      }
    }
    if (opt.cardinality === "exact")
      await countLogs(`logs-${size}`, info, opt.seed, opt.ratio, opt.distinct, opt.variation);
    log(
      `  indices distincts tirés (tous tirages, y compris valeurs non émises) : ${gen.usedIndices.size}`,
    );
    emit({
      id: `logs-${size}`,
      title: `Logs de ${size} Mo`,
      note:
        `${fmt(info.lines, 0)} lignes, ${fmt(mb(info.bytes), 2)} Mo réels. Graine ${opt.seed} ; ${fmt(opt.ratio * 100, 0)} % de lignes avec ` +
        `données (login, courriel, IPv4/IPv6) ; ${gen.usedIndices.size} indices distincts tirés sur ${opt.distinct} (pas une cardinalité de session). ` +
        `${opt.repeat} répétition(s), ${opt.warmup} échauffement(s) exclus ; variation ${opt.variation}. Cardinalités : ${opt.cardinality}, dans un processus distinct après les mesures. Mesure : un processus CLI, fichier en entrée et \`-o\`, ` +
        "durée du parent (démarrage inclus), pic RSS de l'enfant.",
      headers: [
        "Taille",
        "Commande",
        "Résultat",
        "Durée (s)",
        "Mo/s",
        "Lignes/s",
        "Pic RSS (Kio)",
        "Sortie (Mo)",
      ],
      rows: rows.splice(0),
    });
    if (!opt.keep) await rm(path, { force: true });
  }
  if (opt.ner && !nerDir) {
    // message déjà émis par checkNer
  } else if (skipped.length) {
    log(`NER non mesuré pour ${skipped.join(", ")} (> --ner-max-mb ${opt.nerMaxMb}).`);
  }
}

// 3. Mesures annexes ------------------------------------------------------

const needsSample = ["rules", "latency", "language", "io", "leak"].some((s) =>
  opt.scenarios.has(s),
);
const sample = needsSample ? await sampleFile() : undefined;

if (opt.scenarios.has("coldstart")) {
  caseId = "coldstart";
  log("Démarrage à froid…");
  const empty = join(opt.dir, "vide.txt");
  await writeFile(empty, "");
  created.push(empty);
  const rows: (string | number)[][] = [];
  const n = Math.max(opt.repeat, 3);
  const cases: [string, string[], string?][] = [
    ["--version", ["--version"]],
    ["--help", ["--help"]],
    ["wash, fichier vide", ["wash", empty], join(opt.dir, "vide-sortie.txt")],
    ["clean, fichier vide", ["clean", empty], join(opt.dir, "vide-sortie.txt")],
  ];
  for (const [label, args, output] of cases) {
    const run = await runCliMedian(args, output ? { output } : {}, n);
    rows.push([label, fmt(run.seconds * 1000, 0), fmt(run.maxRssKiB, 0)]);
    if (output) await rm(output, { force: true });
  }
  emit({
    id: "coldstart",
    title: "Démarrage à froid du CLI",
    note: `Médiane de ${n} lancements. Fichier vide : initialisation des packs et de l'analyseur, aucune ligne traitée.`,
    headers: ["Cas", "Durée (ms)", "Pic RSS (Kio)"],
    rows,
  });
}

if (opt.scenarios.has("longlines")) {
  caseId = "longlines";
  log("Lignes longues…");
  const target = 199_900;
  const g = new LogGen(opt.seed + 2, 1, opt.distinct);
  let dense = "";
  while (dense.length < target) dense += g.next() + " ; ";
  dense = dense.slice(0, target);
  const plain = "x".repeat(target);
  const rows: (string | number)[][] = [];
  for (const [label, text, command] of [
    ["dense", dense, "wash"],
    ["dense", dense, "clean"],
    ["remplissage sans entité", plain, "wash"],
  ] as const) {
    const path = join(opt.dir, "longue.txt");
    await writeFile(path, text + "\n", { mode: 0o600 });
    created.push(path);
    const run = await runCliMedian([command, path], { output: join(opt.dir, "longue-sortie.txt") });
    await rm(join(opt.dir, "longue-sortie.txt"), { force: true });
    rows.push([
      `${label}, ${command}`,
      text.length,
      run.status === 0 ? "ok" : `code ${run.status}`,
      fmt(run.seconds),
      fmt(run.maxRssKiB, 0),
    ]);
  }
  emit({
    id: "longlines",
    title: "Lignes longues (une ligne proche de la limite de 200 000 unités UTF-16)",
    note: "Une seule ligne ; « dense » enchaîne des lignes de logs synthétiques en une ligne, « remplissage » n'est que du `x`. Médiane des répétitions.",
    headers: ["Cas", "Unités UTF-16", "Résultat", "Durée (s)", "Pic RSS (Kio)"],
    rows,
  });
}

if (opt.scenarios.has("language") && sample) {
  caseId = "language";
  log("Effet de --language…");
  const rows: (string | number)[][] = [];
  for (const language of ["all", "fr", "en"]) {
    const run = await runCliMedian(["wash", sample.path, "--language", language], {
      output: join(opt.dir, "langue-sortie.log"),
    });
    await rm(join(opt.dir, "langue-sortie.log"), { force: true });
    rows.push([
      language,
      fmt(run.seconds),
      fmt(sample.lines.length / run.seconds, 0),
      fmt(run.outBytes, 0),
    ]);
  }
  emit({
    id: "language",
    title: "Effet de --language (wash)",
    note: `Échantillon synthétique de ${sample.lines.length} lignes (logs en anglais technique : l'effet porte sur les règles filtrées par langue). Médiane des répétitions.`,
    headers: ["--language", "Durée (s)", "Lignes/s", "Sortie (octets)"],
    rows,
  });
}

if (opt.scenarios.has("io") && sample) {
  caseId = "io";
  log("stdin et fichier…");
  const rows: (string | number)[][] = [];
  const cases: [string, string[], { stdinFile?: string; output?: string }][] = [
    ["fichier → -o", ["wash", sample.path], { output: join(opt.dir, "io-sortie.log") }],
    ["fichier → stdout", ["wash", sample.path], {}],
    ["stdin (tube) → stdout", ["wash", "-"], { stdinFile: sample.path }],
  ];
  for (const [label, args, io] of cases) {
    const run = await runCliMedian(args, io);
    if (io.output) await rm(io.output, { force: true });
    rows.push([
      label,
      fmt(run.seconds),
      fmt(mb((await stat(sample.path)).size) / run.seconds),
      fmt(run.maxRssKiB, 0),
    ]);
  }
  emit({
    id: "io",
    title: "Entrée et sortie : stdin ou fichier (wash)",
    note: `Échantillon de ${sample.lines.length} lignes ; stdout est ignorée par le parent (pas de consommateur). Médiane des répétitions.`,
    headers: ["Mode", "Durée (s)", "Mo/s", "Pic RSS (Kio)"],
    rows,
  });
}

if (opt.scenarios.has("memory")) {
  caseId = "memory";
  log("Mémoire de clean : dates et identités isolées…");
  const steps = opt.quick ? [10, 100, 1000] : [100, 1000, 10_000, 100_000];
  const lines = opt.quick ? 4000 : 200_000;
  const rows: (string | number)[][] = [];
  for (const variation of ["identities", "dates", "both"] as const) {
    for (const distinct of steps) {
      caseId = `memory-${variation}-${distinct}`;
      const path = join(opt.dir, "memoire.log");
      const gen = new LogGen(opt.seed + 3, 1, distinct, false, variation);
      const info = await writeLogs(path, gen, { lines });
      corpora.push({
        scenario: `memory-${variation}-${distinct}`,
        ...info,
        seed: opt.seed + 3,
        ratio: 1,
        distinct,
        variation,
      });
      created.push(path);
      const output = join(opt.dir, "memoire-sortie.log");
      const wash = await runCliMedian(["wash", path], { output });
      const clean = await runCliMedian(["clean", path], { output });
      await rm(output, { force: true });
      const counts =
        opt.cardinality === "exact"
          ? await countLogs(
              `memory-${variation}-${distinct}`,
              info,
              opt.seed + 3,
              1,
              distinct,
              variation,
            )
          : undefined;
      await rm(path, { force: true });
      const entries = counts
        ? Object.values(counts.byType).reduce((sum, c) => sum + c.sessionEntries, 0)
        : undefined;
      const delta = clean.maxRssKiB - wash.maxRssKiB;
      rows.push([
        variation,
        distinct,
        entries ?? "non compté",
        fmt(mb(info.bytes), 1),
        fmt(wash.maxRssKiB, 0),
        fmt(clean.maxRssKiB, 0),
        fmt(delta, 0),
        entries && delta > 0 ? fmt((delta * 1024) / entries, 0) : "—",
      ]);
    }
  }
  emit({
    id: "memory",
    title: "Croissance mémoire : dates fixes / identités fixes / les deux variables",
    note: `${lines} lignes par cas ; ${opt.repeat} répétition(s). identities : trois formes de date fixes, identités variables ; dates : identité fixe, dates variables ; both : les deux variables. Le dénominateur inclut DATE et les entrées résolues des noms. Δ RSS / entrée est un ratio descriptif entre deux pics de processus, jamais la taille exacte de la table. Pas de dénominateur lorsque le comptage est désactivé.`,
    headers: [
      "Dimension variable",
      "Indices possibles",
      "Entrées mesurées",
      "Taille (Mo)",
      "wash (Kio)",
      "clean (Kio)",
      "Δ (Kio)",
      "Δ RSS octets / entrée",
    ],
    rows,
  });
}

// Mesures en processus sur l'échantillon.
if ((opt.scenarios.has("rules") || opt.scenarios.has("latency")) && sample) {
  log("Mesures en processus (règles, latence)…");
  const registry = loadEngine();
  const all = createAnalyzer(registry.activeRules());

  if (opt.scenarios.has("latency")) {
    const warm = Math.min(300, Math.floor(sample.lines.length / 10));
    for (let i = 0; i < warm; i++) await all.analyze(sample.lines[i]!, {});
    const withData: number[] = [];
    const without: number[] = [];
    const every: number[] = [];
    for (const [i, line] of sample.lines.entries()) {
      const t0 = performance.now();
      const res = await all.analyze(line, {});
      transform(line, res.detections, washPlan);
      const dt = (performance.now() - t0) * 1000;
      every.push(dt);
      (sample.planted[i]!.some(
        (p) => p.type !== "DATE" && !(p.type === "IP_ADDRESS" && p.value === "0.0.0.0"),
      )
        ? withData
        : without
      ).push(dt);
    }
    for (const [label, values] of [
      ["all", every],
      ["with-identities", withData],
      ["without-identities", without],
    ] as const)
      engineMeasurements.push({
        scenario: "latency",
        label,
        unit: "us",
        values,
        phase: "measurement",
      });
    const stat = (label: string, v: number[]) => {
      const s = [...v].sort((a, b) => a - b);
      return [
        label,
        v.length,
        fmt(percentile(s, 50), 0),
        fmt(percentile(s, 95), 0),
        fmt(percentile(s, 99), 0),
        fmt(s[s.length - 1] ?? NaN, 0),
      ];
    };
    emit({
      id: "latency",
      title: "Latence par ligne (moteur en processus, analyse + masquage)",
      note: "Règles seules, tous packs, sans I/O ni démarrage ; durées en µs par ligne de l'échantillon (après échauffement de quelques centaines de lignes).",
      headers: ["Lignes", "Nombre", "p50 (µs)", "p95 (µs)", "p99 (µs)", "max (µs)"],
      rows: [
        stat("toutes", every),
        stat("avec données", withData),
        stat("sans autre donnée", without),
      ],
    });
  }

  if (opt.scenarios.has("rules")) {
    const timeAll = async (
      analyzer: ReturnType<typeof createAnalyzer>,
      label: string,
      phase: "measurement" | "warmup" = "measurement",
    ) => {
      const best: number[] = [];
      let count = 0;
      for (let k = 0; k < 3; k++) {
        count = 0;
        const t0 = performance.now();
        for (const line of sample.lines)
          count += (await analyzer.analyze(line, {})).detections.length;
        best.push(performance.now() - t0);
      }
      engineMeasurements.push({ scenario: "rules", label, unit: "ms", values: best, phase });
      return { ms: Math.min(...best), count };
    };
    await timeAll(all, "all", "warmup");
    const base = await timeAll(all, "all");
    const rows: (string | number)[][] = [
      [
        "tous les packs",
        fmt(base.ms, 0),
        "—",
        fmt((base.ms * 1000) / sample.lines.length, 1),
        base.count,
      ],
    ];
    for (const dir of bundledPackDirs()) {
      const id = loadPackDir(dir).manifest.id;
      const r = loadEngine();
      r.setPackEnabled(id, false);
      const t = await timeAll(createAnalyzer(r.activeRules()), `without-${id}`);
      rows.push([
        `sans ${id}`,
        fmt(t.ms, 0),
        fmt(base.ms - t.ms, 0),
        fmt((t.ms * 1000) / sample.lines.length, 1),
        t.count,
      ]);
    }
    emit({
      id: "rules",
      title: "Coût par pack (analyse seule, moteur en processus)",
      note:
        `${sample.lines.length} lignes, meilleure de 3 passes. « Sans X » désactive le pack X ; le gain est la différence avec tous les packs ` +
        "(une valeur négative est du bruit de mesure). Le nombre de détections change avec les règles retirées. Granularité : le pack, pas la règle.",
      headers: ["Configuration", "Durée (ms)", "Gain (ms)", "µs/ligne", "Détections"],
      rows,
    });
    // Coût par règle : chaque détecteur est chronométré dans l'analyseur complet, préfiltres et
    // normalisation partagés compris. Le corps de `analyze` des détecteurs est synchrone : la
    // durée de l'appel couvre tout leur travail. Meilleure de trois passes par règle.
    const perRule = new Map<string, number[]>();
    const timed = createAnalyzer(registry.activeRules());
    for (const recognizer of timed.recognizers) {
      const original = recognizer.analyze.bind(recognizer) as (
        ...args: unknown[]
      ) => ReturnType<typeof recognizer.analyze>;
      const totals: number[] = [];
      perRule.set(recognizer.id, totals);
      Object.defineProperty(recognizer, "analyze", {
        value: (...args: unknown[]) => {
          const t0 = performance.now();
          try {
            return original(...args);
          } finally {
            totals[totals.length - 1]! += performance.now() - t0;
          }
        },
      });
    }
    let ruleTotal = 0;
    for (let k = 0; k < 4; k++) {
      for (const totals of perRule.values()) totals.push(0);
      const t0 = performance.now();
      for (const line of sample.lines) await timed.analyze(line, {});
      if (k === 0)
        for (const totals of perRule.values()) totals.pop(); // échauffement
      else
        ruleTotal =
          ruleTotal === 0 ? performance.now() - t0 : Math.min(ruleTotal, performance.now() - t0);
    }
    const ruleRows = [...perRule.entries()]
      .map(([id, totals]) => ({ id, ms: Math.min(...totals) }))
      .sort((a, b) => b.ms - a.ms);
    for (const { id } of ruleRows)
      engineMeasurements.push({
        scenario: "rules-detail",
        label: id,
        unit: "ms",
        values: perRule.get(id)!,
        phase: "measurement",
      });
    const rulesSum = ruleRows.reduce((sum, r) => sum + r.ms, 0);
    emit({
      id: "rules-detail",
      title: "Coût par règle (analyse seule, moteur en processus)",
      note:
        `${sample.lines.length} lignes, meilleure de 3 passes après un échauffement. Temps passé dans chaque détecteur, ` +
        `préfiltre compris, au sein de l'analyseur complet (${fmt(ruleTotal, 0)} ms par passe, dont ${fmt(rulesSum, 0)} ms dans les détecteurs ; ` +
        "le reste couvre contexte, fusion, propagation des noms et chronométrage). Les 25 règles les plus coûteuses ; le JSON les donne toutes.",
      headers: ["Règle", "Durée (ms)", "Part des détecteurs (%)", "µs/ligne"],
      rows: ruleRows
        .slice(0, 25)
        .map(({ id, ms }) => [
          id,
          fmt(ms, 1),
          fmt((100 * ms) / rulesSum, 1),
          fmt((ms * 1000) / sample.lines.length, 2),
        ]),
    });
    const byType = new Map<string, number>();
    for (const line of sample.lines) {
      for (const d of (await all.analyze(line, {})).detections)
        byType.set(d.entityType, (byType.get(d.entityType) ?? 0) + 1);
    }
    emit({
      id: "detections",
      title: "Détections par type (tous les packs)",
      note: "Nombre de détections sur l'échantillon, sans valeur.",
      headers: ["Type", "Détections"],
      rows: [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t, c]) => [t, c]),
    });
  }
}

if (opt.scenarios.has("leak") && sample) {
  caseId = "leak";
  log("Taux de fuite de wash sur l'échantillon…");
  const output = join(opt.dir, "fuite-sortie.log");
  const run = await runCli(["wash", sample.path], { output });
  const out = (await readFile(output, "utf8")).split("\n");
  await rm(output, { force: true });
  const byType = new Map<string, { planted: number; leaked: number }>();
  let aligned = out.length - 1 === sample.lines.length;
  for (const [i, planted] of sample.planted.entries()) {
    const line = out[i] ?? "";
    for (const p of planted) {
      const e = byType.get(p.type) ?? { planted: 0, leaked: 0 };
      e.planted++;
      if (line.includes(p.value)) e.leaked++;
      byType.set(p.type, e);
    }
  }
  if (run.status !== 0) aligned = false;
  emit({
    id: "leak",
    title: "Taux de fuite de wash sur l'échantillon connu",
    note:
      `${sample.lines.length} lignes ; sortie alignée ligne à ligne : ${aligned ? "oui" : "NON (résultat invalide)"}. ` +
      "Une occurrence fuit si la chaîne exacte fabriquée figure encore dans la même ligne de sortie. Ce contrôle ne prouve pas l’absence de fragments ; les régressions CLI vérifient séparément les remplacements complets. Sans NER, les noms restent une limite distincte.",
    headers: ["Type", "Occurrences", "En clair", "Taux de fuite (%)"],
    rows: [...byType.entries()].map(([t, e]) => [
      t,
      e.planted,
      e.leaked,
      fmt((100 * e.leaked) / e.planted, 2),
    ]),
  });
}

if (opt.scenarios.has("consistency")) {
  caseId = "consistency";
  log("Cohérence de clean…");
  // Une valeur par ligne, gabarit connu : le repère se lit entre le préfixe et le suffixe.
  const kinds: { type: string; make: (i: number) => string; prefix: string; suffix: string }[] = [
    {
      type: "LOGIN",
      make: (i) => person(i).login,
      prefix: "request id=7 user=",
      suffix: " status=200",
    },
    {
      type: "EMAIL",
      make: (i) => person(i).email,
      prefix: "mailer delivery to ",
      suffix: " deferred attempt=1",
    },
    { type: "IP", make: ip4, prefix: "client ", suffix: " connected" },
    { type: "IPV6", make: ip6, prefix: "client ", suffix: " connected" },
  ];
  const k = opt.quick ? 40 : 400;
  const reps = 5;
  const r = rng(opt.seed + 5);
  const rows: (string | number)[][] = [];
  for (const kind of kinds) {
    const values = Array.from({ length: k }, (_, i) => kind.make(i * 37 + 11));
    const lines: string[] = [];
    const order: string[] = [];
    for (let rep = 0; rep < reps; rep++) {
      for (const v of [...values].sort(() => r() - 0.5)) {
        lines.push(`${kind.prefix}${v}${kind.suffix}`);
        order.push(v);
      }
    }
    const input = join(opt.dir, "coherence.log");
    const output = join(opt.dir, "coherence-sortie.log");
    await writeFile(input, lines.join("\n") + "\n", { mode: 0o600 });
    created.push(input);
    const run = await runCli(["clean", input], { output });
    const out = run.status === 0 ? (await readFile(output, "utf8")).split("\n") : [];
    await rm(output, { force: true });
    await rm(input, { force: true });
    const tokens = new Map<string, Set<string>>();
    let unreplaced = 0;
    let unparsed = 0;
    for (const [i, v] of order.entries()) {
      const line = out[i] ?? "";
      if (!line.startsWith(kind.prefix) || !line.endsWith(kind.suffix)) {
        unparsed++;
        continue;
      }
      const token = line.slice(kind.prefix.length, line.length - kind.suffix.length);
      if (token === v) unreplaced++;
      (tokens.get(v) ?? tokens.set(v, new Set()).get(v)!).add(token);
    }
    const unstable = [...tokens.values()].filter((s) => s.size > 1).length;
    const distinctTokens = new Set([...tokens.values()].flatMap((s) => [...s])).size;
    rows.push([
      kind.type,
      k,
      reps,
      unstable,
      distinctTokens === tokens.size ? "oui" : "non",
      unreplaced,
      unparsed,
    ]);
  }
  emit({
    id: "consistency",
    title: "Cohérence de clean : une même valeur donne un même repère",
    note:
      "Chaque valeur distincte est répétée dans des lignes mélangées. « Valeurs à repères multiples » doit valoir 0 ; « Repères distincts » " +
      "vaut « oui » si deux valeurs différentes n'ont jamais le même repère ; « Non remplacées » compte les lignes où la valeur reste en clair ; " +
      "« Non analysables » les lignes dont la forme n'est plus celle du gabarit.",
    headers: [
      "Type",
      "Valeurs",
      "Répétitions",
      "Valeurs à repères multiples",
      "Repères distincts",
      "Non remplacées",
      "Non analysables",
    ],
    rows,
  });
}

// ---------- nettoyage et JSON ----------

for (const path of created) if (!keepers.has(path) && !opt.keep) await rm(path, { force: true });
if (!opt.keep) await rm(opt.dir, { recursive: true, force: true });

if (opt.json) {
  await writeFile(
    opt.json,
    JSON.stringify(
      {
        formatVersion: 2,
        units: {
          seconds: "s",
          maxRssKiB: "KiB",
          outBytes: "byte",
          sizesMb: "decimal MB",
          cardinalities: "count",
        },
        benchmark: benchmarkGit,
        product: {
          ...productGit,
          binarySha256: createHash("sha256")
            .update(await readFile(binary))
            .digest("hex"),
        },
        rawRuns,
        engineMeasurements,
        summaries,
        cardinalities,
        corpora,
        engineVersion: ENGINE_VERSION,
        node: process.version,
        platform: platform(),
        release: release(),
        cpu: cpus()[0]?.model,
        cpuCount: cpus().length,
        totalMemoryBytes: totalmem(),
        date: new Date().toISOString(),
        startedAt,
        seed: opt.seed,
        parameters: {
          quick: opt.quick,
          sizesMb: opt.sizes,
          scenarios: [...opt.scenarios],
          ratio: opt.ratio,
          distinct: opt.distinct,
          threadsPerLanguage: opt.threads,
          sampleLines: opt.sampleLines,
          repeat: opt.repeat,
          warmup: opt.warmup,
          commands: opt.commands,
          binary: opt.binary,
          cardinality: opt.cardinality,
          cardinalityScope:
            "Exact logs and memory scenarios only; no cardinality claimed for other scenarios",
          variation: opt.variation,
          cliTiming: "Fresh child process per pass; startup included; warmup passes excluded",
          counting:
            "Separate subprocess after CLI timing and RSS; regenerated corpus SHA-256 checked",
          ner: nerDir ? true : false,
          nerMaxMb: opt.nerMaxMb,
        },
        sections: report,
      },
      null,
      2,
    ) + "\n",
  );
  log(`Rapport JSON écrit dans ${opt.json}.`);
}
