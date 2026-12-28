import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector3 } from "three";
import {
  CLOUD_GLSL,
  cloudDrift,
  PLATE_WINDOWS,
  plateWarp,
  SUN_SCATTER,
} from "../src/scene/clouds.js";
import { CLOUD_PLATES, createCloudPlate } from "../src/scene/cloud-plate.js";
import { DIRECTED_SHOTS, EVENING_SUN, resolveDirectedShot } from "../src/scene/directed-shots.js";
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";
import { PLAIN_SHOTS, plainUniforms, setPlainShot } from "../src/scene/plain-ground.js";
import { source } from "./support/code.mjs";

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
  assert.deepEqual(Object.keys(PLATE_WINDOWS), CLOUD_PLATES);
  for (const key of CLOUD_PLATES) {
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
        assert.ok(map(x) - map(x - 0.002) < 0.04, `${key}: tears at ${x}`);
      }
    }
    assert.ok(Math.abs(across(half / 180) - share) < 1e-9, key);
    assert.ok(Math.abs(up(alt[1] / 90) - band[0] - band[1]) < 1e-9, key);
  }
});

const bearing = ([x, , z]) => (Math.atan2(z, x) * 180) / Math.PI;
const heightOf = ([x, y, z]) => (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI;

test("every shot that shows the sun shows it in the evening's one place", () => {
  // Root and lantern alone moves the disc, a little to the right, so that it shows past the
  // trunk's edge (the owner's evening of 2026-12-27, one sun): this much and no more.
  const ROOT_ALLOWANCE = 1.25;
  const treeShots = new Set(
    Object.values(DIRECTED_SHOTS)
      .flat()
      .map(({ name }) => name),
  );
  const shows = [];
  for (const { name, sun } of [...Object.values(DIRECTED_SHOTS).flat(), ...COAST_SHOTS]) {
    if (!sun) continue;
    // The falls keeps a light without a sun: that direction lies behind its lens, never in frame.
    if (!sun.star) {
      assert.equal(name, "The falls");
      continue;
    }
    shows.push(name);
    const off = bearing(sun.star.at) - bearing(EVENING_SUN.star.at);
    if (name === "Root and lantern") {
      assert.ok(off > 0 && off <= ROOT_ALLOWANCE, `${name}: ${off} degrees`);
      assert.ok(Math.abs(heightOf(sun.star.at) - heightOf(EVENING_SUN.star.at)) < 0.02, name);
    } else assert.deepEqual(sun.star.at, EVENING_SUN.star.at, name);
    assert.equal(sun.star.reach, EVENING_SUN.star.reach, `${name}: one size`);
    // Its path on the sea lies under it, never under another light's place.
    if (sun.road || treeShots.has(name))
      assert.ok(
        Math.abs(bearing(sun.road ?? sun.at) - bearing(EVENING_SUN.at)) < 12,
        `${name}: path`,
      );
    // On squarish windows The broken coast's waits behind the bar, straight over its own place.
    if (sun.star.under) assert.ok(Math.abs(bearing(sun.star.under) - bearing(sun.star.at)) < 1e-9);
  }
  assert.deepEqual(shows, [
    "Portrait",
    "Close-up",
    "Root and lantern",
    "The broken coast",
    "Over the fault",
  ]);
  // The watch shows the moon, and Lantern study neither (index.js commitShotSky()).
  for (const name of ["The watch", "Lantern study"])
    assert.equal(
      Object.values(DIRECTED_SHOTS)
        .flat()
        .find((shot) => shot.name === name).sun,
      undefined,
      name,
    );
});

test("Root and lantern shows its sun past the trunk's edge on phones turned sideways too", () => {
  const root = DIRECTED_SHOTS.tree.find(({ name }) => name === "Root and lantern"),
    sideways = resolveDirectedShot(root, 844, 390);
  // They look 5 degrees further left than the wide view, and there the trunk hid the whole disc.
  // It, its path on the sea and its glints on the sand all move right together, and the light stays.
  assert.equal(sideways.sun.at, root.sun.at);
  assert.equal(sideways.sun.plate, root.sun.plate);
  const glow = PLAIN_SHOTS["Root and lantern"].glow;
  for (const [own, wide] of [
    [sideways.sun.star.at, root.sun.star.at],
    [sideways.sun.road, root.sun.road],
    [sideways.sun.sand, glow],
  ]) {
    const by = bearing(own) - bearing(wide);
    assert.ok(by > 3.6 && by < 4, `${by} degrees`);
    assert.ok(Math.abs(heightOf(own) - heightOf(wide)) < 0.1, "at its height");
  }
  assert.equal(sideways.sun.star.reach, EVENING_SUN.star.reach);
  // An upright phone has the evening's own sun, whole in the open right of the trunk.
  assert.equal(resolveDirectedShot(root, 390, 844).sun, root.sun);
  const uniforms = plainUniforms();
  setPlainShot(uniforms, "Root and lantern", null, sideways.sun.sand);
  assert.deepEqual(uniforms.plainGlow.value.toArray(), [...sideways.sun.sand, glow[3]]);
  assert.equal(uniforms.plainGlowLimit.value, glow[4]);
  // The cut hands it over with the shot.
  assert.match(
    source("src/scene/index.js"),
    /setPlainShot\(plainGround, name, look, sun\?\.sand\);/,
  );
  setPlainShot(uniforms, "Root and lantern", null, root.sun.sand);
  assert.deepEqual(uniforms.plainGlow.value.toArray(), glow.slice(0, 4));
});

test("a shot that shows the sun stands under a plate that turns with it", () => {
  const plates = {};
  for (const { name, sun } of [...Object.values(DIRECTED_SHOTS).flat(), ...COAST_SHOTS]) {
    if (!sun?.star) continue;
    plates[name] = sun.plate ?? "moon";
    // The plate's own turn from where it was lit to the shown sun (atmosphere.js followSun()):
    // the whole sky turns with it, but its fine window must still lie where the shot looks.
    const lit = PLATE_WINDOWS[plates[name]].sun,
      azimuth = bearing(sun.star.at);
    if (lit !== undefined) assert.ok(Math.abs(azimuth - lit) < 14, `${name}: ${azimuth}`);
  }
  assert.deepEqual(plates, {
    Portrait: "moon",
    "Close-up": "close-up",
    "Root and lantern": "root-and-lantern",
    "The broken coast": "broken-coast",
    "Over the fault": "moon",
  });
  // The shared plate shows no sun: only shots that keep it out of frame may take it.
  assert.equal(PLATE_WINDOWS.moon.sun, undefined);
});

test("the clouds drift calmly and never far", () => {
  assert.equal(cloudDrift(0), 0);
  let fastest = 0;
  for (let s = 0; s < 600; s++) {
    assert.ok(Math.abs(cloudDrift(s)) <= Math.PI / 180 + 1e-12);
    fastest = Math.max(fastest, Math.abs(cloudDrift(s + 1) - cloudDrift(s)));
  }
  assert.ok((fastest * 180) / Math.PI < 0.022, "under a fiftieth of a degree a second");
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
  await owner.want("close-up");
  assert.equal(owner.commit("close-up"), true);
  assert.equal(owner.shown, "close-up");
  // Before the shared plate arrives, a shot without its own keeps The watch's sky.
  assert.equal(owner.commit("moon"), true);
  assert.equal(owner.shown, "watch");
  await owner.startBackground();
  assert.deepEqual(calls, ["watch", "close-up", "moon", "broken-coast", "root-and-lantern"]);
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
  assert.equal(await owner.want("close-up"), true);
  assert.equal(owner.commit("close-up"), true);
  owner.dispose();
});
