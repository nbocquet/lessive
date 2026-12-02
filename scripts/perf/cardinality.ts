/** Comptages hors chronométrage. Seuls les agrégats quittent le processus de comptage. */
import { createSession, normalizeForm } from "../../src/core/mapping/index.ts";
import { canonicalIp } from "../../src/cli/session.ts";
import { transform } from "../../src/core/transform/index.ts";
import type { Detection, EntityType, Session } from "../../src/core/types/index.ts";
import type { Planted } from "./synthetic-logs.ts";

const NAMES = new Set<EntityType>(["PERSON", "ORGANIZATION", "LOCATION"]);
const aliases: Record<string, EntityType> = { LOGIN: "USERNAME", IP: "IP_ADDRESS" };

export function normalizedKey(value: string, type: EntityType): string {
  return type === "IP_ADDRESS" ? canonicalIp(value) : normalizeForm(value, type);
}

export interface TypeCardinality {
  generatedOccurrences: number;
  generatedDistinctRawValues: number;
  generatedDistinctNormalizedForms: number;
  detectedOccurrences: number;
  detectedDistinctNormalizedForms: number;
  /** Pour les noms : résolution réelle, pas nombre de formes. SECRET n'a pas d'entrée. */
  sessionEntries: number;
}

interface Counts {
  generatedOccurrences: number;
  generatedRaw: Set<string>;
  generatedNormalized: Set<string>;
  detectedOccurrences: number;
  detectedNormalized: Set<string>;
}

export class CardinalityCounter {
  private readonly counts = new Map<EntityType, Counts>();
  private readonly names = createSession();
  // La transformation reproduit notamment le pré-rattachement des noms complets. Les types
  // exacts ont déjà leur ensemble de clés : ne pas leur allouer une seconde table de session.
  private readonly session: Session = {
    id: this.names.id,
    resolve: (form, type) =>
      NAMES.has(type)
        ? this.names.resolve(form, type)
        : {
            id: "count",
            entityType: type,
            pseudonym: "count",
            surfaceForms: [],
            needsReview: false,
          },
    entities: () => this.names.entities(),
    byPseudonym: (p) => this.names.byPseudonym(p),
    merge: () => {
      throw new Error("Comptage uniquement.");
    },
    split: () => {
      throw new Error("Comptage uniquement.");
    },
  };

  private entry(type: EntityType): Counts {
    let entry = this.counts.get(type);
    if (!entry) {
      entry = {
        generatedOccurrences: 0,
        generatedRaw: new Set(),
        generatedNormalized: new Set(),
        detectedOccurrences: 0,
        detectedNormalized: new Set(),
      };
      this.counts.set(type, entry);
    }
    return entry;
  }

  addGenerated(values: readonly Planted[]): void {
    for (const { type: label, value } of values) {
      const type = aliases[label] ?? (label as EntityType);
      const entry = this.entry(type);
      entry.generatedOccurrences++;
      entry.generatedRaw.add(value);
      entry.generatedNormalized.add(normalizedKey(value, type));
    }
  }

  addDetected(text: string, detections: readonly Detection[]): void {
    for (const detection of detections) {
      const entry = this.entry(detection.entityType);
      entry.detectedOccurrences++;
      entry.detectedNormalized.add(
        normalizedKey(text.slice(detection.start, detection.end), detection.entityType),
      );
    }
    transform(
      text,
      detections,
      {
        mode: "pseudonymization",
        defaultOperator: "pseudonymize",
        byEntityType: { SECRET: "categorize" },
      },
      this.session,
    );
  }

  result(): Record<string, TypeCardinality> {
    const names = this.names.entities();
    return Object.fromEntries(
      [...this.counts]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([type, entry]) => [
          type,
          {
            generatedOccurrences: entry.generatedOccurrences,
            generatedDistinctRawValues: entry.generatedRaw.size,
            generatedDistinctNormalizedForms: entry.generatedNormalized.size,
            detectedOccurrences: entry.detectedOccurrences,
            detectedDistinctNormalizedForms: entry.detectedNormalized.size,
            sessionEntries:
              type === "SECRET"
                ? 0
                : NAMES.has(type)
                  ? names.filter((e) => e.entityType === type).length
                  : entry.detectedNormalized.size,
          },
        ]),
    );
  }
}
