// The lazy chunks build in steps (generators) that the scene spreads over idle slices
// (preparation-tasks.js); this takes a whole build at once.
export function drain(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

// Pictures that wait for a cut go to the card beforehand, one an idle moment, so the cut that
// first shows them does not take them all in one frame. `live` false ends it.
export async function stage(renderer, maps, live) {
  if (typeof renderer?.initTexture !== "function") return;
  for (const map of maps) {
    if (map.isRenderTargetTexture) continue;
    await idle();
    if (!live()) return;
    renderer.initTexture(map);
  }
}

// The page's next idle moment, or a tenth of a second.
export const idle = (host = globalThis) =>
  new Promise((resolve) =>
    host.requestIdleCallback
      ? host.requestIdleCallback(resolve, { timeout: 100 })
      : host.setTimeout(resolve, 0),
  );
