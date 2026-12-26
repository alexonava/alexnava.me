// The film's distant firelights (far-fires.js): their layout on the plain, their
// light and air, the guards that keep them off the text, the subjects and The
// watch's reference clouds, and their clock.

import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  CustomBlending,
  Group,
  Mesh,
  MeshBasicMaterial,
  OneFactor,
  PerspectiveCamera,
  SrcAlphaFactor,
  ZeroFactor,
} from "three";
import {
  createFarFires,
  FAR_FIRES,
  farFireCount,
  farFireGround,
  farFireLayout,
  kelvinColor,
} from "../src/scene/far-fires.js";
import { RANGE_MIST, RANGE_MIST_SHAPE, TERRAIN_EDGE } from "../src/scene/hill-silhouette.js";
import { foothillHeight } from "../src/scene/terrain-build.js";
import { createSlateContacts, TERRAIN_BASE } from "../src/scene/mud-ground.js";
import { MIST_AIR, MIST_PARS, MIST_UNIFORMS, mistOn } from "../src/scene/drifting-mist.js";
import { coastDistance } from "../src/scene/ocean.js";
import { flat, source } from "./support/code.mjs";

test("the default is the scattered layout: eight small clusters of one to six fires, all on the land", () => {
  // The clusters out past the fault went into the sea with the ranges (ocean.js).
  assert.equal(FAR_FIRES.clusters.length, 8);
  for (const [azimuth, distance, spread, count, power] of FAR_FIRES.clusters) {
    assert.ok(azimuth >= 0 && azimuth < 360);
    assert.ok(count >= 1 && count <= 6, "one to six fires a cluster");
    assert.ok(spread >= 0 && power > 0 && power <= 1.5);
    // Out on the plain and the foothills, beyond the estate and its knoll, and never at sea.
    assert.ok(distance >= 120, `cluster at ${distance} units stands inside the estate`);
    const a = (azimuth * Math.PI) / 180;
    assert.ok(
      coastDistance(distance * Math.cos(a), distance * Math.sin(a)) > 60,
      `cluster at ${azimuth} degrees stands in the sea`,
    );
  }
  assert.equal(FAR_FIRES.glow.cluster, -1, "the scattered fires lift no settlement glow");
  assert.ok(FAR_FIRES.enabled);
});

test("the fires burn at 2000-2500 K, amber to deep orange", () => {
  assert.deepEqual([...FAR_FIRES.colour.kelvin], [2000, 2500]);
  const [deep, amber] = FAR_FIRES.colour.kelvin.map(kelvinColor);
  for (const [r, g, b] of [deep, amber]) {
    assert.equal(r, 1);
    assert.ok(g > b && g < 0.5, "warm: green well under red, blue under green");
  }
  assert.ok(amber[1] > deep[1] && amber[2] > deep[2], "the hotter fire is the paler");
  // Display sRGB of Helland's fit: 2000 K is (255, 137, 14).
  const display = (v) =>
    Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  assert.deepEqual(deep.map(display), [255, 137, 14]);
  // A guttering fire sinks deeper orange, never toward white or blue.
  const [r, g, b] = FAR_FIRES.colour.gutter;
  assert.ok(r === 1 && g < 1 && b < g);
});

test("each fire stands on the film terrain's plain or foothills, or the far plain's level", () => {
  for (let r = 120; r < TERRAIN_EDGE; r += 7)
    for (let a = 0; a < 360; a += 13) {
      const x = r * Math.cos((a * Math.PI) / 180),
        z = r * Math.sin((a * Math.PI) / 180);
      assert.ok(
        Math.abs(farFireGround(x, z) - (TERRAIN_BASE + foothillHeight(x, z))) < 1e-9,
        `ground at ${r}, ${a} degrees`,
      );
    }
  assert.equal(farFireGround(TERRAIN_EDGE + 1, 0), TERRAIN_BASE);
  assert.equal(farFireGround(0, -2000), TERRAIN_BASE);
  for (const fire of farFireLayout()) {
    const ground = farFireGround(fire.x, fire.z);
    assert.ok(Math.abs(fire.y - ground - FAR_FIRES.lift) < 1e-9, "lifted a flame's height");
  }
});

test("the layout is deterministic, inside its clusters, and the balanced share keeps every cluster", () => {
  const fires = farFireLayout(),
    again = farFireLayout();
  assert.deepEqual(fires, again, "the same seed, the same fires");
  assert.equal(
    fires.length,
    FAR_FIRES.clusters.reduce((sum, cluster) => sum + cluster[3], 0),
  );
  for (const fire of fires) {
    const [azimuth, distance, spread] = FAR_FIRES.clusters[fire.cluster],
      a = (azimuth * Math.PI) / 180;
    assert.ok(
      Math.hypot(fire.x - distance * Math.cos(a), fire.z - distance * Math.sin(a)) <= spread + 1e-9,
    );
    assert.ok(fire.temperature >= 0 && fire.temperature < 1 && fire.kind === 0);
    assert.ok(fire.power > 0 && fire.power <= FAR_FIRES.clusters[fire.cluster][4]);
  }
  const shifted = farFireLayout({ ...FAR_FIRES, seed: FAR_FIRES.seed + 1 });
  assert.notDeepEqual(shifted, fires, "the seed places them");
  // Balanced draws the first share of the ranked list: each cluster's first fires.
  const kept = fires.slice(0, farFireCount(fires, "balanced"));
  assert.equal(kept.length, Math.ceil(fires.length * FAR_FIRES.balanced.share));
  assert.ok(kept.length < fires.length);
  assert.deepEqual(
    new Set(kept.map((fire) => fire.cluster)).size,
    FAR_FIRES.clusters.length,
    "every cluster keeps a fire on balanced",
  );
  assert.equal(farFireCount(fires, "high"), fires.length);
});

test("a settlement's glow rides first, above its cluster's heart, sized from its spread", () => {
  const config = {
    ...FAR_FIRES,
    clusters: [[184, 520, 42, 64, 0.75, 0.12], ...FAR_FIRES.clusters.slice(1)],
    glow: { ...FAR_FIRES.glow, cluster: 0, gain: 0.18 },
  };
  const fires = farFireLayout(config),
    [glow] = fires,
    town = fires.filter((fire) => fire.cluster === 0 && fire.kind === 0);
  assert.equal(glow.kind, 1);
  assert.equal(town.length, 64);
  assert.ok(Math.abs(glow.x - town.reduce((s, f) => s + f.x, 0) / 64) < 1e-9);
  assert.equal(glow.power, 42 * config.glow.width);
  assert.ok(glow.y > farFireGround(glow.x, glow.z), "it lifts into the haze above the cluster");
  // The valley's far side climbs: its farthest fires stand highest.
  const far = town.reduce((a, b) => (Math.hypot(a.x, a.z) > Math.hypot(b.x, b.z) ? a : b)),
    near = town.reduce((a, b) => (Math.hypot(a.x, a.z) < Math.hypot(b.x, b.z) ? a : b));
  assert.ok(far.y > near.y + 5);
  assert.equal(farFireCount(fires, "balanced", config) > 0 && fires[0].kind, 1);
});

test("far fires draw in front of the ranges and behind every nearer surface", () => {
  const world = source("src/scene/world.js"),
    near = Number(world.match(/CAMERA_NEAR: ([\d.]+)/)[1]),
    far = Number(world.match(/CAMERA_FAR: ([\d.]+)/)[1]);
  // Perspective NDC depth; the ranges stand on the far plane, at 1 (hill-silhouette.js).
  const ndc = (d) => (far + near) / (far - near) - (2 * far * near) / ((far - near) * d);
  assert.match(flat(source("src/scene/hill-silhouette.js")), /gl_Position\.z=gl_Position\.w;/);
  assert.ok(ndc(FAR_FIRES.haze.draw) < 1, "in front of the ranges");
  assert.ok(FAR_FIRES.haze.draw < far);
  // Beyond the terrain's edge every fire is at least the draw distance away from
  // a lens inside the estate's reach, so terrain nearer than it still hides it.
  assert.ok(FAR_FIRES.haze.draw > TERRAIN_EDGE);
  // The far plain ends at the ranges' ground line, where their mist lies.
  assert.equal(FAR_FIRES.haze.feet, -RANGE_MIST_SHAPE.floor);
  const material = createFarFires({ parent: new Group() }).root.material;
  assert.match(material.vertexShader, /min\(1\.,320\.0\/length\(e\)\)/);
});

test("the fires are one depth-tested draw of added light that keeps the depth layer, no light and no texture", () => {
  const parent = new Group(),
    fires = createFarFires({ parent, profile: { tier: "high" } });
  assert.equal(parent.children.length, 1);
  const points = parent.children[0];
  // Squares, never GL points: Windows builds a point's geometry shader inside its first draw,
  // which held the first frame that showed the fires for over 200 ms.
  assert.ok(points instanceof Mesh && !points.isPoints);
  assert.doesNotMatch(points.material.vertexShader + points.material.fragmentShader, /gl_Point/);
  assert.equal(points.name, "far-fires");
  let lights = 0;
  parent.traverse((object) => (lights += object.isLight ? 1 : 0));
  assert.equal(lights, 0);
  const m = points.material;
  assert.equal(m.blending, CustomBlending);
  assert.deepEqual(
    [m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha],
    [SrcAlphaFactor, OneFactor, ZeroFactor, OneFactor],
  );
  assert.ok(m.depthTest && !m.depthWrite && m.transparent && !m.fog);
  for (const uniform of Object.values(m.uniforms))
    assert.ok(!uniform.value?.isTexture, "no texture");
  // After the ranges (-0.5 and -0.6), so their compressed depth never covers them.
  assert.ok(points.renderOrder > -0.5);
  // Hidden until the film shows.
  assert.equal(points.visible, false);
  fires.setFilmActive(true);
  assert.equal(points.visible, true);
  fires.setFilmActive(false);
  assert.equal(points.visible, false);
  assert.equal(fires.dispose(), true);
  assert.equal(parent.children.length, 0);
  assert.equal(fires.dispose(), false);
});

test("the fires' cores stay under the bloom's threshold, and the air reddens and dims them", () => {
  const { vertexShader } = createFarFires({ parent: new Group() }).root.material;
  // The air behind the fires, measured (2026-10-09, storm-fx round 2,
  // captures/fires2/air): the scene's luminance before the grade, as the bloom's
  // high-pass reads it, with the drifting mist on, at six phases from 8 to 47 s, in
  // every shot that shows fires (The watch, Watch and tree, Portrait and Root and
  // lantern at 1600x900 high; The watch and Portrait at 2560x1080 high; Portrait,
  // Watch and tree, Lantern study and Root and lantern at 390x844 balanced): at
  // most 0.30 (0.28 under a fire's core). With the fires the high-pass saw at most
  // 0.72, and no pixel reached UnrealBloomPass's 0.9 threshold (postprocess.js).
  const MEASURED_AIR = 0.3;
  assert.match(
    source("src/scene/postprocess.js"),
    /BLOOM_LIGHTS = Object\.freeze\(\{ threshold: 0\.9,[\s\S]+new UnrealBloomPass\(size, 0\.18, 0\.45, BLOOM_LIGHTS\.threshold\)/,
  );
  const { peak, edge, air, land } = FAR_FIRES.light;
  // Core and halo at the flicker's crest reach at most `peak`, and with the air
  // behind them at most `edge`, under the threshold: over the measured air the
  // ceiling is `peak` itself (edge - peak is that air), and where a lit bank of
  // the drifting mist lifts the air further (over the plain's own air), or the
  // ranges' feet stand behind it (`land`, from eye level up), the ceiling drops with it.
  assert.ok(peak + MEASURED_AIR < 0.9 && edge < 0.9);
  assert.ok(edge - peak >= MEASURED_AIR - 1e-9 && air < MEASURED_AIR && land > MEASURED_AIR);
  assert.match(
    vertexShader,
    /float peak=dot\(vCore\+vHalo,vec3\(\.2126,\.7152,\.0722\)\)\*1\.22;\s*vec3 behind=vec3\(mix\(0\.2,0\.45,smoothstep\(-\.01,0\.,slope\)\)\);\s*float room=min\(0\.55,0\.85-dot\(behind\*air\.a\+air\.rgb,vec3\(\.2126,\.7152,\.0722\)\)\);\s*float cap=min\(1\.,max\(room,0\.\)\/max\(peak,1e-4\)\)\*f\*veil;\s*vCore\*=cap;\s*vHalo\*=cap;/,
  );
  // The owner's brighter pick (2026-10-09): bigger, hotter cores and halos.
  assert.deepEqual([FAR_FIRES.light.core, FAR_FIRES.light.halo, peak], [3.8, 0.6, 0.55]);
  assert.deepEqual([[...FAR_FIRES.size.core], FAR_FIRES.size.halo], [[0.75, 1.4], 9.5]);
  // Nor does light pile up: a cluster's fires stand apart as seen from the estate.
  const fires = farFireLayout();
  for (const a of fires)
    for (const b of fires) {
      if (a === b || a.cluster !== b.cluster) continue;
      const [azimuth, distance] = FAR_FIRES.clusters[a.cluster],
        u = (azimuth * Math.PI) / 180,
        dx = a.x - b.x,
        dz = a.z - b.z;
      const across = -Math.sin(u) * dx + Math.cos(u) * dz,
        along = Math.cos(u) * dx + Math.sin(u) * dz;
      assert.ok(Math.hypot(across, 0.03 * along) > FAR_FIRES.gap * distance);
    }
  const [r, g, b] = FAR_FIRES.haze.redden;
  assert.ok(r < g && g < b, "blue goes first, red last");
  assert.match(
    vertexShader,
    /vec3 T=exp\(-D\/2200\.0\*vec3\(0\.8,1\.0,1\.45\)\)\*\(1\.-0\.6\*mist\);/,
  );
  // The shot's low mist on the ranges' feet, shared with the ranges and the slate.
  assert.equal(createFarFires({ parent: new Group() }).uniforms.uMist, RANGE_MIST);
});

test("the drifting mist veils each fire as it veils the plain there, through its own march", () => {
  assert.ok(mistOn);
  const fires = createFarFires({ parent: new Group() }),
    { vertexShader } = fires.root.material;
  // The mist's own march (drifting-mist.js), not a copy of it: the same text, giving what it adds
  // and keeps apart, so it marches the same banks.
  assert.ok(vertexShader.includes(MIST_PARS + MIST_AIR));
  const body = (text, from, to) => text.split(from)[1].split(to)[0],
    soft = /vec3 mistOver\(vec3 c,vec3 world\)\{return mistMarch\(c,world,(.+)\);\}/.exec(
      MIST_PARS,
    )[1],
    march = body(MIST_PARS, "vec3 mistMarch(vec3 c,vec3 world,float soft){", "return mix("),
    veil = /return mix\(c,c\*keep\+glow,([\d.]+)\);\}/.exec(MIST_PARS)[1];
  assert.ok(march.split("return c;").length > 3 && march.includes("for(int i=0;i<4;i++)"));
  assert.equal(
    MIST_AIR,
    `vec4 mistAir(vec3 world){float soft=${soft};${march.replaceAll("return c;", "return vec4(0.,0.,0.,1.);")}return vec4(glow,keep-1.)*${veil}+vec4(0.,0.,0.,1.);}`,
  );
  // Marched once: the program with three marches held a first visit's frame while it was built.
  const main = vertexShader.split("void main(){")[1];
  assert.equal(main.split("mistAir(").length, 2);
  assert.doesNotMatch(main, /mist(Over|March)\(/);
  // Half its depth (haze.drift): a bank still dims a fire inside it, by up to 30%,
  // while the far plain's standing mist leaves the owner's brighter fires bright.
  assert.equal(FAR_FIRES.haze.drift, 0.5);
  assert.ok(vertexShader.includes("float veil=mix(1.,air.a,0.5);"));
  // At the fire's eased reach (where it stands against the ranges), on its core,
  // halo and the settlement's glow alike.
  assert.ok(vertexShader.includes("*keep*veil;"));
  assert.ok(vertexShader.includes("*f*veil;"));
  // The mist's uniforms are lent, never copied.
  for (const name of ["mistDrift", "mistFrame"])
    assert.equal(fires.uniforms[name], MIST_UNIFORMS[name]);
  // Off, nothing marches.
  const off = createFarFires({
    parent: new Group(),
    config: { ...FAR_FIRES, haze: { ...FAR_FIRES.haze, drift: 0 } },
  }).root.material.vertexShader;
  assert.ok(off.includes("float veil=1.;"));
});

test("the fires breathe on the scene clock and hold for pauses and reduced motion", () => {
  const fires = createFarFires({ parent: new Group() }),
    time = fires.uniforms.uTime;
  fires.update({ deltaSeconds: 0.5 });
  assert.equal(time.value, 0, "nothing runs while the film is off");
  fires.setFilmActive(true);
  fires.update({ deltaSeconds: 0.05 });
  assert.equal(time.value, 0.05);
  fires.update({ deltaSeconds: 0.05, reducedMotion: true });
  fires.update({ deltaSeconds: 0.05, motionPaused: true });
  assert.equal(time.value, 0.05);
  fires.update({ deltaSeconds: 5 });
  assert.ok(Math.abs(time.value - 0.15) < 1e-12, "a long frame advances at most 0.1 s");
  // Slow irregular breath and flutter, never a strobe: under 3 Hz.
  const { vertexShader } = fires.root.material;
  assert.match(vertexShader, /fn\(t\*\(\.45\+\.35\*aFire\.z\)\+s\)/);
  assert.match(vertexShader, /fn\(t\*\(1\.7\+\.9\*fract\(s\*\.37\)\)\+s\*3\.1\)/);
  assert.ok(FAR_FIRES.flicker.rate * 2.6 < 3);
  assert.ok(FAR_FIRES.flicker.breath + FAR_FIRES.flicker.flutter < 0.3);
});

test("balanced draws fewer fires, with no pools and a smaller halo", () => {
  const fires = createFarFires({ parent: new Group(), profile: { tier: "balanced" } }),
    { geometry } = fires.root;
  assert.equal(geometry.instanceCount, farFireCount(fires.fires, "balanced"));
  assert.equal(fires.uniforms.uPool.value, 0);
  assert.equal(fires.uniforms.uHalo.value, FAR_FIRES.balanced.halo);
  fires.applyQuality({ tier: "high" }, { pixelRatio: 1.5 });
  assert.equal(geometry.instanceCount, fires.fires.length);
  assert.equal(fires.uniforms.uPool.value, FAR_FIRES.light.pool);
  assert.equal(fires.uniforms.uPixelRatio.value, 1.5);
  fires.resize({ height: 900 });
  assert.equal(fires.uniforms.uHeight.value, 1350);
  fires.setPixelRatio(1);
  assert.deepEqual([fires.uniforms.uPixelRatio.value, fires.uniforms.uHeight.value], [1, 900]);
});

test("the fires borrow the slate's text boxes, and The watch keeps its reference clouds clear", () => {
  const contacts = createSlateContacts(),
    fires = createFarFires({ parent: new Group(), textGuard: contacts });
  for (const name of ["slateText", "slateAbout", "slateAspect"])
    assert.equal(fires.uniforms[name], contacts[name], `${name} is lent, not copied`);
  const { vertexShader } = fires.root.material;
  assert.match(
    vertexShader,
    /\(1\.-near\(slateText,v,0\.,0\.06\)\)\*\(1\.-near\(slateAbout,v,0\.,0\.04\)\)/,
  );
  // The 1100x440 top-left crop at 1600x900 lies inside The watch's kept-clear rect.
  const [x0, y0, x1, y1] = FAR_FIRES.shots["The watch"].clear;
  assert.ok(x0 <= 0 && y1 >= 1 && x1 >= 1100 / 1600 && y0 <= 1 - 440 / 900);
  let shot = { name: "The watch" };
  const camera = new PerspectiveCamera(),
    guarded = createFarFires({ parent: new Group(), camera, shot: () => shot });
  guarded.setFilmActive(true);
  guarded.update({});
  assert.deepEqual(guarded.uniforms.uClear.value.toArray(), [
    ...FAR_FIRES.shots["The watch"].clear,
  ]);
  shot = { name: "Portrait" };
  guarded.update({});
  assert.deepEqual(guarded.uniforms.uClear.value.toArray(), [2, 2, -1, -1]);
});

test("the subject's silhouette keeps the fires off it, band by band", () => {
  const camera = new PerspectiveCamera(30, 16 / 9, 0.1, 450);
  camera.position.set(0, 5, 60);
  camera.lookAt(0, 5, 0);
  camera.updateMatrixWorld();
  const subject = new Group(),
    trunk = new Mesh(new BoxGeometry(6, 24, 6), new MeshBasicMaterial());
  trunk.position.y = 12;
  subject.add(trunk);
  const behind = new Group();
  behind.add(new Mesh(new BoxGeometry(4, 4, 4), new MeshBasicMaterial()));
  behind.position.set(0, 2, 120);
  // The one subject is the tree: null until it loads.
  let roots = [null];
  const fires = createFarFires({ parent: new Group(), camera, subjects: () => roots });
  fires.setFilmActive(true);
  fires.update({});
  const rects = fires.uniforms.uSubjects.value,
    bands = FAR_FIRES.guard.bands;
  assert.equal(rects.length, bands);
  assert.ok(
    rects.every((r) => r.x > r.z),
    "no subject yet covers nothing",
  );
  // A subject wholly behind the lens covers nothing.
  roots = [behind];
  fires.update({});
  assert.ok(rects.every((r) => r.x > r.z));
  roots = [subject];
  fires.update({});
  // Its bands stack up the canvas about its centre line.
  for (let i = 0; i < bands; i++) {
    const r = rects[i];
    assert.ok(r.x < 0.5 && r.z > 0.5 && r.x > 0.4, `band ${i} spans the trunk's width`);
    if (i) assert.ok(r.w > rects[i - 1].w, "each band higher than the one below");
  }
  // The bands follow the subject when its root moves (a new scene offset).
  const before = rects[0].y;
  subject.position.y = -2;
  subject.updateMatrixWorld(true);
  fires.update({});
  assert.ok(rects[0].y < before);
  // A part committed later (the lantern on the tree) is measured within 30 frames.
  const widthBefore = rects[0].z - rects[0].x,
    lantern = new Mesh(new BoxGeometry(2, 2, 2, 2, 2, 2), new MeshBasicMaterial());
  lantern.position.set(9, 1, 0);
  subject.add(lantern);
  subject.updateMatrixWorld(true);
  for (let i = 0; i < 30; i++) fires.update({});
  assert.ok(rects[0].z - rects[0].x > widthBefore + 0.01, "the committed part widens its band");
  assert.match(
    fires.root.material.vertexShader,
    /for\(int i=0;i<8;i\+\+\)keep\*=1\.-near\(uSubjects\[i\],v,0\.012,0\.02\);/,
  );
});

test("the bootstrap adds the fires under the ground's root and shows them with the film", () => {
  const index = flat(source("src/scene/index.js"));
  assert.match(
    index,
    /const farFires = createFarFires\(\{ parent: environmentRoot, camera, subjects: \(\) => \[treeArchitecture\?\.root\], shot: shotOnScreen, textGuard: groundContacts, profile: state\.profile \}\); subsystemRegistry\.register\(farFires\);/,
  );
  assert.match(index, /rockScatter\.setFilmActive\(active\); farFires\.setFilmActive\(active\);/);
});

test("each fire's square is as wide as its shape in the pixels of whatever it is drawn to, its own pixels y down", () => {
  const { root, uniforms } = createFarFires({ parent: new Group() }),
    { vertexShader } = root.material,
    viewport = [0, 0, 1280, 536];
  // The viewport is read at each draw: a tier's step, a resize or a draw into a smaller target.
  root.onBeforeRender({ getCurrentViewport: (view) => view.set(...viewport) });
  assert.deepEqual(uniforms.uView.value.toArray(), viewport);
  // The shader's own two lines, an axis at a time.
  const line = (name) => vertexShader.split(`${name}=`)[1].split(";")[0],
    run = (code, axis, corner) =>
      new Function(
        ...["aCorner", "shape", "view", "w"],
        `return ${code
          .replace("vShape.z", "shape")
          .replace("uView.zw", "view")
          .replace("clip.w", "w")
          .replace(/vec2\(([^,]+),([^)]+)\)/, axis ? "($2)" : "($1)")}`,
      )(corner, 41, viewport[2 + axis], 7);
  const corners = root.geometry.attributes.aCorner;
  for (let i = 0; i < corners.count; i++)
    for (const axis of [0, 1]) {
      const corner = corners.array[2 * i + axis],
        // Clip space spans two units over the viewport; the divide by w is the card's.
        offset = (run(line("gl_Position.xy+"), axis, corner) / 7) * (viewport[2 + axis] / 2);
      assert.equal(Math.abs(corner), 1);
      assert.ok(Math.abs(offset - (corner * 41) / 2) < 1e-9, `${offset} px from its middle`);
      assert.equal(run(line("vPixel"), axis, corner), axis ? -offset : offset);
    }
});
