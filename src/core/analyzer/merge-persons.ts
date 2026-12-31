/**
 * Fusion des noms de personne adjacents.
 *
 * Les dictionnaires reconnaissent séparément un prénom (« Claire ») et un nom de famille
 * (« Müller »). Deux détections PERSON séparées seulement par des espaces sur la même ligne
 * forment très probablement un seul nom : on ajoute une détection qui les couvre toutes, avec
 * un score rehaussé. Les détections d'origine restent ; la résolution des conflits garde la
 * plus large (elle les contient et son score est au moins égal).
 *
 * Cela évite deux pseudonymes pour une seule personne (« PERSONNE_001 PERSONNE_002 »), et
 * permet de retenir un prénom et un nom qui, seuls, resteraient sous le seuil.
 */
import type { AnalysisContext, Detection } from "../types/index.ts";
import { isOnlyTitles } from "./propagate-names.ts";

/** Bonus appliqué à une suite d'au moins deux noms adjacents. */
export const ADJACENT_PERSON_BOOST = 0.35;

/** Identifiant de détecteur d'une fusion dont les éléments viennent de sources différentes. */
export const MERGED_RECOGNIZER_ID = "core/adjacent-persons";

const GAP = /^[ \u00A0\u202F\u2007\u2009\u200A\u3000]{1,2}$/;

export function mergeAdjacentPersons(
  text: string,
  detections: readonly Detection[],
  ctx: AnalysisContext,
): Detection[] {
  // Pour chaque position de départ, la détection PERSON la plus longue.
  const byStart = new Map<number, Detection>();
  for (const d of detections) {
    if (d.entityType !== "PERSON" || d.end <= d.start) continue;
    const cur = byStart.get(d.start);
    if (!cur || d.end > cur.end || (d.end === cur.end && d.score > cur.score)) {
      byStart.set(d.start, d);
    }
  }
  const spans = [...byStart.values()].sort((a, b) => a.start - b.start);

  const merged: Detection[] = [];
  let i = 0;
  while (i < spans.length) {
    const chain: Detection[] = [spans[i] as Detection];
    let j = i + 1;
    while (j < spans.length) {
      const last = chain[chain.length - 1] as Detection;
      const next = spans[j] as Detection;
      if (next.start < last.end) {
        j++; // chevauchement : laissé à la résolution des conflits
        continue;
      }
      if (!GAP.test(text.slice(last.end, next.start))) break;
      chain.push(next);
      j++;
    }
    if (chain.length >= 2) {
      const first = chain[0] as Detection;
      const last = chain[chain.length - 1] as Detection;
      // Éléments de sources différentes (ex. dictionnaire + NER) : la détection fusionnée
      // n'appartient plus à un seul détecteur. packId reste celui du premier (banc des packs).
      const sameSource = chain.every((d) => d.source === first.source);
      const best = Math.max(...chain.map((d) => d.score));
      merged.push({
        id: ctx.nextId(),
        start: first.start,
        end: last.end,
        entityType: "PERSON",
        score: Math.min(1, Math.round((best + ADJACENT_PERSON_BOOST) * 1e6) / 1e6),
        recognizerId: sameSource ? first.recognizerId : MERGED_RECOGNIZER_ID,
        packId: first.packId,
        source: first.source,
        explanation: [
          `${chain.length} éléments de nom adjacents réunis (+${ADJACENT_PERSON_BOOST})`,
        ],
      });
    }
    i = Math.max(i + 1, j);
  }
  return merged;
}

const NAME_WORD = "[\\p{L}\\p{M}][\\p{L}\\p{M}'’.\\-\\u2010\\u2011]*";
/** Au moins deux mots séparés par des espaces : ni ponctuation, ni chiffre, ni saut de ligne. */
const FULL_NAME = new RegExp(
  `^${NAME_WORD}(?:[ \\u00A0\\u202F\\u2007\\u2009\\u200A\\u3000]{1,2}${NAME_WORD})+$`,
  "u",
);
/** « Claire et Paul Martin » : peut-être deux personnes, jamais renforcé d'un bloc. */
const CONNECTOR = /\s(?:et|ou|and|or)\s/iu;

/**
 * Nom complet du modèle NER contre son propre morceau (#98).
 *
 * Dans le navigateur, le modèle donne « Claire Martin » avec 0,72 ; le dictionnaire donne « Martin »
 * seul avec 0,80. Le morceau l'emportait : « Claire » restait en clair et « Martin », sans son
 * prénom, rejoignait une autre personne du même nom (« Paul Martin »).
 *
 * Un nom complet du modèle reçoit donc au moins le score des détections PERSON qu'il contient
 * strictement : à score égal, la résolution des conflits garde l'intervalle le plus large. Sans
 * effet si seul un titre les sépare (« Mme Martin » contre « Martin » : le titre reste lisible), ni
 * face à un ajout manuel. L'entrée n'est pas modifiée ; aucune explication ne cite de valeur (R5).
 */
export function preferFullNames(text: string, detections: readonly Detection[]): Detection[] {
  const persons = detections
    .filter((d) => d.entityType === "PERSON" && d.source !== "manual")
    .sort((a, b) => a.start - b.start);
  return detections.map((d) => {
    if (d.entityType !== "PERSON" || d.source !== "ner") return d;
    const value = text.slice(d.start, d.end);
    if (!FULL_NAME.test(value) || CONNECTOR.test(value)) return d;
    // Premier morceau possible : recherche dichotomique, les détections sont triées par début.
    let lo = 0;
    let hi = persons.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((persons[mid] as Detection).start < d.start) lo = mid + 1;
      else hi = mid;
    }
    let score = d.score;
    for (let i = lo; i < persons.length && (persons[i] as Detection).start < d.end; i++) {
      const part = persons[i] as Detection;
      if (part.score <= score || part.end > d.end) continue;
      if (part.end === d.end && isOnlyTitles(text.slice(d.start, part.start))) continue;
      score = part.score;
    }
    if (score === d.score) return d;
    return {
      ...d,
      score,
      explanation: [...d.explanation, "nom complet préféré à un morceau mieux noté"],
    };
  });
}
