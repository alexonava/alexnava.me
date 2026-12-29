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
import { COAST_SHOTS, coastShot, FALLS_SHOT } from "../src/scene/ocean.js";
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

// The tour's four views on a bare page: the lookout as a box, the coast's three joined at once unless
// `coast` is false. `join` and `leave` bring them and take them, as terrain-build.js landShots() does.
const [BROKEN, FAULT] = COAST_SHOTS,
  TOURED = [BROKEN, FALLS_SHOT, FAULT];
function setup(interval = 5, { prepare, coast = true } = {}) {
  const camera = new PerspectiveCamera(),
    watch = new Group(),
    estate = new Group(),
    material = new MeshBasicMaterial(),
    geometry = new BoxGeometry(10, 20, 10),
    box = new Mesh(geometry, material);
  box.position.y = 10;
  watch.add(box);
  estate.updateMatrixWorld(true);
  const shots = TOURED.map((shot) => coastShot(shot, estate)),
    leave = () => void DIRECTED_SHOTS.coast.splice(0),
    join = () => void DIRECTED_SHOTS.coast.splice(0, Infinity, ...shots);
  if (coast) join();
  else leave();
  const controller = createCinematicCamera({
    camera,
    selected: "watch",
    angle: 0,
    getSafeArea: () => ({ left: 450, top: 32, width: 940, height: 720 }),
  });
  for (const [kind, root] of [
    ["watch", watch],
    ["coast", estate],
  ]) {
    controller.setSubject(kind, root);
    controller.setStatus({ kind, status: "ready" });
  }
  const tour = createCameraTour({ camera: controller, interval, prepare });
  return {
    camera,
    controller,
    tour,
    join,
    leave,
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
      leave();
      controller.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

const idle = (f) => assert.deepEqual(f.transition, { ...TOUR_IDLE });

const HOLDS = [DIRECTED_SHOTS.watch[0], ...TOURED].map((shot) => shot.hold);

test("tour defaults to per-shot holds even when a link chooses its opening composition", () => {
  assert.equal(TOUR_PER_SHOT, "shot");
  assert.equal(DEFAULT_TOUR_INTERVAL, TOUR_PER_SHOT);
  for (const query of ["", "?quality=high", "?view=watch", "?angle=1", "?view=coast&angle=2"])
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
  assert.equal(tour.state.dwell, HOLDS[0]);
  assert.equal(createCameraTour({ camera: f.controller, interval: 7 }).state.interval, "shot");
  assert.ok(Object.isFrozen(TOUR_IDLE) && Object.isFrozen(TOUR_TRANSITION));
  assert.equal(tour.transition, tour.transition, "one reused transition object");
  f.dispose();
});

test("opening preparation holds the native dwell and reset grants a full visible hold", () => {
  const f = setup(TOUR_PER_SHOT);
  f.controller.setPreviewShot("coast", 1);
  assert.equal(f.tour.nextShot.name, "Over the fault");
  assert.equal(f.tour.nextShot.subject, "coast");
  assert.equal(f.tour.nextShot.angle, 2);
  assert.equal(f.tour.nextShot.shot, DIRECTED_SHOTS.coast[2]);
  assert.equal(f.render(0, { ready: false }), 0);
  assert.equal(f.render(90, { ready: false }), 0);
  assert.equal(f.tour.running, false);
  f.tour.reset();
  assert.equal(f.render(100), 0, "hidden preparation time is not a camera phase");
  assert.equal(f.tour.running, true);
  const hold = HOLDS[2];
  close(f.render(100 + hold / 2), 0.5);
  assert.equal(f.render(100 + hold), 1);
  assert.equal(f.transition.capture, true);
  f.tour.reset();
  assert.equal(f.render(200), 0);
  idle(f);
  assert.equal(f.name, "The falls", "reset does not select another shot");
  f.tour.dispose();
  assert.equal(f.tour.nextShot, null);
  f.dispose();
});

test("the tour is the four views in the owner's order, and every directed shot is one of them", () => {
  assert.ok(Object.isFrozen(TOUR_ORDER));
  assert.deepEqual(TOUR_ORDER, ["The watch", "The broken coast", "The falls", "Over the fault"]);
  assert.deepEqual(
    [...DIRECTED_SHOTS.watch, ...TOURED].map((shot) => shot.name),
    TOUR_ORDER,
  );
  assert.deepEqual(Object.keys(DIRECTED_SHOTS), ["watch", "coast"]);
  assert.deepEqual(DIRECTED_SHOTS.coast, [], "the coast's three join when they can be drawn");
});

test("the four views wrap, and their framing is fitted once", () => {
  for (const interval of [3, 5]) {
    const f = setup(interval);
    f.render(0);
    idle(f);
    const firstFit = f.controller.frame,
      names = [f.name];
    assert.equal(f.tour.state.total, 4);
    assert.equal(f.tour.state.index, 1);
    let captured = null;
    f.run(0, interval * 5 + 0.5, () => {
      const { capture, cut } = f.transition;
      if (cut) {
        assert.ok(captured, "a capture frame precedes every cut");
        assert.notEqual(f.name, captured, "the cut changes the shot");
        names.push(f.name);
        assert.equal(f.tour.state.index, ((names.length - 1) % 4) + 1);
        if (names.length === 5) assert.equal(f.controller.frame, firstFit);
      }
      captured = capture ? f.name : null;
    });
    assert.deepEqual(names, [...TOUR_ORDER, ...TOUR_ORDER.slice(0, 2)]);
    f.dispose();
  }
});

test("each view holds for its own time, capture to capture, with no wildcard", () => {
  assert.equal(TOUR_HOLD_FALLBACK, 7);
  assert.equal(TOUR_TRANSITION.dissolve, 1);
  const f = setup(TOUR_PER_SHOT);
  const random = Math.random;
  Math.random = () => {
    throw new Error("the tour must not use RNG");
  };
  try {
    f.render(0);
    const captures = [],
      dwells = [],
      loop = HOLDS.reduce((sum, hold) => sum + hold, 0);
    f.run(0, loop * 2 + 1, (time) => {
      if (f.transition.capture) captures.push([time, f.name]);
      if (f.transition.cut) dwells.push(f.tour.state.dwell);
    });
    assert.equal(captures.length, 8);
    let previous = 0;
    captures.forEach(([time, name], i) => {
      const hold = HOLDS[i % 4];
      assert.equal(name, TOUR_ORDER[i % 4]);
      assert.ok(Math.abs(time - previous - hold) <= 0.06, `${name} held ${time - previous}s`);
      previous = time;
    });
    assert.deepEqual(dwells.slice(0, 4), [...HOLDS.slice(1), HOLDS[0]]);
  } finally {
    Math.random = random;
    f.dispose();
  }
});

test("a capture frame keeps the outgoing shot, then the cut dissolves in from the capture time", () => {
  const f = setup(TOUR_PER_SHOT),
    [watch, coast] = HOLDS;
  f.render(0);
  idle(f);
  assert.equal(f.tour.running, true);
  close(f.render(watch - 0.1), (watch - 0.1) / watch);
  idle(f);
  assert.equal(f.render(watch), 1, "the outgoing shot sits at its final pose");
  assert.equal(f.name, "The watch");
  const { zoom, ...capture } = f.transition;
  assert.deepEqual(capture, { capture: true, cut: false, progress: 1 });
  // The watch keeps its subject's size at the cut, so the kept frame takes only the minimum push.
  close(zoom, TOUR_TRANSITION.minZoom);
  close(f.render(watch + 0.016), 0.016 / coast, 1e-6);
  assert.equal(f.name, "The broken coast");
  const cut = f.transition;
  assert.equal(cut.cut, true);
  assert.equal(cut.capture, false);
  close(cut.progress, 0.016, 1e-6);
  close(cut.zoom, TOUR_TRANSITION.minZoom);
  f.render(watch + 0.5);
  close(f.transition.progress, 0.5, 1e-6);
  assert.equal(f.transition.cut, false);
  f.render(watch + 0.95);
  assert.ok(f.transition.progress > 0.9 && f.transition.progress < 1);
  f.render(watch + 1.05);
  idle(f);
  f.render(watch + coast - 0.01);
  idle(f);
  f.render(watch + coast + 0.01);
  assert.equal(f.transition.capture, true, "it holds its own time from its capture");
  assert.equal(f.name, "The broken coast");
  f.dispose();

  // tour=3 dissolves over 30% of its hold.
  const quick = setup(3);
  quick.render(0);
  quick.render(3);
  assert.equal(quick.transition.capture, true);
  close(quick.transition.zoom, TOUR_TRANSITION.minZoom);
  quick.render(3.45);
  assert.equal(quick.name, "The broken coast");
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
    assert.equal(f.name, "The broken coast");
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
    assert.equal(f.name, "The broken coast");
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
    assert.equal(f.name, "The broken coast");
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
  assert.equal(f.name, "The broken coast");
  idle(f);
  f.tour.toggle();
  f.render(32);
  f.render(37);
  assert.equal(f.transition.capture, true);
  f.render(37.05);
  assert.equal(f.name, "The falls");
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
  assert.equal(f.name, "The broken coast", "the cut then completes");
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
  assert.equal(f.name, "The broken coast");
  idle(f);
  f.render(125.55);
  assert.equal(f.transition.capture, true);
  f.render(125.6);
  assert.equal(f.name, "The falls");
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
  assert.equal(f.tour.state.dwell, HOLDS[1], "The broken coast's own hold");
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
  assert.equal(f.tour.state.dwell, HOLDS[2], "The falls' own hold");
  f.tour.next();
  assert.equal(f.tour.state.dwell, HOLDS[3], "Over the fault's own hold");
  f.tour.next();
  assert.equal(f.tour.state.name, "The watch");
  assert.equal(f.tour.state.dwell, HOLDS[0], "The watch's own hold, the tour wrapped");
  f.dispose();
});

test("the upcoming shot is prepared once per shot, after its dissolve and never while paused", () => {
  const calls = [];
  const f = setup(TOUR_PER_SHOT, { prepare: (...view) => calls.push(view) }),
    [watch, coast, falls] = HOLDS;
  let seen = 0,
    first = null;
  f.render(0);
  const look = (time) => {
    if (calls.length === seen) return;
    assert.equal(calls.length, seen + 1, "one call per frame at most");
    idle(f);
    first ??= time;
    seen = calls.length;
  };
  f.run(0, watch + 0.1, look);
  assert.deepEqual(calls, [["coast", 0]]);
  assert.ok(first >= 2 && first <= 2.06, `prepared at ${first}`);
  assert.equal(f.name, "The broken coast");
  f.run(watch + 0.1, watch + 1.9, look);
  assert.equal(calls.length, 1, "nothing is prepared during a dissolve");
  f.run(watch + 1.9, watch + 2.15, look);
  assert.deepEqual(calls[1], ["coast", 1], "The falls follow");
  f.tour.prepareNext();
  assert.deepEqual(calls[2], ["coast", 1], "prepareNext re-issues the upcoming shot");
  seen = calls.length;

  // A resize mid-dissolve is re-issued once, after the dissolve.
  const second = watch + coast;
  f.run(watch + 2.15, second + 0.15, look);
  assert.equal(f.name, "The falls");
  assert.ok(f.transition.progress < 1);
  f.tour.prepareNext();
  assert.equal(calls.length, 3);
  f.run(second + 0.15, second + 3, look);
  assert.deepEqual(calls.slice(3), [["coast", 2]], "Over the fault follows");

  // A paused tour prepares nothing; resuming prepares when due.
  const third = second + falls;
  f.run(second + 3, third + 0.2, look);
  assert.equal(f.name, "Over the fault");
  f.run(third + 0.2, third + 1, look);
  f.tour.setPaused(true);
  f.tour.prepareNext();
  f.run(third + 1, third + 25, look);
  assert.equal(calls.length, 4);
  f.tour.setPaused(false);
  f.run(third + 25, third + 27, look);
  assert.deepEqual(calls.slice(4), [["watch", 0]]);
  f.dispose();

  // Before the coast has joined there is no next shot to prepare.
  const none = [],
    g = setup(TOUR_PER_SHOT, { coast: false, prepare: (...view) => none.push(view) });
  g.render(0);
  g.run(0, 12);
  assert.deepEqual(none, []);
  g.dispose();
});

test("unavailable subjects are skipped, loading holds, and disposal blocks later changes", () => {
  const f = setup();
  f.controller.setSubject("coast", null);
  f.controller.setStatus({ kind: "coast", status: "fallback" });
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

test("a URL's shot outside the tour holds the fallback, then is followed by the tour's first", () => {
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
    assert.equal(f.name, "The watch");
    assert.equal(f.controller.angle, 0);
    assert.equal(f.tour.state.index, 1);
    f.dispose();
    // Skipped on, it too is followed by the tour's first.
    const g = setup(TOUR_PER_SHOT);
    assert.equal(g.controller.setPreviewShot("watch", angle), true);
    g.render(0);
    assert.equal(g.name, "Off-tour probe");
    g.tour.next();
    g.render(1);
    assert.equal(g.name, "The watch");
    assert.equal(g.tour.state.index, 1);
    idle(g);
    g.dispose();
  } finally {
    DIRECTED_SHOTS.watch.splice(DIRECTED_SHOTS.watch.indexOf(probe), 1);
  }
});

const closeTo = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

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
  const f = setup(5);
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
  assert.equal(f.controller.shot.name, "The broken coast");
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
  assert.equal(f.controller.shot.name, "The falls");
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
  f.dispose();
});

test("the coast's shots frame themselves from the estate's frame, wherever it stands", () => {
  const f = setup(TOUR_PER_SHOT),
    estate = new Group();
  estate.position.y = -2;
  estate.updateMatrixWorld(true);
  const coast = COAST_SHOTS.map((shot) => coastShot(shot, estate));
  DIRECTED_SHOTS.coast.splice(0, Infinity, ...coast);
  coast.forEach((shot, angle) => {
    assert.ok(f.controller.setPreviewShot("coast", angle));
    f.render(0, { reducedMotion: true });
    const { camera, controller } = f,
      yaw = (shot.azimuth * Math.PI) / 180,
      dolly = shot.move?.dolly,
      scale = dolly ? (dolly[0] + dolly[1]) / 2 : 1;
    assert.equal(controller.shot.name, shot.name);
    close(controller.target.x, shot.aim[0]);
    close(controller.target.y, shot.aim[1] - 2);
    close(controller.target.z, shot.aim[2]);
    close(camera.position.x - shot.aim[0], Math.cos(yaw) * shot.reach * scale, 0.05 * shot.reach);
    close(camera.position.z - shot.aim[2], Math.sin(yaw) * shot.reach * scale, 0.05 * shot.reach);
    assert.ok(camera.position.y >= shot.rise - 2 - 1e-9);
    assert.deepEqual(controller.frame.shadow.toArray(), [shot.shadow[0], 1.25 - 2, shot.shadow[1]]);
    // Every camera stays well inside the sky's shell (radius 130 about the watch).
    assert.ok(Math.hypot(camera.position.x, camera.position.z) < 122, shot.name);
  });
  f.dispose();
});

// Runs the tour a frame at a time, `joins` at their seconds, and gives each shot's name as it is cut to.
const cutsOf = (f, { from = 0, to, joins = {} }) => {
  const names = [];
  f.run(from, to, (time) => {
    joins[time]?.();
    if (f.transition.cut) names.push(f.name);
  });
  return names;
};
const LOOP = [...TOUR_ORDER.slice(1), TOUR_ORDER[0]],
  LOOP_SECONDS = HOLDS.reduce((sum, hold) => sum + hold, 0);

test("The watch holds on, moving, until the coast has joined, and cuts to The broken coast at once", () => {
  for (const at of [0.5, HOLDS[0] - 1, HOLDS[0] + 3, HOLDS[0] + 40]) {
    const f = setup(TOUR_PER_SHOT, { coast: false }),
      waits = at > HOLDS[0];
    f.render(0);
    f.run(0, at, (time) => {
      assert.equal(f.name, "The watch");
      idle(f);
      assert.equal(f.tour.waiting, time >= HOLDS[0] - 1e-9, `${time} s`);
    });
    assert.equal(f.tour.nextShot, null);
    f.join();
    f.tour.prepareNext();
    assert.equal(f.tour.nextShot.name, "The broken coast");
    const names = cutsOf(f, { from: at, to: Math.max(at, HOLDS[0]) + LOOP_SECONDS + 0.3 });
    assert.deepEqual(names, [...LOOP, LOOP[0]], `joined at ${at} s`);
    if (waits) assert.equal(f.tour.waiting, false);
    f.dispose();
  }
});

test("a cut whose shot cannot be drawn yet waits at the outgoing shot's last pose, then cuts", () => {
  const f = setup(TOUR_PER_SHOT),
    [hold] = HOLDS;
  f.render(0, { cutReady: false });
  for (let k = 1; k <= (hold + 8) * 20; k++) {
    const phase = f.render(k / 20, { cutReady: false });
    idle(f);
    if (k / 20 > hold + 0.1) {
      assert.equal(phase, 1, "its last pose");
      assert.equal(f.tour.waiting, true);
    }
  }
  assert.equal(f.name, "The watch");
  f.render(hold + 8.05);
  assert.equal(f.transition.capture, true, "ready: the capture frame comes at once");
  assert.equal(f.tour.waiting, false);
  f.render(hold + 8.1);
  assert.equal(f.transition.cut, true);
  assert.equal(f.name, "The broken coast");
  f.dispose();
});

test("a coast that leaves takes its shots out of the tour until it is back", () => {
  const f = setup(TOUR_PER_SHOT);
  f.render(0);
  const [watch, coast] = HOLDS,
    gone = watch + coast + 2,
    names = cutsOf(f, {
      to: gone + 1,
      joins: {
        [gone]: () => {
          f.leave();
          // The page puts The watch back on screen as they go (index.js coastReady()).
          f.controller.setPreviewShot("watch", 0);
          assert.equal(f.tour.nextShot, null);
          assert.equal(f.tour.state.total, 1);
        },
      },
    });
  assert.deepEqual(names, ["The broken coast", "The falls"]);
  assert.deepEqual(cutsOf(f, { from: gone + 1, to: gone + 40 }), []);
  assert.equal(f.name, "The watch");
  f.join();
  assert.deepEqual(cutsOf(f, { from: gone + 40, to: gone + 41 }), ["The broken coast"]);
  f.dispose();
});

test("the falls stand last in the coast's list, and third in the tour (tall-falls-stage.js)", () => {
  const f = setup(TOUR_PER_SHOT),
    [broken, falls, fault] = DIRECTED_SHOTS.coast;
  DIRECTED_SHOTS.coast.splice(0, 3, broken, fault);
  f.controller.setPreviewShot("coast", 1);
  f.render(0);
  assert.equal(f.name, "Over the fault");
  DIRECTED_SHOTS.coast.push(falls);
  f.render(0.1);
  assert.equal(f.name, "Over the fault", "their joining leaves the shot on screen");
  f.controller.setPreviewShot("coast", 0);
  assert.equal(f.tour.nextShot.name, "The falls");
  f.controller.setPreviewShot("coast", 2);
  assert.equal(f.tour.nextShot.name, "Over the fault");
  f.dispose();
});

test("a shot chosen by hand leads on to its own neighbour", () => {
  const f = setup(TOUR_PER_SHOT);
  f.render(0);
  f.controller.setPreviewShot("coast", 2);
  assert.equal(f.tour.nextShot.name, "The watch");
  f.controller.setPreviewShot("coast", 0);
  assert.equal(f.tour.nextShot.name, "The falls");
  f.dispose();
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

test("once the coast's pictures are in, a loop shows all four views: in strips, over a slow network and through a hidden tab", async () => {
  const beach = readFileSync(new URL("../images/materials/coast-water-beach.bin", import.meta.url));
  const visit = async ({ strips = false, reply = 0.1, hidden = [0, 0], to }) => {
    const page = clockPage(),
      f = setup(TOUR_PER_SHOT, { coast: false }),
      sent = [],
      known = new Map(),
      names = [];
    const of = (thing) => known.get(thing) ?? known.set(thing, {}).get(thing),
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
          f.join();
          f.tour.prepareNext();
        }
      }
      return { names, joined, sent, waters };
    } finally {
      parts.forEach((part) => part.dispose());
      pictures.dispose();
      f.dispose();
      page.restore();
    }
  };
  const stripsOf = ({ sent }) => sent.filter(([kind]) => kind === "strip");
  for (const strips of [false, true]) {
    // Quick: here before the first cut, so the first loop is whole.
    const quick = await visit({ strips, to: LOOP_SECONDS + 0.5 });
    assert.equal(quick.joined, 0);
    assert.deepEqual(quick.names, LOOP);
    assert.equal(stripsOf(quick).length > 0, strips);
    // Slow: each part 8 s on its way. The watch holds on, and the loop is whole all the same.
    const slow = await visit({ strips, reply: 8, to: LOOP_SECONDS + 60 });
    assert.equal(slow.joined, 0);
    assert.deepEqual(slow.names.slice(0, 4), LOOP);
    // Another tab in front as its pictures come, for a moment and past the load's own time limit.
    for (const until of [4, 60]) {
      const away = await visit({ strips, reply: 1, hidden: [1.2, until], to: LOOP_SECONDS + 40 });
      assert.deepEqual(away.names.slice(0, 4), LOOP);
      assert.ok(away.waters <= 2);
      assert.equal(away.joined, 0);
    }
  }
});
