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

test("the next mesh waits until the card is done with the last", async () => {
  const r = aheadRig(),
    a = named("a"),
    b = named("b");
  r.scene.add(a, b);
  let done = false,
    marks = 0,
    flushed = 0;
  r.renderer.getContext = () => ({
    SIGNALED: 1,
    fenceSync: () => ++marks,
    flush: () => flushed++,
    isContextLost: () => false,
    getSyncParameter: () => (done ? 1 : 0),
    deleteSync() {},
  });
  const all = drawAhead(r.rendering, [a, b]);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(r.draws.length, 1);
  assert.equal(flushed, 1, "or the mark itself may never be reached");
  done = true;
  assert.equal(await all, 2);
});
