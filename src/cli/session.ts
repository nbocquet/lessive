/**
 * Session du CLI `clean` : repères stables pour toute l'exécution, clés en mémoire seulement
 * et sans conservation des formes dans les entités exactes (R5). Les noms passent par la session
 * du moteur pour son rapprochement des formes partielles ; les autres types utilisent une
 * table exacte en temps constant, car la recherche de la session du moteur parcourt toutes
 * les entités à chaque valeur.
 */
import { formatPseudonym, normalizeForm, pseudonymNumber } from "../core/mapping/index.ts";
import { InMemorySession, type PseudonymReserver } from "../core/mapping/index.ts";
import { ENTITY_TYPES } from "../core/types/index.ts";
import { type DocumentContextual, type ResolutionContext } from "../core/mapping/index.ts";
import type { Entity, EntityType, Session } from "../core/types/index.ts";

/** Session de `clean`, qui dit aussi si un repère de l'entrée a été réservé. */
export type CleanSession = Session &
  PseudonymReserver & { isReservedPseudonym(pseudonym: string): boolean };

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

export function createCleanSession(): CleanSession & DocumentContextual {
  const names = new InMemorySession();
  // Seuls la clé et le numéro sont retenus : les objets Entity, tableaux de formes et
  // chaînes de repère sont reconstruits à la demande, sans grossir avec la cardinalité.
  const tables = new Map<EntityType, Map<string, number>>();
  const last = new Map<EntityType, number>();
  // Repères de l'entrée dont le numéro n'était pas attribué : il ne l'est jamais. Un numéro
  // déjà attribué plus haut dans l'entrée garde sa valeur (repère de Lessive recollé).
  const reserved = new Set<string>();
  const key = (form: string, type: EntityType) =>
    type === "IP_ADDRESS" ? canonicalIp(form) : normalizeForm(form, type);
  return {
    id: names.id,
    resolve(form, type) {
      if (NAME_TYPES.has(type)) return names.resolve(form, type);
      let table = tables.get(type);
      if (!table) tables.set(type, (table = new Map()));
      const k = key(form, type);
      let number = table.get(k);
      if (number === undefined) {
        number = (last.get(type) ?? 0) + 1;
        while (reserved.has(formatPseudonym(type, number))) number += 1;
        last.set(type, number);
        table.set(k, number);
      }
      return {
        id: `${type}:${number}`,
        entityType: type,
        pseudonym: formatPseudonym(type, number),
        surfaceForms: [],
        needsReview: false,
      } satisfies Entity;
    },
    entities: () => names.entities(),
    merge: () => {
      throw new Error("Non pris en charge par le CLI.");
    },
    split: () => {
      throw new Error("Non pris en charge par le CLI.");
    },
    byPseudonym: (pseudonym) => names.byPseudonym(pseudonym),
    noteOriginalPseudonyms(found) {
      const forNames = [];
      for (const c of found) {
        const type = ENTITY_TYPES.find((t) => pseudonymNumber(c.canonical, t) !== undefined);
        if (type === undefined) continue;
        if (NAME_TYPES.has(type)) {
          forNames.push(c);
          continue;
        }
        // Numéros attribués : de 1 au dernier, hors réservés.
        if (pseudonymNumber(c.canonical, type)! > (last.get(type) ?? 0)) reserved.add(c.canonical);
      }
      names.noteOriginalPseudonyms(forNames);
    },
    isReservedPseudonym: (pseudonym) =>
      reserved.has(pseudonym) || names.isReservedPseudonym(pseudonym),
    setDocumentContext: (context: ResolutionContext) => names.setDocumentContext(context),
  };
}
