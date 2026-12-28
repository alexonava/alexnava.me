import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  createPhoneTrial,
  FILM_TREE_PHONE_SHOTS,
  filmFits,
  PHONE_TRIAL,
  PHONE_WIDTH,
  phoneFits,
  phoneLoad,
  uprightPhone,
} from "../src/scene/film-switch.js";
import { isUprightPhone, TABLET_WIDTH } from "../src/scene/directed-shots.js";
import { source } from "./support/code.mjs";

// A phone as the page sees it; each test changes one thing of it.
const phone = { assetTier: "balanced", tier: "balanced" },
  held = (over = {}) => ({
    scene: { detectTouchPrimary: () => true, detectSaveData: () => false, ...over.scene },
    trial: over.trial ?? { open: true },
    page: { innerWidth: 390, innerHeight: 844, navigator: {}, ...over.page },
  });

test("a phone takes its detail, and each thing that rules it out does so by itself", () => {
  assert.equal(PHONE_WIDTH, TABLET_WIDTH, "a phone here is a phone to the shots");
  assert.equal(phoneFits(phone, held()), true, "an iPhone, which reports neither line nor memory");
  assert.equal(phoneFits({ tier: "balanced" }, held()), true, "without an asset tier, the tier");
  const line = (effectiveType) => held({ page: { navigator: { connection: { effectiveType } } } });
  assert.equal(phoneFits(phone, line("4g")), true);
  for (const slow of ["3g", "2g", "slow-2g"]) assert.equal(phoneFits(phone, line(slow)), false);
  assert.equal(phoneFits({ assetTier: "low" }, held()), false, "the still page's tier");
  assert.equal(phoneFits(undefined, held()), false);
  assert.equal(
    phoneFits(phone, held({ scene: { detectSaveData: () => true } })),
    false,
    "data saver",
  );
  assert.equal(
    phoneFits(phone, held({ scene: { detectTouchPrimary: () => false } })),
    false,
    "a narrow window on a computer",
  );
  assert.equal(phoneFits(phone, held({ trial: { open: false } })), false, "the trial is closed");
  assert.equal(
    phoneFits(phone, held({ page: { innerWidth: 768, innerHeight: 1024 } })),
    false,
    "a tablet",
  );
  assert.equal(
    phoneFits(phone, held({ page: { innerWidth: 844, innerHeight: 390 } })),
    true,
    "a phone on its side may be turned: uprightPhone() is asked besides",
  );
  assert.equal(phoneFits(phone, { ...held(), scene: undefined }), false, "nothing known of it");
});

test("no visitor has both the film and the phone's detail", () => {
  for (const tier of ["high", "balanced", "low"])
    for (const touch of [true, false])
      for (const saving of [true, false]) {
        const scene = { detectTouchPrimary: () => touch, detectSaveData: () => saving };
        assert.ok(
          !(filmFits({ tier }, scene) && phoneFits({ tier }, { ...held(), scene })),
          `${tier} ${touch} ${saving}`,
        );
      }
});

test("an upright phone here is the one the shots are framed for", () => {
  for (const [w, h] of [
    [390, 844],
    [390, 664],
    [430, 932],
    [360, 740],
    [375, 667],
    [412, 915],
  ])
    assert.equal(uprightPhone(w, h), true, `${w}x${h}`);
  for (const [w, h] of [
    [844, 390],
    [600, 960],
    [768, 1024],
    [1080, 1920],
    [500, 500],
    [480, 600],
    [1440, 900],
  ])
    assert.equal(uprightPhone(w, h), false, `${w}x${h}`);
  for (let w = 300; w <= 700; w += 20)
    for (let h = 300; h <= 1000; h += 20)
      assert.equal(uprightPhone(w, h), isUprightPhone(w, h), `${w}x${h}`);
  assert.equal(uprightPhone(), false, "no window at all");
});

// A session's storage, and a page that can be hidden, left and come back to.
function visit(kept = new Map()) {
  const page = new EventTarget();
  page.document = new EventTarget();
  page.document.hidden = false;
  return {
    kept,
    page,
    storage: () => ({
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    }),
    hide(hidden) {
      page.document.hidden = hidden;
      page.document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
const marked = ({ kept }) => kept.has(PHONE_TRIAL.key);

test("the trial's mark stands from before the first piece until all has run for a while", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const here = visit(),
    trial = createPhoneTrial(here);
  assert.equal(trial.open, true);
  assert.equal(marked(here), false, "asking leaves nothing behind");
  trial.shown();
  assert.equal(marked(here), false, "nothing of it is on the card: nothing to try");
  trial.watch();
  assert.equal(marked(here), true);
  t.mock.timers.tick(PHONE_TRIAL.ms - 1);
  trial.watch();
  t.mock.timers.tick(PHONE_TRIAL.ms - 1);
  assert.equal(marked(here), true, "each piece starts the time again");
  t.mock.timers.tick(1);
  assert.equal(marked(here), false);
  assert.equal(trial.open, true);
  trial.shown();
  assert.equal(marked(here), true, "its first frame is tried as well");
  t.mock.timers.tick(PHONE_TRIAL.ms);
  assert.equal(marked(here), false);
  assert.equal(createPhoneTrial(here).open, true, "the next page may take it again");
});

test("a page that finds the mark leaves the detail alone for the rest of the visit", () => {
  const here = visit();
  createPhoneTrial(here).watch();
  // The browser closed the page and loaded it again: no event told it so.
  for (let page = 0; page < 3; page++) {
    const trial = createPhoneTrial({ ...visit(here.kept) });
    assert.equal(trial.open, false);
    trial.watch();
    trial.shown();
    assert.equal(marked(here), true, "and the mark stays for the page after it");
  }
  assert.equal(createPhoneTrial(visit()).open, true, "another visit tries again");
});

test("a tab left or hidden in the trial lifts its mark, and coming back starts it again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const here = visit(),
    trial = createPhoneTrial(here);
  trial.watch();
  here.hide(true);
  assert.equal(marked(here), false);
  trial.watch();
  assert.equal(marked(here), false, "nor does a piece set it out of sight");
  t.mock.timers.tick(PHONE_TRIAL.ms * 3);
  here.hide(false);
  assert.equal(marked(here), true, "seen again, it has still to run");
  here.page.dispatchEvent(new Event("pagehide"));
  assert.equal(marked(here), false);
  here.page.dispatchEvent(new Event("pageshow"));
  assert.equal(marked(here), true);
  t.mock.timers.tick(PHONE_TRIAL.ms);
  assert.equal(marked(here), false);
  here.hide(true);
  here.hide(false);
  assert.equal(marked(here), false, "a trial that has ended is over");
});

test("a card that gives up closes the detail for the page, and keeps a mark that stands", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calm = visit(),
    early = createPhoneTrial(calm);
  early.fail();
  assert.equal(early.open, false);
  assert.equal(marked(calm), false, "nothing was on trial");
  const here = visit(),
    trial = createPhoneTrial(here);
  trial.watch();
  trial.fail();
  t.mock.timers.tick(PHONE_TRIAL.ms * 2);
  trial.watch();
  assert.equal(trial.open, false);
  assert.equal(createPhoneTrial(visit(here.kept)).open, false);
});

test("without a storage that keeps its word the detail is not tried", () => {
  const { page } = visit(),
    refuse = () => {
      throw new Error("no storage here");
    };
  for (const storage of [
    refuse,
    () => null,
    () => ({ getItem: () => null, setItem: refuse, removeItem() {} }),
    () => ({ getItem: () => null, setItem() {}, removeItem() {} }),
  ]) {
    const trial = createPhoneTrial({ storage, page });
    assert.equal(trial.open, false);
    trial.watch();
  }
});

test("the coast's stone and water take the sharper files on an upright phone that fits", async (t) => {
  const window = { innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  t.after(() => Object.assign(globalThis, window));
  Object.assign(globalThis, { innerWidth: 390, innerHeight: 844 });
  let fits = true,
    fails = false,
    asked = [],
    watched = 0;
  const load = async (tier, options) => {
      asked.push(tier);
      if (tier === "high" && fails) throw new Error("no file");
      options.onCard?.();
      return tier;
    },
    phoneOf = (over = () => true) =>
      phoneLoad("rock", phone, load, {
        over,
        fits: () => fits,
        trial: { watch: () => void watched++ },
      }),
    take = async (loader, tier = "balanced", options = {}) => {
      asked = [];
      watched = 0;
      return [await loader(tier, options), asked, watched];
    };
  assert.deepEqual(await take(phoneOf()), ["high", ["high"], 2], "watched before and after");
  assert.deepEqual(await take(phoneOf(), "high"), ["high", ["high"], 0], "the film's own");
  let looks = 0;
  const doors = phoneOf(() => {
    assert.deepEqual(asked, [], "nothing is asked for while the paper doors part");
    return ++looks > 3;
  });
  assert.deepEqual(await take(doors), ["high", ["high"], 2]);
  fits = false;
  assert.deepEqual(await take(phoneOf()), ["balanced", ["balanced"], 0]);
  fits = true;
  Object.assign(globalThis, { innerWidth: 844, innerHeight: 390 });
  assert.deepEqual(await take(phoneOf()), ["balanced", ["balanced"], 0], "on its side");
  Object.assign(globalThis, { innerWidth: 390, innerHeight: 844 });
  fails = true;
  const loader = phoneOf();
  assert.deepEqual(await take(loader), ["balanced", ["high", "balanced"], 0]);
  assert.deepEqual(await take(loader), ["balanced", ["balanced"], 0], "and not again");
  // Out of time: the owner's own second try asks for the lighter files at once.
  const slow = phoneOf(),
    signal = AbortSignal.abort();
  await assert.rejects(slow("balanced", { signal }), /no file/);
  assert.deepEqual(await take(slow), ["balanced", ["balanced"], 0]);
});

test("the page watches a phone's card for the visit, and lends the coast its loader", async () => {
  const index = await readFile(new URL("../src/scene/index.js", import.meta.url), "utf8"),
    ocean = await readFile(new URL("../src/scene/ocean.js", import.meta.url), "utf8");
  assert.match(index, /onCard: \(\) => phoneTree && phoneTrial\.watch\(\)/);
  assert.match(index, /addEventListener\("webglcontextlost", giveUp\)/);
  for (const [part, load] of [
    ["rock", "loadCoastRock"],
    ["water", "loadCoastWater"],
  ])
    assert.ok(ocean.includes(`load: lib.filmSwitch?.phoneLoad?.("${part}", rendering, ${load})`));
  assert.equal(ocean.split("lib.filmSwitch?.phoneShown?.()").length - 1, 2);
  assert.deepEqual(FILM_TREE_PHONE_SHOTS, ["Portrait", "Close-up"]);
});

// The bootstrap's own lines for the film's tree, run as they stand: all of them from the trial's
// give-up to the change of tree, and what each frame asks. The set itself is a stand-in.
function treeOwner({ phoneTree = true, upright = () => true } = {}) {
  const index = source("src/scene/index.js"),
    cut = (from, to) => {
      const start = index.indexOf(from),
        end = index.indexOf(to, start);
      assert.ok(start >= 0 && end > start, `${from} ... ${to}`);
      return index.slice(start, end);
    },
    owner = cut("let filmTree = null,", "const architectureAssets = createArchitectureAsset"),
    frame = cut("if (filmTree) {\n          const shot =", "// The shot's light mood."),
    follow = index.match(/if \(filmTree \|\| filmTreeDue\) followFilmTree\(\);/)[0],
    asked = owner.replace('import("./film-tree.js")', 'load("./film-tree.js")'),
    canvas = new EventTarget(),
    log = { loads: [], near: [], shows: [], trial: [], disposed: 0 },
    cinematic = { shot: { name: "Portrait", fill: 0.4, azimuth: 31 } },
    quality = {},
    ends = [];
  assert.notEqual(asked, owner);
  let options = null;
  const lib = {
      ...{
        phoneTree,
        filmFits: () => !phoneTree,
        uprightPhone: () => upright(),
        quality,
        cinematic,
      },
      ...{ FILM_TREE_PHONE_SHOTS, FILM_TREE_SHOTS: ["Portrait"], phoneFits: () => true },
      phoneTrial: { fail: () => log.trial.push("fail"), watch: () => log.trial.push("watch") },
      afterOpening: (then) => (ends.push(then), () => {}),
      renderer: { domElement: canvas },
      rendering: { invalidateShadows() {} },
      plainGround: { plainMirror: { value: null } },
      treeArchitecture: { root: "the page's tree" },
      load: async (file) => {
        log.loads.push(file);
        return {
          FILM_TREE_SETS: { phone: "phone", film: "film" },
          createFilmTree: (given) => {
            options = given;
            return {
              ...{ shots: [], shown: null, mirror: null, giveBack() {} },
              near: (names) => log.near.push(names),
              show: (...given) => log.shows.push(given) > 0,
              dispose: () => log.disposed++,
            };
          },
        };
      },
    },
    each = new Function(
      "lib",
      `const { filmFits, uprightPhone, quality: qualityDebug, cinematic, FILM_TREE_PHONE_SHOTS,
        FILM_TREE_SHOTS, phoneFits, phoneTrial, afterOpening, renderer, rendering, plainGround,
        treeArchitecture, load } = lib,
        filmPart = () => true, openingOver = () => true, runtimeDisposed = false,
        subsystemRegistry = { register() {} }, chooseAnisotropy = () => 1, filmTurn = 0,
        filmExposure = () => 1, TREE_BREEZE = 0, SWAY_VERTEX = "", FILM_TONE = "",
        FILM_TONE_UNIFORM = {}, ARCHITECTURE = { treeHeight: 22 }, environmentRoot = {},
        cameraTour = { nextShot: { name: "Close-up" } }, filmActive = true,
        cinematicApplied = true, walk = null;
      ${asked}
      return () => { ${follow} ${frame} };`,
    )(lib);
  return {
    ...{ canvas, log, cinematic, quality, each },
    openingEnds: () => ends.forEach((end) => end()),
    lost: () => options.onLost(),
    set: () => options?.set,
    settle: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

test("the phone's tree is asked for once the opening is over, and not before", async () => {
  const { each, log, openingEnds, set, settle } = treeOwner();
  for (let i = 0; i < 3; i++) each();
  await settle();
  assert.deepEqual(log.loads, [], "the opening still runs");
  openingEnds();
  for (let i = 0; i < 3; i++) each();
  await settle();
  each();
  assert.deepEqual(log.loads, ["./film-tree.js"], "and asked for once");
  assert.equal(set(), "phone");
  assert.deepEqual(log.near.at(-1), ["Portrait", "Close-up"]);
});

test("the tree is told the side its shot is seen from, and leaves a phone that lies down", async () => {
  let upright = true;
  const { each, log, openingEnds, cinematic, settle } = treeOwner({ upright: () => upright });
  openingEnds();
  each();
  await settle();
  each();
  const tree = { root: "the page's tree" };
  assert.deepEqual(log.shows, [["Portrait", tree, 0.4, 31]]);
  cinematic.shot = { name: "Close-up", fill: 0.2, azimuth: -7 };
  each();
  assert.deepEqual(log.shows.at(-1), ["Close-up", tree, 0.2, -7]);
  upright = false;
  each();
  assert.equal(log.shows.at(-1)[0], null, "on its side the page's own tree stands");
  assert.deepEqual(log.near.at(-1), [], "and nothing more is asked for");
  upright = true;
  each();
  assert.equal(log.shows.at(-1)[0], "Close-up");
});

test("a lost card closes the phone's trial and takes its tree away for good", async () => {
  const { each, log, canvas, openingEnds, lost, quality, settle } = treeOwner();
  openingEnds();
  each();
  await settle();
  each();
  assert.deepEqual(log.trial, []);
  canvas.dispatchEvent(new Event("webglcontextlost"));
  assert.deepEqual(log.trial, ["fail"]);
  lost();
  assert.equal(log.disposed, 1);
  assert.equal(log.shows.at(-1)[0], null);
  assert.deepEqual([quality.filmTree, quality.filmTreeShown], ["failed", null]);
  const { shows, near } = log,
    before = [shows.length, near.length];
  for (let i = 0; i < 3; i++) each();
  await settle();
  assert.deepEqual([shows.length, near.length, log.loads.length], [...before, 1]);
  // Lost before the opening's end is through asking: nothing is fetched at all.
  const early = treeOwner();
  early.openingEnds();
  early.canvas.dispatchEvent(new Event("webglcontextlost"));
  early.each();
  await early.settle();
  assert.deepEqual([early.log.loads, early.log.trial], [[], ["fail"]]);
  // A computer keeps its film tree: that one builds itself again.
  const film = treeOwner({ phoneTree: false });
  film.openingEnds();
  film.each();
  await film.settle();
  film.each();
  film.canvas.dispatchEvent(new Event("webglcontextlost"));
  film.lost();
  assert.deepEqual([film.log.disposed, film.log.trial, film.quality.filmTree], [0, [], "loading"]);
});
