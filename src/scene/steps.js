// The lazy chunks build in steps (generators) that the scene spreads over idle slices
// (preparation-tasks.js); this takes a whole build at once.
export function drain(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

// The same a slice of 4 ms an idle moment. `live` false leaves the rest to whoever still needs it
// (drain()).
export async function unhurried(steps, live) {
  for (;;) {
    await idle();
    if (!live()) return;
    const until = performance.now() + 4;
    do if (steps.next().done) return;
    while (performance.now() < until);
  }
}

// Pictures that wait for a cut go to the card beforehand, one an idle moment, so the cut that
// first shows them does not take them all in one frame, a large one in strips where it came in them
// (pictures.js sendPicture()). `live` false ends it.
export async function stage(renderer, maps, live) {
  if (typeof renderer?.initTexture !== "function") return;
  for (const map of maps) {
    if (map.isRenderTargetTexture) continue;
    await idle();
    if (!live()) return;
    const send = globalThis.BabelSite?.scene?.sendPicture;
    if (send) await send(renderer, map, live);
    else renderer.initTexture(map);
  }
}

// The page's next idle moment, or a tenth of a second. WebKit tells of none: there it is right
// after the next frame, so that no two pieces fall in one.
export const idle = (host = globalThis) =>
  host.requestIdleCallback
    ? new Promise((resolve) => host.requestIdleCallback(resolve, { timeout: 100 }))
    : nextFrame(host);

// Right after the page's next frame, or in a tenth of a second (a hidden tab draws none).
export const nextFrame = (host = globalThis) =>
  new Promise((resolve) => {
    if (!host.requestAnimationFrame) return host.setTimeout(resolve, 0);
    const late = host.setTimeout(resolve, 100);
    host.requestAnimationFrame(() => {
      host.clearTimeout(late);
      host.setTimeout(resolve, 0);
    });
  });
