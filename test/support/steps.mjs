import {
  bankSteps,
  litterSteps,
  poolFieldSteps,
  rushSteps,
} from "../../src/scene/terrain-build.js";

// The lazy chunks build in steps (generators) that the scene spreads over idle
// slices; tests take each build at once.
export function drain(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

export const scatterLitter = (surface, groundColor) => drain(litterSteps(surface, groundColor));
export const plantRushes = (surface) => drain(rushSteps(surface));
export const scatterBanks = (surface, groundColor) => drain(bankSteps(surface, groundColor));
export const poolField = (heights, w, h, at) => drain(poolFieldSteps(heights, w, h, at));
