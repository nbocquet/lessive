import { beforeAll, describe, it, expect } from "vitest";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const binary = fileURLToPath(new URL("../../dist-cli/src/cli/main.js", import.meta.url));
function execute(args: string[], input: string | Uint8Array = "", timeout = 10000) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [binary, ...args], { cwd: tmpdir(), timeout });
    let stdout = "",
      stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
describe("binaire CLI compilé", () => {
  beforeAll(async () => {
    await promisify(execFile)(process.execPath, [
      fileURLToPath(new URL("../../scripts/build-cli.ts", import.meta.url)),
    ]);
  }, 30000);
  it("fonctionne hors du dépôt et conserve les octets de structure", async () => {
    const result = await execute([], "\ufefftest@example.org\r\n\n192.0.2.1");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("\ufeff[EMAIL]\r\n\n[IP]");
    expect(result.stderr.match(/Attention/g)).toHaveLength(1);
  });
  it("accepte vide, aide et version sans charger le modèle", async () => {
    expect((await execute([])).stdout).toBe("");
    expect(await execute(["--version", "--ner", "/absent"])).toMatchObject({
      code: 0,
      stdout: "0.2.0\n",
      stderr: "",
    });
    expect((await execute(["--help"])).stdout).toContain("--mask-dates");
  });
  it.each([["--inconnue"], ["a", "b"], ["--language", "xx"], ["-o"]])(
    "refuse les arguments %j",
    async (...args) => {
      const result = await execute(args);
      expect(result).toMatchObject({ code: 2, stdout: "" });
      expect(result.stderr).toBe("Échec du traitement (ARGUMENTS).\n");
    },
  );
  it("wash masque tout, dates et IP comprises", async () => {
    const input = "2026-11-19 192.0.2.1 test@example.org\n";
    expect(await execute(["wash"], input)).toMatchObject({
      code: 0,
      stdout: "[DATE] [IP] [EMAIL]\n",
    });
  });
  it("tidy conserve IP et dates, masque le reste", async () => {
    const input = "2026-11-19 192.0.2.1 test@example.org\n";
    expect(await execute(["tidy"], input)).toMatchObject({
      code: 0,
      stdout: "2026-11-19 192.0.2.1 [EMAIL]\n",
    });
  });
  it("clean donne un repère stable par valeur, y compris pour deux écritures d'une IPv6", async () => {
    const input =
      "192.0.2.1 a@example.org\n192.0.2.2 a@example.org\n192.0.2.1 B@example.org\n" +
      "2001:db8::1 2001:0db8:0:0:0:0:0:1 2026-11-19 2026-11-19\n";
    const result = await execute(["clean"], input);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "IP_001 EMAIL_001\nIP_002 EMAIL_001\nIP_001 EMAIL_002\nIP_003 IP_003 DATE_001 DATE_001\n",
    );
  });
  it("clean masque toujours les secrets", async () => {
    const result = await execute(["clean"], "password=Tr0ub4dor&3xyz token=abc\n");
    expect(result.stdout).toContain("[SECRET]");
    expect(result.stdout).not.toMatch(/SECRET_\d/);
  });
  describe.each(["wash", "clean"])("%s : URL de connexion défensives", (profile) => {
    it.each([
      ["login long", `${"zorgubl".repeat(10)}:Qx7zorp9`],
      ["mot de passe long", `zorgubl:${"x".repeat(4097)}`],
      ["mot de passe vide", "zorgubl:"],
      ["slash ambigu", "team/zorgubl:Qx7zorp9"],
    ])("masque %s", async (_name, credential) => {
      const result = await execute([profile], `postgres://${credential}@db.example.org/db\n`);
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("postgres://[SECRET]@db.example.org/db\n");
    });
  });
  it.each(["wash", "clean"])(
    "%s conserve les URL ordinaires et les bornes entre URL",
    async (profile) => {
      const ordinary = "postgres://db.example.org:5432/app";
      const first = "postgres://team/zorgubl:@db.example.org/db";
      const second = "redis://:Qx7https://zorp9@cache.example.org/0";
      for (const separator of [" ", ",", ";", '"', "'", "<", ">", "\t"]) {
        const result = await execute([profile], `${ordinary}\n${first}${separator}${second}\n`);
        expect(result.code).toBe(0);
        expect(result.stdout).toBe(
          `${ordinary}\npostgres://[SECRET]@db.example.org/db${separator}redis://[SECRET]@cache.example.org/0\n`,
        );
      }
    },
  );
  it.each(["wash", "clean"])(
    "%s protège la matrice des URL, y compris les identifiants longs et ambigus",
    async (profile) => {
      const schemes = ["postgres", "mysql", "redis", "amqp", "mongodb+srv", "ftp", "https", "http"];
      const logins = ["zorgubl", "zor.gubl", "Zörgüblé", "", "zorgubl".repeat(10), "team/zorgubl"];
      const passwords = [
        "Qx7#zorp9",
        "Qx7?zorp9",
        "Qx7/zorp9",
        "Qx7:zorp9",
        "Qx7@zorp9",
        "Qx7%40zorp9",
        "Qx7(zorp)9",
        "31337/zorp9",
        "Qx7https://zorp9",
        "",
        "x".repeat(4097),
      ];
      const hosts = ["db.example.org", "203.0.113.7", "[2001:db8::7]", "db.example.org:5432"];
      const cases = schemes.flatMap((scheme) =>
        logins.flatMap((login) =>
          passwords.flatMap((password) =>
            hosts.map((host) => ({
              scheme,
              text: `${scheme}://${login}:${password}@${host}/db`,
            })),
          ),
        ),
      );
      const result = await execute([profile], cases.map((c) => c.text).join("\n") + "\n");
      expect(result.code).toBe(0);
      const lines = result.stdout.trimEnd().split("\n");
      expect(lines).toHaveLength(cases.length);
      cases.forEach(({ scheme }, i) => {
        const line = lines[i]!;
        if (scheme === "http" || scheme === "https") {
          expect(line).toMatch(profile === "wash" ? /^\[URL\]$/ : /^URL_\d+$/);
        } else {
          expect(line.startsWith(`${scheme}://[SECRET]@`)).toBe(true);
          expect(line).not.toMatch(/zorgubl|zor\.gubl|Zörgüblé|Qx7|zorp9|31337|xxxx/u);
        }
      });
    },
    10000,
  );
  it("traite les logins : masqués par wash et tidy, repères stables par clean", async () => {
    const input =
      "192.0.2.1 - jdupont [10/Oct/2026:13:55:36 +0000] x\nsshd: Failed password for invalid user JDUPONT from 192.0.2.2\nuser=ldurand\n";
    expect((await execute(["tidy"], input)).stdout).toBe(
      "192.0.2.1 - [LOGIN] [10/Oct/2026:13:55:36 +0000] x\nsshd: Failed password for invalid user [LOGIN] from 192.0.2.2\nuser=[LOGIN]\n",
    );
    expect((await execute(["clean"], input)).stdout).toBe(
      "IP_001 - LOGIN_001 [DATE_001] x\nsshd: Failed password for invalid user LOGIN_002 from IP_002\nuser=LOGIN_003\n",
    );
  });
  it("refuse --mask-dates avec une sous-commande", async () => {
    expect(await execute(["tidy", "--mask-dates"])).toMatchObject({ code: 2, stdout: "" });
  });
  it("le benchmark préserve le contenu de --dir et isole les fichiers conservés", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-bench-parent-"));
    const bench = fileURLToPath(new URL("../../scripts/perf/bench-cli.ts", import.meta.url));
    try {
      await mkdir(join(dir, "threads"));
      await writeFile(join(dir, "threads", "existant.txt"), "témoin synthétique");
      await writeFile(join(dir, ".gitignore"), "règle existante\n");
      await writeFile(join(dir, "sample.log"), "journal synthétique existant\n");
      const before = (await readdir(dir)).sort();
      const args = [bench, "--quick", "--scenarios", "leak", "--sample-lines", "100", "--dir", dir];
      await promisify(execFile)(process.execPath, args);
      expect((await readdir(dir)).sort()).toEqual(before);
      await promisify(execFile)(process.execPath, [...args, "--keep"]);
      const generated = (await readdir(dir)).filter((name) => !before.includes(name));
      expect(generated).toHaveLength(1);
      expect(generated[0]).toMatch(/^lessive-bench-/);
      expect(await readdir(join(dir, generated[0]!))).toContain("sample.log");
      expect(await readFile(join(dir, "threads", "existant.txt"), "utf8")).toBe(
        "témoin synthétique",
      );
      expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("règle existante\n");
      expect(await readFile(join(dir, "sample.log"), "utf8")).toBe(
        "journal synthétique existant\n",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("remplace entièrement les comptes de domaine et les logins longs", async () => {
    const long = "a".repeat(64);
    const input = `user=DOMAIN\\alice\nuser=DOMAIN\\bob\nuser=${long}1\nuser=${long}2\nuser=DOMAIN\\alice\n`;
    expect(await execute(["wash"], input)).toMatchObject({
      code: 0,
      stdout: "user=[LOGIN]\n".repeat(5),
    });
    expect(await execute(["clean"], input)).toMatchObject({
      code: 0,
      stdout: "user=LOGIN_001\nuser=LOGIN_002\nuser=LOGIN_003\nuser=LOGIN_004\nuser=LOGIN_001\n",
    });
  });
  it("rattache le login contextualisé au nom complet sur la même ligne", async () => {
    expect(await execute(["clean"], "Jean Dupont user=jdupont\n")).toMatchObject({
      code: 0,
      stdout: "PERSONNE_001 user=PERSONNE_001\n",
    });
  });
  it("les dates sont optionnelles", async () => {
    expect((await execute([], "2026-11-19")).stdout).toBe("2026-11-19");
    expect((await execute(["--mask-dates"], "2026-11-19")).stdout).toBe("[DATE]");
  });
  it("protège les valeurs query encodées sans altérer la structure du journal (#30, #31)", async () => {
    const input =
      "😀 GET /c?name=Romain%20Vuilleumier&email=test%40example.org&phone=%2B41+79+412+58+03&ids=12+34+56 HTTP/1.1\r\n";
    const result = await execute([], input);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "😀 GET /c?name=[PERSONNE]&email=[EMAIL]&phone=[TELEPHONE]&ids=12+34+56 HTTP/1.1\r\n",
    );
  });
  it("conserve le local-part des courriels avec + dans les paramètres simples et tableaux", async () => {
    const result = await execute(
      [],
      "/r?email=prenom+alias@example.org&email[]=prenom+alias%40example.org&phone=+41+79+412+58+03\n",
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("/r?email=[EMAIL]&email[]=[EMAIL]&phone=[TELEPHONE]\n");
  });
  it.each(["fr", "en"])(
    "remplace les horodatages entiers seulement avec --mask-dates, en langue %s",
    async (language) => {
      const input =
        "😀 [21/Nov/2026:08:14:02 +0100] HTTP/1.1 200 5123\r\n" +
        "[Sat Nov 21 08:14:02.123456 2026] incident\n" +
        "2026-11-21T08:14:02+01:00 Chrome/131.0\n" +
        "Nov 21 08:14:02 host duration=08:14:02.123456";
      expect(await execute(["--language", language], input)).toMatchObject({
        code: 0,
        stdout: input,
      });
      expect(await execute(["--language", language, "--mask-dates"], input)).toMatchObject({
        code: 0,
        stdout:
          "😀 [[DATE]] HTTP/1.1 200 5123\r\n" +
          "[[DATE]] incident\n" +
          "[DATE] Chrome/131.0\n" +
          "[DATE] host duration=08:14:02.123456",
      });
    },
  );
  it("publie uniquement après succès et conserve le fichier source", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-cli-"));
    try {
      const source = join(dir, "source.txt"),
        target = join(dir, "result.txt");
      await writeFile(source, "test@example.org");
      expect((await execute([source, "-o", target])).code).toBe(0);
      expect(await readFile(target, "utf8")).toBe("[EMAIL]");
      expect(await readFile(source, "utf8")).toBe("test@example.org");
      expect((await execute([source, "-o", source])).code).toBe(1);
      expect((await execute([source, "-o", target])).code).toBe(1);
      const bad = Buffer.concat([Buffer.from("test@example.org\n"), Buffer.from([0xff])]);
      const failed = join(dir, "failed.txt");
      expect((await execute(["-o", failed], bad)).code).toBe(1);
      expect((await readdir(dir)).sort()).toEqual(["result.txt", "source.txt"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("refuse une ligne trop longue et ne révèle pas son contenu", async () => {
    const marker = "DONNEE_SYNTHETIQUE_PRIVEE";
    const result = await execute([], marker + "x".repeat(200001));
    expect(result).toMatchObject({ code: 1, stdout: "" });
    expect(result.stderr).not.toContain(marker);
  });
  it("les échecs de lecture et modèle restent contrôlés", async () => {
    for (const args of [["/absent/SYNTHETIQUE"], ["--ner", "/absent/SYNTHETIQUE"]]) {
      const result = await execute(args);
      expect(result).toMatchObject({ code: 1, stdout: "" });
      expect(result.stderr).not.toContain("SYNTHETIQUE");
      expect(result.stderr).not.toContain(" at ");
    }
  });
  it.skipIf(process.platform === "win32")(
    "refuse un tube nommé sans attendre de producteur et nettoie la sortie",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "lessive-fifo-"));
      try {
        const source = join(dir, "source");
        await promisify(execFile)("mkfifo", [source]);
        const result = await execute([source, "-o", join(dir, "result")], "", 2000);
        expect(result).toMatchObject({ code: 1, stdout: "" });
        expect(result.stderr).toContain("Échec du traitement (LECTURE).");
        expect(await readdir(dir)).toEqual(["source"]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
  it("interrompt SIGINT sans publier et nettoie le temporaire", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lessive-interrupt-"));
    try {
      const child = spawn(process.execPath, [binary, "-o", join(dir, "result")]);
      child.stderr.once("data", () => {
        child.kill("SIGINT");
      });
      const code = await new Promise((resolve) => child.on("close", resolve));
      expect(code).toBe(130);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
