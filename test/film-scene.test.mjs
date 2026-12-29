// The film treatment: its scene borrowing, the slate ground maps, the estate's
// growth and ground detail, depth layers and the environment root.

import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  ClampToEdgeWrapping,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
} from "three";
import { createEarthDetail, FILM_GROUND_PRESETS } from "../src/scene/filmic-earth.js";
import { createFilmScene } from "../src/scene/film-scene.js";
import { DEPTH_LAYER, stampDepthLayer } from "../src/scene/depth-layers.js";
import * as filmLight from "../src/scene/film-light.js";
import { createSceneEnvironment } from "../src/scene/environment.js";
import { source } from "./support/code.mjs";

const { COAST_MOOD, GRASS_MOOD, GROWTH_SHOT } = filmLight;

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

test("film scene restores geometry, lighting and sky before disposal and tolerates repeated teardown", async () => {
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    original = ground.geometry;
  const states = [],
    skyMaterial = { uniforms: { sunColor: { value: new Color(0xffaa00) } } };
  const controller = createFilmScene({
    ground,
    groundHeight: () => 0,
    skyMaterial,
    rendering: { setFilmTreatment: (a) => states.push(a) },
    atmosphere: { setFilmTreatment() {} },
    onGroundChange() {},
  });
  controller.setActive(true);
  await controller.ready;
  const terrain = ground.geometry;
  assert.ok(terrain !== original);
  let disposed = 0;
  terrain.addEventListener("dispose", () => {
    disposed++;
    assert.ok(ground.geometry === original);
  });
  controller.setActive(false);
  assert.equal(skyMaterial.uniforms.sunColor.value.getHex(), 0xffaa00);
  controller.setActive(true);
  assert.ok(ground.geometry === terrain);
  controller.dispose();
  controller.dispose();
  assert.equal(disposed, 1);
  assert.deepEqual(states, [true, false, true, false]);
  original.dispose();
  ground.material.dispose();
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) });

test("the film's plain fetches its five pictures after the film gate, and publishes them whole", async () => {
  const pending = [],
    published = [];
  const plain = createEarthDetail({
    profile: { tier: "high" },
    anisotropy: 16,
    createCanvas: canvas,
    publish: (maps) => published.push(maps),
    restore: () => {},
    loadImage: (url, { signal }) =>
      new Promise((resolve) => pending.push({ url, signal, resolve })),
  });
  const kinds = ["broad", "near", "tile", "light-broad", "light-near"],
    files = (tail) => kinds.map((kind) => `/images/materials/plain-${kind}${tail}.webp`);
  assert.equal(pending.length, 0, "no download before the film activates");
  plain.setActive(true);
  assert.deepEqual(
    pending.map(({ url }) => url),
    files(""),
  );
  // Balanced has smaller pictures of all five; its tile is smaller still.
  plain.applyQuality({ tier: "balanced" });
  assert.ok(pending.slice(0, 5).every(({ signal }) => signal.aborted));
  assert.deepEqual(
    pending.slice(5).map(({ url }) => url),
    files("-balanced"),
  );
  pending.forEach(({ url, resolve }) => {
    const size = !url.includes("-balanced") ? 1024 : url.includes("tile") ? 384 : 512;
    resolve({ width: size, height: size, close() {} });
  });
  await tick();
  await tick();
  assert.equal(published.length, 1, "the retired tier publishes nothing");
  const [{ plainMaps, ...rest }] = published;
  assert.deepEqual(rest, { colorMap: null, normalMap: null, bumpMap: null, normalScale: 1 });
  assert.deepEqual(Object.keys(plainMaps), kinds);
  for (const kind of kinds) {
    const map = plainMaps[kind];
    // Numbers, not pictures: no colour space, row 0 the smallest z. The tile alone repeats.
    assert.equal(map.colorSpace, NoColorSpace, kind);
    assert.equal(map.flipY, false, kind);
    assert.equal(map.premultiplyAlpha, false, kind);
    assert.equal(map.wrapS, kind === "tile" ? RepeatWrapping : ClampToEdgeWrapping, kind);
    assert.equal(map.wrapT, map.wrapS, kind);
    assert.equal(map.anisotropy, 4, kind);
  }
  let freed = 0;
  for (const kind of kinds) plainMaps[kind].addEventListener("dispose", () => freed++);
  plain.dispose();
  assert.equal(freed, 5);
});

test("the slate preset binds its seamless maps and shared detail map at the classic tile after the film gate", async () => {
  const pending = [],
    published = [],
    closed = [];
  let bound = null;
  const slate = createEarthDetail({
    preset: "slate",
    profile: { tier: "high" },
    anisotropy: 4,
    createCanvas: canvas,
    publish: (m) => {
      bound = m;
      published.push(m);
    },
    restore: () => {
      bound = null;
    },
    loadImage: (url, { signal }) =>
      new Promise((resolve) => pending.push({ url, signal, resolve })),
  });
  assert.equal(pending.length, 0, "no download before the film activates");
  slate.setActive(true);
  assert.deepEqual(
    pending.map(({ url }) => url),
    [
      "/images/materials/slate-color-1024.webp",
      "/images/materials/slate-normal-1024.webp",
      "/images/materials/slate-detail-512.webp",
      "/images/materials/slate-grit-1024.webp",
      "/images/materials/slate-relief-1024.webp",
    ],
  );
  slate.applyQuality({ tier: "balanced" });
  assert.ok(pending.slice(0, 5).every(({ signal }) => signal.aborted));
  // Both tiers share the one 512 detail map; the close soil's maps load on high alone
  // (phones and laptops take the lite ground, which has no close soil).
  assert.deepEqual(
    pending.slice(5).map(({ url }) => url),
    [
      "/images/materials/slate-color-512.webp",
      "/images/materials/slate-normal-512.webp",
      "/images/materials/slate-detail-512.webp",
    ],
  );
  pending.forEach((r, i) => {
    const size = i < 5 && !r.url.includes("detail") ? 1024 : 512;
    r.resolve({ width: size, height: size, close: () => closed.push(i) });
  });
  await tick();
  await tick();
  assert.equal(published.length, 1);
  assert.equal(closed.length, 8);
  // The seamless v2 tile repeats every 22 world units (the classic ground's
  // tile), so 384 / 22 across the film terrain, without mirroring.
  close(FILM_GROUND_PRESETS.slate.tile, 22);
  assert.equal(bound.gritMap, null, "balanced binds no grit");
  assert.equal(bound.reliefMap, null, "balanced binds no relief");
  for (const map of [bound.colorMap, bound.normalMap, bound.detailMap]) {
    close(map.repeat.x, 384 / 22);
    close(map.repeat.y, 384 / 22);
    assert.equal(map.wrapS, RepeatWrapping);
    assert.equal(map.wrapT, RepeatWrapping);
    assert.equal(map.anisotropy, 4);
  }
  assert.equal(bound.colorMap.colorSpace, SRGBColorSpace);
  assert.notEqual(bound.normalMap.colorSpace, SRGBColorSpace);
  assert.notEqual(bound.detailMap.colorSpace, SRGBColorSpace, "the detail map holds linear height");
  assert.equal(bound.normalScale, 0.45);
  assert.equal(bound.roughnessMap, null);
  assert.equal(bound.bumpMap, null);
  assert.equal(bound.filmTiled, true, "index.js keeps the film tiling as published");
  let disposals = 0;
  for (const m of [bound.colorMap, bound.normalMap, bound.detailMap])
    m.addEventListener("dispose", () => {
      assert.equal(bound, null, "bindings are restored before the maps are freed");
      disposals++;
    });
  slate.setActive(false);
  assert.equal(disposals, 3);
  slate.dispose();
  assert.equal(slate.dispose(), false);
});

test("a failed slate map reports a fallback, and the slate and the plain are the only presets", async () => {
  const statuses = [];
  let published = 0,
    closed = 0;
  const slate = createEarthDetail({
    preset: "slate",
    profile: { tier: "high" },
    anisotropy: 4,
    createCanvas: canvas,
    publish: () => published++,
    restore: () => {},
    report: (status) => statuses.push(status.status),
    loadImage: async (url) => {
      if (url.includes("normal")) throw Error("404");
      const size = url.includes("detail") ? 512 : 1024;
      return { width: size, height: size, close: () => closed++ };
    },
  });
  slate.setActive(true);
  await tick();
  await tick();
  assert.equal(published, 0);
  assert.equal(closed, 4, "the color, detail, grit and relief maps that did load are closed");
  assert.deepEqual(statuses.slice(-1), ["fallback"]);
  slate.dispose();
  assert.deepEqual(Object.keys(FILM_GROUND_PRESETS), ["slate", "plain"]);
  for (const preset of ["earth", "mud"])
    assert.throws(
      () => createEarthDetail({ preset, publish() {}, restore() {} }),
      /Unknown film ground preset/,
    );
});

test("the film's ground keeps its loaded maps through adaptive profile changes with a pinned asset tier", async () => {
  for (const [preset, kinds] of [
    ["plain", 5],
    ["slate", 5],
  ]) {
    const pending = [];
    let published = 0,
      restored = 0;
    const layer = createEarthDetail({
      preset,
      profile: { tier: "high" },
      anisotropy: 4,
      createCanvas: canvas,
      publish: () => published++,
      restore: () => restored++,
      loadImage: (url, { signal }) =>
        new Promise((resolve) => pending.push({ url, signal, resolve })),
    });
    layer.applyQuality({ tier: "high" }, { pixelRatio: 2, assetTier: "high" });
    layer.setActive(true);
    assert.equal(pending.length, kinds);
    pending.forEach(({ url, resolve }) => {
      const size = url.includes("detail") ? 512 : 1024;
      resolve({ width: size, height: size, close() {} });
    });
    await tick();
    await tick();
    assert.equal(published, 1);
    const restoredBefore = restored;
    for (const tier of ["balanced", "low", "high"]) {
      layer.applyQuality({ tier }, { pixelRatio: 1, assetTier: "high" });
    }
    assert.equal(pending.length, kinds, "no other map size is fetched");
    assert.ok(pending.every(({ signal }) => !signal.aborted));
    assert.equal(restored, restoredBefore, "the bound maps are never restored away");
    // Reactivation reuses the pinned tier rather than the latest adaptive profile.
    layer.setActive(false);
    layer.applyQuality({ tier: "balanced" }, { pixelRatio: 1, assetTier: "high" });
    layer.setActive(true);
    assert.equal(pending.length, 2 * kinds);
    assert.ok(
      pending
        .slice(kinds)
        .every(({ url }) =>
          preset === "plain"
            ? !url.includes("-balanced")
            : url.endsWith("-1024.webp") || url.endsWith("detail-512.webp"),
        ),
    );
    layer.dispose();
  }
});

const groundHeight = (x, z) => Math.sin(x * 0.07) + Math.cos(z * 0.04);

const profile = { tier: "high" };

test("depth-layer stamps compose with a material's own shader hook and program key", () => {
  assert.deepEqual({ ...DEPTH_LAYER }, { sky: "0.0", mountains: "0.3333", ground: "0.6667" });
  assert.ok(Object.isFrozen(DEPTH_LAYER));
  const material = new MeshStandardMaterial();
  const calls = [];
  material.onBeforeCompile = function (shader, renderer) {
    calls.push([this, renderer]);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <fog_fragment>",
      "#include <fog_fragment>\nfogged();",
    );
  };
  material.customProgramCacheKey = () => "own-key";
  assert.equal(stampDepthLayer(material, DEPTH_LAYER.mountains), material);
  const shader = { fragmentShader: "#include <fog_fragment>\n#include <dithering_fragment>\n}" };
  const renderer = {};
  material.onBeforeCompile(shader, renderer);
  assert.deepEqual(calls, [[material, renderer]]);
  assert.equal(
    shader.fragmentShader,
    "#include <fog_fragment>\nfogged();\n#include <dithering_fragment>\ngl_FragColor.a = 0.3333;\n}",
  );
  assert.equal(material.customProgramCacheKey(), "own-key|depth-layer-0.3333");
  material.dispose();
});

test("environment owns composition and its disposal", () => {
  const parent = new Group();
  const environment = createSceneEnvironment({
    parent,
  });
  environment.resize({ composition: { sceneOffsetY: -6 } });
  assert.equal(environment.root.position.y, -6);
  assert.equal(environment.dispose(), true);
  assert.equal(environment.dispose(), false);
  assert.equal(environment.root.visible, false);
  assert.equal(parent.children.includes(environment.root), true);
});

test("the terrain's chunk is lent every shared part the coast reads, the very one the page sets", async () => {
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  let lib = null;
  const controller = createFilmScene({
    ground,
    groundHeight: () => 0,
    skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
    rendering: { setFilmTreatment() {} },
    atmosphere: { setFilmTreatment() {} },
    loadTerrain: async () => ({
      createEarthGeometry: async () => new BoxGeometry(),
      settleRoots(...args) {
        lib = args[6];
        return Object.assign(() => 0, { ready: Promise.resolve(true), setActive() {} });
      },
    }),
  });
  controller.setActive(true);
  await controller.ready;
  // The coast falls back in silence on what it is not lent (ocean.js sharedUniforms()).
  const names = new Set(
    ["ocean", "terrain-build"].flatMap((name) =>
      [...source(`src/scene/${name}.js`).matchAll(/\blib\??\.([A-Z][A-Z_]+)/g)].map(
        ([, own]) => own,
      ),
    ),
  );
  assert.ok(names.has("TEXT_NEAR") && names.has("COAST_MOOD") && names.size > 8);
  for (const name of names) {
    assert.ok(lib[name] !== undefined, `${name} is not lent`);
    if (name in filmLight) assert.equal(lib[name] === filmLight[name], true, name);
  }
  controller.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
});

test("the film's ground reports when it has landed, or that it never will", async () => {
  const make = (loadTerrain) => {
    const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const controller = createFilmScene({
      ground,
      groundHeight: () => 0,
      skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
      rendering: { setFilmTreatment() {} },
      atmosphere: { setFilmTreatment() {} },
      loadTerrain,
    });
    return { ground, controller };
  };
  let land;
  const height = Object.assign(() => 0, {
    ready: new Promise((resolve) => (land = resolve)),
    setActive() {},
  });
  const ok = make(async () => ({
    createEarthGeometry: async () => new BoxGeometry(),
    settleRoots: () => height,
  }));
  ok.controller.setActive(true);
  await ok.controller.ready;
  assert.equal(ok.controller.landed, false, "built, not yet landed: the tour still waits");
  land(true);
  await tick();
  assert.equal(ok.controller.landed, true);
  assert.equal(ok.controller.failed, false);
  const broken = make(async () => ({
    createEarthGeometry: async () => {
      throw new Error("terrain unavailable");
    },
    settleRoots: () => height,
  }));
  broken.controller.setActive(true);
  await broken.controller.ready;
  assert.equal(broken.controller.landed, false);
  assert.equal(broken.controller.failed, true, "a failed ground never holds the tour");
  for (const { ground, controller } of [ok, broken]) {
    controller.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
  }
});

test("what is drawn ahead leaves the driver its own time after a slow link first", async () => {
  const drawn = [],
    rendering = { setFilmTreatment() {} },
    ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    controller = createFilmScene({
      ground,
      groundHeight: () => 0,
      skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
      rendering,
      atmosphere: { setFilmTreatment() {} },
      loadTerrain: async () => ({
        driverWait: (ms) => (ms > 800 ? ms / 4 : 0),
        drawAhead: (...args) => drawn.push(args),
      }),
    }),
    valid = () => true,
    timer = globalThis.setTimeout,
    held = [];
  try {
    await controller.drawAhead(["quick"], { linkMs: 100, valid });
    assert.deepEqual(drawn, [[rendering, ["quick"], { valid }]]);
    globalThis.setTimeout = (task, ms) => held.push([task, ms]);
    const slow = controller.drawAhead(["slow"], { linkMs: 2000, valid });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(drawn.length, 1);
    assert.deepEqual(held[0].slice(1), [500]);
    held[0][0]();
    await slow;
    assert.deepEqual(drawn[1][1], ["slow"]);
  } finally {
    globalThis.setTimeout = timer;
    controller.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
  }
});
