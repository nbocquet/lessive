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

/** Même normalisation pour la production et la lecture anticipée. */
function normalizedChar(char: string): string {
  return DASH_OR_SPACE.test(char) ? " " : INVISIBLE.test(char) ? "" : char;
}

/** Chaque région inspectée est mémorisée, même quand aucune jointure ne convient. */
function lineBreakEnd(text: string, i: number): { end: number; join: boolean } {
  let j = i;
  let lineBreaks = 0;
  while (j < text.length) {
    const char = normalizedChar(text[j]!);
    if (char === "" || HSPACE.test(char)) {
      j++;
      continue;
    }
    if ((char === "\n" || char === "\r") && lineBreaks === 0) {
      lineBreaks++;
      j += char === "\r" && text[j + 1] === "\n" ? 2 : 1;
      continue;
    }
    break;
  }
  return { end: j, join: lineBreaks === 1 && isDigit(text[j]) };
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
  const split = joinLines && /[\r\n]/.test(original);
  if (!split && !UNUSUAL.test(original)) return null;
  if (!UNUSUAL.test(original) && !SPLIT.test(original)) return null;

  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  /** Unité de la vue issue d'un remplacement, ou précédée d'un caractère retiré. */
  const replaced: boolean[] = [];
  const afterRemoval: boolean[] = [];
  let pendingRemoval = false;
  let previous: string | undefined;
  let inspectedUntil = -1;
  const push = (char: string, start: number, end: number, changed: boolean) => {
    parts.push(char);
    if (!HSPACE.test(char)) previous = char;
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
    const normalized = normalizedChar(char);
    // Une lecture anticipée ne doit jamais rescanner un long suffixe du même groupe.
    if (
      split &&
      i >= inspectedUntil &&
      previous !== undefined &&
      /[0-9.-]/.test(previous) &&
      (normalized === "" || HSPACE.test(normalized) || char === "\n" || char === "\r")
    ) {
      const look = lineBreakEnd(original, i);
      inspectedUntil = Math.max(i + 1, look.end);
      if (look.join) {
        if (isDigit(previous) && !HSPACE.test(parts[parts.length - 1] ?? ""))
          push(" ", i, look.end, true);
        else pendingRemoval = true;
        i = look.end;
        continue;
      }
    }
    if (normalized === "") {
      pendingRemoval = true;
      i++;
      continue;
    }
    if (normalized !== char) {
      push(normalized, i, i + 1, true);
      i++;
      continue;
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
