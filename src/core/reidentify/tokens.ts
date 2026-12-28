import type { EntityType, Session } from "../types/index.ts";
import { InMemorySession } from "../mapping/session.ts";
import { formatPseudonym } from "../mapping/pseudonym.ts";
import { typeOfWord, WORD_ALTERNATION } from "./words.ts";

/**
 * Analyseur tolérant de jetons (format A, `PERSONNE_001`), porté de
 * `tools/token-bench/analyzer.mjs`. Fonction pure : aucune valeur d'origine n'est
 * lue ni renvoyée, seulement des positions et des pseudonymes canoniques.
 *
 * Variantes reconnues : casse, espace / tiret / `\_` à la place du tiret bas,
 * zéros de tête absents ou en trop, crochets ajoutés (avalés dans la zone),
 * type traduit en anglais, possessif ou pluriel anglais accolé (laissé en
 * place), jeton coupé par un seul retour à la ligne.
 *
 * Garde-fous : jamais à l'intérieur d'un mot ; `PERSONNE_1` ≠ `PERSONNE_10` ;
 * une forme sans tiret bas exige le type en majuscules (« la personne 2 » n'est
 * pas un jeton).
 *
 * Un repère trouvé dans un texte d'origine (voir `findPseudonymsInOriginal`)
 * sans être attribué est réservé dans la session : à la réidentification, il a
 * le statut `original` et n'est jamais remplacé. Un repère déjà attribué garde
 * sa personne (voir `PseudonymReserver`).
 */

export type TokenStatus = "known" | "unknown" | "ambiguous" | "original";

export interface TokenMatch {
  /** Début de la zone à remplacer (UTF-16, inclus), crochets ajoutés compris. */
  start: number;
  /** Fin de la zone à remplacer (UTF-16, exclue). */
  end: number;
  /** Pseudonyme sous sa forme canonique (`PERSONNE_001`). */
  canonical: string;
  /** Entité désignée, si le jeton est connu. */
  entityId?: string;
  status: TokenStatus;
}

const WS = "[ \\t\\u00a0\\u202f]";
const SPACE = `(?:${WS}+|${WS}*\\r?\\n${WS}*)`; // espaces, ou un seul retour à la ligne
const DASH = "\\\\?[_\\-\\u2010-\\u2015\\u2212]"; // _ - ‐ – — − , éventuellement échappé
const SEP = `(?:(?:${SPACE})?${DASH}(?:${SPACE})?|${SPACE})`;
const TOKEN_RE = new RegExp(`(${WORD_ALTERNATION})(${SEP})(\\d+)`, "giu");

const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** Frontière gauche : pas de lettre/chiffre avant (les `_` markdown sont franchis). */
function leftOk(text: string, i: number): boolean {
  let j = i - 1;
  while (j >= 0 && text[j] === "_") j--;
  return !(j >= 0 && isWordChar(text[j]));
}

/** Frontière droite : pas de lettre/chiffre après (les `_` markdown sont franchis). */
function rightOk(text: string, i: number): boolean {
  const n = text[i];
  if (n === undefined) return true;
  if (isWordChar(n)) return false;
  if (n === "_") {
    let j = i;
    while (text[j] === "_") j++;
    return !isWordChar(text[j]);
  }
  return true;
}

const SUFFIX_RE = /^(?:['’]s|s)(?![\p{L}\p{N}])/iu;

/** Possessif ou pluriel anglais accolé : `'s`, `s`. */
function hasSuffix(text: string, i: number): boolean {
  return SUFFIX_RE.test(text.slice(i, i + 4));
}

// Crochets « autour » : avalés seulement s'ils sont en nombre égal et de la
// même famille de chaque côté. Les guillemets et astérisques ne sont jamais avalés.
const OPEN_RE = /((?:\\?\[)+|\\?\{|⟦|〚)[ \t]*$/u;
const CLOSE_RE = /^[ \t]*((?:\\?\])+|\\?\}|⟧|〛)/u;
const OPENER_FAMILY: Record<string, string> = { "[": "[", "{": "{", "⟦": "⟦", "〚": "〚" };
const CLOSER_FAMILY: Record<string, string> = { "]": "[", "}": "{", "⟧": "⟦", "〛": "〚" };

function bracketInfo(raw: string, families: Record<string, string>) {
  const bare = raw.replace(/\\/g, "");
  return { family: families[bare[0] ?? ""], count: bare.length };
}

function wrapAround(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } | undefined {
  const before = OPEN_RE.exec(text.slice(Math.max(0, start - 16), start));
  const after = CLOSE_RE.exec(text.slice(end, end + 16));
  if (!before || !after) return undefined;
  const o = bracketInfo(before[1] ?? "", OPENER_FAMILY);
  const c = bracketInfo(after[1] ?? "", CLOSER_FAMILY);
  if (o.family === undefined || o.family !== c.family || o.count !== c.count) return undefined;
  return { start: start - before[0].length, end: end + after[0].length };
}

function isAmbiguous(session: Session, pseudonym: string): boolean {
  return session instanceof InMemorySession && session.isAmbiguousPseudonym(pseudonym);
}

function isReserved(session: Session, pseudonym: string): boolean {
  return session instanceof InMemorySession && session.isReservedPseudonym(pseudonym);
}

function isStrictOnly(session: Session, pseudonym: string): boolean {
  return session instanceof InMemorySession && session.isStrictOnlyPseudonym(pseudonym);
}

/** Forme de repère repérée dans un texte, sans statut (positions UTF-16). */
export interface TokenCandidate {
  start: number;
  end: number;
  /** Repère canonique désigné (`PERSONNE_001`). */
  canonical: string;
  /** Vrai si la forme écrite contient un tiret bas (`PERSONNE_001`, `PERSON_1`). */
  underscore: boolean;
}

/**
 * Parcourt les jetons de `text`. `accept(canonical, strict)` dit si une forme
 * convient : `strict` est vrai pour une forme admise même sans entité connue
 * (tiret bas, ou type en majuscules et zéros de tête).
 */
function scanTokens(
  text: string,
  accept: (canonical: string, strict: boolean, tolerant: boolean) => boolean,
): TokenCandidate[] {
  const found: TokenCandidate[] = [];
  let cursor = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const [core, word = "", sep = "", digits = ""] = m;
    const coreStart = m.index;
    const coreEnd = coreStart + core.length;
    const entityType: EntityType | undefined = typeOfWord(word);
    const n = Number(digits);
    // Un numéro trop long n'a pas d'écriture canonique (`1e+23`) : ce n'est pas un repère.
    if (!entityType || !Number.isSafeInteger(n)) continue;
    const canonical = formatPseudonym(entityType, n);

    const allCaps = word === word.toUpperCase();
    const hasUnderscore = sep.includes("_");
    const hasSpace = /\s/.test(sep);
    const isDash = !hasUnderscore && /[-\u2010-\u2015\u2212]/.test(sep);
    // Règle anti faux positifs : « la personne 2 », « lieu - 2024 », « Person 1 »…
    const tolerant = hasUnderscore || (isDash ? allCaps || !hasSpace : allCaps);
    const strict = hasUnderscore || (allCaps && digits.length > 1 && digits.startsWith("0"));
    if (!accept(canonical, strict, tolerant)) continue;

    const wrap = wrapAround(text, coreStart, coreEnd);
    let start = coreStart;
    let end = coreEnd;
    if (wrap) {
      start = wrap.start;
      end = wrap.end;
    } else if (!leftOk(text, coreStart)) {
      continue;
    } else if (!hasSuffix(text, end) && !rightOk(text, end)) {
      continue;
    }
    if (start < cursor) continue; // chevauchement avec le jeton précédent
    cursor = end;
    found.push({ start, end, canonical, underscore: hasUnderscore });
  }
  return found;
}

/**
 * Trouve les jetons du format A et leurs variantes dans `text`.
 * Les correspondances sont triées par position et ne se chevauchent pas.
 */
export function findTokens(text: string, session: Session): TokenMatch[] {
  const cache = new Map<string, { status: TokenStatus; entityId?: string }>();
  const lookup = (canonical: string) => {
    let hit = cache.get(canonical);
    if (!hit) {
      const entity = session.byPseudonym(canonical);
      if (isReserved(session, canonical)) hit = { status: "original" };
      else if (entity) hit = { status: "known", entityId: entity.id };
      else if (isAmbiguous(session, canonical)) hit = { status: "ambiguous" };
      else hit = { status: "unknown" };
      cache.set(canonical, hit);
    }
    return hit;
  };
  // Un jeton inconnu doit avoir une forme stricte ; un jeton connu, ambigu ou
  // réservé admet les variantes tolérantes.
  return scanTokens(text, (canonical, strict, tolerant) =>
    lookup(canonical).status === "unknown" ? strict : tolerant,
  ).map(({ underscore, ...c }) => {
    const hit = lookup(c.canonical);
    // Repère déjà attribué, retrouvé sans tiret bas dans un texte collé (`URL 2`) : cette
    // forme peut être du texte ordinaire, elle n'est plus remplacée.
    if (hit.status === "known" && !underscore && isStrictOnly(session, c.canonical)) {
      return { ...c, status: "original" as const };
    }
    const { status, entityId } = hit;
    return entityId === undefined ? { ...c, status } : { ...c, entityId, status };
  });
}

/**
 * Repères (formes stricte et tolérantes) déjà écrits dans un texte d'origine,
 * avant toute transformation. Un numéro non attribué doit être réservé : sinon
 * une entité le recevrait, et la réidentification remplacerait le repère
 * d'origine par une vraie valeur. Les formes recouvertes par une des `detections` (elles seront
 * remplacées) sont omises. Positions UTF-16 dans `text` (R7).
 */
export function findPseudonymsInOriginal(
  text: string,
  detections: readonly { start: number; end: number }[] = [],
): TokenCandidate[] {
  const overlaps = overlapChecker(detections);
  return scanTokens(text, (_canonical, _strict, tolerant) => tolerant).filter(
    (c) => !overlaps(c.start, c.end),
  );
}

/**
 * Teste en temps linéaire si des zones, demandées par début croissant,
 * recouvrent un des `intervals` (fusionnés au préalable) : un texte rempli de
 * repères et de détections ne coûte pas un produit des deux.
 */
function overlapChecker(
  intervals: readonly { start: number; end: number }[],
): (start: number, end: number) => boolean {
  const merged: { start: number; end: number }[] = [];
  for (const iv of [...intervals].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else merged.push({ start: iv.start, end: iv.end });
  }
  let i = 0;
  return (start, end) => {
    while (i < merged.length && merged[i]!.end <= start) i++;
    const current = merged[i];
    return current !== undefined && current.start < end && start < current.end;
  };
}

// Forme déformée possible : type, éventuellement au pluriel, séparateurs y
// compris invisibles (U+200B-U+200D, U+2060, U+FEFF, U+00AD), numéro, lettres accolées.
const SUSPECT_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${WORD_ALTERNATION})(?:E?S)?[\\s_\\-\\u2010-\\u2015\\u2212\\\\\\u200b-\\u200d\\u2060\\ufeff\\u00ad.:#]*(\\d+)\\p{L}*`,
  "giu",
);

/**
 * Formes qui ressemblent à un repère de la session sans être reconnues par
 * `findTokens` (`PERSONNES_001`, `PERSONNE_001e`, `Person 1`, espace
 * invisible…). Elles ne sont jamais remplacées : seulement signalées, hors des
 * zones déjà reconnues (`matches`). Pour ne pas relever « la personne 2 » d'un
 * texte ordinaire, le type ne doit pas être tout en minuscules et le numéro
 * doit être attribué dans la session.
 */
export function findSuspectTokens(
  text: string,
  session: Session,
  matches: readonly TokenMatch[],
): TokenCandidate[] {
  const found: TokenCandidate[] = [];
  const overlaps = overlapChecker(matches);
  for (const m of text.matchAll(SUSPECT_RE)) {
    const [whole, word = "", digits = ""] = m;
    const start = m.index;
    const end = start + whole.length;
    if (overlaps(start, end)) continue;
    const entityType = typeOfWord(word);
    // Tout en minuscules (« la personne 2 ») : texte ordinaire, pas un repère déformé.
    const n = Number(digits);
    if (!entityType || word === word.toLowerCase() || !Number.isSafeInteger(n)) continue;
    const canonical = formatPseudonym(entityType, n);
    if (!session.byPseudonym(canonical) && !isAmbiguous(session, canonical)) continue;
    found.push({ start, end, canonical, underscore: false });
  }
  return found;
}
