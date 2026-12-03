import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { createAnalyzer } from "../core/analyzer/index.ts";
import { transform } from "../core/transform/index.ts";
import type { Detection, NerEngine } from "../core/types/index.ts";
import { parseArgs, ArgumentError, HELP } from "./args.ts";
import { readLines, LineError } from "./lines.ts";
import type { InputLine } from "./lines.ts";
import { createFileOutput, streamOutput } from "./output.ts";
import type { Output } from "./output.ts";
import { loadRules } from "./packs.ts";
import { profileFor } from "./profiles.ts";
import { createCleanSession } from "./session.ts";
import { ENGINE_VERSION } from "../core/index.ts";

/**
 * Les lignes masquées sont regroupées avant d'être écrites : une écriture attendue par ligne
 * coûtait plus que l'analyse des lignes courtes. Le tampon (en unités UTF-16, donc au plus trois
 * fois cette taille en octets) est vidé dès qu'il atteint cette taille, à la fin de chaque bloc
 * lu (un producteur lent, comme `tail -f`, n'attend donc jamais), à la fin de l'entrée et avant
 * toute erreur. Chaque vidage est attendu : la contre-pression et la mémoire bornée demeurent.
 * 4 Kio donnent la même vitesse que 64 Kio avec 70 Mio de pic RSS en moins (voir
 * docs/performances-cli.md) : un tampon plus gros ne fait qu'allonger les rafales d'allocation.
 */
const OUTPUT_BUFFER_LIMIT = 4 * 1024;

/**
 * Avec le NER, les lignes sont analysées par fenêtres : les appels au modèle d'une même fenêtre
 * partent en lots (`src/ner/batch-classifier.ts`). La pseudonymisation et l'écriture restent
 * séquentielles, dans l'ordre des lignes (les repères de `clean` dépendent de l'ordre
 * d'apparition). La fenêtre est bornée en lignes et en unités UTF-16 ; elle est vidée en fin
 * d'entrée, avant toute erreur de lecture, et à la fin de chaque bloc lu quand l'entrée n'est pas
 * un fichier ordinaire (un producteur lent, comme `tail -f`, n'attend donc jamais).
 */
const NER_WINDOW_LINES = 256;
const NER_WINDOW_CHARS = 256 * 1024;

interface RunOptions {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  signal?: AbortSignal;
  loadNer?: (directory: string) => Promise<NerEngine>;
}

/** Diagnostics contrôlés : aucune exception d'une bibliothèque n'est recopiée. */
export async function run(argv: string[], io: RunOptions): Promise<number> {
  let output: Output | undefined;
  let input: Readable | undefined;
  let ner: NerEngine | undefined;
  let status = 0;
  let phase = "INITIALISATION";
  let lineNumber: number | undefined;
  let pending = "";
  const flush = async () => {
    const text = pending;
    if (!text) return;
    pending = "";
    phase = "ECRITURE";
    await output!.write(text);
    phase = "LECTURE";
  };
  const checkAbort = () => {
    if (io.signal?.aborted) throw new Error("INTERRUPTED");
  };
  const interrupt = () => {
    input?.destroy(new Error("INTERRUPTED"));
  };
  const diagnostics = streamOutput(io.stderr);
  const diagnostic = async (message: string) => {
    try {
      await diagnostics.write(`${message}\n`);
    } catch {
      /* stderr fermé */
    }
  };
  io.signal?.addEventListener("abort", interrupt);
  try {
    const args = parseArgs(argv);
    if (args.help || args.version) {
      output = streamOutput(io.stdout, io.signal);
      await output.write(args.help ? HELP : `${ENGINE_VERSION}\n`);
      await output.commit();
    } else {
      checkAbort();
      phase = "SORTIE";
      output = args.output
        ? await createFileOutput(args.output)
        : streamOutput(io.stdout, io.signal);
      phase = "PACKS";
      const profile = profileFor(args.command, args.maskDates);
      const session = profile.mode === "pseudonymization" ? createCleanSession() : undefined;
      const analyzer = createAnalyzer(await loadRules(profile.maskDates));
      if (args.ner) {
        phase = "MODELE";
        const { guardNer, loadNer } = await import("./ner.ts");
        ner = guardNer(await (io.loadNer ?? loadNer)(args.ner));
      } else {
        await diagnostic(
          "Attention : seules les règles sont utilisées ; des noms peuvent rester en clair.",
        );
      }
      checkAbort();
      phase = "LECTURE";
      let regularFile = false;
      if (args.input && args.input !== "-") {
        // Ne pas attendre un producteur si le chemin désigne un tube nommé.
        const file = await open(args.input, constants.O_RDONLY | constants.O_NONBLOCK);
        try {
          if (!(await file.stat()).isFile()) throw new Error("INPUT_NOT_FILE");
          checkAbort();
          input = file.createReadStream({ highWaterMark: 64 * 1024 });
          regularFile = true;
        } catch (error) {
          await file.close();
          throw error;
        }
      } else input = io.stdin;
      const language = args.language === "all" ? {} : { language: args.language };
      const emit = async (line: InputLine, detections: readonly Detection[]) => {
        const masked = transform(
          line.text,
          profile.keep.size ? detections.filter((d) => !profile.keep.has(d.entityType)) : detections,
          {
            mode: profile.mode,
            defaultOperator: profile.defaultOperator,
            ...(profile.byEntityType ? { byEntityType: profile.byEntityType } : {}),
          },
          session,
        );
        checkAbort();
        pending += line.bom + masked.text + line.separator;
        if (pending.length >= OUTPUT_BUFFER_LIMIT) await flush();
        phase = "LECTURE";
      };
      let window: InputLine[] = [];
      let windowChars = 0;
      /** Analyse la fenêtre en parallèle, puis émet ses lignes dans l'ordre. */
      const analyzeWindow = async (engine: NerEngine) => {
        const lines = window;
        window = [];
        windowChars = 0;
        if (lines.length === 0) return;
        phase = "ANALYSE";
        // Un échec NER est absorbé par l'analyseur : chaque ligne note le sien.
        const failed = lines.map(() => false);
        const settled = await Promise.allSettled(
          lines.map((line, i) =>
            analyzer.analyze(line.text, {
              ...language,
              ner: {
                load: (progress) => engine.load(progress),
                dispose: () => engine.dispose(),
                recognize: (text, context) =>
                  engine.recognize(text, context).catch((error: unknown) => {
                    failed[i] = true;
                    throw error;
                  }),
              },
              signal: io.signal,
            }),
          ),
        );
        for (const [i, line] of lines.entries()) {
          checkAbort();
          lineNumber = line.lineNumber;
          phase = "ANALYSE";
          const result = settled[i]!;
          if (result.status === "rejected") throw result.reason;
          if (failed[i]) throw new Error("NER_FAILED");
          await emit(line, result.value.detections);
        }
      };
      const beforeWaiting = async () => {
        checkAbort();
        if (ner && !regularFile) await analyzeWindow(ner);
        await flush();
      };
      try {
        for await (const line of readLines(input, beforeWaiting)) {
          checkAbort();
          if (ner) {
            window.push(line);
            windowChars += line.text.length;
            if (window.length >= NER_WINDOW_LINES || windowChars >= NER_WINDOW_CHARS) {
              await analyzeWindow(ner);
            }
            continue;
          }
          lineNumber = line.lineNumber;
          phase = "ANALYSE";
          const result = await analyzer.analyze(line.text, { ...language, signal: io.signal });
          await emit(line, result.detections);
        }
      } catch (error) {
        // Les lignes déjà lues avant une erreur de lecture sont traitées, comme ligne par ligne.
        if (ner && error instanceof LineError && !io.signal?.aborted) await analyzeWindow(ner);
        throw error;
      }
      checkAbort();
      if (ner) await analyzeWindow(ner);
      checkAbort();
      await flush();
      checkAbort();
      phase = "LIBERATION_MODELE";
      const loadedNer = ner;
      ner = undefined;
      await loadedNer?.dispose();
      checkAbort();
      phase = "PUBLICATION";
      await output.commit();
    }
  } catch (error) {
    status = io.signal?.aborted ? 130 : error instanceof ArgumentError ? 2 : 1;
    // Les lignes traitées avant l'échec restent émises, comme lorsqu'elles étaient écrites une à une.
    if (pending && status === 1) {
      const failedPhase = phase;
      try {
        await flush();
      } catch {
        /* sortie inutilisable : le diagnostic suffit */
      }
      phase = failedPhase;
    }
    const reason =
      error instanceof ArgumentError
        ? "ARGUMENTS"
        : error instanceof LineError
          ? `${error.code}, ligne ${error.lineNumber}`
          : phase;
    const detail =
      phase === "MODELE"
        ? " Vérifiez les fichiers du modèle local et la disponibilité du runtime CPU q8."
        : phase === "SORTIE" || phase === "PUBLICATION"
          ? " La destination doit être nouvelle et son dossier accessible."
          : phase === "ANALYSE" && lineNumber !== undefined
            ? ` Ligne ${lineNumber}.`
            : "";
    await diagnostic(
      status === 130 ? "Traitement interrompu." : `Échec du traitement (${reason}).${detail}`,
    );
  } finally {
    io.signal?.removeEventListener("abort", interrupt);
    input?.destroy();
    try {
      await ner?.dispose();
    } catch {
      status ||= 1;
      await diagnostic("Échec de libération du modèle.");
    }
    try {
      await output?.cleanup();
    } catch {
      status ||= 1;
      await diagnostic("Échec du nettoyage de la sortie.");
    }
  }
  return status;
}
