// The sky shell, its clouds and nebula, and the sun.

import assert from "node:assert/strict";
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
import { STAR_LAYER } from "../src/scene/depth-layers.js";
import { createSceneAtmosphere } from "../src/scene/atmosphere.js";
import {
  CLOUD_ISLANDS,
  CLOUD_PLATE_GLSL,
  CLOUD_RESHAPE,
  CLOUD_TEXT_GLSL,
  CLOUD_VORTEX,
  CLOUD_VORTEX_GLSL,
  cloudFieldGLSL,
  cloudVortexCenter,
  cloudVortexInSeason,
  cloudVortexPresent,
  cloudVortexReach,
  createEstateSkyMaterial,
  FILM_SKY_GLSL,
  GOLDEN_SKY,
} from "../src/scene/estate-sky.js";
import { NEBULA_FRAME } from "../src/scene/celestial-field.js";
import { createFilmScene } from "../src/scene/film-scene.js";
import { LOOK_SUN_WHITE } from "../src/scene/cloud-look.js";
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
  // The disc and its glow: no surface, loops or lens streak (a clipped disc shows none).
  assert.deepEqual(objects.map((o) => o.name).sort(), ["solar-disc", "solar-glow"]);
  assert.deepEqual(controller.root.position.toArray(), [-85, 55, -29]);
  assert.equal(disc.geometry.parameters.radius, SOLAR_RADIUS);
  assert.equal(disc.material.depthWrite, true);
  // The glow goes down first, so the disc's smoothed edge lays over it with no seam.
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

// The star's light r radii from its centre on screen, as solar-body.js draws it (the disc and
// the glow), and the aureole's part the lens carries on (postprocess.js lensFlare()).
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
function solarLight(r, L = SOLAR_LOOK) {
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
    return light / Math.sqrt(Math.sqrt(1 + (light / L.white[i]) ** 4));
  });
}
const lensAureole = (r, L = SOLAR_LOOK) =>
  solarAureole(Math.max(r - 1, 0), L).map((c) => c * smooth(L.near[0], L.near[1], r));

test("the star is a camera's: a clipped warm-white core, a redder limb, a soft edge and a tight glow", () => {
  assert.ok(Object.isFrozen(SOLAR_LOOK) && Object.isFrozen(SOLAR_LOOK.hold));
  const { color, limb, white, inner, outer, near, reach, plane, hold, exposure } = SOLAR_LOOK;
  // Far past the exposure: the core clips flat at the camera's white, which the grade shows
  // warm; the limb loses more of each channel past red, so it is dimmer and redder.
  for (const i of [0, 1, 2]) assert.ok(exposure * color[i] >= 3 * white[i], `channel ${i}`);
  assert.ok(white[0] > white[1] && white[1] > white[2]);
  assert.ok(limb[0] < limb[1] && limb[1] < limb[2]);
  const core = solarLight(0),
    mid = solarLight(0.6);
  for (const i of [0, 1, 2]) {
    assert.ok(Math.abs(mid[i] - core[i]) < 0.01 * core[i], "flat, clipped");
    assert.ok(core[i] > 0.95 * white[i] && core[i] <= white[i]);
  }
  // Overexposed, the clipped light spreads a little past the limb, then falls away warm: where
  // its red has halved, its blue has fallen further.
  let edge = 1;
  while (solarLight(edge)[0] > white[0] / 2) edge += 0.005;
  assert.ok(edge > 1 && edge < 1.5, `halved at ${edge.toFixed(3)} radii`);
  const fall = solarLight(edge);
  assert.ok(fall[2] / fall[0] < core[2] / core[0], "a warm edge");
  // The glow warms as it goes, and the light falls off past the limb with no ring: never
  // rising again, the star's part and the lens's together, out to the aureole's reach, where
  // it is gone. The star's part has ended by the end of `near`, the lens's starts there.
  assert.ok(inner[1] > outer[1] && inner[2] > outer[2]);
  let previous = solarLight(1).map((c, i) => c + lensAureole(1)[i]);
  for (let r = 1.01; r <= reach + 0.2; r += 0.01) {
    const total = solarLight(r).map((c, i) => c + lensAureole(r)[i]);
    total.forEach((c, i) => assert.ok(c <= previous[i] + 1e-9, `rises at ${r.toFixed(2)}`));
    previous = total;
  }
  assert.ok(Math.max(...solarLight(reach)) < 1e-9 && Math.max(...lensAureole(reach)) < 1e-9);
  assert.ok(Math.max(...lensAureole(near[0])) < 1e-9);
  assert.ok(
    solarLight(near[1]).every((c) => c < 1e-9),
    "the star's own glow is gone by the end of near",
  );
  // The aureole's reach is the one SOLAR_GLOW_RADIUS (the framing checks') mirrors. A tight
  // glow: four radii at most.
  assert.equal(SOLAR_GLOW_RADIUS, SOLAR_RADIUS * reach);
  assert.ok(reach <= 4);
  // The mask is held whole over the star's part, past its end, so the clouds' cel step never
  // bands it (the owner's note of 2026-10-10), and ends inside the plane; the hold marks the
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
    disc = mesh("solar-disc").material.fragmentShader,
    plate = mesh("solar-glow"),
    halo = plate.material.fragmentShader;
  assert.equal(plate.geometry.parameters.width, SOLAR_RADIUS * plane);
  const glsl = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  // The disc and the glow draw one light, so they meet seamlessly wherever the disc's
  // silhouette falls: the disc measures its point on screen as the glow's plane does.
  const light = (s) => s.slice(s.indexOf("vec3 solarAureole("), s.indexOf("void main()"));
  assert.equal(light(disc), light(halo));
  assert.ok(disc.includes("float r=length(vView.xy*(vCentre.z/vView.z)-vCentre.xy)/"));
  assert.ok(halo.includes(`float r=length((vUv-.5)*${glsl(plane)});`));
  // The aureole falls as the inverse square of the distance from the limb; all of it clips
  // softly at the camera's white.
  assert.ok(
    disc.includes(`float k=1.0+h/${glsl(SOLAR_LOOK.aureole[1])};`) && disc.includes("/(k*k)"),
  );
  // The default look warms that white (cloud-look.js), and one part alone draws the whole disc.
  for (const warm of Object.values(LOOK_SUN_WHITE)) {
    assert.ok(warm.every((c, i) => c <= white[i] || i === 0));
    assert.ok(warm[0] > warm[1] && warm[1] > warm[2]);
  }
  assert.equal(mesh("solar-disc").material.colorWrite, false);
  assert.ok(disc.includes("q=light/uWhite") && halo.includes("q=light/uWhite"));
  // Without a bloom to lighten it the white itself is paler, so every tier shows one sun.
  const uWhite = plate.material.uniforms.uWhite;
  assert.equal(uWhite, mesh("solar-disc").material.uniforms.uWhite);
  assert.equal(uWhite.value, LOOK_SUN_WHITE.plain);
  controller.applyQuality({ postprocessBloom: true });
  assert.equal(uWhite.value, LOOK_SUN_WHITE.bloom);
  controller.applyQuality({ postprocessBloom: false });
  assert.equal(uWhite.value, LOOK_SUN_WHITE.plain);
  assert.ok(disc.includes("return light*inversesqrt(sqrt(1.0+q*q));"));
  // No texture or unrest: a clipped disc shows none.
  assert.doesNotMatch(disc + halo, /noise3|cells\(|bristle|spot|uTime|uBreath|uLean/);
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
  // Nothing of it runs on a clock: its shaders take one uniform, the camera's white, which the
  // quality tier alone sets and no update touches.
  const white = controller.root.getObjectByName("solar-glow").material.uniforms.uWhite.value;
  const still = () =>
    controller.root.traverse((o) => {
      if (!o.isMesh) return;
      assert.deepEqual(Object.keys(o.material.uniforms), ["uWhite"], o.name);
      assert.equal(o.material.uniforms.uWhite.value, white, o.name);
    });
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

// The cel sky (?clouds=painted), whose own field most of these checks read.
function skyMaterial(look = "painted") {
  return createEstateSkyMaterial(
    {
      skyTopColor: 0x181d2d,
      skyBottomColor: 0x4f4d55,
      skyGlowColor: 0xc0895d,
      sunDirection: new Vector3(32, 28, 14).normalize(),
      sunColor: 0xdfb882,
      shellOpacity: 0.52,
    },
    null,
    look,
  );
}

test("nebula quality and film state reach a late-bound sky", () => {
  const parent = new Group();
  const atmosphere = createSceneAtmosphere({ parent, profile: { tier: "high" } });
  atmosphere.applyQuality({ tier: "balanced" });
  atmosphere.setFilmTreatment(true);
  const sky = skyMaterial();
  assert.equal(sky.uniforms.uNebulaLayers.value, 0);
  atmosphere.setSkyMaterial(sky);
  const layers = sky.uniforms.uNebulaLayers;
  assert.equal(layers.value, 2);
  assert.equal(sky.uniforms.uClouds.value, 1, "the clouds stay on");
  for (const [profile, count] of [
    [{ tier: "high" }, 3],
    [{ tier: "balanced" }, 2],
    [{ tier: "balanced", lean: true }, 1],
    [{ tier: "high" }, 3],
  ]) {
    atmosphere.applyQuality(profile);
    assert.equal(layers.value, count);
  }
  atmosphere.setFilmTreatment(false);
  assert.equal(layers.value, 0, "asset fallback and legacy treatment restore the old sky");
  atmosphere.setFilmTreatment(true);
  assert.equal(layers.value, 3);
  atmosphere.dispose();
  assert.equal(layers.value, 0);
  sky.dispose();
});

test("the nebula frame is orthonormal", () => {
  const n = new Vector3(...NEBULA_FRAME.center),
    x = new Vector3(...NEBULA_FRAME.horizontal),
    y = new Vector3(...NEBULA_FRAME.vertical);
  assert.ok(Math.abs(n.dot(x)) < 1e-12 && Math.abs(n.dot(y)) < 1e-12 && Math.abs(x.dot(y)) < 1e-12);
});

test("sky replacement and teardown clear borrowed celestial state without disposing the material", () => {
  const atmosphere = createSceneAtmosphere({ parent: new Group(), profile: { tier: "high" } });
  const first = skyMaterial(),
    second = skyMaterial();
  let freed = 0;
  first.addEventListener("dispose", () => freed++);
  second.addEventListener("dispose", () => freed++);
  atmosphere.setFilmTreatment(true);
  atmosphere.setSkyMaterial(first);
  assert.equal(first.uniforms.uNebulaLayers.value, 3);
  atmosphere.setSkyMaterial(second);
  assert.equal(first.uniforms.uNebulaLayers.value, 0);
  assert.equal(second.uniforms.uNebulaLayers.value, 3);
  atmosphere.setSkyMaterial(null);
  assert.equal(second.uniforms.uNebulaLayers.value, 0);
  atmosphere.setSkyMaterial(second);
  assert.equal(atmosphere.dispose(), true);
  assert.equal(atmosphere.dispose(), false);
  assert.equal(atmosphere.applyQuality({ tier: "balanced" }), false);
  assert.equal(atmosphere.setFilmTreatment(true), false);
  assert.equal(atmosphere.setSkyMaterial(first), false);
  assert.equal(second.uniforms.uNebulaLayers.value, 0);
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

test("estate sky keeps one world-space shell and defaults its optional cloud plate off", () => {
  const direction = new Vector3(1, 2, 3).normalize();
  const material = createEstateSkyMaterial(
    {
      skyTopColor: 0x112233,
      skyBottomColor: 0x334455,
      skyGlowColor: 0x445566,
      sunColor: 0xffbb77,
      sunDirection: direction,
      shellOpacity: 0.9,
    },
    null,
    "painted",
  );
  assert.equal(material.uniforms.uFilm.value, 0);
  assert.equal(material.uniforms.sunDirection.value, direction);
  assert.equal(material.uniforms.topColor.value.getHex(), 0x112233);
  assert.equal(material.depthWrite, false);
  assert.equal(material.uniforms.uTime.value, 0);
  assert.match(material.vertexShader, /modelMatrix \* vec4\(position/);
  assert.match(material.fragmentShader, /if \(uFilm>.5\)/);
  // The opaque film shell writes the sky's depth layer; the baseline keeps its opacity.
  assert.match(
    material.fragmentShader,
    /gl_FragColor=uFilm>\.5\?vec4\(col\*0\.9,0\.0\):vec4\(col,0\.9\);/,
  );
  assert.equal(material.uniforms.uCloudMap.value, null);
  assert.equal(material.uniforms.uCloudMix.value, 0);
  assert.ok(material.fragmentShader.includes(CLOUD_PLATE_GLSL));
  assert.doesNotMatch(material.fragmentShader, /gl_FragCoord/);
  // The film gradient is the shared function the mountains haze toward.
  assert.ok(material.fragmentShader.includes(FILM_SKY_GLSL));
  assert.match(material.fragmentShader, /col=filmSky\(altitude\);/);
  assert.match(
    material.fragmentShader,
    /col=mix\(col,cloudCol,cover\*\.94\);\s*}\s*}\s*gl_FragColor=/,
  );
  material.dispose();
});

test("film clouds keep defined low-sky silhouettes while low quality retains its original fade", () => {
  const material = createEstateSkyMaterial(
    { sunDirection: new Vector3(0, 1, 0), shellOpacity: 0.52 },
    null,
    "painted",
  );
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  // Evaluate the emitted scalar GLSL expressions, so this checks the shader's
  // actual opacity and edge width instead of a second set of tuning constants.
  const scalar = (name) =>
    new Function(
      "uNebulaLayers",
      "altitude",
      "smoothstep",
      "mix",
      `return ${material.fragmentShader.match(new RegExp(`float ${name}=([^;]+);`))[1]}`,
    );
  const fade = scalar("horizonFade"),
    edge = scalar("w");
  for (const layers of [2, 3]) {
    assert.equal(fade(layers, 0, smoothstep, mix), 0, "no seam below the horizon");
    assert.ok(
      fade(layers, Math.sin((2 * Math.PI) / 180), smoothstep, mix) > 0.85,
      "cloud bodies remain distinct two degrees above the shell horizon",
    );
    assert.equal(fade(layers, 0.045, smoothstep, mix), 1);
    let previous = 0;
    for (const altitude of [-0.1, 0, 0.01, 0.02, 0.03, 0.04, 0.045, 0.1, 0.3, 0.8, 1]) {
      const value = fade(layers, altitude, smoothstep, mix);
      assert.ok(value >= previous && value <= 1, "the narrow fade is smooth and bounded");
      assert.equal(edge(layers, altitude, smoothstep, mix), 0.034);
      previous = value;
    }
  }
  for (const altitude of [-0.1, 0, 0.02, 0.045, 0.1, 0.17, 0.5, 0.8, 1]) {
    assert.equal(fade(0, altitude, smoothstep, mix), smoothstep(-0.03, 0.17, altitude));
    assert.equal(
      edge(0, altitude, smoothstep, mix),
      mix(0.05, 0.034, smoothstep(0.45, 0.8, altitude)),
    );
  }
  material.dispose();
});

test("the clouds' reshaping never reaches the reference banks or the clear lane, and fills the open sky", () => {
  const material = skyMaterial(),
    shader = material.fragmentShader;
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const line = (name) => shader.match(new RegExp(`float ${name}=([^;]+);`))[1];
  // The emitted scalar expressions, evaluated for a point b on the cloud plane.
  const degrees = (r) => (r * 180) / Math.PI;
  const azimuthOf = new Function("b", "atan", "degrees", `return ${line("cloudAz")}`);
  assert.match(shader, /cloudAz\+=cloudAz<0\.\?360\.:0\.;/);
  const openOf = new Function("cloudAz", "bl", "gapG", "smoothstep", `return ${line("open")}`);
  const lane = shader.match(
    /vec2 gapUV=\(b-vec2\(([-\d.]+),([-\d.]+)\)\)\/vec2\(([-\d.]+),([-\d.]+)\);/,
  );
  assert.ok(lane, "the clear lane is the authored gaussian");
  assert.match(shader, /float gapG=exp\(-dot\(gapUV,gapUV\)\);/);
  const [cx, cy, rx, ry] = lane.slice(1).map(Number);
  const open = (x, y) => {
    const b = { x, y },
      bl = Math.max(Math.hypot(x, y), 0.001);
    let az = azimuthOf(b, Math.atan2, degrees);
    if (az < 0) az += 360;
    const gapG = Math.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
    return openOf(az, bl, gapG, smoothstep);
  };
  // The reference: The watch's top-left 1100x440 at 1600x900 through its whole drift
  // (corners, edges and inside), measured from the shot's camera on the shell.
  for (const [x, y] of [
    [-0.7, 1.15],
    [-1.13, 0.12],
    [-2.36, 0.25],
    [-1.34, 2.04],
    [-1.57, 0.2],
    [-2.0, 1.3],
    [-2.3, 0.6],
    [-1.1, 0.5],
    [-1.5, 0.9],
    [-0.9, 0.8],
  ])
    assert.equal(open(x, y), 0, `reference banks at ${x},${y}`);
  // The clear lane (gapG).
  assert.equal(open(cx, cy), 0, "the clear lane");
  assert.ok(open(-1.39, -0.17) < 0.1, "the lane keeps the sun clear");
  // The open sky: Portrait, Lantern study, Close-up, two more stretches of it and the zenith.
  for (const [x, y] of [
    [1.5, 2],
    [3.5, 3],
    [3.5, 1],
    [-0.7, -0.8],
    [0.6, 0.9],
    [0, 0],
  ])
    assert.ok(open(x, y) > 0.95, `open sky at ${x},${y}`);
  // Below the sun it reshapes too.
  assert.ok(open(-1.8, -1.2) > 0.8);
  // Bounded and finite across the plane, the zenith and the wedge's seams included.
  for (let x = -5; x <= 5; x += 0.05)
    for (let y = -5; y <= 5; y += 0.25) {
      const value = open(x, y);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, `${x},${y}`);
    }
  // Past the horizon's knee the noise radius grows slower but never folds back, and
  // nearer the zenith it is the plane's own.
  // (Where the vortex turns, its radius blv stands for bl; elsewhere blv is bl itself.)
  // Below the dome's knee (CLOUD_RESHAPE.dome) it follows the dome, whose u the shader finds
  // from the plane radius (hzU); the reference banks' own radius (wedgeR) is the plane's
  // above their dome's knee (wedgeDome).
  const statement = (name) => {
    const match = shader.match(new RegExp(`float ${name}=([^;]+);`));
    assert.ok(match, name);
    return match[1].replace(/\bblv\b/g, "bl");
  };
  const radii = new Function(
    "bl",
    "sqrt",
    "log",
    "exp",
    "max",
    `const cloudOut=${statement("cloudOut")};
const hzB=bl*bl,hzS=(-.48*hzB+sqrt(4.5612*hzB+5.8564))/(2.*hzB+2.42),hzU=.5*log((1.+hzS)/max(1.-hzS,1e-5));
return [${statement("cloudR")}, ${statement("wedgeR")}, hzS];`,
  );
  const at = (bl) => radii(bl, Math.sqrt, Math.log, Math.exp, Math.max);
  const blOf = (deg) => {
    const s = Math.sin((deg * Math.PI) / 180);
    return (1.1 * Math.sqrt(1 - s * s)) / (s + 0.24);
  };
  // hzS is the shell's sin(altitude) back from the plane radius.
  for (const deg of [1, 5, 15, 40, 80])
    assert.ok(Math.abs(at(blOf(deg))[2] - Math.sin((deg * Math.PI) / 180)) < 1e-6);
  const [knee] = CLOUD_RESHAPE.horizon;
  let previous = 0,
    previousWedge = 0;
  for (let bl = 0.001; bl <= blOf(0.05); bl += 0.01) {
    const [r, w] = at(bl);
    assert.ok(r > previous && r <= bl + 1e-12, `cloudR at ${bl}`);
    assert.ok(w > previousWedge && w <= bl + 1e-12, `wedgeR at ${bl}`);
    if (bl < knee - 0.5) assert.ok(Math.abs(r - bl) < 0.01);
    if (bl < blOf(CLOUD_RESHAPE.wedgeDome[0]))
      assert.equal(w, bl, "the reference banks' coordinates above their low part");
    previous = r;
    previousWedge = w;
  }
  // Flatness (d ln R / d ln((1 + sin a) / cos a)) runs on through the knee and ends at the
  // dome's `flatness` at the horizon, where the plane draws banks about three times flatter.
  const flatness = (deg, index) => {
    const lnR = (d) => Math.log(at(blOf(d))[index]),
      u = (d) => Math.atanh(Math.sin((d * Math.PI) / 180)),
      h = 1e-3;
    return -(lnR(deg + h) - lnR(deg - h)) / (u(deg + h) - u(deg - h));
  };
  for (const [index, [kneeDeg, flat]] of [CLOUD_RESHAPE.dome, CLOUD_RESHAPE.wedgeDome].entries()) {
    assert.ok(
      Math.abs(flatness(kneeDeg + 0.05, index) - flatness(kneeDeg - 0.05, index)) < 0.05,
      "no seam at the knee",
    );
    assert.ok(Math.abs(flatness(0.02, index) - flat) < 0.05, "the dome's flatness at the horizon");
  }
  assert.ok(
    flatness(1, 1) < 2 && blOf(1) > 0,
    "the reference's low part no longer flattens as the plane's",
  );
  // The sky draws the reshaping; the environment's capture turns it off.
  assert.match(shader, /\*\(1\.-gapG\);\s*open\*=uCloudReshape;/);
  assert.equal(material.uniforms.uCloudReshape.value, 1);
  // The coordinates' weight, bend: 0 over the reference too, but easing in over wider
  // azimuths and radius, and never held off by the clear lane (bending coordinates
  // fast would shear the noise; the lane keeps its own clearing in the density).
  const bendOf = new Function(
    "cloudAz",
    "bl",
    "uCloudReshape",
    "smoothstep",
    `return ${line("bend")}`,
  );
  const bend = (x, y) => {
    let az = azimuthOf({ x, y }, Math.atan2, degrees);
    if (az < 0) az += 360;
    return bendOf(az, Math.max(Math.hypot(x, y), 0.001), 1, smoothstep);
  };
  for (const [x, y] of [
    [-0.7, 1.15],
    [-1.13, 0.12],
    [-2.36, 0.25],
    [-1.34, 2.04],
    [-2.0, 1.3],
    [-1.1, 0.5],
  ])
    assert.equal(bend(x, y), 0, `reference banks keep their coordinates at ${x},${y}`);
  assert.ok(bend(cx, cy) > 0, "the lane's own coordinates may reshape");
  assert.equal(bendOf(150, 2, 0, smoothstep), 0, "the environment's capture: none");
  assert.ok(open(-0.5, 0.6) > 0.9, "above the reference, toward the zenith, it reshapes");
  // It eases over at least 20 degrees on each side of the wedge.
  const [farLeft, farRight] = CLOUD_RESHAPE.bend;
  assert.ok(CLOUD_RESHAPE.wedge[1] - farLeft >= 20 && farRight - CLOUD_RESHAPE.wedge[2] >= 20);
  const scale = CLOUD_RESHAPE.scale;
  assert.ok(scale > 0 && scale <= 1);
  // Read the emitted coordinate factor: the environment capture (reshape 0)
  // must retain its original cloud plane even below the reference dome knee.
  // Reshape 1 must remain exactly the approved live horizon treatment.
  const coordinateFactor = new Function(
    "wedgeR",
    "cloudR",
    "bl",
    "blv",
    "uCloudReshape",
    "bend",
    "mix",
    `return ${shader.match(/vec2 bn=\w+\*(.*);/)[1]}`,
  );
  const blend = (a, b, t) => a + (b - a) * t;
  for (const deg of [0.02, 0.2, 1, 2.6, 3.5, 3.99, 4.01, 5, 15, 40, 80]) {
    const bl = blOf(deg),
      [cloudR, wedgeR] = at(bl);
    assert.equal(
      coordinateFactor(wedgeR, cloudR, bl, bl, 0, 0, blend),
      1,
      `original capture at ${deg}`,
    );
    for (const weight of [0, 0.3, 1])
      assert.ok(
        Math.abs(
          coordinateFactor(wedgeR, cloudR, bl, bl, 1, weight, blend) -
            blend(wedgeR / bl, (cloudR / bl) * scale, weight),
        ) < 1e-12,
        `approved live coordinates at ${deg}`,
      );
  }
  assert.ok(
    shader.includes(
      CLOUD_VORTEX.on
        ? `vec2 bn=bv*mix(mix(1.,wedgeR/blv,uCloudReshape),cloudR/blv*${scale},bend);`
        : `vec2 bn=b*mix(mix(1.,wedgeR/bl,uCloudReshape),cloudR/bl*${scale},bend);`,
    ),
  );
  assert.match(shader, /vec2 p=bn\+2\.98\*\(/);
  // The swirl turns the noise along half a turn of the half-frequency octave.
  const swirlLine = shader.match(/wo\+=bend\*([\d.]+)\*vec2\(cos\(turn\),sin\(turn\)\);/);
  const turnLine = shader.match(/float turn=([\d.]+)\*NV\[0\];/);
  assert.ok(swirlLine && turnLine);
  assert.equal(Number(swirlLine[1]), CLOUD_RESHAPE.swirl);
  // With every weight at full strength, the map from the cloud plane to the noise never
  // folds: the noise is never mirrored into creases. The model below is the emitted
  // code's coordinate path (its value noise, the reference warp, the swirl and the
  // radius and scale above) over the whole plane the shell reaches (|b| <= 1.1/.24).
  const fract = (v) => v - Math.floor(v);
  const noise = (x, y) => {
    const xi = Math.floor(x),
      yi = Math.floor(y);
    let fx = x - xi,
      fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const corner = (cxi, cyi) => {
      const h1 = fract(cxi * 0.1031),
        h2 = fract(cyi * 0.1031),
        h3 = h1;
      const hd = h1 * (h2 + 33.33) + h2 * (h3 + 33.33) + h3 * (h1 + 33.33);
      return fract((h1 + h2 + 2 * hd) * (h3 + hd));
    };
    const top = corner(xi, yi) + (corner(xi + 1, yi) - corner(xi, yi)) * fx,
      bottom = corner(xi, yi + 1) + (corner(xi + 1, yi + 1) - corner(xi, yi + 1)) * fx;
    return top + (bottom - top) * fy;
  };
  assert.ok(shader.includes("vec4 hv=fract((h1+h2+2.*hd)*(h3+hd));"));
  assert.ok(shader.includes("NP[0]=q*.5+vec2(7.3,1.9);"));
  assert.ok(shader.includes("vec2 wo=vec2(.8,-.5)*(NV[0]-.5)*.8*(1.-exp(-dot(wm,wm)));"));
  const turnScale = Number(turnLine[1]);
  const noiseAt = (x, y) => {
    const bl = Math.max(Math.hypot(x, y), 0.001),
      w = bend(x, y),
      [cloudR, wedgeR] = at(bl),
      k = (wedgeR / bl) * (1 - w) + (cloudR / bl) * scale * w;
    const qx = x * k + 5.7,
      qy = y * k + 0.9;
    const nv = noise(qx * 0.5 + 7.3, qy * 0.5 + 1.9);
    const wmx = (x + 1.1) / 1.1,
      wmy = (y - 0.3) / 1.1;
    const shear = (nv - 0.5) * 0.8 * (1 - Math.exp(-(wmx * wmx + wmy * wmy)));
    const turn = turnScale * nv;
    return [
      qx + 0.8 * shear + w * CLOUD_RESHAPE.swirl * Math.cos(turn),
      qy - 0.5 * shear + w * CLOUD_RESHAPE.swirl * Math.sin(turn),
    ];
  };
  const h = 1e-4;
  for (let x = -4.58; x <= 4.58; x += 0.06)
    for (let y = -4.58; y <= 4.58; y += 0.06) {
      if (Math.hypot(x, y) > 1.1 / 0.24) continue;
      const a = noiseAt(x, y),
        dx = noiseAt(x + h, y),
        dy = noiseAt(x, y + h);
      const det = ((dx[0] - a[0]) * (dy[1] - a[1]) - (dy[0] - a[0]) * (dx[1] - a[1])) / (h * h);
      // Never folds; the dome draws the plane's last stretch to the horizon into less noise
      // by design (about 0.046 at its least), so the margin is smaller than above it.
      assert.ok(det > 0.03, `the noise folds at ${x.toFixed(2)},${y.toFixed(2)}`);
    }
  // The banks lift only the open sky, and decisively: clear sky below the octave's [2]
  // and a bank above its [3], so no stray peak of the finer octaves stands alone in the
  // clear as an island; within a bank the next octave cuts darker lanes.
  const bankOf = new Function(
    "open",
    "cloudText",
    "NV",
    "mix",
    "smoothstep",
    `return ${line("bank")}`,
  );
  const mix = (a, b, t) => a + (b - a) * t;
  const bank = (o, nv0, nv2 = 0.5, text = 0) => bankOf(o, text, [nv0, 0, nv2], mix, smoothstep);
  const [clear, lift, from, to] = CLOUD_RESHAPE.banks;
  const lanes = CLOUD_RESHAPE.lanes;
  assert.ok(clear < 0 && lift > 0 && from < to && lanes > 0);
  assert.ok(bank(0, 1) === 0 && bank(0, 0) === 0, "none over the reference");
  assert.ok(bank(0, 1, 0.5, 1) === 0, "nor behind the text there");
  for (const nv0 of [0, from / 2, from])
    for (const nv2 of [0, 0.5, 1])
      assert.ok(Math.abs(bank(1, nv0, nv2) - clear) < 1e-12, "the clear takes no lanes");
  // The clear eases in by open squared, so the wedge's ease never reads as a clear column.
  assert.ok(Math.abs(bank(0.5, 0) - clear / 4) < 1e-12);
  assert.ok(Math.abs(bank(0.5, 1) - lift / 2) < 1e-12);
  for (const nv0 of [to, (to + 1) / 2, 1]) {
    assert.ok(Math.abs(bank(1, nv0) - lift) < 1e-12);
    assert.ok(Math.abs(bank(1, nv0, 1) - (lift + lanes / 2)) < 1e-12);
    assert.ok(Math.abs(bank(1, nv0, 0) - (lift - lanes / 2)) < 1e-12);
  }
  // Even the darkest lane keeps a bank above the clear.
  assert.ok(lift - lanes / 2 > clear);
  let last = -Infinity;
  for (let nv0 = 0; nv0 <= 1; nv0 += 0.01) {
    assert.ok(bank(1, nv0) >= last - 1e-12, "the bank rises with the octave");
    last = bank(1, nv0);
  }
  // Behind the name and intro [0] comes off the reshaped density, so the banks there burn
  // off along their own contours. The guard works on the density only, never the tone:
  // the grade's cel step would turn a screen-space fade of tone into a hard ring.
  const [clearing, textReach] = CLOUD_RESHAPE.text;
  assert.ok(clearing > 0 && clearing < 0.5);
  for (const nv0 of [0, 0.5, 1])
    assert.ok(Math.abs(bank(1, nv0, 0.5, 1) - (bank(1, nv0) - clearing)) < 1e-12);
  const field = cloudFieldGLSL("uTime");
  // It reaches the procedural bank, the vortex and the plate's opacity, never its colour.
  assert.equal(
    field.match(/cloudText/g).length,
    2 + (CLOUD_VORTEX.on ? 1 : 0),
    "the guard reaches the bank, the vortex and the optional cloud plate",
  );
  // The procedural fallback keeps its bounded cover and no lone islands (CLOUD_ISLANDS).
  assert.match(field, /float cover=smoothstep\(\.548-w,\.548\+w,d\);\n/);
  assert.match(
    field.slice(0, field.indexOf("float cw=")).trimEnd(),
    /cover\*=horizonFade\*uClouds;$/,
  );
  // Only the finest octaves count: the medium one (n1) shapes lanes, windows and pockets.
  assert.ok(field.includes("fineD=(g2-.62)*.16+(fine-.5)*.07;"));
  const [c0, c1] = CLOUD_ISLANDS.clear.map((m) => (0.548 - m).toFixed(3)),
    [f0, f1] = CLOUD_ISLANDS.fill.map((m) => (0.548 + m).toFixed(3));
  assert.ok(
    field.includes(
      `if(uNebulaLayers>1.5){float dC=d-fineD;cover=mix(cover,max(cover*smoothstep(${c0},${c1},dC),smoothstep(${f0},${f1},dC)),uCloudReshape);}`,
    ),
  );
  assert.ok(CLOUD_ISLANDS.clear[0] > CLOUD_ISLANDS.clear[1] && CLOUD_ISLANDS.clear[1] > 0);
  assert.ok(CLOUD_ISLANDS.fill[1] > CLOUD_ISLANDS.fill[0] && CLOUD_ISLANDS.fill[0] > 0);
  assert.ok(shader.includes("col+=vec3(.027,.03,.036)*smoothstep(.36,.54,d)*horizonFade*uClouds;"));
  assert.match(shader, /d\+=bank; da\+=bank;/);
  // NV[0] exists only on the high and balanced skies: its readers sit after the
  // octave's own `continue` for the low sky, or inside the >1.5 branch.
  const lowSkip = shader.indexOf("if(k==0 && uNebulaLayers<1.5) continue;");
  assert.ok(lowSkip > 0 && shader.indexOf("float turn=") > lowSkip);
  const bankBranch = shader.indexOf("if(uNebulaLayers>1.5){\nfloat c2=");
  assert.ok(bankBranch > 0 && shader.indexOf("float bank=") > bankBranch);
  assert.ok(shader.indexOf("float bank=") < shader.indexOf("vec2 bankUV="));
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
    return 1 - smoothstep(0, textReach, Math.hypot(fx, fy));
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
  assert.match(shader, /float cloudText=cloudTextAt\(vCloudClip\);/);
  assert.match(material.vertexShader, /vCloudClip = gl_Position;/);
  assert.deepEqual(material.uniforms.slateText.value, { x: 2, y: 2, z: -1, w: -1 });
  const guard = { slateText: { value: {} }, slateAspect: { value: 1 } };
  const guarded = createEstateSkyMaterial(
    { sunDirection: new Vector3(0, 1, 0), shellOpacity: 0.52 },
    guard,
  );
  assert.equal(guarded.uniforms.slateText, guard.slateText);
  assert.equal(guarded.uniforms.slateAspect, guard.slateAspect);
  guarded.dispose();
  material.dispose();
});

test("the cloud vortex turns about the star's eye, never over the reference banks or the capture", () => {
  const material = skyMaterial(),
    shader = material.fragmentShader;
  assert.equal(CLOUD_VORTEX.on, 1);
  assert.ok(Object.isFrozen(CLOUD_VORTEX) && Object.isFrozen(CLOUD_VORTEX.arms));
  // Its ring about the eye is nearly gone (the owner's note of 2026-10-20, "i don't want the
  // ring to be very visible"): far fainter than the arms it sits among.
  assert.ok(CLOUD_VORTEX.ring[0] <= 0.05 && CLOUD_VORTEX.ring[0] < CLOUD_VORTEX.arms[2] / 2);
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // The density's weight takes the reshaping's own wedge and radius, easing out over
  // `protect`: exactly 0 over the reference banks (azimuths 119-176 from radius 1.12
  // out), for any eye, and 0 in the environment's capture (uCloudReshape 0).
  const weight = shader.match(/float vxW=([^;]+);/)[1];
  const protectOf = new Function(
    "cloudAz",
    "bl",
    "uCloudReshape",
    "smoothstep",
    `return ${weight}`,
  );
  const [, from] = CLOUD_RESHAPE.wedge;
  assert.ok(
    from >= 119 &&
      CLOUD_VORTEX.protect[0] >= CLOUD_RESHAPE.wedge[2] &&
      CLOUD_VORTEX.protect[0] < CLOUD_VORTEX.protect[1],
  );
  for (let az = 119; az <= CLOUD_VORTEX.protect[0]; az += 0.5)
    for (let bl = CLOUD_RESHAPE.radius[1]; bl < 4.6; bl += 0.05)
      assert.equal(protectOf(az, bl, 1, smoothstep), 0, `reference banks at ${az},${bl}`);
  assert.equal(protectOf(200, 1.4, 0, smoothstep), 0, "the capture draws none");
  assert.equal(protectOf(200, 1.4, 1, smoothstep), 1, "open sky beyond the wedge");
  assert.match(shader, /smoothstep\(0\.85,1\.12,bl\)\)\*uCloudReshape;/);
  // The turn's angle reads the distance from the eye alone (vxRho, and the guard's hole
  // about it), never the azimuth, the density's shifted disc or its protection, so it
  // never folds the noise; it ends at the reach the eye allows (uVortex.z).
  const turn = shader.match(/float vxA=([^;]+);/)[1];
  assert.doesNotMatch(turn, /vxW|cloudAz|\bbl\b|vxE|vxD/);
  assert.match(turn, /\(1\.-smoothstep\([\d.]+\*uVortex\.z,uVortex\.z,vxRho\)\)/);
  assert.match(turn, /^uVortex\.z>0\.\?uCloudReshape\*vxHole\*/);
  assert.match(
    shader,
    /float vxRho=length\(vxE\),vxHole=mix\(1\.,smoothstep\([\d.]+,[\d.]+,vxRho\),uVortex\.w\);/,
  );
  // Where the turn and the weight are 0 the noise's coordinates and the density are
  // untouched: both sit in branches the reference never takes.
  assert.ok(shader.includes("vec2 bv=b;\nif(vxA>0.){vec2 vxS=vec2(cos(vxA),sin(vxA))"));
  assert.ok(shader.includes("float blv=max(length(bv),.001);\nfloat cloudOut=blv-1.5;"));
  // Out of season (uVortex.z below 0) neither the turn nor the density is taken.
  assert.match(shader, /if\(vxW>0\.&&uVortex\.z>=0\.\)\{vec2 vxL=L\*clamp\(bl\*\.1,\.1,\.2\);/);
  // The turn is a rotation of the local frame by that angle; the arms turn rigidly on
  // the drift clock, a turn in many minutes.
  assert.match(shader, /vxF=vec2\(vxS\.x\*vxE\.x-vxS\.y\*vxE\.y,vxS\.y\*vxE\.x\+vxS\.x\*vxE\.y\)/);
  assert.ok(CLOUD_VORTEX.arms[3] >= 300, "a turn in many minutes");
  assert.ok(
    CLOUD_VORTEX_GLSL.includes(
      `-t*${((2 * Math.PI) / CLOUD_VORTEX.arms[3] / CLOUD_VORTEX.arms[0]).toFixed(8)};`,
    ),
  );
  // The arms are cloud, not a wave (the owner's pick of 2026-10-20, 2 Warm organic): crests
  // narrower than their gaps, a wandering phase and wisps unwound along the spiral, so their
  // breaks turn with them.
  const { crest, wobble, wisp, warm } = CLOUD_VORTEX;
  assert.ok(crest > 1 && wobble > 0 && wisp[0] > 0 && wisp[0] < 1);
  assert.ok(
    CLOUD_VORTEX_GLSL.includes(
      `float arm=2.*pow(.5+.5*cos(${CLOUD_VORTEX.arms[0].toFixed(1)}*sv),${crest})-1.;`,
    ),
  );
  assert.ok(CLOUD_VORTEX_GLSL.includes("vxNoise(r*vec2(cos(sv),sin(sv))*"));
  // The star's warmth on the swirl's lit edges, near the eye, never behind the text.
  assert.ok(warm[0] > 0 && warm[0] <= 0.6 && warm[1] > 0);
  assert.match(shader, /float vxGlow=vxW\*\(1\.-cloudText\)\*exp\(-vxRho\//);
  // Behind the name and intro it takes nothing (the text guard).
  assert.match(shader, /float vxK=vxW\*\(1\.-cloudText\);/);
  // The guard shots keep the star's disc and glow as they were (the bloom they feed
  // reaches the reference banks) and lean the density's disc away from them.
  assert.deepEqual([...CLOUD_VORTEX.guardShots], ["The watch"]);
  assert.match(shader, /length\(vxE-vec2\([\d.]+,[\d.]+\)\*uVortex\.w\)/);
  // Its eye: where a lens sees the star on the cloud plane, as the field maps the
  // shell (b = xz / (max(y, 0) + .24) * 1.1); from the world origin, the star's own
  // direction; set on each cut and refit from the shot's lens (index.js).
  const star = [-72.25, 50, -11.9],
    n = Math.hypot(...star),
    d = star.map((v) => v / n),
    eye = cloudVortexCenter({ x: 0, y: 0, z: 0 }, star, 130);
  assert.ok(Math.abs(eye.x - (d[0] / (d[1] + 0.24)) * 1.1) < 1e-9);
  assert.ok(Math.abs(eye.y - (d[2] / (d[1] + 0.24)) * 1.1) < 1e-9);
  // From The watch's lens the star stands just past the wedge (the reference banks lie
  // left of it on screen), so its turn reaches less far than the disc's rim.
  const watch = cloudVortexCenter({ x: 97.29, y: 26.38, z: -13.99 }, star, 130);
  let az = (Math.atan2(watch.y, watch.x) * 180) / Math.PI;
  if (az < 0) az += 360;
  assert.ok(az > CLOUD_VORTEX.protect[1] && az < 190, `${az}`);
  assert.ok(watch.z > 0.2 && watch.z < CLOUD_VORTEX.radius, `${watch.z}`);
  const index = flat(source("src/scene/index.js"));
  assert.ok(
    index.includes(
      "if (cinematicApplied && (cinematic.shot !== vortexShot || cinematic.frame !== vortexFit)) {",
    ),
  );
  assert.ok(
    index.includes("uVortex.value.w = CLOUD_VORTEX.guardShots.includes(vortexShot?.name) ? 1 : 0;"),
  );
  const { value } = material.uniforms.uVortex;
  assert.equal(value.z, cloudVortexReach(value.x, value.y));
  material.dispose();
});

test("each cut sets the vortex's eye from the star's own position, a real point on the cloud plane", () => {
  // Run index.js's own call with the scene's types: the star is an Object3D's position.
  const index = source("src/scene/index.js"),
    from = index.indexOf("cloudVortexCenter(\n"),
    call = index.slice(from, index.indexOf(";", from));
  const star = [-72.25, 50, -11.9],
    camera = new PerspectiveCamera(),
    material = skyMaterial();
  camera.position.set(97.29, 26.38, -13.99);
  camera.updateMatrixWorld();
  const solarBody = { root: new Object3D() };
  solarBody.root.position.set(...star);
  const names = ["cloudVortexCenter", "camera", "vortexEye", "solarBody", "WORLD", "skyShell"];
  const eye = new Function(...names, `return ${call}`)(
    cloudVortexCenter,
    camera,
    new Vector3(),
    solarBody,
    { SKY_DOME_RADIUS: 130 },
    { material },
  );
  assert.equal(eye, material.uniforms.uVortex.value);
  const expected = cloudVortexCenter(camera.position, star, 130);
  for (const key of ["x", "y", "z"]) {
    assert.ok(Number.isFinite(eye[key]), `${key} is ${eye[key]}`);
    assert.ok(Math.abs(eye[key] - expected[key]) < 1e-9);
  }
  material.dispose();
});

test("the maelstrom comes now and then, and each shot has it whole or not at all", () => {
  const [first, cycle, span] = CLOUD_VORTEX.life;
  assert.ok(Object.isFrozen(CLOUD_VORTEX.life));
  assert.ok(span > 0 && span < cycle / 2, "occasionally");
  // Calm before the first.
  for (let t = 0; t < first; t += 0.5) assert.equal(cloudVortexPresent(t), false);
  // Once each cycle, at a seeded moment, it stands for `span`.
  const spans = [];
  let start = null,
    previous = false;
  for (let t = 0; t < 3600; t += 0.25) {
    const here = cloudVortexPresent(t);
    assert.equal(typeof here, "boolean");
    if (here && !previous) start = t;
    if (!here && previous) spans.push(t - start);
    previous = here;
  }
  const cycles = (3600 - first) / cycle;
  assert.ok(spans.length >= Math.floor(cycles) - 1 && spans.length <= Math.ceil(cycles));
  for (const stood of spans) assert.ok(Math.abs(stood - span) <= 0.25, `stood ${stood} s`);
  // The shader has no life of its own, so it is never seen forming: the reach (uVortex.z)
  // gives all of it or none, decided as each shot opens and kept through its refits.
  const shader = skyMaterial().fragmentShader;
  assert.doesNotMatch(shader, /vxLife/);
  const index = flat(source("src/scene/index.js"));
  assert.match(
    index,
    /if \(cinematic\.shot !== vortexShot\) \{ commitShotSky\(shotSun, letterboxShare\(width, height\)\);[^}]*?const growthShown = !filmActive \|\| Boolean\(cinematic\.shot\?\.growth\); if \(growthRoot\) growthRoot\.visible = growthShown; GROWTH_SHOT\.value = growthShown \? 1 : 0; vortexHere = vortexSeason && !state\.profile\.lean && cloudVortexPresent\(skyShell\.material\.uniforms\.uTime\.value\); \} vortexShot = cinematic\.shot;/,
  );
  assert.match(
    index,
    /skyShell\.material\.uniforms\.uVortex\.value\); if \(!vortexHere\) skyShell\.material\.uniforms\.uVortex\.value\.z = -1;/,
  );
});

test("the vortex's turn never folds the noise and never reaches the reference banks, from any eye", () => {
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const VX = CLOUD_VORTEX,
    [, from, to] = CLOUD_RESHAPE.wedge,
    near = CLOUD_RESHAPE.radius[1];
  // The emitted turn (estate-sky.js VORTEX_FRAME): b to bv about an eye, guard w.
  const turn = (eye, w, b) => {
    const l = Math.hypot(eye.x, eye.y),
      R = [eye.x / l, eye.y / l],
      T = [-R[1], R[0]],
      D = [b[0] - eye.x, b[1] - eye.y],
      E = [D[0] * T[0] + D[1] * T[1], (D[0] * R[0] + D[1] * R[1]) * VX.squash],
      rho = Math.hypot(...E),
      hole = 1 + (smoothstep(VX.hole[0], VX.hole[1], rho) - 1) * w,
      A =
        eye.z > 0
          ? ((hole * VX.twist) / (1 + (rho * rho) / VX.eye[1] ** 2)) *
            (1 - smoothstep(VX.fade * eye.z, eye.z, rho))
          : 0;
    if (!(A > 0)) return [b, 0];
    const F = [Math.cos(A) * E[0] - Math.sin(A) * E[1], Math.sin(A) * E[0] + Math.cos(A) * E[1]];
    return [
      [
        eye.x + F[0] * T[0] + (F[1] / VX.squash) * R[0],
        eye.y + F[0] * T[1] + (F[1] / VX.squash) * R[1],
      ],
      A,
    ];
  };
  // Every shot's lens at 1600x900 and the phones' The watch and Portrait (The watch
  // with its guard, and without), and a sweep of eyes all round the wedge.
  const star = [-72.25, 50, -11.9],
    eyes = [
      [97.29, 26.38, -13.99, 1],
      [97.29, 26.38, -13.99, 0],
      [59.27, 2.98, 173.19, 0],
      [1.73, 18.58, 34.77, 0],
      [35.52, 10.78, -16.53, 0],
      [-5, 19.36, -29.6, 0],
      [81.72, 0.77, -28.67, 0],
      [46.92, -4.93, 27.44, 0],
      [20.19, 1.6, 16.38, 0],
      [41.4, -1.45, 11.94, 0],
      [153.57, 21.62, -8.35, 1],
      [99.09, 0.08, -90.99, 0],
    ].map(([x, y, z, w]) => [cloudVortexCenter({ x, y, z }, star, 130), w]);
  for (let deg = 100; deg <= 260; deg += 8)
    for (const bl of [1.0, 1.2, 1.45, 1.8]) {
      const a = (deg * Math.PI) / 180,
        x = bl * Math.cos(a),
        y = bl * Math.sin(a);
      eyes.push([{ x, y, z: cloudVortexReach(x, y) }, 0]);
    }
  const h = 1e-5;
  let worst = Infinity,
    turned = 0;
  for (const [eye, w] of eyes) {
    assert.ok(eye.z >= 0 && eye.z <= VX.radius);
    // The turn is a rotation by an angle of the distance alone: the map keeps area,
    // so its Jacobian determinant stays 1 (finite differences across the hole's edge
    // read a little less), and it never turns over.
    for (let x = eye.x - 0.45; x <= eye.x + 0.45; x += 0.009)
      for (let y = eye.y - 0.55; y <= eye.y + 0.55; y += 0.009) {
        const [p, A] = turn(eye, w, [x, y]);
        if (!(A > 0)) continue;
        turned++;
        const px = turn(eye, w, [x + h, y])[0],
          py = turn(eye, w, [x, y + h])[0];
        worst = Math.min(
          worst,
          ((px[0] - p[0]) * (py[1] - p[1]) - (px[1] - p[1]) * (py[0] - p[0])) / (h * h),
        );
      }
    // Over the reference banks the turn is exactly 0, whatever the eye.
    for (let az = from; az <= to; az += 1)
      for (let bl = near; bl < 3; bl += 0.02) {
        const a = (az * Math.PI) / 180;
        assert.equal(turn(eye, w, [bl * Math.cos(a), bl * Math.sin(a)])[1], 0, `${az},${bl}`);
      }
  }
  assert.ok(turned > 10000, `${turned}`);
  assert.ok(worst > 0.5, `the turn folds: det ${worst}`);
});

test("sky drift follows the scheduler clock, freezes for reduced motion and stops on disposal", () => {
  const atmosphere = createSceneAtmosphere({ parent: new Group(), profile });
  const sky = { uniforms: { uTime: { value: 0 } } };
  atmosphere.setSkyMaterial(sky);
  atmosphere.update({ elapsedSeconds: 12 });
  assert.equal(sky.uniforms.uTime.value, 12);
  atmosphere.update({ elapsedSeconds: 24, reducedMotion: true });
  assert.equal(sky.uniforms.uTime.value, 12);
  atmosphere.update({ elapsedSeconds: 25 });
  assert.equal(sky.uniforms.uTime.value, 25);
  atmosphere.dispose();
  atmosphere.update({ elapsedSeconds: 30 });
  assert.equal(sky.uniforms.uTime.value, 25);
});

test("the maelstrom is spooky October's, with the lightning, by one date the scene starts with", () => {
  assert.deepEqual([...CLOUD_VORTEX.months], [10], "the owner's call of 2026-10-13");
  for (const [date, season] of [
    [new Date(2026, 9, 1), true],
    [new Date(2026, 9, 31, 23, 59), true],
    [new Date(2026, 8, 30, 23, 59), false],
    [new Date(2026, 10, 1), false],
    [new Date(2027, 0, 15), false],
  ])
    assert.equal(cloudVortexInSeason(date), season, String(date));
  // Gentler since the quiet cut: it frames the star without shouting.
  assert.ok(
    CLOUD_VORTEX.twist <= 3.5 && CLOUD_VORTEX.arms[2] <= 0.15 && CLOUD_VORTEX.ring[0] <= 0.2,
  );
  const index = flat(source("src/scene/index.js"));
  assert.match(
    index,
    /const sceneDate = new Date\(\); const vortexSeason = cloudVortexInSeason\(sceneDate\);/,
  );
  assert.equal(index.match(/new Date\(/g).length, 1, "one date for the whole storm");
  // The reach starts below 0, and out of season no shot takes it.
  assert.match(
    index,
    /skyShell\.material\.depthWrite = false; skyShell\.material\.uniforms\.uVortex\.value\.z = -1;/,
  );
  assert.match(index, /vortexHere = vortexSeason && !state\.profile\.lean && cloudVortexPresent\(/);
  assert.equal(index.match(/vortexHere = (?!false;)/g).length, 1, "no other shot takes it");
  assert.match(index, /createLightning\(\{ lib: \{[^}]*\}, [^}]*date: sceneDate,? \}\)/);
});

test("the bootstrap centres the sky shell on the world origin", () => {
  const index = flat(source("src/scene/index.js"));
  // The shell is a sphere of WORLD.SKY_DOME_RADIUS about the world origin, and its
  // banks' text guard borrows the ground's text boxes, made just before it.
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

test("every part of the star writes the star's layer mask, and the glow faces the lens", () => {
  const parent = new Group(),
    camera = new PerspectiveCamera();
  camera.position.set(0, 2, 20);
  const controller = createSolarBody({
    parent,
    camera,
    position: new Vector3(0, 0, -60),
  });
  const mesh = (name) => controller.root.getObjectByName(name),
    disc = mesh("solar-disc"),
    glow = mesh("solar-glow");
  // Each part's alpha adds STAR_LAYER times its coverage (constant-alpha), so
  // the grade keeps the star out of the cloud banks' cel step.
  for (const part of [disc, glow]) {
    assert.equal(part.material.blending, 5, part.name);
    assert.equal(part.material.blendSrcAlpha, 213, part.name);
    assert.equal(part.material.blendDstAlpha, 201, part.name);
    assert.equal(part.material.blendAlpha, STAR_LAYER, part.name);
  }
  assert.equal(disc.material.blendDst, 205, "the disc draws over");
  assert.equal(glow.material.blendDst, 201, "the glow adds light");
  assert.equal(glow.material.depthWrite, false);
  // The glow's plane faces the lens.
  controller.update({ elapsedSeconds: 1 });
  camera.updateMatrixWorld();
  assert.ok(glow.quaternion.angleTo(camera.getWorldQuaternion(new Quaternion())) < 1e-6);
  controller.dispose();
});

test("the cloud artwork keeps its own soft detail without procedural brush edges or bristles", () => {
  const field = cloudFieldGLSL();
  const shader = skyMaterial().fragmentShader;
  assert.doesNotMatch(field, /brushEdge|float be=/);
  assert.doesNotMatch(shader, /float bs=|cloudCol\*=1\.\+/);
  const artwork = shader.indexOf("cloudCol=mix(cloudCol,cp.rgb,cw);");
  assert.ok(artwork > 0 && artwork < shader.indexOf("vec3 kn=vec3(.64,.62,.66)"));
  assert.ok(
    field.includes("float cw=uCloudMix*uCloudReshape;"),
    "the authored environment capture excludes the plate",
  );
});

test("golden hour: an amber horizon under a dusk blue, deep enough overhead for the light text", () => {
  const { horizon, mid, zenith, cloudShade, cloudLit, shell } = GOLDEN_SKY;
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Warm at the horizon, blue above it, darkening upward.
  assert.ok(horizon[0] > horizon[2] && zenith[2] > zenith[0] && mid[2] > mid[0]);
  assert.ok(luma(horizon) > luma(mid) && luma(mid) > luma(zenith));
  // The text (#f7f1ea, about 0.89 relative luminance) keeps 5:1 over the sky above the
  // horizon's glow: its shown colour, display-referred, at most about 0.13 there.
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  for (const c of [mid, zenith]) assert.ok((0.89 + 0.05) / (luma(c.map(lin)) + 0.05) >= 5, `${c}`);
  // Sunlit cloud gold, its shade a dusk blue; all given over the shell's opacity.
  assert.ok(cloudLit[0] > cloudLit[2] && cloudShade[2] > cloudShade[0]);
  assert.equal(shell, 0.52);
});
