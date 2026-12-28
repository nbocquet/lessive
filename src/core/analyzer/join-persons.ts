/**
 * Réunion des morceaux d'un même nom après la résolution des conflits (audit, constats 4 et 13).
 *
 * 1. Nom composé tronqué : « MARCHISET-DUBOSSON Solène ». Les dictionnaires réunissent « DUBOSSON
 *    Solène » et « MARCHISET » restait en clair. Une détection PERSON retenue est étendue aux mots à
 *    majuscule qui lui sont accolés par un trait d'union, sans espace (« MARCHISET- », « -Ferrière »).
 * 2. Personne éclatée : « M. Van der Berg » donnait « Van » et « der Berg », un nom séparé par une
 *    espace fine deux repères. Deux détections PERSON retenues séparées seulement par une ou deux
 *    espaces sur la même ligne, ou par un trait d'union, n'en font plus qu'une.
 *
 * Ni les ajouts manuels ni les noms par les majuscules (ADR 0006, point 5 : pas de fusion) ne sont
 * étendus ou réunis. Les morceaux réunis passent dans les détections écartées, avec la raison.
 * Aucune explication ne cite de valeur (R5).
 */
import type { AnalysisContext, Detection } from "../types/index.ts";

export const JOINED_RECOGNIZER_ID = "core/joined-persons";

const NAME_WORD = "\\p{Lu}[\\p{L}\\p{M}]*(?:['’]\\p{Lu}[\\p{L}\\p{M}]*)?";
/** Mots accolés à gauche (« MARCHISET- ») ou à droite (« -Ferrière »), sans lettre attenante. */
const LEFT_HYPHENATED = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}'’-])(?:${NAME_WORD}-)+$`, "u");
const RIGHT_HYPHENATED = new RegExp(`^(?:-${NAME_WORD})+(?![\\p{L}\\p{M}\\p{N}'’-])`, "u");
const SPACE = "[ \\u00A0\\u202F\\u2007\\u2009\\u200A\\u3000]";
const GAP = new RegExp(`^(?:${SPACE}{1,2}|-)$`, "u");
/** Fenêtre de recherche des mots accolés : un nom composé tient largement dedans. */
const LOOK = 120;

export function joinPersonParts(
  text: string,
  kept: readonly Detection[],
  discarded: readonly Detection[],
  isCapitalized: (d: Detection) => boolean,
  ctx: AnalysisContext,
): { kept: Detection[]; discarded: Detection[] } {
  const eligible = (d: Detection) =>
    d.entityType === "PERSON" && d.source !== "manual" && !isCapitalized(d);
  const sorted = [...kept].sort((a, b) => a.start - b.start);

  // 1. Extension aux parties accolées par un trait d'union, sans empiéter sur une voisine.
  const extended = sorted.map((d, i) => {
    if (!eligible(d)) return d;
    const floor = Math.max(sorted[i - 1]?.end ?? 0, d.start - LOOK);
    const ceil = Math.min(sorted[i + 1]?.start ?? text.length, d.end + LOOK);
    const left = LEFT_HYPHENATED.exec(text.slice(floor, d.start))?.[0].length ?? 0;
    const right = RIGHT_HYPHENATED.exec(text.slice(d.end, ceil))?.[0].length ?? 0;
    if (left === 0 && right === 0) return d;
    return {
      ...d,
      start: d.start - left,
      end: d.end + right,
      explanation: [...d.explanation, "étendue au nom composé entier"],
    };
  });

  // 2. Réunion des morceaux voisins.
  const out: Detection[] = [];
  const absorbed: { part: Detection; into: number }[] = [];
  for (const d of extended) {
    const last = out[out.length - 1];
    if (
      last !== undefined &&
      eligible(d) &&
      (eligible(last) || last.recognizerId === JOINED_RECOGNIZER_ID) &&
      last.end <= d.start &&
      !(/\s/u.test(text.slice(last.start, last.end)) && /\s/u.test(text.slice(d.start, d.end))) &&
      GAP.test(text.slice(last.end, d.start))
    ) {
      const joined: Detection =
        last.recognizerId === JOINED_RECOGNIZER_ID
          ? { ...last, end: d.end, score: Math.max(last.score, d.score) }
          : {
              id: ctx.nextId(),
              start: last.start,
              end: d.end,
              entityType: "PERSON",
              score: Math.max(last.score, d.score),
              recognizerId: JOINED_RECOGNIZER_ID,
              packId: last.packId,
              source: last.source,
              explanation: ["morceaux voisins d'un même nom réunis"],
            };
      if (last.recognizerId !== JOINED_RECOGNIZER_ID) {
        absorbed.push({ part: last, into: out.length - 1 });
      }
      absorbed.push({ part: d, into: out.length - 1 });
      out[out.length - 1] = joined;
      continue;
    }
    out.push(d);
  }
  if (absorbed.length === 0) return { kept: out, discarded: [...discarded] };
  return {
    kept: out,
    discarded: [
      ...discarded,
      ...absorbed.map(({ part, into }) => ({
        ...part,
        explanation: [...part.explanation, "réunie à un morceau voisin du même nom"],
        supersededBy: (out[into] as Detection).id,
      })),
    ].sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1)),
  };
}
