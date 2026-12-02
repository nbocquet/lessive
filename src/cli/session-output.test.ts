import { Readable, Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { run } from "./run.ts";

/** Corpus entièrement synthétique : dates, IPv6, courriels et logins entrelacés. */
function corpus() {
  const rows = Array.from({ length: 1100 }, (_, i) => {
    const n = i + 1;
    return {
      n,
      date: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
      ip: `2001:db8::${n.toString(16)}`,
      email: `essai${n}@example.org`,
      login: `compte${n}`,
    };
  });
  // Répétitions après franchissement de 999 ; l'écriture longue de la première IPv6 est équivalente.
  rows.push({ ...rows[0]!, ip: "2001:0db8:0:0:0:0:0:1" }, rows[999]!, rows[1099]!);
  const render = (command?: string) =>
    "\ufeff" +
    rows
      .map(({ n, date, ip, email, login }) => {
        const padded = String(n).padStart(3, "0");
        const parts = [
          command === "wash" ? "[DATE]" : command === "clean" ? `DATE_${padded}` : date,
          command === "wash" ? "[IP]" : command === "clean" ? `IP_${padded}` : ip,
          command === "clean" ? `EMAIL_${padded}` : command ? "[EMAIL]" : email,
          `user=${command === "clean" ? `LOGIN_${padded}` : command ? "[LOGIN]" : login}`,
        ];
        if (n % 2 === 0) parts.reverse();
        return `😀 épreuve ${parts.join(" ")}\r\n`;
      })
      .join("");
  return { input: render(), expected: render };
}

describe("sorties CLI avec session compacte", () => {
  it.each(["wash", "tidy", "clean"])(
    "%s conserve exactement les octets attendus sur plus de mille clés entrelacées",
    async (command) => {
      const { input, expected } = corpus();
      const chunks: Buffer[] = [];
      const diagnostics: Buffer[] = [];
      const capture = (target: Buffer[]) =>
        new Writable({
          write(chunk, _encoding, callback) {
            target.push(Buffer.from(chunk));
            callback();
          },
        });
      expect(
        await run([command], {
          stdin: Readable.from([Buffer.from(input)]),
          stdout: capture(chunks),
          stderr: capture(diagnostics),
        }),
      ).toBe(0);
      expect(Buffer.concat(chunks).equals(Buffer.from(expected(command)))).toBe(true);
      const diagnostic = Buffer.concat(diagnostics).toString("utf8");
      expect(diagnostic).not.toContain("example.org");
      expect(diagnostic).not.toContain("compte");
      expect(diagnostic.match(/Attention/g)).toHaveLength(1);
    },
    10000,
  );
});
