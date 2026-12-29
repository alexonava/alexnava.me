import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { cameraPreparationSignatures } from "./support/camera-preparation.mjs";
import { createCameraPreparation } from "../src/scene/preparation-tasks.js";
import { sceneGround } from "./support/ground.mjs";
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Fog,
  Group,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  cinematicSafeArea,
  phonePageArea,
  createCinematicCamera,
  loadPreparationTasks,
  isStackedLayout,
  layoutRect,
  letterboxShare,
  LETTERBOX,
  PUSH_IN,
} from "../src/scene/cinematic.js";
import {
  DIRECTED_SHOTS,
  DIRECT_VIEW,
  fitPoses,
  fitShot,
  measureShot,
  measureShotSteps,
  fitShotSteps,
  MOVE_PHASES,
  resolveDirectedShot,
  shotPose,
} from "../src/scene/directed-shots.js";
import { createCameraTour, TOUR_ORDER } from "../src/scene/camera-tour.js";
import { COAST_SHOTS, coastShot } from "../src/scene/ocean.js";
import { sameValues } from "./support/same.mjs";
import { PHONES, subjectRoom, withoutPhones } from "./support/phone-framing.mjs";

const coastalTourOrder = TOUR_ORDER.flatMap((name) => [
  name,
  ...COAST_SHOTS.filter((shot) => shot.after === name).map((shot) => shot.name),
]);

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

function setup(selected = "watch", width = 1440, height = 900, angle = 0) {
  const camera = new PerspectiveCamera(45, width / height, 0.1, 1000),
    fog = new Fog(0, 62, 150);
  const root = new Mesh(new BoxGeometry(20, 34, 20), new MeshBasicMaterial());
  root.position.y = 17;
  const area = cinematicSafeArea(width, height, { right: 450, bottom: 200 }, { top: height - 110 });
  const controller = createCinematicCamera({
    camera,
    fog,
    selected,
    angle,
    getSafeArea: () => area,
  });
  controller.setSubject("watch", root);
  controller.setStatus({ kind: "watch", status: "ready" });
  return {
    controller,
    camera,
    root,
    fog,
    area,
    apply: (time = 0, extra = {}) =>
      controller.apply({ width, height, elapsedSeconds: time, ...extra }),
  };
}

// Touch WebKit: the canvas runs on beneath the browser's bottom bar, the words stand in the page above it.
test("a phone's shots are framed for its page, whatever its canvas shows below it", () => {
  const hero = { right: 299, bottom: 168 },
    nav = { top: 660 - 78 };
  assert.deepEqual(phonePageArea(402, 874, 660, hero, nav), {
    ...cinematicSafeArea(402, 660, hero, nav),
    page: 660,
  });
  // The bar folds away: Contact, fixed to the window's foot, goes down with it, and the area stays.
  assert.deepEqual(
    phonePageArea(402, 874, 660, hero, { top: nav.top + 118 }, 118),
    phonePageArea(402, 874, 660, hero, nav),
  );
  // A canvas no taller than its page, a page of unknown height, a phone on its side and any other screen
  // keep the area they had.
  for (const [width, height, page] of [
    [402, 660, 660],
    [402, 874, 0],
    [402, 874, NaN],
    [874, 402, 380],
    [820, 1180, 1100],
    [1440, 900, 800],
  ])
    assert.deepEqual(
      phonePageArea(width, height, page, hero, nav, 40),
      cinematicSafeArea(width, height, hero, nav),
    );
  const root = new Group(),
    mesh = new Mesh(new BoxGeometry(14, 34, 12), new MeshStandardMaterial());
  mesh.position.y = 17;
  root.add(mesh);
  // Where a point of the subject stands on the glass, in pixels from the page's top left.
  const stands = (height, area) => {
    const camera = new PerspectiveCamera(45, 402 / height, 0.1, 1000),
      controller = createCinematicCamera({ camera, selected: "tree", getSafeArea: () => area });
    for (const kind of ["watch", "tree"]) {
      controller.setSubject(kind, root);
      controller.setStatus({ kind, status: "ready" });
    }
    const seen = [0, 0.5, 1].flatMap((tourPhase) => {
      assert.equal(controller.apply({ width: 402, height, tourPhase }), true);
      camera.updateMatrixWorld();
      const at = new Vector3(6, 20, 5).project(camera);
      return [((at.x + 1) * 402) / 2, ((1 - at.y) * height) / 2];
    });
    controller.dispose();
    return seen;
  };
  const page = stands(660, cinematicSafeArea(402, 660, hero, nav)),
    canvas = stands(874, phonePageArea(402, 874, 660, hero, nav));
  page.forEach((v, i) => assert.ok(Math.abs(v - canvas[i]) < 0.01, `${page} against ${canvas}`));
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test("tree waits, fails over to the watch, preserves selection across loading and restores fallback", () => {
  const f = setup("tree");
  assert.equal(f.controller.ready, false);
  assert.equal(f.apply(), false);
  f.controller.setStatus({ kind: "tree", status: "fallback" });
  assert.equal(f.controller.current, "watch");
  f.apply();
  const tree = new Mesh(new BoxGeometry(15, 19.8, 15), new MeshBasicMaterial());
  tree.position.set(55.1, 10, 36.1);
  f.controller.setSubject("tree", tree);
  f.controller.setStatus({ kind: "tree", status: "ready" });
  f.apply();
  near(f.controller.target.x, 55.1);
  f.controller.setSubject("tree", null);
  f.controller.setStatus({ kind: "tree", status: "loading" });
  assert.equal(f.controller.ready, false);
  f.controller.setStatus({ kind: "watch", status: "procedural" });
  assert.equal(f.controller.current, "orbit");
  assert.equal(f.apply(), false);
  assert.equal(f.camera.fov, 45);
  assert.equal(f.fog.near, 62);
});

test("repeated disposal is safe", () => {
  const f = setup();
  f.apply();
  assert.equal(f.controller.dispose(), true);
  assert.equal(f.controller.dispose(), false);
  assert.equal(f.apply(), false);
});

test("short landscape uses a side-by-side safe area instead of backing out below the hero", () => {
  const area = cinematicSafeArea(844, 390, { right: 330, bottom: 220 }, { top: 285 });
  assert.ok(area.left >= 330);
  assert.equal(area.top, 32);
  assert.ok(area.top + area.height < 285);
  assert.ok(area.height >= 200);
  // A landscape phone under 600px wide keeps its name top-left beside the subject.
  // Its hero box (measured after the fonts load) is wider than the intro's
  // glyphs; the 0.48w cap binds, still clear of the box.
  const small = cinematicSafeArea(568, 320, { right: 253, bottom: 138 }, { top: 246 });
  assert.equal(small.top, 32);
  assert.equal(small.left, 568 * 0.48);
  assert.ok(small.left >= 253 + 16);
  assert.ok(small.top + small.height <= 246 - 28);
  assert.ok(small.height >= 180);
});

test("the stacked layout follows the page's hero breakpoints", () => {
  // styles.css tops the hero on portrait screens up to 1024px wide and landscape
  // ones up to 760px wide or 500px tall; the landscape ones up to 500px tall or
  // from 600px wide frame the subject beside it. Elsewhere it sits bottom-left.
  for (const [width, height] of [
    [390, 844],
    [450, 800],
    [375, 667],
    [768, 1024],
    [1024, 1366],
    [599, 520],
    [450, 450],
    [800, 800],
  ])
    assert.equal(isStackedLayout(width, height), true, `${width}x${height}`);
  for (const [width, height] of [
    [844, 390],
    [667, 375],
    [568, 320],
    [599, 500],
    [1024, 768],
    [1440, 900],
    [1600, 900],
    [2560, 1080],
    [1080, 1920],
    [1025, 1366],
    [1200, 1200],
  ])
    assert.equal(isStackedLayout(width, height), false, `${width}x${height}`);
  // Only narrow short landscapes, portrait monitors and mid-sized squares
  // changed from the former rule (under 600px wide or taller than wide).
  for (let width = 300; width <= 2600; width += 23)
    for (let height = 280; height <= 2600; height += 29)
      for (const [w, h] of [
        [width, height],
        [width, width],
      ]) {
        const former = w < 600 || h > w;
        const moved =
          (h < w && w < 600 && h <= 500) ||
          (h > w && w > 1024) ||
          (h === w && w >= 600 && w <= 1024);
        assert.equal(isStackedLayout(w, h), moved ? !former : former, `${w}x${h}`);
      }
});

test("a portrait monitor frames the subject above its bottom-left name, across the width", () => {
  const hero = { left: 16, right: 283, top: 1496, bottom: 1726 },
    nav = { top: 1838 };
  assert.deepEqual(cinematicSafeArea(1080, 1920, hero, nav), {
    left: 20,
    top: 32,
    width: 1036,
    height: 1440,
  });
  // The bottom bar still bounds it when the hero is missing.
  assert.equal(cinematicSafeArea(1080, 1920, undefined, nav).height, 1810 - 32);
  // Reference layouts keep their areas.
  assert.deepEqual(cinematicSafeArea(390, 844, { right: 299, bottom: 177 }, { top: 738 }), {
    left: 20,
    top: 201,
    width: 346,
    height: 509,
  });
  // Too wide for bars (2560x1080 is 2.37:1), a desktop keeps its 32px edges.
  assert.equal(letterboxShare(2560, 1080), 0);
  // Short landscapes, up to 500px tall, keep their own variants and no bars.
  for (const [width, height] of [
    [1000, 437],
    [1100, 480],
    [1147, 500],
  ])
    assert.equal(letterboxShare(width, height), 0, `${width}x${height}`);
  assert.deepEqual(cinematicSafeArea(2560, 1080, { right: 840, bottom: 900 }, { top: 998 }), {
    left: 876,
    top: 32,
    width: 1660,
    height: 938,
  });
  // A 16:9 desktop is cut to 2.39:1: the subject keeps 16px inside each bar.
  const bar = ((900 - 1600 / 2.39) / 2 / 900) * 900;
  near(letterboxShare(1600, 900) * 900, bar);
  const desktop = cinematicSafeArea(1600, 900, { right: 527, bottom: 720 }, { top: 818 });
  assert.equal(desktop.left, 563);
  assert.equal(desktop.width, 1013);
  near(desktop.top, bar + 16);
  near(desktop.top + desktop.height, 900 - bar - 16);
});

test("hero layout rect ignores scroll and transforms so the safe area cannot drift", () => {
  const body = { offsetLeft: 0, offsetTop: 0, offsetParent: null };
  const section = { offsetLeft: 16, offsetTop: 0, offsetParent: body };
  const hero = {
    offsetLeft: 0,
    offsetTop: 72,
    offsetWidth: 358,
    offsetHeight: 160,
    offsetParent: section,
    getBoundingClientRect() {
      throw new Error("scrolled/transformed viewport rect must not be read");
    },
  };
  const rect = layoutRect(hero);
  assert.deepEqual(rect, {
    left: 16,
    top: 72,
    right: 374,
    bottom: 232,
    width: 358,
    height: 160,
    x: 16,
    y: 72,
  });
  assert.equal(layoutRect(null), undefined);
  // Matches the untransformed, unscrolled viewport rect the safe area expects.
  const nav = { top: 734 };
  assert.deepEqual(
    cinematicSafeArea(390, 844, rect, nav),
    cinematicSafeArea(390, 844, { right: 374, bottom: 232 }, nav),
  );
  assert.deepEqual(
    cinematicSafeArea(1440, 900, rect, nav),
    cinematicSafeArea(1440, 900, { right: 374, bottom: 232 }, nav),
  );
});

// The live scene's level plain and terraces.
const ground = sceneGround;

// A lens of `fov` degrees opened by a page's shape (directed-shots.js DIRECT_VIEW).
const opened = (fov, by) => (360 / Math.PI) * Math.atan(Math.tan((fov * Math.PI) / 360) * by);

// Stand-ins for the watch and the tree on the test terrain, with the fit's heavy steps counted:
// measuring computes bounding boxes and the clearance loop samples the ground.
function terrainSetup(width, height) {
  const camera = new PerspectiveCamera(38, width / height, 0.1, 450),
    fog = new Fog(0, 62, 150),
    material = new MeshStandardMaterial(),
    counts = { boxes: 0, ground: 0 },
    hero = { right: 340, bottom: 253 },
    meshes = [];
  const subject = (size, name, x, z) => {
    const root = new Group(),
      geometry = new BoxGeometry(...size),
      mesh = new Mesh(geometry, material);
    const compute = geometry.computeBoundingBox;
    geometry.computeBoundingBox = function () {
      counts.boxes += 1;
      return compute.call(this);
    };
    mesh.name = name;
    mesh.position.y = size[1] / 2;
    root.position.set(x, ground(x, z), z);
    root.add(mesh);
    meshes.push(mesh);
    return root;
  };
  const watch = subject([14, 34, 12], "watch", 0, 0),
    tree = subject([4, 20, 4], "meshy-tree", 55.1, 36.1);
  const controller = createCinematicCamera({
    camera,
    fog,
    selected: "watch",
    angle: 0,
    getSafeArea: (w, h) =>
      cinematicSafeArea(w, h, isStackedLayout(w, h) ? hero : { right: w * 0.33, bottom: 220 }, {
        top: h - 110,
      }),
    getGroundY(x, z) {
      counts.ground += 1;
      return ground(x, z);
    },
  });
  for (const [kind, root] of [
    ["watch", watch],
    ["tree", tree],
  ]) {
    controller.setSubject(kind, root);
    controller.setStatus({ kind, status: "ready" });
  }
  return {
    camera,
    controller,
    counts,
    fog,
    hero,
    apply: (w, h, tourPhase = 0.3) =>
      controller.apply({ width: w, height: h, elapsedSeconds: 1, tourPhase }),
    // Pixel row of the target and pixels per world unit of height there.
    projected(w, h) {
      camera.updateMatrixWorld(true);
      const row = (point) => ((1 - point.clone().project(camera).y) * h) / 2;
      const target = controller.target;
      const above = target.clone().add(new Vector3(0, 1, 0));
      return { y: row(target), scale: row(target) - row(above) };
    },
    dispose() {
      controller.dispose();
      meshes.forEach((mesh) => mesh.geometry.dispose());
      material.dispose();
    },
  };
}

test("prepare measures, then fits, a shot ahead of its cut without touching the camera", () => {
  const f = terrainSetup(1440, 900);
  assert.equal(f.apply(1440, 900), true);
  const pose = [
    f.camera.position.toArray(),
    f.camera.fov,
    [...f.camera.projectionMatrix.elements],
    f.fog.near,
    f.fog.far,
  ];
  const frame = f.controller.frame,
    counts = { ...f.counts };
  // Test phase ordering independently of host contention; slice deadlines have their own clock tests.
  const preparation = (...args) => createCameraPreparation(...args, () => 0);
  assert.equal(f.controller.prepare("tree", 0, 1440, 900, preparation), "pending");
  assert.ok(f.counts.boxes > counts.boxes, "the first step measures");
  assert.equal(f.counts.ground, counts.ground, "and does not fit yet");
  assert.equal(f.controller.prepare("tree", 0, 1440, 900, preparation), "ready");
  assert.ok(f.counts.ground > counts.ground, "the second step fits");
  const prepared = { ...f.counts };
  assert.equal(f.controller.prepare("tree", 0, 1440, 900, preparation), "ready");
  assert.deepEqual(f.counts, prepared, "a prepared shot is cached");
  assert.deepEqual(
    [
      f.camera.position.toArray(),
      f.camera.fov,
      [...f.camera.projectionMatrix.elements],
      f.fog.near,
      f.fog.far,
    ],
    pose,
  );
  assert.equal(f.controller.frame, frame, "the fit in use is untouched");
  assert.equal(f.controller.shot.name, "The watch");

  assert.equal(f.controller.setPreviewShot("tree", 0), true);
  assert.equal(f.apply(1440, 900, 0.01), true);
  assert.equal(f.controller.shot.name, "Portrait");
  assert.deepEqual(f.counts, prepared, "the cut does no measuring or fitting");
  f.dispose();
});

test("a hidden opening applies its exact camera only after cooperative preparation", async () => {
  await loadPreparationTasks();
  const f = terrainSetup(390, 844),
    reference = terrainSetup(390, 844);
  let pending = 0;
  const before = [f.camera.position.toArray(), f.camera.fov, f.fog.near, f.fog.far];
  try {
    for (const fixture of [f, reference]) fixture.controller.setPreviewShot("tree", 1);
    let applied = false;
    for (let attempts = 0; !applied && attempts < 1000; attempts++) {
      applied = f.controller.apply({
        width: 390,
        height: 844,
        elapsedSeconds: 0,
        tourPhase: 0,
        prepare: () => pending++,
      });
      if (!applied) {
        assert.equal(f.controller.frame, null);
        assert.deepEqual(
          [f.camera.position.toArray(), f.camera.fov, f.fog.near, f.fog.far],
          before,
        );
      }
    }
    assert.equal(applied, true);
    assert.ok(pending > 0, "the first measure yields before fitting");
    reference.controller.apply({ width: 390, height: 844, elapsedSeconds: 0, tourPhase: 0 });
    const pose = (fixture) => [
      fixture.camera.position.toArray(),
      fixture.camera.fov,
      [...fixture.camera.projectionMatrix.elements],
      fixture.fog.near,
      fixture.fog.far,
      fixture.controller.frame.distance,
      fixture.controller.frame.cameraY,
    ];
    assert.deepEqual(pose(f), pose(reference), "the first applied pose is numerically identical");
  } finally {
    f.dispose();
    reference.dispose();
  }
});

test("hidden camera preparation discards a stale viewport and visible cuts stay synchronous", async () => {
  await loadPreparationTasks();
  const f = terrainSetup(1440, 900),
    reference = terrainSetup(390, 844);
  try {
    for (const fixture of [f, reference]) fixture.controller.setPreviewShot("tree", 0);
    assert.equal(
      f.controller.apply({ width: 1440, height: 900, tourPhase: 0, prepare() {} }),
      false,
    );
    let applied = false;
    for (let attempts = 0; !applied && attempts < 1000; attempts++)
      applied = f.controller.apply({ width: 390, height: 844, tourPhase: 0, prepare() {} });
    assert.equal(applied, true);
    reference.controller.apply({ width: 390, height: 844, tourPhase: 0 });
    assert.deepEqual(f.camera.position.toArray(), reference.camera.position.toArray());
    assert.equal(f.controller.frame.distance, reference.controller.frame.distance);
    f.controller.prepare = () => assert.fail("visible cuts must retain their synchronous path");
    f.controller.setPreviewShot("tree", 2);
    assert.equal(f.controller.apply({ width: 844, height: 390, tourPhase: 0 }), true);
  } finally {
    f.dispose();
    reference.dispose();
  }
});

test("unavailable cooperative preparation retains the synchronous camera fallback", () => {
  const f = terrainSetup(390, 844);
  try {
    f.controller.setPreviewShot("tree", 1);
    f.controller.prepare = () => "unavailable";
    assert.equal(
      f.controller.apply({
        width: 390,
        height: 844,
        tourPhase: 0,
        prepare: () => assert.fail("an unavailable helper cannot hold opening"),
      }),
      true,
    );
  } finally {
    f.dispose();
  }
});

test("prepare reports unavailable subjects, invalid angles and disposed controllers", () => {
  const f = terrainSetup(390, 844);
  f.controller.setStatus({ kind: "tree", status: "loading" });
  assert.equal(f.controller.prepare("tree", 0, 390, 844), "unavailable");
  assert.equal(f.controller.prepare("watch", 1, 390, 844), "unavailable");
  assert.equal(f.controller.prepare("watch", 9, 390, 844), "unavailable");
  assert.equal(f.controller.prepare("orbit", 0, 390, 844), "unavailable");
  assert.equal(f.controller.prepare("watch", 0, 390, 844), "pending");
  f.controller.dispose();
  assert.equal(f.controller.prepare("watch", 0, 390, 844), "unavailable");
  f.dispose();
});

test("an address-bar resize keeps a tour shot's fit as a top-anchored crop until the next cut", () => {
  const f = terrainSetup(390, 844);
  f.apply(390, 844);
  const locked = f.controller.frame,
    shot = f.controller.shot,
    before = f.projected(390, 844),
    // The watch zooms through its hold (a dolly zoom): the lens at phase 0.3.
    fov = shotPose(shot, 0.3).fov;
  assert.ok(shot.move?.zoom, "a move that changes the lens");
  assert.equal(f.camera.fov, fov);

  // The address bar shows: same width, 80px shorter, same hero.
  f.apply(390, 764);
  assert.equal(f.controller.frame, locked, "the fit is kept");
  const after = f.projected(390, 764);
  assert.ok(Math.abs(after.y - before.y) < 0.5, `target row ${before.y} -> ${after.y}`);
  assert.ok(Math.abs(after.scale - before.scale) < 0.5, `scale ${before.scale} -> ${after.scale}`);
  const tan = Math.tan((fov * Math.PI) / 360);
  assert.ok(Math.abs(f.camera.fov - (360 / Math.PI) * Math.atan((tan * 764) / 844)) < 1e-9);
  f.apply(390, 844);
  assert.equal(f.controller.frame, locked);
  assert.equal(f.camera.fov, fov, "an unchanged view keeps the exact shot fov");

  // The next cut, even to the same shot, fits the current viewport afresh.
  f.apply(390, 764);
  assert.equal(f.controller.setPreviewShot("watch", 0), true);
  f.apply(390, 764);
  const fresh = terrainSetup(390, 764);
  fresh.apply(390, 764);
  assert.notEqual(f.controller.frame, locked);
  assert.deepEqual(f.controller.frame, fresh.controller.frame);
  // Fitted afresh, The watch's phone view closes its lens to keep the page's width of the sky.
  assert.equal(f.camera.fov, fresh.camera.fov);
  near(f.camera.fov, opened(fov, 764 / 844));
  fresh.dispose();
  f.dispose();
});

test("an anchored tour shot keeps its fit through an address bar while its reach below the aim stays on the canvas", () => {
  const f = terrainSetup(390, 844);
  assert.equal(f.controller.setPreviewShot("tree", 0), true);
  f.apply(390, 844);
  const shot = f.controller.shot,
    locked = f.controller.frame;
  // Portrait sets the tree a little below the middle of the phone's page, open sky above it, and
  // lifts the camera to look over the root at the lantern.
  assert.deepEqual(shot.anchor, [0.565, 0.635]);
  assert.equal(shot.height, 0.36);
  const a = cinematicSafeArea(390, 844, f.hero, { top: 844 - 110 }),
    reach =
      a.top +
      a.height * shot.anchor[1] +
      Math.min(1, shot.margin / (1 - PUSH_IN)) * a.height * (1 - shot.anchor[1]),
    edge = Math.ceil(reach + 16);
  f.apply(390, edge + 1);
  assert.equal(f.controller.frame, locked, "kept while its reach stays on the canvas");
  f.apply(390, 844);
  assert.equal(f.controller.frame, locked);
  f.apply(390, edge - 2);
  assert.notEqual(f.controller.frame, locked, "refit once its reach would leave the canvas");
  f.dispose();
});

test("large height changes, rotation, a moved hero and still framing refit at once", () => {
  const refits = (resize) => {
    const f = terrainSetup(390, 844);
    f.apply(390, 844);
    const locked = f.controller.frame;
    const [w, h, tourPhase] = resize(f);
    f.apply(w, h, tourPhase);
    // A refit shows the move's own lens (without a tour, the breath's phase 0
    // on its first frame), never one scaled to a kept fit.
    // A phone's view of The watch opens that lens by the page's shape alone.
    const pose = shotPose(f.controller.shot, tourPhase === null ? 0 : (tourPhase ?? 0.3)),
      [across, down] = f.controller.shot.page ?? [390, 844],
      own = f.controller.shot.fit ? opened(pose.fov, (h * across) / (w * down)) : pose.fov,
      refit = f.controller.frame !== locked && Math.abs(f.camera.fov - own) < 1e-9;
    f.dispose();
    return refit;
  };
  for (const [label, resize, expected] of [
    ["a small height change during a tour", () => [390, 764], false],
    ["a height change over 20%", () => [390, 600], true],
    ["a height change that would push the subject off the canvas", () => [390, 692], true],
    ["a rotation", () => [844, 390], true],
    ["a width change", () => [392, 844], true],
    ["a font load that moves the hero", (f) => ((f.hero.bottom = 300), [390, 844]), true],
    ["a height change without a tour", () => [390, 764, null], true],
  ])
    assert.equal(refits(resize), expected, label);

  // A loosely framed shot stays on the canvas, so the 20% share alone decides.
  const lantern = terrainSetup(390, 844);
  assert.equal(lantern.controller.setPreviewShot("tree", 1), true);
  lantern.apply(390, 844);
  const kept = lantern.controller.frame;
  assert.equal(lantern.controller.shot.name, "Lantern study");
  lantern.apply(390, 676);
  assert.equal(lantern.controller.frame, kept, "a 19.9% drop keeps the fit");
  lantern.apply(390, 844);
  lantern.apply(390, 666);
  assert.notEqual(lantern.controller.frame, kept, "a 21% drop refits");
  lantern.dispose();

  // On a phone (the name as measured, 390x844) an address bar's 10% keeps every tour shot's
  // fit, The watch's giant included, though it stands on the bottom of its frame: the crop
  // takes a little more of its foot, already cut by the bottom edge. The fault's shots too, on
  // the tree's list as they stand once the sea lands.
  const estate = new Group();
  estate.position.y = -6.8;
  estate.updateMatrixWorld(true);
  const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate));
  DIRECTED_SHOTS.tree.push(...coast);
  for (const name of coastalTourOrder) {
    const f = terrainSetup(390, 844);
    f.hero.bottom = 177;
    const subject = DIRECTED_SHOTS.watch.some((shot) => shot.name === name) ? "watch" : "tree";
    f.controller.setPreviewShot(
      subject,
      DIRECTED_SHOTS[subject].findIndex((shot) => shot.name === name),
    );
    f.apply(390, 844);
    const fit = f.controller.frame;
    f.apply(390, 760);
    assert.equal(f.controller.shot.name, name);
    assert.equal(f.controller.frame, fit, `${name} keeps its fit through an address bar`);
    f.dispose();
  }
  for (const shot of coast) DIRECTED_SHOTS.tree.splice(DIRECTED_SHOTS.tree.indexOf(shot), 1);
});

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

test("directed framing clips actual geometry and includes the entire lantern", () => {
  const root = new Group();
  const trunk = new Mesh(new BoxGeometry(5, 20, 5), new MeshStandardMaterial());
  trunk.name = "meshy-tree";
  trunk.position.y = 10;
  const lantern = new Mesh(new BoxGeometry(1, 4, 1), new MeshStandardMaterial());
  lantern.name = "tree-lantern";
  lantern.position.set(7, 2, 0);
  root.add(trunk, lantern);
  const measured = measureShot(root, DIRECTED_SHOTS.tree[1]);
  close(measured.region.min.y, 0);
  close(measured.region.max.y, 4);
  close(measured.region.max.x, 7.5);
  close(measured.cameraY, 4 * DIRECTED_SHOTS.tree[1].height);
  close(measured.region.min.x, 6.5);
});

test("all directed framing regions fit desktop and phone through both movement extremes and every move's phases", () => {
  // Without a tour a shot breathes over 48 seconds: phase 0, 0.5, 0.5 and 1.
  const breath = (t) => 0.5 - 0.5 * Math.cos((t * Math.PI * 2) / 48);
  for (const [w, h] of [
    [1440, 900],
    [2560, 1080],
    [390, 844],
    [844, 390],
  ])
    for (const subject of ["watch", "tree"])
      for (const angle of DIRECTED_SHOTS[subject].keys()) {
        const camera = new PerspectiveCamera(45, w / h, 0.1, 1000),
          root = new Group();
        const mesh = new Mesh(
          new BoxGeometry(subject === "tree" ? 4 : 14, 34, subject === "tree" ? 4 : 12),
          new MeshStandardMaterial(),
        );
        mesh.position.y = 17;
        root.add(mesh);
        root.position.set(3, -6, 4);
        const area = cinematicSafeArea(w, h, { right: 420, bottom: 220 }, { top: h - 105 });
        const controller = createCinematicCamera({
          camera,
          selected: subject,
          angle,
          getSafeArea: () => area,
        });
        controller.setSubject("watch", root);
        controller.setStatus({ kind: "watch", status: "ready" });
        controller.setSubject("tree", root);
        controller.setStatus({ kind: "tree", status: "ready" });
        const shot = resolveDirectedShot(DIRECTED_SHOTS[subject][angle], w, h);
        const measured = (shot.measure ?? measureShot)(root, shot);
        const label = `${shot.name} ${w}x${h}`,
          room = subjectRoom(shot, area, w, h);
        // The camera height and lens follow the pose: fixed for a drift, raised
        // by a move's crane and set by its zoom.
        const check = (phase) => {
          const pose = shotPose(shot, phase);
          camera.updateMatrixWorld();
          close(
            camera.position.y,
            -6 + (shot.rise ?? 34 * shot.height) + pose.crane * measured.height,
          );
          close(camera.fov, pose.fov);
          if (!shot.move) assert.equal(camera.fov, shot.fov, label);
          for (let i = 0; i < measured.points.length; i += 3) {
            const v = new Vector3(...measured.points.slice(i, i + 3)).project(camera),
              x = ((v.x + 1) * w) / 2,
              y = ((1 - v.y) * h) / 2;
            assert.ok(
              x >= room.left &&
                x <= room.left + room.width &&
                y >= room.top &&
                y <= room.top + room.height,
              `${label} region escaped safe area at phase ${phase}`,
            );
          }
        };
        let frame;
        for (const t of [0, 12, 36, 48]) {
          assert.equal(controller.apply({ width: w, height: h, elapsedSeconds: t }), true);
          if (frame)
            assert.equal(controller.frame, frame, "framing is cached between animation frames");
          frame = controller.frame;
          check(shot.move ? breath(t) : 0);
        }
        // A tour carries a move through each of its sampled phases.
        if (shot.move)
          for (const tourPhase of MOVE_PHASES) {
            controller.apply({ width: w, height: h, elapsedSeconds: 50, tourPhase });
            assert.equal(controller.frame, frame, "a tour keeps the fit");
            check(tourPhase);
          }
        // Reduced motion holds one pose: the drift's centre, or a move's middle.
        controller.apply({
          width: w,
          height: h,
          elapsedSeconds: 0,
          tourPhase: shot.move ? 0.5 : null,
        });
        const held = camera.position.clone();
        for (const t of [17, 31]) {
          controller.apply({ width: w, height: h, elapsedSeconds: t, reducedMotion: true });
          close(camera.position.distanceTo(held), 0);
          check(0.5);
        }
        controller.apply({ width: w + 5, height: h, elapsedSeconds: 18 });
        assert.notEqual(frame, controller.frame, "resize invalidates cached fit");
        controller.dispose();
        root.traverse((o) => {
          o.geometry?.dispose();
          o.material?.dispose();
        });
      }
});

test("an anchor sets the aim on its point of the safe area and the fit holds the volume around it", () => {
  const near = (a, b, eps) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
  const [w, h] = [1600, 900],
    area = cinematicSafeArea(w, h, { right: 420, bottom: 220 }, { top: h - 105 });
  const root = new Group(),
    mesh = new Mesh(new BoxGeometry(14, 34, 12), new MeshStandardMaterial());
  mesh.position.y = 17;
  root.add(mesh);
  // A drifting detail shot of the slab's middle, framed from its front.
  const base = {
    name: "Anchor probe",
    region: [0.3, 0.6],
    fov: 32,
    azimuth: -26,
    height: 0.4,
    arc: 1,
    focus: { width: 0.2, depth: [0.13, 0.36] },
    margin: 0.87,
  };
  const fitWith = (anchor) => {
    const shot = anchor ? { ...base, anchor } : base;
    DIRECTED_SHOTS.watch.push(shot);
    const camera = new PerspectiveCamera(45, w / h, 0.1, 1000),
      controller = createCinematicCamera({
        camera,
        selected: "watch",
        angle: DIRECTED_SHOTS.watch.length - 1,
        getSafeArea: () => area,
      });
    try {
      controller.setSubject("watch", root);
      controller.setStatus({ kind: "watch", status: "ready" });
      // The held pose: the drift's centre, no push.
      controller.apply({ width: w, height: h, reducedMotion: true });
      camera.updateMatrixWorld();
      const measured = measureShot(root, shot),
        aim = controller.target.clone().project(camera),
        points = [];
      for (let i = 0; i < measured.points.length; i += 3) {
        const v = new Vector3(...measured.points.slice(i, i + 3)).project(camera);
        points.push([((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2]);
      }
      return {
        distance: controller.frame.distance,
        aim: [((aim.x + 1) * w) / 2, ((1 - aim.y) * h) / 2],
        points,
      };
    } finally {
      controller.dispose();
      DIRECTED_SHOTS.watch.pop();
    }
  };
  // The default is the centre, and the centre is the symmetric fit the shots
  // had before anchors, written out here: the same distance, bit for bit.
  assert.equal(fitWith([0.5, 0.5]).distance, fitWith(null).distance);
  {
    const shot = base,
      measured = measureShot(root, shot),
      aspect = w / h,
      margin = shot.margin ?? 0.85,
      poses = fitPoses(shot),
      dy = measured.cameraY - measured.target.y;
    const fits = (distance) =>
      poses.every(({ yaw: offset, scale, fov }) => {
        const tan = Math.tan((fov * Math.PI) / 360),
          maxX = ((tan * aspect * area.width) / w) * margin,
          maxY = ((tan * area.height) / h) * margin,
          yaw = ((shot.azimuth + offset) * Math.PI) / 180,
          co = Math.cos(yaw),
          si = Math.sin(yaw),
          reach = distance * scale,
          length = Math.hypot(reach, dy),
          c = reach / length,
          s = dy / length;
        for (let i = 0; i < measured.points.length; i += 3) {
          const x = measured.points[i] - measured.target.x,
            y = measured.points[i + 1] - measured.target.y,
            z = measured.points[i + 2] - measured.target.z;
          const across = -si * x + co * z,
            along = co * x + si * z,
            depth = length - along * c - y * s;
          if (
            depth <= 0.1 ||
            Math.abs(across) > maxX * depth ||
            Math.abs(y * c - along * s) > maxY * depth
          )
            return false;
        }
        return true;
      });
    let lo = 0.1,
      hi = Math.max(20, measured.height * 3);
    while (!fits(hi) && hi < 4096) hi *= 2;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    assert.equal(fitShot(measured, { ...shot, anchor: [0.5, 0.5] }, area, w, h).distance, hi);
  }
  for (const anchor of [
    [0.3, 0.5],
    [0.7, 0.62],
    [0.5, 0.35],
  ]) {
    const { aim, points } = fitWith(anchor),
      label = JSON.stringify(anchor);
    near(aim[0], area.left + anchor[0] * area.width, 0.01);
    near(aim[1], area.top + anchor[1] * area.height, 0.01);
    for (const [x, y] of points)
      assert.ok(
        x >= area.left - 0.01 &&
          x <= area.left + area.width + 0.01 &&
          y >= area.top - 0.01 &&
          y <= area.top + area.height + 0.01,
        `${label} keeps the volume in the safe area`,
      );
    // Snug: the volume reaches its margin on some side of the aim (the fit's
    // other poses swing it a degree either way).
    const margin = base.margin ?? 0.85,
      reach = Math.max(
        ...points.map(([x, y]) =>
          Math.max(
            (aim[0] - x) / (anchor[0] * area.width),
            (x - aim[0]) / ((1 - anchor[0]) * area.width),
            (aim[1] - y) / (anchor[1] * area.height),
            (y - aim[1]) / ((1 - anchor[1]) * area.height),
          ),
        ),
      );
    assert.ok(reach <= margin + 1e-3 && reach > margin - 0.03, `${label} reaches ${reach}`);
  }
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test("a move's pan turns the lens in place to the right, and the fit holds the sweep", () => {
  const [w, h] = [1600, 900],
    area = cinematicSafeArea(w, h, { right: 420, bottom: 220 }, { top: h - 105 });
  // A wide subject, so the sweep binds across the frame.
  const root = new Group(),
    mesh = new Mesh(new BoxGeometry(44, 20, 12), new MeshStandardMaterial());
  mesh.position.y = 10;
  root.add(mesh);
  const base = { name: "Pan probe", region: [0, 1], fov: 40, azimuth: 90, height: 0.5, arc: 2 };
  const run = (move) => {
    const shot = { ...base, move };
    DIRECTED_SHOTS.watch.push(shot);
    const camera = new PerspectiveCamera(45, w / h, 0.1, 1000),
      controller = createCinematicCamera({
        camera,
        selected: "watch",
        angle: DIRECTED_SHOTS.watch.length - 1,
        getSafeArea: () => area,
      });
    try {
      controller.setSubject("watch", root);
      controller.setStatus({ kind: "watch", status: "ready" });
      return MOVE_PHASES.map((tourPhase) => {
        controller.apply({ width: w, height: h, elapsedSeconds: 0, tourPhase });
        camera.updateMatrixWorld();
        const measured = measureShot(root, shot),
          points = [];
        for (let i = 0; i < measured.points.length; i += 3) {
          const v = new Vector3(...measured.points.slice(i, i + 3)).project(camera);
          points.push([((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2]);
        }
        return {
          offset: camera.position.clone().sub(controller.target),
          forward: camera.getWorldDirection(new Vector3()),
          distance: controller.frame.distance,
          pan: shotPose(shot, tourPhase).pan,
          points,
        };
      });
    } finally {
      controller.dispose();
      DIRECTED_SHOTS.watch.pop();
    }
  };
  const level = run({ dolly: [1, 0.96], ease: 0.6 }),
    panned = run({ dolly: [1, 0.96], pan: [8, 0], ease: 0.6 });
  // Turning right raises the bearing atan2(z, x) of the view.
  const bearing = (v) => (Math.atan2(v.z, v.x) * 180) / Math.PI;
  // The fit holds every pose of the sweep, so the panned shot stands further back.
  assert.ok(panned[0].distance > level[0].distance);
  const scale = panned[0].distance / level[0].distance;
  MOVE_PHASES.forEach((phase, k) => {
    const a = level[k],
      b = panned[k],
      label = `phase ${phase}`;
    // The camera stands where the unpanned move puts it (at its own fitted distance).
    closeTo(b.offset.distanceTo(a.offset.clone().multiplyScalar(scale)), 0, 1e-6);
    // Its view turns right by the pan, level as before.
    closeTo(bearing(b.forward) - bearing(a.forward), b.pan, 1e-6);
    closeTo(b.forward.y, a.forward.y, 1e-6);
    for (const [x, y] of b.points)
      assert.ok(
        x >= area.left - 0.01 &&
          x <= area.left + area.width + 0.01 &&
          y >= area.top - 0.01 &&
          y <= area.top + area.height + 0.01,
        `${label} keeps the volume in the safe area`,
      );
  });
  // It opens 8 degrees right and settles on the unpanned composition at the next cut.
  closeTo(panned[0].pan, 8, 1e-9);
  closeTo(panned.at(-1).pan, 0, 1e-9);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test("low shots retain terrain clearance throughout the bounded camera arc", () => {
  const camera = new PerspectiveCamera(),
    root = new Group();
  const tree = new Mesh(new BoxGeometry(5, 20, 5), new MeshStandardMaterial());
  tree.position.y = 10;
  root.add(tree);
  const ground = (x, z) => 4 + 0.02 * x + 0.025 * z;
  const c = createCinematicCamera({
    camera,
    selected: "tree",
    angle: 2,
    getGroundY: ground,
    getSafeArea: () => ({ left: 480, top: 30, width: 920, height: 670 }),
  });
  for (const kind of ["watch", "tree"]) {
    c.setSubject(kind, root);
    c.setStatus({ kind, status: "ready" });
  }
  for (const time of [0, 12, 36, 48]) {
    c.apply({ width: 1440, height: 900, elapsedSeconds: time });
    assert.ok(camera.position.y - ground(camera.position.x, camera.position.z) >= 0.795);
  }
  c.dispose();
  tree.geometry.dispose();
  tree.material.dispose();
});

test("a foreground ridge cannot hide the roots in a low tree composition", () => {
  const ground = (x, z) =>
    1.8 * Math.sin(0.055 * x) +
    1.35 * Math.cos(0.052 * z) +
    0.9 * Math.sin(0.031 * (x + z)) +
    0.55 * Math.cos(0.018 * (x - z)) -
    6.8;
  const camera = new PerspectiveCamera(),
    root = new Group();
  const tree = new Mesh(new BoxGeometry(12, 19.8, 12), new MeshStandardMaterial());
  tree.name = "meshy-tree";
  tree.position.y = 9.9;
  root.position.set(55.1, ground(55.1, 36.1), 36.1);
  root.add(tree);
  const controller = createCinematicCamera({
    camera,
    selected: "tree",
    angle: 1,
    getGroundY: ground,
    getSafeArea: () => ({ left: 20, top: 220, width: 346, height: 460 }),
  });
  for (const kind of ["watch", "tree"]) {
    controller.setSubject(kind, root);
    controller.setStatus({ kind, status: "ready" });
  }
  let elevation;
  for (const time of [0, 12, 36, 48]) {
    controller.apply({ width: 390, height: 844, elapsedSeconds: time });
    elevation ??= camera.position.y;
    close(camera.position.y, elevation);
    for (let k = 1; k < 24; k++) {
      const t = k / 24,
        point = camera.position.clone().lerp(root.position, t);
      const lineY = camera.position.y * (1 - t) + (root.position.y + 0.18) * t;
      assert.ok(lineY >= ground(point.x, point.z) + 0.07);
    }
  }
  assert.ok(elevation >= root.position.y + 19.8 * DIRECTED_SHOTS.tree[1].height - 1e-6);
  controller.dispose();
  tree.geometry.dispose();
  tree.material.dispose();
});

const closeTo = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function tourSetup(interval = 5, { props = false } = {}) {
  const camera = new PerspectiveCamera(),
    watch = new Group(),
    tree = new Group();
  const material = new MeshBasicMaterial(),
    geometry = new BoxGeometry(10, 20, 10);
  for (const root of [watch, tree]) {
    // With props, a slim trunk whose surface meets the detail shots' focal
    // slabs, and a lantern for Lantern study, inside the trunk's bounds.
    const mesh = new Mesh(props && root === tree ? new BoxGeometry(3, 20, 3) : geometry, material);
    mesh.position.y = 10;
    root.add(mesh);
  }
  if (props) {
    const post = new Mesh(new BoxGeometry(0.8, 2.5, 0.8), material);
    post.name = "tree-lantern";
    post.position.set(1, 1.25, 1);
    tree.add(post);
  }
  tree.position.set(55.1, 0, 36.1);
  const controller = createCinematicCamera({
    camera,
    selected: "watch",
    angle: 0,
    getSafeArea: () => ({ left: 450, top: 32, width: 940, height: 720 }),
  });
  for (const [kind, root] of [
    ["watch", watch],
    ["tree", tree],
  ]) {
    controller.setSubject(kind, root);
    controller.setStatus({ kind, status: "ready" });
  }
  const tour = createCameraTour({ camera: controller, interval });
  const roots = { watch, tree };
  const render = (time, flags = {}) => {
    const phase = tour.update({ elapsedSeconds: time, ...flags });
    controller.apply({
      width: 1440,
      height: 900,
      elapsedSeconds: time,
      tourPhase: phase,
      ...flags,
    });
    return phase;
  };
  return { camera, controller, tour, render, roots };
}

// A shot without a move keeps the old constant drift. Every shot moves on a desktop, so a
// detail shot without one stands in, on the watch's list while a test runs (a URL's angle).
const DRIFT_PROBE = Object.freeze({
  name: "Drift probe",
  region: [0.72, 0.94],
  fov: 31,
  azimuth: -100,
  height: 0.62,
  arc: 1,
  hold: 7,
  focus: { width: 0.27, depth: [0.13, 0.41] },
  margin: 0.91,
});
function withDriftProbe(run) {
  DIRECTED_SHOTS.watch.push(DRIFT_PROBE);
  try {
    return run(DIRECTED_SHOTS.watch.length - 1);
  } finally {
    DIRECTED_SHOTS.watch.splice(DIRECTED_SHOTS.watch.indexOf(DRIFT_PROBE), 1);
  }
}

test("a shot without a move dollies in slowly within its fitted margin and holds still with reduced motion", () =>
  withDriftProbe((angle) => {
    const f = tourSetup(5);
    assert.equal(f.controller.setPreviewShot("watch", angle), true);
    const phase0 = f.render(0);
    assert.equal(phase0, 0);
    assert.equal(f.controller.shot.name, "Drift probe");
    assert.equal(f.controller.shot.move, undefined);
    // The ground distance: the drift never changes the camera's height.
    const reach = () =>
      Math.hypot(
        f.camera.position.x - f.controller.target.x,
        f.camera.position.z - f.controller.target.z,
      );
    const start = reach(),
      height = f.camera.position.y;
    f.render(4.99);
    const end = reach();
    assert.ok(end < start * (1 - PUSH_IN * 0.9) && end > start * (1 - PUSH_IN * 1.01));
    assert.equal(f.camera.position.y, height);
    f.render(2.5, { reducedMotion: true });
    closeTo(reach(), start, 1e-6);
    f.tour.dispose();
    f.controller.dispose();
  }));

test("shots without a move drift at a constant rate between unchanged start, middle and end poses", () =>
  withDriftProbe((angle) => {
    const f = tourSetup(5);
    assert.equal(f.controller.setPreviewShot("watch", angle), true);
    const pose = (tourPhase) => {
      f.controller.apply({ width: 1440, height: 900, elapsedSeconds: 0, tourPhase });
      const x = f.camera.position.x - f.controller.target.x,
        z = f.camera.position.z - f.controller.target.z;
      return { yaw: (Math.atan2(z, x) * 180) / Math.PI, distance: Math.hypot(x, z) };
    };
    const start = pose(0);
    const { shot, frame } = f.controller;
    assert.equal(shot.move, undefined);
    const middle = pose(0.5),
      end = pose(1);
    closeTo(start.yaw, shot.azimuth - shot.arc / 2, 1e-6);
    closeTo(middle.yaw, shot.azimuth, 1e-6);
    closeTo(end.yaw, shot.azimuth + shot.arc / 2, 1e-6);
    closeTo(start.distance, frame.distance, 1e-6);
    closeTo(middle.distance, frame.distance * (1 - PUSH_IN / 2), 1e-6);
    closeTo(end.distance, frame.distance * (1 - PUSH_IN), 1e-6);
    // The pan and the dolly-in move as fast by the cuts as mid-shot.
    const rate = (from, to) => {
      const a = pose(from),
        b = pose(to);
      return [(b.yaw - a.yaw) / (to - from), (b.distance - a.distance) / (to - from)];
    };
    const [midYaw, midPush] = rate(0.495, 0.505);
    closeTo(midYaw, shot.arc, 1e-6);
    closeTo(midPush, -PUSH_IN * frame.distance, 1e-6);
    for (const [from, to] of [
      [0, 0.01],
      [0.99, 1],
    ]) {
      const [yaw, push] = rate(from, to);
      closeTo(yaw, midYaw, 1e-6);
      closeTo(push, midPush, 1e-6);
    }
    // The same drift is shotPose's pose for a shot without a move.
    for (const phase of [0, 0.3, 1]) {
      const expected = shotPose(shot, phase);
      closeTo(expected.yaw, (phase - 0.5) * shot.arc, 1e-12);
      closeTo(expected.scale, 1 - PUSH_IN * phase, 1e-12);
      assert.equal(expected.fov, shot.fov);
      assert.equal(expected.crane + expected.truck, 0);
    }
    f.tour.dispose();
    f.controller.dispose();
  }));

test("a move carries the camera along shotPose's path through a tour hold, and holds its middle with reduced motion", () => {
  const f = tourSetup(5, { props: true });
  const right = new Vector3(),
    along = new Vector3(),
    forward = new Vector3(),
    offset = new Vector3();
  let moves = 0;
  for (const [subject, shots] of Object.entries(DIRECTED_SHOTS))
    for (const angle of shots.keys()) {
      assert.equal(f.controller.setPreviewShot(subject, angle), true);
      f.controller.apply({ width: 1440, height: 900, elapsedSeconds: 0, tourPhase: 0 });
      const { shot, frame } = f.controller;
      if (!shot.move) continue;
      moves++;
      const measured = measureShot(f.roots[subject], shot);
      // Where the camera stands for a phase: its reach along the shot's yaw,
      // slid sideways with its aim by the truck, raised by the crane.
      const pose = (flags) => {
        f.controller.apply({ width: 1440, height: 900, elapsedSeconds: 0, ...flags });
        f.camera.updateMatrixWorld();
        offset.copy(f.camera.position).sub(f.controller.target);
        return {
          y: f.camera.position.y,
          fov: f.camera.fov,
          position: f.camera.position.clone(),
          forward: f.camera.getWorldDirection(forward).clone(),
        };
      };
      for (const phase of [...MOVE_PHASES, 0.01, 0.99]) {
        const expected = shotPose(shot, phase),
          got = pose({ tourPhase: phase }),
          yaw = ((shot.azimuth + expected.yaw) * Math.PI) / 180,
          reach = frame.distance * expected.scale;
        along.set(Math.cos(yaw), 0, Math.sin(yaw));
        right.set(-Math.sin(yaw), 0, Math.cos(yaw));
        const label = `${shot.name} at ${phase}`;
        closeTo(offset.dot(along), reach, 1e-6);
        closeTo(offset.dot(right), expected.truck * reach, 1e-6);
        closeTo(got.y, frame.cameraY + expected.crane * measured.height, 1e-6);
        closeTo(got.fov, expected.fov, 1e-9);
        // The camera looks back along its yaw: a truck slides its aim with it, and a pan
        // turns the view to the right of it. (A tilt pitches it off that aim.)
        if (!shot.tilt && !shot.move.tilt) {
          const aim = f.controller.target
            .clone()
            .addScaledVector(right, expected.truck * reach)
            .sub(got.position)
            .applyAxisAngle(new Vector3(0, -1, 0), (expected.pan * Math.PI) / 180);
          closeTo(got.forward.angleTo(aim.normalize()), 0, 1e-6);
        }
        assert.ok(Number.isFinite(got.y), label);
      }
      // Reduced motion holds the middle pose, with or without a tour.
      const middle = pose({ tourPhase: 0.5 });
      for (const tourPhase of [0, 1, null]) {
        const held = pose({ tourPhase, reducedMotion: true, elapsedSeconds: 7 });
        closeTo(held.position.distanceTo(middle.position), 0, 1e-6);
        closeTo(held.fov, middle.fov, 1e-9);
      }
    }
  assert.equal(moves, TOUR_ORDER.length, "every tour shot moves on a desktop");
  f.tour.dispose();
  f.controller.dispose();
});

test("a shot's tilt pitches the camera from its cut to the next, a move's on its ease, and holds the midpoint with reduced motion", () => {
  const f = tourSetup(5);
  const forward = new Vector3(),
    look = new Vector3(),
    bearing = new Vector3();
  const elevation = (v) => (Math.asin(v.y) * 180) / Math.PI;
  // The pose after a frame: the forward vector, the direction straight at the aim (the
  // target, slid sideways with the camera by a move's truck, so on the view's bearing), and
  // the pitch between them in degrees (positive is up).
  const pose = () => {
    f.camera.getWorldDirection(forward);
    look.copy(f.controller.target).sub(f.camera.position);
    bearing.set(forward.x, 0, forward.z).normalize();
    const reach = look.dot(bearing);
    look.set(bearing.x * reach, look.y, bearing.z * reach).normalize();
    return {
      forward: forward.clone(),
      look: look.clone(),
      pitch: elevation(forward) - elevation(look),
    };
  };
  const at = (flags) => {
    f.controller.apply({ width: 1440, height: 900, elapsedSeconds: 0, ...flags });
    return pose();
  };
  // The watch's cut opens level (its move's tilt starts at 0): the lens looks straight at its
  // target. It has no tilt of its own.
  const watch = at({ tourPhase: 0 });
  assert.equal(f.controller.shot.name, "The watch");
  assert.ok(!f.controller.shot.tilt);
  closeTo(watch.forward.angleTo(watch.look), 0, 1e-6);
  // A move's tilt (The watch's giant) lifts the gaze on the move's eased path (shotPose).
  const lift = f.controller.shot.move.tilt,
    quarter = at({ tourPhase: 0.25 });
  assert.deepEqual(lift, [0, 2.5]);
  closeTo(quarter.pitch, shotPose(f.controller.shot, 0.25).tilt, 1e-6);
  assert.ok(Math.abs(quarter.pitch - lift[1] * 0.25) > 0.05, "eased, not linear");
  closeTo(at({ tourPhase: 1 }).pitch, lift[1], 1e-6);

  assert.equal(f.controller.setPreviewShot("tree", 0), true);
  // Driven by the tour: the cut opens at tilt[0]. Portrait's own tilt (its move has none)
  // opens a degree down onto the river and lifts 4 degrees up into the crown by the next cut,
  // evenly (water to sky, the owner's pick of 2026-10-12).
  assert.equal(f.render(0), 0);
  assert.equal(f.controller.shot.name, "Portrait");
  assert.equal(f.controller.shot, resolveDirectedShot(DIRECTED_SHOTS.tree[0], 1440, 900));
  assert.ok(f.controller.shot.move && !f.controller.shot.move.tilt);
  assert.deepEqual(f.controller.shot.tilt, [-1, 4]);
  const [from, to] = f.controller.shot.tilt,
    half = (from + to) / 2;
  closeTo(pose().pitch, from, 1e-6);
  assert.equal(f.render(2.5), 0.5);
  closeTo(pose().pitch, half, 1e-6);

  const start = at({ tourPhase: 0 }),
    middle = at({ tourPhase: 0.5 }),
    end = at({ tourPhase: 1 });
  closeTo(start.pitch, from, 1e-6);
  closeTo(middle.pitch, half, 1e-6);
  closeTo(end.pitch, to, 1e-6);
  assert.ok(start.forward.y < end.forward.y, "the cut looks lower than the next cut");
  // At the next cut the lens sits `to` degrees off its aim.
  closeTo(end.forward.angleTo(end.look), (Math.abs(to) * Math.PI) / 180, 1e-6);

  // Reduced motion holds the midpoint, with or without a tour phase.
  for (const tourPhase of [0, 1, null])
    closeTo(at({ tourPhase, reducedMotion: true }).pitch, half, 1e-6);
  f.tour.dispose();
  f.controller.dispose();
});

test("the five directed shots keep their names and distinct viewpoints", () => {
  assert.deepEqual(Object.keys(DIRECTED_SHOTS), ["watch", "tree"]);
  const all = [...DIRECTED_SHOTS.watch, ...DIRECTED_SHOTS.tree];
  assert.deepEqual(
    all.map((s) => s.name),
    ["The watch", "Portrait", "Lantern study", "Close-up", "Root and lantern"],
  );
  const keys = new Set(all.map((s) => `${s.azimuth}/${s.height}/${s.region.join()}`));
  assert.equal(keys.size, 5);
  for (const shot of all) {
    // The selected before root shot frames the tree's low root volume.
    if (shot.name === "Root and lantern") {
      assert.equal(shot.subject, undefined);
      assert.equal(shot.height, 0.14);
    } else assert.ok(shot.height >= 0.1 && shot.height <= 0.7);
    assert.ok(shot.fov >= 30 && shot.fov <= 46);
  }
});

// Every resolved form of the shots with a move: base, letterbox, portrait,
// squat, landscape and compact variants.
function movingShots() {
  const shots = new Set();
  for (const base of [...DIRECTED_SHOTS.watch, ...DIRECTED_SHOTS.tree])
    for (const [w, h] of [
      [1440, 900],
      [2560, 1080],
      [1440, 501],
      [390, 844],
      [1080, 1920],
      [700, 480],
      [932, 430],
      [568, 320],
    ]) {
      const shot = resolveDirectedShot(base, w, h);
      if (shot.move) shots.add(shot);
    }
  return [...shots];
}

test("a move eases in and out yet keeps (1 - ease) of its mean speed at each cut", () => {
  const shots = movingShots();
  assert.ok(shots.length >= 10);
  for (const shot of shots) {
    const ease = shot.move.ease ?? 0;
    assert.ok(ease >= 0 && ease < 1, `${shot.name}: the camera never stops`);
    // The travelled share of the path, read back from the pose's yaw.
    const travelled = (phase) => shotPose(shot, phase).yaw / shot.arc + 0.5;
    near(travelled(0), 0);
    near(travelled(0.5), 0.5);
    near(travelled(1), 1);
    const step = 1e-4,
      speed = (phase) => (travelled(phase + step) - travelled(phase)) / step;
    // The mean speed is 1 (the whole path over the whole hold).
    for (const phase of [0, 1 - step]) {
      assert.ok(speed(phase) >= (1 - ease) * (1 - 1e-3), `${shot.name} at ${phase}`);
      assert.ok(speed(phase) > 0);
    }
    assert.ok(speed(0.5 - step / 2) > 1, `${shot.name}: faster mid-hold than on average`);
    let previous = -Infinity;
    for (let k = 0; k <= 100; k++) {
      const value = travelled(k / 100);
      assert.ok(value > previous, `${shot.name}: forward only`);
      previous = value;
    }
  }
});

test("a move's truck, crane, dolly and zoom run from their first value at the cut to the second at the next", () => {
  for (const shot of movingShots()) {
    const { move } = shot,
      start = shotPose(shot, 0),
      end = shotPose(shot, 1),
      dollyZoom = (fov) =>
        move.dollyZoom && move.zoom
          ? Math.tan((move.zoom[0] * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360)
          : 1;
    near(start.yaw, -shot.arc / 2);
    near(end.yaw, shot.arc / 2);
    near(start.truck, move.truck?.[0] ?? 0);
    near(end.truck, move.truck?.[1] ?? 0);
    near(start.crane, move.crane?.[0] ?? 0);
    near(end.crane, move.crane?.[1] ?? 0);
    near(start.fov, move.zoom?.[0] ?? shot.fov);
    near(end.fov, move.zoom?.[1] ?? shot.fov);
    near(start.scale, (move.dolly?.[0] ?? 1) * dollyZoom(start.fov));
    near(end.scale, (move.dolly?.[1] ?? 1) * dollyZoom(end.fov));
    near(start.tilt, move.tilt?.[0] ?? 0);
    near(end.tilt, move.tilt?.[1] ?? 0);
    near(start.pan, move.pan?.[0] ?? 0);
    near(end.pan, move.pan?.[1] ?? 0);
    // The fit holds the move's sampled phases.
    const poses = fitPoses(shot);
    assert.equal(poses.length, MOVE_PHASES.length);
    poses.forEach((pose, i) => assert.deepEqual(pose, shotPose(shot, MOVE_PHASES[i])));
  }
  assert.deepEqual(MOVE_PHASES, [0, 0.25, 0.5, 0.75, 1]);
  assert.ok(Object.isFrozen(MOVE_PHASES));
  // The spec'd moves: Portrait trucks left to right and cranes up while pushing in.
  const portrait = DIRECTED_SHOTS.tree[0];
  near(shotPose(portrait, 0).truck, -0.07);
  near(shotPose(portrait, 1).truck, 0.07);
  near(shotPose(portrait, 1).crane, 0.13);
  near(shotPose(portrait, 1).scale, 0.92);
  // Root and lantern pulls back.
  const root = DIRECTED_SHOTS.tree[3];
  assert.ok(shotPose(root, 1).scale > shotPose(root, 0).scale);
  // The watch (under the milky sky) lifts its gaze on one ease, with no truck or crane (a crane
  // under a fixed aim would flatten the look up), and makes its push a dolly zoom: the lens
  // narrows as the camera backs off, more widely on desktops (the owner's pick of 2026-10-12)
  // than on phones.
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    const shot = resolveDirectedShot(DIRECTED_SHOTS.watch[0], w, h),
      start = shotPose(shot, 0),
      end = shotPose(shot, 1),
      label = `${shot.name} ${w}x${h}`;
    assert.equal(shot.name, "The watch");
    assert.equal(shot.move.ease, 0.6, label);
    assert.equal(start.truck + end.truck + start.crane + end.crane, 0, label);
    assert.deepEqual(shot.move.tilt, w > h ? [0, 2.5] : [0, 1], label);
    assert.ok(end.tilt > start.tilt, `${label} lifts its gaze`);
    assert.equal(shot.move.dollyZoom, true);
    assert.ok(end.fov < start.fov && end.scale > start.scale, label);
    assert.deepEqual(shot.move.zoom, w > h ? [46, 36] : [33, 29], label);
  }
  // A drift's fit holds the arc's extremes either way at the fitted distance: Close-up on a
  // landscape phone, which keeps the drift.
  const drift = resolveDirectedShot(DIRECTED_SHOTS.tree[2], 844, 390);
  assert.equal(drift.move, null);
  assert.deepEqual(
    fitPoses(drift).map((pose) => pose.yaw),
    [-drift.arc, 0, drift.arc],
  );
  assert.ok(fitPoses(drift).every((pose) => pose.scale === 1 && pose.fov === drift.fov));
});

test("The watch's dolly zoom keeps its subject's size while the sky behind it swells", () => {
  const f = setup("watch", 1440, 900);
  f.apply(0, { tourPhase: 0 });
  const shot = f.controller.shot;
  assert.equal(shot.name, "The watch");
  assert.equal(shot.move.dollyZoom, true);
  assert.ok(shot.move.zoom[1] < shot.move.zoom[0], "it narrows the lens as it pulls back");
  const row = (point) => ((1 - point.clone().project(f.camera).y) * 900) / 2;
  // Pixels per world unit, across the view (along the lens's own up, so the look up's
  // foreshortening of verticals does not count), at the target and at a point 200 units
  // behind it along the view.
  const scales = (tourPhase) => {
    f.apply(0, { tourPhase });
    f.camera.updateMatrixWorld(true);
    const target = f.controller.target,
      back = target
        .clone()
        .sub(f.camera.position)
        .setY(0)
        .normalize()
        .multiplyScalar(200)
        .add(target);
    const up = new Vector3(0, 1, 0).applyQuaternion(f.camera.quaternion);
    return {
      subject: row(target) - row(target.clone().add(up)),
      far: row(back) - row(back.clone().add(up)),
    };
  };
  const first = scales(0);
  for (const phase of MOVE_PHASES) {
    const { subject, far } = scales(phase);
    assert.ok(Math.abs(subject / first.subject - 1) < 0.02, `subject at ${phase}: ${subject}`);
    if (phase > 0) assert.ok(far > first.far, `the background swells by ${phase}`);
  }
  const last = scales(1);
  assert.ok(last.far / first.far > 1.1, "the background swells by over a tenth");
  // And the camera really travels: it pulls back as the lens narrows.
  f.apply(0, { tourPhase: 0 });
  const start = f.camera.position.distanceTo(f.controller.target);
  f.apply(0, { tourPhase: 1 });
  assert.ok(f.camera.position.distanceTo(f.controller.target) > start * 1.15);
  // The fog clears from the move's nearest pose, wherever the camera is now.
  const nearest = Math.min(...fitPoses(shot).map((pose) => pose.scale));
  near(f.fog.near, Math.max(62, f.controller.frame.distance * nearest * 0.88));
  assert.ok(f.fog.near < f.controller.frame.distance * shotPose(shot, 1).scale);
  f.controller.dispose();
});

test("widescreen bars cut desktops to 2.39:1, never phones, portrait, narrow or ultrawide screens", () => {
  assert.ok(Object.isFrozen(LETTERBOX));
  assert.deepEqual(LETTERBOX, { ratio: 2.39, minWidth: 1000 });
  for (const [width, height] of [
    // Phones, both ways round.
    [390, 844],
    [844, 390],
    [932, 430],
    [568, 320],
    // Portrait screens and tablets.
    [1080, 1920],
    [768, 1024],
    [1024, 1366],
    // Narrow landscape windows.
    [999, 700],
    [800, 600],
    // Ultrawide: 2560x1080 and 3440x1440 are within 2% of 2.39:1.
    [2560, 1080],
    [3440, 1440],
    [1000, 435],
  ])
    assert.equal(letterboxShare(width, height), 0, `${width}x${height}`);
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
    [1280, 800],
    [1024, 768],
  ]) {
    const share = letterboxShare(width, height);
    near(share, (height - width / 2.39) / (2 * height));
    assert.ok(share > 0.02, `${width}x${height}`);
    // What is left between the bars is 2.39:1.
    near(width / (height * (1 - 2 * share)), 2.39);
  }
  near(letterboxShare(1440, 900), (900 - 1440 / 2.39) / 1800);

  // The safe area keeps 16px inside each bar on desktops (32px edges without).
  const bar = letterboxShare(1440, 900) * 900,
    area = cinematicSafeArea(1440, 900, { right: 420, bottom: 220 }, { top: 900 - 40 });
  near(area.top, bar + 16);
  near(area.top + area.height, 900 - bar - 16);
  const open = cinematicSafeArea(1440, 501, { right: 420, bottom: 220 }, { top: 501 });
  assert.equal(open.top, 32);
  assert.equal(open.top + open.height, 501 - 32);
  // Phones and stacked layouts keep their own edges.
  const phone = cinematicSafeArea(390, 844, { right: 299, bottom: 177 }, { top: 738 });
  assert.equal(phone.top, 201);

  // The bars pick a shot's letterbox variant, built once; shots without one
  // keep their base form. The selected before presets use their base forms.
  assert.deepEqual(
    [...DIRECTED_SHOTS.watch, ...DIRECTED_SHOTS.tree].filter((s) => s.letterbox).map((s) => s.name),
    [],
  );
  for (const base of [
    ...DIRECTED_SHOTS.watch,
    ...DIRECTED_SHOTS.tree,
    { ...DIRECTED_SHOTS.watch[0], letterbox: { margin: 0.5, anchor: [0.5, 0.47] } },
  ]) {
    const boxed = resolveDirectedShot(base, 1440, 900);
    if (base.letterbox) {
      assert.notEqual(boxed, base);
      assert.deepEqual({ ...boxed }, { ...base, ...base.letterbox });
      assert.equal(resolveDirectedShot(base, 1920, 1080), boxed, `${base.name}: built once`);
      assert.equal(resolveDirectedShot(base, 1992, 1020), boxed, `${base.name}: built once`);
    } else assert.equal(boxed, base, base.name);
    // Without bars the base shot shows on a wide desktop.
    assert.equal(resolveDirectedShot(base, 2560, 1080), base);
  }
  // A letterboxed window is never short, so the bars' variant never displaces a
  // landscape phone's.
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ])
    assert.ok(height > 500 && letterboxShare(width, height) > 0);
});

test("a view set down directly keeps its place and the page's width of the scene on every phone", () => {
  const root = new Group(),
    shot = { ...DIRECT_VIEW, aim: [2, 19, -5], azimuth: 0, reach: 52, rise: 4 };
  root.position.set(10, -7, 30);
  root.updateMatrixWorld(true);
  const measured = shot.measure(root, shot);
  assert.deepEqual(measured.target.toArray(), [12, 12, 25]);
  assert.equal(measured.cameraY, -3);
  const across = (width, height, fov) => {
    const fit = shot.fit(measured, shot, {}, width, height);
    assert.equal(fit.distance, 52);
    return (Math.tan((fov * Math.PI) / 360) * fit.open * width) / height;
  };
  assert.equal(shot.fit(measured, shot, {}, 390, 844).open, 1);
  for (const [width, height] of PHONES) near(across(width, height, 37), across(390, 844, 37));
});

test("cooperative preparation preserves all sixty original delivered-tier camera and measurement signatures", () => {
  const baseline = JSON.parse(
    readFileSync(new URL("./support/camera-preparation-baseline.json", import.meta.url), "utf8"),
  );
  assert.equal(baseline.source, "046ba230f9cdc273a76210a1272eb8e8417d2296");
  const signatures = () =>
    cameraPreparationSignatures(
      {
        createCinematicCamera,
        cinematicSafeArea,
        measureShot,
        measureShotSteps,
      },
      createCameraPreparation,
    );
  assert.equal(Object.keys(baseline.signatures).length, 60);
  // The watch's former view on sideways phones went with its stored outline.
  const gone = Object.fromEntries(
    ["high", "balanced"].flatMap((tier) =>
      ["844x390", "650x400"].map((size) => [`${tier}:watch:0:${size}`, null]),
    ),
  );
  assert.deepEqual(withoutPhones(signatures), { ...baseline.signatures, ...gone });
  // With the phones' own views only the phone's change, each to its own recording, and The watch's
  // on the two sideways ones.
  assert.equal(Object.keys(baseline.phones).length, 14);
  assert.ok(
    Object.keys(baseline.phones).every((key) => /:390x844$|:watch:0:(844x390|650x400)$/.test(key)),
  );
  assert.deepEqual(signatures(), { ...baseline.signatures, ...baseline.phones });
});

test("measurement and fit generators expose many bounded steps without changing their synchronous result", () => {
  const root = new Mesh(new BoxGeometry(4, 20, 4, 32, 32, 32), new MeshBasicMaterial()),
    shot = DIRECTED_SHOTS.tree[0],
    measured = measureShot(root, shot),
    steps = measureShotSteps(root, shot);
  let count = 0,
    result;
  for (;;) {
    const next = steps.next();
    if (next.done) {
      result = next.value;
      break;
    }
    count++;
  }
  assert.ok(count > 64, `${count} triangle batches`);
  sameValues(result.points, measured.points);
  assert.deepEqual({ ...result, points: 0 }, { ...measured, points: 0 });
  const area = cinematicSafeArea(1440, 900),
    fit = fitShot(measured, shot, area, 1440, 900),
    fitting = fitShotSteps(measured, shot, area, 1440, 900);
  count = 0;
  for (;;) {
    const next = fitting.next();
    if (next.done) {
      result = next.value;
      break;
    }
    count++;
  }
  assert.ok(count > 64, `${count} projection/point batches`);
  assert.deepEqual(result, fit);
  root.geometry.dispose();
  root.material.dispose();
});

test("a rejected lazy camera helper settles as unavailable without retrying forever", async () => {
  const source = readFileSync(new URL("../src/scene/cinematic.js", import.meta.url), "utf8"),
    begin = source.indexOf("    prepare(kind, nextAngle, width, height, factory"),
    end = source.indexOf("    get shot()", begin);
  let requests = 0;
  const context = vm.createContext({
    DIRECTED_SHOTS: { tree: [{}] },
    cameraPreparation: undefined,
    controller: null,
    preparation: null,
    loadPreparationTasks: () => {
      requests++;
      context.cameraPreparation = false;
      return Promise.reject(new Error("blocked helper"));
    },
  });
  context.controller = new vm.Script(
    `({isAvailable:()=>true, ${source.slice(begin, end)}})`,
  ).runInContext(context);
  assert.equal(context.controller.prepare("tree", 0, 1440, 900), "pending");
  await Promise.resolve();
  assert.equal(context.controller.prepare("tree", 0, 1440, 900), "unavailable");
  assert.equal(context.controller.prepare("tree", 0, 1440, 900), "unavailable");
  assert.equal(requests, 1);
});

test("with no idle moment at all the next shot is fitted before its cut, the very fit the cut would make", async () => {
  await loadPreparationTasks();
  const { queueTourShot } = await import("../src/scene/preparation-tasks.js"),
    transition = { capture: false, progress: 1 },
    pose = (f) => [
      f.camera.position.toArray(),
      f.camera.quaternion.toArray(),
      f.camera.fov,
      [...f.camera.projectionMatrix.elements],
      f.fog.near,
      f.fog.far,
      { ...f.controller.frame },
    ];
  // Frames only; the page's size, the shot asked for and the scene's end change part way.
  for (const change of ["none", "size", "shot", "disposed"]) {
    const f = terrainSetup(1440, 900),
      cut = terrainSetup(1440, 900),
      frames = [];
    let size = [1440, 900],
      angle = 1,
      live = true;
    const host = {
        document: { hidden: false },
        requestIdleCallback: () => 1,
        requestAnimationFrame: (task) => frames.push(task),
        cancelIdleCallback() {},
        cancelAnimationFrame() {},
      },
      ask = () =>
        queueTourShot(
          f.controller,
          "tree",
          angle,
          () => (live ? [...size, transition, 3] : null),
          host,
        );
    try {
      for (const fixture of [f, cut]) fixture.apply(1440, 900);
      const shown = pose(f);
      ask();
      let count = 0;
      for (; frames.length && count < 3000; count++) {
        if (count === 3) {
          assert.ok(frames.length, "still at work");
          if (change === "size") size = [1280, 720];
          if (change === "shot") {
            angle = 2;
            ask();
          }
          if (change === "disposed") live = false;
        }
        for (const task of frames.splice(0)) task();
      }
      assert.equal(frames.length, 0, change);
      assert.deepEqual(pose(f), shown, "the shot on screen is untouched");
      if (change === "disposed") {
        assert.ok(count <= 5, `${count} frames after the scene's end`);
        continue;
      }
      const before = { ...f.counts };
      for (const fixture of [f, cut]) {
        fixture.controller.setPreviewShot("tree", angle);
        fixture.apply(...size, 0);
      }
      assert.deepEqual(f.counts, before, `${change}: the cut measures and fits nothing`);
      assert.deepEqual(pose(f), pose(cut), `${change}: to the bit`);
    } finally {
      f.dispose();
      cut.dispose();
    }
  }
});
