// The film's new content stays behind a switch in the page's address until it is
// approved: ?film=rock shows one part, ?film=rock,tree two, ?film=all every one.
// Without it nothing here loads, and no shader or picture changes.
export function filmPart(name, search = globalThis.location?.search ?? "") {
  const parts = (new URLSearchParams(search).get("film") ?? "").split(",");
  return parts.includes(name) || parts.includes("all");
}

// The film is for strong computers alone: the high tier the page started on, a mouse or a trackpad
// first, and never with data saver on (shared/quality-tier.js, which lets a built-in card through
// to balanced before it looks at data saver). Anything else keeps the page's own.
export function filmFits(rendering, scene = globalThis.BabelSite?.scene) {
  return (
    (rendering?.assetTier ?? rendering?.tier ?? "high") === "high" &&
    !scene?.detectSaveData?.() &&
    !scene?.detectTouchPrimary?.()
  );
}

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
// the film, its script included, is asked for. Returns the way to call it off.
export function afterOpening(start, isOver) {
  let timer = 0;
  const later = (then, ms) => {
      timer = setTimeout(then, ms);
      timer.unref?.();
    },
    look = () => (isOver() ? later(start, FILM_WAIT.settleMs) : later(look, FILM_WAIT.watchMs));
  look();
  return () => clearTimeout(timer);
}
