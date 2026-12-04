import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalModelCache } from "./local-files.ts";
import { TransformersNerEngine } from "./transformers-engine.ts";
import { createAnalysisHandler } from "../web/analysis-engine.ts";
import { loadBundledRegistry } from "../web/packs.ts";
import type { WorkerResponse } from "../web/analysis-protocol.ts";

const fake = vi.hoisted(() => ({
  env: {
    localModelPath: "/initial/",
    useCustomCache: false,
    customCache: null as LocalModelCache | null,
    useBrowserCache: false,
    useWasmCache: true,
    allowRemoteModels: false,
    allowLocalModels: true,
    fetch: async () => new Response(null, { status: 404 }),
    backends: { onnx: { wasm: { wasmPaths: "/initial-wasm/", numThreads: 2 } } },
  },
  pipeline: vi.fn(),
}));
vi.mock("@huggingface/transformers", () => fake);

const releases: (() => void)[] = [];
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  releases.push(resolve);
  return { promise, resolve };
}
const engines: TransformersNerEngine[] = [];
function engine(owner: string, reads: string[]) {
  const value = new TransformersNerEngine({
    modelLabel: owner,
    modelFiles: (file) => {
      reads.push(`${owner}/${file}`);
      return new Response(owner);
    },
  });
  engines.push(value);
  return value;
}
const pipe = () => Object.assign(async () => [], { dispose: vi.fn(async () => {}) });
const read = async (id: string, file: string) =>
  (await fake.env.customCache?.match(`/models/${id}/${file}`))?.text();
const initial = () =>
  expect(fake.env).toMatchObject({
    localModelPath: "/initial/",
    useCustomCache: false,
    customCache: null,
    useBrowserCache: false,
    useWasmCache: true,
    backends: { onnx: { wasm: { wasmPaths: "/initial-wasm/", numThreads: 2 } } },
  });

afterEach(async () => {
  for (const resolve of releases.splice(0)) resolve();
  await Promise.all(engines.splice(0).map((value) => value.dispose()));
  fake.pipeline.mockReset();
  initial();
});

describe("initialisation Transformers.js : provenance des fichiers", () => {
  it("sérialise deux sources pendant set-model et libère seulement le pipeline obsolète", async () => {
    const gate = deferred();
    const reads: string[] = [];
    const identities: string[] = [];
    const oldPipe = pipe();
    const currentPipe = pipe();
    fake.pipeline.mockImplementation(async (_task: string, id: string) => {
      identities.push(id);
      const owner = identities.length === 1 ? "ancien" : "courant";
      expect(await read(id, "config.json")).toBe(owner);
      if (owner === "ancien") await gate.promise;
      expect(await read(id, "tokenizer.json")).toBe(owner);
      expect(await read(id, "onnx/model_quantized.onnx")).toBe(owner);
      return owner === "ancien" ? oldPipe : currentPipe;
    });
    const out: WorkerResponse[] = [];
    const handler = createAnalysisHandler(
      loadBundledRegistry,
      (r) => out.push(r),
      async (_progress, spec) => {
        const value = engine(spec?.kind === "dev" ? "ancien" : "courant", reads);
        await value.load();
        return value;
      },
    );
    const analyze = (id: number) =>
      handler.handle({
        type: "analyze",
        id,
        text: "Exemple fictif.",
        activeRuleIds: [],
        manual: [],
        minScore: 0.5,
        ner: true,
      });
    handler.handle({ type: "set-model", model: { kind: "dev" } });
    analyze(1);
    await vi.waitFor(() => expect(reads).toEqual(["ancien/config.json"]));
    handler.handle({ type: "set-model", model: { kind: "cache" } });
    analyze(2);
    // Le nouveau moteur attend sans remplacer le cache pendant les lectures de l'ancien.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.pipeline).toHaveBeenCalledTimes(1);
    gate.resolve();
    await vi.waitFor(() =>
      expect(out.some((r) => r.id === 1 && r.type === "cancelled")).toBe(true),
    );
    await vi.waitFor(() => expect(out.some((r) => r.id === 2 && r.type === "result")).toBe(true));
    expect(identities[0]).not.toBe(identities[1]);
    expect(reads).toEqual([
      "ancien/config.json",
      "ancien/tokenizer.json",
      "ancien/onnx/model_quantized.onnx",
      "courant/config.json",
      "courant/tokenizer.json",
      "courant/onnx/model_quantized.onnx",
    ]);
    expect(oldPipe.dispose).toHaveBeenCalledOnce();
    expect(currentPipe.dispose).not.toHaveBeenCalled();
    analyze(3);
    await vi.waitFor(() => expect(out.some((r) => r.id === 3 && r.type === "result")).toBe(true));
    expect(fake.pipeline).toHaveBeenCalledTimes(2);
    initial();
  });

  it("restaure l'environnement après erreur et refuse une lecture tardive visant l'ancien identifiant", async () => {
    const gate = deferred();
    const reads: string[] = [];
    let oldId = "";
    const old = engine("ancien", reads);
    const current = engine("courant", reads);
    fake.pipeline
      .mockImplementationOnce(async (_task: string, id: string) => {
        oldId = id;
        expect(await read(id, "config.json")).toBe("ancien");
        await gate.promise;
        throw new Error("Échec synthétique du pipeline.");
      })
      .mockImplementationOnce(async (_task: string, id: string) => {
        // Une branche asynchrone d'un pipeline échoué peut encore demander un fichier.
        // L'identité propre à sa source empêche alors toute lecture du nouveau modèle.
        expect(await read(oldId, "tokenizer.json")).toBeUndefined();
        expect(await read(id, "config.json")).toBe("courant");
        expect(await read(id, "tokenizer.json")).toBe("courant");
        return pipe();
      });
    const rejected = expect(old.load()).rejects.toThrow("Échec synthétique");
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    const loaded = current.load();
    gate.resolve();
    await rejected;
    await loaded;
    expect(reads).toEqual(["ancien/config.json", "courant/config.json", "courant/tokenizer.json"]);
    initial();
  });

  it("ne libère pas le verrou pendant une annulation et libère le pipeline obtenu tardivement", async () => {
    const gate = deferred();
    const reads: string[] = [];
    const old = engine("ancien", reads);
    const current = engine("courant", reads);
    const oldPipe = pipe();
    fake.pipeline
      .mockImplementationOnce(async (_task: string, id: string) => {
        expect(await read(id, "config.json")).toBe("ancien");
        await gate.promise;
        expect(await read(id, "tokenizer.json")).toBe("ancien");
        return oldPipe;
      })
      .mockImplementationOnce(async (_task: string, id: string) => {
        expect(await read(id, "config.json")).toBe("courant");
        return pipe();
      });
    const aborted = expect(old.load()).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    const disposed = old.dispose();
    const loaded = current.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.pipeline).toHaveBeenCalledTimes(1);
    gate.resolve();
    await Promise.all([aborted, disposed, loaded]);
    expect(oldPipe.dispose).toHaveBeenCalledOnce();
    expect(reads).toEqual(["ancien/config.json", "ancien/tokenizer.json", "courant/config.json"]);
    initial();
  });

  it("saute un moteur libéré pendant son attente et permet une nouvelle tentative après erreur", async () => {
    const gate = deferred();
    const reads: string[] = [];
    const first = engine("premier", reads);
    const cancelled = engine("annulé", reads);
    const retry = engine("réessai", reads);
    fake.pipeline
      .mockImplementationOnce(async () => {
        await gate.promise;
        return pipe();
      })
      .mockRejectedValueOnce(new Error("Échec synthétique."))
      .mockImplementationOnce(async (_task: string, id: string) => {
        expect(await read(id, "config.json")).toBe("réessai");
        return pipe();
      });
    const started = first.load();
    const aborted = expect(cancelled.load()).rejects.toMatchObject({ name: "AbortError" });
    const disposed = cancelled.dispose();
    gate.resolve();
    await Promise.all([started, aborted, disposed]);
    expect(fake.pipeline).toHaveBeenCalledTimes(1);
    await expect(retry.load()).rejects.toThrow("Échec synthétique");
    initial();
    await retry.load();
    expect(reads).toEqual(["réessai/config.json"]);
  });
});
