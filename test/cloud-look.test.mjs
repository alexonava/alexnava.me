import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Vector3 } from "three";
import {
  CLOUD_LOOKS,
  cloudDrift,
  LOOK_GLOW,
  PLATE_WINDOWS,
  plateWarp,
  readCloudLook,
} from "../src/scene/cloud-look.js";
import {
  CLOUD_PLATE_BALANCED_LIMITS,
  CLOUD_PLATE_LIMITS,
  CLOUD_PLATES,
  cloudLookPlates,
  createCloudPlate,
} from "../src/scene/cloud-plate.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import { CLOUD_PLATE_GLSL, createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";

const KEYS = ["watch", ...CLOUD_PLATES];
const file = (look, key, tier) =>
  new URL(
    `../images/materials/cloud-${look}-${key}${tier === "balanced" ? "-balanced" : ""}.webp`,
    import.meta.url,
  );
const total = async (look, tier) => {
  let bytes = 0;
  for (const key of KEYS) bytes += (await readFile(file(look, key, tier))).byteLength;
  return bytes;
};

test("blend is the sky unless the address names another look", () => {
  assert.deepEqual(CLOUD_LOOKS, ["blend", "film", "photoreal", "painted"]);
  for (const search of ["", "?quality=high", "?clouds=", "?clouds=unknown", "?clouds=Film"])
    assert.equal(readCloudLook(search), "blend", search);
  for (const look of CLOUD_LOOKS) assert.equal(readCloudLook(`?quality=high&clouds=${look}`), look);
});

test("a path-traced look replaces the cel field, and painted is the cel sky alone", () => {
  const config = { sunDirection: new Vector3(0, 1, 0), shellOpacity: 0.52 };
  for (const look of CLOUD_LOOKS) {
    const material = createEstateSkyMaterial(config, null, look),
      shader = material.fragmentShader,
      painted = look === "painted";
    assert.equal(shader.includes(CLOUD_PLATE_GLSL), painted, look);
    assert.equal(shader.includes("cloudCol"), painted, look);
    assert.equal(shader.includes("uPlateSun.w"), !painted, look);
    assert.equal("uPlateTurn" in material.uniforms, !painted, look);
    // The night's nebula never shows among real clouds.
    assert.equal(shader.includes("col+=nebula("), painted, look);
    if (!painted) assert.ok(shader.includes(`exp(-away/${LOOK_GLOW[look][1].toFixed(1)})`));
    // Balanced braces: the block swapped whole.
    assert.equal(shader.split("{").length, shader.split("}").length, look);
    material.dispose();
  }
});

test("each plate's window keeps the whole sky, in order, with its pixels where its shot looks", () => {
  assert.deepEqual(Object.keys(PLATE_WINDOWS), KEYS);
  for (const key of KEYS) {
    const { turn, rise, top } = plateWarp(key),
      { share, half, alt, band } = PLATE_WINDOWS[key];
    // The shader's own two maps (CLOUD_LOOK_GLSL): azimuth from the middle, and altitude.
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
    // Within the parallax from the lens, which the plate's turn takes up (index.js followSun()).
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

test("every look's plates are RGBA within the decode limits, and blend is the lightest set", async () => {
  for (const look of ["blend", "film", "photoreal"])
    for (const [tier, limits] of [
      ["high", CLOUD_PLATE_LIMITS],
      ["balanced", CLOUD_PLATE_BALANCED_LIMITS],
    ])
      for (const key of KEYS) {
        const data = await readFile(file(look, key, tier)),
          name = `${look} ${key} ${tier}`;
        assert.ok(data.byteLength <= limits.bytes, name);
        assert.equal(data.toString("ascii", 12, 16), "VP8X", name);
        assert.ok(data[20] & 16, `${name}: alpha`);
        const width = data.readUIntLE(24, 3) + 1,
          height = data.readUIntLE(27, 3) + 1;
        assert.ok(width * height <= limits.pixels, name);
        assert.ok(width <= (tier === "high" ? 4096 : 2048), name);
      }
  for (const tier of ["high", "balanced"]) {
    const blend = await total("blend", tier);
    assert.ok(blend <= (await total("photoreal", tier)), tier);
    assert.ok(blend <= (await total("film", tier)), tier);
  }
});

// A texture as the loader hands it over, counting its release.
function plate() {
  const image = { close() {} };
  return { image, dispose() {} };
}

test("a look opens on The watch's plate, fetches a deep-linked shot's own, and repeats none", async () => {
  assert.deepEqual(cloudLookPlates("blend").plates, KEYS);
  const calls = [],
    uniforms = { uCloudMap: { value: null }, uCloudMix: { value: 0 } };
  const owner = createCloudPlate({
    uniforms,
    plates: KEYS,
    urls: Object.fromEntries(KEYS.map((key) => [key, key])),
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
  assert.deepEqual(calls, ["watch", "close-up", "moon", "root-and-lantern", "broken-coast"]);
  assert.equal(owner.commit("moon"), true);
  assert.equal(owner.shown, "moon");
  owner.dispose();
});
