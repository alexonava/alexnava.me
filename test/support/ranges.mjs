import { readFileSync } from "node:fs";
import { Vector3 } from "three";
import { RANGES } from "../../src/scene/hill-silhouette.js";

// The strips as recorded from their pictures (ranges-skyline.json): the [azimuth, share]
// columns they were packed with, and their skylines. hill-silhouette.test.mjs holds the record
// to the delivered files by their hashes.
const record = JSON.parse(readFileSync(new URL("./ranges-skyline.json", import.meta.url), "utf8"));
const numbers = (list) => list.split(" ").map((v) => (v === "-" ? null : Number(v)));

export const RANGE_RECORD = Object.fromEntries(
  Object.entries(record.tiers).map(([tier, { sha256, columns, shares, sky }]) => {
    const at = numbers(shares);
    return [
      tier,
      {
        sha256,
        columns: numbers(columns).map((azimuth, i) => [azimuth, at[i]]),
        skyline: numbers(sky).map((elevation, i) => [record.from + i * record.step, elevation]),
      },
    ];
  }),
);

// A tier's skyline as points about the lens, on the cylinder the strip is drawn on.
export function rangeSkyline(tier) {
  const rad = Math.PI / 180;
  return RANGE_RECORD[tier].skyline
    .filter(([, elevation]) => elevation !== null)
    .map(([azimuth, elevation]) =>
      new Vector3(
        Math.cos(azimuth * rad),
        Math.tan(elevation * rad),
        Math.sin(azimuth * rad),
      ).multiplyScalar(RANGES.radius),
    );
}
