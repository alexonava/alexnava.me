import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { BufferAttribute, BufferGeometry, PlaneGeometry } from "three";
import { COAST_RIVER, coastRiverBox, coastRiverGeometry } from "../src/scene/coast-river.js";
import { COAST_WATER } from "../src/scene/coast-water.js";
import { createFalls, riverFalls } from "../src/scene/ocean.js";
import { filmHeight, riverChannel, RIVER_LINE } from "../src/scene/terrain-build.js";
import { flat } from "./support/code.mjs";

const context = { window: { BabelSite: {} } };
vm.runInNewContext(
  readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
  context,
);
const height = riverChannel(filmHeight(context.window.BabelSite.scene.groundHeight, true)).bed,
  drop = riverFalls(RIVER_LINE),
  lib = {
    MIST_UNIFORMS: {},
    RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
    FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
    SLATE_TEXT_GUARD: "",
    MIST_PARS: "",
  },
  clock = { uniform: { value: 0 }, tick: () => 0 },
  // A straight course along x, from s = -119.2 at x = 0.
  riverAt = (x, z) => ({
    s: COAST_RIVER.start + x,
    d: Math.abs(z),
    side: Math.sign(z),
    dx: 1,
    dz: 0,
  }),
  riverPoint = (s) => [s - COAST_RIVER.start, 0],
  river = { riverAt, riverPoint, from: COAST_RIVER.start },
  // The ground's own axes: x, -z, y.
  ground = (size, cells) => {
    const geometry = new PlaneGeometry(size, size, cells, cells);
    geometry.setAttribute(
      "slateRiverSurface",
      new BufferAttribute(new Float32Array(geometry.attributes.position.count * 2).fill(1), 2),
    );
    return geometry;
  };

test("the skin lies on the ground's own triangles beside the course, and on nothing farther off", () => {
  const terrain = ground(200, 100),
    skin = coastRiverGeometry(terrain, null, riverAt, coastRiverBox(riverPoint, river.from)),
    { position, normal, aRiver, aWay } = skin.attributes;
  assert.ok(skin.index.count > 0 && skin.index.count < terrain.index.count / 6);
  for (let i = 0; i < position.count; i++) {
    assert.equal(position.getY(i), 0, "on the ground, not over it");
    assert.equal(normal.getY(i), 1);
    assert.ok(Math.abs(aRiver.getX(i) - position.getX(i)) < 1e-4, "feet up the course");
    assert.ok(Math.abs(aRiver.getY(i) - position.getZ(i)) < 1e-4, "feet across it");
    assert.deepEqual([aRiver.getZ(i), aRiver.getW(i)], [1, 0]);
    assert.equal(Math.hypot(aWay.getX(i), aWay.getY(i)), 1);
  }
  for (let i = 0; i < skin.index.count; i += 3) {
    const near = [0, 1, 2].some((k) => {
      const v = skin.index.array[i + k];
      return Math.abs(aRiver.getY(v)) < COAST_RIVER.wide && aRiver.getX(v) < COAST_RIVER.reach;
    });
    assert.ok(near);
  }
  skin.dispose();
  terrain.dispose();
});

test("both tiers' pictures hold the eight planes their maps are made from", () => {
  const [long, across] = COAST_RIVER.size;
  for (const own of ["", "-balanced"]) {
    const file = readFileSync(
        new URL(`../images/materials/coast-water-river${own}.webp`, import.meta.url),
      ),
      [w, h] = [file.readUInt16LE(26) & 16383, file.readUInt16LE(28) & 16383];
    assert.equal(file.toString("latin1", 12, 16), "VP8 ");
    assert.equal(h % 8, 0);
    assert.equal(w / (h / 8), long / across);
    assert.ok(file.length <= COAST_WATER.maxBytes.river);
  }
});

test("the river is drawn in the fault's own shots alone, leaves the depth layer, and is laid once a ground", () => {
  const falls = createFalls({ lib, clock, drop, height, river }),
    skin = falls.river,
    { material } = skin,
    terrain = ground(200, 100);
  assert.equal(skin.parent, falls.mesh);
  assert.ok(skin.renderOrder > falls.mesh.renderOrder);
  assert.ok(skin.renderOrder < falls.curtain.renderOrder, "the falling sheet lies over it");
  assert.ok(flat(material.vertexShader).includes("*step(.5,coastStudy*waterOn)"));
  assert.ok(material.transparent && !material.depthWrite);
  assert.deepEqual([material.blendSrcAlpha, material.blendDstAlpha], [200, 201]);
  let freed = 0;
  skin.geometry.addEventListener("dispose", () => freed++);
  falls.layRiver(terrain);
  assert.equal(freed, 1, "the run's own skin gives way to the ground's");
  const laid = skin.geometry;
  assert.ok(laid instanceof BufferGeometry && laid.index.count > 0);
  laid.addEventListener("dispose", () => freed++);
  falls.layRiver(terrain);
  assert.equal(skin.geometry, laid, "the same ground is not laid twice");
  material.addEventListener("dispose", () => freed++);
  falls.dispose();
  assert.equal(freed, 3);
  assert.equal(falls.mesh.children.length, 0);
  terrain.dispose();
});
