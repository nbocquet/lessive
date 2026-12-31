/**
 * Logique pure du NER : étiquettes, regroupement des jetons, reconstruction des positions,
 * segmentation des textes longs, dédoublonnage. Aucune dépendance à Transformers.js : tout se
 * teste avec des sorties de pipeline factices.
 *
 * Portage TypeScript des fonctions éprouvées du spike S1 (`tools/ner-eval/lib.mjs`).
 *
 * Positions (R7) : indices UTF-16 sur le texte original non modifié, fin exclue. La normalisation
 * de recherche se fait sur une copie, avec une table de correspondance des positions.
 */
import type { AnalysisContext, Detection, EntityType } from "../core/types/index.ts";
import { AbortError } from "../core/recognizers/index.ts";
import { filterContextualFalsePositives } from "./context-filter.ts";

/** Types d'entités que le NER sait produire. */
export type NerEntityType = Extract<EntityType, "PERSON" | "ORGANIZATION" | "LOCATION">;

// ---------------------------------------------------------------------------
// 1. Étiquettes
// ---------------------------------------------------------------------------

const LABEL_MAP: ReadonlyMap<string, NerEntityType> = new Map([
  ["PER", "PERSON"],
  ["PERS", "PERSON"],
  ["PERSON", "PERSON"],
  ["ORG", "ORGANIZATION"],
  ["ORGANIZATION", "ORGANIZATION"],
  ["ORGANISATION", "ORGANIZATION"],
  ["LOC", "LOCATION"],
  ["LOCATION", "LOCATION"],
  ["GPE", "LOCATION"],
]);

/** Retire un préfixe BIOES (`B-`, `I-`, `E-`, `S-`) d'une étiquette de modèle. */
export function stripPrefix(label: string): string {
  return /^[BIES]-/.test(label) ? label.slice(2) : label;
}

/** Étiquette du modèle vers un type Lessive ; `null` pour MISC, DATE, O ou tout type inconnu. */
export function mapLabel(label: unknown): NerEntityType | null {
  if (typeof label !== "string") return null;
  return LABEL_MAP.get(stripPrefix(label).toUpperCase()) ?? null;
}

// ---------------------------------------------------------------------------
// 2. Regroupement des jetons bruts
// ---------------------------------------------------------------------------

/** Jeton brut du pipeline `token-classification` sans agrégation. */
export interface RawToken {
  /** Étiquette du modèle (`B-PER`, `I-ORG`, `PER`…). */
  entity: string;
  /** Jeton décodé (`##pont` pour une continuation WordPiece). */
  word: string;
  score: number;
  /** Position du jeton dans la séquence ; les jetons écartés (`O`) laissent un trou. */
  index: number;
  /** Position dans le texte, seulement si elle est certaine (voir `anchorTokens`). */
  start?: number;
}

/** Groupe de jetons contigus formant une entité candidate. */
export interface TokenGroup {
  /** Étiquette sans préfixe (`PER`, `LOC`, `MISC`…). */
  label: string;
  /** Texte décodé, éventuellement en minuscules, sans accents ou avec des espaces en trop. */
  word: string;
  /** Moyenne des scores des jetons. */
  score: number;
  /**
   * Mots du groupe (continuations WordPiece rattachées au mot précédent). Sert à recouper un groupe
   * aux sauts de ligne du texte original ; absent, le groupe est traité d'un bloc.
   */
  parts?: readonly string[];
  /** `index` du premier et du dernier jeton ; absents, le groupe n'est jamais complété d'une lettre. */
  first?: number;
  last?: number;
  /** Position du premier jeton dans le texte, seulement si elle est certaine. */
  start?: number;
}

/**
 * Regroupe des jetons bruts par contiguïté d'`index`. On n'utilise pas l'agrégation de
 * Transformers.js : avec un étiquetage IO (`I-PER` sans `B-`), elle fusionne deux entités séparées
 * par d'autres mots.
 *
 * - un jeton `B-`/`S-`, ou d'un autre type, ouvre un nouveau groupe ;
 * - un jeton non contigu (`index` ≠ précédent + 1) ouvre un nouveau groupe ;
 * - une continuation WordPiece (`##x`) se rattache toujours au groupe contigu précédent ;
 * - SentencePiece ne marque pas les continuations : les jetons contigus de même type sont fusionnés.
 *   Les espaces sont ignorés ensuite par la recherche normalisée, donc « Du pont » retrouve « Dupont ».
 */
export function groupRawTokens(tokens: readonly RawToken[]): TokenGroup[] {
  interface Acc {
    label: string;
    word: string;
    parts: string[];
    scores: number[];
    first: number;
    last: number;
    start: number | undefined;
  }
  const groups: Acc[] = [];
  let prevIndex: number | null = null;
  let current: Acc | null = null;
  for (const t of tokens) {
    const label = stripPrefix(t.entity);
    const startsEntity = /^[BS]-/.test(t.entity);
    const contiguous = prevIndex !== null && t.index === prevIndex + 1;
    const wordPiece = t.word.startsWith("##");
    // « ▁ » : marqueur de début de mot de SentencePiece, parfois conservé par le décodeur.
    const piece = (wordPiece ? t.word.slice(2) : t.word).replace(/^▁/, "");
    if (
      current !== null &&
      contiguous &&
      (wordPiece || (!startsEntity && current.label === label))
    ) {
      current.word += wordPiece ? piece : ` ${piece}`;
      if (wordPiece) current.parts[current.parts.length - 1] += piece;
      else current.parts.push(piece);
      current.scores.push(t.score);
      current.last = t.index;
    } else {
      current = {
        label,
        word: piece,
        parts: [piece],
        scores: [t.score],
        first: t.index,
        last: t.index,
        start: t.start,
      };
      groups.push(current);
    }
    prevIndex = t.index;
  }
  return groups.map((g) => ({
    label: g.label,
    word: g.word,
    parts: g.parts,
    score: g.scores.reduce((a, b) => a + b, 0) / g.scores.length,
    first: g.first,
    last: g.last,
    ...(g.start === undefined ? {} : { start: g.start }),
  }));
}

// ---------------------------------------------------------------------------
// 3. Normalisation de recherche avec table de positions
// ---------------------------------------------------------------------------

const PUNCT_FOLD: Readonly<Record<string, string>> = {
  "’": "'",
  "‘": "'",
  ʼ: "'",
  "`": "'",
  "–": "-",
  "—": "-",
  "‑": "-",
  "‐": "-",
};

interface FoldedSearchText {
  /** Texte sans espaces, sans diacritiques, en minuscules, apostrophes et tirets unifiés. */
  norm: string;
  /** Pour chaque unité de `norm`, début de l'unité d'origine. */
  startMap: number[];
  /** Pour chaque unité de `norm`, fin (exclue) de l'unité d'origine. */
  endMap: number[];
}

/** Normalise pour la comparaison et mémorise, par unité, l'intervalle d'origine (R7). */
export function foldForSearch(text: string): FoldedSearchText {
  let norm = "";
  const startMap: number[] = [];
  const endMap: number[] = [];
  let idx = 0;
  // `for...of` itère par point de code ; `idx` avance en unités UTF-16.
  for (const ch of text) {
    const len = ch.length;
    if (!/\s/u.test(ch)) {
      const folded = (PUNCT_FOLD[ch] ?? ch).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      for (let k = 0; k < folded.length; k++) {
        norm += folded.charAt(k);
        startMap.push(idx);
        endMap.push(idx + len);
      }
    }
    idx += len;
  }
  return { norm, startMap, endMap };
}

// Lettres, chiffres et marques combinantes Unicode : pas de `\b` ASCII (accents, chiffres non latins).
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
const isWordChar = (c: string | undefined): boolean => c !== undefined && WORD_CHAR.test(c);

/** Premier indice `i` de `sorted` (croissant) tel que `sorted[i] >= value`, ou `sorted.length`. */
function lowerBound(sorted: readonly number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sorted[mid] as number) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------------------
// 4. Reconstruction des positions
// ---------------------------------------------------------------------------

/** Entité localisée dans un texte. */
export interface NerSpan {
  start: number;
  end: number;
  entityType: NerEntityType;
  score: number;
  /**
   * Réservé aux positions non alignées sur des frontières de mots. `locateGroups` n'en produit
   * plus : une occurrence à l'intérieur d'un mot est écartée (voir ci-dessous).
   */
  approximate: boolean;
}

export interface LocateResult {
  spans: NerSpan[];
  /** Groupes d'un type retenu dont le texte n'a pas été retrouvé. */
  unlocated: number;
}

const MARK = /\p{M}/u;

/** Avance `end` au-delà des marques combinantes (texte NFD) : l'accent suit sa lettre. */
function extendOverMarks(text: string, end: number): number {
  let e = end;
  while (e < text.length && MARK.test(text.charAt(e))) e++;
  return e;
}

const LINE_BREAK = /[\n\r\f\v\u0085\u2028\u2029]/u;
/** Un seul saut de ligne, entour\u00e9 d'espaces \u00e9ventuels (pas de ligne vide ni de paragraphe). */
const SINGLE_LINE_BREAK =
  /^[^\S\n\r\f\v\u0085\u2028\u2029]*(?:\r\n|[\n\r\f\v\u0085\u2028])[^\S\n\r\f\v\u0085\u2028\u2029]*$/u;
const HYPHEN = /[-\u2010\u2011]/u;

/**
 * Vrai si l'\u00e9cart `[prevEnd, next)` est un saut de ligne au milieu d'un mot \u00e0 trait d'union
 * (\u00ab Jean-\u23cePierre \u00bb) : la ligne pr\u00e9c\u00e9dente se termine par le tiret et rien d'autre que des espaces
 * et un seul saut de ligne ne s\u00e9pare les deux morceaux. On ne coupe pas le groupe \u00e0 cet endroit.
 */
function isHyphenatedWrap(text: string, prevEnd: number, next: number): boolean {
  return HYPHEN.test(text.charAt(prevEnd - 1)) && SINGLE_LINE_BREAK.test(text.slice(prevEnd, next));
}

/**
 * Intervalles `[début, fin)` d'un groupe trouvé à l'indice `found` de la copie normalisée, coupés
 * à chaque saut de ligne du texte original situé entre deux de ses mots.
 */
function splitAtLineBreaks(
  text: string,
  { startMap, endMap }: FoldedSearchText,
  found: number,
  g: TokenGroup,
): [number, number][] {
  const first = startMap[found] as number;
  const last = extendOverMarks(
    text,
    endMap[found + foldForSearch(g.word).norm.length - 1] as number,
  );
  const whole: [number, number][] = [[first, last]];
  if (g.parts === undefined || g.parts.length < 2 || !LINE_BREAK.test(text.slice(first, last))) {
    return whole;
  }
  const runs: [number, number][] = [];
  let offset = found;
  let runStart = -1;
  let prevEnd = -1;
  for (const part of g.parts) {
    const n = foldForSearch(part).norm.length;
    if (n === 0) continue;
    const s = startMap[offset] as number;
    const e = extendOverMarks(text, endMap[offset + n - 1] as number);
    offset += n;
    if (
      runStart !== -1 &&
      LINE_BREAK.test(text.slice(prevEnd, s)) &&
      !isHyphenatedWrap(text, prevEnd, s)
    ) {
      runs.push([runStart, prevEnd]);
      runStart = -1;
    }
    if (runStart === -1) runStart = s;
    prevEnd = e;
  }
  if (runStart !== -1) runs.push([runStart, prevEnd]);
  return runs;
}

// Lettre absente du vocabulaire du modèle : jamais une lettre ASCII nue (« u » + tréma compris).
const UNKNOWN = "(?:(?![\\x00-\\x7F])\\p{L}\\p{M}*|\\p{L}\\p{M}+){1,3}";
const ONLY_UNKNOWN = new RegExp(`^${UNKNOWN}$`, "u");
const UNKNOWN_BEFORE = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${UNKNOWN}$`, "u");
const UNKNOWN_AFTER = new RegExp(`^${UNKNOWN}(?![\\p{L}\\p{N}\\p{M}])`, "u");
/** Fenêtre de recherche des lettres inconnues en bord de mot. */
const UNKNOWN_LOOK = 12;

/** Texte sauté après un jeton inconnu : aucun caractère ASCII, sinon la position n'est pas sûre. */
const NO_ASCII = /^[^\p{ASCII}]*$/u;

/**
 * Position réelle des jetons (#98). `pieces` est le texte décodé de chaque jeton du segment, vide
 * pour un jeton spécial ou inconnu. Les morceaux sont relus bout à bout sur la copie normalisée ; un
 * écart n'est admis qu'après un jeton vide, et sans caractère ASCII. À la moindre discordance, les
 * jetons sont rendus sans position : `locateGroups` couvre alors toutes les occurrences possibles.
 */
export function anchorTokens(
  text: string,
  tokens: readonly RawToken[],
  pieces: readonly string[],
): readonly RawToken[] {
  const { norm, startMap, endMap } = foldForSearch(text);
  const starts: (number | undefined)[] = [];
  let at = 0;
  let gap = false;
  for (const piece of pieces) {
    const needle = foldForSearch(piece.replace(/^##|^▁/u, "")).norm;
    if (needle === "") {
      gap = true;
      starts.push(undefined);
      continue;
    }
    const found = gap ? norm.indexOf(needle, at) : norm.startsWith(needle, at) ? at : -1;
    if (found === -1) return tokens;
    const from = at === 0 ? 0 : (endMap[at - 1] as number);
    if (found > at && !NO_ASCII.test(text.slice(from, startMap[found]).replace(/\s/gu, ""))) {
      return tokens;
    }
    starts.push(startMap[found] as number);
    at = found + needle.length;
    gap = false;
  }
  if (at < norm.length && !NO_ASCII.test(norm.slice(at))) return tokens;
  if (tokens.some((t) => t.word !== pieces[t.index])) return tokens;
  return tokens.map((t) => {
    const start = starts[t.index];
    return start === undefined ? t : { ...t, start };
  });
}

/**
 * Lettres inconnues du modèle (#98). CamemBERT n'a pas de jeton pour « ü », « ö » ou « È » ;
 * Transformers.js saute le jeton inconnu : « Müller » arrive en deux groupes, « M » et « ller »,
 * et « Öztürk » sans sa première lettre. Pris seuls, ces morceaux sont au milieu d'un mot, donc
 * écartés, et le nom trouvé par le modèle était perdu.
 *
 * À partir du groupe `groups[at]`, trouvé à l'indice `found` de la copie normalisée, rattache les
 * groupes suivants de même étiquette séparés par un seul jeton manquant, si le texte ne porte entre
 * eux que des lettres non ASCII sans espace, puis ces mêmes lettres en début ou en fin de mot.
 * Renvoie `null` si rien n'est à compléter.
 */
function bridgeUnknownLetters(
  text: string,
  { norm, startMap, endMap }: FoldedSearchText,
  groups: readonly TokenGroup[],
  at: number,
  found: number,
): { group: TokenGroup; found: number; count: number } | null {
  const g = groups[at] as TokenGroup;
  if (g.first === undefined || g.last === undefined) return null;
  const parts = [...(g.parts ?? [g.word])];
  let from = found;
  let to = found + foldForSearch(g.word).norm.length;
  let last = g.last;
  let weight = g.last - g.first + 1;
  let score = g.score * weight;
  let count = 1;
  /** Ajoute `norm[a, b)` au bord du mot voisin. */
  const glue = (a: number, b: number, side: "start" | "end"): void => {
    const letters = norm.slice(a, b);
    if (side === "start") parts[0] = letters + (parts[0] as string);
    else parts[parts.length - 1] += letters;
  };

  for (let next = groups[at + 1]; next !== undefined; next = groups[at + count]) {
    if (next.label !== g.label || next.first !== last + 2 || next.last === undefined) break;
    const needle = foldForSearch(next.word).norm;
    const begin = endMap[to - 1] as number;
    let start = -1;
    for (let i = to + 1; i <= to + UNKNOWN_LOOK && start === -1; i++) {
      if (
        needle !== "" &&
        norm.startsWith(needle, i) &&
        ONLY_UNKNOWN.test(text.slice(begin, startMap[i]))
      ) {
        start = i;
      }
    }
    if (start === -1) break;
    glue(to, start, "end");
    const [head = "", ...rest] = next.parts ?? [next.word];
    parts[parts.length - 1] += head;
    parts.push(...rest);
    to = start + needle.length;
    const n = next.last - next.first + 1;
    score += next.score * n;
    weight += n;
    last = next.last;
    count++;
  }

  const s = startMap[from] as number;
  const before = UNKNOWN_BEFORE.exec(text.slice(Math.max(0, s - UNKNOWN_LOOK), s));
  if (before) {
    const i = lowerBound(startMap, s - before[0].length);
    glue(i, from, "start");
    from = i;
  }
  const e = extendOverMarks(text, endMap[to - 1] as number);
  const after = UNKNOWN_AFTER.exec(text.slice(e, e + UNKNOWN_LOOK));
  if (after) {
    const i = lowerBound(startMap, e + after[0].length);
    glue(to, i, "end");
  }
  if (count === 1 && !before && !after) return null;
  return {
    group: { label: g.label, word: parts.join(" "), parts, score: score / weight },
    found: from,
    count,
  };
}

/**
 * Retrouve les positions des groupes dans `text`. Transformers.js ne fournit ni `start` ni `end` :
 * le mot décodé (casse, accents et espaces possiblement altérés) est cherché à partir de la fin du
 * dernier groupe trouvé, sur une copie normalisée, puis ramené aux indices de l'original. On
 * ne retient qu'une occurrence alignée sur des frontières de mots (lettres, chiffres Unicode) : un
 * fragment trouvé à l'intérieur d'un mot (« b » dans « Objet », « BERT » dans « JPLAMBERT ») est
 * écarté et compté dans `unlocated`, plutôt que de couper le mot. Un groupe qui couvre un saut de
 * ligne du texte original est recoupé à ce saut : deux personnes de part et d'autre d'un paragraphe
 * ne forment pas une seule entité. Un mot à trait d'union renvoyé à la ligne (« Jean-⏎Pierre ») n'est pas recoupé.
 *
 * Un mot coupé par une lettre que le modèle ne connaît pas est recomposé (`bridgeUnknownLetters`),
 * en plus et jamais à la place : dans « Le code Ådelval est valide. Delval signe. », le morceau
 * « delval » peut venir des deux mots. Une première recherche ne retient que des mots entiers. Une
 * seconde admet les mots recomposés, à la position réelle du jeton si elle est certaine
 * (`anchorTokens`), sinon à la première possible. Les deux résultats sont réunis (`addSpans`) : dans
 * le doute, les deux occurrences sont couvertes.
 *
 * Tous les groupes, même ceux d'un type ignoré (MISC…), sont localisés pour faire avancer le curseur :
 * sans cela, un « Marc » ignoré ferait attribuer au « Marc » suivant la position du premier.
 */
export function locateGroups(text: string, groups: readonly TokenGroup[]): LocateResult {
  if (groups.length === 0) return { spans: [], unlocated: 0 };
  const folded = foldForSearch(text);
  const whole = searchGroups(text, folded, groups, false);
  // Sans lettre non ASCII, rien à recomposer.
  const bridged = /[^\p{ASCII}]/u.test(text) ? searchGroups(text, folded, groups, true) : whole;
  const unlocated = groups.filter(
    (g, i) => mapLabel(g.label) !== null && !whole.located.has(i) && !bridged.located.has(i),
  ).length;
  return {
    spans: bridged === whole ? whole.spans : addSpans(whole.spans, bridged.spans),
    unlocated,
  };
}

/**
 * Réunit deux jeux de positions sans rien retirer au premier. Deux intervalles de même type qui se
 * chevauchent n'en font qu'un ; un ajout d'un autre type n'est gardé que s'il contient en entier
 * ceux qu'il chevauche, sinon le dédoublonnage pourrait découvrir une partie du premier.
 */
function addSpans(base: readonly NerSpan[], added: readonly NerSpan[]): NerSpan[] {
  let out = [...base];
  for (const extra of added) {
    const touching = out.filter((s) => s.start < extra.end && extra.start < s.end);
    const covers = (s: NerSpan) => extra.start <= s.start && extra.end >= s.end;
    if (touching.some((s) => s.entityType !== extra.entityType && !covers(s))) continue;
    const same = touching.filter((s) => s.entityType === extra.entityType);
    out = out.filter((s) => !same.includes(s));
    out.push({
      ...extra,
      start: Math.min(extra.start, ...same.map((s) => s.start)),
      end: Math.max(extra.end, ...same.map((s) => s.end)),
      score: Math.max(extra.score, ...same.map((s) => s.score)),
    });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Une recherche des groupes dans l'ordre du texte ; `bridge` admet les mots recomposés. */
function searchGroups(
  text: string,
  folded: FoldedSearchText,
  groups: readonly TokenGroup[],
  bridge: boolean,
): { spans: NerSpan[]; located: Set<number> } {
  const { norm, startMap, endMap } = folded;
  const spans: NerSpan[] = [];
  /** Indices des groupes retrouvés, seuls ou recomposés. */
  const located = new Set<number>();
  let cursor = 0;

  for (let at = 0; at < groups.length; at++) {
    let g = groups[at] as TokenGroup;
    const entityType = mapLabel(g.label);
    const needle = foldForSearch(g.word).norm;
    if (needle === "") continue;
    const anchor = bridge ? g.start : undefined;
    const from = lowerBound(startMap, anchor ?? cursor);
    let found = -1;
    let length = needle.length;
    let count = 1;
    const aligned = (i: number, n: number): boolean =>
      !isWordChar(text[(startMap[i] as number) - 1]) &&
      !isWordChar(text[extendOverMarks(text, endMap[i + n - 1] as number)]);
    for (let i = norm.indexOf(needle, from); i !== -1; i = norm.indexOf(needle, i + 1)) {
      if (anchor !== undefined && i !== from) break;
      if (aligned(i, needle.length)) {
        found = i;
        break;
      }
      const bridged = bridge ? bridgeUnknownLetters(text, folded, groups, at, i) : null;
      if (bridged === null) continue;
      const n = foldForSearch(bridged.group.word).norm.length;
      if (!aligned(bridged.found, n)) continue;
      found = bridged.found;
      length = n;
      g = bridged.group;
      count = bridged.count;
      break;
    }
    if (found === -1) continue;
    for (let k = 0; k < count; k++) located.add(at + k);
    at += count - 1;
    cursor = extendOverMarks(text, endMap[found + length - 1] as number);
    if (entityType !== null) {
      for (const [start, end] of splitAtLineBreaks(text, folded, found, g)) {
        spans.push({ start, end, entityType, score: g.score, approximate: false });
      }
    }
  }
  return { spans, located };
}

// ---------------------------------------------------------------------------
// 5. Segmentation des textes longs
// ---------------------------------------------------------------------------

export interface Segment {
  /** Position du segment dans le texte complet. */
  offset: number;
  text: string;
}

export const DEFAULT_SEGMENT_CHARS = 1000;
export const DEFAULT_SEGMENT_OVERLAP = 100;

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/u.test(c);
const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** Fin de segment : de préférence après une fin de phrase, sinon après un espace. */
function findSegmentEnd(text: string, start: number, hardEnd: number, minEnd: number): number {
  let firstSpaceCut = -1;
  for (let j = hardEnd; j >= minEnd; j--) {
    if (!isSpace(text[j - 1])) continue;
    if (firstSpaceCut === -1) firstSpaceCut = j;
    if (text[j - 1] === "\n") return j;
    let k = j - 1;
    while (k > start && isSpace(text[k - 1])) k--;
    if (/[.!?…]/.test(text[k - 1] ?? "")) return j;
  }
  if (firstSpaceCut !== -1) return firstSpaceCut;
  // Aucune coupure propre : coupe franche, sans séparer une paire de substitution.
  return isHighSurrogate(text.charCodeAt(hardEnd - 1)) ? hardEnd - 1 : hardEnd;
}

/** Début du segment suivant : premier début de mot à partir de `target`, avant `end`. */
function findNextStart(text: string, target: number, end: number): number {
  for (let j = target; j < end; j++) {
    if (j === 0 || (isSpace(text[j - 1]) && !isSpace(text[j]))) return j;
  }
  return isLowSurrogate(text.charCodeAt(target)) ? target + 1 : target;
}

/**
 * Découpe `text` en segments d'au plus `maxChars` unités UTF-16, sur des frontières de phrases
 * quand c'est possible, avec un recouvrement d'environ `overlap` unités pour qu'une entité à
 * cheval sur une frontière soit entière dans l'un des segments. Un texte assez court donne un
 * seul segment, identique au texte.
 */
export function segmentText(
  text: string,
  maxChars: number = DEFAULT_SEGMENT_CHARS,
  overlap: number = DEFAULT_SEGMENT_OVERLAP,
): Segment[] {
  if (!Number.isInteger(maxChars) || maxChars < 20) {
    throw new RangeError("La taille de segment doit être un entier d'au moins 20.");
  }
  const lap = Math.max(0, Math.min(Math.floor(overlap), Math.floor(maxChars / 3)));
  if (text.length <= maxChars) return text.length === 0 ? [] : [{ offset: 0, text }];

  const segments: Segment[] = [];
  let start = 0;
  for (;;) {
    const hardEnd = Math.min(start + maxChars, text.length);
    const end =
      hardEnd === text.length
        ? hardEnd
        : findSegmentEnd(text, start, hardEnd, start + Math.floor(maxChars / 2));
    segments.push({ offset: start, text: text.slice(start, end) });
    if (end >= text.length) break;
    // lap <= maxChars / 3 et end >= start + maxChars / 2 : le début avance toujours.
    start = findNextStart(text, end - lap, end);
  }
  return segments;
}

// ---------------------------------------------------------------------------
// 6. Dédoublonnage
// ---------------------------------------------------------------------------

/**
 * Supprime les chevauchements entre entités venant de segments voisins : à chevauchement, on garde
 * la plus longue, puis celle de meilleur score, puis la plus à gauche. Résultat trié par `start`.
 */
export function dedupeSpans<T extends { start: number; end: number; score: number }>(
  spans: readonly T[],
): T[] {
  const byPriority = [...spans].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || b.score - a.score || a.start - b.start,
  );
  // Retenus : intervalles disjoints, donc triés à la fois par début et par fin.
  const kept: T[] = [];
  const ends: number[] = [];
  for (const s of byPriority) {
    const i = lowerBound(ends, s.start + 1);
    const next = kept[i];
    if (next !== undefined && next.start < s.end) continue;
    kept.splice(i, 0, s);
    ends.splice(i, 0, s.end);
  }
  return kept;
}

// ---------------------------------------------------------------------------
// 7. Analyse d'un texte complet
// ---------------------------------------------------------------------------

/** Classifieur : sortie brute du pipeline pour un segment (async). */
export type Classifier = (text: string) => Promise<readonly RawToken[]>;

export interface SegmentedOptions {
  maxChars?: number;
  overlap?: number;
  /** Score moyen minimal d'une entité (défaut 0). */
  minScore?: number;
  signal?: AbortSignal;
  /**
   * Nombre de jetons du modèle pour un texte, jetons spéciaux compris. Avec `maxTokens`, un segment
   * qui dépasse est redécoupé avant d'être classé : le pipeline tronquerait sinon la fin du segment
   * sans le dire, et les entités qui s'y trouvent seraient perdues.
   */
  countTokens?: (text: string) => number;
  /** Texte décodé de chaque jeton d'un segment, dans l'ordre : sert à ancrer les jetons. */
  tokenPieces?: (text: string) => readonly string[];
  /** Jetons acceptés par le modèle en un appel, jetons spéciaux compris (512 pour CamemBERT). */
  maxTokens?: number;
}

/** Plus petit segment redécoupé : 20 unités tiennent toujours dans la fenêtre d'un modèle. */
const MIN_SEGMENT_CHARS = 20;

/**
 * Segments qui tiennent dans la fenêtre du modèle. Un segment trop dense (journaux, identifiants,
 * empreintes, emojis) est redécoupé, avec recouvrement, à une taille proportionnelle à son excès.
 */
export function fitSegments(
  segment: Segment,
  countTokens: (text: string) => number,
  maxTokens: number,
  overlap: number = DEFAULT_SEGMENT_OVERLAP,
): Segment[] {
  const length = segment.text.length;
  const tokens = countTokens(segment.text);
  if (tokens <= maxTokens || length <= MIN_SEGMENT_CHARS) {
    if (tokens > maxTokens) {
      throw new Error("Segment trop dense pour la fenêtre du modèle NER.");
    }
    return [segment];
  }
  const target = Math.floor((length * maxTokens * 0.9) / tokens);
  const maxChars = Math.max(MIN_SEGMENT_CHARS, Math.min(length - 1, target));
  // Recouvrement dense : ne pas avancer au mot suivant, qui pourrait être au milieu du nom.
  const stride = Math.max(1, Math.min(Math.floor(maxChars / 3), maxChars - overlap));
  const parts: Segment[] = [];
  for (let start = 0; start < length; start += stride) {
    const end = Math.min(length, start + maxChars);
    parts.push(
      ...fitSegments(
        { offset: segment.offset + start, text: segment.text.slice(start, end) },
        countTokens,
        maxTokens,
        overlap,
      ),
    );
    if (end === length) break;
  }
  return parts;
}

/**
 * Rend la main à la boucle d'événements : les messages (annulation) peuvent être traités.
 *
 * Sous Node, `setImmediate` laisse passer les entrées/sorties en attente sans l'attente minimale
 * de 1 ms de `setTimeout(0)`, qui s'ajoute sinon à chaque segment. Navigateurs et workers n'ont pas
 * `setImmediate` : ils gardent `setTimeout(0)`. La présence de la fonction est testée à chaque appel.
 */
export function yieldToEventLoop(): Promise<void> {
  const immediate = (globalThis as { setImmediate?: (callback: () => void) => unknown })
    .setImmediate;
  return new Promise((resolve) => {
    if (typeof immediate === "function") immediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/**
 * Segmente, classe chaque segment, localise les entités, recale les positions sur le texte complet
 * et dédoublonne le recouvrement. Vérifie `signal` entre les segments (levée d'`AbortError`).
 * Avec `countTokens` et `maxTokens`, aucun segment ne dépasse la fenêtre du modèle.
 */
export async function recognizeSegments(
  text: string,
  classify: Classifier,
  options: SegmentedOptions = {},
): Promise<NerSpan[]> {
  const { signal, minScore = 0, countTokens, maxTokens, tokenPieces } = options;
  const all: NerSpan[] = [];
  for (const segment of segmentText(text, options.maxChars, options.overlap)) {
    if (signal?.aborted) throw new AbortError();
    if (segment.text.trim() === "") continue;
    const parts =
      countTokens && maxTokens
        ? fitSegments(segment, countTokens, maxTokens, options.overlap)
        : [segment];
    for (const part of parts) {
      if (signal?.aborted) throw new AbortError();
      if (part.text.trim() === "") continue;
      const raw = await classify(part.text);
      // La position ne sert qu'aux mots recomposés, donc aux textes avec des lettres non ASCII.
      const tokens =
        tokenPieces && raw.length > 0 && /[^\p{ASCII}]/u.test(part.text)
          ? anchorTokens(part.text, raw, tokenPieces(part.text))
          : raw;
      const { spans } = locateGroups(part.text, groupRawTokens(tokens));
      for (const s of spans) {
        if (s.score < minScore) continue;
        all.push({ ...s, start: s.start + part.offset, end: s.end + part.offset });
      }
      await yieldToEventLoop();
    }
  }
  if (signal?.aborted) throw new AbortError();
  return filterContextualFalsePositives(text, dedupeSpans(all));
}

// ---------------------------------------------------------------------------
// 8. Detections
// ---------------------------------------------------------------------------

/** Score à la française (0,93), pour les explications. */
function formatScore(score: number): string {
  return String(Math.round(score * 100) / 100).replace(".", ",");
}

/** Détections du contrat `src/core`. L'explication ne contient jamais la valeur détectée (R5). */
export function buildDetections(
  spans: readonly NerSpan[],
  modelId: string,
  nextId: AnalysisContext["nextId"],
): Detection[] {
  return spans.map((s) => ({
    id: nextId(),
    start: s.start,
    end: s.end,
    entityType: s.entityType,
    score: s.score,
    recognizerId: `ner/${modelId}`,
    packId: "ner",
    source: "ner",
    explanation: [
      `Modèle NER ${modelId} : ${s.entityType}, score moyen ${formatScore(s.score)}` +
        (s.approximate ? " (position approximative)" : ""),
    ],
  }));
}

// ---------------------------------------------------------------------------
// 9. Progression du chargement
// ---------------------------------------------------------------------------

/** Événement de progression de Transformers.js (sous-ensemble utile). */
export interface LoadProgressEvent {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
}

/**
 * Agrège la progression par fichier en une valeur 0..1 croissante. Les fichiers apparaissent au fil
 * du chargement : la valeur est bornée par le maximum déjà atteint pour ne jamais reculer.
 */
export function createProgressTracker(): (event: LoadProgressEvent) => number | null {
  const files = new Map<string, { loaded: number; total: number }>();
  let best = 0;
  return (event) => {
    if (event.file === undefined) return null;
    if (event.status === "progress" && event.total !== undefined && event.loaded !== undefined) {
      files.set(event.file, { loaded: event.loaded, total: event.total });
    } else if (event.status === "done") {
      const known = files.get(event.file);
      if (known) files.set(event.file, { loaded: known.total, total: known.total });
    } else {
      return null;
    }
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    if (total <= 0) return null;
    // 0,99 au plus : 1 est réservé à la fin effective du chargement.
    best = Math.max(best, Math.min(0.99, loaded / total));
    return best;
  };
}
