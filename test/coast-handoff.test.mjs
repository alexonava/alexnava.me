import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from "three";
import { COAST_SHOTS, createCliff, riverFalls } from "../src/scene/ocean.js";
import {
  createEarthGeometry,
  dripClock,
  RIVER_LINE,
  settleRoots,
} from "../src/scene/terrain-build.js";
import { MIST_PARS, MIST_UNIFORMS } from "../src/scene/drifting-mist.js";
import { FLASH_GROUND } from "../src/scene/film-light.js";
import { OPEN_SEA, RANGE_MIST } from "../src/scene/hill-silhouette.js";
import { configureGroundShading, SLATE_TEXT_GUARD } from "../src/scene/mud-ground.js";

const EARTH = { width: 384, subdivisions: 8 },
  base = () => 1.25,
  lib = {
    SLATE_TEXT_GUARD,
    MIST_PARS,
    MIST_UNIFORMS,
    FLASH_GROUND,
    RANGE_MIST,
    OPEN_SEA,
  };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const disposalCount = (resource) => {
  let count = 0;
  resource.addEventListener("dispose", () => count++);
  return () => count;
};

function idleQueue() {
  const previous = globalThis.requestIdleCallback,
    queue = [];
  let slices = 0;
  globalThis.requestIdleCallback = (task) => queue.push(task);
  return {
    async flush(pending) {
      let complete = !pending,
        failure,
        rounds = 0;
      if (pending)
        Promise.resolve(pending).then(
          () => {
            complete = true;
          },
          (error) => {
            complete = true;
            failure = error;
          },
        );
      do {
        assert.ok(++rounds < 5000, "lazy scheduling must settle");
        await tick();
        while (queue.length) {
          assert.ok(++slices < 5000, "detached preparation settles without an animation frame");
          queue.shift()({ didTimeout: true, timeRemaining: () => 0 });
          await tick();
        }
      } while (!complete);
      if (failure) throw failure;
    },
    get slices() {
      return slices;
    },
    restore() {
      if (previous) globalThis.requestIdleCallback = previous;
      else delete globalThis.requestIdleCallback;
    },
  };
}

const renderingFor = (tier) => ({
  assetTier: tier,
  tier: tier === "high" ? "balanced" : "high",
  homeScene: new Scene(),
  renderer: { domElement: { parentNode: { classList: { contains: () => true } } } },
  lights: {},
});

for (const tier of ["high", "balanced"])
  test(`${tier} actual idle preparation seats the ground under the coast's stone and publishes nothing`, async () => {
    const idle = idleQueue(),
      rendering = renderingFor(tier),
      tour = { running: true, transition: { cut: false } };
    let terrain;
    try {
      let resolved = false;
      const pending = createEarthGeometry(base, EARTH, rendering, tour, () => false, true);
      pending.then(() => {
        resolved = true;
      });
      await tick();
      assert.equal(resolved, false, "the producer actually waits for cooperative preparation");
      await idle.flush(pending);
      terrain = await pending;
      assert.ok(idle.slices > 1);
      const freed = disposalCount(terrain);
      assert.ok(terrain.userData.seatedUnderStone > 100, "the bed gives way to the slabs");
      assert.deepEqual(
        rendering.homeScene.children,
        [],
        "prepared geometry never publishes a shore or material",
      );
      terrain.dispose();
      terrain.dispose();
      assert.ok(freed() >= 1);
      await idle.flush();
      assert.deepEqual(rendering.homeScene.children, []);
    } finally {
      terrain?.dispose();
      idle.restore();
    }
  });

test("the coastal owner frees its own stub once and never the borrowed ground", () => {
  const borrowed = new MeshStandardMaterial(),
    borrowedFreed = disposalCount(borrowed),
    owner = createCliff({
      lib,
      clock: dripClock({ value: 0 }),
      rendering: renderingFor("high"),
      groundMaterial: borrowed,
      drop: riverFalls(RIVER_LINE),
    }),
    stub = owner.mesh.geometry,
    stubFreed = disposalCount(stub);
  assert.equal(owner.mesh.material, owner.material, "the shelf is the cliff's own stone");
  owner.setActive(false);
  owner.setActive(true);
  owner.setActive(false);
  assert.ok(owner.mesh.geometry === stub);
  assert.equal(stubFreed(), 0);
  owner.dispose();
  assert.equal(stubFreed(), 1);
  assert.equal(borrowedFreed(), 0, "the coast never owns the slate material");
  borrowed.dispose();
});

test("actual prepared terrain lands its shore on a cut, caches withdrawal and frees the shore once", async () => {
  const idle = idleQueue(),
    oldFrame = globalThis.requestAnimationFrame,
    frames = [],
    rendering = renderingFor("balanced"),
    tour = { running: true, transition: { cut: false } },
    root = new Group(),
    original = new BoxGeometry(),
    material = new MeshStandardMaterial(),
    ground = new Mesh(original, material),
    originalFreed = disposalCount(original),
    materialFreed = disposalCount(material);
  globalThis.requestAnimationFrame = (task) => frames.push(task);
  root.add(ground);
  rendering.homeScene.add(root);
  let terrain;
  const frame = async () => {
    for (const task of frames.splice(0)) task(performance.now());
    await tick();
  };
  try {
    const pending = createEarthGeometry(base, EARTH, rendering, tour, () => false, true);
    await idle.flush(pending);
    terrain = await pending;
    configureGroundShading(material, true, { detail: { isTexture: true } });
    const height = settleRoots(terrain, ground, rendering, base, () => {}, tour, {
      ...lib,
      originalGeometry: original,
    });
    assert.ok(ground.geometry === original);
    assert.equal(
      root.getObjectByName("estate-cliff"),
      undefined,
      "handoff alone cannot publish mid-shot",
    );
    tour.transition.cut = true;
    await frame();
    assert.equal(await height.ready, true);
    const shore = root.getObjectByName("estate-cliff"),
      freed = disposalCount(shore.geometry);
    height.setActive(false);
    assert.ok(ground.geometry === original);
    assert.equal(root.getObjectByName("estate-cliff"), undefined);
    assert.equal(freed(), 0);
    height.setActive(true);
    await frame();
    assert.ok(
      root.getObjectByName("estate-cliff") === shore,
      "reactivation reuses the same complete shore owner",
    );
    terrain.dispose();
    terrain.dispose();
    await frame();
    assert.equal(freed(), 1);
    assert.equal(root.getObjectByName("estate-cliff"), undefined);
    assert.ok(ground.geometry === original);
    assert.equal(originalFreed() + materialFreed(), 0);
  } finally {
    terrain?.dispose();
    idle.restore();
    if (oldFrame) globalThis.requestAnimationFrame = oldFrame;
    else delete globalThis.requestAnimationFrame;
    original.dispose();
    material.dispose();
  }
});

test("the coast's shots join the tour in the first draw its stone and water are both here, and the next shot is measured again", async () => {
  const oldFrame = globalThis.requestAnimationFrame,
    frames = [],
    terrain = createEarthGeometry(base, EARTH),
    material = new MeshStandardMaterial(),
    ground = new Mesh(terrain, material),
    root = new Group(),
    camera = new PerspectiveCamera(),
    part = () => ({ mesh: new Group(), ready: false, setActive() {}, dispose() {} }),
    [sea, stone] = [part(), part()],
    tree = [],
    asked = [],
    tour = {
      running: true,
      transition: { cut: true },
      // The tour already has the shots when it is told of them.
      coastReady: (ready) => asked.push(ready ? tree.length : 0),
    };
  globalThis.requestAnimationFrame = (task) => frames.push(task);
  configureGroundShading(material, true, { detail: { isTexture: true } });
  root.add(ground);
  const height = settleRoots(terrain, ground, renderingFor("balanced"), base, () => {}, tour, {
      ...lib,
      DIRECTED_SHOTS: { coast: tree },
      shore: { coastRock: {}, falls: null, land: null, parts: [sea, stone] },
    }),
    draw = () => {
      height.updateForeground({ revealed: true, camera });
      ground.onBeforeRender(null, root, camera);
    };
  try {
    for (let k = 0; k < 3; k++) {
      for (const task of frames.splice(0)) task(performance.now());
      await tick();
    }
    draw();
    stone.ready = true;
    draw();
    assert.deepEqual([tree.length, asked], [0, []], "the stone alone is not enough");
    sea.ready = true;
    draw();
    assert.deepEqual(
      tree.map((shot) => shot.name),
      COAST_SHOTS.map((shot) => shot.name),
    );
    assert.deepEqual(asked, [COAST_SHOTS.length]);
    draw();
    assert.deepEqual(asked, [COAST_SHOTS.length], "told once, not at every draw");
    height.setActive(false);
    assert.deepEqual(tree, []);
    assert.equal(asked.at(-1), 0, "and told as they leave");
  } finally {
    terrain.dispose();
    if (oldFrame) globalThis.requestAnimationFrame = oldFrame;
    else delete globalThis.requestAnimationFrame;
    material.dispose();
  }
});

test("synchronous and non-scene producers retain the terrain-only compatibility path", async () => {
  const idle = idleQueue(),
    built = [];
  try {
    built.push(createEarthGeometry(base, EARTH));
    for (const [rendering, prepareOnly] of [
      [{ renderer: {} }, true],
      [renderingFor("balanced"), false],
    ]) {
      const pending = createEarthGeometry(base, EARTH, rendering, null, () => false, prepareOnly);
      await idle.flush(pending);
      built.push(await pending);
    }
    for (const terrain of built) {
      assert.ok(terrain.isBufferGeometry);
      assert.equal(
        terrain.userData.seatedUnderStone,
        undefined,
        "no seat for a stone that never comes",
      );
    }
  } finally {
    built.forEach((geometry) => geometry.dispose());
    idle.restore();
  }
});

test("a hidden opening builds its ground in 5 ms slices: shorter ones cost it their hand-overs", async () => {
  const { scheduler } = globalThis,
    { now } = performance,
    rendering = {
      ...renderingFor("balanced"),
      openingPreparing: true,
      renderer: { domElement: { parentNode: { classList: { contains: () => false } } } },
    };
  let clock = 0,
    slices = 0;
  // A step a millisecond, so that a slice's steps are its length.
  performance.now = () => clock++;
  globalThis.scheduler = {
    postTask: (task) => {
      slices++;
      return Promise.resolve().then(task);
    },
  };
  try {
    const terrain = await createEarthGeometry(base, EARTH, rendering, null, () => false, false);
    terrain.dispose();
  } finally {
    performance.now = now;
    if (scheduler) globalThis.scheduler = scheduler;
    else delete globalThis.scheduler;
  }
  assert.ok(slices > 20, `${slices} slices`);
  assert.equal(Math.round(rendering.openingProgress / slices), 5);
});
