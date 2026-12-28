import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { createAnalyzer } from "../core/analyzer/index.ts";
import { findPseudonymsInOriginal } from "../core/reidentify/index.ts";
import { transform } from "../core/transform/index.ts";
import type { NerEngine } from "../core/types/index.ts";
import { parseArgs, ArgumentError, HELP } from "./args.ts";
import { readLines, LineError } from "./lines.ts";
import { createFileOutput, streamOutput } from "./output.ts";
import type { Output } from "./output.ts";
import { loadRules } from "./packs.ts";
import { profileFor } from "./profiles.ts";
import { createCleanSession } from "./session.ts";
import { ENGINE_VERSION } from "../core/index.ts";

/**
 * Les lignes masquées sont regroupées avant d'être écrites : une écriture attendue par ligne
 * coûtait plus que l'analyse des lignes courtes. Le tampon est vidé dès qu'il atteint cette taille
 * (en unités UTF-16, vérifiée après chaque ligne), à la fin de chaque bloc lu (un producteur lent,
 * comme `tail -f`, n'attend donc jamais), à la fin de l'entrée, avant toute erreur et à
 * l'interruption (SIGINT) pour la sortie standard, dont la livraison est alors attendue dans une
 * limite de temps (`INTERRUPT_GRACE_MS`, `output.ts`). Chaque vidage est attendu : la contre-pression
 * et la mémoire bornée demeurent.
 *
 * Borne réelle : entre deux lignes, le tampon retient moins de 1 024 unités UTF-16 (au plus
 * 3 072 octets UTF-8, trois par unité) ; il dépasse ce seuil un instant seulement, le temps
 * d'ajouter une ligne transformée, séparateur compris, qui est aussitôt écrite. La limite de
 * 200 000 unités de `lines.ts` vaut pour la ligne lue : les repères peuvent l'allonger (une ligne
 * lue de 199 997 unités a donné 228 568 unités en sortie).
 * Vitesse égale de 1 à 64 Kio, mais le pic RSS croît avec le seuil (voir docs/performances-cli.md) :
 * 1 Kio est le seuil retenu, un tampon plus gros ne fait qu'allonger les rafales d'allocation.
 */
const OUTPUT_BUFFER_LIMIT = 1024;

/** Nombre de lignes citées dans l'avertissement sur les repères déjà présents. */
const LISTED_LINES = 5;

/** Avertissement (sans valeur, R5) : l'entrée contenait déjà des repères. */
export function existingTokensWarning(lines: readonly number[], total: number): string {
  const listed = lines.slice(0, LISTED_LINES).join(", ") + (total > LISTED_LINES ? "…" : "");
  return (
    `Attention : ${total === 1 ? "une ligne contient" : `${total} lignes contiennent`} déjà des ` +
    `repères de la forme IP_001 (${total === 1 ? "ligne" : "lignes"} ${listed}). Ils restent ` +
    "tels quels dans la sortie et peuvent se confondre avec ceux de Lessive ; les numéros déjà vus " +
    "ne sont plus attribués."
  );
}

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
    // Ce rappel précède celui du flux de sortie : les lignes déjà masquées mais encore dans le tampon
    // lui sont confiées d'abord, et leur livraison est attendue (dans une limite de temps) avant sa
    // destruction, comme lorsqu'elles étaient écrites une à une.
    const text = pending;
    pending = "";
    if (text) output?.writeOnInterrupt?.(text);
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
      const tokenLines: number[] = [];
      let tokenLineCount = 0;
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
      if (args.input && args.input !== "-") {
        // Ne pas attendre un producteur si le chemin désigne un tube nommé.
        const file = await open(args.input, constants.O_RDONLY | constants.O_NONBLOCK);
        try {
          if (!(await file.stat()).isFile()) throw new Error("INPUT_NOT_FILE");
          checkAbort();
          input = file.createReadStream({ highWaterMark: 64 * 1024 });
        } catch (error) {
          await file.close();
          throw error;
        }
      } else input = io.stdin;
      const flushBeforeWaiting = async () => {
        checkAbort();
        await flush();
      };
      for await (const line of readLines(input, flushBeforeWaiting)) {
        checkAbort();
        lineNumber = line.lineNumber;
        phase = "ANALYSE";
        const result = await analyzer.analyze(line.text, {
          ...(args.language === "all" ? {} : { language: args.language }),
          ner,
          signal: io.signal,
        });
        if (ner && (ner as NerEngine & { failed: boolean }).failed) throw new Error("NER_FAILED");
        const detections = profile.keep.size
          ? result.detections.filter((d) => !profile.keep.has(d.entityType))
          : result.detections;
        if (session && findPseudonymsInOriginal(line.text, detections).length > 0) {
          tokenLineCount += 1;
          if (tokenLines.length < LISTED_LINES) tokenLines.push(line.lineNumber);
        }
        const masked = transform(
          line.text,
          detections,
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
      }
      checkAbort();
      await flush();
      if (tokenLineCount > 0) await diagnostic(existingTokensWarning(tokenLines, tokenLineCount));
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
