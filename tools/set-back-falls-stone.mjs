// Sets the coast's stone back from the falls' water: node tools/set-back-falls-stone.mjs <in.bin> <out.bin>
// The block at the river's right bank stood before the right end of the lip, and a few stones stood in
// the falling sheet. Their faces move back along the flow, keeping their own light and shape; no other
// point of the mesh moves. (src/scene/coast-rock.js reads the file; test/coast-framing.test.mjs holds
// what the camera then sees.)
import { readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { FORM, flight } from "../src/scene/falls-flow.js";

const [from, to] = process.argv.slice(2),
  file = readFileSync(from),
  points = file.readUInt32LE(4),
  faces = file.readUInt32LE(8),
  box = Array.from({ length: 6 }, (_, i) => file.readFloatLE(16 + i * 4)),
  raw = inflateRawSync(file.subarray(40)),
  smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  plane = (axis) => faces * 6 + axis * points * 2,
  read = (axis) => {
    let value = 0;
    return Array.from({ length: points }, (_, i) => {
      const code = raw[plane(axis) + i] | (raw[plane(axis) + points + i] << 8);
      return (value = (value + ((code >> 1) ^ -(code & 1))) & 65535);
    });
  },
  write = (axis, values) => {
    let last = 0;
    values.forEach((value, i) => {
      const step = (((value - last) & 65535) ^ 32768) - 32768,
        code = ((step << 1) ^ (step >> 31)) & 65535;
      last = value;
      raw[plane(axis) + i] = code & 255;
      raw[plane(axis) + points + i] = code >> 8;
    });
  };
// Where the falling water stands `a` feet across the flow and h over the sea: feet along the flow.
const along = ([x, , z]) => (x - FORM.lip[0]) * FORM.along[0] + (z - FORM.lip[1]) * FORM.along[1],
  across = ([x, , z]) => (x - FORM.lip[0]) * FORM.across[0] + (z - FORM.lip[1]) * FORM.across[1];
function water(a, h) {
  const fall = Math.max(FORM.top - h, 0),
    age = (Math.sqrt(FORM.sag ** 2 + 2 * FORM.g * fall) - FORM.sag) / FORM.g;
  let lo = FORM.wet[0] - 0.6,
    hi = FORM.wet[1] + 0.3;
  for (let i = 0; i < 24; i++) {
    const b = (lo + hi) / 2;
    if (across(flight(b, age)) < a) lo = b;
    else hi = b;
  }
  return along(flight((lo + hi) / 2, age));
}
const place = [0, 1, 2].map(read),
  metres = (axis, value) => box[axis] + (value * (box[axis + 3] - box[axis])) / 65535;
let moved = 0,
  most = 0;
for (let i = 0; i < points; i++) {
  const p = [0, 1, 2].map((axis) => metres(axis, place[axis][i])),
    a = across(p),
    t = along(p),
    h = p[1] + 12;
  if (a < -7 || a > 4.6 || t < -4 || t > 6 || h < 1 || h > 14) continue;
  // Clear of the sheet across the lip, and of the eye's way to its right end beside it.
  const clear =
      a > -3.7
        ? water(Math.max(a, -3.7), h) - 0.45
        : -3.05 + (-3.7 - a) * 0.14 + 1.6 * (1 - smooth(6.9, 8.2, h)),
    share = smooth(-6.3, -5.7, a) * smooth(4.6, 4, a) * smooth(1, 2, h),
    back = Math.max(t - clear, 0) * share;
  if (back < 0.01) continue;
  moved++;
  most = Math.max(most, back);
  for (const [axis, way] of [
    [0, FORM.along[0]],
    [2, FORM.along[1]],
  ])
    place[axis][i] = Math.round(
      ((p[axis] - back * way - box[axis]) / (box[axis + 3] - box[axis])) * 65535,
    );
}
write(0, place[0]);
write(2, place[2]);
const out = Buffer.concat([file.subarray(0, 40), deflateRawSync(raw, { level: 9, memLevel: 9 })]);
writeFileSync(to, out);
console.log(
  `${moved} of ${points} points set back, ${most.toFixed(2)} ft at most, ${out.length} bytes`,
);
