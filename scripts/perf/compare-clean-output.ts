/**
 * Parité octet du CLI sur un corpus synthétique, sans journaliser les valeurs ni les sorties.
 *
 * node scripts/perf/compare-clean-output.ts --reference <binaire.js> \
 *   --candidate <binaire.js> --json <nouveau-rapport.json>
 *
 * Chaque binaire doit avoir été construit dans son propre checkout avant la comparaison.
 * Aucun fichier de texte traité ni table de correspondance n'est écrit ; le JSON ne contient
 * que des métadonnées, des compteurs, des empreintes et des indicateurs de parité.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const usage =
  "Usage : node scripts/perf/compare-clean-output.ts --reference <binaire.js> " +
  "--candidate <binaire.js> --json <nouveau-rapport.json>";
const options = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]!;
  const value = process.argv[i + 1];
  if (
    !["--reference", "--candidate", "--json"].includes(key) ||
    !value ||
    value.startsWith("--") ||
    options.has(key)
  ) {
    process.stderr.write(`${usage}\n`);
    process.exit(2);
  }
  options.set(key, resolve(value));
}
if (options.size !== 3) {
  process.stderr.write(`${usage}\n`);
  process.exit(2);
}

const reference = options.get("--reference")!;
const candidate = options.get("--candidate")!;
const json = options.get("--json")!;
const rows = Array.from({ length: 1200 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
  email: `essai${i}@example.org`,
  login: `compte${i}`,
  ip: `2001:db8::${(i + 1).toString(16)}`,
}));
// Reprises après le numéro 999, dont la première IPv6 sous une écriture équivalente.
rows.push(
  { ...rows[0]!, ip: "2001:0db8:0:0:0:0:0:1" },
  rows[999]!,
  rows[1199]!,
  rows[1]!,
  rows[0]!,
);
const input =
  "\ufeff" +
  rows
    .map(
      (row, i) =>
        "😀 épreuve " +
        (i % 2
          ? [row.date, row.email, "user=" + row.login, row.ip]
          : [row.ip, "user=" + row.login, row.email, row.date]
        ).join(" ") +
        "\r\n",
    )
    .join("") +
  "Jean Dupont user=jdupont\nuser=DOMAIN\\alice\nuser=DOMAIN\\bob\nuser=" +
  "a".repeat(64) +
  "1\nuser=" +
  "a".repeat(64) +
  "2\npassword=Tr0ub4dor&3xyz\n";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const results = [];
for (const command of ["wash", "tidy", "clean"] as const) {
  const run = (binary: string) =>
    spawnSync(process.execPath, [binary, command], {
      input,
      maxBuffer: 8 * 1024 * 1024,
      timeout: 30_000,
    });
  const before = run(reference);
  const after = run(candidate);
  const beforeOutput = before.stdout ?? Buffer.alloc(0);
  const afterOutput = after.stdout ?? Buffer.alloc(0);
  const beforeDiagnostics = before.stderr ?? Buffer.alloc(0);
  const afterDiagnostics = after.stderr ?? Buffer.alloc(0);
  const diagnosticsEqual = beforeDiagnostics.equals(afterDiagnostics);
  const equal =
    !before.error &&
    !after.error &&
    before.status === 0 &&
    after.status === 0 &&
    beforeOutput.equals(afterOutput) &&
    diagnosticsEqual;
  results.push({
    command,
    inputBytes: Buffer.byteLength(input),
    lines: input.split("\n").length - 1,
    beforeStatus: before.status,
    afterStatus: after.status,
    beforeSignal: before.signal,
    afterSignal: after.signal,
    beforeLaunchFailed: Boolean(before.error),
    afterLaunchFailed: Boolean(after.error),
    stdoutBytes: afterOutput.length,
    beforeSha256: sha(beforeOutput),
    afterSha256: sha(afterOutput),
    diagnosticsEqual,
    equal,
  });
  if (!equal) process.exitCode = 1;
}
try {
  writeFileSync(
    json,
    JSON.stringify(
      {
        formatVersion: 1,
        node: process.version,
        date: new Date().toISOString(),
        referenceBinary: reference,
        candidateBinary: candidate,
        corpus: "deterministic-1200-v1",
        results,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  process.stdout.write(
    JSON.stringify({ cases: results.length, equal: results.every((r) => r.equal) }) + "\n",
  );
} catch {
  // Ne jamais recopier une exception de sous-processus ou le contenu d'une sortie.
  process.stderr.write(
    "Impossible de créer le rapport JSON ; sa destination doit être nouvelle.\n",
  );
  process.exitCode = 1;
}
