// Records how bright the clouds of The watch's plate are and where they stand about its moon, for the test that keeps the
// words on open sky (test/cloud-words.test.mjs): node tools/bake-cloud-cover.mjs
// Run it after a change to images/materials/cloud-watch.webp or to its window (src/scene/clouds.js).
// sharp comes with wrangler; nothing on the site or in the tests needs it.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { format } from "prettier";
import sharp from "sharp";
import { PLATE_WINDOWS, plateWarp } from "../src/scene/clouds.js";

const PLATE = new URL("../images/materials/cloud-watch.webp", import.meta.url),
  OUT = new URL("../test/support/cloud-watch-cover.json", import.meta.url),
  // Degrees: the first bearing from the moon, how many of them, and how many heights from 0 up.
  FROM = -80,
  ACROSS = 110,
  UP = 70,
  FINE = 8;

const file = await readFile(PLATE),
  { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  { turn, rise, top } = plateWarp("watch"),
  { sun } = PLATE_WINDOWS.watch;
// The shader's own reading of the plate (clouds.js CLOUD_GLSL).
const light = (bearing, height) => {
  let a = ((sun + bearing) * Math.PI) / 180 - turn[0];
  a = (((((a / (2 * Math.PI) + 0.5) % 1) + 1) % 1) - 0.5) * 2;
  const q = Math.abs(a),
    u = 0.5 + 0.5 * Math.sign(a) * (q < turn[1] ? q * turn[2] : 1 - (1 - q) * turn[3]),
    e = height / 90,
    h =
      e < rise[0]
        ? e * rise[2]
        : e < rise[1]
          ? top[0] + (e - rise[0]) * rise[3]
          : 1 - (1 - e) * top[1],
    x = Math.min(info.width - 1, Math.floor(u * info.width)),
    y = Math.min(info.height - 1, Math.floor((1 - h) * info.height));
  const i = (y * info.width + x) * 4;
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
};
// The brightest cloud in each degree of the sky, 0 (open sky, or none to speak of) to f, highest row first.
const rows = [];
for (let height = UP - 1; height >= 0; height--) {
  let row = "";
  for (let i = 0; i < ACROSS; i++) {
    let most = 0;
    for (let v = 0; v < FINE; v++)
      for (let u = 0; u < FINE; u++)
        most = Math.max(most, light(FROM + i + (u + 0.5) / FINE, height + (v + 0.5) / FINE));
    row += Math.min(15, Math.floor(most / 16)).toString(16);
  }
  rows.push(row);
}
const record = {
  sha256: createHash("sha256").update(file).digest("hex"),
  window: PLATE_WINDOWS.watch,
  from: FROM,
  rows,
};
await writeFile(OUT, await format(JSON.stringify(record), { parser: "json", printWidth: 100 }));
