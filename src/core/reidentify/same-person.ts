/**
 * Deux étiquettes de personne désignent-elles peut-être la même (#96) ? Sert seulement à présenter
 * le bilan du retour : rien n'est jamais fusionné, et la réponse n'est jamais dite certaine.
 */
import type { Entity } from "../types/index.ts";
import {
  civilityOf,
  entityCivilities,
  nameParts,
  withoutTitles,
  type Civility,
} from "../mapping/resolution.ts";

/** Ce qu'il faut retenir du nom d'une personne pour la comparer, en mots normalisés. */
export interface PersonName {
  families: readonly string[];
  /** Prénoms connus, vide si aucune forme n'en donne. */
  givens: readonly string[];
  civilities: readonly Civility[];
}

/** Traits d'union typographiques (dont l'insécable) ramenés au trait d'union, pour comparer. */
const plainHyphens = (form: string): string => form.replace(/[\u2010\u2011]/gu, "-");

export function personName(entity: Entity): PersonName {
  const forms = entity.surfaceForms.map(plainHyphens);
  const parts = forms.map((form) => ({
    ...nameParts(form),
    // Un mot isolé peut être un prénom : il faut une civilité pour y lire un nom de famille.
    // Plusieurs mots sans prénom : un nom à particule (« de La Tour »).
    proven: civilityOf(form) !== undefined || /\s/u.test(withoutTitles(form)),
  }));
  const full = parts.filter((p) => p.given.length > 0);
  const families = (full.length > 0 ? full : parts.filter((p) => p.proven)).map((p) => p.family);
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
 * différents, ni des civilités contraires. Une entrée qui porte les deux civilités mêle peut-être
 * deux personnes : jamais rapprochée.
 */
export function maybeSamePerson(a: PersonName, b: PersonName): boolean {
  if (a.civilities.length > 1 || b.civilities.length > 1) return false;
  if (!a.families.some((x) => b.families.some((y) => sameFamily(x, y)))) return false;
  if (a.givens.length > 0 && b.givens.length > 0) {
    if (!a.givens.some((x) => b.givens.some((y) => sameGiven(x, y)))) return false;
  }
  if (a.civilities.length > 0 && b.civilities.length > 0) {
    return a.civilities[0] === b.civilities[0];
  }
  return true;
}
