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
});
