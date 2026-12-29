import { DIRECTED_SHOTS, isUprightPhone } from "../../src/scene/directed-shots.js";

// Upright phones, as they stand in the hand and as an older, shorter one's page.
export const PHONES = Object.freeze([
  [390, 844],
  [390, 664],
  [430, 932],
  [360, 740],
  [375, 667],
  [412, 915],
]);

// The watch as sideways phones and squarish short windows had it, the great cloud behind its words.
export const WATCH_BEFORE = Object.freeze({
  landscape: { move: null, region: [0.56, 1], anchor: [0.5, 0.62] },
  compact: { move: null, region: [0.56, 1], anchor: [0.5, 0.62] },
  squat: { move: null, anchor: [0.35, 0.54] },
});

// A shot as it was before phones had their own view of it (`phone`, and The watch's sideways, squarish
// and low windows'): what every other screen still takes, and what the recordings of the owner's
// selected before cameras are held against.
export function beforePhones(shot) {
  const { phone, square, low, ...before } = shot;
  if (shot.name === "The watch") Object.assign(before, WATCH_BEFORE);
  // Its variants are copies: directed-shots.js keeps what a variant resolved to by the variant itself.
  for (const key of ["portrait", "tablet", "tall", "squat", "landscape", "compact", "letterbox"])
    if (before[key]) before[key] = { ...before[key] };
  return before;
}

// Runs `run` with every directed shot as it was before phones had their own.
export function withoutPhones(run) {
  const kept = Object.entries(DIRECTED_SHOTS).map(([kind, shots]) => [kind, [...shots]]),
    lay = (change) => {
      for (const [kind, shots] of kept)
        shots.forEach((shot, i) => (DIRECTED_SHOTS[kind][i] = change(shot)));
    };
  lay(beforePhones);
  try {
    return run();
  } finally {
    lay((shot) => shot);
  }
}

// The room a shot's subject keeps to, {left, top, width, height}: the safe area, but for Portrait on an
// upright phone, whose tree reaches nearly from side to side of the page (6 px clear of it) and whose
// root stands down to Contact's line (the safe area ends 28 px over it).
export const subjectRoom = (shot, area, width, height) =>
  shot.name === "Portrait" && isUprightPhone(width, height)
    ? { ...area, left: 6, width: width - 12, height: area.height + 28 }
    : area;
