import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Texture, NoColorSpace, LinearMipmapLinearFilter } from "three";
import {
  CLOUD_PLATES,
  CLOUD_PLATE_LIMITS,
  CLOUD_PLATE_BALANCED_LIMITS,
  PHONE_PLATE,
  createCloudPlate,
  laterPlates,
  loadCloudPlateTexture,
} from "../src/scene/cloud-plate.js";
import { CLOUD_GLSL, PLATE_WINDOWS, plateWarp } from "../src/scene/clouds.js";

const uniforms = () => ({ uCloudMap: { value: null }, uCloudMix: { value: 0 } });
// The opening's plate alone, for the owner's single-plate lifecycle.
const openingOnly = { watch: "/watch.webp" };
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
    urls: openingOnly,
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
    urls: openingOnly,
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
  assert.deepEqual(calls, ["/balanced/watch"]);
  owner.setEnabled(false);
  owner.setEnabled(true);
  await owner.prepare();
  await owner.startBackground();
  assert.deepEqual(
    calls,
    CLOUD_PLATES.map((key) => `/balanced/${key}`),
  );
  await owner.startBackground();
  assert.equal(calls.length, CLOUD_PLATES.length);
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
      if (key === "watch") return pending.promise; // a decoder that ignores abort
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
  assert.equal(owner.loaded.includes("watch"), false);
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

test("The watch's plate settles preparation; the others follow and show only from a cut", async () => {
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
  assert.deepEqual(order, ["watch"], "the opening's plate first, alone");
  gates.watch.resolve();
  assert.equal(await preparing, true);
  assert.equal(owner.status, "ready");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(order, ["watch"], "later shots wait until the real reveal");
  const background = owner.startBackground();
  assert.equal(owner.startBackground(), background, "background work is deduplicated");
  // A shot cut before its plate arrives, or the shared one, keeps The watch's.
  assert.equal(owner.commit("broken-coast"), true);
  assert.equal(owner.shown, "watch");
  assert.equal(target.uCloudMap.value, owned.watch.texture);
  for (const key of CLOUD_PLATES.slice(1)) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(order.at(-1), key, "one at a time, in order");
    gates[key].resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(owner.loaded, CLOUD_PLATES);
  assert.equal(target.uCloudMap.value, owned.watch.texture, "a loaded plate waits for its cut");
  assert.equal(owner.commit("broken-coast"), true);
  assert.equal(owner.shown, "broken-coast");
  assert.equal(target.uCloudMap.value, owned["broken-coast"].texture);
  assert.equal(owner.commit("broken-coast"), false);
  assert.equal(owner.commit("unknown"), true, "an unknown plate is the shared one");
  assert.equal(owner.shown, "moon");
  owner.dispose();
  for (const key of CLOUD_PLATES) assert.deepEqual(owned[key].counts, { disposed: 1, closed: 1 });
});

test("each plate after the opening's is sent ahead of its cut, while it is still wanted", async () => {
  const sent = [],
    owned = Object.fromEntries(CLOUD_PLATES.map((key) => [key, ownedTexture()])),
    owner = createCloudPlate({
      uniforms: uniforms(),
      urls: Object.fromEntries(CLOUD_PLATES.map((key) => [key, key])),
      load: async (key) => owned[key].texture,
      send(texture, live) {
        sent.push([texture, live]);
        if (sent.length === 1) throw new Error("the card is lost");
      },
    });
  await owner.prepare();
  assert.equal(sent.length, 0, "the opening's goes with its own first frame");
  await owner.startBackground();
  assert.deepEqual(
    new Set(sent.map(([texture]) => texture)),
    new Set(CLOUD_PLATES.slice(1).map((key) => owned[key].texture)),
  );
  assert.ok(sent.every(([, live]) => live()));
  owner.dispose();
  assert.ok(sent.every(([, live]) => !live()));
});

test("a phone opens on its own plate; what it grows into binds once both parts are on the card", async () => {
  const target = { ...uniforms(), uCloudNext: { value: null }, uCloudFlow: { value: null } },
    keys = [...CLOUD_PLATES, PHONE_PLATE, ...laterPlates("watch"), ...laterPlates(PHONE_PLATE)],
    owned = Object.fromEntries(keys.map((key) => [key, ownedTexture()])),
    calls = [],
    sent = [];
  const owner = createCloudPlate({
    uniforms: target,
    urls: Object.fromEntries(keys.map((key) => [key, key])),
    phone: true,
    load: async (key) => {
      calls.push(key);
      return owned[key].texture;
    },
    send: (texture, live, there) => void sent.push(there),
  });
  await owner.prepare();
  assert.deepEqual(calls, [PHONE_PLATE], "the wide plate is never asked for");
  assert.equal(owner.commit(PHONE_PLATE), true);
  await owner.startBackground();
  assert.deepEqual(calls, [PHONE_PLATE, ...laterPlates(PHONE_PLATE), "moon", "broken-coast"]);
  assert.equal(owner.grows, false, "nothing shows before the card has it");
  sent[0]();
  assert.equal(owner.grows, false);
  sent[1]();
  assert.equal(owner.grows, true);
  assert.equal(target.uCloudNext.value, owned[`${PHONE_PLATE}-later`].texture);
  assert.equal(target.uCloudFlow.value, owned[`${PHONE_PLATE}-flow`].texture);
  // On its side the page keeps the phone's sky until the wide plate is here, never the shared one.
  assert.equal(owner.commit("watch"), false);
  assert.equal(owner.shown, PHONE_PLATE);
  const turned = owner.turnTo("watch");
  assert.equal(await owner.turnTo("watch"), false, "asked for once");
  assert.equal(await turned, true);
  assert.equal(owner.commit("watch"), true);
  assert.equal(owner.grows, false, "its own later state is still to come");
  // A shot without a later state lets go of both.
  assert.equal(owner.commit("moon"), true);
  assert.equal(target.uCloudNext.value, null);
  assert.equal(await owner.turnTo("moon"), false, "only The watch's plates answer a turn");
  await new Promise((resolve) => setTimeout(resolve, 0));
  owner.dispose();
  assert.equal(target.uCloudFlow.value, null);
  for (const key of keys) assert.deepEqual(owned[key].counts, { disposed: 1, closed: 1 }, key);
});

test("an opening plate that failed is not asked for again by a later cut", async () => {
  let asked = 0;
  const owner = createCloudPlate({
    uniforms: uniforms(),
    phone: true,
    urls: { high: { [PHONE_PLATE]: "phone", moon: "moon" } },
    load: async (url) => {
      if (url !== "phone") return ownedTexture().texture;
      asked++;
      throw new Error("lost");
    },
  });
  assert.equal(await owner.prepare(), false);
  await owner.startBackground();
  owner.commit(PHONE_PLATE);
  assert.equal(owner.shown, "moon");
  assert.equal(await owner.turnTo(PHONE_PLATE), false);
  assert.equal(asked, 1);
  owner.dispose();
});

test("a decode completing after cancellation is released without rebinding the sky", async () => {
  const pending = deferred(),
    target = uniforms(),
    owned = ownedTexture();
  let signal;
  const owner = createCloudPlate({
    uniforms: target,
    urls: openingOnly,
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
    urls: openingOnly,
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
  const saved = {
    site: globalThis.BabelSite,
    fetch: globalThis.fetch,
    decode: globalThis.createImageBitmap,
  };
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
    globalThis.createImageBitmap = saved.decode;
    if (saved.site === undefined) delete globalThis.BabelSite;
    else globalThis.BabelSite = saved.site;
  }
});

// The emitted projection (CLOUD_GLSL cloudPlate()), run as JavaScript for one plate's window.
function projection(key, turned = 0) {
  const { turn, rise, top } = plateWarp(key),
    vec = ([x, y, z, w]) => ({ x, y, z, w });
  const body = CLOUD_GLSL.match(/vec4 cloudPlate\(vec3 view\)\{\n([^]*?)#if/)[1]
    .replace(/vec2 cu=vec2\(([^;]+)\);/, "return [$1];")
    .replace(/\b(float|vec3) /g, "let ");
  const run = new Function(
    ...["view", "uPlateTurn", "uPlateAz", "uPlateAlt", "uPlateTop"],
    // (The clouds' billows and their nearer ones' lead at rest.)
    ...["cloudRoll", "vec2", "uCloudDrift", "smoothstep"],
    ...["fract", "atan", "asin", "abs", "clamp"],
    body,
  );
  return (view) =>
    run(
      ...[vec(view), turned, vec(turn), vec(rise), vec(top)],
      ...[() => ({ x: 0, y: 0 }), () => {}, 0, () => 0],
      (x) => x - Math.floor(x),
      // GLSL atan(0, 0) is undefined; JavaScript's defined zero must not hide that case.
      (y, x) => (x === 0 && y === 0 ? NaN : Math.atan2(y, x)),
      ...[Math.asin, Math.abs, (x, a, b) => Math.min(b, Math.max(a, x))],
    );
}

test("the emitted plate projection is finite at the zenith and stays on the plate at any turn", () => {
  for (const key of Object.keys(PLATE_WINDOWS))
    for (const turned of [0, 0.017, -3, 3.1, 40]) {
      const project = projection(key, turned);
      for (const [x, z] of [
        [0, 0],
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
        [-1e-6, 0],
        [1e-12, -1e-12],
      ])
        for (const y of [-1, -1e-6, 0, 0.5, 1, 1 + 1e-6]) {
          const uv = project([x, y, z]);
          assert.ok(
            uv.every((v) => v >= -1e-6 && v <= 1 + 1e-6),
            `${key} turned ${turned} at ${x},${y},${z}: ${uv}`,
          );
        }
    }
});

test("each plate's fine window lies where its shot looks, and its sun where the plate drew it", () => {
  for (const key of Object.keys(PLATE_WINDOWS)) {
    const { az, half, share, alt, band, sun } = PLATE_WINDOWS[key];
    const at = (azimuth, altitude, turned) => {
      const a = (azimuth * Math.PI) / 180,
        e = (altitude * Math.PI) / 180;
      return projection(
        key,
        turned,
      )([Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]);
    };
    const near = (value, want) => assert.ok(Math.abs(value - want) < 1e-6, `${key}: ${value}`);
    near(at(az, 10)[0], 0.5);
    near(at(az + half, 10)[0], 0.5 + share / 2);
    near(at(az - half, 10)[0], 0.5 - share / 2);
    // v runs down from the zenith: the horizon at the file's bottom row.
    near(at(az, 0)[1], 1);
    near(at(az, alt[1])[1], 1 - band[0] - band[1]);
    if (sun === undefined) continue;
    // Turned to a star elsewhere, that direction shows the sun's own column.
    const [u] = at(sun, 10);
    assert.ok(u > 0 && u < 1);
    near(at(sun + 7, 10, (7 * Math.PI) / 180)[0], u);
  }
});

test("the shipped plates have a real alpha channel and stay within their delivery and decode budgets", async () => {
  for (const tier of ["high", "balanced"]) {
    const limits = tier === "balanced" ? CLOUD_PLATE_BALANCED_LIMITS : CLOUD_PLATE_LIMITS;
    let total = 0;
    for (const key of CLOUD_PLATES) {
      const data = await readFile(
        new URL(
          `../images/materials/cloud-${key}${tier === "balanced" ? "-balanced" : ""}.webp`,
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
      assert.ok(extended && extended[0] & 16, `${key}: RGBA, the sky behind the clouds clear`);
      const width = extended.readUIntLE(4, 3) + 1,
        height = extended.readUIntLE(7, 3) + 1;
      assert.ok(width * height <= limits.pixels, key);
      assert.ok(width <= (tier === "balanced" ? 2048 : 4096), key);
    }
    // The sky's own budget, all five plates (docs/ASSETS.md).
    assert.ok(total <= (tier === "balanced" ? 256 * 1024 : 640 * 1024), `${total} bytes`);
  }
});

test("the plate is read with seam-free gradients where its u wraps, and plainly on WebGL1", () => {
  const read = CLOUD_GLSL.match(/#if __VERSION__>=300\n([\s\S]*?)#else\n([\s\S]*?)#endif/);
  assert.ok(read, "the plate read is split by GLSL version");
  assert.match(read[1], /w=vec2\(fract\(cu\.x\+\.5\),cu\.y\)/);
  assert.match(read[1], /#define PLATE\(map,at\) textureGrad\(map,at,gX,gY\)/);
  assert.equal(read[2].trim(), "#define PLATE(map,at) texture2D(map,at)");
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
    const turned = fract(b + 0.5) - fract(a + 0.5);
    assert.ok(Math.abs(pick(plain, turned) - 0.002) < 1e-9);
  }
});
