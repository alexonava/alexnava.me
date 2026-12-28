import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { BufferAttribute, BufferGeometry, PlaneGeometry, Vector3 } from "three";
import {
  COAST_RIVER,
  COAST_SHELF,
  coastBankGeometry,
  coastRiverBox,
  coastRiverGeometry,
  coastShelfGeometry,
  LAND_EVENING,
  landGlsl,
  lipDipGlsl,
} from "../src/scene/coast-river.js";
import { COAST_WATER } from "../src/scene/coast-water.js";
import { resolveDirectedShot } from "../src/scene/directed-shots.js";
import { flight, FORM } from "../src/scene/falls-flow.js";
import {
  applyShotTone,
  CLOUD_BREAK_UNIFORM,
  setShotRoad,
  SHOT_ROAD,
  FALLS_FACE_UNIFORM,
  FOAM_LOOSE_UNIFORM,
  shotLook,
  UPRIGHT_SUN_UNIFORM,
} from "../src/scene/film-light.js";
import {
  COAST_SHOTS,
  createFalls,
  FALLS_FACE,
  fallsSteps,
  riverFalls,
} from "../src/scene/ocean.js";
import { PHONES } from "./support/phone-framing.mjs";
import {
  filmHeight,
  riverChannel,
  RIVER_LINE,
  riverPoint as course,
} from "../src/scene/terrain-build.js";
import { flat } from "./support/code.mjs";
import { sameValues } from "./support/same.mjs";

const context = { window: { BabelSite: {} } };
vm.runInNewContext(
  readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
  context,
);
const height = riverChannel(filmHeight(context.window.BabelSite.scene.groundHeight, true)).bed,
  drop = riverFalls(RIVER_LINE),
  lib = {
    MIST_UNIFORMS: {},
    RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
    FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
    SLATE_TEXT_GUARD: "",
    MIST_PARS: "",
  },
  clock = { uniform: { value: 0 }, tick: () => 0 },
  // A straight course along x, from s = -119.2 at x = 0.
  riverAt = (x, z) => ({
    s: COAST_RIVER.start + x,
    d: Math.abs(z),
    side: Math.sign(z),
    dx: 1,
    dz: 0,
  }),
  riverPoint = (s) => [s - COAST_RIVER.start, 0],
  river = { riverAt, riverPoint, from: COAST_RIVER.start },
  // The ground's own axes: x, -z, y.
  ground = (size, cells) => {
    const geometry = new PlaneGeometry(size, size, cells, cells);
    geometry.setAttribute(
      "slateRiverSurface",
      new BufferAttribute(new Float32Array(geometry.attributes.position.count * 2).fill(1), 2),
    );
    return geometry;
  };

test("the cloud's breaks, the lip's blocks and its dips are Over the fault's alone", () => {
  assert.deepEqual(
    COAST_SHOTS.filter(({ look }) => look.clouds).map(({ name }) => name),
    ["Over the fault"],
  );
  const { shade, more, pools } = LAND_EVENING;
  assert.ok(shade > 0 && shade < 0.5, "shade keeps some of the light, and is shade");
  assert.ok(more >= 0 && pools.length > 2);
});

test("only upright phones tear the foam into drifts and draw the falls' face, set and cleared on the cut", () => {
  try {
    for (const shot of COAST_SHOTS)
      for (const [width, height, phone] of [
        ...PHONES.map((size) => [...size, 1]),
        [1440, 900, 0],
        [820, 1180, 0],
        [1080, 1920, 0],
        [844, 390, 0],
        [500, 500, 0],
      ]) {
        const upright = height > width;
        applyShotTone(shotLook(resolveDirectedShot(shot, width, height), upright));
        assert.deepEqual(
          [FOAM_LOOSE_UNIFORM.value, FALLS_FACE_UNIFORM.value],
          [phone, shot.name === "The falls" ? phone : 0],
          `${shot.name} ${width}x${height}`,
        );
      }
  } finally {
    applyShotTone(null);
  }
  assert.deepEqual([FOAM_LOOSE_UNIFORM.value, FALLS_FACE_UNIFORM.value], [0, 0]);
  // The wall stays wet and dark, the lip stays clear water with threads, the spray stays thin.
  const { wall, lip, veil, rag, side, foot } = FALLS_FACE;
  assert.ok(wall[0] > 0.03 && wall[0] < 0.15 && wall[1] > 0 && wall[1] < 1);
  assert.ok(lip.every((share) => share > 0 && share < 1));
  assert.ok(veil > 0 && veil < 0.35 && rag > 1 && rag < 4 && side < 3);
  // The water thrown up at the foot is smaller there, and gone where the last strands hang.
  const [size, from, to] = foot,
    [x, , z] = flight(FORM.wet[1] - side, FORM.fall),
    last = (x - FORM.lip[0]) * FORM.across[0] + (z - FORM.lip[1]) * FORM.across[1];
  assert.ok(size > 0.4 && size < 1 && from < last && to > last && to < last + 1.5);
});

test("an upright frame of Over the fault has more sun and a warmer shade, by the same view and tone", () => {
  const set = (shot, upright) => {
    applyShotTone(
      shotLook(resolveDirectedShot(shot, ...(upright ? [390, 844] : [1440, 900])), upright),
    );
    return [CLOUD_BREAK_UNIFORM.value, UPRIGHT_SUN_UNIFORM.value];
  };
  try {
    for (const shot of COAST_SHOTS) {
      const over = shot.name === "Over the fault" ? 1 : 0;
      assert.deepEqual(set(shot, false), [over, 0], shot.name);
      assert.deepEqual(set(shot, true), [over, over], shot.name);
    }
    const { look } = COAST_SHOTS.find(({ name }) => name === "Over the fault");
    assert.deepEqual(shotLook({ look }, true).tone, shotLook({ look }).tone);
  } finally {
    applyShotTone(null);
  }
  const { warm } = LAND_EVENING;
  assert.ok(warm[0] + warm[1] <= 1 && warm[2] <= 1);
  assert.match(landGlsl(), /if\(coastUpright>0\.\)\{/, "a wide frame keeps its own clouds");
});

test("a shot's own path on the sea ends with it: the next lies under its own light again", () => {
  const light = new Vector3(3, 4, 0),
    { road } = COAST_SHOTS.find(({ name }) => name === "Over the fault").sun,
    first = SHOT_ROAD.value.clone();
  try {
    setShotRoad({ road }, light);
    assert.ok(SHOT_ROAD.value.distanceTo(new Vector3(...road).normalize()) < 1e-9);
    for (const sun of [null, { at: [1, 0, 0] }]) {
      setShotRoad({ road }, light);
      setShotRoad(sun, light);
      assert.ok(SHOT_ROAD.value.distanceTo(new Vector3(0.6, 0.8, 0)) < 1e-9);
    }
    assert.deepEqual(light.toArray(), [3, 4, 0], "the light itself is only read");
  } finally {
    SHOT_ROAD.value.copy(first);
  }
  const rendering = readFileSync(new URL("../src/scene/rendering.js", import.meta.url), "utf8");
  // Set with the light itself, whatever the shot.
  assert.match(
    rendering,
    /babelKeyDir\.value\.copy\(sunOffset\)\.normalize\(\);\s*setShotRoad\(sun, sunOffset\);/,
  );
});

test("the water dips at the lip only, and never rises over the river", () => {
  const source = lipDipGlsl(course),
    numbers = (list) => list.split(",").map(Number),
    [origin, over, along] = [...source.matchAll(/vec2\((-?[\d.]+,-?[\d.]+)\)/g)].map(([, list]) =>
      numbers(list),
    ),
    [deep, far] = COAST_RIVER.spill,
    dot = (a, b) => a[0] * b[0] + a[1] * b[1],
    step = (v) => ((v = Math.min(1, Math.max(0, v))), v * v * (3 - 2 * v)),
    dip = (p) => {
      const q = [p[0] - origin[0], p[1] - origin[1]],
        a = dot(q, over);
      return (
        deep *
        (1 - step((dot(q, along) - COAST_RIVER.slant[1] * a) / far)) *
        (0.5 + 0.3 * Math.sin(a * 1.9 + 0.6) + 0.2 * Math.sin(a * 4.3 + 2))
      );
    };
  // By Over the fault's cloud, and a share of it where a phone sees the falls from before.
  assert.match(
    source,
    /float by=max\(coastClouds,0\.35\*fallsFace\);if\(by<=0\.\)return 0\.;.*return by\*/s,
    "no other shot moves its water",
  );
  assert.ok(COAST_RIVER.faced < 1);
  assert.ok(Math.abs(dot(over, along)) < 1e-4, "its two ways stand square");
  // The ground's own river water, which does not dip, reaches to 0.93 feet up from the slanted lip.
  assert.ok(far <= 0.93);
  for (let across = -4; across <= 4; across += 0.25)
    for (let up = -1; up <= 12; up += 0.25) {
      const v = up + COAST_RIVER.slant[1] * across,
        d = dip([0, 1].map((i) => origin[i] + over[i] * across + along[i] * v));
      assert.ok(d >= -1e-9 && d <= deep + 1e-9);
      if (up >= far) assert.ok(d < 1e-6, `${d} at ${up} feet up`);
    }
  for (const [up, across, ru, ra, high] of COAST_RIVER.blocks) {
    assert.ok(high > 0.2 && high < 0.7, "a block parts the water and is no wall");
    assert.ok(Math.abs(across) + ra < COAST_RIVER.wide / 2 + 0.1);
    const from = COAST_RIVER.slant[0] + COAST_RIVER.slant[1] * across;
    assert.ok(Math.abs(up - from) < 1.2 && ru < 1, "each stands on the lip");
  }
});

test("the skin lies on the ground's own triangles beside the course, and on nothing farther off", () => {
  const terrain = ground(200, 100),
    skin = coastRiverGeometry(terrain, null, riverAt, coastRiverBox(riverPoint, river.from)),
    { position, normal, aRiver, aWay } = skin.attributes;
  assert.ok(skin.index.count > 0 && skin.index.count < terrain.index.count / 6);
  for (let i = 0; i < position.count; i++) {
    assert.equal(position.getY(i), 0, "on the ground, not over it");
    assert.equal(normal.getY(i), 1);
    assert.ok(Math.abs(aRiver.getX(i) - position.getX(i)) < 1e-4, "feet up the course");
    assert.ok(Math.abs(aRiver.getY(i) - position.getZ(i)) < 1e-4, "feet across it");
    assert.deepEqual([aRiver.getZ(i), aRiver.getW(i)], [1, 0]);
    assert.equal(Math.hypot(aWay.getX(i), aWay.getY(i)), 1);
  }
  for (let i = 0; i < skin.index.count; i += 3) {
    const near = [0, 1, 2].some((k) => {
      const v = skin.index.array[i + k];
      return Math.abs(aRiver.getY(v)) < COAST_RIVER.wide && aRiver.getX(v) < COAST_RIVER.reach;
    });
    assert.ok(near);
  }
  skin.dispose();
  terrain.dispose();
});

test("both tiers' pictures hold the eight planes their maps are made from", () => {
  const [long, across] = COAST_RIVER.size;
  for (const own of ["", "-balanced"]) {
    const file = readFileSync(
        new URL(`../images/materials/coast-water-river${own}.webp`, import.meta.url),
      ),
      [w, h] = [file.readUInt16LE(26) & 16383, file.readUInt16LE(28) & 16383];
    assert.equal(file.toString("latin1", 12, 16), "VP8 ");
    assert.equal(h % 8, 0);
    assert.equal(w / (h / 8), long / across);
    assert.ok(file.length <= COAST_WATER.maxBytes.river);
  }
});

test("the river is drawn in the fault's own shots alone, leaves the depth layer, and is laid once a ground", () => {
  const falls = createFalls({ lib, clock, drop, height, river }),
    skin = falls.river,
    { material } = skin,
    terrain = ground(200, 100);
  assert.ok(skin.parent === falls.mesh);
  assert.ok(skin.renderOrder > falls.mesh.renderOrder);
  assert.ok(skin.renderOrder < falls.curtain.renderOrder, "the falling sheet lies over it");
  assert.ok(flat(material.vertexShader).includes("*step(.5,coastStudy*waterOn)"));
  assert.ok(material.transparent && !material.depthWrite);
  assert.deepEqual([material.blendSrcAlpha, material.blendDstAlpha], [200, 201]);
  let freed = 0;
  skin.geometry.addEventListener("dispose", () => freed++);
  falls.layRiver(terrain);
  assert.equal(freed, 1, "the run's own skin gives way to the ground's");
  const laid = skin.geometry;
  assert.ok(laid instanceof BufferGeometry && laid.index.count > 0);
  laid.addEventListener("dispose", () => freed++);
  falls.layRiver(terrain);
  assert.ok(skin.geometry === laid, "the same ground is not laid twice");
  material.addEventListener("dispose", () => freed++);
  falls.dispose();
  assert.equal(freed, 3);
  assert.equal(falls.mesh.children.length, 0);
  terrain.dispose();
});

test("the banks step over the course from the lip on, bank to bank, and no cell of them folds", () => {
  for (const cells of Object.values(COAST_SHELF.cells)) {
    const banks = coastBankGeometry(
        // A bend no sharper than the river's own.
        (s) => [
          40 * Math.sin((s - COAST_RIVER.start) / 40),
          40 * Math.cos((s - COAST_RIVER.start) / 40),
        ],
        () => 0.4,
        () => 5,
        cells,
      ),
      { position, aRiver, aWay } = banks.attributes,
      wide = COAST_SHELF.bank[0];
    assert.ok(banks.index.count / 3 < 24000, `${banks.index.count / 3} triangles`);
    let turn = 0;
    for (let i = 0; i < banks.index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => banks.index.array[i + k]),
        area =
          (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a)) -
          (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a));
      turn ||= Math.sign(area);
      assert.ok(area * turn > 0, "a folded cell");
    }
    for (let i = 0; i < position.count; i++) {
      assert.ok(Math.abs(position.getY(i) - 0.4) < 1e-6);
      assert.ok(Math.abs(aRiver.getY(i)) <= wide + 1e-4);
      assert.ok(aRiver.getX(i) >= COAST_RIVER.lip - 1e-4, "none of it hangs over the lip");
      assert.equal(aRiver.getZ(i), 1);
      assert.ok(Math.abs(Math.hypot(aWay.getX(i), aWay.getY(i)) - 1) < 1e-5);
    }
    banks.dispose();
  }
});

test("the plateau's slabs lie on the ground's own triangles, and end in the soil", () => {
  const terrain = ground(400, 100),
    shelf = coastShelfGeometry(terrain, riverAt, (x) => x, [0, 175, -60, 60]),
    { position, aRiver } = shelf.attributes,
    far = COAST_SHELF.soil[1] + COAST_SHELF.soil[2] / 2;
  assert.ok(shelf.index.count > 0 && shelf.index.count < terrain.index.count / 4);
  for (let i = 0; i < shelf.index.count; i += 3)
    assert.ok([0, 1, 2].some((k) => aRiver.getW(shelf.index.array[i + k]) < far));
  for (let i = 0; i < position.count; i++) {
    assert.equal(position.getY(i), 0, "on the ground, not over it");
    assert.equal(aRiver.getZ(i), 0);
  }
  shelf.dispose();
  terrain.dispose();
});

test("the slabs' square repeats, and both tiers' files are inside their limits", () => {
  for (const [own, limit] of [
    ["", 44 * 1024],
    ["-balanced", 24 * 1024],
  ]) {
    const file = readFileSync(
      new URL(`../images/materials/coast-water-slabs${own}.webp`, import.meta.url),
    );
    assert.equal(file.toString("latin1", 12, 16), "VP8 ");
    assert.equal(file.readUInt16LE(26) & 16383, file.readUInt16LE(28) & 16383);
    assert.ok(file.length <= limit, `${file.length} bytes`);
  }
});

test("the shelf and the banks belong to the fault's own shots, under the water, and are freed with it", () => {
  const falls = createFalls({ lib, clock, drop, height, river }),
    { shelf, banks } = falls,
    terrain = ground(400, 100);
  assert.ok(shelf.renderOrder < banks.renderOrder && banks.renderOrder < falls.river.renderOrder);
  let freed = 0;
  for (const mesh of [shelf, banks]) {
    assert.ok(mesh.parent === falls.mesh);
    assert.ok(flat(mesh.material.vertexShader).includes("*step(.5,coastStudy*waterOn)"));
    // Drawn with the opaque things, before the water; the depth layer in the alpha stays the ground's.
    assert.equal(mesh.material.transparent, false);
    assert.deepEqual([mesh.material.blendSrcAlpha, mesh.material.blendDstAlpha], [200, 201]);
    mesh.material.addEventListener("dispose", () => freed++);
  }
  shelf.geometry.addEventListener("dispose", () => freed++);
  falls.layRiver(terrain);
  assert.equal(freed, 1, "the ground's shelf takes the empty one's place");
  shelf.geometry.addEventListener("dispose", () => freed++);
  banks.geometry.addEventListener("dispose", () => freed++);
  falls.dispose();
  assert.equal(freed, 5);
  terrain.dispose();
});

test("the falls come in short steps on the ground they will land on, so the cut that lands them lays nothing", () => {
  const terrain = ground(200, 100),
    options = { lib, clock, drop, height, river },
    steps = fallsSteps({ ...options, terrain });
  let falls,
    count = 0;
  while (!falls) {
    const next = steps.next();
    if (next.done) falls = next.value;
    else count++;
  }
  // Its parts, and the ground's triangles, the river's and the slabs', a stretch at a time.
  assert.ok(count >= 5 + 2 * Math.ceil(terrain.index.count / 3 / 1024), `${count} steps`);
  const later = createFalls(options);
  later.layRiver(terrain);
  for (const part of ["river", "shelf"]) {
    const { geometry } = falls[part];
    assert.ok(geometry.index.count > 0, part);
    sameValues(geometry.index.array, later[part].geometry.index.array);
    for (const [name, { array }] of Object.entries(geometry.attributes))
      sameValues(array, later[part].geometry.attributes[name].array, `${part} ${name}`);
    geometry.addEventListener("dispose", () => assert.fail("laid again"));
  }
  falls.layRiver(terrain);
  later.dispose();
  terrain.dispose();
});
