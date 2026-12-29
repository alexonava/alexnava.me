// A phone's tour through the real governor, shot levels and ladder, wired as index.js wires them, with the
// figures an iPhone 16 Pro read out on 2026-12-29: The watch at 9 ms a frame on its card stepped the whole
// tour down, for the page's own work while the ground was built.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createPhoneSharpness } from "../src/scene/phone-sharpness.js";
import { createShotLevels } from "../src/scene/shot-levels.js";

const read = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const PAGE = { width: 402, height: 874 },
  FRAME = 1000 / 60;

// `card(view, ratio)`: ms the card takes for a frame. `page(view, i)`: an interval the page's own work makes.
function visit({ card, page = () => 0, views, landed = 9.5, loops = 1 }) {
  const window = {
    BabelSite: {},
    location: { search: "" },
    innerWidth: PAGE.width,
    innerHeight: PAGE.height,
    navigator: { hardwareConcurrency: 6 },
    performance: { now: () => 0 },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  const box = vm.createContext({
    window,
    document: { createElement: () => ({ getContext: () => null }) },
    navigator: window.navigator,
    console,
    URLSearchParams,
  });
  for (const file of ["shared/quality-tier.js", "scene/quality.js"])
    vm.runInContext(read(file), box);
  const quality = window.BabelSite.scene.createSceneQualityState({
    navigatorInfo: window.navigator,
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    viewport: PAGE,
    touchPrimary: true,
    saveData: false,
  });
  let clock = 0,
    cuts = 0,
    tasks = [],
    view = views[0][0],
    ratio = 0;
  const gl = {
    SIGNALED: 1,
    isContextLost: () => false,
    fenceSync: () => ({ at: clock + card(view, ratio) }),
    flush() {},
    deleteSync() {},
    getSyncParameter: ({ at }) => (clock >= at ? 1 : 0),
  };
  const sharp = createPhoneSharpness({
      view: () => PAGE,
      settled: () => cuts > 1,
      gl,
      now: () => clock,
      schedule: (run, ms) => tasks.push([clock + ms, run]),
      storage: () => null,
    }),
    levels = createShotLevels(quality),
    seen = [];
  let profile = quality.getProfile(),
    queued = null,
    entered = null;
  const due = () => sharp.ratio(quality.resolveDprCap(profile, PAGE));
  ratio = due();
  for (let loop = 0; loop < loops; loop++)
    for (const [key, seconds] of views) {
      const began = clock;
      let owed = 0;
      for (let i = 0; clock - began < 1000 * seconds; i++) {
        view = key;
        const cut = i === 0 && entered !== null;
        owed += Math.max(FRAME, card(key, ratio));
        const frames = Math.max(1, Math.round(owed / (FRAME / 2)) / 2);
        const ms = Math.max(frames * FRAME, page(key, i, loop));
        owed -= frames * FRAME;
        sharp.drawn(clock);
        const end = clock + ms;
        for (;;) {
          tasks.sort((a, b) => a[0] - b[0]);
          if (!tasks.length || tasks[0][0] > end) break;
          const [at, run] = tasks.shift();
          clock = Math.max(clock, at);
          run();
        }
        clock = end;
        const held = quality.governor.getLevel(),
          excused = sharp.excused(cuts === 0 && clock < 1000 * landed),
          stepped = quality.sampleRevealed({
            frameMs: ms,
            nowMs: clock,
            timestamp: clock,
            profile,
            worked: excused,
          }),
          softer = () => {
            quality.governor.setLevel(held, clock);
            quality.holdSampling();
          };
        if (stepped && sharp.drop()) softer();
        else if (stepped) queued = stepped;
        levels.sample(ms, excused);
        if (sharp.frame(ms, excused)) softer();
        if (cut || entered === null) {
          const own = levels.enter(key, { nowMs: clock, profile, room: sharp.room() });
          const next = own ?? (cut ? queued : null);
          queued = null;
          if (cut) {
            cuts++;
            sharp.cut(quality.resolveDprCap(next ?? profile, PAGE), key);
          }
          profile = next ?? profile;
          if (!cut) sharp.opens(key);
          entered = key;
          ratio = due();
          seen.push([key, ratio]);
        } else ratio = due();
      }
    }
  return seen;
}
const VIEWS = [
  ["The watch", 9.5],
  ["The broken coast", 14],
  ["The falls", 14],
  ["Over the fault", 14],
];
// The hand-over and low clocks, then the pixels.
const card = (pixels) => (view, ratio) => 6 + pixels[view] * ratio ** 2;
const IPHONE = card({ "The watch": 3, "The broken coast": 6, "The falls": 6, "Over the fault": 6 });
// Two frames in three late while the ground was built, as the read-out's 20 ms average at 5.2 s.
const building = (view, i, loop) => (loop === 0 && view === "The watch" && i % 3 ? 33.4 : 0);

test("the page's own long frames while the ground is built cost no view its sharpness", () => {
  const seen = visit({ card: IPHONE, page: building, views: VIEWS, loops: 3 });
  for (const [view, ratio] of seen) assert.ok(ratio >= 1.25, `${view} ${ratio}`);
  // The sky costs the card least: it goes past the tier's ratio by its second visit, and on from there.
  const watch = seen.filter(([view]) => view === "The watch").map(([, ratio]) => ratio);
  assert.equal(watch[0], 1.25);
  assert.ok(watch[1] > 1.25 && watch[2] >= watch[1], `${watch}`);
});

test("a card that is slow itself while the ground is built still steps down at the first cut", () => {
  const slow = card({
    "The watch": 14,
    "The broken coast": 14,
    "The falls": 14,
    "Over the fault": 14,
  });
  const seen = visit({ card: slow, views: VIEWS });
  assert.equal(seen[0][1], 1.25);
  assert.ok(seen[1][1] < 1.25, `${seen[1]}`);
});
