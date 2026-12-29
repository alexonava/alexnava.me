// Shots fitted round a standing subject, as directed-shots.js supports beside the tour's own views:
// what the fitting, moving and caching of a camera are tested with. A slim upright subject 20 units
// high, whole and in part.
const PHONE = Object.freeze({
  move: Object.freeze({ dolly: [1.06, 0.94], crane: [0, 0.08], ease: 0.6 }),
  margin: 0.97,
  tilt: null,
  anchor: Object.freeze([0.565, 0.635]),
  height: 0.36,
  arc: 0.25,
  azimuth: -41.75,
});
export const FITTED = Object.freeze([
  // Whole, pushing in, trucked and craned, its gaze lifting from its cut to the next.
  {
    name: "Whole",
    portrait: PHONE,
    move: { truck: [-0.07, 0.07], crane: [0, 0.13], dolly: [1.05, 0.92], ease: 0.6 },
    region: [0, 1],
    fov: 36,
    azimuth: -72,
    height: 0.12,
    arc: 4,
    hold: 9,
    margin: 0.82,
    anchor: [0.5, 0.42],
    tilt: [-1, 4],
    landscape: { move: null },
  },
  // Its lower fifth, loosely framed.
  {
    name: "Part",
    move: { dolly: [1.2, 0.85], tilt: [-1.5, 0], ease: 0.6 },
    region: [0, 0.2],
    fov: 34,
    azimuth: -125,
    height: 0.62,
    arc: 2,
    hold: 6,
    margin: 0.5,
    anchor: [0.56, 0.5],
    landscape: { move: null },
  },
  // A slice near its top, in a focal slab; it drifts on short landscapes.
  {
    name: "Slice",
    move: { truck: [-0.1, 0.1], pan: [-2, 2], ease: 0.5 },
    region: [0.5, 0.78],
    fov: 32,
    azimuth: -155,
    height: 0.28,
    arc: 2,
    hold: 6,
    focus: { width: 0.32, depth: [-0.15, 0.2] },
    margin: 0.8,
    anchor: [0.58, 0.45],
    portrait: { move: { dolly: [1.1, 0.94], ease: 0.5 }, margin: 0.92, anchor: [0.5, 0.4] },
    landscape: { move: null, height: 0.5, anchor: [0.5, 0.5] },
  },
  // Its foot, pulling back.
  {
    name: "Foot",
    move: { dolly: [0.86, 1.05], crane: [0, 0.05], tilt: [-2, 1.5], ease: 0.6 },
    region: [0, 0.16],
    fov: 32,
    azimuth: -120,
    height: 0.14,
    arc: 1,
    hold: 6,
    focus: { width: 0.3, depth: [-0.1, 0.32] },
    margin: 0.91,
    anchor: [0.52, 0.64],
    landscape: { move: null },
  },
]);
