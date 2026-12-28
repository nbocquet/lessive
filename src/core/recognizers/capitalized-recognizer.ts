/**
 * Noms par les majuscules, quand le NER est absent (#37, ADR 0006).
 *
 * Une suite de mots à majuscule initiale désigne souvent un nom propre, y compris un nom absent
 * des dictionnaires de prénoms. Le détecteur repère ces suites sur une même ligne, séparées
 * seulement par des espaces, avec des particules admises entre un premier mot et la suite
 * (« Charles de Gaulle », « Ursula von der Leyen »). Les mots exclus de la règle (`stopwords` :
 * mots outils, jours, mois, formules, titres) coupent une suite. Une suite qui suit directement
 * un mot de `notAfter` (« la Banque Cantonale », « Office Fédéral ») ou que suit un mot de
 * `notBefore` (« Alpimex SA ») n'est pas proposée.
 *
 * Scores, dérivés du score de base `s` de la règle :
 * - au moins deux mots, hors début de phrase : `s` ;
 * - au moins deux mots en début de phrase ou de ligne : `s - 0,1` ;
 * - suite entièrement en capitales (« RAPPEL IMPORTANT ») : `s - 0,25`.
 * Un mot seul n'est jamais proposé : lieux, marques et débuts de phrase seraient trop nombreux.
 * L'analyseur ajoute ensuite le contexte et la corroboration par les autres règles de personne
 * (`corroborate-capitalized.ts`) ; le détecteur lui-même ne connaît ni le NER ni les dictionnaires.
 */
import type {
  AnalysisContext,
  CapitalizedRule,
  Detection,
  EntityType,
  Language,
  Recognizer,
} from "../types/index.ts";
import { ABORT_CHECK_INTERVAL, assertInputLength, formatScore, throwIfAborted } from "./errors.ts";

/** Écart de score d'une suite en début de phrase ou de ligne. */
export const SENTENCE_START_PENALTY = 0.1;
/** Écart de score d'une suite entièrement en capitales. */
export const UPPERCASE_CAPITALIZED_PENALTY = 0.25;
/** Nombre maximal de particules consécutives dans un nom (« de la », « van der »). */
const MAX_PARTICLES = 3;

/** Mot : lettres, avec traits d'union et apostrophes internes (« Jean-Pierre », « d'Ormesson »). */
const WORD = /[\p{L}\p{M}]+(?:['’\-‐‑][\p{L}\p{M}]+)*/gu;
/** Article ou pronom élidé collé au mot qui suit : « d'Ormesson », « l'Europe ». */
const ELISION = /^([Qq]u|[Jj]usqu|[Ll]orsqu|[Pp]uisqu|[CcDdJjLlMmNnSsTt])['’](?=[\p{Lu}\p{Lt}])/u;
/** Seuls des espaces (deux au plus) séparent deux mots d'un même nom. */
const NAME_GAP = /^[ \u00A0\u202F\u2007\u2009\u200A\u3000]{1,2}$/;
/** Ponctuation ouvrante ou puce, ignorée pour décider d'un début de phrase. */
const OPENING = /[\s"'«“‘„‹([{\-‐‑–—•·*>]/u;
const LOWER = /\p{Ll}/u;
const UPPER_START = /^[\p{Lu}\p{Lt}]/u;

type Shape = "title" | "upper" | "other";

interface Token {
  /** Début du mot entier, élision comprise. */
  start: number;
  /** Début de la partie à majuscule (après une élision). */
  core: number;
  end: number;
  /** Forme de comparaison (minuscules, accents gardés) du mot entier et de sa partie à majuscule. */
  folded: string;
  foldedCore: string;
  /** Article ou pronom élidé, en minuscules (« d », « l »), s'il y en a un. */
  elision: string | null;
  shape: Shape;
}

/**
 * Forme de comparaison : minuscules, NFC, apostrophe droite. Les accents sont gardés : « à »
 * (préposition) ne doit pas se confondre avec « a » (article anglais).
 */
function fold(word: string): string {
  return word.normalize("NFC").toLowerCase().replace(/’/g, "'");
}

function shapeOf(core: string): Shape {
  if (!UPPER_START.test(core)) return "other";
  if (LOWER.test(core)) return "title";
  // Une seule lettre (« A », « I », initiale) n'est pas un élément de nom.
  return [...core.replace(/['’\-‐‑]/g, "")].length >= 2 ? "upper" : "other";
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    const word = m[0];
    const start = m.index;
    const elided = ELISION.exec(word);
    const offset = elided ? elided[0].length : 0;
    const core = word.slice(offset);
    tokens.push({
      start,
      core: start + offset,
      end: start + word.length,
      folded: fold(word),
      foldedCore: fold(core),
      elision: elided ? fold(elided[1] as string) : null,
      shape: shapeOf(core),
    });
  }
  return tokens;
}

function toSet(words: readonly string[]): Set<string> {
  return new Set(words.map((w) => fold(w.trim())).filter((w) => w.length > 0));
}

/**
 * Vrai si `pos` ouvre une phrase ou une ligne : seuls des espaces, guillemets, parenthèses ou
 * puces le séparent du début du texte, d'un saut de ligne ou d'une ponctuation finale. Un point
 * après une initiale (« J. ») ne termine pas une phrase.
 */
function atSentenceStart(text: string, pos: number): boolean {
  let i = pos - 1;
  while (i >= 0) {
    const c = text[i] as string;
    if (c === "\n" || c === "\r") return true;
    if (!OPENING.test(c)) break;
    i--;
  }
  if (i < 0) return true;
  const c = text[i] as string;
  if (c === "!" || c === "?" || c === "…") return true;
  if (c !== ".") return false;
  // Initiale : une seule majuscule précédée d'un séparateur (« J. Dupont »).
  const prev = text[i - 1];
  const beforePrev = text[i - 2];
  const initial =
    prev !== undefined &&
    UPPER_START.test(prev) &&
    (beforePrev === undefined || !/[\p{L}\p{M}]/u.test(beforePrev));
  return !initial;
}

/** Détecteur heuristique des noms par les majuscules (règle `kind: "capitalized"`). */
export class CapitalizedRecognizer implements Recognizer {
  readonly id: string;
  readonly packId: string;
  readonly supportedEntities: readonly EntityType[];
  readonly languages: readonly Language[] | "any";
  private readonly rule: CapitalizedRule;
  private readonly stopwords: Set<string>;
  private readonly particles: Set<string>;
  private readonly notAfter: Set<string>;
  private readonly notBefore: Set<string>;

  constructor(rule: CapitalizedRule, packId: string) {
    this.rule = rule;
    this.packId = packId;
    this.id = `${packId}/${rule.id}`;
    this.supportedEntities = [rule.entityType];
    this.languages =
      rule.languages === undefined || rule.languages === "any" ? "any" : rule.languages;
    this.notAfter = toSet(rule.notAfter);
    this.notBefore = toSet(rule.notBefore);
    // Les mots bloquants ne sont jamais eux-mêmes des éléments de nom.
    this.stopwords = new Set([...toSet(rule.stopwords), ...this.notAfter, ...this.notBefore]);
    // Une particule de plusieurs mots (« van der ») admet chacun de ses mots.
    this.particles = toSet(rule.particles.flatMap((p) => p.split(/\s+/)));
  }

  private isNameWord(t: Token): boolean {
    return (
      t.shape !== "other" && !this.stopwords.has(t.foldedCore) && !this.stopwords.has(t.folded)
    );
  }

  async analyze(text: string, ctx: AnalysisContext): Promise<Detection[]> {
    assertInputLength(text);
    throwIfAborted(ctx.signal);
    const tokens = tokenize(text);
    const out: Detection[] = [];
    const adjacent = (a: Token, b: Token) => NAME_GAP.test(text.slice(a.end, b.start));
    let steps = 0;
    const tick = () => {
      if (++steps % ABORT_CHECK_INTERVAL === 0) throwIfAborted(ctx.signal);
    };

    /** Suite qui commence au jeton `i` : mots à majuscule, et particules après le premier mot. */
    const scan = (i: number): { end: number; words: Token[] } => {
      const words: Token[] = [tokens[i] as Token];
      let j = i + 1;
      while (j < tokens.length) {
        tick();
        const prev = tokens[j - 1] as Token;
        const next = tokens[j] as Token;
        if (!adjacent(prev, next)) break;
        if (this.isNameWord(next)) {
          words.push(next);
          j++;
          continue;
        }
        if (words.length !== 1 || !this.particles.has(next.folded)) break;
        let k = j;
        while (
          k < tokens.length &&
          k - j < MAX_PARTICLES &&
          this.particles.has((tokens[k] as Token).folded) &&
          adjacent(tokens[k - 1] as Token, tokens[k] as Token)
        ) {
          k++;
        }
        const after = tokens[k];
        if (
          after === undefined ||
          !adjacent(tokens[k - 1] as Token, after) ||
          !this.isNameWord(after)
        ) {
          break;
        }
        words.push(after);
        j = k + 1;
      }
      return { end: j, words };
    };

    let i = 0;
    while (i < tokens.length) {
      tick();
      const first = tokens[i] as Token;
      if (!this.isNameWord(first)) {
        i++;
        continue;
      }
      const { end: j, words } = scan(i);
      const detection = this.score(text, tokens, i, j, words, ctx);
      if (detection) out.push(detection);
      let next = j;
      // « Rapport de Jean-Pierre de La Fontaine » : en début de phrase, un premier mot suivi d'une
      // particule est souvent un nom commun. La suite qui commence après la particule est aussi
      // proposée ; la résolution des conflits garde la mieux notée (corroborée, hors début de phrase).
      const second = words[1];
      if (
        second !== undefined &&
        first.elision === null &&
        atSentenceStart(text, first.start) &&
        tokens[i + 1] !== second
      ) {
        const k = tokens.indexOf(second, i + 1);
        const alt = scan(k);
        const other = this.score(text, tokens, k, alt.end, alt.words, ctx);
        if (other) out.push(other);
        next = Math.max(next, alt.end);
      }
      i = next;
    }
    return out;
  }

  /** Score et détection d'une suite, ou `null` si elle n'est pas proposée. */
  private score(
    text: string,
    tokens: readonly Token[],
    firstIndex: number,
    endIndex: number,
    words: readonly Token[],
    ctx: AnalysisContext,
  ): Detection | null {
    const first = words[0] as Token;
    const last = words[words.length - 1] as Token;
    // « la Banque Cantonale », « l'Europe », « Office Fédéral » : un groupe nominal.
    if (first.elision !== null && this.notAfter.has(first.elision)) return null;
    const before = tokens[firstIndex - 1];
    if (
      first.elision === null &&
      before !== undefined &&
      this.notAfter.has(before.foldedCore) &&
      NAME_GAP.test(text.slice(before.end, first.start))
    ) {
      return null;
    }
    // « Alpimex SA », « Riverside Analytics Ltd » : une organisation.
    const after = tokens[endIndex];
    if (
      after !== undefined &&
      this.notBefore.has(after.folded) &&
      NAME_GAP.test(text.slice(last.end, after.start))
    ) {
      return null;
    }
    const multi = words.length >= 2;
    const upper = words.every((w) => w.shape === "upper");
    const start = first.elision === null && atSentenceStart(text, first.start);
    // Un mot seul n'est pas proposé : trop de lieux, marques et débuts de phrase.
    if (!multi) return null;

    const base = this.rule.score;
    let score = base;
    const explanation = [
      `suite de ${words.length} ${words.length > 1 ? "mots" : "mot"} à majuscule, heuristique sans NER (score ${formatScore(base)})`,
    ];
    if (upper) {
      score -= UPPERCASE_CAPITALIZED_PENALTY;
      explanation.push(`entièrement en capitales (−${formatScore(UPPERCASE_CAPITALIZED_PENALTY)})`);
    } else if (start) {
      score -= SENTENCE_START_PENALTY;
      explanation.push(`en début de phrase (−${formatScore(SENTENCE_START_PENALTY)})`);
    }
    score = Math.max(0, Math.round(score * 1e6) / 1e6);
    return {
      id: ctx.nextId(),
      start: first.core,
      end: last.end,
      entityType: this.rule.entityType,
      score,
      recognizerId: this.id,
      packId: this.packId,
      source: "pattern",
      explanation,
    };
  }
}
