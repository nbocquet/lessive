/**
 * Campagne sérialisée : même banc, avant/après alternés, agrégats uniquement.
 * node scripts/perf/night-compare.ts dossier reference.js candidat.js|nom=binaire,... [banc.ts] [exact|skip] [label]
 */
import { spawn } from "node:child_process";
import { open, mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const destination = resolve(process.argv[2] ?? "/tmp/lessive-perf-nuit-artifacts/campaign");
const reference = resolve(
  process.argv[3] ?? "/tmp/lessive-perf-nuit-integration/dist-cli/src/cli/main.js",
);
const candidateArgument = process.argv[4] ?? "/tmp/lessive-perf-nuit-b/dist-cli/src/cli/main.js";
const bench = process.argv[5]
  ? resolve(process.argv[5])
  : fileURLToPath(new URL("./bench-cli.ts", import.meta.url));
const counting = process.argv[6] ?? "exact";
const candidateLabel = process.argv[7] ?? "compact";
if (!["exact", "skip"].includes(counting) || !/^[a-z][a-z0-9-]*$/.test(candidateLabel))
  throw new Error("Paramètres de campagne invalides.");
const candidates: [string, string][] = candidateArgument.includes("=")
  ? candidateArgument.split(",").map((spec) => {
      const at = spec.indexOf("=");
      if (at < 1 || at === spec.length - 1) throw new Error("Variante invalide.");
      return [spec.slice(0, at), resolve(spec.slice(at + 1))];
    })
  : [[candidateLabel, resolve(candidateArgument)]];
const variants: [string, string][] = [["reference", reference], ...candidates];
if (
  new Set(variants.map(([label]) => label)).size !== variants.length ||
  variants.some(([label]) => !/^[a-z][a-z0-9-]*$/.test(label))
)
  throw new Error("Noms de variantes invalides ou dupliqués.");
await mkdir(destination, { recursive: true, mode: 0o700 });
const manifest: {
  label: string;
  arguments: string[];
  status: number;
  started: string;
  ended: string;
}[] = [];
async function measure(label: string, binary: string, sizes: string, cardinality = "skip") {
  const args = [
    bench,
    "--scenarios",
    "logs",
    "--sizes",
    sizes,
    "--commands",
    "wash,clean",
    "--repeat",
    "1",
    "--warmup",
    "0",
    "--seed",
    "20261201",
    "--distinct",
    "20000",
    "--ratio",
    "0.5",
    "--variation",
    "both",
    "--binary",
    binary,
    "--cardinality",
    cardinality,
    "--json",
    join(destination, label + ".json"),
  ];
  const stdout = await open(join(destination, label + ".md"), "w");
  const stderr = await open(join(destination, label + ".log"), "w");
  const started = new Date().toISOString();
  process.stdout.write(`${started} ${label}\n`);
  const child = spawn(process.execPath, args, { stdio: ["ignore", stdout.fd, stderr.fd] });
  const status = await new Promise<number>((res, rej) => {
    child.on("error", rej);
    child.on("close", (c) => res(c ?? 1));
  });
  await stdout.close();
  await stderr.close();
  manifest.push({ label, arguments: args, status, started, ended: new Date().toISOString() });
  await writeFile(
    join(destination, "manifest.json"),
    JSON.stringify(
      {
        benchmark: bench,
        cardinalityMode: counting,
        candidateLabels: candidates.map(([label]) => label),
        protocol:
          "Fresh child/startup included. 1 MB warmup excluded. Alternating AB/BA/AB, three independent 10/100 MB passes, one 300 MB scale pass. Cardinality mode is explicit; when exact, a separate child counts reference round 0 and scale only.",
        manifest,
      },
      null,
      2,
    ) + "\n",
  );
  if (status !== 0) throw new Error("Échec du banc ; voir code de sortie agrégé.");
  const report = JSON.parse(await readFile(join(destination, label + ".json"), "utf8"));
  if (report.rawRuns.some((r: { status: number }) => r.status !== 0))
    throw new Error("Échec CLI ; campagne interrompue.");
}
for (const [label, binary] of variants) await measure(`warmup-${label}`, binary, "1");
for (let round = 0; round < 3; round++) {
  const order = round % 2 ? [...variants].reverse() : variants;
  for (const [label, binary] of order)
    await measure(
      `${label}-${round}`,
      binary,
      "10,100",
      round === 0 && label === "reference" ? counting : "skip",
    );
}
for (const [label, binary] of variants)
  await measure(`${label}-scale`, binary, "300", label === "reference" ? counting : "skip");
