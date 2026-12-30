/**
 * Préparation de l'aperçu de réidentification (T5.6). Logique pure, sans DOM.
 *
 * Le texte réidentifié contient de nouveau des données personnelles : il ne sert
 * qu'à l'affichage (nœuds de texte) et à la copie, jamais à un journal (R5). Les
 * listes de jetons laissés tels quels ne portent que des pseudonymes.
 */
import {
  restoredForm,
  type ReidentifyResult,
  type Session,
  type TokenBalance,
} from "../../core/index.ts";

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
   * Repères disparus et leur valeur, pour l'affichage seulement (R5) ; `value` absent si le repère
   * ne désigne plus une seule entrée de la table.
   */
  missing: { pseudonym: string; value?: string }[];
}

export const BALANCE_UNAVAILABLE =
  "Bilan des repères non disponible : le texte envoyé à l'assistant n'est pas connu (rien de copié ni de téléchargé depuis l'ouverture de la page ou de la table).";

/** Met en mots le bilan ; `balance` à `null` : texte envoyé inconnu, aucun disparu annoncé. */
export function prepareBalance(balance: TokenBalance | null, session: Session): BalanceView {
  if (!balance) return { summary: BALANCE_UNAVAILABLE, missing: [] };
  if (balance.sent.length === 0) {
    return {
      summary: "Le dernier texte copié ou téléchargé ne contenait aucun repère.",
      missing: [],
    };
  }
  const parts = [
    countLabel(balance.sent.length, "repère envoyé", "repères envoyés"),
    countLabel(balance.found.length, "retrouvé", "retrouvés"),
  ];
  if (balance.deformed.length > 0) {
    const n = countLabel(balance.deformed.length, "déformé", "déformés");
    parts.push(`${n} (${balance.deformed.join(", ")})`);
  }
  parts.push(
    balance.missing.length === 0
      ? "aucun disparu"
      : countLabel(balance.missing.length, "disparu", "disparus"),
  );
  if (balance.unknown.length > 0) {
    parts.push(countLabel(balance.unknown.length, "inconnu", "inconnus"));
  }
  return {
    summary: `Bilan : ${parts.join(", ")}.`,
    missing: balance.missing.map((pseudonym) => {
      const entity = session.byPseudonym(pseudonym);
      const value = entity && restoredForm(entity);
      return value === undefined ? { pseudonym } : { pseudonym, value };
    }),
  };
}
