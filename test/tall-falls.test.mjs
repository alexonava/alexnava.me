import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Group, PerspectiveCamera } from "three";
import {
  COLUMNS,
  FALL,
  RIVER_FIELDS,
  ageAt,
  fallSpeed,
  fallenAfter,
  unpackFallsForm,
} from "../src/scene/tall-falls-form.js";
import {
  FALLS_AIM,
  FALLS_EYE,
  FALLS_SEA,
  FALLS_UPRIGHT,
  FALLS_VIEW,
  FALLS_WIDE,
  fallsLens,
  onPlane,
} from "../src/scene/falls-lens.js";
import { createTallFalls, landingLine } from "../src/scene/tall-falls.js";
import {
  FALLS_FILES,
  FALLS_LAYER,
  createFallsStage,
  fallsSetFor,
} from "../src/scene/tall-falls-stage.js";
import { cinematicSafeArea } from "../src/scene/cinematic.js";

const file = (name) => readFileSync(new URL(`../images/film/${name}`, import.meta.url)),
  bufferOf = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  form = () => unpackFallsForm(bufferOf(file("falls-form.bin")));

test("the water falls 82 ft in the time that height takes, and the air holds its speed", () => {
  const age = ageAt(82);
  // 2.26 s with no air at all.
  assert.ok(age > 2.26 && age < 2.6, String(age));
  assert.ok(Math.abs(fallenAfter(age) - 82) < 1e-6);
  assert.ok(fallSpeed(age) > 50 && fallSpeed(age) < FALL.limit);
  // The first tenth of a second is plain free fall.
  assert.ok(Math.abs(fallenAfter(0.1) - 0.161) < 0.001);
});

test("the fall's heavy columns stand where the lip pours", () => {
  const { brink, rows } = form();
  for (const [middle] of COLUMNS) {
    const row = Math.round(middle / 0.4);
    assert.ok(row < rows && brink[row * RIVER_FIELDS + 6] > 1.5, `a column at ${middle} ft`);
  }
});

test("the river's foam is carried down to the lip, never up", () => {
  const { river, points } = form(),
    LINE = 3,
    PASSED = 4,
    near = [],
    far = [];
  for (let i = 0; i < points; i++) {
    const at = (field) => river[i * RIVER_FIELDS + field],
      away = Math.hypot(at(0) - 80, at(2) - 79);
    assert.ok(Number.isFinite(at(LINE)) && Number.isFinite(at(PASSED)));
    if (at(5) < 0.5 || Math.abs(at(LINE)) > 6) continue;
    if (away < 8) near.push(at(PASSED));
    else if (away > 30 && away < 38) far.push(at(PASSED));
  }
  const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  // 25 to 30 ft of it, at a few feet a second.
  const taken = middle(near) - middle(far);
  assert.ok(taken > 2 && taken < 16, `${taken} s`);
});

test("the falls' packed form reads whole, and a torn or foreign file is refused", () => {
  const { brink, rows, river, points, index } = form();
  assert.equal(brink.length, rows * RIVER_FIELDS);
  assert.equal(river.length, points * RIVER_FIELDS);
  assert.ok(points < 65536 && index.length % 3 === 0);
  // Water goes over the whole lip and to its side: most of the brink pours.
  let pours = 0;
  for (let i = 0; i < rows; i++) pours += brink[i * RIVER_FIELDS + 6] > 0.25;
  assert.ok(pours > 0.7 * rows, `${pours} of ${rows}`);
  const bytes = file("falls-form.bin");
  assert.throws(() => unpackFallsForm(bufferOf(bytes.subarray(0, bytes.length - 2))));
  assert.throws(() => unpackFallsForm(new ArrayBuffer(8)));
  const wrong = Uint8Array.from(bytes);
  wrong[0] = 0;
  assert.throws(() => unpackFallsForm(wrong.buffer));
});

// Every window: where a place on the picture plane lands on it.
const windows = [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [2560, 1080],
    [1024, 600],
    [844, 390],
    [874, 402],
    [402, 660],
    [402, 874],
    [390, 664],
    [360, 640],
    [320, 568],
    [820, 1180],
    [768, 1024],
    [1080, 1920],
  ],
  screenOf = (width, height) => {
    const area = cinematicSafeArea(width, height),
      { fov, anchor } = fallsLens(area, width, height),
      scale = height / 2 / Math.tan((fov * Math.PI) / 360),
      x = area.left + anchor[0] * area.width,
      y = area.top + anchor[1] * area.height;
    return {
      at: (point) => {
        const [across, up] = onPlane(point);
        return [x + across * scale, y - up * scale];
      },
      edges: [-x / scale, (width - x) / scale, (y - height) / scale, y / scale],
    };
  };

test("the river, the whole drop and the landing stand in every window", () => {
  const { brink, rows } = form(),
    landing = landingLine({ brink, rows }, FALLS_SEA);
  for (const [width, height] of windows) {
    const { at } = screenOf(width, height),
      seen = (point, what) => {
        const [x, y] = at(point);
        assert.ok(
          x > 0 && x < width && y > 0 && y < height,
          `${what} at ${width}x${height}: ${x.toFixed(0)},${y.toFixed(0)}`,
        );
      };
    for (let i = 0; i < rows; i++) {
      const [x, z, y, , , , q] = brink.subarray(i * RIVER_FIELDS, (i + 1) * RIVER_FIELDS);
      if (q > 0.6) seen([x, y, z], "the lip");
    }
    for (const [x, z] of landing) seen([x, FALLS_SEA, z], "the landing");
    // The last 35 ft of river behind the lip.
    seen([59.5, 1, 60.5], "the river");
  }
});

test("no window looks past the edge of its picture", () => {
  for (const [width, height] of windows) {
    const box = fallsSetFor(width, height) === "up" ? FALLS_UPRIGHT : FALLS_WIDE,
      { edges } = screenOf(width, height),
      // Widescreen bars cover what lies over and under a wide picture.
      bar = height > width || height <= 500 || width < 1000 ? 0 : 1;
    assert.ok(edges[0] >= box[0] - 1e-6 && edges[1] <= box[1] + 1e-6, `${width}x${height} sides`);
    if (!bar)
      assert.ok(edges[2] >= box[2] - 1e-6 && edges[3] <= box[3] + 1e-6, `${width}x${height} ends`);
  }
});

const maps = () =>
  Object.fromEntries(
    ["rock", "data", "water", "fall", "plumes", "stream", "lace", "waves", "plan", "spill"].map(
      (name) => [name, { image: null, dispose() {} }],
    ),
  );
const view = { ...FALLS_VIEW, layer: "0.6667" };

test("an upright phone draws its sheets with fewer rows, and fewer puffs, than a laptop", () => {
  const parts = (tier) =>
      createTallFalls({ maps: maps(), form: form(), box: FALLS_UPRIGHT, view, tier }).parts,
    points = (tier) =>
      parts(tier).reduce((sum, { geometry }) => sum + geometry.attributes.position.count, 0);
  assert.equal(parts("lean").length, parts("high").length);
  // The stream on the wall is a part of its own, under the river, and the fall begins past it with rock between.
  const names = parts("lean").map(({ name }) => name);
  assert.ok(
    names.indexOf("FallsSpill") > 0 && names.indexOf("FallsSpill") < names.indexOf("FallsRiver"),
  );
  assert.ok(FALL.from >= 4);
  assert.ok(COLUMNS.every(([middle]) => middle > FALL.from));
  assert.ok(points("lean") < 0.75 * points("high"));
  for (const { material } of parts("lean")) assert.equal(material.defines.LEAN, 1);
  for (const { material } of parts("high")) assert.equal(material.defines.LEAN, undefined);
});

function stageWith({ load, size = [1280, 720] } = {}) {
  const camera = new PerspectiveCamera(),
    lamp = { layers: new PerspectiveCamera().layers },
    gpu = { properties: {}, capabilities: {} },
    rendering = {
      renderer: gpu,
      camera,
      lights: { key: lamp },
      tier: "high",
      shadows: 0,
      invalidateShadows() {
        this.shadows++;
      },
    },
    shots = [{ name: "The broken coast" }, { name: "Over the fault" }],
    ticks = [],
    window = { size, asked: 0 };
  const stage = createFallsStage({
    rendering,
    parent: new Group(),
    view,
    shot: { name: "The falls" },
    shots,
    clock: { uniform: { value: 0 }, tick: (now) => ticks.push(now) },
    stage: async () => {},
    drawAhead: async () => 0,
    invalidate: () => window.asked++,
    load: load ?? (async () => ({ maps: maps(), form: form() })),
    size: () => window.size,
  });
  return { stage, rendering, camera, lamp, shots, ticks, window };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20)),
  names = (shots) => shots.map(({ name }) => name);

test("the falls join the tour in their place once ready, and are seen alone", async () => {
  const { stage, rendering, camera, lamp, shots, ticks } = stageWith();
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault"]);
  await settled();
  assert.equal(stage.status, "ready");
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault", "The falls"]);
  const all = camera.layers.mask;
  assert.equal(stage.frame({ shot: "The broken coast" }), false);
  assert.equal(camera.layers.mask, all);
  assert.equal(ticks.length, 0);
  assert.equal(stage.frame({ shot: "The falls" }), true);
  assert.equal(camera.layers.mask, (1 << FALLS_LAYER) | 0);
  // The lights stay counted: no other program changes over the cut.
  assert.ok(lamp.layers.test(camera.layers));
  assert.equal(ticks.length, 1);
  assert.equal(stage.frame({ shot: "Over the fault" }), false);
  assert.equal(camera.layers.mask, all);
  assert.equal(rendering.shadows, 1);
  stage.frame({ shot: "The falls" });
  stage.dispose();
  assert.equal(camera.layers.mask, all);
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault"]);
});

test("a page held still is asked for the frames that bring the falls on screen", async () => {
  const { stage, shots, window } = stageWith(),
    coast = shots.splice(0);
  await settled();
  // Ready before the coast's own shots stand: the falls join in a frame whose camera is already set.
  assert.equal(shots.length, 0);
  shots.push(...coast);
  let before = window.asked;
  stage.frame({ shot: "The broken coast" });
  assert.ok(shots.length === 3 && window.asked > before);
  before = window.asked;
  stage.frame({ shot: "The falls" });
  assert.ok(window.asked > before);
  before = window.asked;
  stage.frame({ shot: "The falls" });
  assert.equal(window.asked, before, "then the page rests");
  stage.dispose();
});

test("without its files the shot never joins, and the tour asks for them twice at most", async () => {
  let asked = 0;
  const { stage, shots } = stageWith({
    load: async () => {
      asked++;
      throw new Error("offline");
    },
  });
  for (let i = 0; i < 5; i++) {
    await settled();
    stage.frame({ shot: "The broken coast" });
  }
  assert.equal(asked, 2);
  assert.equal(stage.status, "failed");
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault"]);
  stage.dispose();
});

test("a window that turns upright gets the other picture, and keeps the first until it is in", async () => {
  const asked = [],
    { stage, window } = stageWith({
      load: async (set) => {
        asked.push(set);
        return { maps: maps(), form: form() };
      },
    });
  await settled();
  const first = stage.root;
  window.size = [402, 660];
  stage.frame({ shot: "The falls" });
  assert.equal(stage.root, first);
  await settled();
  assert.deepEqual(asked, ["wide", "up"]);
  assert.notEqual(stage.root, first);
  assert.equal(stage.root.children[0].material.defines.LEAN, 1);
  stage.dispose();
});

test("a lost context takes the shot off the tour until all of it is made again", async () => {
  const { stage, rendering, shots } = stageWith();
  await settled();
  rendering.renderer.properties = {};
  stage.frame({ shot: "The broken coast" });
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault"]);
  await settled();
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault", "The falls"]);
  stage.dispose();
});

test("each of the falls' files keeps within the size its reader takes", () => {
  const { picture, map, form: most } = FALLS_FILES.maxBytes;
  for (const set of ["wide", "up"]) {
    assert.ok(file(`falls-${set}-rock.webp`).length <= picture);
    for (const name of ["data", "water", "fall"])
      assert.ok(file(`falls-${set}-${name}.webp`).length <= map);
  }
  for (const name of ["plumes", "stream", "lace", "waves", "plan", "spill"])
    assert.ok(file(`falls-${name}.webp`).length <= map);
  assert.ok(file("falls-form.bin").length <= most);
  assert.equal(FALLS_AIM.length + FALLS_EYE.length, 6);
});

test("the falls never move a coast shot's place in the list, whichever stands first", async () => {
  const { stage, shots } = stageWith(),
    coast = shots.splice(0);
  await settled();
  stage.frame({ shot: "The watch" });
  assert.deepEqual(names(shots), [], "they wait for the coast's own shots");
  shots.push(...coast);
  stage.frame({ shot: "Over the fault" });
  assert.deepEqual(names(shots), ["The broken coast", "Over the fault", "The falls"]);
  stage.dispose();
});
