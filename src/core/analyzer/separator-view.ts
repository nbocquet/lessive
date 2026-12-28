/**
 * Vue de reconnaissance des identifiants aux séparateurs inhabituels (audit, constat 6).
 *
 * Le texte fourni reste intact (R7). Sur une copie, et pour les seules règles d'identifiants :
 * - les tirets Unicode (U+2010 à U+2015, U+2212, U+FE58, U+FE63, U+FF0D) et les espaces
 *   typographiques (U+2000 à U+200A, U+205F, U+3000) deviennent une espace ordinaire ;
 * - les caractères invisibles (trait d'union conditionnel U+00AD, U+200B à U+200D, U+2060,
 *   U+FEFF) sont retirés ;
 * - un seul saut de ligne entre un chiffre et le chiffre suivant devient une espace (ou disparaît
 *   après un point ou un tiret, déjà séparateurs) : « CH93 0076 2011⏎6238 5295 7 ».
 * Chaque unité de la vue garde son intervalle d'origine : une détection est rendue sur le texte
 * original, séparateurs compris, et l'aller-retour restitue le texte exact.
 */
import { AbortError } from "../recognizers/index.ts";
import type { TextRange } from "./url-query-view.ts";

export interface SeparatorView {
  text: string;
  originalRange(range: TextRange): TextRange;
  /** Vrai si l'intervalle de la vue traverse un caractère normalisé ou retiré. */
  crossesChange(range: TextRange): boolean;
}

const DASH_OR_SPACE = /[\u2010-\u2015\u2212\ufe58\ufe63\uff0d\u2000-\u200a\u205f\u3000]/;
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/;
const UNUSUAL =
  /[\u2010-\u2015\u2212\ufe58\ufe63\uff0d\u2000-\u200a\u205f\u3000\u00ad\u200b-\u200d\u2060\ufeff]/;
const SPLIT = /[0-9.-][ \t\u00a0\u202f]*(?:\r\n|\n|\r)[ \t\u00a0\u202f]*[0-9]/;
const HSPACE = /[ \t\u00a0\u202f]/;
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

/** Fin de la coupure de ligne qui commence en `i` (espaces compris), ou -1. */
function lineBreakEnd(text: string, i: number): number {
  let j = i;
  while (HSPACE.test(text[j] ?? "")) j++;
  if (text[j] === "\r") j += text[j + 1] === "\n" ? 2 : 1;
  else if (text[j] === "\n") j++;
  else return -1;
  while (HSPACE.test(text[j] ?? "")) j++;
  return isDigit(text[j]) ? j : -1;
}

/**
 * Vue normalisée, ou `null` si le texte ne contient rien à normaliser. Sans `joinLines`, les sauts
 * de ligne restent en place : deux identifiants sur deux lignes voisines ne se gênent pas.
 */
export function separatorView(
  original: string,
  signal?: AbortSignal,
  { joinLines = true }: { joinLines?: boolean } = {},
): SeparatorView | null {
  if (signal?.aborted) throw new AbortError();
  const normalized = original
    .replace(new RegExp(DASH_OR_SPACE.source, "g"), " ")
    .replace(new RegExp(INVISIBLE.source, "g"), "");
  const split = joinLines && SPLIT.test(normalized);
  if (!split && !UNUSUAL.test(original)) return null;

  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  /** Unité de la vue issue d'un remplacement, ou précédée d'un caractère retiré. */
  const replaced: boolean[] = [];
  const afterRemoval: boolean[] = [];
  let pendingRemoval = false;
  const push = (char: string, start: number, end: number, changed: boolean) => {
    parts.push(char);
    starts.push(start);
    ends.push(end);
    replaced.push(changed);
    afterRemoval.push(pendingRemoval);
    pendingRemoval = false;
  };

  let i = 0;
  while (i < original.length) {
    if (i % 1024 === 0 && signal?.aborted) throw new AbortError();
    const char = original[i]!;
    if (DASH_OR_SPACE.test(char)) {
      push(" ", i, i + 1, true);
      i++;
      continue;
    }
    if (INVISIBLE.test(char)) {
      pendingRemoval = true;
      i++;
      continue;
    }
    // Saut de ligne unique entre deux groupes de chiffres (après un chiffre, un point ou un tiret).
    let previousIndex = parts.length - 1;
    while (previousIndex >= 0 && HSPACE.test(parts[previousIndex]!)) previousIndex--;
    const previous = parts[previousIndex];
    if (split && (HSPACE.test(char) || char === "\n" || char === "\r") && previous !== undefined) {
      const end = /[0-9.-]/.test(previous) ? lineBreakEnd(original, i) : -1;
      if (end > 0) {
        if (isDigit(previous) && !HSPACE.test(parts[parts.length - 1] ?? ""))
          push(" ", i, end, true);
        else pendingRemoval = true;
        i = end;
        continue;
      }
    }
    push(char, i, i + 1, false);
    i++;
  }

  return {
    text: parts.join(""),
    originalRange({ start, end }) {
      return { start: starts[start] ?? original.length, end: ends[end - 1] ?? 0 };
    },
    crossesChange({ start, end }) {
      for (let k = start; k < end; k++) {
        if (replaced[k] || (k > start && afterRemoval[k])) return true;
      }
      return false;
    },
  };
}
