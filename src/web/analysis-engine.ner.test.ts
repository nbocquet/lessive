import { describe, expect, it, vi } from "vitest";
import type { NerEngine } from "../core/index.ts";
import { LocalModelMissingError } from "../ner/local-files.ts";
import { loadBundledRegistry } from "./packs.ts";
import { createAnalysisHandler } from "./analysis-engine.ts";
import { recognizeSegments } from "../ner/postprocess.ts";
import type { WorkerRequest, WorkerResponse } from "./analysis-protocol.ts";

describe("worker d'analyse : échec du chargement du NER", () => {
  it.each([false, true])(
    "signale une panne d'inférence, y compris partielle (%s)",
    async (partial) => {
      const out: WorkerResponse[] = [];
      const handler = createAnalysisHandler(
        loadBundledRegistry,
        (r) => out.push(r),
        async () => ({
          load: async () => {},
          dispose: async () => {},
          recognize: async () => {
            let segments = 0;
            await recognizeSegments(
              "Texte inventé. ".repeat(10),
              async () => {
                if (!partial || ++segments === 2) throw new Error("panne synthétique");
                return [];
              },
              { maxChars: 50, overlap: 5 },
            );
            return [];
          },
        }),
      );
      handler.handle({
        type: "analyze",
        id: 1,
        text: "Texte inventé",
        minScore: 0.5,
        manual: [],
        activeRuleIds: [],
        ner: true,
      });
      await expect.poll(() => out.find((r) => r.type === "result")).toBeDefined();
      expect(out.find((r) => r.type === "result")).toMatchObject({ nerStatus: "error" });
    },
  );
  it("relaie l'échec comme avertissement, sans erreur ni valeur du texte, et réessaie ensuite", async () => {
    const out: WorkerResponse[] = [];
    let calls = 0;
    const handler = createAnalysisHandler(
      loadBundledRegistry,
      (r) => out.push(r),
      () => {
        calls++;
        return Promise.reject(new Error("config.json introuvable"));
      },
    );
    const send = async (id: number) => {
      handler.handle({
        type: "analyze",
        id,
        text: "secret",
        minScore: 0.5,
        manual: [],
        activeRuleIds: [],
        ner: true,
      });
      await expect.poll(() => out.find((r) => r.id === id && r.type !== "progress")).toBeDefined();
      return out.find((r) => r.id === id && r.type !== "progress");
    };
    const res = await send(1);
    expect(res?.type).toBe("result");
    expect(res?.type === "result" && res.result.warnings.join(" ")).toContain("modèle introuvable");
    expect(JSON.stringify(out)).not.toContain("secret");
    await send(2);
    expect(calls).toBe(2);
  });
});

describe("worker d'analyse : modèle chargé par l'utilisateur", () => {
  const request = (id: number): WorkerRequest => ({
    type: "analyze",
    id,
    text: "secret",
    minScore: 0.5,
    manual: [],
    activeRuleIds: [],
    ner: true,
  });

  it.each(["ancien d'abord", "courant d'abord"])(
    "libère le chargement obsolète et conserve le moteur courant (%s)",
    async (order) => {
      const out: WorkerResponse[] = [];
      const engine = () => ({
        load: vi.fn(async () => {}),
        recognize: vi.fn(async () => []),
        dispose: vi.fn(async () => {}),
      });
      const old = engine();
      const current = engine();
      let resolveOld!: (engine: NerEngine) => void;
      let resolveCurrent!: (engine: NerEngine) => void;
      const oldLoading = new Promise<NerEngine>((resolve) => {
        resolveOld = resolve;
      });
      const currentLoading = new Promise<NerEngine>((resolve) => {
        resolveCurrent = resolve;
      });
      const load = vi.fn().mockReturnValueOnce(oldLoading).mockReturnValueOnce(currentLoading);
      const handler = createAnalysisHandler(loadBundledRegistry, (r) => out.push(r), load);
      const done = (id: number, type: "result" | "cancelled") =>
        expect.poll(() => out.find((r) => r.id === id && r.type === type)).toBeDefined();

      handler.handle({ type: "set-model", model: { kind: "dev" } });
      handler.handle(request(1));
      handler.handle({ type: "set-model", model: { kind: "cache" } });
      handler.handle(request(2));
      expect(load).toHaveBeenCalledTimes(2);
      expect(load.mock.calls.map((call) => call[1])).toEqual([{ kind: "dev" }, { kind: "cache" }]);

      if (order === "ancien d'abord") {
        resolveOld(old);
        await done(1, "cancelled");
        // La fin du chargement obsolète ne doit pas effacer le chargement courant en attente.
        handler.handle(request(3));
        expect(load).toHaveBeenCalledTimes(2);
        resolveCurrent(current);
        await done(2, "result");
        await done(3, "result");
      } else {
        resolveCurrent(current);
        await done(2, "result");
        resolveOld(old);
        await done(1, "cancelled");
        // Le cache courant est déjà rempli lorsque l'ancien moteur arrive.
        handler.handle(request(3));
        await done(3, "result");
      }
      handler.handle(request(4));
      await done(4, "result");
      expect(old.dispose).toHaveBeenCalledOnce();
      expect(old.recognize).not.toHaveBeenCalled();
      expect(current.dispose).not.toHaveBeenCalled();
      expect(current.recognize).toHaveBeenCalledTimes(3);
      expect(load).toHaveBeenCalledTimes(2);
      expect(out.filter((r) => r.id === 1 && r.type !== "progress")).toEqual([
        { type: "cancelled", id: 1 },
      ]);
      expect(out.filter((r) => r.type === "result").map((r) => r.nerStatus)).toEqual([
        "ready",
        "ready",
        "ready",
      ]);
    },
  );

  it("explique le modèle manquant sans avertissement en double et signale l'état `missing`", async () => {
    const out: WorkerResponse[] = [];
    const handler = createAnalysisHandler(
      loadBundledRegistry,
      (r) => out.push(r),
      () => Promise.reject(new LocalModelMissingError()),
    );
    handler.handle(request(1));
    await expect.poll(() => out.find((r) => r.type === "result")).toBeDefined();
    const result = out.find((r) => r.type === "result");
    expect(result?.type === "result" && result.result.warnings).toHaveLength(1);
    expect(result?.type === "result" && result.result.warnings[0]).toContain("Chargez un modèle");
    expect(result).toMatchObject({ nerStatus: "missing" });
  });

  it("transmet la source du modèle au fournisseur et abandonne le moteur à chaque changement", async () => {
    const out: WorkerResponse[] = [];
    const seen: unknown[] = [];
    let disposed = 0;
    const handler = createAnalysisHandler(
      loadBundledRegistry,
      (r) => out.push(r),
      (_progress, model) => {
        seen.push(model);
        return Promise.resolve({
          load: () => Promise.resolve(),
          recognize: () => Promise.resolve([]),
          dispose: () => {
            disposed++;
            return Promise.resolve();
          },
        });
      },
    );
    const done = async (id: number) =>
      expect.poll(() => out.find((r) => r.id === id && r.type === "result")).toBeDefined();
    handler.handle(request(1));
    await done(1);
    handler.handle(request(2));
    await done(2);
    expect(seen).toEqual([undefined]); // moteur gardé entre deux analyses
    expect(out.filter((r) => r.type === "result" && r.nerStatus === "ready")).toHaveLength(2);

    handler.handle({ type: "set-model", model: { kind: "dev" } });
    expect(disposed).toBe(1);
    handler.handle(request(3));
    await done(3);
    expect(seen).toEqual([undefined, { kind: "dev" }]);
  });
});
