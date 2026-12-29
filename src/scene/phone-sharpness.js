// More of a phone's own pixels, where it can draw them. A phone starts at the quality tier's 1.25
// pixels a CSS pixel (quality.js), a 3x screen's two and a half device pixels each, whose edges show as
// stairs. No list of devices: a shot that kept its pace, and whose frames the card finished early enough
// for the larger size to fit, is drawn sharper on its next visit. One that then fails goes back a step at
// once and stays there. Each shot has its own step, as it has its own level (shot-levels.js): the heaviest
// views cost ten times the lightest, so what one can take says nothing of the next, and a heavy one the
// governor has stepped down takes nothing from the rest. A first visit is always drawn at the tier's ratio
// or below, so nothing here makes a phone's first round slower than it was.
export const SHARPNESS = Object.freeze({
  // Pixels a CSS pixel, and the most the canvas may hold: its own buffers, the two linear targets with
  // their depth and the kept frame take about 40 bytes a pixel (402 x 874: 22 MB at 1.25, 32 at 1.5,
  // 43 at 1.75, 56 at 2).
  ratios: Object.freeze([1.25, 1.5, 1.75, 2]),
  pixels: 1.8e6,
  // A visit holds its pace with at least `frames` sampled and no more than this share of them slow (ms).
  frames: 150,
  slow: 20,
  late: 0.02,
  // A raised ratio fails with `long` slow frames among the last `window`: a hold or two is some other
  // work's, a run of them the card's.
  window: 12,
  long: 4,
  // When the card is asked whether it is done, in ms from the frame's start; the most frames asked in a
  // visit, and the fewest that tell. A larger ratio fits when the time they took, grown with the pixels,
  // stays within `fits`; one that would come over `slow` is not worth trying.
  asks: Object.freeze([4, 6, 8, 9, 10, 11.5, 13, 16]),
  askedMost: 24,
  askedLeast: 6,
  fits: 13,
  // Part of that time is the phone's own, whatever the picture's size: the hand-over, a card at low
  // clocks. At least this share of the quickest view's (an iPhone 16 Pro's sky: 9 ms, of which its
  // pixels are about 3). A step that comes within
  // `tries` once it is taken off is tried by itself, and given back at once if it fails.
  floor: 0.6,
  tries: 14.5,
  // A timer this much late (ms) says when the page was free, not when the card was done.
  tardy: 4,
  // Failed steps in a session, after which no shot tries another.
  fails: 3,
  // Frames left out after a cut or a change of size.
  settle: 8,
});
const KEY = "babel-phone-sharpness-2";

export function createPhoneSharpness({
  // The canvas's size in CSS pixels where it is a phone's held upright, or null.
  view,
  // The ground stands and nothing is linking: a visit then tells of the card.
  settled = () => true,
  gl = null,
  storage = () => globalThis.sessionStorage,
  schedule = (run, ms) => globalThis.setTimeout(run, ms),
  now = () => performance.now(),
} = {}) {
  const last = SHARPNESS.ratios.length - 1;
  // Per shot: its step, and whether one has failed there. `proven` is the highest step any shot has
  // held for a visit; `ceiling` the highest the page may try at all.
  const shots = new Map();
  let shot = { step: 0, failed: false },
    ceiling = last,
    proven = 0,
    fails = 0,
    // The ratio the tier gives the shot on screen (a governor's step lowers it).
    base = SHARPNESS.ratios[0],
    visit = 0,
    frames = 0,
    late = 0,
    seen = 0,
    skip = SHARPNESS.settle,
    asked = 0,
    quickest = Infinity,
    // While the ground is still being built: long frames are the page's then, unless the card says so.
    landing = false,
    took = [],
    recent = [];
  try {
    const kept = JSON.parse(storage()?.getItem(KEY) ?? "null");
    if (Number.isInteger(kept?.ceiling)) ceiling = Math.max(0, Math.min(last, kept.ceiling));
    if (Number.isInteger(kept?.proven)) proven = Math.max(0, Math.min(ceiling, kept.proven));
    if (Number.isInteger(kept?.fails)) fails = Math.max(0, kept.fails);
    for (const [key, step, failed] of Array.isArray(kept?.shots) ? kept.shots : [])
      if (Number.isInteger(step))
        shots.set(key, { step: Math.max(0, Math.min(proven, step)), failed: failed === true });
  } catch {
    // No storage: the page learns afresh.
  }
  // `most` below the ceiling while a step is on trial: a page closed then for want of memory comes back
  // without it.
  const keep = (most = ceiling) => {
    try {
      storage()?.setItem(
        KEY,
        JSON.stringify({
          ceiling: most,
          proven,
          fails,
          shots: [...shots].map(([key, { step, kept = 0, failed }]) => [
            key,
            Math.min(Math.max(step, kept), proven),
            failed,
          ]),
        }),
      );
    } catch {
      // As above.
    }
  };
  const fresh = () => {
    frames = late = asked = seen = 0;
    took = [];
    recent = [];
    skip = SHARPNESS.settle;
    visit++;
  };
  const fits = (at) => {
    const page = view();
    return !!page && page.width * page.height * SHARPNESS.ratios[at] ** 2 <= SHARPNESS.pixels;
  };
  // The step drawn now: none under the tier's own ratio, on a phone turned over or a screen too large.
  const drawn = () =>
    base === SHARPNESS.ratios[0] && shot.step > 0 && fits(shot.step) ? shot.step : 0;
  // When the card had done all but the slowest quarter of this visit's frames, in ms from their start;
  // null with too few asked.
  const done = () =>
    took.length < SHARPNESS.askedLeast
      ? null
      : took.sort((a, b) => a - b)[Math.ceil(0.75 * took.length) - 1];
  // That time at `ratio`, were it all the pixels'.
  const at = (ratio, floor = 0) => {
    const ms = done();
    return ms === null
      ? null
      : floor + (ms - floor) * (ratio / (drawn() ? SHARPNESS.ratios[drawn()] : base)) ** 2;
  };
  // Back a step, for the rest of the visitor's session. False at the first ratio.
  const drop = () => {
    const from = drawn();
    if (from === 0) return false;
    shot.step = from - 1;
    shot.failed = true;
    fails++;
    keep();
    fresh();
    return true;
  };
  // Leaving a shot: the step its next visit is drawn at.
  function leave() {
    if (!view()) return;
    quickest = Math.min(quickest, done() ?? Infinity);
    if (base !== SHARPNESS.ratios[0]) return;
    // The first view, up while the ground was built, has the card's word alone.
    const kept = frames >= SHARPNESS.frames && late <= SHARPNESS.late * frames;
    if (!kept && (!landing || done() === null)) return;
    const from = drawn();
    if (kept && from > proven) {
      proven = from;
      keep();
    }
    if (shot.failed || fails >= SHARPNESS.fails || !(landing || settled())) return;
    let to = from;
    while (to < ceiling && fits(to + 1)) {
      const ms = at(SHARPNESS.ratios[to + 1]);
      // A card that says nothing (WebGL1) is taken a step at a time.
      if (ms === null ? gl?.fenceSync || to > from : ms > SHARPNESS.fits) {
        const less = ms !== null && at(SHARPNESS.ratios[to + 1], SHARPNESS.floor * quickest);
        if (to === from && less && less <= SHARPNESS.tries) to++;
        break;
      }
      to++;
    }
    if (to > from) shot.step = to;
  }
  return {
    drop,
    // For ?stats.
    get done() {
      return done();
    },
    get step() {
      return drawn();
    },
    get ceiling() {
      return shot.failed || fails >= SHARPNESS.fails ? shot.step : ceiling;
    },
    // The ratio to draw at instead of the tier's `cap`.
    ratio(cap) {
      base = cap;
      return drawn() ? SHARPNESS.ratios[drawn()] : cap;
    },
    // Whether this visit's shot would hold at `ratio`: true, false, or null where the card has not told.
    // For the governor's steps back up (shot-levels.js).
    room(ratio = SHARPNESS.ratios[0]) {
      const ms = view() ? at(ratio) : null;
      return ms === null || (ms > SHARPNESS.fits && ms <= SHARPNESS.slow)
        ? null
        : ms <= SHARPNESS.fits;
    },
    // Whether long frames now tell of the page's own work and not of the card: while the ground is being
    // built (`building`), as long as the card has not said it is slow itself. Asked once a frame.
    excused(building) {
      landing ||= building;
      if (!building) return false;
      const ms = done();
      return ms === null ? !!gl?.fenceSync && asked < SHARPNESS.askedMost : ms <= SHARPNESS.fits;
    },
    // A frame, and the display interval before it; `worked`, that one-time work was done in it, which says
    // nothing of the card's pace. True when the canvas must go back a step now.
    frame(ms, worked = false) {
      if (skip > 0) {
        skip -= 1;
        return false;
      }
      if (worked) return false;
      const slow = ms > SHARPNESS.slow;
      frames += 1;
      if (slow) late += 1;
      if (drawn() === 0) return false;
      recent.push(slow);
      if (recent.length > SHARPNESS.window) recent.shift();
      if (recent.filter(Boolean).length < SHARPNESS.long) return false;
      return drop();
    },
    // After every eighth frame is handed to the card: when it is done with it, asked at the times above,
    // each in a task of its own, and never waited for.
    drawn(began) {
      // (Every screen, while the ground is built: see excused().)
      const more =
        landing || (view() && (base < SHARPNESS.ratios[0] || (!shot.failed && drawn() < ceiling)));
      if (!more || skip > 0 || ++seen % 8 !== 0 || !gl?.fenceSync) return;
      if (asked >= SHARPNESS.askedMost) return;
      const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!mark) return;
      gl.flush();
      asked += 1;
      const of = visit;
      const ask = (i) =>
        schedule(
          () => {
            if (gl.isContextLost()) return;
            const past = gl.getSyncParameter(mark, gl.SYNC_STATUS) === gl.SIGNALED;
            if (!past && of === visit && i + 1 < SHARPNESS.asks.length) return ask(i + 1);
            gl.deleteSync(mark);
            const ms = now() - began;
            if (of === visit && !(past && ms > SHARPNESS.asks[i] + SHARPNESS.tardy))
              took.push(past ? Math.max(SHARPNESS.asks[i], ms) : Infinity);
          },
          Math.max(0, SHARPNESS.asks[i] - (now() - began)),
        );
      ask(0);
    },
    // The shot on screen at the reveal, drawn at the tier's ratio whatever an earlier page learned of it:
    // its canvas stands already. Its next visit takes that up.
    opens(key) {
      const { step = 0, failed = false } = shots.get(key) ?? {};
      shot = { step: 0, kept: step, failed };
      shots.set(key, shot);
    },
    // At a cut to shot `key`, `cap` being the ratio the governor gives it. True when the ratio changes
    // with this cut.
    cut(cap, key) {
      const was = this.ratio(base);
      leave();
      landing = false;
      shot.step = Math.max(shot.step, shot.kept ?? 0);
      shot.kept = 0;
      if (!shots.has(key)) shots.set(key, { step: 0, failed: false });
      shot = shots.get(key);
      shot.step = Math.min(shot.step, ceiling);
      fresh();
      const ratio = this.ratio(cap);
      if (drawn() > proven) keep(drawn() - 1);
      return ratio !== was;
    },
    // A new canvas size: the next frames say nothing.
    hold: fresh,
    // Nor after a hidden page's. One that is left or put away in order was not closed for want of memory:
    // the step on trial may be tried again.
    away(hidden) {
      fresh();
      if (drawn() > proven) keep(hidden ? ceiling : drawn() - 1);
    },
  };
}
