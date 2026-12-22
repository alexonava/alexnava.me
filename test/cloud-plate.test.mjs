import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Group, PerspectiveCamera, Texture, NoColorSpace, LinearMipmapLinearFilter } from "three";
import {
  CLOUD_PLATES,
  CLOUD_PLATE_LIMITS,
  CLOUD_PLATE_BALANCED_LIMITS,
  createCloudPlate,
  loadCloudPlateTexture,
} from "../src/scene/cloud-plate.js";
import { cloudFieldGLSL, createEstateSkyMaterial } from "../src/scene/estate-sky.js";

const uniforms = () => ({ uCloudMap: { value: null }, uCloudMix: { value: 0 } });
// The moon's plate alone, for the owner's single-plate lifecycle.
const moonOnly = { moon: "/moon.webp" };
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
function ownedTexture() {
  const counts = { disposed: 0, closed: 0 };
  const texture = new Texture({ width: 2, height: 1, close: () => counts.closed++ });
  texture.addEventListener("dispose", () => counts.disposed++);
  return { texture, counts };
}

test("cloud preparation is deduplicated and waits for a cut, including quality changes", async () => {
  const pending = deferred(),
    target = uniforms(),
    { texture, counts } = ownedTexture();
  let calls = 0;
  const owner = createCloudPlate({
    uniforms: target,
    urls: moonOnly,
    load: () => {
      calls++;
      return pending.promise;
    },
  });
  const first = owner.prepare();
  assert.equal(owner.prepare(), first);
  assert.equal(owner.commit(), false);
  pending.resolve(texture);
  assert.equal(await first, true);
  assert.equal(calls, 1);
  assert.equal(owner.status, "ready");
  assert.equal(target.uCloudMap.value, null, "late artwork cannot appear in a moving shot");
  assert.equal(owner.commit(), true);
  assert.equal(target.uCloudMap.value, texture);
  assert.equal(target.uCloudMix.value, 1);
  assert.equal(owner.commit(), false);
  owner.setEnabled(false);
  assert.equal(target.uCloudMap.value, null);
  assert.equal(target.uCloudMix.value, 0);
  assert.equal(owner.commit(), false);
  owner.setEnabled(true);
  assert.equal(target.uCloudMix.value, 0, "a quality upgrade also waits for a cut");
  assert.equal(owner.commit(), true);
  assert.equal(owner.dispose(), true);
  assert.equal(owner.dispose(), false);
  assert.equal(await owner.prepare(), false);
  assert.equal(owner.commit(), false);
  assert.deepEqual(counts, { disposed: 1, closed: 1 });
  assert.equal(target.uCloudMap.value, null);
});

test("sky replacement restores borrowed uniforms and never frees a borrowed texture", async () => {
  const first = uniforms(),
    second = uniforms(),
    borrowed = ownedTexture(),
    owned = ownedTexture();
  first.uCloudMap.value = borrowed.texture;
  first.uCloudMix.value = 0.25;
  const owner = createCloudPlate({
    uniforms: first,
    urls: moonOnly,
    load: async () => owned.texture,
  });
  await owner.prepare();
  owner.commit();
  assert.equal(owner.setTarget(second), true);
  assert.equal(first.uCloudMap.value, borrowed.texture);
  assert.equal(first.uCloudMix.value, 0.25);
  assert.equal(second.uCloudMix.value, 0);
  owner.commit();
  owner.dispose();
  assert.equal(second.uCloudMap.value, null);
  assert.equal(second.uCloudMix.value, 0);
  assert.deepEqual(borrowed.counts, { disposed: 0, closed: 0 });
  assert.deepEqual(owned.counts, { disposed: 1, closed: 1 });
  borrowed.texture.dispose();
  borrowed.texture.image.close();
});

test("the startup asset tier pins one sky set through quality changes and prioritizes the upcoming tour", async () => {
  const calls = [],
    owned = [];
  const urls = Object.fromEntries(
    ["high", "balanced"].map((tier) => [
      tier,
      Object.fromEntries(CLOUD_PLATES.map((key) => [key, `/${tier}/${key}`])),
    ]),
  );
  const owner = createCloudPlate({
    uniforms: uniforms(),
    tier: "balanced",
    urls,
    load: async (url) => {
      calls.push(url);
      const t = ownedTexture();
      owned.push(t);
      return t.texture;
    },
  });
  await owner.prepare();
  assert.deepEqual(calls, ["/balanced/moon"]);
  owner.setEnabled(false);
  owner.setEnabled(true);
  await owner.prepare();
  await owner.startBackground(true);
  assert.deepEqual(
    calls,
    ["moon", "broken-coast", "close-up", "root-and-lantern"].map((key) => `/balanced/${key}`),
  );
  await owner.startBackground();
  assert.equal(calls.length, 4);
  owner.dispose();
  for (const t of owned) assert.deepEqual(t.counts, { disposed: 1, closed: 1 });
});

test("one stalled optional plate settles promptly and cannot poison later shots", async () => {
  const timers = [],
    pending = deferred(),
    late = ownedTexture(),
    calls = [],
    rest = [];
  const owner = createCloudPlate({
    uniforms: uniforms(),
    urls: Object.fromEntries(CLOUD_PLATES.map((key) => [key, key])),
    scheduleTimeout(fn) {
      timers.push(fn);
      return timers.length;
    },
    cancelTimeout() {},
    load: (key, signal) => {
      calls.push(key);
      if (key === "moon") return pending.promise; // a decoder that ignores abort
      assert.equal(signal.aborted, false, "each plate owns its cancellation");
      const t = ownedTexture();
      rest.push(t);
      return Promise.resolve(t.texture);
    },
  });
  const initial = owner.prepare();
  await Promise.resolve();
  timers[0]();
  assert.equal(await initial, false);
  await owner.startBackground();
  assert.deepEqual(calls, CLOUD_PLATES);
  pending.resolve(late.texture);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(late.counts, { disposed: 1, closed: 1 });
  assert.equal(owner.loaded.includes("moon"), false);
  owner.dispose();
  for (const t of rest) assert.deepEqual(t.counts, { disposed: 1, closed: 1 });
});

test("balanced decoding rejects oversized and malformed images and closes them", async () => {
  const controller = new AbortController();
  for (const [width, height] of [
    [4096, 1024],
    [0, 512],
    [NaN, 512],
    [2048, -1],
    [2048, 512.5],
  ]) {
    let closed = 0;
    await assert.rejects(
      loadCloudPlateTexture("/bad", controller.signal, {
        limits: CLOUD_PLATE_BALANCED_LIMITS,
        fetchImpl: async () => new Response(new Uint8Array([1])),
        decode: async () => ({ width, height, close: () => closed++ }),
      }),
    );
    assert.equal(closed, 1);
  }
});

test("the moon's plate settles preparation; each shot's sun plate follows and shows only from a cut", async () => {
  const target = uniforms(),
    owned = Object.fromEntries(CLOUD_PLATES.map((key) => [key, ownedTexture()])),
    gates = Object.fromEntries(CLOUD_PLATES.map((key) => [key, deferred()])),
    order = [];
  const urls = Object.fromEntries(CLOUD_PLATES.map((key) => [key, `/${key}.webp`]));
  const owner = createCloudPlate({
    uniforms: target,
    urls,
    load: (url) => {
      const key = url.slice(1, -5);
      order.push(key);
      return gates[key].promise.then(() => owned[key].texture);
    },
  });
  const preparing = owner.prepare();
  await Promise.resolve();
  assert.deepEqual(order, ["moon"], "the moon's plate first, alone");
  gates.moon.resolve();
  assert.equal(await preparing, true);
  assert.equal(owner.status, "ready");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(order, ["moon"], "later shots wait until the real reveal");
  const background = owner.startBackground();
  assert.equal(owner.startBackground(), background, "background work is deduplicated");
  // A sun shot cut before its plate arrives shows the moon's.
  assert.equal(owner.commit("close-up"), true);
  assert.equal(owner.shown, "moon");
  assert.equal(target.uCloudMap.value, owned.moon.texture);
  for (const key of CLOUD_PLATES.slice(1)) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(order.at(-1), key, "one at a time, in order");
    gates[key].resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(owner.loaded, CLOUD_PLATES);
  assert.equal(target.uCloudMap.value, owned.moon.texture, "a loaded plate waits for its cut");
  assert.equal(owner.commit("close-up"), true);
  assert.equal(owner.shown, "close-up");
  assert.equal(target.uCloudMap.value, owned["close-up"].texture);
  assert.equal(owner.commit("close-up"), false);
  assert.equal(owner.commit("unknown"), true, "an unknown plate is the moon's");
  assert.equal(owner.shown, "moon");
  owner.dispose();
  for (const key of CLOUD_PLATES) assert.deepEqual(owned[key].counts, { disposed: 1, closed: 1 });
});

test("a decode completing after cancellation is released without rebinding the sky", async () => {
  const pending = deferred(),
    target = uniforms(),
    owned = ownedTexture();
  let signal;
  const owner = createCloudPlate({
    uniforms: target,
    urls: moonOnly,
    load: (_url, next) => {
      signal = next;
      return pending.promise;
    },
  });
  const preparing = owner.prepare();
  await Promise.resolve();
  owner.dispose();
  assert.equal(signal.aborted, true);
  pending.resolve(owned.texture);
  assert.equal(await preparing, false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(owner.status, "disposed");
  assert.equal(target.uCloudMix.value, 0);
  assert.deepEqual(owned.counts, { disposed: 1, closed: 1 });
});

test("failure and the bounded timeout retain the procedural fallback without retry loops", async () => {
  let expire,
    delay,
    cleared = 0,
    calls = 0;
  const target = uniforms();
  const owner = createCloudPlate({
    uniforms: target,
    urls: moonOnly,
    scheduleTimeout(task, ms) {
      expire = task;
      delay = ms;
      return 7;
    },
    cancelTimeout(ticket) {
      assert.equal(ticket, 7);
      cleared++;
    },
    load: (_url, signal) =>
      new Promise((_resolve, reject) => {
        calls++;
        signal.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
      }),
  });
  const preparing = owner.prepare();
  await Promise.resolve();
  assert.equal(delay, CLOUD_PLATE_LIMITS.timeout);
  expire();
  assert.equal(await preparing, false);
  assert.equal(owner.status, "failed");
  assert.equal(owner.commit(), false);
  assert.equal(await owner.prepare(), false);
  assert.equal(calls, 1);
  assert.equal(cleared, 1);
  assert.equal(target.uCloudMix.value, 0);
  owner.dispose();
  assert.equal(cleared, 1);
});

test("the decoder bounds bytes and pixels, preserves alpha orientation, and closes rejected bitmaps", async () => {
  let decoded = 0,
    closed = 0;
  const controller = new AbortController();
  const decode = async (_blob, options) => {
    decoded++;
    assert.equal(options.premultiplyAlpha, "none");
    assert.equal(options.imageOrientation, "from-image");
    return { width: 1774, height: 887, close: () => closed++ };
  };
  const fetchImpl = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  const texture = await loadCloudPlateTexture("/cloud.webp", controller.signal, {
    fetchImpl,
    decode,
  });
  assert.equal(
    texture.colorSpace,
    NoColorSpace,
    "the plate matches the display-referred artistic sky",
  );
  assert.equal(texture.flipY, false);
  assert.equal(texture.minFilter, LinearMipmapLinearFilter);
  assert.equal(decoded, 1);
  texture.dispose();
  texture.image.close();
  assert.equal(closed, 1);
  for (const fetchBad of [
    async () => new Response(null, { status: 404 }),
    async () =>
      new Response(new Uint8Array([1]), {
        headers: { "content-length": CLOUD_PLATE_LIMITS.bytes + 1 },
      }),
    async () => new Response(new Uint8Array(CLOUD_PLATE_LIMITS.bytes + 1)),
  ]) {
    await assert.rejects(
      loadCloudPlateTexture("/bad", controller.signal, { fetchImpl: fetchBad, decode }),
    );
  }
  assert.equal(decoded, 1, "bad responses are rejected before decoding");
  await assert.rejects(
    loadCloudPlateTexture("/too-large", controller.signal, {
      fetchImpl,
      decode: async () => ({ width: 4097, height: 1024, close: () => closed++ }),
    }),
  );
  assert.equal(closed, 2);
  controller.abort();
  await assert.rejects(
    loadCloudPlateTexture("/cancelled", controller.signal, { fetchImpl, decode }),
  );
  assert.equal(closed, 3, "a late bitmap is closed even when its request ignored abort");
});

test("the opening's plate takes the page's early request once, and stops one for another file", async () => {
  const saved = { site: globalThis.BabelSite, fetch: globalThis.fetch };
  const decode = async () => ({ width: 2, height: 1, close() {} });
  const reply = () => new Response(new Uint8Array([1, 2, 3]));
  const fetched = [];
  let stopped = 0;
  const early = (url) => ({ url, response: Promise.resolve(reply()), abort: () => stopped++ });
  try {
    globalThis.fetch = async (url) => (fetched.push(url), reply());
    globalThis.BabelSite = { scene: { prefetchedSky: early("/moon.webp") } };
    const taken = new AbortController();
    await loadCloudPlateTexture("/moon.webp", taken.signal, { decode });
    assert.deepEqual(fetched, []);
    assert.equal(globalThis.BabelSite.scene.prefetchedSky, null);
    taken.abort();
    assert.equal(stopped, 1, "the owner's timeout and disposal reach the early request");
    await loadCloudPlateTexture("/moon.webp", new AbortController().signal, { decode });
    assert.deepEqual(fetched, ["/moon.webp"], "it is taken once");
    globalThis.BabelSite.scene.prefetchedSky = early("/moon-balanced.webp");
    await loadCloudPlateTexture("/moon.webp", new AbortController().signal, { decode });
    assert.deepEqual(fetched, ["/moon.webp", "/moon.webp"]);
    assert.equal(stopped, 2, "a request for another tier's file is dropped");
    assert.equal(globalThis.BabelSite.scene.prefetchedSky, null);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.site === undefined) delete globalThis.BabelSite;
    else globalThis.BabelSite = saved.site;
  }
});

test("the emitted cloud mask stays bounded and vanishes at the horizon, with no seam to fade", () => {
  const expression = cloudFieldGLSL()
    .match(/cp\.a=([^;]+);/)[1]
    .replaceAll("cp.a", "alpha")
    .replaceAll("vd", "storm")
    .replaceAll("min(", "Math.min(");
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const mask = new Function(
    "alpha",
    "storm",
    "u",
    "horizonFade",
    "uClouds",
    "cloudText",
    "clamp",
    "smoothstep",
    `return ${expression}`,
  );
  assert.doesNotMatch(expression, /u|cu.x/, "the plate wraps all the way round");
  for (const alpha of [-0.2, 0, 0.2, 0.7, 1, 1.2])
    for (const storm of [-1, -0.2, 0, 0.5, 1])
      for (const u of [0, 0.5, 1])
        for (const horizon of [0, 0.5, 1])
          for (const clouds of [0, 0.5, 1])
            for (const text of [0, 0.5, 1]) {
              const value = mask(alpha, storm, u, horizon, clouds, text, clamp, smoothstep);
              assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
              if (horizon === 0 || clouds === 0) assert.equal(value, 0);
            }
});

test("the emitted plate projection is finite at the zenith and across long-running drift", () => {
  const field = cloudFieldGLSL();
  const azimuth = field
    .match(/float ca=([^;]+);/)[1]
    .replace(/dot\(bv?,bv?\)/g, "(x*x+z*z)")
    .replace(/\bbv?\.x/g, "x")
    .replace(/\bbv?\.y/g, "z");
  const source = field.match(/vec2 cu=vec2\(([^;]+)\);/)[1];
  let depth = 0,
    split = -1;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "(") depth++;
    if (source[i] === ")") depth--;
    if (source[i] === "," && depth === 0) {
      split = i;
      break;
    }
  }
  assert.ok(split > 0);
  const expression = [source.slice(0, split), source.slice(split + 1)].map((value) =>
    value.replace(/\bbv?\.x/g, "x").replace(/\bbv?\.y/g, "z"),
  );
  const project = new Function(
    "x",
    "z",
    "hzS",
    "T",
    "fract",
    "atan",
    "asin",
    "clamp",
    `const ca=${azimuth}; return [${expression.join(",")}];`,
  );
  const fract = (x) => x - Math.floor(x),
    clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  // GLSL atan(0, 0) is undefined; JavaScript's defined zero must not hide that case.
  const atan = (y, x) => (x === 0 && y === 0 ? NaN : Math.atan2(y, x));
  for (const [x, z] of [
    [0, 0],
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
    [-1e-6, 0],
    [1e-12, -1e-12],
  ])
    for (const height of [-1e-6, 0, 0.5, 1, 1 + 1e-6])
      for (const time of [0, 1 / 120, 60, 1e6]) {
        const uv = project(x, z, height, time, fract, atan, Math.asin, clamp);
        assert.ok(uv.every(Number.isFinite));
        assert.ok(uv[0] >= 0 && uv[0] < 1);
      }
});

test("the shipped plates have a real alpha channel and stay within their delivery and decode budgets", async () => {
  for (const tier of ["high", "balanced"]) {
    const limits = tier === "balanced" ? CLOUD_PLATE_BALANCED_LIMITS : CLOUD_PLATE_LIMITS;
    let total = 0;
    for (const key of CLOUD_PLATES) {
      const data = await readFile(
        new URL(
          `../images/materials/cel-sky-${key}${tier === "balanced" ? "-balanced" : ""}.webp`,
          import.meta.url,
        ),
      );
      total += data.byteLength;
      assert.ok(data.byteLength <= limits.bytes, key);
      assert.equal(data.toString("ascii", 0, 4), "RIFF");
      assert.equal(data.toString("ascii", 8, 12), "WEBP");
      assert.equal(data.readUInt32LE(4) + 8, data.byteLength);
      let extended;
      for (let offset = 12; offset + 8 <= data.length;) {
        const size = data.readUInt32LE(offset + 4);
        if (data.toString("ascii", offset, offset + 4) === "VP8X")
          extended = data.subarray(offset + 8, offset + 8 + size);
        offset += 8 + size + (size % 2);
      }
      assert.ok(extended && extended[0] & 16, `${key}: RGBA, not a painted black background`);
      const width = extended.readUIntLE(4, 3) + 1,
        height = extended.readUIntLE(7, 3) + 1;
      // Once round the sky: four times as wide as tall.
      assert.equal(width, height * 4, key);
      assert.ok(width * height <= limits.pixels, key);
    }
    // The owner's sky budget of 2026-10-27: about 2 MB for all of them.
    assert.ok(total <= (tier === "balanced" ? 768 * 1024 : 2 * 1024 * 1024), `${total} bytes`);
  }
});

test("the plate is read with seam-free gradients where its u wraps, and plainly on WebGL1", () => {
  const field = cloudFieldGLSL();
  const read = field.match(/#if __VERSION__>=300\n([\s\S]*?)#else\n([\s\S]*?)#endif/);
  assert.ok(read, "the plate read is split by GLSL version");
  assert.match(read[1], /cuW=vec2\(fract\(cu\.x\+\.5\)-\.5,cu\.y\)/);
  assert.match(read[1], /cp=textureGrad\(uCloudMap,cu,gX,gY\);/);
  assert.equal(read[2].trim(), "cp=texture2D(uCloudMap,cu);");
  // The smaller of the two u gradients is the true one: at the wrap the plain u jumps by
  // about 1 across a pixel while the half-turned u stays smooth, and elsewhere they agree.
  const pick = (plain, turned) => (Math.abs(turned) < Math.abs(plain) ? turned : plain);
  const fract = (v) => v - Math.floor(v);
  for (const [a, b] of [
    [0.999, 0.001],
    [0.25, 0.252],
    [0.499, 0.501],
  ]) {
    const plain = b - a;
    const turned = fract(b + 0.5) - 0.5 - (fract(a + 0.5) - 0.5);
    assert.ok(Math.abs(pick(plain, turned) - 0.002) < 1e-9);
  }
});
