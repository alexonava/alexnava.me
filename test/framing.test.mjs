// Directed shots framed around the delivered models (and The watch around the lookout's
// stored outline): detail compositions, the camera-centred ranges and the fixed sun.

import assert from "node:assert/strict";
import test from "node:test";
import { sceneGround } from "./support/ground.mjs";
import { Group, Object3D, PerspectiveCamera, Vector3 } from "three";
import { watchMeasure } from "../src/scene/opening-watch.js";
import { outlineKey } from "../src/scene/opening-outline-key.js";
import {
  DIRECTED_SHOTS,
  DIRECT_VIEW,
  isUprightPhone,
  measureShot,
  resolveDirectedShot,
  SQUAT_LANDSCAPE,
  TABLET_WIDTH,
} from "../src/scene/directed-shots.js";
import {
  createCinematicCamera,
  cinematicSafeArea,
  letterboxShare,
} from "../src/scene/cinematic.js";
import { TOUR_ORDER } from "../src/scene/camera-tour.js";
import { COAST_SHOTS, coastShot } from "../src/scene/ocean.js";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { rangeSkyline } from "./support/ranges.mjs";
import { beforePhones } from "./support/phone-framing.mjs";

// The live scene's level plain and terraces.
const ground = sceneGround;

// The coast's shots (ocean.js COAST_SHOTS) join the tour once the sea is ready;
// here they stand in it throughout, set in the estate's frame (at the film's scene
// offset, as the ground), so every tour check below holds for them too.
const estate = new Group();
estate.position.y = -6.8;
estate.updateMatrixWorld(true);
DIRECTED_SHOTS.coast.push(...COAST_SHOTS.map((shot) => coastShot(shot, estate)));

function screen(camera, point, width, height) {
  const p = point.clone().project(camera);
  return { x: ((p.x + 1) * width) / 2, y: ((1 - p.y) * height) / 2, ndc: p };
}

// The watch: nothing stands on the terrace (the owner's call of 2026-10-20). As index.js stages
// it, its subject is a marker where the lookout's root stood (its posts 0.22 into the terrace),
// measured by the lookout's stored outline for the tier (opening-watch.js watchMeasure()). Every resolved form of The watch has an outline.
function watchFor(tier = "high", y = ground(0, 0) - 0.22) {
  const root = new Object3D();
  root.position.set(0, y, 0);
  root.updateMatrixWorld(true);
  const stored = watchMeasure(tier);
  const measure = (subject, shot) => {
    if (subject !== root) return measureShot(subject, shot);
    const measured = stored(subject, shot);
    assert.ok(measured, `${shot.name}: a stored ${tier} outline for ${outlineKey(shot)}`);
    return measured;
  };
  return { root, measure };
}
// The subject kind a tour shot's name belongs to.
const kindOf = (name) =>
  DIRECTED_SHOTS.watch.some((shot) => shot.name === name) ? "watch" : "coast";

test("The watch resolves its landscape variant only for short landscape viewports", () => {
  const watch = DIRECTED_SHOTS.watch[0];
  for (const [width, height] of [
    [844, 390],
    [932, 430],
    [667, 375],
    [1200, 480],
    [1440, 499],
    // The hero's short-landscape breakpoint includes 500px (max-height: 500px).
    [1440, 500],
    [780, 499],
  ]) {
    // Landscape phones have a view of their own set down directly (DIRECT_VIEW): the moon beside
    // the words, the far cloud behind it, and only the lens moves (test/cloud-words.test.mjs).
    const shot = resolveDirectedShot(watch, width, height);
    assert.deepEqual({ ...shot }, { ...watch, ...watch.landscape });
    assert.equal(shot.measure, DIRECT_VIEW.measure);
    assert.equal(shot.fit, DIRECT_VIEW.fit);
    assert.deepEqual(Object.keys(shot.move).sort(), ["ease", "zoom"]);
    assert.equal(resolveDirectedShot(watch, width, height), shot, "each variant is built once");
  }
  // Desktops, cut to 2.39:1 or not, take the base shot: it has no letterbox variant.
  for (const [width, height] of [
    [2560, 1080],
    [1440, 900],
    [1024, 768],
    [1992, 1020],
  ])
    assert.equal(resolveDirectedShot(watch, width, height), watch);
  // Low ones, a browser's bars above the page, keep all of it but where its look up begins.
  for (const [width, height] of [
    [1440, 501],
    [1366, 768],
    [1920, 950],
  ])
    assert.deepEqual(
      { ...resolveDirectedShot(watch, width, height) },
      { ...watch, move: { ...watch.move, tilt: [-3, watch.move.tilt[1]] } },
    );
  // Squarish short windows (narrower than SQUAT_LANDSCAPE) take its squat variant, the sideways
  // phone's view from higher up; every landscape phone is wider.
  assert.equal(SQUAT_LANDSCAPE, 1.55);
  for (const [width, height] of [
    [599, 499],
    [620, 499],
    [700, 480],
    [560, 450],
    [760, 499],
  ]) {
    const shot = resolveDirectedShot(watch, width, height);
    assert.deepEqual({ ...shot }, { ...watch, ...watch.squat });
    assert.equal(resolveDirectedShot(watch, width, height), resolveDirectedShot(watch, 700, 480));
  }
  for (const [width, height] of [
    [568, 320],
    [667, 375],
    [640, 360],
    [844, 390],
    [932, 430],
  ])
    assert.ok(width >= SQUAT_LANDSCAPE * height, `${width}x${height} is a landscape phone`);
  // A shot's tall variant reframes portrait monitors alone (the name below the subject),
  // over its portrait variant; phones and tablets, the hero stacked above, keep that one.
  // Its tablet variant, over the portrait one too, reframes stacked layouts from
  // TABLET_WIDTH wide (portrait tablets and squares up to 1024px wide) alone.
  {
    const probe = {
      name: "probe",
      azimuth: 10,
      anchor: [0.5, 0.5],
      portrait: { azimuth: 20, anchor: [0.3, 0.5] },
      tall: { anchor: [0.7, 0.4] },
    };
    const tall = resolveDirectedShot(probe, 1080, 1920);
    assert.deepEqual([tall.azimuth, tall.anchor], [20, [0.7, 0.4]]);
    assert.equal(resolveDirectedShot(probe, 1200, 1920), tall, "built once");
    for (const [width, height] of [
      [390, 844],
      [820, 1180],
      [1024, 1366],
    ])
      assert.deepEqual(resolveDirectedShot(probe, width, height).anchor, [0.3, 0.5]);
    assert.equal(resolveDirectedShot(probe, 1920, 1080).anchor, probe.anchor);
    const both = { ...probe, tablet: { anchor: [0.4, 0.6] } };
    assert.equal(TABLET_WIDTH, 600);
    const tablet = resolveDirectedShot(both, 820, 1180);
    assert.deepEqual([tablet.azimuth, tablet.anchor], [20, [0.4, 0.6]]);
    for (const [width, height] of [
      [600, 900],
      [768, 1024],
      [1024, 1366],
      [900, 900],
    ])
      assert.equal(
        resolveDirectedShot(both, width, height),
        tablet,
        `${width}x${height} built once`,
      );
    for (const [width, height, anchor] of [
      [390, 844, [0.3, 0.5]],
      [599, 900, [0.3, 0.5]],
      [560, 700, [0.3, 0.5]],
      [1080, 1920, [0.7, 0.4]],
      [700, 480, [0.3, 0.5]],
      [1920, 1080, [0.5, 0.5]],
    ])
      assert.deepEqual(
        resolveDirectedShot(both, width, height).anchor,
        anchor,
        `${width}x${height}`,
      );
  }
  // Upright phones take the phone variant over the portrait one: a view of the sky set down
  // directly (DIRECT_VIEW), one for every phone, with no stored outline behind it.
  const phone = resolveDirectedShot(watch, 430, 932);
  assert.deepEqual({ ...phone }, { ...watch, ...watch.portrait, ...watch.phone });
  assert.equal(phone.measure, DIRECT_VIEW.measure);
  assert.equal(phone.fit, DIRECT_VIEW.fit);
  assert.equal(phone.focus, null);
  for (const [width, height] of [
    [390, 664],
    [360, 740],
    [599, 839],
  ])
    assert.equal(resolveDirectedShot(watch, width, height), phone, `${width}x${height}`);
  // Portrait screens take the portrait variant: turned to -12 and aimed left of centre, the
  // star whole to its right. Portrait monitors keep the prior anchor so far
  // snow stays off the lower name; tablets aim a little further right.
  const portrait = resolveDirectedShot(beforePhones(watch), 430, 932);
  assert.equal(portrait.azimuth, watch.portrait.azimuth);
  assert.equal(portrait.azimuth, -12);
  assert.ok(portrait.anchor[0] < 0.5);
  const monitor = resolveDirectedShot(watch, 1080, 1920);
  assert.equal(watch.tall, undefined);
  assert.deepEqual({ ...monitor }, { ...watch, ...watch.portrait, ...watch.tall });
  assert.deepEqual(monitor.anchor, [0.28, 0.54]);
  assert.equal(
    outlineKey(monitor),
    outlineKey(portrait),
    "an anchor never changes the stored outline",
  );
  const tablet = resolveDirectedShot(watch, 820, 1180);
  assert.deepEqual({ ...tablet }, { ...watch, ...watch.portrait, ...watch.tablet });
  assert.equal(tablet.azimuth, portrait.azimuth);
  assert.ok(tablet.anchor[0] > portrait.anchor[0] && tablet.anchor[0] < 0.5);
  assert.equal(resolveDirectedShot(watch, 768, 1024), tablet, "tablets share one variant");
  // Landscape phones under 600px wide take a compact variant: the moon a little further right, clear
  // of the words.
  for (const [width, height] of [
    [568, 320],
    [599, 360],
  ]) {
    const shot = resolveDirectedShot(watch, width, height);
    assert.deepEqual({ ...shot }, { ...watch, ...watch.compact });
    assert.equal(resolveDirectedShot(watch, width, height), shot);
  }
});

// Hero text and bottom bar measured from the live page at each size (2026-10-15: the hero's
// layout box and the bottom bar's rect, as the scene reads them).
const LAYOUTS = [
  {
    width: 390,
    height: 844,
    hero: { left: 12, right: 299, top: 34, bottom: 177 },
    nav: { top: 766 },
  },
  {
    width: 450,
    height: 800,
    hero: { left: 12, right: 302, top: 34, bottom: 194 },
    nav: { top: 722 },
  },
  // A portrait tablet (measured 2026-10-15): the name stacked above the subject, as on
  // phones, in a wider frame.
  {
    width: 820,
    height: 1180,
    hero: { left: 16, right: 323, top: 48, bottom: 226 },
    nav: { top: 1098 },
  },
  {
    width: 844,
    height: 390,
    hero: { left: 16, right: 262, top: 12, bottom: 138 },
    nav: { top: 316 },
  },
  {
    width: 1440,
    height: 900,
    hero: { left: 130, right: 454, top: 447, bottom: 720 },
    nav: { top: 818 },
  },
  {
    width: 1600,
    height: 900,
    hero: { left: 210, right: 534, top: 447, bottom: 720 },
    nav: { top: 818 },
  },
  {
    width: 2560,
    height: 1080,
    hero: { left: 141, right: 465, top: 613, bottom: 886 },
    nav: { top: 998 },
  },
  // Maximised browsers: a 1080p desktop and a wider window, where The watch tilts up; a 16:9
  // window, a MacBook and a 125%-scaled laptop, where it keeps level.
  {
    width: 1992,
    height: 1020,
    hero: { left: 110, right: 434, top: 555, bottom: 828 },
    nav: { top: 938 },
  },
  {
    width: 1920,
    height: 960,
    hero: { left: 106, right: 430, top: 501, bottom: 774 },
    nav: { top: 878 },
  },
  {
    width: 1680,
    height: 950,
    hero: { left: 250, right: 574, top: 492, bottom: 765 },
    nav: { top: 868 },
  },
  {
    width: 1440,
    height: 800,
    hero: { left: 130, right: 454, top: 357, bottom: 630 },
    nav: { top: 718 },
  },
  {
    width: 1536,
    height: 730,
    hero: { left: 178, right: 502, top: 294, bottom: 567 },
    nav: { top: 648 },
  },
  // A small landscape phone sets the name top-left beside the subject; a
  // portrait monitor sets it bottom-left, below the subject.
  {
    width: 568,
    height: 320,
    hero: { left: 12, right: 253, top: 12, bottom: 138 },
    nav: { top: 246 },
  },
  {
    width: 1080,
    height: 1920,
    hero: { left: 16, right: 283, top: 1496, bottom: 1726 },
    nav: { top: 1838 },
  },
  // A squarish short window: the name top left beside the subject, which takes
  // a shot's squat framing (or its portrait one).
  {
    width: 700,
    height: 480,
    hero: { left: 16, right: 261, top: 12, bottom: 148 },
    nav: { top: 406 },
  },
  // 4:3 and 5:4 screens, landscape iPads and taller 16:10 windows (the hero measured
  // 2026-10-12): deep bars, and the longest reaches from a subject. Measured for The watch
  // (`giant`); the tree's shots keep their framings there as they were, and Close-up's far snow
  // can stand behind the name on 5:4 and landscape-iPad screens.
  ...[
    [1024, 768, 16, 283, 381, 601],
    [1280, 1024, 50, 355, 564, 832],
    [1180, 820, 16, 297, 400, 648],
    [1366, 1024, 93, 417, 559, 832],
    [1680, 1050, 250, 574, 583, 856],
    [1920, 1200, 106, 430, 733, 1006],
    [1280, 800, 50, 355, 362, 630],
  ].map(([width, height, left, right, top, bottom]) => ({
    width,
    height,
    hero: { left, right, top, bottom },
    nav: { top: height - 82 },
    giant: true,
  })),
];

const PHASES = [0, 0.5, 1];
// The giant under the milky sky (the owner's direction of 2026-10-11), looking up from the
// terrace; the tree's shots keep their own framings by the water (the owner's call of
// 2026-10-12).
const GIANTS = Object.freeze(["The watch"]);

// The ranges ride the camera, so their framing depends only on where each directed shot puts it:
// fit The watch's stored outline and the coast's own views, then project the strips' recorded skyline
// (support/ranges.mjs). The falls and Over the fault show no land on wide screens. (The watch hides the estate.)
test("the ranges frame every tour shot: land under open sky, or none", async () => {
  const window = { BabelSite: {} };
  vm.runInNewContext(await readFile(new URL("../src/scene/world.js", import.meta.url), "utf8"), {
    window,
  });
  const { CAMERA_FAR } = window.BabelSite.scene.WORLD;
  const watch = watchFor();
  const skyline = [...rangeSkyline("high"), ...rangeSkyline("balanced")];
  for (const layout of LAYOUTS) {
    const { width, height, hero, nav } = layout,
      desktop = width >= 1000,
      portrait = height > width;
    for (const name of TOUR_ORDER) {
      const kind = kindOf(name),
        angle = DIRECTED_SHOTS[kind].findIndex((shot) => shot.name === name);
      const camera = new PerspectiveCamera(38, width / height, 0.1, CAMERA_FAR);
      const controller = createCinematicCamera({
        camera,
        selected: kind,
        angle,
        getSafeArea: () => cinematicSafeArea(width, height, hero, nav),
        getGroundY: ground,
        measure: watch.measure,
      });
      for (const [subject, root] of [
        ["watch", watch.root],
        ["coast", estate],
      ]) {
        controller.setSubject(subject, root);
        controller.setStatus({ kind: subject, status: "ready" });
      }
      for (const tourPhase of PHASES) {
        controller.apply({ width, height, tourPhase });
        camera.updateMatrixWorld(true);
        const label = `${name} ${width}x${height} phase ${tourPhase}`;
        const screen = (point) => {
          const depth = -point.clone().applyMatrix4(camera.matrixWorldInverse).z,
            p = point.clone().project(camera);
          return { x: ((p.x + 1) * width) / 2, y: ((1 - p.y) * height) / 2, depth };
        };
        const crest = skyline
          .map((d) => screen(d.clone().add(camera.position)))
          .filter((p) => p.depth > 0 && p.x >= -2 && p.x <= width + 2);
        const shown = crest.filter((p) => p.y >= 0 && p.y <= height);
        // Upright phones see the falls from before: there the ranges stand over the lip, under the words.
        if (name === "The falls" && isUprightPhone(width, height)) {
          assert.ok(shown.length > 0, label + " shows no mountains");
          const highest = Math.min(...crest.map((p) => p.y));
          assert.ok(highest > hero.bottom + 24, `${label} crest at ${highest.toFixed(1)} px`);
        } else if (["The falls", "Over the fault"].includes(name))
          assert.equal(shown.length, 0, label + " shows land");
        // The name and the intro stand clear of every summit: on desktops, and at the opening on short phones too.
        if (desktop || (name === "The watch" && height < 500))
          for (const p of shown)
            assert.ok(
              p.x < hero.left || p.x > hero.right || p.y < hero.top || p.y > hero.bottom,
              `${label} puts a summit behind the name: ${p.x.toFixed(0)}, ${p.y.toFixed(0)}`,
            );
        // Under the milky sky: on landscape desktops the giant looks up from the terrace, the
        // horizon below the name. (A portrait monitor sets the name under it.)
        if (desktop && !portrait && GIANTS.includes(name)) {
          const forward = camera.getWorldDirection(new Vector3()).setY(0).normalize();
          const level = screen(forward.multiplyScalar(1000).add(camera.position));
          assert.ok(
            level.depth > 0 && level.y > hero.bottom,
            `${label} horizon at ${level.y.toFixed(0)} px, above the name's foot (${hero.bottom})`,
          );
        }
      }
      controller.dispose();
    }
  }
});

// Under the milky sky (the owner's direction of 2026-10-11). On every measured layout and
// through every move of every tour shot: the lens never leaves the sky's reach (each ray through
// the picture meets the sky shell, so its rim never shows). On landscape desktops The watch looks up (at least 15 degrees)
// at the stored outline it frames, the outline on the right of the frame, the name in the open
// sky on its left.
test("under the milky sky The watch looks up, and no tour shot looks past the sky's shell", async () => {
  const window = { BabelSite: {} };
  vm.runInNewContext(await readFile(new URL("../src/scene/world.js", import.meta.url), "utf8"), {
    window,
  });
  const { CAMERA_FAR, SKY_DOME_RADIUS } = window.BabelSite.scene.WORLD;
  const watch = watchFor();
  const rad = Math.PI / 180;
  for (const { width, height, hero, nav } of LAYOUTS) {
    const landscapeDesktop = width >= 1000 && width > height && height > 500,
      bar = letterboxShare(width, height) * height;
    for (const name of TOUR_ORDER) {
      const kind = kindOf(name),
        angle = DIRECTED_SHOTS[kind].findIndex((shot) => shot.name === name);
      const camera = new PerspectiveCamera(38, width / height, 0.1, CAMERA_FAR);
      const controller = createCinematicCamera({
        camera,
        selected: kind,
        angle,
        getSafeArea: () => cinematicSafeArea(width, height, hero, nav),
        getGroundY: ground,
        measure: watch.measure,
      });
      for (const [subject, root] of [
        ["watch", watch.root],
        ["coast", estate],
      ]) {
        controller.setSubject(subject, root);
        controller.setStatus({ kind: subject, status: "ready" });
      }
      const shot = resolveDirectedShot(DIRECTED_SHOTS[kind][angle], width, height),
        measured = (shot.measure || watch.measure)(kind === "coast" ? estate : watch.root, shot);
      for (const tourPhase of [0, 0.25, 0.5, 0.75, 1]) {
        controller.apply({ width, height, tourPhase });
        camera.updateMatrixWorld(true);
        const label = `${name} ${width}x${height} phase ${tourPhase}`;
        const screen = (point) => {
          const depth = -point.clone().applyMatrix4(camera.matrixWorldInverse).z,
            p = point.clone().project(camera);
          return { x: ((p.x + 1) * width) / 2, y: ((1 - p.y) * height) / 2, depth };
        };
        // The sky shell's rim never shows.
        for (let gy = 0; gy <= 6; gy++)
          for (let gx = 0; gx <= 6; gx++) {
            const y = bar + ((height - 2 * bar) * gy) / 6;
            const d = new Vector3((gx / 6) * 2 - 1, 1 - (y / height) * 2, 0.5)
              .unproject(camera)
              .sub(camera.position)
              .normalize();
            const b = camera.position.dot(d),
              disc = b * b - (camera.position.lengthSq() - SKY_DOME_RADIUS ** 2);
            assert.ok(disc > 0 && Math.sqrt(disc) - b > 0, `${label} looks past the sky shell`);
          }
        if (!landscapeDesktop || !GIANTS.includes(name)) continue;
        // Looking up at the giant's outline, the outline on the right.
        const forward = camera.getWorldDirection(new Vector3());
        const pitch = Math.atan2(forward.y, Math.hypot(forward.x, forward.z)) / rad;
        assert.ok(pitch >= 15, `${label} looks up only ${pitch.toFixed(1)} degrees`);
        let left = Infinity,
          right = -Infinity;
        for (let i = 0; i < measured.points.length; i += 3) {
          const p = screen(new Vector3().fromArray(measured.points, i));
          left = Math.min(left, p.x);
          right = Math.max(right, p.x);
        }
        assert.ok((left + right) / 2 > width / 2, `${label} giant left of centre`);
        assert.ok(left > hero.right, `${label} giant behind the name`);
      }
      controller.dispose();
    }
  }
});
