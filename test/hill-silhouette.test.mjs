import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import {
  ClampToEdgeWrapping,
  CustomBlending,
  FrontSide,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ZeroFactor,
} from "three";
import {
  createHillGeometry,
  createHillSilhouette,
  createRangeGeometry,
  HILL,
  HILL_PROFILE,
  OPEN_SEA,
  RANGE_MIST,
  RANGE_MIST_SHAPE,
  rangeColumns,
  RANGES,
  TERRAIN_HORIZON,
} from "../src/scene/hill-silhouette.js";
import { FILM_TONE_UNIFORM, HORIZON_AIR_UNIFORM } from "../src/scene/film-light.js";
import { FILM_SKY_GLSL } from "../src/scene/estate-sky.js";
import { RANGE_RECORD } from "./support/ranges.mjs";

const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const groundHeight = (x, z) => 1.2 * Math.sin(0.05 * x) + 0.8 * Math.cos(0.04 * z);
const TIERS = Object.keys(RANGES.tiers);
const stripFile = (tier) =>
  new URL(
    `../images/materials/ranges${tier === "balanced" ? "-balanced" : ""}.webp`,
    import.meta.url,
  );
const flush = async () => {
  for (let n = 0; n < 12; n++) await Promise.resolve();
};

test("the real-elevation profile is a normalized, non-trivial circular sample set", () => {
  assert.ok(HILL_PROFILE.length >= 24);
  for (const v of HILL_PROFILE) assert.ok(v >= 0 && v <= 1);
  assert.ok(Math.max(...HILL_PROFILE) > 0.5, "profile should have real relief, not a flat line");
  assert.ok(Math.min(...HILL_PROFILE) < Math.max(...HILL_PROFILE) * 0.5);
});

test("the hill ring is continuous with the walkable terrain at its inner edge and rises smoothly outward", () => {
  const geometry = createHillGeometry({ groundHeight });
  const p = geometry.attributes.position;
  const cols = HILL.radialSegments + 1;
  // Inner ring (ring 0) must sit exactly on groundHeight — the same function
  // the walkable terrain uses — so there is no seam where the two meet.
  for (let seg = 0; seg <= HILL.radialSegments; seg++) {
    const x = p.getX(seg),
      z = p.getZ(seg),
      y = p.getY(seg);
    near(y, groundHeight(x, z));
    near(Math.hypot(x, z), HILL.innerRadius, 1e-3);
  }
  // Outer ring sits at outerRadius, and every vertex on the mesh stays within
  // [innerRadius, outerRadius] — no geometry escapes the intended band.
  const outerRow = HILL.ringSegments * cols;
  for (let seg = 0; seg <= HILL.radialSegments; seg++) {
    const i = outerRow + seg;
    near(Math.hypot(p.getX(i), p.getZ(i)), HILL.outerRadius, 1e-3);
  }
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i));
    assert.ok(r >= HILL.innerRadius - 1e-3 && r <= HILL.outerRadius + 1e-3);
  }
  geometry.dispose();
});

test("innerRadius clears the directed shots' widest camera distance with margin", () => {
  // "Under the branches", the widest low wide-angle shot, puts the camera at
  // roughly radius 116 from the origin — a camera inside the ring's own
  // footprint previously rendered as a solid dark wedge filling the frame.
  const widestShotCameraDistance = 116;
  assert.ok(HILL.innerRadius > widestShotCameraDistance * 1.1);
});

test("createHillSilhouette builds a visible, shadow-free mesh and disposes cleanly", () => {
  const hill = createHillSilhouette({ groundHeight });
  assert.equal(hill.mesh.name, "hill-silhouette");
  assert.equal(hill.mesh.castShadow, false);
  assert.equal(hill.mesh.receiveShadow, false);
  assert.equal(hill.mesh.visible, true);
  let geometryDisposed = 0,
    materialDisposed = 0;
  hill.mesh.geometry.addEventListener("dispose", () => geometryDisposed++);
  hill.mesh.material.addEventListener("dispose", () => materialDisposed++);
  assert.equal(hill.dispose(), true);
  assert.equal(hill.dispose(), false);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.equal(hill.mesh.parent, null);
});

test("custom radii and amplitude are honoured by the geometry factory", () => {
  const geometry = createHillGeometry({
    groundHeight,
    innerRadius: 40,
    outerRadius: 60,
    amplitude: 5,
    radialSegments: 16,
    ringSegments: 2,
  });
  const p = geometry.attributes.position;
  assert.equal(p.count, 17 * 3);
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i));
    assert.ok(r >= 40 - 1e-3 && r <= 60 + 1e-3);
    assert.ok(p.getY(i) <= 5 + 1e-3);
  }
  geometry.dispose();
});

// The film's mountains: one picture strip on a cylinder about the lens.
test("each tier's strip is the recorded picture, within its size, bytes and texture memory", async () => {
  assert.deepEqual(TIERS, ["high", "balanced"]);
  for (const tier of TIERS) {
    const { size, bytes } = RANGES.tiers[tier],
      file = await readFile(stripFile(tier));
    assert.ok(file.length <= bytes, `${tier} strip is ${file.length} bytes; limit ${bytes}`);
    // The skyline and columns the tests project are this very file's.
    assert.equal(createHash("sha256").update(file).digest("hex"), RANGE_RECORD[tier].sha256);
    // WebP, extended with alpha: 24-bit width and height less one from byte 24.
    assert.equal(file.toString("latin1", 8, 16), "WEBPVP8X");
    assert.ok(file[20] & 0x10, "carries its cover");
    assert.deepEqual([file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1], [...size]);
    // With its mipmaps, a third more.
    assert.ok((size[0] * size[1] * 4 * 4) / 3 <= 4.2e6, `${tier} texture memory`);
  }
});

test("the strip's columns are the ones its picture was packed with, on both tiers", () => {
  for (const tier of TIERS) {
    const columns = rangeColumns(tier),
      packed = RANGE_RECORD[tier].columns;
    assert.equal(columns.length, packed.length);
    columns.forEach(([azimuth, share], i) => {
      near(azimuth, packed[i][0], 1e-9);
      near(share, packed[i][1], 1e-6);
    });
    assert.deepEqual(columns[0], [RANGES.azimuth[0], 0]);
    assert.deepEqual(columns.at(-1), [RANGES.azimuth[1], 1]);
  }
});

test("both strips carry one skyline, inside the picture", () => {
  const [high, balanced] = TIERS.map((tier) => RANGE_RECORD[tier].skyline),
    gaps = [];
  high.forEach(([azimuth, elevation], i) => {
    const other = balanced[i][1];
    if (elevation === null || other === null)
      // The land runs out only where the coast begins.
      return assert.ok(
        azimuth < RANGES.azimuth[0] + RANGES.coast || azimuth > RANGES.azimuth[1] - RANGES.coast,
        `no land at ${azimuth}`,
      );
    assert.ok(elevation < RANGES.altitude[1] && elevation > RANGES.altitude[0]);
    gaps.push(Math.abs(elevation - other));
  });
  gaps.sort((a, b) => a - b);
  assert.ok(gaps[Math.floor(gaps.length * 0.95)] < 0.15, "the tiers agree on the skyline");
});

test("the cylinder faces the lens all the way round: the land to the strip's top, the sea's arc to eye level", () => {
  const rad = Math.PI / 180,
    [from, to] = RANGES.azimuth;
  for (const tier of TIERS) {
    const geometry = createRangeGeometry(tier),
      { position: p, uv } = geometry.attributes,
      index = geometry.index.array;
    let span = 0;
    for (let v = 0; v < p.count; v++) {
      near(Math.hypot(p.getX(v), p.getZ(v)), RANGES.radius, 1e-3);
      const elevation = Math.atan2(p.getY(v), RANGES.radius) / rad,
        azimuth = (Math.atan2(p.getZ(v), p.getX(v)) / rad + 360) % 360,
        land = azimuth > from + 0.01 || azimuth < to - 360 - 0.01;
      if (v % 2 === 0) near(elevation, -20, 1e-3);
      else if (land) near(elevation, RANGES.altitude[1], 1e-3);
      // The plain stands under the land, and gives way over RANGES.coast at both its ends.
      const inside = Math.min((azimuth - from + 360) % 360, (to - azimuth + 360) % 360);
      near(uv.getY(v), land ? Math.min(1, inside / RANGES.coast) : 0, 1e-4);
    }
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [
        p.getX(index[t + k]),
        p.getY(index[t + k]),
        p.getZ(index[t + k]),
      ]);
      const u = b.map((v, k) => v - a[k]),
        w = c.map((v, k) => v - a[k]);
      const nx = u[1] * w[2] - u[2] * w[1],
        nz = u[0] * w[1] - u[1] * w[0];
      assert.ok(nx * a[0] + nz * a[2] < 0, `triangle ${t / 3} faces away`);
      if (t % 6 === 0) {
        const turn = Math.atan2(b[2], b[0]) - Math.atan2(a[2], a[0]);
        span += (turn / rad + 360) % 360;
      }
    }
    near(span, 360, 1e-3);
    geometry.dispose();
  }
});

test("the ranges stand inside the camera's far plane", async () => {
  const window = { BabelSite: {} };
  vm.runInNewContext(await readFile(new URL("../src/scene/world.js", import.meta.url), "utf8"), {
    window,
  });
  const { CAMERA_FAR } = window.BabelSite.scene.WORLD;
  assert.ok(RANGES.radius / Math.cos((20 * Math.PI) / 180) < CAMERA_FAR);
});

const strip = () => {
  const events = [];
  return {
    events,
    dispose: () => events.push("dispose"),
    image: { close: () => events.push("close") },
  };
};
function hillWith(options = {}) {
  const requests = [],
    statuses = [];
  const hill = createHillSilhouette({
    groundHeight,
    tier: "high",
    scheduleTimeout: (task, ms) => ({ task, ms }),
    cancelTimeout() {},
    onStatus: (status) => statuses.push(status),
    load: (url, signal, limits) =>
      new Promise((resolve, reject) => requests.push({ url, signal, limits, resolve, reject })),
    ...options,
  });
  return { hill, requests, statuses, land: () => hill.mesh.material.uniforms.uLand.value };
}

test("the strip is asked for only once the film is on and the scene has been revealed", async () => {
  for (const tier of [...TIERS, null]) {
    const { hill, requests, statuses } = hillWith({ tier });
    hill.setFilmTreatment(true);
    hill.update({ cut: true });
    await flush();
    assert.equal(requests.length, 0, "nothing of it before the reveal");
    assert.equal(hill.ready, null);
    assert.equal(hill.mesh.visible, true, "the plain's air already stands");
    hill.setRevealed();
    await flush();
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, tier === "high" ? /\/ranges\.webp$/ : /\/ranges-balanced\.webp$/);
    assert.equal(requests[0].limits, RANGES.tiers[tier ?? "balanced"]);
    assert.deepEqual(statuses, ["loading"]);
    hill.setFilmTreatment(false);
    hill.setFilmTreatment(true);
    hill.setRevealed();
    await flush();
    assert.equal(requests.length, 1, "requested once");
    hill.dispose();
  }
  const { hill, requests } = hillWith();
  hill.setRevealed();
  await flush();
  assert.equal(requests.length, 0, "the plain estate asks for no ranges");
  hill.setFilmTreatment(true);
  await flush();
  assert.equal(requests.length, 1);
  hill.dispose();
});

test("the strip lands whole on a cut or in a still picture, and fades in anywhere else", async () => {
  for (const [frame, whole] of [
    [{ cut: true }, true],
    [{ still: true }, true],
    [{ deltaSeconds: RANGES.fade / 4 }, false],
  ]) {
    let redraws = 0;
    const { hill, requests, statuses, land } = hillWith({ invalidate: () => redraws++ });
    hill.setFilmTreatment(true);
    hill.setRevealed();
    await flush();
    hill.update({ cut: true });
    assert.equal(land(), 0, "clean sky until it is here");
    const texture = strip();
    requests[0].resolve(texture);
    await hill.ready;
    assert.deepEqual(statuses, ["loading", "ready"]);
    assert.equal(redraws, 1);
    assert.equal(hill.mesh.material.uniforms.uRanges.value, texture);
    assert.equal(land(), 0, "never a pop as it arrives");
    hill.update(frame);
    if (whole) assert.equal(land(), 1);
    else {
      near(land(), 0.25);
      for (let i = 0; i < 4; i++) hill.update(frame);
      assert.equal(land(), 1);
    }
    hill.dispose();
    assert.deepEqual(texture.events, ["dispose", "close"]);
  }
});

test("a strip that fails, is late or arrives after disposal leaves clean sky", async () => {
  const failed = hillWith();
  failed.hill.setFilmTreatment(true);
  failed.hill.setRevealed();
  await flush();
  failed.requests[0].reject(new Error("offline"));
  await failed.hill.ready;
  assert.deepEqual(failed.statuses, ["loading", "fallback"]);
  failed.hill.update({ cut: true });
  assert.equal(failed.land(), 0);
  failed.hill.dispose();

  const timers = [];
  const late = hillWith({ scheduleTimeout: (task, ms) => timers.push([task, ms]) });
  late.hill.setFilmTreatment(true);
  late.hill.setRevealed();
  await flush();
  assert.equal(timers[0][1], RANGES.timeout);
  timers[0][0]();
  assert.equal(late.requests[0].signal.aborted, true);
  const texture = strip();
  late.requests[0].resolve(texture);
  await late.hill.ready;
  assert.deepEqual(texture.events, ["dispose", "close"]);
  assert.deepEqual(late.statuses, ["loading", "fallback"]);
  late.hill.dispose();

  const gone = hillWith();
  gone.hill.setFilmTreatment(true);
  gone.hill.setRevealed();
  await flush();
  gone.hill.dispose();
  assert.equal(gone.requests[0].signal.aborted, true);
  const orphan = strip();
  gone.requests[0].resolve(orphan);
  await gone.hill.ready;
  assert.deepEqual(orphan.events, ["dispose", "close"]);
  assert.deepEqual(gone.statuses, ["loading"], "a disposed scene hears nothing more");
});

test("the strip loads through the sky plates' own reader, clamped at its ends", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap"),
    fetched = [],
    nativeFetch = globalThis.fetch;
  const { size } = RANGES.tiers.balanced;
  const bytes = await readFile(stripFile("balanced"));
  globalThis.createImageBitmap = async () => ({ width: size[0], height: size[1], close() {} });
  globalThis.fetch = async (url) => {
    fetched.push(url);
    return new Response(bytes, { headers: { "content-type": "image/webp" } });
  };
  const hill = createHillSilhouette({ groundHeight, tier: "balanced" });
  try {
    hill.setFilmTreatment(true);
    hill.setRevealed();
    await hill.ready;
    const texture = hill.mesh.material.uniforms.uRanges.value;
    assert.deepEqual(fetched, ["/images/materials/ranges-balanced.webp"]);
    assert.ok(texture, "the delivered file passes the reader's limits");
    assert.equal(texture.wrapS, ClampToEdgeWrapping);
    assert.equal(texture.wrapT, ClampToEdgeWrapping);
  } finally {
    hill.dispose();
    globalThis.fetch = nativeFetch;
    if (previous) Object.defineProperty(globalThis, "createImageBitmap", previous);
    else delete globalThis.createImageBitmap;
  }
});

test("the film swaps the ring for the ranges and gives it back, and frees both", () => {
  const { hill } = hillWith(),
    { geometry, material } = hill.mesh;
  hill.setFilmTreatment(true);
  const film = { geometry: hill.mesh.geometry, material: hill.mesh.material };
  assert.notEqual(film.geometry, geometry);
  assert.equal(hill.mesh.frustumCulled, false, "it surrounds the camera");
  assert.equal(hill.mesh.renderOrder, RANGES.renderOrder);
  hill.setFilmTreatment(false);
  assert.equal(hill.mesh.geometry, geometry);
  assert.equal(hill.mesh.material, material);
  assert.equal(hill.mesh.frustumCulled, true);
  assert.equal(hill.mesh.renderOrder, 0);
  hill.setFilmTreatment(true);
  assert.equal(hill.mesh.material, film.material, "kept");
  let freed = 0;
  for (const part of [geometry, material, film.geometry, film.material])
    part.addEventListener("dispose", () => freed++);
  hill.dispose();
  assert.equal(freed, 4);
  assert.equal(hill.setFilmTreatment(true), false);
});

test("the strip draws behind everything over the sky, shown as the clouds are, with one read of its picture", () => {
  const { hill } = hillWith({ skyRadius: 130 });
  hill.setFilmTreatment(true);
  const { material } = hill.mesh,
    { vertexShader, fragmentShader } = material;
  // It rides the lens on the far plane, so every nearer surface hides it.
  assert.match(vertexShader, /cameraPosition\+position/);
  assert.match(vertexShader, /gl_Position\.z=gl_Position\.w;/);
  assert.equal(material.depthTest, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.side, FrontSide);
  assert.ok(RANGES.renderOrder < 0, "before the estate's own transparent surfaces");
  // Premultiplied over the sky; the target's alpha, the sky's depth layer, stays, so the grade
  // shows the picture as it is.
  assert.equal(material.transparent, true);
  assert.equal(material.blending, CustomBlending);
  assert.equal(material.blendSrc, OneFactor);
  assert.equal(material.blendDst, OneMinusSrcAlphaFactor);
  assert.equal(material.blendSrcAlpha, ZeroFactor);
  assert.equal(material.blendDstAlpha, OneFactor);
  assert.equal(fragmentShader.match(/texture2D\(uRanges/g).length, 1);
  // Its haze turns to the sky this very page draws, on every tier; the plain's air passes the
  // shot's tone once, here.
  assert.ok(fragmentShader.includes(FILM_SKY_GLSL));
  // The picture's faint outermost pixels take the land's own hue at their own light.
  near(0.2126 * RANGES.rim[0] + 0.7152 * RANGES.rim[1] + 0.0722 * RANGES.rim[2], 1, 0.03);
  assert.match(
    fragmentShader,
    /land\.rgb=mix\(dot\(land\.rgb,.*\),land\.rgb,smoothstep\(0\.,\.5,land\.a\)\);/,
  );
  assert.match(
    fragmentShader,
    /land\.rgb\*=mix\(vec3\(1\.\),filmSky\(.*\)\/filmSky\(max\(d\.y,0\.\)\),0\.7\);/,
  );
  assert.equal(fragmentShader.match(/filmTone\(c\)/g).length, 1);
  assert.equal(material.uniforms.uTone, FILM_TONE_UNIFORM);
  assert.equal(material.uniforms.uAir, HORIZON_AIR_UNIFORM);
  assert.equal(material.uniforms.uSea, OPEN_SEA);
  // A shot's low mist on the plain, shared with the ground's (mud-ground.js slateCalmFor()).
  assert.equal(material.uniforms.uMist, RANGE_MIST);
  assert.deepEqual({ ...RANGE_MIST.value }, { x: 0, y: 0, z: 0, w: 0 }, "off by default");
  assert.ok(RANGE_MIST_SHAPE.floor < 0 && RANGE_MIST_SHAPE.top > 0 && RANGE_MIST_SHAPE.top < 0.05);
  hill.dispose();
});

test("the shared horizon slate reads as distant ground: lighter than a void, below the phone tier's lit slate", () => {
  const [r, g, b] = TERRAIN_HORIZON.match(/^vec3\(([\d.]+),([\d.]+),([\d.]+)\)$/)
    .slice(1)
    .map(Number);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // The post chain writes shader values without an sRGB encode. At luma .0375
  // the plain past the foothills showed as a near-black band (about 9/255),
  // darker than the lit slate. Matched captures put
  // luma .08 level with balanced's darker lit slate at the frame edges, where
  // the terrain edge dissolved on phones.
  assert.ok(luma > 0.055 && luma < 0.075, `horizon luma ${luma}`);
  assert.ok(b >= r && b - r <= 0.02, "a cool, near-neutral slate rather than a blue veil");
});

test("one moon key: the scene's key light, the sky's glow and the ground's occlusion", async () => {
  const text = (file) => readFile(new URL(`../src/scene/${file}`, import.meta.url), "utf8");
  const unit = (v) => v.map((c) => c / Math.hypot(...v));
  // The authority is the scene's key light: rendering.js places its sun
  // DirectionalLight at index.js lightingConfig.directionalPosition over a
  // target left at the origin (three's default), and focusFilmShadow moves both
  // by the same offset (scene-rendering.test), so the key (toward the light)
  // is that position, normalised. The visible orb (WORLD.SUN_POSITION) is not
  // the key and is not tied here.
  const index = await text("index.js");
  const position = index
    .match(/directionalPosition:\s*\{\s*x:\s*([\d.-]+),\s*y:\s*([\d.-]+),\s*z:\s*([\d.-]+),?\s*\}/)
    .slice(1)
    .map(Number);
  const key = unit(position);
  const rendering = await text("rendering.js");
  assert.match(
    rendering,
    /sunLight\.position\.set\(\s*lighting\.directionalPosition\.x,\s*lighting\.directionalPosition\.y,\s*lighting\.directionalPosition\.z,?\s*\);/,
  );
  assert.equal(
    (rendering.match(/sunLight\.target\.position\.\w+\(/g) ?? []).join(","),
    "sunLight.target.position.clone(,sunLight.target.position.copy(,sunLight.target.position.copy(",
    "the target only saved, restored or moved with the light",
  );
  const { DirectionalLight } = await import("three");
  assert.deepEqual(new DirectionalLight().target.position.toArray(), [0, 0, 0]);
  // world.js SUN_DIRECTION, which the sky's glow reads, points the same way.
  const window = { BabelSite: {} };
  vm.runInNewContext(await text("world.js"), { window });
  const { SUN_DIRECTION } = window.BabelSite.scene.WORLD;
  unit([...SUN_DIRECTION]).forEach((c, i) => near(c, key[i], 1e-12));
  // The ground: the key the roots' occlusion is baked along (terrain-build.js).
  const { KEY_LIGHT } = await import("../src/scene/terrain-build.js");
  KEY_LIGHT.forEach((c, i) => near(c, key[i], 1e-12));
});
