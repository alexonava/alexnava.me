// The falls' water in numbers, in feet and seconds, and their packed file (no three.js here: the tests
// and the offline tools read it too).

// Falling water. It leaves the brink at the river's own pace and the air holds it to `limit` feet a
// second at most: 82 ft in 2.4 s (2.26 s with no air at all).
export const FALL = Object.freeze({ gravity: 32.2, limit: 66, throw: 1.12 });
export const fallenAfter = (age, { gravity, limit } = FALL) =>
  ((limit * limit) / gravity) * Math.log(Math.cosh((gravity * age) / limit));
export const fallSpeed = (age, { gravity, limit } = FALL) =>
  limit * Math.tanh((gravity * age) / limit);
export const ageAt = (fallen, { gravity, limit } = FALL) =>
  (limit / gravity) * Math.acosh(Math.exp((fallen * gravity) / (limit * limit)));
// The moments the two sheet pictures hold, by the water's age (seconds since it left the brink),
// how long they run before they begin again, and the width of brink they span (ft).
export const SHEET = Object.freeze({
  ages: Object.freeze([0.16, 0.45, 0.8, 1.2, 1.7, 2.25]),
  seconds: 8,
  width: 51.2,
  from: 1.5,
});

// The packed water: the brink's rows (x, z, y, depth, flow x and z, amount, outward x and z) and the
// river's skin (x, y, z, flow x and z, depth, foam, churn, distance to the edge).
export const RIVER_FIELDS = 9;
export function unpackFallsForm(buffer) {
  const bytes = buffer?.byteLength ?? 0,
    view = bytes >= 16 && new DataView(buffer);
  if (!view || view.getUint32(0, false) !== 0x54464c31) throw new Error("Falls form header");
  const points = view.getUint32(4, true),
    indices = view.getUint32(8, true),
    rows = view.getUint32(12, true),
    F = RIVER_FIELDS;
  if (!points || points > 65535 || !rows || indices % 3 || !indices)
    throw new Error("Falls form counts");
  if (bytes !== 16 + 8 * F + 4 * F * rows + 2 * F * points + 2 * indices)
    throw new Error("Falls form length");
  let at = 16;
  const floats = (n) => {
      const out = new Float32Array(buffer.slice(at, at + 4 * n));
      at += 4 * n;
      return out;
    },
    shorts = (n) => {
      const out = new Uint16Array(buffer.slice(at, at + 2 * n));
      at += 2 * n;
      return out;
    };
  const low = floats(F),
    high = floats(F),
    brink = floats(F * rows),
    packed = shorts(F * points),
    index = shorts(indices),
    river = new Float32Array(F * points);
  for (let i = 0; i < river.length; i++)
    river[i] = low[i % F] + ((high[i % F] - low[i % F]) * packed[i]) / 65535;
  if (index.some((i) => i >= points)) throw new Error("Falls form index");
  return { brink, rows, river, points, index };
}
