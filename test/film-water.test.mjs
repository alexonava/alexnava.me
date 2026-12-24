import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector4,
} from "three";
import {
  BAY,
  BURST,
  BURSTS,
  burstGeometry,
  createFilmWater,
  FALL,
  fallBacking,
  fallSheets,
  FILM_WATER,
  filmSeaFragment,
  seaGrid,
  SWELL,
  swellAt,
  WIND,
  windWaves,
} from "../src/scene/film-water.js";
import { createMirror, FILM_PLAIN, lipGeometry, plainSteps } from "../src/scene/film-plain.js";
import { filmPart } from "../src/scene/film-switch.js";
import { createFalls, createSea, FALLS, filmSeaParts, SEA } from "../src/scene/ocean.js";
import { RIVER_LINE, riverAt } from "../src/scene/terrain-build.js";

const lib = {
    MIST_UNIFORMS: {},
    RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
    FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
    SLATE_TEXT_GUARD: "",
    MIST_PARS: "",
  },
  drop = { lip: [80, 80, 3], heading: [-0.8, 0.6], along: 20 },
  folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "images", "film"),
  settle = async (turns = 30) => {
    for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
  };

test("the water's switch is off unless the address names it", () => {
  for (const search of ["", "?film=", "?film=waters", "?film=rock", "?water=1"])
    assert.equal(filmPart("water", search), false, search);
  for (const search of ["?film=water", "?film=rock,water", "?film=all"])
    assert.equal(filmPart("water", search), true, search);
});

test("the water's maps are the ones its loader asks for, inside its limits", async () => {
  const names = (await readdir(folder)).filter((name) => name.startsWith("water-"));
  assert.deepEqual(names.sort(), FILM_WATER.files.map((name) => `water-${name}.webp`).sort());
  let total = 0;
  for (const name of names) {
    const { size } = await stat(path.join(folder, name));
    assert.ok(size <= FILM_WATER.maxBytes, `${name} is ${size} bytes`);
    total += size;
  }
  assert.ok(total <= 2 * 1024 * 1024, `the water downloads ${total} bytes`);
});

test("the sea shader lends whole parts, and the film's sea is built from them", () => {
  const sea = createSea({ lib, clock: { uniform: { value: 0 }, tick() {} } }),
    parts = filmSeaParts(sea.material.fragmentShader),
    braces = (text) => [text.split("{").length, text.split("}").length];
  assert.ok(parts.pars.includes("float seaCoast(") && !parts.pars.includes("void main"));
  assert.match(parts.mirror, /^if\(z>-/);
  assert.match(parts.finish, /gl_FragColor=vec4\(c,0\.6667\);\s*\}$/);
  assert.equal(parts.level, SEA.level);
  const [open, shut] = braces(filmSeaFragment(parts));
  assert.equal(open, shut);
  assert.throws(() => filmSeaParts("void main(){}"), /seams/);
  assert.equal(sea.film, null, "without the switch nothing of the film's water is asked for");
  sea.dispose();
});

test("the wind's waves are whole across their patch and carry the slope they are given", () => {
  WIND.patches.forEach((patch, i) => {
    const waves = windWaves(patch, WIND.waves, i + 11);
    assert.equal(waves.length, WIND.waves);
    assert.equal(new Set(waves.map(({ n }) => n.join())).size, waves.length);
    const slope = Math.sqrt(waves.reduce((sum, { height, k }) => sum + (height * k) ** 2 / 2, 0));
    assert.ok(waves.every(({ n }) => n.every(Number.isInteger)));
    assert.ok(
      waves.every(({ n }) => Math.hypot(...n) < WIND.size / 2),
      "none finer than the map",
    );
    assert.ok(Math.abs(slope / patch.slope - 1) < 0.35, `patch ${i} slopes ${slope}`);
    assert.deepEqual(waves, windWaves(patch, WIND.waves, i + 11));
  });
});

test("the open sea keeps the bay's loop at its edge and never repeats as a whole", () => {
  assert.equal(SWELL.length, 8);
  const waves = swellAt(3),
    later = swellAt(3 + BAY.loop),
    turned = (a, b) => Math.abs(Math.sin((a.w - b.w) / 2));
  assert.ok(SWELL.every((_, i) => turned(waves[i], later[i]) < 1e-3));
  assert.ok(
    waves.slice(SWELL.length).some((wave, i) => turned(wave, later[SWELL.length + i]) > 0.1),
  );
  // About two and a half feet either side of still water, at most (the owner's size).
  const heights = Array.from({ length: 4000 }, (_, i) =>
    swellAt(i * 0.37).reduce((sum, { z, w }) => sum + z * Math.sin(w), 0),
  );
  assert.ok(Math.max(...heights) < 2.6 && Math.min(...heights) > -2.6);
});

test("the grid and the bursts are whole, and each burst strikes inside the bay's loop", () => {
  const [columns, rows] = FILM_WATER.grid,
    grid = seaGrid();
  assert.equal(grid.index.count, columns * rows * 6);
  assert.ok(grid.index.array.every((i) => i < grid.attributes.position.count));
  const [s0, n0, along, out] = BAY.box;
  for (const [time, s, n, height, kind] of BURSTS) {
    assert.ok(time >= 0 && time < BAY.loop && height > 0 && height <= 10);
    assert.ok(s > s0 && s < s0 + along && n > n0 && n < n0 + out);
    assert.ok(kind === 0 || kind === 1);
  }
  assert.equal(BURST.columns * BURST.rows, 2 * BURST.moments);
  assert.equal(burstGeometry().index.count, BURSTS.length * 6);
  assert.ok(burstGeometry(BURSTS, [70, 90, -0.8, 0.6, 3]).index.count > BURSTS.length * 6);
});

test("the falls' sheets start at the brink and reach the sea", () => {
  const falls = createFalls({ lib, clock: { uniform: { value: 0 } }, drop, height: () => 0 }),
    geometry = falls.mesh.geometry,
    sheets = fallSheets({
      ...geometry.userData.falls,
      body: geometry.attributes.position.array,
      level: SEA.level,
      heading: falls.sheet.slice(2),
    }),
    { position, aFall } = sheets.attributes;
  assert.equal(falls.half, drop.lip[2]);
  assert.equal(sheets.index.count, FALL.sheets * FALL.grid[0] * FALL.grid[1] * 6);
  assert.ok(sheets.index.array.every((i) => i < position.count));
  for (let i = 0; i < position.count; i++) {
    if (aFall.getY(i) === 0) assert.ok(position.getY(i) > -1.5);
    if (aFall.getW(i) > 0.999) assert.ok(position.getY(i) < SEA.level);
  }
  const backing = fallBacking({
      ...geometry.userData.falls,
      body: geometry.attributes.position.array,
    }),
    { array } = backing.attributes.position;
  assert.ok(backing.index.array.every((i) => i < backing.attributes.position.count));
  assert.ok(array.every(Number.isFinite));
  assert.ok(
    array.every((v, i) => i % 3 !== 1 || (v > -5 && v < 0.2)),
    "just under the lip",
  );
  falls.dispose();
});

test("the shore's skin keeps the ground's own points and knows the river on each", () => {
  // A square of ground about the river's lip end and one cap triangle.
  const [x, z] = RIVER_LINE[Math.floor(RIVER_LINE.length / 2)],
    geometry = new BufferGeometry(),
    points = [
      [x - 1, z - 1, 0],
      [x + 1, z - 1, 0],
      [x, z + 1, 0],
      [x + 9000, z, 0],
      [x + 9001, z, 0],
      [x + 9000, z + 1, 0],
    ];
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(points.flatMap(([a, b, h]) => [a, -b, h])), 3),
  );
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(18).fill(1), 3));
  geometry.setAttribute(
    "slateRiverSurface",
    new BufferAttribute(new Float32Array([1, 0.7, 1, 0.7, 1, 0.7, 0, 0, 0, 0, 0, 0]), 2),
  );
  geometry.setIndex([3, 4, 5, 0, 1, 2]);
  geometry.userData.riverBedIndexCount = 3;
  const steps = plainSteps({ geometry, riverAt, tree: { x, z }, water: () => -0.25 });
  let step;
  do step = steps.next();
  while (!step.done);
  const { attributes, index } = step.value;
  assert.deepEqual([...index.array], [0, 1, 2], "far ground is left out, the river's cap kept");
  assert.equal(attributes.position.getX(0), geometry.attributes.position.getX(0));
  assert.ok(Math.abs(attributes.aFlow.getZ(0) - 0.7) < 1e-6);
  assert.equal(attributes.aFlow.getW(0), 1);
  assert.equal(attributes.aRiver.getW(0), 0.25);
  const at = riverAt(x - 1, z - 1);
  assert.ok(Math.abs(attributes.aRiver.getX(0) - at.s) < 1e-3);
  assert.ok(Math.abs(Math.abs(attributes.aRiver.getY(0)) - at.d) < 1e-3);
});

test("the river runs whole over the lip in the river's own frame", () => {
  const end = RIVER_LINE[0],
    { dx, dz, w } = riverAt(end[0], end[1]),
    falls = createFalls({
      lib,
      clock: { uniform: { value: 0 } },
      drop: { lip: [end[0], end[1], w], heading: [-dx, -dz], along: 0 },
      height: () => 0,
    }),
    { geometry } = falls.mesh,
    { run } = geometry.userData.falls,
    lip = lipGeometry(
      { ...geometry.userData.falls, body: geometry.attributes.position.array },
      { heading: [-dx, -dz], lip: [end[0], end[1]], riverAt, rows: run },
    ),
    { position, aRiver, normal } = lip.attributes;
  assert.equal(position.count, (run + 1) * 15);
  assert.ok(lip.index.array.every((i) => i < position.count));
  for (const name of Object.keys(lip.attributes))
    assert.ok(lip.attributes[name].array.every(Number.isFinite), name);
  for (let i = 0; i < position.count; i++) assert.ok(normal.getY(i) > 0.5, "it faces up");
  // Along the river's own way from the point before it, toward the brink.
  for (let r = 1; r <= run; r++)
    assert.ok(aRiver.getX(r * 15 + 7) < aRiver.getX((r - 1) * 15 + 7), "s falls to the brink");
  falls.dispose();
});

test("the pools' mirror is one half-size picture, drawn only near the tree and over its level", () => {
  let target = null,
    drawn = [];
  const renderer = {
      autoClear: true,
      info: { autoReset: true },
      shadowMap: { autoUpdate: true },
      getRenderTarget: () => target,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: (next) => (target = next),
      getCurrentViewport: (v) => v.set(0, 0, 1600, 900),
      getClearColor: (c) => c,
      getClearAlpha: () => 1,
      setClearColor() {},
      clear() {},
      render: (scene, camera) => drawn.push([target.width, target.height, camera]),
      state: { viewport() {} },
    },
    mirror = createMirror({ renderer }),
    scene = new Scene(),
    camera = new PerspectiveCamera(40, 16 / 9, 0.1, 500),
    tree = { x: 0, z: 0 };
  camera.position.set(0, 3, 20);
  camera.lookAt(0, 3, 0);
  camera.updateMatrixWorld();
  assert.equal(mirror.update(scene, camera, 5, tree), false, "never from under its level");
  assert.equal(mirror.update(scene, camera, 1, { x: 900, z: 0 }), false, "never far from the tree");
  assert.equal(drawn.length, 0);
  assert.notEqual(mirror.update(scene, camera, 1, tree), false);
  assert.equal(drawn.length, 1);
  const [width, height, eye] = drawn[0];
  assert.deepEqual([width, height], [1600 * FILM_PLAIN.mirror.size, 900 * FILM_PLAIN.mirror.size]);
  assert.equal(target, null, "the shot's own target is put back");
  assert.ok(Math.abs(eye.matrixWorld.elements[13] - (2 * 1 - 3)) < 1e-9, "as far under as over");
  // A point on the level meets its own reflection; one over it is drawn as from below.
  const at = (v) => new Vector4(...v, 1).applyMatrix4(mirror.matrix),
    own = new Vector4(2, 1, 0, 1)
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix),
    met = at([2, 1, 0]);
  assert.ok(Math.abs(Math.abs(met.x / met.w) - own.x / own.w) < 1e-6);
  assert.ok(at([0, 0.5, 0]).z < -at([0, 0.5, 0]).w, "nothing under the water is drawn");
  mirror.dispose();
});

function rig({ load, tier = "high" } = {}) {
  const freed = [],
    parent = new Object3D(),
    geometry = new BufferGeometry(),
    stand = new Mesh(),
    rendering = { tier, renderer: { initTexture() {} } },
    curtain = {
      mesh: new Mesh(geometry),
      sheet: [0, 0, 1, 0],
      plunge: [5, 0, 6],
      half: 3,
    },
    before = curtain.mesh.onBeforeRender;
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(23 * 34 * 3), 3));
  geometry.setIndex(new BufferAttribute(new Uint16Array(22 * 34 * 6), 1));
  geometry.userData.falls = { across: 15, ring: 34, rows: 23, run: FALLS.run };
  let calls = 0;
  const owner = createFilmWater({
    uniforms: {},
    glsl: {
      pars: "",
      mirror: "",
      shore: "",
      finish: "}",
      f0: 0.02,
      mask: 0.8,
      shade: 0.3,
      level: -12,
      slope: 0.0025,
    },
    clock: { uniform: { value: 0 }, tick() {} },
    parent: () => parent,
    stand,
    curtain,
    rendering,
    frame: null,
    load: async (options) => {
      calls++;
      if (load) return load(options);
      return Object.fromEntries(
        FILM_WATER.files.map((name) => {
          const map = new Texture();
          map.addEventListener("dispose", () => freed.push(name));
          return [name, map];
        }),
      );
    },
    passes: () => ({
      textures: {},
      bakeFoam() {},
      update: () => false,
      dispose: () => freed.push("passes"),
    }),
  });
  return { owner, parent, stand, rendering, curtain, before, freed, calls: () => calls };
}

test("the water loads after the opening, lands on a cut, and gives way on lighter tiers", async () => {
  const r = rig();
  r.owner.setActive(true);
  r.owner.take({ cut: true });
  await settle();
  assert.equal(r.calls(), 0, "nothing before the opening is revealed");
  r.owner.take({ revealed: true, eye: [0, 0, 0] });
  await settle();
  assert.deepEqual([r.calls(), r.owner.status], [1, "ready"]);
  assert.equal(r.owner.take({ eye: [0.1, 0, 0] }), false, "never in sight");
  assert.equal(r.stand.visible, true);
  assert.equal(r.owner.take({ cut: true, eye: [0.2, 0, 0] }), true);
  assert.equal(r.owner.status, "landed");
  const [sea] = r.parent.children;
  assert.deepEqual([sea.visible, r.stand.visible], [true, false]);
  r.curtain.mesh.onBeforeRender();
  assert.equal(r.curtain.mesh.geometry.drawRange.count, (FALLS.run + FALL.keep) * 34 * 6);
  r.rendering.tier = "balanced";
  assert.deepEqual([sea.visible, r.stand.visible], [false, true]);
  r.curtain.mesh.onBeforeRender();
  assert.equal(r.curtain.mesh.geometry.drawRange.count, 22 * 34 * 6);
  r.rendering.tier = "high";
  assert.equal(sea.visible, true);
  r.owner.dispose();
  assert.equal(r.parent.children.length, 0);
  assert.equal(r.stand.visible, true);
  assert.equal(r.curtain.mesh.onBeforeRender, r.before);
  assert.deepEqual([...r.freed].sort(), [...FILM_WATER.files, "passes"].sort());
});

test("a failed load is tried once more, then the page's own sea stands", async () => {
  const r = rig({ load: () => Promise.reject(new Error("offline")) });
  r.owner.setActive(true);
  for (let i = 0; i < 5; i++) {
    r.owner.take({ revealed: true, cut: true });
    await settle();
  }
  assert.deepEqual([r.calls(), r.owner.status, r.stand.visible], [2, "failed", true]);
  r.owner.dispose();
  const light = rig({ tier: "balanced" });
  light.owner.setActive(true);
  light.owner.take({ revealed: true, cut: true });
  await settle();
  assert.equal(light.calls(), 0, "lighter tiers never ask for it");
  light.owner.dispose();
});

test("leaving while it loads drops what arrives late", async () => {
  let give;
  const freed = [],
    r = rig({ load: () => new Promise((resolve) => (give = resolve)) });
  r.owner.setActive(true);
  r.owner.take({ revealed: true });
  r.owner.setActive(false);
  const map = new Texture();
  map.addEventListener("dispose", () => freed.push("late"));
  give({ level: map });
  await settle();
  assert.deepEqual([freed, r.owner.status], [["late"], "waiting"]);
  r.owner.dispose();
});
