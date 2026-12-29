// The sky shell, its text guard and clock, and the sun.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  Group,
  PerspectiveCamera,
  Quaternion,
  Vector3,
  AdditiveBlending,
  BoxGeometry,
  Color,
  CustomBlending,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoBlending,
  NormalBlending,
  Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SrcAlphaFactor,
  ZeroFactor,
} from "three";
import {
  createSolarBody,
  SOLAR_GLOW_RADIUS,
  SOLAR_LOOK,
  SOLAR_RADIUS,
} from "../src/scene/solar-body.js";
import { DEPTH_LAYER, SKY_CODE, STAR_LAYER } from "../src/scene/depth-layers.js";
import { createSceneAtmosphere } from "../src/scene/atmosphere.js";
import {
  CLOUD_TEXT_GLSL,
  CLOUD_TEXT_REACH,
  createEstateSkyMaterial,
  FILM_SKY_GLSL,
  GOLDEN_SKY,
} from "../src/scene/estate-sky.js";
import { CLOUD_GLSL, cloudDrift, PLATE_WINDOWS } from "../src/scene/clouds.js";
import { MIST_UNIFORMS, setMistLights } from "../src/scene/drifting-mist.js";
import { createFilmScene } from "../src/scene/film-scene.js";
import { DIRECTED_SHOTS, resolveDirectedShot, shotStar } from "../src/scene/directed-shots.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";
import { flat, source } from "./support/code.mjs";

test("the star's two parts and its resources survive repeated transitions", () => {
  const parent = new Group(),
    camera = new PerspectiveCamera();
  camera.position.set(0, 2, 20);
  camera.lookAt(0, 0, 0);
  const controller = createSolarBody({
    parent,
    camera,
    position: new Vector3(-85, 55, -29),
  });
  const objects = [];
  controller.root.traverse((o) => {
    if (o.isMesh) objects.push(o);
  });
  const disc = objects.find((o) => o.name === "solar-disc"),
    glow = objects.find((o) => o.name === "solar-glow");
  // The star's light and the sphere that writes its depth: no surface, loops or lens streak
  // (a clipped disc shows none).
  assert.deepEqual(objects.map((o) => o.name).sort(), ["solar-disc", "solar-glow"]);
  assert.deepEqual(controller.root.position.toArray(), [-85, 55, -29]);
  assert.equal(disc.geometry.parameters.radius, SOLAR_RADIUS);
  assert.equal(disc.material.depthWrite, true);
  // The light goes down before the depth, which would cut it off at the limb.
  assert.ok(glow.renderOrder < disc.renderOrder);
  assert.ok(objects.every((o) => o.material.depthTest && !o.castShadow));
  const resources = objects.flatMap((o) => [o.geometry, o.material]),
    counts = resources.map(() => 0);
  resources.forEach((r, i) => r.addEventListener("dispose", () => counts[i]++));
  assert.equal(controller.dispose(), true);
  assert.equal(controller.dispose(), false);
  assert.equal(parent.children.length, 0);
  assert.deepEqual(
    objects.flatMap((o, i) => (counts[2 * i] === 1 && counts[2 * i + 1] === 1 ? [] : [o.name])),
    [],
    "each part's geometry and material is disposed once",
  );
  assert.equal(controller.update({ elapsedSeconds: 20 }), false);
});

// The star's light r radii from its centre on screen, as solar-body.js draws it at a tier's
// camera white, and the aureole's part the lens carries on (postprocess.js lensFlare()).
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const toward = (from, to, t) => from.map((v, i) => v + (to[i] - v) * t);
function solarAureole(h, L = SOLAR_LOOK) {
  const k = 1 + h / L.aureole[1],
    fade = 1 - smooth(L.reach / 2 - 1, L.reach - 1, h);
  return toward(L.outer, L.inner, 1 / k).map((c) => ((c * L.aureole[0]) / (k * k)) * fade);
}
function solarLight(r, white, L = SOLAR_LOOK) {
  const mu = Math.sqrt(Math.max(1 - r * r, 0)),
    h = Math.max(r - 1, 0),
    w = 1 + h / L.wing[1],
    near = smooth(1 - 3 * L.soft, 1, r) * (1 - smooth(L.near[0], L.near[1], r)),
    aureole = solarAureole(h, L),
    wing = toward(L.outer, L.inner, 1 / w).map((c) => (c * L.wing[0]) / w ** 3);
  return [0, 1, 2].map((i) => {
    const light =
      L.exposure * L.color[i] * (1 - L.limb[i] * (1 - mu)) * (1 - smooth(-L.soft, L.soft, r - 1)) +
      (aureole[i] + wing[i]) * near;
    return light / Math.sqrt(Math.sqrt(1 + (light / white[i]) ** 4));
  });
}
const lensAureole = (r, L = SOLAR_LOOK) =>
  solarAureole(Math.max(r - 1, 0), L).map((c) => c * smooth(L.near[0], L.near[1], r));

test("the star is a camera's: a clipped pale gold core, a redder limb, a soft edge and a tight glow", () => {
  assert.ok(Object.isFrozen(SOLAR_LOOK) && Object.isFrozen(SOLAR_LOOK.hold));
  const { color, limb, inner, outer, near, reach, plane, hold, exposure } = SOLAR_LOOK;
  for (const white of Object.values(SOLAR_LOOK.white)) {
    // Far past the exposure: the core clips flat at the camera's white, a pale gold; the limb
    // loses more of each channel past red, so it is dimmer and redder.
    for (const i of [0, 1, 2]) assert.ok(exposure * color[i] >= 3 * white[i], `channel ${i}`);
    assert.ok(white[0] > white[1] && white[1] > white[2]);
    assert.ok(limb[0] < limb[1] && limb[1] < limb[2]);
    const core = solarLight(0, white),
      mid = solarLight(0.6, white);
    for (const i of [0, 1, 2]) {
      assert.ok(Math.abs(mid[i] - core[i]) < 0.01 * core[i], "flat, clipped");
      assert.ok(core[i] > 0.95 * white[i] && core[i] <= white[i]);
    }
    // Overexposed, the clipped light spreads a little past the limb, then falls away warm: where
    // its red has halved, it is still red over green over blue.
    let edge = 1;
    while (solarLight(edge, white)[0] > white[0] / 2) edge += 0.005;
    assert.ok(edge > 1 && edge < 1.5, `halved at ${edge.toFixed(3)} radii`);
    const fall = solarLight(edge, white);
    assert.ok(fall[0] > fall[1] && fall[1] > fall[2], "a warm edge");
    // The glow warms as it goes, and the light falls off past the limb with no ring: never
    // rising again, the star's part and the lens's together, out to the aureole's reach, where
    // it is gone. The star's part has ended by the end of `near`, the lens's starts there.
    assert.ok(inner[1] > outer[1] && inner[2] > outer[2]);
    let previous = solarLight(1, white).map((c, i) => c + lensAureole(1)[i]);
    for (let r = 1.01; r <= reach + 0.2; r += 0.01) {
      const total = solarLight(r, white).map((c, i) => c + lensAureole(r)[i]);
      total.forEach((c, i) => assert.ok(c <= previous[i] + 1e-9, `rises at ${r.toFixed(2)}`));
      previous = total;
    }
    assert.ok(
      Math.max(...solarLight(reach, white)) < 1e-9 && Math.max(...lensAureole(reach)) < 1e-9,
    );
    assert.ok(Math.max(...lensAureole(near[0])) < 1e-9);
    assert.ok(
      solarLight(near[1], white).every((c) => c < 1e-9),
      "the star's own glow is gone by the end of near",
    );
  }
  // The aureole's reach is the one SOLAR_GLOW_RADIUS (the framing checks') mirrors. A tight
  // glow: four radii at most.
  assert.equal(SOLAR_GLOW_RADIUS, SOLAR_RADIUS * reach);
  assert.ok(reach <= 4);
  // The mask is held whole over the star's part, past its end, so the grade
  // treats it evenly (the owner's note of 2026-10-10), and ends inside the plane; the hold marks the
  // mask whole in the grade (STAR_LAYER x cover >= its 0.006 knee).
  assert.ok(near[1] <= hold.reach);
  assert.ok(STAR_LAYER * hold.cover >= 0.006);
  assert.ok(hold.reach + hold.feather <= plane / 2 - 0.2);
  const parent = new Group(),
    controller = createSolarBody({
      parent,
      camera: new PerspectiveCamera(),
      position: new Vector3(0, 0, -60),
    });
  const mesh = (name) => controller.root.getObjectByName(name),
    disc = mesh("solar-disc").material,
    plate = mesh("solar-glow"),
    halo = plate.material.fragmentShader;
  assert.equal(plate.geometry.parameters.width, SOLAR_RADIUS * plane);
  const glsl = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  // The glow draws the whole star; the sphere only writes its depth, no colour or mask.
  assert.equal(disc.colorWrite, false);
  assert.ok(
    halo.includes(`vec2 q=(vUv-.5)*${glsl(plane)};`) && halo.includes("float r=length(q);"),
  );
  // The aureole falls as the inverse square of the distance from the limb; all of it clips
  // softly at the camera's white.
  assert.ok(
    halo.includes(`float k=1.0+h/${glsl(SOLAR_LOOK.aureole[1])};`) && halo.includes("/(k*k)"),
  );
  assert.ok(halo.includes("q=light/uWhite"));
  // The bloom adds its own light to the disc; without one the white itself is paler, so every
  // tier shows one gold.
  const { bloom, plain } = SOLAR_LOOK.white,
    uWhite = plate.material.uniforms.uWhite;
  assert.ok(plain.every((c, i) => c >= bloom[i]));
  assert.equal(uWhite.value, plain);
  controller.applyQuality({ postprocessBloom: true });
  assert.equal(uWhite.value, bloom);
  controller.applyQuality({ postprocessBloom: false });
  assert.equal(uWhite.value, plain);
  assert.ok(halo.includes("return light*inversesqrt(sqrt(1.0+q*q));"));
  // No texture or unrest: a clipped disc shows none.
  assert.doesNotMatch(halo, /noise3|cells\(|bristle|spot|uTime|uBreath|uLean/);
  assert.ok(
    halo.includes(
      `float hold=${glsl(hold.cover)}*(1.0-smoothstep(${glsl(hold.reach)},${glsl(hold.reach + hold.feather)},r));`,
    ),
  );
  controller.dispose();
});

test("the star holds still: no breath, lean or shimmer, so a pause or reduced motion changes nothing", () => {
  assert.equal("breath" in SOLAR_LOOK || "lean" in SOLAR_LOOK, false);
  const controller = createSolarBody({
    parent: new Group(),
    camera: new PerspectiveCamera(),
    position: new Vector3(0, 0, -60),
  });
  // Nothing of it runs on a clock: its light takes the camera's white, which the quality tier
  // alone sets, and the moon's switch and picture, which a cut and the opening set; no update
  // touches them.
  const uniforms = (name) => controller.root.getObjectByName(name).material.uniforms,
    white = uniforms("solar-glow").uWhite.value;
  const still = () => {
    assert.deepEqual(Object.keys(uniforms("solar-glow")), ["uWhite", "uMoon", "uMoonMap"]);
    assert.equal(uniforms("solar-glow").uMoon.value, 0);
    assert.equal(uniforms("solar-glow").uWhite.value, white);
    assert.deepEqual(uniforms("solar-disc"), {});
  };
  still();
  for (const state of [
    { elapsedSeconds: 0 },
    { elapsedSeconds: 9 },
    { elapsedSeconds: 15, reducedMotion: true },
  ])
    assert.equal(controller.update(state), true);
  still();
  controller.dispose();
});

const bodyWith = (loadMoon) =>
  createSolarBody({
    parent: new Group(),
    camera: new PerspectiveCamera(),
    position: new Vector3(0, 0, -60),
    loadMoon,
  });

test("the moon takes the star's own place: its picture's light over the sky, shown only when asked", async () => {
  const texture = { dispose: () => freed++, image: { close: () => freed++ } };
  let freed = 0,
    asked = 0;
  const controller = bodyWith(async () => (asked++, texture));
  const { material } = controller.root.getObjectByName("solar-glow"),
    { version } = material;
  controller.show("moon");
  assert.equal(controller.root.visible, false, "no moon without its picture");
  // A picture's rows run down and the plane's up: read the other way the moon hangs upside down.
  assert.match(material.fragmentShader, /texture2D\(uMoonMap,clamp\(\.5\+vec2\(q\.x,-q\.y\)\*/);
  assert.equal(await controller.prepareMoon(), true);
  // It landed late: it waits for the next hidden frame or cut, and never pops into this one.
  assert.equal(controller.root.visible, false);
  controller.show("moon");
  assert.equal(controller.root.visible, true);
  assert.equal(material.uniforms.uMoon.value, 1);
  assert.equal(material.uniforms.uMoonMap.value, texture);
  assert.equal(material.blendDst, OneMinusSrcAlphaFactor);
  // A shot's own sun is the sun still, in the same program, and a shot with neither shows neither.
  controller.show("sun");
  assert.equal(controller.root.visible, true);
  assert.equal(material.uniforms.uMoon.value, 0);
  assert.equal(material.blendDst, OneFactor);
  controller.show(null);
  assert.equal(controller.root.visible, false);
  assert.equal(material.uniforms.uMoon.value, 0);
  // A change of tier changes only the camera's white; the moon stays, in the picture it had.
  controller.show("moon");
  controller.applyQuality({ postprocessBloom: true });
  controller.applyQuality({ postprocessBloom: false });
  assert.equal(controller.root.visible, true);
  assert.equal(material.uniforms.uMoonMap.value, texture);
  // After a lost context the opening prepares again (index.js): the one picture serves again.
  assert.equal(await controller.prepareMoon(), true);
  assert.equal(asked, 1);
  assert.equal(freed, 0, "its image stays open, to be drawn from again");
  assert.equal(material.version, version);
  controller.dispose();
  assert.equal(freed, 2);
});

test("a moon that cannot be had leaves a clear sky, never a blank disc, and the sun its own", async () => {
  const without = bodyWith(() => Promise.reject(new Error("no picture")));
  without.show("moon");
  assert.equal(await without.prepareMoon(), false);
  without.show("moon");
  assert.equal(without.root.visible, false);
  without.show("sun");
  assert.equal(without.root.visible, true);
  without.dispose();
});

test("a moon's picture that failed is asked for once more, and no more", async () => {
  const texture = { dispose() {} };
  let asked = 0;
  const later = bodyWith(async () => {
    if (++asked < 2) throw new Error("no line");
    return texture;
  });
  const first = later.prepareMoon();
  assert.equal(later.prepareMoon(), first, "one request at a time");
  assert.equal(await first, false);
  assert.equal(await later.prepareMoon(), true);
  later.show("moon");
  assert.equal(later.root.visible, true);
  assert.equal(await later.prepareMoon(), true);
  assert.equal(asked, 2);
  later.dispose();
  asked = 0;
  const never = bodyWith(() => (asked++, Promise.reject(new Error("no picture"))));
  for (let cut = 0; cut < 4; cut++) assert.equal(await never.prepareMoon(), false);
  assert.equal(asked, 2, "a picture that is not there is not asked for at every cut");
  never.dispose();
  // The tour asks at its cuts, never at the one that opens the page: the opening's own request.
  const index = await readFile(new URL("../src/scene/index.js", import.meta.url), "utf8");
  const cut = index.slice(index.indexOf("cinematic.shot !== shownShot"));
  const ask = cut.indexOf("if (shownShot) void solarBody.prepareMoon();");
  assert.ok(ask > 0 && ask < cut.indexOf("shownShot = cinematic.shot;"));
});

test("a moon still on its way is given eight seconds, then given up", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal = null;
  const slow = bodyWith((asked) => {
    signal = asked;
    return new Promise((_, reject) =>
      asked.addEventListener("abort", () => reject(new Error("too late"))),
    );
  });
  const pending = slow.prepareMoon();
  t.mock.timers.tick(7999);
  assert.equal(signal.aborted, false, "a slow line still has its moon");
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true, "a dead one does not hold the request");
  assert.equal(await pending, false);
  slow.dispose();
});

// index.js commitShotSky(), run as it is written about a real solar body: the scene's other parts
// stand by, noting nothing but the mist's lights.
async function skyCommitter() {
  const index = source("src/scene/index.js"),
    start = index.indexOf("      function commitShotSky("),
    end = index.indexOf("\n      }\n", start) + 9;
  assert.ok(start > 0 && end > start);
  const world = source("src/scene/world.js").match(
      /SUN_POSITION: Object\.freeze\((\[[^\]]+\])\)/,
    )[1],
    WORLD = { SUN_POSITION: JSON.parse(world), SUN_DIRECTION: [0, 1, 0] },
    camera = new PerspectiveCamera(),
    solarBody = createSolarBody({
      parent: new Group(),
      camera,
      position: new Vector3(...WORLD.SUN_POSITION),
      loadMoon: async () => ({ dispose() {} }),
    }),
    mist = [];
  await solarBody.prepareMoon();
  camera.position.set(12, -3, 40);
  const scope = {
    applyShotTone: () => false,
    rendering: { setShotSun: () => false, refreshEnvironment() {} },
    plainGround: { plainState: { value: { x: 0 } } },
    setPlainShot() {},
    shotStar,
    camera,
    solarBody,
    sunEye: new Vector3(),
    sunAt: new Vector3(),
    WORLD,
    setMistLights: (...lights) => mist.push(lights),
    atmosphereSystem: { commitSky: () => false },
    shotPlate: () => "watch",
    followSun() {},
    canvasShown: true,
  };
  const commit = new Function(
    ...Object.keys(scope),
    `let starShot = null, mistMoonlit = false, environmentDirty = false;
    ${index.slice(start, end)}
    return commitShotSky;`,
  )(...Object.values(scope));
  return { commit, solarBody, camera, mist, home: WORLD.SUN_POSITION };
}

test("each cut stands its own sun in the sky, lit by it or not, and The watch's moon back in its place", async () => {
  const { commit, solarBody, camera, home } = await skyCommitter(),
    { uniforms } = solarBody.root.getObjectByName("solar-glow").material,
    place = () => solarBody.root.position.toArray(),
    watch = (label) => {
      commit(null, 0, null, "The watch");
      assert.deepEqual(place(), home, `${label}: the moon in its own place`);
      assert.deepEqual([solarBody.root.visible, uniforms.uMoon.value], [true, 1], label);
    };
  watch("the opening");
  const drawnOnly = [];
  for (const base of [...DIRECTED_SHOTS.tree, ...COAST_SHOTS])
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [844, 390],
    ]) {
      const { name, sun } = resolveDirectedShot(base, width, height),
        label = `${name} ${width}x${height}`;
      if (!sun?.at && !sun?.star) continue;
      if (!sun.at) drawnOnly.push(name);
      commit(sun, 0, null, name);
      const { at, reach } = shotStar(sun, 0),
        want = new Vector3(...at).normalize().multiplyScalar(reach).add(camera.position);
      assert.ok(solarBody.root.position.distanceTo(want) < 1e-6, `${label}: its sun's place`);
      assert.deepEqual([solarBody.root.visible, uniforms.uMoon.value], [true, 0], label);
      watch(`after ${label}`);
    }
  assert.ok(drawnOnly.includes("Portrait"), "a sun drawn without its light is among them");
  // A shot with neither shows neither.
  commit(null, 0, null, "Lantern study");
  assert.equal(solarBody.root.visible, false);
  solarBody.dispose();
});

test("only The watch shows the moon", async () => {
  const index = await readFile(new URL("../src/scene/index.js", import.meta.url), "utf8");
  assert.match(index, /const moonlit = !starShot && name === "The watch";/);
  assert.match(index, /solarBody\.show\(starShot \? "sun" : moonlit \? "moon" : null\);/);
  // Every frame until the reveal and every cut set it, so a lost context's return does too.
  assert.match(index, /if \(!canvasShown\)\s*commitShotSky\(/);
  assert.equal(index.match(/solarBody\.show\(/g).length, 2, "nothing else changes it");
  // The lens flares for a shown sun alone, never for the moon in its place.
  assert.match(index, /star: solarBody\.root\.visible \? star : null,\s*sun: Boolean\(starShot\),/);
});

test("the moon stands where The watch was approved, in the clear between its clouds", async () => {
  // The body's own place is the moon's alone. A few units off it the framing tests still pass, with the
  // moon against a cloud or over the glow. A move is a new look: every size of The watch, by eye.
  const world = await readFile(new URL("../src/scene/world.js", import.meta.url), "utf8"),
    [, place] = world.match(/SUN_POSITION: Object\.freeze\(\[([^\]]+)\]\)/);
  assert.deepEqual(place.split(",").map(Number), [-72.25, 50, -11.9]);
});

test("while the moon shows, neither the mist nor the air about it takes a sun's warm light", async () => {
  const { x, y, z, w } = MIST_UNIFORMS.mistStar.value,
    way = { ...MIST_UNIFORMS.mistMoon.value };
  setMistLights([0, 1, 0], [1, 2, 3]);
  assert.deepEqual(
    { ...MIST_UNIFORMS.mistStar.value },
    { x: 1, y: 2, z: 3, w: 1 },
    "a sun lends it",
  );
  setMistLights([0, 1, 0], null);
  assert.equal(MIST_UNIFORMS.mistStar.value.w, 0, "the moon lends none");
  setMistLights([way.x, way.y, way.z], w ? [x, y, z] : null);
  // The cut that brings the moon, or takes it away, tells the mist, even where nothing else changed.
  const index = flat(source("src/scene/index.js"));
  assert.match(
    index,
    /if \(changed \|\| starShot \|\| moonlit !== mistMoonlit\) setMistLights\(sun\?\.at \?\? WORLD\.SUN_DIRECTION, moonlit \? null : solarBody\.root\.position\.toArray\(\)\); mistMoonlit = moonlit;/,
  );
  // The watch's plate alone turns with the moon, and the sky's scatter is off for it unless a shot
  // shows its own sun under that plate.
  assert.deepEqual(
    Object.keys(PLATE_WINDOWS).filter((plate) => PLATE_WINDOWS[plate].moon),
    ["watch"],
  );
  assert.match(
    flat(source("src/scene/atmosphere.js")),
    /uPlateSun\.value\.set\(x \/ reach, y \/ reach, z \/ reach, moon && !shown \? 0 : 1\);/,
  );
});

function skyMaterial(textGuard = null) {
  return createEstateSkyMaterial(
    {
      skyTopColor: 0x181d2d,
      skyBottomColor: 0x4f4d55,
      skyGlowColor: 0xc0895d,
      sunDirection: new Vector3(32, 17.8, 14).normalize(),
      sunColor: 0xdfb882,
      shellOpacity: 0.52,
    },
    textGuard,
  );
}

test("sky replacement and teardown never dispose the borrowed material", () => {
  const atmosphere = createSceneAtmosphere({ parent: new Group(), profile: { tier: "high" } });
  const first = skyMaterial(),
    second = skyMaterial();
  let freed = 0;
  first.addEventListener("dispose", () => freed++);
  second.addEventListener("dispose", () => freed++);
  atmosphere.setFilmTreatment(true);
  const eye = new Vector3(),
    star = new Vector3(0, 0, -60);
  atmosphere.followSun(eye, star);
  for (const sky of [first, second, null, second]) {
    assert.equal(atmosphere.setSkyMaterial(sky), true);
    atmosphere.update({ elapsedSeconds: 30 });
    atmosphere.followSun(eye, star);
    if (sky) assert.equal(sky.uniforms.uPlateTurn.value, cloudDrift(30), "the sky it now has");
  }
  assert.equal(atmosphere.dispose(), true);
  assert.equal(atmosphere.dispose(), false);
  assert.equal(atmosphere.setFilmTreatment(true), false);
  assert.equal(atmosphere.setSkyMaterial(first), false);
  assert.equal(atmosphere.commitSky("moon"), false);
  assert.equal(freed, 0);
  first.dispose();
  second.dispose();
  assert.equal(freed, 2);
});

const groundHeight = (x, z) => Math.sin(x * 0.07) + Math.cos(z * 0.04);

const profile = { tier: "high" };

test("film makes the sky opaque and restores its baseline compositing", () => {
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    parent = new Group();
  const atmosphere = createSceneAtmosphere({ parent, profile });
  const sky = {
    transparent: true,
    uniforms: { sunColor: { value: new Color(0x334455) }, uFilm: { value: 0 } },
  };
  const rendering = { setFilmTreatment() {}, focusFilmShadow() {}, postprocessPipeline: {} };
  const film = createFilmScene({ ground, groundHeight, atmosphere, rendering, skyMaterial: sky });
  film.setActive(true);
  assert.equal(sky.uniforms.uFilm.value, 1);
  assert.equal(sky.transparent, false);
  film.finishFrame(null, new Vector3(), null);
  film.setActive(false);
  assert.equal(sky.uniforms.uFilm.value, 0);
  assert.equal(sky.transparent, true);
  assert.equal(sky.uniforms.sunColor.value.getHex(), 0x334455);
  film.setActive(true);
  film.dispose();
  assert.equal(sky.transparent, true);
  assert.equal(sky.uniforms.uFilm.value, 0);
  atmosphere.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
});

test("estate sky keeps one world-space shell, the golden gradient alone until a cloud plate lands", () => {
  const direction = new Vector3(1, 2, 3).normalize();
  const material = createEstateSkyMaterial({
    skyTopColor: 0x112233,
    skyBottomColor: 0x334455,
    skyGlowColor: 0x445566,
    sunColor: 0xffbb77,
    sunDirection: direction,
    shellOpacity: 0.9,
  });
  assert.equal(material.uniforms.uFilm.value, 0);
  assert.equal(material.uniforms.sunDirection.value, direction);
  assert.equal(material.uniforms.topColor.value.getHex(), 0x112233);
  assert.equal(material.depthWrite, false);
  assert.match(material.vertexShader, /modelMatrix \* vec4\(position/);
  assert.match(material.fragmentShader, /if \(uFilm>.5\)/);
  // The opaque film shell writes the sky's depth layer, by the one uniform high's pipeline marks
  // it with (scene-postprocess.test.mjs); the baseline keeps its opacity.
  assert.match(
    material.fragmentShader,
    /gl_FragColor=uFilm>\.5\?vec4\(col\*0\.9,uSkyCode\):vec4\(col,0\.9\);/,
  );
  assert.equal(material.uniforms.uSkyCode, SKY_CODE);
  assert.equal(SKY_CODE.value, Number(DEPTH_LAYER.sky));
  assert.equal(material.uniforms.uCloudMap.value, null);
  assert.equal(material.uniforms.uCloudMix.value, 0);
  assert.ok(material.fragmentShader.includes(CLOUD_GLSL));
  assert.doesNotMatch(material.fragmentShader, /gl_FragCoord/);
  // The film gradient is the shared function the mountains haze toward.
  assert.ok(material.fragmentShader.includes(FILM_SKY_GLSL));
  assert.match(
    material.fragmentShader,
    /col=filmSky\(direction\.y\);\s*if\(uCloudMix>0\.\)\{[^]*\}\s*\}\s*gl_FragColor=/,
  );
  material.dispose();
});

test("the clouds' text guard is whole behind the name and intro and gone half a screen away", () => {
  const textReach = CLOUD_TEXT_REACH,
    material = skyMaterial(),
    shader = material.fragmentShader;
  // The guard reads the clip position the shell's vertex shader hands on, and the
  // ground's box and aspect (nothing behind the text without them). Its exact source:
  assert.equal(
    CLOUD_TEXT_GLSL,
    `float cloudTextAt(vec4 clip){vec2 v=clip.xy/clip.w*.5+.5;
vec2 f=max(max(slateText.xy-v,v-slateText.zw),0.)*vec2(slateAspect,1.)/min(slateAspect,1.);
return 1.-smoothstep(0.,${textReach},length(f));}`,
  );
  // which behaves so: 1 inside the box, 0 at [1] of the smaller side beyond it, in x
  // and in y under either aspect, after the perspective divide.
  const textAt = ([x, y, , w], box, aspect) => {
    const vx = (x / w) * 0.5 + 0.5,
      vy = (y / w) * 0.5 + 0.5;
    const fx = (Math.max(box.x - vx, vx - box.z, 0) * aspect) / Math.min(aspect, 1),
      fy = Math.max(box.y - vy, vy - box.w, 0) / Math.min(aspect, 1);
    return 1 - smooth(0, textReach, Math.hypot(fx, fy));
  };
  const box = { x: 0.1, y: 0.2, z: 0.3, w: 0.5 };
  for (const aspect of [16 / 9, 9 / 19.5]) {
    const small = Math.min(aspect, 1);
    assert.equal(textAt([-0.6 * 2, -0.3 * 2, 0, 2], box, aspect), 1);
    assert.ok(textAt([(0.3 + (textReach * small) / aspect) * 2 - 1, 0, 0, 1], box, aspect) < 1e-9);
    assert.ok(textAt([-0.6, (0.5 + textReach * small) * 2 - 1, 0, 1], box, aspect) < 1e-9);
    assert.ok(textAt([(0.3 + (textReach * small) / aspect / 2) * 2 - 1, 0, 0, 1], box, aspect) > 0);
  }
  assert.ok(shader.includes(CLOUD_TEXT_GLSL));
  // Behind the text the clouds only lean to rose; their cover and the sky's keep.
  assert.equal(shader.match(/cloudTextAt\(/g).length, 2, "defined, and read once");
  assert.match(shader, /cp\.rgb\*=mix\(vec3\(1\.\),vec3\([^)]*\),cloudTextAt\(vCloudClip\)\);/);
  assert.match(material.vertexShader, /vCloudClip = gl_Position;/);
  assert.deepEqual(material.uniforms.slateText.value, { x: 2, y: 2, z: -1, w: -1 });
  const guard = { slateText: { value: {} }, slateAspect: { value: 1 } };
  const guarded = skyMaterial(guard);
  assert.equal(guarded.uniforms.slateText, guard.slateText);
  assert.equal(guarded.uniforms.slateAspect, guard.slateAspect);
  guarded.dispose();
  material.dispose();
});

test("the clouds drift by the scheduler clock, freeze for reduced motion and stop on disposal", () => {
  const atmosphere = createSceneAtmosphere({ parent: new Group(), profile });
  const sky = skyMaterial(),
    turn = () => {
      atmosphere.followSun(new Vector3(), new Vector3(0, 0, -60));
      return sky.uniforms.uPlateTurn.value;
    };
  atmosphere.setSkyMaterial(sky);
  assert.equal(turn(), 0);
  atmosphere.update({ elapsedSeconds: 12 });
  assert.equal(turn(), cloudDrift(12));
  atmosphere.update({ elapsedSeconds: 24, reducedMotion: true });
  assert.equal(turn(), cloudDrift(12));
  atmosphere.update({ elapsedSeconds: 25 });
  assert.equal(turn(), cloudDrift(25));
  assert.equal(sky.uniforms.uPlateSun.value.w, 0, "no sun's scatter without a sun's plate");
  atmosphere.dispose();
  atmosphere.update({ elapsedSeconds: 30 });
  assert.equal(turn(), cloudDrift(25));
  sky.dispose();
});

test("the bootstrap centres the sky shell on the world origin", () => {
  const index = flat(source("src/scene/index.js"));
  // The shell is a sphere of WORLD.SKY_DOME_RADIUS about the world origin, and its
  // clouds' text guard borrows the ground's text boxes, made just before it.
  assert.match(
    index,
    /const groundContacts = createSlateContacts\(estateContacts\(\)\);[^]*?const skyShell = new Mesh\(new SphereGeometry\(WORLD\.SKY_DOME_RADIUS, skyWidthSegments, skyHeightSegments\), createEstateSkyMaterial\(skyConfig, groundContacts\)\);/,
  );
  assert.equal(index.match(/createSlateContacts\(/g).length, 1);
  assert.doesNotMatch(index, /skyShell\.position/);
});

function overlayRig() {
  const atmosphere = createSceneAtmosphere({ parent: new Group(), profile });
  const stars = new ShaderMaterial({ transparent: true, blending: AdditiveBlending });
  const sun = new ShaderMaterial({ transparent: true });
  const shell = new ShaderMaterial({ transparent: true });
  const opaque = new MeshBasicMaterial();
  const unblended = new ShaderMaterial({ transparent: true, blending: NoBlending });
  const geometry = new BoxGeometry();
  const nested = new Group();
  nested.add(new Mesh(geometry, [sun, opaque]));
  atmosphere.root.add(
    new Mesh(geometry, stars),
    new Mesh(geometry, shell),
    new Mesh(geometry, unblended),
    nested,
  );
  return { atmosphere, stars, sun, shell, opaque, unblended, geometry };
}

const factors = (m) => [m.blending, m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha];

test("film stars and sun blend their colour as before but keep the sky's depth layer, and restore on exit", () => {
  const { atmosphere, stars, sun, shell, opaque, unblended, geometry } = overlayRig();
  shell.transparent = false;
  const before = [stars, sun, shell, opaque, unblended].map(factors);
  atmosphere.setFilmTreatment(true);
  assert.deepEqual(factors(stars), [
    CustomBlending,
    SrcAlphaFactor,
    OneFactor,
    ZeroFactor,
    OneFactor,
  ]);
  assert.deepEqual(factors(sun), [
    CustomBlending,
    SrcAlphaFactor,
    OneMinusSrcAlphaFactor,
    ZeroFactor,
    OneFactor,
  ]);
  assert.deepEqual(
    [shell, opaque, unblended].map(factors),
    before.slice(2),
    "opaque and unblended materials are untouched",
  );
  atmosphere.setFilmTreatment(true);
  assert.deepEqual(
    factors(stars),
    [CustomBlending, SrcAlphaFactor, OneFactor, ZeroFactor, OneFactor],
    "idempotent",
  );
  atmosphere.setFilmTreatment(false);
  assert.deepEqual([stars, sun, shell, opaque, unblended].map(factors), before);
  assert.equal(stars.blending, AdditiveBlending);
  assert.equal(sun.blending, NormalBlending);
  atmosphere.setFilmTreatment(true);
  atmosphere.setFilmTreatment(false);
  assert.deepEqual(
    [stars, sun].map(factors),
    before.slice(0, 2),
    "a second round trip restores the originals",
  );
  atmosphere.dispose();
  geometry.dispose();
});

test("film makes the sky shell opaque before the overlays switch, so the sky is never blended away", () => {
  const { atmosphere, stars, geometry } = overlayRig();
  const sky = createEstateSkyMaterial({
    skyTopColor: 0x112233,
    skyBottomColor: 0x334455,
    skyGlowColor: 0x445566,
    sunColor: 0xffbb77,
    sunDirection: new Vector3(0, 1, 0),
    shellOpacity: 0.52,
  });
  atmosphere.root.add(new Mesh(geometry, sky));
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  const rendering = { setFilmTreatment() {}, focusFilmShadow() {}, postprocessPipeline: {} };
  const film = createFilmScene({ ground, groundHeight, atmosphere, rendering, skyMaterial: sky });
  film.setActive(true);
  // Reversed, the shell (alpha 0 in film) would take the overlays' blending and turn black.
  assert.equal(sky.transparent, false);
  assert.equal(sky.blending, NormalBlending);
  assert.equal(sky.blendDstAlpha, null);
  assert.equal(stars.blending, CustomBlending);
  film.setActive(false);
  assert.equal(sky.transparent, true);
  assert.equal(sky.blending, NormalBlending);
  assert.equal(stars.blending, AdditiveBlending);
  film.dispose();
  atmosphere.dispose();
  sky.dispose();
  geometry.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
});

test("the sky and the lens settle for film before anything links, so activation re-keys nothing", () => {
  const { atmosphere, geometry } = overlayRig();
  const sky = createEstateSkyMaterial({ sunDirection: new Vector3(0, 1, 0), shellOpacity: 0.52 });
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  const lens = [];
  const rendering = {
    setFilmTreatment: (active) => lens.push(active),
    focusFilmShadow() {},
    postprocessPipeline: { setFilmTreatment: (active) => lens.push(active) },
  };
  const create = () =>
    createFilmScene({ ground, groundHeight, atmosphere, rendering, skyMaterial: sky });
  const film = create();
  assert.equal(sky.transparent, false);
  assert.deepEqual(lens, [true]);
  const linked = sky.version;
  film.setActive(true);
  assert.equal(sky.version, linked, "the opening's sky program is the film's");
  film.setActive(false);
  assert.equal(sky.transparent, true, "off, the baseline's compositing is back");
  assert.ok(sky.version > linked);
  const baseline = sky.version;
  film.setActive(true);
  assert.equal(sky.transparent, false);
  assert.ok(sky.version > baseline);
  film.dispose();
  assert.equal(sky.transparent, true);
  assert.deepEqual(lens, [true, true, false, true, false]);
  // A film never turned on gives the sky back too.
  const unused = create();
  assert.equal(sky.transparent, false);
  unused.dispose();
  assert.equal(sky.transparent, true);
  atmosphere.dispose();
  sky.dispose();
  geometry.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
});

test("the star's light writes the star's layer mask, and the glow faces the lens", () => {
  const parent = new Group(),
    camera = new PerspectiveCamera();
  camera.position.set(0, 2, 20);
  const controller = createSolarBody({
    parent,
    camera,
    position: new Vector3(0, 0, -60),
  });
  const glow = controller.root.getObjectByName("solar-glow");
  // Its alpha adds STAR_LAYER times its coverage (constant-alpha), so the grade knows the star
  // from the clouds.
  assert.equal(glow.material.blending, 5);
  assert.equal(glow.material.blendSrcAlpha, 213);
  assert.equal(glow.material.blendDstAlpha, 201);
  assert.equal(glow.material.blendAlpha, STAR_LAYER);
  assert.equal(glow.material.blendDst, 201, "it adds light");
  assert.equal(glow.material.depthWrite, false);
  // The glow's plane faces the lens.
  controller.update({ elapsedSeconds: 1 });
  camera.updateMatrixWorld();
  assert.ok(glow.quaternion.angleTo(camera.getWorldQuaternion(new Quaternion())) < 1e-6);
  controller.dispose();
});

test("golden hour: an amber horizon under a dusk blue, deep enough overhead for the light text", () => {
  const { horizon, mid, zenith, shell } = GOLDEN_SKY;
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Warm at the horizon, blue above it, darkening upward.
  assert.ok(horizon[0] > horizon[2] && zenith[2] > zenith[0] && mid[2] > mid[0]);
  assert.ok(luma(horizon) > luma(mid) && luma(mid) > luma(zenith));
  // The text (#f7f1ea, about 0.89 relative luminance) keeps 5:1 over the sky above the
  // horizon's glow: its shown colour, display-referred, at most about 0.13 there.
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  for (const c of [mid, zenith]) assert.ok((0.89 + 0.05) / (luma(c.map(lin)) + 0.05) >= 5, `${c}`);
  // All given over the shell's opacity.
  assert.equal(shell, 0.52);
});
