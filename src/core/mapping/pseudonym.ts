import type { EntityType } from "../types/index.ts";
import { ENTITY_LABELS } from "../transform/labels.ts";

/**
 * SEUL endroit qui définit le format d'un pseudonyme (le format final sera
 * tranché par le prototype S2). Aujourd'hui : libellé français + `_` + numéro
 * sur au moins 3 chiffres, par exemple `PERSONNE_001`.
 */
export function formatPseudonym(entityType: EntityType, n: number): string {
  return `${ENTITY_LABELS[entityType]}_${String(n).padStart(3, "0")}`;
}

/** Numéro d'un pseudonyme `LIBELLE_NNN` du type donné, ou undefined s'il n'est pas canonique. */
export function pseudonymNumber(pseudonym: string, type: EntityType): number | undefined {
  const prefix = `${ENTITY_LABELS[type]}_`;
  if (!pseudonym.startsWith(prefix)) return undefined;
  const digits = pseudonym.slice(prefix.length);
  if (!/^\d+$/.test(digits)) return undefined;
  const n = Number(digits);
  return formatPseudonym(type, n) === pseudonym ? n : undefined;
}

/** Vrai si `pseudonym` est l'écriture canonique d'un repère d'un type connu. */
export function isCanonicalPseudonym(pseudonym: string): boolean {
  return (Object.keys(ENTITY_LABELS) as EntityType[]).some(
    (type) => pseudonymNumber(pseudonym, type) !== undefined,
  );
}
