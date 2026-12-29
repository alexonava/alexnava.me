import test from "node:test";
import assert from "node:assert/strict";
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  ShaderLib,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import {
  COAST,
  COAST_SHADOW,
  COAST_SHOTS,
  FALLS,
  SEA,
  SEA_SHARED,
  SHORE,
  STACKS,
  coastDistance,
  coastShot,
  coastGlsl,
  coastLand,
  createCliff,
  createFalls,
  createSea,
  fallsFrame,
  faultAlong,
  landFactor,
  riverFalls,
  seamSteps,
  slateShoreEdits,
  STACK_FEET,
  stackOutline,
  stackOutlineGlsl,
  stacksMirrorGlsl,
  stacksSurfGlsl,
  stackWaterlineProfile,
} from "../src/scene/ocean.js";
import { BEACH } from "../src/scene/coast-beach.js";
import { DEPTH_LAYER } from "../src/scene/depth-layers.js";
import { DIRECTED_SHOTS, shotPose } from "../src/scene/directed-shots.js";
import { TOUR_ORDER } from "../src/scene/camera-tour.js";
import { MIST_PARS, MIST_UNIFORMS, mistOn } from "../src/scene/drifting-mist.js";
import { FLASH_GROUND } from "../src/scene/film-light.js";
import { createFilmScene } from "../src/scene/film-scene.js";
import { OPEN_SEA, RANGE_MIST, RANGES } from "../src/scene/hill-silhouette.js";
import {
  configureGroundShading,
  createSlateContacts,
  MOON_LIGHTS,
  SLATE_TEXT_GUARD,
  SLATE_TILING,
} from "../src/scene/mud-ground.js";
import {
  createEarthGeometry,
  dripClock,
  filmHeight,
  foothillHeight,
  FINE_WINDOW,
  LANTERN_FOOT,
  LINK_WAIT_MS,
  RIVER_LINE,
  prepareShore,
  settleRoots,
  shoreSteps,
  shadeSlateGround,
  TERRAIN_BASE,
  TREE_FOOTING,
} from "../src/scene/terrain-build.js";
import { drain } from "../src/scene/steps.js";
import { compilePrograms } from "../src/scene/shader-programs.js";
import { createRockScatter, ROCK_LIB } from "../src/scene/rock-scatter.js";
import { createRocks, createRockLayout } from "../src/scene/rock-build.js";
import { coastStone } from "./support/coast-stone.mjs";
import { flat, source } from "./support/code.mjs";

// What film-scene.js lends the sea (terrain-build.js settleRoots()'s `lib`).
const lib = {
  SLATE_TEXT_GUARD,
  MIST_PARS,
  MIST_UNIFORMS,
  FLASH_GROUND,
  RANGE_MIST,
  OPEN_SEA,
};
const rendering = () => ({ homeScene: new Scene(), lights: {}, tier: "high" });

// seaCoast() read back as JavaScript, so the GLSL and coastDistance() are held equal.
function glslCoast() {
  const body = coastGlsl()
    .replace(/^float seaCoast\(vec2 p\)\{/, "")
    .replace(/\}$/, "")
    .replace(/float /g, "let ")
    .replace(/dot\(p,vec2\(([^,]+),([^)]+)\)\)/g, "(p[0]*($1)+p[1]*($2))")
    .replace(/\b(sin|cos|abs|sqrt)\(/g, "Math.$1(")
    .replace(/inversesqrt\(/g, "1/Math.sqrt(")
    .replace(/(\d)\.(?!\d)/g, "$1.0");
  return new Function("p", body);
}

test("the fault's distance is one table, in JavaScript and GLSL, about a unit a unit near the line and seamless", () => {
  const seaCoast = glslCoast();
  for (let x = -190; x <= 190; x += 7.3)
    for (let z = -190; z <= 190; z += 6.1) {
      const d = coastDistance(x, z);
      // (The GLSL keeps six decimals of each coefficient: exact enough near the line, where it is read.)
      assert.ok(
        Math.abs(seaCoast([x, z]) - d) < (Math.abs(d) < 15 ? 0.01 : 0.005 * Math.abs(d)),
        `${x},${z}`,
      );
    }
  // Near the line it measures distance (the drop, the walk's edge and the sea's own edge read it
  // there); and nowhere near it does it jump, not even through a fracture's cusp.
  const slope = (x, z, e = 0.005) =>
    Math.hypot(
      coastDistance(x + e, z) - coastDistance(x - e, z),
      coastDistance(x, z + e) - coastDistance(x, z - e),
    ) /
    (2 * e);
  let near = 0;
  for (let x = -190; x <= 190; x += 0.53)
    for (let z = -190; z <= 190; z += 0.53) {
      const d = Math.abs(coastDistance(x, z));
      if (d > 9) continue;
      const g = slope(x, z);
      assert.ok(g < 4, `a jump at ${x},${z}`);
      if (d < 1) {
        assert.ok(g > 0.75 && g < 1.3, `${g} at ${x},${z}`);
        near++;
      }
    }
  assert.ok(near > 1000, `${near} samples on the line`);
});

test("the land falls to the seabed past the fault, well clear of the estate, its foothills fading first", () => {
  const base = (x, z) => 0.3 * Math.sin(x * 0.05) + 0.2 * Math.cos(z * 0.07);
  const film = filmHeight(base),
    land = filmHeight(base, true);
  for (let x = -190; x <= 190; x += 3.7)
    for (let z = -190; z <= 190; z += 4.3) {
      const d = coastDistance(x, z);
      if (d < SHORE.drop) assert.equal(film(x, z), SHORE.deep, `${x},${z}`);
      else assert.equal(film(x, z), land(x, z), `${x},${z}`);
      assert.ok(land(x, z) > SHORE.deep + 20);
      assert.equal(coastLand(d, 1), d >= SHORE.drop ? 1 : SHORE.deep);
      // The foothills fade out over SHORE.hills inland of the shelf.
      if (d < SHORE.shelf) assert.ok(land(x, z) - TERRAIN_BASE < 1e-9 || Math.hypot(x, z) < 113);
    }
  assert.equal(landFactor(SHORE.shelf), 0);
  assert.equal(landFactor(SHORE.shelf + SHORE.hills), 1);
  // The seabed lies well under the sea; the shelf covers the drop and a coarse cell's diagonal.
  assert.ok(SHORE.deep < SEA.level - 6);
  assert.ok(SHORE.shelf >= SHORE.drop + 3 * Math.SQRT2);
  // Nothing of the estate stands near it: the watch's terrace, the tree's root window, the lantern.
  assert.ok(coastDistance(0, 0) > 100);
  for (const x of [FINE_WINDOW.x[0], FINE_WINDOW.x[1]])
    for (const z of [FINE_WINDOW.z[0], FINE_WINDOW.z[1]])
      assert.ok(coastDistance(TREE_FOOTING.x + x, TREE_FOOTING.z + z) > SHORE.shelf + 3);
  assert.ok(coastDistance(LANTERN_FOOT.x, LANTERN_FOOT.z) > SHORE.shelf + 10);
  // The foothills, where they stand, stand on the land.
  for (let a = 0; a < 360; a += 3)
    for (const r of [120, 139, 156]) {
      const x = r * Math.cos((a * Math.PI) / 180),
        z = r * Math.sin((a * Math.PI) / 180);
      if (coastDistance(x, z) < SHORE.shelf) assert.equal(land(x, z), TERRAIN_BASE, `${x},${z}`);
      assert.ok(foothillHeight(x, z) >= 0);
    }
});

test("the sea is one program: the film's environment its only texture, the ground's depth stamp, and the entry's guard, mist and lightning", () => {
  const clock = dripClock({ value: 0 }),
    sea = createSea({ lib, clock, rendering: rendering() }),
    { mesh, material } = sea,
    fragment = material.fragmentShader;
  assert.ok(material.isShaderMaterial);
  assert.ok(!material.lights, "it reads the scene's lights itself, as uniforms");
  assert.equal(material.uniforms.seaTime, clock.uniform, "on the sea's own clock");
  // Shared, not copied: the lightning, the shot's mist, and the text boxes.
  assert.equal(material.uniforms.babelFlash, FLASH_GROUND.babelFlash);
  assert.equal(material.uniforms.slateText, MIST_UNIFORMS.mistText);
  assert.equal(material.uniforms.slateAbout, MIST_UNIFORMS.mistAbout);
  assert.ok(fragment.includes(SLATE_TEXT_GUARD));
  assert.ok(fragment.includes("slateBehindText()") && fragment.includes("slateTextKnee("));
  // The drifting mist lies on the land; the sea stands in the coast's own air (SEA.air).
  assert.ok(!fragment.includes("mistOver(") && fragment.includes("c=coastAir("));
  // The ground's depth layer, as the entry's (depth-layers.js).
  assert.equal(SEA_SHARED.layer, DEPTH_LAYER.ground);
  assert.ok(fragment.includes(`gl_FragColor=vec4(c,${DEPTH_LAYER.ground});`));
  // No texture but its waves and its foam (coast-water.js), the environment's (through three's
  // CubeUV chunks) and the moon's shadow map, which it reads itself (it casts none, and takes none from three).
  assert.deepEqual(fragment.match(/uniform sampler\w+ \w+/g), [
    "uniform sampler2D waterWaves",
    "uniform sampler2D seaShadowMap",
    "uniform sampler2D waterFoam",
  ]);
  assert.ok(fragment.includes("#include <cube_uv_reflection_fragment>"));
  assert.equal(mesh.castShadow, false);
  assert.equal(mesh.receiveShadow, false);
  // Near the rock the cliffs' and the stacks' shadows lie on it.
  assert.ok(fragment.includes("if(z<70.)seaSun=seaShadow(P+vec3(g.x,0.,g.y)*4.0,vec3(0.,1.,0.));"));
  assert.equal(mesh.frustumCulled, false, "it rides on the lens");
  assert.equal(mesh.renderOrder, 0.5);
  // Under the high key its light stays quiet: its road is broken glints on facets as sharp as the
  // water's own (alpha), at a fraction of a low sun's gain (the ground's layer gives no bloom).
  assert.ok(SEA.glitter.gain < SEA.glitter.sun.gain / 3 && SEA.glitter.alpha <= 0.06);
  // Its glints keep unequal brightness, and the waves' dark backs cut through the road (facet).
  assert.ok(SEA.glitter.knee > SEA.glitter.sun.knee && SEA.glitter.facet > 1);
  const [lowest, highest] = SEA.glitter.sun.height;
  assert.ok(lowest < highest && highest < new Vector3(...MOON_LIGHTS.key).normalize().y);
  assert.ok(fragment.includes("if(low>0.)glit="));
  // White water reflects at most foam's own share of the light it takes.
  assert.ok(Math.max(...BEACH.foam) <= 0.8 && FALLS.albedo <= 0.8);
  // The white water about the stacks and where the falls land.
  assert.ok(fragment.includes(stacksSurfGlsl()));
  assert.equal(material.uniforms.seaFalls.value.w, 0);
  const plunge = createSea({ lib, clock, rendering: rendering(), plunge: [80, 82, 8] });
  assert.deepEqual({ ...plunge.material.uniforms.seaFalls.value }, { x: 80, y: 82, z: 8, w: 1 });
  plunge.dispose();
  sea.dispose();
});

test("the sea reads raw light intensities and applies its subdued custom 1/pi normalization", () => {
  const view = rendering(),
    { mesh, material } = createSea({ lib, clock: dripClock({ value: 0 }), rendering: view });
  const light = (color, intensity, position) => {
    const l = new Group();
    l.color = new Color(color);
    l.intensity = intensity;
    l.position.copy(position);
    l.target = new Group();
    l.updateMatrixWorld();
    l.target.updateMatrixWorld();
    return l;
  };
  view.lights = {
    sun: light(0xffffff, 2, new Vector3(0, 10, 0)),
    fill: light(0x8080ff, 0.5, new Vector3(10, 0, 0)),
    ambient: { color: new Color(0x404040), intensity: 0.25 },
    hemisphere: { color: new Color(0xffffff), groundColor: new Color(0x000000), intensity: 0.6 },
  };
  view.homeScene.environment = { isTexture: true };
  // A link before the first draw is for the sky as it is then, not as the part was built with (a
  // lost context has none).
  assert.ok(material.envMap === view.homeScene.environment);
  const { version } = material;
  mesh.onBeforeRender();
  assert.ok(material.version > version, "its uniforms take the new sky");
  const u = material.uniforms;
  assert.deepEqual(u.seaKey.value.toArray(), [0, 1, 0]);
  assert.deepEqual(u.seaKeyColor.value.toArray(), [2, 2, 2]);
  assert.deepEqual(u.seaFill.value.toArray(), [1, 0, 0]);
  assert.ok(Math.abs(u.seaFillColor.value.z - 0.5) < 1e-9);
  assert.ok(Math.abs(u.seaAmbient.value.x - new Color(0x404040).r * 0.25) < 1e-9);
  assert.deepEqual(u.seaHemiSky.value.toArray(), [0.6, 0.6, 0.6]);
  assert.deepEqual(u.seaHemiGround.value.toArray(), [0, 0, 0]);
  assert.equal(material.envMap, view.homeScene.environment);
  assert.equal(u.envMap.value, view.homeScene.environment);
  // The balanced tier draws only the coarser waves.
  assert.equal(u.seaFine.value, 1);
  view.tier = "balanced";
  mesh.onBeforeRender();
  assert.equal(u.seaFine.value, 0);
  material.dispose();
});

test("the delivered coast covers the terrain's drop, goes on under the sea, and stands its stacks where the water expects them", async () => {
  for (const tier of ["high", "balanced"]) {
    const geometry = await coastStone(tier),
      p = geometry.attributes.position,
      tops = STACKS.list.map(() => -Infinity),
      waterline = STACKS.list.map(() => 0);
    let inner = -Infinity,
      foot = Infinity;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)],
        out = -coastDistance(x, z);
      if (out < SEA.surf.reach + 2) {
        inner = Math.max(inner, -out);
        foot = Math.min(foot, y);
        assert.ok(y < 1.25 + 1.6, `the shelf stays near the plain: ${y} at ${x},${z}`);
        continue;
      }
      let nearest = 0,
        distance = Infinity;
      // The slab leans over the pillar beside it: each in its own breadths.
      STACKS.list.forEach(([, , , half, stretch], k) => {
        const [cx, cz] = stackWaterlineProfile(STACKS, k).center,
          d = Math.hypot(cx - x, cz - z) / (half * stretch);
        if (d < distance) [nearest, distance] = [k, d];
      });
      tops[nearest] = Math.max(tops[nearest], y - SEA.level);
      if (Math.abs(y - SEA.level) < 0.6) waterline[nearest]++;
    }
    assert.ok(inner >= SHORE.shelf - 1, "the shelf reaches over the whole drop");
    assert.ok(foot <= SEA.level - 1, "the face goes on under the sea");
    // Slab and pillar (2 and 3) stand as one group, the slab leaning over the pillar.
    tops[2] = Math.max(tops[2], tops[3]);
    STACKS.list.forEach(([, , height], k) => {
      if (k !== 3)
        assert.ok(
          Math.abs(tops[k] - height) < 1.6,
          `stack ${k} stands ${tops[k]}, authored ${height}`,
        );
      assert.ok(waterline[k] > 3, `stack ${k} meets the water`);
    });
    geometry.dispose();
  }
});

test("the stacks' white water lies against one outline, in JavaScript and GLSL, and it closes", () => {
  const vec =
      (length) =>
      (...v) => ({ ...Object.fromEntries([..."xyzw"].map((c, i) => [c, v[i]])), length }),
    dot = (a, b) => [..."xyzw"].slice(0, a.length).reduce((sum, c) => sum + a[c] * b[c], 0),
    // vec4(two vec2) is the only constructor in it that takes vectors.
    vec4 = (a, b) => vec(4)(a.x, a.y, b.x, b.y),
    body = stackOutlineGlsl()
      .replace(
        "float stackOutline(vec2 c,float m,vec4 a,vec4 b,vec2 e)",
        "function outline(c,m,a,b,e)",
      )
      .replace(/\bvec2 (?=d=)/, "const "),
    shader = new Function("vec2", "vec4", "dot", `${body};return outline;`)(vec(2), vec4, dot);
  STACKS.list.forEach((stack, k) => {
    const profile = stackWaterlineProfile(STACKS, k),
      [mean, ...turns] = STACK_FEET[k];
    assert.ok(profile.v > 0 && profile.v < 1 && profile.taper > 0.9);
    assert.ok(profile.center.every(Number.isFinite));
    assert.ok(coastDistance(...profile.center) < -10);
    let low = Infinity,
      high = -Infinity;
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2,
        value = stackOutline(k, a),
        drawn = shader(
          vec(2)(Math.cos(a), Math.sin(a)),
          mean,
          vec(4)(...turns.slice(0, 4)),
          vec(4)(...turns.slice(4, 8)),
          vec(2)(...turns.slice(8)),
        );
      assert.ok(Math.abs(drawn - value) < 1e-12);
      assert.ok(Math.abs(stackOutline(k, a + Math.PI * 2) - value) < 1e-12);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    assert.ok(low > 0.6 && high < 1.3 && high - low > 0.15, "coarse rock shape is not an ellipse");
  });
});

for (const tier of ["high", "balanced"])
  test(`${tier}: that outline is the delivered stone's own, cut at the still sea`, async () => {
    const stone = await coastStone(tier),
      p = stone.attributes.position,
      ids = stone.index.array,
      numbers = (list) => list.split(",").map(Number),
      // Each stack's middle and its two ways, as the sea's shader has them.
      frames = [
        ...stacksSurfGlsl().matchAll(
          /\{vec2 q=P\.xz-vec2\(([^)]*)\),p=vec2\(dot\(q,vec2\(([^)]*)\)\)\/([\d.]+),dot\(q,vec2\(([^)]*)\)\)\/([\d.]+)\);/g,
        ),
      ].map(([, o, u, w, h, d]) => [numbers(o), numbers(u), +w, numbers(h), +d]),
      reach = frames.map(() => new Float64Array(48));
    assert.equal(frames.length, STACKS.list.length);
    for (let i = 0; i < ids.length; i += 3) {
      const cut = [];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [ids[i + k], ids[i + ((k + 1) % 3)]],
          [ya, yb] = [p.getY(a) - SEA.level, p.getY(b) - SEA.level];
        if (ya < 0 === yb < 0) continue;
        const t = ya / (ya - yb);
        cut.push([
          p.getX(a) + (p.getX(b) - p.getX(a)) * t,
          p.getZ(a) + (p.getZ(b) - p.getZ(a)) * t,
        ]);
      }
      if (cut.length !== 2) continue;
      for (let j = 0; j <= 8; j++) {
        const [x, z] = [0, 1].map((n) => cut[0][n] + ((cut[1][n] - cut[0][n]) * j) / 8),
          // The stack it belongs to is the one it lies nearest in.
          [k, a, b] = frames
            .map(([o, u, w, h, d], n) => [
              n,
              ((x - o[0]) * u[0] + (z - o[1]) * u[1]) / w,
              ((x - o[0]) * h[0] + (z - o[1]) * h[1]) / d,
            ])
            .reduce((m, v) => (Math.hypot(v[1], v[2]) < Math.hypot(m[1], m[2]) ? v : m)),
          r = Math.hypot(a, b),
          turn = Math.floor(((Math.atan2(b, a) / (2 * Math.PI) + 1) % 1) * 48);
        if (r < 1.45) reach[k][turn] = Math.max(reach[k][turn], r);
      }
    }
    reach.forEach((far, k) => {
      const off = [...far]
        .map((r, i) =>
          r ? Math.abs(r - stackOutline(k, ((i + 0.5) / 24) * Math.PI)) * STACKS.list[k][3] : null,
        )
        .filter((v) => v !== null)
        .sort((a, b) => a - b);
      // Where the stone is open under the water no edge is found; most of each foot has one.
      assert.ok(off.length >= 18, `stack ${k}: ${off.length} of 48 ways meet the stone`);
      assert.ok(off[off.length >> 1] < 0.6, `stack ${k}: ${off[off.length >> 1]} feet off`);
    });
    stone.dispose();
  });

test("the shelf is the coast's own stone and never owns the ground", () => {
  const ground = new MeshStandardMaterial({ color: 0x5c5048 });
  let groundFreed = 0,
    ownFreed = 0;
  ground.addEventListener("dispose", () => groundFreed++);
  configureGroundShading(ground, true, { contacts: createSlateContacts() });
  const cliff = createCliff({
    lib,
    clock: dripClock({ value: 0 }),
    rendering: rendering(),
    groundMaterial: ground,
    drop: riverFalls(RIVER_LINE),
  });
  assert.equal(cliff.mesh.material, cliff.material);
  assert.notEqual(cliff.material, ground);
  assert.ok(cliff.material.uniforms.cliffRiver.value.w > 0, "the rock paints the river's last run");
  for (const resource of [cliff.mesh.geometry, cliff.material])
    resource.addEventListener("dispose", () => ownFreed++);
  cliff.dispose();
  assert.equal(ownFreed, 2);
  assert.equal(groundFreed, 0, "the ground material remains owned by the ground");
  ground.dispose();
});

test("the river pours off the cliffs where it meets the fault, into white water at their foot", () => {
  const drop = riverFalls(RIVER_LINE);
  assert.ok(drop, "the river reaches the fault");
  const [x, z, half] = drop.lip;
  assert.ok(Math.abs(coastDistance(x, z)) < 0.05, "its lip is on the fault");
  assert.ok(Math.abs(drop.along - faultAlong(x, z)) < 1e-9);
  // It runs out to sea, its width the river's there.
  assert.ok(
    drop.heading[0] * Math.cos(Math.PI / 3) + drop.heading[1] * Math.sin(Math.PI / 3) > 0.8,
  );
  assert.ok(half > 2 && half < 6);
  const height = () => 1.25,
    { plunge, sheet, start } = fallsFrame(drop, height);
  // At most a hand over the land.
  for (const w of [-1, -0.5, 0, 0.5, 1])
    assert.ok(start(w)[1] <= 1.25 + 0.14 + FALLS.lift + 1e-6, "it starts on the shelf");
  assert.ok(coastDistance(plunge[0], plunge[1]) < 0, "it lands out at sea");
  assert.ok(Math.hypot(plunge[0] - x, plunge[1] - z) < 8, "at the cliffs' foot");
  assert.equal(plunge[2], half * FALLS.plunge);
  // The falls, and the cliffs' slot and shelf water for them.
  const clock = dripClock({ value: 0 }),
    falls = createFalls({ lib, clock, rendering: rendering(), drop, height }),
    cliff = createCliff({ lib, clock, rendering: rendering(), height, drop });
  assert.deepEqual(falls.plunge, plunge);
  // Its middle's brink and heading, which the sea's mirror hangs it from.
  assert.deepEqual(falls.sheet, sheet);
  assert.ok(Math.abs(coastDistance(falls.sheet[0], falls.sheet[1])) < 0.2, "on the fault");
  assert.deepEqual(falls.sheet.slice(2), [...drop.heading]);
  const mirror = createSea({ lib, clock, rendering: rendering(), plunge, sheet: falls.sheet });
  assert.deepEqual(Object.values(mirror.material.uniforms.seaSheet.value), falls.sheet);
  mirror.dispose();
  const { position } = falls.curtain.geometry.attributes;
  let low = Infinity;
  for (let i = 0; i < position.count; i++) low = Math.min(low, position.getY(i));
  assert.ok(low <= SEA.level + 0.9, "the sheet reaches the pool");
  assert.equal(cliff.material.uniforms.cliffRiver.value.w, half);
  assert.ok(falls.material.fragmentShader.includes(`gl_FragColor=vec4(c,${DEPTH_LAYER.ground});`));
  falls.dispose();
  cliff.dispose();
});

test("the moon's shadow on the coast: the rock casts it, and the cliffs, the stacks, the falls and the sea read the key's own map", () => {
  const view = rendering(),
    sun = new Group(),
    texture = new Texture();
  Object.assign(sun, {
    color: new Color(0xffffff),
    intensity: 2,
    target: new Group(),
    castShadow: true,
    shadow: {
      map: { texture },
      matrix: new Matrix4().makeTranslation(1, 2, 3),
      mapSize: new Vector2(2048, 2048),
    },
  });
  sun.position.set(0, 10, 0);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  view.lights = { sun };
  view.renderer = { shadowMap: { enabled: true } };
  const clock = dripClock({ value: 0 }),
    drop = riverFalls(RIVER_LINE),
    height = () => 1.25,
    sea = createSea({ lib, clock, rendering: view }),
    cliff = createCliff({ lib, clock, rendering: view, height, drop }),
    falls = createFalls({ lib, clock, rendering: view, drop, height });
  // The cliffs and the stacks cast (three's depth pass, back faces); the shelf, the
  // ground's material, receives as the plain does; the water and the falls cast none.
  assert.equal(cliff.mesh.castShadow, true);
  assert.equal(cliff.mesh.receiveShadow, true);
  assert.equal(sea.mesh.castShadow, false);
  assert.equal(falls.mesh.castShadow, false);
  // The stone's own light and shadow are baked (coast-rock.js): only the water reads the map.
  assert.ok(!cliff.material.fragmentShader.includes("seaSun=seaShadow("));
  // Off the coast's own shots the low mist on its land is the horizon's light, never the mist's own blue.
  assert.match(
    cliff.material.fragmentShader,
    /uMist\.rgb,coastStudy\),uMist\.w\*mix\(\.75,1\.,coastStudy\)/,
  );
  // Seen along the plain, from the tree's shots, its thinning edge is whole or gone: half there it drew black dashes.
  assert.match(cliff.material.fragmentShader, /E\.y<\.18\)cover=step\(\.5,cover\);/);
  // The broken coast keeps its broad white water in the bay (the owner's picture): Over the fault alone thins it.
  const [broad, thin] = SEA.surf.strewn.slice(2);
  assert.ok(broad >= 0.84 && thin < broad);
  assert.ok(
    flat(sea.material.fragmentShader).includes(
      flat(`strewn=smoothstep(0.,.6,1.-near)*(coastClouds>.5?${thin}*`),
    ),
  );
  for (const { mesh, material } of [sea, falls]) {
    const u = material.uniforms,
      fragment = material.fragmentShader;
    // Lent per draw: the map, its matrix and its size; off with the renderer's shadows.
    mesh.onBeforeRender();
    assert.equal(u.seaShadowMap.value, texture);
    assert.deepEqual(u.seaShadowMatrix.value.elements, sun.shadow.matrix.elements);
    assert.deepEqual({ ...u.seaShadowSet.value }, { x: 1, y: 2048 });
    view.renderer.shadowMap.enabled = false;
    mesh.onBeforeRender();
    assert.equal(u.seaShadowMap.value, null);
    assert.equal(u.seaShadowSet.value.x, 0);
    view.renderer.shadowMap.enabled = true;
    // The moon's diffuse and its sheen take it; it fades in from the map's edge.
    assert.ok(fragment.includes("seaKeyColor*max(dot(n,seaKey),0.)*seaSun"));
    assert.ok(fragment.includes("return seaKeyColor*seaSun*(a2/"));
    assert.ok(fragment.includes(`smoothstep(0.,${COAST_SHADOW.edge},min(e.x,e.y))`));
  }
  // The run and the sheet take it at the pixel, the splash at its card's middle, the sand soft and broken.
  for (const { material } of [falls.mesh, falls.curtain])
    assert.match(material.fragmentShader, /seaSun=seaShadow\(vW,[nN]\);/);
  assert.ok(falls.splash.material.vertexShader.includes("vSun=seaShadow(vW+vec3(0.,.4,0.)"));
  assert.ok(falls.splash.material.fragmentShader.includes("seaSun=vSun;"));
  // The sand's soft edge is the mean of three looks at the map, each at its full grain.
  assert.match(
    sea.beach.material.fragmentShader,
    /seaSun=\((?:seaShadow\(sw\+vec3\([^)]+\),n\)\+?){3}\)\/3\.;/,
  );
  for (const mesh of [falls.curtain, falls.splash, sea.beach]) assert.equal(mesh.castShadow, false);
  sea.dispose();
  cliff.dispose();
  falls.dispose();
});

test("the sea mirrors the cliffs' lit, wet face, the stacks and the falls where its reflected ray meets them", () => {
  const sea = createSea({
      lib,
      clock: dripClock({ value: 0 }),
      rendering: rendering(),
      plunge: [80, 82, 8],
      sheet: [78, 80, 0.5, 0.86],
    }),
    fragment = sea.material.fragmentShader;
  // The face: where the ray first meets it, wet and darker at its foot.
  assert.ok(fragment.includes("face=max(face,f);if(th>1e3&&f>.5)th=tt;"));
  // The stacks, each where the ray enters its leaning section, the one it meets most shaded.
  assert.ok(fragment.includes(stacksMirrorGlsl()));
  assert.equal(fragment.split("if(sc>bs)").length - 1, STACKS.list.length);
  // The falls, between their brink and the plunge.
  assert.ok(fragment.includes("vec2 fo=mix(seaSheet.xy,seaFalls.xy,.5);"));
  // All of it lit as it faces (its own moonlight, not the water's shadow) and its wet sheen, in one light.
  assert.ok(
    fragment.includes(
      "rockHides=hw;float ss=seaSun;\nif(hw>0.){seaSun=1.;sky=mix(sky,ha*seaLight(hn,babelFlash.x*(1.-b))+seaGGX(hn,-Rt,mix(.6,.18,hwet),.04)*mix(.2,1.,hwet),hw);}",
    ),
  );
  // A stack mirrored on the sun's side shades the water, its glitter and its foam.
  assert.match(fragment, /seaSun=min\(ss,1\.-\(1\.-\.26\*seaKey\.y\)\*bs\*smoothstep\(\.94,\.985,/);
  assert.equal(
    fragment.split("seaLight(").length - 1,
    4,
    "no more lights than its body, its foam, the rock it mirrors and the call's own",
  );
  sea.dispose();
});

test("the slate's shore edit gives its fragments the fault's distance, and nothing more", () => {
  const edits = slateShoreEdits();
  assert.deepEqual(edits, [["fragmentShader", "|#define STANDARD", `${coastGlsl()}\n`]]);
  assert.ok(edits[0][2].startsWith("float seaCoast(vec2 p){"));
});

test("the sea, the cliffs and the falls land with the film terrain, sink the ranges past the fault, and go with it", async () => {
  const scene = new Scene(),
    root = new Group(),
    ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  scene.add(root);
  root.add(ground);
  const film = createFilmScene({
    ground,
    groundHeight: () => 0,
    loadTerrain: () => import("../src/scene/terrain-build.js"),
    skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
    rendering: { setFilmTreatment() {}, homeScene: scene, lights: {} },
    atmosphere: { setFilmTreatment() {} },
    invalidate() {},
  });
  film.setActive(true);
  const height = await film.ready;
  assert.equal(
    height.shore(80, 80),
    coastDistance(80, 80) - SHORE.shelf,
    "until its stone stands, the walk stops short of the coast's shelf",
  );
  const names = root.children.map((child) => child.name);
  for (const name of ["estate-sea", "estate-cliff", "estate-falls"])
    assert.ok(names.includes(name), `${name} in ${names}`);
  // The fault's shots stay out of the tree's list while the coast's stone is missing (no
  // network here): a coast without its rock is never shown.
  const treeShots = () => DIRECTED_SHOTS.tree.map((shot) => shot.name),
    coastNames = COAST_SHOTS.map((shot) => shot.name),
    landNames = treeShots().filter((name) => !coastNames.includes(name));
  assert.deepEqual(treeShots(), landNames);
  assert.equal(OPEN_SEA.value, 1, "the far plain gives way to the sea");
  const meshes = root.children.filter((child) => child.name.startsWith("estate-"));
  film.setActive(false);
  assert.equal(ground.geometry.type, "BoxGeometry", "restore the borrowed surface");
  assert.ok(
    meshes.every((mesh) => !mesh.parent),
    "withdraw the entire shore",
  );
  assert.equal(OPEN_SEA.value, 0);
  assert.equal(height(100, 40), 0, "the live sampler follows the borrowed ground");
  assert.equal(height.shore(80, 80), Infinity, "the inactive coast cannot constrain the walk");
  film.setActive(true);
  assert.deepEqual(treeShots(), landNames);
  assert.ok(
    meshes.every((mesh) => mesh.parent === root),
    "reuse the shore on reactivation",
  );
  assert.equal(OPEN_SEA.value, 1);
  film.dispose();
  for (const name of ["estate-sea", "estate-cliff", "estate-falls"])
    assert.ok(!root.children.some((child) => child.name === name), `${name} stays`);
  assert.equal(OPEN_SEA.value, 0, "the plain runs all the way round again");
  assert.deepEqual(treeShots(), landNames);
  ground.material.dispose();
});

test("the fault's shots look over the broken coast from the land, inside the sky's shell, their shadow over the coast", () => {
  assert.equal(new Set(COAST_SHOTS.map((shot) => shot.name)).size, COAST_SHOTS.length);
  // The film's shadow camera (rendering.js focusFilmShadow(): 48 either side, looking
  // down the moon key), fully in once COAST_SHADOW.edge in from its edge.
  const key = new Vector3(...MOON_LIGHTS.key).normalize(),
    across = new Vector3(0, 1, 0).cross(key).normalize(),
    up = key.clone().cross(across),
    covered = (shot, x, y, z) => {
      const d = new Vector3(x - shot.shadow[0], y - 1.25, z - shot.shadow[1]);
      return (
        Math.max(Math.abs(d.dot(across)), Math.abs(d.dot(up))) < 48 * (1 - 2 * COAST_SHADOW.edge)
      );
    };
  const estate = new Group();
  estate.position.y = -6.8;
  estate.updateMatrixWorld(true);
  for (const base of COAST_SHOTS) {
    assert.ok(Object.isFrozen(base) && TOUR_ORDER.includes(base.after), base.name);
    assert.ok(base.landscape.move === null, "landscape phones hold it still");
    for (const shot of [
      base,
      { ...base, ...base.landscape },
      ...(base.portrait ? [{ ...base, ...base.portrait }] : []),
    ]) {
      const view = coastShot(shot, estate),
        measured = view.measure(null, view),
        fitted = view.fit(measured, view, null);
      assert.deepEqual(measured.target.toArray(), [shot.aim[0], shot.aim[1] - 6.8, shot.aim[2]]);
      assert.equal(measured.cameraY, shot.rise - 6.8);
      assert.equal(fitted.distance, shot.reach);
      // Its camera, through its whole move: on the land, back from the cliffs' lip, high
      // over the plain, and inside the sky's shell (radius 130 about the watch).
      for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
        const pose = shotPose(shot, phase),
          yaw = (shot.azimuth * Math.PI) / 180,
          reach = shot.reach * pose.scale,
          side = pose.truck * reach,
          x = shot.aim[0] + Math.cos(yaw) * reach - Math.sin(yaw) * side,
          z = shot.aim[2] + Math.sin(yaw) * reach + Math.cos(yaw) * side,
          label = `${shot.name} at ${phase}`;
        assert.ok(coastDistance(x, z) > 3, `${label} stands on the land`);
        assert.ok(Math.hypot(x, z) < 122, `${label} inside the sky's shell`);
        assert.ok(shot.rise + pose.crane * measured.height > 1.25 + 4, `${label} over the plain`);
        // The film's shadow covers the land at its feet.
        assert.ok(covered(shot, x, 1.25, z), label);
      }
      // ... and the rock it looks at: every stack within 25 degrees of its aim and 100 units
      // of its camera (farther, it stands small in the mist), foot and crown.
      const yaw = (shot.azimuth * Math.PI) / 180,
        eye = [shot.aim[0] + Math.cos(yaw) * shot.reach, shot.aim[2] + Math.sin(yaw) * shot.reach],
        aim = Math.atan2(shot.aim[2] - eye[1], shot.aim[0] - eye[0]);
      STACKS.list.forEach(([, , height], k) => {
        const [x, z] = stackWaterlineProfile(STACKS, k).center,
          turn = Math.atan2(z - eye[1], x - eye[0]) - aim;
        if (
          Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > (25 * Math.PI) / 180 ||
          Math.hypot(x - eye[0], z - eye[1]) > 100
        )
          return;
        for (const y of [SEA.level, SEA.level + height])
          assert.ok(covered(shot, x, y, z), `${shot.name}'s shadow covers stack ${k}`);
      });
      assert.deepEqual(fitted.shadow.toArray(), [shot.shadow[0], 1.25 - 6.8, shot.shadow[1]]);
    }
  }
});

test("the far plain gives way to the sea over the fault's own bearing, off until the sea lands", () => {
  assert.equal(OPEN_SEA.value, 0);
  // The arc the ranges leave open (hill-silhouette.js RANGES) looks out along the fault's bearing.
  const [from, to] = RANGES.azimuth;
  assert.ok(Math.abs((from + to) / 2 - 180 - COAST.bearing) < 2);
  // The sea's module is the terrain chunk's own (terrain-build.js imports it), and imports
  // only its optional texture and stone owners: nothing first-party enters from the
  // entry, and what it shares with that entry is restated or lent.
  const imports = (path) =>
    [...flat(source(path)).matchAll(/import [^;]*? from "([^"]+)";/g)].map((match) => match[1]);
  assert.ok(imports("src/scene/terrain-build.js").includes("./ocean.js"));
  assert.deepEqual(imports("src/scene/ocean.js"), [
    "three",
    "./coast-detail.js",
    "./coast-beach.js",
    "./coast-rock.js",
    "./coast-splash.js",
    "./coast-river.js",
    "./coast-water.js",
    "./falls-flow.js",
    "./sea-waves.js",
    "./steps.js",
  ]);
  for (const water of ["coast-beach", "coast-splash", "falls-flow", "sea-waves"])
    assert.deepEqual(
      imports(`src/scene/${water}.js`),
      ["three"],
      "its water draws on nothing else",
    );
  assert.deepEqual(imports("src/scene/coast-rock.js"), [
    "three",
    "./coast-detail.js",
    "./coast-stand-in.js",
    "./steps.js",
  ]);
  assert.deepEqual(imports("src/scene/film-switch.js"), []);
  assert.deepEqual(imports("src/scene/film-rock.js"), ["three", "./film-pack.js"]);
  assert.deepEqual(imports("src/scene/film-pack.js"), ["three"]);
  assert.deepEqual(imports("src/scene/film-water.js"), [
    "three",
    "./film-bake.js",
    "./film-fault.js",
    "./film-river.js",
    "./film-plain.js",
    "./film-beach.js",
    "./film-froth.js",
    "./film-splash.js",
    "./film-drops.js",
    "./film-falls.js",
  ]);
  assert.deepEqual(imports("src/scene/film-bake.js"), ["three"]);
  assert.deepEqual(imports("src/scene/film-drops.js"), ["three", "./film-plain.js"]);
  assert.deepEqual(imports("src/scene/film-splash.js"), [
    "three",
    "./film-drops.js",
    "./film-plain.js",
    "./film-splash-sheet.js",
  ]);
  assert.deepEqual(imports("src/scene/film-splash-sheet.js"), []);
  assert.deepEqual(imports("src/scene/film-froth.js"), ["./film-plain.js"]);
  assert.deepEqual(imports("src/scene/film-river.js"), []);
  assert.deepEqual(imports("src/scene/film-beach.js"), ["three", "./film-plain.js"]);
  assert.deepEqual(imports("src/scene/film-falls.js"), [
    "three",
    "./film-falls-form.js",
    "./film-plain.js",
  ]);
  assert.deepEqual(imports("src/scene/film-falls-form.js"), []);
  assert.deepEqual(imports("src/scene/film-plain.js"), [
    "three",
    "./film-fault.js",
    "./film-river.js",
  ]);
  assert.deepEqual(imports("src/scene/film-fault.js"), ["./film-river.js"]);
  assert.deepEqual(imports("src/scene/coast-detail.js"), ["three", "./steps.js"]);
  assert.deepEqual(imports("src/scene/steps.js"), []);
});

test("the sea, the cliffs and the falls link with the slate's root shading and land only with it, unseen", async () => {
  const queue = [],
    previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (task) => queue.push(task);
  const step = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      for (const task of queue.splice(0)) task(performance.now());
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  try {
    const terrain = createEarthGeometry(() => 0),
      material = new MeshStandardMaterial();
    configureGroundShading(material, true, { detail: { isTexture: true } });
    const root = new Group(),
      ground = new Mesh(terrain, material);
    root.add(ground);
    // A renderer that links in parallel, its programs ready at once; it records each batch.
    const batches = [],
      cache = new WeakMap(),
      renderer = {
        domElement: { parentNode: { classList: { contains: (name) => name === "is-ready" } } },
        extensions: { has: (name) => name === "KHR_parallel_shader_compile" },
        getContext: () => ({ isContextLost: () => false }),
        properties: {
          get(m) {
            if (!cache.has(m)) cache.set(m, {});
            return cache.get(m);
          },
        },
        shadowMap: { enabled: false },
        getRenderTarget: () => null,
        setRenderTarget() {},
        compile(objects) {
          const materials = new Set(),
            names = [];
          objects.traverse((object) => {
            if (!object.material) return;
            names.push(object.name);
            materials.add(object.material);
            renderer.properties.get(object.material).currentProgram = { isReady: () => true };
          });
          batches.push(names);
          return materials;
        },
      };
    const rendering = {
        renderer,
        compilePrograms,
        homeScene: new Scene(),
        lights: {},
        camera: { isCamera: true },
        composer: { readBuffer: { isRenderTarget: true } },
      },
      tour = { running: true, transition: { cut: false } };
    const landed = () =>
      ["estate-sea", "estate-cliff", "estate-falls"].filter((name) =>
        root.children.some((child) => child.name === name),
      );
    settleRoots(
      terrain,
      ground,
      rendering,
      () => 0,
      () => {},
      tour,
      lib,
    );
    // The slate's stand-in at once; then the sea, the cliffs (with their stacks) and all the falls
    // are made of, two at a time in idle moments: a dozen programs handed over in one task held a
    // slow processor's frame.
    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, 1);
    tour.transition.cut = true;
    await step(1);
    assert.deepEqual(landed(), [], "not on a cut before the whole of it has linked");
    tour.transition.cut = false;
    for (let i = 0; i < 100 && !batches.flat().includes("estate-river"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      await step();
    }
    await step(6);
    for (const batch of batches.slice(1)) assert.ok(batch.length <= 2, `${batch} in one task`);
    for (const name of [
      "estate-sea",
      "estate-cliff",
      "estate-falls",
      "estate-falls-sheet",
      "estate-falls-splash",
    ])
      assert.equal(batches.flat().filter((other) => other === name).length, 1, name);
    assert.deepEqual(landed(), [], "linked, but nothing lands mid-shot");
    assert.equal(OPEN_SEA.value, 0, "the ranges stand");
    assert.equal(material.userData.slateRoot, undefined);
    tour.transition.cut = true;
    await step(2);
    assert.deepEqual(
      landed(),
      ["estate-sea", "estate-cliff", "estate-falls"],
      "on the cut, with the slate",
    );
    assert.equal(typeof material.userData.slateRoot, "function");
    assert.equal(OPEN_SEA.value, 1);
    terrain.dispose();
    assert.deepEqual(landed(), []);
    assert.equal(OPEN_SEA.value, 0);
    material.dispose();
  } finally {
    if (previous) globalThis.requestAnimationFrame = previous;
    else delete globalThis.requestAnimationFrame;
  }
});

test("the film's water is handed the page's falls with the coast, so the two never run together", async () => {
  const starts = [],
    scene = new Scene(),
    root = new Group(),
    terrain = createEarthGeometry(() => 0),
    ground = new Mesh(terrain, new MeshStandardMaterial());
  scene.add(root);
  root.add(ground);
  settleRoots(
    terrain,
    ground,
    rendering(),
    () => 0,
    () => {},
    null,
    {
      ...lib,
      filmSwitch: {
        filmPart: (part) => part === "water",
        filmFits: () => true,
        filmTurn: () => new Promise(() => {}),
        afterOpening(start) {
          starts.push(start);
          return () => {};
        },
        openingOver: () => true,
      },
    },
  ).setActive(true);
  const at = (name) => root.getObjectByName(name),
    // What the film's water shows and hides, it reads as each frame asks.
    held = (object, key = "visible") =>
      typeof Object.getOwnPropertyDescriptor(object, key)?.get === "function",
    parts = () => [
      at("estate-sea"),
      at("estate-falls").material,
      at("estate-falls-sheet"),
      at("estate-falls-splash"),
      at("estate-river"),
    ];
  assert.deepEqual(
    parts().map((part) => held(part)),
    [false, false, false, false, false],
  );
  assert.equal(starts.length, 1);
  starts[0]();
  for (let i = 0; i < 200 && !held(at("estate-sea")); i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    parts().map((part) => held(part)),
    [true, true, true, true, true],
  );
  const { lipStones } = at("estate-river-banks").material.uniforms;
  assert.ok(held(lipStones, "value"), "the lip's blocks too");
  assert.equal(lipStones.value, 1, "which stand until it lands");
  terrain.dispose();
  ground.material.dispose();
});

// (Its geometries are compared by ===: a failed equal() would print a whole terrain, gigabytes of it.)
// The real film/terrain owners, with only frame delivery and driver completion
// controlled. The camera can reveal the borrowed ground while this tuple waits.
function coastalFilmRig({ revealed = true, holdBuild = false, render = null } = {}) {
  const frames = [],
    idles = [],
    previous = globalThis.requestAnimationFrame,
    previousIdle = globalThis.requestIdleCallback,
    terrain = createEarthGeometry(() => 0),
    original = new BoxGeometry(),
    material = new MeshStandardMaterial(),
    ground = new Mesh(original, material),
    root = new Group(),
    scene = new Scene(),
    batches = [],
    tour = { running: true, transition: { cut: false } },
    host = { revealed };
  globalThis.requestAnimationFrame = (task) => frames.push(task);
  globalThis.requestIdleCallback = (task) => idles.push(task);
  root.add(ground);
  scene.add(root);
  let finishBuild, sampler;
  const build = holdBuild ? new Promise((resolve) => (finishBuild = resolve)) : terrain;
  const renderer = {
    domElement: { parentNode: { classList: { contains: () => host.revealed } } },
    extensions: { has: () => true },
    compile: () => new Set(),
    properties: {},
    getContext: () => ({ isContextLost: () => false }),
    getRenderTarget: () => null,
    setRenderTarget() {},
    shadowMap: { enabled: false },
    ...(render ? { render, info: {} } : {}),
  };
  const film = createFilmScene({
    ground,
    groundHeight: () => 0,
    rendering: {
      renderer,
      homeScene: scene,
      lights: {},
      camera: new PerspectiveCamera(),
      composer: render ? { readBuffer: new WebGLRenderTarget(8, 8) } : undefined,
      setFilmTreatment() {},
      compilePrograms(_renderer, objects, _camera, _scene, valid) {
        const meshes = [];
        objects.traverse((mesh) => mesh.isMesh && meshes.push(mesh));
        return new Promise((finish) => batches.push({ meshes, valid, finish }));
      },
    },
    atmosphere: { setFilmTreatment() {} },
    skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
    onGroundChange: (active) =>
      configureGroundShading(material, active, { detail: { isTexture: true } }),
    tour,
    loadTerrain: async () => ({
      createEarthGeometry: () => build,
      settleRoots(...args) {
        sampler = settleRoots(...args);
        return sampler;
      },
    }),
  });
  return {
    film,
    terrain,
    original,
    ground,
    root,
    batches,
    host,
    tour,
    get sampler() {
      return sampler;
    },
    finishBuild: () => finishBuild?.(terrain),
    shore: () => root.children.filter((child) => child.name.startsWith("estate-")),
    async step(count = 1) {
      for (let i = 0; i < count; i++) {
        for (const task of frames.splice(0)) task(performance.now());
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
    // The idle moments that hand the driver the shore's programs, pair by pair.
    async handOver() {
      while (idles.length) {
        for (const task of idles.splice(0)) task();
        await this.step();
      }
    },
    idles,
    async link() {
      await this.handOver();
      batches.forEach((batch) => batch.finish(true));
      await this.step(2);
    },
    async dispose() {
      film.dispose();
      batches.forEach((batch) => batch.finish(false));
      await this.step(2);
      original.dispose();
      material.dispose();
      if (previous) globalThis.requestAnimationFrame = previous;
      else delete globalThis.requestAnimationFrame;
      if (previousIdle) globalThis.requestIdleCallback = previousIdle;
      else delete globalThis.requestIdleCallback;
    },
  };
}

test("the reveal keeps borrowed terrain until coastal geometry, shore, sink and height can land together", async () => {
  const r = coastalFilmRig({ revealed: false });
  let ready;
  try {
    r.film.setActive(true);
    r.film.ready.then((height) => (ready = height));
    await r.step(2);
    assert.equal(r.batches.length, 0);
    assert.ok(r.ground.geometry === r.original);
    assert.equal(r.sampler(100, 40), 0, "no future height while the borrowed ground draws");
    assert.equal(r.sampler.shore(80, 80), Infinity);
    assert.equal(ready, r.sampler, "prepared readiness lets optional downloads start");
    // The title-card reveal is independent of this optional work.
    r.host.revealed = true;
    await r.step(2);
    assert.equal(r.batches.length, 1);
    assert.ok(r.ground.geometry === r.original, "a pending driver cannot expose the cut seabed");
    assert.deepEqual(r.shore(), []);
    assert.equal(OPEN_SEA.value, 0);
    await r.link();
    assert.ok(r.ground.geometry === r.original, "linked work still waits for its cut");
    assert.equal(ready, r.sampler, "published height still follows the borrowed ground");
    r.tour.transition.cut = true;
    await r.step(2);
    assert.equal(await r.film.ready, r.sampler);
    assert.ok(r.ground.geometry === r.terrain);
    assert.equal(r.shore().length, 3);
    assert.equal(OPEN_SEA.value, 1);
    assert.ok(Math.abs(r.sampler(100, 40) - filmHeight(() => 0, true)(100, 40)) < 1e-10);
    assert.equal(r.sampler.shore(80, 80), coastDistance(80, 80) - SHORE.shelf);
  } finally {
    await r.dispose();
  }
});

test("film deactivation during a coastal build or link prevents late landing and reactivation reuses the tuple", async () => {
  for (const phase of ["building", "linking", "linked"]) {
    const r = coastalFilmRig({ holdBuild: phase === "building" });
    try {
      r.film.setActive(true);
      await r.step(2);
      if (phase === "linked") {
        await r.link();
      }
      r.film.setActive(false);
      r.finishBuild();
      r.batches.forEach((batch) => batch.finish(true));
      r.tour.transition.cut = true;
      await r.step(3);
      assert.ok(r.ground.geometry === r.original, phase);
      assert.equal(r.shore().length, 0);
      assert.equal(OPEN_SEA.value, 0);
      assert.equal(r.sampler(100, 40), 0);
      assert.equal(r.sampler.shore(80, 80), Infinity);
      assert.ok(
        r.batches.every((batch) => !batch.valid()),
        "old generations retire",
      );
      r.tour.transition.cut = false;
      const count = r.batches.length;
      r.film.setActive(true);
      await r.step(2);
      assert.equal(r.batches.length, count + 1);
      await r.link();
      assert.ok(r.ground.geometry === r.original, "reactivation also waits for a cut");
      r.tour.transition.cut = true;
      await r.step(2);
      assert.equal(await r.film.ready, r.sampler);
      assert.ok(r.ground.geometry === r.terrain);
      const meshes = r.shore();
      assert.equal(meshes.length, 3);
      r.film.setActive(false);
      assert.ok(r.ground.geometry === r.original);
      assert.ok(meshes.every((mesh) => !mesh.parent));
      assert.equal(OPEN_SEA.value, 0);
      assert.equal(r.sampler(100, 40), 0, "the cached sampler follows withdrawal too");
    } finally {
      await r.dispose();
    }
  }
});

test("rock GLBs start beside coastal linking but their layout waits for the coastal commit", async () => {
  const r = coastalFilmRig(),
    requests = [];
  let rocks;
  try {
    r.film.setActive(true);
    await r.step(2);
    const height = await r.film.ready;
    assert.equal(height, r.sampler);
    assert.equal(height(100, 40), 0);
    rocks = createRockScatter({
      tier: "high",
      parent: r.root,
      terrain: () => r.film.ready,
      load: async () => ({ createRocks }),
      loadAsset: () => new Promise((resolve) => requests.push(resolve)),
      compile: () => true,
    });
    rocks.setFilmActive(true);
    rocks.setTreeStatus("ready");
    rocks.setRevealed();
    await r.step(2);
    assert.equal(requests.length, 2, "both GLBs start before the pending coastal programs finish");
    for (const resolve of requests) {
      const scene = new Group();
      scene.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
      resolve({ scene });
    }
    await r.step(2);
    const root = r.root.getObjectByName("film-rocks");
    const placed = () =>
      root.children.some(({ instanceMatrix: { array } }) => array[12] !== 0 || array[14] !== 0);
    assert.equal(placed(), false, "loaded assets cannot place rocks against future ground");
    assert.equal(rocks.take({ cut: true, running: true }), false);
    await r.link();
    assert.equal(placed(), false, "linked coast still waits for a cut");
    r.tour.transition.cut = true;
    await r.step(2);
    assert.equal(await height.ready, true);
    assert.ok(r.ground.geometry === r.terrain);
    assert.equal(root.children.length, 2);
    assert.equal(placed(), true);
    assert.equal(root.visible, false, "rock programs and placement retain their own cut gate");
    rocks.take({ cut: false, running: true, nowMs: 0 });
    rocks.take({ cut: false, running: true, nowMs: 1000 });
    await r.step();
    assert.equal(rocks.take({ cut: true, running: true, nowMs: 1016 }), true);
    assert.equal(root.visible, true);
  } finally {
    rocks?.dispose();
    await r.dispose();
  }
});

test("loaded rocks waiting for a coastal cut release on terrain failure or scatter disposal", async () => {
  for (const owner of ["terrain", "rocks"]) {
    const r = coastalFilmRig(),
      owned = [],
      statuses = [];
    let rocks;
    try {
      r.film.setActive(true);
      await r.step(2);
      const height = await r.film.ready;
      rocks = createRockScatter({
        tier: "high",
        parent: r.root,
        terrain: () => r.film.ready,
        load: async () => ({ createRocks }),
        loadAsset: async () => {
          const geometry = new BoxGeometry(),
            material = new MeshStandardMaterial(),
            scene = new Group();
          for (const resource of [geometry, material]) {
            const record = { freed: 0 };
            owned.push(record);
            resource.addEventListener("dispose", () => record.freed++);
          }
          scene.add(new Mesh(geometry, material));
          return { scene };
        },
        onStatus: ({ status }) => statuses.push(status),
      });
      rocks.setFilmActive(true);
      rocks.setTreeStatus("ready");
      rocks.setRevealed();
      await r.step(3);
      assert.equal(owned.length, 4);
      assert.ok(
        owned.every(({ freed }) => freed === 0),
        "the pending build owns its loaded assets",
      );
      const root = r.root.getObjectByName("film-rocks");
      assert.ok(root.children.every(({ count }) => count === 0));
      if (owner === "terrain") {
        r.film.dispose();
        assert.equal(await height.ready, false);
        await r.step(2);
        assert.deepEqual(statuses, ["loading", "fallback"]);
      } else {
        rocks.dispose();
        assert.ok(
          owned.every(({ freed }) => freed === 1),
          "no coastal commit is needed to release",
        );
        await r.link();
        r.tour.transition.cut = true;
        await r.step(3);
        assert.equal(await height.ready, true);
        assert.deepEqual(statuses, ["loading"], "late readiness cannot publish after disposal");
      }
      assert.ok(
        owned.every(({ freed }) => freed === 1),
        "each borrowed asset is freed once",
      );
      assert.equal(root.children.length, 0);
      assert.equal(rocks.take({ cut: true, running: true }), false);
    } finally {
      rocks?.dispose();
      await r.dispose();
    }
  }
});

test("rocks loading across film withdrawal retain the committed film height while walking follows visible ground", async () => {
  const r = coastalFilmRig(),
    requests = [];
  let rocks;
  try {
    r.film.setActive(true);
    await r.step(2);
    await r.link();
    r.tour.transition.cut = true;
    await r.step(2);
    const height = await r.film.ready,
      expected = createRockLayout(ROCK_LIB, { groundHeight: height });
    rocks = createRockScatter({
      tier: "high",
      parent: r.root,
      groundHeight: () => 0,
      terrain: () => r.film.ready,
      load: async () => ({ createRocks }),
      loadAsset: () => new Promise((resolve) => requests.push(resolve)),
      compile: () => true,
    });
    rocks.setFilmActive(true);
    rocks.setTreeStatus("ready");
    rocks.setRevealed();
    await r.step(2);
    assert.equal(requests.length, 2, "both real rock asset loads are pending");
    r.film.setActive(false);
    rocks.setFilmActive(false);
    assert.equal(height(100, 40), 0, "walking follows the borrowed ground");
    assert.equal(height.shore(80, 80), Infinity);
    const withdrawn = createRockLayout(ROCK_LIB, { groundHeight: height });
    assert.ok(
      expected.some((rock, i) => rock.y !== withdrawn[i].y),
      "the fixture would seat rocks differently through the visible-surface sampler",
    );
    for (const resolve of requests) {
      const scene = new Group();
      scene.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
      resolve({ scene });
    }
    await r.step(2);
    const root = r.root.getObjectByName("film-rocks");
    assert.equal(root.children.length, 2);
    for (const mesh of root.children) {
      const type = mesh.name.slice("film-rocks-".length),
        matrices = expected
          .filter((rock) => rock.type === type)
          .flatMap((rock) => rock.matrix.elements.map(Math.fround));
      assert.deepEqual([...mesh.instanceMatrix.array], matrices, type);
    }
    r.film.setActive(true);
    await r.step(2);
    await r.link();
    rocks.setFilmActive(true);
    rocks.take({ cut: false, running: true, nowMs: 0 });
    rocks.take({ cut: false, running: true, nowMs: 1000 });
    await r.step();
    assert.equal(rocks.take({ cut: true, running: true, nowMs: 1016 }), true);
    assert.equal(root.visible, true);
    assert.ok(r.ground.geometry === r.terrain);
    assert.equal(height(100, 40), height.film(100, 40));
  } finally {
    rocks?.dispose();
    await r.dispose();
  }
});

test("disposing a film with pending coastal programs settles ready and releases derived resources only", async () => {
  const r = coastalFilmRig();
  let originalFreed = 0,
    materialFreed = 0;
  r.original.addEventListener("dispose", () => originalFreed++);
  r.ground.material.addEventListener("dispose", () => materialFreed++);
  try {
    r.film.setActive(true);
    await r.step(2);
    await r.handOver();
    const resources = new Set();
    for (const mesh of r.batches.flatMap((batch) => batch.meshes)) {
      if (!mesh.name.startsWith("estate-")) continue;
      resources.add(mesh.geometry);
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
        if (material !== r.ground.material) resources.add(material);
    }
    assert.equal(
      resources.size,
      21,
      "the sea, the beach, the cliffs, the falls' three parts, the river before them, its banks and the shelf, each with its own material, and the two splashes on one card",
    );
    const freed = new Map([...resources].map((resource) => [resource, 0]));
    for (const resource of resources)
      resource.addEventListener("dispose", () => freed.set(resource, freed.get(resource) + 1));
    // No batch takes the meshes; the owner's root is still empty.
    assert.equal(r.shore().length, 0);
    r.film.dispose();
    assert.equal(await r.film.ready, r.sampler, "the prepared visible-surface sampler stays safe");
    assert.equal(await r.sampler.ready, false, "coastal readiness retires on disposal");
    assert.ok(r.batches.every((batch) => !batch.valid()));
    assert.ok(r.ground.geometry === r.original);
    assert.equal(OPEN_SEA.value, 0);
    assert.equal(originalFreed, 0, "borrowed geometry survives");
    assert.equal(materialFreed, 0, "borrowed shelf material survives");
    assert.ok(
      [...freed.values()].every((count) => count === 1),
      "each derived resource is freed once",
    );
    await r.link();
    assert.equal(r.shore().length, 0, "a retired completion cannot land later");
    assert.ok([...freed.values()].every((count) => count === 1));
  } finally {
    await r.dispose();
  }
});

test("a page that shows builds the shore in idle steps before the ground settles, and drops it when let go", async () => {
  const idles = [],
    previous = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (task) => idles.push(task);
  const terrain = createEarthGeometry(() => 0),
    ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    turn = () => new Promise((resolve) => setImmediate(resolve));
  new Group().add(ground);
  const rendering = {
      homeScene: new Scene(),
      lights: {},
      setFilmTreatment() {},
      renderer: { domElement: { parentNode: { classList: { contains: () => true } } } },
    },
    film = (loadTerrain) =>
      createFilmScene({
        ground,
        groundHeight: () => 0,
        rendering,
        atmosphere: { setFilmTreatment() {} },
        skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
        loadTerrain,
      });
  try {
    for (const dropped of [false, true]) {
      let given = null,
        slices = 0;
      const owner = film(async () => ({
        createEarthGeometry: () => terrain,
        prepareShore,
        settleRoots: (...args) => ((given = args[6]), null),
      }));
      owner.setActive(true);
      for (let i = 0; i < 400 && !given; i++) {
        await turn();
        if (dropped && slices === 3) owner.dispose();
        const task = idles.shift();
        if (!task) continue;
        slices++;
        // No time left: one step a slice.
        task({ didTimeout: false, timeRemaining: () => 0 });
      }
      if (dropped) {
        // (Never equal() on these: a failed one would print a whole terrain.)
        assert.ok(given === null, "a film let go settles nothing");
        assert.ok(slices <= 4, `${slices} slices`);
        continue;
      }
      assert.ok(slices > 5, `${slices} slices`);
      assert.deepEqual(
        given.shore.parts.map(({ mesh }) => mesh.name),
        ["estate-sea", "estate-cliff", "estate-falls"],
      );
      assert.ok(given.shore.falls.river.userData.terrain === terrain, "laid on the ground to come");
      // The ground settles with these very parts, never with a second set made in its own task.
      const freed = [];
      for (const part of given.shore.parts) {
        const { dispose } = part;
        part.dispose = () => (freed.push(part.mesh.name), dispose());
      }
      settleRoots(
        terrain,
        ground,
        rendering,
        () => 0,
        () => {},
        null,
        given,
      );
      terrain.dispose();
      assert.deepEqual(freed.sort(), ["estate-cliff", "estate-falls", "estate-sea"]);
      owner.dispose();
    }
  } finally {
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  }
});

test("what a cut will land is drawn once out of sight first, the ground before its shore, but never past the time the cut can wait", async () => {
  for (const late of [false, true]) {
    const drawn = [],
      r = coastalFilmRig({
        render(scene, lens) {
          scene.traverseVisible((mesh) => {
            if (mesh.isMesh && mesh.layers.test(lens.layers)) drawn.push(mesh);
          });
        },
      }),
      realNow = performance.now;
    try {
      r.film.setActive(true);
      await r.step(2);
      await r.handOver();
      const [[stand], ...shore] = r.batches.map((batch) => batch.meshes),
        made = [stand, ...shore.flat()];
      assert.ok(made.length > 8, `${made.length} meshes`);
      r.batches.forEach((batch) => batch.finish(true));
      // The tour cuts all the while: nothing lands before all of it has drawn.
      r.tour.transition.cut = true;
      await r.step(2);
      assert.equal(drawn.length, 0, "not in the task that links");
      for (let i = 1; i <= made.length; i++) {
        assert.ok(r.ground.geometry === r.original, `not after ${i - 1} draws`);
        assert.equal(r.idles.length, 1, "one a moment");
        r.idles.shift()();
        await r.step(2);
        if (late && i === 3) break;
      }
      if (late) {
        // The first cut's wait runs out with most of it still to draw.
        performance.now = () => realNow.call(performance) + LINK_WAIT_MS;
        r.idles.shift()();
        await r.step(2);
      }
      const wanted = late ? made.slice(0, 3) : made;
      assert.equal(drawn.length, wanted.length);
      assert.ok(
        wanted.every((mesh, i) => drawn[i] === mesh),
        "each of them, in turn",
      );
      assert.ok(stand.geometry === r.terrain && stand.material !== r.ground.material);
      assert.ok(r.ground.geometry === r.terrain, "then the cut lands it");
      assert.equal(r.shore().length, 3);
      assert.equal(r.idles.length, 0);
    } finally {
      performance.now = realNow;
      await r.dispose();
    }
  }
});

test("a shore let go before the ground settles with it is freed, whole or part way", async () => {
  const terrain = createEarthGeometry(() => 0),
    ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    rendering = {
      homeScene: new Scene(),
      lights: {},
      setFilmTreatment() {},
      renderer: { domElement: { parentNode: { classList: { contains: () => true } } } },
    },
    freed = [];
  new Group().add(ground);
  // Whole: the film goes in the moment between the last part and the settling.
  let settled = false,
    given = null;
  const owner = createFilmScene({
    ground,
    groundHeight: () => 0,
    rendering,
    atmosphere: { setFilmTreatment() {} },
    skyMaterial: { uniforms: { sunColor: { value: new Color() } } },
    loadTerrain: async () => ({
      createEarthGeometry: () => terrain,
      async prepareShore(...args) {
        given = await prepareShore(...args);
        for (const part of given.parts) {
          const { dispose } = part;
          part.dispose = () => (freed.push(part.mesh.name), dispose());
        }
        owner.dispose();
        return given;
      },
      settleRoots: () => (settled = true),
    }),
  });
  owner.setActive(true);
  for (let i = 0; i < 400 && !freed.length; i++) await new Promise((next) => setTimeout(next, 5));
  assert.ok(given && !settled);
  assert.deepEqual(freed.sort(), ["estate-cliff", "estate-falls", "estate-sea"]);
  // Part way: every whole part made by then, the falls first, then the sea and the cliff.
  const other = createEarthGeometry(() => 0),
    { dispose } = BufferGeometry.prototype;
  let count = 0;
  for (const _ of shoreSteps(other, ground, rendering, () => 0, lib)) count++;
  const geometries = [2, 1, 0].map((left) => {
    const steps = shoreSteps(other, ground, rendering, () => 0, lib);
    for (let i = 0; i < count - left; i++) steps.next();
    const gone = new Set();
    BufferGeometry.prototype.dispose = function () {
      gone.add(this);
      dispose.call(this);
    };
    try {
      steps.return();
    } finally {
      BufferGeometry.prototype.dispose = dispose;
    }
    return gone.size;
  });
  assert.ok(
    0 < geometries[0] && geometries[0] < geometries[1] && geometries[1] < geometries[2],
    `${geometries} geometries freed`,
  );
  other.dispose();
});

test("a hidden opening that waits on the ground takes its shore in one go, never in slices", () => {
  const idles = [],
    previous = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (task) => idles.push(task);
  let shown = false;
  const ground = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
    rendering = {
      openingPreparing: true,
      homeScene: new Scene(),
      lights: {},
      renderer: { domElement: { parentNode: { classList: { contains: () => shown } } } },
    },
    terrain = createEarthGeometry(() => 0),
    prepare = () =>
      prepareShore(
        terrain,
        ground,
        rendering,
        () => 0,
        lib,
        () => true,
      );
  new Group().add(ground);
  try {
    assert.equal(prepare(), null, "settleRoots() builds it");
    assert.equal(idles.length, 0);
    // Its river is laid on the ground as both land, beside the programs' link and not before it.
    for (shown of [false, true]) {
      const { falls, parts } = drain(shoreSteps(terrain, ground, rendering, () => 0, lib)),
        skin = falls.mesh.getObjectByName("estate-river"),
        made = skin.geometry;
      assert.ok(skin.userData.terrain === (shown ? terrain : null));
      falls.layRiver(terrain);
      assert.ok(skin.userData.terrain === terrain);
      assert.equal(skin.geometry === made, shown, "a page that shows lays it once, ahead");
      parts.forEach((part) => part.dispose());
    }
    assert.ok(prepare() instanceof Promise);
  } finally {
    terrain.dispose();
    if (previous) globalThis.requestIdleCallback = previous;
    else delete globalThis.requestIdleCallback;
  }
});

test("the stone's seam, worked out in steps before its cut, is each point's own distance from the fault", async () => {
  const geometry = await coastStone("balanced"),
    { position } = geometry.attributes,
    steps = seamSteps(geometry);
  let count = 0;
  while (!steps.next().done) {
    count++;
    assert.equal(geometry.attributes.seam, undefined, "whole or not at all");
  }
  assert.equal(count, Math.floor(position.count / 256));
  const { array } = geometry.attributes.seam;
  assert.ok(array.length === position.count);
  assert.ok(
    array.every((d, i) => d === Math.fround(coastDistance(position.getX(i), position.getZ(i)))),
  );
  geometry.dispose();
  assert.match(
    flat(source("src/scene/ocean.js")),
    /prepare: \(stone\) => \(stone\.seam = seamSteps\(stone\.geometry\)\), apply\(\{ geometry, maps, seam \}\) \{ drain\(seam\);/,
  );
});
