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
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";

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

test("a plate that shows its sun was lit from that shot's sun", () => {
  const lit = [];
  for (const { name, sun } of [...Object.values(DIRECTED_SHOTS).flat(), ...COAST_SHOTS]) {
    if (!sun?.plate) continue;
    lit.push(sun.plate);
    const [x, , z] = sun.at,
      azimuth = (Math.atan2(z, x) * 180) / Math.PI;
    // Within the parallax from the lens, which the plate's turn takes up (atmosphere.js followSun()).
    assert.ok(Math.abs(azimuth - PLATE_WINDOWS[sun.plate].sun) < 3, `${name}: ${azimuth}`);
  }
  assert.deepEqual(lit.sort(), ["broken-coast", "close-up", "root-and-lantern"]);
  assert.equal(PLATE_WINDOWS.moon.sun, undefined, "the shared key is never in frame");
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
