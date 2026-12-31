import type { Entity, Session } from "../types/index.ts";
import { InMemorySession } from "../mapping/session.ts";
import { findSuspectTokens, findTokens } from "./tokens.ts";
import {
  civilityOf,
  entityCivilities,
  familyNameOf,
  titleBefore,
  withoutTitles,
} from "../mapping/resolution.ts";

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
  /**
   * Repères précédés dans la réponse d'une civilité que Lessive ne peut pas
   * compléter sans risque : civilité contraire à celle relevée pour la
   * personne (« M. » devant une personne vue avec « Mme »), personne vue avec
   * les deux, ou personne de civilité inconnue dont le nom de famille n'est
   * pas certain (« Claire García López »). Laissés tels quels, à vérifier.
   */
  civility: LeftToken[];
}

/**
 * Forme à écrire après le titre de civilité `title` de la réponse, ou undefined
 * si la civilité contredit celle de la personne (jamais « M. Claire Martin »
 * pour une personne vue avec « Mme »). Le titre de la forme est retiré (pas de
 * « Mme Mme Martin ») ; si la civilité de la personne n'est pas connue, seul le
 * nom de famille est rendu, le genre d'un prénom n'étant pas connu, et
 * seulement s'il est certain (sinon undefined : le repère reste, signalé).
 */
function formAfterTitle(entity: Entity, value: string, title: string): string | undefined {
  if (entity.entityType !== "PERSON") return value;
  const wanted = civilityOf(`${title} x`);
  if (wanted === undefined) return withoutTitles(value); // « Dr », « Me » : pas de civilité.
  const known = entityCivilities(entity);
  if (known.size > 1 || (known.size === 1 && !known.has(wanted))) return undefined;
  // Civilité inconnue : nom de famille seul, s'il est certain ; sinon le repère reste.
  return known.size === 0 ? familyNameOf(value) : withoutTitles(value);
}

/** Forme choisie (la plus longue ou la première) parmi les formes sans titre de l'entité. */
function untitledForm(entity: Entity, choice: "longest" | "first"): string | undefined {
  const forms = entity.surfaceForms.map(withoutTitles);
  if (choice === "first") return forms[0];
  let best: string | undefined;
  for (const f of forms) if (best === undefined || f.length > best.length) best = f;
  return best;
}

function pickForm(entity: Entity, choice: SurfaceFormChoice): string | undefined {
  if (typeof choice === "function") return choice(entity);
  const forms = entity.surfaceForms;
  if (choice === "first") return forms[0];
  let best: string | undefined;
  for (const f of forms) if (best === undefined || f.length > best.length) best = f;
  return best;
}

/** Forme remise par défaut, sans titre devant le repère : sert aussi à l'affichage du bilan. */
export function restoredForm(entity: Entity): string | undefined {
  return entity.entityType === "PERSON"
    ? untitledForm(entity, "longest")
    : pickForm(entity, "longest");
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
  const civility: LeftToken[] = [];
  let out = "";
  let cursor = 0;

  const matches = findTokens(text, session);
  for (const m of matches) {
    const left = { start: m.start, end: m.end, pseudonym: m.canonical };
    const entity = m.status === "known" ? session.byPseudonym(m.canonical) : undefined;
    let value = entity ? pickForm(entity, choice) : undefined;
    const title = titleBefore(text, m.start);
    if (entity && value && title !== undefined) {
      value = formAfterTitle(entity, value, title);
      if (value === undefined) {
        civility.push(left);
        continue;
      }
    } else if (entity?.entityType === "PERSON" && value && typeof choice !== "function") {
      // Sans titre devant le repère, la forme est rendue sans titre : la session garde le titre
      // lu devant une personne (« Mme Martin »), qui ne doit pas s'ajouter à la réponse.
      value = untitledForm(entity, choice);
    }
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
  return { text: out, replacements, unknown, ambiguous, original, pasted, suspect, civility };
}
