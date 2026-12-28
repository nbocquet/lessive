/**
 * Corroboration des noms par les majuscules (#37, ADR 0006).
 *
 * Une suite d'au moins deux mots à majuscule qui contient un prénom ou un nom déjà reconnu par
 * une autre règle de personne (dictionnaires, titres) est plus probablement un nom que « Visual
 * Studio Code » ou « Conditions Générales » : son score est rehaussé. Les détections d'origine ne
 * sont pas modifiées ; la fonction renvoie de nouvelles détections, au même identifiant.
 *
 * En début de phrase, le recognizer propose aussi la suite qui suit la particule (« Rapport de
 * Jean-Pierre de La Fontaine »). Si le mot de tête est lui-même un prénom ou un nom reconnu
 * (« Maria de Montclar Pereira »), le nom entier reçoit au moins le score de cette suite plus
 * courte : il l'emporte à score égal (règle d'inclusion) sans couper la personne en deux repères,
 * et la suite courte reste candidate s'il est écarté.
 */
import type { Detection } from "../types/index.ts";
import { formatScore } from "../recognizers/errors.ts";

/** Bonus d'une suite à majuscule qui contient une autre détection de personne, plus courte. */
export const CAPITALIZED_CORROBORATION_BOOST = 0.15;

export function corroborateCapitalized(
  text: string,
  detections: readonly Detection[],
  isCapitalized: (d: Detection) => boolean,
): Detection[] {
  const evidence = detections
    .filter((d) => d.entityType === "PERSON" && !isCapitalized(d))
    .sort((a, b) => a.start - b.start);
  if (evidence.length === 0) return [...detections];
  const firstFrom = (pos: number): number => {
    let lo = 0;
    let hi = evidence.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((evidence[mid] as Detection).start < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const boosted = detections.map(boost);
  // Suites sans tête : même fin qu'une autre suite à majuscule, début plus loin.
  const byEnd = new Map<number, Detection[]>();
  for (const d of boosted) {
    if (isCapitalized(d)) byEnd.set(d.end, [...(byEnd.get(d.end) ?? []), d]);
  }
  const headIsName = (full: Detection, tail: Detection): boolean => {
    for (let i = firstFrom(full.start); i < evidence.length; i++) {
      const e = evidence[i] as Detection;
      if (e.start >= tail.start) return false;
      if (e.end <= tail.start) return true;
    }
    return false;
  };
  return boosted.map((d) => {
    if (!isCapitalized(d)) return d;
    let best = d.score;
    for (const tail of byEnd.get(d.end) ?? []) {
      if (tail.start > d.start && tail.score > best && headIsName(d, tail)) best = tail.score;
    }
    if (best === d.score) return d;
    return {
      ...d,
      score: best,
      explanation: [
        ...d.explanation,
        `tête reconnue : score de la suite sans tête (${formatScore(best)})`,
      ],
    };
  });

  function boost(d: Detection): Detection {
    // Un mot seul (« Saint-Maurice ») n'est pas corroboré par l'une de ses parties.
    if (!isCapitalized(d) || !/\s/u.test(text.slice(d.start, d.end))) return d;
    for (let i = firstFrom(d.start); i < evidence.length; i++) {
      const e = evidence[i] as Detection;
      if (e.start >= d.end) break;
      if (e.end <= d.end && e.end - e.start < d.end - d.start) {
        const score = Math.min(
          1,
          Math.round((d.score + CAPITALIZED_CORROBORATION_BOOST) * 1e6) / 1e6,
        );
        return {
          ...d,
          score,
          explanation: [
            ...d.explanation,
            `contient un prénom ou un nom déjà reconnu (+${String(CAPITALIZED_CORROBORATION_BOOST).replace(".", ",")})`,
          ],
        };
      }
    }
    return d;
  }
}
