/**
 * Combinatoire des constats #72 et #74 : aucun morceau du login ni du mot de passe d'une URL de
 * connexion ne doit ressortir (masquage « wash » et pseudonymisation « clean »), quels que soient
 * le schéma, la forme du login, le contenu du mot de passe et l'hôte ; même chose pour la casse
 * des clés de mot de passe et des chemins de profil. Données entièrement inventées (R10).
 */
import { describe, expect, it } from "vitest";
import { createAnalyzer, PackRegistry, transform } from "../../src/core/index.ts";
import { profileFor } from "../../src/cli/profiles.ts";
import { createCleanSession } from "../../src/cli/session.ts";
import { bundledPackDirs, loadPackDir } from "../../packs/_tools/load.ts";

const registry = new PackRegistry();
for (const dir of bundledPackDirs()) registry.register(loadPackDir(dir));
const analyzer = createAnalyzer(registry.activeRules());

async function outputs(text: string): Promise<{ wash: string; clean: string }> {
  const { detections } = await analyzer.analyze(text, {});
  const wash = transform(text, detections, profileFor("wash", false), undefined);
  const clean = transform(text, detections, profileFor("clean", false), createCleanSession());
  return { wash: wash.text, clean: clean.text };
}

const SCHEMES = ["postgres", "mysql", "redis", "amqp", "mongodb+srv", "ftp", "https", "http"];
const LOGINS = ["zorgubl", "zor.gubl", "Zörgüblé", ""];
const PASSWORDS = [
  "Qx7#zorp9",
  "Qx7?zorp9",
  "Qx7/zorp9",
  "Qx7:zorp9",
  "Qx7@zorp9",
  "Qx7%40zorp9",
  "Qx7(zorp)9",
  "31337/zorp9",
  "Qx7https://zorp9",
];
const HOSTS = ["db.example.org", "203.0.113.7", "[2001:db8::7]", "db.example.org:5432"];

/** Morceaux du mot de passe qui ne doivent apparaître nulle part dans la sortie. */
function pieces(login: string, password: string): string[] {
  const out = password.split(/[#?/:@%()]|https:\/\/|40/u).filter((p) => p.length >= 4);
  if (login.length >= 4) out.push(login);
  return out;
}

describe("URL de connexion : aucun morceau du login ni du mot de passe ne ressort", () => {
  for (const scheme of SCHEMES) {
    it(`${scheme}://`, async () => {
      const failures: string[] = [];
      for (const login of LOGINS) {
        for (const password of PASSWORDS) {
          // Un « @ » ou un schéma dans le mot de passe d'un login vide reste un mot de passe.
          for (const host of HOSTS) {
            const text = `Connexion ${scheme}://${login}:${password}@${host}/db fin`;
            const { wash, clean } = await outputs(text);
            for (const piece of pieces(login, password)) {
              if (wash.includes(piece)) failures.push(`wash ${text} -> ${wash}`);
              if (clean.includes(piece)) failures.push(`clean ${text} -> ${clean}`);
            }
          }
        }
      }
      expect(failures.slice(0, 5)).toEqual([]);
    });
  }

  it("host:port/chemin avec @ plus loin est masqué (l'ambiguïté se règle vers le masquage)", async () => {
    for (const text of [
      "postgres://app.user:12345/fauxSecret@db.example.org/db",
      "postgres://jean.dupont:12345/ab@db.example.ch/app",
      "mysql://host.example.internal:3306/users/zorgubl@exemple.org",
      "postgres://u:demohttps://v9@db.example.org/db",
    ]) {
      const { wash, clean } = await outputs(text);
      for (const out of [wash, clean]) {
        expect(out, text).not.toMatch(
          /app\.user|jean\.dupont|fauxSecret|zorgubl|12345|demohttps|v9@|3306/u,
        );
      }
    }
  });

  it("deux URL séparées par une virgule ou un point-virgule : chacune masquée, hôtes lisibles", async () => {
    for (const sep of [",", ";"]) {
      const text = `a postgres://u1:Pw1zorp#x@h1.example.org/x${sep}postgres://u2:Pw2zorp?y@h2.example.org/y fin`;
      const { wash } = await outputs(text);
      expect(wash).not.toMatch(/Pw1zorp|Pw2zorp|u1:|u2:/u);
      expect(wash).toContain("h1.example.org");
      expect(wash).toContain("h2.example.org");
    }
  });

  it("s'arrête à l'espace, au guillemet et au chevron", async () => {
    const { wash } = await outputs(
      'cf. "postgres://u:Pw1zorp#x@h.example.org/x" puis <redis://:Pw2zorp9@c.example.org> fin ordinaire',
    );
    expect(wash).not.toMatch(/Pw1zorp|Pw2zorp/u);
    expect(wash).toContain("fin ordinaire");
    expect(wash).toContain("h.example.org");
  });

  it("sans « : » puis « @ » : rien n'est masqué en secret", async () => {
    const { wash } = await outputs(
      "postgres://db.example.org:5432/app et ssh://git@example.org/x.git",
    );
    expect(wash).toContain("postgres://db.example.org:5432/app");
    expect(wash).toContain("ssh://");
  });

  it("durée bornée sur de longues entrées adverses", async () => {
    const inputs = [
      `https://u:${"a@".repeat(10000)}`,
      `postgres://u:${"@".repeat(20000)}`,
      `x://a:${"b://c:".repeat(3000)}`,
      `https://${"u:p@h/".repeat(3000)}`,
      `://a:${"a@b.c".repeat(4000)}`,
      `${"s://u:".repeat(4000)}`,
      `postgres://u:${"a,".repeat(10000)}`,
      `postgres://u:${"x".repeat(30000)}@h`,
      `postgres://u:${"http://a:".repeat(20000)}`,
      `https://u:${"http://a:".repeat(20000)}`,
      `${"a.".repeat(80000)}!://`,
      `postgres://u:${"x".repeat(180000)}@h`,
    ];
    const start = performance.now();
    for (const input of inputs) await analyzer.analyze(input, {});
    expect(performance.now() - start).toBeLessThan(8000);
  });
});

describe("clés de mot de passe pwd : casse et exception de chemin", () => {
  const KEYS = [
    "pwd",
    "Pwd",
    "pWd",
    "pwD",
    "PWd",
    "PWD",
    "DB_PWD",
    "db_pwd",
    "oldpwd",
    "OldPwd",
    "userpwd",
    "MYSQLPWD",
    "MYSQL_PWD",
  ];
  it.each(KEYS)("%s=Faux9!abc est un mot de passe (sauf variables de répertoire)", async (key) => {
    const { wash, clean } = await outputs(`export ${key}=Faux9!abc`);
    expect(wash).not.toContain("Faux9");
    expect(clean).not.toContain("Faux9");
  });
  it.each(KEYS)("%s: /Alpha9/Beta7 est un mot de passe en forme deux-points", async (key) => {
    const { wash } = await outputs(`${key}: /Alpha9/Beta7`);
    expect(wash).not.toContain("Alpha9");
  });
  it("PWD= et OLDPWD= en capitales avec un chemin ne sont pas des mots de passe", async () => {
    for (const key of ["PWD", "OLDPWD"]) {
      const { wash } = await outputs(`${key}=/srv/alpha9/beta7`);
      expect(wash).toBe(`${key}=/srv/alpha9/beta7`);
    }
  });
  it.each(["DB_PWD=/Alpha9/Beta7", 'PWD="/Alpha9/Beta7"', "MYSQL_PWD=/Alpha9/Beta7"])(
    "%s : l'exception de chemin ne vaut que pour PWD= et OLDPWD= nus",
    async (text) => {
      const { wash } = await outputs(text);
      expect(wash).not.toContain("Alpha9");
    },
  );
  it.each(["DB_PWD= Faux9!abc", "PWD= Faux9!abc", 'DB_PWD= "Faux9!abc"'])(
    "%s : espace après le signe égal",
    async (text) => {
      const { wash } = await outputs(text);
      expect(wash).not.toContain("Faux9");
    },
  );
  it.each(["pwd=Faux9!192.0.2.10", "DB_PWD=Zorp9!079-555-12-34"])(
    "%s : un IP, un téléphone ou une carte dans la valeur ne laisse rien en clair",
    async (text) => {
      const { wash, clean } = await outputs(text);
      for (const out of [wash, clean]) expect(out).not.toMatch(/Faux9|Zorp9|192\.0\.2|079/u);
    },
  );
  it("OLDPWD=valeur non chemin reste un mot de passe", async () => {
    const { wash } = await outputs("OLDPWD=Faux9!abc");
    expect(wash).not.toContain("Faux9");
  });
});

describe("chemins de profil : casse et comptes Unicode", () => {
  const CASES: Array<[string, string]> = [
    ["C:\\USERS\\fiction\\Documents", "fiction"],
    ["c:\\users\\fiction\\Documents", "fiction"],
    ["C:/Users/fiction/Documents", "fiction"],
    ["D:\\Users\\Élodie\\bureau", "Élodie"],
    ["/Users/Zoë/Library", "Zoë"],
    ["/USERS/fiction/x", "fiction"],
    ["/home/fiction/x", "fiction"],
    ["/HOME/fiction/x", "fiction"],
  ];
  it.each(CASES)("%s", async (path, account) => {
    const { wash, clean } = await outputs(`ouvrir ${path} ensuite`);
    expect(wash).not.toContain(account);
    expect(clean).not.toContain(account);
  });
  it.each([
    "/Users/Shared/data",
    "/USERS/SHARED/data",
    "C:\\Users\\Public\\Documents",
    "C:\\USERS\\DEFAULT\\x",
    "C:\\Users\\All Users\\x",
  ])("profil partagé %s reste lisible", async (path) => {
    const { wash } = await outputs(`ouvrir ${path} ensuite`);
    expect(wash).toContain(path);
  });
});
