import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  RedFormat,
  Texture,
} from "three";
import { createCinematicCamera } from "../src/scene/cinematic.js";
import { createCoastRock } from "../src/scene/coast-rock.js";
import { createCoastWater, layPlanes, loadCoastWater } from "../src/scene/coast-water.js";
import * as tourModule from "../src/scene/camera-tour.js";
import { DIRECTED_SHOTS, shotAnchor } from "../src/scene/directed-shots.js";
import { COAST_SHOTS, coastShot } from "../src/scene/ocean.js";
import { createPictureDecoder } from "../src/scene/pictures.js";
import { createPostprocessPipeline } from "../src/scene/postprocess.js";

const {
  createCameraTour,
  DEFAULT_TOUR_INTERVAL,
  readTourInterval,
  TOUR_HOLD_FALLBACK,
  TOUR_IDLE,
  TOUR_ORDER,
  TOUR_PER_SHOT,
  TOUR_TRANSITION,
} = tourModule;

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function setup(interval = 5, { prepare } = {}) {
  const camera = new PerspectiveCamera(),
    watch = new Group(),
    tree = new Group();
  const material = new MeshBasicMaterial(),
    geometries = [new BoxGeometry(10, 20, 10), new BoxGeometry(3, 20, 3)];
  for (const root of [watch, tree]) {
    const mesh = new Mesh(geometries[root === watch ? 0 : 1], material);
    mesh.position.y = 10;
    root.add(mesh);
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
  const tour = createCameraTour({ camera: controller, interval, prepare });
  return {
    camera,
    controller,
    tour,
    render(time, flags = {}) {
      const phase = tour.update({ elapsedSeconds: time, ...flags });
      controller.apply({
        width: 1440,
        height: 900,
        elapsedSeconds: time,
        tourPhase: phase,
        ...flags,
      });
      return phase;
    },
    // Renders 20 fps frames through `to`, calling `frame(time)` after each.
    run(from, to, frame = () => {}) {
      for (let k = Math.round(from * 20) + 1; k <= Math.round(to * 20); k++) {
        this.render(k / 20);
        frame(k / 20);
      }
    },
    get name() {
      return controller.shot.name;
    },
    get transition() {
      return { ...tour.transition };
    },
    dispose() {
      tour.dispose();
      controller.dispose();
      geometries.forEach((geometry) => geometry.dispose());
      material.dispose();
    },
  };
}

const idle = (f) => assert.deepEqual(f.transition, { ...TOUR_IDLE });

// The tour before the sea lands: the fault's shots (ocean.js COAST_SHOTS) join it then.
const allShots = Object.values(DIRECTED_SHOTS).flat();
const coastNames = COAST_SHOTS.map((shot) => shot.name);
const coastalTourOrder = TOUR_ORDER.flatMap((name) => [
  name,
  ...COAST_SHOTS.filter((shot) => shot.after === name).map((shot) => shot.name),
]);
// These timing fixtures explicitly start on The watch, while ordinary visitors
// start at the rotated tour's Lantern study anchor.
const watchAt = TOUR_ORDER.indexOf("The watch");
const fixtureOrder = [...TOUR_ORDER.slice(watchAt), ...TOUR_ORDER.slice(0, watchAt)];
const tourShots = fixtureOrder
  .filter((name) => !coastNames.includes(name))
  .map((name) => allShots.find((shot) => shot.name === name));

const tourHolds = tourShots.map((shot) => shot.hold),
  tourNames = tourShots.map((shot) => shot.name);

test("tour defaults to per-shot holds even when a link chooses its opening composition", () => {
  assert.equal(TOUR_PER_SHOT, "shot");
  assert.equal(DEFAULT_TOUR_INTERVAL, TOUR_PER_SHOT);
  for (const query of ["", "?quality=high", "?view=watch", "?angle=1", "?view=tree&angle=4"])
    assert.equal(readTourInterval(query), "shot");
  for (const query of ["?tour=0", "?tour=1", "?tour=nan", "?tour=100"])
    assert.equal(readTourInterval(query), 0);
  assert.equal(readTourInterval("?tour=3"), 3);
  assert.equal(readTourInterval("?tour=5"), 5);
  assert.equal(readTourInterval("?tour=20"), 20);
  assert.equal(readTourInterval("?view=watch&tour=5"), 5);
  const f = setup();
  const tour = createCameraTour({ camera: f.controller });
  assert.equal(tour.state.interval, "shot");
  assert.equal(tour.state.dwell, 6);
  assert.equal(createCameraTour({ camera: f.controller, interval: 7 }).state.interval, "shot");
  assert.ok(Object.isFrozen(TOUR_IDLE) && Object.isFrozen(TOUR_TRANSITION));
  assert.equal(tour.transition, tour.transition, "one reused transition object");
  f.dispose();
});

test("opening preparation holds the native dwell and reset grants a full visible hold", () => {
  const f = setup(TOUR_PER_SHOT);
  f.controller.setPreviewShot("tree", 1);
  assert.equal(f.tour.nextShot.name, "Close-up");
  assert.equal(f.tour.nextShot.subject, "tree");
  assert.equal(f.tour.nextShot.angle, 2);
  assert.equal(f.tour.nextShot.shot, DIRECTED_SHOTS.tree[2]);
  assert.equal(f.render(0, { ready: false }), 0);
  assert.equal(f.render(90, { ready: false }), 0);
  assert.equal(f.tour.running, false);
  f.tour.reset();
  assert.equal(f.render(100), 0, "hidden preparation time is not a camera phase");
  assert.equal(f.tour.running, true);
  const hold = DIRECTED_SHOTS.tree[1].hold;
  close(f.render(100 + hold / 2), 0.5);
  assert.equal(f.render(100 + hold), 1);
  assert.equal(f.transition.capture, true);
  f.tour.reset();
  assert.equal(f.render(200), 0);
  idle(f);
  assert.equal(f.name, "Lantern study", "reset does not select another shot");
  f.tour.dispose();
  assert.equal(f.tour.nextShot, null);
  f.dispose();
});

test("the five tour views wrap with small drift and cached repeat framing", () => {
  for (const interval of [3, 5]) {
    const f = setup(interval);
    f.render(0);
    idle(f);
    const firstFit = f.controller.frame,
      firstPosition = f.camera.position.clone();
    f.render(interval * 0.5);
    assert.ok(f.camera.position.distanceTo(firstPosition) > 0.1);
    assert.equal(f.camera.position.y, firstPosition.y);
    const names = [f.name];
    assert.equal(f.tour.state.total, 5);
    assert.equal(f.tour.state.index, watchAt + 1);
    let captured = null;
    f.run(interval * 0.5, interval * 5 + 0.5, () => {
      const { capture, cut } = f.transition;
      if (cut) {
        assert.ok(captured, "a capture frame precedes every cut");
        assert.notEqual(f.name, captured, "the cut changes the shot");
        names.push(f.name);
        assert.equal(f.tour.state.index, ((watchAt + names.length - 1) % 5) + 1);
      }
      captured = capture ? f.name : null;
    });
    assert.deepEqual(names, [
      "The watch",
      "Portrait",
      "Lantern study",
      "Close-up",
      "Root and lantern",
      "The watch",
    ]);
    assert.equal(f.controller.frame, firstFit);
    f.dispose();
  }
});

test("each tour shot holds for its own time, capture to capture, with no wildcard", () => {
  assert.deepEqual(tourHolds, [6, 9, 6, 6, 6]);
  assert.equal(
    tourHolds.reduce((sum, hold) => sum + hold, 0),
    33,
  );
  assert.equal(TOUR_HOLD_FALLBACK, 7);
  assert.equal(TOUR_TRANSITION.dissolve, 1);
  assert.equal(tourModule.TOUR_DWELL, undefined);
  assert.equal(tourModule.TOUR_FADE, undefined);
  const f = setup(TOUR_PER_SHOT);
  const random = Math.random;
  Math.random = () => {
    throw new Error("the tour must not use RNG");
  };
  try {
    f.render(0);
    const captures = [],
      dwells = [];
    const count = tourHolds.length;
    f.run(0, 33 * 2 + 1, (time) => {
      if (f.transition.capture) captures.push([time, f.name]);
      if (f.transition.cut) dwells.push(f.tour.state.dwell);
    });
    assert.equal(captures.length, 2 * count);
    let previous = 0;
    captures.forEach(([time, name], i) => {
      const hold = tourHolds[i % count];
      assert.equal(name, tourNames[i % count]);
      assert.ok(Math.abs(time - previous - hold) <= 0.06, `${name} held ${time - previous}s`);
      previous = time;
    });
    assert.deepEqual(dwells.slice(0, count), [...tourHolds.slice(1), tourHolds[0]]);
  } finally {
    Math.random = random;
    f.dispose();
  }
});

test("a capture frame keeps the outgoing shot, then the cut dissolves in from the capture time", () => {
  const f = setup(TOUR_PER_SHOT);
  f.render(0);
  idle(f);
  assert.equal(f.tour.running, true);
  close(f.render(5.9), 5.9 / 6);
  idle(f);
  assert.equal(f.render(6), 1, "the outgoing shot sits at its final pose");
  assert.equal(f.name, "The watch");
  const { zoom, ...capture } = f.transition;
  assert.deepEqual(capture, { capture: true, cut: false, progress: 1 });
  // The watch's dolly-zoom keeps its subject's size at the cut, so the kept
  // frame takes only the minimum push.
  close(zoom, TOUR_TRANSITION.minZoom);
  close(f.render(6.016), 0.016 / 9, 1e-6);
  assert.equal(f.name, "Portrait");
  const cut = f.transition;
  assert.equal(cut.cut, true);
  assert.equal(cut.capture, false);
  close(cut.progress, 0.016, 1e-6);
  close(cut.zoom, TOUR_TRANSITION.minZoom);
  f.render(6.5);
  close(f.transition.progress, 0.5, 1e-6);
  assert.equal(f.transition.cut, false);
  f.render(6.95);
  assert.ok(f.transition.progress > 0.9 && f.transition.progress < 1);
  f.render(7.05);
  idle(f);
  f.render(14.99);
  idle(f);
  f.render(15.01);
  assert.equal(f.transition.capture, true, "Portrait holds 9 seconds from its capture");
  assert.equal(f.name, "Portrait");
  f.dispose();

  // tour=3 dissolves over 30% of its hold; The watch's dolly-zoom still keeps
  // its subject's size, so its kept frame takes the minimum push.
  const quick = setup(3);
  quick.render(0);
  quick.render(3);
  assert.equal(quick.transition.capture, true);
  close(quick.transition.zoom, TOUR_TRANSITION.minZoom);
  quick.render(3.45);
  assert.equal(quick.name, "Portrait");
  close(quick.transition.progress, 0.5, 1e-6);
  quick.render(3.95);
  idle(quick);
  quick.dispose();
});

test("pause, a hold and reduced motion hold the tour without catch-up cuts", () => {
  for (const flag of ["held", "reducedMotion"]) {
    const f = setup();
    f.render(0);
    f.render(2);
    f.render(3, { [flag]: true });
    assert.equal(f.tour.running, false);
    idle(f);
    f.render(50, { [flag]: true });
    f.render(51);
    assert.equal(f.controller.selected, "watch");
    assert.equal(f.controller.angle, 0);
    f.render(54);
    assert.equal(f.transition.capture, true);
    assert.equal(f.name, "The watch", "the capture frame still shows the outgoing shot");
    f.render(54.05);
    assert.equal(f.name, "Portrait");
    f.dispose();
  }
  // A hold that lands mid-dissolve shows the incoming shot clear, and the
  // interrupted dissolve is not replayed once released.
  for (const flag of ["held"]) {
    const f = setup();
    f.render(0);
    f.render(5);
    assert.equal(f.transition.capture, true);
    f.render(5.1);
    assert.equal(f.name, "Portrait");
    assert.equal(f.transition.cut, true);
    f.render(5.5);
    close(f.transition.progress, 0.5, 1e-6);
    f.render(5.7, { [flag]: true });
    idle(f);
    f.render(40, { [flag]: true });
    idle(f);
    f.render(41);
    idle(f);
    f.render(41.5);
    idle(f);
    assert.equal(f.name, "Portrait");
    f.render(45.3);
    idle(f);
    f.render(45.5);
    assert.equal(f.transition.capture, true, "the held time is not counted");
    f.dispose();
  }
  const f = setup();
  f.render(0);
  f.render(2);
  f.tour.toggle();
  f.render(10);
  const held = f.camera.position.clone();
  f.render(30);
  assert.deepEqual(f.camera.position.toArray(), held.toArray());
  f.tour.next();
  f.render(31);
  assert.equal(f.name, "Portrait");
  idle(f);
  f.tour.toggle();
  f.render(32);
  f.render(37);
  assert.equal(f.transition.capture, true);
  f.render(37.05);
  assert.equal(f.name, "Lantern study");
  f.dispose();
});

test("setPaused drops an interrupted dissolve, and a pause on the capture frame captures again on resume", () => {
  const f = setup();
  f.render(0);
  assert.equal(f.render(5), 1);
  assert.equal(f.transition.capture, true);
  f.tour.setPaused(true);
  f.tour.setPaused(true);
  assert.equal(f.tour.state.paused, true);
  assert.equal(f.tour.running, false);
  idle(f);
  assert.equal(f.render(5.05), 1, "the paused frame keeps the outgoing shot's final pose");
  f.render(90);
  idle(f);
  assert.equal(f.name, "The watch");
  f.tour.toggle();
  assert.equal(f.tour.state.paused, false, "toggle shares the pause state");
  f.render(91);
  assert.equal(f.transition.capture, true, "the first resumed frame captures again");
  assert.equal(f.name, "The watch", "the paused time is not counted");
  f.render(91.05);
  assert.equal(f.name, "Portrait", "the cut then completes");
  assert.equal(f.transition.cut, true);
  f.render(91.5);
  close(f.transition.progress, 0.5, 1e-6);

  // A pause mid-dissolve shows the incoming shot clear and keeps the rest of
  // the hold; the dissolve does not replay on resume.
  f.tour.setPaused(true);
  idle(f);
  f.render(120);
  f.tour.setPaused(false);
  f.render(121);
  idle(f);
  f.render(121.1);
  idle(f);
  f.render(125.3);
  assert.equal(f.name, "Portrait");
  idle(f);
  f.render(125.55);
  assert.equal(f.transition.capture, true);
  f.render(125.6);
  assert.equal(f.name, "Lantern study");
  f.tour.dispose();
  f.tour.setPaused(true);
  assert.equal(f.tour.state.paused, false, "disposal blocks later pauses");
  assert.equal(f.tour.running, false);
  idle(f);
  f.dispose();
});

test("setInterval switches between fixed cadences and per-shot holds as a hard reset", () => {
  const f = setup(5);
  assert.equal(f.tour.state.dwell, 5);
  f.render(0);
  f.render(5);
  f.render(5.1);
  assert.equal(f.transition.cut, true);
  f.tour.setInterval(TOUR_PER_SHOT);
  assert.equal(f.tour.state.interval, "shot");
  assert.equal(f.tour.state.dwell, 9, "Portrait's own hold");
  idle(f);
  f.render(5.2);
  idle(f);
  f.tour.setInterval(20);
  assert.equal(f.tour.state.dwell, 20);
  f.tour.setInterval(7);
  assert.equal(f.tour.state.interval, 20);
  f.tour.setInterval(5);
  assert.equal(f.tour.state.dwell, 5);
  f.tour.next();
  f.tour.setInterval(TOUR_PER_SHOT);
  assert.equal(f.tour.state.dwell, 6, "Lantern study's own hold");
  f.tour.next();
  assert.equal(f.tour.state.dwell, 6, "Close-up's own hold");
  f.tour.next();
  f.tour.next();
  assert.equal(f.tour.state.name, "The watch");
  assert.equal(f.tour.state.dwell, 6, "The watch's own hold, the tour wrapped");
  f.dispose();
});

test("the upcoming shot is prepared once per shot, after its dissolve and never while paused", () => {
  const calls = [];
  const f = setup(TOUR_PER_SHOT, { prepare: (...view) => calls.push(view) });
  let seen = 0,
    first = null;
  f.render(0);
  const watch = (time) => {
    if (calls.length === seen) return;
    assert.equal(calls.length, seen + 1, "one call per frame at most");
    idle(f);
    first ??= time;
    seen = calls.length;
  };
  f.run(0, 6.1, watch);
  assert.deepEqual(calls, [["tree", 0]]);
  assert.ok(first >= 2 && first <= 2.06, `prepared at ${first}`);
  assert.equal(f.name, "Portrait");
  f.run(6.1, 7.9, watch);
  assert.equal(calls.length, 1, "nothing is prepared during a dissolve");
  f.run(7.9, 8.15, watch);
  assert.deepEqual(calls[1], ["tree", 1], "Lantern study follows Portrait");
  f.tour.prepareNext();
  assert.deepEqual(calls[2], ["tree", 1], "prepareNext re-issues the upcoming shot");
  seen = calls.length;

  // A resize mid-dissolve is re-issued once, after the dissolve.
  f.run(8.15, 15.15, watch);
  assert.equal(f.name, "Lantern study");
  assert.ok(f.transition.progress < 1);
  f.tour.prepareNext();
  assert.equal(calls.length, 3);
  f.run(15.15, 18, watch);
  assert.deepEqual(calls.slice(3), [["tree", 2]], "Close-up follows Lantern study");

  // A paused tour prepares nothing; resuming prepares when due.
  f.run(18, 21.2, watch);
  assert.equal(f.name, "Close-up");
  f.run(21.2, 22, watch);
  f.tour.setPaused(true);
  f.tour.prepareNext();
  f.run(22, 46, watch);
  assert.equal(calls.length, 4);
  f.tour.setPaused(false);
  f.run(46, 48, watch);
  assert.deepEqual(calls.slice(4), [["tree", 3]]);
  f.dispose();

  // Without the tree, The watch is followed by itself, the tour's one available shot.
  const fallback = [];
  const g = setup(TOUR_PER_SHOT, { prepare: (...view) => fallback.push(view) });
  g.controller.setSubject("tree", null);
  g.controller.setStatus({ kind: "tree", status: "fallback" });
  g.render(0);
  g.run(0, 3);
  assert.deepEqual(fallback, [["watch", 0]]);
  g.dispose();
});

test("unavailable subjects are skipped, loading holds, and disposal blocks later changes", () => {
  const f = setup();
  f.controller.setSubject("tree", null);
  f.controller.setStatus({ kind: "tree", status: "fallback" });
  for (const t of [0, 5, 5.05, 10.05, 10.1]) f.render(t);
  assert.equal(f.name, "The watch");
  f.controller.setStatus({ kind: "watch", status: "loading" });
  f.render(16);
  assert.equal(f.tour.running, false);
  f.render(50);
  f.controller.setStatus({ kind: "watch", status: "ready" });
  f.render(51);
  assert.equal(f.name, "The watch", "a loading pause keeps the shot it held");
  f.tour.dispose();
  f.tour.next();
  f.tour.prepareNext();
  f.render(99);
  assert.equal(f.name, "The watch");
  f.dispose();
});

test("a URL's shot outside the tour holds the fallback, then is followed by Lantern study", () => {
  // Every directed shot is a tour shot now; one appended to the watch's list without a hold
  // (a URL's angle) stands in for a shot outside it.
  const probe = { ...DIRECTED_SHOTS.watch[0], name: "Off-tour probe", hold: undefined };
  DIRECTED_SHOTS.watch.push(probe);
  const angle = DIRECTED_SHOTS.watch.length - 1;
  try {
    const f = setup(TOUR_PER_SHOT);
    assert.equal(f.controller.setPreviewShot("watch", angle), true);
    f.render(0);
    assert.equal(f.name, "Off-tour probe");
    assert.equal(f.tour.state.index, null);
    assert.equal(f.tour.state.dwell, TOUR_HOLD_FALLBACK);
    f.render(6.9);
    idle(f);
    f.render(7);
    assert.equal(f.transition.capture, true);
    f.render(7.05);
    assert.equal(f.name, "Lantern study");
    assert.equal(f.controller.angle, 1);
    assert.equal(f.tour.state.index, 1);
    f.dispose();
    // Skipped on, it too is followed by Lantern study.
    const g = setup(TOUR_PER_SHOT);
    assert.equal(g.controller.setPreviewShot("watch", angle), true);
    g.render(0);
    assert.equal(g.name, "Off-tour probe");
    g.tour.next();
    g.render(1);
    assert.equal(g.name, "Lantern study");
    assert.equal(g.tour.state.index, 1);
    idle(g);
    g.dispose();
  } finally {
    DIRECTED_SHOTS.watch.splice(DIRECTED_SHOTS.watch.indexOf(probe), 1);
  }
});

test("the tour rotates to Lantern study while preserving every shot and circular adjacency", () => {
  assert.ok(Object.isFrozen(TOUR_ORDER));
  assert.equal(TOUR_ORDER[0], "Lantern study");
  assert.equal(new Set(TOUR_ORDER).size, TOUR_ORDER.length);
  const subjects = new Map(
    Object.entries(DIRECTED_SHOTS).flatMap(([subject, shots]) =>
      shots.map((shot) => [shot.name, { subject, shot }]),
    ),
  );
  for (const name of TOUR_ORDER) {
    if (coastNames.includes(name)) continue;
    assert.ok(subjects.has(name), `${name} is a directed shot`);
    assert.notEqual(subjects.get(name).shot.tour, false, `${name} is a tour shot`);
  }
  for (const [name, { shot }] of subjects)
    assert.equal(TOUR_ORDER.includes(name), shot.tour !== false, `${name} membership`);
  // Every one of the fault's shots is in the tour, none beside another, none first.
  assert.deepEqual(coastalTourOrder, [
    "Lantern study",
    "The falls",
    "Close-up",
    "Root and lantern",
    "Over the fault",
    "The watch",
    "Portrait",
    "The broken coast",
  ]);
  coastalTourOrder.forEach((name, i) => {
    const next = coastalTourOrder[(i + 1) % coastalTourOrder.length];
    assert.ok(!(coastNames.includes(name) && coastNames.includes(next)), `${name} then ${next}`);
  });
  // The five land anchors retain their subjects and circular adjacency.
  const land = TOUR_ORDER.filter((name) => !coastNames.includes(name));
  assert.deepEqual(
    land.map((name) => subjects.get(name).subject),
    ["tree", "tree", "tree", "watch", "tree"],
  );
  const pairs = land.map((name, i) => [name, land[(i + 1) % land.length]]);
  for (const [a, b] of pairs)
    assert.notDeepEqual([a, b].sort(), ["Lantern study", "Root and lantern"]);
});

const closeTo = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function tourSetup(interval = 5) {
  const camera = new PerspectiveCamera(),
    watch = new Group(),
    tree = new Group();
  const material = new MeshBasicMaterial(),
    geometry = new BoxGeometry(10, 20, 10);
  for (const root of [watch, tree]) {
    const mesh = new Mesh(geometry, material);
    mesh.position.y = 10;
    root.add(mesh);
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
  return { camera, controller, tour, render };
}

// Grading alone, so the final pass draws only for a crossfade.
const GRADING_ONLY = {
  postprocessGrading: true,
  postprocessVignette: false,
  postprocessGrain: false,
};

const rendererMock = () => ({
  autoClear: true,
  autoClearColor: true,
  autoClearDepth: true,
  autoClearStencil: true,
  clear() {},
  getPixelRatio: () => 1,
  getRenderTarget: () => null,
  getSize(target) {
    target.width = 800;
    target.height = 600;
    return target;
  },
  render() {},
  setRenderTarget() {},
});

test("tour shots open without black and dissolve the kept outgoing frame into each cut", () => {
  const f = tourSetup(5);
  const pipeline = createPostprocessPipeline(
    rendererMock(),
    { isScene: true },
    f.camera,
    GRADING_ONLY,
    {
      matchMedia: () => ({ matches: false }),
    },
  );
  const pass = pipeline.passes.vignetteGrain;
  // Mirrors index.js: the tour, then the pipeline, then the camera and the draw.
  const frame = (time, flags = {}) => {
    const phase = f.tour.update({ elapsedSeconds: time, ...flags });
    pipeline.setTransition(f.tour.transition);
    f.controller.apply({
      width: 1440,
      height: 900,
      elapsedSeconds: time,
      tourPhase: phase,
      ...flags,
    });
    pipeline.composer.render(0);
  };
  frame(0);
  assert.deepEqual({ ...f.tour.transition }, { ...TOUR_IDLE }, "the opening shot shows at once");
  assert.equal(pass.enabled, false);
  assert.equal(pass.uniforms.uProgress.value, 1);
  assert.equal(pass.uniforms.uLayered.value, 0, "outside film the dissolve is not staggered");
  frame(4.95);
  assert.equal(pass.enabled, false);

  frame(5);
  assert.equal(f.tour.transition.capture, true);
  assert.equal(f.controller.shot.name, "The watch", "the capture keeps the outgoing shot");
  assert.equal(pass.enabled, true, "grading alone adds the final pass for the crossfade");
  assert.equal(pass.uniforms.uProgress.value, 1);
  assert.ok(pass.uniforms.tPrev.value, "grading's output is kept");
  // The kept frame pushes in about the shot's aim (its anchor in the safe area), in UV from
  // the bottom.
  const [across, down] = shotAnchor(f.controller.shot);
  closeTo(pass.uniforms.uPrevOrigin.value.x, (450 + 940 * across) / 1440, 1e-6);
  closeTo(pass.uniforms.uPrevOrigin.value.y, 1 - (32 + 720 * down) / 900, 1e-6);
  pipeline.setQualityProfile(GRADING_ONLY);
  assert.equal(pass.enabled, true, "a quality step keeps the crossfade");

  frame(5.05);
  const { cut, progress, zoom } = f.tour.transition;
  assert.equal(f.controller.shot.name, "Portrait");
  assert.equal(cut, true);
  closeTo(progress, 0.05, 1e-6);
  // Linear here; the final pass eases it, per depth layer in film.
  closeTo(pass.uniforms.uProgress.value, progress, 1e-9);
  closeTo(pass.uniforms.uPrevScale.value, 1 / (1 + zoom * progress), 1e-9);
  assert.equal(pass.uniforms.uLayered.value, 0);
  frame(5.5);
  closeTo(pass.uniforms.uProgress.value, 0.5, 1e-6);
  frame(6.1);
  assert.deepEqual({ ...f.tour.transition }, { ...TOUR_IDLE });
  assert.equal(pass.uniforms.uProgress.value, 1);
  assert.equal(pass.enabled, false, "grading alone drops the final pass after the dissolve");

  // A pause mid-dissolve settles on the incoming shot; resuming does not replay it.
  frame(10);
  assert.equal(f.tour.transition.capture, true);
  frame(10.3);
  assert.equal(f.controller.shot.name, "Lantern study");
  assert.ok(pass.uniforms.uProgress.value < 1);
  f.tour.toggle();
  frame(10.4);
  assert.equal(pass.uniforms.uProgress.value, 1);
  assert.equal(pass.enabled, false);
  f.tour.toggle();
  frame(10.5);
  assert.equal(pass.uniforms.uProgress.value, 1);
  frame(10.6, { reducedMotion: true });
  assert.deepEqual({ ...f.tour.transition }, { ...TOUR_IDLE });
  assert.equal("uFade" in pass.uniforms, false, "no dip to black remains");
  f.tour.dispose();
  assert.deepEqual({ ...f.tour.transition }, { ...TOUR_IDLE });
  pipeline.dispose();
  f.controller.dispose();
});

test("the fault's shots join the tour when the sea lands, frame themselves from the estate's frame, and leave with it", () => {
  const f = setup(TOUR_PER_SHOT),
    estate = new Group();
  estate.position.y = -2;
  estate.updateMatrixWorld(true);
  const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate));
  try {
    f.render(0);
    const names = () => {
      const seen = [];
      for (let k = 0, n = f.tour.state.total; k < n; k++) {
        seen.push(f.tour.state.name);
        f.tour.next();
        f.render(0);
      }
      return seen;
    };
    assert.deepEqual(names(), tourNames);
    DIRECTED_SHOTS.tree.push(...coast);
    assert.equal(f.tour.state.total, coastalTourOrder.length);
    const start = coastalTourOrder.indexOf("The watch");
    assert.deepEqual(names(), [
      ...coastalTourOrder.slice(start),
      ...coastalTourOrder.slice(0, start),
    ]);
    // A coast shot looks at its aim from its reach and rise, its shadow on the land.
    for (const shot of coast) {
      assert.ok(f.controller.setPreviewShot("tree", DIRECTED_SHOTS.tree.indexOf(shot)));
      f.render(0, { reducedMotion: true });
      const { camera, controller } = f,
        yaw = (shot.azimuth * Math.PI) / 180,
        scale = shot.move.dolly ? (shot.move.dolly[0] + shot.move.dolly[1]) / 2 : 1;
      assert.equal(controller.shot.name, shot.name);
      close(controller.target.x, shot.aim[0]);
      close(controller.target.y, shot.aim[1] - 2);
      close(controller.target.z, shot.aim[2]);
      close(camera.position.x - shot.aim[0], Math.cos(yaw) * shot.reach * scale, 0.05 * shot.reach);
      close(camera.position.z - shot.aim[2], Math.sin(yaw) * shot.reach * scale, 0.05 * shot.reach);
      assert.ok(camera.position.y >= shot.rise - 2 - 1e-9);
      assert.deepEqual(controller.frame.shadow.toArray(), [
        shot.shadow[0],
        1.25 - 2,
        shot.shadow[1],
      ]);
      // Every camera stays well inside the sky's shell (radius 130 about the watch).
      assert.ok(Math.hypot(camera.position.x, camera.position.z) < 122, shot.name);
    }
  } finally {
    for (const shot of coast) DIRECTED_SHOTS.tree.splice(DIRECTED_SHOTS.tree.indexOf(shot), 1);
  }
  assert.equal(f.tour.state.total, tourNames.length, "they leave with the sea");
  f.dispose();
});

test("a cut the next shot cannot take yet waits on the outgoing shot's last frame, counted, then cuts", () => {
  const f = setup(TOUR_PER_SHOT);
  try {
    f.render(0, { cutReady: false });
    let cutEarly = false;
    for (let k = 1; k <= 14 * 20; k++) {
      const phase = f.render(k / 20, { cutReady: false });
      if (f.transition.capture || f.transition.cut) cutEarly = true;
      if (k / 20 > 6.1) {
        assert.equal(phase, 1, "its last frame");
        assert.equal(f.tour.waiting, true);
      }
    }
    assert.equal(cutEarly, false, "no capture or cut while the next shot cannot show");
    assert.equal(f.name, "The watch");
    close(f.tour.waited, 8, 0.06);
    f.render(14.05);
    assert.equal(f.transition.capture, true, "ready: the capture frame comes at once");
    f.render(14.1);
    assert.equal(f.transition.cut, true);
    assert.equal(f.name, "Portrait");
    assert.equal(f.tour.waiting, false);
    assert.equal(f.tour.waited, 0, "the next shot starts its own count");
  } finally {
    f.dispose();
  }
});

// Runs the tour a frame at a time from `from`, the coast joining at `at` s, and gives each shot's
// name as it is cut to.
const cutsOf = (f, { from = 0, to, joins = {} }) => {
  const names = [];
  f.run(from, to, (time) => {
    joins[time]?.();
    if (f.transition.cut) names.push(f.name);
  });
  return names;
};
const withCoast = (job) => {
  const f = setup(TOUR_PER_SHOT),
    estate = new Group();
  estate.updateMatrixWorld(true);
  const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate)),
    tree = DIRECTED_SHOTS.tree,
    leave = () => {
      for (const shot of coast) if (tree.includes(shot)) tree.splice(tree.indexOf(shot), 1);
    };
  try {
    f.render(0);
    job(f, () => tree.push(...coast), leave);
  } finally {
    leave();
    f.dispose();
  }
};
// The watch 6 s, Portrait 9, Lantern study 6, Close-up 6, Root and lantern 6.
const LOOP = [
  "Portrait",
  "The broken coast",
  "Lantern study",
  "The falls",
  "Close-up",
  "Root and lantern",
  "Over the fault",
  "The watch",
];

test("a coast that joins after its place has gone by takes the next cut, once, and the tour goes on from where it was", () => {
  // On a slow page it joins 1 to 2 s into Lantern study.
  withCoast((f, join) => {
    const names = cutsOf(f, { to: 125, joins: { 17: join } });
    assert.deepEqual(names.slice(0, 16), [
      "Portrait",
      "Lantern study",
      "The broken coast",
      ...LOOP.slice(3),
      ...LOOP,
    ]);
  });
  // Later still, each shot it missed comes in the tour's order, and none is left out.
  withCoast((f, join) => {
    const names = cutsOf(f, { to: 125, joins: { 23: join } });
    assert.deepEqual(names.slice(0, 16), [
      "Portrait",
      "Lantern study",
      "Close-up",
      "The broken coast",
      "The falls",
      "Root and lantern",
      "Over the fault",
      "The watch",
      ...LOOP,
    ]);
  });
  // In a later loop too; and what is still to come in this loop waits for its place.
  withCoast((f, join) => {
    const names = cutsOf(f, { to: 125, joins: { 52: join } });
    assert.deepEqual(names.slice(5, 9), [
      "Portrait",
      "Lantern study",
      "The broken coast",
      "The falls",
    ]);
  });
});

test("a coast that joins in time keeps the tour's order, whichever shot is on screen", () => {
  for (const at of [0.5, 5, 8, 14.9])
    withCoast((f, join) =>
      assert.deepEqual(cutsOf(f, { to: 58, joins: { [at]: join } }), LOOP, `joined at ${at} s`),
    );
});

test("a coast that leaves and comes back is not shown again out of its turn", () => {
  withCoast((f, join, leave) => {
    const names = cutsOf(f, { to: 80, joins: { 17: join, 39: leave, 43: join } });
    assert.deepEqual(names, [
      "Portrait",
      "Lantern study",
      "The broken coast",
      "The falls",
      "Close-up",
      "Root and lantern",
      "Over the fault",
      "The watch",
      "Portrait",
      "The broken coast",
      "Lantern study",
    ]);
  });
});

test("a late coast that leaves before it was shown is owed nothing until it is back, and never comes twice in a row", () => {
  // It joins and leaves in Lantern study; the page looks at the tour's next shot meanwhile.
  const leaving = (f, join, leave, back) => ({
    17: () => {
      join();
      assert.equal(f.tour.nextShot.name, "The broken coast");
    },
    19: () => {
      leave();
      assert.equal(f.tour.nextShot.name, "Close-up");
    },
    [back]: join,
  });
  const names = ["Portrait", "Lantern study", "Close-up", "Root and lantern", "The watch"];
  // Back while Portrait is on screen, its own place next.
  withCoast((f, join, leave) =>
    assert.deepEqual(cutsOf(f, { to: 72, joins: leaving(f, join, leave, 43) }), [
      ...names,
      "Portrait",
      "The broken coast",
      "Lantern study",
      "The falls",
      "Close-up",
    ]),
  );
  // Back after its place has gone by again: the next cut is its own.
  withCoast((f, join, leave) =>
    assert.deepEqual(cutsOf(f, { to: 68, joins: leaving(f, join, leave, 50) }), [
      ...names,
      "Portrait",
      "Lantern study",
      "The broken coast",
      "The falls",
    ]),
  );
});

test("a shot chosen while the late coast is on screen leads on to its own neighbour", () => {
  withCoast((f, join) => {
    const names = cutsOf(f, {
      to: 40,
      joins: {
        17: join,
        23: () => {
          assert.equal(f.name, "The broken coast");
          f.controller.setPreviewShot(
            "tree",
            DIRECTED_SHOTS.tree.findIndex((shot) => shot.name === "Close-up"),
          );
        },
      },
    });
    assert.deepEqual(names.slice(0, 4), [
      "Portrait",
      "Lantern study",
      "The broken coast",
      "Root and lantern",
    ]);
  });
});

test("a shot that was never on screen counts neither as shown nor as the tour's first", () => {
  // The address's first choice cannot show yet; the tour opens on The watch.
  withCoast((f, join) => {
    const choose = (name) =>
        f.controller.setPreviewShot(
          name === "The watch" ? "watch" : "tree",
          name === "The watch" ? 0 : DIRECTED_SHOTS.tree.findIndex((shot) => shot.name === name),
        ),
      tour = createCameraTour({ camera: f.controller, interval: TOUR_PER_SHOT });
    try {
      choose("Lantern study");
      tour.update({ elapsedSeconds: 0, ready: false });
      choose("Portrait");
      tour.update({ elapsedSeconds: 1 });
      assert.equal(tour.nextShot.name, "Lantern study");
      join();
      assert.equal(tour.nextShot.name, "The broken coast");
      choose("Close-up");
      assert.equal(tour.nextShot.name, "Root and lantern");
    } finally {
      tour.dispose();
    }
  });
});

test("a late coast is fitted before its cut, and the shot after it is the tour's own", () => {
  const f = setup(TOUR_PER_SHOT),
    calls = [],
    tour = createCameraTour({
      camera: f.controller,
      interval: TOUR_PER_SHOT,
      prepare: (subject, angle) => calls.push(DIRECTED_SHOTS[subject][angle].name),
    }),
    estate = new Group();
  estate.updateMatrixWorld(true);
  const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate));
  try {
    for (let k = 0; k <= 34 * 20; k++) {
      // After Close-up was fitted for the cut that follows Lantern study.
      if (k === 18 * 20) {
        assert.deepEqual(calls, ["Portrait", "Lantern study", "Close-up"]);
        assert.equal(tour.nextShot.name, "Close-up");
        DIRECTED_SHOTS.tree.push(...coast);
        tour.prepareNext();
        assert.equal(tour.nextShot.name, "The broken coast");
      }
      tour.update({ elapsedSeconds: k / 20 });
    }
    assert.deepEqual(calls.slice(3), ["The broken coast", "The falls", "Close-up"]);
  } finally {
    for (const shot of coast) DIRECTED_SHOTS.tree.splice(DIRECTED_SHOTS.tree.indexOf(shot), 1);
    tour.dispose();
    f.dispose();
  }
});

// A page whose time runs only as the test says: its timers, once a second at most while it is hidden,
// its frames, none then, and its network. No idle moments are told, as on WebKit.
function clockPage() {
  const saved = {},
    jobs = new Map(),
    turn = () => new Promise((resolve) => setImmediate(resolve));
  let now = 0,
    ids = 0,
    frames = [];
  const page = {
    hidden: false,
    get now() {
      return now;
    },
    async advance(ms) {
      now += ms;
      if (!page.hidden) for (const run of frames.splice(0)) run(now);
      for (const [id, { at, run }] of [...jobs])
        if (at <= now && (!page.hidden || now % 1000 === 0)) {
          jobs.delete(id);
          run();
        }
      for (let i = 0; i < 12; i++) await turn();
    },
    after: (ms, signal) =>
      new Promise((resolve, reject) => {
        jobs.set(++ids, { at: now + ms, run: resolve });
        signal?.addEventListener("abort", () => reject(new Error("stopped")));
      }),
    restore() {
      for (const [key, value] of Object.entries(saved))
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      performance.now = clock;
    },
  };
  const clock = performance.now;
  performance.now = () => now;
  for (const [key, value] of Object.entries({
    setTimeout: (run, ms = 0) => (jobs.set(++ids, { at: now + ms, run }), ids),
    clearTimeout: (id) => jobs.delete(id),
    requestAnimationFrame: (run) => frames.push(run),
    requestIdleCallback: undefined,
    BabelSite: { scene: {} },
  })) {
    saved[key] = globalThis[key];
    globalThis[key] = value;
  }
  return page;
}

test("once the coast's pictures are in, a loop shows all eight views: in strips, over a slow network and through a hidden tab", async () => {
  const beach = readFileSync(new URL("../images/materials/coast-water-beach.bin", import.meta.url));
  const visit = async ({ strips = false, reply = 0.1, hidden = [0, 0], to }) => {
    const page = clockPage(),
      f = setup(TOUR_PER_SHOT),
      estate = new Group(),
      tree = DIRECTED_SHOTS.tree,
      sent = [],
      known = new Map(),
      names = [];
    estate.updateMatrixWorld(true);
    const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate)),
      of = (thing) => known.get(thing) ?? known.set(thing, {}).get(thing),
      gl = new Proxy(
        {
          isContextLost: () => false,
          texSubImage2D: (...args) => sent.push(["strip", args[6].height, page.hidden]),
        },
        { get: (own, key) => own[key] ?? (/^[A-Z_0-9]+$/.test(key) ? key : () => {}) },
      ),
      renderer = {
        getContext: () => gl,
        properties: { get: of },
        state: { bindTexture() {}, unbindTexture() {} },
        initTexture(texture) {
          if (!texture.isFramebufferTexture) sent.push(["whole"]);
          of(texture).__version = texture.version;
        },
      },
      bitmap = (height) => ({ width: 1024, height, close() {} });
    class Worker {
      postMessage({ id }) {
        queueMicrotask(() =>
          this.onmessage({
            data: {
              id,
              bitmap: bitmap(2400),
              strips: strips ? [600, 600, 600, 600].map(bitmap) : [],
            },
          }),
        );
      }
      terminate() {}
    }
    const pictures = createPictureDecoder({
        page: { ...globalThis, Worker, navigator: { vendor: "Apple Computer, Inc." } },
        scene: globalThis.BabelSite.scene,
        url: "/w.js",
      }),
      fetcher = async (url, { signal }) => {
        await page.after(1000 * reply, signal);
        return url.endsWith(".bin")
          ? new Response(beach)
          : new Response(new Uint8Array(64), { headers: { "content-type": "image/webp" } });
      },
      plane = () => ({ texture: { dispose() {} }, dispose() {} }),
      press = {
        linked: Promise.resolve(),
        tile: (name, images) =>
          Object.assign(new Texture(images[name === "riverRun" ? "river" : name]), {
            format: RedFormat,
            flipY: false,
          }),
        lay: plane,
        dispose() {},
      };
    let waters = 0;
    const water = createCoastWater({
        renderer,
        apply() {},
        load: (tier, { signal }) => {
          waters++;
          return loadCoastWater(tier, {
            signal,
            fetcher,
            renderer,
            raise: (done) => void done({ size: 1, data: new Uint8Array(4) }),
            lay: (_renderer, images, _press, stop) => layPlanes(renderer, images, press, stop),
          });
        },
      }),
      stone = createCoastRock({
        renderer,
        apply() {},
        load: async (_tier, { signal }) => {
          await page.after(2000 * reply, signal);
          const image = await globalThis.BabelSite.scene.decodePicture("stone"),
            map = Object.assign(new Texture(image), { flipY: false });
          return { geometry: plane(), maps: { map } };
        },
      }),
      parts = [water, stone];
    let joined = null,
      seconds = 0;
    try {
      pictures.start();
      parts.forEach((part) => part.setActive(true));
      f.render(0);
      while (seconds < to) {
        page.hidden = page.now >= 1000 * hidden[0] && page.now < 1000 * hidden[1];
        await page.advance(50);
        if (page.hidden) continue;
        seconds += 0.05;
        f.render(seconds);
        // As a draw of the ground has it (terrain-build.js beforeRender(), landShots()).
        const cut = f.transition.cut;
        for (const part of parts) part.take({ revealed: true, running: true, cut });
        if (cut) names.push(f.name);
        if (joined === null && parts.every((part) => part.ready)) {
          joined = names.length;
          tree.push(...coast);
          f.tour.prepareNext();
        }
      }
      return { names, joined, sent, waters };
    } finally {
      for (const shot of coast) if (tree.includes(shot)) tree.splice(tree.indexOf(shot), 1);
      parts.forEach((part) => part.dispose());
      pictures.dispose();
      f.dispose();
      page.restore();
    }
  };
  const stripsOf = ({ sent }) => sent.filter(([kind]) => kind === "strip");
  for (const strips of [false, true]) {
    // Quick: here before the first cut, so the first loop is whole.
    const quick = await visit({ strips, to: 56 });
    assert.equal(quick.joined, 0);
    assert.deepEqual(quick.names, LOOP);
    assert.equal(stripsOf(quick).length > 0, strips);
    // Slow: each part 8 s on its way, so it joins late: every view comes from the one on screen then to the loop's end.
    const slow = await visit({ strips, reply: 8, to: 100 });
    assert.ok(slow.joined > 0);
    assert.deepEqual(new Set(slow.names.slice(slow.joined - 1, slow.joined + 8)), new Set(LOOP));
    // Another tab in front as its pictures come, for a moment and past the load's own time limit.
    for (const until of [4, 60]) {
      const away = await visit({ strips, reply: 1, hidden: [1.2, until], to: 90 });
      assert.deepEqual(new Set(away.names.slice(away.joined, away.joined + 8)), new Set(LOOP));
      assert.ok(away.waters <= 2);
      assert.ok(away.joined <= 1, `joined after ${away.joined} cuts`);
    }
  }
});
