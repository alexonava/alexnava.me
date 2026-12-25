import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Scene } from "three";
import {
  BEACH,
  beachGeometry,
  foamGlsl,
  fromBeach,
  readBeach,
  toBeach,
} from "../src/scene/coast-beach.js";
import {
  COAST_WATER,
  createCoastWater,
  layPlanes,
  loadCoastWater,
} from "../src/scene/coast-water.js";
import { COAST_SHOTS, SEA, WATER_MAPS, WATER_ON, createSea } from "../src/scene/ocean.js";
import { flat } from "./support/code.mjs";

const file = readFileSync(new URL("../images/materials/coast-water-beach.bin", import.meta.url)),
  buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  lib = {
    MIST_UNIFORMS: {},
    RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
    FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
    SLATE_TEXT_GUARD: "",
    MIST_PARS: "",
  },
  clock = { uniform: { value: 0 }, tick: () => 0 };

test("the beach: one patch of sand facing up, its middle dry and its shore under the sea", async () => {
  const beach = await readBeach(buffer),
    geometry = beachGeometry(beach, SEA.level),
    { position, normal } = geometry.attributes;
  assert.deepEqual([beach.s, beach.n, beach.span], [BEACH.s, BEACH.n, BEACH.span]);
  assert.ok(position.count > 4000 && position.count < 65536);
  let dry = 0,
    under = 0;
  for (let i = 0; i < position.count; i++) {
    const [s, n] = toBeach(position.getX(i), position.getZ(i)),
      h = position.getY(i) - SEA.level;
    assert.ok(s >= BEACH.s - 1e-3 && s <= BEACH.s + BEACH.span + 1e-3);
    assert.ok(n >= BEACH.n - 1e-3 && n <= BEACH.n + BEACH.span + 1e-3);
    assert.ok(normal.getY(i) > 0, "it never folds over");
    if (h > 1) dry++;
    if (h < -1) under++;
  }
  assert.ok(dry > 200 && under > 800, `${dry} dry, ${under} under water`);
  const [x, z] = fromBeach(...toBeach(12.5, -7));
  assert.ok(Math.abs(x - 12.5) < 1e-12 && Math.abs(z + 7) < 1e-12);
  geometry.dispose();
  const broken = buffer.slice(0);
  new DataView(broken).setUint32(0, 7, true);
  await assert.rejects(readBeach(broken), /Beach header/);
});

test("the beach rides in the sea's own mesh, hidden until it lands, and gives its water back to the sea", () => {
  const sea = createSea({ lib, clock, rendering: { homeScene: new Scene(), lights: {} } }),
    { beach } = sea,
    fragment = flat(beach.material.fragmentShader);
  assert.equal(beach.name, "estate-beach");
  assert.equal(beach.parent, sea.mesh);
  assert.ok(beach.renderOrder > sea.mesh.renderOrder);
  assert.ok(fragment.includes("if(waterOn<.5)discard;"));
  // Both take the same swell, so the water on the sand meets the sea beside it.
  const swell = (code) => flat(code).match(/float seaSwell\(vec2 p\)\{.+?\+\.05\*bay;\}/)?.[0];
  assert.ok(swell(sea.material.vertexShader));
  assert.equal(swell(beach.material.vertexShader), swell(sea.material.vertexShader));
  assert.equal(swell(beach.material.fragmentShader), swell(sea.material.vertexShader));
  assert.deepEqual([beach.material.blendSrcAlpha, beach.material.blendDstAlpha], [200, 201]);
  // Toward The broken coast's low sun a wet strip shows little of its mirror.
  assert.ok(COAST_SHOTS.some(({ name }) => name in BEACH.gleam));
  assert.ok(fragment.includes(`gleam=mix(${BEACH.gleam["The broken coast"]},1.,`));
  sea.dispose();
  assert.equal(beach.parent, null);
});

test("without its pictures the sea is calm, plain water", () => {
  const sea = createSea({ lib, clock }),
    fragment = sea.material.fragmentShader,
    layers = SEA.chop.layers.length + SEA.chop.fine.length;
  assert.equal(sea.material.uniforms.waterOn, WATER_ON);
  assert.equal(WATER_ON.value, 0);
  // Every layer's slope is held by the switch, and its share goes to the roughness instead.
  assert.equal(fragment.split("*sa*waterOn;v+=").length - 1, layers);
  assert.equal(fragment.split("(1.-f*f*waterOn)").length - 1, layers);
  assert.ok(fragment.includes("if(waterOn>.5&&(z<"), "nor any foam without its lace");
  sea.dispose();
});

test("foam keeps a pixel's share of white: none at no cover, all of it far off", () => {
  const fragment = flat(foamGlsl);
  assert.ok(fragment.includes("if(cover<.012)return vec2(0.);"));
  assert.ok(fragment.includes("textureGrad(waterFoam,"));
  // The threshold widens to half the range where the tile falls under a pixel.
  assert.match(fragment, /float w=mix\(\.135\+\.06\*A,\.5,smoothstep\(3\.,40\.,/);
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};
test("the water waits for the reveal, lands whole on an unseen cut and leaves with the sea", async () => {
  let calls = 0,
    give = null,
    applied = 0,
    freed = 0;
  const water = createCoastWater({
    tier: "balanced",
    apply: () => applied++,
    load: (tier) => {
      calls++;
      assert.equal(tier, "balanced");
      return new Promise((resolve) => (give = () => resolve({ dispose: () => freed++ })));
    },
  });
  water.setActive(true);
  water.take({ revealed: false });
  assert.equal(calls, 0, "nothing loads before the reveal");
  water.take({ revealed: true, running: true });
  water.take({ revealed: true, running: true });
  assert.equal(calls, 1);
  assert.equal(water.ready, false);
  give();
  await settle();
  assert.equal(water.ready, true, "the fault's shots may come");
  assert.equal(water.take({ running: true, cut: false }), false, "never in view");
  assert.equal(water.take({ running: true, cut: true }), true);
  assert.equal(water.take({ running: true, cut: true }), false);
  assert.equal(applied, 1);
  water.dispose();
  assert.equal(freed, 1);
});

test("a failed load is tried once more; then the shots wait no longer", async () => {
  let calls = 0;
  const water = createCoastWater({
    apply: () => assert.fail("nothing to land"),
    load: async () => {
      calls++;
      throw new Error("gone");
    },
  });
  water.setActive(true);
  for (const [tries, ready] of [
    [1, false],
    [2, true],
    [2, true],
  ]) {
    water.take({ revealed: true, cut: true });
    await settle();
    assert.equal(calls, tries);
    assert.equal(water.ready, ready);
  }
  water.dispose();
});

test("leaving the coast stops the load, and coming back starts it again", async () => {
  const signals = [];
  let late = 0;
  const water = createCoastWater({
    apply() {},
    load: (tier, { signal }) => {
      signals.push(signal);
      return new Promise((resolve) => setImmediate(() => resolve({ dispose: () => late++ })));
    },
  });
  water.setActive(true);
  water.take({ revealed: true });
  water.setActive(false);
  assert.ok(signals[0].aborted);
  await settle();
  assert.equal(late, 1, "what still came is freed");
  water.setActive(true);
  water.take({});
  assert.equal(signals.length, 2);
  water.dispose();
  assert.ok(signals[1].aborted);
});

test("one load fetches every part at low priority, within its limits, and frees all it made", async () => {
  const urls = [],
    freed = [],
    drawn = ["flow", "foot", "foam", "grit", "ground", "river"],
    // The river's one picture makes two maps.
    names = [...drawn, "riverRun"],
    fetcher = async (url, { priority }) => {
      urls.push(String(url));
      assert.equal(priority, "low");
      return url.endsWith(".bin")
        ? new Response(buffer)
        : new Response(new Uint8Array(64), { headers: { "content-type": "image/webp" } });
    },
    water = await loadCoastWater("balanced", {
      fetcher,
      renderer: {},
      raise: (done) => void done({ size: 1, data: new Uint8Array(4) }),
      decode: async () => ({ width: 8, height: 8, close: () => freed.push("image") }),
      lay: () =>
        Object.fromEntries(
          names.map((name) => [
            name,
            { texture: { dispose() {} }, dispose: () => freed.push(name) },
          ]),
        ),
    });
  assert.equal(urls.length, 11);
  for (const own of ["flow", "burst", "river", "slabs"])
    assert.ok(urls.some((url) => url.endsWith(`coast-water-${own}-balanced.webp`)));
  assert.deepEqual(
    Object.keys(water.maps).sort(),
    Object.keys(WATER_MAPS).sort(),
    "each map has its uniform",
  );
  assert.equal(freed.filter((name) => name === "image").length, drawn.length, "drawn, then freed");
  water.dispose();
  assert.equal(freed.filter((name) => name === "image").length, 10);
  for (const name of names) assert.ok(freed.includes(name));
  await assert.rejects(
    loadCoastWater("high", {
      fetcher: async () => new Response("", { status: 404 }),
      raise: () => {},
      renderer: {},
    }),
  );
  // The thrown waves' picture (coast-splash.js), the river's and its shelf's (coast-river.js) have their own limits.
  const { burst, river, slabs, ...rest } = COAST_WATER.maxBytes;
  assert.ok(Object.values(rest).reduce((sum, n) => sum + n, 0) < 300 * 1024);
  assert.ok(burst <= 64 * 1024);
  assert.ok(river <= 78 * 1024);
  assert.ok(slabs <= 44 * 1024);
});

test("drawing the grey planes hands the renderer back as it was, even when it fails", () => {
  const before = { target: "the page's" };
  let target = before.target;
  const renderer = {
      autoClear: true,
      shadowMap: { autoUpdate: true },
      info: { autoReset: true },
      getRenderTarget: () => target,
      setRenderTarget: (next) => (target = next),
      render() {
        throw new Error("lost");
      },
    },
    image = { width: 8, height: 8 };
  assert.throws(
    () =>
      layPlanes(renderer, { flow: image, foot: image, foam: image, grit: image, ground: image }),
    /lost/,
  );
  assert.equal(target, before.target);
  assert.ok(renderer.autoClear && renderer.shadowMap.autoUpdate && renderer.info.autoReset);
});
