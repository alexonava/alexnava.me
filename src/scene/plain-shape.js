// The wet plain's shape beside its pictures (plain-ground.js): how far its ground stands over the terrain the page
// builds. It travels with the terrain's own chunk.

// plain-lift.bin: one signed byte a unit over plain-ground.js PLAIN.broad, in hundredths of a unit.
export const PLAIN_LIFT = Object.freeze({ corner: [-68, -108], size: 256, side: 256, step: 0.01 });
const SHAPE_URLS =
  typeof __BABEL_PLAIN_SHAPE_URLS__ !== "undefined" ? JSON.parse(__BABEL_PLAIN_SHAPE_URLS__) : {};
const shapeUrl = (file) => SHAPE_URLS[file] ?? `/images/materials/${file}`;

// How far the new form stands over the terrain the page builds (plain-lift.bin), as a height over (x, z).
export function plainLift(bytes) {
  const {
    corner: [x0, z0],
    size,
    side,
    step,
  } = PLAIN_LIFT;
  if (bytes.byteLength !== side * side) throw new Error("plain-lift.bin: wrong length");
  const v = new Int8Array(bytes),
    k = side / size;
  return (x, z) => {
    const u = (x - x0) * k - 0.5,
      w = (z - z0) * k - 0.5,
      i = Math.floor(u),
      j = Math.floor(w);
    if (!(i >= 0 && j >= 0 && i < side - 1 && j < side - 1)) return 0;
    const f = u - i,
      g = w - j,
      o = j * side + i;
    return (
      step *
      ((v[o] * (1 - f) + v[o + 1] * f) * (1 - g) +
        (v[o + side] * (1 - f) + v[o + side + 1] * f) * g)
    );
  };
}
// The lift: it resolves to null if it cannot be had, and the ground then keeps the height it was built with.
export function loadPlainLift({
  signal = AbortSignal.timeout?.(8000),
  get = globalThis.fetch,
} = {}) {
  const bytes = async (url) => {
    const response = await get(url, { signal });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  };
  return bytes(shapeUrl("plain-lift.bin"))
    .then(plainLift)
    .catch(() => null);
}
