import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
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
  createFilmWater,
  FILM_WATER,
  filmSeaFragment,
  seaGrid,
  SWELL,
  swellAt,
  WIND,
  windWaves,
} from "../src/scene/film-water.js";
import {
  BURSTS,
  RUNOFF,
  runoffGeometry,
  runsAt,
  strikesAt,
  THROW,
} from "../src/scene/film-burst.js";
import {
  BEACH,
  beachFloor,
  beachGeometry,
  digPool,
  fromBeach,
  readBeach,
} from "../src/scene/film-beach.js";
import {
  discharge,
  fallsGeometryFilm,
  flight,
  footGeometry,
  landingLeap,
  landingLine,
  wideLip,
} from "../src/scene/film-falls.js";
import { FORM } from "../src/scene/film-falls-form.js";
import { createMirror, FILM_PLAIN, plainSteps } from "../src/scene/film-plain.js";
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
  assert.deepEqual(
    names.sort(),
    [
      ...FILM_WATER.files.map((name) => `water-${name}.webp`),
      `water-${FILM_WATER.mesh}.bin`,
    ].sort(),
  );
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
  for (const [time, s, n, s1, n1, height, kind] of BURSTS) {
    assert.ok(time >= 0 && time < BAY.loop && height > 0 && height <= 12);
    for (const [a, b] of [
      [s, n],
      [s1, n1],
    ])
      assert.ok(a > s0 && a < s0 + along && b > n0 && b < n0 + out);
    assert.ok([0, 1].includes(kind));
  }
});

test("only the strikes in the air are drawn, never more than the card's mesh holds", () => {
  const lines = Array.from({ length: THROW.most }, () => new Vector4()),
    throws = Array.from({ length: THROW.most }, () => new Vector4());
  let most = 0,
    quiet = 0;
  for (let time = 0; time < BAY.loop * 6; time += 0.1) {
    const count = strikesAt(time, BAY.loop, lines, throws);
    most = Math.max(most, count);
    quiet += count ? 0 : 1;
    for (let i = 0; i < count; i++) {
      assert.ok(throws[i].x >= 0 && throws[i].x < THROW.life && throws[i].y > 0);
      assert.ok([lines[i].x, lines[i].y, lines[i].z, lines[i].w].every(Number.isFinite));
    }
  }
  assert.ok(most > THROW.blocks[1] && most <= THROW.most, `${most} blocks at once`);
  assert.ok(quiet > 0, "between the waves nothing is drawn");
  // The great stack's strikes come back every loop, each at its own height.
  const at = (time) => {
    strikesAt(time, BAY.loop, lines, throws);
    return throws[0].y;
  };
  assert.ok(at(8.4) > 0 && at(8.4) !== at(8.4 + BAY.loop));
  // What they leave on the stone drains away, and starts again with the next.
  const runs = [new Vector4(), new Vector4()];
  assert.ok(Math.abs(runsAt(9, BAY.loop, runs)[0].x - 1) < 1e-6 && runs[0].y > 0);
  assert.ok(runsAt(8 - 0.1, BAY.loop, runs)[0].x < 0 || runs[0].x < RUNOFF.life);
});

test("the running water takes only the stone it can reach, facing as the stone does", () => {
  const rock = new Mesh(new BufferGeometry()),
    [x, z] = [-38 * -Math.sqrt(0.75) + 160 * 0.5, -38 * 0.5 + 160 * Math.sqrt(0.75)];
  rock.geometry.setAttribute(
    "position",
    new BufferAttribute(
      new Float32Array([x, 1, z, x, 2, z, x + 1, 1, z, x, 40, z, x, 41, z, x + 1, 40, z]),
      3,
    ),
  );
  rock.geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(Array(6).fill([0, 0, 1]).flat()), 3),
  );
  const own = runoffGeometry(rock, 0);
  assert.deepEqual([own.attributes.position.count, own.index.count], [3, 3]);
  assert.deepEqual([...own.attributes.normal.array.slice(0, 3)], [0, 0, 1]);
  assert.equal(runoffGeometry(rock, 100), null, "nothing in reach, nothing drawn");
});

const beach = async () => {
  const bytes = await readFile(path.join(folder, `water-${FILM_WATER.mesh}.bin`));
  return digPool(
    await readBeach(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
    landingLine(),
  );
};
test("the beach lies in the bay's head, faces up and runs on under the sea", async () => {
  const shape = await beach(),
    geometry = beachGeometry(shape, SEA.level),
    { position, normal } = geometry.attributes,
    known = [...shape.heights].filter(Number.isFinite);
  assert.ok(known.length > 1000 && known.length < 65536);
  assert.ok(Math.min(...known) < -1 && Math.max(...known) > 1, "from under the water to dry sand");
  assert.ok(geometry.index.array.every((i) => i < position.count));
  for (let i = 0; i < position.count; i++) assert.ok(normal.getY(i) > 0);
  // Its square is the one the run-up is drawn on.
  const [s, n, width] = BEACH.box;
  assert.ok(shape.s >= s - 1 && shape.s + shape.span <= s + width + 1);
  assert.ok(shape.n >= n - 1 && shape.n + shape.span <= n + width + 1);
  const floor = beachFloor(shape);
  assert.equal(floor.image.width, shape.size);
  // The falls' pool is dug into it; away from the pool and its stream it is the beach as made.
  let dug = 0;
  shape.heights.forEach((h, i) => {
    if (!Number.isFinite(h)) return;
    assert.ok(h <= shape.before[i] + 1e-4, "sand is taken away, never heaped");
    if (shape.before[i] - h > 0.1) dug++;
  });
  assert.ok(dug / known.length > 0.02 && dug / known.length < 0.2, `${dug / known.length} dug`);
  assert.ok(floor.image.data.every(Number.isFinite), "no hole reaches the card");
  await assert.rejects(readBeach(new ArrayBuffer(64)), /height file/);
});

test("the falls leave the whole slanted lip and land in the pool the sand holds", async () => {
  const geometry = fallsGeometryFilm(7.5),
    { position, normal, aCourse } = geometry.attributes,
    wide = FORM.wet[1] - FORM.wet[0];
  assert.ok(wide > 8, `${wide} feet of falling water`);
  assert.ok(geometry.index.array.every((i) => i < position.count));
  for (const name of Object.keys(geometry.attributes))
    assert.ok(geometry.attributes[name].array.every(Number.isFinite), name);
  for (let i = 0; i < position.count; i++) {
    const age = aCourse.getY(i);
    if (age === 0) assert.ok(Math.abs(position.getY(i) - (FORM.top + 7.5)) < 1e-5, "at the lip");
    if (age > FORM.fall + 0.03) assert.ok(position.getY(i) < FORM.sea + 7.5, "under the pool");
    assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-4);
  }
  assert.ok(discharge(0) > 0.9 && discharge(FORM.lo) === 0 && discharge(FORM.hi) === 0);
  // The sand under its heart is the saucer the falls keep dug, under the pool it holds.
  const shape = await beach(),
    step = shape.span / (shape.size - 1),
    [x, , z] = flight(0, FORM.fall);
  let near = [Infinity, 0];
  for (let i = 0; i < shape.size; i++)
    for (let j = 0; j < shape.size; j++) {
      const [bx, bz] = fromBeach(shape.s + i * step, shape.n + j * step),
        far = Math.hypot(bx - x, bz - z),
        h = shape.heights[i * shape.size + j];
      if (Number.isFinite(h) && far < near[0]) near = [far, h];
    }
  assert.ok(near[0] < 1 && near[1] < BEACH.pool, `the bed at the landing lies at ${near[1]}`);
  // Every strand meets standing water, from end to end of the lip.
  for (const [lx, lz] of landingLeap(9).line) {
    let best = [Infinity, 0];
    for (let i = 0; i < shape.size; i++)
      for (let j = 0; j < shape.size; j++) {
        const [bx, bz] = fromBeach(shape.s + i * step, shape.n + j * step),
          far = Math.hypot(bx - lx, bz - lz),
          k = i * shape.size + j;
        if (Number.isFinite(shape.heights[k]) && far < best[0])
          best = [far, shape.still[k] - shape.heights[k]];
      }
    assert.ok(best[1] > 0.1, `${best[1]} feet of water where it lands`);
  }
  const foot = footGeometry(() => SEA.level);
  assert.ok(foot.index.array.every((i) => i < foot.attributes.position.count));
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
  assert.equal(attributes.aRiver.getW(0), 0, "a point on the river's own side lies no way in");
  const at = riverAt(x - 1, z - 1);
  assert.ok(Math.abs(attributes.aRiver.getX(0) - at.s) < 1e-3);
  assert.ok(Math.abs(Math.abs(attributes.aRiver.getY(0)) - at.d) < 1e-3);
});

test("the river runs whole over the slanted lip in the river's own frame", () => {
  const end = RIVER_LINE[0],
    { dx, dz, w } = riverAt(end[0], end[1]),
    falls = createFalls({
      lib,
      clock: { uniform: { value: 0 } },
      drop: { lip: [end[0], end[1], w], heading: [-dx, -dz], along: 0 },
      height: () => 0,
    }),
    { geometry } = falls.mesh,
    lip = wideLip(
      { ...geometry.userData.falls, body: geometry.attributes.position.array },
      { lip: [end[0], end[1]], riverAt },
      7.5,
    ),
    { position, aRiver, aFlow, normal } = lip.attributes;
  assert.ok(lip.index.array.every((i) => i < position.count));
  for (const name of Object.keys(lip.attributes))
    assert.ok(lip.attributes[name].array.every(Number.isFinite), name);
  const across = [];
  for (let i = 0; i < position.count; i++) {
    assert.ok(normal.getY(i) >= 0, "it faces up");
    assert.ok(aFlow.getZ(i) >= 0);
    across.push(aRiver.getY(i));
  }
  assert.ok(Math.max(...across) - Math.min(...across) > 7, "the whole width of the river");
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
      pairs: {},
      bake() {},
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
  assert.equal(r.curtain.mesh.geometry.drawRange.count, (FALLS.run + 4) * 34 * 6);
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

test("the page asks for the water's module only once the opening is over", async () => {
  const before = globalThis.location;
  globalThis.location = { search: "?film=water" };
  try {
    const sea = createSea({ lib, clock: { uniform: { value: 0 }, tick() {} } });
    sea.setActive?.(true);
    sea.take({ cut: true, running: true });
    await settle();
    assert.equal(sea.film, null, "nothing while the opening plays");
    sea.take({ revealed: true });
    for (let i = 0; i < 50 && !sea.film; i++) await settle();
    assert.notEqual(sea.film, null, "then it is fetched");
    sea.dispose();
  } finally {
    if (before === undefined) delete globalThis.location;
    else globalThis.location = before;
  }
});
