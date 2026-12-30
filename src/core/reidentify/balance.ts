/**
 * Bilan des repères au retour (#96) : envoyés, retrouvés, déformés, disparus, inconnus.
 * Fonctions pures : seuls des pseudonymes entrent et sortent, jamais une valeur d'origine (R5).
 */
import type { Session, TransformResult } from "../types/index.ts";
import type { ReidentifyResult } from "./reidentify.ts";
import { findTokens } from "./tokens.ts";
import { typeOfWord } from "./words.ts";

export interface TokenBalance {
  /** Repères distincts du texte envoyé. */
  sent: string[];
  /** Envoyés présents dans la réponse, remplacés ou laissés en place. */
  found: string[];
  /** Envoyés présents seulement sous une forme déformée non reconnue. */
  deformed: string[];
  /** Envoyés absents de la réponse, les personnes en premier. */
  missing: string[];
  /** Repères de la réponse absents de la session. */
  unknown: string[];
}

/**
 * Repères distincts d'un texte transformé, à retenir au moment où il est envoyé. `result` ne
 * comprend pas la consigne pour l'IA, dont les exemples ne sont pas des repères envoyés.
 * Les repères du texte d'origine qui ne désignent rien dans la session sont écartés.
 */
export function sentPseudonyms(result: TransformResult, session: Session): string[] {
  const written = result.applied
    .filter((a) => a.operator === "pseudonymize")
    .map((a) => a.replacement);
  // Repères déjà dans le texte collé et attribués par la session : remplacés au retour aussi.
  const carried = findTokens(result.text, session)
    .filter((m) => m.status === "known" || m.status === "ambiguous")
    .map((m) => m.canonical);
  return [...new Set([...written, ...carried])];
}

const isPerson = (pseudonym: string): boolean =>
  typeOfWord(pseudonym.slice(0, pseudonym.lastIndexOf("_"))) === "PERSON";

/** Compare les repères envoyés à la réponse, déjà analysée par `reidentify`. */
export function tokenBalance(
  sent: readonly string[],
  response: string,
  result: ReidentifyResult,
): TokenBalance {
  const names = (tokens: readonly { pseudonym: string }[]) =>
    new Set(tokens.map((t) => t.pseudonym));
  const recognized = names([
    ...result.replacements,
    ...result.ambiguous,
    ...result.civility,
    ...result.original,
  ]);
  const suspect = names(result.suspect);
  const distinct = [...new Set(sent)];
  const found: string[] = [];
  const deformed: string[] = [];
  const missing: string[] = [];
  for (const pseudonym of distinct) {
    if (recognized.has(pseudonym)) found.push(pseudonym);
    else if (suspect.has(pseudonym)) deformed.push(pseudonym);
    // Recopié à l'identique mais collé à un mot : non remplacé, pourtant bien là.
    else if (new RegExp(`${pseudonym}(?!\\d)`).test(response)) found.push(pseudonym);
    else missing.push(pseudonym);
  }
  missing.sort((a, b) => Number(isPerson(b)) - Number(isPerson(a)));
  return { sent: distinct, found, deformed, missing, unknown: [...names(result.unknown)] };
}
