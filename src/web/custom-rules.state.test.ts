import { describe, expect, it, vi } from "vitest";
import { type AnalysisResult } from "../core/index.ts";
import {
  AnalysisCancelledError,
  AnalysisFailure,
  type AnalysisService,
  type AnalyzeParams,
} from "./analysis-client.ts";
import { createAnalysisHandler } from "./analysis-engine.ts";
import { makeCustomRule, importCustomRules } from "./custom-rules.ts";
import { loadBundledRegistry } from "./packs.ts";
import { AppState } from "./state.svelte.ts";

const rule = makeCustomRule(
  { name: "Référence fictive", entityType: "USERNAME", prefix: "CLT-", digits: 6, contexts: [] },
  "client",
);

/** Protocole réel du worker, sans thread : vérifie toute l'intégration de l'état au moteur. */
function setup(autoAnalysisDelayMs?: number) {
  let id = 0;
  const pending = new Map<number, { resolve(r: AnalysisResult): void; reject(e: Error): void }>();
  const calls: AnalyzeParams[] = [];
  const handler = createAnalysisHandler(
    loadBundledRegistry,
    (response) => {
      const p = pending.get(response.id);
      if (!p || response.type === "progress") return;
      pending.delete(response.id);
      if (response.type === "result") p.resolve(response.result);
      else
        p.reject(
          response.type === "error"
            ? new AnalysisFailure(response.code, response.message)
            : new AnalysisCancelledError(),
        );
    },
    async () => undefined,
  );
  const service: AnalysisService = {
    start(params) {
      calls.push(params);
      const current = ++id;
      const result = new Promise<AnalysisResult>((resolve, reject) =>
        pending.set(current, { resolve, reject }),
      );
      handler.handle({ ...params, type: "analyze", id: current });
      return {
        result,
        cancel() {
          handler.handle({ type: "cancel", id: current });
        },
      };
    },
    dispose() {},
  };
  return {
    app: new AppState({
      service,
      ...(autoAnalysisDelayMs !== undefined ? { autoAnalysisDelayMs } : {}),
    }),
    calls,
    service,
  };
}

describe("règles personnalisées : état et worker", () => {
  it("fait passer toutes les occurrences par Vérifier et les deux modes, comme l’aperçu", async () => {
    const { app } = setup();
    const text = "CLT-004271, CLT-004271. https://example.org/CLT-004271";
    app.setText(text);
    app.setCustomRules({ rules: [rule] });
    const preview = await app.previewCustomRules(text, { rules: [rule] }).result;
    await app.analyze();
    expect(app.analysis).toEqual(preview);
    expect(app.detections.filter((d) => d.packId === "custom-session")).toHaveLength(2);
    app.setMode("pseudonymization");
    const result = app.refreshTransform()!;
    expect(result.applied[0]!.replacement).toBe("LOGIN_001");
    expect(result.applied[1]!.replacement).toBe("LOGIN_001");
    app.setMode("masking");
    expect(app.refreshTransform()!.text).toBe(
      "**********, **********. ******************************",
    );
    app.dispose();
  });

  it("un import ou une activation invalide conserve règles, résultat et validation précédents", async () => {
    const { app } = setup();
    app.setText("CLT-004271.");
    app.setCustomRules({ rules: [rule] });
    await app.analyze();
    app.refreshTransform();
    app.validate();
    const previous = app.analysis;
    const output = app.transformed;
    expect(() => app.setCustomRules({ rules: [{ ...rule, pattern: "(a+)+$" }] })).toThrow();
    expect(() => app.setCustomRules({ rules: importCustomRules("{") })).toThrow();
    expect(app.customRules).toEqual([rule]);
    expect(app.analysis).toBe(previous);
    expect(app.transformed).toBe(output);
    expect(app.validated).toBe(true);
    await app.analyze();
    expect(app.detections).toHaveLength(1);
    app.dispose();
  });

  it("un changement invalide la sortie, relance par le parcours existant et renouvelle le cache worker", async () => {
    const { app, calls } = setup(0);
    app.setText("CLT-004271.");
    await app.analyze();
    expect(app.detections).toHaveLength(0);
    app.refreshTransform();
    app.validate();
    app.setCustomRules({ rules: [rule] });
    expect(app.analysisStale).toBe(true);
    expect(app.validated).toBe(false);
    expect(app.transformed).toBeNull();
    await vi.waitFor(() => expect(app.detections).toHaveLength(1));
    expect(calls.at(-1)!.customRules).toEqual([rule]);
    app.setCustomRules({
      rules: [
        {
          ...rule,
          pattern: makeCustomRule(
            { name: "Autre", entityType: "USERNAME", prefix: "CMD-", digits: 6, contexts: [] },
            "client",
          ).pattern,
        },
      ],
    });
    await vi.waitFor(() => expect(app.detections).toHaveLength(0));
    app.resetRules();
    expect(app.customRules).toEqual([]);
    app.dispose();
  });

  it("le worker refuse aussi un motif dangereux reçu directement, puis reste utilisable", async () => {
    const { service, app } = setup();
    const params = { text: "CLT-004271", activeRuleIds: [], manual: [], minScore: 0.5, ner: false };
    await expect(
      service.start({ ...params, customRules: [{ ...rule, pattern: "(a+)+$" }] }).result,
    ).rejects.toMatchObject({
      code: "invalid_request",
      message: "Règles personnalisées invalides.",
    });
    expect(
      (await service.start({ ...params, customRules: [rule] }).result).detections,
    ).toHaveLength(1);
    app.dispose();
  });
});
