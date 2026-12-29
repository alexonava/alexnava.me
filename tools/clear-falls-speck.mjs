// Takes a black speck off the balanced stone: node tools/clear-falls-speck.mjs <coast-rock-balanced.bin> <out.bin>
// One corner of a ledge on the beach before the falls stands at the very edge of its piece of the light
// pictures, on dark texels that belong to the stone round it. Its place in them moves three texels in, on
// to the ledge's own lit stone; no point of the mesh moves. (test/coast-rock.test.mjs holds it.)
import { readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";

// The corner, in feet, and its texel in the 1536 by 768 sheet before and after.
const PLACE = [101.648, 1.014, 71.42],
  FROM = [1247.93, 218.98],
  TO = [1247.4, 222],
  SHEET = [1536, 768];
const [from, to] = process.argv.slice(2),
  file = readFileSync(from),
  points = file.readUInt32LE(4),
  faces = file.readUInt32LE(8),
  box = Array.from({ length: 6 }, (_, i) => file.readFloatLE(16 + i * 4)),
  raw = inflateRawSync(file.subarray(40)),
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
const place = [0, 1, 2].map(read),
  sheet = [3, 4].map(read),
  feet = (axis, value) => box[axis] + (value * (box[axis + 3] - box[axis])) / 65535,
  texel = (axis, value) => (value / 65535) * SHEET[axis],
  found = place[0].flatMap((_, i) =>
    PLACE.every((at, axis) => Math.abs(feet(axis, place[axis][i]) - at) < 0.01) &&
    FROM.every((at, axis) => Math.abs(texel(axis, sheet[axis][i]) - at) < 0.1)
      ? [i]
      : [],
  );
if (found.length !== 1) throw new Error(`${found.length} such corners`);
TO.forEach((at, axis) => {
  sheet[axis][found[0]] = Math.round((at / SHEET[axis]) * 65535);
  write(axis + 3, sheet[axis]);
});
const out = Buffer.concat([file.subarray(0, 40), deflateRawSync(raw, { level: 9, memLevel: 9 })]);
writeFileSync(to, out);
console.log(`point ${found[0]}, ${file.length} -> ${out.length} bytes`);
