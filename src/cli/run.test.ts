import { Readable, Writable } from "node:stream";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AnalysisContext, Detection, NerEngine } from "../core/types/index.ts";
import * as outputs from "./output.ts";
import { run } from "./run.ts";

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
    // La fenêtre analyse les quatre lignes ensemble ; seules celles d'avant l'échec sont émises.
    expect(engine.recognize).toHaveBeenCalledTimes(4);
    expect(engine.dispose).toHaveBeenCalledOnce();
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
    expect(writes).toEqual([5 * 1000]);
    // Les lignes analysées d'avance sont bornées par la fenêtre NER (256 lignes).
    expect(engine.recognize).toHaveBeenCalledTimes(256);
    blocked = false;
    unblock!();
    expect(await running).toBe(0);
    expect(engine.recognize).toHaveBeenCalledTimes(300);
    expect(writes.reduce((a, b) => a + b, 0)).toBe(300 * 1000);
    expect(writes.slice(0, -1).every((size) => size >= 4 * 1024)).toBe(true);
    expect(Math.max(...writes)).toBeLessThanOrEqual(4 * 1024 + 1000);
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

  it("interrompt une écriture bloquée sans attendre son callback et libère le moteur", async () => {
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

describe("run : fenêtre de lignes avec le NER", () => {
  /** Moteur factice qui note le nombre d'appels simultanés et répond dans le désordre. */
  function concurrentNer() {
    let active = 0;
    let maxActive = 0;
    const engine = fakeNer(async (text, context) => {
      active++;
      maxActive = Math.max(maxActive, active);
      // Les lignes paires répondent plus tard que les impaires.
      await new Promise<void>((resolve) => setTimeout(resolve, text.length % 2 ? 0 : 2));
      active--;
      return person(text, context);
    });
    return { engine, maxActive: () => maxActive };
  }

  it("analyse une fenêtre en parallèle et numérote les repères de clean dans l'ordre", async () => {
    const { engine, maxActive } = concurrentNer();
    const stdout = capture();
    const input = ["Zorvane", "Kelvanes", "Zorvane", "Talvorine", "Kelvanes"].join("\n") + "\n";
    const code = await run(["clean", "--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from(input)]),
      stdout: stdout.stream,
      stderr: capture().stream,
      loadNer: async () => engine,
    });
    expect(code).toBe(0);
    expect(maxActive()).toBe(5);
    expect(stdout.text()).toBe(
      "PERSONNE_001\nPERSONNE_002\nPERSONNE_001\nPERSONNE_003\nPERSONNE_002\n",
    );
  });

  it("garde la fenêtre d'un bloc à l'autre pour un fichier ordinaire", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lessive-cli-window-"));
    try {
      // 100 lignes de 1 000 octets : deux blocs de lecture de 64 Kio.
      const path = join(directory, "entree.txt");
      await writeFile(path, `${"x".repeat(999)}\n`.repeat(100));
      const fromFile = concurrentNer();
      expect(
        await run(["--ner", "modele-local", path], {
          stdin: Readable.from([]),
          stdout: capture().stream,
          stderr: capture().stream,
          loadNer: async () => fromFile.engine,
        }),
      ).toBe(0);
      expect(fromFile.maxActive()).toBe(100);
      // Sur l'entrée standard, chaque bloc est traité avant d'attendre le suivant.
      const fromStdin = concurrentNer();
      const data = Buffer.from(`${"x".repeat(999)}\n`.repeat(100));
      expect(
        await run(["--ner", "modele-local"], {
          stdin: Readable.from([data.subarray(0, 65_000), data.subarray(65_000)]),
          stdout: capture().stream,
          stderr: capture().stream,
          loadNer: async () => fromStdin.engine,
        }),
      ).toBe(0);
      expect(fromStdin.maxActive()).toBe(65);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("borne la fenêtre en unités UTF-16", async () => {
    const { engine, maxActive } = concurrentNer();
    const line = `${"x".repeat(99_999)}\n`;
    expect(
      await run(["--ner", "modele-local"], {
        stdin: Readable.from([Buffer.from(line.repeat(5))]),
        stdout: capture().stream,
        stderr: capture().stream,
        loadNer: async () => engine,
      }),
    ).toBe(0);
    // 256 Kio par fenêtre : trois lignes de 99 999 unités la remplissent.
    expect(maxActive()).toBe(3);
    expect(engine.recognize).toHaveBeenCalledTimes(5);
  });

  it("émet les lignes précédant un échec situé plus loin dans la fenêtre", async () => {
    const engine = fakeNer(async (text, context) => {
      if (text === "ECHEC") throw new Error("SOURCE_SYNTHETIQUE");
      return person(text, context);
    });
    const stdout = capture();
    const stderr = capture();
    const code = await run(["--ner", "modele-local"], {
      stdin: Readable.from([Buffer.from("Zorvane\nKelvane\nTalvor\nECHEC\nJamais\n")]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      loadNer: async () => engine,
    });
    expect(code).toBe(1);
    expect(stdout.text()).toBe("[PERSONNE]\n[PERSONNE]\n[PERSONNE]\n");
    expect(stderr.text()).toBe("Échec du traitement (ANALYSE). Ligne 4.\n");
  });
});
