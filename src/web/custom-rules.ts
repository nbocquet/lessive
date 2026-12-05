/** Règles de session : données de packs, sans texte d'exemple ni persistance. */
import { type ActiveRule, type EntityType, type PatternRule } from "../core/index.ts";
import { RuleFileSchema, RuleSchema } from "../core/registry/schema.ts";
import {
  guidedPatternSource,
  readGuidedPattern,
  validLiteral,
  MAX_CONTEXTS,
  MAX_DIGITS,
  type GuidedPattern,
} from "../core/registry/guided-pattern.ts";

export const MAX_RULE_FILE_BYTES = 64 * 1024;
export const MAX_CUSTOM_RULES = 25;
export const MAX_RULE_NAME = 80;
export const CUSTOM_PACK_ID = "custom-session";

export type GuidedRule = GuidedPattern & {
  name: string;
  entityType: EntityType;
};

function invalid(index: number, message: string): never {
  // Ne jamais recopier une valeur reçue dans les erreurs (R5).
  throw new Error(`Règle n° ${index + 1} : ${message}`);
}

export function makeCustomRule(input: GuidedRule, id: string): PatternRule {
  if (!input.name.trim() || input.name.length > MAX_RULE_NAME)
    invalid(0, "nom requis, 80 caractères maximum.");
  if (!validLiteral(input.prefix))
    invalid(0, "préfixe requis, 40 caractères maximum, sans caractère de contrôle.");
  if (
    input.format !== "external" &&
    (!Number.isInteger(input.digits) || input.digits < 1 || input.digits > MAX_DIGITS)
  )
    invalid(0, "nombre de chiffres entre 1 et 18.");
  if (input.contexts.length > MAX_CONTEXTS || input.contexts.some((c) => !validLiteral(c)))
    invalid(0, "au plus cinq libellés de contexte, 40 caractères chacun.");
  const rule = {
    id,
    kind: "pattern",
    entityType: input.entityType,
    description: input.name.trim(),
    score: 0.8,
    flags: "u",
    pattern: guidedPatternSource(input),
  };
  return validateCustomRules({ rules: [rule] })[0]!;
}

/** Validation commune : limites et garde-fou ReDoS AVANT RuleSchema (qui compile). */
export function validateCustomRules(input: unknown): PatternRule[] {
  const file = RuleFileSchema.safeParse(input);
  if (!file.success) throw new Error("Fichier de règles invalide : objet { rules: […] } attendu.");
  if (file.data.rules.length > MAX_CUSTOM_RULES)
    throw new Error("Au plus 25 règles personnalisées.");
  // La forme exportée doit toujours pouvoir être réimportée, même avec 25 règles longues.
  let serialized: string;
  try {
    serialized = JSON.stringify(input, null, 2);
  } catch {
    throw new Error("Fichier de règles invalide.");
  }
  if (new TextEncoder().encode(serialized).length > MAX_RULE_FILE_BYTES)
    throw new Error("Fichier trop volumineux (64 Kio maximum).");
  const ids = new Set<string>();
  return file.data.rules.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid(index, "objet attendu.");
    const r = raw as Record<string, unknown>;
    if (
      typeof r.id !== "string" ||
      r.id.length > MAX_RULE_NAME ||
      typeof r.description !== "string" ||
      !r.description.trim() ||
      r.description.length > MAX_RULE_NAME
    )
      invalid(index, "identifiant et nom requis, 80 caractères maximum.");
    if (ids.has(r.id)) invalid(index, "identifiant en double.");
    ids.add(r.id);
    if (
      r.kind !== "pattern" ||
      typeof r.pattern !== "string" ||
      r.flags !== "u" ||
      !readGuidedPattern(r.pattern)
    )
      invalid(
        index,
        "motif non pris en charge par cet éditeur guidé (référence numérique ou login externe).",
      );
    // Ces options changeraient le sens du formulaire après réimport.
    if (
      r.validator !== undefined ||
      r.context !== undefined ||
      r.languages !== undefined ||
      r.score !== 0.8 ||
      r.enabled === false
    )
      invalid(index, "options non prises en charge par cet éditeur guidé.");
    const result = RuleSchema.safeParse(raw);
    if (!result.success || result.data.kind !== "pattern")
      invalid(index, "schéma de règle invalide.");
    return result.data;
  });
}

export function importCustomRules(json: string): PatternRule[] {
  if (
    json.length > MAX_RULE_FILE_BYTES ||
    new TextEncoder().encode(json).length > MAX_RULE_FILE_BYTES
  )
    throw new Error("Fichier trop volumineux (64 Kio maximum).");
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error("Fichier JSON illisible.");
  }
  return validateCustomRules(data);
}

export function exportCustomRules(rules: readonly PatternRule[]): string {
  const json = JSON.stringify({ rules: validateCustomRules({ rules }) }, null, 2);
  if (new TextEncoder().encode(json).length > MAX_RULE_FILE_BYTES)
    throw new Error("Fichier trop volumineux (64 Kio maximum).");
  return json;
}

export function customActiveRules(input: unknown): ActiveRule[] {
  return validateCustomRules(input).map((rule) => ({
    rule,
    packId: CUSTOM_PACK_ID,
    globalId: `${CUSTOM_PACK_ID}/${rule.id}`,
  }));
}
