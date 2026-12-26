import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import {
  RUN_HEADS,
  SEA,
  coastDistance,
  createFalls,
  fallsFrame,
  riverFalls,
  riverRunStart,
} from "../src/scene/ocean.js";
import { BEACH, readBeach, toBeach } from "../src/scene/coast-beach.js";
import {
  FLOW,
  FORM,
  discharge,
  fallsFlowGeometry,
  fallsFootGeometry,
  fallsRunGeometry,
  flight,
} from "../src/scene/falls-flow.js";
import { filmHeight, riverChannel, RIVER_LINE } from "../src/scene/terrain-build.js";
import { flat } from "./support/code.mjs";
import { coastStone } from "./support/coast-stone.mjs";
import { sameValues } from "./support/same.mjs";

// Use the live dune sampler and the actual river/fault intersection, rather
// than a flat substitute: the water must start under the delivered notch's
// shelf and run over its sunken lip to the brink.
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
  // Places across the water, from its thin right edge to its left.
  across = (n = 24) =>
    Array.from({ length: n + 1 }, (_, i) => FORM.wet[0] + ((FORM.wet[1] - FORM.wet[0]) * i) / n);

for (const tier of ["high", "balanced"])
  test(`${tier} falls run over the whole real lip and hang clear of the rock to where they land`, async () => {
    const cliff = new Mesh(await coastStone(tier), new MeshBasicMaterial({ side: 2 })),
      geometry = fallsRunGeometry(fallsFrame(drop, height).start, SEA.level),
      { position, normal, aCourse } = geometry.attributes,
      ray = new Raycaster(),
      rock = (p, way) => {
        ray.set(new Vector3(p.x, p.y + way * 0.001, p.z), new Vector3(0, way, 0));
        return ray.intersectObject(cliff)[0];
      },
      at = new Vector3();
    cliff.updateMatrixWorld();
    try {
      for (let i = 0; i < position.count; i++) {
        at.fromBufferAttribute(position, i);
        const [b, along] = [aCourse.getX(i), aCourse.getY(i)];
        assert.ok(Math.abs(normal.getY(i)) > 0.5, "its water faces up");
        assert.ok(at.y <= height.water(at.x, at.z) + 0.15, "the river's surface, not its bed");
        // Its dry edges tuck under the banks beside the sunken lip.
        if (b < FORM.wet[0] + 0.4 || b > FORM.wet[1] - 0.4) continue;
        assert.ok(!rock(at, 1), "no rock rises through it");
        if (along < 0.6) assert.ok(rock(at, -1), "the shelf carries it");
      }
      for (const age of [0, 0.2, 0.4, 0.6, FORM.fall])
        for (const b of across()) {
          const [x, y, z] = flight(b, age);
          assert.ok(!rock(at.set(x, y + SEA.level, z), 1), "the sheet stays out of the face");
        }
    } finally {
      cliff.geometry.dispose();
      cliff.material.dispose();
      geometry.dispose();
    }
  });

test("the river's last run starts on the ground's own last row, at its water's height, and ends on the slanted lip", () => {
  let bedCalls = 0;
  const bed = Object.assign(() => (bedCalls++, -5), {
      water: (x, z) => 0.8 + 0.02 * Math.sin(x * 0.2 + z * 0.1),
    }),
    geometry = fallsRunGeometry(fallsFrame(drop, bed).start, SEA.level),
    { position: p, aCourse } = geometry.attributes,
    [columns, rows] = FLOW.run,
    first = new Vector3().fromBufferAttribute(p, 0),
    [lx, lz] = riverRunStart(drop, -1),
    flip = Math.hypot(first.x - lx, first.z - lz) < 0.01 ? 1 : -1;
  for (let i = 0; i <= columns; i++) {
    const start = i * (rows + 1),
      end = start + rows,
      [x, z] = riverRunStart(drop, ((2 * i) / columns - 1) * flip),
      lip = flight(aCourse.getX(end), 0);
    // Every other point is the ground's own; the ones between lie on its straight edges.
    if (i % 2 === 0) {
      assert.ok(Math.abs(p.getX(start) - x) < 1e-4 && Math.abs(p.getZ(start) - z) < 1e-4);
      assert.ok(Math.abs(p.getY(start) - bed.water(x, z)) < 1e-6, "no second lift");
    } else
      for (const get of ["getX", "getY", "getZ"])
        assert.ok(
          Math.abs(p[get](start) - (p[get](start - rows - 1) + p[get](start + rows + 1)) / 2) <
            1e-5,
          "no crack at the join",
        );
    assert.ok(Math.abs(p.getX(end) - lip[0]) < 1e-4 && Math.abs(p.getZ(end) - lip[2]) < 1e-4);
    assert.ok(Math.abs(p.getY(end) - lip[1] - SEA.level) < 1e-5);
  }
  assert.equal(bedCalls, 0, "a provided upper datum is never rebuilt from the deep bed");
  geometry.dispose();
});

test("the water falls freely, each skin on its own launch, and lands under the pool", () => {
  assert.equal(FLOW.run[0], 2 * RUN_HEADS);
  const h = 1e-3;
  for (const b of across(12))
    for (const age of [0.1, 0.4, 0.7]) {
      const [p0, p1, p2] = [-h, 0, h].map((d) => flight(b, age + d)),
        pull = [0, 1, 2].map((k) => (p0[k] - 2 * p1[k] + p2[k]) / h ** 2);
      assert.ok(Math.abs(pull[1] + 32.2) < 1e-3, "gravity is its only pull");
      assert.ok(Math.hypot(pull[0], pull[2]) < 1e-3);
    }
  const end = flight(0, FORM.fall)[1];
  assert.ok(end < FORM.pool && end > FORM.pool - 1, "it lands in the pool");
  const geometry = fallsFlowGeometry(SEA.level),
    { position, normal, aCourse } = geometry.attributes,
    [columns, rows] = FLOW.grid;
  assert.equal(position.count, FLOW.skins.length * (columns + 1) * (rows + 1));
  for (let i = 0; i < position.count; i++) {
    const [b, age, when] = [aCourse.getX(i), aCourse.getY(i), aCourse.getZ(i)],
      push = FLOW.skins.find((skin) => skin[1] === Math.round(when * 100) / 100)[0],
      at = flight(b, age, push);
    assert.ok(Math.abs(position.getY(i) - at[1] - SEA.level) < 1e-4);
    assert.ok(
      Math.abs(position.getX(i) - at[0]) < 1e-4 && Math.abs(position.getZ(i) - at[2]) < 1e-4,
    );
    const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
    assert.ok(Math.abs(length - 1) < 1e-5);
    if (i % (rows + 1)) assert.ok(position.getY(i) < position.getY(i - 1), "always downward");
    if (i % (rows + 1) === rows)
      assert.ok(position.getY(i) < SEA.level + FORM.pool, "it ends under the pool's water");
  }
  geometry.dispose();
});

test("the water is thick at the middle, thins to its sides, and its tables share one reach", () => {
  const { from, brink, depth, speed, turn, wet, lo, hi } = FORM;
  for (const list of [brink, depth, speed, turn]) assert.equal(list.length, from.length);
  assert.ok(wet[0] > lo && wet[1] < hi);
  assert.equal(discharge(lo), 0);
  assert.equal(discharge(hi), 0);
  assert.equal(discharge(0), 1);
  assert.ok(discharge(wet[0] + 1) < 0.12 && discharge(wet[1] - 0.6) < 0.12);
  // The lip slants: its right end lies well upstream of its left (the owner's lines, 2026-12-24).
  assert.ok(brink.at(-1) - brink[0] > 6);
  for (let i = 1; i < from.length; i++) assert.ok(from[i] > from[i - 1] && brink[i] > brink[i - 1]);
});

test("it lands in open water behind the sand, a foot and more deep", async () => {
  const file = readFileSync(new URL("../images/materials/coast-water-beach.bin", import.meta.url)),
    beach = await readBeach(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)),
    cell = (v, from) => Math.round(((v - from) / beach.span) * (beach.size - 1));
  assert.equal(BEACH.pool, FORM.pool);
  for (const b of across()) {
    const [x, , z] = flight(b, FORM.fall),
      [s, n] = toBeach(x, z),
      ground = beach.heights[cell(s, beach.s) * beach.size + cell(n, beach.n)];
    assert.ok(coastDistance(x, z) < -0.9, "out past the fault");
    assert.ok(BEACH.pool - ground > 1.5, `${b}: the pool's bed ${ground}`);
  }
});

test("the splash stands along the whole landing, no fewer at the thin side, and its loose drops lean with the water", () => {
  for (const tier of ["high", "balanced"]) {
    const geometry = fallsFootGeometry(tier),
      { aCentre, aCard } = geometry.attributes,
      counts = [0, 0, 0, 0],
      right = [0, 0, 0, 0];
    for (let i = 0; i < aCard.count; i += 4) {
      const kind = Math.abs(aCard.getW(i)),
        a =
          (aCentre.getX(i) - FORM.lip[0]) * FORM.across[0] +
          (aCentre.getZ(i) - FORM.lip[1]) * FORM.across[1];
      counts[kind]++;
      if (a < 0) right[kind]++;
    }
    assert.deepEqual(counts, [...FLOW.cards[tier]]);
    for (const kind of [0, 1, 2]) assert.ok(right[kind] >= counts[kind] / 2, `kind ${kind}`);
    geometry.dispose();
  }
  const falls = createFalls({ lib, clock, drop, height }),
    card = flat(falls.splash.material.vertexShader),
    look = flat(falls.splash.material.fragmentShader);
  assert.match(
    card,
    /if\(kind>2\.5\)\{p\.y=centre\.y\+corner\.y\*10\.5;p\+=vec3\([^)]+\)\*\(corner/,
  );
  // Never upright scratches: each drop has its own slant, size, length and light.
  assert.match(look, /slant=\(seaHash\([^;]+\)-\.5\)\*\.5;/);
  assert.match(look, /\*\.6\*mix\(\.45,1\.,s\.x\),\.7\)/);
  falls.dispose();
});

test("the sheet and the splash wait for their pictures, read them at the pixel's own size, and leave the depth layer alone", () => {
  for (const [tier, texels] of [
    ["high", 192],
    ["balanced", 96],
  ]) {
    const falls = createFalls({ lib, clock, drop, height, rendering: { tier } }),
      { mesh, curtain, splash } = falls;
    sameValues(mesh.children, [curtain, splash]);
    for (const part of [curtain, splash]) {
      const { material } = part;
      assert.ok(flat(material.vertexShader).includes("*waterOn;"), "nothing drawn before them");
      assert.ok(material.transparent && !material.depthWrite);
      assert.deepEqual([material.blendSrcAlpha, material.blendDstAlpha], [200, 201]);
      assert.match(flat(material.fragmentShader), /textureGrad\(water(Flow|Foot),/);
    }
    assert.ok(curtain.renderOrder > mesh.renderOrder && splash.renderOrder > curtain.renderOrder);
    // Bilinear reading never crosses into the picture's next column.
    const edge = String(+(0.5 / texels).toFixed(6));
    assert.ok(flat(curtain.material.fragmentShader).includes(`p.x=clamp(p.x,${edge},`));
    falls.dispose();
    assert.equal(mesh.children.length, 0);
  }
});
