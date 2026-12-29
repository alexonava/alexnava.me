// More of a phone's own pixels, where it can draw them. A phone starts at the quality tier's 1.25
// pixels a CSS pixel (quality.js), a 3x screen's two and a half device pixels each, whose edges show as
// stairs. No list of devices: a phone that keeps up earns a step at a cut, after a visit to a shot in
// which its frames held their pace, until one does not hold: then it goes back a step at once and stays
// there for the visitor's session. The opening is always drawn at the first ratio, and a phone the
// governor has stepped down gets no step at all, so nothing here makes a weak phone slower than it was.
//
// One ratio for the whole tour, so a cut between two shots never changes the canvas's size.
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
  // The card's own word, where it gives one: still at work `busy` ms into the frame on most of the
  // frames asked, it has no room for more.
  busy: 13,
  // Frames left out after a cut or a change of size.
  settle: 8,
});
const KEY = "babel-phone-sharpness";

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
  let step = 0,
    ceiling = last,
    proven = 0,
    frames = 0,
    late = 0,
    skip = SHARPNESS.settle,
    asked = 0,
    busy = 0,
    recent = [];
  try {
    const kept = JSON.parse(storage()?.getItem(KEY) ?? "null");
    if (Number.isInteger(kept?.ceiling)) ceiling = Math.max(0, Math.min(last, kept.ceiling));
    if (Number.isInteger(kept?.proven)) proven = Math.max(0, Math.min(ceiling, kept.proven));
  } catch {
    // No storage: the page learns afresh.
  }
  const keep = (most = ceiling) => {
    try {
      storage()?.setItem(KEY, JSON.stringify({ ceiling: most, proven }));
    } catch {
      // As above.
    }
  };
  const fresh = () => {
    frames = late = asked = busy = 0;
    recent = [];
    skip = SHARPNESS.settle;
  };
  const fits = (at) => {
    const page = view();
    return !!page && page.width * page.height * SHARPNESS.ratios[at] ** 2 <= SHARPNESS.pixels;
  };
  // Back a step, for the rest of the visitor's session. False at the first ratio.
  const drop = () => {
    if (step === 0) return false;
    ceiling = step -= 1;
    proven = Math.min(proven, step);
    keep();
    fresh();
    return true;
  };
  return {
    drop,
    get step() {
      return step;
    },
    get ceiling() {
      return ceiling;
    },
    // The ratio to draw at instead of the tier's `cap`.
    ratio(cap) {
      return step > 0 && cap === SHARPNESS.ratios[0] && fits(step) ? SHARPNESS.ratios[step] : cap;
    },
    // A frame, and the display interval before it. True when the canvas must go back a step now.
    frame(ms) {
      if (skip > 0) {
        skip -= 1;
        return false;
      }
      const slow = ms > SHARPNESS.slow;
      frames += 1;
      if (slow) late += 1;
      if (step === 0) return false;
      recent.push(slow);
      if (recent.length > SHARPNESS.window) recent.shift();
      if (recent.filter(Boolean).length < SHARPNESS.long) return false;
      return drop();
    },
    // After every eighth frame is handed to the card: whether it is still at it `busy` ms after the frame
    // began. Asked once, in a task of its own, and never waited for.
    drawn(began) {
      if (step >= ceiling || skip > 0 || frames % 8 !== 0 || !gl?.fenceSync) return;
      const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!mark) return;
      gl.flush();
      schedule(
        () => {
          if (gl.isContextLost()) return;
          asked += 1;
          if (gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED) busy += 1;
          gl.deleteSync(mark);
        },
        Math.max(0, SHARPNESS.busy - (now() - began)),
      );
    },
    // At a cut, `cap` being the ratio the governor gives the shot that comes: under the tier's own there
    // is nothing to raise, in this visit or later. True when the ratio changes with this cut.
    cut(cap) {
      const was = step,
        full = cap === SHARPNESS.ratios[0],
        kept = frames >= SHARPNESS.frames && late <= SHARPNESS.late * frames,
        cardFull = asked >= 6 && 2 * busy > asked;
      if (!view()) step = 0;
      else if (!full) {
        if (ceiling > 0) {
          ceiling = proven = 0;
          keep();
        }
        step = 0;
      } else {
        if (kept && step > proven) {
          proven = step;
          keep();
        }
        if (step < proven && settled() && fits(proven)) step = proven;
        else if (kept && !cardFull && step < ceiling && settled() && fits(step + 1)) {
          step += 1;
          // Until it has held for a visit a page that comes back, closed for want of memory, goes one lower.
          if (step > proven) keep(step - 1);
        }
      }
      fresh();
      return step !== was;
    },
    // A new canvas size: the next frames say nothing.
    hold: fresh,
    // Nor after a hidden page's. One that is left or put away in order was not closed for want of memory:
    // the step on trial may be tried again.
    away(hidden) {
      fresh();
      if (step > proven) keep(hidden ? ceiling : step - 1);
    },
  };
}
