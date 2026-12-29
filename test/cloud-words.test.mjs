// The watch's words stand on open sky. Its great cloud is lit, and the frame's text knee
// (postprocess.js) presses lit cloud behind the name to a flat brown patch, so the framing keeps the
// two apart: here the words' boxes, as measured on the live page, are followed through the view's
// whole move onto a recording of where the plate's clouds stand about the moon.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Object3D, PerspectiveCamera, Vector3 } from "three";
import {
  cinematicSafeArea,
  createCinematicCamera,
  letterboxShare,
} from "../src/scene/cinematic.js";
import { PLATE_WINDOWS } from "../src/scene/clouds.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import { watchMeasure } from "../src/scene/opening-star.js";
import { MOON_LOOK, SOLAR_RADIUS } from "../src/scene/solar-body.js";
import { sceneGround } from "./support/ground.mjs";
import { beforePhones } from "./support/phone-framing.mjs";

// world.js SUN_POSITION.
const MOON = new Vector3(-72.25, 50, -11.9);
// tools/bake-cloud-cover.mjs: the brightest cloud in each degree of bearing from the moon and of
// height, 0 (open sky) to f, highest row first.
const cover = JSON.parse(
  readFileSync(new URL("./support/cloud-watch-cover.json", import.meta.url), "utf8"),
);
const degrees = (angle) => (angle * 180) / Math.PI;
const cloudAt = (bearing, height) => {
  const row = cover.rows[cover.rows.length - 1 - Math.floor(height)],
    cell = row?.[Math.floor(bearing) - cover.from];
  assert.ok(cell !== undefined, `the recording ends before ${bearing}, ${height}`);
  return parseInt(cell, 16);
};

// [width, height, the hero's layout box, the words' own box, the bottom bar's top], CSS px, boxes as
// left, top, right, bottom (measured on the live page, 2026-12-28).
const SIDEWAYS = [
  [667, 375, [16, 12, 260, 138], [36, 8, 260, 138], 301],
  [740, 360, [16, 12, 262, 138], [38, 8, 262, 138], 286],
  [844, 390, [16, 12, 262, 138], [38, 8, 262, 138], 316],
  [932, 430, [16, 12, 262, 139], [38, 7, 262, 139], 356],
  [568, 320, [12, 12, 253, 138], [29, 8, 253, 138], 246],
  [1440, 500, [130, 12, 424, 161], [152, 7, 424, 161], 426],
];
const SQUARISH = [
  [700, 500, [16, 12, 261, 151], [37, 7, 261, 151], 426],
  [599, 499, [12, 12, 254, 151], [30, 7, 254, 151], 425],
  [640, 520, [12, 34, 309, 206], [42, 26, 309, 207], 442],
  [760, 640, [16, 56, 307, 229], [40, 49, 307, 230], 558],
  [500, 500, [12, 34, 304, 206], [37, 26, 304, 207], 422],
  [599, 501, [12, 34, 309, 206], [42, 26, 309, 207], 423],
  [590, 800, [12, 34, 309, 206], [42, 26, 309, 207], 722],
  [1000, 1000, [16, 48, 323, 240], [56, 39, 323, 240], 918],
  [800, 1020, [16, 48, 323, 222], [56, 40, 323, 223], 938],
];
const LOW = [
  [900, 600, [16, 252, 283, 450], [16, 243, 283, 450], 518],
  [1024, 600, [16, 230, 283, 450], [16, 220, 283, 450], 518],
  [1280, 720, [50, 290, 355, 558], [50, 278, 355, 558], 638],
  [1366, 768, [93, 328, 417, 601], [93, 315, 417, 601], 686],
  [1536, 730, [178, 294, 502, 567], [178, 281, 502, 567], 648],
  [1600, 900, [210, 447, 534, 720], [210, 434, 534, 720], 818],
  [1920, 950, [106, 492, 430, 765], [106, 479, 430, 765], 868],
];

// Follows The watch, framed as `shot`, through its move: the brightest cloud behind the words' box
// (`pad` px about it, the plate drifting a degree either way), and the moon's place.
function follow([width, height, hero, words, nav], shot, pad = 0) {
  const kept = DIRECTED_SHOTS.watch[0],
    camera = new PerspectiveCamera(38, width / height, 0.1, 450),
    root = new Object3D(),
    [left, top, right, bottom] = hero;
  root.position.set(0, sceneGround(0, 0) - 0.22, 0);
  root.updateMatrixWorld(true);
  DIRECTED_SHOTS.watch[0] = shot;
  try {
    const controller = createCinematicCamera({
      camera,
      selected: "watch",
      angle: 0,
      getSafeArea: () =>
        cinematicSafeArea(width, height, { left, top, right, bottom }, { top: nav }),
      getGroundY: sceneGround,
      measure: watchMeasure("high"),
    });
    controller.setSubject("watch", root);
    controller.setStatus({ kind: "watch", status: "ready" });
    let cloud = 0;
    const moons = [];
    for (let step = 0; step <= 10; step++) {
      controller.apply({ width, height, tourPhase: step / 10 });
      camera.updateMatrixWorld(true);
      const eye = camera.position,
        toMoon = MOON.clone().sub(eye),
        bearing = Math.atan2(toMoon.z, toMoon.x),
        view = new Vector3();
      for (let i = 0; i <= 12; i++)
        for (let j = 0; j <= 12; j++) {
          const x = words[0] - pad + ((words[2] - words[0] + 2 * pad) * i) / 12,
            y = words[1] - pad + ((words[3] - words[1] + 2 * pad) * j) / 12;
          view
            .set((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5)
            .unproject(camera)
            .sub(eye)
            .normalize();
          const turn = Math.atan2(view.z, view.x) - bearing,
            from = degrees(Math.atan2(Math.sin(turn), Math.cos(turn))),
            up = degrees(Math.asin(view.y));
          for (const drift of [-1, 0, 1]) cloud = Math.max(cloud, cloudAt(from + drift, up));
        }
      const at = MOON.clone().project(camera),
        depth = -MOON.clone().applyMatrix4(camera.matrixWorldInverse).z;
      moons.push({
        x: ((at.x + 1) * width) / 2,
        y: ((1 - at.y) * height) / 2,
        radius: (((SOLAR_RADIUS * camera.projectionMatrix.elements[5]) / depth) * height) / 2,
      });
    }
    controller.dispose();
    return { cloud, moons };
  } finally {
    DIRECTED_SHOTS.watch[0] = kept;
  }
}
// The drawn moon is larger than its body (solar-body.js MOON_LOOK).
const drawn = ({ radius }) => radius * MOON_LOOK.size;
const label = ([width, height]) => `${width}x${height}`;
const watch = DIRECTED_SHOTS.watch[0];

test("the clouds' recording is of the plate The watch wears, as its window lays it", () => {
  const plate = readFileSync(new URL("../images/materials/cloud-watch.webp", import.meta.url));
  assert.equal(
    createHash("sha256").update(plate).digest("hex"),
    cover.sha256,
    "record it again: node tools/bake-cloud-cover.mjs",
  );
  assert.deepEqual(cover.window, { ...PLATE_WINDOWS.watch });
  assert.ok(cloudAt(-10, 30) >= 5 && cloudAt(10, 14) >= 5, "the great cloud and the far one");
  assert.equal(cloudAt(0, 14), 0, "the moon's own sky");
});

test("sideways phones and squarish windows read The watch's words on open sky, the moon whole beside them", () => {
  for (const layout of [...SIDEWAYS, ...SQUARISH]) {
    const [width, height, , words, nav] = layout,
      { cloud, moons } = follow(layout, watch, SIDEWAYS.includes(layout) ? 8 : 0);
    assert.equal(cloud, 0, `${label(layout)}: cloud behind the words`);
    for (const moon of moons) {
      const r = drawn(moon),
        where = `${label(layout)}: the moon at ${moon.x.toFixed()}, ${moon.y.toFixed()}`;
      assert.ok(r > 0.1 * Math.min(width, height), `${where} is large`);
      assert.ok(moon.x > r && moon.x < width - r && moon.y > r && moon.y < height - r, where);
      // Off the words and off Contact, at the lower left.
      assert.ok(moon.x - r > words[2] || moon.y - r > words[3], `${where} meets the words`);
      assert.ok(moon.x - r > 90 || moon.y + r < nav, `${where} meets Contact`);
    }
    // The desktop's own framing there lays them on the great cloud's lit side.
    const wide = { ...watch, landscape: null, compact: null, squat: null, square: null };
    if (width < 1440)
      assert.ok(follow(layout, wide).cloud >= 10, `${label(layout)}: seen as desktops see it`);
  }
});

test("low windows open The watch under the great cloud, only its dark foot by the name", () => {
  for (const layout of LOW) {
    const { cloud, moons } = follow(layout, watch),
      [width, height, , words] = layout,
      bar = letterboxShare(width, height) * height;
    assert.ok(cloud <= 7, `${label(layout)}: lit cloud (${cloud}) behind the words`);
    for (const moon of moons) {
      const r = drawn(moon);
      assert.ok(moon.x - r > words[2] && moon.x + r < width, `${label(layout)}: the moon`);
      assert.ok(moon.y - r > bar && moon.y + r < height - bar, `${label(layout)}: the moon`);
    }
    assert.ok(follow(layout, beforePhones(watch)).cloud >= 10, `${label(layout)}: as it was`);
  }
});
