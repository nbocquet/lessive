import { Readable, Writable } from "node:stream";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AnalysisContext, Detection, NerEngine } from "../core/types/index.ts";
import * as outputs from "./output.ts";
import { run } from "./run.ts";
import { recognizeSegments } from "../ner/postprocess.ts";

/** Activation livrée de la règle `lang-fr-en/noms-majuscules` (vrai si `enabled` est absent). */
const capitalizedEnabledByDefault =
  (
    JSON.parse(
      readFileSync(
        new URL("../../packs/lang-fr-en/rules/noms-majuscules.json", import.meta.url),
        "utf8",
      ),
    ) as { rules: Array<{ enabled?: boolean }> }
  ).rules[0]?.enabled !== false;

function capture() {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  return { stream, text: () => Buffer.concat(chunks).toString("utf8") };
}

/**
 * Consommateur asynchrone, comme un tube : les octets ne sont livrés qu'au tour de boucle suivant,
 * et perdus si le flux est détruit entre-temps (le descripteur est alors fermé).
 */
function asyncCapture() {
  const chunks: Buffer[] = [];
  const stream: Writable = new Writable({
    write(chunk, _encoding, callback) {
      setImmediate(() => {
        if (!stream.destroyed) chunks.push(Buffer.from(chunk));
        callback();
      });
    },
  });
  return { stream, text: () => Buffer.concat(chunks).toString("utf8") };
}

function fakeNer(recognize: NerEngine["recognize"] = async () => []) {
  return {
    load: vi.fn(async () => undefined),
    recognize: vi.fn(recognize),
    dispose: vi.fn(async () => undefined),
  } satisfies NerEngine;
}

function person(text: string, context: AnalysisContext): Detection[] {
  return [
    {
      id: context.nextId(),
      start: 0,
      end: text.length,
      entityType: "PERSON",
      score: 1,
      recognizerId: "test/ner",
      packId: "test",
      source: "ner",
      explanation: [],
    },
  ];
}

describe("clean : repères déjà présents dans l'entrée (constat 2)", () => {
  async function clean(command: string[], input: string) {
    const stdout = capture();
    const stderr = capture();
    const code = await run(command, {
      stdin: Readable.from([Buffer.from(input)]),
      stdout: stdout.stream,
      stderr: stderr.stream,
    });
    return { code, stdout: stdout.text(), stderr: stderr.text() };
  }

  it("n'attribue pas le numéro d'un repère de l'entrée et avertit sans citer de valeur", async () => {
    const result = await clean(["clean"], "voir IP_001 et IP 2\n192.0.2.7 ok\nfin IP_004\n");
    expect(result.code).toBe(0);
    // Ligne par ligne : un repère vu plus loin (IP_004) ne peut pas être réservé à l'avance.
    expect(result.stdout).toBe("voir IP_001 et IP 2\nIP_003 ok\nfin IP_004\n");
    expect(result.stderr).toContain("2 lignes contiennent déjà des repères de la forme IP_001");
    expect(result.stderr).toContain("(lignes 1, 3)");
    expect(result.stderr).not.toContain("192.0.2.7");
  });

  it("un repère déjà attribué plus haut garde sa valeur, avec un avertissement distinct", async () => {
    const result = await clean(["clean"], "192.0.2.7 ok\nIP_001 revient, IP_005 aussi\n");
    expect(result.stdout).toBe("IP_001 ok\nIP_001 revient, IP_005 aussi\n");
    expect(result.stderr).toContain(
      "une ligne contient déjà des repères de la forme IP_001 (ligne 2) déjà attribués plus haut",
    );
    expect(result.stderr).toContain("dont le numéro n'était pas attribué");
    expect(result.stderr).not.toContain("192.0.2.7");
  });

  it("n'avertit pas sans repère dans l'entrée, ni hors de clean", async () => {
    expect((await clean(["clean"], "192.0.2.7 ok\n")).stderr).not.toContain("repères");
    const washed = await clean(["wash"], "voir IP_001 et 192.0.2.7\n");
    expect(washed.stdout).toBe("voir IP_001 et [IP]\n");
    expect(washed.stderr).not.toContain("repères");
  });

  it("cite au plus cinq lignes", async () => {
    const input = Array.from({ length: 7 }, (_, i) => `IP_00${i + 1}`).join("\n");
    const { stderr } = await clean(["clean"], input);
    expect(stderr).toContain("7 lignes contiennent déjà des repères");
    expect(stderr).toContain("(lignes 1, 2, 3, 4, 5…)");
  });
});

describe("run avec moteur injecté", () => {
  it("conserve le succès si SIGINT arrive juste après la publication du fichier", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-cli-published-"));
    const controller = new AbortController();
    const create = outputs.createFileOutput;
    const spy = vi.spyOn(outputs, "createFileOutput").mockImplementation(async (target) => {
      const output = await create(target);
      return {
        ...output,
        async commit() {
          await output.commit();
          controller.abort();
        },
      };
    });
    const stdout = capture();
    const stderr = capture();
    try {
      expect(
        await run(["-o", join(directory, "resultat.txt")], {
          stdin: Readable.from([Buffer.from("essai@example.org")]),
          stdout: stdout.stream,
          stderr: stderr.stream,
          signal: controller.signal,
        }),
      ).toBe(0);
      expect(await readdir(directory)).toEqual(["resultat.txt"]);
      expect(stderr.text()).not.toContain("interrompu");
    } finally {
      spy.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("charge une seule fois, masque chaque ligne puis libère le moteur", async () => {
    const engine = fakeNer(async (text, context) => person(text, context));
    const loadNer = vi.fn(async () => engine);
    const stdout = capture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("Zorvane\r\nKelvane")]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      loadNer,
    });
    expect(code).toBe(0);
    expect(stdout.text()).toBe("[PERSONNE]\r\n[PERSONNE]");
    expect(stderr.text()).toBe("");
    expect(loadNer).toHaveBeenCalledExactlyOnceWith("modele-local");
    expect(engine.recognize).toHaveBeenCalledTimes(2);
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it("noms par les majuscules : selon leur activation sans --ner, jamais avec un NER (#37)", async () => {
    // Noms inventés (R10).
    const line = "J'ai reçu Oumou Diakhaté et Bekim Krasniqi ce matin.";
    const withoutNer = capture();
    expect(
      await run([], {
        stdin: Readable.from([Buffer.from(line)]),
        stdout: withoutNer.stream,
        stderr: capture().stream,
      }),
    ).toBe(0);
    // La règle se bascule par son seul champ `enabled` : le test suit la valeur livrée.
    expect(withoutNer.text()).toBe(
      capitalizedEnabledByDefault
        ? "J'ai reçu [PERSONNE] et [PERSONNE] ce matin."
        : "J'ai reçu Oumou Diakhaté et [PERSONNE] ce matin.",
    );
    const withNer = capture();
    expect(
      await run(["--ner", "modele-local"], {
        stdin: Readable.from([Buffer.from(line)]),
        stdout: withNer.stream,
        stderr: capture().stream,
        loadNer: async () => fakeNer(),
      }),
    ).toBe(0);
    // Le NER factice ne trouve rien : seuls restent les dictionnaires, qui réunissent le prénom
    // et le nom connus de « Bekim Krasniqi » mais laissent « Oumou » seul sous le seuil.
    expect(withNer.text()).toBe("J'ai reçu Oumou Diakhaté et [PERSONNE] ce matin.");
  });

  it("interrompt avant d'émettre une ligne dont la reconnaissance a échoué", async () => {
    const engine = fakeNer(async (text, context) => {
      if (text === "SOURCE_SYNTHETIQUE") throw new Error("BIBLIOTHEQUE SOURCE_SYNTHETIQUE");
      return person(text, context);
    });
    const stdout = capture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("Zorvane\nKelvane\nSOURCE_SYNTHETIQUE\nJamais\n")]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      loadNer: async () => engine,
    });
    expect(code).toBe(1);
    expect(stdout.text()).toBe("[PERSONNE]\n[PERSONNE]\n");
    expect(stderr.text()).toBe("Échec du traitement (ANALYSE). Ligne 3.\n");
    expect(stderr.text()).not.toMatch(/SOURCE_SYNTHETIQUE|BIBLIOTHEQUE|Error|at /);
    expect(engine.recognize).toHaveBeenCalledTimes(3);
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it("refuse aussi la ligne entière si seul un segment NER échoue", async () => {
    let segments = 0;
    const engine = fakeNer(async (text) => {
      await recognizeSegments(
        text,
        async () => {
          if (++segments === 2) throw new Error("panne synthétique");
          return [];
        },
        { maxChars: 50, overlap: 5 },
      );
      return [];
    });
    const stdout = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("Texte inventé. ".repeat(10) + "\n")]),
      stdout: stdout.stream,
      stderr: capture().stream,
      loadNer: async () => engine,
    });
    expect(segments).toBe(2);
    expect(code).toBe(1);
    expect(stdout.text()).toBe("");
  });

  it("refuse un échec de chargement avant de lire l'entrée avec un diagnostic contrôlé", async () => {
    let reads = 0;
    const stdin = new Readable({
      read() {
        reads++;
        this.push(null);
      },
    });
    const stdout = capture();
    const stderr = capture();
    expect(
      await run(["--ner", "modele-local"], {
        stdin,
        stdout: stdout.stream,
        stderr: stderr.stream,
        loadNer: async () => {
          throw new Error("CHEMIN_SYNTHETIQUE /detail/prive");
        },
      }),
    ).toBe(1);
    expect(reads).toBe(0);
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe(
      "Échec du traitement (MODELE). Vérifiez les fichiers du modèle local et la disponibilité du runtime CPU q8.\n",
    );
  });

  it("signale aussi un échec de libération sans recopier le message brut", async () => {
    const engine = fakeNer();
    engine.dispose.mockRejectedValue(new Error("SOURCE_SYNTHETIQUE"));
    const stdout = capture();
    const stderr = capture();
    expect(
      await run(["--ner", "modele-local"], {
        stdin: Readable.from([]),
        stdout: stdout.stream,
        stderr: stderr.stream,
        loadNer: async () => engine,
      }),
    ).toBe(1);
    expect(stderr.text()).toBe("Échec du traitement (LIBERATION_MODELE).\n");
  });

  it("borne la lecture pendant qu'un consommateur bloque la première écriture", async () => {
    let reads = 0;
    const stdin = new Readable({
      highWaterMark: 1,
      read() {
        if (reads === 100) this.push(null);
        else {
          reads++;
          this.push(Buffer.from("texte\n"));
        }
      },
    });
    let unblock: (() => void) | undefined;
    let notifyFirstWrite: () => void = () => undefined;
    const firstWrite = new Promise<void>((resolve) => {
      notifyFirstWrite = resolve;
    });
    let blocked = true;
    const stdout = new Writable({
      highWaterMark: 1,
      write(_chunk, _encoding, callback) {
        if (blocked) {
          unblock = callback;
          notifyFirstWrite();
        } else callback();
      },
    });
    const stderr = capture();
    const engine = fakeNer();
    const running = run(["--ner", "modele-local"], {
      stdin,
      stdout,
      stderr: stderr.stream,
      loadNer: async () => engine,
    });
    await firstWrite;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(reads).toBeLessThanOrEqual(2);
    expect(engine.recognize).toHaveBeenCalledOnce();
    blocked = false;
    unblock!();
    expect(await running).toBe(0);
    expect(reads).toBe(100);
    expect(engine.recognize).toHaveBeenCalledTimes(100);
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it("regroupe en une écriture les lignes d'un même bloc, dans l'ordre et sans perte", async () => {
    const writes: string[] = [];
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        writes.push(Buffer.from(chunk).toString("utf8"));
        callback();
      },
    });
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("\uFEFFun\r\ndeux\n"), Buffer.from("trois\nquatre")]),
      stdout,
      stderr: capture().stream,
      loadNer: async () => fakeNer(),
    });
    expect(code).toBe(0);
    // Une écriture par bloc d'entrée (le producteur lent n'attend pas), puis la ligne finale sans LF.
    expect(writes).toEqual(["\uFEFFun\r\ndeux\n", "trois\n", "quatre"]);
  });

  it("vide le tampon dès qu'il atteint sa taille limite et borne les lignes en attente", async () => {
    const line = `${"x".repeat(999)}\n`;
    const writes: number[] = [];
    let unblock: (() => void) | undefined;
    let notifyFirstWrite: () => void = () => undefined;
    const firstWrite = new Promise<void>((resolve) => {
      notifyFirstWrite = resolve;
    });
    let blocked = true;
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        writes.push(chunk.length);
        if (blocked) {
          unblock = callback;
          notifyFirstWrite();
        } else callback();
      },
    });
    const engine = fakeNer();
    const running = run(["--ner", "modele-local"], {
      // Un seul bloc de 300 lignes (300 Kio) : seul le plafond du tampon déclenche l'écriture.
      stdin: Readable.from([Buffer.from(line.repeat(300))]),
      stdout,
      stderr: capture().stream,
      loadNer: async () => engine,
    });
    await firstWrite;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(writes).toEqual([2 * 1000]);
    expect(engine.recognize).toHaveBeenCalledTimes(2);
    blocked = false;
    unblock!();
    expect(await running).toBe(0);
    expect(engine.recognize).toHaveBeenCalledTimes(300);
    expect(writes.reduce((a, b) => a + b, 0)).toBe(300 * 1000);
    expect(writes.slice(0, -1).every((size) => size >= 1024)).toBe(true);
    expect(Math.max(...writes)).toBeLessThanOrEqual(1024 + 1000);
  });

  it("émet les lignes déjà masquées avant une ligne trop longue", async () => {
    const stdout = capture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from(`a\nb\n${"x".repeat(200_001)}\nc\n`)]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      loadNer: async () => fakeNer(),
    });
    expect(code).toBe(1);
    expect(stdout.text()).toBe("a\nb\n");
    expect(stderr.text()).toMatch(/LINE_TOO_LONG, ligne 3/);
  });

  it("émet les lignes du tampon partiellement rempli quand SIGINT interrompt l'analyse", async () => {
    const controller = new AbortController();
    let analyses = 0;
    const engine = fakeNer(async () => {
      if (++analyses === 3) controller.abort();
      return [];
    });
    const stdout = capture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("un\ndeux\ntrois\nquatre\n")]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      signal: controller.signal,
      loadNer: async () => engine,
    });
    expect(code).toBe(130);
    // Les deux lignes déjà masquées (sous le seuil, donc encore en tampon) sont sorties ; la
    // troisième, dont l'analyse a été interrompue, et la suivante ne le sont pas.
    expect(stdout.text()).toBe("un\ndeux\n");
    expect(stderr.text()).toBe("Traitement interrompu.\n");
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it("garde le préfixe traité d'une ligne multioctet sous le seuil d'unités UTF-16", async () => {
    const controller = new AbortController();
    // 1 000 unités UTF-16 de 3 octets : 3 001 octets avec LF, mais moins de 1 024 unités.
    const long = "€".repeat(1000);
    let analyses = 0;
    const stdout = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from(`${long}\nsuite\n`)]),
      stdout: stdout.stream,
      stderr: capture().stream,
      signal: controller.signal,
      loadNer: async () =>
        fakeNer(async () => {
          if (++analyses === 2) controller.abort();
          return [];
        }),
    });
    expect(code).toBe(130);
    expect(Buffer.byteLength(stdout.text())).toBe(3001);
    expect(stdout.text()).toBe(`${long}\n`);
  });

  it("livre à un consommateur asynchrone le tampon confié à l'interruption avant de le détruire", async () => {
    const controller = new AbortController();
    // 1 000 unités UTF-16 de 3 octets : 3 001 octets avec LF, encore en tampon à l'interruption.
    const long = "€".repeat(1000);
    let analyses = 0;
    const stdout = asyncCapture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from(`${long}\nsuite\n`)]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      signal: controller.signal,
      loadNer: async () =>
        fakeNer(async () => {
          if (++analyses === 2) controller.abort();
          return [];
        }),
    });
    expect(code).toBe(130);
    expect(Buffer.byteLength(stdout.text())).toBe(3001);
    expect(stdout.text()).toBe(`${long}\n`);
    expect(stdout.stream.destroyed).toBe(true);
    expect(stderr.text()).toBe("Traitement interrompu.\n");
  });

  it("livre à un consommateur asynchrone l'écriture en cours quand SIGINT arrive", async () => {
    const controller = new AbortController();
    const chunks: Buffer[] = [];
    const stdout: Writable = new Writable({
      write(chunk, _encoding, callback) {
        // SIGINT arrive pendant que le consommateur reçoit le premier bloc.
        controller.abort();
        setImmediate(() => {
          if (!stdout.destroyed) chunks.push(Buffer.from(chunk));
          callback();
        });
      },
    });
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("un\ndeux\n"), Buffer.from("trois\n")]),
      stdout,
      stderr: capture().stream,
      signal: controller.signal,
      loadNer: async () => fakeNer(),
    });
    expect(code).toBe(130);
    expect(Buffer.concat(chunks).toString("utf8")).toBe("un\ndeux\n");
    expect(stdout.destroyed).toBe(true);
  });

  it("termine avec le code 1 sur EPIPE et libère le moteur", async () => {
    const engine = fakeNer();
    const stderr = capture();
    const stdout = new Writable({
      write(_chunk, _encoding, callback) {
        callback(Object.assign(new Error("SORTIE_SYNTHETIQUE"), { code: "EPIPE" }));
      },
    });
    expect(
      await run(["--ner", "modele-local"], {
        // Un bloc par ligne : l'écriture du premier échoue avant la lecture du suivant.
        stdin: Readable.from([Buffer.from("texte\n"), Buffer.from("suivant\n")]),
        stdout,
        stderr: stderr.stream,
        loadNer: async () => engine,
      }),
    ).toBe(1);
    expect(stderr.text()).toBe("Échec du traitement (ECRITURE).\n");
    expect(engine.recognize).toHaveBeenCalledOnce();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it("interrompt une écriture bloquée après une attente bornée et libère le moteur", async () => {
    const controller = new AbortController();
    const engine = fakeNer();
    const stderr = capture();
    let notifyWrite: () => void = () => undefined;
    const firstWrite = new Promise<void>((resolve) => {
      notifyWrite = resolve;
    });
    const stdout = new Writable({
      write() {
        // Le consommateur ne rend jamais la main : seul SIGINT doit débloquer run.
        notifyWrite();
      },
    });
    const running = run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("texte\n"), Buffer.from("suivant\n")]),
      stdout,
      stderr: stderr.stream,
      signal: controller.signal,
      loadNer: async () => engine,
    });
    await firstWrite;
    controller.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const status = await Promise.race([
        running,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("Interruption bloquée")), 1000);
        }),
      ]);
      expect(status).toBe(130);
      expect(stderr.text()).toBe("Traitement interrompu.\n");
      expect(engine.recognize).toHaveBeenCalledOnce();
      expect(engine.dispose).toHaveBeenCalledOnce();
    } finally {
      clearTimeout(timer);
    }
  });

  it("ne publie aucun fichier si la libération du modèle échoue", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-cli-dispose-"));
    try {
      const engine = fakeNer();
      engine.dispose.mockRejectedValue(new Error("SOURCE_SYNTHETIQUE"));
      const stdout = capture();
      const stderr = capture();
      expect(
        await run(["--ner", "modele-local", "--output", join(directory, "resultat.txt")], {
          stdin: Readable.from([Buffer.from("essai@example.org\n")]),
          stdout: stdout.stream,
          stderr: stderr.stream,
          loadNer: async () => engine,
        }),
      ).toBe(1);
      expect(await readdir(directory)).toEqual([]);
      expect(stdout.text()).toBe("");
      expect(stderr.text()).not.toContain("SOURCE_SYNTHETIQUE");
      expect(engine.dispose).toHaveBeenCalledOnce();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
