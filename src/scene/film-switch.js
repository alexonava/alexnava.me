// The film's full detail (its sea stacks, its water and its tree) is the site's look wherever
// filmFits() lets it load. The page's address can ask for less, to compare: ?film=rock shows one
// part, ?film=rock,tree two, ?film=none none of them; ?film=all is every one, as without it.
// Where no part loads the picture is the page's own whole scene: of its shaders only the final
// grain pass knows of the film, by one uniform that stays 0 (film-light.js TEXT_NEAR).
// This module is the scene entry's: the terrain's chunk and the film's own borrow it
// (`lib.filmSwitch`), so every part goes by one rule and waits in one line.
export function filmPart(name, search = globalThis.location?.search ?? "") {
  const named = new URLSearchParams(search).get("film");
  if (named === null) return true;
  const parts = named.split(",");
  return parts.includes(name) || parts.includes("all");
}

// A line the browser itself reckons as slow as 3G or slower. Only some browsers say
// (Chrome and its kin): elsewhere no line counts as slow.
const slowLine = (connection = globalThis.navigator?.connection) =>
  ["slow-2g", "2g", "3g"].includes(connection?.effectiveType);

// The film is for strong computers alone: the high tier the page started on, a mouse or a trackpad
// first, and never with data saver on (shared/quality-tier.js, which lets a built-in card through
// to balanced before it looks at data saver) or over a slow line, which its 15 MB would fill for
// minutes. Anything else keeps the page's own.
export function filmFits(rendering, scene = globalThis.BabelSite?.scene) {
  return (
    (rendering?.assetTier ?? rendering?.tier ?? "high") === "high" &&
    !scene?.detectSaveData?.() &&
    !scene?.detectTouchPrimary?.() &&
    !slowLine()
  );
}

// Under this the page is a phone's (directed-shots.js TABLET_WIDTH; this module imports nothing).
export const PHONE_WIDTH = 600;
// A phone held upright, by the shots' own rule (directed-shots.js isUprightPhone()): no squarish window.
export const uprightPhone = (width = globalThis.innerWidth, height = globalThis.innerHeight) =>
  width < PHONE_WIDTH && 5 * height >= 7 * width;

// The phone's own detail (the film tree baked for its two upright tree shots, and the coast's
// stone and water at the strong computers' size) is for a phone on the page's live path, held
// either way, never with data saver on or over a line it reports as slow. iPhones report
// neither their line nor their memory: they take it as well, behind the trial below.
export function phoneFits(
  rendering,
  { scene = globalThis.BabelSite?.scene, trial = phoneTrial, page = globalThis } = {},
) {
  return (
    (rendering?.assetTier ?? rendering?.tier ?? "low") !== "low" &&
    Math.min(page.innerWidth, page.innerHeight) < PHONE_WIDTH &&
    scene?.detectTouchPrimary?.() === true &&
    !scene.detectSaveData?.() &&
    !slowLine(page.navigator?.connection) &&
    trial.open
  );
}

// A phone too short of memory for the detail does not say so: its browser closes the page and
// loads it again. So a mark stands in session storage from just before a piece goes to the card
// until all of it has run for a while. A page that finds the mark was closed under the detail, and
// leaves it alone for the rest of the visit. Leaving the page or the tab lifts the mark, since a
// phone may drop a page nobody looks at for its own reasons.
export const PHONE_TRIAL = Object.freeze({ key: "babel-phone-detail", ms: 8000 });
export function createPhoneTrial({
  storage = () => globalThis.sessionStorage,
  page = globalThis,
  ms = PHONE_TRIAL.ms,
} = {}) {
  let store = null,
    open = null,
    used = false,
    running = false,
    timer = 0;
  // The mark is looked for once, before this page could set one. Storage that keeps nothing could
  // warn of nothing: without it the detail is not tried.
  function look() {
    open = false;
    try {
      store = storage();
      if (store.getItem(PHONE_TRIAL.key) !== null) return;
      store.setItem(PHONE_TRIAL.key, "1");
      open = store.getItem(PHONE_TRIAL.key) === "1";
      store.removeItem(PHONE_TRIAL.key);
    } catch {
      open = false;
    }
  }
  function mark(on) {
    clearTimeout(timer);
    try {
      if (on) store.setItem(PHONE_TRIAL.key, "1");
      else store.removeItem(PHONE_TRIAL.key);
    } catch {
      open = false;
    }
    if (!on) return;
    timer = setTimeout(() => {
      running = false;
      mark(false);
    }, ms);
    timer.unref?.();
  }
  const leave = () => running && mark(false),
    turn = () => running && mark(page.document?.hidden !== true);
  return {
    get open() {
      if (open === null) look();
      return open;
    },
    // Before each piece that goes to the card: the trial starts, or starts again.
    watch() {
      if (!this.open) return;
      if (!used) {
        page.document?.addEventListener?.("visibilitychange", turn);
        page.addEventListener?.("pagehide", leave);
        page.addEventListener?.("pageshow", turn);
      }
      used = running = true;
      turn();
    },
    // As a piece is first drawn, if this visit put any on the card.
    shown() {
      if (used) this.watch();
    },
    // The card gave up. No more of the detail in this page; a mark that stands stays.
    fail() {
      if (open === null) look();
      open = running = false;
      clearTimeout(timer);
    },
  };
}
export const phoneTrial = createPhoneTrial();

// The loader of the coast's stone or water (`load(tier, options)`), as a phone uses it: the high
// tier's files where the phone's detail fits and it is held upright as they are asked for, and
// its own tier's if those fail. They are larger, so they leave the paper doors their time.
export function phoneLoad(
  part,
  rendering,
  load,
  {
    fits = phoneFits,
    trial = phoneTrial,
    over = () => openingOver(rendering?.renderer?.domElement?.parentNode),
  } = {},
) {
  let failed = false;
  return async (tier, options = {}) => {
    if (failed || tier === "high" || !filmPart(part) || !uprightPhone() || !fits(rendering))
      return load(tier, options);
    const onCard = () => trial.watch();
    for (let looks = 0; looks < 40 && !over() && !options.signal?.aborted; looks++)
      await new Promise((next) => setTimeout(next, 100));
    try {
      const loaded = await load("high", { ...options, onCard });
      onCard();
      return loaded;
    } catch (error) {
      // On a line too slow for them the owner's next try takes the lighter files.
      failed = true;
      if (options.signal?.aborted) throw error;
      return load(tier, options);
    }
  };
}

// A tab in the background asks for nothing of the film: it may never be looked at again.
const unseen = () => globalThis.document?.hidden === true;

// How long after the opening the film's first request leaves, and how often its end is looked for.
export const FILM_WAIT = Object.freeze({ settleMs: 1500, watchMs: 500 });

// The opening is over once the scene is revealed (its canvas's host is ready) and the paper
// doors have parted and left the page (ui/scene-doors.js), or never stood on it.
export function openingOver(host, doors = globalThis.BabelSite?.sceneDoors) {
  return (
    Boolean(host?.classList?.contains("is-ready")) &&
    ["gone", "absent"].includes(doors?.state ?? "absent")
  );
}

// Calls `start` once the opening is over and its own work has settled: until then no part of
// the film, its script included, is asked for, nor while the tab is in the background. Returns the
// way to call it off.
export function afterOpening(start, isOver) {
  let timer = 0;
  const later = (then, ms) => {
      timer = setTimeout(then, ms);
      timer.unref?.();
    },
    look = () =>
      isOver() && !unseen()
        ? later(() => (unseen() ? look() : start()), FILM_WAIT.settleMs)
        : later(look, FILM_WAIT.watchMs);
  look();
  return () => clearTimeout(timer);
}

// The shots the film's tree has a picture for (film-tree.js), in the order its mesh file keeps
// them. The tree is asked for as the first of them comes near, never before.
export const FILM_TREE_SHOTS = Object.freeze([
  "Portrait",
  "Lantern study",
  "Close-up",
  "Root and lantern",
]);

// The two a phone's own set is baked for, at the phone's own cameras.
export const FILM_TREE_PHONE_SHOTS = Object.freeze(["Portrait", "Close-up"]);

// One piece of the film at a time: its files, its maps on the card and its programs are done, or
// have failed, before the next piece starts. A piece the next shot needs (`first`) goes ahead of
// those that wait, and starts at once; the others leave it a moment to ask. None starts while the
// tab is in the background; a piece that has begun is never broken off.
export function createFilmTurns(restMs = FILM_WAIT.watchMs) {
  const waiting = [];
  let busy = false,
    timer = 0;
  async function start() {
    if (unseen()) return wait(restMs);
    const at = waiting.findIndex(({ first }) => first),
      [piece] = waiting.splice(Math.max(at, 0), 1);
    busy = true;
    try {
      piece.resolve(await piece.job());
    } catch (error) {
      piece.reject(error);
    }
    busy = false;
    arrange();
  }
  function arrange() {
    if (!busy && waiting.length) wait(waiting.some(({ first }) => first) ? 0 : restMs);
  }
  function wait(ms) {
    clearTimeout(timer);
    timer = setTimeout(start, ms);
    timer.unref?.();
  }
  return (job, first = false) =>
    new Promise((resolve, reject) => {
      waiting.push({ job, first, resolve, reject });
      arrange();
    });
}
export const filmTurn = createFilmTurns();

// What the terrain's chunk borrows for the stacks (ocean.js).
export const filmSwitch = Object.freeze({
  filmPart,
  filmFits,
  afterOpening,
  openingOver,
  filmTurn,
  phoneLoad,
  phoneShown: () => phoneTrial.shown(),
  // (The trial is a phone's alone.)
  phoneCard: () => uprightPhone() && phoneTrial.watch(),
});
