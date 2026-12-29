// A tour cut links no program: what it draws was linked before it, under the very keys Three's own
// renderer looks for. A program that links inside a cut has the page wait there for all the card
// has been given (17 to 29 ms on a slow laptop).

import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  Color,
  Group,
  HalfFloatType,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  ShaderMaterial,
  Texture,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { drawAhead, drawKeptAhead } from "../src/scene/draw-ahead.js";
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { createNightEnvironment } from "../src/scene/night-environment.js";
import { casterMaterial } from "../src/scene/ocean.js";
import { createSceneRendering } from "../src/scene/rendering.js";
import { describeWork, watchCard } from "../src/scene/stats-readout.js";
import { standInCanvas, standInGl } from "./support/stand-in-gl.mjs";

const kinds = (programs) => programs.map((text) => text.match(/SHADER_(?:NAME|TYPE) (\S+)/)?.[1]);

function realRendering(passes = {}) {
  const { gl, linked } = standInGl(),
    readBuffer = new WebGLRenderTarget(8, 8),
    renderer = new WebGLRenderer({ canvas: standInCanvas(), context: gl });
  const rendering = createSceneRendering({
    container: { appendChild() {} },
    createPipeline: () => ({
      composer: { readBuffer, addPass() {}, render() {}, setSize() {} },
      passes,
      setQualityProfile() {},
    }),
    createRenderer: () => renderer,
    height: 36,
    lighting: {
      ambientColor: 0xffffff,
      ambientIntensity: 0.2,
      directionalColor: 0xffffff,
      directionalIntensity: 2,
      directionalPosition: { x: 1, y: 2, z: 3 },
      fogColor: 0,
      fogFar: 150,
      fogNear: 60,
      hemisphereGroundColor: 0,
      hemisphereIntensity: 0.7,
      hemisphereSkyColor: 0,
    },
    profile: {},
    width: 64,
    world: {
      CAMERA_FAR: 210,
      CAMERA_FOV: 48,
      CAMERA_NEAR: 0.5,
      FILL_LIGHT_POSITION: [0, 1, 0],
      SHADOW_CAMERA_FAR: 120,
      SHADOW_CAMERA_HALF_EXTENT: 34,
      SHADOW_CAMERA_NEAR: 0.5,
    },
  });
  renderer.shadowMap.enabled = rendering.lights.sun.castShadow = true;
  return {
    gl,
    linked,
    rendering,
    // One frame of the scene pass, its shadow map drawn again.
    frame() {
      rendering.lights.sun.shadow.needsUpdate = true;
      renderer.setRenderTarget(passes.render?.weave.targets[0] ?? readBuffer);
      renderer.render(rendering.homeScene, rendering.camera);
      renderer.setRenderTarget(null);
    },
  };
}

test("the shadows a cut first draws find the programs linked ahead for them", async () => {
  const { frame, linked, rendering } = realRendering();
  const place = new Group(),
    tree = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: new Texture() })),
    lantern = new PointLight();
  tree.castShadow = true;
  place.add(tree, lantern);
  rendering.homeScene.add(place);
  // The watch shows the sky alone; the ground's programs link meanwhile.
  place.visible = false;
  frame();
  place.visible = true;
  const ready = rendering.compileShaders();
  place.visible = false;
  assert.equal(await ready, true);
  frame();
  let before = linked.length;
  place.visible = true;
  frame();
  assert.deepEqual(kinds(linked.slice(before)), [], "the first cut to the ground");

  // The stone lands with its cut; the rocks, instanced and tinted, link after it, and hang on a later one.
  const stone = new Mesh(new BoxGeometry(), new ShaderMaterial());
  stone.castShadow = true;
  place.add(stone);
  frame();
  const rocks = new Group(),
    rock = new InstancedMesh(new BoxGeometry(), tree.material.clone(), 2);
  rock.setColorAt(0, new Color());
  rock.castShadow = true;
  rocks.add(rock);
  assert.equal(await rendering.compileShaders(2000, rocks, rocks), true);
  for (const sky of [false, true]) {
    place.visible = !sky;
    frame();
    before = linked.length;
    place.visible = true;
    // Drawn between the tree and the stone: Three looks up the stone's own program after them.
    place.add(rocks, stone);
    frame();
    assert.deepEqual(kinds(linked.slice(before)), [], sky ? "from the sky" : "from the ground");
    place.remove(rocks);
  }
});

// An iPhone 16 Pro's read-out of 2026-12-29, its first cut into The broken coast: "822 ms: frame 806,
// page 0, wait 16, 3 compile wait 798ms, 1 compile, 3 first draw, cut". The link was the cliff's own
// shadow, the first draws that and the star's two; and every program drawn ahead had been drawn into a
// target without the woven frame's depth and stencil, so the phone finished each of them over again.
test("a phone's first cut to the coast links nothing, draws nothing for the first time and meets no new target", async () => {
  for (const ahead of [false, true]) {
    const woven = () => new WebGLRenderTarget(8, 8, { type: HalfFloatType, stencilBuffer: true }),
      rig = realRendering({ render: { weave: { targets: [woven(), woven()] } } }),
      { frame, gl, linked, rendering } = rig,
      card = watchCard(gl, () => 0),
      place = new Group(),
      sky = new Group(),
      star = new Group(),
      // (Three takes one program for one text.)
      part = (name) =>
        new Mesh(
          new BoxGeometry(),
          new ShaderMaterial({ name, fragmentShader: `void main(){} // ${name}` }),
        ),
      cliff = part("EstateCliff"),
      sea = part("EstateSea");
    cliff.castShadow = true;
    cliff.customDepthMaterial = casterMaterial();
    star.add(part("SolarGlow"), part("SolarDisc"));
    sky.add(part("Sky"), star);
    place.add(cliff, sea, new PointLight());
    rendering.homeScene.add(sky, place);
    const watch = () => {
        place.visible = star.visible = false;
        frame();
      },
      map = rendering.lights.sun.shadow;
    watch();
    assert.equal(await rendering.compileShaders(), true);
    place.visible = star.visible = true;
    assert.equal(await rendering.compileShaders(), true);
    watch();
    const own = map.map;
    if (ahead) {
      map.needsUpdate = false;
      assert.equal(await drawAhead(rendering, [cliff, sea, ...star.children]), 4);
      assert.equal(map.map, own, "the light keeps its own shadow");
      assert.equal(map.needsUpdate, false);
      assert.ok(!place.visible && !star.visible);
      watch();
    }
    card.take();
    const before = linked.length;
    place.visible = star.visible = true;
    frame();
    if (ahead) {
      assert.deepEqual(kinds(linked.slice(before)), []);
      assert.equal(describeWork(card.take()), "");
    } else {
      assert.deepEqual(kinds(linked.slice(before)), [], "linked ahead, but never drawn");
      assert.match(describeWork(card.take()), /5 first draw/);
    }
    // In whatever light: from the sky, whose frame before had no lamp, or from the ground.
    rendering.lights.sun.shadow.needsUpdate = true;
    frame();
    assert.equal(linked.length, before);
  }
});

test("the stone's shadow is three's own depth, in one program for every light", () => {
  const { fragmentShader, vertexShader, isRawShaderMaterial } = casterMaterial();
  // Three keys a raw program by its text alone.
  assert.equal(isRawShaderMaterial, true);
  assert.match(vertexShader, /projectionMatrix\*\(modelViewMatrix\*vec4\(position,1\.\)\)/);
  assert.match(fragmentShader, /packDepthToRGBA\(\.5\*depth\.x\/depth\.y\+\.5\)/);
});

test("the kept frame's grade is drawn once ahead, into its own kind of target, and all handed back", () => {
  const draws = [],
    screen = {};
  let into = screen;
  const renderer = {
    info: { autoReset: true },
    getRenderTarget: () => into,
    setRenderTarget: (target) => (into = target),
  };
  drawKeptAhead({
    renderer,
    postprocessPipeline: {
      passes: {
        grading: {
          fsQuad: { render: () => draws.push([into.width, into.depthBuffer, into.texture.type]) },
        },
      },
    },
  });
  assert.deepEqual(draws, [[4, false, new WebGLRenderTarget(1, 1).texture.type]]);
  assert.ok(into === screen && renderer.info.autoReset);
  drawKeptAhead({ renderer });
});

test("a cut draws the sky's light again with the programs the first capture linked", async () => {
  const { gl, linked } = standInGl(),
    renderer = new WebGLRenderer({ canvas: standInCanvas(), context: gl }),
    environment = createNightEnvironment(renderer);
  environment.setSky(
    createEstateSkyMaterial({
      skyTopColor: 0x181d2d,
      skyBottomColor: 0x4f4d55,
      skyGlowColor: 0xc0895d,
      sunDirection: new Vector3(32, 17.8, 14).normalize(),
      sunColor: 0xdfb882,
      shellOpacity: 0.52,
    }),
  );
  assert.ok(await environment.ready);
  const before = linked.length,
    held = () => renderer.info.programs.length,
    programs = held();
  assert.ok(environment.refresh());
  assert.ok(environment.refresh());
  assert.deepEqual(kinds(linked.slice(before)), []);
  assert.equal(held(), programs);
  // A lost and restored context draws it at once and links it all again: the cuts after it, none.
  environment.contextLost();
  assert.equal(held(), 0);
  assert.ok(environment.restore());
  assert.equal(held(), programs);
  const restored = linked.length;
  assert.ok(environment.refresh());
  assert.ok(environment.refresh());
  assert.deepEqual(kinds(linked.slice(restored)), []);
  assert.equal(held(), programs);
  environment.dispose();
  assert.equal(held(), 0, "nothing it linked outlives it");
});
