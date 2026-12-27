import assert from "node:assert/strict";
import test from "node:test";
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CubeUVReflectionMapping,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Texture,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { materialFor, SWAY_VERTEX } from "../src/scene/architecture.js";
import * as mist from "../src/scene/drifting-mist.js";
import { grassMaterial } from "../src/scene/estate-ground-detail.js";
import { createEstateSkyMaterial } from "../src/scene/estate-sky.js";
import { createFarFires } from "../src/scene/far-fires.js";
import * as light from "../src/scene/film-light.js";
import { filmSwitch } from "../src/scene/film-switch.js";
import { createFilmTree } from "../src/scene/film-tree.js";
import { RANGE_MIST } from "../src/scene/hill-silhouette.js";
import {
  configureGroundShading,
  createSlateContacts,
  SLATE_TEXT_GUARD,
} from "../src/scene/mud-ground.js";
import { createCliff, createFalls, createSea, riverFalls } from "../src/scene/ocean.js";
import { plainUniforms } from "../src/scene/plain-ground.js";
import { createPostprocessPipeline } from "../src/scene/postprocess.js";
import { compilePrograms } from "../src/scene/shader-programs.js";
import { createSolarBody } from "../src/scene/solar-body.js";
import {
  dripClock,
  prelinkSlateGround,
  RAPIDS_AT,
  RIVER_LINE,
  riverAt,
  riverPoint,
} from "../src/scene/terrain-build.js";
import { browserStand, noteCard } from "./support/card.mjs";
import { glslFaults, preprocess } from "./support/glsl.mjs";

const shader = (body, before = "") => `${before}\nvoid main(){${body}}`;

test("the reader finds what a card's compiler would refuse", () => {
  const lump = "float lump(vec2 p){return p.x;}";
  for (const [text, fault] of [
    // The joined sea of 2026-12-25: two pieces of main() with one name.
    [shader("float se=1.,sn=1.;\nvec2 sn=vec2(se);", lump), /3: 'sn' is declared twice/],
    [shader("float a=1.;for(int i=0;i<2;i++){int i=1;}"), /'i' is declared twice/],
    ["void main(){}float a(float b){float b=1.;return b;}", /'b' is declared twice/],
    ["uniform float a;in float a;void main(){}", /'a' is declared twice/],
    ["float a;float a(){return 1.;}void main(){}", /'a' is declared twice/],
    [`${lump}${lump}void main(){}`, /'lump' is defined twice with the same arguments/],
    ["float round(float a){return a;}void main(){}", /'round' is built in/],
    [shader("float a=lump(vec2(1.),2.);", lump), /'lump' takes 1 arguments, not 2/],
    [shader("float a=lump();", lump), /'lump' takes 1 arguments, not 0/],
    [shader("float a=mix(1.,2.);"), /'mix' takes 3 arguments, not 2/],
    ["void main(){float a=late(1.);}float late(float a){return a;}", /'late' is called before/],
    [shader("float lump=1.;float a=lump(vec2(1.));", lump), /'lump' is a value here/],
    [shader("{float a=1.;}float b=a;"), /'a' is not declared here/],
    [shader("float a=a+1.;"), /'a' is not declared here/],
    [shader("if(true)float a=1.;a=2.;"), /'a' is not declared here/],
    ["struct S{float a;float b;};void main(){S s=S(1.);}", /'S' takes 2 values, not 1/],
    ["#define ONE(a) a\nvoid main(){float b=ONE(1.,2.);}", /macro ONE takes 1/],
    ["void main(){float a=1.;", /ends too soon/],
    ["#ifdef A\nvoid main(){}", /never closed/],
    ["float a;", /no main/],
  ])
    assert.match(glslFaults(text).join("\n"), fault, text);
});

test("the reader takes what a card's compiler takes", () => {
  for (const text of [
    // A block of its own may use a name again, and a name starts after its own first value.
    shader("float a=1.;{float a=a+1.;a++;}for(int i=0;i<2;i++){float a=1.;}int i=2;"),
    shader("float a=1.;if(a>0.){float b=a;}else{vec2 b=vec2(a);}"),
    // One name with other arguments is another function; a prototype may stand before its body.
    "float f(float a);float g(){return f(1.);}float f(float a){return a;}float f(vec2 a,float b){return b;}void main(){f(g());f(vec2(1.),2.);}",
    // Fields, arrays, structures, the card's own names.
    "struct S{float a[2];vec2 b;};uniform S s[3];const vec2 K[2]=vec2[2](vec2(1.),vec2(2.));layout(location=0) out highp vec4 o;void main(){float b=s[1].b.x+s[0].a[1]+K[1].y;for(int i=0;i<K.length();i++)b+=float(i);o=vec4(gl_FragCoord.xy,b,1.);}",
    // What the preprocessor leaves out is not read; a macro may stand for arguments or a function.
    "#define PAIR .1,.2\n#define ALSO saturate\n#define saturate(a) clamp(a,0.,1.)\n#if defined(NO) || 0\nfloat a;\n#elif 1\nfloat a;\n#else\nfloat a;\n#endif\nvoid main(){float b=smoothstep(PAIR,ALSO(\na));}",
    "uniform highp sampler2DArray t;in vec3 v;out vec4 o;void main(){switch(int(v.x)){case 0:o=texture(t,v);break;default:discard;}do{o*=2.;}while(o.x<1.);while(o.y<1.)o++;}",
  ])
    assert.deepEqual(glslFaults(text), [], text);
  assert.deepEqual(
    preprocess("#ifndef A\n1\n#else\n2\n#endif\n3").map(([token, line]) => [token, line]),
    [
      ["1", 2],
      ["3", 6],
    ],
  );
});

// The maps a shader declares and names again after.
function mapsRead(text) {
  const words = preprocess(text).map(([word]) => word),
    maps = [];
  words.forEach((word, i) => {
    if (word !== "uniform") return;
    const line = words.slice(i + 1, words.indexOf(";", i));
    if (line.some((part) => /sampler/.test(part)))
      maps.push(
        ...line.filter(
          (part) => /^[a-z]\w*$/i.test(part) && !/^(highp|mediump|lowp)$|sampler/.test(part),
        ),
      );
  });
  return maps.filter((map) => words.indexOf(map) !== words.lastIndexOf(map));
}

// A scene lit as the page's, on a card that takes notes. `read` compiles what stands in it and
// returns the faults of every shader the card was given.
function stage(tier = "high") {
  const { renderer, programs } = noteCard(),
    scene = new Scene(),
    camera = new PerspectiveCamera(),
    sun = new DirectionalLight(),
    // The scene's own light from the sky, as three.js filters it.
    sky = new WebGLRenderTarget(768, 1024).texture;
  sun.castShadow = true;
  scene.add(sun, sun.target, new DirectionalLight(), new AmbientLight(), new HemisphereLight());
  sky.mapping = CubeUVReflectionMapping;
  scene.environment = sky;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  return {
    renderer,
    programs,
    scene,
    camera,
    rendering: {
      tier,
      assetTier: tier,
      renderer,
      homeScene: scene,
      camera,
      lights: { sun },
      compilePrograms,
      invalidateShadows() {},
    },
    read() {
      renderer.compile(scene, camera);
      const seen = new Set(),
        faults = [];
      for (const { name, vertex, fragment } of programs)
        for (const [kind, text] of Object.entries({ vertex, fragment })) {
          if (seen.has(text)) continue;
          seen.add(text);
          faults.push(...glslFaults(text).map((fault) => `${name} ${kind} ${fault}`));
        }
      // Every card reads 16 maps a program at the least; past them three.js warns at each draw.
      for (const { name, vertex, fragment } of programs) {
        const maps = new Set([vertex, fragment].flatMap(mapsRead));
        if (maps.size > 16) faults.push(`${name} reads ${maps.size} maps: ${[...maps].join(" ")}`);
      }
      return faults;
    },
    names: () => new Set(programs.map(({ name }) => name)),
  };
}

const lib = {
  ...mist,
  ...light,
  SLATE_TEXT_GUARD,
  RANGE_MIST,
  // The page's own rule for what loads; the opening is over and nobody else waits.
  filmSwitch: {
    ...filmSwitch,
    afterOpening: (start) => (start(), () => {}),
    openingOver: () => true,
    filmTurn: (job) => job(),
  },
};

// A field across the river, as the film's plain is cut from.
function field(size = 60) {
  const [x, z] = RIVER_LINE[Math.floor(RIVER_LINE.length / 2)],
    points = Array.from({ length: size * size }, (_, k) => [
      x + (Math.floor(k / size) - size / 2) * 0.5,
      z + ((k % size) - size / 2) * 0.5,
    ]),
    index = [],
    ground = new Mesh(new BufferGeometry()),
    put = (name, items, of) =>
      ground.geometry.setAttribute(
        name,
        new BufferAttribute(new Float32Array(points.flatMap(of)), items),
      );
  for (let i = 0; i + 1 < size; i++)
    for (let j = 0; j + 1 < size; j++)
      index.push(i * size + j, i * size + j + 1, (i + 1) * size + j);
  put("position", 3, ([a, b]) => [a, -b, 0]);
  put("normal", 3, () => [0, 0, 1]);
  put("slateRiverSurface", 2, ([a, b]) => [Number(riverAt(a, b).r < 1), 0.5]);
  ground.geometry.setIndex(index);
  ground.geometry.userData.riverBedIndexCount = index.length / 2;
  return ground;
}

// The page's own coast (its sea, stone and falls), with whatever of the film the address and the
// computer let in, loaded and landed by the modules that do it on the page.
async function coast(stand, { rock, water }) {
  const { scene, rendering } = stand,
    clock = dripClock({ value: 0 }),
    drop = riverFalls(RIVER_LINE),
    ground = field(),
    falls = createFalls({
      lib,
      clock,
      rendering,
      drop,
      height: () => 0,
      river: { riverAt, riverPoint, from: RAPIDS_AT.s },
    });
  let cliff = null;
  const sea = createSea({
    lib,
    clock,
    rendering,
    plunge: falls.plunge,
    sheet: falls.sheet,
    curtain: falls,
    land: {
      ground,
      geometry: ground.geometry,
      riverAt,
      water: () => -0.25,
      foot: { x: 0, z: 0 },
      run: () => cliff.river,
    },
  });
  cliff = createCliff({ lib, clock, rendering, drop });
  const owners = [sea, cliff],
    root = new Object3D(),
    has = (name) => Boolean(scene.getObjectByName(name));
  root.add(sea.mesh, cliff.mesh, falls.mesh);
  scene.add(root);
  for (const owner of owners) owner.setActive(true);
  const landed = () =>
    sea.ready &&
    cliff.ready &&
    (!rock || cliff.film === "landed") &&
    (!water || sea.film === "landed") &&
    // What the film's water lays on the film's stone comes last.
    (!(rock && water) || (has("FilmRunoff") && has("FilmLipBlock")));
  for (const from = performance.now(); !landed();) {
    assert.ok(performance.now() - from < 30000, `rock ${cliff.film}, water ${sea.film}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (const owner of owners) owner.take({ revealed: true, cut: true, eye: [0, 0, 0] });
  }
  return () => [...owners, falls].forEach((owner) => owner.dispose());
}

const PAGE = [
    "EstateSea",
    "EstateBeach",
    "EstateSplash",
    "EstateCliff",
    "EstateFalls",
    "EstateFallsSheet",
    "EstateFallsSplash",
    "EstateRiver",
    "EstateRiverBanks",
    "EstateShelf",
  ],
  WATER = [
    "FilmSea",
    "FilmBeach",
    "FilmFalls",
    "FilmLeap",
    "FilmPlain",
    "FilmShed",
    "FilmSplash",
    "FilmSplashes",
    "FilmWetStone",
  ],
  // Lean is balanced's materials (quality.js), as the phone's are, with a finger for a mouse.
  COMPUTERS = {
    high: { tier: "high" },
    balanced: { tier: "balanced" },
    lean: { tier: "balanced" },
    phone: { tier: "balanced", touch: true },
    "a large tablet": { tier: "high", touch: true },
  };

for (const [computer, { tier, touch = false }] of Object.entries(COMPUTERS))
  test(`every shader of the coast is whole on ${computer}, with each part of the film`, async () => {
    for (const film of ["", "none", "rock", "tree", "water", "rock,water", "all"]) {
      const back = browserStand(film && `?film=${film}`),
        fits = tier === "high" && !touch,
        rock = fits && /^$|rock|all/.test(film),
        water = fits && /^$|water|all/.test(film);
      globalThis.BabelSite.scene.detectTouchPrimary = () => touch;
      try {
        const stand = stage(tier),
          leave = await coast(stand, { rock, water }),
          faults = stand.read(),
          names = stand.names();
        assert.deepEqual(faults, [], `film=${film}`);
        for (const name of [
          ...PAGE,
          ...(rock ? ["FilmRock"] : []),
          ...(water ? WATER : []),
          ...(rock && water ? ["FilmRunoff", "FilmLipBlock"] : []),
        ])
          assert.ok(names.has(name), `film=${film}: ${name} was never composed`);
        if (!fits || film === "none")
          assert.ok(![...names].some((name) => /^Film/.test(name)), "no film here");
        // The film's own maps are drawn by shaders without a name.
        if (water) assert.ok(stand.programs.filter(({ name }) => !name).length >= 20);
        leave();
      } finally {
        back();
      }
    }
  });

// The joined sea's own fault, put back into the text the page now sends: only the name tells them apart.
test("a name the film's sea shares with the shore it borrows is found", async () => {
  const back = browserStand("?film=all");
  try {
    const stand = stage(),
      leave = await coast(stand, { rock: true, water: true }),
      { fragment } = stand.programs.find(({ name }) => name === "FilmSea");
    assert.deepEqual(glslFaults(fragment), []);
    assert.ok(fragment.includes("seNext=1e4;"));
    assert.match(
      glslFaults(fragment.replaceAll("seNext", "sn")).join(),
      /^\d+: 'sn' is declared twice in one scope$/,
    );
    leave();
  } finally {
    back();
  }
});

test("the page's other shaders are whole: ground, tree, stone, sky, lights and the lens", (t) => {
  t.after(browserStand());
  for (const tier of ["high", "balanced"])
    for (const lean of tier === "high" ? [false] : [false, true]) {
      const stand = stage(tier),
        { scene, camera, renderer } = stand,
        high = tier === "high",
        textGuard = SLATE_TEXT_GUARD,
        put = (material, geometry = new PlaneGeometry()) => {
          const mesh = new Mesh(geometry, material);
          mesh.receiveShadow = mesh.castShadow = true;
          scene.add(mesh);
          return mesh;
        },
        map = () => new Texture({ width: 8, height: 8 }),
        asset = {
          scene: new Group().add(new Mesh(new PlaneGeometry(), new MeshStandardMaterial())),
        };
      for (const role of ["tree", "rock"])
        for (const guard of [null, textGuard]) put(materialFor(asset, 1, role, guard));
      put(grassMaterial());
      const sky = {
        skyTopColor: 0x181d2d,
        skyBottomColor: 0x4f4d55,
        skyGlowColor: 0xc0895d,
        sunDirection: new Vector3(0, 0.3, 1).normalize(),
        sunColor: 0xdfb882,
        shellOpacity: 0.92,
      };
      put(createEstateSkyMaterial(sky, textGuard));
      createFarFires({ parent: scene, camera, textGuard, profile: { tier } });
      createSolarBody({ parent: scene, camera, position: new Vector3(0, 9, 90) });
      // The ground bare, with its own maps and with the plain's, and with the roots' shade over each.
      for (const [detail, plain] of [
        [null, null],
        [map(), null],
        [map(), plainUniforms()],
      ]) {
        const material = new MeshStandardMaterial({
          map: map(),
          normalMap: map(),
          roughnessMap: map(),
        });
        configureGroundShading(material, true, {
          detail,
          grit: high && detail,
          relief: high && detail,
          contacts: createSlateContacts(),
          lite: !high,
          plain,
        });
        const ground = put(material);
        assert.ok(prelinkSlateGround(ground, stand.rendering), "the roots' shade is linked too");
      }
      const { composer } = createPostprocessPipeline(
        renderer,
        scene,
        camera,
        {
          postprocessGrading: true,
          postprocessBloom: high,
          postprocessSamples: high ? 4 : 0,
          lean,
        },
        { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
      );
      for (const { material } of composer.passes) if (material?.isShaderMaterial) put(material);
      assert.deepEqual(stand.read(), [], `${tier}${lean ? ", lean" : ""}`);
      assert.ok(stand.programs.length >= 12, `${stand.programs.length} programs`);
    }
});

test("the film's tree is whole in both its programs", async () => {
  const back = browserStand("?film=all");
  try {
    const stand = stage(),
      tree = createFilmTree({
        renderer: Object.assign(stand.renderer, { initTexture() {} }),
        link: async (mesh) => stand.renderer.compile(mesh, stand.camera, stand.scene),
        lib: {
          breeze: { value: new Vector4() },
          exposure: light.filmExposure(),
          shots: ["Portrait"],
          sway: SWAY_VERTEX,
          tone: light.FILM_TONE,
          toneUniform: light.FILM_TONE_UNIFORM,
          treeHeight: 22,
        },
      });
    tree.near(["Portrait"]);
    for (const from = performance.now(); !tree.shots.length;) {
      assert.ok(performance.now() - from < 30000);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual(stand.read(), []);
    assert.deepEqual([...stand.names()].sort(), ["FilmTree", "FilmTreeFlame"]);
    tree.dispose();
  } finally {
    back();
  }
});
