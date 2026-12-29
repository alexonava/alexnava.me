// How the falls (tall-falls.js) are looked at, in feet in the estate's frame: ocean.js frames their shot
// by it and lends it to their own chunk, which loads later (FALLS_VIEW).

// The lens. It never moves: every window shows a crop of one picture plane, so one lit picture of
// the stone serves them all. A place on that plane is its tangents right and up of the aim.
export const FALLS_EYE = Object.freeze([150, 46, 156]);
export const FALLS_AIM = Object.freeze([83, -27.5, 86]);
export const FALLS_SEA = -81.52;
// The pictures' reach over the plane: [left, right, foot, head].
export const FALLS_WIDE = Object.freeze([-1.36, 0.7, -0.47, 0.47]);
export const FALLS_UPRIGHT = Object.freeze([-0.42, 0.44, -0.57, 0.56]);

const norm = (v) => {
  const l = Math.hypot(...v);
  return v.map((c) => c / l);
};
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
// Right, up and forward of the lens.
export const FALLS_BASIS = (() => {
  const forward = norm(FALLS_AIM.map((c, i) => c - FALLS_EYE[i])),
    right = norm(cross(forward, [0, 1, 0]));
  return Object.freeze({ right, up: cross(right, forward), forward });
})();
// Where a place stands on the plane: [across, up, how far along the lens].
export function onPlane(point) {
  const d = point.map((c, i) => c - FALLS_EYE[i]),
    dot = (v) => v[0] * d[0] + v[1] * d[1] + v[2] * d[2],
    away = dot(FALLS_BASIS.forward);
  return [dot(FALLS_BASIS.right) / away, dot(FALLS_BASIS.up) / away, away];
}

// How a window crops the plane. `box` is the part that must be seen, `edge` which side it keeps
// when there is more room than that. Gives the pixels one unit of the plane takes and where on the
// screen the aim stands.
export function fallsCrop({ left = 0, top = 0, width, height }, [x0, x1, y0, y1], within, side) {
  const scale = Math.max(
      Math.min(width / (x1 - x0), height / (y1 - y0)),
      width / (within[1] - within[0]),
      height / (within[3] - within[2]),
    ),
    spanX = width / scale,
    spanY = height / scale,
    clamp = (v, a, b) => Math.min(Math.max(v, a), b),
    x = clamp(x0 + (x1 - x0 - spanX) * side[0], within[0], within[1] - spanX),
    y = clamp(y0 + (y1 - y0 - spanY) * side[1], within[2], within[3] - spanY);
  return { scale, x: left - x * scale, y: top + (y + spanY) * scale };
}

// What every window must show of the picture, and which side it keeps where it has room for more:
// the whole view on a wide one; on an upright one the river under the words,
// the intro line on its smooth reach above the lip, the fall and the pool.
const WIDE_VIEW = Object.freeze([-1.313, 0.665, -0.414, 0.414]),
  UPRIGHT_VIEW = Object.freeze([-0.27, 0.33, -0.455, 0.525]);
// The widescreen bars' own rule (directed-shots.js letterboxShare(), which this chunk cannot import).
const barsOf = (width, height) =>
  height > width || height <= 500 || width < 1000 ? 0 : Math.max(0, (height - width / 2.39) / 2);
// The lens for a window: its angle, and where in the safe area the aim stands.
export function fallsLens(area, width, height) {
  const upright = height > width,
    bar = barsOf(width, height),
    // (A phone's canvas may run on under its browser's bar: the picture goes that much farther down.)
    crop = fallsCrop(
      { top: bar, width, height: height - 2 * bar },
      upright ? UPRIGHT_VIEW : WIDE_VIEW,
      upright ? [FALLS_UPRIGHT[0], FALLS_UPRIGHT[1], -0.455, FALLS_UPRIGHT[3]] : FALLS_WIDE,
      upright ? [0.5, 0] : [0.95, 0.5],
    );
  return {
    fov: (360 / Math.PI) * Math.atan(height / (2 * crop.scale)),
    anchor: [(crop.x - area.left) / area.width, (crop.y - area.top) / area.height],
  };
}
// The shot's own way of standing (directed-shots.js: bearing, reach and rise about its aim).
export const FALLS_STAND = Object.freeze({
  azimuth: (Math.atan2(FALLS_EYE[2] - FALLS_AIM[2], FALLS_EYE[0] - FALLS_AIM[0]) * 180) / Math.PI,
  reach: Math.hypot(FALLS_EYE[0] - FALLS_AIM[0], FALLS_EYE[2] - FALLS_AIM[2]),
  rise: FALLS_EYE[1],
});

export const FALLS_VIEW = Object.freeze({
  eye: FALLS_EYE,
  basis: FALLS_BASIS,
  sea: FALLS_SEA,
  boxes: Object.freeze({ wide: FALLS_WIDE, up: FALLS_UPRIGHT }),
});
