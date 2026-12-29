// The watch frames the lookout's stored outline (src/scene/opening-watch.js, opening-outline.js; the
// lookout itself left the scene on 2026-10-20), one for each form of the shot.

import assert from "node:assert/strict";
import test from "node:test";
import { Group, Object3D, Vector3 } from "three";
import { sceneGround } from "./support/ground.mjs";
import {
  DIRECTED_SHOTS,
  DIRECT_VIEW,
  isSquareWindow,
  isUprightPhone,
  resolveDirectedShot,
} from "../src/scene/directed-shots.js";
import { OPENING_OUTLINES } from "../src/scene/opening-outline.js";
import { OUTLINE_RESOLUTION, outlineKey } from "../src/scene/opening-outline-key.js";
import { watchMeasure } from "../src/scene/opening-watch.js";

const TIERS = ["high", "balanced"];
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) < eps, `${label}: ${a} != ${b}`);

function decode(points) {
  const bytes = Buffer.from(points, "base64");
  return Array.from({ length: bytes.length / 2 }, (_, i) => bytes.readInt16LE(2 * i));
}

// Every form resolveDirectedShot() gives The watch over the window sizes its outline was baked
// for (280 to 4000 CSS px wide and 280 to 2600 tall, every 20 px), by outline key. The forms set
// down directly (DIRECT_VIEW: phones held either way, squarish windows) need none.
const variants = new Map(),
  direct = [];
for (let width = 280; width <= 4000; width += 20)
  for (let height = 280; height <= 2600; height += 20) {
    const shot = resolveDirectedShot(DIRECTED_SHOTS.watch[0], width, height);
    if (shot.measure) direct.push([shot, width, height]);
    else if (!variants.has(outlineKey(shot))) variants.set(outlineKey(shot), shot);
  }
const stored = (tier, key) =>
  OPENING_OUTLINES.filter((entry) => entry.tier === tier && entry.key === key);

test("every form The watch takes has one stored outline per tier, and nothing else is stored", () => {
  assert.equal(DIRECTED_SHOTS.watch[0].name, "The watch");
  assert.equal(variants.size, 2, "its desktop and portrait forms");
  assert.equal(
    new Set(direct.map(([shot]) => shot)).size,
    5,
    "phones' and squarish windows' forms",
  );
  for (const [shot, width, height] of direct) {
    assert.equal(shot.measure, DIRECT_VIEW.measure);
    assert.ok(
      isUprightPhone(width, height) ||
        isSquareWindow(width, height) ||
        height <= 500 ||
        width <= 760,
      `${width}x${height} is a phone or a small window`,
    );
  }
  assert.equal(OPENING_OUTLINES.length, TIERS.length * variants.size, "one per tier and form");
  for (const tier of TIERS)
    for (const [key, shot] of variants) {
      const entries = stored(tier, key),
        label = `${tier} ${key}`;
      assert.equal(entries.length, 1, `${label} is stored once`);
      // A whole measurement as measureShot() returned it for the lookout, its root at the
      // origin: its hull's points inside its region, the region within the shot's band of the
      // lookout's height above its footing (the legs cross its foot; a focus may trim its
      // top), and the aim and the lens's height set by the shot.
      const [entry] = entries,
        points = decode(entry.points),
        [minX, minY, minZ, maxX, maxY, maxZ] = entry.region,
        slack = OUTLINE_RESOLUTION / 2 + 1e-4;
      assert.ok(points.length >= 12 && points.length % 3 === 0, `${label}: a hull`);
      for (let i = 0; i < points.length; i += 3) {
        const [x, y, z] = points.slice(i, i + 3).map((v) => v * OUTLINE_RESOLUTION);
        assert.ok(
          x >= minX - slack &&
            x <= maxX + slack &&
            y >= minY - slack &&
            y <= maxY + slack &&
            z >= minZ - slack &&
            z <= maxZ + slack,
          `${label}: a point outside its region`,
        );
      }
      assert.ok(entry.height > 0, label);
      near(minY, entry.footing + entry.height * shot.region[0], 1e-3, `${label} region foot`);
      assert.ok(
        maxY > minY && maxY <= entry.footing + entry.height * shot.region[1] + 1e-3,
        `${label} region top`,
      );
      near(entry.target[0], (minX + maxX) / 2, 1e-3, `${label} target x`);
      near(entry.target[2], (minZ + maxZ) / 2, 1e-3, `${label} target z`);
      near(
        entry.target[1],
        entry.footing + entry.height * shot.targetHeight,
        1e-3,
        `${label} target y`,
      );
      near(entry.cameraY, entry.footing + entry.height * shot.height, 1e-3, `${label} lens`);
      near(
        entry.radius,
        Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2,
        1e-3,
        `${label} radius`,
      );
    }
});

test("watchMeasure() gives each tier's stored outline lifted to the root's height in the world", () => {
  // The marker under the scene's composition height, as index.js stages it.
  const environment = new Group(),
    root = new Object3D();
  environment.position.y = -2.4;
  root.position.set(0, sceneGround(0, 0) - 0.22, 0);
  environment.add(root);
  environment.updateMatrixWorld(true);
  const y = root.getWorldPosition(new Vector3()).y;
  for (const tier of TIERS) {
    const measure = watchMeasure(tier);
    for (const [key, shot] of variants) {
      const [entry] = stored(tier, key),
        measured = measure(root, shot),
        label = `${tier} ${key}`,
        lift = (values) => values.map((v, i) => v + (i % 3 === 1 ? y : 0));
      assert.ok(measured, `${label} is measured`);
      const points = decode(entry.points);
      assert.equal(measured.points.length, points.length, label);
      points.forEach((v, i) =>
        near(measured.points[i], v * OUTLINE_RESOLUTION + (i % 3 === 1 ? y : 0), 1e-4, label),
      );
      for (const [field, value, expected] of [
        ["target", measured.target.toArray(), lift(entry.target)],
        ["groundAnchor", measured.groundAnchor.toArray(), lift(entry.groundAnchor)],
        [
          "region",
          [...measured.region.min.toArray(), ...measured.region.max.toArray()],
          lift(entry.region),
        ],
        ["cameraY", [measured.cameraY], [entry.cameraY + y]],
        ["footing", [measured.footing], [entry.footing + y]],
        ["height", [measured.height], [entry.height]],
        ["radius", [measured.radius], [entry.radius]],
      ])
        value.forEach((v, i) => near(v, expected[i], 1e-9, `${label} ${field}`));
    }
  }
  // Moved, the root carries its outline with it.
  const [entry] = stored("high", outlineKey(DIRECTED_SHOTS.watch[0]));
  root.position.y += 5;
  environment.updateMatrixWorld(true);
  near(
    watchMeasure("high")(root, DIRECTED_SHOTS.watch[0]).target.y,
    entry.target[1] + y + 5,
    1e-9,
    "moved",
  );
  // Nothing for a tier without outlines, another shot, or a framing changed since its bake.
  assert.equal(watchMeasure("low")(root, DIRECTED_SHOTS.watch[0]), null);
  assert.equal(
    watchMeasure("high")(root, { ...DIRECTED_SHOTS.watch[0], subject: "other", azimuth: 1 }),
    null,
  );
  assert.equal(watchMeasure("high")(root, { ...DIRECTED_SHOTS.watch[0], azimuth: 0 }), null);
});
