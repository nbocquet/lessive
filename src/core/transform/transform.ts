import type {
  AppliedTransformation,
  Detection,
  OperatorId,
  Session,
  TransformPlan,
  TransformResult,
} from "../types/index.ts";
import { canReservePseudonyms } from "../mapping/session.ts";
import { findPseudonymsInOriginal } from "../reidentify/tokens.ts";
import {
  civilityOf,
  personCore,
  titleBefore,
  type Civility,
  type ResolutionContext,
} from "../mapping/resolution.ts";
import type { DocumentContextual } from "../mapping/session.ts";
import { OPERATORS } from "./operators/index.ts";

/**
 * Erreur de transformation. Son message ne contient jamais de valeur
 * originale (R5) : uniquement des identifiants de détection et des positions.
 */
export class TransformError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransformError";
  }
}

/** Vrai si une borne tombe entre les deux moitiés d'une paire de substitution UTF-16. */
function splitsSurrogatePair(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false;
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function chooseOperator(d: Detection, plan: TransformPlan): OperatorId {
  const id =
    plan.byDetectionId?.[d.id] ?? plan.byEntityType?.[d.entityType] ?? plan.defaultOperator;
  if (!Object.hasOwn(OPERATORS, id)) {
    throw new TransformError(`Opérateur inconnu pour la détection ${d.id}.`);
  }
  if (plan.mode === "masking" && id === "pseudonymize") {
    throw new TransformError(
      `L'opérateur pseudonymize est interdit en mode masquage (détection ${d.id}).`,
    );
  }
  return id;
}

/**
 * Applique un plan de transformation à un texte.
 *
 * Priorité des opérateurs : `byDetectionId` > `byEntityType` > `defaultOperator`.
 *
 * 1. Validation : toute détection hors du texte, vide, chevauchante ou dont
 *    une borne coupe une paire de substitution UTF-16 (R7) fait échouer l'appel (`TransformError`) avant tout remplacement.
 * 2. Réservation : les repères déjà écrits dans le texte (`PERSONNE_001`,
 *    `URL 2`…, voir `findPseudonymsInOriginal`) sont transmis à la session
 *    quand elle le permet (`PseudonymReserver`) : un numéro non attribué est
 *    réservé et laissé tel quel au retour ; un numéro déjà attribué garde sa
 *    personne, signalé au retour.
 * 3. Résolution : les noms complets de personnes sont résolus d'abord (dans l'ordre du texte), puis
 *    les remplacements sont calculés dans l'ORDRE DU TEXTE, de
 *    sorte que la première personne citée reçoive `PERSONNE_001`.
 * 4. Assemblage : le texte final est construit en une passe, chaque
 *    remplacement recevant sa position (`outputStart`/`outputEnd`) dans le
 *    texte FINAL. Les positions d'entrée restent celles du texte original (R7).
 *
 * `applied` et les erreurs ne contiennent jamais la valeur originale (R5).
 * `applied` est trié par position croissante.
 */
export function transform(
  text: string,
  detections: readonly Detection[],
  plan: TransformPlan,
  session?: Session,
): TransformResult {
  const sorted = [...detections].sort((a, b) => a.start - b.start || a.end - b.end);

  let previous: Detection | undefined;
  for (const d of sorted) {
    if (!Number.isInteger(d.start) || !Number.isInteger(d.end)) {
      throw new TransformError(`Positions non entières pour la détection ${d.id}.`);
    }
    if (d.start < 0 || d.end > text.length) {
      throw new TransformError(
        `La détection ${d.id} (${d.start}-${d.end}) sort du texte (longueur ${text.length}).`,
      );
    }
    if (d.start >= d.end) {
      throw new TransformError(`La détection ${d.id} (${d.start}-${d.end}) est vide ou inversée.`);
    }
    if (splitsSurrogatePair(text, d.start) || splitsSurrogatePair(text, d.end)) {
      throw new TransformError(
        `La détection ${d.id} (${d.start}-${d.end}) coupe un caractère codé sur deux unités UTF-16.`,
      );
    }
    if (previous && d.start < previous.end) {
      throw new TransformError(
        `Les détections ${previous.id} et ${d.id} se chevauchent (${previous.start}-${previous.end} et ${d.start}-${d.end}).`,
      );
    }
    previous = d;
  }

  // Choix des opérateurs avant toute résolution : un plan invalide ne laisse
  // aucune entité créée dans la session.
  const operators = sorted.map((d) => chooseOperator(d, plan));

  // Repères déjà écrits dans le texte, pris en compte avant toute résolution : un numéro non
  // attribué est réservé (aucune entité ne le reçoit) ; un numéro déjà attribué garde sa personne.
  if (session && canReservePseudonyms(session)) {
    session.noteOriginalPseudonyms(findPseudonymsInOriginal(text, sorted));
  }
  // Une personne est résolue avec le titre de civilité qui la précède (« Mme » devant
  // « Martin ») quand le pack l'a laissé hors de l'intervalle : la session ne rattache pas
  // « M. Martin » à « Mme Martin ». Le texte remplacé reste l'intervalle détecté.
  const resolvedValue = (d: Detection, i: number): string => {
    const value = text.slice(d.start, d.end);
    if (operators[i] !== "pseudonymize" || d.entityType !== "PERSON") return value;
    if (civilityOf(value) !== undefined) return value;
    const title = titleBefore(text, d.start);
    return title === undefined ? value : `${title} ${value}`;
  };

  // Noms portés avec les deux civilités dans ce document (« M. » et « Mme Marchiset ») : lus
  // avant toute résolution, pour que le rattachement ne dépende pas de l'ordre des mentions.
  const civilitiesByCore = new Map<string, Set<Civility>>();
  sorted.forEach((d, i) => {
    if (operators[i] !== "pseudonymize" || d.entityType !== "PERSON") return;
    const value = resolvedValue(d, i);
    const core = personCore(value);
    const civility = civilityOf(value);
    if (civility === undefined) return;
    let set = civilitiesByCore.get(core);
    if (!set) civilitiesByCore.set(core, (set = new Set()));
    set.add(civility);
  });
  const context: ResolutionContext = {
    contestedCores: new Set(
      [...civilitiesByCore].filter(([, set]) => set.size > 1).map(([core]) => core),
    ),
  };
  const contextual = session as (Session & DocumentContextual) | undefined;
  const withContext = typeof contextual?.setDocumentContext === "function";
  if (withContext) contextual!.setDocumentContext(context);
  try {
    return assemble();
  } finally {
    if (withContext) contextual!.setDocumentContext({});
  }

  /** Résolution puis assemblage, sous le contexte du document. */
  function assemble(): TransformResult {
    // Les noms complets (« Sophie Bernard ») sont résolus avant les formes partielles : sinon un
    // « Bonjour Sophie » placé avant le nom complet recevrait son propre pseudonyme, la session ne
    // rattachant une forme partielle qu'à une entité déjà connue. La résolution est idempotente :
    // l'opérateur retrouvera ensuite la même entité.
    if (session) {
      sorted.forEach((d, i) => {
        if (operators[i] !== "pseudonymize" || d.entityType !== "PERSON") return;
        const value = text.slice(d.start, d.end);
        if (/\S\s+\S/u.test(value.trim())) session.resolve(resolvedValue(d, i), d.entityType);
      });
    }

    const replacements = sorted.map((d, i) => {
      const operator = OPERATORS[operators[i] as OperatorId];
      return operator.apply({
        value: resolvedValue(d, i),
        detection: d,
        session: operators[i] === "pseudonymize" ? session : undefined,
      });
    });

    const pieces: string[] = [];
    const applied: AppliedTransformation[] = [];
    let cursor = 0;
    let outputLength = 0;
    sorted.forEach((d, i) => {
      const replacement = replacements[i] as string;
      const gap = text.slice(cursor, d.start);
      pieces.push(gap, replacement);
      outputLength += gap.length;
      applied.push({
        detectionId: d.id,
        entityType: d.entityType,
        operator: operators[i] as OperatorId,
        originalStart: d.start,
        originalEnd: d.end,
        outputStart: outputLength,
        outputEnd: outputLength + replacement.length,
        replacement,
      });
      outputLength += replacement.length;
      cursor = d.end;
    });
    pieces.push(text.slice(cursor));

    return { text: pieces.join(""), applied, errors: [] };
  }
}
