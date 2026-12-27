import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  COAST_STONE,
  coastRockGeometry,
  coastRockStub,
  createCoastRock,
  unpackCoastRock,
} from "../src/scene/coast-rock.js";
import { coastDistance, SEA, STACKS } from "../src/scene/ocean.js";

const asset = (name) => new URL(`../images/materials/coast-rock-${name}`, import.meta.url);
const arrayBuffer = (bytes) =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("each tier's stone keeps its triangle and byte budget and stands in the sea", async () => {
  for (const [tier, triangles, total] of [
    ["high", 26000, 720 * 1024],
    ["balanced", 12000, 320 * 1024],
  ]) {
    const bytes = await readFile(asset(`${tier}.bin`)),
      lights = {},
      rock = await unpackCoastRock(arrayBuffer(bytes)),
      { position, uv, index } = rock;
    assert.ok(index.length / 3 <= triangles, `${tier}: ${index.length / 3} triangles`);
    for (const [kind, name] of [
      ["coast", "coast"],
      ["coastHue", "coast-hue"],
      ["day", "day"],
      ["dayHue", "day-hue"],
    ]) {
      lights[kind] = (await readFile(asset(`${tier}-${name}.webp`))).length;
      assert.ok(lights[kind] <= COAST_STONE.maxBytes[kind], `${tier} ${kind}: ${lights[kind]}`);
    }
    const all = Object.values(lights).reduce((sum, size) => sum + size, bytes.length);
    assert.ok(all <= total, `${tier}: ${all} bytes`);
    assert.ok(bytes.length <= COAST_STONE.maxBytes.mesh);
    assert.equal(uv.length / 2, position.length / 3);
    assert.ok(index.every((i) => i < position.length / 3));
    assert.ok(position.every(Number.isFinite));
    let low = Infinity,
      high = -Infinity;
    for (let i = 1; i < position.length; i += 3) {
      low = Math.min(low, position[i]);
      high = Math.max(high, position[i]);
    }
    assert.ok(low < SEA.level - 0.9, "the stone goes on under the water");
    // Open water parts the standing stacks from the land all along the fault (docs/STYLE.md, "the opening
    // between the pillar and slab"): over the sea no rock stands in it.
    for (let i = 0; i < position.length; i += 3) {
      const out = -coastDistance(position[i], position[i + 2]);
      if (position[i + 1] > SEA.level + 0.5)
        assert.ok(
          out < 10 || out > 16,
          `${tier}: rock ${out.toFixed(1)} ft out closes the channel`,
        );
    }
    assert.ok(high < SEA.level + Math.max(...STACKS.list.map(([, , height]) => height)) + 1);
    const geometry = coastRockGeometry(rock);
    assert.equal(geometry.groups.length, 0, "one draw for all the coast's stone");
    const normal = geometry.attributes.normal.array;
    for (let i = 0; i < normal.length; i += 3)
      assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-3);
    geometry.dispose();
  }
});

test("the ledge's tip before the falls wears its own lit stone, not the dark texels beside its chart", async () => {
  // From The falls it was a black speck over the sand (tools/clear-falls-speck.mjs).
  const { position, uv } = await unpackCoastRock(
      arrayBuffer(await readFile(asset("balanced.bin"))),
    ),
    tips = [];
  for (let i = 0; i < uv.length / 2; i++) {
    const [x, y, z] = position.subarray(i * 3, i * 3 + 3),
      at = [(uv[i * 2] / 65535) * 1536, (uv[i * 2 + 1] / 65535) * 768];
    if (
      Math.hypot(x - 101.648, y - 1.014, z - 71.42) < 0.02 &&
      Math.hypot(at[0] - 1248, at[1] - 221) < 8
    )
      tips.push(at);
  }
  assert.equal(tips.length, 1);
  // The dark ones end at row 220; a texel more, for the blend between two.
  assert.ok(tips[0][1] >= 221.5 && tips[0][1] < 224, `row ${tips[0][1]}`);
});

test("a damaged mesh file is refused", async () => {
  const bytes = arrayBuffer(await readFile(asset("balanced.bin")));
  await assert.rejects(unpackCoastRock(bytes.slice(0, 20)));
  await assert.rejects(unpackCoastRock(bytes.slice(0, bytes.byteLength >> 1)));
  const wrong = bytes.slice(0);
  new DataView(wrong).setUint32(8, 70000, true);
  await assert.rejects(unpackCoastRock(wrong));
});

const rock = () => {
  const freed = [],
    owned = (name) => ({ dispose: () => freed.push(name) });
  return {
    freed,
    geometry: owned("geometry"),
    maps: {
      coast: owned("coast"),
      coastHue: owned("coastHue"),
      day: owned("day"),
      dayHue: owned("dayHue"),
    },
  };
};

test("the stone loads after the reveal and lands whole on an unseen cut", async () => {
  const stone = rock(),
    applied = [];
  let loads = 0;
  const owner = createCoastRock({
    apply: (next) => applied.push(next),
    load: async () => (loads++, stone),
  });
  owner.setActive(true);
  owner.take({ revealed: false, running: true, cut: true });
  assert.equal(loads, 0);
  owner.take({ revealed: true, running: true, cut: false });
  assert.equal(owner.ready, false);
  await settle();
  assert.equal(loads, 1);
  assert.equal(owner.take({ revealed: true, running: true, cut: false }), false);
  // Here, not yet shown: the fault's shots may join the tour, whose cut to one lands it.
  assert.equal(owner.ready, true);
  assert.equal(applied.length, 0);
  assert.equal(owner.take({ revealed: true, running: true, cut: true }), true);
  assert.equal(owner.ready, true);
  assert.equal(owner.take({ revealed: true, running: true, cut: true }), false);
  assert.deepEqual(applied, [stone]);
  owner.dispose();
  assert.deepEqual(stone.freed, ["geometry", "coast", "coastHue", "day", "dayHue"]);
});

test("the Next button's change of view lands the stone as a cut does", async () => {
  const owner = createCoastRock({ apply() {}, load: async () => rock() });
  owner.setActive(true);
  owner.take({ revealed: true, eye: [0, 5, 30] });
  await settle();
  assert.equal(owner.take({ eye: [0, 5.1, 29.9] }), false);
  assert.equal(owner.take({ eye: [90, 8, 60] }), true);
  owner.dispose();
});

test("a failed stone is tried once more, then the coast stays out", async () => {
  let loads = 0;
  const owner = createCoastRock({
    apply: () => assert.fail("nothing to land"),
    load: async () => {
      loads++;
      throw new Error("offline");
    },
  });
  owner.setActive(true);
  for (let i = 0; i < 5; i++) {
    owner.take({ revealed: true, running: true, cut: true });
    await settle();
    await settle();
  }
  assert.equal(loads, 2);
  assert.equal(owner.ready, false);
  owner.dispose();
});

test("a stone that arrives after its scene is gone is freed", async () => {
  const stone = rock();
  let arrive;
  const owner = createCoastRock({
    apply: () => assert.fail("the scene is gone"),
    load: () => new Promise((resolve) => (arrive = resolve)),
  });
  owner.setActive(true);
  owner.take({ revealed: true });
  owner.dispose();
  arrive(stone);
  await settle();
  assert.deepEqual(stone.freed, ["geometry", "coast", "coastHue", "day", "dayHue"]);
});

test("the stub links the program with the mesh's own attributes", () => {
  const stub = coastRockStub();
  assert.deepEqual(Object.keys(stub.attributes).sort(), ["normal", "position", "uv"]);
  assert.equal(stub.attributes.uv.normalized, true);
  stub.dispose();
});

test("while the stone waits for its cut its pictures are sent and its shape worked out, a piece an idle moment", async () => {
  const idles = [],
    previous = globalThis.requestIdleCallback,
    realNow = performance.now;
  globalThis.requestIdleCallback = (task) => idles.push(task);
  // Every step of the working out takes 3 ms.
  let clock = 0;
  performance.now = () => clock;
  const next = async () => {
    idles.shift()?.();
    await settle();
  };
  try {
    for (const end of ["whole", "cut", "gone", "refused"]) {
      const stone = rock(),
        done = [];
      function* steps() {
        for (let i = 0; i < 6; i++) {
          clock += 3;
          done.push(i);
          yield;
        }
      }
      const owner = createCoastRock({
        renderer: {
          initTexture() {
            done.push("map");
            if (end === "refused") throw new Error("lost");
          },
        },
        prepare: (given) => (given.seam = steps()),
        apply: ({ seam }) => {
          done.push("cut");
          while (!seam.next().done);
        },
        load: async () => stone,
      });
      owner.setActive(true);
      owner.take({ revealed: true });
      await settle();
      assert.deepEqual(done, [], "none in the task that lands the load");
      for (let i = 0; i < (end === "refused" ? 1 : 4); i++) await next();
      assert.deepEqual(done, end === "refused" ? ["map"] : ["map", "map", "map", "map"]);
      done.length = 0;
      await next();
      assert.deepEqual(done, [0, 1], "a slice ends at 4 ms");
      if (end === "gone") {
        owner.dispose();
        while (idles.length) await next();
        assert.deepEqual(done, [0, 1]);
        continue;
      }
      if (end !== "cut") while (idles.length) await next();
      assert.equal(owner.take({ cut: true }), true);
      assert.deepEqual(
        done,
        end === "cut" ? [0, 1, "cut", 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, "cut"],
        "the cut works out only what is left",
      );
      while (idles.length) await next();
      assert.equal(done.length, 7);
      owner.dispose();
    }
  } finally {
    performance.now = realNow;
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  }
});
