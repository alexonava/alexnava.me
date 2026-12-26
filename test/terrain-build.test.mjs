import test from "node:test";
import { modelBytes, parseGlb, readAccessor } from "./support/glb.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { compactShaderSource } from "../tools/shader-compact.mjs";
import { compilePrograms } from "../src/scene/shader-programs.js";
import {
  coastDistance,
  coastLand,
  RAPIDS,
  rapidsGlsl,
  riverFalls,
  SEA,
  SHORE,
} from "../src/scene/ocean.js";
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Raycaster,
  ShaderLib,
  Vector3,
} from "three";
import {
  RAPIDS_AT,
  createEarthGeometry,
  DRIP_RIPPLES,
  filmHeight,
  dripAt,
  dripClock,
  FINE_WINDOW,
  foothillHeight,
  KEY_LIGHT,
  knollWeight,
  LANTERN_FLAME,
  LANTERN_FOOT,
  LANTERN_IMAGE,
  LITTER,
  mirrorPoint,
  MIRROR_FLAME,
  PIN_KEEP,
  pinKeep,
  nearWater,
  RIVER,
  RIVER_BED,
  RIVER_CHANNEL,
  RIVER_LINE,
  RIVER_NEAR,
  RIVER_RIPPLE,
  LANTERN_GLINT,
  riverAt,
  riverPoint,
  riverBounds,
  riverCarve,
  riverChannel,
  channelCarve,
  driftLeaves,
  liftPlain,
  plantReeds,
  STREAM_REEDS,
  streamBedAt,
  streamCarve,
  streamLevel,
  streamRadius,
  WATER_BANKS,
  riverRadius,
  riverBedAt,
  PEBBLE_DOME,
  FALLEN_LEAF,
  RUSHES,
  STREAMS,
  STREAM_LINES,
  streamDistance,
  POOL_FIELD,
  PUDDLE_MIRROR,
  LINK_WAIT_MS,
  driverWait,
  prelinkSlateGround,
  PUDDLE_ZONES,
  reliefNoise,
  ROOT_COVER,
  ROOT_HOLLOWS,
  ROOT_KNOLL,
  ROOT_LATTICE,
  ROOT_RELIEF,
  ROOT_RESTS,
  ROOT_SHADE,
  rootBankLift,
  rootCovered,
  rootOcclusion,
  rootShade,
  rootSupportHeight,
  rootSupportLifts,
  settleRoots,
  SHADE_ALPHABET,
  SHADING_EARLY,
  shadeSlateGround,
  shadeSlatePuddles,
  shadeSlateRoots,
  SLATE_SOIL,
  SPUR,
  TERRAIN_BASE,
  terrainHeight,
  terrainLift,
  terrainSurface,
  TREE_FOOTING,
  TREE_SINK,
  TRUNK,
  TUFTS,
  seatUnderStone,
  STONE_SEAT,
  valleyGap,
  zoneDistance,
} from "../src/scene/terrain-build.js";
import {
  bakeRootShade,
  formatRootTables,
  latticeGround,
  latticeGuard,
  pinDistance,
  rootProbe,
  SHADE_PIN,
  shadeGuard,
  treeMesh,
} from "../tools/bake-root-shade.mjs";
import { ESTATE, estateLantern, estatePoint } from "../src/scene/estate-layout.js";
import {
  configureGroundShading,
  DOOR_HEIGHT,
  SLATE_LOOK,
  SLATE_LOOP,
  SLATE_PUDDLES,
  SLATE_STREAMS,
  riverLine,
  streamLines,
  streamWater,
} from "../src/scene/mud-ground.js";
import { TERRAIN_HORIZON } from "../src/scene/hill-silhouette.js";
import { rockKeepouts } from "../src/scene/rock-scatter.js";
import { farFireLayout } from "../src/scene/far-fires.js";
import { LANTERN_AUTHORING_HEIGHT } from "../src/scene/lantern.js";
import { createEstateGroundDetail } from "../src/scene/estate-ground-detail.js";
import { createFilmScene } from "../src/scene/film-scene.js";
import { plainLift, readPlainProps } from "../src/scene/plain-shape.js";
import { plainDunes } from "./support/terrain.mjs";
import { plantRushes, poolField, scatterBanks, scatterLitter } from "./support/steps.mjs";
import { coastStone } from "./support/coast-stone.mjs";
import { sameValues } from "./support/same.mjs";

test("rain stands where the soil lies below its neighbours, never on the pinned ground", () => {
  // The cavity is the local mean height less the height: a bowl holds water
  // at its middle, a crest sheds it, a plane neither.
  const n = 13,
    far = () => [0, 0]; // well away from the lantern and the puddles
  const grid = (height) =>
    Float32Array.from({ length: n * n }, (_, k) => height(k % n, Math.floor(k / n)));
  const bowl = poolField(
    grid((i, j) => 0.01 * ((i - 6) ** 2 + (j - 6) ** 2)),
    n,
    n,
    far,
  );
  const crest = poolField(
    grid((i, j) => -0.01 * ((i - 6) ** 2 + (j - 6) ** 2)),
    n,
    n,
    far,
  );
  const plane = poolField(
    grid((i, j) => 0.3 * i - 0.2 * j),
    n,
    n,
    far,
  );
  const middle = 6 * n + 6;
  assert.ok(bowl[middle] > 0 && crest[middle] < 0);
  assert.ok(Math.abs(bowl[middle] + crest[middle]) < 1e-6);
  assert.ok(
    plane.every((v) => Math.abs(v) < 1e-5),
    "a slope holds no water",
  );
  // Nothing within the box's reach of the grid's own edge, where the mean is one-sided.
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      if (Math.min(i, j, n - 1 - i, n - 1 - j) < POOL_FIELD.mean) assert.equal(bowl[j * n + i], 0);
  // None on the pinned ground: the lantern clearing.
  const pinned = poolField(
    grid((i, j) => 0.01 * ((i - 6) ** 2 + (j - 6) ** 2)),
    n,
    n,
    () => [LANTERN_FOOT.x, LANTERN_FOOT.z],
  );
  assert.ok(pinned.every((v) => v === 0));
  // On the film terrain: the fine grid's vertices carry it, both signs (the
  // knoll's rim sheds water, its foot holds it), and nothing about the
  // lantern or in a puddle.
  const geometry = createEarthGeometry(groundBase());
  const pool = geometry.attributes.slatePool,
    position = geometry.attributes.position;
  assert.equal(pool.itemSize, 1);
  let wet = 0,
    dry = 0;
  for (let i = 0; i < pool.count; i++) {
    const value = pool.getX(i),
      x = position.getX(i),
      z = -position.getY(i);
    if (!value) continue;
    assert.ok(Math.abs(value) < 1, `${value} at ${x},${z}`);
    assert.ok(
      x > TREE_FOOTING.x + FINE_WINDOW.x[0] - 2 && x < TREE_FOOTING.x + FINE_WINDOW.x[1] + 2,
    );
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > PIN_KEEP.lantern);
    for (const zone of PUDDLE_ZONES) assert.ok(zoneDistance(zone, x, z) > zone.radius * 0.5);
    const radius = riverRadius(x, z);
    assert.ok(
      radius > RIVER_BED.reach[1] ||
        (Math.abs(radius - RIVER_BED.reach[1]) < 1e-6 && Math.abs(value) < 1e-8),
      `a pool on the river's bank at ${x},${z}`,
    );
    if (value > SLATE_SOIL.pool.water[0]) wet++;
    if (value < 0) dry++;
  }
  assert.ok(wet > 20 && dry > 20, `${wet} wet, ${dry} crest vertices`);
  geometry.dispose();
});

test("root supports preserve coarse terrain vertices, map scale and bounded mesh cost", () => {
  const base = (x, z) => Math.sin(x * 0.055) + Math.cos(z * 0.052);
  const original = plainDunes(base),
    hills = createEarthGeometry(base),
    channel = riverChannel(filmHeight(base, true));
  const b = hills.attributes.position,
    water = hills.attributes.slateRiverSurface;
  assert.ok(water.array.every(Number.isFinite), "the alternate base keeps finite surface depths");
  // The refined rectangle: every coarse cell whose centre lies in FINE_WINDOW.
  const refined = (x, z) =>
    x - TREE_FOOTING.x > FINE_WINDOW.x[0] - 1.5 &&
    x - TREE_FOOTING.x < FINE_WINDOW.x[1] + 1.5 &&
    z - TREE_FOOTING.z > FINE_WINDOW.z[0] - 1.5 &&
    z - TREE_FOOTING.z < FINE_WINDOW.z[1] + 1.5;
  for (let i = 0; i < b.count; i++) {
    const x = b.getX(i),
      z = -b.getY(i),
      r = Math.hypot(x, z);
    assert.ok(Number.isFinite(b.getZ(i)));
    // Nothing of the knoll reaches a coarse bed vertex beyond the fine grid;
    // the full-course channel is the only additional change there.
    if (!water.getX(i) && r < 88 && x % 3 === 0 && z % 3 === 0 && !refined(x, z)) {
      const before = Math.fround(base(x, z));
      assert.equal(b.getZ(i), Math.fround(before + channel.delta(x, z, before)));
    }
    // Past the foothills the terrain lies at the plain's level, and past the
    // fault (ocean.js) on the seabed under the cliffs' shelf (a coarse vertex:
    // a stitched one on a coarse edge across the drop lies on that edge).
    if (!water.getX(i) && r > 184 && x % 3 === 0 && z % 3 === 0) {
      const before = Math.fround(coastLand(coastDistance(x, z), TERRAIN_BASE));
      assert.equal(b.getZ(i), Math.fround(before + channel.delta(x, z, before)));
    }
    assert.ok(Math.abs(hills.attributes.normal.getZ(i)) <= 1);
    assert.ok(Math.abs(hills.attributes.uv.getX(i) - (x / 384 + 0.5)) < 1e-7);
    assert.ok(Math.abs(hills.attributes.uv.getY(i) - (0.5 - z / 384)) < 1e-7);
  }
  for (let azimuth = 0; azimuth < 360; azimuth++) {
    const a = (azimuth * Math.PI) / 180;
    assert.ok(foothillHeight(88 * Math.cos(a), 88 * Math.sin(a)) < 1e-20);
    assert.ok(foothillHeight(88.001 * Math.cos(a), 88.001 * Math.sin(a)) < 0.001);
  }
  assert.ok(hills.boundingBox.max.z < 9 + TERRAIN_BASE);
  assert.equal(hills.boundingBox.min.z, SHORE.deep);
  assert.ok(foothillHeight(106.8, 106.8) < 1.5, "keep the lantern's north-east horizon low");
  // Full-course conforming refinement and the separate surface cap stay within
  // their explicit budgets; the root rectangle retains its pinned vertices.
  const { bedTriangles, waterTriangles } = hills.userData.riverStats;
  assert.equal(bedTriangles * 3, hills.userData.riverBedIndexCount);
  assert.equal((bedTriangles + waterTriangles) * 3, hills.index.count);
  assert.ok(bedTriangles <= RIVER_CHANNEL.bedTriangles, "bounded solid-bed refinement");
  assert.ok(
    waterTriangles > 0 && waterTriangles <= RIVER_CHANNEL.waterTriangles,
    "bounded water cap",
  );
  assert.equal(hills.groups.length, 0, "one ground material and draw");
  const repeat = createEarthGeometry(base);
  sameValues(repeat.attributes.position.array, b.array);
  repeat.dispose();
  original.dispose();
  hills.dispose();
});

test("local refinement joins the coarse mesh without holes, T-junctions or overlapping triangles, but the sea's", () => {
  const geometry = createEarthGeometry(groundBase()),
    p = geometry.attributes.position;
  // Under the sea (ocean.js): a coarse vertex past the fault's drop; every
  // triangle with all its corners there is left out.
  const sunk = (x, z) => coastDistance(x, z) < SHORE.drop,
    under = (i) => p.getZ(i) < SEA.level - 0.6;
  let cells = 0,
    corners = 0;
  for (let x = -192; x < 192; x += 3)
    for (let z = -192; z < 192; z += 3) {
      const n = [sunk(x, z), sunk(x + 3, z), sunk(x, z + 3), sunk(x + 3, z + 3)].filter(
        Boolean,
      ).length;
      if (n === 4) cells++;
      else if (n === 3) corners++;
    }
  assert.ok(cells > 1000, `${cells} coarse cells under the sea`);
  const indices = geometry.index.array,
    edges = new Map();
  let area = 0;
  for (let i = 0; i < geometry.userData.riverBedIndexCount; i += 3) {
    const [a, b, c] = indices.subarray(i, i + 3);
    const doubled =
      (p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) -
      (p.getY(b) - p.getY(a)) * (p.getX(c) - p.getX(a));
    assert.ok(doubled > 0, "every triangle is non-degenerate and faces upward");
    area += doubled / 2;
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  // The square, less every sunk cell and at most one triangle of each cell sunk at three corners.
  const square = 384 * 384;
  assert.ok(
    area <= square - 9 * cells + 1e-4 && area >= square - 9 * cells - 4.5 * corners - 1e-4,
    `area ${area}, ${cells} cells and ${corners} corners under the sea`,
  );
  for (const [edge, count] of edges) {
    assert.ok(count <= 2);
    if (count === 2) continue;
    const [a, b] = edge.split(":").map(Number);
    assert.ok(
      (Math.abs(p.getX(a)) === 192 && p.getX(a) === p.getX(b)) ||
        (Math.abs(p.getY(a)) === 192 && p.getY(a) === p.getY(b)) ||
        (under(a) && under(b)),
      "only the world boundary and the sea's edge have an unshared edge",
    );
  }
  geometry.dispose();
});

function groundBase() {
  const window = {};
  Function(
    "window",
    readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
  )(window);
  return window.BabelSite.scene.groundHeight;
}

function surface(geometry) {
  // These probes measure the solid bed and its root contacts. The separately
  // marked upper water cap legitimately intercepts a normal top-down ray.
  const bed = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes))
    bed.setAttribute(name, attribute);
  bed.setIndex(geometry.index);
  bed.setDrawRange(0, geometry.userData.riverBedIndexCount ?? geometry.index.count);
  bed.boundingBox = geometry.boundingBox;
  bed.boundingSphere = geometry.boundingSphere;
  const mesh = new Mesh(bed, new MeshStandardMaterial());
  mesh.rotation.x = -Math.PI / 2;
  mesh.updateMatrixWorld(true);
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  return {
    at(x, z) {
      ray.ray.origin.set(x, 50, z);
      return ray.intersectObject(mesh)[0];
    },
    dispose() {
      bed.dispose();
      geometry.dispose();
      mesh.material.dispose();
    },
  };
}

test("the river lowers only its channel and banks: the lantern's footing and the pinned ground beyond keep their heights and shading", () => {
  assert.deepEqual(TREE_FOOTING, { x: ESTATE.tree.x, z: ESTATE.tree.z });
  // The sink prop-scale.js seats the tree with, restated for the bake.
  assert.equal(TREE_SINK, ESTATE.tree.sink);
  // The trunk's base centre, restated where the walk's tree stands (walk.js).
  assert.deepEqual(ESTATE.tree.trunk, TRUNK);
  assert.equal(ESTATE.lantern.offset, 5);
  // The broad course stands back from the lantern's foreground, leaving
  // room for the narrow branch to pass beside the lantern toward the roots.
  const passing = riverAt(LANTERN_FOOT.x, LANTERN_FOOT.z),
    [cx, cz] = riverPoint(RIVER_NEAR);
  assert.ok(Math.abs(passing.s - RIVER_NEAR) < 1e-9);
  assert.ok(passing.d >= 8.5 && passing.d <= 10, `the main course stands back: ${passing.d}`);
  assert.ok(Math.hypot(cx - LANTERN_FOOT.x, cz - LANTERN_FOOT.z) >= 8.5);
  assert.ok(
    (passing.r - RIVER_BED.reach[1]) * RIVER.width > 0.6,
    "the lantern's foot (0.47 about) stands clear of the bank",
  );
  const base = groundBase(),
    original = plainDunes(base),
    restored = createEarthGeometry(base),
    channel = riverChannel(filmHeight(base, true));
  // Vertex normals are normalized in the real material's vertex shader.
  // Include that step before interpolating them across the rendered triangles.
  restored.normalizeNormals();
  const a = surface(original),
    b = surface(restored),
    height = terrainHeight(restored);
  const lamp = estateLantern(),
    foot = a.at(lamp.x, lamp.z).point.y,
    water = foot + RIVER_BED.level;
  const sub = riverBounds();
  const expectedVertices = new Map(),
    bedPosition = restored.attributes.position,
    expectedVertex = (index) => {
      if (!expectedVertices.has(index)) {
        const x = bedPosition.getX(index),
          z = -bedPosition.getY(index),
          before = a.at(x, z).point.y;
        expectedVertices.set(index, [
          x,
          z,
          before + channelCarve(x, z, before, foot) + channel.delta(x, z, before),
        ]);
      }
      return expectedVertices.get(index);
    };
  let footing = 0,
    beyond = 0,
    basin = 0;
  // The lantern now stands outside the main-river survey, so probe its
  // protected footing independently rather than relying on the old proximity.
  for (let x = lamp.x - 0.55; x <= lamp.x + 0.55; x += 0.11)
    for (let z = lamp.z - 0.55; z <= lamp.z + 0.55; z += 0.11) {
      if (Math.hypot(x - lamp.x, z - lamp.z) >= 0.6) continue;
      const before = a.at(x, z),
        after = b.at(x, z);
      assert.ok(Math.abs(before.point.y - after.point.y) < 0.000002, `footing at ${x},${z}`);
      assert.ok(before.normal.angleTo(after.normal) < 0.0001, `footing normal at ${x},${z}`);
      footing++;
    }
  // Across the moved main course and its banks, including the fine grid's
  // west edge, where fewer samples lie in its locally refined basin.
  for (let x = cx - 6; x < cx + 6; x += 0.17)
    for (let z = cz - 6; z < cz + 6; z += 0.17) {
      const r = riverRadius(x, z),
        before = a.at(x, z),
        after = b.at(x, z);
      // The pinned ground a sub-grid cell (0.25, up to 0.35 radii) beyond the river's reach and a fine
      // cell (0.75, up to 0.7 radii) beyond the stream's, whose banks fall with its water toward the
      // roots and so lower to the edge of its reach, all the triangles about it pinned too.
      const pinned =
        r > RIVER_BED.reach[1] + 0.35 &&
        streamRadius(x, z) > STREAMS.bed.reach[1] + 0.7 &&
        [-0.8, 0, 0.8].every((u) => [-0.8, 0, 0.8].every((v) => pinKeep(x + u, z + v) === 0));
      if (Math.hypot(x - lamp.x, z - lamp.z) < 0.6 || pinned) {
        // The lantern's footing, and the pinned ground beyond the river.
        assert.ok(
          Math.abs(before.point.y - after.point.y) < 0.000002,
          `height changed at ${x},${z}`,
        );
        assert.ok(before.normal.angleTo(after.normal) < 0.0001, `shading tilted at ${x},${z}`);
        if (Math.hypot(x - lamp.x, z - lamp.z) < 0.6) footing++;
        else beyond++;
      } else if (
        r < 0.95 &&
        x > sub[0] + 0.3 &&
        x < sub[1] - 0.3 &&
        z > sub[2] + 0.3 &&
        z < sub[3] - 0.3
      ) {
        // In the water, on its sub-grid: the channel's shape (to the sub-grid's linear pieces), below the water.
        // Except across the fold on the inner side of its bend after the lantern (out of
        // every shot's frame), where the nearest stretch of its centreline jumps and
        // the sub-grid's linear pieces cut the crease.
        const here = riverAt(x, z).s,
          fold = [
            [0.3, 0],
            [-0.3, 0],
            [0, 0.3],
            [0, -0.3],
          ].some(([u, v]) => Math.abs(riverAt(x + u, z + v).s - here) > 1);
        // Where the stream pours in, the deeper of the two channels.
        // A deeper bowl is represented by linear triangles, not the analytic
        // curve between vertices. Hold its vertex field and interpolate the
        // actual hit triangle independently, retaining the original tolerance.
        const [v0, v1, v2] = [after.face.a, after.face.b, after.face.c].map(expectedVertex),
          det = (v1[1] - v2[1]) * (v0[0] - v2[0]) + (v2[0] - v1[0]) * (v0[1] - v2[1]),
          w0 = ((v1[1] - v2[1]) * (x - v2[0]) + (v2[0] - v1[0]) * (z - v2[1])) / det,
          w1 = ((v2[1] - v0[1]) * (x - v2[0]) + (v0[0] - v2[0]) * (z - v2[1])) / det,
          expected = w0 * v0[2] + w1 * v1[2] + (1 - w0 - w1) * v2[2];
        if (!fold) assert.ok(Math.abs(after.point.y - expected) < 0.012, `basin at ${x},${z}`);
        // Where the channel is carved in full (it eases out over 2.5 units inside the fine
        // grid's edge, beyond the lantern shots' frames), its bed lies under its water.
        const inside = Math.min(
          x - TREE_FOOTING.x - FINE_WINDOW.x[0],
          TREE_FOOTING.x + FINE_WINDOW.x[1] - x,
          z - TREE_FOOTING.z - FINE_WINDOW.z[0],
          TREE_FOOTING.z + FINE_WINDOW.z[1] - z,
        );
        if (inside > 2.5)
          assert.ok(after.point.y < water, `the river's bed lies under its water at ${x},${z}`);
        assert.ok(
          Math.abs(height(x, z) - after.point.y) < 1e-5,
          "the height sampler reads the basin",
        );
        basin++;
      }
    }
  assert.ok(footing > 30 && beyond > 50 && basin > 200, `${footing} ${beyond} ${basin}`);
  // Deep down its middle, as deep as the shape says.
  assert.ok(Math.abs(b.at(cx, cz).point.y - channel.bed(cx, cz)) < 0.015);
  // The full-course bed also continues beyond the original local refinement.
  const [wx, wz] = RIVER_LINE.find(
    ([x, z]) => x < TREE_FOOTING.x + FINE_WINDOW.x[0] - 6 && Math.hypot(x, z) < 80,
  );
  assert.ok(wx < TREE_FOOTING.x + FINE_WINDOW.x[0] && riverRadius(wx, wz) < 1e-9);
  assert.ok(riverCarve(wx, wz, base(wx, wz), foot) === 0, "the original shallow carve stays local");
  assert.ok(b.at(wx, wz).point.y < a.at(wx, wz).point.y - 0.5, "a real bed now lowers the plain");
  assert.ok(
    channel.water(wx, wz) - b.at(wx, wz).point.y > 1,
    "water has depth outside the old window",
  );
  assert.ok(
    Math.abs(height(wx, wz) - b.at(wx, wz).point.y) < 1e-5,
    "the sampler reads that bed too",
  );
  a.dispose();
  b.dispose();
});

// The authored tree's vertices as the scene seats it: relative to the tree,
// its lowest vertex TREE_SINK below the footing (prop-scale.js).
function authoredRootVertices(tier) {
  const glb = parseGlb(modelBytes("tree", tier));
  const position = readAccessor(glb, glb.json.meshes[0].primitives[0].attributes.POSITION);
  assert.ok(position.array instanceof Int16Array && position.normalized);
  const vertices = [];
  for (let i = 0; i < position.count; i++)
    vertices.push([position.getX(i), position.getY(i), position.getZ(i)]);
  const min = Math.min(...vertices.map((v) => v[1])),
    max = Math.max(...vertices.map((v) => v[1]));
  const scale = (DOOR_HEIGHT * 4.2) / (max - min);
  return vertices.map(([x, y, z]) => [x * scale, (y - min) * scale - TREE_SINK, z * scale]);
}

for (const tier of ["high", "balanced"])
  test(`${tier} actual root ends enter the soil without burying them deeply`, () => {
    const base = groundBase(),
      terrain = surface(createEarthGeometry(base));
    const floor = base(TREE_FOOTING.x, TREE_FOOTING.z),
      vertices = authoredRootVertices(tier);
    for (const [x, z] of [
      [-2.5, 7.2],
      [2, -9],
      [11.5, -1],
      [-3, -1],
      [7, 5],
      [8.8, 3.8],
      [7.3, 6.6],
      [11.9, -1.1],
      [1.4, -9.1],
      [-3.4, 7.4],
    ]) {
      const region = vertices.filter((v) => Math.abs(v[0] - x) < 0.7 && Math.abs(v[2] - z) < 0.7);
      assert.ok(region.length > 0);
      const bottom = Math.min(...region.map((v) => v[1]));
      let overlap = -Infinity;
      for (const v of region.filter((v) => v[1] < bottom + 0.1))
        overlap = Math.max(
          overlap,
          terrain.at(v[0] + TREE_FOOTING.x, v[2] + TREE_FOOTING.z).point.y - floor - v[1],
        );
      // Sunk TREE_SINK, each root end enters the soil, never deeper than 0.2.
      assert.ok(overlap >= 0.05, `${tier} root ${x},${z} enters the soil by only ${overlap}`);
      assert.ok(overlap < 0.2, `${tier} root ${x},${z} buried by ${overlap}`);
    }
    terrain.dispose();
  });

for (const tier of ["high", "balanced"])
  test(`${tier} south-east root spur stays an open aerial root over the knoll`, () => {
    const base = groundBase(),
      terrain = surface(createEarthGeometry(base));
    const floor = base(TREE_FOOTING.x, TREE_FOOTING.z),
      vertices = authoredRootVertices(tier);
    // From where it leaves the trunk's flare to its tip, relative to the tree.
    const [ax, az, bx, bz] = [5.4, -2.8, 8.2, -6.2],
      length = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / length,
      uz = (bz - az) / length;
    let slices = 0;
    for (let s = 0; s <= length; s += 0.25) {
      const cx = ax + ux * s,
        cz = az + uz * s;
      const slice = vertices.filter(
        ([x, y, z]) =>
          y < 3 &&
          Math.abs((x - cx) * ux + (z - cz) * uz) < 0.2 &&
          Math.abs((z - cz) * ux - (x - cx) * uz) < 0.8,
      );
      if (!slice.length) continue;
      const underside = Math.min(...slice.map((v) => v[1]));
      const ground = terrain.at(cx + TREE_FOOTING.x, cz + TREE_FOOTING.z).point.y - floor;
      // Sunk with the tree, it still clears the footing by half a unit or more.
      assert.ok(
        underside > 0.5,
        `${tier} spur underside ${underside} at ${cx},${cz} is not clearly above the footing`,
      );
      assert.ok(
        ground < 0.001,
        `${tier} soil rises above the footing under the spur at ${cx},${cz}`,
      );
      assert.ok(underside - ground > 0.9, `${tier} spur meets the soil at ${cx},${cz}`);
      slices++;
    }
    assert.ok(slices >= 12, `the spur is measured along its whole length (${slices} slices)`);
    terrain.dispose();
  });

// The rendered terrain's steepest triangle where the supports raise any corner.
function steepestLift(geometry) {
  const p = geometry.attributes.position,
    index = geometry.index.array,
    lift = terrainLift(geometry);
  let steepest = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]].map((k) => [
      p.getX(k),
      -p.getY(k),
      p.getZ(k),
    ]);
    if (![a, b, c].some(([x, z]) => lift(x, z) > 0.01)) continue;
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    const gx = ((b[2] - a[2]) * (c[1] - a[1]) - (c[2] - a[2]) * (b[1] - a[1])) / det;
    const gz = ((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / det;
    steepest = Math.max(steepest, Math.hypot(gx, gz));
  }
  return steepest;
}

test("the knoll: soil rises toward the footing where the roots touch down, with relief and crook hollows, never a level plate", () => {
  const base = groundBase(),
    floor = base(TREE_FOOTING.x, TREE_FOOTING.z);
  const trunkX = TREE_FOOTING.x + TRUNK[0],
    trunkZ = TREE_FOOTING.z + TRUNK[1];
  const relief = ROOT_RELIEF.octaves.reduce((sum, [, amplitude]) => sum + amplitude, 0),
    hollow = ROOT_HOLLOWS.reduce((sum, [, , , depth]) => sum + depth, 0);
  let knollArea = 0,
    lipArea = 0,
    slope = 0,
    lipSlope = 0;
  const height = (x, z) => rootSupportHeight(x, z, base);
  const supports = (x, z) => rootSupportHeight(x, z, base, false);
  for (let x = 35; x < 80; x += 0.25)
    for (let z = 15; z < 60; z += 0.25) {
      const [b, knoll, shape, lip, channel] = rootSupportLifts(x, z, base);
      assert.equal(b, base(x, z));
      assert.ok(Math.abs(height(x, z) - (b + knoll + shape + lip + channel)) < 1e-12);
      // The river and the stream only lower, and only within their reach.
      assert.ok(
        channel <= 0 &&
          (channel === 0 ||
            riverRadius(x, z) < RIVER_BED.reach[1] ||
            streamRadius(x, z) < STREAMS.bed.reach[1]),
        `${x},${z}`,
      );
      // The knoll only fills: up to the footing, a little more toward the
      // trunk collar (its dome), never above.
      assert.ok(knoll >= 0, `${x},${z}`);
      assert.ok(
        b + knoll <= Math.max(b, floor + ROOT_KNOLL.dome[0]) + 1e-9,
        `knoll above the footing at ${x},${z}`,
      );
      // The relief and hollows stay small; a lip is a lip, not a berm.
      assert.ok(Math.abs(shape) <= relief + hollow, `${x},${z}`);
      assert.ok(lip >= -1e-12 && lip <= 0.2, `${x},${z}`);
      if (knoll > 0.01) knollArea += 0.0625;
      if (lip > 0.01) lipArea += 0.0625;
      if (supports(x, z) !== b)
        slope = Math.max(
          slope,
          Math.hypot(
            height(x + 0.25, z) - height(x - 0.25, z),
            height(x, z + 0.25) - height(x, z - 0.25),
          ) / 0.5,
        );
      // Everything falls off C1, never in a hard rim at a support's boundary.
      if (supports(x, z) === b) {
        assert.ok(Math.abs(supports(x + 0.001, z) - base(x + 0.001, z)) < 0.00002);
        assert.ok(Math.abs(supports(x, z + 0.001) - base(x, z + 0.001)) < 0.00002);
      }
      if (lip > 0.01)
        lipSlope = Math.max(
          lipSlope,
          Math.hypot(
            rootBankLift(x + 0.05, z) - rootBankLift(x - 0.05, z),
            rootBankLift(x, z + 0.05) - rootBankLift(x, z - 0.05),
          ) / 0.1,
        );
    }
  assert.ok(knollArea > 100 && knollArea < 600, `knoll area is ${knollArea}`);
  assert.ok(lipArea > 1 && lipArea < 15, `lip area is ${lipArea}: entry lips, not banks`);
  assert.ok(lipSlope <= 1.2, `a lip's own slope reaches ${lipSlope}`);
  assert.ok(slope <= 1.2, `terrain slope reaches ${slope} in the supports`);
  const geometry = createEarthGeometry(base),
    rendered = steepestLift(geometry);
  geometry.dispose();
  assert.ok(rendered <= 1.25, `rendered terrain slope reaches ${rendered} in the supports`);
  // Never a level plate: about the trunk, away from the pinned ground and
  // the roots, the soil undulates.
  const probe = rootProbe(treeMesh("high")),
    open = [];
  for (let r = 2.5; r <= 9; r += 0.5)
    for (let a = 0; a < 360; a += 3) {
      const x = trunkX + r * Math.cos((a * Math.PI) / 180),
        z = trunkZ + r * Math.sin((a * Math.PI) / 180),
        soil = supports(x, z) - floor;
      if (pinKeep(x, z) < 1) continue;
      if (probe(x - TREE_FOOTING.x, z - TREE_FOOTING.z, soil - 0.5, soil + 1.5) < Infinity)
        continue;
      open.push(soil);
    }
  const level = open.filter((soil) => Math.abs(soil) < 0.01).length / open.length;
  assert.ok(
    open.length > 500 && level < 0.35,
    `${(level * 100).toFixed(1)}% of ${open.length} open points level`,
  );
  // The knoll holds where the east and north-east roots touch down and gives
  // way between and beyond them.
  for (const [x, z] of [
    [11, -1.75],
    [8.5, 3.2],
    [7, 4.9],
  ])
    assert.equal(
      knollWeight(x - TRUNK[0], z - TRUNK[1], TREE_FOOTING.x + x, TREE_FOOTING.z + z),
      1,
    );
  for (const [x, z] of [
    [16, 6],
    [21, -2],
    [-9, 3],
  ])
    assert.ok(
      knollWeight(x - TRUNK[0], z - TRUNK[1], TREE_FOOTING.x + x, TREE_FOOTING.z + z) < 0.5,
    );
  // The pinned ground takes nothing of the knoll, the relief or the lips:
  // within PIN_KEEP of the lantern, the river's banks, and beyond each
  // drip-line puddle's radius. Only the river's own channel lowers it.
  for (let a = 0; a < 6.3; a += 0.1)
    for (const r of [0, 1, 2, PIN_KEEP.lantern]) {
      const x = LANTERN_FOOT.x + r * Math.cos(a),
        z = LANTERN_FOOT.z + r * Math.sin(a);
      const [b, knoll, relief, lip, channel] = rootSupportLifts(x, z, base, false);
      assert.ok(
        Math.abs(knoll) + Math.abs(relief) + Math.abs(lip) < 1e-12,
        `lantern clearing raised at ${x},${z}`,
      );
      assert.equal(supports(x, z), b + channel);
    }
  // So does the river's whole bank about where it passes the lantern.
  for (let along = -8; along <= 8; along += 0.5)
    for (const out of [-1, -0.5, 0, 0.5, 1]) {
      const [px, pz, fx, fz] = riverPoint(RIVER_NEAR + along),
        x = px - fz * out * RIVER.width * RIVER_BED.reach[1],
        z = pz + fx * out * RIVER.width * RIVER_BED.reach[1];
      const [, knoll, relief, lip] = rootSupportLifts(x, z, base, false);
      assert.ok(
        Math.abs(knoll) + Math.abs(relief) + Math.abs(lip) < 1e-12,
        `bank raised at ${x},${z}`,
      );
    }
  // The drip-line puddles and Portrait's foreground puddle keep their ground
  // and gain no rim: untouched to half a unit beyond their edge, at most a
  // trace at three quarters. The river's bank never reaches into them (its
  // reach may come near Portrait's), and only the river lowers their margin.
  for (const zone of SLATE_PUDDLES.zones) {
    const p = estatePoint(zone.anchor, zone.deg, zone.dist);
    for (let a = 0; a < 6.3; a += 0.05)
      for (const r of [0, zone.radius / 2, zone.radius, zone.radius + 0.5, zone.radius + 0.75]) {
        const x = p.x + r * Math.cos(a),
          z = p.z + r * Math.sin(a),
          channel = rootSupportLifts(x, z, base)[4];
        assert.ok(channel === 0 || r > zone.radius, `the river reaches into a puddle at ${x},${z}`);
        if (r <= zone.radius + 0.5)
          assert.equal(height(x, z), base(x, z) + channel, `drip-line puddle raised at ${x},${z}`);
        else
          assert.ok(
            Math.abs(height(x, z) - channel - base(x, z)) < 0.005,
            `drip-line puddle rim at ${x},${z}`,
          );
      }
  }
  // Under the south-east spur the knoll keeps SPUR's depth below the footing
  // (where the dune is no lower, the soil stays as it was): never above it.
  const [ax, az, bx, bz, , , depth] = SPUR;
  for (let t = 0; t <= 1; t += 0.05) {
    const x = TREE_FOOTING.x + ax + (bx - ax) * t,
      z = TREE_FOOTING.z + az + (bz - az) * t,
      [b, knoll, shape] = rootSupportLifts(x, z, base);
    assert.ok(supports(x, z) - floor < 0.001, `soil under the spur at ${x},${z}`);
    assert.ok(b + knoll <= Math.max(b, floor - depth) + 1e-9 && shape <= 0, `${x},${z}`);
  }
  // The relief is seeded and deterministic.
  assert.equal(reliefNoise(60.3, 31.7), reliefNoise(60.3, 31.7));
  assert.ok(Math.abs(reliefNoise(60.3, 31.7)) <= relief);
});

test("root contact shading is neutral away from the roots and settles the soil about the trunk", () => {
  const base = groundBase(),
    geometry = createEarthGeometry(base),
    shade = geometry.attributes.slateRoot;
  assert.equal(shade.itemSize, 4);
  assert.equal(shade.count, geometry.attributes.position.count);
  const p = geometry.attributes.position,
    surfaceKind = geometry.attributes.slateRiverSurface,
    lift = terrainLift(geometry);
  let near = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) - TREE_FOOTING.x,
      z = -p.getY(i) - TREE_FOOTING.z;
    const [vx, vz, contact, open] = [shade.getX(i), shade.getY(i), shade.getZ(i), shade.getW(i)];
    assert.ok(Number.isFinite(vx + vz + contact + open));
    assert.ok(contact >= 0 && contact <= 1 && open >= 0 && open <= 1);
    if (surfaceKind.getX(i)) {
      assert.deepEqual([contact, open], [0, 1], "water never acquires root-contact shading");
      continue;
    }
    if (Math.hypot(x - TRUNK[0], z - TRUNK[1]) > 20) {
      assert.deepEqual([contact, open], [0, 1], "neutral away from the roots");
      // Nothing lifts there; only the river's channel may lower it.
      const at = lift(p.getX(i), -p.getY(i)),
        radius = riverRadius(p.getX(i), -p.getY(i));
      // Constrained bank cuts round their x/z on steep coastal triangles.
      // The resulting Float32 plane residue is under 0.00003 units and is
      // limited to the reach boundary; dry ground keeps its stricter check.
      const roundedBank = Math.abs(radius - RIVER_BED.reach[1]) < 3e-6 && Math.abs(at) < 3e-5;
      assert.ok(
        Math.abs(at) < 1e-5 || roundedBank || (at < 0 && radius < RIVER_BED.reach[1] + 0.35),
        `${at} at ${p.getX(i)},${-p.getY(i)}`,
      );
    }
    if (Math.hypot(x - TRUNK[0], z - TRUNK[1]) < 3) {
      assert.equal(open, 0, "the soil about the trunk is settled");
      near++;
    }
  }
  assert.ok(near > 20);
  // The rendered lift: the terrain above its lift-free surface, at vertices and between them.
  const flat = surface(plainDunes(base)),
    raised = surface(createEarthGeometry(base));
  // This former bank sample now lies inside the relocated river. Its solid
  // triangle must follow the channel's carve, rather than the old dry height.
  const sx = 43.60342025756836,
    sz = 23.25,
    hit = raised.at(sx, sz),
    channel = riverChannel(filmHeight(base, true)),
    foot = flat.at(LANTERN_FOOT.x, LANTERN_FOOT.z).point.y,
    corners = [hit.face.a, hit.face.b, hit.face.c].map((i) => {
      const x = p.getX(i),
        z = -p.getY(i),
        before = flat.at(x, z).point.y;
      return [x, z, before + channelCarve(x, z, before, foot) + channel.delta(x, z, before)];
    }),
    [v0, v1, v2] = corners,
    det = (v1[1] - v2[1]) * (v0[0] - v2[0]) + (v2[0] - v1[0]) * (v0[1] - v2[1]),
    w0 = ((v1[1] - v2[1]) * (sx - v2[0]) + (v2[0] - v1[0]) * (sz - v2[1])) / det,
    w1 = ((v2[1] - v0[1]) * (sx - v2[0]) + (v0[0] - v2[0]) * (sz - v2[1])) / det,
    expectedBed = w0 * v0[2] + w1 * v1[2] + (1 - w0 - w1) * v2[2];
  assert.ok(riverRadius(sx, sz) < 1, "the former fringe now lies in the main channel");
  assert.ok(hit.point.y < channel.water(sx, sz) - 0.5, "a real bed lies below its water");
  assert.ok(Math.abs(hit.point.y - expectedBed) < 2e-6, "the rendered triangle follows the carve");
  assert.ok(Math.abs(terrainHeight(geometry)(sx, sz) - hit.point.y) < 2e-6);
  // The dry interpolation fringe beyond the river remains untouched.
  assert.ok(Math.abs(raised.at(47.25, 12).point.y - flat.at(47.25, 12).point.y) < 2e-6);
  let lifted = 0;
  for (let x = TREE_FOOTING.x - 8; x < TREE_FOOTING.x + 14.5; x += 0.61)
    for (let z = TREE_FOOTING.z - 12; z < TREE_FOOTING.z + 12; z += 0.53) {
      const expected = raised.at(x, z).point.y - flat.at(x, z).point.y;
      assert.ok(
        Math.abs(lift(x, z) - expected) < 1e-4,
        `lift at ${x},${z}: ${lift(x, z)} vs ${expected}`,
      );
      if (expected > 0.1) lifted++;
    }
  assert.ok(lifted > 200, `${lifted} lifted samples`);
  flat.dispose();
  raised.dispose();
  // A root end in full contact: the line passes through it. Its contact
  // strength follows the real footprint (ROOT_SHADE's cut), which on both
  // variants ends a few tenths short of the centreline's tip: full half a unit
  // in, still strong at the tip.
  const [vx, vz, contact] = rootShade(12.1, -1.1, 0);
  assert.ok(Math.hypot(vx, vz) < 0.01 && contact > 0.6, `${contact}`);
  assert.ok(rootShade(11.6, -1.15, 0)[2] > 0.9);
  // Where a centreline runs over open soil, the contact is cut: the east (L2)
  // root and the spur arch a unit or more above the soil near the trunk (the
  // mesh's footprint lies far from their lines there). Where the sunk south
  // (L0) and east roots come down within half a unit of the soil, only a
  // faint crease shows.
  for (const [x, z] of [
    [6, -1.6],
    [7.3, -1.6],
    [5.4, -2.8],
  ])
    assert.equal(rootShade(x, z, 0)[2], 0, `${x},${z}`);
  for (const [x, z] of [
    [3.1, -5.5],
    [3.3, -4.3],
    [8.5, -1.7],
  ])
    assert.ok(rootShade(x, z, 0)[2] < 0.35, `${x},${z}`);
  // The aerial spur only takes a soft shade, never a contact line.
  assert.ok(rootShade(7.9, -6, 0)[2] < 0.4);
  // The puddles never take settled soil (it would dry them).
  for (const zone of SLATE_PUDDLES.zones) {
    const q = estatePoint(zone.anchor, zone.deg, zone.dist);
    assert.equal(rootShade(q.x - TREE_FOOTING.x, q.z - TREE_FOOTING.z, 0)[3], 1);
  }
  geometry.dispose();
});

const SLATE_CHUNKS = {
  vertexShader: "#include <begin_vertex>",
  fragmentShader: [
    "#include <map_fragment>",
    "#include <roughnessmap_fragment>",
    "#include <normal_fragment_maps>",
    "#include <lights_fragment_end>",
    "#include <fog_fragment>",
  ].join("\n"),
};
// Three's own physical program, as onBeforeCompile receives it.
const PHYSICAL = () => ({
  uniforms: {},
  vertexShader: ShaderLib.physical.vertexShader,
  fragmentShader: ShaderLib.physical.fragmentShader,
});
const count = (text, pattern) => text.split(pattern).length - 1;

test("the lazy ground shading extends only the slate's program, under its own key, with the puddle mirror and the root shading", () => {
  const material = new MeshStandardMaterial(),
    detail = { isTexture: true };
  const compile = (...args) => {
    configureGroundShading(material, ...args);
    const shader = PHYSICAL();
    material.onBeforeCompile(shader);
    return { key: material.customProgramCacheKey(), ...shader };
  };
  const cases = [
    [[true, { detail }], "moonlit-slate-v3", true],
    [[true], "moonlit-slate-v3-p", false],
    [[false, { detail }], "ground-baseline", null],
  ];
  for (const [args, key, authored] of cases) {
    const before = compile(...args);
    material.userData.slateRoot = shadeSlateGround;
    const after = compile(...args);
    delete material.userData.slateRoot;
    assert.equal(before.key, key);
    if (authored === null) {
      // Other grounds never take it: same key, same program.
      assert.deepEqual(after, before, key);
      continue;
    }
    assert.equal(after.key, `${key}+root`);
    const vertex = after.vertexShader,
      fragment = after.fragmentShader;
    assert.equal(before.fragmentShader.includes("vSlateRoot"), false);
    // The root attributes: the contact vector, strength and settled soil, the
    // baked occlusion, and the soil's cavity (POOL_FIELD).
    assert.match(
      vertex,
      /^attribute vec4 slateRoot;\nattribute vec3 slateShade;\nattribute float slatePool;\nvarying vec4 vSlateRoot;\nvarying vec3 vSlateShade;\nvarying float vSlatePool;\n/,
    );
    assert.match(
      vertex,
      /vSlateRoot = slateRoot;\nvSlateShade = slateShade;\nvSlatePool = slatePool;/,
    );
    assert.match(
      fragment,
      /^varying vec4 vSlateRoot;\nvarying vec3 vSlateShade;\nvarying float vSlatePool;\nuniform vec3 slateKeyView;\n/,
    );
    // Rain in the soil's low spots: standing water (a puddle, before the lantern
    // puddle is taken), wet mud about it and drier crests, clear of the clearing;
    // the trunk darkens the water's mirror.
    const P = SLATE_SOIL.pool;
    assert.ok(
      fragment.includes(
        `float slatePoolW = smoothstep(${P.water[0]}, ${P.water[1]}, slatePoolDepth)*(1.0-slateDry)*(1.0-slateKeep);`,
      ),
    );
    assert.ok(
      fragment.indexOf("slatePuddle = max(slatePuddle, slatePoolW);") <
        fragment.indexOf("float slateLanternPuddle ="),
    );
    assert.match(fragment, /slateWet = max\(slateWet\*\(1\.0-[\d.]+\*slateCrest\), slateMud\);/);
    assert.match(fragment, /slateWaterVeil = max\(/);
    // The square grit is gone: the close soil's grit map (mud-ground.js SLATE_CLOSE) holds it.
    assert.doesNotMatch(fragment, /slateGrit[N1-9C]/);
    assert.match(
      fragment,
      /roughnessFactor = mix\(roughnessFactor, [\d.]+, slateMud\*\(1\.0-slatePuddle\)\);/,
    );
    // The root contact's damp soil is mud too.
    assert.ok(fragment.includes(`slateMud = max(slateMud, ${SLATE_SOIL.damp.mud}*slateDamp);`));
    // The water's mirror sees only the sky the tree leaves open.
    assert.match(fragment, /slateSkyVis = 1\.0-slateSky;/);
    // In the lantern clearing (1.9-2.4 about the lantern) the earlier terms stay exactly as they were.
    assert.match(
      fragment,
      /float slateKeepAt\(vec2 p\) \{ return 1\.0 - smoothstep\(1\.9, 2\.4, length\(p - vec2\(50\.92,33\.36\)\)\); \}/,
    );
    assert.match(
      fragment,
      /slateDry = max\(slateDry, mix\(0\.15\*slateSettle, 1\.0-vSlateRoot\.w, slateKeep\)\);\s*float slateWet = /,
    );
    assert.match(
      fragment,
      /diffuseColor\.rgb \*= 1\.0 - 0\.35\*vSlateRoot\.z\*\(1\.0-smoothstep\(\.3, 1\.0, slateU\)\)\*slateContactGain\*slateKeep;/,
    );
    // The origin-centred tree contact (slot 0) gives way to the root lines, but in the clearing.
    assert.match(
      fragment,
      /slateContacts\[i\]\.w\*\(i > 0 \? 1\.0 : slateKeep\)\*\(i < 2 \? 1\.0 : slateRockContact\)/,
    );
    // One branch around the root block, after the contacts; a crease along each root line.
    assert.match(
      fragment,
      /diffuseColor\.rgb \*= 1\.0 - slateAo\*slateContactGain;\nif \(vSlateShade\.x \+ vSlateShade\.y \+ vSlateShade\.z \+ vSlateRoot\.z > 0\.0\) \{/,
    );
    assert.match(
      fragment,
      /float slateCrease = vSlateRoot\.z\/\(1\.0\+6\.0\*slateU\*slateU\)\*slateGuard;/,
    );
    // The baked key occlusion only where no shadow map does (contact gain 1: shadows off).
    assert.match(fragment, /\*clamp\(\(slateContactGain-\.6\)\*2\.5, 0\.0, 1\.0\)/);
    // Each direct light is dimmed by the occlusion (the key by direction among the
    // directional lights, so the crown's point light never takes the key's term;
    // the lantern by colour, by its own baked shadows and a share of the creases).
    assert.match(
      fragment,
      /if \(slateDirectional && dot\(L, slateKeyView\) > \.9995\) return 1\.0 - slateKeyOcc;/,
    );
    assert.ok(
      fragment.includes("if (C.b < .4*C.r) return 1.0 - slateLampOcc;") &&
        fragment.includes(
          `slateLampOcc = clamp(max(vSlateShade.z, ${SLATE_SOIL.occlusion.lantern}*slateCrease), 0.0, 1.0)*slateGuard;`,
        ),
    );
    assert.match(fragment, /#undef RE_Direct\n#define RE_Direct RE_Direct_Slate/);
    assert.ok(
      fragment.indexOf("#define RE_Direct RE_Direct_Slate") >
        fragment.indexOf("#define RE_Direct\t\t\t\tRE_Direct_Physical"),
    );
    // The root occlusion wraps the film ground's own balance of the lights.
    assert.ok(
      fragment.indexOf("#define RE_Direct RE_Direct_Slate") >
        fragment.indexOf("#define RE_Direct RE_Direct_Moonlit"),
    );
    assert.match(fragment, /RE_Direct_Moonlit\(slateLight, geometryPosition,/);
    assert.equal(fragment.includes("slateLight.color *= 1.2;"), false);
    // Occluded sky light and reflections; damp soil in the creases and the cavity only.
    assert.match(
      fragment,
      /reflectedLight\.indirectSpecular \*= \.18;\s*reflectedLight\.indirectSpecular \*= 1\.0-slateSky;/,
    );
    assert.match(
      fragment,
      /reflectedLight\.indirectDiffuse \*= vec3\(1\.14, 1\.19, 1\.25\);\nreflectedLight\.indirectDiffuse \*= 1\.0-0\.75\*slateSky;\n#include <aomap_fragment>/,
    );
    assert.match(fragment, /roughnessFactor = mix\(roughnessFactor, 0\.55, slateDamp\);/);
    // Only the authored maps' soil follows the cracks, with a crumbly grain.
    assert.equal(
      /slateSettle = slateSettleAt\(vSlateRoot\.w, slateDepth\);\nfloat slateGrain/.test(fragment),
      authored,
    );
    assert.equal(
      fragment.includes(
        "*slatePuddle)*(1.-mix(0.15*slateSettle, 0.5*(1.-vSlateRoot.w), slateKeep)), mix(slateNA.z",
      ),
      authored,
    );
    assert.equal(
      fragment.includes("slateDepth = slateH;\nslateKeep = slateKeepAt(vMudWorld.xz);"),
      !authored,
    );
    // Every root term reads the attributes; where they are neutral (x, y, 0, 1 and 0, 0, 0) nothing changes.
    assert.equal(count(fragment, "vSlateRoot"), authored ? 9 : 7);
    assert.equal(count(fragment, "vSlateShade"), 7);
    // The puddle mirror: its own list, independent of the roots.
    assert.match(fragment, /^uniform vec4 slateDrip, slateFlame;\n[\s\S]*\n#define STANDARD/m);
    assert.match(fragment, /float slateLevel;\nfloat slatePuddle = slateShoreAt\(slateLevel=/);
    // No ripple turns the mirrored ray into the water, where the sky's capture is dark ground.
    assert.match(
      fragment,
      /if \(slateCoastStudy > \.5\) slateR\.y = abs\(slateR\.y\);\s*else \{ float slateLow = 0\.65\*slateV\.y,/,
    );
    // In a shot with soft water edges the mirrored sky stays under the sky itself (mud-ground.js slateSkyCalm()).
    assert.ok(fragment.includes("slateSkyW = slateSkyCalm(slateSkyW*slateF)/slateF;"));
    // Inside the puddle zones the grazing sky sheen and the wet sheen give way
    // to the mirror; beyond them (slateZoneW 0) every earlier term stays.
    assert.match(fragment, /slateZoneW = smoothstep\(0\.0, \.04, slateLevel\+slateH\);/);
    assert.match(
      fragment,
      /slateWaterCover \*= 1\.0-slatePuddle\*slateZoneW;\nvec3 slateWaterRefl =/,
      "the water film's and the puddles' mirror give way to the zone's own",
    );
    // The zone's mirror shows the night sky (the environment), at its sharpest in
    // still water and a little rough where the currents move it (slateRough,
    // RIVER_RIPPLE.rough), brighter in a lightning flash away from the text
    // (film-light.js FLASH_GROUND), and the old horizon, fog and zenith sky only
    // without it.
    assert.match(
      fragment,
      /#ifdef USE_ENVMAP\s*float slateEnvRough = [\d.]+\*slateRough\+[\d.]+\*slateRoughT;\s*if \(slateCoastStudy > \.5\) slateEnvRough = max\([^;]+;\s*slateEnvRough = max\(slateEnvRough, 0\.25\*slateSoft\);\s*vec3 slateSkyW = textureCubeUV\(envMap, slateR, slateEnvRough\)\.rgb\*envMapIntensity\*[\d.]+\*\(babelFlash\.y > 0\.0 \? 1\.0\+babelFlash\.y\*\(1\.0-slateBehindText\(\)\) : 1\.0\);\s*if \(slateCoastStudy > \.5\) slateSkyW \*= vec3\([^)]+\);\s*#else\s*vec3 slateSkyW = mix\(/,
    );
    assert.match(fragment, /slatePuddle = mix\(slatePuddle, smoothstep\([^;]*\), slateZoneW\);/);
    assert.match(
      fragment,
      /float slateWater = slatePuddle\*slateZoneW;\n#ifdef SLATE_LITE\n[^\n]*\nif \(slateRiverR >= 1\.1 && slateStreamQ\.x <= 0\.0\) slateWater = 0\.0;\n#endif\nif \(slateWater > 0\.0\) \{/,
      "the lite ground's still pools keep no mirror",
    );
    assert.match(
      fragment,
      /reflectedLight\.directSpecular \*= mix\(1\.0, 0\.22, slateLanternPuddle\);/,
      "only the lantern puddle gives up its GGX lobe",
    );
    // The water normal (undulation and drips) is paid only in the water, after the lights.
    assert.ok(
      fragment.indexOf("vec3 slateN = normalize(normal*mat3(viewMatrix))") >
        fragment.indexOf("if (slateWater > 0.0) {"),
    );
    assert.ok(
      fragment.indexOf("if (slateWater > 0.0) {") <
        fragment.indexOf("reflectedLight.indirectDiffuse *= 1.0-0.75*slateSky;"),
    );
    // The optional photographic rock adds four guarded lookups (its albedo and
    // detail, two turned lookups each); the water continues to read the
    // existing environment cube without another pass.
    assert.equal(
      count(fragment, "texture2D("),
      count(before.fragmentShader, "texture2D(") + 4 * Number(Boolean(after.uniforms.coastAlbedo)),
    );
    assert.equal(count(vertex, "texture2D("), count(before.vertexShader, "texture2D("));
    // The tree in the water: its trunk tapering to the crotch and two limbs leaning
    // apart above it, its edges soft (never under 1.5 pixels, softer the farther the
    // tree stands from the water), never a box with level ends.
    const { tree } = PUDDLE_MIRROR;
    assert.ok(tree.radius[1] < tree.radius[0] && tree.lean[1] > 0 && tree.top[1] > tree.crotch[1]);
    assert.ok(
      fragment.includes(
        "float slateTS = max(0.3+0.02*slateT, 1.5*slatePx*(slateView+slateT));\n    slateTrunk = max(max((1.0-smoothstep(-slateTS, slateTS, slateTD-mix(2.4, 1.9, clamp(slateTH/11.5, 0.0, 1.0))))",
      ),
    );
    assert.ok(fragment.includes("abs(slateTD-1.1-0.55*max(slateTH-7.5, 0.0))"));
    // The river's current: ripples drawn out along the flow, drifting downstream
    // at the full river's physical speed on the drips' clock (the same uniform, so they hold as the
    // drips do), easing out toward the shore; the finer octave fades out
    // before it aliases.
    assert.match(
      fragment,
      /^uniform vec4 slateDrip, slateFlame;\nuniform float slateFlow, slateCoastStudy;\n/m,
    );
    assert.ok(
      fragment.includes(
        `vec2 slateFU = vec2(slateRiverQ.y+slateFlow*${RIVER_CHANNEL.speed}, slateRiverQ.z);`,
      ),
    );
    assert.ok(
      fragment.includes(
        "float slateFS = 1.0-smoothstep(.8, 1.1, slateRiverR);\n      slateGC = (slateRiverDir*slateFG.x+slateFX*slateFG.y)*slateFS*mix(1.,3.,vSlateRiverSurface.x);\n      slateGS = (slateRiverDir*slateFC.x+slateFX*slateFC.y)*slateFS;",
      ),
    );
    assert.match(fragment, /\*smoothstep\(1\.5, 3\.0, [\d.]+\/slateFP\);/);
    // Every shot fades the ripples by the ground a pixel covers; the lantern's glints keep their own reach.
    assert.match(
      fragment,
      /float slateFPG = slateFP;\s*\{ slateFP = max\(slateFP, 1\.5\*length\(fwidth\(vMudWorld\.xz\)\)\);/,
    );
    assert.match(fragment, /slateGR = smoothstep\(1\.5, 3\.0, [\d.]+\/slateFPG\);/);
    // The stream's steeper ripples ease into the river's where it pours in, and the
    // lantern's image takes none of the currents' tilt up or down, which would break
    // it into stacked strips: it sways across the view with the river's coarse
    // ripples alone (RIVER_RIPPLE.sway, slateGS); the sky keeps their whole tilt.
    assert.ok(
      fragment.includes(
        `*slateStreamQ.x*mix(${RIVER_RIPPLE.mouth}, 1.0, slateShoal)*mix(1.0, ${STREAMS.calm.ripple}, slateStreamCalm);`,
      ),
    );
    assert.ok(
      fragment.includes(
        `float slateStreamCalm = smoothstep(${STREAMS.calm.from}, ${STREAMS.calm.from + STREAMS.calm.span}, slateStreamQ.y);`,
      ),
    );
    assert.ok(
      fragment.includes(
        `slateFoam *= mix(${STREAMS.foam.plume.toFixed(1)}, 1.0, slateShoal)*mix(1.0, ${STREAMS.calm.foam}, slateStreamCalm);`,
      ),
    );
    assert.ok(RIVER_RIPPLE.sway > 1 && RIVER_RIPPLE.sway <= 4);
    // A flatter view sways a small, far image as much as a near one (RIVER_RIPPLE.swayLow),
    // and dims its level roof underside alike.
    assert.ok(RIVER_RIPPLE.swayLow[0] > 0 && RIVER_RIPPLE.swayLow[1] > 1);
    assert.ok(
      fragment.includes(
        `slateSWG = clamp(${RIVER_RIPPLE.swayLow[0]}/max(slateV.y, .02), 1.0, ${RIVER_RIPPLE.swayLow[1].toFixed(1)});`,
      ),
    );
    assert.ok(fragment.includes("*slateSWG*dot(slateGS, slateSide)*slateSide;"));
    assert.ok(fragment.includes("/slateSWG*exp(-pow2((ly-1.49)/(.02+slateAA.y)))"));
    // The stream's white water drifts at STREAMS.foam.drift of its current, as the
    // leaves on it do, so its thin lace travels downstream from frame to frame
    // rather than re-forming every frame; its ripples keep the whole current.
    assert.ok(STREAMS.foam.drift >= 0.4 && STREAMS.foam.drift < 1);
    assert.ok(
      fragment.includes(
        `vec2 slateSU = vec2(slateStreamQ.y-slateFlow*${STREAMS.flow * STREAMS.foam.drift}, slateStreamQ.z*slateStreamQ.w), slateSF = `,
      ),
    );
    assert.ok(
      fragment.includes(
        `vec2 slateSU = vec2(slateStreamQ.y-slateFlow*${STREAMS.flow}, slateStreamQ.z*slateStreamQ.w);`,
      ),
    );
    // It runs toward its head, so the stones' wakes trail that way (against the course).
    assert.equal(fragment.match(/float slateSA = -dot\(slateSO, slateStreamDir\)/g).length, 4);
    // Its white water breaks in a band where it leaves the river, not out in the river.
    assert.ok(
      fragment.includes(
        `${STREAMS.foam.mouth.toFixed(1)}*smoothstep(0.7, 1.0, slateRiverR)*(1.0-smoothstep(1.0, 1.9, slateRiverR))`,
      ),
    );
    // One sheet of water: the actual depth eases the shallow stream's shading
    // into the deep river, independently of its distance from the centreline.
    assert.ok(
      fragment.includes(
        `slateShoal=1.-smoothstep(${STREAMS.confluence.map((v) => v.toFixed(1)).join(",")},vSlateRiverSurface.y);slateCapStream=slateShoal*(1.-smoothstep(${STREAMS.bed.reach.join(",")},slateStreamR));`,
      ),
    );
    assert.ok(
      fragment.includes(
        "diffuseColor.rgb=mix(diffuseColor.rgb,slateStreamC,slateCapStream);roughnessFactor=mix(roughnessFactor,slateStreamRF,slateCapStream);",
      ),
    );
    // The moving water softens the moon's shadow on it (mud-ground.js slateShadow()), as all wet
    // ground does in a shot with soft water edges.
    assert.ok(fragment.includes("slateShadowWater = max(slateLanternPuddle, slateSoft*slateWet);"));
    const sway = fragment.indexOf(
      `vec2 slateGI = slateG+${RIVER_RIPPLE.sway.toFixed(1)}*slateSWG*dot(slateGS, slateSide)*slateSide;\n    slateNI = normalize(mix(slateN, normalize(vec3(-slateGI.x, 1.0, -slateGI.y)), slateDeep));`,
    );
    assert.ok(
      sway > 0 && sway < fragment.indexOf("slateG += slateGC+slateGT;"),
      "the image takes no current's tilt but the sway",
    );
    // The moving water mirrors the sky a little rough, so the sky's fine strokes swept
    // by its ripples never draw closed contour rings; still puddles mirror it sharp.
    assert.ok(RIVER_RIPPLE.rough >= 0.1 && RIVER_RIPPLE.rough <= 0.2);
    assert.ok(
      fragment.includes(
        `float slateEnvRough = ${RIVER_RIPPLE.rough}*slateRough+${RIVER_RIPPLE.roughTilt}*slateRoughT;`,
      ),
    );
    assert.ok(fragment.includes("textureCubeUV(envMap, slateR, slateEnvRough).rgb"));
    assert.ok(fragment.includes("slateRough = slateFS;"));
    assert.ok(fragment.includes("slateRough = max(slateRough, slateStreamQ.x);"));
    // Where the stream's ripples are steepest (where it pours in) it mirrors the sky up
    // to RIVER_RIPPLE.roughTilt rougher, so its steep ripples draw no crisp rings there.
    assert.ok(RIVER_RIPPLE.roughTilt > 0 && RIVER_RIPPLE.roughTilt <= 0.4);
    assert.ok(fragment.includes("slateRoughT = min(length(slateSG)/.08, 1.0)*slateStreamQ.x;"));
    // The image's silhouette eases each step of its width, so its eave is never a
    // rectangular tab; its lit posts and roof fade at the cage's edge rather than stop
    // at a line; the roof's lit underside is dimmed (LANTERN_IMAGE.round, roof).
    assert.ok(fragment.includes(`float slateHR = ${LANTERN_IMAGE.round}, slateHT = `));
    assert.ok(
      fragment.includes(
        "+.155*smoothstep(1.5-slateHR, 1.5+slateHR, ly), slateHT, smoothstep(1.68-slateHR, 1.68+slateHR, ly));",
      ),
    );
    assert.ok(fragment.includes("*(1.0-smoothstep(.44-slateAA.x, .44+slateAA.x, slateAX));"));
    assert.doesNotMatch(fragment, /step\(slateAX, \.44\)/);
    assert.ok(LANTERN_IMAGE.roof > 0.3 && LANTERN_IMAGE.roof < 1);
    assert.ok(
      fragment.includes(
        `+${+(0.12 * LANTERN_IMAGE.roof).toFixed(4)}/slateSWG*exp(-pow2((ly-1.49)/(.02+slateAA.y)))`,
      ),
    );
    assert.ok(
      fragment.includes("slateR = reflect(-slateV, slateN), slateRI = reflect(-slateV, slateNI);"),
    );
    const image = fragment.slice(fragment.indexOf("vec2 slateLO = slateP.xz-slateLampW.xz;"));
    assert.ok(image.includes("float slateLT = -dot(slateLO, slateRI.xz)/slateRAI;"));
    assert.doesNotMatch(
      image.slice(0, image.indexOf("slateFlamePk = ")),
      /slateR\.|slateRA\b/,
      "the image reads only its own ray",
    );
    assert.equal(after.uniforms.slateFlow, dripClock().uniform, "the drips' own clock");
    // Slow, the ripples drawn out along the flow; livelier than the drips' rings (the owner's
    // pick of 2026-10-23, so the near river visibly runs), but gentler than the stream's.
    // (Negative: the river runs back along its line, from the plain to the fault, ocean.js riverFalls().)
    assert.ok(RIVER.flow < 0 && RIVER.flow >= -0.4);
    assert.ok(
      RIVER_RIPPLE.coarse[0] < RIVER_RIPPLE.coarse[1] &&
        RIVER_RIPPLE.fine[0] < RIVER_RIPPLE.fine[1],
    );
    assert.ok(RIVER_RIPPLE.tilt[0] + RIVER_RIPPLE.tilt[1] <= 0.06);
    assert.ok(
      RIVER_RIPPLE.tilt[0] <= STREAMS.current.tilt[0] &&
        RIVER_RIPPLE.tilt[1] <= STREAMS.current.tilt[1],
    );
    // The lazy chunk's own uniforms.
    assert.equal(after.uniforms.slateDrip.value.length, 4);
    assert.equal(after.uniforms.slateFlame.value.length, 4);
    assert.ok(after.uniforms.slateKeyView.value.isVector3);
  }
  assert.deepEqual([SLATE_SOIL.albedo, SLATE_SOIL.flatten, SLATE_SOIL.contact], [0.5, 0.5, 0.35]);
  assert.deepEqual(SLATE_SOIL.keep, [1.9, 2.4]);
  // The lantern keeps most of its light in a root's crease: its own baked
  // shadows are what darken the soil behind the roots.
  assert.ok(
    SLATE_SOIL.occlusion.lantern < SLATE_SOIL.occlusion.fill && SLATE_SOIL.occlusion.lantern <= 0.6,
  );
  // A program without its anchors is left unchanged.
  const bare = { uniforms: {}, ...SLATE_CHUNKS };
  assert.equal(shadeSlateRoots(bare), false);
  assert.equal(shadeSlatePuddles(bare), false);
  assert.deepEqual(shadeSlateGround(bare), { puddles: false, shore: false, roots: false });
  assert.deepEqual(bare, { uniforms: {}, ...SLATE_CHUNKS });
  material.dispose();
});

test("the puddle mirror and the root shading apply without each other", () => {
  const material = new MeshStandardMaterial();
  for (const detail of [{ isTexture: true }, null]) {
    configureGroundShading(material, true, { detail });
    const program = () => {
      const shader = PHYSICAL();
      material.onBeforeCompile(shader);
      return shader;
    };
    // Without a puddle anchor (which the shore's list shares), the roots still apply;
    // the puddle and shore lists change nothing.
    const noWater = program();
    noWater.fragmentShader = noWater.fragmentShader.replace("#define STANDARD", "");
    const water = noWater.fragmentShader;
    assert.deepEqual(shadeSlateGround(noWater), { puddles: false, shore: false, roots: true });
    assert.equal(noWater.fragmentShader.includes("slateDrip"), false);
    assert.equal(noWater.uniforms.slateDrip, undefined);
    assert.match(noWater.fragmentShader, /vSlateShade/);
    // Without a root anchor, the puddles still apply; the root list changes nothing.
    const noRoots = program();
    noRoots.fragmentShader = noRoots.fragmentShader.replace(
      "#define RE_Direct RE_Direct_Moonlit",
      "",
    );
    assert.deepEqual(shadeSlateGround(noRoots), { puddles: true, shore: true, roots: false });
    assert.equal(noRoots.fragmentShader.includes("vSlateRoot"), false);
    assert.equal(noRoots.vertexShader.includes("slateShade"), false);
    assert.match(noRoots.fragmentShader, /slateDrip/);
    // The puddle list alone leaves the root terms out, and the root list alone the water.
    const puddlesOnly = program();
    assert.equal(shadeSlatePuddles(puddlesOnly), true);
    assert.equal(puddlesOnly.fragmentShader.includes("vSlateRoot"), false);
    assert.ok(water.length > 0);
  }
  material.dispose();
});

test("the ground shading also finds its anchors in the published, compacted chunks", async () => {
  // Bundle mud-ground.js and terrain-build.js as build.mjs does: their GLSL
  // loses indentation and the spaces beside punctuation.
  const scratchRoot = fileURLToPath(new URL("../.tmp-preview-review/", import.meta.url));
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(path.join(scratchRoot, "slate-root-"));
  try {
    const shipped = {};
    for (const name of ["mud-ground", "terrain-build"]) {
      const outfile = path.join(scratch, `${name}.mjs`);
      await build({
        entryPoints: [fileURLToPath(new URL(`../src/scene/${name}.js`, import.meta.url))],
        bundle: true,
        format: "esm",
        outfile,
        external: ["three"],
        logLevel: "silent",
        plugins: [
          {
            name: "compact-shaders",
            setup(bundler) {
              bundler.onLoad(
                { filter: /[\\/]src[\\/]scene[\\/][^\\/]+\.js$/ },
                async ({ path: file }) => ({
                  contents: compactShaderSource(await readFile(file, "utf8")),
                  loader: "js",
                }),
              );
            },
          },
        ],
      });
      shipped[name] = await import(pathToFileURL(outfile).href);
    }
    const material = new MeshStandardMaterial();
    for (const [detail, roots] of [
      [{ isTexture: true }, 9],
      [null, 7],
    ]) {
      shipped["mud-ground"].configureGroundShading(material, true, { detail });
      const plain = PHYSICAL();
      material.onBeforeCompile(plain);
      assert.doesNotMatch(
        plain.fragmentShader,
        /slateAo\*slateContactGain; |float slateWet = /,
        "the bundle is compacted",
      );
      assert.match(plain.fragmentShader, /float slateWet=/);
      material.userData.slateRoot = shipped["terrain-build"].shadeSlateGround;
      const shaded = PHYSICAL();
      material.onBeforeCompile(shaded);
      assert.equal(
        material.customProgramCacheKey(),
        detail ? "moonlit-slate-v3+root" : "moonlit-slate-v3-p+root",
      );
      assert.match(shaded.vertexShader, /vSlateRoot = slateRoot;\nvSlateShade = slateShade;/);
      assert.equal(count(shaded.fragmentShader, "vSlateRoot"), roots);
      assert.equal(count(shaded.fragmentShader, "vSlateShade"), 7);
      assert.match(shaded.fragmentShader, /slateLevel=/);
      assert.match(shaded.fragmentShader, /#define RE_Direct RE_Direct_Slate/);
      assert.match(shaded.fragmentShader, /#if NUM_POINT_LIGHTS > 0\n/);
      assert.equal(
        count(shaded.fragmentShader, "texture2D("),
        count(plain.fragmentShader, "texture2D(") +
          4 * Number(Boolean(shaded.uniforms.coastAlbedo)),
      );
      assert.ok(
        shaded.uniforms.slateDrip && shaded.uniforms.slateFlame && shaded.uniforms.slateKeyView,
      );
      delete material.userData.slateRoot;
    }
    material.dispose();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

// A slate ground with the real bounded compiler and controllable driver polls.
// Each finish() readies its captured program; poll() and advance() expose pending
// loss/restore and timeout cases without relying on wall-clock timer races.
const PLAIN_MESHES = ["estate-plain-stones", "estate-plain-grass"];
const plainProps = (tier = "") =>
  readPlainProps(
    new Uint8Array(
      gunzipSync(
        readFileSync(new URL(`../images/materials/plain-props${tier}.bin`, import.meta.url)),
      ),
    ).buffer,
  );
function linkRig({ revealed = false, parallel = true } = {}) {
  const base = groundBase(),
    terrain = createEarthGeometry(base),
    root = new Group(),
    material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  const ground = new Mesh(terrain, material),
    tufts = createEstateGroundDetail(base);
  root.add(ground, tufts.mesh);
  const names = new Set(revealed ? ["is-ready"] : []),
    links = [];
  let lost = false,
    at = Date.now();
  const properties = () => {
    const cache = new WeakMap();
    return {
      get(material) {
        if (!cache.has(material)) cache.set(material, {});
        return cache.get(material);
      },
    };
  };
  const withPolls = (run, owner = null) => {
    const schedule = globalThis.setTimeout,
      now = Date.now;
    globalThis.setTimeout = (task, delay) => {
      assert.equal(delay, 10, "only the bounded compiler's driver poll is captured");
      (owner ?? links.at(-1)).polls.push(task);
    };
    Date.now = () => at;
    try {
      return run();
    } finally {
      globalThis.setTimeout = schedule;
      Date.now = now;
    }
  };
  const renderer = {
    domElement: { parentNode: { classList: { contains: (name) => names.has(name) } } },
    extensions: { has: (name) => parallel && name === "KHR_parallel_shader_compile" },
    getContext: () => ({ isContextLost: () => lost }),
    properties: properties(),
    shadowMap: { enabled: false },
    target: null,
    getRenderTarget() {
      return this.target;
    },
    setRenderTarget(target) {
      this.target = target;
    },
    compile(object, camera, scene) {
      const link = {
        object,
        camera,
        scene,
        target: this.target,
        ready: false,
        reads: 0,
        freed: 0,
        polls: [],
      };
      links.push(link);
      const program = {
        isReady() {
          assert.equal(link.freed, 0, "no driver query after its material was freed");
          link.reads++;
          return link.ready;
        },
      };
      this.properties.get(object.material).currentProgram = program;
      this.properties.get(object.material).programs = new Map([["root", program]]);
      object.material.addEventListener("dispose", () => link.freed++);
      link.poll = () => {
        const task = link.polls.shift();
        if (task) withPolls(task, link);
      };
      link.finish = () => {
        link.ready = true;
        link.poll();
      };
      return new Set([object.material]);
    },
    compileAsync() {
      assert.fail("terrain must not start r160's uncancellable material-property poll");
    },
  };
  const rendering = {
    compilePrograms: (...args) => withPolls(() => compilePrograms(...args)),
    renderer,
    homeScene: root,
    camera: { isCamera: true },
    composer: { readBuffer: { isRenderTarget: true } },
  };
  return {
    base,
    terrain,
    root,
    material,
    ground,
    tufts,
    links,
    rendering,
    reveal: () => names.add("is-ready"),
    loseContext: () => (lost = true),
    restoreContext() {
      // initGLContext() replaces this object in the pinned r160 renderer.
      renderer.properties = properties();
      lost = false;
    },
    advance(ms) {
      at += ms;
      links.forEach((link) => link.poll());
    },
  };
}

// Steps the frames that settleRoots() and the terrain's arrival wait on.
function frames() {
  const queue = [],
    previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (task) => queue.push(task);
  return {
    async step(count = 1) {
      for (let i = 0; i < count; i++) {
        for (const task of queue.splice(0)) task(performance.now());
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
    restore() {
      if (previous) globalThis.requestAnimationFrame = previous;
      else delete globalThis.requestAnimationFrame;
    },
  };
}

// Keep cooperative work separate from animation frames, as it is in a browser.
function idleTasks() {
  const previous = globalThis.requestIdleCallback,
    queue = [],
    slices = [];
  globalThis.requestIdleCallback = (task) => queue.push(task);
  return {
    slices,
    get pending() {
      return queue.length;
    },
    async ready() {
      // The scheduler is its own lazy chunk; flush its import before inspecting tasks.
      await import("../src/scene/preparation-tasks.js");
      await Promise.resolve();
    },
    async step() {
      await this.ready();
      const task = queue.shift();
      if (!task) return;
      const start = performance.now();
      task({ didTimeout: true, timeRemaining: () => 0 });
      slices.push(performance.now() - start);
      await Promise.resolve();
    },
    async flush() {
      await this.ready();
      while (queue.length) await this.step();
      await Promise.resolve();
    },
    restore() {
      if (previous) globalThis.requestIdleCallback = previous;
      else delete globalThis.requestIdleCallback;
    },
  };
}

test("hidden opening rejects an explicit failure of the plain's stones and grass", async () => {
  const r = linkRig({ parallel: false }),
    clock = frames();
  let result;
  // Not a file: the meshes cannot be built from it.
  r.terrain.userData.plainShape = { props: Promise.resolve({ stones: null, grass: null }) };
  try {
    const height = settleRoots(r.terrain, r.ground, r.rendering, r.base);
    const ready = height.prepareOpening().then((value) => (result = value));
    const deadline = performance.now() + 10000;
    while (result === undefined && performance.now() < deadline) await clock.step();
    assert.equal(result, false, "a caught required detail failure cannot report a finished opener");
    assert.equal(await ready, false);
    assert.deepEqual(height.openingState, {
      terrain: true,
      details: false,
      foreground: false,
      failed: true,
    });
  } finally {
    r.terrain.dispose();
    await clock.step(3);
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
});

test("without its file the plain stands bare, and the opening is whole", async () => {
  const r = linkRig({ parallel: false }),
    clock = frames();
  r.terrain.userData.plainShape = { props: Promise.resolve(null) };
  try {
    const height = settleRoots(r.terrain, r.ground, r.rendering, r.base);
    let result;
    const ready = height.prepareOpening().then((value) => (result = value));
    for (let n = 0; n < 10 && result === undefined; n++) await clock.step();
    assert.equal(await ready, true);
    assert.deepEqual(height.openingState, {
      terrain: true,
      details: true,
      foreground: true,
      failed: false,
    });
    for (const name of PLAIN_MESHES) assert.equal(r.root.getObjectByName(name), undefined);
    assert.equal(r.tufts.mesh.geometry.drawRange.count, 0, "none of the growth's own blades");
  } finally {
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
});

test("hidden opening preserves the established no-growth detail fallback", async () => {
  const r = linkRig({ parallel: false }),
    clock = frames();
  r.tufts.mesh.removeFromParent();
  try {
    const height = settleRoots(r.terrain, r.ground, r.rendering, r.base);
    let result;
    const ready = height.prepareOpening().then((value) => (result = value));
    for (let n = 0; n < 10 && result === undefined; n++) await clock.step();
    assert.equal(await ready, true);
    assert.equal(height.openingState.details, true);
    assert.equal(height.openingState.failed, false);
  } finally {
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
});

test("settling the roots seats the tufts at once and never holds the reveal for the shaded ground", async () => {
  const r = linkRig(),
    clock = frames(),
    idle = idleTasks();
  r.terrain.userData.plainShape = { props: Promise.resolve(plainProps()) };
  try {
    const { base, terrain, material, ground, tufts, links, rendering } = r,
      lift = terrainLift(terrain);
    const p = tufts.mesh.geometry.attributes.position,
      before = Float32Array.from(p.array);
    const color = tufts.mesh.geometry.attributes.color,
      tone = Float32Array.from(color.array);
    const tour = { running: true, transition: { cut: false } };
    let invalidations = 0;
    const height = settleRoots(terrain, ground, rendering, base, () => invalidations++, tour);
    // The rocks' height is ready at once, with the tufts on the plate or a berm.
    assert.equal(typeof height, "function");
    for (const [x, z] of [
      [TREE_FOOTING.x + 10, TREE_FOOTING.z],
      [0, 0],
      [TREE_FOOTING.x - 6, TREE_FOOTING.z + 4],
    ])
      assert.ok(Math.abs(height(x, z) - base(x, z) - lift(x, z)) < 1e-9);
    // On the level plain the knoll beside the tree is a low base, never a step.
    const knoll =
      height(TREE_FOOTING.x + 10, TREE_FOOTING.z) - base(TREE_FOOTING.x + 10, TREE_FOOTING.z);
    assert.ok(knoll >= 0 && knoll < 0.3, `knoll ${knoll}`);
    // Each blade either rises with the plate, berms and banks (darker in the
    // tree's shade), or, under a root or in the trunk's deep cavity,
    // collapses to a point just under the ground.
    const stride = tufts.mesh.geometry.userData.bladeVertices,
      grass = tufts.mesh.geometry.attributes.aGrass;
    assert.equal(stride, 8);
    let raised = 0,
      culled = 0,
      shaded = 0;
    for (let i = 0; i < p.count; i += stride) {
      const x = (before[i * 3] + before[i * 3 + 3]) / 2,
        z = (before[i * 3 + 2] + before[i * 3 + 5]) / 2,
        dy = lift(x, z);
      const [sky] = rootOcclusion(x, z);
      if (rootCovered(x, z) || sky > TUFTS.cull) {
        for (let k = i; k < i + stride; k++) {
          assert.deepEqual([p.getX(k), p.getZ(k)], [Math.fround(x), Math.fround(z)]);
          // A collapsed blade never sways back out of the ground.
          assert.equal(grass.getX(k), 0);
          assert.ok(
            Math.abs(p.getY(k) - ((before[i * 3 + 1] + before[i * 3 + 4]) / 2 + dy - 0.05)) < 1e-4,
          );
        }
        culled++;
        continue;
      }
      for (let k = i; k < i + stride; k++) {
        assert.ok(Math.abs(p.getY(k) - before[k * 3 + 1] - dy) < 1e-4);
        assert.ok(
          Math.abs(color.getX(k) - tone[k * 3] * (sky > 0.02 ? 1 - TUFTS.shade * sky : 1)) < 1e-6,
        );
      }
      if (dy > 0.05) raised++;
      if (sky > 0.02) shaded++;
    }
    assert.ok(raised > 10, `${raised} blades stand on the raised plate`);
    assert.ok(
      culled > 5 && culled < p.count / stride / 4,
      `${culled} blades collapse under the roots and in the cavity`,
    );
    assert.ok(shaded > 10, `${shaded} blades darken in the tree's shade`);
    // The plain's stones and grass come later; the tufts and rocks' height never wait.
    const plain = () => PLAIN_MESHES.map((name) => r.root.getObjectByName(name));
    assert.deepEqual(plain(), [undefined, undefined]);
    await idle.flush();
    await clock.step();
    // They land while the canvas is still hidden, beside the ground (never under the growth, which
    // most shots hide): with the tufts' material, receiving shadows.
    const [stones, sedge] = plain();
    for (const mesh of [stones, sedge]) {
      assert.ok(mesh.parent === ground.parent);
      assert.equal(mesh.material, tufts.mesh.material);
      assert.deepEqual(
        [mesh.receiveShadow, mesh.castShadow, mesh.matrixAutoUpdate],
        [true, false, false],
      );
    }
    assert.ok(
      stones.geometry.attributes.aGrass.array.every((v) => v === 0),
      "a stone never sways",
    );
    assert.ok(sedge.geometry.attributes.aGrass.array.some((v) => v > 0));
    // Nothing links while the canvas is hidden: the reveal's warm-ups never wait on it.
    await clock.step(3);
    assert.equal(links.length, 0);
    assert.equal(material.customProgramCacheKey(), "moonlit-slate-v3");
    // Once the canvas shows, the shaded program links on a detached stand-in,
    // against the composer's target, with the scene's lights.
    r.reveal();
    await clock.step();
    assert.equal(links.length, 1);
    const [link] = links,
      stand = link.object;
    assert.equal(stand.parent, null, "the stand-in never draws");
    assert.ok(stand.geometry === terrain);
    assert.equal(stand.material.customProgramCacheKey(), "moonlit-slate-v3+root");
    const shader = PHYSICAL();
    stand.material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /vSlateRoot/);
    assert.match(shader.fragmentShader, /slateDrip/);
    assert.ok(link.scene === r.root);
    assert.equal(link.camera, rendering.camera);
    assert.equal(link.target, rendering.composer.readBuffer);
    assert.equal(rendering.renderer.target, null, "the render target is restored");
    // Linked mid-shot, the ground keeps its program until the next cut.
    link.finish();
    await clock.step(3);
    assert.equal(material.customProgramCacheKey(), "moonlit-slate-v3", "never mid-shot");
    assert.equal(invalidations, 1, "only the detached detail's arrival requested a frame");
    tour.transition.cut = true;
    await clock.step();
    assert.equal(material.customProgramCacheKey(), "moonlit-slate-v3+root", "switched on the cut");
    assert.equal(invalidations, 2);
    assert.equal(links.length, 1, "no second link");
    // From the switch on, each draw of the ground brings the moon key's view
    // direction up to date and runs the drips' clock, which starts calm.
    const drips = ground.userData.slateDrips;
    assert.equal(drips.uniform.value, DRIP_RIPPLES.start, "the water appears in a calm gap");
    const camera = new PerspectiveCamera();
    camera.position.set(3, 5, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    ground.onBeforeRender(null, r.root, camera);
    ground.onBeforeRender(null, r.root, camera);
    assert.ok(
      shader.uniforms.slateKeyView.value.distanceTo(
        new Vector3(...KEY_LIGHT).transformDirection(camera.matrixWorldInverse),
      ) < 1e-9,
    );
    assert.ok(
      drips.uniform.value >= DRIP_RIPPLES.start && drips.uniform.value <= DRIP_RIPPLES.start + 0.1,
    );
    assert.equal(
      shader.uniforms.slateDrip.value[3],
      0,
      "calm: no drip lives, the rings cost nothing",
    );
    assert.deepEqual(
      shader.uniforms.slateFlame.value,
      [0, 0, 0, 0],
      "no flame module here: the mirror draws no flame",
    );
    // The stand-in holds the linked program until the ground has drawn once.
    let freed = 0;
    stand.material.addEventListener("dispose", () => freed++);
    ground.onAfterRender();
    assert.equal(ground.onAfterRender, Mesh.prototype.onAfterRender);
    await clock.step();
    assert.equal(freed, 1);
    // Disposing the terrain withdraws the shading, the clock, the stones and the grass.
    let freedMeshes = 0;
    for (const mesh of [stones, sedge])
      mesh.geometry.addEventListener("dispose", () => freedMeshes++);
    terrain.dispose();
    assert.equal(material.customProgramCacheKey(), "moonlit-slate-v3");
    assert.equal(ground.onBeforeRender, Mesh.prototype.onBeforeRender);
    assert.equal(ground.userData.slateDrips, undefined);
    assert.deepEqual([stones.parent, sedge.parent, freedMeshes], [null, null, 2]);
    assert.equal(tufts.mesh.material.version >= 0, true, "the shared material stays");
    tufts.dispose();
    material.dispose();
  } finally {
    clock.restore();
    idle.restore();
  }
});

test("the plain's stones and grass land together, and only on a cut", async () => {
  const r = linkRig({ revealed: true }),
    clock = frames(),
    tour = { running: true, transition: { cut: false } };
  let invalidations = 0;
  r.terrain.userData.plainShape = { props: Promise.resolve(plainProps("-balanced")) };
  const blades = Float32Array.from(r.tufts.mesh.geometry.attributes.position.array),
    placeholder = (r.ground.geometry = new BoxGeometry());
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => invalidations++, tour);
    const shown = () => PLAIN_MESHES.filter((name) => r.root.getObjectByName(name)).length;
    await clock.step(4);
    assert.equal(shown(), 0, "never mid-shot");
    assert.equal(invalidations, 0);
    tour.transition.cut = true;
    await clock.step();
    assert.equal(shown(), 0, "nor over the placeholder ground");
    r.links[0].finish();
    await clock.step(4);
    assert.ok(r.ground.geometry === r.terrain);
    assert.equal(shown(), 2, "both in one step");
    assert.equal(invalidations, 2, "one still frame for the ground, one for both");
    for (const name of PLAIN_MESHES) {
      const { position, normal, color, aGrass } = r.root.getObjectByName(name).geometry.attributes;
      assert.ok(position.count > 0);
      for (const attribute of [normal, color, aGrass])
        assert.equal(attribute.count, position.count);
      assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
    }
    // They leave the growth's own blades undrawn, so the cut that lands the ground does not work
    // through them for nothing: a freeze of its own on a slow processor.
    assert.equal(r.tufts.mesh.userData.bare, true);
    assert.ok(blades.every((v, i) => v === r.tufts.mesh.geometry.attributes.position.array[i]));
  } finally {
    placeholder.dispose();
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
});

test("disposing the terrain cancels stones and grass still to come, or frees the ones that wait for a cut", async () => {
  for (const phase of ["loading", "waiting"]) {
    const r = linkRig({ revealed: true }),
      clock = frames(),
      tour = { running: true, transition: { cut: false } };
    let invalidations = 0,
      sharedFreed = 0,
      deliver;
    const made = [],
      original = BufferGeometry.prototype.computeVertexNormals;
    r.tufts.mesh.material.addEventListener("dispose", () => sharedFreed++);
    r.terrain.userData.plainShape = { props: new Promise((resolve) => (deliver = resolve)) };
    const props = plainProps("-balanced");
    BufferGeometry.prototype.computeVertexNormals = function () {
      const record = { freed: 0 };
      made.push(record);
      this.addEventListener("dispose", () => record.freed++);
      return original.call(this);
    };
    try {
      settleRoots(r.terrain, r.ground, r.rendering, r.base, () => invalidations++, tour);
      if (phase === "waiting") {
        deliver(props);
        await clock.step(2);
        assert.equal(made.length, 2, "both are built and wait");
      }
      r.terrain.dispose();
      deliver(props);
      tour.transition.cut = true;
      await clock.step(3);
      assert.deepEqual(
        made.map(({ freed }) => freed),
        phase === "waiting" ? [1, 1] : [],
        phase,
      );
      for (const name of PLAIN_MESHES) assert.equal(r.root.getObjectByName(name), undefined);
      assert.equal(invalidations, 0);
      assert.equal(sharedFreed, 0, "borrowed growth material remains available");
    } finally {
      BufferGeometry.prototype.computeVertexNormals = original;
      r.terrain.dispose();
      r.tufts.dispose();
      r.material.dispose();
      clock.restore();
    }
  }
});

test("the plain's new form moves the bed alone: the water keeps its height, and every reader of the surface follows", () => {
  const base = groundBase(),
    terrain = createEarthGeometry(base),
    before = Float32Array.from(terrain.attributes.position.array),
    index = terrain.index.array,
    beds = terrain.userData.riverBedIndexCount,
    surface = terrainHeight(terrain),
    lifts = terrainLift(terrain),
    lift = plainLift(
      new Uint8Array(
        gunzipSync(readFileSync(new URL("../images/materials/plain-lift.bin", import.meta.url))),
      ).buffer,
    );
  assert.ok(beds > 0 && beds < index.length, "the terrain carries its water's cap");
  liftPlain(terrain, lift);
  const bed = new Set(index.subarray(0, beds)),
    p = terrain.attributes.position.array;
  let moved = 0;
  for (let v = 0; v < p.length / 3; v++) {
    const [x, y, z] = [before[v * 3], before[v * 3 + 1], before[v * 3 + 2]],
      dy = bed.has(v) ? lift(x, -y) : 0;
    assert.ok(Math.abs(p[v * 3 + 2] - z - dy) < 1e-5, `vertex ${v}`);
    if (Math.abs(dy) > 0.02) moved++;
  }
  assert.ok(moved > 1000, `${moved} vertices take the new form`);
  for (const [x, z] of [
    [LANTERN_FOOT.x, LANTERN_FOOT.z],
    [40, 20],
    [74, -19],
  ]) {
    assert.ok(Math.abs(terrainHeight(terrain)(x, z) - surface(x, z) - lift(x, z)) < 1e-9);
    assert.ok(Math.abs(terrainLift(terrain)(x, z) - lifts(x, z) - lift(x, z)) < 1e-9);
  }
  // Past its square the plain stands as it was built, and a missing file moves nothing.
  assert.equal(lift(400, 400), 0);
  const held = Float32Array.from(p);
  liftPlain(terrain, null);
  sameValues(Float32Array.from(p), held);
  assert.throws(() => plainLift(new ArrayBuffer(12)), /wrong length/);
  terrain.dispose();
});

test("the shaded ground switches early in the canvas's fade-in, on a still frame, or links again after a change", async () => {
  const clock = frames(),
    style = globalThis.getComputedStyle,
    { now, getEntriesByName } = performance;
  // The fade runs on a stand-in clock that moves only where the test moves it,
  // from stand-in reveal marks: a loaded runner's own time (settleRoots()
  // builds the litter and rushes at once) never carries a switch past
  // SHADING_EARLY.
  let at = now.call(performance);
  const marks = [],
    reveal = () => marks.push({ name: "babel:reveal", entryType: "mark", startTime: at });
  performance.now = () => at;
  performance.getEntriesByName = (name, type) =>
    name === "babel:reveal" && type === "mark"
      ? marks.slice()
      : getEntriesByName.call(performance, name, type);
  try {
    // During the reveal's 480 ms fade-in over the title card, timed from its mark.
    globalThis.getComputedStyle = () => ({ transitionDuration: "0.48s" });
    const fade = linkRig({ revealed: true }),
      tour = { running: true, transition: { cut: false } };
    reveal();
    settleRoots(fade.terrain, fade.ground, fade.rendering, fade.base, () => {}, tour);
    assert.equal(fade.links.length, 1);
    at += SHADING_EARLY - 30;
    fade.links[0].finish();
    await clock.step(2);
    assert.equal(
      fade.material.customProgramCacheKey(),
      "moonlit-slate-v3+root",
      "switched under the fade",
    );
    // Later in the fade the canvas is mostly opaque (a pop on shots that open
    // at the tree, review 2026-09-28): a link that settles then waits for a cut.
    const slow = linkRig({ revealed: true });
    reveal();
    settleRoots(slow.terrain, slow.ground, slow.rendering, slow.base, () => {}, tour);
    at += SHADING_EARLY + 30;
    slow.links[0].finish();
    await clock.step(2);
    assert.equal(slow.material.customProgramCacheKey(), "moonlit-slate-v3", "not late in the fade");
    // Where programs cannot link in parallel the switch's draw links them: never
    // in the fade.
    const serialFade = linkRig({ revealed: true, parallel: false });
    reveal();
    settleRoots(
      serialFade.terrain,
      serialFade.ground,
      serialFade.rendering,
      serialFade.base,
      () => {},
      tour,
    );
    await clock.step(2);
    assert.equal(
      serialFade.material.customProgramCacheKey(),
      "moonlit-slate-v3",
      "no synchronous link in the fade",
    );
    // After the fade, only a cut; a light that joins the scene since the link
    // (the tree's) changes the program, so it links again before switching.
    delete globalThis.getComputedStyle;
    at += 480;
    const late = linkRig({ revealed: true });
    settleRoots(late.terrain, late.ground, late.rendering, late.base, () => {}, tour);
    late.links[0].finish();
    await clock.step();
    late.root.add(new DirectionalLight());
    tour.transition.cut = true;
    await clock.step();
    assert.equal(
      late.material.customProgramCacheKey(),
      "moonlit-slate-v3",
      "not switched onto an unlinked variant",
    );
    await clock.step();
    assert.equal(late.links.length, 2, "linked again with the new light");
    late.links[1].finish();
    await clock.step(2);
    assert.equal(late.material.customProgramCacheKey(), "moonlit-slate-v3+root");
    // A map or quality change (a material update) does the same.
    const changed = linkRig({ revealed: true });
    settleRoots(changed.terrain, changed.ground, changed.rendering, changed.base, () => {}, tour);
    changed.material.needsUpdate = true;
    changed.links[0].finish();
    await clock.step(3);
    assert.equal(changed.links.length, 2);
    // While the tour is not running (reduced motion, a pause, tour=0) any frame is still.
    const still = linkRig({ revealed: true });
    settleRoots(still.terrain, still.ground, still.rendering, still.base, () => {}, null);
    still.links[0].finish();
    await clock.step(2);
    assert.equal(still.material.customProgramCacheKey(), "moonlit-slate-v3+root");
    // Without parallel linking nothing links ahead; the switch still waits for a cut.
    tour.transition.cut = false;
    const serial = linkRig({ revealed: true, parallel: false });
    settleRoots(serial.terrain, serial.ground, serial.rendering, serial.base, () => {}, tour);
    await clock.step(2);
    assert.equal(serial.links.length, 0);
    assert.equal(serial.material.customProgramCacheKey(), "moonlit-slate-v3");
    tour.transition.cut = true;
    await clock.step();
    assert.equal(serial.material.customProgramCacheKey(), "moonlit-slate-v3+root");
    // Disposal invalidates the captured poll before freeing the stand-in.
    const pending = linkRig({ revealed: true });
    settleRoots(pending.terrain, pending.ground, pending.rendering, pending.base, () => {}, tour);
    let freed = 0;
    pending.links[0].object.material.addEventListener("dispose", () => freed++);
    pending.terrain.dispose();
    await clock.step(2);
    assert.equal(freed, 0, "the scheduled bounded poll has not yet observed disposal");
    pending.links[0].poll();
    await clock.step(2);
    assert.equal(freed, 1);
    assert.equal(pending.material.customProgramCacheKey(), "moonlit-slate-v3");
    for (const each of [fade, slow, serialFade, late, changed, still, serial])
      each.terrain.dispose();
    for (const each of [fade, slow, serialFade, late, changed, still, serial, pending]) {
      each.tufts.dispose();
      each.material.dispose();
    }
  } finally {
    clock.restore();
    performance.now = now;
    performance.getEntriesByName = getEntriesByName;
    if (style) globalThis.getComputedStyle = style;
    else delete globalThis.getComputedStyle;
  }
});

test("a slow link's program waits for the driver's own compile before a cut may draw it", async () => {
  assert.equal(driverWait(NaN), 0);
  assert.equal(driverWait(300), 0, "a program the driver kept waits for nothing");
  assert.equal(driverWait(5000), 1250);
  assert.equal(driverWait(11000), 1000, "never past the link's own wait");
  assert.equal(driverWait(LINK_WAIT_MS + 50), 0);
  assert.equal(driverWait(5000, 400), 400, "nor past the tour's own wait for the ground");
  assert.equal(driverWait(5000, -400), 0);
  for (const [shownBefore, waits] of [
    [0, 1250],
    [6000, 500],
    [6500, 0],
    [60000, 1250],
  ])
    await waitsForDriver(shownBefore, waits);
});

test("a ground linked ahead of its terrain leaves the driver its time from that link's end", async () => {
  await afterEarlyLink(1);
  // A context lost since took that program with it, and its driver's work.
  await afterEarlyLink(0, ({ renderer }) => (renderer.properties = { ...renderer.properties }));
});

async function afterEarlyLink(holds, meanwhile = () => {}) {
  const r = linkRig({ revealed: true }),
    clock = frames(),
    { now } = performance,
    { setTimeout: timer } = globalThis,
    held = [];
  let at = now.call(performance);
  performance.now = () => at;
  performance.clearMarks("babel:reveal");
  performance.mark("babel:reveal", { startTime: at });
  try {
    const early = prelinkSlateGround(r.ground, r.rendering);
    at += 4000;
    r.links[0].finish();
    await clock.step();
    // The terrain comes 200 ms later, and its own link is the kept program's.
    at += 200;
    meanwhile(r.rendering);
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, {
      running: true,
      transition: { cut: true },
    });
    early.release();
    globalThis.setTimeout = (task, ms, ...rest) =>
      Math.abs(ms - 800) < 1 ? held.push(task) : timer(task, ms, ...rest);
    r.links[1].finish();
    await clock.step(3);
    assert.equal(held.length, holds, "a quarter of the 4 s, less the 200 ms gone");
    if (holds) assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "it waits");
    held[0]?.();
    await clock.step(2);
    assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3+root");
  } finally {
    performance.clearMarks("babel:reveal");
    globalThis.setTimeout = timer;
    performance.now = now;
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
}

// A link of 5 s begun `shownBefore` ms after the reveal waits `waits` ms more.
async function waitsForDriver(shownBefore, waits) {
  const r = linkRig({ revealed: true }),
    clock = frames(),
    tour = { running: true, transition: { cut: true } },
    { now } = performance,
    { setTimeout: timer } = globalThis,
    held = [];
  let at = now.call(performance);
  // (A page younger than the reveal's age: the mark cannot lie before it.)
  at += shownBefore;
  performance.now = () => at;
  performance.clearMarks("babel:reveal");
  performance.mark("babel:reveal", { startTime: at - shownBefore });
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, tour);
    at += 5000;
    globalThis.setTimeout = (task, ms, ...rest) =>
      waits && Math.abs(ms - waits) < 1 ? held.push(task) : timer(task, ms, ...rest);
    r.links[0].finish();
    await clock.step(3);
    if (!waits) {
      assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3+root");
      return;
    }
    assert.equal(held.length, 1);
    assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "the cut waits");
    assert.equal(r.links.length, 1, "and nothing links again meanwhile");
    held[0]();
    await clock.step(2);
    assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3+root");
  } finally {
    performance.clearMarks("babel:reveal");
    globalThis.setTimeout = timer;
    performance.now = now;
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
  }
}

test("root shader preparation retires lost generations and relinks after context restoration", async () => {
  for (const phase of ["lost", "restored between polls", "linked before restoration"]) {
    const r = linkRig({ revealed: true }),
      clock = frames(),
      idle = idleTasks(),
      tour = { running: true, transition: { cut: false } };
    try {
      settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, tour);
      const old = r.links[0];
      assert.equal(old.reads, 1);
      if (phase === "linked before restoration") {
        old.finish();
        await clock.step();
      }
      const reads = old.reads;
      r.loseContext();
      if (phase === "lost") {
        old.poll();
        await clock.step(2);
        assert.equal(r.links.length, 1, "a lost context cannot start another link");
      }
      // Lost and restored synchronously: a pending poll never sees true from
      // isContextLost(), so only the renderer's replaced property-store identity
      // distinguishes the old program from the current generation.
      r.restoreContext();
      old.poll();
      await clock.step(2);
      assert.equal(old.reads, reads, `${phase}: no query of the lost program`);
      assert.equal(old.freed, 1, `${phase}: the retired stand-in material is released once`);
      assert.equal(r.links.length, 2, "the restored renderer gets a fresh root program");
      assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "no stale commit");
      r.links[1].finish();
      await clock.step(2);
      assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "wait for a cut");
      tour.transition.cut = true;
      await clock.step();
      assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3+root");
      assert.equal(r.links[1].freed, 0, "the new program lease survives until the ground draws");
      r.ground.onAfterRender();
      await clock.step();
      assert.equal(r.links[1].freed, 1);
    } finally {
      r.terrain.dispose();
      r.links.forEach((link) => link.poll());
      await idle.flush();
      await clock.step();
      r.tufts.dispose();
      r.material.dispose();
      clock.restore();
      idle.restore();
    }
  }
});

test("root shader timeout leaves the cut available and never retains a raw material poll", async () => {
  const r = linkRig({ revealed: true }),
    clock = frames(),
    idle = idleTasks(),
    tour = { running: true, transition: { cut: true } };
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, tour);
    const link = r.links[0];
    // A link still compiling at the old 2 s bound is waited on: its draw would block.
    r.advance(2000);
    await clock.step();
    assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "still linking at 2 s");
    r.advance(LINK_WAIT_MS - 2001);
    await clock.step();
    assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3", "still linking");
    r.advance(1);
    await clock.step(2);
    assert.equal(
      r.material.customProgramCacheKey(),
      "moonlit-slate-v3+root",
      "the LINK_WAIT_MS bound settles",
    );
    assert.equal(link.ready, false, "the driver never reported readiness");
    assert.equal(link.polls.length, 0, "no underlying poll survives the readiness timeout");
    assert.equal(link.freed, 0, "keep the program lease through its first actual draw");
    r.ground.onAfterRender();
    await clock.step();
    assert.equal(link.freed, 1, "the never-ready material is still released after the draw");
  } finally {
    r.terrain.dispose();
    r.links.forEach((link) => link.poll());
    await idle.flush();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
    idle.restore();
  }
});

test("under a hidden environment the ground links with the lights it will draw with", async () => {
  // The watch hides the environment, and with it the lantern's light. A link made meanwhile
  // must key that light, or the cut's first draw links the ground again in one blocking compile.
  const r = linkRig({ revealed: true }),
    clock = frames(),
    idle = idleTasks(),
    environment = new Group(),
    lamp = new PointLight(),
    shown = [];
  r.root.remove(r.ground);
  environment.add(r.ground, lamp);
  r.root.add(environment);
  environment.visible = false;
  const compile = r.rendering.renderer.compile;
  r.rendering.renderer.compile = function (...args) {
    shown.push(environment.visible);
    return compile.apply(this, args);
  };
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, {
      running: true,
      transition: { cut: false },
      waiting: true,
    });
    r.links[0].finish();
    await clock.step(2);
    assert.deepEqual(shown, [true], "the stand-in links with the environment and its light shown");
    assert.equal(environment.visible, false, "the environment stays hidden");
    assert.equal(
      r.material.customProgramCacheKey(),
      "moonlit-slate-v3+root",
      "the hold commits the linked program",
    );
  } finally {
    r.terrain.dispose();
    r.links.forEach((link) => link.poll());
    await idle.flush();
    r.tufts.dispose();
    r.material.dispose();
    clock.restore();
    idle.restore();
  }
});

test("terrain disposal retires pending root polls and removes a committed material lease hook", async () => {
  for (const phase of ["pending", "committed before first draw"]) {
    const r = linkRig({ revealed: true }),
      clock = frames(),
      idle = idleTasks();
    let sharedFreed = 0;
    r.material.addEventListener("dispose", () => sharedFreed++);
    try {
      settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, null);
      const link = r.links[0];
      if (phase === "committed before first draw") {
        link.finish();
        await clock.step(2);
        assert.notEqual(r.ground.onAfterRender, Mesh.prototype.onAfterRender);
      }
      const reads = link.reads;
      r.terrain.dispose();
      link.poll();
      await clock.step(2);
      assert.equal(link.reads, reads, "the disposed generation never queries its driver program");
      assert.equal(link.freed, 1, `${phase}: derived material is disposed exactly once`);
      assert.equal(sharedFreed, 0, "the original ground material stays owned by its caller");
      assert.equal(r.ground.onAfterRender, Mesh.prototype.onAfterRender, "no stale lease hook");
      assert.equal(r.material.customProgramCacheKey(), "moonlit-slate-v3");
    } finally {
      r.terrain.dispose();
      r.links.forEach((link) => link.poll());
      await idle.flush();
      r.tufts.dispose();
      r.material.dispose();
      clock.restore();
      idle.restore();
    }
  }
});

test("the film terrain builds in idle slices and arrives only where it cannot show mid-shot", async () => {
  const clock = frames(),
    idle = globalThis.requestIdleCallback,
    slices = [];
  let outstanding = 0;
  try {
    // A few milliseconds of idle time at a time (a short idle period here).
    globalThis.requestIdleCallback = (task, options) => {
      assert.equal(options.timeout, 100);
      outstanding++;
      setImmediate(() => {
        outstanding--;
        const start = performance.now();
        task({ didTimeout: false, timeRemaining: () => 1 });
        slices.push(performance.now() - start);
      });
    };
    const base = groundBase(),
      names = new Set(["is-ready"]),
      tour = { running: true, transition: { cut: false } };
    let shadows = 0,
      arrived = null;
    const rendering = {
      renderer: {
        domElement: { parentNode: { classList: { contains: (name) => names.has(name) } } },
      },
      invalidateShadows: () => shadows++,
    };
    createEarthGeometry(base, undefined, rendering, tour).then((geometry) => {
      arrived = geometry;
    });
    do await clock.step();
    while (outstanding);
    await clock.step(3);
    assert.equal(arrived, null, "built, but never lands mid-shot");
    assert.ok(slices.length > 1, `${slices.length} slices`);
    assert.ok(Math.max(...slices) < 50, `no long task (${Math.max(...slices).toFixed(1)} ms)`);
    tour.transition.cut = true;
    await clock.step(2);
    assert.ok(arrived, "arrives on the cut");
    assert.equal(shadows, 1);
    // Exactly the terrain built at once.
    const direct = createEarthGeometry(base);
    // These complete terrain buffers (including pools, shading and the full
    // river's and the stream's bed/cap), indices and exact bounds, with the fault's drop and
    // the sea's cut (ocean.js) and the 27-degree root shadow, have this hash.
    const digest = createHash("sha256").update(
      JSON.stringify({ sphere: direct.boundingSphere, box: direct.boundingBox }),
    );
    for (const [name, { array }] of Object.entries(direct.attributes).sort(([a], [b]) =>
      a.localeCompare(b),
    ))
      digest.update(name).update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    const index = direct.index.array;
    digest.update("index").update(new Uint8Array(index.buffer, index.byteOffset, index.byteLength));
    assert.equal(
      digest.digest("hex"),
      "bf9c8ba2459e66e8a3d76525e9f3ba3a6988ec245c7b9a9f1a36021d74a6fd4d",
    );
    for (const name of Object.keys(direct.attributes))
      sameValues(arrived.attributes[name].array, direct.attributes[name].array, name);
    sameValues(arrived.index.array, direct.index.array);
    assert.deepEqual(arrived.boundingBox, direct.boundingBox);
    assert.deepEqual(arrived.boundingSphere, direct.boundingSphere);
    for (const [x, z] of [
      [62, 36],
      [58.4, 33.3],
      [0, 0],
    ])
      assert.equal(terrainLift(arrived)(x, z), terrainLift(direct)(x, z));
    // Before the reveal it arrives as soon as it is built (in idle slices
    // then, below).
    names.clear();
    tour.transition.cut = false;
    const early = await createEarthGeometry(base, undefined, rendering, tour);
    assert.ok(early, "arrives at once while the canvas is hidden");
    for (const geometry of [arrived, direct, early]) geometry.dispose();
  } finally {
    clock.restore();
    if (idle) globalThis.requestIdleCallback = idle;
    else delete globalThis.requestIdleCallback;
  }
});

test("the atomic film owner prepares terrain before a cut while the missing-settler fallback retains its publication gate", async () => {
  for (const atomic of [true, false]) {
    const clock = frames(),
      idle = idleTasks(),
      original = new BoxGeometry(),
      material = new MeshStandardMaterial(),
      ground = new Mesh(original, material),
      tour = { running: true, transition: { cut: false } };
    let shadows = 0,
      prepared;
    const rendering = {
        renderer: { domElement: { parentNode: { classList: { contains: () => true } } } },
        setFilmTreatment() {},
        invalidateShadows: () => shadows++,
      },
      film = createFilmScene({
        ground,
        groundHeight: () => 0,
        rendering,
        atmosphere: { setFilmTreatment() {} },
        skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
        tour,
        loadTerrain: async () => ({ createEarthGeometry, ...(atomic && { settleRoots }) }),
      });
    try {
      film.setActive(true);
      film.ready.then((height) => (prepared = height));
      await Promise.resolve();
      await idle.flush();
      await clock.step(2);
      assert.ok(ground.geometry === original, "detached preparation never publishes mid-shot");
      assert.equal(shadows, 0, "detached preparation never invalidates the drawn shadows");
      if (atomic) {
        assert.equal(
          typeof prepared,
          "function",
          "prepared sampler starts optional downloads before a cut",
        );
        assert.equal(prepared(100, 40), 0, "walk still follows the borrowed surface");
        assert.equal(prepared.shore(80, 80), Infinity);
      } else assert.equal(prepared, undefined, "legacy publication still waits unseen");
      tour.transition.cut = true;
      await clock.step(3);
      assert.ok(ground.geometry !== original, "the first eligible cut publishes terrain");
      assert.equal(shadows, 1, "only publication invalidates the drawn shadows");
      if (atomic) assert.equal(await prepared.ready, true);
    } finally {
      film.dispose();
      await idle.flush();
      await clock.step(2);
      original.dispose();
      material.dispose();
      clock.restore();
      idle.restore();
    }
  }
});

test("while the terrain slices it idles while the canvas is hidden, rushes while it fades in, and stops when disposed", async () => {
  const idle = globalThis.requestIdleCallback,
    style = globalThis.getComputedStyle;
  let idles = 0;
  try {
    // No idle time at all (a throttled phone): every idle wait times out.
    globalThis.requestIdleCallback = (task, options) => {
      assert.equal(options.timeout, 100);
      idles++;
      setImmediate(() => task({ didTimeout: true, timeRemaining: () => 0 }));
    };
    const base = groundBase(),
      names = new Set(),
      tour = { running: true, transition: { cut: false } };
    const rendering = {
      renderer: {
        domElement: { parentNode: { classList: { contains: (name) => names.has(name) } } },
      },
      invalidateShadows() {},
    };
    // Hidden canvas (the chunk arrives well before a warm load's reveal): the
    // build takes idle time only, so the reveal's own work goes first.
    const geometry = await createEarthGeometry(base, undefined, rendering, tour);
    assert.ok(geometry?.attributes.slateRoot, "it lands at once while hidden");
    assert.ok(idles > 3, `${idles} idle slices before the reveal, none back to back`);
    // Fading in over the title card: the build rushes, slices back to back.
    names.add("is-ready");
    performance.mark("babel:reveal");
    globalThis.getComputedStyle = () => ({ transitionDuration: "60s" });
    idles = 0;
    const fading = await createEarthGeometry(base, undefined, rendering, tour);
    assert.ok(fading?.attributes.slateRoot, "it lands at once under the fade");
    assert.equal(idles, 1, "only its first slice waited for idle time");
    fading.dispose();
    // Shown and past the fade: idle slices of 2 ms where the wait timed out.
    globalThis.getComputedStyle = () => ({ transitionDuration: "0s" });
    idles = 0;
    const settled = createEarthGeometry(base, undefined, rendering, tour);
    tour.transition.cut = true; // so it lands as soon as it is built
    const later = await settled;
    assert.ok(idles > 3, `${idles} idle slices after the fade`);
    tour.transition.cut = false;
    // Disposed first: the build stops and resolves to nothing.
    let gone = false;
    const cancelled = await createEarthGeometry(
      base,
      undefined,
      rendering,
      tour,
      () => gone || !(gone = true),
    );
    assert.equal(cancelled, undefined);
    for (const each of [geometry, later]) each.dispose();
  } finally {
    if (idle) globalThis.requestIdleCallback = idle;
    else delete globalThis.requestIdleCallback;
    if (style) globalThis.getComputedStyle = style;
    else delete globalThis.getComputedStyle;
    performance.clearMarks("babel:reveal");
  }
});

test("a terrain finished after the film scene is disposed is freed, never kept", async () => {
  let finish, stop;
  const late = new BoxGeometry();
  let freed = 0;
  late.addEventListener("dispose", () => freed++);
  const r = rig(() =>
    Promise.resolve({
      createEarthGeometry(...args) {
        stop = args[4];
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    }),
  );
  const original = r.ground.geometry;
  r.film.setActive(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stop(), false, "the build is told it may go on");
  r.film.dispose();
  assert.equal(stop(), true, "and to stop once the scene is gone");
  finish(late);
  await r.film.ready;
  assert.equal(freed, 1);
  assert.ok(r.ground.geometry === original);
  original.dispose();
  r.ground.material.dispose();
});

test("the root shading keeps full float precision beside a 16-bit index", () => {
  const base = groundBase(),
    geometry = createEarthGeometry(base),
    shade = geometry.attributes.slateRoot;
  const occlusion = geometry.attributes.slateShade;
  // Bytes or shorts move the grade's cel bands on single pixels of settled
  // soil (matched captures: up to 13 levels with bytes, 8 with shorts).
  assert.ok(shade.array instanceof Float32Array && !shade.normalized);
  // The baked occlusion too: a Float32 vec3, exactly as ROOT_SHADE holds it.
  assert.ok(
    occlusion.array instanceof Float32Array && !occlusion.normalized && occlusion.itemSize === 3,
  );
  assert.equal(occlusion.count, geometry.attributes.position.count);
  assert.ok(geometry.index.array instanceof Uint16Array, "the index stays 16-bit");
  const p = geometry.attributes.position,
    surfaceKind = geometry.attributes.slateRiverSurface,
    [px0, px1, pz0, pz1] = riverBounds(),
    inRiver = (x, z) => x > px0 - 0.75 && x < px1 + 0.75 && z > pz0 - 0.75 && z < pz1 + 0.75;
  let checked = 0,
    occluded = 0;
  for (let i = 0; i < p.count; i++) {
    if (surfaceKind.getX(i)) {
      assert.deepEqual(
        [occlusion.getX(i), occlusion.getY(i), occlusion.getZ(i)],
        [0, 0, 0],
        "the water cap has no baked root occlusion",
      );
      continue;
    }
    const x = p.getX(i) - TREE_FOOTING.x,
      z = -p.getY(i) - TREE_FOOTING.z;
    // The river's sub-grid points carry the lattice's occlusion where they lie
    // (as the GPU interpolates it between the fine vertices).
    if ((p.getX(i) % 0.75 || p.getY(i) % 0.75) && inRiver(p.getX(i), -p.getY(i))) {
      const lattice = rootOcclusion(p.getX(i), -p.getY(i));
      assert.ok(Math.abs(occlusion.getX(i) - lattice[0]) < 1e-6, `river ${x},${z}`);
      assert.ok(Math.abs(occlusion.getY(i) - lattice[1]) < 1e-6, `river ${x},${z}`);
      assert.ok(Math.abs(occlusion.getZ(i) - lattice[2]) < 1e-6, `river ${x},${z}`);
      continue;
    }
    // Grid vertices near the roots (stitching fan centres stay open soil).
    if (Math.abs(x - 3) >= 15 || Math.abs(z) >= 15 || p.getX(i) % 0.75 || p.getY(i) % 0.75) {
      assert.deepEqual([occlusion.getX(i), occlusion.getY(i), occlusion.getZ(i)], [0, 0, 0]);
      continue;
    }
    // The vector and contact exactly as rootShade() gives them.
    const exact = rootShade(x, z, 0);
    assert.deepEqual(
      [shade.getX(i), shade.getY(i), shade.getZ(i)],
      exact.slice(0, 3).map(Math.fround),
      `${x},${z}`,
    );
    assert.deepEqual(
      [occlusion.getX(i), occlusion.getY(i), occlusion.getZ(i)],
      rootOcclusion(p.getX(i), -p.getY(i)).map(Math.fround),
      `${x},${z}`,
    );
    if (occlusion.getX(i) > 0.5) occluded++;
    checked++;
  }
  assert.ok(checked > 1000, `${checked} root vertices`);
  assert.ok(
    occluded > 40,
    `${occluded} vertices under the trunk and arches are more than half occluded`,
  );
  geometry.dispose();
});

test("the baked root tables match a fresh bake of both tree variants", () => {
  // tools/bake-root-shade.mjs is deterministic; the tables in terrain-build.js are its output.
  const baked = bakeRootShade();
  assert.deepEqual(ROOT_RESTS, baked.rests);
  assert.deepEqual({ ...ROOT_SHADE }, baked.shade);
  assert.deepEqual(
    { cols: ROOT_COVER.cols, rows: ROOT_COVER.rows, bits: ROOT_COVER.bits },
    { cols: baked.cover.cols, rows: baked.cover.rows, bits: baked.cover.bits },
  );
  const source = readFileSync(new URL("../src/scene/terrain-build.js", import.meta.url), "utf8");
  for (const block of formatRootTables(baked).split("\nexport "))
    assert.ok(source.includes(block.replace(/^(?!export )/, "export ")), block.slice(0, 40));
  // The two variants agree closely: one table serves both.
  const [high, balanced] = baked.tiers,
    digits = (text) => Array.from(text, (ch) => SHADE_ALPHABET.indexOf(ch));
  for (const channel of ["sky", "key", "lamp"]) {
    const a = digits(high[channel]),
      b = digits(balanced[channel]);
    assert.ok(Math.max(...a.map((value, i) => Math.abs(value - b[i]))) <= 8, channel);
  }
});

test("the root tables are neutral beyond the tree and leave the lantern clearing and the puddles as they were", () => {
  const { x: LX, z: LZ, pitch, cols, rows } = ROOT_LATTICE,
    digits = (text) => Array.from(text, (ch) => SHADE_ALPHABET.indexOf(ch));
  const sky = digits(ROOT_SHADE.sky),
    key = digits(ROOT_SHADE.key),
    lamp = digits(ROOT_SHADE.lamp),
    cut = digits(ROOT_SHADE.cut);
  for (const table of [sky, key, lamp, cut]) {
    assert.equal(table.length, cols * rows);
    assert.ok(table.every((value) => value >= 0 && value <= 63));
  }
  const banks = new Map(ROOT_RESTS.map(([col, row, lift]) => [row * cols + col, lift]));
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col,
        x = LX + col * pitch,
        z = LZ + row * pitch;
      // 0 at the lattice's edge, so its values meet the untouched ground seamlessly.
      if (!row || !col || row === rows - 1 || col === cols - 1)
        assert.deepEqual(
          [sky[i], key[i], lamp[i], cut[i], banks.get(i) ?? 0],
          [0, 0, 0, 0, 0],
          `${col},${row}`,
        );
      // Nothing of the banks and the contact cut reaches the pinned clearing
      // and puddles, through any fine-grid triangle; nor does the occlusion
      // reach the clearing or the puddles themselves (its own, closer puddle
      // pins: the shader keeps root occlusion off the water, slateGuard).
      if (latticeGuard(x, z) === 0)
        assert.deepEqual([cut[i], banks.get(i) ?? 0], [0, 0], `${col},${row}`);
      if (!shadeGuard(x, z))
        assert.deepEqual([sky[i], key[i], lamp[i]], [0, 0, 0], `${col},${row}`);
    }
  // Beyond the lattice: no occlusion, no bank, no cover.
  for (const [x, z] of [
    [0, 0],
    [LX - 1, LZ + 5],
    [LX + 5, LZ + rows * pitch + 1],
    [TREE_FOOTING.x + 30, TREE_FOOTING.z],
  ]) {
    assert.deepEqual(rootOcclusion(x, z), [0, 0, 0]);
    assert.equal(rootBankLift(x, z), 0);
    assert.equal(rootCovered(x, z), false);
  }
  // The trunk's cavity is deeply occluded, the open plate beyond the crown barely.
  assert.ok(rootOcclusion(TREE_FOOTING.x + TRUNK[0] + 1.5, TREE_FOOTING.z + TRUNK[1])[0] > 0.6);
  assert.ok(rootOcclusion(TREE_FOOTING.x + 14, TREE_FOOTING.z - 10)[0] < 0.05);
  // The trunk's shadow in the lantern's light: behind it, seen from the
  // lantern, the soil is dark; before the roots, toward the lantern, lit.
  const trunk = [TREE_FOOTING.x + TRUNK[0], TREE_FOOTING.z + TRUNK[1]],
    away = [trunk[0] - LANTERN_FOOT.x, trunk[1] - LANTERN_FOOT.z].map(
      (v, _, all) => v / Math.hypot(...all),
    );
  for (const reach of [3, 5, 7])
    assert.ok(
      rootOcclusion(trunk[0] + away[0] * reach, trunk[1] + away[1] * reach)[2] > 0.9,
      `behind the trunk ${reach}`,
    );
  assert.equal(
    rootOcclusion(
      LANTERN_FOOT.x + (trunk[0] - LANTERN_FOOT.x) / 4,
      LANTERN_FOOT.z + (trunk[1] - LANTERN_FOOT.z) / 4,
    )[2],
    0,
    "before the roots",
  );
  // The entry lips stay under the roots: none in the lantern clearing or
  // within a puddle's pinned margin; a few small ones where a sunk root leaves
  // the soil.
  assert.ok(
    ROOT_RESTS.length >= 3 &&
      ROOT_RESTS.length <= 30 &&
      ROOT_RESTS.every(([, , lift]) => lift > 0 && lift <= 0.2),
  );
  for (const [col, row] of ROOT_RESTS) {
    const x = LX + col * pitch,
      z = LZ + row * pitch;
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > 2, `${col},${row}`);
    PUDDLE_ZONES.forEach((zone) =>
      assert.ok(zoneDistance(zone, x, z) > zone.radius + 0.75, `${col},${row}`),
    );
    assert.ok((riverRadius(x, z) - 1) * RIVER.width > 0.75, `${col},${row} by the river`);
  }
});

test("the occlusion tables ramp: no lattice edge or pinned-ground cliff reads", () => {
  // Review 2026-09-28: a hard re-zero at the pinned ground (0 to .5-.7 across
  // one lattice triangle) and the key's sharp cone drew straight light/dark
  // lattice edges. Neighbours now differ by at most 0.33 a unit (0.25 across a
  // lattice step, 0.35 across its diagonal), plus one 6-bit step.
  const { pitch, cols, rows } = ROOT_LATTICE,
    digits = (text) => Array.from(text, (ch) => SHADE_ALPHABET.indexOf(ch) / 63);
  for (const channel of ["sky", "key"]) {
    const table = digits(ROOT_SHADE[channel]);
    let steepest = 0;
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++)
        for (const [a, b] of [
          [1, 0],
          [0, 1],
          [1, -1],
        ]) {
          if (col + a >= cols || row + b < 0 || row + b >= rows) continue;
          const step = Math.abs(table[row * cols + col] - table[(row + b) * cols + col + a]);
          steepest = Math.max(steepest, (step - 1 / 63) / (pitch * Math.hypot(a, b)));
        }
    assert.ok(steepest <= 0.33 + 1e-9, `${channel}: ${steepest.toFixed(3)} a unit`);
  }
  // The occlusion's puddle pins reach no further than the puddles' own zones (plus a hair).
  assert.ok(SHADE_PIN.every((margin) => margin >= 0 && margin <= 0.05));
  // The cavity under the trunk stays deep in both.
  const cavity = rootOcclusion(TREE_FOOTING.x + TRUNK[0], TREE_FOOTING.z + TRUNK[1]);
  assert.ok(cavity[0] > 0.7 && cavity[1] > 0.6, JSON.stringify(cavity));
});

// The sunk tree against the rendered soil (the knoll at the fine grid's
// vertices, linear between them, lips included) on a 0.25 grid: each
// variant's lowest root surface from 0.6 below the soil to 2 above it, as a
// gap over the soil, and its authored height above its own toe (TREE_SINK
// added back), which tells the resting roots (0.42 or less: they hung 0.3
// above the footing before the tree sank) from the arches (0.62 to 1.4).
function rootContacts(tier) {
  const probe = rootProbe(treeMesh(tier)),
    ground = latticeGround(groundBase()),
    { x: LX, z: LZ, pitch, cols, rows } = ROOT_LATTICE;
  const points = [];
  for (let z = LZ + 1; z <= LZ + (rows - 1) * pitch - 1; z += 0.25)
    for (let x = LX + 1; x <= LX + (cols - 1) * pitch - 1; x += 0.25) {
      const soil = ground.at(x, z) + rootBankLift(x, z);
      const under =
        probe(
          x - TREE_FOOTING.x,
          z - TREE_FOOTING.z,
          soil - 0.6 - ground.floor,
          soil + 2 - ground.floor,
        ) + ground.floor;
      if (!Number.isFinite(under)) continue;
      points.push({
        x,
        z,
        gap: under - soil,
        authored: under - ground.floor + TREE_SINK,
        // The lantern clearing and the puddles' margins, where the soil is pinned.
        pinned: pinDistance(x, z) < 0.5,
        // The one low toe the tree used to stand on.
        toe: Math.hypot(x - TREE_FOOTING.x - 1.85, z - TREE_FOOTING.z - 4.5) < 0.9,
      });
    }
  return points;
}

for (const tier of ["high", "balanced"])
  test(`${tier} the sunk tree's resting roots enter the soil and none hovers beyond the pinned ground`, () => {
    // Before the tree sank they hung 0.3 above the footing and soil banks
    // rose to meet them. Now each enters the knoll about 0.11 deep; within
    // the pinned lantern clearing and puddle margins the soil cannot move,
    // so a few hang there, never more than 0.2.
    const points = rootContacts(tier),
      resting = points.filter((p) => p.authored <= 0.42 && !p.toe),
      open = resting.filter((p) => !p.pinned);
    assert.ok(open.length > 100, `${open.length} resting points`);
    const hovering = open.filter((p) => p.gap > 0.03);
    assert.equal(hovering.length, 0, JSON.stringify(hovering.slice(0, 5)));
    const depths = open.map((p) => -p.gap).sort((a, b) => a - b),
      median = depths[Math.floor(depths.length / 2)];
    assert.ok(median >= 0.1 && median <= 0.16, `median entry depth ${median}`);
    assert.ok(
      resting.filter((p) => p.pinned).every((p) => p.gap <= 0.2),
      "a root over the pinned ground hangs 0.2 or more",
    );
  });

for (const tier of ["high", "balanced"])
  test(`${tier} the soil buries no root deeper than 0.2 but the toe, and the arches stay open`, () => {
    // Every tree vertex near the soil. The deepest, but for the toe, is the
    // north-east root's low point by the trunk, authored 0.24 above the toe.
    const { positions } = treeMesh(tier),
      ground = latticeGround(groundBase()),
      { x: LX, z: LZ, pitch, cols, rows } = ROOT_LATTICE;
    let checked = 0,
      lipped = 0,
      deepest = 0,
      toe = 0,
      lowest = Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      lowest = Math.min(lowest, positions[i + 1]);
      const x = positions[i] + TREE_FOOTING.x,
        z = positions[i + 2] + TREE_FOOTING.z;
      if (x < LX || z < LZ || x > LX + (cols - 1) * pitch || z > LZ + (rows - 1) * pitch) continue;
      const soil = ground.at(x, z),
        y = positions[i + 1] + ground.floor,
        lip = rootBankLift(x, z);
      if (y > soil + 1.3) continue;
      checked++;
      if (Math.hypot(x - TREE_FOOTING.x - 1.85, z - TREE_FOOTING.z - 4.5) < 0.9)
        toe = Math.max(toe, soil + lip - y);
      else deepest = Math.max(deepest, soil + lip - y);
      // A lip buries no root by more than 0.2 (or deeper than it already was).
      if (!lip) continue;
      lipped++;
      assert.ok(
        soil + lip - y <= Math.max(0.2, soil - y) + 1e-3,
        `${tier} root at ${x},${z} buried by ${soil + lip - y}`,
      );
    }
    // The tree stands TREE_SINK into the soil below its lowest vertex.
    assert.ok(Math.abs(lowest + TREE_SINK) < 1e-9, `lowest vertex at ${lowest}`);
    assert.ok(checked > 500 && lipped > 5, `${checked} near-soil vertices, ${lipped} over lips`);
    assert.ok(deepest <= 0.21, `${tier} a root is buried ${deepest} deep`);
    assert.ok(toe > 0.3 && toe <= TREE_SINK + 0.01, `${tier} the toe is buried ${toe} deep`);
    // Under every arch the soil stays clear of the root.
    const arches = rootContacts(tier).filter((p) => p.authored > 0.62 && p.authored <= 1.4);
    assert.ok(arches.length > 200, `${arches.length} arch points`);
    assert.ok(
      arches.every((p) => p.gap >= 0.1),
      JSON.stringify(arches.filter((p) => p.gap < 0.1).slice(0, 5)),
    );
  });

test("cooperative litter and rush builders retain the authored seeded geometry bytes", () => {
  const surface = (x, z) => Math.sin(x * 0.07) + Math.cos(z * 0.04),
    litter = scatterLitter(surface, { r: 0.36, g: 0.31, b: 0.28 }),
    rushes = plantRushes(surface);
  try {
    // Pin the reviewed channel and varied grit seating: positions, colours,
    // normals, wind, metadata and exact bounds, including Float32 rounding.
    for (const [geometry, count, expected] of [
      [litter, 256980, "05f081db7fe053ffdead791ec94456bece34e0d8f8b4e3a33a2b56f9cd965496"],
      [rushes, 4336, "81fdea32dae352633390471f9d3f4e79866917ff483669b451ea5053f536dcef"],
    ]) {
      assert.equal(geometry.attributes.position.count, count);
      const digest = createHash("sha256").update(
        JSON.stringify({ userData: geometry.userData, sphere: geometry.boundingSphere }),
      );
      for (const [name, { array }] of Object.entries(geometry.attributes).sort(([a], [b]) =>
        a.localeCompare(b),
      ))
        digest
          .update(name)
          .update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
      assert.equal(digest.digest("hex"), expected);
    }
    assert.equal(rushes.index.count, 9612);
    assert.equal(
      createHash("sha256").update(new Uint8Array(rushes.index.array.buffer)).digest("hex"),
      "47e6c69a61e0c4c7cb6bef2919db51aaf2294290001f7b562c3d2c9ff7a2622e",
    );
    assert.equal(litter.index, null);
  } finally {
    litter.dispose();
    rushes.dispose();
  }
});

test("sparse dark litter and small grey stones lie among the roots, clear of the lantern, the puddles and the roots themselves", () => {
  const base = groundBase(),
    terrain = createEarthGeometry(base),
    surface = terrainHeight(terrain);
  const color = new Color(0x5c5048),
    litter = scatterLitter(surface, color),
    placed = litter.userData.litter;
  const { x: LX, z: LZ, pitch, cols, rows } = ROOT_LATTICE;
  assert.equal(placed.length, LITTER.count);
  const twigs = placed.filter(([, , kind]) => kind === "twig").length;
  assert.ok(twigs >= 3 && twigs <= LITTER.twigs, `${twigs} twigs`);
  assert.ok(placed.filter(([, , kind]) => kind === "pebble").length > 15);
  assert.ok(placed.filter(([, , kind]) => kind === "flake").length > 5);
  // Twigs never thinner than 0.04, so balanced does not alias them away.
  assert.ok(LITTER.minWidth >= 0.04 && LITTER.twigWidth[0] >= 0.04);
  for (const [x, z] of placed) {
    assert.ok(x > LX && z > LZ && x < LX + (cols - 1) * pitch && z < LZ + (rows - 1) * pitch);
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) >= LITTER.lantern);
    assert.equal(nearWater(x, z, LITTER.puddle), false, `litter at ${x},${z} by the water`);
    for (const zone of PUDDLE_ZONES)
      assert.ok(zoneDistance(zone, x, z) >= zone.radius + LITTER.puddle);
    assert.ok(riverRadius(x, z) >= 1 + LITTER.puddle / RIVER.width);
    assert.equal(rootCovered(x, z), false, "never under a root");
    const [sky] = rootOcclusion(x, z);
    assert.ok(
      sky >= LITTER.sky[0] && sky <= LITTER.sky[1],
      "in the roots' shade, not on the open plate",
    );
    // Beside a real root: covered soil within 0.85 (on a grid fine enough to
    // find cover just inside that reach).
    let near = false;
    for (let dx = -0.85; dx <= 0.85 && !near; dx += 0.05)
      for (let dz = -0.85; dz <= 0.85; dz += 0.05)
        if (Math.hypot(dx, dz) <= 0.85 && rootCovered(x + dx, z + dz)) {
          near = true;
          break;
        }
    assert.ok(near, `${x},${z} beside a root`);
  }
  for (let a = 0; a < placed.length; a++)
    for (let b = a + 1; b < placed.length; b++)
      assert.ok(
        Math.hypot(placed[a][0] - placed[b][0], placed[a][1] - placed[b][1]) >= LITTER.spacing,
      );
  // On the rendered ground, and dark: at most half the ground's own albedo.
  const p = litter.attributes.position,
    c = litter.attributes.color,
    litterVertices = litter.userData.litterVertices;
  for (let i = 0; i < litterVertices; i++) {
    assert.ok(
      Math.abs(p.getY(i) - surface(p.getX(i), p.getZ(i))) < 0.16,
      `litter vertex ${i} off the ground`,
    );
    assert.ok(
      c.getX(i) <= color.r * LITTER.albedo * 0.6 && c.getZ(i) <= color.b * LITTER.albedo * 0.6,
    );
  }
  assert.ok(
    litterVertices / 3 > 300 && litterVertices / 3 < 3000,
    `${litterVertices / 3} triangles`,
  );
  // The small stones: among the roots and about the trunk's base, clear of
  // the roots and arches, the lantern and the puddles, sunk part way into the
  // rendered soil, a cool grey lighter than the dark litter (the soil's mean
  // times LITTER.stones.tone).
  const S = LITTER.stones,
    stones = litter.userData.stones;
  assert.equal(stones.length, S.count);
  const mean = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  const [fineStart, fineEnd] = litter.userData.fine;
  assert.equal(fineEnd, p.count);
  const perStone = (fineStart - litterVertices) / stones.length;
  assert.equal(perStone, 960, "a smooth icosphere each");
  // Rounded, never a faceted nugget: no face turns more than 40 degrees from
  // the smooth normals at its corners (the once-subdivided sphere's bumps
  // turned some by 60).
  const normal = litter.attributes.normal;
  for (let i = litterVertices; i < fineStart; i += 3) {
    const [a, b, q] = [i, i + 1, i + 2].map((v) => [p.getX(v), p.getY(v), p.getZ(v)]),
      u = b.map((v, k) => v - a[k]),
      w = q.map((v, k) => v - a[k]),
      face = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
      length = Math.hypot(...face);
    for (let k = 0; k < 3; k++) {
      const cos =
        (face[0] * normal.getX(i + k) +
          face[1] * normal.getY(i + k) +
          face[2] * normal.getZ(i + k)) /
        length;
      assert.ok(cos > Math.cos((40 * Math.PI) / 180), `stone face ${i} is faceted`);
    }
  }
  stones.forEach(([x, z, width], k) => {
    assert.ok(width >= S.size[0] && width <= S.size[1], `stone ${k} is ${width} wide`);
    assert.ok(x > LX && z > LZ && x < LX + (cols - 1) * pitch && z < LZ + (rows - 1) * pitch);
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) >= LITTER.lantern);
    for (const zone of PUDDLE_ZONES)
      assert.ok(zoneDistance(zone, x, z) >= zone.radius + LITTER.puddle);
    assert.ok(riverRadius(x, z) >= 1 + LITTER.puddle / RIVER.width);
    assert.equal(rootCovered(x, z), false, "never under a root or an arch");
    let among = false;
    for (let dx = -S.among; dx <= S.among && !among; dx += 0.25)
      for (let dz = -S.among; dz <= S.among; dz += 0.25)
        if (Math.hypot(dx, dz) <= S.among && rootCovered(x + dx, z + dz)) {
          among = true;
          break;
        }
    assert.ok(among, `stone ${x},${z} among the roots`);
    for (const [ox, oz] of stones.slice(k + 1))
      assert.ok(Math.hypot(ox - x, oz - z) >= S.spacing, "stones keep apart");
    let below = 0,
      above = 0;
    for (let i = litterVertices + k * perStone; i < litterVertices + (k + 1) * perStone; i++) {
      if (p.getY(i) < surface(p.getX(i), p.getZ(i))) below++;
      else above++;
      const grey = 0.2126 * c.getX(i) + 0.7152 * c.getY(i) + 0.0722 * c.getZ(i);
      assert.ok(grey <= mean * LITTER.albedo * S.tone[1] * 1.1 && c.getZ(i) >= c.getX(i));
    }
    assert.ok(below > 0 && above > below / 2, `stone ${k} sits part way in the soil`);
  });
  // Nothing in the litter sways or leans its normal (the grass material's aGrass).
  assert.ok(litter.attributes.aGrass.array.every((value) => value === 0));
  assert.equal(litter.attributes.aGrass.count, p.count);
  // Deterministic.
  sameValues(scatterLitter(surface, color).attributes.position.array, p.array);
  litter.dispose();
  terrain.dispose();
});

test("the fine litter (leaves, clods, grit) lies on the foreground soil, never under a root or in the water", () => {
  const base = groundBase(),
    terrain = createEarthGeometry(base),
    surface = terrainHeight(terrain);
  const color = new Color(0x5c5048),
    litter = scatterLitter(surface, color),
    F = LITTER.fine;
  const [start, end] = litter.userData.fine,
    p = litter.attributes.position,
    c = litter.attributes.color;
  // All of them found room; every piece is a leaf (a curved outline,
  // FALLEN_LEAF.outline) or a rounded dome (PEBBLE_DOME: 3 triangles a side,
  // more sides on a piece the lens can come close to and more rings on the
  // largest), smooth-shaded so none reads as a faceted pyramid.
  const pieces = litter.userData.finePieces,
    wanted = F.counts.leaves + F.counts.clods + F.counts.gravel;
  assert.equal(pieces.length, wanted);
  assert.equal(pieces[0], start);
  const lift = Math.max(F.leafSize[1] * 0.4, F.clod[1]) + 0.02,
    n = litter.attributes.normal,
    leaf = FALLEN_LEAF.outline.length * 4 * 3,
    profiled = (sides) => sides * (1 + 2 * PEBBLE_DOME.profile.length) * 3,
    full = profiled(PEBBLE_DOME.smooth);
  assert.equal(leaf, 60);
  let domes = 0;
  pieces.forEach((first, k) => {
    const end = pieces[k + 1] ?? litter.userData.fine[1],
      count = end - first;
    assert.ok(
      [
        leaf,
        PEBBLE_DOME.sides * 9,
        PEBBLE_DOME.midSides * 9,
        profiled(PEBBLE_DOME.round),
        full,
      ].includes(count),
      `piece ${k} has ${count} vertices`,
    );
    if (count !== leaf) domes++;
    let x = 0,
      z = 0;
    for (let i = first; i < end; i++) {
      x += p.getX(i) / count;
      z += p.getZ(i) / count;
      // Smooth-shaded: unit normals, none pointing into the soil.
      assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 1e-4);
      assert.ok(n.getY(i) >= 0, `vertex ${i} faces into the soil`);
    }
    assert.equal(rootCovered(x, z), false, `piece at ${x},${z} under a root`);
    assert.ok(riverRadius(x, z) > 1, "never in the river");
    for (let i = first; i < end; i++) {
      const y = surface(p.getX(i), p.getZ(i));
      if (Number.isFinite(y)) assert.ok(Math.abs(p.getY(i) - y) < lift, `vertex ${i} off the soil`);
      // Never brighter than a dull, damp brown or a pale grain of grit.
      assert.ok(Math.max(c.getX(i), c.getY(i), c.getZ(i)) < 0.25);
    }
  });
  assert.equal(domes, F.counts.clods + F.counts.gravel);
  // A piece the lens can come close to (a clod, the coarser grit) is round and
  // follows its ellipsoid's curve (PEBBLE_DOME.profile), never a cone; the largest
  // take more points; mid-size grit takes more than six; the finest keeps six.
  const size = (first, k) => (pieces[k + 1] ?? litter.userData.fine[1]) - first,
    round = pieces.filter((first, k) =>
      [profiled(PEBBLE_DOME.round), full].includes(size(first, k)),
    ).length,
    fuller = pieces.filter((first, k) => size(first, k) === full).length,
    middling = pieces.filter((first, k) => size(first, k) === PEBBLE_DOME.midSides * 9).length;
  assert.ok(PEBBLE_DOME.full <= PEBBLE_DOME.large && PEBBLE_DOME.widest > PEBBLE_DOME.full);
  assert.ok(round > F.counts.clods * 0.9 && round < domes / 2, `${round} round domes`);
  assert.ok(fuller > F.counts.clods / 4 && fuller < round, `${fuller} widest domes`);
  assert.ok(middling > 0 && middling < domes - round, `${middling} mid-size grains`);
  // A leaf's rim is raised less toward its stalk and tip (FALLEN_LEAF.ends), so a
  // low lens never sees a long dark underside along it.
  assert.ok(FALLEN_LEAF.ends > 1 && FALLEN_LEAF.ends <= 2);
  // The leaves lie damp and nearly flat, and shade over their curl: normals leaning
  // out from the middle, the rim darker than the midrib, never a flat card.
  assert.ok(FALLEN_LEAF.lie > 0 && FALLEN_LEAF.lie < 1 && FALLEN_LEAF.rim < 1);
  let leaves = 0;
  pieces.forEach((first, k) => {
    if ((pieces[k + 1] ?? litter.userData.fine[1]) - first !== leaf) return;
    leaves++;
    let lean = 0,
      lo = Infinity,
      hi = 0;
    for (let i = first; i < first + leaf; i++) {
      lean = Math.max(lean, 1 - n.getY(i));
      lo = Math.min(lo, c.getX(i));
      hi = Math.max(hi, c.getX(i));
    }
    assert.ok(lean > 0.02, `leaf ${k} shades flat`);
    assert.ok(lo < hi * (FALLEN_LEAF.rim + 0.01), `leaf ${k} keeps one tone`);
  });
  assert.equal(leaves, F.counts.leaves);
  litter.dispose();
  terrain.dispose();
});

test("the stream restates the ground shader's: it leaves the river and runs to the roots", () => {
  assert.deepEqual(STREAMS, SLATE_STREAMS);
  assert.deepEqual(STREAM_LINES, streamLines(), "sampled alike");
  const creek = STREAMS.courses.filter(({ path }) => {
    const [mx, mz] = path.at(-1);
    return riverRadius(LANTERN_FOOT.x + mx, LANTERN_FOOT.z + mz) < 1;
  });
  assert.equal(creek.length, 1, "one course pours into the river");
  for (const { path, width } of STREAMS.courses) {
    const [hx, hz] = path[0],
      [mx, mz] = path.at(-1);
    assert.ok(
      riverRadius(LANTERN_FOOT.x + hx, LANTERN_FOOT.z + hz) > 1.5,
      "its head is up by the roots",
    );
    assert.ok(width[1] > width[0], "widest where it leaves the river");
    if (path === creek[0].path) continue;
    // A rill's mouth lies on the creek's head.
    assert.deepEqual([mx, mz], creek[0].path[0], "a rill feeds the creek");
    assert.ok(width[1] < creek[0].width[0], "narrower than the creek it feeds");
  }
  assert.ok(streamDistance(LANTERN_FOOT.x, LANTERN_FOOT.z) > 0.3, "clear of the lantern's foot");
  // Its water runs from its mouth up toward its head (the owner's ask of 2026-10-23), leaving the
  // river at the river's level and falling toward the roots, down which it runs.
  assert.ok(STREAMS.flow < 0, "it runs from the river to the roots");
  assert.equal(STREAMS.bed.level, RIVER_BED.level);
  assert.ok(STREAMS.bed.drop > 0 && STREAMS.bed.drop <= STREAMS.bed.depth);
  const { length } = STREAM_LINES[0];
  assert.equal(streamLevel(length, length), RIVER_BED.level);
  for (let s = 0; s < length; s += 0.5)
    assert.ok(
      streamLevel(s, length) < streamLevel(s + 0.5, length),
      `it rises toward the river at ${s}`,
    );
});

test("the longer stream keeps its root reach and turns around a separate low bank", () => {
  const course = STREAMS.courses[0],
    line = STREAM_LINES[0];
  assert.deepEqual(course.path.slice(0, 5), [
    [5.6, 2.9],
    [4.9, 2.5],
    [3.7, 1.5],
    [2.9, 0.3],
    [2.4, -1.36],
  ]);
  assert.deepEqual(course.path.at(-1), [-6.9, -11.4]);
  assert.ok(line.length >= 22.5 && line.length <= 23.5, `a longer natural branch: ${line.length}`);
  assert.equal(line.widths.length, line.points.length);
  for (let k = 0; k < line.points.length; k++) {
    const [x, z, s] = line.points[k];
    assert.ok(Number.isFinite(line.widths[k]) && line.widths[k] > 0);
    assert.equal(
      line.levels[k],
      streamLevel(s, line.length),
      "geometry and stones share the slope",
    );
    assert.ok(Math.abs(streamWater(x, z) - line.levels[k]) < 1e-6);
    if (s > 5.556) continue;
    // Pin the already reviewed upper profile in world distance. Extending the
    // course must not stretch its width or its slope about the roots.
    assert.ok(Math.abs(line.widths[k] - (0.9 + (0.4 * s) / 9.415)) <= 0.0001);
    assert.ok(Math.abs(streamLevel(s, line.length) - (-0.14 + (0.1 * s) / 9.415)) <= 1e-8);
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > 2);
  }
  const middle = line.points.filter(([, , s]) => s >= 8 && s <= line.length - course.flare[1]);
  assert.ok(middle.length >= 8, "a sustained reach alongside the river");
  for (const [x, z] of middle)
    assert.ok(riverRadius(x, z) > 1.3, "the middle reach stays inland of the river's bank");
  assert.deepEqual(STREAMS.calm, { from: 5.556, span: 2, foam: 0.25, ripple: 0.5 });
  assert.ok(STREAMS.calm.from > 4.68, "the root reach retains its bright water detail");
});

test("the stream's shallow river sill has finite support about its new inlet", () => {
  const points = STREAM_LINES[0].points;
  let k = points.length - 1;
  while (k > 1 && riverRadius(points[k][0], points[k][1]) < 1) k--;
  const [x, z] = points[k],
    [ax, az] = points[k - 1],
    [bx, bz] = points[k + 1],
    length = Math.hypot(bx - ax, bz - az),
    dx = (bx - ax) / length,
    dz = (bz - az) / length,
    channel = riverChannel(filmHeight(groundBase(), true));
  assert.ok(channel.depth(x, z) <= 0.35, "the bed rises gently at the branch's inlet");
  for (const [along, across] of [
    [-10, 0],
    [10, 0],
    [0, -10],
    [0, 10],
  ]) {
    const px = x + dx * along - dz * across,
      pz = z + dz * along + dx * across;
    assert.ok(
      Math.abs(channel.depth(px, pz) - RIVER_CHANNEL.depth) < 1e-10,
      `no sill ${along},${across} away`,
    );
  }
});

test("the emitted water leaves a continuous dry tongue beside the lower stream", () => {
  const geometry = createEarthGeometry(groundBase()),
    positions = geometry.attributes.position,
    index = geometry.index.array,
    start = geometry.userData.riverBedIndexCount;
  // Intersect each actual cap triangle with a segment from the stream to the
  // river's centre, then unite its wet intervals. This observes the drawn cap,
  // rather than assuming a procedural radius is its physical waterline.
  const wetIntervals = (x, z, dx, dz, length) => {
    const intervals = [];
    for (let i = start; i < index.length; i += 3) {
      const ids = [index[i], index[i + 1], index[i + 2]],
        triangle = ids.map((v) => [positions.getX(v), -positions.getY(v)]),
        [[ax, az], [bx, bz], [cx, cz]] = triangle,
        orientation = Math.sign((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
      if (!orientation) continue;
      let lo = 0,
        hi = length;
      for (let e = 0; e < 3 && lo <= hi; e++) {
        const [ex, ez] = triangle[e],
          [fx, fz] = triangle[(e + 1) % 3],
          a = orientation * ((fx - ex) * (z - ez) - (fz - ez) * (x - ex)),
          b = orientation * ((fx - ex) * dz - (fz - ez) * dx);
        if (Math.abs(b) < 1e-10) {
          if (a < -1e-8) hi = -Infinity;
        } else if (b > 0) lo = Math.max(lo, -a / b);
        else hi = Math.min(hi, -a / b);
      }
      if (lo <= hi) intervals.push([lo, hi]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    const union = [];
    for (const [lo, hi] of intervals) {
      const previous = union.at(-1);
      if (previous && lo <= previous[1] + 1e-6) previous[1] = Math.max(previous[1], hi);
      else union.push([lo, hi]);
    }
    return union;
  };
  // Once the branch turns back toward its inlet, a straight ray to the main
  // course can cross the branch's own later reach. Survey the parallel part.
  const [turnX, turnZ] = STREAMS.courses[0].path[9],
    [, , turnStation] = STREAM_LINES[0].points.find(
      ([x, z]) =>
        Math.abs(x - LANTERN_FOOT.x - turnX) < 0.001 &&
        Math.abs(z - LANTERN_FOOT.z - turnZ) < 0.001,
    );
  let samples = 0;
  for (const [x, z, s] of STREAM_LINES[0].points) {
    if (s < 7 || s > turnStation) continue;
    const at = riverAt(x, z),
      wet = wetIntervals(x, z, at.dz * at.side, -at.dx * at.side, at.d);
    assert.equal(wet.length, 2, `separate stream and river water at station ${s}`);
    assert.ok(wet[0][0] < 1e-5, `the branch centre is wet at station ${s}`);
    assert.ok(wet[1][1] > at.d - 1e-5, `the river centre is wet at station ${s}`);
    const gap = wet[1][0] - wet[0][1];
    assert.ok(gap >= 0.35, `a dry tongue at least 0.35 wide at station ${s}: ${gap}`);
    samples++;
  }
  assert.ok(samples >= 12, "follow the full middle reach beside the river");
  geometry.dispose();
});

test("the broad river's cap keeps its centre panels joined between rows", () => {
  const geometry = createEarthGeometry(groundBase()),
    waterGeometry = new BufferGeometry(),
    material = new MeshStandardMaterial(),
    water = geometry.attributes.slateRiverSurface,
    ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  assert.ok(water.array.every(Number.isFinite), "every cap vertex keeps a finite depth");
  for (const [name, attribute] of Object.entries(geometry.attributes))
    waterGeometry.setAttribute(name, attribute);
  waterGeometry.setIndex(geometry.index.clone());
  waterGeometry.setDrawRange(
    geometry.userData.riverBedIndexCount,
    geometry.index.count - geometry.userData.riverBedIndexCount,
  );
  const mesh = new Mesh(waterGeometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.updateMatrixWorld(true);
  let samples = 0;
  try {
    for (let k = 1; k < RIVER_LINE.length; k += 3) {
      const [ax, az] = RIVER_LINE[k - 1],
        [bx, bz] = RIVER_LINE[k];
      for (const t of [1 / 3, 2 / 3]) {
        const x = ax + (bx - ax) * t,
          z = az + (bz - az) * t;
        if (
          Math.abs(x) > 190 ||
          Math.abs(z) > 190 ||
          coastDistance(x, z) < SHORE.shelf + 4 ||
          Math.hypot(x - TREE_FOOTING.x, z - TREE_FOOTING.z) < 25
        )
          continue;
        const at = riverAt(x, z);
        for (const fraction of [-0.08, 0, 0.08]) {
          const px = x - at.dz * at.w * fraction,
            pz = z + at.dx * at.w * fraction;
          ray.ray.origin.set(px, 60, pz);
          assert.ok(ray.intersectObject(mesh).length > 0, `continuous centre cap at ${px},${pz}`);
          samples++;
        }
      }
    }
    assert.ok(samples > 150, `cover the broad river's centre joins: ${samples}`);
  } finally {
    waterGeometry.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test("the river's water sheet runs on down the stream's channel, at the stream's level, with no step where it leaves the river", () => {
  const base = groundBase(),
    geometry = createEarthGeometry(base),
    p = geometry.attributes.position,
    kind = geometry.attributes.slateRiverSurface,
    foot = filmHeight(base, true)(LANTERN_FOOT.x, LANTERN_FOOT.z),
    { level, drop } = STREAMS.bed;
  let inStream = 0,
    confluence = 0;
  // The vertices the cap's triangles draw (after the bed's index range).
  const drawn = new Set(geometry.index.array.slice(geometry.userData.riverBedIndexCount));
  for (const i of drawn) {
    assert.equal(kind.getX(i), 1, "the cap draws only its own vertices");
    const x = p.getX(i),
      z = -p.getY(i),
      y = p.getZ(i) - foot;
    if (streamRadius(x, z) >= 1) continue;
    const r = riverRadius(x, z);
    // Its water lies between the river's level and the level it falls to by the roots,
    // over its bed.
    assert.ok(y <= level + 1e-4 && y >= level - drop - 1e-4, `the stream's water at ${x},${z}`);
    assert.ok(kind.getY(i) > 0, `the stream's water under its bed at ${x},${z}`);
    // These are spatial regions. STREAMS.confluence is a depth range, so it
    // cannot classify whether a vertex lies inland or at the river's bank.
    if (r > 1.15) inStream++;
    else if (r > 0.7) confluence++;
  }
  assert.ok(inStream > 200, `${inStream} points of the sheet down the stream`);
  assert.ok(confluence > 10, `${confluence} points across the confluence`);
  geometry.dispose();
});

test("the river's rushes stand in clumps on its banks near the lantern, clear of its image, and sway from their feet", () => {
  const base = groundBase(),
    terrain = createEarthGeometry(base),
    surface = terrainHeight(terrain);
  const rushes = plantRushes(surface),
    p = rushes.attributes.position,
    grass = rushes.attributes.aGrass;
  assert.equal(rushes.userData.clumps, RUSHES.clumps);
  assert.ok(p.count > RUSHES.clumps * RUSHES.stems[0] * 8);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    assert.ok(riverRadius(x, z) > 0.98, `rush vertex ${i} stands in the water`);
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > RUSHES.lantern - 0.4);
    assert.ok(p.getY(i) >= surface(x, z) - 0.05 - 1e-6);
    assert.ok(grass.getX(i) >= 0 && grass.getX(i) <= RUSHES.height[1] * RUSHES.sway + 1e-6);
    // On a bank within RUSHES.reach of where the river passes the lantern, but
    // never within RUSHES.clear of it, where the lantern and its image stand
    // between the banks (a clump's spread and lean may carry a stem a little).
    const along = riverAt(x, z).s - RIVER_NEAR;
    assert.ok(Math.abs(along) > RUSHES.clear - 0.6, `rush ${along} along from the lantern`);
    assert.ok(Math.abs(along) < RUSHES.reach + 0.6, `rush ${along} along from the lantern`);
    assert.ok(riverRadius(x, z) < RUSHES.bank[1] + 0.6, "on the bank");
  }
  sameValues(plantRushes(surface).attributes.position.array, p.array);
  rushes.dispose();
  terrain.dispose();
});

test("the drips' clock advances by bounded frame steps only while the scene animates, and starts calm", () => {
  const uniform = { value: 0 };
  let held = false;
  const clock = dripClock(uniform, () => held);
  clock.reset();
  assert.equal(uniform.value, DRIP_RIPPLES.start);
  clock.tick(1000);
  assert.equal(uniform.value, DRIP_RIPPLES.start, "the first frame only starts the clock");
  clock.tick(1016);
  assert.ok(Math.abs(uniform.value - DRIP_RIPPLES.start - 0.016) < 1e-9);
  clock.tick(1216);
  assert.ok(
    Math.abs(uniform.value - DRIP_RIPPLES.start - 0.116) < 1e-9,
    "a slow frame counts at most 0.1 s",
  );
  clock.tick(6216);
  assert.ok(
    Math.abs(uniform.value - DRIP_RIPPLES.start - 0.116) < 1e-9,
    "a hold just ended or a hidden page adds nothing",
  );
  const frozen = uniform.value;
  held = true;
  for (let t = 6232; t < 9000; t += 16) clock.tick(t);
  assert.equal(uniform.value, frozen, "frozen under reduced motion or a visitor pause");
  held = false;
  clock.tick(9016);
  assert.ok(uniform.value - frozen <= 0.1 + 1e-9);
  // A drip every 4-9 s: one per cell, landing within +-jitter/2 of its middle;
  // its rings live DRIP_RIPPLES.life. The clock starts after cell 0's rings
  // have died and before cell 1's drip can land.
  const { cell, jitter, life, start } = DRIP_RIPPLES;
  assert.deepEqual([cell - jitter, cell + jitter], [4, 9]);
  assert.ok(0.5 * cell + jitter / 2 + life < start && start < 1.5 * cell - jitter / 2);
  assert.ok(DRIP_RIPPLES.speed === 0.35 && life <= 2.8);
  // Gentler than the prototype's slicing rings (slope .08): the mirrored flame wobbles.
  assert.ok(
    DRIP_RIPPLES.maxTilt <= 0.02 &&
      DRIP_RIPPLES.slope[0] <= 0.02 &&
      DRIP_RIPPLES.slope[1] < DRIP_RIPPLES.slope[0],
  );
});

test("one drip lives at a time, 4-9 s apart, and those into the river fall near the lantern and its image", () => {
  const { cell, life, aim, inside } = DRIP_RIPPLES,
    [west, north] = PUDDLE_ZONES;
  const births = [],
    zones = [0, 0, 0];
  let previous = null;
  for (let t = 0; t < 400 * cell; t += 0.05) {
    const drip = dripAt(t);
    if (!drip) {
      previous = null;
      continue;
    }
    const [x, z, age, n] = drip;
    assert.ok(age >= 0 && age <= life);
    if (previous !== n) {
      births.push(t - age);
      const river = riverAt(x, z),
        i = river.r < 1 ? 0 : zoneDistance(west, x, z) < west.radius ? 1 : 2;
      if (i)
        assert.ok(
          zoneDistance([west, north][i - 1], x, z) < [west, north][i - 1].radius * 0.5,
          `drip ${n} inside its puddle`,
        );
      else
        assert.ok(
          river.r < 0.6 && Math.abs(river.s - RIVER_NEAR) < 4,
          `drip ${n} in the river near the lantern`,
        );
      zones[i]++;
    }
    previous = n;
  }
  const gaps = births.slice(1).map((t, i) => t - births[i]);
  assert.ok(
    Math.min(...gaps) >= 4 - 1e-6 && Math.max(...gaps) <= 9 + 1e-6,
    `${Math.min(...gaps)}-${Math.max(...gaps)} s`,
  );
  assert.ok(Math.min(...gaps) > life, "never two at once");
  assert.ok(
    Math.abs(zones[0] / births.length - 0.6) < 0.1 && zones[1] > 40 && zones[2] > 40,
    JSON.stringify(zones),
  );
  // Deterministic, and calm where the clock starts.
  assert.deepEqual(dripAt(123.4), dripAt(123.4));
  assert.equal(dripAt(DRIP_RIPPLES.start), null);
  // Aimed at the lantern's image when it lies well inside the water.
  const [ix, iz] = riverPoint(RIVER_NEAR),
    image = [ix + 0.3, iz - 0.2];
  assert.ok(riverRadius(...image) < inside);
  let aimed = 0;
  for (let t = 0; t < 200 * cell; t += 0.5) {
    const drip = dripAt(t, () => image),
      plain = dripAt(t);
    if (!drip) continue;
    if (riverRadius(plain[0], plain[1]) < 1) {
      const d = Math.hypot(drip[0] - image[0], drip[1] - image[1]);
      assert.ok(d >= aim[0] - 1e-9 && d <= aim[1] + 1e-9, `${d}`);
      aimed++;
    } else assert.deepEqual(drip, plain, "the drip-line puddles keep their seeded points");
  }
  assert.ok(aimed > 50);
  // An image beyond the water (another shot) leaves the seeded point.
  const outside = [LANTERN_FOOT.x, LANTERN_FOOT.z];
  assert.ok(riverRadius(...outside) > inside);
  for (let t = 0; t < 60 * cell; t += 0.5)
    assert.deepEqual(
      dripAt(t, () => outside),
      dripAt(t),
    );
  // The image: where the eye's ray to the light's mirror image meets the water.
  const light = new Vector3(LANTERN_FOOT.x, 2, LANTERN_FOOT.z),
    eye = new Vector3(LANTERN_FOOT.x - 8, 3, LANTERN_FOOT.z - 6);
  const [mx, mz] = mirrorPoint(eye, light),
    water = light.y - LANTERN_IMAGE.glow * LANTERN_IMAGE.scale + PUDDLE_MIRROR.water;
  const t = (mx - eye.x) / (light.x - eye.x);
  assert.ok(
    Math.abs(eye.y + (2 * water - light.y - eye.y) * t - water) < 1e-9 &&
      Math.abs(eye.z + (light.z - eye.z) * t - mz) < 1e-9,
  );
  assert.equal(
    mirrorPoint(new Vector3(0, water, 0), light),
    null,
    "an eye at the water sees no image",
  );
});

test("the mirrored flame takes the flame module's draught: height and lean, none without it", async () => {
  const r = linkRig({ revealed: true, parallel: false }),
    clock = frames();
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, null);
    await clock.step(2);
    const shader = PHYSICAL();
    r.material.onBeforeCompile(shader);
    const camera = new PerspectiveCamera();
    camera.position.set(LANTERN_FOOT.x - 6, 3, LANTERN_FOOT.z - 6);
    camera.updateMatrixWorld();
    r.ground.onBeforeRender(null, r.root, camera);
    assert.deepEqual(shader.uniforms.slateFlame.value, [0, 0, 0, 0], "no lantern: no flame image");
    // The lantern: its light and, beside it, the flame module's root with its flicker.
    const mount = new Group(),
      light = new PointLight(),
      flame = new Group();
    mount.position.set(LANTERN_FOOT.x, 0, LANTERN_FOOT.z);
    light.position.set(0, 1.6, 0);
    flame.rotation.y = Math.PI / 2;
    flame.userData.lanternFlicker = { value: [0.95, 0.8, 0.02, 0] };
    mount.add(light, flame);
    r.root.add(mount);
    r.root.updateMatrixWorld(true);
    await new Promise((resolve) => setTimeout(resolve, 1010)); // it looks again at most once a second
    r.ground.onBeforeRender(null, r.root, camera);
    const [height, , leanX, leanZ] = shader.uniforms.slateFlame.value;
    assert.equal(height, 0.8);
    // The local lean (.02 along x) turned a quarter about y, in lantern units.
    assert.ok(
      Math.abs(leanX) < 1e-9 && Math.abs(leanZ + 0.02 / LANTERN_IMAGE.scale) < 1e-9,
      `${leanX}, ${leanZ}`,
    );
    const fragment = shader.fragmentShader;
    assert.match(
      fragment,
      /float fh = 0\.3\*max\(slateFlame\.x, \.01\)/,
      "the image's height follows the draught",
    );
    assert.match(
      fragment,
      /fx = abs\(slateLX-\(slateFlame\.z\*slateRI\.z-slateFlame\.w\*slateRI\.x\)\/sqrt\(slateRAI\)\*fr\*fr\)/,
      "and its lean grows up the flame",
    );
    assert.match(fragment, /step\(\.01, slateFlame\.x\)/, "no flame module, no flame image");
    // The lantern's image is drawn only for rays within its bounds, and the rings only while a drip lives.
    assert.match(
      fragment,
      /if \(slateAX < \.6\+slateAA\.x && ly > -slateAA\.y && ly < 2\.5\+slateAA\.y\) \{/,
    );
    assert.match(fragment, /if \(slateDrip\.w > 0\.0\) slateG \+= slateRipples\(/);
    flame.userData.lanternFlicker = undefined;
    r.ground.onBeforeRender(null, r.root, camera);
    assert.deepEqual(
      shader.uniforms.slateFlame.value,
      [0, 0, 0, 0],
      "the flame module gone: no flame image",
    );
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
  } finally {
    clock.restore();
  }
});

test("the rapids quicken the river's last stretch toward the falls: streaks, standing waves and froth under the text guard", () => {
  const shader = PHYSICAL(),
    material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  material.onBeforeCompile(shader);
  assert.equal(shadeSlatePuddles(shader), true);
  const fragment = shader.fragmentShader;
  // The rapids' own copy (ocean.js rapidsGlsl()), the falls' run takes the same; the
  // ground's lace loops to its uniform bound (mud-ground.js SLATE_LOOP).
  assert.ok(
    fragment.includes(rapidsGlsl("slateRp", RAPIDS_AT, RAPIDS, "slateCoastStudy", "slateLoop")),
  );
  // Their froth joins the stream's before the froth's roughness and the mirror give way to it.
  const call = fragment.indexOf(
      "slateRpP = slateRpRapids(slateRpU.y, slateRpA, slateRpR, slateFlow, slateRpFP)",
    ),
    froth = fragment.indexOf("slateFoam = max(slateFoam, slateRapid);"),
    rough = fragment.indexOf("roughnessFactor = mix(roughnessFactor, .85, slateFoam);");
  assert.ok(call > 0 && froth > call && rough > froth);
  assert.ok(
    fragment.includes(
      `slateRapid = slateRpP.z*slatePuddle*(1.0-${RAPIDS.text}*slateBehindText());`,
    ),
  );
  // Only on the river's last stretch, and their slopes and blur in the mirror.
  assert.match(fragment, /step\(slateRiverQ\.y-\(-114\.\d+\), 22\.0\)/);
  assert.ok(fragment.includes("slateRoughT = max(slateRoughT, slateRpP.w);"));
  material.dispose();
});

test("the mirrored flame is the flame's own light as the frame shows it, after the knee, at the flame's size", () => {
  const shader = PHYSICAL(),
    material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  material.onBeforeCompile(shader);
  assert.equal(shadeSlatePuddles(shader), true);
  const fragment = shader.fragmentShader,
    at = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4)));
  // lanternFire's width with no floor, and its fire and glass light with the
  // gain clipped at white (as the grade clamps the real flame), in the ramp's
  // hue and 1 at the core.
  assert.match(
    fragment,
    /float fw = 0\.0682\*sin\(3\.1416\*pow\(fs, \.74\)\)\*\(1\.0-\.22\*fs\), fx = /,
  );
  assert.ok(
    fragment.includes(
      `dot(min(slateFire*${LANTERN_FLAME.gain}, 1.0), vec3(.2126, .7152, .0722))/0.9994;`,
    ),
  );
  assert.match(
    fragment,
    /\*\(1\.0-\.5\*slateCone\)\*\(1\.0-\.6\*smoothstep\(\.62, 1\.0, fu\)\)\*smoothstep\(\.002, \.016, fw\)/,
    "the vapour cone, the tip fade and the thin-width fade",
  );
  // The body, MIRROR_FLAME.width of the flame's, ramps as the flame's (which
  // has no AA): only a falloff narrower than a pixel footprint widens to one.
  assert.ok(
    fragment.includes(
      `smoothstep(${at(0.3 * MIRROR_FLAME.width)}*fw-fa*.6, ${at(MIRROR_FLAME.width)}*fw+fa*.6, fx)`,
    ),
  );
  assert.ok(fragment.includes("fa = max(fp-.7*fw, 1e-4)"));
  // Its ends sit MIRROR_FLAME.inset footprints inside the flame's.
  assert.ok(
    fragment.includes(
      `fu = ((ly-0.49)/fh-${at(MIRROR_FLAME.mid)})*(1.0+${at((2 * MIRROR_FLAME.inset) / MIRROR_FLAME.span)}*fp/fh)+${at(MIRROR_FLAME.mid)}`,
    ),
  );
  // After the knee, at the knee's share of the flame's peak (its core at the lamp's light).
  const knee = fragment.indexOf("slateRefl *= slateKnee/max(slateY, 1e-5);");
  const add = fragment.indexOf(
    "slateRefl += slateFlameW*(0.5*(1.0-exp(-(slateY+slateFlamePk*slateF)/0.5))-slateKnee);",
  );
  assert.ok(
    knee > 0 && add > knee && add < fragment.indexOf("vec3 slateZoneRefl = slateRefl*slateWater;"),
  );
  // Behind the name and intro it passes the ground's text knee (mud-ground.js SLATE_WATER.text).
  assert.ok(
    fragment.includes(
      "reflectedLight.indirectSpecular += slateTextKnee(slateZoneRefl, slateBehind);",
    ),
  );
  const core = LANTERN_FLAME.color.core;
  assert.ok(
    fragment.includes(
      `slateFlamePk = ${at(0.2126 * core[0] + 0.7152 * core[1] + 0.0722 * core[2])}*slateLampY;`,
    ),
  );
  // The glass carries the flame's light with the flame module; without it, the faint glow stays.
  assert.ok(
    fragment.includes("+.02*exp(-3.0*slateGlobe*slateGlobe))*(1.0-step(.01, slateFlame.x));"),
  );
  assert.ok(fragment.includes(`*slateGlassM*step(.01, slateFlame.x)/${LANTERN_FLAME.gain};`));
  // Measured 2026-10-09 (desktop high and balanced, phone balanced, Lantern
  // study and Root and lantern, calm water, both ends of the move): the
  // image's widths at 30% and 50% of its peak are 0.9-1.1x the flame's in the
  // same frame, its peak under 0.75x.
  assert.deepEqual({ ...MIRROR_FLAME }, { width: 1, inset: 0.7, span: 0.65, mid: 0.46 });
  material.dispose();
});

test("the ground shading's clock reads the flame's own holds: reduced motion and a visitor pause", async () => {
  const saved = {
    matchMedia: globalThis.matchMedia,
    BabelSite: globalThis.BabelSite,
  };
  const state = { reduced: false, paused: false };
  globalThis.matchMedia = (query) => ({
    get matches() {
      return query === "(prefers-reduced-motion: reduce)" && state.reduced;
    },
  });
  globalThis.BabelSite = { scene: { isVisitorPaused: () => state.paused } };
  const r = linkRig({ revealed: true, parallel: false }),
    clock = frames();
  try {
    settleRoots(r.terrain, r.ground, r.rendering, r.base, () => {}, null);
    await clock.step(2);
    const drips = r.ground.userData.slateDrips,
      camera = new PerspectiveCamera();
    for (const hold of ["reduced", "paused"]) {
      state[hold] = true;
      const before = drips.uniform.value;
      for (let i = 0; i < 4; i++) {
        r.ground.onBeforeRender(null, r.root, camera);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(drips.uniform.value, before, hold);
      state[hold] = false;
    }
    const before = drips.uniform.value;
    for (let i = 0; i < 3; i++) {
      r.ground.onBeforeRender(null, r.root, camera);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(drips.uniform.value > before && drips.uniform.value - before <= 0.3, "running again");
    r.terrain.dispose();
    r.tufts.dispose();
    r.material.dispose();
  } finally {
    clock.restore();
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
  }
});

test("the puddle mirror's restated constants follow their sources", async () => {
  // The zones (SLATE_PUDDLES as estatePoint() places them) and the lantern.
  assert.deepEqual(LANTERN_FOOT, estateLantern());
  SLATE_PUDDLES.zones.forEach((zone, i) => {
    const point = estatePoint(zone.anchor, zone.deg, zone.dist),
      mine = PUDDLE_ZONES[i];
    assert.ok(Math.abs(mine.x - point.x) < 1e-9 && Math.abs(mine.z - point.z) < 1e-9);
    assert.equal(mine.radius, zone.radius);
    assert.equal(mine.stretch, zone.stretch ?? 1);
    assert.ok(Math.abs((Math.atan2(mine.s, mine.c) * 180) / Math.PI - (zone.along ?? 0)) < 1e-9);
  });
  // The reflected sky: the terrain horizon and the puddles' zenith.
  assert.deepEqual(
    PUDDLE_MIRROR.horizon,
    TERRAIN_HORIZON.match(/[\d.]+/g)
      .slice(1)
      .map(Number),
  );
  assert.deepEqual(PUDDLE_MIRROR.zenith, SLATE_PUDDLES.zenith);
  // The drip-line puddles keep SLATE_PUDDLES' roughness and gain; only the lantern's gives up GGX.
  assert.deepEqual([SLATE_PUDDLES.roughness, SLATE_PUDDLES.specular], [0.12, 4]);
  assert.ok(PUDDLE_MIRROR.ggxKeep < 1 && PUDDLE_MIRROR.f0 === 0.02);
  // The soft shore restates the ground's own.
  assert.deepEqual(PUDDLE_MIRROR.soft.shore, SLATE_LOOK.soft.shore);
  assert.equal(PUDDLE_MIRROR.soft.footprint, SLATE_LOOK.soft.footprint);
  // The eased floor (terrain-build.js slateLow): level water keeps its ray within a few hundredths,
  // and a ripple that would point it down never takes it under the floor.
  const { lowest } = PUDDLE_MIRROR,
    floored = (y, view = 1) => {
      const d = y - lowest * view;
      return lowest * view + 0.5 * (d + Math.sqrt(d * d + 0.01 * view * view));
    };
  assert.ok(lowest > 0.4 && lowest < 0.8);
  assert.ok(Math.abs(floored(1) - 1) < 0.01);
  for (const y of [-1, -0.2, 0, 0.3]) assert.ok(floored(y) > lowest && floored(y) < lowest + 0.05);
  // The lantern as drawn: 1.98 tall from its 2.48 authoring height; its light
  // at the GLB's luminous centre (both variants).
  assert.equal(LANTERN_IMAGE.scale, 1.98 / LANTERN_AUTHORING_HEIGHT);
  for (const tier of ["high", "balanced"]) {
    const { json } = parseGlb(modelBytes("lantern", tier));
    const { luminousCenter, authoredHeight } = json.scenes[json.scene ?? 0].extras.lantern;
    assert.equal(authoredHeight, LANTERN_AUTHORING_HEIGHT);
    assert.ok(Math.abs(luminousCenter[1] - LANTERN_IMAGE.glow) < 1e-4);
  }
  // The reflected flame matches the flame module's v3 profile: the foot, the
  // height at rest, the widest half-width, the gain and the colours of
  // lantern-flame.js's FLAME export (the v3 flame is integrated, so the export
  // must exist: a missing export fails here rather than falling back to
  // restated numbers), and lanternFire's light held in the glass, read from its
  // source (GLASS and the halo and glare it draws; the chunk exports no more).
  const flame = await import("../src/scene/lantern-flame.js");
  assert.ok(flame.FLAME, "lantern-flame.js exports the v3 FLAME profile");
  const { glass, ...profile } = LANTERN_FLAME;
  assert.deepEqual(profile, {
    base: flame.FLAME.base,
    height: flame.FLAME.height,
    halfWidth: flame.FLAME.halfWidth,
    gain: flame.FLAME.gain,
    color: flame.FLAME.color,
  });
  const flameSource = readFileSync(
    new URL("../src/scene/lantern-flame.js", import.meta.url),
    "utf8",
  );
  const [halo, fill, glare] = flameSource
    .match(/const GLASS = \{\s*halo: ([\d.]+),\s*fill: ([\d.]+),\s*rim: [\d.]+,\s*glare: ([\d.]+),/)
    .slice(1)
    .map(Number);
  const spot = (name, strength) =>
    flameSource
      .match(
        new RegExp(
          `vec2 ${name} = vec2\\(q\\.x / ([\\d.]+), \\(q\\.y - FLAME_BASE - ([\\d.]+) \\* h\\) / \\(([\\d.]+) \\* h\\)\\);\\s*(?:vec3 glass =|glass \\+=) vec3\\(([\\d., ]+)\\) \\* (?:\\()?\\$\\{n\\(GLASS\\.${strength}\\)\\}`,
        ),
      )
      .slice(1)
      .map((v, i) => (i === 3 ? v.split(",").map(Number) : Number(v)));
  const [haloShape, glareShape] = [spot("g", "halo"), spot("b", "glare")];
  assert.deepEqual(
    { ...glass },
    {
      halo: [halo, ...haloShape.slice(0, 3)],
      fill,
      glare: [glare, ...glareShape.slice(0, 3)],
      warm: haloShape[3],
      pale: glareShape[3],
    },
  );
  // The moon key the occlusion is baked along is the scene's key light.
  const index = readFileSync(new URL("../src/scene/index.js", import.meta.url), "utf8");
  const [, x, y, z] = index
    .match(/directionalPosition:\s*\{\s*x:\s*([\d.]+),\s*y:\s*([\d.]+),\s*z:\s*([\d.]+)/)
    .map(Number);
  const length = Math.hypot(x, y, z);
  assert.deepEqual(KEY_LIGHT, [x / length, y / length, z / length]);
  // The trunk occluder stands on TREE_FOOTING + TRUNK.
  const shader = PHYSICAL(),
    material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  material.onBeforeCompile(shader);
  shadeSlatePuddles(shader);
  const at = (v) => {
    const r = +v.toFixed(2);
    return Number.isInteger(r) ? r.toFixed(1) : String(r);
  };
  assert.ok(
    shader.fragmentShader.includes(
      `vec2 slateO = slateP.xz-vec2(${at(TREE_FOOTING.x + TRUNK[0])},${at(TREE_FOOTING.z + TRUNK[1])});`,
    ),
  );
  assert.ok(
    shader.fragmentShader.includes(
      `length(w.xz-vec2(${at(LANTERN_FOOT.x)},${at(LANTERN_FOOT.z)})) < .3`,
    ),
  );
  material.dispose();
});

function rig(loadTerrain) {
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  let invalidations = 0;
  const film = createFilmScene({
    ground,
    groundHeight: () => 0,
    loadTerrain,
    skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
    rendering: { setFilmTreatment() {} },
    atmosphere: { setFilmTreatment() {} },
    invalidate() {
      invalidations++;
    },
  });
  return { ground, film, invalidations: () => invalidations };
}

test("late terrain stays detached while film is inactive and restores before disposal", async () => {
  let complete;
  const r = rig(() => new Promise((resolve) => (complete = resolve)));
  const original = r.ground.geometry;
  r.film.setActive(true);
  r.film.setActive(false);
  complete({ createEarthGeometry });
  await r.film.ready;
  assert.ok(r.ground.geometry === original);
  r.film.setActive(true);
  const derived = r.ground.geometry;
  let freed = 0;
  derived.addEventListener("dispose", () => {
    freed++;
    assert.ok(r.ground.geometry === original);
  });
  r.film.dispose();
  r.film.dispose();
  assert.equal(freed, 1);
  assert.equal(r.invalidations(), 1);
  original.dispose();
  r.ground.material.dispose();
});

test("the terrain chunk is requested only when the film activates, once, and a failure keeps the borrowed ground", async () => {
  // No early request with the scene: fetched beside the reveal's own work,
  // the chunk slowed the reveal, while the sliced build still lands inside
  // the canvas's fade when it starts on activation.
  let requests = 0,
    builds = 0;
  const r = rig(() => {
    requests++;
    return Promise.resolve({
      createEarthGeometry() {
        builds++;
        return null;
      },
    });
  });
  assert.equal(requests, 0);
  r.film.setActive(true);
  r.film.setActive(false);
  r.film.setActive(true);
  await r.film.ready;
  assert.deepEqual([requests, builds], [1, 1], "one request and one build across reactivation");
  r.film.dispose();
  const failed = rig(() => Promise.reject(new Error("offline")));
  const original = failed.ground.geometry;
  failed.film.setActive(true);
  await failed.film.ready;
  assert.ok(failed.ground.geometry === original);
  failed.film.dispose();
  for (const each of [r, failed]) {
    each.ground.geometry.dispose();
    each.ground.material.dispose();
  }
  // film-scene.js holds the chunk's only import (scene-bootstrap.test.mjs).
});

test("failed terrain settlement frees its geometry and cannot expose it on film reactivation", async () => {
  const terrain = new BoxGeometry();
  let builds = 0,
    settlements = 0,
    freed = 0;
  const r = rig(async () => ({
    createEarthGeometry() {
      builds++;
      return terrain;
    },
    settleRoots() {
      settlements++;
      throw new Error("shore preparation failed");
    },
  }));
  const original = r.ground.geometry;
  terrain.addEventListener("dispose", () => {
    freed++;
    assert.ok(r.ground.geometry === original, "borrowed ground remains visible during cleanup");
  });
  try {
    r.film.setActive(true);
    assert.equal(await r.film.ready, undefined);
    assert.ok(r.ground.geometry === original);
    assert.equal(freed, 1);
    r.film.setActive(false);
    r.film.setActive(true);
    assert.equal(await r.film.ready, undefined);
    assert.ok(r.ground.geometry === original, "reactivation cannot publish failed terrain");
    assert.deepEqual([builds, settlements, freed], [1, 1, 1], "no implicit retry or second free");
    assert.equal(r.invalidations(), 0);
  } finally {
    r.film.dispose();
    assert.equal(freed, 1);
    original.dispose();
    r.ground.material.dispose();
  }
});

test("the film's ready resolves to the root-aware ground once the roots settle", async () => {
  const r = rig(() => import("../src/scene/terrain-build.js"));
  r.film.setActive(true);
  const height = await r.film.ready;
  assert.equal(typeof height, "function");
  assert.equal(typeof r.ground.material.userData.slateRoot, "function");
  assert.equal(r.ground.material.userData.coastRockUniforms.coastAlbedoOn.value, 0);
  assert.equal(r.invalidations(), 1, "the terrain and its shading invalidate one atomic frame");
  // On flat ground the knoll adds only its collar's dome, and the relief, the
  // crook hollows and the lips shape the soil about the tree (at a vertex,
  // exactly as built; between vertices, as rendered); open ground stays at 0.
  assert.ok(Math.abs(height(67.5, 35.25) - rootSupportHeight(67.5, 35.25, () => 0)) < 1e-6);
  for (const [x, z] of [
    [TREE_FOOTING.x + 12.1, TREE_FOOTING.z - 1.1],
    [TREE_FOOTING.x, TREE_FOOTING.z],
    [TREE_FOOTING.x + TRUNK[0], TREE_FOOTING.z + TRUNK[1]],
  ])
    assert.ok(Math.abs(height(x, z) - rootSupportHeight(x, z, () => 0)) < 0.03, `${x},${z}`);
  assert.equal(height(0, 0), 0);
  // Past 88 units it keeps the film's analytic land with the rendered bed's
  // lift from its coarse plane; at the coastal shelf it uses the physical
  // channel directly. The walk reads the bed, never the separate water cap.
  const film = filmHeight(() => 0, true),
    coarse = terrainSurface(() => 0),
    bed = terrainHeight(r.ground.geometry),
    channel = riverChannel(film);
  for (const [x, z] of [
    [TREE_FOOTING.x + 30, TREE_FOOTING.z],
    [100, 40],
    [-120, 30],
    [79, 80.5],
  ]) {
    const expected =
      coastDistance(x, z) < SHORE.shelf ? channel.bed(x, z) : film(x, z) + bed(x, z) - coarse(x, z);
    assert.ok(Math.abs(height(x, z) - expected) < 1e-9, `${x},${z}`);
  }
  assert.ok(height(-120, 30) < film(-120, 30) - 0.2, "the published walk height follows the bed");
  assert.ok(height(TREE_FOOTING.x + 30, TREE_FOOTING.z) > 0);
  // The coast's stone is not up yet: the walk stops short of its shelf.
  assert.equal(height.shore(80, 80), coastDistance(80, 80) - SHORE.shelf);
  const geometry = r.ground.geometry;
  r.film.dispose();
  assert.equal(r.ground.material.userData.slateRoot, undefined, "disposal withdraws the shading");
  assert.ok(r.ground.geometry !== geometry);
  r.ground.geometry.dispose();
  r.ground.material.dispose();
});

test("failed or disposed optional terrain retains the borrowed fallback without late allocation", async () => {
  const failed = rig(() => Promise.reject(new Error("missing chunk")));
  const original = failed.ground.geometry;
  failed.film.setActive(true);
  await failed.film.ready;
  assert.ok(failed.ground.geometry === original);
  failed.film.dispose();
  let complete,
    builds = 0;
  const late = rig(() => new Promise((resolve) => (complete = resolve)));
  late.film.setActive(true);
  late.film.dispose();
  complete({
    createEarthGeometry() {
      builds++;
    },
  });
  await late.film.ready;
  assert.equal(builds, 0);
  assert.equal(late.invalidations(), 0);
  original.dispose();
  failed.ground.material.dispose();
  late.ground.geometry.dispose();
  late.ground.material.dispose();
});

test("the stream's channel leans through its bends and never reaches the lantern's footing", () => {
  const { depth, rise, cut } = STREAMS.bed;
  // Under its water inside its banks, level with it on them, above it beyond.
  for (const side of [-0.6, 0, 0.6])
    for (const r of [0, 0.5, 0.9, 1, 1.3, 2]) {
      const h = streamBedAt(r, Infinity, side);
      assert.ok(r < 1 ? h < 0 : h >= 0, `${r} ${side}`);
    }
  // Deeper and steeper under the outside (cut) bank than up the inside (point) bar.
  assert.ok(streamBedAt(0.6, Infinity, 0.6) < streamBedAt(0.6, Infinity, -0.6));
  assert.ok(streamBedAt(1.5, Infinity, 0.6) > streamBedAt(1.5, Infinity, -0.6));
  assert.ok(streamBedAt(4, Infinity, 1) <= rise * cut + 1e-9);
  assert.ok(Math.abs(streamBedAt(0, Infinity, 0) + depth) < 1e-12);
  // The bends are signed turns within -1..1, both ways along this course.
  const { bends } = STREAM_LINES[0];
  assert.ok(bends.every((b) => b >= -1 && b <= 1));
  assert.ok(Math.min(...bends) < -0.3 && Math.max(...bends) > 0.3);
  // Nothing is carved within the footing's keep, and the lantern's foot stays clear of the water.
  const base = () => 0;
  for (let a = 0; a < 360; a += 10)
    for (const d of [0.3, 0.8, 1.25]) {
      const x = LANTERN_FOOT.x + d * Math.cos((a * Math.PI) / 180),
        z = LANTERN_FOOT.z + d * Math.sin((a * Math.PI) / 180);
      assert.ok(streamCarve(x, z, 0, 0) === 0, `carved at ${x},${z}`);
      assert.ok(Math.abs(channelCarve(x, z, base(x, z), 0) - riverCarve(x, z, 0, 0)) < 1e-12);
    }
  for (let a = 0; a < 360; a += 5) {
    const x = LANTERN_FOOT.x + 1.4 * Math.cos((a * Math.PI) / 180),
      z = LANTERN_FOOT.z + 1.4 * Math.sin((a * Math.PI) / 180);
    assert.ok(streamRadius(x, z) > 1, `water within 1.4 of the lantern at ${x},${z}`);
  }
});

test("the water's banks: gravel bars, reeds and debris stay out of the water, off the lantern and the roots, on their own seeds", () => {
  const surface = () => 0,
    soil = { r: 0.36, g: 0.31, b: 0.28 };
  const banks = scatterBanks(surface, soil),
    again = scatterBanks(surface, soil);
  sameValues(banks.attributes.position.array, again.attributes.position.array);
  const p = banks.attributes.position,
    c = banks.attributes.color;
  // None lies in the river: the few that would are left out.
  assert.ok(
    banks.userData.gravel > WATER_BANKS.gravel.count * 0.9 &&
      banks.userData.gravel < WATER_BANKS.gravel.count,
  );
  assert.ok(
    banks.userData.debris > WATER_BANKS.debris.count * 0.8 &&
      banks.userData.debris <
        WATER_BANKS.debris.count + STREAMS.stones.list.length * WATER_BANKS.debris.eddy,
  );
  // A share of whole pieces for balanced (estate-ground-detail.js).
  assert.deepEqual(banks.userData.fine, [0, p.count]);
  assert.equal(banks.userData.finePieces[0], 0);
  assert.ok(p.count / 3 < 78000, `${p.count / 3} triangles`);
  const pieces = banks.userData.finePieces;
  let inWater = 0;
  for (let k = 0; k < pieces.length; k++) {
    // Each piece's first vertex lies within its footprint.
    const i = pieces[k],
      x = p.getX(i),
      z = p.getZ(i);
    assert.ok(
      Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > WATER_BANKS.gravel.lantern - 0.15,
    );
    assert.equal(rootCovered(x, z), false, `piece ${k} under a root`);
    // Its middle: no pebble, leaf or twig lies in the river.
    const end = pieces[k + 1] ?? p.count;
    let mx = 0,
      mz = 0;
    for (let v = i; v < end; v++) {
      assert.equal(
        rootCovered(p.getX(v), p.getZ(v)),
        false,
        `piece ${k} vertex ${v - i} under a root`,
      );
      mx += p.getX(v) / (end - i);
      mz += p.getZ(v) / (end - i);
    }
    // Probe the projected triangle interiors and edges too: a long twig can
    // cross a covered root cell while all three corners remain outside it.
    for (let v = i; v < end; v += 3)
      for (let a = 0; a <= 4; a++)
        for (let b = 0; b <= 4 - a; b++) {
          const c = 4 - a - b,
            tx = (p.getX(v) * a + p.getX(v + 1) * b + p.getX(v + 2) * c) / 4,
            tz = (p.getZ(v) * a + p.getZ(v + 1) * b + p.getZ(v + 2) * c) / 4;
          assert.equal(rootCovered(tx, tz), false, `piece ${k} footprint under a root`);
        }
    assert.ok(riverRadius(mx, mz) >= WATER_BANKS.gravel.shore - 0.01, `piece ${k} in the river`);
    if (streamRadius(mx, mz) < 0.75 || riverRadius(mx, mz) < 1) inWater++;
  }
  // Only the eddy leaves and twigs behind the stones float, on the stream (the
  // waterline's lie at its edge), and nothing on the river.
  assert.ok(
    inWater <= STREAMS.stones.list.length * WATER_BANKS.debris.eddy,
    `${inWater} in the water`,
  );
  for (let i = 0; i < c.count; i++)
    assert.ok(Math.max(c.getX(i), c.getY(i), c.getZ(i)) < 0.25, "never brighter than wet gravel");
  banks.dispose();
  again.dispose();
  // The reeds: the rushes' clumps on the stream's banks, never in its water.
  const reeds = plantReeds(surface),
    q = reeds.attributes.position;
  assert.equal(reeds.userData.clumps, STREAM_REEDS.clumps);
  sameValues(plantReeds(surface).attributes.position.array, q.array);
  for (let i = 0; i < q.count; i += 2) {
    const x = q.getX(i),
      z = q.getZ(i);
    if (q.getY(i) > 0.05) continue; // a stem's foot
    assert.ok(streamRadius(x, z) > 1, `a reed stands in the stream at ${x},${z}`);
    assert.ok(Math.hypot(x - LANTERN_FOOT.x, z - LANTERN_FOOT.z) > STREAM_REEDS.lantern - 0.3);
  }
  reeds.dispose();
});

test("the drifting leaves ride the stream on the drips' clock and hold when it holds", () => {
  const leaves = driftLeaves(0),
    p = leaves.attributes.position,
    update = leaves.userData.update;
  assert.equal(p.count, WATER_BANKS.drift.count * 24);
  update(3);
  const at3 = Float32Array.from(p.array);
  update(3);
  assert.deepEqual(Float32Array.from(p.array), at3, "a held clock holds them still");
  update(4);
  assert.notDeepEqual(Float32Array.from(p.array), at3, "a running clock carries them");
  // On the water's height (the river's where it leaves the river, falling toward the roots: the
  // lantern's foot is at 0 here), within the stream's banks.
  const { level, drop } = STREAMS.bed;
  for (let i = 0; i < p.count; i += 24) {
    assert.ok(
      p.getY(i) > level - drop - 0.03 && p.getY(i) < level + 0.04,
      `a leaf off the water at ${i}`,
    );
    assert.ok(streamRadius(p.getX(i), p.getZ(i)) < 1.3, `a leaf off the stream at ${i}`);
  }
  leaves.dispose();
});

test("the river stands back from the lantern, preserves the coastal course and opens into the plain", () => {
  // The rerouted foreground keeps every control needed to preserve the
  // coastal samples, including the tangent entering the unchanged datum.
  const prefix = [
    [33.1, 52.6, 3.9, 5],
    [17.1, 36.6, 3.3, 3],
    [1.1, 30.6, 2.9, 3],
    [-14.9, 32.6, 2.8, 3],
    [-29.9, 30.6, 2.7, 3],
    [-41.9, 23.6, 2.5, 2.5],
    [-43.9, 14.6, 2.3, 2],
    [-36.9, 9.1, 2.1, 1.5],
    [-21, 0.4, 2, 0.9],
    [-13, -0.9],
    [-8.6, -3.1],
  ];
  assert.deepEqual(RIVER.path.slice(0, prefix.length), prefix);
  assert.deepEqual(RIVER.datum, [9, 8.109509849439533]);
  const coastal = (line) => line.filter(([, , s]) => s <= 8.11);
  assert.deepEqual(
    coastal(RIVER_LINE),
    coastal(riverLine({ ...RIVER, path: prefix })),
    "coastal coordinates, stations, widths and wobble phases remain exact",
  );
  const near = [
    [-7.1, -5.2],
    [-6.4, -7.5],
    [-6.5, -9.7],
    [-7.3, -11.6],
    [-8.7, -13.5],
    [-9.9, -15.7],
    [-9.9, -19],
    [-8.4, -22.5, 2, 3],
  ];
  assert.deepEqual(RIVER.path.slice(prefix.length, prefix.length + near.length), near);
  assert.ok(riverAt(LANTERN_FOOT.x, LANTERN_FOOT.z).d >= 8.5);
  // About the tree, as far as the supports, pins, drips, rushes and banks reach, it is \`width\` wide.
  for (const [x, z, , w, phase] of RIVER_LINE)
    if (Math.hypot(x - TREE_FOOTING.x, z - TREE_FOOTING.z) < 25) {
      assert.equal(w, RIVER.width);
      assert.equal(phase, 0);
    }
  // Its course: no bend tighter than its banks' reach (beyond the fold after the lantern, out of
  // every frame), no sharp turn, its width easing (but for the lake), no stretch of it near another.
  const wobble = 1 + RIVER.wobble[0] + RIVER.wobble[1],
    reach = RIVER_BED.reach[1] * wobble;
  for (let k = 1; k + 1 < RIVER_LINE.length; k++) {
    const [ax, az] = RIVER_LINE[k - 1],
      [bx, bz, , w] = RIVER_LINE[k],
      [cx, cz] = RIVER_LINE[k + 1],
      u = [bx - ax, bz - az],
      v = [cx - bx, cz - bz],
      angle = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    if (Math.hypot(bx - LANTERN_FOOT.x, bz - LANTERN_FOOT.z) < 12) continue;
    assert.ok(angle < (25 * Math.PI) / 180, `turn at ${bx},${bz}`);
    assert.ok(
      (Math.hypot(...u) + Math.hypot(...v)) / 2 / Math.max(angle, 1e-9) > w * reach,
      `fold at ${bx},${bz}`,
    );
  }
  for (let i = 0; i < RIVER_LINE.length; i++)
    for (let j = i + 1; j < RIVER_LINE.length; j++) {
      const [xi, zi, si, wi] = RIVER_LINE[i],
        [xj, zj, sj, wj] = RIVER_LINE[j];
      if (sj - si > 3 * (wi + wj) * reach)
        assert.ok(Math.hypot(xi - xj, zi - zj) > (wi + wj) * reach, `${xi},${zi} near ${xj},${zj}`);
    }
  // One end pours off the cliffs past the fault (ocean.js riverFalls()), the other runs
  // off the plain past its edge; the lake is the widest, 60 units across.
  const out = ([x, z]) => Math.max(Math.abs(x), Math.abs(z));
  assert.ok(coastDistance(RIVER_LINE[0][0], RIVER_LINE[0][1]) < 0);
  assert.ok(out(RIVER_LINE.at(-1)) > 192);
  assert.equal(Math.max(...RIVER_LINE.map(([, , , w]) => w)), 30);
  // Its water keeps 10 units beyond the watch's grass (its tufts grow 10.5 to 27.5 out), so no
  // tuft about the watch or the tree moves; and every rock and its pebbles stand out of the water.
  for (const [x, z, , w] of RIVER_LINE)
    assert.ok(Math.hypot(x, z) - w * wobble > 37.5, `${x},${z}`);
  for (const rock of rockKeepouts()) {
    if (Math.hypot(rock.x - LANTERN_FOOT.x, rock.z - LANTERN_FOOT.z) < 12) continue; // the stream's own stones
    const { d, w } = riverAt(rock.x, rock.z);
    assert.ok(d - w * wobble > rock.radius, `rock at ${rock.x},${rock.z}`);
  }
  // The foothills open along it: flat on its floor, closing over the shoulder; there are no foothills
  // within 3 units of the fine grid's window, so the carved river and the supports keep their ground;
  // and out on the plain its water lies at the plain's level.
  const { floor, shoulder } = RIVER.valley;
  for (let x = FINE_WINDOW.x[0] - 3; x <= FINE_WINDOW.x[1] + 3; x += 0.75)
    for (let z = FINE_WINDOW.z[0] - 3; z <= FINE_WINDOW.z[1] + 3; z += 0.75)
      assert.equal(foothillHeight(TREE_FOOTING.x + x, TREE_FOOTING.z + z), 0);
  const surface = terrainSurface(groundBase());
  let far = 0;
  for (const [x, z, , w] of RIVER_LINE) {
    // (Its last run to the falls is on the cliffs' shelf, over the terrain's drop.)
    if (out([x, z]) > 185 || coastDistance(x, z) < SHORE.drop + 4.5) continue;
    if (foothillHeight(x, z) > 0) assert.equal(valleyGap(x, z), 1, `${x},${z}`);
    if (Math.hypot(x, z) > 113) {
      assert.ok(Math.abs(surface(x, z) - TERRAIN_BASE) < 0.02, `${x},${z}: ${surface(x, z)}`);
      far++;
    }
    // Beyond the shoulder the ridges keep their height.
    const [nx, nz] = [x + (floor * w + shoulder + 1), z],
      beside = riverAt(nx, nz);
    if (beside.d > floor * beside.w + shoulder) assert.equal(valleyGap(nx, nz), 0);
  }
  // (Its north-east reach ends at the cliffs now: only the south-west runs out on the far plain.)
  assert.ok(far > 12, `${far} samples out on the far plain`);
  // The far fires stand on the foothills' full height, never in the gap.
  for (const fire of farFireLayout())
    if (Math.abs(fire.x) < 192 && Math.abs(fire.z) < 192 && foothillHeight(fire.x, fire.z) > 0)
      assert.equal(valleyGap(fire.x, fire.z), 0, `fire at ${fire.x},${fire.z}`);
  // Far water keeps the sky still: the coarse current fades where it would fall under a few pixels,
  // and the mirror's lantern plane eases back to the water's own place away from the lantern.
  assert.deepEqual(RIVER_RIPPLE.fade, [1.5, 3]);
  assert.deepEqual(PUDDLE_MIRROR.plane, [14, 28]);
  const material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  const shader = PHYSICAL();
  material.onBeforeCompile(shader);
  shadeSlateGround(shader);
  assert.ok(
    shader.fragmentShader.includes(
      `float slateFF = smoothstep(1.5, 3.0, ${+(1 / RIVER_RIPPLE.coarse[1]).toFixed(4)}/slateFP);`,
    ),
  );
  // About as long as wide, so the mirror never rules the ripples into brushed streaks.
  assert.ok(
    RIVER_RIPPLE.coarse[1] / RIVER_RIPPLE.coarse[0] < 1.6 &&
      RIVER_RIPPLE.fine[1] / RIVER_RIPPLE.fine[0] < 1.6,
  );
  assert.match(
    shader.fragmentShader,
    /slateP = mix\(slateP, vMudWorld, smoothstep\(14\.0, 28\.0, length\(vMudWorld\.xz-vec2\(50\.92, ?33\.36\)\)\)\);/,
  );
  material.dispose();
});

test("the lantern on moving water is a column of glints off the ripples, its mirrored flame giving way to them", () => {
  const material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  const shader = PHYSICAL();
  material.onBeforeCompile(shader);
  shadeSlateGround(shader);
  const fragment = shader.fragmentShader;
  // The glints' own ripples, the current's finest, tumbling with it.
  assert.ok(fragment.includes("vec3 slateGlR = "));
  assert.ok(
    fragment.includes("slateNG = normalize(vec3(-slateG.x-slateGG.x, 1.0, -slateG.y-slateGG.y));"),
  );
  // Only on moving water, off the level plane the image takes (slateP), after the knee and before the text's.
  const glint = fragment.indexOf("if (slateRough > 0.0 && dot(slateLamp, slateLamp) > 0.0) {");
  assert.ok(glint > 0 && glint < fragment.indexOf("vec3 slateZoneRefl = slateRefl*slateWater;"));
  assert.ok(fragment.includes("vec3 slateLD = slateLampW-slateP;"));
  // The flame's mirrored image and its lit cage give way on moving water; the dark cage stays.
  assert.ok(
    fragment.includes(`slateFlameW *= slateSharp*(1.0-${LANTERN_GLINT.image}*slateRough);`),
  );
  assert.ok(
    fragment.includes(
      `vec3 slateCageC = vec3(.012, .013, .026)+slateLamp*(1.0-${LANTERN_GLINT.image}*slateRough)*(`,
    ),
  );
  assert.ok(LANTERN_GLINT.image > 0.5 && LANTERN_GLINT.image < 1);
  // Ripples about as long as wide, gentle, and a glow the size of the lantern's glass.
  const [along, across] = LANTERN_GLINT.cells;
  assert.ok(along / across < 1.6 && LANTERN_GLINT.slope > 0.03 && LANTERN_GLINT.slope < 0.15);
  assert.ok(LANTERN_GLINT.size > 0.05 && LANTERN_GLINT.size < 0.5);
  material.dispose();
});

test("the ground's math-only loops run to a uniform bound of 1, so FXC keeps them as loops", () => {
  const shader = PHYSICAL(),
    material = new MeshStandardMaterial(),
    map = { isTexture: true };
  configureGroundShading(material, true, { detail: map, grit: map, relief: map });
  material.onBeforeCompile(shader);
  shadeSlateGround(shader);
  const fragment = shader.fragmentShader;
  assert.equal(shader.uniforms.slateLoop, SLATE_LOOP.slateLoop);
  assert.equal(SLATE_LOOP.slateLoop.value, 1);
  assert.equal(count(fragment, "uniform int slateLoop;"), 1);
  assert.match(fragment, /for\(int r=0;r<\d+\*slateLoop;r\+\+\)/, "the river's runs");
  // The crumbs', the stream's and the rapids' lace cells: none left at a constant bound.
  assert.equal(count(fragment, "j <= slateLoop; j++) for (int i = -1; i <= slateLoop;"), 2);
  assert.equal(count(fragment, "j<=slateLoop;j++)for(int i=-1;i<=slateLoop;"), 1);
  assert.doesNotMatch(fragment, /for ?\(int j ?= ?-1; ?j ?<= ?1; ?j\+\+\)/);
});

test("a tree opening links the slate's shaded program early on a stand-in it releases", () => {
  const material = new MeshStandardMaterial(),
    ground = new Mesh(new BoxGeometry(), material),
    compiled = [],
    targets = [];
  let disposed = 0;
  const rendering = {
    renderer: {
      compile() {},
      extensions: { has: (name) => name === "KHR_parallel_shader_compile" },
      getContext: () => ({ isContextLost: () => false }),
      getRenderTarget: () => "canvas",
      setRenderTarget: (target) => targets.push(target),
    },
    composer: { readBuffer: "scene target" },
    camera: new PerspectiveCamera(),
    homeScene: new Group(),
    compilePrograms(renderer, object, camera, scene, valid) {
      compiled.push({ key: object.material.customProgramCacheKey(), valid: valid() });
      object.material.addEventListener("dispose", () => disposed++);
      return Promise.resolve(true);
    },
  };
  assert.equal(prelinkSlateGround(ground, rendering), null, "a ground without the slate");
  configureGroundShading(material, true, { detail: { isTexture: true } });
  const handle = prelinkSlateGround(ground, rendering);
  assert.deepEqual(compiled, [{ key: "moonlit-slate-v3+root", valid: true }]);
  assert.deepEqual(targets, ["scene target", "canvas"], "against the scene pass's target");
  assert.equal(material.userData.slateRoot, undefined, "the ground itself is untouched");
  // The stand-in builds the same source as the ground will once its shading lands.
  const stand = PHYSICAL(),
    landed = PHYSICAL();
  material.userData.slateRoot = shadeSlateGround;
  material.onBeforeCompile(landed);
  delete material.userData.slateRoot;
  material.onBeforeCompile(stand);
  shadeSlateGround(stand);
  assert.equal(stand.fragmentShader, landed.fragmentShader);
  handle.release();
  handle.release();
  assert.equal(disposed, 1, "released once");
  rendering.renderer.extensions.has = () => false;
  assert.equal(prelinkSlateGround(ground, rendering), null, "a serial driver links on its draw");
});

test("the ground lies under the coast's stone wherever the stone covers it, and its water keeps its height", async () => {
  const terrain = createEarthGeometry(groundBase()),
    p = terrain.attributes.position.array,
    index = terrain.index.array,
    first = terrain.userData.riverBedIndexCount,
    capVertices = new Set(index.subarray(first)),
    bedVertices = new Set(index.subarray(0, first)),
    before = Float32Array.from(p),
    steps = seatUnderStone(terrain);
  let next;
  do next = steps.next();
  while (!next.done);
  assert.ok(next.value > 100);
  for (let v = 0; v < p.length / 3; v++) {
    const d = coastDistance(p[v * 3], -p[v * 3 + 1]);
    if (capVertices.has(v) || d > STONE_SEAT.back[1])
      assert.equal(p[v * 3 + 2], before[v * 3 + 2], "the water and the plain are untouched");
    else if (
      bedVertices.has(v) &&
      d > STONE_SEAT.slope[0] &&
      d < STONE_SEAT.back[0] &&
      before[v * 3 + 2] > 0
    )
      assert.ok(Math.abs(before[v * 3 + 2] - p[v * 3 + 2] - STONE_SEAT.under) < 1e-5);
    else if (bedVertices.has(v) && d > STONE_SEAT.edge && d < 7)
      assert.ok(p[v * 3 + 2] > -5, "the bed's fall to the sea starts under the stone's face");
  }
  // The stone's highest surface over each bed vertex, by brute force along the coast's shots.
  for (const tier of ["high", "balanced"]) {
    const stone = await coastStone(tier),
      cp = stone.attributes.position.array,
      ci = stone.index.array,
      cells = new Map(),
      cell = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
    for (let t = 0; t < ci.length; t += 3) {
      const tri = [ci[t], ci[t + 1], ci[t + 2]].map((v) => [
          cp[v * 3],
          cp[v * 3 + 2],
          cp[v * 3 + 1],
        ]),
        xs = tri.map(([x]) => x),
        zs = tri.map(([, z]) => z);
      for (let a = Math.floor(Math.min(...xs) / 4); a <= Math.floor(Math.max(...xs) / 4); a++)
        for (let b = Math.floor(Math.min(...zs) / 4); b <= Math.floor(Math.max(...zs) / 4); b++) {
          const key = `${a},${b}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(tri);
        }
    }
    const top = (x, z) => {
      let best = -Infinity;
      for (const [a, b, c] of cells.get(cell(x, z)) ?? []) {
        const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(det) < 1e-12) continue;
        const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / det,
          w = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / det;
        if (u >= -1e-6 && w >= -1e-6 && u + w <= 1 + 1e-6)
          best = Math.max(best, u * a[2] + w * b[2] + (1 - u - w) * c[2]);
      }
      return best;
    };
    let checked = 0,
      through = 0;
    for (const v of bedVertices) {
      const x = p[v * 3],
        z = -p[v * 3 + 1],
        d = coastDistance(x, z);
      if (d < 0.5 || d > 6) continue;
      const y = top(x, z);
      if (y === -Infinity) continue;
      checked++;
      if (p[v * 3 + 2] > y) through++;
    }
    assert.ok(checked > 200, `${checked} bed vertices under the stone`);
    assert.ok(through / checked < 0.01, `${tier}: ${through} of ${checked} rise through the slabs`);
    stone.dispose();
  }
  terrain.dispose();
});
