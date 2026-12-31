/**
 * Bilan des repères au retour (#96) : envoyés, retrouvés, déformés, collés, absents, inconnus.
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
  /** Envoyés présents seulement collés à un autre mot (`HYPERPERSONNE_001`) : à vérifier. */
  glued: string[];
  /** Envoyés absents de la réponse, les personnes en premier : à vérifier. */
  missing: string[];
  /** Repères de la réponse absents de la session. */
  unknown: string[];
}

/**
 * Repères distincts d'un texte transformé, à retenir au moment où il est envoyé. `result` ne
 * comprend pas la consigne pour l'IA, dont les exemples ne sont pas des repères envoyés.
 * `range` (UTF-16, dans `result.text`) limite aux repères entiers d'une sélection copiée.
 * Les repères du texte d'origine qui ne désignent rien dans la session sont écartés.
 */
export function sentPseudonyms(
  result: TransformResult,
  session: Session,
  range: { start: number; end: number } = { start: 0, end: result.text.length },
): string[] {
  const inside = (start: number, end: number) => start >= range.start && end <= range.end;
  const written = result.applied
    .filter((a) => a.operator === "pseudonymize" && inside(a.outputStart, a.outputEnd))
    .map((a) => a.replacement);
  // La zone d'un repère reconnu avale ses crochets : seul le repère lui-même doit être sélectionné.
  const tokenInside = (start: number, end: number): boolean => {
    const zone = result.text.slice(start, end);
    return inside(start + zone.search(/\p{L}/u), start + zone.search(/\d\D*$/) + 1);
  };
  // Repères déjà dans le texte collé et attribués par la session : remplacés au retour aussi.
  const carried = findTokens(result.text, session)
    .filter(
      (m) => (m.status === "known" || m.status === "ambiguous") && tokenInside(m.start, m.end),
    )
    .map((m) => m.canonical);
  return [...new Set([...written, ...carried])];
}

/** Vrai si le repère est celui d'une personne (`PERSONNE_001`). */
export const isPersonPseudonym = (pseudonym: string): boolean =>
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
  const glued: string[] = [];
  const missing: string[] = [];
  for (const pseudonym of distinct) {
    if (recognized.has(pseudonym)) found.push(pseudonym);
    else if (suspect.has(pseudonym)) deformed.push(pseudonym);
    // Écrit à l'identique mais collé à un mot : ni reconnu, ni à coup sûr absent.
    else if (new RegExp(`${pseudonym}(?!\\d)`, "i").test(response)) glued.push(pseudonym);
    else missing.push(pseudonym);
  }
  missing.sort((a, b) => Number(isPersonPseudonym(b)) - Number(isPersonPseudonym(a)));
  return { sent: distinct, found, deformed, glued, missing, unknown: [...names(result.unknown)] };
}
