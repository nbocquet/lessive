import { describe, expect, it, vi } from "vitest";
import type { AnalysisContext } from "../core/types/index.ts";
import { TransformersNerEngine } from "./transformers-engine.ts";
import { fakeClassifier } from "./test-helpers.ts";

// Transformers.js est remplacé par un pipeline qui se comporte comme le vrai sur ce point : son
// tokeniseur déclare une fenêtre de 512 jetons, et le pipeline ignore en silence ce qui la dépasse.
const MAX = 512;
const pieces = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)];
const calls: string[] = [];
vi.mock("@huggingface/transformers", () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: () => {
    const inner = fakeClassifier({ Chinwe: "B-PER", Adeyemi: "I-PER" });
    const pipe = (text: string) => {
      calls.push(text);
      const last = pieces(text)[MAX - 3];
      return inner(last ? text.slice(0, last.index + last[0].length) : text);
    };
    const tokenizer = (text: string) => ({ input_ids: { dims: [1, pieces(text).length + 2] } });
    tokenizer.model_max_length = MAX;
    return Promise.resolve(Object.assign(pipe, { tokenizer, dispose: () => undefined }));
  },
}));

const ctx = (): AnalysisContext => {
  let n = 0;
  return { nextId: () => `d${++n}` };
};

describe("TransformersNerEngine : aucune troncature silencieuse (audit, constat 1)", () => {
  it("trouve un nom placé après 512 jetons dans un même segment", async () => {
    const engine = new TransformersNerEngine({ device: "wasm" });
    await engine.load();
    // Données inventées : références techniques denses puis un nom, moins de 1000 caractères.
    const text = `${"a1-b2-c3-d4 ".repeat(80).slice(0, 900)}\nChinwe Adeyemi a signé.`;
    expect(pieces(text).length).toBeGreaterThan(MAX);
    const detections = await engine.recognize(text, ctx());
    expect(detections.map((d) => text.slice(d.start, d.end))).toEqual(["Chinwe Adeyemi"]);
    expect(calls.every((call) => pieces(call).length + 2 <= MAX)).toBe(true);
    await engine.dispose();
  });

  it("garde un seul appel pour un texte qui tient dans la fenêtre", async () => {
    calls.length = 0;
    const engine = new TransformersNerEngine({ device: "wasm" });
    await engine.load();
    const text = "Courriel de Chinwe Adeyemi.";
    const detections = await engine.recognize(text, ctx());
    expect(calls).toEqual([text]);
    expect(detections).toHaveLength(1);
    await engine.dispose();
  });
});
