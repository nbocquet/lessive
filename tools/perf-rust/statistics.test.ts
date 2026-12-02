import assert from "node:assert/strict";
import { test } from "node:test";
import { median } from "./statistics.ts";

test("médiane : moyenne des deux valeurs centrales pour un effectif pair", () => {
  assert.equal(median([9, 1]), 5);
  assert.equal(median([8, 2, 4, 10]), 6);
});

test("médiane : valeur centrale pour un effectif impair et source inchangée", () => {
  const values = [8, 2, 4];
  assert.equal(median(values), 4);
  assert.deepEqual(values, [8, 2, 4]);
  assert.equal(median([3]), 3);
});

test("médiane : absence de mesure sur un échantillon vide", () => {
  assert.ok(Number.isNaN(median([])));
});
