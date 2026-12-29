// An upright phone's pixels above its tier's ratio (phone-sharpness.js): earned at cuts, given back at once.

import assert from "node:assert/strict";
import test from "node:test";
import { SHARPNESS, createPhoneSharpness } from "../src/scene/phone-sharpness.js";

const CAP = SHARPNESS.ratios[0];
function phone({ store = new Map(), page = { width: 402, height: 874 }, ...options } = {}) {
  const rig = { page, settled: true, store };
  rig.sharp = createPhoneSharpness({
    view: () => rig.page,
    settled: () => rig.settled,
    storage: () => ({
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    }),
    ...options,
  });
  // A visit of `count` frames, `slow` of them long at its middle, and then the cut out of it.
  rig.visit = ({ count = 300, slow = 0, cap = CAP } = {}) => {
    let dropped = 0;
    for (let i = 0; i < count; i++)
      if (rig.sharp.frame(i >= 100 && i < 100 + slow ? 33.4 : 16.7)) dropped++;
    rig.sharp.cut(cap);
    return dropped;
  };
  rig.ratio = (cap = CAP) => rig.sharp.ratio(cap);
  return rig;
}

test("a phone that keeps up earns a step at each cut, up to twice the CSS pixels", () => {
  const rig = phone(),
    seen = [rig.ratio()];
  for (let i = 0; i < 5; i++) {
    rig.visit();
    seen.push(rig.ratio());
  }
  assert.deepEqual(seen, [1.25, 1.5, 1.75, 2, 2, 2]);
  // What the canvas and its targets take stays in bounds: 40 bytes a pixel.
  assert.ok(402 * 874 * 4 * 40 < 60e6);
});

test("a short visit, one with more than a hold or two, and one with work still landing earn nothing", () => {
  const rig = phone();
  rig.visit({ count: SHARPNESS.frames });
  assert.equal(rig.ratio(), 1.25, "its first frames are left out, so it is too short");
  rig.visit({ slow: 7 });
  assert.equal(rig.ratio(), 1.25);
  rig.settled = false;
  rig.visit();
  assert.equal(rig.ratio(), 1.25);
  rig.settled = true;
  rig.visit({ slow: 2 });
  assert.equal(rig.ratio(), 1.5, "a hold or two is some other work's");
});

test("frames that run long at a raised ratio take it back at once, for good and for the session", () => {
  const rig = phone();
  rig.visit();
  rig.visit();
  assert.equal(rig.ratio(), 1.75);
  let at = 0;
  while (!rig.sharp.frame(33.4)) at++;
  assert.equal(at, SHARPNESS.settle + SHARPNESS.long - 1);
  assert.equal(rig.ratio(), 1.5);
  for (let i = 0; i < 3; i++) rig.visit();
  assert.equal(rig.ratio(), 1.5, "it does not try that step again");
  // The next page of the visit starts at the first ratio and goes straight to what held.
  const next = phone({ store: rig.store });
  assert.equal(next.ratio(), 1.25);
  next.settled = false;
  next.visit();
  assert.equal(next.ratio(), 1.25);
  next.settled = true;
  next.visit({ count: 10 });
  assert.equal(next.ratio(), 1.5);
  next.visit();
  assert.equal(next.ratio(), 1.5);
});

test("a page closed while it tried a step does not try it again", () => {
  const rig = phone();
  rig.visit();
  assert.equal(rig.ratio(), 1.5);
  const next = phone({ store: rig.store });
  for (let i = 0; i < 3; i++) next.visit();
  assert.equal(next.ratio(), 1.25);
  // One left or loaded again in order goes hidden first, and did not run out of memory.
  const left = phone();
  left.visit();
  left.sharp.away(true);
  const again = phone({ store: left.store });
  again.visit();
  assert.equal(again.ratio(), 1.5);
  // Put away and back, it is on trial as before.
  again.sharp.away(true);
  again.sharp.away(false);
  const closed = phone({ store: again.store });
  for (let i = 0; i < 3; i++) closed.visit();
  assert.equal(closed.ratio(), 1.25);
});

test("the governor's own steps, a phone turned over and a screen too large take none", () => {
  const lower = phone();
  lower.visit();
  assert.equal(lower.ratio(1.0625), 1.0625, "a shot below the tier's ratio keeps its own");
  lower.visit({ cap: 1.0625 });
  for (let i = 0; i < 3; i++) lower.visit();
  assert.equal(lower.ratio(), 1.25);
  const turned = phone();
  turned.visit();
  turned.page = null;
  assert.equal(turned.ratio(), 1.25);
  const large = phone({ page: { width: 599, height: 1300 } });
  for (let i = 0; i < 4; i++) large.visit();
  assert.ok(large.ratio() ** 2 * 599 * 1300 <= SHARPNESS.pixels);
  assert.equal(large.ratio(), 1.5);
  // The governor's step gives a raised ratio up first.
  const steady = phone();
  assert.equal(steady.sharp.drop(), false);
  steady.visit();
  assert.equal(steady.sharp.drop(), true);
  assert.equal(steady.ratio(), 1.25);
});

test("a card still at work late in its frames gets no more, and is asked only while there is a step to take", () => {
  let done = false,
    marks = 0;
  const gl = {
      SIGNALED: 1,
      isContextLost: () => false,
      fenceSync: () => ++marks,
      flush() {},
      deleteSync() {},
      getSyncParameter: () => (done ? 1 : 0),
    },
    rig = phone({ gl, schedule: (run) => run(), now: () => 5 }),
    visit = () => {
      for (let i = 0; i < 300; i++) {
        rig.sharp.frame(16.7);
        rig.sharp.drawn(0);
      }
      rig.sharp.cut(CAP);
    };
  visit();
  assert.ok(marks > 20 && marks < 40, `${marks}`);
  assert.equal(rig.ratio(), 1.25);
  done = true;
  for (let i = 0; i < 3; i++) visit();
  assert.equal(rig.ratio(), 2);
  marks = 0;
  visit();
  assert.equal(marks, 0);
});

test("without session storage it learns afresh, and never throws", () => {
  const sharp = createPhoneSharpness({
    view: () => ({ width: 390, height: 844 }),
    storage: () => {
      throw new Error("denied");
    },
  });
  for (let i = 0; i < 300; i++) sharp.frame(16.7);
  assert.equal(sharp.cut(CAP), true);
  assert.equal(sharp.ratio(CAP), 1.5);
});
