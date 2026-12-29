// An upright phone's pixels above its tier's ratio (phone-sharpness.js): each view earns its own, on the
// card's word, and gives them back at once.

import assert from "node:assert/strict";
import test from "node:test";
import { SHARPNESS, createPhoneSharpness } from "../src/scene/phone-sharpness.js";

const CAP = SHARPNESS.ratios[0],
  WORK = 16.7;

// A phone whose card takes `cost[view]` ms for a frame at 1.25, and as much more as there are pixels.
function phone({
  cost = {},
  store = new Map(),
  page = { width: 402, height: 874 },
  card = true,
} = {}) {
  const rig = { page, settled: true, store, cost, marks: 0, view: null };
  let clock = 0,
    tasks = [];
  const gl = {
    SIGNALED: 1,
    isContextLost: () => false,
    fenceSync: () => {
      rig.marks++;
      return { at: clock + (rig.cost[rig.view] ?? 3) * (rig.ratio() / CAP) ** 2 };
    },
    flush() {},
    deleteSync() {},
    getSyncParameter: ({ at }) => (clock >= at ? 1 : 0),
  };
  const sharp = createPhoneSharpness({
    view: () => rig.page,
    settled: () => rig.settled,
    gl: card ? gl : null,
    now: () => clock,
    schedule: (run, ms) => tasks.push([clock + ms, run]),
    storage: () => ({
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    }),
  });
  rig.sharp = sharp;
  let cap = CAP;
  rig.ratio = (at = cap) => sharp.ratio(at);
  // The cut into `view`, then a visit of `count` frames, `slow` of them long at its middle. The ratio it
  // began at and the one it ended at.
  rig.visit = (view, { count = 300, slow = 0, worked = false, at = CAP } = {}) => {
    cap = at;
    sharp.cut(cap, view);
    rig.view = view;
    const began = rig.ratio();
    for (let i = 0; i < count; i++) {
      const from = clock;
      sharp.drawn(from);
      const ms = i >= 100 && i < 100 + slow ? 2 * WORK : WORK;
      while (tasks.some(([due]) => due <= from + ms)) {
        tasks.sort((a, b) => a[0] - b[0]);
        const [due, run] = tasks.shift();
        clock = Math.max(clock, due);
        run();
      }
      clock = from + ms;
      sharp.frame(ms, worked);
    }
    return [began, rig.ratio()];
  };
  return rig;
}
const began = (rig, view, options) => rig.visit(view, options)[0];

test("a first round is drawn at the tier's ratio, and each view's next visit at what its card had room for", () => {
  // The views' own costs, as measured: the watch, Portrait, The falls.
  const rig = phone({ cost: { watch: 1.7, portrait: 8, falls: 17.8 } }),
    round = () => ["watch", "portrait", "falls"].map((view) => began(rig, view));
  assert.deepEqual(round(), [1.25, 1.25, 1.25]);
  assert.deepEqual(round(), [2, 1.5, 1.25], "8 ms at 1.25 is 11.5 at 1.5, and 15.7 at 1.75");
  assert.deepEqual(round(), [2, 1.5, 1.25]);
  // What the canvas and its targets take stays in bounds: 40 bytes a pixel.
  assert.ok(402 * 874 * 4 * 40 < 60e6);
});

test("a short visit, one with more than a hold or two, and one with work still landing earn nothing", () => {
  const rig = phone(),
    after = (options) => {
      rig.visit("a", options);
      rig.sharp.cut(CAP, "a");
      return rig.ratio();
    };
  assert.equal(after({ count: SHARPNESS.frames }), 1.25, "its first frames are left out");
  assert.equal(after({ slow: 7 }), 1.25);
  assert.equal(after({ worked: true }), 1.25, "frames of one-time work do not count");
  rig.settled = false;
  assert.equal(after(), 1.25);
  rig.settled = true;
  assert.equal(after({ slow: 2 }), 2, "a hold or two is some other work's");
});

test("frames that run long at a raised ratio take that view back a step at once, and no other", () => {
  const rig = phone();
  for (const view of ["a", "b", "a", "b"]) rig.visit(view);
  // One hold, however long, is no reason.
  rig.sharp.cut(CAP, "a");
  for (let i = 0; i < 40; i++) assert.equal(rig.sharp.frame(i === 20 ? 168 : WORK), false);
  let at = 0;
  rig.sharp.cut(CAP, "a");
  while (!rig.sharp.frame(33.4)) at++;
  assert.equal(at, SHARPNESS.settle + SHARPNESS.long - 1);
  assert.equal(rig.ratio(), 1.75, "the last step, not the first");
  rig.visit("b");
  for (let i = 0; i < 3; i++) assert.equal(began(rig, "a"), 1.75, "never that step again");
  assert.equal(began(rig, "b"), 2);
  // For the session: the next page starts where each view was.
  const next = phone({ store: rig.store });
  assert.deepEqual([began(next, "a"), began(next, "b")], [1.75, 2]);
  assert.equal(began(next, "a"), 1.75);
});

test("a view cannot go up and down for ever, and three that failed end the trying", () => {
  const rig = phone();
  let falls = 0;
  for (let round = 0; round < 12; round++)
    for (const view of ["a", "b", "c", "d", "e"]) {
      rig.sharp.cut(CAP, view);
      rig.view = view;
      // Every raised visit fails, though the card said it had the room.
      const [from, to] = rig.visit(view, { slow: rig.ratio() > CAP ? 30 : 0 });
      if (to < from) falls++;
    }
  assert.ok(falls <= 5 * 3, `${falls}`);
  for (const view of ["a", "b", "c", "d", "e"]) assert.equal(began(rig, view), 1.25);
});

test("a page closed while it tried a step does not try it again", () => {
  const rig = phone();
  rig.visit("a");
  rig.sharp.cut(CAP, "a");
  assert.equal(rig.ratio(), 2);
  const next = phone({ store: rig.store });
  for (let i = 0; i < 3; i++) next.visit("a");
  assert.equal(next.ratio(), 1.75);
  // One left or loaded again in order goes hidden first, and did not run out of memory.
  const left = phone();
  left.visit("a");
  left.sharp.cut(CAP, "a");
  left.sharp.away(true);
  const again = phone({ store: left.store });
  again.visit("a");
  assert.equal(began(again, "a"), 2);
});

test("a view the governor stepped down keeps the governor's ratio and takes nothing from the rest", () => {
  const rig = phone({ cost: { light: 2, heavy: 16 } });
  rig.visit("light");
  assert.deepEqual(rig.visit("heavy", { at: 1 }), [1, 1]);
  assert.equal(began(rig, "light"), 2);
  assert.deepEqual(rig.visit("heavy", { at: 0.85 }), [0.85, 0.85]);
  assert.equal(began(rig, "light"), 2);
  // The governor's step gives a raised ratio up first.
  assert.equal(rig.sharp.drop(), true);
  assert.equal(rig.ratio(), 1.75);
  assert.equal(phone().sharp.drop(), false);
});

test("a phone turned over and a screen too large take none", () => {
  const turned = phone();
  turned.visit("a");
  turned.sharp.cut(CAP, "a");
  assert.equal(turned.ratio(), 2);
  turned.page = null;
  assert.equal(turned.ratio(), 1.25);
  const large = phone({ page: { width: 599, height: 1300 } });
  for (let i = 0; i < 4; i++) large.visit("a");
  assert.ok(large.ratio() ** 2 * 599 * 1300 <= SHARPNESS.pixels);
  assert.equal(large.ratio(), 1.5);
});

test("the card is asked a bounded number of times, and its word tells the governor when to climb", () => {
  const rig = phone({ cost: { light: 3, close: 11, heavy: 30 } });
  assert.equal(rig.sharp.room(), null, "nothing asked yet");
  rig.visit("light");
  assert.ok(rig.marks >= SHARPNESS.askedLeast && rig.marks <= SHARPNESS.askedMost, `${rig.marks}`);
  assert.equal(rig.sharp.room(), true);
  // Drawn at the governor's lowest ratio, what it would take at the full one.
  rig.visit("close", { at: 0.85 });
  assert.equal(rig.sharp.room(), true);
  rig.cost.close = 14;
  rig.visit("close", { at: 0.85 });
  assert.equal(rig.sharp.room(), null, "near the line: one step, and see");
  rig.visit("heavy", { at: 0.85 });
  assert.equal(rig.sharp.room(), false);
  // At the top there is nothing more to learn.
  rig.visit("light");
  rig.marks = 0;
  rig.visit("light");
  assert.equal(rig.marks, 0);
  rig.page = null;
  assert.equal(rig.sharp.room(), null);
});

test("a card that cannot be asked is taken a step at a time", () => {
  const rig = phone({ card: false });
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(() => began(rig, "a")),
    [1.25, 1.5, 1.75, 2, 2],
  );
});

test("without session storage it learns afresh, and never throws", () => {
  const sharp = createPhoneSharpness({
    view: () => ({ width: 390, height: 844 }),
    storage: () => {
      throw new Error("denied");
    },
  });
  sharp.cut(CAP, "a");
  for (let i = 0; i < 300; i++) sharp.frame(WORK);
  assert.equal(sharp.cut(CAP, "a"), true);
  assert.equal(sharp.ratio(CAP), 1.5);
});
