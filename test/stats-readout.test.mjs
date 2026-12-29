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
    "fenceSync",
    "getSyncParameter",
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
    tier: "balanced",
    step: 0,
    sharp: "0 of 3",
    pictures: "in a worker",
    done: null,
  };
  const plain = page.createImageBitmap,
    stats = createStatsReadout({
      renderer: { getContext: () => gl, domElement: canvas, getPixelRatio: () => known.ratio },
      read: () => known,
      done: () => known.done,
      page,
      now: () => clock,
    });
  return {
    gl,
    Card,
    canvas,
    page,
    known,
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

test("each visit has its line, each change of the ratio its reason, and each hold its view and its work", () => {
  const it = rig({ texSubImage2D: 20, generateMipmap: 9, drawElements: 6, getSyncParameter: 0 });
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
  it.known.done = 9.4;
  for (let i = 0; i < 60; i++) it.frame("Portrait");
  // The governor asks there, and is answered at the next cut, a frame after it.
  it.stats.note("frames over 20 ms on average");
  for (let i = 0; i < 60; i++) it.frame("Portrait");
  it.frame("The broken coast");
  it.known.done = Infinity;
  it.known.ratio = 1;
  it.canvas.width = 402;
  it.frame("The broken coast", { rest: 40, kept: true });
  for (let i = 0; i < 70; i++) it.frame("The broken coast");
  const [state, holds] = it.text;
  assert.match(state, /^\d+ fps {2}longest \d+ ms\nThe broken coast {2}\d+ s\n/);
  assert.match(state, /page 402x660 @3 {2}660\ndrawn 402x1092 @1\.00\nsharper 0 of 3\n/);
  assert.match(state, /balanced, governor step 0\ndecoding in a worker\nparallel\+$/);
  const lines = holds.split("\n");
  assert.deepEqual(lines.slice(0, 5), [
    "view        ratio  fr late  typ  p95 card",
    "The watch    1.25  30    0 16.0 16.0    -",
    "Portrait     1.25 121    1 16.0 16.0    9",
    `The broken c 1.00 ${lines[3].slice(18, 21)}    1 16.0 16.0  17+`,
    "Ratio",
  ]);
  assert.match(
    lines[5],
    /^\d\.\d s The broken coast 1\.25>1\.00 frames over 20 ms on average in Portrait 1\.5 s$/,
  );
  assert.deepEqual(lines.slice(6), [
    "Longest holds",
    "51 ms Portrait 0.5 s: frame 35, page 0, wait 16, 1 upload 2.1MP 20ms, 1 mipmap 9ms, 1 first draw 6ms, cut",
    `40 ms The broken coast ${lines[8].match(/[\d.]+ s:/)[0]} frame 0, page 34, wait 6, resize`,
  ]);
  assert.ok(Math.max(...lines.slice(0, 5).map(({ length }) => length)) <= 42, "one line a row");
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

test("it keeps the last visits and changes and the longest holds, however long it runs", () => {
  const it = rig();
  for (let visit = 0; visit < 30; visit++) {
    it.known.ratio = visit % 2 ? 1.25 : 1.5;
    it.stats.note("this view's own");
    for (let i = 0; i < 8; i++) it.frame(`view ${visit}`, { rest: i === 4 ? 28 + 4 * visit : 16 });
  }
  for (let i = 0; i < 70; i++) it.frame("view 29");
  const lines = it.text[1].split("\n");
  assert.equal(lines.length, 1 + 11 + 1 + 6 + 1 + 4);
  assert.match(lines[11], /^view 29 /);
  assert.match(lines[18], /^[\d.]+ s view 29 1\.50>1\.25 this view's own$/);
  assert.match(lines[20], /^144 ms view 29 /);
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
  // A question the page stands still for.
  gl.getSyncParameter = () => ((clock += 110), 1);
  const asked = watchCard(gl, () => clock);
  assert.equal(gl.getSyncParameter({}, 1), 1);
  assert.equal(describeWork(asked.take()), "1 card wait 110ms");
});

test("the iPhone's read-out of 2026-12-29 reads the same, and says what it could not then", () => {
  const it = rig({ getProgramParameter: 266, fenceSync: 300 }),
    program = (id) => ({ id });
  for (let i = 0; i < 20; i++) it.frame("The watch", { rest: 16 });
  // The ground's first draw ahead: the page stood still in a call that had no name then.
  it.stats.frame(true);
  it.stats.drawn("The watch");
  it.gl.useProgram(program(0));
  it.gl.drawElements(4, 3, 5, 0);
  it.gl.fenceSync(1, 0);
  it.pass(6);
  // The first cut: three programs never drawn, one of them never linked.
  it.frame("The broken coast", {
    run() {
      it.gl.linkProgram({});
      for (const id of [1, 2, 3]) {
        const next = program(id);
        it.gl.getProgramParameter(next, 1);
        it.gl.useProgram(next);
        it.gl.drawElements(4, 3, 5, 0);
      }
    },
  });
  for (let i = 0; i < 70; i++) it.frame("The broken coast");
  const lines = it.text[1].split("\n");
  assert.match(
    lines.at(-2),
    /^814 ms The broken coast [\d.]+ s: frame 798, page 0, wait 16, 3 compile wait 798ms, 1 compile, 3 first draw, cut$/,
  );
  assert.match(lines.at(-1), /^306 ms The watch [\d.]+ s: .*1 card wait 300ms, 1 first draw$/);
});

test("a visit with many late frames says what they had in common, and a program's new kind of target counts", () => {
  const it = rig({ texSubImage2D: 10 });
  for (let i = 0; i < 30; i++)
    it.frame("Over the fault", {
      run: i % 2 ? () => it.gl.texSubImage2D(1, 0, 0, 0, 500, 500, 6, 7, {}) : undefined,
    });
  for (let i = 0; i < 60; i++) it.frame("The watch");
  assert.match(
    it.text[1],
    /\n15 late Over the fault: frame 150, page 0, wait 240, 15 upload 3\.8MP 150ms\nLongest holds\n/,
  );
  // The same program into a target with a stencil beside its depth: a phone's driver starts over.
  const gl = {
      useProgram() {},
      drawArrays() {},
      bindFramebuffer() {},
      framebufferRenderbuffer() {},
    },
    card = watchCard(gl, () => 0),
    [plain, woven] = [{}, {}];
  gl.useProgram({});
  for (const [target, depth] of [
    [plain, 0],
    [woven, 0x821a],
  ]) {
    gl.bindFramebuffer(0x8d40, target);
    if (depth) gl.framebufferRenderbuffer(0x8d40, depth, 0x8d41, {});
    gl.drawArrays(4, 0, 3);
    gl.drawArrays(4, 0, 3);
  }
  gl.bindFramebuffer(0x8ca8, plain);
  gl.drawArrays(4, 0, 3);
  assert.equal(describeWork(card.take()), "1 first draw, 1 new target");
});

test("time put away is no hold, and leaving gives back every method", async () => {
  const it = rig();
  it.frame("The watch");
  it.stats.hold();
  it.pass(3000);
  for (let i = 0; i < 80; i++) it.frame("The watch");
  assert.match(it.text[1], /\nRatio: no change\nLongest holds\n none$/);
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
