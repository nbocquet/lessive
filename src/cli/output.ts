/** Sortie séquentielle et publication sans remplacement du fichier final. */
import { randomUUID } from "node:crypto";
import { lstat, open, link, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Writable } from "node:stream";

export interface Output {
  write(text: string): Promise<void>;
  commit(): Promise<void>;
  cleanup(): Promise<void>;
  /**
   * Confie au flux du texte déjà traité au moment d'une interruption ; sa livraison est attendue
   * (dans la limite de `INTERRUPT_GRACE_MS`) avant la destruction du flux. Absent pour un fichier :
   * la sortie n'est pas publiée après une interruption, rien ne serait conservé.
   */
  writeOnInterrupt?(text: string): void;
}

export async function createFileOutput(destination: string): Promise<Output> {
  const target = resolve(destination);
  try {
    await lstat(target);
    throw new Error("OUTPUT_EXISTS");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temporary = join(dirname(target), `.lessive-${randomUUID()}.tmp`);
  let handle: FileHandle | undefined = await open(temporary, "wx", 0o600);
  return {
    async write(text) {
      if (!handle) throw new Error("OUTPUT_CLOSED");
      await handle.writeFile(text, "utf8");
    },
    async commit() {
      if (!handle) throw new Error("OUTPUT_CLOSED");
      await handle.close();
      handle = undefined;
      // link échoue si la destination apparaît pendant le traitement. Aucun repli écrasant.
      await link(temporary, target);
      await unlink(temporary);
    },
    async cleanup() {
      try {
        await handle?.close();
      } finally {
        handle = undefined;
        await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    },
  };
}

// Un seul gardien par flux, y compris pour les erreurs émises après un callback.
const streamFailures = new WeakMap<Writable, { error?: Error }>();

/**
 * Délai accordé au consommateur, après SIGINT, pour recevoir ce qui a été confié au flux (l'écriture
 * en cours et le tampon remis par `writeOnInterrupt`). Un tube ou un fichier livre en quelques
 * millisecondes ; un consommateur bloqué (lecteur suspendu, tube plein) ne rendrait jamais la main.
 * À l'expiration, le flux est détruit quand même et `run` se termine avec le code 130 : pour un flux
 * que la destruction ferme, la fin non livrée est perdue (la sortie peut s'arrêter au milieu d'une
 * ligne). `process.stdout` ne ferme pas son descripteur à la destruction : Node garde le processus en
 * vie tant que le consommateur n'a pas lu les écritures en attente, comme avant le regroupement ; un
 * second SIGINT quitte alors aussitôt (`main.ts`).
 */
export const INTERRUPT_GRACE_MS = 500;

/** Attendre chaque callback borne aussi les écritures lorsque le consommateur est lent. */
export function streamOutput(
  stream: Writable,
  signal?: AbortSignal,
  interruptGraceMs = INTERRUPT_GRACE_MS,
): Output {
  let failure = streamFailures.get(stream);
  if (!failure) {
    const state: { error?: Error } = {};
    streamFailures.set(stream, state);
    stream.on("error", (error: Error) => {
      state.error = error;
    });
    failure = state;
  }
  // Les callbacks d'écriture arrivent dans l'ordre : celui de la dernière écriture confiée au flux
  // signale que tout ce qui précède a été livré au consommateur.
  let delivered: Promise<void> = Promise.resolve();
  // `delivered` est remplacé avant l'appel à `write` : SIGINT peut survenir pendant cet appel.
  const send = (text: string, callback: (error?: Error | null) => void) => {
    let resolveDelivery: () => void = () => undefined;
    delivered = new Promise<void>((resolve) => {
      resolveDelivery = resolve;
    });
    stream.write(text, "utf8", (error) => {
      resolveDelivery();
      callback(error);
    });
  };
  let closing: Promise<void> | undefined;
  // Ce rappel suit celui de `run`, qui confie d'abord le tampon par `writeOnInterrupt`.
  const interrupt = () => {
    closing = new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stream.removeListener("close", done);
        resolve();
      };
      const timer = setTimeout(done, interruptGraceMs);
      stream.once("close", done);
      void delivered.then(done);
    }).then(() => {
      stream.destroy(new Error("INTERRUPTED"));
    });
  };
  signal?.addEventListener("abort", interrupt, { once: true });
  return {
    async write(text) {
      if (signal?.aborted) throw new Error("INTERRUPTED");
      if (failure.error) throw failure.error;
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: Error | null) => {
          stream.removeListener("error", fail);
          signal?.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve();
        };
        const fail = (error: Error) => finish(error);
        // L'interruption n'attend pas ce callback : la livraison est attendue par `interrupt`.
        const abort = () => finish(new Error("INTERRUPTED"));
        stream.once("error", fail);
        signal?.addEventListener("abort", abort, { once: true });
        send(text, finish);
      });
    },
    writeOnInterrupt(text) {
      if (failure.error || stream.destroyed || stream.writableEnded) return;
      try {
        send(text, () => undefined);
      } catch {
        /* flux déjà fermé : l'interruption l'emporte */
      }
    },
    async commit() {
      if (failure.error) throw failure.error;
    },
    // Garder le gestionnaire jusqu'à la sortie du processus : une erreur peut suivre le callback.
    // Après SIGINT, attendre la livraison bornée puis la destruction du flux.
    async cleanup() {
      signal?.removeEventListener("abort", interrupt);
      await closing;
    },
  };
}
