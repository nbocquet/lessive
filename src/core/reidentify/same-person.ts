/**
 * Deux étiquettes de personne désignent-elles peut-être la même (#96) ? Sert seulement à présenter
 * le bilan du retour : rien n'est jamais fusionné, et la réponse n'est jamais dite certaine.
 */
import type { Entity } from "../types/index.ts";
import { entityCivilities, nameParts, type Civility } from "../mapping/resolution.ts";

/** Ce qu'il faut retenir du nom d'une personne pour la comparer, en mots normalisés. */
export interface PersonName {
  families: readonly string[];
  /** Prénoms connus, vide si aucune forme n'en donne. */
  givens: readonly string[];
  civilities: readonly Civility[];
}

export function personName(entity: Entity): PersonName {
  const parts = entity.surfaceForms.map(nameParts);
  const full = parts.filter((p) => p.given.length > 0);
  // Une forme d'un seul mot (« Claire ») n'est prise pour un nom de famille que faute de mieux.
  const families = (full.length > 0 ? full : parts).map((p) => p.family);
  return {
    families: [...new Set(families)],
    givens: [...new Set(full.map((p) => p.given.join(" ")))],
    civilities: [...entityCivilities(entity)],
  };
}

/** Nom identique, ou l'un des deux noms d'un nom composé avec trait d'union. */
const sameFamily = (a: string, b: string): boolean =>
  a === b || a.split("-").includes(b) || b.split("-").includes(a);

/** Même prénom, ou l'un est l'initiale de l'autre. */
const sameGiven = (a: string, b: string): boolean =>
  a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));

/**
 * Vrai si le nom de famille est partagé et que rien ne les distingue : ni deux prénoms connus et
 * différents, ni des civilités contraires.
 */
export function maybeSamePerson(a: PersonName, b: PersonName): boolean {
  if (!a.families.some((x) => b.families.some((y) => sameFamily(x, y)))) return false;
  if (a.givens.length > 0 && b.givens.length > 0) {
    if (!a.givens.some((x) => b.givens.some((y) => sameGiven(x, y)))) return false;
  }
  if (a.civilities.length > 0 && b.civilities.length > 0) {
    return a.civilities.some((c) => b.civilities.includes(c));
  }
  return true;
}
