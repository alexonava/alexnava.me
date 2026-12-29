// ?stats' read-out for a real device (stats-readout.js).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createStatsReadout, describeWork, watchCard } from "../src/scene/stats-readout.js";

const element = (box = {}) => ({
  style: {},
  attributes: {},
  children: [],
  textContent: "",
  setAttribute(name, value) {
    this.attributes[name] = value;
  },
  appendChild(child) {
    this.children.push(child);
  },
  getBoundingClientRect: () => box,
  remove() {
    this.removed = true;
  },
});

// A card whose every call takes the milliseconds `costs` names.
function rig(costs = {}) {
  let clock = 0;
  class Card {}
  for (const name of [
    "texImage2D",
    "texSubImage2D",
    "texStorage2D",
    "generateMipmap",
    "linkProgram",
    "getProgramParameter",
    "useProgram",
    "drawElements",
    "bufferData",
  ])
    Card.prototype[name] = function (...args) {
      clock += costs[name] ?? 0;
      return [this, name, args.length];
    };
  Card.prototype.getExtension = (id) => (id === "KHR_parallel_shader_compile" ? {} : null);
  const gl = new Card(),
    canvas = { width: 502, height: 1092, clientHeight: 874 },
    timers = [],
    body = element(),
    boxes = [
      { width: 190, height: 170 },
      { width: 230, height: 200 },
    ],
    words = [
      { top: 40, bottom: 80, right: 150 },
      { top: 160, bottom: 180, right: 299 },
    ];
  let made = 0;
  const page = {
    innerWidth: 402,
    innerHeight: 660,
    devicePixelRatio: 3,
    createImageBitmap: async () => ({ width: 1000, height: 1000 }),
    performance: {
      getEntriesByType: () => [
        { name: "https://a/images/film/x.webp", decodedBodySize: 2e6 },
        { name: "https://a/other", decodedBodySize: 9e6 },
      ],
    },
    setTimeout: (run) => timers.push(run),
    clearTimeout() {},
    document: {
      body,
      createElement: () => (made++ === 0 ? element() : element(boxes[made - 2])),
      querySelectorAll: () => words,
      createRange: () => ({
        selectNodeContents(word) {
          this.word = word;
        },
        getClientRects() {
          return [this.word];
        },
      }),
    },
  };
  const known = {
    ratio: 1.25,
    page: 660,
    short: [2.16, 1.78],
    tier: "balanced",
    step: 0,
    sharp: "0 of 3",
    samples: 0,
    tree: "ready",
    pictures: "in a worker",
  };
  const plain = page.createImageBitmap,
    stats = createStatsReadout({
      renderer: { getContext: () => gl, domElement: canvas },
      read: () => known,
      page,
      now: () => clock,
    });
  return {
    gl,
    Card,
    canvas,
    page,
    plain,
    stats,
    body,
    pass: (ms) => (clock += ms),
    // A frame of `view`: its script does `run`, and the next comes after `rest` ms more, the page's
    // thread free for its timers meanwhile or kept.
    frame(view, { run, rest = 16, kept = false } = {}) {
      stats.frame(true);
      run?.();
      stats.drawn(view);
      for (let i = 0; i < rest; i += 4) {
        clock += 4;
        if (!kept) timers.pop()?.();
      }
    },
    get text() {
      return body.children[0].children.map(({ textContent }) => textContent);
    },
  };
}

test("each hold names its view, its second and what the card was asked for in it", () => {
  const it = rig({ texSubImage2D: 20, generateMipmap: 9, drawElements: 6 });
  for (let i = 0; i < 30; i++) it.frame("The watch");
  // The cut into the next view, with an upload, its mips and a program's first draw.
  it.frame("Portrait", {
    run() {
      it.gl.useProgram({ id: 1 });
      it.gl.drawElements(4, 3, 5, 0);
      it.gl.texSubImage2D(1, 0, 0, 0, 2048, 1024, 6, 7, {});
      it.gl.generateMipmap(1);
    },
  });
  for (let i = 0; i < 60; i++) it.frame("Portrait");
  it.canvas.width = 603;
  it.frame("The broken coast", { rest: 40, kept: true });
  for (let i = 0; i < 70; i++) it.frame("The broken coast");
  const [state, holds] = it.text;
  assert.match(state, /^\d+ fps {2}longest \d+ ms\nThe broken coast/);
  assert.match(state, /window 402x660 @3 {2}page 660\ncanvas 874 {2}drawn 603x1092 @1\.25/);
  assert.match(state, /framing phone, short 100%/);
  assert.match(state, /parallel\+ aniso-/);
  assert.match(state, /tree ready, 1 files 2\.0 MB/);
  assert.match(
    holds,
    /^First Portrait: 61 frames, 1 late\n in all 1 upload 2\.1MP 20ms, .*\n51 ms {2}Portrait {2}0\.5 s\n/,
  );
  assert.match(
    holds,
    / frame 35, page 0, wait 16\n 1 upload 2\.1MP 20ms, 1 mipmap 9ms, 1 first draw 6ms, cut\nLongest at/,
  );
  assert.match(
    holds,
    /other times\n40 ms {2}The broken coast.*\n frame 0, page 34, wait 6\n cut, resize$/,
  );
  // Decoration to a screen reader, out of the pointer's way, and clear of the words: beside the name and
  // under the line that runs on past it.
  const panel = it.body.children[0];
  assert.equal(panel.attributes["aria-hidden"], "true");
  assert.deepEqual(
    panel.children.map(({ style }) => [style.pointerEvents, style.top]),
    [
      ["none", "186px"],
      ["none", "360px"],
    ],
  );
});

test("a program is slow to draw once, a link asked for early counts as a wait, and quiet buffers are left out", () => {
  let clock = 0;
  const gl = {
      useProgram() {},
      drawArrays: () => (clock += 5),
      bufferData() {},
      getProgramParameter: () => ((clock += 12), true),
    },
    card = watchCard(gl, () => clock),
    program = {};
  gl.useProgram(program);
  gl.drawArrays(4, 0, 3);
  gl.drawArrays(4, 0, 3);
  gl.bufferData(1, 2, 3);
  assert.equal(gl.getProgramParameter(program, 1), true);
  assert.equal(describeWork(card.take()), "1 compile wait 12ms, 1 first draw 5ms");
  gl.drawArrays(4, 0, 3);
  assert.equal(describeWork(card.take()), "");
});

test("time put away is no hold, and leaving gives back every method", async () => {
  const it = rig();
  it.frame("The watch");
  it.stats.hold();
  it.pass(3000);
  for (let i = 0; i < 80; i++) it.frame("The watch");
  assert.match(it.text[1], /other times\n none/);
  assert.deepEqual(it.gl.texSubImage2D(1, 2, 3), [it.gl, "texSubImage2D", 3]);
  await it.page.createImageBitmap({});
  it.stats.dispose();
  assert.equal(it.page.createImageBitmap, it.plain);
  assert.deepEqual(Object.keys(it.gl), []);
  assert.equal(it.body.children[0].removed, true);
});

test("it asks for nothing, sends nothing and keeps nothing, and the scene loads it for ?stats alone", () => {
  const read = (file) => readFileSync(new URL(`../src/scene/${file}`, import.meta.url), "utf8");
  assert.doesNotMatch(
    read("stats-readout.js"),
    /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|new Image|sessionStorage|localStorage|cookie|import /,
  );
  const index = read("index.js");
  assert.match(index, /if \(statsWanted\)\s+void import\("\.\/stats-readout\.js"\)/);
  assert.doesNotMatch(index, /from "\.\/stats-readout\.js"/);
});
