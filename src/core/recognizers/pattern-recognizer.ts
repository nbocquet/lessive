import type {
  AnalysisContext,
  Detection,
  EntityType,
  Language,
  PatternRule,
  Recognizer,
  Validator,
} from "../types/index.ts";
import { patternPrefilter } from "./pattern-prefilter.ts";
import { ABORT_CHECK_INTERVAL, assertInputLength, formatScore, throwIfAborted } from "./errors.ts";

const ALLOWED_FLAGS = new Set(["i", "m", "s", "u"]);

/** Vérifie les drapeaux d'une règle : seuls i, m, s, u, sans doublon. `g` est ajouté par le moteur. */
function checkFlags(ruleId: string, flags: string): void {
  const seen = new Set<string>();
  for (const f of flags) {
    if (!ALLOWED_FLAGS.has(f)) {
      throw new Error(
        `Règle « ${ruleId} » : drapeau d'expression régulière « ${f} » interdit (autorisés : i, m, s, u ; « g » est ajouté par le moteur).`,
      );
    }
    if (seen.has(f)) {
      throw new Error(`Règle « ${ruleId} » : drapeau « ${f} » en double.`);
    }
    seen.add(f);
  }
}

/** Avance d'un point de code (évite de couper une paire de substitution avec le drapeau u). */
function nextIndex(text: string, index: number): number {
  const cp = text.codePointAt(index);
  return index + (cp !== undefined && cp > 0xffff ? 2 : 1);
}

/** Détecteur par expression régulière, avec validateur optionnel injecté. */
export class PatternRecognizer implements Recognizer {
  readonly id: string;
  readonly packId: string;
  readonly supportedEntities: readonly EntityType[];
  readonly languages: readonly Language[] | "any";
  private readonly source: string;
  private readonly flags: string;
  private readonly rule: PatternRule;
  private readonly validator: Validator | undefined;
  private readonly prefilter: RegExp | undefined;
  private readonly prefilterKey: string | undefined;
  /** Instance réutilisée d'un appel à l'autre : la construire à chaque analyse coûtait plus que la recherche. */
  private readonly regex: RegExp;
  /** Une capture réservée peut délimiter la détection dans une correspondance plus large. */
  private readonly capturesDetection: boolean;
  /** Vrai pendant la boucle de correspondance, synchrone : un appel réentrant prend une instance propre. */
  private scanning = false;

  /**
   * @param validator fonction fournie par le registre ; obligatoire si la règle déclare un validateur.
   */
  constructor(rule: PatternRule, packId: string, validator?: Validator) {
    this.rule = rule;
    this.validator = validator;
    this.packId = packId;
    this.id = `${packId}/${rule.id}`;
    this.supportedEntities = [rule.entityType];
    this.languages =
      rule.languages === undefined || rule.languages === "any" ? "any" : rule.languages;
    checkFlags(rule.id, rule.flags ?? "");
    if (rule.validator !== undefined && validator === undefined) {
      throw new Error(
        `Règle « ${rule.id} » : le validateur « ${rule.validator} » est déclaré mais n'a pas été fourni.`,
      );
    }
    this.source = rule.pattern;
    this.capturesDetection = this.source.includes("(?<lessiveDetection>");
    this.flags = (rule.flags ?? "") + (this.capturesDetection ? "gd" : "g");
    try {
      this.regex = new RegExp(this.source, this.flags);
    } catch {
      throw new Error(`Règle « ${rule.id} » : expression régulière invalide.`);
    }
    this.prefilter = patternPrefilter(this.source, this.flags);
    this.prefilterKey = this.prefilter?.toString();
  }

  async analyze(
    text: string,
    ctx: AnalysisContext,
    prefilterResults?: Map<string, boolean>,
  ): Promise<Detection[]> {
    assertInputLength(text);
    throwIfAborted(ctx.signal);
    if (this.prefilter) {
      const key = this.prefilterKey!;
      let possible = prefilterResults?.get(key);
      if (possible === undefined) {
        possible = this.prefilter.test(text);
        prefilterResults?.set(key, possible);
      }
      if (!possible) return [];
    }
    const { rule } = this;
    // La boucle ne contient aucun await : l'instance partagée n'est jamais entrelacée entre deux
    // analyses concurrentes. Un appel réentrant (par exemple depuis `nextId`) utilise sa propre copie.
    const shared = !this.scanning;
    const re = shared ? this.regex : new RegExp(this.source, this.flags);
    re.lastIndex = 0;
    if (shared) this.scanning = true;
    const detections: Detection[] = [];
    try {
      let iterations = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (++iterations % ABORT_CHECK_INTERVAL === 0) throwIfAborted(ctx.signal);
        if (m[0].length === 0) {
          // Correspondance vide : on avance pour ne pas boucler indéfiniment, sans créer de détection.
          re.lastIndex = nextIndex(text, re.lastIndex);
          continue;
        }
        // Une branche sans capture consomme un candidat sans produire de détection. Cela permet
        // notamment de dépasser une URL ordinaire en une fois, sans réessayer ses schémas imbriqués.
        const range: [number, number] | undefined =
          m.indices?.groups && Object.hasOwn(m.indices.groups, "lessiveDetection")
            ? m.indices.groups.lessiveDetection
            : [m.index, m.index + m[0].length];
        if (!range || range[0] === range[1]) continue;
        const [start, end] = range;
        const explanation = [`motif « ${rule.id} » (score ${formatScore(rule.score)})`];
        let score = rule.score;
        let validated: boolean | undefined;
        if (this.validator) {
          if (!this.validator(text.slice(start, end))) continue;
          score = 1;
          validated = true;
          explanation.push(`validateur ${rule.validator} réussi → 1,0`);
        }
        const d: Detection = {
          id: ctx.nextId(),
          start,
          end,
          entityType: rule.entityType,
          score,
          recognizerId: this.id,
          packId: this.packId,
          source: "pattern",
          explanation,
        };
        if (validated) d.validated = true;
        detections.push(d);
      }
    } finally {
      if (shared) this.scanning = false;
    }
    return detections;
  }
}
