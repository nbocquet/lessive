/**
 * Préparation de l'aperçu de réidentification (T5.6). Logique pure, sans DOM.
 *
 * Le texte réidentifié contient de nouveau des données personnelles : il ne sert
 * qu'à l'affichage (nœuds de texte) et à la copie, jamais à un journal (R5). Les
 * listes de jetons laissés tels quels ne portent que des pseudonymes.
 */
import {
  isPersonPseudonym,
  maybeSamePerson,
  type ReidentifyResult,
  type TokenBalance,
} from "../../core/index.ts";
import type { SentSnapshot, SentToken } from "../sent-tokens.ts";

export interface PreviewSegment {
  text: string;
  /** Pseudonyme remplacé ; absent pour le texte inchangé. */
  pseudonym?: string;
}

export interface LeftTokenGroup {
  pseudonym: string;
  occurrences: number;
}

export interface ReidPreview {
  segments: PreviewSegment[];
  /** Nombre de jetons remplacés (occurrences). */
  replacedCount: number;
  /** Nombre d'entités distinctes remises. */
  entityCount: number;
  unknown: LeftTokenGroup[];
  ambiguous: LeftTokenGroup[];
  unknownCount: number;
  ambiguousCount: number;
  /** Repères déjà présents dans le texte d'origine, laissés tels quels. */
  original: LeftTokenGroup[];
  originalCount: number;
  /** Repères déjà attribués, retrouvés dans un texte collé : remplacés, à vérifier. */
  pasted: LeftTokenGroup[];
  pastedCount: number;
  /** Formes qui ressemblent à un repère sans être reconnues, laissées telles quelles. */
  suspect: LeftTokenGroup[];
  suspectCount: number;
  /** Repères précédés d'une civilité incompatible avec la personne, laissés tels quels. */
  civility: LeftTokenGroup[];
  civilityCount: number;
}

function group(tokens: readonly { pseudonym: string }[]): LeftTokenGroup[] {
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t.pseudonym, (counts.get(t.pseudonym) ?? 0) + 1);
  return [...counts].map(([pseudonym, occurrences]) => ({ pseudonym, occurrences }));
}

/** Découpe le texte réidentifié en segments, les noms remis étant marqués. */
export function prepareReidentifyPreview(result: ReidentifyResult): ReidPreview {
  const segments: PreviewSegment[] = [];
  let cursor = 0;
  const ordered = [...result.replacements].sort((a, b) => a.outputStart - b.outputStart);
  for (const r of ordered) {
    if (r.outputStart < cursor || r.outputEnd > result.text.length) continue; // défensif
    if (r.outputStart > cursor) segments.push({ text: result.text.slice(cursor, r.outputStart) });
    segments.push({ text: result.text.slice(r.outputStart, r.outputEnd), pseudonym: r.pseudonym });
    cursor = r.outputEnd;
  }
  if (cursor < result.text.length) segments.push({ text: result.text.slice(cursor) });
  return {
    segments,
    replacedCount: result.replacements.length,
    entityCount: new Set(result.replacements.map((r) => r.entityId)).size,
    unknown: group(result.unknown),
    ambiguous: group(result.ambiguous),
    unknownCount: result.unknown.length,
    ambiguousCount: result.ambiguous.length,
    original: group(result.original),
    originalCount: result.original.length,
    pasted: group(result.pasted),
    pastedCount: result.pasted.length,
    suspect: group(result.suspect),
    suspectCount: result.suspect.length,
    civility: group(result.civility),
    civilityCount: result.civility.length,
  };
}

/** Libellé de compteur au singulier ou au pluriel. */
export function countLabel(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

export interface BalanceView {
  /** La ligne de bilan, sans valeur d'origine. */
  summary: string;
  /**
   * Personnes à vérifier, absentes de la réponse, avec leur valeur au moment de l'envoi, pour
   * l'affichage seulement (R5) ; `value` absent si le repère ne désignait alors pas une seule
   * entrée de la table.
   */
  persons: SentToken[];
  /** Autres repères à vérifier, repliés à l'affichage. */
  others: SentToken[];
  /** Personnes absentes qui sont peut-être une personne retrouvée : jamais certain, rien de fusionné. */
  maybeSame: { token: SentToken; candidates: SentToken[] }[];
}

const NOTHING = { persons: [], others: [], maybeSame: [] };

export const BALANCE_UNAVAILABLE =
  "Bilan des repères non disponible : le texte envoyé à l'assistant n'est pas connu (rien de copié ni de téléchargé depuis l'ouverture de la page ou de la table).";

export const BALANCE_UNCERTAIN =
  "Bilan des repères non disponible : impossible de savoir ce qui a été envoyé à l'assistant (copies partielles successives, copies qui se croisent, ou sélection illisible). Le bouton « Copier le texte pour l'IA » le rétablit.";

const LEAD = "Bilan du dernier texte copié ou téléchargé";

/** Met en mots le bilan ; sans envoi connu et sûr, rien n'est signalé à vérifier. */
export function prepareBalance(
  balance: TokenBalance | null,
  sent: SentSnapshot | null,
): BalanceView {
  if (sent?.uncertain) return { summary: BALANCE_UNCERTAIN, ...NOTHING };
  if (!balance || !sent) return { summary: BALANCE_UNAVAILABLE, ...NOTHING };
  const unknown =
    balance.unknown.length > 0
      ? countLabel(balance.unknown.length, "inconnu", "inconnus")
      : undefined;
  if (balance.sent.length === 0) {
    const extra = unknown ? `, ${unknown} dans la réponse` : "";
    return { summary: `${LEAD} : il ne contenait aucun repère${extra}.`, ...NOTHING };
  }
  const values = new Map(sent.tokens.map((t) => [t.pseudonym, t]));
  const token = (pseudonym: string): SentToken => values.get(pseudonym) ?? { pseudonym };
  const found = balance.found.map(token);
  const persons: SentToken[] = [];
  const others: SentToken[] = [];
  const maybeSame: BalanceView["maybeSame"] = [];
  for (const t of balance.missing.map(token)) {
    const { name } = t;
    const candidates = name ? found.filter((f) => f.name && maybeSamePerson(name, f.name)) : [];
    if (candidates.length > 0) maybeSame.push({ token: t, candidates });
    else (isPersonPseudonym(t.pseudonym) ? persons : others).push(t);
  }
  const toCheck = persons.length + others.length;

  const parts = [
    countLabel(balance.sent.length, "repère envoyé", "repères envoyés"),
    countLabel(balance.found.length, "retrouvé", "retrouvés"),
  ];
  if (balance.deformed.length > 0) {
    const n = countLabel(balance.deformed.length, "déformé", "déformés");
    parts.push(`${n} (${balance.deformed.join(", ")})`);
  }
  if (balance.glued.length > 0) {
    const n = countLabel(balance.glued.length, "collé", "collés");
    parts.push(`${n} à un autre mot (${balance.glued.join(", ")})`);
  }
  if (toCheck > 0) parts.push(`${toCheck} à vérifier`);
  if (maybeSame.length > 0) {
    parts.push(
      countLabel(maybeSame.length, "peut-être la même personne", "peut-être les mêmes personnes"),
    );
  }
  if (balance.missing.length === 0) parts.push("aucun à vérifier");
  if (unknown) parts.push(unknown);
  return { summary: `${LEAD} : ${parts.join(", ")}.`, persons, others, maybeSame };
}
