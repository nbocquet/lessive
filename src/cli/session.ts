/**
 * Session du CLI `clean` : repères stables pour toute l'exécution, sans conservation des
 * valeurs détectées (R5). Les noms (personnes, organisations, lieux) passent par la session
 * du moteur pour son rapprochement des formes partielles ; les autres types utilisent une
 * table exacte en temps constant, car la recherche de la session du moteur parcourt toutes
 * les entités à chaque valeur.
 */
import { formatPseudonym, normalizeForm } from "../core/mapping/index.ts";
import { createSession } from "../core/mapping/index.ts";
import type { Entity, EntityType, Session } from "../core/types/index.ts";

const NAME_TYPES: ReadonlySet<EntityType> = new Set(["PERSON", "ORGANIZATION", "LOCATION"]);

/** Écriture canonique d'une adresse IP : deux écritures équivalentes donnent un même repère. */
export function canonicalIp(value: string): string {
  const form = value.trim();
  if (!form.includes(":")) return form;
  try {
    return new URL(`http://[${form}]`).hostname.slice(1, -1);
  } catch {
    return form;
  }
}

export function createCleanSession(): Session {
  const names = createSession();
  const tables = new Map<EntityType, Map<string, Entity>>();
  const key = (form: string, type: EntityType) =>
    type === "IP_ADDRESS" ? canonicalIp(form) : normalizeForm(form, type);
  return {
    id: names.id,
    resolve(form, type) {
      if (NAME_TYPES.has(type)) return names.resolve(form, type);
      let table = tables.get(type);
      if (!table) tables.set(type, (table = new Map()));
      const k = key(form, type);
      let entity = table.get(k);
      if (!entity) {
        entity = {
          id: `${type}:${table.size + 1}`,
          entityType: type,
          pseudonym: formatPseudonym(type, table.size + 1),
          surfaceForms: [],
          needsReview: false,
        };
        table.set(k, entity);
      }
      return entity;
    },
    entities: () => names.entities(),
    merge: () => {
      throw new Error("Non pris en charge par le CLI.");
    },
    split: () => {
      throw new Error("Non pris en charge par le CLI.");
    },
    byPseudonym: (pseudonym) => names.byPseudonym(pseudonym),
  };
}
