/**
 * Logique du worker d'analyse, sans accès à `self` : testable en Node (T5.1).
 * `analysis.worker.ts` ne fait que la brancher sur `postMessage`.
 */
import {
  AbortError,
  collectAmbiguousNames,
  createAnalyzer,
  type ActiveRule,
  type Analyzer,
  type NerEngine,
  type PackRegistry,
} from "../core/index.ts";
import { LocalModelMissingError } from "../ner/local-files.ts";
import { NER_INACTIVE_WARNING } from "../core/analyzer/analyzer.ts";
import type {
  AnalysisErrorCode,
  AnalyzeRequest,
  ModelSourceSpec,
  NerStatus,
  WorkerRequest,
  WorkerResponse,
} from "./analysis-protocol.ts";
import type { NerProvider } from "./ner-provider.ts";
import { customActiveRules } from "./custom-rules.ts";

export interface AnalysisHandler {
  handle(request: WorkerRequest): void;
}

class RequestError extends Error {
  readonly code: AnalysisErrorCode;

  constructor(code: AnalysisErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "RequestError";
  }
}

/** Toutes les règles du registre, packs dans l'ordre des dépendances, sans tenir compte de l'activation. */
function allRules(registry: PackRegistry): ActiveRule[] {
  return registry.orderedPacks().flatMap((pack) =>
    pack.rules.map((rule) => ({
      globalId: `${pack.manifest.id}/${rule.id}`,
      packId: pack.manifest.id,
      rule,
    })),
  );
}

/** Message d'erreur sûr : jamais de valeur du texte (R5). */
function toResponseError(err: unknown): { code: AnalysisErrorCode; message: string } {
  if (err instanceof RequestError) return { code: err.code, message: err.message };
  // Les RangeError du moteur (texte trop long, bornes manuelles) sont sans valeur par contrat.
  if (err instanceof RangeError) return { code: "invalid_input", message: err.message };
  return { code: "internal", message: "Erreur interne pendant l'analyse." };
}

/**
 * @param getRegistry registre des packs ; peut lever (pack invalide) : l'erreur est alors renvoyée à chaque requête.
 * @param post envoi d'une réponse à la page.
 * @param loadNer fournisseur du moteur NER (voir `ner-provider.ts`).
 */
export function createAnalysisHandler(
  getRegistry: () => PackRegistry,
  post: (response: WorkerResponse) => void,
  loadNer: NerProvider,
): AnalysisHandler {
  const controllers = new Map<number, AbortController>();
  let analyzerCache: { key: string; analyzer: Analyzer } | undefined;
  let nerEngine: NerEngine | undefined;
  let nerLoading: Promise<NerEngine | undefined> | undefined;
  let modelRevision = 0;
  /** Source du modèle choisie par la page ; sans message, le worker lit Cache Storage. */
  let modelSpec: ModelSourceSpec | undefined;

  /** Un chargement partagé par révision ; sa résolution ne peut écraser une source plus récente. */
  function engineFor(onProgress: (progress: number) => void): Promise<NerEngine | undefined> {
    if (nerEngine) return Promise.resolve(nerEngine);
    if (nerLoading) return nerLoading;
    const revision = modelRevision;
    const pending = loadNer(onProgress, modelSpec)
      .then(async (engine) => {
        if (revision !== modelRevision) {
          await engine?.dispose().catch(() => undefined);
          throw new AbortError();
        }
        nerEngine = engine;
        return engine;
      })
      .finally(() => {
        // Un ancien chargement ne doit pas effacer celui de la nouvelle source.
        if (nerLoading === pending) nerLoading = undefined;
      });
    nerLoading = pending;
    return pending;
  }

  function analyzerFor(ruleIds: readonly string[], customRules: unknown): Analyzer {
    let custom: ActiveRule[];
    try {
      custom = customActiveRules({ rules: customRules ?? [] });
    } catch {
      throw new RequestError("invalid_request", "Règles personnalisées invalides.");
    }
    const key = JSON.stringify([ruleIds, custom]);
    if (analyzerCache?.key === key) return analyzerCache.analyzer;
    const rules = allRules(getRegistry());
    const known = new Map(rules.map((r) => [r.globalId, r]));
    const unknown = ruleIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new RequestError("invalid_request", `Règle(s) inconnue(s) : ${unknown.join(", ")}.`);
    }
    const wanted = new Set(ruleIds);
    const analyzer = createAnalyzer([...rules.filter((r) => wanted.has(r.globalId)), ...custom]);
    analyzerCache = { key, analyzer };
    return analyzer;
  }

  async function run(req: AnalyzeRequest, signal: AbortSignal): Promise<void> {
    const revision = modelRevision;
    post({ type: "progress", id: req.id, stage: "rules", progress: 0 });
    const analyzer = analyzerFor(req.activeRuleIds, req.customRules);
    const extraWarnings: string[] = [];
    let ner: NerEngine | undefined;
    let nerStatus: NerStatus | undefined;
    if (req.ner) {
      nerStatus = "ready";
      try {
        // Chargement paresseux au premier besoin ; un échec n'est pas mis en cache (le modèle
        // peut être chargé ensuite) et ne fait jamais échouer l'analyse : simple avertissement.
        ner = await engineFor((progress) => {
          if (!signal.aborted && revision === modelRevision)
            post({ type: "progress", id: req.id, stage: "ner", progress });
        });
        if (revision !== modelRevision) throw new AbortError();
        if (!ner) {
          nerStatus = "error";
          extraWarnings.push(
            "Le modèle de reconnaissance des noms n’a pas pu être utilisé. Seules les règles intégrées ont été appliquées : des noms peuvent rester en clair. Vérifiez le modèle dans les Réglages, puis relancez l’analyse.",
          );
        }
      } catch (err) {
        if (signal.aborted || revision !== modelRevision || err instanceof AbortError)
          throw new AbortError();
        if (err instanceof LocalModelMissingError) {
          nerStatus = "missing";
          extraWarnings.push(
            "Aucun modèle de reconnaissance des noms n’est chargé. Seules les règles intégrées ont été appliquées : des noms peuvent rester en clair. Chargez un modèle dans les Réglages, puis relancez l’analyse.",
          );
        } else {
          nerStatus = "error";
          // Message volontairement générique : l'erreur d'origine peut citer des chemins, jamais le texte (R5).
          extraWarnings.push(
            "La reconnaissance des noms a échoué : modèle introuvable ou illisible. Seules les règles intégrées ont été appliquées : des noms peuvent rester en clair. Rechargez le modèle dans les Réglages, puis relancez l’analyse.",
          );
        }
      }
    }
    // Les prénoms ambigus viennent de toutes les règles, même désactivées : désactiver
    // `prenoms-ambigus` ne doit pas faire propager « Rose » ou « Pierre » seuls.
    const ambiguousGivenNames = collectAmbiguousNames(allRules(getRegistry())).given;
    const result = await analyzer.analyze(req.text, {
      minScore: req.minScore,
      signal,
      manual: req.manual,
      ambiguousGivenNames,
      ...(req.knownPersons && req.knownPersons.length > 0
        ? { knownPersons: req.knownPersons }
        : {}),
      ...(req.language ? { language: req.language } : {}),
      ...(ner
        ? {
            ner: {
              load: (progress) => ner!.load(progress),
              dispose: () => ner!.dispose(),
              async recognize(text, context) {
                try {
                  return await ner!.recognize(text, context);
                } catch (error) {
                  // État structuré capturé avant le repli de l'analyseur, sans lire ses messages.
                  nerStatus = "error";
                  throw error;
                }
              },
            },
          }
        : {}),
    });
    if (signal.aborted || (req.ner && revision !== modelRevision)) throw new AbortError();
    post({
      type: "result",
      id: req.id,
      result: {
        ...result,
        warnings: [
          ...extraWarnings,
          ...result.warnings.filter(
            (warning) => extraWarnings.length === 0 || warning !== NER_INACTIVE_WARNING,
          ),
        ],
      },
      ...(nerStatus ? { nerStatus } : {}),
    });
  }

  return {
    handle(request) {
      if (request.type === "cancel") {
        controllers.get(request.id)?.abort();
        return;
      }
      if (request.type === "set-model") {
        modelRevision++;
        modelSpec = request.model;
        // Le moteur en mémoire lit l'ancien modèle : on l'abandonne, le suivant sera rechargé.
        const old = nerEngine;
        nerEngine = undefined;
        nerLoading = undefined;
        void old?.dispose().catch(() => undefined);
        return;
      }
      const controller = new AbortController();
      controllers.set(request.id, controller);
      void run(request, controller.signal)
        .catch((err: unknown) => {
          if (controller.signal.aborted || err instanceof AbortError) {
            post({ type: "cancelled", id: request.id });
          } else {
            post({ type: "error", id: request.id, ...toResponseError(err) });
          }
        })
        .finally(() => controllers.delete(request.id));
    },
  };
}
