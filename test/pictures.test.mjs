// WebKit's pictures, decoded in a worker (pictures.js, picture-worker.js), and its idle moments (steps.js).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";
import { createPictureDecoder, sendPicture } from "../src/scene/pictures.js";
import { idle } from "../src/scene/steps.js";

function browser({
  vendor = "Apple Computer, Inc.",
  reply = (id) => ({ id, bitmap: `w${id}` }),
} = {}) {
  const scene = {},
    workers = [];
  class Worker {
    constructor(url) {
      Object.assign(this, { url, sent: [] });
      workers.push(this);
    }
    postMessage(message) {
      this.sent.push(message);
      const data = reply(message.id);
      if (data) queueMicrotask(() => this.onmessage?.({ data }));
    }
    terminate() {
      this.ended = true;
    }
  }
  const page = {
    Worker,
    navigator: { vendor },
    BabelSite: { scene },
    createImageBitmap: async (blob, options) => ({ page: blob, options }),
  };
  return { page, scene, workers };
}

test("on WebKit alone, and only from the reveal, pictures go through the worker", async () => {
  const own = browser(),
    pictures = createPictureDecoder({ page: own.page, url: "/scripts/w.js" });
  assert.equal(own.scene.decodePicture, undefined, "the opening's pictures are the page's");
  pictures.start();
  pictures.start();
  assert.equal(own.workers.length, 1);
  const options = { premultiplyAlpha: "none" };
  assert.deepEqual(
    await Promise.all([own.scene.decodePicture("a", options), own.scene.decodePicture("b")]),
    ["w1", "w2"],
  );
  const { whole, strip, ...asked } = own.workers[0].sent[0];
  assert.deepEqual(asked, { id: 1, blob: "a", options });
  assert.ok(strip < whole);
  assert.equal(own.scene.sendPicture, sendPicture);
  await own.scene.decodePicture.whole("sky", options);
  assert.equal(
    own.workers[0].sent[2].whole,
    Infinity,
    "one with an alpha of its own never in strips",
  );
  pictures.dispose();
  assert.equal(own.workers[0].ended, true);
  assert.equal(own.scene.decodePicture, undefined);
  assert.equal(own.scene.sendPicture, undefined);
  for (const vendor of ["Google Inc.", "", undefined]) {
    const other = browser({ vendor: vendor ?? "" });
    createPictureDecoder({ page: other.page, url: "/scripts/w.js" }).start();
    assert.equal(other.workers.length, 0);
    assert.equal(other.scene.decodePicture, undefined);
  }
});

test("the page decodes what the worker refuses, fails or leaves too long", async () => {
  const refused = browser({ reply: (id) => ({ id, bitmap: null }) });
  createPictureDecoder({ page: refused.page, url: "/w.js" }).start();
  assert.deepEqual(await refused.scene.decodePicture("a", 1), { page: "a", options: 1 });
  assert.notEqual(refused.scene.decodePicture, undefined, "one picture, not the worker");

  const broken = browser({ reply: () => null });
  createPictureDecoder({ page: broken.page, url: "/w.js" }).start();
  const { decodePicture } = broken.scene,
    both = Promise.all([decodePicture("a"), decodePicture("b")]);
  broken.workers[0].onerror();
  assert.deepEqual(
    (await both).map(({ page }) => page),
    ["a", "b"],
  );
  assert.equal((await decodePicture("c")).page, "c");
  assert.equal(broken.scene.decodePicture, undefined);

  const silent = browser({ reply: () => null });
  createPictureDecoder({ page: silent.page, url: "/w.js", waitMs: 5 }).start();
  assert.equal((await silent.scene.decodePicture("a")).page, "a");
  assert.equal(silent.workers[0].ended, true);
});

test("the worker answers each picture, and says so when it cannot", async () => {
  const sent = [],
    scope = { postMessage: (...message) => sent.push(message) };
  new Function(
    "globalThis",
    "createImageBitmap",
    readFileSync(new URL("../src/picture-worker.js", import.meta.url), "utf8"),
  )(scope, async (blob) => {
    if (blob === "bad") throw new Error("no picture");
    return `bitmap of ${blob}`;
  });
  await scope.onmessage({ data: { id: 1, blob: "a" } });
  await scope.onmessage({ data: { id: 2, blob: "bad" } });
  assert.deepEqual(sent, [
    [{ id: 1, bitmap: "bitmap of a", strips: [] }, ["bitmap of a"]],
    [{ id: 2, bitmap: null, strips: [] }, []],
  ]);
});

test("a large picture comes with its rows in strips, and whole where they cannot be cut", async () => {
  const run = async (fails) => {
    const sent = [],
      closed = [],
      scope = { postMessage: (message) => sent.push(message) };
    new Function(
      "globalThis",
      "createImageBitmap",
      readFileSync(new URL("../src/picture-worker.js", import.meta.url), "utf8"),
    )(scope, async (source, ...cut) => {
      if (cut.length === 1) return { width: 100, height: 25 };
      if (cut[1] === 20 && fails) throw new Error("no room");
      return { y: cut[1], width: cut[2], height: cut[3], how: cut[4], close: () => closed.push(1) };
    });
    const options = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
    await scope.onmessage({ data: { id: 1, blob: "a", options, whole: 2000, strip: 1050 } });
    await scope.onmessage({ data: { id: 2, blob: "a", options, whole: 2500, strip: 1050 } });
    return [sent.map(({ bitmap, strips }) => [!!bitmap, strips]), closed.length];
  };
  const [[[, strips], [whole, none]]] = await run(false);
  assert.deepEqual(
    strips.map(({ y, width, height }) => [y, width, height]),
    [
      [0, 100, 10],
      [10, 100, 10],
      [20, 100, 5],
    ],
  );
  assert.deepEqual(strips[0].how, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  assert.deepEqual([whole, none], [true, []], "one no larger than that goes whole");
  assert.deepEqual(await run(true), [
    [
      [true, []],
      [true, []],
    ],
    2,
  ]);
});

// A renderer and a page a strip takes `cost` ms on; `picture()` is one the worker cut in four.
function card(cost = 1) {
  const calls = [],
    known = new Map();
  let clock = 0;
  const gl = {
      TEXTURE_2D: 1,
      RED: "red",
      texStorage2D() {},
      pixelStorei() {},
      isContextLost: () => false,
      texSubImage2D(...args) {
        clock += cost;
        calls.push(["strip", args[3], args[4], args[6].height]);
      },
      generateMipmap: () => calls.push(["sizes"]),
    },
    of = (thing) => known.get(thing) ?? known.set(thing, {}).get(thing),
    renderer = {
      getContext: () => gl,
      properties: { get: of },
      state: { bindTexture() {}, unbindTexture() {} },
      initTexture(texture) {
        calls.push([texture.isFramebufferTexture ? "place" : "whole", texture.generateMipmaps]);
        of(texture).__version = texture.version;
      },
    },
    page = {
      performance: { now: () => clock },
      requestAnimationFrame: (run) => run(calls.push(["frame"])),
      setTimeout: (run, ms) => (ms ? 0 : queueMicrotask(run)),
      clearTimeout() {},
    };
  return { calls, renderer, page, of };
}
async function picture(closed = []) {
  const strips = [10, 10, 10, 5].map((height) => ({ height, close: () => closed.push(height) })),
    { page, scene } = browser({ reply: (id) => ({ id, bitmap: { close() {} }, strips }) }),
    source = { version: 1 };
  createPictureDecoder({ page, url: "/w.js" }).start();
  const image = await scene.decodePicture("a"),
    texture = { image, source, version: 1, format: 1028, generateMipmaps: true };
  Object.defineProperty(texture, "needsUpdate", {
    set: () => (texture.version++, source.version++),
  });
  return texture;
}

test("a picture in strips goes to the card one a frame, more while they are quick, its smaller sizes last", async () => {
  for (const [cost, frames] of [
    [5, [1, 1, 1, 1]],
    [2, [2, 2]],
  ]) {
    const { calls, renderer, page, of } = card(cost),
      closed = [],
      texture = await picture(closed);
    await sendPicture(renderer, texture, () => true, page);
    const rows = [0, 10, 20, 30].map((y) => ["strip", y, "red", y === 30 ? 5 : 10]);
    assert.deepEqual(calls, [
      ["place", false],
      ...frames.flatMap((count) => [["frame"], ...rows.splice(0, count)]),
      ["frame"],
      ["sizes"],
    ]);
    assert.equal(of(texture).__version, texture.version, "Three finds nothing left to send");
    assert.equal(of(texture.source).__version, texture.source.version);
    assert.equal(texture.isFramebufferTexture, undefined);
    assert.equal(texture.generateMipmaps, true);
    assert.deepEqual(closed, [10, 10, 10, 5]);
    // Sent once: a second call finds no strips.
    calls.length = 0;
    await sendPicture(renderer, texture, () => true, page);
    assert.deepEqual(calls, [["whole", true]]);
  }
});

test("a shot that needs the picture first, an owner gone and a flipped one leave no strips", async () => {
  // Drawn while it was filling: Three sent it whole then, and nothing goes over it.
  const drawn = card(5),
    closed = [],
    texture = await picture(closed),
    { requestAnimationFrame } = drawn.page;
  let frames = 0;
  drawn.page.requestAnimationFrame = (run) => {
    if (++frames === 2) drawn.renderer.initTexture(texture);
    return requestAnimationFrame(run);
  };
  await sendPicture(drawn.renderer, texture, () => true, drawn.page);
  assert.deepEqual(drawn.calls, [
    ["place", false],
    ["frame"],
    ["strip", 0, "red", 10],
    ["whole", true],
    ["frame"],
  ]);
  assert.equal(closed.length, 4);

  const gone = card(5),
    left = [];
  await sendPicture(gone.renderer, await picture(left), () => false, gone.page);
  assert.deepEqual(gone.calls, [["place", false], ["frame"]]);
  assert.equal(left.length, 4);

  const flipped = card(5),
    over = [];
  await sendPicture(
    flipped.renderer,
    Object.assign(await picture(over), { flipY: true }),
    () => true,
    flipped.page,
  );
  assert.deepEqual(flipped.calls, [["whole", true]]);
  assert.equal(over.length, 4);

  // Let go before it was sent.
  const unsent = [];
  (await picture(unsent)).image.close();
  assert.equal(unsent.length, 4);
});

test("no picture large enough for strips has an alpha of its own, but the sky's plates, which ask for none", async () => {
  const { WHOLE } = Object.fromEntries(
    [
      ...readFileSync(new URL("../src/scene/pictures.js", import.meta.url), "utf8").matchAll(
        /\b(WHOLE) = ([\d.e]+)/g,
      ),
    ].map(([, name, value]) => [name, Number(value)]),
  );
  assert.match(
    readFileSync(new URL("../src/scene/cloud-plate.js", import.meta.url), "utf8"),
    /decodePicture\?\.whole \?\?/,
  );
  let large = 0;
  for (const folder of ["film", "materials"]) {
    const root = new URL(`../images/${folder}/`, import.meta.url);
    for (const file of readdirSync(root, { recursive: true }).filter((name) =>
      /\.(webp|avif|png|jpe?g)$/.test(name),
    )) {
      const image = sharp(readFileSync(new URL(file.replaceAll("\\", "/"), root))),
        { width, height, hasAlpha } = await image.metadata();
      if (width * height <= WHOLE || /^cloud-/.test(file)) continue;
      large++;
      if (hasAlpha) assert.ok((await image.stats()).isOpaque, `${folder}/${file}`);
    }
  }
  assert.ok(large > 5, `${large}`);
});

test("a browser that tells of no idle moment gets one piece of work a frame", async () => {
  const frames = [],
    host = {
      requestAnimationFrame: (run) => frames.push(run),
      setTimeout: (run, ms) => (ms ? setTimeout(run, ms) : queueMicrotask(run)),
      clearTimeout,
    };
  let done = 0;
  const work = (async () => {
    for (let i = 0; i < 3; i++) {
      await idle(host);
      done++;
    }
  })();
  for (let i = 0; i < 3; i++) {
    await new Promise((next) => setImmediate(next));
    assert.equal(done, i);
    assert.equal(frames.length, 1);
    frames.pop()();
  }
  await work;
  // A hidden tab draws none, and goes on.
  await idle(host);
  assert.equal(frames.length, 1);
});
