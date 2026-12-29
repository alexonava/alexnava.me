import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Scene } from "three";
import {
  BEACH,
  beachGeometry,
  beachRunGlsl,
  foamGlsl,
  fromBeach,
  readBeach,
  toBeach,
} from "../src/scene/coast-beach.js";
import {
  COAST_WATER,
  createCoastWater,
  createPlanePress,
  layPlanes,
  loadCoastWater,
} from "../src/scene/coast-water.js";
import { footGlsl } from "../src/scene/falls-flow.js";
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
  assert.ok(beach.parent === sea.mesh);
  assert.ok(beach.renderOrder > sea.mesh.renderOrder);
  assert.ok(
    flat(beach.material.vertexShader).includes("if(waterOn<.5)gl_Position=vec4(2.,2.,2.,1.);"),
  );
  // Both take the same swell, so the water on the sand meets the sea beside it.
  const swell = (code) => flat(code).match(/float seaSwell\(vec2 p\)\{.+?\+\.05\*bay;\}/)?.[0];
  assert.ok(swell(sea.material.vertexShader));
  assert.equal(swell(beach.material.vertexShader), swell(sea.material.vertexShader));
  assert.equal(swell(beach.material.fragmentShader), swell(sea.material.vertexShader));
  assert.deepEqual([beach.material.blendSrcAlpha, beach.material.blendDstAlpha], [200, 201]);
  // And the same waves: what breaks on the sea is what runs up the sand.
  for (const code of [sea.material.fragmentShader, beach.material.fragmentShader])
    assert.equal(code.split(beachRunGlsl).length - 1, 1);
  // Toward The broken coast's low sun a wet strip shows little of its mirror.
  assert.ok(COAST_SHOTS.some(({ name }) => name in BEACH.gleam));
  assert.ok(
    fragment.includes(
      `gleam=mix(${BEACH.gleam["The broken coast"]}*(1.-${BEACH.gleam.phone}*foamLoose),1.,`,
    ),
  );
  sea.dispose();
  assert.equal(beach.parent, null);
});

test("the waves on the beach climb quickly, slide back slowly and never repeat within a hold", () => {
  const { every, up, reach, dries, mark } = BEACH.run;
  assert.ok(up < 0.5 && up > 0.2);
  // A visit sees two of them whole at the least.
  for (const { hold } of COAST_SHOTS) assert.ok(hold > 2 * every);
  // Dry sand is left above the highest, and what they wet outlasts its film.
  assert.ok(
    reach[0] > 0 && reach[1] * 1.3 < 2.4,
    "the bar behind stands about 2.4 ft over the sea",
  );
  assert.ok(dries[0] > dries[1] && mark < every);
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

// Direct3D's compiler warns of "potentially uninitialized" values where a function returns early.
test("the splash's look is one value, set from the start and returned once", () => {
  const body = footGlsl.slice(footGlsl.indexOf("vec2 footLook("));
  assert.match(body, /^vec2 footLook\(vec4 card,vec3 v,float t\)\{\nvec2 look=vec2\(0\.\)/);
  assert.deepEqual(body.match(/return [^;]+;/g), ["return look;"]);
  assert.equal(body.match(/look=vec2\(/g).length, 4, "its start and each kind of card");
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

test("a lost context lets the water go, and it loads again once the context is back", async () => {
  const signals = [],
    given = [];
  let applied = 0,
    freed = 0;
  const water = createCoastWater({
    apply: () => applied++,
    load: (tier, { signal }) => {
      signals.push(signal);
      return new Promise((resolve) => given.push(() => resolve({ dispose: () => freed++ })));
    },
  });
  water.setActive(true);
  assert.equal(water.lose(), false, "nothing was asked for yet");
  water.take({ revealed: true });
  assert.equal(signals.length, 0, "nor is it while the context is lost");
  void water.refill();
  assert.equal(signals.length, 1);
  given[0]();
  await settle();
  water.take({ cut: true });
  assert.equal(applied, 1);
  assert.equal(water.lose(), true);
  assert.deepEqual([freed, water.ready], [1, false]);
  // Lost again as it loads, more often than a failing file is asked for.
  for (let time = 1; time < 4; time++) {
    const back = water.refill();
    assert.equal(signals.length, 1 + time);
    assert.equal(water.lose(), true);
    assert.ok(signals[time].aborted);
    given[time]();
    await back;
    assert.equal(freed, 1 + time, "what still came is freed");
    assert.equal(water.take({ running: false }), false);
  }
  const back = water.refill();
  given.at(-1)();
  await back;
  assert.equal(water.take({ running: true, cut: false }), false, "never in view");
  assert.equal(water.take({ running: false }), true);
  assert.equal(applied, 2);
  // Let go while the context is lost: nothing is asked for again.
  water.lose();
  water.dispose();
  await water.refill();
  assert.deepEqual([signals.length, freed], [5, 5]);
});

test("the sea empties with the context, fills under the title card and lets go of the canvas", async (t) => {
  const real = {
      fetch: globalThis.fetch,
      createImageBitmap: globalThis.createImageBitmap,
      Worker: globalThis.Worker,
    },
    bitmaps = { open: 0 },
    listening = new Map(),
    canvas = {
      addEventListener: (name, act) => listening.set(act, name),
      removeEventListener: (name, act) => listening.get(act) === name && listening.delete(act),
      parentNode: { classList: { contains: () => true } },
    },
    fire = (name) =>
      [...listening].filter(([, own]) => own === name).forEach(([act]) => act(new Event(name))),
    targets = new Set(),
    refills = [];
  let target = null,
    asked = 0;
  globalThis.fetch = async (url) => {
    asked++;
    return String(url).endsWith(".bin")
      ? new Response(buffer)
      : new Response(new Uint8Array(64), { headers: { "content-type": "image/webp" } });
  };
  globalThis.createImageBitmap = async () => {
    bitmaps.open++;
    return { width: 8, height: 8, close: () => bitmaps.open-- };
  };
  t.after(() => Object.assign(globalThis, real));
  const renderer = {
      domElement: canvas,
      shadowMap: {},
      info: {},
      getRenderTarget: () => target,
      setRenderTarget(next) {
        target = next;
        if (!next || targets.has(next)) return;
        targets.add(next);
        next.addEventListener("dispose", () => targets.delete(next));
      },
      render() {},
    },
    rendering = {
      homeScene: new Scene(),
      lights: {},
      tier: "high",
      renderer,
      refilling: false,
      refill(job) {
        rendering.refilling = true;
        refills.push(job.then(() => (rendering.refilling = false)));
      },
    },
    clock = { uniform: { value: 0 }, tick() {} },
    sea = createSea({ lib, clock, rendering }),
    here = async () => {
      for (let i = 0; i < 400 && !sea.ready; i++) await new Promise((done) => setTimeout(done, 5));
      assert.ok(sea.ready);
    };
  sea.setActive(true);
  sea.take({ revealed: true });
  await here();
  sea.take({ running: true, cut: true });
  assert.equal(WATER_ON.value, 1);
  const maps = targets.size,
    first = asked;
  assert.equal(maps, 7, "the maps drawn once");
  for (let time = 1; time < 3; time++) {
    fire("webglcontextlost");
    assert.equal(WATER_ON.value, 0, "the plain sea, never empty maps");
    assert.ok(Object.values(WATER_MAPS).every(({ value }) => value === null));
    assert.deepEqual([targets.size, bitmaps.open], [0, 0], "nothing is left on the card");
    sea.take({ revealed: true, cut: true });
    assert.equal(asked, first * time, "nothing is asked for while it is lost");
    fire("webglcontextrestored");
    assert.equal(refills.length, time);
    // No frame need come: a paused page has none.
    await refills.at(-1);
    assert.equal(WATER_ON.value, 1);
    assert.deepEqual([asked, targets.size], [first * (time + 1), maps]);
    assert.ok(Object.values(WATER_MAPS).every(({ value }) => value));
  }
  // Slower than the title card waits, it lands on a cut like the first time.
  fire("webglcontextlost");
  fire("webglcontextrestored");
  rendering.refilling = false;
  await here();
  sea.take({ running: true, cut: false });
  assert.equal(WATER_ON.value, 0);
  sea.take({ running: true, cut: true });
  assert.equal(WATER_ON.value, 1);
  fire("webglcontextlost");
  sea.dispose();
  assert.equal(listening.size, 0);
  assert.deepEqual([targets.size, bitmaps.open, WATER_ON.value], [0, 0, 0]);
});

test("one load fetches every part at low priority, within its limits, and frees all it made", async () => {
  const urls = [],
    freed = [],
    told = [],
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
      onCard: () => told.push("told"),
      lay: () => {
        told.push("sent");
        return Object.fromEntries(
          names.map((name) => [
            name,
            { texture: { dispose() {} }, dispose: () => freed.push(name) },
          ]),
        );
      },
    });
  assert.equal(urls.length, 11);
  assert.deepEqual(told, ["told", "sent"], "a phone's trial hears of it before the card does");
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

// A renderer that only keeps its state and counts what is drawn.
function planeRenderer(render = () => {}) {
  const before = { page: "target" };
  let target = before;
  return {
    before,
    drawn: [],
    autoClear: true,
    shadowMap: { autoUpdate: true },
    info: { autoReset: true },
    getRenderTarget: () => target,
    setRenderTarget: (next) => (target = next),
    render(scene, lens) {
      this.drawn.push(target);
      render(scene, lens);
    },
    restored() {
      return (
        target === before &&
        this.autoClear &&
        this.shadowMap.autoUpdate &&
        this.info.autoReset === true
      );
    },
  };
}
const planeImages = () =>
  Object.fromEntries(
    ["flow", "foot", "foam", "grit", "ground", "river"].map((name) => [
      name,
      { width: 8, height: 16 },
    ]),
  );

test("the grey planes' program links before the first is drawn, and each is drawn on its own", async () => {
  let finish;
  const renderer = planeRenderer(),
    linkedInto = [],
    press = createPlanePress(renderer, () => {
      linkedInto.push(renderer.getRenderTarget());
      return new Promise((resolve) => (finish = resolve));
    });
  assert.equal(linkedInto.length, 0, "never inside the draw that starts the load");
  await Promise.resolve();
  assert.equal(linkedInto.length, 1, "but right after it, before a picture is here");
  assert.ok(linkedInto[0].isWebGLRenderTarget, "against a target, whose program the draws use");
  assert.ok(renderer.restored());
  const laid = layPlanes(renderer, planeImages(), press);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(renderer.drawn.length, 0, "no draw waits for the link");
  finish(true);
  await press.linked;
  // One in each idle moment: other work comes between them.
  let between = 0,
    last = 0;
  while (renderer.drawn.length < 7) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(renderer.drawn.length - last <= 1, "one plane a step");
    if (renderer.drawn.length > last) between++;
    last = renderer.drawn.length;
    assert.ok(renderer.restored());
  }
  assert.equal(between, 7);
  assert.deepEqual(Object.keys(await laid), [
    "flow",
    "foot",
    "foam",
    "grit",
    "ground",
    "river",
    "riverRun",
  ]);
});

test("a link that fails, throws or cannot start still lays every plane", async () => {
  for (const compile of [
    null,
    async () => false,
    () => Promise.reject(new Error("driver")),
    () => {
      throw new Error("no compile");
    },
  ]) {
    const renderer = planeRenderer(),
      made = await layPlanes(renderer, planeImages(), createPlanePress(renderer, compile));
    assert.equal(Object.keys(made).length, 7);
    assert.ok(renderer.restored());
  }
});

test("drawing the grey planes hands the renderer back as it was, even when it fails", async () => {
  let draws = 0;
  const freed = [],
    renderer = planeRenderer(() => {
      renderer.drawn.at(-1).addEventListener("dispose", () => freed.push(draws));
      if (++draws === 3) throw new Error("lost");
    });
  await assert.rejects(
    layPlanes(
      renderer,
      planeImages(),
      createPlanePress(renderer, async () => true),
    ),
    /lost/,
  );
  assert.ok(renderer.restored());
  assert.equal(freed.length, 3, "the maps already made are freed");
});

test("planes still waiting when the water is let go are never drawn", async () => {
  const stop = new AbortController(),
    renderer = planeRenderer(() => stop.abort());
  await assert.rejects(
    layPlanes(renderer, planeImages(), createPlanePress(renderer), stop.signal),
    /Coast water stopped/,
  );
  assert.equal(renderer.drawn.length, 1);
  assert.ok(renderer.restored());
});

test("planes already drawn go in the very moment the water is let go, once each", async () => {
  // By the next idle moment a lost context may be back, and what was made for the old one would be
  // let go in the new.
  const stop = new AbortController(),
    freed = [],
    renderer = planeRenderer(() => {
      const target = renderer.getRenderTarget(),
        n = renderer.drawn.length;
      target.addEventListener("dispose", () => freed.push(n));
      if (n < 3) return;
      queueMicrotask(() => {
        stop.abort();
        assert.deepEqual(freed, [1, 2, 3], "before the load itself has noticed");
      });
    });
  await assert.rejects(
    layPlanes(renderer, planeImages(), createPlanePress(renderer), stop.signal),
    /Coast water stopped/,
  );
  assert.deepEqual(freed, [1, 2, 3]);
});

test("a water let go while its planes are drawn closes every picture it had read", async () => {
  let closed = 0;
  await assert.rejects(
    loadCoastWater("balanced", {
      renderer: {},
      raise: (done) => void done({ size: 1, data: new Uint8Array(4) }),
      fetcher: async (url) =>
        url.endsWith(".bin")
          ? new Response(buffer)
          : new Response(new Uint8Array(64), { headers: { "content-type": "image/webp" } }),
      decode: async () => ({ width: 8, height: 8, close: () => closed++ }),
      lay: async () => Promise.reject(new Error("Coast water stopped")),
    }),
    /Coast water stopped/,
  );
  assert.equal(closed, 10);
});

test("the plane program's compile reaches the press from the sea through each owner, and a failed load frees it", async () => {
  // The owner hands its load the renderer and the compile it was given.
  let given = null;
  const compile = async () => true,
    renderer = planeRenderer(),
    owner = createCoastWater({
      renderer,
      compile,
      apply() {},
      load: (tier, options) => ((given = options), new Promise(() => {})),
    });
  owner.setActive(true);
  owner.take({ revealed: true });
  assert.equal(given.compile, compile);
  assert.equal(given.renderer, renderer);
  owner.dispose();
  // The load links the press with it before a picture is here, and frees the press if none comes.
  const compiled = [];
  await assert.rejects(
    loadCoastWater("high", {
      renderer,
      compile: async (_renderer, scene) => {
        const triangle = scene.children[0],
          record = { freed: 0 };
        triangle.material.addEventListener("dispose", () => record.freed++);
        compiled.push(record);
        return true;
      },
      raise: () => {},
      fetcher: async () => {
        await settle();
        return new Response("", { status: 404 });
      },
    }),
  );
  await settle();
  assert.deepEqual(compiled, [{ freed: 1 }], "linked once, then let go");
  // The sea lends the scene's own.
  const asked = [],
    fetched = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  const sea = createSea({
    lib,
    clock,
    rendering: {
      homeScene: new Scene(),
      lights: {},
      renderer: planeRenderer(),
      compilePrograms: async (_renderer, scene) => asked.push(scene),
    },
  });
  try {
    sea.setActive(true);
    sea.take({ revealed: true });
    await settle();
    assert.equal(asked.length, 1);
  } finally {
    sea.dispose();
    globalThis.fetch = fetched;
  }
});

test("the coast's pictures go to the card one an idle moment while they wait for their cut", async () => {
  const idles = [],
    previous = globalThis.requestIdleCallback,
    sent = [],
    next = async () => {
      idles.shift()?.();
      await settle();
    };
  globalThis.requestIdleCallback = (task) => idles.push(task);
  const maps = Object.fromEntries(
    ["sand", "flow", "lay", "slabs"].map((name) => [
      name,
      { name, isRenderTargetTexture: name === "flow" },
    ]),
  );
  const water = createCoastWater({
    renderer: { initTexture: (map) => sent.push(map.name) },
    prepare: (water) => sent.push(water.maps === maps && "beach"),
    apply() {},
    load: async () => ({ maps, dispose() {} }),
  });
  try {
    water.setActive(true);
    water.take({ revealed: true });
    await settle();
    assert.equal(water.ready, true, "a cut need not wait for them");
    assert.deepEqual(sent, [], "none in the task that lands the load");
    await next();
    assert.deepEqual(sent.splice(0), ["beach"], "the beach's own shape first");
    await next();
    assert.deepEqual(sent, ["sand"]);
    await next();
    assert.deepEqual(sent, ["sand", "lay"], "what was drawn there is there already");
    water.dispose();
    await next();
    assert.deepEqual(sent, ["sand", "lay"], "none once it is let go");
  } finally {
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  }
  // The stone and its two fine maps do the same, by the sea's own renderer.
  const ocean = flat(readFileSync(new URL("../src/scene/ocean.js", import.meta.url), "utf8"));
  assert.match(ocean, /prepare: \(\{ beach: heights \}\) => beach\.raise\(heights\),/);
  assert.match(
    ocean,
    /raise = \(heights\) => \(raised \?\?= beachGeometry\(heights, sea\.level\)\);/,
  );
  assert.match(ocean, /mesh\.geometry = raise\(heights\); raised = null;/);
  for (const make of ["createCoastRock", "createCoastDetail", "createCoastAlbedo"])
    assert.match(ocean, new RegExp(`${make}\\(\\{[^}]*?renderer: rendering\\?\\.renderer,`));
});

test("water that lands before its idle moment has nothing prepared after it, and a failed piece is left to the cut", async () => {
  const idles = [],
    previous = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (task) => idles.push(task);
  const run = async () => {
    while (idles.length) {
      idles.shift()();
      await settle();
    }
  };
  try {
    for (const early of [true, false]) {
      let prepared = 0,
        applied = 0;
      const sent = [],
        water = createCoastWater({
          renderer: {
            initTexture(map) {
              sent.push(map.name);
              throw new Error("lost");
            },
          },
          prepare() {
            prepared++;
            if (!early) throw new Error("no memory");
          },
          apply: () => applied++,
          load: async () => ({ maps: { sand: { name: "sand" } }, dispose() {} }),
        });
      water.setActive(true);
      water.take({ revealed: true });
      await settle();
      if (early) assert.equal(water.take({ cut: true }), true);
      // A rejection left unhandled here fails the run.
      await run();
      assert.equal(prepared, early ? 0 : 1);
      assert.deepEqual(sent, early ? ["sand"] : []);
      if (!early) assert.equal(water.take({ cut: true }), true, "it still lands");
      assert.equal(applied, 1);
      water.dispose();
    }
  } finally {
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  }
});
