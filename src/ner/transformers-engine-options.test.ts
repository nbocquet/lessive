import { beforeEach, describe, expect, it, vi } from "vitest";
import { TransformersNerEngine } from "./transformers-engine.ts";

// Transformers.js est remplacé : aucun modèle n'est chargé, on observe seulement les options
// transmises à `pipeline`.
const pipelineCalls: Record<string, unknown>[] = [];
vi.mock("@huggingface/transformers", () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: (_task: string, _model: string, options: Record<string, unknown>) => {
    pipelineCalls.push(options);
    return Promise.resolve(Object.assign(() => Promise.resolve([]), { dispose: () => undefined }));
  },
}));

const optionsOf = async (engineOptions: ConstructorParameters<typeof TransformersNerEngine>[0]) => {
  const engine = new TransformersNerEngine(engineOptions);
  await engine.load();
  await engine.dispose();
  return pipelineCalls.at(-1)!;
};

describe("TransformersNerEngine : fils d'ONNX Runtime", () => {
  beforeEach(() => {
    pipelineCalls.length = 0;
  });

  it("transmet intraOpNumThreads sous Node (device cpu)", async () => {
    const options = await optionsOf({ device: "cpu", intraOpNumThreads: 3 });
    expect(options).toMatchObject({ device: "cpu", session_options: { intraOpNumThreads: 3 } });
  });

  it("ne pose aucune option de session par défaut", async () => {
    expect(await optionsOf({ device: "cpu" })).not.toHaveProperty("session_options");
    expect(await optionsOf({})).not.toHaveProperty("session_options");
  });

  it("ignore intraOpNumThreads hors du chemin cpu : le navigateur ne change pas", async () => {
    for (const device of ["wasm", "webgpu"] as const) {
      expect(await optionsOf({ device, intraOpNumThreads: 3 })).not.toHaveProperty(
        "session_options",
      );
    }
    expect(await optionsOf({ intraOpNumThreads: 3 })).toMatchObject({ device: "wasm" });
    expect(pipelineCalls.at(-1)).not.toHaveProperty("session_options");
  });
});
