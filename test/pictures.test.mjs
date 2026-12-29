// WebKit's pictures, decoded in a worker (pictures.js, picture-worker.js), and its idle moments (steps.js).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPictureDecoder } from "../src/scene/pictures.js";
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
  assert.deepEqual(own.workers[0].sent[0], { id: 1, blob: "a", options });
  pictures.dispose();
  assert.equal(own.workers[0].ended, true);
  assert.equal(own.scene.decodePicture, undefined);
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
    [{ id: 1, bitmap: "bitmap of a" }, ["bitmap of a"]],
    [{ id: 2, bitmap: null }, []],
  ]);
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
