import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Vector3 } from "three";
import {
  CLOUD_FAR,
  CLOUD_GLSL,
  CLOUD_GROWTH,
  CLOUD_ROLL,
  cloudDrift,
  cloudGrowth,
  PLATE_WINDOWS,
  plateWarp,
  SUN_SCATTER,
} from "../src/scene/clouds.js";
import { CLOUD_PLATES, createCloudPlate, PHONE_PLATE } from "../src/scene/cloud-plate.js";
import { DIRECTED_SHOTS, EVENING_SUN } from "../src/scene/directed-shots.js";
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { COAST_SHOTS, FALLS_SHOT } from "../src/scene/ocean.js";

test("the clouds lie premultiplied over the golden sky, under the shown sun's own scatter", () => {
  const config = { sunDirection: new Vector3(0, 1, 0), shellOpacity: 0.52 };
  const material = createEstateSkyMaterial(config),
    shader = material.fragmentShader;
  assert.ok(shader.includes(CLOUD_GLSL));
  // Seen from the lens, so they never slide with the camera.
  assert.ok(shader.includes("vec3 lookAt=normalize(vWorldPosition-cameraPosition);"));
  assert.ok(shader.includes(`col=col*(1.-cp.a)+cp.rgb*${(1 / 0.52).toFixed(6)};`));
  const [near, nearReach, far, farReach] = SUN_SCATTER;
  assert.ok(near > far && nearReach < farReach, "a bright near part in a wide faint one");
  for (const reach of [nearReach, farReach])
    assert.ok(shader.includes(`exp(-away/${reach.toFixed(1)})`));
  assert.ok(shader.includes("*uPlateSun.w;"), "only where a plate shows its sun");
  assert.equal(shader.split("{").length, shader.split("}").length);
  material.dispose();
});

test("each plate's window keeps the whole sky, in order, with its pixels where its shot looks", () => {
  assert.deepEqual(Object.keys(PLATE_WINDOWS).sort(), [...CLOUD_PLATES, PHONE_PLATE].sort());
  for (const key of Object.keys(PLATE_WINDOWS)) {
    const { turn, rise, top } = plateWarp(key),
      { share, half, alt, band } = PLATE_WINDOWS[key];
    // The shader's own two maps (CLOUD_GLSL): azimuth from the middle, and altitude.
    const across = (q) => (q < turn[1] ? q * turn[2] : 1 - (1 - q) * turn[3]),
      up = (e) =>
        e < rise[0]
          ? e * rise[2]
          : e < rise[1]
            ? top[0] + (e - rise[0]) * rise[3]
            : 1 - (1 - e) * top[1];
    for (const map of [across, up]) {
      assert.ok(Math.abs(map(0)) < 1e-9 && Math.abs(map(1) - 1) < 1e-9, key);
      for (let x = 0.002; x <= 1; x += 0.002) {
        assert.ok(map(x) > map(x - 0.002), `${key}: folds at ${x}`);
        // (A phone's plate gives nine tenths of its width to the 18 degrees its lens sees.)
        const most = key === PHONE_PLATE ? 0.045 : 0.04;
        assert.ok(map(x) - map(x - 0.002) < most, `${key}: tears at ${x}`);
      }
    }
    assert.ok(Math.abs(across(half / 180) - share) < 1e-9, key);
    assert.ok(Math.abs(up(alt[1] / 90) - band[0] - band[1]) < 1e-9, key);
  }
});

test("a phone turned on its side holds its upright plate larger, its cut edge out of the frame", () => {
  const { aside, ...own } = PLATE_WINDOWS[PHONE_PLATE],
    { turn, rise } = plateWarp(PHONE_PLATE, true),
    grown = aside.half / own.half;
  // The same picture, not a stretched one, with its low edge where it was.
  assert.ok(Math.abs((aside.alt[1] - aside.alt[0]) / (own.alt[1] - own.alt[0]) / grown - 1) < 0.01);
  assert.equal(aside.alt[0], own.alt[0]);
  // On 844x390 the lens sees 3.8 degrees past the plate's own window; the clouds drift by 2 more.
  assert.ok(aside.az + aside.half > own.az + own.half + 3.8 + 2);
  assert.ok(Math.abs(turn[1] * 180 - aside.half) < 1e-9 && Math.abs(rise[1] * 90 - 38.5) < 1e-9);
  assert.deepEqual(plateWarp("watch", true), plateWarp("watch"), "the wide plate keeps its own");
  assert.match(
    readFileSync(new URL("../src/scene/atmosphere.js", import.meta.url), "utf8"),
    /plateWarp\(shown, key === "watch"\)/,
  );
});

const bearing = ([x, , z]) => (Math.atan2(z, x) * 180) / Math.PI;
test("every shot that shows the sun shows it in the evening's one place", () => {
  const ownShots = new Set(
    Object.values(DIRECTED_SHOTS)
      .flat()
      .map(({ name }) => name),
  );
  const shows = [];
  for (const { name, sun } of [
    ...Object.values(DIRECTED_SHOTS).flat(),
    ...COAST_SHOTS,
    FALLS_SHOT,
  ]) {
    if (!sun) continue;
    // The falls keeps a light without a sun: that direction lies behind its lens, never in frame.
    if (!sun.star) {
      assert.equal(name, "The falls");
      continue;
    }
    shows.push(name);
    assert.deepEqual(sun.star.at, EVENING_SUN.star.at, name);
    assert.equal(sun.star.reach, EVENING_SUN.star.reach, `${name}: one size`);
    // Its path on the sea lies under it, never under another light's place.
    if (sun.road || ownShots.has(name))
      assert.ok(
        Math.abs(bearing(sun.road ?? sun.at) - bearing(EVENING_SUN.at)) < 12,
        `${name}: path`,
      );
    // On squarish windows The broken coast's waits behind the bar, straight over its own place.
    if (sun.star.under) assert.ok(Math.abs(bearing(sun.star.under) - bearing(sun.star.at)) < 1e-9);
  }
  assert.deepEqual(shows, ["The broken coast", "Over the fault"]);
  // The watch shows the clouds alone (index.js commitShotSky()).
  assert.equal(DIRECTED_SHOTS.watch[0].sun, undefined);
});

test("a shot that shows the sun stands under a plate that turns with it", () => {
  const plates = {};
  for (const { name, sun } of [
    ...Object.values(DIRECTED_SHOTS).flat(),
    ...COAST_SHOTS,
    FALLS_SHOT,
  ]) {
    if (!sun?.star) continue;
    plates[name] = sun.plate ?? "moon";
    // The plate's own turn from where it was lit to the shown sun (atmosphere.js followSun()):
    // the whole sky turns with it, but its fine window must still lie where the shot looks.
    const lit = PLATE_WINDOWS[plates[name]].sun,
      azimuth = bearing(sun.star.at);
    if (lit !== undefined) assert.ok(Math.abs(azimuth - lit) < 14, `${name}: ${azimuth}`);
  }
  assert.deepEqual(plates, {
    "The broken coast": "broken-coast",
    "Over the fault": "moon",
  });
  // The shared plate shows no sun: only shots that keep it out of frame may take it.
  assert.equal(PLATE_WINDOWS.moon.sun, undefined);
});

test("the clouds drift one way from each cut, ever slower, within a degree of the plate's own place", () => {
  const degrees = (s) => (cloudDrift(s) * 180) / Math.PI,
    hold = DIRECTED_SHOTS.watch[0].hold;
  assert.ok(Math.abs(degrees(0) + 0.6) < 1e-9 && Math.abs(degrees(hold)) < 0.1);
  for (let s = 0, last = Infinity; s < 300; s++) {
    const step = degrees(s + 1) - degrees(s);
    assert.ok(step > 0 && step < Math.min(last, 0.075), `${s}: ${step}`);
    assert.ok(degrees(s) <= 1);
    last = step;
  }
});

test("The watch's clouds grow from the cut, ever slower, each picture carried to meet the other", () => {
  assert.equal(cloudGrowth(-1), 0);
  assert.equal(cloudGrowth(0), 0);
  const hold = DIRECTED_SHOTS.watch[0].hold;
  assert.ok(cloudGrowth(hold) > 0.6, "most of it within the shot's own hold");
  assert.equal(cloudGrowth(CLOUD_GROWTH.seconds), 1);
  assert.equal(cloudGrowth(1e4), 1, "and it stays there");
  for (let s = 1; s < CLOUD_GROWTH.seconds; s++)
    assert.ok(cloudGrowth(s) - cloudGrowth(s - 1) > cloudGrowth(s + 1) - cloudGrowth(s));
  // Whole at both ends whatever a place's own time is: only the first picture, then only the later.
  const turned = (grow, own) => {
    const x = Math.min(
      1,
      Math.max(0, grow * (1 + CLOUD_GROWTH.stagger) - CLOUD_GROWTH.stagger * own),
    );
    return x * x * (3 - 2 * x);
  };
  for (const own of [0, 0.3, 1]) assert.deepEqual([turned(0, own), turned(1, own)], [0, 1]);
  assert.match(
    CLOUD_GLSL,
    /c=mix\(PLATE\(uCloudMap,cu-way\*uCloudGrow\),PLATE\(uCloudNext,cu\+way\*\(1\.-uCloudGrow\)\),turned\);\n\}else c=PLATE\(uCloudMap,cu\);/,
  );
  // Only the plates that grow have a way to go, and only The watch's a thin far sheet.
  for (const [key, { flow, far }] of Object.entries(PLATE_WINDOWS)) {
    const watch = key.startsWith("watch");
    assert.equal(flow > 0, watch, key);
    assert.equal(far > 0, watch, key);
  }
  const { most, pace } = CLOUD_FAR;
  assert.ok(most <= 0.25 && pace > 0);
});

test("the clouds billow a little, more where they stand near, and never leave their place", () => {
  const { layers, far, light } = CLOUD_ROLL;
  // Slopes past one would fold the picture over itself.
  assert.ok(layers.reduce((sum, { cell, swing }) => sum + (6 * swing) / cell, 0) < 0.3);
  assert.ok(layers.reduce((sum, { swing }) => sum + swing, 0) < 0.4);
  assert.ok(far < 0.5 && light <= 0.1);
  // The noise turns on its own clock: no two visits show the same shapes.
  for (const { turn } of layers) assert.ok((2 * Math.PI) / turn > 25);
  assert.match(CLOUD_GLSL, /vec3 roll=cloudRoll\(vec2\(a\*180\.,e\*90\.\)\);/);
});

// A texture as the loader hands it over, counting its release.
function plate() {
  const image = { close() {} };
  return { image, dispose() {} };
}

test("the sky opens on The watch's plate, fetches a deep-linked shot's own, and repeats none", async () => {
  const calls = [],
    uniforms = { uCloudMap: { value: null }, uCloudMix: { value: 0 } };
  const owner = createCloudPlate({
    uniforms,
    urls: Object.fromEntries(CLOUD_PLATES.map((key) => [key, key])),
    load: async (key) => {
      calls.push(key);
      return plate();
    },
  });
  owner.setEnabled(true);
  assert.equal(await owner.prepare(), true);
  assert.deepEqual(calls, ["watch"]);
  assert.equal(await owner.want("watch"), false, "already here");
  await owner.want("broken-coast");
  assert.equal(owner.commit("broken-coast"), true);
  assert.equal(owner.shown, "broken-coast");
  // Before the shared plate arrives, a shot without its own keeps The watch's sky.
  assert.equal(owner.commit("moon"), true);
  assert.equal(owner.shown, "watch");
  await owner.startBackground();
  assert.deepEqual(calls, ["watch", "broken-coast", "moon"]);
  assert.equal(owner.commit("moon"), true);
  assert.equal(owner.shown, "moon");
  owner.dispose();
});

test("an opening whose plate fails is held for one deadline, never a second request", async () => {
  const calls = [];
  const owner = createCloudPlate({
    uniforms: { uCloudMap: { value: null }, uCloudMix: { value: 0 } },
    urls: Object.fromEntries(CLOUD_PLATES.map((key) => [key, key])),
    load: async (key) => {
      calls.push(key);
      if (key === "watch") throw new Error("unavailable");
      return plate();
    },
  });
  owner.setEnabled(true);
  // As atmosphere.js prepareOpening() asks: the first plate, then the opening shot's own.
  assert.equal(await owner.prepare(), false);
  assert.equal(await owner.want("watch"), false);
  assert.deepEqual(calls, ["watch"]);
  assert.equal(owner.commit("watch"), false, "the sky's clear gradient stands");
  // A shot with a plate of its own still gets it.
  assert.equal(await owner.want("broken-coast"), true);
  assert.equal(owner.commit("broken-coast"), true);
  owner.dispose();
});
