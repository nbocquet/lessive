/**
 * Ce qui est réellement parti vers l'assistant (#96), d'après les copies et téléchargements.
 * En mémoire seulement (R5) : ni stocké, ni journalisé, ni ajouté à la table exportée.
 *
 * Règle : ne jamais signaler à tort un repère absent ; dans le doute, pas de bilan.
 */

import type { PersonName } from "../core/index.ts";

/** Repère envoyé, avec la valeur à afficher telle qu'elle était au moment de l'envoi. */
export interface SentToken {
  pseudonym: string;
  value?: string;
  /** Pour une personne : son nom au moment de l'envoi, comparé à ceux des repères retrouvés. */
  name?: PersonName;
}

export interface SentSnapshot {
  tokens: readonly SentToken[];
  /** Vrai si une partie seulement des repères du résultat a été copiée. */
  partial: boolean;
  /** Numéro du document copié, pour reconnaître deux copies du même. */
  document: number;
  /** Vrai si on ne sait pas ce qui a été envoyé : aucun bilan. */
  uncertain?: boolean;
}

export interface CopiedText {
  /** Repères entiers présents dans ce qui a été copié. */
  tokens: readonly SentToken[];
  /** Vrai si tout le résultat, ou tous ses repères, ont été copiés. */
  complete: boolean;
  /** Vrai pour un mot isolé, sans espace. */
  word: boolean;
  document: number;
}

/** Vrai si les deux envois donneraient le même bilan : repères, valeurs et noms figés. */
export function sameTokens(a: readonly SentToken[], b: readonly SentToken[]): boolean {
  const sorted = (words: readonly string[]) => [...words].sort();
  const key = (tokens: readonly SentToken[]) =>
    JSON.stringify(
      tokens
        .map(({ pseudonym, value, name }) =>
          JSON.stringify([
            pseudonym,
            value,
            name && [sorted(name.families), sorted(name.givens), sorted(name.civilities)],
          ]),
        )
        .sort(),
    );
  return key(a) === key(b);
}

export function uncertainSend(document: number): SentSnapshot {
  return { tokens: [], partial: true, document, uncertain: true };
}

/** Envoi à retenir après une copie, `previous` étant celui retenu jusque-là. */
export function nextSent(previous: SentSnapshot | null, copy: CopiedText): SentSnapshot | null {
  const { tokens, document } = copy;
  if (copy.complete) return { tokens, partial: false, document };
  const same = previous?.document === document;
  if (tokens.length === 0) {
    // Un mot ou un passage sans repère n'efface pas un envoi connu. Un passage d'un autre
    // document peut en revanche être ce qui est parti : on ne sait plus.
    return previous === null || same || copy.word ? previous : uncertainSend(document);
  }
  if (same && previous) {
    if (previous.uncertain) return previous;
    // Deux morceaux différents : le second remplace-t-il le premier, ou le complète-t-il ?
    const kept = new Set(tokens.map((t) => t.pseudonym));
    if (previous.partial && previous.tokens.some((t) => !kept.has(t.pseudonym))) {
      return uncertainSend(document);
    }
  }
  return { tokens, partial: true, document };
}
