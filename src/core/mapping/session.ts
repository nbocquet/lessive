import type { Entity, EntityType, Session } from "../types/index.ts";
import { formatPseudonym, isCanonicalPseudonym } from "./pseudonym.ts";
import { matchSurfaceForm, normalizeForm, type ResolutionContext } from "./resolution.ts";

export interface SessionOptions {
  /** Identifiant de session ; généré si absent. */
  id?: string;
}

/**
 * Pseudonyme retiré par une fusion : désigne l'entité cible, tant que ce
 * lien reste univoque.
 */
export interface AliasRecord {
  /** Id de l'entité qui a absorbé l'entité d'origine. */
  target: string;
  /**
   * Formes (normalisées) de l'entité absorbée au moment de la fusion. Liste
   * vide = formes inconnues (ancien format v1) : toute scission de la cible
   * rend alors l'alias ambigu.
   */
  forms: string[];
  /** Vrai si une scission partielle rend le lien incertain. */
  ambiguous: boolean;
}

/** État interne d'une session, sans le format de fichier (voir `snapshot.ts`). */
export interface SessionState {
  id: string;
  entities: Entity[];
  counters: Partial<Record<EntityType, number>>;
  /** Pseudonymes d'entités fusionnées → entité qui les a absorbées. */
  aliases: Record<string, AliasRecord>;
  sequence: number;
  /** Repères trouvés dans un texte d'origine sans être attribués (voir `noteOriginalPseudonyms`), triés. */
  reserved: string[];
  /** Repères déjà attribués, retrouvés dans un texte collé ensuite : remplacés, à vérifier. Triés. */
  pasted: string[];
  /** Parmi `pasted`, ceux retrouvés sous une forme sans tiret bas (`URL 2`) : seule la forme à tiret bas est remplacée. */
  strictOnly: string[];
}

/** Repère écrit dans un texte d'origine (voir `findPseudonymsInOriginal`). */
export interface OriginalPseudonym {
  /** Repère canonique désigné (`PERSONNE_001`). */
  canonical: string;
  /** Vrai si la forme écrite contient un tiret bas (`PERSONNE_001`, `PERSON_1`). */
  underscore: boolean;
}

/**
 * Session capable de prendre en compte les repères déjà écrits dans un texte
 * d'origine. Capacité facultative, hors du contrat `Session` (R11) :
 * `transform` l'utilise quand elle existe.
 */
export interface PseudonymReserver {
  /**
   * Repères trouvés dans un texte d'origine, avant sa résolution :
   *  - numéro pas encore attribué par la session : réservé, jamais attribué,
   *    et laissé tel quel au retour ;
   *  - numéro déjà attribué (très probablement un repère de Lessive recollé
   *    dans un tour suivant) : il garde sa personne et reste remplacé au
   *    retour, avec un avis « à vérifier ». Écrit sans tiret bas (`URL 2`, qui
   *    peut être du texte ordinaire), seule la forme à tiret bas reste
   *    remplacée ensuite.
   */
  noteOriginalPseudonyms(found: readonly OriginalPseudonym[]): void;
}

/** Vrai si la session sait prendre en compte les repères d'un texte d'origine. */
export function canReservePseudonyms(session: Session): session is Session & PseudonymReserver {
  return typeof (session as Partial<PseudonymReserver>).noteOriginalPseudonyms === "function";
}

/**
 * Session qui accepte le contexte du document en cours de transformation
 * (civilités lues dans tout le texte). Capacité facultative, hors du contrat
 * `Session` (R11) : `transform` l'utilise quand elle existe.
 */
export interface DocumentContextual {
  setDocumentContext(context: ResolutionContext): void;
}

function generateId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID
    ? c.randomUUID()
    : `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function snapshot(e: Entity): Entity {
  return { ...e, surfaceForms: [...e.surfaceForms] };
}

function copyAlias(a: AliasRecord): AliasRecord {
  return { target: a.target, forms: [...a.forms], ambiguous: a.ambiguous };
}

/**
 * Session en mémoire (R5 : rien n'est persisté ni loggé).
 *
 * - Pseudonymes uniques par type, numérotés par un compteur par type qui ne
 *   revient jamais en arrière : un numéro n'est pas réutilisé après fusion.
 * - Le texte original ne sort que par `entities()` (et les copies renvoyées
 *   par les autres méthodes) : les objets renvoyés sont des copies, modifier
 *   une copie ne change pas la session, et une copie ancienne n'est pas mise
 *   à jour (relire par `entities()`).
 * - Après une fusion, le pseudonyme de la source reste résolu par
 *   `byPseudonym` (il désigne la cible) : un texte déjà produit avec ce
 *   pseudonyme reste réidentifiable. L'alias garde les formes normalisées de
 *   l'entité absorbée.
 * - Scission : si les formes détachées sont exactement celles d'un alias, la
 *   nouvelle entité reprend le pseudonyme d'origine (aucun nouveau numéro) et
 *   l'alias disparaît. Si elles n'en couvrent qu'une partie, l'alias devient
 *   ambigu : `byPseudonym` ne le résout plus et `isAmbiguousPseudonym` le
 *   signale (à afficher à la réidentification plutôt que de deviner).
 * - `merge` confirme le regroupement : `needsReview` de la cible passe à faux.
 * - Repères d'un texte d'origine (`noteOriginalPseudonyms`) : un numéro non
 *   attribué est réservé (jamais attribué, la numérotation le saute) ; un
 *   numéro déjà attribué garde sa personne et est signalé au retour.
 */
export class InMemorySession implements Session, PseudonymReserver, DocumentContextual {
  readonly id: string;
  readonly #entities = new Map<string, Entity>();
  readonly #counters = new Map<EntityType, number>();
  /** Pseudonymes d'entités fusionnées → id de l'entité qui les a absorbées. */
  readonly #retired = new Map<string, AliasRecord>();
  /** Repères trouvés dans un texte d'origine : jamais attribués. */
  readonly #reserved = new Set<string>();
  /** Repères déjà attribués, retrouvés dans un texte collé ensuite. */
  readonly #pasted = new Set<string>();
  /** Parmi eux, ceux retrouvés sans tiret bas : forme à tiret bas seule remplacée. */
  readonly #strictOnly = new Set<string>();
  #sequence = 0;
  /** Contexte du document en cours de transformation (voir `setDocumentContext`), jamais persisté. */
  #documentContext: ResolutionContext = {};

  constructor(options: SessionOptions = {}) {
    this.id = options.id ?? generateId();
  }

  /**
   * État interne complet, en copie profonde (données sensibles, R5 : à ne
   * jamais écrire en clair). Utilisé par `serializeSession`.
   */
  exportState(): SessionState {
    return {
      id: this.id,
      entities: this.entities().map((e) => ({ ...e })),
      counters: Object.fromEntries(this.#counters),
      aliases: Object.fromEntries([...this.#retired].map(([p, a]) => [p, copyAlias(a)])),
      sequence: this.#sequence,
      reserved: [...this.#reserved].sort(),
      pasted: [...this.#pasted].sort(),
      strictOnly: [...this.#strictOnly].sort(),
    };
  }

  /** Reconstruit une session depuis un état déjà validé (voir `restoreSession`). */
  static fromState(state: SessionState): InMemorySession {
    const session = new InMemorySession({ id: state.id });
    for (const e of state.entities) {
      session.#entities.set(e.id, { ...e, surfaceForms: [...e.surfaceForms] });
    }
    for (const [type, n] of Object.entries(state.counters)) {
      session.#counters.set(type as EntityType, n);
    }
    for (const [pseudonym, alias] of Object.entries(state.aliases)) {
      session.#retired.set(pseudonym, copyAlias(alias));
    }
    session.#sequence = state.sequence;
    for (const p of state.reserved) session.#reserved.add(p);
    for (const p of state.pasted) session.#pasted.add(p);
    for (const p of state.strictOnly) session.#strictOnly.add(p);
    return session;
  }

  resolve(surfaceForm: string, entityType: EntityType): Entity {
    const form = surfaceForm.trim();
    if (normalizeForm(form, entityType) === "") {
      throw new Error("Forme vide : impossible de résoudre une entité.");
    }
    const match = matchSurfaceForm(
      form,
      entityType,
      [...this.#entities.values()],
      this.#documentContext,
    );
    if (match.outcome === "new") {
      return snapshot(this.#create(entityType, [form], match.needsReview));
    }
    const entity = this.#get(match.entity.id);
    if (!entity.surfaceForms.includes(form)) entity.surfaceForms.push(form);
    if (match.outcome === "attached") entity.needsReview = true;
    return snapshot(entity);
  }

  /**
   * Contexte du document en cours de transformation, posé par `transform`
   * avant la résolution et retiré après (`{}`). Hors du contrat `Session`.
   */
  setDocumentContext(context: ResolutionContext): void {
    this.#documentContext = context;
  }

  entities(): readonly Entity[] {
    return [...this.#entities.values()].map(snapshot);
  }

  merge(targetId: string, sourceId: string): void {
    if (targetId === sourceId)
      throw new Error("Impossible de fusionner une entité avec elle-même.");
    const target = this.#get(targetId);
    const source = this.#get(sourceId);
    if (target.entityType !== source.entityType) {
      throw new Error("Impossible de fusionner des entités de types différents.");
    }
    for (const f of source.surfaceForms) {
      if (!target.surfaceForms.includes(f)) target.surfaceForms.push(f);
    }
    target.needsReview = false;
    this.#entities.delete(sourceId);
    for (const alias of this.#retired.values()) {
      if (alias.target === sourceId) alias.target = targetId;
    }
    this.#retired.set(source.pseudonym, {
      target: targetId,
      forms: [...new Set(source.surfaceForms.map((f) => normalizeForm(f, source.entityType)))],
      ambiguous: false,
    });
  }

  split(entityId: string, surfaceForm: string): Entity {
    const entity = this.#get(entityId);
    const key = normalizeForm(surfaceForm, entity.entityType);
    const moved = entity.surfaceForms.filter((f) => normalizeForm(f, entity.entityType) === key);
    if (moved.length === 0) throw new Error("Cette forme n'appartient pas à l'entité.");
    if (moved.length === entity.surfaceForms.length) {
      throw new Error("Impossible de scinder la seule forme d'une entité.");
    }
    entity.surfaceForms = entity.surfaceForms.filter((f) => !moved.includes(f));
    // Les formes détachées reprennent le pseudonyme d'un alias qu'elles
    // couvrent entièrement ; tout autre alias touché devient ambigu.
    let reclaimed: string | undefined;
    for (const [pseudonym, alias] of this.#retired) {
      if (alias.target !== entityId || alias.ambiguous) continue;
      if (alias.forms.length === 0) {
        alias.ambiguous = true;
      } else if (alias.forms.includes(key)) {
        if (reclaimed === undefined && alias.forms.every((f) => f === key)) reclaimed = pseudonym;
        else alias.ambiguous = true;
      }
    }
    if (reclaimed !== undefined) this.#retired.delete(reclaimed);
    return snapshot(this.#create(entity.entityType, moved, false, reclaimed));
  }

  byPseudonym(pseudonym: string): Entity | undefined {
    for (const e of this.#entities.values()) if (e.pseudonym === pseudonym) return snapshot(e);
    const alias = this.#retired.get(pseudonym);
    if (!alias || alias.ambiguous) return undefined;
    const entity = this.#entities.get(alias.target);
    return entity && snapshot(entity);
  }

  reservePseudonyms(pseudonyms: Iterable<string>): void {
    // Seules les écritures canoniques sont gardées : l'état reste sérialisable.
    for (const p of pseudonyms) if (isCanonicalPseudonym(p)) this.#reserved.add(p);
  }

  noteOriginalPseudonyms(found: readonly OriginalPseudonym[]): void {
    for (const { canonical, underscore } of found) {
      if (!isCanonicalPseudonym(canonical) || this.#reserved.has(canonical)) continue;
      const attributed =
        this.byPseudonym(canonical) !== undefined || this.isAmbiguousPseudonym(canonical);
      if (!attributed) {
        this.#reserved.add(canonical);
        continue;
      }
      this.#pasted.add(canonical);
      if (!underscore) this.#strictOnly.add(canonical);
    }
  }

  /** Vrai si ce repère a été trouvé dans un texte d'origine sans être attribué : jamais remplacé. */
  isReservedPseudonym(pseudonym: string): boolean {
    return this.#reserved.has(pseudonym);
  }

  /** Vrai si ce repère, déjà attribué, a été retrouvé dans un texte collé ensuite. */
  isPastedPseudonym(pseudonym: string): boolean {
    return this.#pasted.has(pseudonym);
  }

  /** Vrai si seule la forme à tiret bas de ce repère doit être remplacée (voir `noteOriginalPseudonyms`). */
  isStrictOnlyPseudonym(pseudonym: string): boolean {
    return this.#strictOnly.has(pseudonym);
  }

  /**
   * Vrai si ce pseudonyme était celui d'une entité fusionnée puis en partie
   * scindée : on ne sait plus à qui il se rapporte (`byPseudonym` renvoie
   * undefined). À signaler à la réidentification.
   */
  isAmbiguousPseudonym(pseudonym: string): boolean {
    const alias = this.#retired.get(pseudonym);
    return alias !== undefined && alias.ambiguous && this.#entities.has(alias.target);
  }

  #get(id: string): Entity {
    const entity = this.#entities.get(id);
    if (!entity) throw new Error("Entité inconnue dans cette session.");
    return entity;
  }

  #create(
    entityType: EntityType,
    surfaceForms: string[],
    needsReview: boolean,
    reusedPseudonym?: string,
  ): Entity {
    let pseudonym = reusedPseudonym;
    if (pseudonym === undefined) {
      let n = (this.#counters.get(entityType) ?? 0) + 1;
      while (this.#reserved.has(formatPseudonym(entityType, n))) n += 1;
      this.#counters.set(entityType, n);
      pseudonym = formatPseudonym(entityType, n);
    }
    this.#sequence += 1;
    const entity: Entity = {
      id: `entity-${this.#sequence}`,
      entityType,
      pseudonym,
      surfaceForms: [...surfaceForms],
      needsReview,
    };
    this.#entities.set(entity.id, entity);
    return entity;
  }
}

/** Crée une session vide en mémoire. */
export function createSession(options?: SessionOptions): Session {
  return new InMemorySession(options);
}
