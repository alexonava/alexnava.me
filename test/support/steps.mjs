import { coarseSurface, poolFieldSteps } from "../../src/scene/terrain-build.js";

// The lazy chunks build in steps (generators) that the scene spreads over idle
// slices; tests take each build at once.
export function drain(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

export const poolField = (heights, w, h, at) => drain(poolFieldSteps(heights, w, h, at));

// The dune grid with the roots' supports, built at once.
export const terrainSurface = (groundHeight, EARTH = { width: 384, subdivisions: 128 }) =>
  drain(coarseSurface(groundHeight, EARTH));
