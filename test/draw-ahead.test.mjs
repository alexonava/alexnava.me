// What a cut shows first, drawn once before it out of sight (draw-ahead.js).

import assert from "node:assert/strict";
import test from "node:test";
import {
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  WebGLRenderTarget,
} from "three";
import { drawAhead } from "../src/scene/draw-ahead.js";

// A renderer that notes what each draw would show, as Three's projectObject() picks it.
function aheadRig({ render = () => {} } = {}) {
  const scene = new Scene(),
    camera = new PerspectiveCamera(),
    screen = {},
    draws = [],
    // Targets the card holds: a draw allocates one, and only dispose() gives it back.
    held = new Set();
  let target = screen;
  const renderer = {
    autoClear: true,
    shadowMap: { autoUpdate: true, needsUpdate: true },
    info: { autoReset: true },
    getRenderTarget: () => target,
    setRenderTarget: (next) => (target = next),
    render(root, lens) {
      const seen = { meshes: [], lights: 0, target, state: [renderer.autoClear] };
      seen.state.push(renderer.shadowMap.autoUpdate, renderer.shadowMap.needsUpdate);
      seen.state.push(renderer.info.autoReset, root.background);
      root.traverseVisible((object) => {
        if (!object.layers.test(lens.layers)) return;
        if (object.isLight) seen.lights++;
        else if (object.isMesh) {
          seen.meshes.push(object.name);
          assert.equal(object.frustumCulled, false);
          object.onBeforeRender();
        }
      });
      draws.push(seen);
      held.add(target);
      target.addEventListener?.("dispose", ({ target: freed }) => held.delete(freed));
      render(seen);
    },
  };
  scene.background = "sky";
  return {
    scene,
    camera,
    renderer,
    draws,
    held,
    screen,
    rendering: {
      renderer,
      camera,
      homeScene: scene,
      composer: { readBuffer: new WebGLRenderTarget(64, 64, { samples: 4 }) },
    },
    atRest() {
      assert.equal(target, screen);
      assert.equal(held.size, 0, "its few pixels are freed");
      assert.equal(scene.background, "sky");
      assert.ok(renderer.autoClear && renderer.shadowMap.autoUpdate && renderer.info.autoReset);
      assert.equal(renderer.shadowMap.needsUpdate, true, "the shadow still waits for its frame");
    },
  };
}
const named = (name, before) => {
  const mesh = new Mesh(undefined, new MeshBasicMaterial());
  mesh.name = name;
  if (before) mesh.onBeforeRender = before;
  return mesh;
};

test("what a cut shows first is drawn once before it, a mesh at a time, out of sight and with the scene's lights", async () => {
  const r = aheadRig(),
    hidden = new Group(),
    ground = new Group(),
    whole = named("falls", () => assert.fail("a mesh's own clock does not run")),
    part = named("sheet"),
    tree = named("tree"),
    lamp = new PointLight();
  hidden.visible = false;
  part.visible = false;
  whole.add(part);
  hidden.add(tree, lamp);
  r.scene.add(hidden, ground, named("sky"), new PointLight());
  const masks = [tree, lamp, part].map((object) => object.layers.mask);
  assert.equal(await drawAhead(r.rendering, [tree, whole, part], { parent: ground }), 3);
  assert.deepEqual(
    r.draws.map((draw) => draw.meshes),
    [["tree"], ["falls"], ["sheet"]],
    "each alone, whatever hides it, and nothing the page already shows",
  );
  // The lights count into a program's key: the hidden group's lamp only where it will draw with it.
  assert.deepEqual(
    r.draws.map((draw) => draw.lights),
    [2, 1, 1],
  );
  for (const draw of r.draws) {
    assert.deepEqual([draw.target.width, draw.target.height, draw.target.samples], [4, 4, 4]);
    assert.deepEqual(draw.state, [false, false, false, false, null]);
  }
  r.atRest();
  assert.deepEqual(
    [tree, lamp, part].map((object) => object.layers.mask),
    masks,
  );
  assert.ok(!hidden.visible && !part.visible && tree.frustumCulled);
  assert.equal(whole.parent, null, "a mesh still to land is not in the scene");
  assert.ok(Object.hasOwn(whole, "onBeforeRender") && !Object.hasOwn(tree, "onBeforeRender"));
  assert.deepEqual(ground.children, []);
});

test("drawing ahead stops when its time is up, and a failed draw hands everything back", async () => {
  let left = 1;
  const r = aheadRig(),
    a = named("a"),
    b = named("b");
  r.scene.add(a, b);
  assert.equal(await drawAhead(r.rendering, [a, b], { valid: () => left-- > 0 }), 1);
  assert.deepEqual(
    r.draws.map((draw) => draw.meshes),
    [["a"]],
  );
  const lost = aheadRig({
      render: () => {
        throw new Error("lost");
      },
    }),
    c = named("c");
  lost.scene.add(c);
  await assert.rejects(drawAhead(lost.rendering, [c]), /lost/);
  lost.atRest();
  assert.equal(c.layers.mask, 1);
  // A renderer that cannot draw apart leaves it to the cut.
  assert.equal(await drawAhead({ renderer: {}, homeScene: new Scene() }, [c]), 0);
});

test("the next mesh waits two frames, and the card is never asked: a phone's page stands still until it answers", async () => {
  const r = aheadRig(),
    a = named("a"),
    b = named("b"),
    frames = [],
    before = globalThis.requestAnimationFrame,
    moment = () => new Promise((resolve) => setTimeout(resolve, 5));
  r.scene.add(a, b);
  r.renderer.getContext = () =>
    new Proxy(
      { isContextLost: () => false },
      { get: (own, name) => own[name] ?? assert.fail(`${String(name)} asked of the card`) },
    );
  globalThis.requestAnimationFrame = (task) => frames.push(task);
  try {
    const all = drawAhead(r.rendering, [a, b]),
      drawn = [];
    for (let i = 0; i < 6; i++) {
      await moment();
      drawn.push(r.draws.length);
      frames.shift()?.();
    }
    assert.deepEqual(drawn, [0, 1, 1, 1, 2, 2], "a's two frames, then the moment b waits for");
    await all;
  } finally {
    if (before) globalThis.requestAnimationFrame = before;
    else delete globalThis.requestAnimationFrame;
  }
});

test("a mesh is drawn ahead into the very kind of target the scene pass draws into", async () => {
  // A phone's driver finishes a program anew for another depth, stencil or count of samples.
  for (const [pass, wanted] of [
    [{ weave: { targets: [new WebGLRenderTarget(64, 64, { stencilBuffer: true })] } }, [0, true]],
    [{ weave: null, sampledTarget: new WebGLRenderTarget(64, 64, { samples: 2 }) }, [2, false]],
    [{ weave: null, sampledTarget: null }, [4, false]],
  ]) {
    const r = aheadRig(),
      a = named("a");
    r.scene.add(a);
    r.rendering.postprocessPipeline = { passes: { render: pass } };
    assert.equal(await drawAhead(r.rendering, [a]), 1);
    const [{ target }] = r.draws;
    assert.deepEqual([target.samples, target.stencilBuffer, target.width], [...wanted, 4]);
    r.atRest();
  }
});

// A renderer that links as Three does: a program for each count of lights, ready when the driver says so.
function linkingRig() {
  const r = aheadRig({
      render: ({ meshes: [name], lights }) =>
        used.push([name, lights, programs.get(name)?.get(lights)?.done === true]),
    }),
    programs = new Map(),
    used = [];
  r.renderer.properties = { get: ({ name }) => ({ programs: programs.get(name) }) };
  r.renderer.compile = (alone, lens, scene) => {
    const materials = new Set();
    let lights = 0;
    assert.notEqual(r.renderer.getRenderTarget(), r.screen, "for the target its draw goes to");
    scene.traverseVisible(
      (object) => object.isLight && object.layers.test(lens.layers) && lights++,
    );
    alone.traverseVisible(() => assert.fail("the scene's lights are not counted twice"));
    alone.traverse(({ material }) => {
      materials.add(material);
      const own =
        programs.get(material.name) ?? programs.set(material.name, new Map()).get(material.name);
      if (!own.has(lights)) own.set(lights, { done: false, isReady: () => own.get(lights).done });
    });
    return materials;
  };
  const mesh = (name) => {
    const made = named(name);
    made.material.name = name;
    r.scene.add(made);
    return made;
  };
  return { ...r, programs, used, mesh, pause: () => new Promise((done) => setTimeout(done, 40)) };
}

test("a mesh whose program still links waits for it and is never drawn before", async () => {
  // The grass that joins late: an earlier warm-up's turn finds it while its own link is on its way.
  const r = linkingRig(),
    grass = r.mesh("grass"),
    lamp = new PointLight();
  r.scene.add(lamp);
  const all = drawAhead(r.rendering, [grass]);
  await r.pause();
  assert.deepEqual(r.used, [], "a draw would hold the frame until the link is done");
  assert.deepEqual([...r.programs.get("grass").keys()], [1]);
  // Lights that change while it waits ask for a program of their own, waited for as well.
  const other = new PointLight();
  r.scene.add(other);
  r.programs.get("grass").get(1).done = true;
  await r.pause();
  assert.deepEqual(r.used, []);
  assert.deepEqual(
    [...r.programs.get("grass").keys()],
    [1, 2],
    "linked for the lights it is drawn in",
  );
  r.programs.get("grass").get(2).done = true;
  assert.equal(await all, 1);
  assert.deepEqual(r.used, [["grass", 2, true]]);
  r.atRest();
});

test("a link that never ends leaves its mesh to the cut, and the rest are drawn", async () => {
  const r = linkingRig(),
    stuck = r.mesh("stuck"),
    fine = r.mesh("fine"),
    now = performance.now;
  let ahead = 0;
  performance.now = () => now.call(performance) + ahead;
  try {
    r.programs.set("fine", new Map([[0, { done: true, isReady: () => true }]]));
    const all = drawAhead(r.rendering, [stuck, fine]);
    await r.pause();
    ahead = 12500;
    assert.equal(await all, 1);
    assert.deepEqual(r.used, [["fine", 0, true]]);
    // Nor is it waited for once it is no longer wanted.
    let wanted = true;
    const late = drawAhead(r.rendering, [stuck], { valid: () => wanted });
    await r.pause();
    wanted = false;
    assert.equal(await late, 0);
  } finally {
    performance.now = now;
  }
  r.atRest();
});

test("a link is waited for twelve seconds or as long as its caller says, no less and no more", async () => {
  const r = linkingRig(),
    slow = r.mesh("slow"),
    now = performance.now;
  let at = 1000,
    ended = null;
  performance.now = () => at;
  try {
    for (const linkMs of [undefined, 30000]) {
      ended = null;
      void drawAhead(r.rendering, [slow], { linkMs }).then((drawn) => (ended = drawn));
      await r.pause();
      at += (linkMs ?? 12000) - 50;
      await r.pause();
      assert.equal(ended, null, "a link that takes this long is still worth its wait");
      at += 100;
      await r.pause();
      assert.equal(ended, 0, "past that the next cut would wait for the list behind it");
    }
  } finally {
    performance.now = now;
    // However it went, nothing waits on.
    r.programs.get("slow")?.forEach((program) => (program.done = true));
    await r.pause();
  }
});

test("a lost context is asked for no programs and gets no draws", async () => {
  const r = linkingRig();
  let lost = true;
  r.renderer.getContext = () => ({ isContextLost: () => lost });
  assert.equal(await drawAhead(r.rendering, [r.mesh("stone")]), 0);
  assert.deepEqual([r.programs.size, r.used], [0, []]);
  // Lost while a mesh waits for its link: the wait ends, and nothing is left hanging.
  lost = false;
  const all = drawAhead(r.rendering, [r.mesh("grass")]);
  await r.pause();
  lost = true;
  assert.equal(await all, 0);
  assert.deepEqual(r.used, []);
});
