import type { Entity, Session } from "../types/index.ts";
import { InMemorySession } from "../mapping/session.ts";
import { findSuspectTokens, findTokens } from "./tokens.ts";

/** Forme d'origine à restituer : la plus longue (par défaut), la première enregistrée, ou un choix libre. */
export type SurfaceFormChoice = "longest" | "first" | ((entity: Entity) => string);

export interface ReidentifyOptions {
  form?: SurfaceFormChoice;
}

/**
 * Jeton remplacé. Aucune valeur d'origine (R5) : l'interface la relira dans la
 * session au besoin, par `entityId`.
 */
export interface Replacement {
  /** Zone remplacée dans le texte reçu (UTF-16). */
  start: number;
  end: number;
  /** Zone correspondante dans le texte réidentifié (UTF-16). */
  outputStart: number;
  outputEnd: number;
  pseudonym: string;
  entityId: string;
}

/** Jeton laissé tel quel, position dans le texte reçu. */
export interface LeftToken {
  start: number;
  end: number;
  pseudonym: string;
}

export interface ReidentifyResult {
  text: string;
  replacements: Replacement[];
  unknown: LeftToken[];
  ambiguous: LeftToken[];
  /**
   * Repères déjà présents dans un texte d'origine (réservés dans la session) :
   * laissés tels quels, même si une entité porte ce numéro.
   */
  original: LeftToken[];
  /**
   * Repères déjà attribués par la session puis retrouvés dans un texte collé
   * ensuite (une réponse ou un texte déjà passé dans Lessive) : remplacés comme
   * les autres (voir `replacements`), mais listés ici, à vérifier.
   */
  pasted: LeftToken[];
  /**
   * Formes qui ressemblent à un repère de la session sans être reconnues
   * (`PERSONNES_001`, `Person 1`…) : laissées telles quelles, à vérifier.
   * `pseudonym` est le repère qu'elles semblent désigner.
   */
  suspect: LeftToken[];
}

function pickForm(entity: Entity, choice: SurfaceFormChoice): string | undefined {
  if (typeof choice === "function") return choice(entity);
  const forms = entity.surfaceForms;
  if (choice === "first") return forms[0];
  let best: string | undefined;
  for (const f of forms) if (best === undefined || f.length > best.length) best = f;
  return best;
}

/**
 * Remet les valeurs d'origine dans la réponse d'un LLM. Fonction explicite :
 * jamais appelée automatiquement. Les jetons inconnus, ambigus ou déjà présents
 * dans le texte d'origine sont laissés tels quels et listés, comme les formes
 * déformées non reconnues ; un possessif ou pluriel accolé reste en place.
 */
export function reidentify(
  text: string,
  session: Session,
  options: ReidentifyOptions = {},
): ReidentifyResult {
  const choice = options.form ?? "longest";
  const replacements: Replacement[] = [];
  const unknown: LeftToken[] = [];
  const ambiguous: LeftToken[] = [];
  const original: LeftToken[] = [];
  const pasted: LeftToken[] = [];
  let out = "";
  let cursor = 0;

  const matches = findTokens(text, session);
  for (const m of matches) {
    const left = { start: m.start, end: m.end, pseudonym: m.canonical };
    const entity = m.status === "known" ? session.byPseudonym(m.canonical) : undefined;
    const value = entity ? pickForm(entity, choice) : undefined;
    if (!entity || !value) {
      // Ambigu, inconnu, réservé, ou entité sans forme exploitable : laissé tel quel.
      const list =
        m.status === "ambiguous" ? ambiguous : m.status === "original" ? original : unknown;
      list.push(left);
      continue;
    }
    if (session instanceof InMemorySession && session.isPastedPseudonym(m.canonical)) {
      pasted.push(left);
    }
    out += text.slice(cursor, m.start);
    const outputStart = out.length;
    out += value;
    replacements.push({
      ...left,
      outputStart,
      outputEnd: out.length,
      entityId: entity.id,
    });
    cursor = m.end;
  }
  out += text.slice(cursor);
  const suspect = findSuspectTokens(text, session, matches).map((c) => ({
    start: c.start,
    end: c.end,
    pseudonym: c.canonical,
  }));
  return { text: out, replacements, unknown, ambiguous, original, pasted, suspect };
}
