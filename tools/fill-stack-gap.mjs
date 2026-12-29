// Closes the gap under the big stack's lowest slab: node tools/fill-stack-gap.mjs <rock-hero.bin> <out.bin>
// From The falls the lens looked through it at sunlit foam. A row of narrow upright slats stands in it, behind
// the slab in front and running in behind the stone at its right, and wears a piece of the stack's own shaded
// stone. The sea meets each slat along its own slant, a step to the next: so many stand here that no
// step is half a pixel tall. For that lens they close the gap; to The broken coast and Over the fault, whose sea
// shows through the same gap, each turns its back, so nothing changes there. No other point or face changes.
// (src/scene/film-rock.js reads the file, test/film-rock.test.mjs holds it.)
import { readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";

// Feet in the mesh: the lens late in The falls; the place to close, as it sees it, top left, foot left, foot
// right and top right; and the way the slats face.
const LENS = [103.396, 10.25, 60.189],
  GAP = [
    [102.861, -11.461, 120.37],
    [103.188, -12.013, 119.425],
    [102.028, -13.152, 121.266],
    [101.521, -11.922, 121.756],
  ],
  FACING = [0.94, 0.1, -0.29],
  SLATS = 256,
  // The dark, even piece of the 2048 light map they wear: its corner and size.
  WEAR = [447, 271, 64, 40];
const sum = (a, b, k) => a.map((value, i) => value + b[i] * k),
  dot = (a, b) => a.reduce((total, value, i) => total + value * b[i], 0),
  mix = (a, b, k) => sum(a, sum(b, a, -1), k),
  across = (s, down) => mix(mix(GAP[0], GAP[3], s), mix(GAP[1], GAP[2], s), down),
  // Each a little wider than its share, so no crack opens between two as the lens moves.
  places = Array.from({ length: SLATS }, (_, i) => {
    const sides = [Math.max(i - 0.3, 0) / SLATS, Math.min(i + 1.3, SLATS) / SLATS],
      middle = across((sides[0] + sides[1]) / 2, 0.5);
    return [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ].map(([side, down]) => {
      const ray = sum(across(sides[side], down), LENS, -1),
        far = dot(sum(middle, LENS, -1), FACING) / dot(ray, FACING);
      return [...sum(LENS, ray, far), WEAR[0] + sides[side] * WEAR[2], WEAR[1] + down * WEAR[3]];
    });
  }).flat(),
  // In the order the points are first met, as the file counts them.
  slats = Array.from({ length: SLATS }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)).flat();
const [from, to] = process.argv.slice(2),
  file = readFileSync(from),
  points = file.readUInt32LE(4),
  faces = file.readUInt32LE(8),
  box = Array.from({ length: 6 }, (_, i) => file.readFloatLE(16 + i * 4)),
  raw = inflateRawSync(file.subarray(40)),
  read = (at, count) =>
    Array.from({ length: count }, (_, i) => raw[at + i] | (raw[at + count + i] << 8)),
  corners = read(0, faces * 3),
  axes = [0, 1, 2, 3, 4].map((axis) => {
    let value = 0;
    return read(faces * 6 + axis * points * 2, points).map(
      (code) => (value = (value + ((code >> 1) ^ -(code & 1))) & 65535),
    );
  }),
  code = (axis, value) =>
    Math.round(
      axis < 3
        ? ((value - box[axis]) / (box[axis + 3] - box[axis])) * 65535
        : (value / 2048) * 65535,
    );
if (axes[0].slice(-places.length).join() === places.map((p) => code(0, p[0])).join())
  throw new Error("already filled");
places.forEach((place) => place.forEach((value, axis) => axes[axis].push(code(axis, value))));
let next = 0;
for (const back of slats) {
  corners.push(next - back);
  if (back === next) next++;
}
const split = (values) =>
    Buffer.from([...values.map((v) => v & 255), ...values.map((v) => v >> 8)]),
  body = Buffer.concat([
    split(corners),
    ...axes.map((values) =>
      split(
        values.map((value, i) => {
          const step = (((value - (i ? values[i - 1] : 0)) & 65535) ^ 32768) - 32768;
          return ((step << 1) ^ (step >> 31)) & 65535;
        }),
      ),
    ),
  ]),
  head = Buffer.from(file.subarray(0, 40));
head.writeUInt32LE(points + places.length, 4);
head.writeUInt32LE(faces + SLATS * 2, 8);
head.writeUInt32LE(body.length, 12);
const out = Buffer.concat([head, deflateRawSync(body, { level: 9, memLevel: 9 })]);
writeFileSync(to, out);
console.log(
  `${file.length} -> ${out.length} bytes, ${points + places.length} points, ${faces + SLATS * 2} faces`,
);
