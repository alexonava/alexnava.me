import assert from "node:assert/strict";
import test from "node:test";
import { SEA } from "../src/scene/ocean.js";
import {
  SEA_WAVES,
  WAVE_FIT,
  WAVE_GRAVITY,
  raiseSeaWaves,
  seaWaveMap,
  seaWaveSteps,
  waveMotion,
} from "../src/scene/sea-waves.js";
import { sameValues } from "./support/same.mjs";

const map = seaWaveMap();

test("the wave map: unit slope inside its range, the same at every build, and no net tilt", () => {
  const { size, data } = map,
    again = seaWaveMap().data;
  assert.equal(data.length, size * size * 4);
  sameValues(data, again);
  const sums = [0, 0, 0, 0];
  let square = 0,
    ends = 0;
  data.forEach((byte, i) => {
    const slope = (byte / 255 - 0.5) * 2 * SEA_WAVES.range;
    sums[i % 4] += slope;
    square += slope * slope;
    ends += byte === 0 || byte === 255;
  });
  for (const sum of sums) assert.ok(Math.abs(sum / (size * size)) < 0.02);
  assert.ok(Math.abs(Math.sqrt(square / (2 * size * size)) - 1) < 0.01);
  assert.ok(ends / data.length < 1e-4, "its steepest are not cut off");
});

test("a layer leaves the slope for the roughness as the map's own mips lose its waves", () => {
  // The slope left at each mip, root mean square, beside the shader's fade (SEA.chop.fades).
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  let width = map.size,
    level = Float32Array.from(map.data, (byte) => (byte / 255 - 0.5) * 2 * SEA_WAVES.range);
  for (let lod = 0; lod <= 6; lod++) {
    const kept = Math.sqrt(level.reduce((sum, v) => sum + v * v, 0) / (2 * width * width)),
      fade = 1 - smooth(...SEA.chop.fades, lod);
    assert.ok(Math.abs(kept - fade) < 0.12, `mip ${lod} keeps ${kept}, the shader ${fade}`);
    const half = width / 2,
      next = new Float32Array(half * half * 4);
    for (let z = 0; z < half; z++)
      for (let x = 0; x < half; x++)
        for (let c = 0; c < 4; c++) {
          const at = (i, j) => level[((z * 2 + j) * width + x * 2 + i) * 4 + c];
          next[(z * half + x) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4;
        }
    level = next;
    width = half;
  }
});

test("its waves keep the speeds of deep water", () => {
  assert.ok(Math.abs(map.slide - WAVE_FIT.slide) < 1e-5);
  assert.ok(Math.abs(map.turn - WAVE_FIT.turn) < 1e-4);
  assert.ok(map.strays < 0.1, "within a tenth, root mean square");
  // A wave of 3.2 ft runs about 4 ft a second, on the tile that holds it best.
  const tile = 23,
    k = (2 * Math.PI) / 3.2,
    { slide, turn } = waveMotion(tile),
    speed = (turn + slide * k) / k;
  assert.ok(Math.abs(speed - Math.sqrt(WAVE_GRAVITY / k)) < 0.4, `${speed} ft/s`);
});

test("the sea's layers keep today's calm and its spectrum holds no gap", () => {
  const { layers, fine } = SEA.chop,
    total = Math.hypot(...[...layers, ...fine].map(([, slope]) => slope));
  assert.ok(total > 0.05 && total < 0.1, `slope ${total}`);
  // From the longest to the shortest each layer's band meets the next's.
  const spans = [...layers, ...fine]
    .map(([tile]) => [tile / SEA_WAVES.band[1], tile / SEA_WAVES.band[0]])
    .sort((a, b) => b[1] - a[1]);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i][1] > spans[i - 1][0] * 0.95);
});

test("the map is raised in short idle slices, and stops when asked", async () => {
  const steps = [...seaWaveSteps()].length;
  assert.ok(steps > 40, "many short steps");
  const tasks = [],
    host = { requestIdleCallback: (task) => tasks.push(task) };
  let done = null,
    clock = 0;
  raiseSeaWaves((next) => (done = next), { host, now: () => (clock += 1) });
  let slices = 0;
  while (tasks.length) {
    tasks.shift()({ timeRemaining: () => 50 });
    slices++;
  }
  assert.ok(slices >= steps / 5 && done?.data.length === map.data.length);
  let late = false;
  const stop = raiseSeaWaves(() => (late = true), { host });
  stop();
  while (tasks.length) tasks.shift()();
  assert.equal(late, false);
});
