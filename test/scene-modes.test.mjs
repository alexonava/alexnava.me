import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SCENE_OPENING,
  resolveSceneOpening,
  SCENE_VIEWS,
} from "../src/scene/scene-modes.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";

// An ordinary visit opens The watch: main.js chooseOpening() selects it before anything
// resolves (boot.test.mjs). The resolver's own default serves a script that drives the
// scene without that choice.
test("with no address and no selection the resolver falls back to The watch", () => {
  assert.deepEqual(SCENE_VIEWS, ["watch", "coast"]);
  assert.ok(Object.isFrozen(DEFAULT_SCENE_OPENING));
  for (const search of ["", "?quality=high", "?sceneDebug=1", "?tour=0"])
    assert.deepEqual(resolveSceneOpening(search), { view: "watch", angle: 0 });
  assert.equal(DIRECTED_SHOTS.watch[DEFAULT_SCENE_OPENING.angle].name, "The watch");
});

test("public view and angle addresses count angles from one", () => {
  for (const [view, { length }] of [
    ["watch", DIRECTED_SHOTS.watch],
    ["coast", COAST_SHOTS],
  ]) {
    assert.deepEqual(resolveSceneOpening(`?view=${view}`), { view, angle: 0 });
    for (let angle = 1; angle <= length; angle++)
      assert.deepEqual(resolveSceneOpening(`?view=${view}&angle=${angle}`), {
        view,
        angle: angle - 1,
      });
    for (const angle of ["", "0", "-1", "99", "2.5", "invalid"])
      assert.deepEqual(resolveSceneOpening(`?view=${view}&angle=${angle}`), { view, angle: 0 });
  }
  for (const search of [
    "?view=tower",
    "?view=orbit",
    "?view=tree&angle=2",
    "?view=unknown",
    "?view=",
    "?angle=3",
    "?angle=0",
    "?angle=",
  ])
    assert.deepEqual(resolveSceneOpening(search), { view: "watch", angle: 0 });
});

test("scripted selections use the same validated zero-based opening contract", () => {
  assert.deepEqual(resolveSceneOpening("", { view: "watch" }), { view: "watch", angle: 0 });
  assert.deepEqual(resolveSceneOpening("", { view: "coast" }), { view: "coast", angle: 0 });
  assert.deepEqual(resolveSceneOpening("", { view: "coast", angle: 1 }), {
    view: "coast",
    angle: 1,
  });
  assert.deepEqual(resolveSceneOpening("?view=watch", { view: "coast", angle: 2 }), {
    view: "coast",
    angle: 2,
  });
  assert.deepEqual(resolveSceneOpening("?angle=2", { view: "coast" }), { view: "coast", angle: 1 });
  assert.deepEqual(resolveSceneOpening("", { angle: 0 }), { view: "watch", angle: 0 });
  for (const angle of [-1, 3, 1.5, "1"])
    assert.deepEqual(resolveSceneOpening("", { view: "coast", angle }), {
      view: "coast",
      angle: 0,
    });
});
