import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frozenLight } from "../tools/freeze-light.mjs";

const frozen = JSON.parse(
  readFileSync(new URL("./support/frozen-light.json", import.meta.url), "utf8"),
);

// The baked light on the tree, the rock, the ground and the water is made under these values: a
// change here makes every bake stale. Change them only with new bakes, and write the table again
// (tools/freeze-light.mjs).
test("the light the bakes are made under stays frozen, shot by shot", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(frozenLight())), frozen);
});

test("the falls and the fault stand under one low sun on the shared sun's bearing", () => {
  const { shots } = frozen,
    { sun } = shots["The falls"];
  assert.deepEqual(shots["Over the fault"].sun, sun);
  assert.ok(Math.abs(sun.azimuth - 24) < 0.5 && Math.abs(sun.height - 14) < 0.5);
  const shared = Object.values(shots).filter((shot) => shot.sun.shared);
  assert.ok(shared.length > 0);
  for (const { sun: key } of shared) {
    assert.deepEqual(key.direction, shared[0].sun.direction);
    assert.ok(Math.abs(key.azimuth - sun.azimuth) < 1 && Math.abs(key.height - 27) < 1);
    assert.deepEqual(key.color, sun.color, "the same evening");
  }
});
