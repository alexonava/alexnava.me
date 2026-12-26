// A tour cut links no program: what it draws was linked before it, under the very keys Three's own
// renderer looks for. A program that links inside a cut has the page wait there for all the card
// has been given (17 to 29 ms on a slow laptop).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  BoxGeometry,
  Color,
  Group,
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
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { createNightEnvironment } from "../src/scene/night-environment.js";
import { createSceneRendering } from "../src/scene/rendering.js";
import { standInCanvas, standInGl } from "./support/stand-in-gl.mjs";

const kinds = (programs) => programs.map((text) => text.match(/SHADER_(?:NAME|TYPE) (\S+)/)?.[1]);

function realRendering() {
  const { gl, linked } = standInGl(),
    readBuffer = new WebGLRenderTarget(8, 8),
    renderer = new WebGLRenderer({ canvas: standInCanvas(), context: gl });
  const rendering = createSceneRendering({
    container: { appendChild() {} },
    createPipeline: () => ({
      composer: { readBuffer, addPass() {}, render() {}, setSize() {} },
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
    linked,
    rendering,
    // One frame of the scene pass, its shadow map drawn again.
    frame() {
      rendering.lights.sun.shadow.needsUpdate = true;
      renderer.setRenderTarget(readBuffer);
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

test("the film's tree brings its shadow's program with its own", async () => {
  const { frame, linked, rendering } = realRendering(),
    place = new Group(),
    page = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: new Texture() })),
    film = new Mesh(new BoxGeometry(), new ShaderMaterial());
  page.castShadow = film.castShadow = true;
  place.add(page, new PointLight());
  rendering.homeScene.add(place);
  // As index.js links it, before it hangs in the scene.
  const index = await readFile(new URL("../src/scene/index.js", import.meta.url), "utf8");
  assert.match(index, /return rendering\.compileShaders\(60000, mesh, mesh\);/);
  assert.equal(await rendering.compileShaders(), true);
  assert.equal(await rendering.compileShaders(60000, film, film), true);
  place.visible = false;
  frame();
  const before = linked.length;
  // The first cut from The watch shows it in the page's tree's place: no caster has a picture now.
  page.layers.disableAll();
  place.add(film);
  place.visible = true;
  frame();
  assert.deepEqual(kinds(linked.slice(before)), []);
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
