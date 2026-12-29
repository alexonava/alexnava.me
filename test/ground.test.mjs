// The ground: its scattered rocks, its shading and the slate's detail maps.

import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, ShaderLib } from "three";
import { HORIZON_AIR_UNIFORM } from "../src/scene/film-light.js";
import {
  ESTATE,
  estateLantern,
  estatePathDistance,
  estatePoint,
} from "../src/scene/estate-layout.js";
import { streamRadius } from "../src/scene/terrain-build.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import {
  createRockScatter,
  estateContacts,
  PEBBLE_UNDER,
  ROCK_CLUSTERS,
  ROCK_LIB,
  rockKeepouts,
} from "../src/scene/rock-scatter.js";
import {
  createRocks,
  createRockLayout,
  rockClear,
  rockFootprints,
  writeRockContacts,
} from "../src/scene/rock-build.js";
import {
  configureGroundShading,
  createSlateContacts,
  SLATE_CONTACTS,
  slateCalmFor,
  SLATE_LOOK,
  SLATE_NOISE_CELLS,
  SLATE_WATER,
  streamLines,
} from "../src/scene/mud-ground.js";
import {
  createHillSilhouette,
  HORIZON_AIR,
  RANGE_MIST,
  TERRAIN_EDGE,
  TERRAIN_HORIZON,
} from "../src/scene/hill-silhouette.js";
import { EARTH } from "../src/scene/filmic-earth.js";
import {
  advanceMist,
  MIST_DRIFT,
  MIST_PARS,
  MIST_RANGES,
  MIST_UNIFORMS,
  mistDriftAt,
  mistHook,
  mistOn,
  setMistShot,
  setMistTier,
} from "../src/scene/drifting-mist.js";
import { flat as flatCode, source } from "./support/code.mjs";
import { createStoneDetailController } from "../src/scene/stone-detail.js";

const flat = () => 0;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("rock placement is seeded, clear of the estate and every directed shot, and adds one pebble per tall rock", () => {
  const a = rockFootprints(ROCK_LIB),
    b = rockFootprints(ROCK_LIB);
  assert.deepEqual(a, b);
  const tall = ROCK_CLUSTERS.filter(([, , , , , height]) => height >= PEBBLE_UNDER).length;
  const pebbles = a.filter((rock) => rock.pebble),
    stones = a.filter((rock) => rock.stream);
  assert.equal(a.length - pebbles.length - stones.length, ROCK_CLUSTERS.length);
  // The plain has its own stones (plain-shape.js): none of these at the lantern or in the stream.
  assert.equal(stones.length, 0);
  assert.ok(!a.some((rock) => rock.lanternStone));
  assert.ok(pebbles.length >= tall - 1 && pebbles.length <= tall, `${pebbles.length} pebbles`);
  for (const rock of a) {
    // Generated pebbles pass every keep-out; the authored clusters clear the
    // watch's terrace and the tree (the lantern stones are placed at the lantern's foot).
    if (rock.pebble) assert.ok(rockClear(ROCK_LIB, rock.x, rock.z, rock.radius), rock.id);
    else if (rock.stream) {
      // In the stream's water, clear of the lantern's footing.
      assert.ok(streamRadius(rock.x, rock.z) < 1, `${rock.id} out of the water`);
      assert.ok(
        Math.hypot(rock.x - estateLantern().x, rock.z - estateLantern().z) > 1.8,
        `${rock.id} at the lantern`,
      );
      assert.ok(rock.height < 0.3, `${rock.id} takes a contact slot`);
    } else if (!rock.lanternStone) {
      assert.ok(
        Math.hypot(rock.x - ESTATE.watch.x, rock.z - ESTATE.watch.z) >
          ESTATE.watch.clear + rock.radius,
        rock.id,
      );
      assert.ok(
        Math.hypot(rock.x - ESTATE.tree.x, rock.z - ESTATE.tree.z) >
          ESTATE.tree.clear + rock.radius,
        rock.id,
      );
      assert.ok(estatePathDistance(rock.x, rock.z) > ESTATE.path.clear + rock.radius, rock.id);
    }
    for (const other of a) {
      if (other !== rock)
        assert.ok(
          Math.hypot(rock.x - other.x, rock.z - other.z) > 0.5 * (rock.radius + other.radius),
          `${rock.id}/${other.id}`,
        );
    }
  }
  // The growth keep-outs cover every rock and pebble the placement makes.
  const keepouts = rockKeepouts();
  for (const rock of a)
    assert.ok(
      keepouts.some(
        (zone) =>
          Math.hypot(rock.x - zone.x, rock.z - zone.z) + (rock.pebble ? 0 : rock.radius) <=
          zone.radius + 1e-9,
      ),
      rock.id,
    );
  // A point between a directed shot's camera and its subject is refused.
  const portrait = ROCK_LIB.DIRECTED_SHOTS.tree.find((shot) => shot.name === "Portrait");
  const inWedge = estatePoint("tree", portrait.azimuth, 30);
  assert.equal(rockClear(ROCK_LIB, inWedge.x, inWedge.z, 0.5), false);
});

test("rocks sit on the terrain and fill the ground's contact slots after the tree and lantern", () => {
  const slope = (x, z) => 0.1 * x - 0.05 * z;
  const layout = createRockLayout(ROCK_LIB, { groundHeight: slope });
  assert.equal(layout.length, rockFootprints(ROCK_LIB).length);
  for (const rock of layout) {
    assert.ok(rock.y <= slope(rock.x, rock.z), `${rock.id} is buried at its base`);
    assert.ok(rock.y > slope(rock.x, rock.z) - rock.height, `${rock.id} is not swallowed`);
    assert.ok(rock.matrix.elements.every(Number.isFinite));
  }
  const contacts = estateContacts();
  assert.equal(contacts.length, SLATE_CONTACTS * 4);
  assert.deepEqual(
    [...contacts.slice(0, 2)],
    [Math.fround(ESTATE.tree.x), Math.fround(ESTATE.tree.z)],
  );
  assert.ok(
    contacts.slice(8).every((value) => value === 0),
    "rock slots stay empty until the rocks load",
  );
  writeRockContacts(contacts, layout);
  const filled = layout.filter((rock) => rock.height >= 0.3).length;
  // Every rock 0.3 or taller has a slot of its own after the tree and lantern.
  assert.ok(filled <= SLATE_CONTACTS - 2, `${filled} rocks for ${SLATE_CONTACTS - 2} slots`);
  assert.ok(contacts[8 + 4 * (filled - 1) + 3] > 0);
  assert.equal(contacts[3], Math.fround(0.22), "the tree contact is kept");
});

function fakeAsset() {
  const scene = new Group();
  scene.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
  return scene;
}

test("the rock scatter waits for the reveal, film, tree and tier, loads its chunk once and commits on a cut", async () => {
  const statuses = [];
  let loads = 0;
  const load = async () => {
    loads++;
    return { createRocks };
  };
  const parent = new Group();
  const loadAsset = async () => ({ scene: fakeAsset() });
  // The low tier (the static title card) never fetches the chunk.
  for (const options of [{ tier: "low" }]) {
    const idle = createRockScatter({ ...options, parent, groundHeight: flat, load, loadAsset });
    idle.setFilmActive(true);
    idle.setTreeStatus("ready");
    idle.setRevealed();
    await tick();
    assert.equal(loads, 0);
    idle.dispose();
  }
  const contacts = estateContacts(),
    textGuard = createSlateContacts();
  const rocks = createRockScatter({
    tier: "balanced",
    parent,
    groundHeight: flat,
    load,
    loadAsset,
    contacts,
    textGuard,
    compile: () => true,
    onStatus: (status) => statuses.push(status.status),
  });
  rocks.setFilmActive(true);
  await tick();
  assert.equal(loads, 0, "the tree channel has not settled");
  rocks.setTreeStatus("loading");
  rocks.setTreeStatus("fallback");
  rocks.setTreeStatus("ready");
  await tick();
  assert.equal(loads, 0, "nothing loads before the reveal");
  rocks.setRevealed();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(loads, 1);
  const root = parent.getObjectByName("film-rocks");
  assert.equal(root.children.length, 2, "one instanced mesh per stone");
  assert.ok(root.children.every((mesh) => mesh.count === 0));
  // Balanced draws the moon's shadow map too: its rocks cast into it and take the tree's.
  assert.ok(root.children.every((mesh) => mesh.castShadow && mesh.receiveShadow));
  assert.equal(root.visible, false);
  assert.ok(contacts[8 + 3] > 0, "rock contacts are written before they show");
  // The stones read the ground's text boxes: the shot's lamplight knee behind
  // the name and intro (architecture.js ROCK_TEXT_LIGHTS).
  for (const mesh of root.children) {
    const shader = {
      uniforms: {},
      vertexShader: ShaderLib.physical.vertexShader,
      fragmentShader: ShaderLib.physical.fragmentShader,
    };
    mesh.material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.slateText, textGuard.slateText);
    assert.ok(
      shader.fragmentShader.includes("float babelStoneBehind = babelStone*slateBehind(slateText,"),
    );
  }
  // The link is queued, then the instances land on a tour cut.
  assert.equal(rocks.take({ cut: false, running: true, nowMs: 0 }), false);
  assert.equal(
    rocks.take({ cut: false, running: true, nowMs: 1000 }),
    false,
    "queued, not yet linked",
  );
  await tick();
  assert.equal(
    rocks.take({ cut: false, running: true, nowMs: 1016 }),
    false,
    "linked, waiting for a cut",
  );
  assert.equal(root.visible, false);
  assert.deepEqual(rocks.footprints, [], "no solids for the walk until they show");
  assert.equal(rocks.take({ cut: true, running: true, nowMs: 1032 }), true);
  assert.equal(rocks.committed, true);
  assert.equal(root.visible, true);
  assert.ok(
    root.children.every((mesh) => mesh.count === mesh.instanceMatrix.count && mesh.count > 0),
  );
  // The walk's solids (walk.js): every placed rock, the same list each frame.
  const placed = rocks.footprints;
  assert.equal(
    placed.length,
    root.children.reduce((sum, mesh) => sum + mesh.count, 0),
  );
  assert.equal(rocks.footprints, placed);
  assert.ok(placed.every(({ x, z, half, height }) => [x, z, half, height].every(Number.isFinite)));
  assert.deepEqual(statuses, ["loading", "ready"]);
  rocks.setFilmActive(false);
  assert.equal(root.visible, false);
  assert.equal(rocks.dispose(), true);
  assert.equal(rocks.dispose(), false);
  assert.equal(root.parent, null);
});

test("rock downloads overlap queued film terrain while placement takes its root-aware height", async () => {
  for (const [terrainHeight, expected] of [
    [(x, z) => x + z, "terrain"],
    [undefined, "analytic"],
  ]) {
    let downloads = 0,
      release;
    const parent = new Group();
    const rocks = createRockScatter({
      tier: "high",
      parent,
      groundHeight: flat,
      load: async () => ({ createRocks }),
      loadAsset: async () => {
        downloads++;
        return { scene: fakeAsset() };
      },
      terrain: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    rocks.setFilmActive(true);
    rocks.setTreeStatus("ready");
    rocks.setRevealed();
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(downloads, 2, "both assets load while terrain is still queued");
    const root = parent.getObjectByName("film-rocks");
    assert.ok(
      root.children.every(
        (mesh) =>
          mesh.count === 0 &&
          mesh.instanceMatrix.array[12] === 0 &&
          mesh.instanceMatrix.array[14] === 0,
      ),
      "no layout before terrain settles",
    );
    assert.equal(rocks.take({ cut: true, nowMs: 5000 }), false);
    assert.deepEqual(rocks.footprints, [], "no solids for the walk yet");
    // The earth comparison's film has no root supports: the analytic ground.
    release(terrainHeight);
    for (let i = 0; i < 4; i++) await tick();
    const layout = createRockLayout(ROCK_LIB, {
      groundHeight: expected === "terrain" ? terrainHeight : flat,
    });
    assert.equal(root.children.length, 2);
    for (const mesh of root.children) {
      const type = mesh.name.slice("film-rocks-".length),
        placed = layout.filter((rock) => rock.type === type);
      placed.forEach((rock, i) =>
        assert.deepEqual(
          Array.from(mesh.instanceMatrix.array.slice(i * 16, (i + 1) * 16)),
          Array.from(new Float32Array(rock.matrix.elements)),
        ),
      );
    }
    rocks.dispose();
  }
});

test("the stones' programs are drawn once, one stone each and out of sight, when their lights are lit", async () => {
  for (const early of [true, false]) {
    const drawn = [],
      linked = [],
      parent = new Group();
    let release;
    const rocks = createRockScatter({
      tier: "balanced",
      parent,
      groundHeight: flat,
      load: async () => ({ createRocks }),
      loadAsset: async () => ({ scene: fakeAsset() }),
      terrain: () => new Promise((resolve) => (release = resolve)),
      compile: (root) => linked.push(root.visible),
      ahead: async (meshes, valid) => {
        drawn.push(meshes.map(({ count }) => count));
        assert.equal(valid(), true);
        await tick();
        throw new Error("the card is lost");
      },
    });
    rocks.setFilmActive(true);
    rocks.setTreeStatus("ready");
    if (early) rocks.warm();
    rocks.setRevealed();
    for (let i = 0; i < 4; i++) await tick();
    if (!early) {
      assert.deepEqual(linked, [], "not under lights that will change");
      rocks.warm();
      rocks.warm();
      await tick();
    }
    assert.deepEqual([linked, drawn], [[true], [[1, 1]]], "before the ground stands");
    await tick();
    const root = parent.getObjectByName("film-rocks");
    assert.equal(root.visible, false);
    assert.ok(root.children.every(({ count }) => count === 0));
    release(flat);
    for (let i = 0; i < 4; i++) await tick();
    rocks.take({ cut: false, running: true, nowMs: 0 });
    rocks.take({ cut: false, running: true, nowMs: 1000 });
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(rocks.take({ cut: true, running: true, nowMs: 2000 }), true);
    assert.ok(root.children.every(({ count }) => count > 1));
    rocks.dispose();
  }
});

test("a failed stone leaves no rocks and reports a fallback", async () => {
  const statuses = [];
  const parent = new Group();
  const rocks = createRocks(ROCK_LIB, {
    parent,
    groundHeight: flat,
    tier: "high",
    loadAsset: async (url, { role }) => {
      if (role === "weathered-stone") throw new Error("404");
      return { scene: fakeAsset() };
    },
    urls: { high: { "lichen-rock": "/a.glb", "weathered-stone": "/b.glb" } },
    onStatus: (status) => statuses.push(status.status),
  });
  for (let i = 0; i < 4; i++) await tick();
  assert.deepEqual(statuses, ["fallback"]);
  assert.equal(parent.getObjectByName("film-rocks").children.length, 0);
  assert.equal(rocks.take({ cut: true }), false);
  rocks.dispose();
});

const FILM_CHUNKS = [
  "#include <lights_physical_pars_fragment>",
  "#include <map_fragment>",
  "#include <roughnessmap_fragment>",
  "#include <normal_fragment_maps>",
  "#include <lights_fragment_begin>",
  "#include <lights_fragment_maps>",
  "#include <lights_fragment_end>",
  "#include <fog_fragment>",
].join("\n");

test("the river's water lies only below its shore, as the terrain carves it, and the close soil comes with its maps", async () => {
  const {
    configureGroundShading,
    SLATE_RIVER,
    SLATE_RIVER_BED,
    SLATE_CLOSE,
    riverAt,
    riverBed,
    riverGlsl,
    riverLine,
    riverRuns,
  } = await import("../src/scene/mud-ground.js");
  const T = await import("../src/scene/terrain-build.js");
  const { RIVER, RIVER_BED, RIVER_LINE, riverBedAt, riverRadius } = T;
  // The shader's river and the terrain's agree: the same course, width, wobble and
  // current, the same bed and banks, and the same place on it at every point.
  for (const key of ["depth", "rise", "level", "reach"])
    assert.deepEqual(SLATE_RIVER_BED[key], RIVER_BED[key], key);
  for (const key of ["path", "step", "width", "wobble", "flow", "datum", "valley"])
    assert.deepEqual(SLATE_RIVER[key], RIVER[key], key);
  assert.deepEqual(riverLine(), RIVER_LINE);
  // About the lantern, over the whole plain, and across the river at every sample.
  const same = (x, z) => {
    const a = riverAt(x, z),
      b = T.riverAt(x, z);
    for (const key of ["d", "s", "side", "dx", "dz", "w", "r"]) assert.equal(a[key], b[key], key);
    assert.equal(riverRadius(x, z), b.r);
  };
  for (let x = 28; x < 60; x += 1.7) for (let z = 8; z < 38; z += 1.3) same(x, z);
  for (let x = -190; x < 190; x += 6.1) for (let z = -190; z < 190; z += 6.1) same(x, z);
  for (let k = 0; k + 1 < RIVER_LINE.length; k++) {
    const [ax, az, , w] = RIVER_LINE[k],
      [bx, bz] = RIVER_LINE[k + 1],
      len = Math.hypot(bx - ax, bz - az);
    for (const across of [-2.2, -1, 1, 2.2])
      same(
        (ax + bx) / 2 - ((bz - az) / len) * across * w,
        (az + bz) / 2 + ((bx - ax) / len) * across * w,
      );
  }
  // On its centreline the radius is 0; the centreline runs on from the plain
  // past the lantern, which stands on its bank clear of the water.
  for (const [x, z] of RIVER_LINE) assert.ok(riverRadius(x, z) < 1e-9);
  assert.ok(RIVER_LINE.at(-1)[2] > 35, "it runs well beyond the lantern shots' frames");
  // Below the water inside its shore, level with it on the shore, above it on the bank.
  for (const r of [0, 0.3, 0.6, 0.9, 1, 1.2, 1.5, 2, 3]) {
    assert.equal(riverBed(r), riverBedAt(r));
    assert.ok(r < 1 ? riverBed(r) < 0 : riverBed(r) >= 0, `${r}`);
  }
  assert.equal(riverBed(0), -SLATE_RIVER_BED.depth);
  assert.ok(riverBed(3) < SLATE_RIVER_BED.rise);
  // The shore and the shape in the shader are the JS shape's.
  const material = new MeshStandardMaterial();
  const compile = (maps) => {
    configureGroundShading(material, true, { detail: { isTexture: true }, ...maps });
    const shader = {
      uniforms: {},
      vertexShader: "#include <begin_vertex>",
      fragmentShader: FILM_CHUNKS,
    };
    material.onBeforeCompile(shader);
    return {
      key: material.customProgramCacheKey(),
      fragment: shader.fragmentShader,
      uniforms: shader.uniforms,
    };
  };
  const plain = compile({});
  assert.ok(
    plain.fragment.includes(
      `float slateRiverBed(float r){return r<1.?-${SLATE_RIVER_BED.depth}*(1.-r*r):`,
    ),
  );
  assert.ok(
    plain.fragment.includes(
      "float slateLanternPuddle = slatePuddle*max(1.0-smoothstep(1.0, 1.4, slateRiverR), 1.0-smoothstep(1.0, 1.4, slateStreamR));",
    ),
  );
  // The river is found once a fragment, its segments in runs, each tried only
  // within its box grown by the bank's widest reach.
  assert.ok(
    plain.fragment.includes(
      "vec2 slateRiverDir;\n      vec4 slateRiverQ = slateRiver(vMudWorld.xz, slateRiverDir);\n      float slateRiverR = slateRiverQ.x;",
    ),
  );
  // Its segments (every one once, in constant arrays) and its runs' boxes are walked by loops, so the
  // long course compiles about as fast as a short one; the streams' segments are written out, one box
  // a course.
  const segments = RIVER_LINE.length - 1,
    runs = riverRuns().length,
    courses = streamLines(),
    streamSegments = courses.reduce((sum, { points }) => sum + points.length - 1, 0);
  assert.ok(plain.fragment.includes(`const vec4 slateRiverA[${segments}]=vec4[](`));
  assert.ok(plain.fragment.includes(`const vec4 slateRiverB[${segments}]=vec4[](`));
  assert.ok(plain.fragment.includes(`const vec4 slateRiverBox[${runs}]=vec4[](`));
  assert.ok(plain.fragment.includes(`const ivec2 slateRiverSpan[${runs}]=ivec2[](`));
  assert.equal(
    plain.fragment.match(/pa=p-vec2\(/g).length,
    streamSegments,
    "every stream segment once",
  );
  assert.equal(
    plain.fragment.match(/if\(p\.x>/g).length,
    1 + courses.length,
    "a box a run, a box a course",
  );
  assert.equal(runs, T.RIVER_RUNS.length, "the terrain's runs are the shader's");
  assert.ok(segments <= 200 && riverGlsl().length <= 20 * 1024, `${segments} segments`);
  // While the river is one width all along, its segments are written out, the nearest by distance
  // (its text before it widened); where it widens, the nearest in half-widths, its wobble stretching
  // with it.
  const narrow = {
    ...SLATE_RIVER,
    path: SLATE_RIVER.path.map(([dx, dz]) => [dx, dz]),
    datum: [0, 0],
  };
  const even = riverGlsl(riverLine(narrow), narrow);
  assert.match(even, /d=length\(pa-ba\*h\);if\(d<b\)/);
  assert.doesNotMatch(even, /slateRiverA|e=length/);
  assert.match(riverGlsl(), /e=length\(pa-ba\*h\),d=e\*2\.0\/\(B\.y\+h\*B\.z\)/);
  assert.match(riverGlsl(), /sin\(\.9\*\(s\+g\)\+1\.3\)/);
  assert.equal(plain.fragment.match(/slateRiver\(vMudWorld\.xz/g).length, 1, "found once");
  assert.doesNotMatch(plain.fragment, /slateGrit|slateRelief/, "no close soil without its maps");
  assert.ok(!plain.key.includes("+soil"));
  assert.ok(!plain.key.includes("+lite") && !plain.fragment.includes("#define SLATE_LITE"));
  // The lite ground (phones and laptops) is a program of its own.
  const lite = compile({ lite: true });
  assert.ok(lite.key.includes("+lite") && lite.fragment.includes("#define SLATE_LITE"));
  // Its value noise is one read of the baked map (noise-map.js), and it takes no drifting mist.
  assert.ok(
    lite.fragment.includes(
      `float slateNoise(vec2 p){return texture2D(slateNoiseMap,p*${1 / SLATE_NOISE_CELLS}).r;}`,
    ),
  );
  assert.ok(!lite.fragment.includes("gl_FragColor.rgb = mistGround("));
  assert.ok(plain.fragment.includes("float slateNoise(vec2 p){vec2 i=floor(p)"));
  // With its grit and relief maps the close soil fades in near the lens, and its relief fades
  // where a texel shrinks under a pixel and under water.
  const grit = { isTexture: true },
    relief = { isTexture: true };
  const soil = compile({ grit, relief });
  assert.ok(soil.key.includes("+soil"));
  assert.equal(soil.uniforms.slateGrit.value, grit);
  assert.equal(soil.uniforms.slateRelief.value, relief);
  assert.ok(
    soil.fragment.includes("uniform sampler2D slateGrit, slateRelief, slateSoilRoughness;"),
  );
  assert.ok(
    soil.fragment.includes(
      `slateCN = 1.-smoothstep(${SLATE_CLOSE.near.map((v) => v.toFixed(1)).join(",")}, length(vViewPosition));`,
    ),
  );
  assert.ok(
    soil.fragment.includes(
      `diffuseColor.rgb *= 1.+(slateCG-.5)*${SLATE_CLOSE.albedo}*slateCN*(1.-slatePuddle)*slateSoilMask;`,
    ),
  );
  assert.ok(soil.fragment.includes("*(1.-slatePuddle);"));
  assert.match(
    soil.fragment,
    /slateDH = \(vec2\(dot\(slateCDH, dFdx\(vMudWorld\.xz\)\), dot\(slateCDH, dFdy\(vMudWorld\.xz\)\)\)\+slateBlendD\*\(slateCHV-slateCHU\)\)\*[\d.]+\*slateCF;/,
  );
  // That slope is worked out at each pixel, from the map's next texels and the crumbs'
  // exact slope, never from the height's screen derivatives, which step in two-pixel
  // blocks along the lit crests; the grains meet in valleys rounded by a smooth minimum.
  assert.doesNotMatch(soil.fragment, /dFd[xy]\(slateCH\)/);
  assert.ok(soil.fragment.includes(`vec2(${1 / SLATE_CLOSE.texels}, 0.)`));
  assert.ok(SLATE_CLOSE.crumb.round >= 8);
  assert.ok(
    soil.fragment.includes(`slateK1 = -log(slateKS)/${SLATE_CLOSE.crumb.round.toFixed(1)};`),
  );
  // Near the lens the slate's blotches give way to its blurred tone.
  assert.ok(
    soil.fragment.includes(
      `slateSoilSample(map,vMapUv,slateMapX*${2 ** SLATE_CLOSE.blur}.0,slateMapY*${2 ** SLATE_CLOSE.blur}.0)`,
    ),
  );
  assert.ok(SLATE_CLOSE.calm > 0 && SLATE_CLOSE.calm < 1);
  // Crumbs: a cellular noise on the close soil's relief and grit, worked out
  // only where they show (near the lens, a cell over a few pixels).
  assert.match(
    soil.fragment,
    /if \(slateKW > 0\.\) \{\s*float slateKS = 0\.;\s*for \(int j = -1; j <= slateLoop; j\+\+\)/,
  );
  const crumbHeight = Number.isInteger(SLATE_CLOSE.crumb.height)
    ? SLATE_CLOSE.crumb.height.toFixed(1)
    : String(SLATE_CLOSE.crumb.height);
  assert.ok(soil.fragment.includes(`slateCH += slateCrumb*${crumbHeight}*slateKW;`));
  assert.doesNotMatch(soil.fragment, /slateKO = fract\(sin/);
  // Their walls tilt at most toward SLATE_CLOSE.crumb.steep (a soft limit on the
  // slope's tangent), so the wall facing the lantern at each valley never lights
  // into a continuous pale rim about the cobble.
  assert.ok(SLATE_CLOSE.crumb.steep > 0 && SLATE_CLOSE.crumb.steep <= 0.5);
  assert.ok(SLATE_CLOSE.crumb.cell <= 0.03 && SLATE_CLOSE.relief <= 0.05);
  // Expensive close lookups are skipped after their fade on gradient-capable
  // renderers. A WebGL1 renderer without that extension uses filtered sampling
  // outside the branch, keeping derivatives defined at the boundary.
  assert.match(soil.fragment, /#if __VERSION__ >= 300 \|\| defined\(GL_EXT_shader_texture_lod\)/);
  assert.match(soil.fragment, /return texture2DGradEXT\(t,uv,dx,dy\);/);
  assert.match(soil.fragment, /#else\s*vec4 slateSoilSample[^}]*return texture2D\(t,uv\);/);
  const closeBranch = soil.fragment.slice(
    soil.fragment.indexOf("if(slateCN>0.) {"),
    soil.fragment.indexOf("vec2 slateKP"),
  );
  assert.ok(closeBranch.includes("slateSoilSample(slateRelief"));
  assert.doesNotMatch(closeBranch, /dFd[xy]\(/);
  assert.match(soil.fragment, /slateSoilRough\*slateCN\*\(1\.-slatePuddle\)\*slateSoilMask/);
  assert.equal(soil.uniforms.slateSoilRoughnessOn.value, 0, "optional detail begins neutral");
  assert.ok(
    soil.fragment.indexOf("float slatePuddle =") <
      soil.fragment.indexOf("diffuseColor.rgb *= 1.+(slateCG"),
    "resolve physical water before applying soil grain",
  );
  assert.ok(
    SLATE_CLOSE.featureTexels >= 4,
    "filter the relief's resolved grains rather than individual source texels",
  );
  // The shot's one highlight limit takes the ground with the colour scaled whole, so a
  // lantern-lit crest keeps its warmth instead of clipping channel by channel into a chalky
  // grey patch; the flame's own image in the water, a light's, stays white-hot.
  assert.equal(
    soil.fragment.split(
      "gl_FragColor.rgb = filmLimit(gl_FragColor.rgb, mix(babelLimit.x, 1.4*babelLimit.y, ",
    ).length,
    2,
  );
  assert.ok(!("ceiling" in SLATE_CLOSE), "no limiter of its own under it");
  assert.ok(
    soil.fragment.includes(
      `slateCDH -= slateKG/(1.+length(slateKG)*${SLATE_CLOSE.relief / SLATE_CLOSE.crumb.steep});`,
    ),
  );
  // The stream is found once a fragment: its place, flow, join, radius and bend.
  assert.ok(
    soil.fragment.includes(
      "vec4 slateStreamAt(vec2 p,out vec2 dir,out float join,out float r,out float bend)",
    ),
  );
  assert.equal(
    soil.fragment.match(/slateStreamAt\(vMudWorld\.xz/g).length,
    1,
    "streams found once",
  );
  assert.ok(soil.fragment.includes("max(max("));
});

test("each ground shading has its own program cache key; the slate's shading needs film", async () => {
  const {
    configureGroundShading,
    createSlateContacts,
    SLATE_WET,
    SLATE_TILING,
    SLATE_PUDDLES,
    SLATE_CONTACTS,
    SLATE_LIGHT,
    SLATE_WATER,
  } = await import("../src/scene/mud-ground.js");
  const detail = { isTexture: true };
  const material = new MeshStandardMaterial();
  const compile = (...args) => {
    configureGroundShading(material, ...args);
    const shader = {
      uniforms: {},
      vertexShader: "#include <begin_vertex>",
      fragmentShader: FILM_CHUNKS,
    };
    material.onBeforeCompile(shader);
    return {
      key: material.customProgramCacheKey(),
      fragment: shader.fragmentShader,
      uniforms: shader.uniforms,
    };
  };
  for (const [args, key, slate, authored] of [
    [[false], "ground-baseline", false, false],
    [[false, { detail }], "ground-baseline", false, false],
    // The procedural surface while the maps load, or after a fallback.
    [[true], "moonlit-slate-v3-p", true, false],
    [[true, { detail }], "moonlit-slate-v3", true, true],
  ]) {
    const compiled = compile(...args);
    assert.equal(compiled.key, key, JSON.stringify(args));
    assert.equal(compiled.fragment.includes("slateWet"), slate, key);
    assert.equal(compiled.fragment.includes("slatePuddle"), slate, key);
    // Only the authored maps blend two tile lookups and add the detail map.
    assert.equal(compiled.fragment.includes("uniform sampler2D slateDetail;"), authored, key);
    assert.equal(compiled.fragment.includes("#include <map_fragment>"), !authored, key);
    // Film ground writes the ground depth layer for the tour's staggered dissolve.
    assert.equal(compiled.fragment.includes("gl_FragColor.a = 0.6667;"), Boolean(args[0]), key);
  }
  // Without film the ground keeps Three's own program.
  configureGroundShading(material, false);
  const baseline = {
    uniforms: {},
    vertexShader: "#include <begin_vertex>",
    fragmentShader: FILM_CHUNKS,
  };
  material.onBeforeCompile(baseline);
  assert.deepEqual(baseline, {
    uniforms: {},
    vertexShader: "#include <begin_vertex>",
    fragmentShader: FILM_CHUNKS,
  });
  const contacts = createSlateContacts();
  const { fragment, uniforms } = compile(true, { detail, contacts });
  // The slate's far edge darkens toward the far plain's air, the shared slate
  // lifted by HORIZON_AIR.ground, and never lightens: slate already darker
  // than that air keeps its tone. Only a shot's look follows it: its clearing
  // and its mist, each off unless a shot asks for it.
  const horizon = TERRAIN_HORIZON.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    LUMA = "vec3\\(\\.2126,\\.7152,\\.0722\\)";
  assert.match(
    fragment,
    new RegExp(
      `vec3 earthAir = ${horizon}\\*${String(HORIZON_AIR.ground).replace(".", "\\.")};\\s*` +
        `earthHorizon \\*= smoothstep\\(1\\.0, 1\\.15, dot\\(gl_FragColor\\.rgb, ${LUMA}\\)/dot\\(earthAir, ${LUMA}\\)\\);\\s*` +
        `gl_FragColor\\.rgb = mix\\(gl_FragColor\\.rgb, earthAir, earthHorizon\\);\\s*#endif\\s*` +
        `if \\(slateClearShade\\.w > 0\\.\\) \\{[^}]*\\}\\s*if \\(slateMist\\.w > 0\\.\\) \\{[^}]*\\}\\s*` +
        // Then the drifting mist (drifting-mist.js mistGround), over the slate's own air and look.
        `${mistOn ? "gl_FragColor\\.rgb = mistGround\\(gl_FragColor\\.rgb, vMudWorld\\);\\s*" : ""}gl_FragColor\\.a = 0\\.6667;`,
    ),
  );
  // Delay distance haze so the phone foreground retains texture; the outer
  // 190-unit square boundary still reaches the far plain's air.
  assert.match(
    fragment,
    /float earthHorizon = max\([^;]*,\s*smoothstep\(230\.0, 330\.0, vFogDepth\)\);/,
  );
  // The film specular clamp stays; the wet term only relaxes it, within the
  // brief's 1 + 1.6 bound; puddles take the existing moon and lantern glints.
  assert.match(fragment, /reflectedLight\.directSpecular \*= mix\(\.12, \.22, damp\);/);
  assert.match(
    fragment,
    /reflectedLight\.directSpecular \*= mix\(1\.0, 0\.45, slateMatte\)\*\(1\.0 \+ 1\.6\*slateWet\)\*\(1\.0 \+ 4\.0\*slatePuddle - 3\.2\*slateLanternPuddle\);/,
  );
  assert.match(fragment, /roughnessFactor = mix\(roughnessFactor, 0\.2, slateLanternPuddle\);/);
  // Up close the damp soil is matte (never the water or its wet banks): rougher,
  // a thinner film and smaller highlights within SLATE_WET.close.near of the lens.
  assert.match(
    fragment,
    /float slateMatte = \(1\.0-smoothstep\(6\.0,18\.0, length\(vViewPosition\)\)\)\*\(1\.0-slatePuddle\)\*\(1\.0-slateBank\);/,
  );
  assert.match(
    fragment,
    /roughnessFactor = mix\(roughnessFactor, max\(roughnessFactor, 0\.8\), slateMatte\);/,
  );
  assert.match(fragment, /\*\(1\.0-0\.7\*slateMatte\);/);
  // Still water mirrors the sky and takes no highlight of the sun's besides; the redder
  // lamp's keeps its light.
  assert.doesNotMatch(fragment, /reflectedLight\.directSpecular \/=/);
  assert.ok(
    fragment.includes(
      "reflectedLight.directSpecular *= 1.0 - max(slatePuddle, slateSoft*smoothstep(0.0, .35, slateWet))*smoothstep(.3, .45, reflectedLight.directSpecular.b/max(reflectedLight.directSpecular.r, 1e-4));",
    ),
  );
  // The zone's explicit support (the river and the stream, whose glint between
  // its white water flared white under the puddles' gain) prevents dark detail
  // texels elsewhere from receiving the lantern override; parentheses preserve
  // the 1 - fade mask.
  assert.match(
    fragment,
    /float slateLanternPuddle = slatePuddle\*max\(1\.0-smoothstep\(1\.0, 1\.4, slateRiverR\), 1\.0-smoothstep\(1\.0, 1\.4, slateStreamR\)\);/,
  );
  assert.equal(SLATE_PUDDLES.lantern.specular, 0.8);
  assert.equal(SLATE_PUDDLES.lantern.roughness, 0.2);
  assert.ok(SLATE_WET.specular <= 1.6);
  // Just after rain: wet ground is glossy, not darker (it keeps the ground's
  // brightness), its own sky reflection is clamped less where wet, and a film
  // of water mirrors the night sky, fading with view distance, so the far
  // plain stays calm.
  assert.ok(SLATE_WET.darken <= 0.05 && SLATE_WET.roughnessWeight >= 0.9);
  // Never mirror-smooth: below 0.5 the crack walls near the lens glint behind
  // the name and intro in the lantern shots (the water's own lobes are bounded
  // by their knees instead).
  assert.ok(SLATE_WET.roughness >= 0.5);
  assert.match(fragment, /reflectedLight\.indirectSpecular \*= \.18;/);
  assert.equal(SLATE_WET.indirect[0], 0.18, "the dry clamp is the literal the roots anchor on");
  assert.ok(SLATE_WET.indirect[1] > SLATE_WET.indirect[0] && SLATE_WET.indirect[1] <= 1);
  assert.ok(
    fragment.includes(
      `reflectedLight.indirectSpecular *= mix(1.0, ${+(SLATE_WET.indirect[1] / SLATE_WET.indirect[0]).toFixed(4)}, slateWet*slateShow)*mix(1.0, ${SLATE_WET.close.sky}, slateMatte);`,
    ),
  );
  // The water: water's Fresnel (f0 .02) on a normal levelled by the water
  // (standing water: the world's up), the film's share of the wet ground or a
  // puddle whole, faded by view distance; a mirror never brighter than about
  // twice the sky as shown.
  assert.equal(SLATE_WATER.f0, 0.02);
  assert.ok(SLATE_WATER.far[0] >= 50 && SLATE_WATER.far[1] <= 140, "the far plain stays calm");
  // The water mirrors the sky at its own radiance.
  assert.deepEqual([...SLATE_WATER.gain], [1, 1]);
  assert.ok(
    SLATE_WATER.film.every((share) => share >= 0) && SLATE_WATER.film[0] + SLATE_WATER.film[1] <= 1,
  );
  assert.ok(SLATE_WATER.roughness[1] < SLATE_WATER.roughness[0]);
  assert.match(
    fragment,
    /slateWaterN = normalize\(mix\(mix\(normal, nonPerturbedNormal, [\d.]+\), mat3\(viewMatrix\)\[1\], slatePuddle\)\+slateWaterTilt\);/,
  );
  assert.ok(
    fragment.indexOf("slateWaterN = normalize(") <
      fragment.indexOf("#include <lights_fragment_begin>"),
    "the water's normal and share are set before the lights",
  );
  // The water fades with view distance (SLATE_WATER.far, reaching further only
  // under a shot's gloss).
  assert.ok(
    fragment.includes(
      "*(1.0-slatePuddle)*(1.0-slateWaterFar(length(vViewPosition)))*(1.0-0.7*slateMatte);",
    ),
  );
  const [farNear, farFar] = SLATE_WATER.far.map((v) =>
    Number.isInteger(v) ? v.toFixed(1) : String(v),
  );
  assert.ok(
    fragment.includes(
      `float slateWaterFar(float d){return smoothstep(mix(${farNear},400.0,slateGlossT),mix(${farFar},1100.0,slateGlossT),d);}`,
    ),
  );
  assert.match(
    fragment,
    /vec3 slateWaterSky = mix\(getIBLRadiance\(geometryViewDir, slateWaterN, /,
  );
  assert.match(
    fragment,
    /vec3 slateWaterRefl = slateWaterSky\*\(0\.02\+0\.98\*pow\(1\.0-saturate\(dot\(slateWaterN, geometryViewDir\)\), 5\.0\)\)\*slateWaterCover\*slateSkyVis\*slateShow;/,
  );
  // The moon's and the lantern's lobes on the water film are bounded by their knees.
  for (const lobe of [SLATE_WATER.moon, SLATE_WATER.lamp]) {
    assert.ok(lobe.knee > 0 && lobe.knee <= 0.4 && lobe.roughness >= 0.15);
  }
  assert.ok(SLATE_WATER.moon.knee <= 0.08, "the moon's glints stay low behind the name and intro");
  // The water eases off behind the name and intro
  // (over half the screen's smaller side, the clouds' reach) and behind Contact
  // (a fifth), and there the soil's own highlights pass a knee: text stays at
  // 5:1 over the wet ground. The name's reach is wide, so the moon's glare on
  // the wet plain fades out along it instead of ending beside the name; the
  // small label's stays short, clear of the river's image of the lantern.
  const [share, knee, reach, aboutReach] = SLATE_WATER.text;
  assert.ok(share > 0 && share < 1 && knee > 0 && knee <= 0.05);
  assert.ok(reach >= 0.4 && reach <= 0.6, "reach");
  assert.ok(aboutReach > 0 && aboutReach <= 0.25, "Contact's reach");
  assert.ok(
    fragment.includes(
      "float slateBehind(vec4 r,vec2 v,float d){vec2 f=max(max(r.xy-v,v-r.zw),0.)*vec2(slateAspect,1.)/min(slateAspect,1.);return 1.-smoothstep(0.,d,length(f));}",
    ),
  );
  assert.ok(
    fragment.includes(
      `float slateBehindAbout(vec2 v){return slateBehind(slateAbout,v,${aboutReach});}`,
    ),
  );
  assert.ok(
    fragment.includes(`return max(slateBehind(slateText,v,${reach}),slateBehindAbout(v));`),
  );
  assert.ok(fragment.includes(`#define SLATE_TEXT_KNEE ${knee}\n`));
  // The knee is blended in by 1-(1-b)^2 of the test's value b, never scaled
  // into its divisor, where a 0.035 knee crushed bright glare at the guard's
  // faint edge into a hard wall beside the name.
  assert.ok(
    fragment.includes(
      "vec3 slateTextKnee(vec3 c,float b){return c*mix(1.,1./(1.+dot(c,vec3(.2126,.7152,.0722))/SLATE_TEXT_KNEE),b*(2.-b));}",
    ),
  );
  assert.ok(fragment.indexOf("vec3 slateTextKnee(") > fragment.indexOf("#define SLATE_TEXT_KNEE "));
  assert.doesNotMatch(fragment, /\/=\s*1\.0\s*\+\s*slateBehind\*/);
  // So a glare's shown tone (display gamma) fades about evenly from the edge of
  // the reach to the text: no 1% of the screen's smaller side takes more than
  // 5% of the change (the knee scaled into its divisor put 16% of a bright
  // glare's into one such step, about 11 px at 1080).
  const smooth = (x) => Math.min(1, Math.max(0, x)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, x)));
  for (const glare of [0.05, 0.2, 0.6, 1]) {
    const shown = [];
    for (let i = 0; i <= 600; i++) {
      const b = 1 - smooth(i / 1000 / reach),
        k = b * (2 - b);
      shown.push((glare * (1 - k + k / (1 + glare / knee))) ** (1 / 2.2));
    }
    const change = shown[600] - shown[0],
      steepest = Math.max(...shown.slice(1).map((value, i) => value - shown[i])) * 10;
    assert.ok(steepest <= 0.05 * change, `glare ${glare}: ${steepest} of ${change}`);
  }
  // After the water's glints and mirror, both the direct and the sky's
  // reflections pass the knee there.
  for (const term of ["directSpecular", "indirectSpecular"])
    assert.ok(
      fragment.indexOf(
        `reflectedLight.${term} = slateTextKnee(reflectedLight.${term}, slateBehind);`,
      ) > fragment.indexOf("reflectedLight.indirectSpecular += slateWaterRefl;"),
      term,
    );
  assert.match(
    fragment,
    /slateLampSpec \*= [\d.]+\*slateShow;\s*slateMoonSpec \*= [\d.]+\*slateShow;/,
  );
  // The sun's glint on the film meets its knee as it falls before the shadow, where the shot asks
  // for soft ground, so a shadow's edge across it is no line; the lamp's own keeps its knee.
  assert.ok(
    fragment.includes(
      `+slateMoonSpec/(1.0+dot(slateMoonSpec, vec3(.2126,.7152,.0722))/(${SLATE_WATER.moon.knee}*mix(1.0, max(slateSeen, 1e-3), slateSoft)));`,
    ),
  );
  // The night's light on the film ground: the key dominates, the unshadowed
  // fill and the flat ambient keep a share, the sky lights it; only with the
  // environment (night-environment.js), else the fill and ambient stay whole.
  // No crown fill: in film no light stands in the crown.
  assert.ok(SLATE_LIGHT.key >= 1 && SLATE_LIGHT.key <= 1.5);
  for (const share of [SLATE_LIGHT.fill, SLATE_LIGHT.ambient]) assert.ok(share > 0 && share < 1);
  assert.equal(SLATE_LIGHT.crown, undefined);
  assert.ok(SLATE_LIGHT.sky >= 1 && SLATE_LIGHT.sky <= 2, "near the sky's own radiance");
  assert.ok(SLATE_LIGHT.bounce > 0 && SLATE_LIGHT.bounce <= 0.25);
  // Behind Contact, under a shot's poolAbout, the lantern's pool (its direct
  // diffuse and its bounce) passes its own knee, gentler than the reflections'
  // and harder than the lamp's glints on the water: Lantern study's lit cobble
  // crests read 3.92:1 behind Contact at 1080x1920, 6.09:1 through it. Only the
  // crests near the ceiling give way: dim soil (luma 0.01) keeps nearly 90%.
  const poolKnee = SLATE_LIGHT.poolKnee;
  assert.ok(poolKnee > SLATE_WATER.text[1] && poolKnee < SLATE_WATER.lamp.knee, "pool knee");
  assert.ok(1 / (1 + 0.01 / poolKnee) > 0.88);
  assert.match(
    fragment,
    new RegExp(
      "uniform float slatePoolAbout;\\s*" +
        "vec3 slatePoolKnee\\(const in IncidentLight light, const in vec3 normal, const in PhysicalMaterial material\\) \\{\\s*" +
        "float slatePN = saturate\\(dot\\(normal, light\\.direction\\)\\);\\s*" +
        `#ifdef USE_ENVMAP\\s*slatePN \\+= ${String(SLATE_LIGHT.bounce).replace(".", "\\.")};\\s*#endif\\s*` +
        "vec3 slatePool = slatePN\\*light\\.color\\*BRDF_Lambert\\(material\\.diffuseColor\\);\\s*" +
        "float slatePB = slatePoolAbout\\*slateBehindAbout\\(vSlateClip\\.xy/vSlateClip\\.w\\*\\.5\\+\\.5\\);\\s*" +
        `return slatePool\\*slatePB\\*\\(2\\.0-slatePB\\)\\*\\(1\\.0-1\\.0/\\(1\\.0\\+dot\\(slatePool, ${LUMA}\\)/${String(poolKnee).replace(".", "\\.")}\\)\\);\\s*\\}\\s*` +
        "void RE_Direct_Moonlit\\(",
    ),
  );
  assert.ok(fragment.indexOf("float slateBehindAbout(") < fragment.indexOf("vec3 slatePoolKnee("));
  // Only the warm light, only when a shot asks, after its pool and bounce are
  // lit and inside the moonlit light function.
  const poolCall =
    "if (slateWarm && slatePoolAbout > 0.0) reflectedLight.directDiffuse -= slatePoolKnee(slateL, geometryNormal, material);";
  assert.equal(fragment.split(poolCall).length, 2, "one call");
  assert.ok(
    fragment.indexOf(poolCall) >
      fragment.indexOf("if (slateWarm) reflectedLight.directDiffuse += 0.18*slateL.color*"),
  );
  assert.ok(fragment.indexOf(poolCall) < fragment.indexOf("#define RE_Direct RE_Direct_Moonlit"));
  assert.equal(contacts.slatePoolAbout.value, 0, "off until a shot asks");
  assert.match(
    fragment,
    /#include <lights_physical_pars_fragment>\s*bool slateDirectional = false;[\s\S]*vec3 slateWaterN[\s\S]*void RE_Direct_Moonlit\([\s\S]*#undef RE_Direct\n#define RE_Direct RE_Direct_Moonlit/,
  );
  // Three's light loops fetch each light through get*LightInfo(): wrapped (after
  // Three defines them), they mark a directional light, so the key and the fill
  // are found among those by direction, and the lantern, lined up with the key
  // from some spot on the ground, stays the lantern there.
  assert.match(
    fragment,
    /#if NUM_DIR_LIGHTS > 0\s*void slateDirectionalInfo\(const in DirectionalLight light, out IncidentLight incident\) \{\s*getDirectionalLightInfo\(light, incident\);\s*slateDirectional = true;\s*\}\s*#define getDirectionalLightInfo slateDirectionalInfo\s*#endif/,
  );
  assert.match(
    fragment,
    /#if NUM_POINT_LIGHTS > 0\s*void slatePointInfo\(const in PointLight light, const in vec3 position, out IncidentLight incident\) \{\s*getPointLightInfo\(light, position, incident\);\s*slateDirectional = false;\s*\}\s*#define getPointLightInfo slatePointInfo\s*#endif/,
  );
  assert.match(
    fragment,
    /bool slateKey = slateDirectional && dot\(directLight\.direction,[^;]*;\s*bool slateWarm = !slateKey && directLight\.color\.b < \.4\*directLight\.color\.r;/,
  );
  // The key is found by its direction first: the low sun is as warm as the lantern.
  assert.match(fragment, /if \(!slateWarm\) slateL\.color \*= slateKey \? [\d.]+ : [\d.]+;/);
  assert.match(fragment, /#ifdef USE_ENVMAP\s*irradiance \*= [\d.]+;\s*iblIrradiance \*= [\d.]+;/);
  assert.ok(
    fragment.indexOf("if (!slateWarm) slateL.color *=") > fragment.indexOf("#ifdef USE_ENVMAP"),
  );
  assert.ok(
    fragment.indexOf("slateWet = ") > fragment.indexOf("float worn ="),
    "wetness follows the worn mask",
  );
  // Only the watch's raised terrace stays dry: the root area, the path and the
  // lantern clearing are wet.
  assert.match(fragment, /float slateDry = footingDry;/);
  assert.match(fragment, /float slateWet = clamp\([^;]*\)\*\(1\.0-slateDry\);/);
  // The puddles fill fuller, Portrait's foreground puddle among them; a look's rain
  // pools, the stream and the river take their own levels beside theirs.
  assert.equal(SLATE_PUDDLES.zones.length, 3);
  assert.match(
    fragment,
    /\*\(0\.62\+\.4\*slateNoise\(vMudWorld\.xz\*\.9\)\)-slateH, slatePoolsAt\(slateH, length\(vViewPosition\)\)\), mix\(-slateStreamBed\(slateStreamR,slateStreamQ\.w,clamp\(2\.\*slateStreamQ\.z,-1\.,1\.\)\*slateStreamBend\)\*3\.0[^;]*\), mix\(-slateRiverBed\(slateRiverR\)\*3\.0/,
  );
  assert.match(fragment, /length\(\(vMudWorld\.xz-vec2\(52\.32,20\.34\)\)\)\/1\.5\)/);
  // Puddles fill the detail map's low texels, glassy and darker, and mirror
  // the night sky as standing water (SLATE_WATER above), no fog-colour sheen.
  assert.match(
    fragment,
    /float slatePuddle = slateShoreAt\(max\([^;]*-slateH, [^;]*\)\)\*\(1\.0-slateDry\);/,
  );
  assert.equal(fragment.includes("slateSheen"), false);
  assert.equal(fragment.includes("mix(fogColor,"), false);
  assert.ok(SLATE_PUDDLES.roughness < 0.2 && SLATE_PUDDLES.darken <= 0.5);
  // Seamless tile: a second, larger lookup turned 126.87 degrees; contrast
  // restored about the tile's mean; detail and macro variation.
  assert.match(fragment, /slateUvB = slateTurnB\*vMapUv\*0\.866\+vec2\(0\.37,0\.61\)/);
  assert.match(fragment, /\/length\(vec2\(slateW,1\.-slateW\)\)/);
  const turn =
    (Math.atan2(SLATE_TILING.second.turn[1], SLATE_TILING.second.turn[0]) * 180) / Math.PI;
  assert.ok(Math.abs(turn - 126.87) < 0.01, `${turn}`);
  // Two normal fetches (both tile lookups) and three detail fetches.
  assert.equal((fragment.match(/texture2D\(normalMap/g) || []).length, 2);
  assert.equal((fragment.match(/texture2D\(slateDetail/g) || []).length, 1);
  assert.equal((fragment.match(/slateSoilSample\(slateDetail/g) || []).length, 2);
  // Contact darkening: the tree and lantern always, rocks behind a uniform gate.
  assert.match(fragment, new RegExp(`uniform vec4 slateContacts\\[${SLATE_CONTACTS}\\];`));
  assert.match(fragment, /\(i < 2 \? 1\.0 : slateRockContact\)/);
  assert.match(fragment, /diffuseColor\.rgb \*= 1\.0 - slateAo\*slateContactGain;/);
  // The shared uniform objects: rocks arriving, shadows switching or a cut to
  // a shot's poolAbout change values, never the program.
  for (const name of [
    "slateContacts",
    "slateRockContact",
    "slateContactGain",
    "slateDetail",
    "slateText",
    "slateAbout",
    "slateAspect",
    "slatePoolAbout",
  ])
    assert.equal(uniforms[name], contacts[name], name);
  assert.equal(contacts.slateDetail.value, detail);
  const key = material.customProgramCacheKey();
  contacts.slateContactGain.value = 0.6;
  contacts.slateRockContact.value = 1;
  contacts.slatePoolAbout.value = 1;
  assert.equal(material.customProgramCacheKey(), key);
  material.dispose();
});

// The film grade's contrast about mid-grey and the ground's cel step at graded
// luma .1 (postprocess.js: applyProfile under film, GRADING_SHADER).
const FILM_CONTRAST = 1.015,
  CEL_STEP = 0.1;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

test("the far plain keeps its own structure: swathes and the slate's far tile after the calm, fading at the plain's edge, its lighter tones eased behind Contact", async () => {
  const { configureGroundShading, SLATE_FAR } = await import("../src/scene/mud-ground.js");
  const material = new MeshStandardMaterial();
  const compile = (maps) => {
    configureGroundShading(material, true, maps);
    const shader = {
      uniforms: {},
      vertexShader: "#include <begin_vertex>",
      fragmentShader: FILM_CHUNKS,
    };
    material.onBeforeCompile(shader);
    return shader.fragmentShader;
  };
  const authored = compile({ detail: { isTexture: true } }),
    procedural = compile({});
  // After the slate's own albedo, before it lands; only with the authored maps.
  const at = authored.indexOf("{float slateFarD=");
  assert.ok(at > authored.indexOf("vec4 sampledDiffuseColor = vec4("));
  assert.ok(at < authored.indexOf("diffuseColor *= sampledDiffuseColor;"));
  assert.doesNotMatch(procedural, /slateFar/);
  // Both parts fade out toward the plain's edge with its air.
  assert.equal(
    (authored.match(/slateFarF=smoothstep\([^;]*\)\*\(1\.-smoothstep\(155\.0, 190\.0, /g) ?? [])
      .length,
    2,
  );
  // Behind Contact (the ground's Contact test, its share eased in as the knee's is)
  // both parts keep only their darker tones: the lighter ones ease to the soil's own.
  assert.equal(
    (
      authored.match(
        /float slateFarA=slateBehindAbout\(vSlateClip\.xy\/vSlateClip\.w\*\.5\+\.5\);slateFarA\*=2\.-slateFarA;/g,
      ) ?? []
    ).length,
    2,
  );
  assert.ok(
    authored.includes(
      "sampledDiffuseColor.rgb*=mix(vec3(1.),min(slateFarC,mix(slateFarC,vec3(1.),slateFarA)),slateFarF);",
    ),
  );
  assert.ok(
    authored.includes(
      "sampledDiffuseColor.rgb*=mix(1.,min(slateFarC,mix(slateFarC,1.,slateFarA)),slateFarF);",
    ),
  );
  assert.ok(
    authored.indexOf("float slateBehindAbout(") < at,
    "the Contact test is declared before it",
  );
  // Two more lookups of the slate tile, larger than it and weighted whole; a gain that
  // deepens the structure within a bounded range; swathes that lean warm.
  const { tile, gain, range, near, swathes } = SLATE_FAR;
  assert.equal(tile.length, 2);
  assert.ok(tile.every(({ scale }) => scale > 0 && scale < 1) && tile[0].scale > tile[1].scale);
  assert.ok(Math.abs(tile[0].weight + tile[1].weight - 1) < 1e-9);
  assert.ok(gain > 1 && range[0] > 0 && range[0] < 1 && range[1] > 1);
  assert.ok(near[0] < near[1] && swathes.near[0] < swathes.near[1]);
  assert.ok(
    Math.abs(swathes.weights.reduce((a, b) => a + b, 0) - 1) < 1e-9 && swathes.amount < 0.5,
  );
  assert.ok(swathes.warm[0] - swathes.warm[2] > swathes.cool[2] - swathes.cool[0], "leaning warm");
  material.dispose();
});

test("the far plain runs from the horizon's own air to a duller share of it at the terrain's edge, and slate stays above the ground's cel step", () => {
  const slate = TERRAIN_HORIZON.match(/[\d.]+/g)
    .slice(1)
    .map(Number);
  const luma = (gain) => (0.2126 * slate[0] + 0.7152 * slate[1] + 0.0722 * slate[2]) * gain;
  const { edge, mist, warmth, ground } = HORIZON_AIR;
  // The wet plain mirrors the evening, so where the terrain ends the far plain is the same air,
  // duller and greyer, never a slate darker than the sand before it. Bare slate is lifted up to 2 times.
  assert.ok(0.4 <= edge && edge < 0.8 && 0.3 < warmth && warmth < 1, JSON.stringify(HORIZON_AIR));
  assert.ok(
    edge < mist && mist < 1,
    "the low mist there is a paler share of it, below the horizon's own",
  );
  assert.ok(1.5 <= ground && ground <= 2, JSON.stringify(HORIZON_AIR));
  // The slate's far edge only darkens toward its air, which the grade keeps
  // above the cel step: a plain lit above the step never drops through it.
  const graded = (luma(ground) - 0.5) * FILM_CONTRAST + 0.5;
  assert.ok(graded > CEL_STEP + 0.003, `ground air grades to ${graded}`);
  assert.equal(TERRAIN_EDGE, EARTH.width / 2);

  const hill = createHillSilhouette({ groundHeight: flat });
  hill.setFilmTreatment(true);
  const { fragmentShader: shader, uniforms } = hill.mesh.material;
  hill.dispose();
  // From eye level (0), in the air the land's feet stand in, to where the view meets the
  // terrain's square edge at the datum (1).
  assert.equal(uniforms.uAir, HORIZON_AIR_UNIFORM);
  assert.ok(
    shader.includes(
      `vec2 hz=vL.xz/r, ah=max(abs(hz),1e-4), eq=(${TERRAIN_EDGE}.0-hz/ah*o.xz)/ah;\n` +
        `vec3 c=mix(uAir,mix(vec3(dot(uAir,vec3(.2126,.7152,.0722))),uAir,${warmth})*${edge},smoothstep(0.,1.,-slope*min(eq.x,eq.y)/max(vH,.01)));`,
    ),
  );

  // The shader's reach, restated: for cameras about the estate and every
  // azimuth, the slope where it reads 1 is the one that meets the square's
  // edge (found here by bisection) at the datum, and half that slope reads .5.
  const reach = ([ox, oy, oz], [x, y, z]) => {
    const r = Math.hypot(x, z),
      hx = x / r,
      hz = z / r;
    const ax = Math.max(Math.abs(hx), 1e-4),
      az = Math.max(Math.abs(hz), 1e-4);
    const ex = (TERRAIN_EDGE - (hx / ax) * ox) / ax,
      ez = (TERRAIN_EDGE - (hz / az) * oz) / az;
    // vH is the camera's height above the datum (oy here).
    return Math.min(1, Math.max(0, ((y / r) * Math.min(ex, ez)) / -oy));
  };
  for (const camera of [
    [0, 25, 130],
    [55, 6, 60],
    [-40, 2.6, -90],
  ])
    for (let azimuth = 0; azimuth < 360; azimuth += 7.5) {
      const a = (azimuth * Math.PI) / 180,
        hx = Math.cos(a),
        hz = Math.sin(a);
      let lo = 0,
        hi = 1000;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (Math.max(Math.abs(camera[0] + hx * mid), Math.abs(camera[2] + hz * mid)) < TERRAIN_EDGE)
          lo = mid;
        else hi = mid;
      }
      const slope = -camera[1] / lo;
      assert.ok(Math.abs(reach(camera, [hx, slope, hz]) - 1) < 1e-6, `${camera} ${azimuth}`);
      assert.ok(Math.abs(reach(camera, [hx, slope / 2, hz]) - 0.5) < 1e-6);
      assert.equal(reach(camera, [hx, 0.01, hz]), 0);
    }
});

test("the film ground material follows the film, so loading and fallback surfaces match", async () => {
  const { filmGroundSurface } = await import("../src/scene/mud-ground.js");
  globalThis.window ??= { BabelSite: {} };
  await import("../src/scene/palette.js");
  const surface = globalThis.window.BabelSite.scene.GROUND_SURFACE_MATERIAL;
  assert.equal(surface.filmColor, 0x5c5048);
  // The film slate, with its maps or with the procedural loading/fallback surface.
  assert.deepEqual(filmGroundSurface({ film: true, surface }), {
    color: surface.filmColor,
    roughness: 0.98,
    metalness: 0,
  });
  // Before the film activates.
  assert.deepEqual(filmGroundSurface({ film: false, surface }), {
    color: 0x5d6574,
    roughness: 0.98,
    metalness: 0.02,
  });
});

test("the film ground tells the moon key and the cool fill by the directions index.js and world.js give them", async () => {
  const { MOON_LIGHTS } = await import("../src/scene/mud-ground.js");
  const window = { BabelSite: {} };
  vm.runInNewContext(await readFile(new URL("../src/scene/world.js", import.meta.url), "utf8"), {
    window,
  });
  assert.deepEqual([...MOON_LIGHTS.fill], [...window.BabelSite.scene.WORLD.FILL_LIGHT_POSITION]);
  // The key's direction is its position over its target at the origin.
  const index = await readFile(new URL("../src/scene/index.js", import.meta.url), "utf8");
  const [, x, y, z] = index.match(
    /directionalPosition: \{\s*x: (-?[\d.]+),\s*y: (-?[\d.]+),\s*z: (-?[\d.]+),?\s*\}/,
  );
  assert.deepEqual([...MOON_LIGHTS.key], [x, y, z].map(Number));
  assert.equal(/fillPosition/.test(index), false, "the fill keeps world.js's position");
});

test("the wet hollows restate the terrain dune field exactly", async () => {
  const { readFile } = await import("node:fs/promises");
  const vm = await import("node:vm");
  const { configureGroundShading, terrainDune, TERRAIN_DUNE_TERMS } =
    await import("../src/scene/mud-ground.js");
  const window = { BabelSite: {} };
  vm.runInNewContext(await readFile(new URL("../src/scene/helpers.js", import.meta.url), "utf8"), {
    window,
    Math,
  });
  const { groundHeight } = window.BabelSite.scene;
  let samples = 0;
  for (let x = -190; x <= 190; x += 7.3)
    for (let z = -190; z <= 190; z += 6.1) {
      // Outside the watch's and the tree's terraces, the ground height is the dune field.
      if (Math.hypot(x, z) < 20 || Math.hypot(x - 55.1, z - 36.1) < 14) continue;
      assert.ok(Math.abs(groundHeight(x, z) - terrainDune(x, z)) < 1e-12, `${x},${z}`);
      samples++;
    }
  assert.ok(samples > 2500);
  // The shader carries the same terms, in world x/z.
  const material = new MeshStandardMaterial();
  configureGroundShading(material, true);
  const shader = {
    uniforms: {},
    vertexShader: "#include <begin_vertex>",
    fragmentShader: FILM_CHUNKS,
  };
  material.onBeforeCompile(shader);
  // Evaluated per vertex (the dune field spans 100+ units over 3-unit quads);
  // fragments read the interpolated height.
  const dune = shader.vertexShader.match(/vSlateDune = (.*);/)[1];
  assert.match(
    shader.fragmentShader,
    /varying float vSlateDune;[^]*float slateHollow = 1\.0 - smoothstep\(0\.77, 1\.1, vSlateDune\);/,
  );
  assert.equal(dune.split(" + ").length, TERRAIN_DUNE_TERMS.length);
  const glsl = new Function(
    "x",
    "z",
    `const vMudWorld = { xz: [x, z] };
    const vec2 = (a, b) => [a, b];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
    const { sin, cos } = Math;
    return ${dune};`,
  );
  for (const [x, z] of [
    [-120, 40],
    [0, 0],
    [55.1, 36.1],
    [73, -91],
    [150, 150],
  ]) {
    assert.ok(Math.abs(glsl(x, z) - terrainDune(x, z)) < 1e-9, `${x},${z}`);
  }
  material.dispose();
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

// A two-map fixture set; the controller itself names no maps.
const fixtureUrl = (kind, size) => `/images/materials/stone-${kind}-${size}.webp`;

function harness({
  tier = "high",
  failApply = false,
  kinds = ["color", "roughness"],
  urlFor = fixtureUrl,
} = {}) {
  const requests = [],
    applied = [],
    resets = [],
    statuses = [];
  const controller = createStoneDetailController({
    profile: { tier },
    kinds,
    urlFor,
    apply(sources) {
      applied.push(sources);
      if (failApply) throw new Error("canvas upload failed");
    },
    reset(options) {
      resets.push(options);
    },
    report(status) {
      statuses.push(status);
    },
    loadImage(url, { signal }) {
      let resolve, reject;
      const promise = new Promise((yes, no) => {
        resolve = yes;
        reject = no;
      });
      requests.push({ url, signal, resolve, reject });
      return promise;
    },
  });
  function image(size = 1024) {
    return {
      width: size,
      height: size,
      closed: 0,
      close() {
        this.closed += 1;
      },
    };
  }
  return { controller, requests, applied, resets, statuses, image };
}

// filmic-earth.js turns the detail off with a low profile.
test("stone detail makes no requests below its tiers", () => {
  for (const options of [{ tier: "low" }, { tier: "unknown" }]) {
    const h = harness(options);
    assert.equal(h.requests.length, 0);
    assert.equal(h.statuses.at(-1).status, "procedural");
    h.controller.dispose();
  }
});

test("stone detail applies the matched color and roughness pair atomically and releases decoded images", async () => {
  const h = harness();
  const color = h.image(),
    roughness = h.image();
  assert.deepEqual(
    h.requests.map((r) => r.url),
    ["/images/materials/stone-color-1024.webp", "/images/materials/stone-roughness-1024.webp"],
  );
  h.requests[0].resolve(color);
  await flush();
  assert.equal(h.applied.length, 0);
  h.requests[1].resolve(roughness);
  await flush();
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].color, color);
  assert.equal(h.applied[0].roughness, roughness);
  assert.equal(color.closed, 1);
  assert.equal(roughness.closed, 1);
  assert.equal(h.statuses.at(-1).status, "ready");
  assert.equal(h.controller.applyQuality({ tier: "high" }), false);
  assert.equal(h.requests.length, 2);
  h.controller.dispose();
  assert.deepEqual(h.resets, [{ disposing: true }]);
});

test("failed companion map keeps the procedural surface and closes the decoded image", async () => {
  const h = harness();
  const color = h.image();
  h.requests[0].resolve(color);
  h.requests[1].reject(new Error("404"));
  await flush();
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal(h.applied.length, 0);
  assert.equal(h.resets.length, 0);
  assert.equal(color.closed, 1);
  assert.equal(h.statuses.at(-1).status, "fallback");
  h.controller.dispose();
});

test("wrong image dimensions fail safely and a canvas failure restores procedural painting", async () => {
  for (const failApply of [false, true]) {
    const h = harness({ failApply });
    const images = [h.image(failApply ? 1024 : 256), h.image()];
    images.forEach((image, i) => h.requests[i].resolve(image));
    await flush();
    assert.equal(h.statuses.at(-1).status, "fallback");
    assert.equal(h.applied.length, failApply ? 1 : 0);
    assert.equal(h.resets.length, failApply ? 1 : 0);
    assert.ok(images.every((image) => image.closed === 1));
    h.controller.dispose();
  }
});

test("quality downgrade cancels high assets, ignores late completion, and selects the balanced pair", async () => {
  const h = harness();
  h.controller.applyQuality({ tier: "balanced" });
  assert.ok(h.requests.slice(0, 2).every((r) => r.signal.aborted));
  assert.ok(h.requests.slice(2).every((r) => r.url.endsWith("-512.webp")));
  const stale = [h.image(), h.image()];
  stale.forEach((image, i) => h.requests[i].resolve(image));
  await flush();
  assert.equal(h.applied.length, 0);
  assert.ok(stale.every((image) => image.closed === 1));
  h.requests.slice(2).forEach((request) => request.resolve(h.image(512)));
  await flush();
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0].tier, "balanced");
  h.controller.applyQuality({ tier: "low" });
  assert.deepEqual(h.resets, [{ disposing: false }]);
  assert.equal(h.statuses.at(-1).status, "procedural");
  assert.equal(h.requests.length, 4);
  h.controller.dispose();
});

test("a pinned asset tier keeps the loaded pair through adaptive profile changes", async () => {
  const h = harness();
  h.requests.forEach((request) => request.resolve(h.image()));
  await flush();
  assert.equal(h.applied.length, 1);
  for (const tier of ["balanced", "low", "high"]) {
    assert.equal(h.controller.applyQuality({ tier }, { pixelRatio: 1, assetTier: "high" }), false);
  }
  assert.equal(h.requests.length, 2, "no other map size is fetched");
  assert.deepEqual(h.resets, [], "the authored surface is never reset");
  assert.equal(h.statuses.at(-1).status, "ready");
  // Without a pinned tier, an explicit tier change still selects the other pair.
  h.controller.applyQuality({ tier: "balanced" });
  assert.equal(h.requests.length, 4);
  assert.ok(h.requests.slice(2).every((r) => r.url.endsWith("-512.webp")));
  h.controller.dispose();
});

test("disposing an in-flight layer prevents late canvas mutation and closes both images", async () => {
  const h = harness();
  assert.equal(h.controller.dispose(), true);
  assert.equal(h.controller.dispose(), false);
  assert.equal(h.controller.applyQuality({ tier: "balanced" }), false);
  assert.ok(h.requests.every((r) => r.signal.aborted));
  const images = [h.image(), h.image()];
  images.forEach((image, i) => h.requests[i].resolve(image));
  await flush();
  assert.equal(h.applied.length, 0);
  assert.equal(h.resets.length, 0);
  assert.ok(images.every((image) => image.closed === 1));
});

test("no shot burns or flattens the plain; the subject's place is written in place, and off without a frame", () => {
  const contacts = createSlateContacts(),
    at = contacts.slateCalmAt.value,
    target = { x: 55.1, y: 9, z: 36.1 };
  assert.equal(contacts.slateCalm, undefined);
  for (const shot of Object.values(DIRECTED_SHOTS).flat()) {
    assert.ok(!shot.ground?.burn && !shot.ground?.flatten && !shot.ground?.keep, shot.name);
    assert.equal(slateCalmFor(contacts, shot, 60, target), at, "the same object, in place");
    if (shot.ground) assert.deepEqual([at.x, at.y], [target.x, target.z], shot.name);
  }
  // Without a frame the look goes (the mist is shared with the ranges).
  slateCalmFor(contacts, null, 60, target);
  // The film slate's program reads the subject's place (its moon shadow's fade); it
  // neither burns nor flattens the plain. The baseline ground keeps three's own.
  for (const film of [true, false]) {
    const material = new MeshStandardMaterial(),
      shader = {
        uniforms: {},
        vertexShader: ["#include <begin_vertex>", "#include <project_vertex>"].join("\n"),
        fragmentShader: [
          "#include <map_fragment>",
          "#include <roughnessmap_fragment>",
          "#include <lights_fragment_end>",
          "#include <fog_fragment>",
        ].join("\n"),
      };
    configureGroundShading(material, film, { contacts });
    material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.slateCalmAt === contacts.slateCalmAt, film);
    assert.equal(/uniform vec4 slateCalmAt;/.test(shader.fragmentShader), film);
    assert.doesNotMatch(shader.fragmentShader, /slateCalm\.|slateFlatAt|slateQuiet/);
    material.dispose();
  }
});

test("Portrait takes the whole look on its plain (a moonlit clearing, low mist, the gloss of rain); the wide shots the rain's mist and gloss", (t) => {
  const contacts = createSlateContacts(),
    target = { x: 55.1, y: 9, z: 36.1 },
    clear = contacts.slateClear.value,
    light = contacts.slateClearLight.value,
    shade = contacts.slateClearShade.value,
    mist = contacts.slateMist.value,
    gloss = contacts.slateGloss.value,
    shadow = contacts.slateShadowFade.value;
  // The ranges read the same mist: their feet meet the plain's. It is one
  // object for the module, so it goes off again however this test ends.
  assert.equal(contacts.slateMist, RANGE_MIST);
  t.after(() => slateCalmFor(contacts, null, 60, target));
  const off = () => {
    assert.equal(shade.w, 0, "no clearing");
    assert.equal(mist.w, 0, "no mist");
    assert.equal(gloss.z, 0, "no gloss");
    assert.deepEqual({ ...shadow }, { x: 0, y: 0 }, "the moon's shadow whole");
    assert.equal(contacts.slatePools.value, 0, "no rain pools");
  };
  off();
  const shots = Object.values(DIRECTED_SHOTS).flat(),
    names = (test) => shots.filter(({ ground }) => test(ground ?? {})).map(({ name }) => name);
  assert.deepEqual(
    names((g) => g.clearing || g.shadow),
    ["Portrait"],
  );
  // Water stands after the rain on Portrait's plain (the owner's pick of 2026-10-23) and,
  // since the look leaned toward the Graphics concepts (2026-10-27), wherever the rain's gloss lies.
  assert.deepEqual(
    names((g) => g.pools),
    ["The watch", "Portrait", "Lantern study", "Root and lantern"],
  );
  // After the rain every wide shot takes the gloss and a light mist; the close
  // shot (Close-up) keeps the plain as it is.
  const rainy = ["The watch", "Portrait", "Lantern study", "Root and lantern"];
  assert.deepEqual(
    names((g) => g.mist),
    rainy,
  );
  assert.deepEqual(
    names((g) => g.gloss),
    rainy,
  );
  const portrait = DIRECTED_SHOTS.tree.find((shot) => shot.name === "Portrait"),
    look = portrait.ground;
  for (const shot of shots) {
    slateCalmFor(contacts, portrait, 60, target);
    slateCalmFor(contacts, shot, 60, target);
    if (shot === portrait) continue;
    assert.equal(shade.w, 0, shot.name + ": no clearing");
    assert.deepEqual({ ...shadow }, { x: 0, y: 0 }, shot.name + ": the moon's shadow whole");
    assert.equal(
      contacts.slatePools.value,
      shot.ground?.pools ?? 0,
      shot.name + ": its own rain pools",
    );
    const rain = shot.ground;
    if (!rain) {
      off();
      continue;
    }
    // A lighter mist than Portrait's, warm grey where its is moonlit blue; Portrait's
    // gloss, untinted, so the plain keeps its warmth.
    assert.deepEqual([mist.x, mist.y, mist.z], rain.mist.color);
    assert.ok(
      mist.x / mist.z > look.mist.color[0] / look.mist.color[2],
      shot.name + " mist warmer",
    );
    assert.ok(mist.w > 0 && mist.w < look.mist.amount, shot.name + " mist " + mist.w);
    assert.deepEqual(
      [gloss.x, gloss.y, gloss.z, gloss.w],
      [look.gloss.film, look.gloss.gain, 1, 0],
    );
    assert.equal(rain.clearing, undefined);
  }
  slateCalmFor(contacts, portrait, 60, target);
  // The clearing stands toward the lens, on the shot's bearing.
  const yaw = (portrait.azimuth * Math.PI) / 180;
  assert.ok(Math.abs(clear.x - (target.x + Math.cos(yaw) * look.clearing.toward)) < 1e-9);
  assert.ok(Math.abs(clear.y - (target.z + Math.sin(yaw) * look.clearing.toward)) < 1e-9);
  assert.deepEqual([clear.z, clear.w], look.clearing.radius);
  assert.deepEqual(
    [light.x, light.y, light.z, light.w],
    [...look.clearing.light, look.clearing.rest],
  );
  assert.deepEqual([shade.x, shade.y, shade.z, shade.w], [...look.clearing.shade, 1]);
  // The clearing is the moon's own light (no colour, no lift); beyond it the
  // cloud's shadow takes the moon and leaves the sky's light; no shade near the lens.
  assert.deepEqual(look.clearing.light, [1, 1, 1]);
  assert.ok(look.clearing.rest > 0.3 && look.clearing.rest < 1, "the cloud's shadow");
  assert.equal(look.clearing.shade[0], 0);
  assert.deepEqual([mist.x, mist.y, mist.z, mist.w], [...look.mist.color, look.mist.amount]);
  assert.ok(look.mist.color[2] > look.mist.color[0], "the mist is moonlit, cool");
  // Portrait's gloss mirrors the sky as it is: no gain, no tint.
  assert.deepEqual([gloss.x, gloss.y, gloss.z, gloss.w], [look.gloss.film, 1, 1, 0]);
  // The plain's sun is baked with the crown's own shadow in it (plain-light), so the look thins none.
  assert.equal(look.shadow, undefined);
  assert.deepEqual([shadow.x, shadow.y], [0, 0]);
  // Its rain pools fill the slate's low texels (its level about the detail map's 0.5 mean,
  // never a sheet over all of it), far enough out to reach the plain behind the tree.
  assert.equal(contacts.slatePools.value, look.pools);
  assert.ok(look.pools > 0.5 && look.pools < 1);
  assert.equal(contacts.slateSoft.value, 1);
  assert.ok(SLATE_LOOK.pools.far[0] >= 60 && SLATE_LOOK.pools.far[1] > SLATE_LOOK.pools.far[0]);
  // Without a frame the look goes with the calm.
  slateCalmFor(contacts, portrait, 0, target);
  off();
  slateCalmFor(contacts, portrait, 60, target);
  slateCalmFor(contacts, null, 60, target);
  off();
});

test("the look's shading changes nothing until a shot asks for it", () => {
  const material = new MeshStandardMaterial(),
    contacts = createSlateContacts(),
    shader = {
      uniforms: {},
      vertexShader: ["#include <begin_vertex>", "#include <project_vertex>"].join("\n"),
      fragmentShader: ["#include <shadowmap_pars_fragment>", FILM_CHUNKS].join("\n"),
    };
  configureGroundShading(material, true, { contacts });
  material.onBeforeCompile(shader);
  const fragment = flatCode(shader.fragmentShader);
  for (const name of [
    "slateClear",
    "slateClearLight",
    "slateClearShade",
    "slateGloss",
    "slatePools",
    "slateSoft",
    "slateShadowFade",
  ])
    assert.equal(shader.uniforms[name], contacts[name], name);
  // Rain pools stand on the plain only under a look (slatePools > 0): the slate's low texels
  // fill to its level in broad wet patches, out to SLATE_LOOK.pools.far, as the puddles' do.
  assert.equal(contacts.slatePools.value, 0);
  assert.ok(fragment.includes("float slatePoolsAt(float h,float d){if(slatePools<=0.)return -1.;"));
  assert.match(fragment, /slatePoolsAt\(slateH, length\(vViewPosition\)\)\), mix\(-slateStreamBed/);
  // The water's edge is a line unless a shot asks for a soft one (slateSoft): then it shoals
  // through damp soil to dry about the same waterline. Lantern study keeps the ground it has.
  assert.equal(contacts.slateSoft.value, 0);
  assert.ok(
    fragment.includes(
      "return smoothstep(mix(-0.04,-0.25,slateSoft),mix(0.04,0.3,slateSoft),level);",
    ),
  );
  assert.ok(fragment.includes("smoothstep(mix(0.42,0.32,slateSoft),mix(0.6,0.7,slateSoft),n)"));
  assert.ok(fragment.includes("slateDamp=slateSoft*smoothstep(-0.6,0.0,level);"));
  // Such a shore is never thinner than `footprint` pixels either way, and what the ground mirrors
  // there stays under the horizon's light and colour, film and pools alike; elsewhere untouched.
  const { footprint, shore, sky, darken } = SLATE_LOOK.soft;
  assert.ok(
    fragment.includes(
      `level/=max(1.,slateSoft*${+((2 * footprint) / (shore[1] - shore[0])).toFixed(3)}*fwidth(level));`,
    ),
  );
  assert.equal(shader.uniforms.slateAir, HORIZON_AIR_UNIFORM);
  assert.ok(fragment.includes("vec3 slateSkyCalm(vec3 c){if(slateSoft<=0.)return c;"));
  assert.ok(
    fragment.includes(
      "reflectedLight.indirectSpecular = slateSkyCalm(reflectedLight.indirectSpecular);",
    ),
  );
  assert.ok(sky.every((share) => share > 0.6 && share < 1));
  assert.ok(darken < 0.3);
  assert.deepEqual(
    Object.values(DIRECTED_SHOTS)
      .flat()
      .filter(({ ground }) => ground?.soft)
      .map(({ name }) => name),
    ["Portrait", "Root and lantern"],
  );
  assert.equal(shader.uniforms.slateMist, RANGE_MIST);
  // The moon's shadow fades from the subject only under a look (slateShadowFade.y > 0). On the
  // moving water (slateShadowWater, which terrain-build.js sets) its edge softens over
  // SLATE_WATER.shadow's texels: single taps in a disc about the filtered one.
  const { texels, taps } = SLATE_WATER.shadow;
  assert.ok(texels >= 6 && texels <= 24 && taps >= 8 && taps <= 16);
  assert.ok(
    fragment.includes(
      "float slateShadowWater = 0.0, slateShadowRock = 0.0, slateSeen = 1.0; #ifdef USE_SHADOWMAP #ifdef SLATE_LITE",
    ),
  );
  assert.ok(
    fragment.includes(
      "#else float slateShadow(sampler2D map,vec2 size,float bias,float radius,vec4 coord){float s=getShadow(map,size,bias,radius,coord);if(slateShadowWater>0.){vec3 c=coord.xyz/coord.w;c.z+=bias;if(c.z<=1.){",
    ),
  );
  // The lite ground (phones and laptops) reads the key's shadow in five taps, and in nine
  // at an edge alone, under three's own sixteen; none where the shot keeps no shadow.
  assert.ok(
    fragment.includes(
      "float slateShadow(sampler2D map,vec2 size,float bias,float radius,vec4 coord){float held=1.-slateShadowRock;if(slateShadowFade.y>0.)held*=1.-smoothstep(slateShadowFade.x,slateShadowFade.y,length(vMudWorld.xz-slateCalmAt.xy));if(held<=0.)return slateSeen=1.;vec3 c=coord.xyz/coord.w;c.z+=bias;float s=1.;if(c.x>0.&&c.x<1.&&c.y>0.&&c.y<1.&&c.z<=1.){vec2 d=1./size,t=c.xy*size,f=fract(t),e=1.-f,b=(floor(t)+.5)*d;vec4 k=vec4(texture2DCompare(map,b+vec2(-1.,-1.)*d,c.z),texture2DCompare(map,b+vec2(1.,-1.)*d,c.z),texture2DCompare(map,b+vec2(-1.,1.)*d,c.z),texture2DCompare(map,b+vec2(1.,1.)*d,c.z));float m=texture2DCompare(map,b,c.z),a=dot(k,vec4(1.))+m;s=a*.2;if(a>.5&&a<4.5)s=.25*(dot(k,vec4(e.x*e.y,f.x*e.y,e.x*f.y,f.x*f.y))+m+e.y*texture2DCompare(map,b+vec2(0.,-1.)*d,c.z)+f.y*texture2DCompare(map,b+vec2(0.,1.)*d,c.z)+e.x*texture2DCompare(map,b+vec2(-1.,0.)*d,c.z)+f.x*texture2DCompare(map,b+vec2(1.,0.)*d,c.z));}return slateSeen=mix(1.,s,held);}",
    ),
  );
  assert.ok(fragment.includes(`for(int i=0;i<${taps};i++){`));
  assert.ok(
    fragment.includes(
      `*${texels.toFixed(1)}/size,0.,1.),c.z);}s=mix(s,(s+b)/${(taps + 1).toFixed(1)},slateShadowWater);}}s=mix(s,1.,slateShadowRock);return slateSeen=slateShadowFade.y>0.?`,
    ),
  );
  assert.match(fragment, /:s;} #endif #define getShadow slateShadow #endif/);
  // The film's share and the water's reach and sky change only under a gloss.
  assert.ok(fragment.includes("slateWetFilm = (mix(0.12, slateGloss.x, slateGlossW)"));
  assert.ok(
    fragment.includes(
      "void slateGlossSet(){if(slateGloss.z>0.){vec2 v=vSlateClip.xy/vSlateClip.w*.5+.5;slateGlossT=smoothstep(",
    ),
  );
  assert.ok(
    fragment.includes("smoothstep(mix(70.0,400.0,slateGlossT),mix(130.0,1100.0,slateGlossT)"),
  );
  assert.equal(
    fragment.match(/slateWaterFar\(length\(vViewPosition\)\)\)/g).length,
    2,
    "the film and the puddles",
  );
  assert.ok(
    fragment.includes(
      "*mix(mix(1.0, slateGloss.y, slateGlossT)*mix(vec3(1.0), mix(vec3(1.0,1.0,1.0), vec3(0.72,0.88,1.18), slateGloss.w), slateGlossT), vec3(1.0), slatePuddle)",
    ),
  );
  // The gloss's weights are set once, before the water's share and the lights,
  // and its reach and sky follow the text guard as its share does.
  assert.ok(
    fragment.indexOf("slateGlossSet(); slateWaterN = normalize(") >= 0 &&
      fragment.indexOf("slateGlossSet(); slateWaterN = normalize(") <
        fragment.indexOf("slateWetFilm = (mix("),
  );
  assert.ok(fragment.includes("slateGlossW=slateGlossT*mix("));
  // The clearing and the mist are drawn only under a look, and at the plain's
  // edge (where the far plain's air meets the ranges) the rest of the plain
  // keeps its light and the mist is whole, as on the ranges' feet.
  const edge = "smoothstep(155.0, 190.0, max(abs(vMudWorld.x),abs(vMudWorld.z)))";
  assert.ok(fragment.includes(`float earthHorizon = max(${edge},`));
  assert.match(fragment, /if \(slateClearShade\.w > 0\.\) \{/);
  assert.ok(
    fragment.includes(`*slateClearHue*mix(mix(slateClearRest, 1., ${edge}), 1., 1.-smoothstep(`),
  );
  // ...the look's own rest, but beside the coast's shelf (terrain-build.js SLATE_ROCK_LIT).
  assert.match(
    fragment,
    /float slateClearRest = slateClearLight\.w; vec3 slateClearHue = slateClearLight\.rgb; #ifdef SLATE_MUD_FLAT [^#]*#endif gl_FragColor/,
  );
  assert.match(fragment, /if \(slateMist\.w > 0\.\) \{/);
  assert.ok(fragment.includes(`*slateMN, 1., ${edge}), 0., 1.)*slateMist.w);`));
  material.dispose();
});

test("the terrain chunk restates the plain's level", async () => {
  const { TERRAIN_BASE: chunk } = await import("../src/scene/terrain-build.js");
  const { TERRAIN_BASE, TERRAIN_DUNE_TERMS } = await import("../src/scene/mud-ground.js");
  assert.equal(chunk, TERRAIN_BASE);
  // The plain's level is the dune field's constant term.
  assert.deepEqual(TERRAIN_DUNE_TERMS[0], {
    amplitude: TERRAIN_BASE,
    wave: "cos",
    frequency: 0,
    sx: 0,
    sz: 0,
  });
});

test("the drifting mist lies below its ceiling on every film material, after its fog, on the scene's clock", () => {
  assert.equal(MIST_DRIFT.on, 1);
  assert.ok(mistOn && Object.isFrozen(MIST_DRIFT) && Object.isFrozen(MIST_DRIFT.ceiling));
  // Exactly none above its ceiling, which rises toward the ranges: a lens above it
  // sees none above eye level (the sky), and none
  // within MIST_DRIFT.near[0] of the lens.
  const [near, far] = MIST_DRIFT.ceiling;
  assert.ok(near > 0 && far >= near);
  assert.ok(MIST_PARS.includes(`top=${far.toFixed(1)};`));
  assert.ok(MIST_PARS.includes("if(hC>=top){if(hP>=top)return c;"));
  assert.ok(MIST_PARS.includes(`float t0=${MIST_DRIFT.near[0].toFixed(1)},t1=L;`));
  assert.ok(MIST_PARS.includes("float prof=1.-h;prof=prof>0.?prof*prof:0.;"));
  assert.ok(MIST_PARS.includes("if(tau<=0.)return c;"));
  // It never covers more than its veil, so the plain and the ranges' feet show through.
  assert.ok(MIST_DRIFT.veil > 0 && MIST_DRIFT.veil < 1);
  // The ranges take it only about their feet: up to ranges[1] of view slope above
  // eye level, never on their bodies against the sky.
  assert.ok(MIST_RANGES.includes(`if(md.y<${MIST_DRIFT.ranges[1]}){`));
  // Their long rays cross hundreds of units of mist in a few steps: there each step
  // takes the banks' mean as it grows past their cells, so no single sample rules the
  // far plain into level bands. The terrain's far part eases into the same mean toward
  // its edge (edge: TERRAIN_EDGE), so their veil never ends on a ruled line where they
  // meet; nearer, every material marches as before.
  assert.ok(MIST_RANGES.includes("c+=(mistMarch(c,cameraPosition+md*mD,1.)-c)*"));
  assert.equal(MIST_DRIFT.edge[0], TERRAIN_EDGE);
  assert.ok(MIST_DRIFT.edge[1] > 0.4 && MIST_DRIFT.edge[1] < 0.8);
  assert.ok(
    MIST_PARS.includes(
      `vec3 mistOver(vec3 c,vec3 world){return mistMarch(c,world,smoothstep(${+(TERRAIN_EDGE * MIST_DRIFT.edge[1]).toFixed(6)},${TERRAIN_EDGE.toFixed(1)},max(abs(world.x),abs(world.z))));}`,
    ),
  );
  // The ground's own march (mistGround): where it stands above the plain near eye level
  // (a ridge's crest), its ray runs on to the plain behind it as the ranges' does, wholly
  // within horizon[0] of view slope and not at all past horizon[1], so the veil behind a
  // ridge never ends on its crest in a ruled step. Ground on the plain marches as before
  // (its ray already ends there), and no other material takes it.
  const [h0, h1] = MIST_DRIFT.horizon;
  assert.ok(h0 > 0 && h1 > h0 && h1 <= 0.1, "a few degrees below eye level");
  assert.ok(
    MIST_PARS.includes(
      `float mW=1.-smoothstep(${h0},${h1},-mU.y),mD=min(${MIST_DRIFT.ranges[0].toFixed(1)},max(cameraPosition.y-mistFrame.x,0.)/-mU.y);\nif(mD>mL){mE=cameraPosition+mU*mix(mL,mD,mW);mS=max(mS,mW);}}\nreturn mistMarch(c,mE,mS);}`,
    ),
  );
  assert.equal(MIST_PARS.match(/vec3 mistGround\(/g).length, 1);
  // On balanced, whose two steps saturate on those rays, the mean adds at most
  // depth[1] of optical depth on the long rays (depthReach, the terrain's far part's
  // and the ranges' alike), so the far plain never lies as a pale sheet; high has no cap.
  assert.equal(MIST_DRIFT.depth[0], 0);
  assert.ok(MIST_DRIFT.depth[1] > 0 && MIST_DRIFT.depth[1] <= 1);
  assert.ok(
    MIST_PARS.includes(
      `mistD=mistFrame.z>1.5?10000.0:${MIST_DRIFT.depth[1]},mistR=smoothstep(${MIST_DRIFT.depthReach.map((v) => v.toFixed(1)).join(",")},L);`,
    ),
  );
  assert.ok(
    MIST_DRIFT.depthReach[0] < TERRAIN_EDGE &&
      MIST_DRIFT.depthReach[1] > TERRAIN_EDGE &&
      MIST_DRIFT.depthReach[1] < MIST_DRIFT.ranges[0],
  );
  assert.ok(MIST_PARS.includes("a=mix(a,min(a,max(mistD-tau,0.)),mistF*mistR);"));
  assert.ok(
    MIST_PARS.includes(
      `mix(smoothstep(${MIST_DRIFT.banks[0]},${MIST_DRIFT.banks[1]},n),mistC,mistF)`,
    ),
  );
  assert.ok(MIST_PARS.includes("side=mix(side,1.,mistF);"));
  assert.ok(MIST_DRIFT.filter[0] > 0 && MIST_DRIFT.filter[1] > MIST_DRIFT.filter[0]);
  assert.ok(MIST_DRIFT.cover.every((c) => c > 0.15 && c < 0.4));
  // A built-in lit material takes it after its fog, at its own world point, with the
  // shared uniforms (lent, never copied) and its own key.
  const material = mistHook(new MeshStandardMaterial());
  const shader = {
    uniforms: {},
    vertexShader: ShaderLib.standard.vertexShader,
    fragmentShader: ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader);
  assert.ok(
    shader.fragmentShader.includes(
      "#include <fog_fragment>\n#ifdef USE_FOG\ngl_FragColor.rgb=mistOver(gl_FragColor.rgb,cameraPosition+(vec4(-vViewPosition,0.)*viewMatrix).xyz);\n#endif",
    ),
  );
  assert.ok(
    shader.fragmentShader.includes(
      `#include <fog_pars_fragment>\nuniform mat4 projectionMatrix;\n${MIST_PARS}`,
    ),
  );
  for (const name of Object.keys(MIST_UNIFORMS))
    assert.equal(shader.uniforms[name], MIST_UNIFORMS[name]);
  assert.match(material.customProgramCacheKey(), /\|mist$/);
  assert.equal(mistHook(material), material, "hooked once");
  // Every film material that stands in it: the tree and the rocks
  // (materialFor), the lantern, the growth and litter, the ground and the ranges.
  const architecture = flatCode(source("src/scene/architecture.js"));
  assert.ok(architecture.includes("return mistHook(material);"));
  assert.ok(architecture.includes("mistHook(new MeshStandardMaterial({ color: 0x45413d"));
  assert.ok(
    flatCode(source("src/scene/estate-ground-detail.js")).includes(
      "stampDepthLayer(mistHook(material), DEPTH_LAYER.ground)",
    ),
  );
  const hills = source("src/scene/hill-silhouette.js");
  assert.equal(hills.match(/\$\{MIST_RANGES\}if\(uMist/g).length, 1);
  // The drift runs on drawn, unpaused frames (at most 0.1 s a step), along a bounded
  // circle, so its offset stays small however long the page stays open.
  const held = advanceMist({ deltaSeconds: 5, reducedMotion: true }),
    start = MIST_UNIFORMS.mistDrift.value.x;
  assert.equal(advanceMist({ deltaSeconds: 5, motionPaused: true }), held);
  assert.equal(MIST_UNIFORMS.mistDrift.value.x, start);
  assert.ok(Math.abs(advanceMist({ deltaSeconds: 5 }) - held - 0.1) < 1e-9);
  const reach = (2 * MIST_DRIFT.wind[0]) / MIST_DRIFT.turn;
  let last = mistDriftAt(0);
  for (let t = 0.5; t < 2e5; t *= 1.7) {
    const at = mistDriftAt(t);
    assert.ok(Math.hypot(at.x, at.y) <= reach + 1e-6, `${t}`);
    last = at;
  }
  const a = mistDriftAt(600),
    b = mistDriftAt(601);
  assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - MIST_DRIFT.wind[0]) < 1e-3, "its speed");
  assert.ok(last);
  // The banks' boil swings smoothly back within boilSwing cells: bounded, and it never
  // jumps (no wrap), however long the page stays open.
  for (let t = 0; t < 1e6; t += 997) {
    const z = mistDriftAt(t).z;
    assert.ok(Math.abs(z) <= MIST_DRIFT.boilSwing + 1e-9, `${t}`);
    assert.ok(Math.abs(mistDriftAt(t + 1).z - z) <= MIST_DRIFT.boil + 1e-9, `${t}`);
  }
  // Balanced marches fewer steps and one octave, the lite startups one step; a shot's
  // share, and none outside the film.
  setMistTier("high");
  assert.deepEqual(
    [MIST_UNIFORMS.mistFrame.value.y, MIST_UNIFORMS.mistFrame.value.z],
    [...MIST_DRIFT.steps.slice(0, 1), MIST_DRIFT.octaves[0]],
  );
  setMistTier("balanced");
  assert.ok(
    MIST_UNIFORMS.mistFrame.value.y < MIST_DRIFT.steps[0] && MIST_UNIFORMS.mistFrame.value.z === 1,
  );
  setMistTier("lean");
  assert.equal(MIST_UNIFORMS.mistFrame.value.y, 1);
  setMistTier("high");
  setMistShot("The watch", true);
  assert.equal(MIST_UNIFORMS.mistDrift.value.w, MIST_DRIFT.shots["The watch"] ?? MIST_DRIFT.share);
  setMistShot("The watch", false);
  assert.equal(MIST_UNIFORMS.mistDrift.value.w, 0);
  const index = flatCode(source("src/scene/index.js"));
  assert.ok(index.includes("setMistShot(cinematic.shot?.name, filmActive && cinematicApplied);"));
  assert.ok(index.includes("update(frame) { advanceMist(frame); advanceTreeBreeze(frame); }"));
});
