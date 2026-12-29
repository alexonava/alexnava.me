import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Texture,
  Triangle,
  Vector3,
} from "three";
import { packBlocks, packLight } from "../src/scene/film-pack.js";
import {
  chipBlock,
  createFilmRock,
  FILM_ROCK,
  filmRockFragment,
  loadFilmRock,
  unpackFilmRock,
} from "../src/scene/film-rock.js";
import {
  afterOpening,
  createFilmTurns,
  FILM_WAIT,
  filmFits,
  filmPart,
  filmSwitch,
  openingOver,
} from "../src/scene/film-switch.js";
import { dripClock } from "../src/scene/terrain-build.js";
import {
  createSea,
  FILM_SHORE,
  filmLapGlsl,
  filmSeaParts,
  SEA,
  STACKS,
} from "../src/scene/ocean.js";
import { flat } from "./support/code.mjs";

const lib = {
  MIST_UNIFORMS: {},
  RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
  FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
  SLATE_TEXT_GUARD: "",
  MIST_PARS: "",
  HIGHLIGHT_GLSL: "",
  filmSwitch,
};
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "images", "film"),
  tick = () => new Promise((resolve) => setImmediate(resolve)),
  settle = async (turns = 12) => {
    for (let i = 0; i < turns; i++) await tick();
  };

test("every part of the film is on unless the address asks for less", () => {
  for (const part of ["rock", "water", "tree"]) {
    for (const search of ["", "?rock=1", "?view=film", "?film=all", `?film=${part}`])
      assert.equal(filmPart(part, search), true, `${part} ${search}`);
    for (const search of ["?film=none", "?film=", "?film=rocks", `?film=${part}s`])
      assert.equal(filmPart(part, search), false, `${part} ${search}`);
  }
  assert.equal(filmPart("rock", "?film=tree,rock"), true);
  assert.equal(filmPart("water", "?film=tree,rock"), false);
});

const lens = ({ saveData = false, touch = false } = {}) => ({
    detectSaveData: () => saveData,
    detectTouchPrimary: () => touch,
  }),
  // The film's shaders are written only where it may load.
  shaded = (rendering, scene, search = "") => {
    const before = globalThis.BabelSite;
    globalThis.location = { search };
    globalThis.BabelSite = { scene };
    try {
      const sea = createSea({ lib, clock: dripClock({ value: 0 }), rendering }),
        { fragmentShader } = sea.material;
      sea.dispose();
      return fragmentShader;
    } finally {
      delete globalThis.location;
      globalThis.BabelSite = before;
    }
  };

test("the film is for the tier the page started on at high, and no lower", () => {
  for (const [rendering, fits] of [
    [{ assetTier: "high" }, true],
    // The governor's later step leaves the loaded tier as it is.
    [{ assetTier: "high", tier: "balanced" }, true],
    [{ assetTier: "balanced" }, false],
    [{ assetTier: "balanced", tier: "high" }, false],
    [{ tier: "balanced" }, false],
    [{ assetTier: "low" }, false],
  ]) {
    assert.equal(filmFits(rendering, lens()), fits, JSON.stringify(rendering));
    assert.equal(/filmShore/.test(shaded(rendering, lens())), fits, JSON.stringify(rendering));
  }
  assert.equal(filmFits({ assetTier: "high" }, lens({ touch: true })), false);
});

test("the film never comes with data saver on, whatever the tier", () => {
  for (const assetTier of ["high", "balanced", "low"])
    assert.equal(filmFits({ assetTier }, lens({ saveData: true })), false, assetTier);
  assert.equal(
    shaded({ assetTier: "high" }, lens({ saveData: true })),
    shaded({ assetTier: "high" }, lens(), "?film=none"),
    "the sea is the page's own",
  );
});

test("the film never comes over a line the browser reckons slow", () => {
  const own = Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    fits = (connection) => {
      Object.defineProperty(globalThis, "navigator", { value: { connection }, configurable: true });
      return filmFits({ assetTier: "high" }, lens());
    };
  try {
    for (const effectiveType of ["slow-2g", "2g", "3g"])
      assert.equal(fits({ effectiveType }), false, effectiveType);
    assert.equal(fits({ effectiveType: "4g" }), true);
    assert.equal(fits(undefined), true, "a browser that does not say");
  } finally {
    if (own) Object.defineProperty(globalThis, "navigator", own);
    else delete globalThis.navigator;
  }
});

test("the stacks' files keep inside their loader's limits and the film's budget", async () => {
  let high = 0;
  for (const name of await readdir(folder)) {
    const { size } = await stat(path.join(folder, name)),
      kind = name.endsWith(".bin")
        ? "mesh"
        : name === "rock-shore.webp"
          ? "shore"
          : name.includes("-hue")
            ? "hue"
            : "light";
    if (!name.startsWith("rock-")) continue;
    assert.ok(size <= FILM_ROCK.maxBytes[kind], `${name} is ${size} bytes`);
    high += size;
  }
  assert.ok(high <= 6.5 * 1024 * 1024, `the high tier downloads ${high} bytes`);
});

for (const [name, faces] of [
  ["rock-hero.bin", 57999],
  ["rock-side.bin", 45716],
])
  test(`${name} unpacks to whole triangles standing in the sea`, async () => {
    let slices = 0,
      clock = 0;
    const file = await readFile(path.join(folder, name)),
      buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
      { sliceMs } = FILM_ROCK,
      // Unpacked over frames: here each reading of the clock takes a slice's half.
      wait = async () => void slices++,
      geometry = await unpackFilmRock(buffer, { wait, now: () => (clock += sliceMs / 2) }),
      { position, uv } = geometry.attributes,
      index = geometry.index.array;
    assert.equal(index.length, faces * 3);
    assert.equal(uv.count, position.count);
    assert.ok(sliceMs <= 4 && slices > (faces * 3) / 4000, `${slices} slices`);
    assert.ok(index.every((i) => i < position.count));
    geometry.computeBoundingBox();
    assert.ok(geometry.boundingBox.min.y < -13 && geometry.boundingBox.min.y > -14);
    assert.ok(geometry.boundingBox.max.y > 4 && geometry.boundingBox.max.y < 8);
    const broken = buffer.slice(0);
    new DataView(broken).setUint32(0, 0, true);
    await assert.rejects(unpackFilmRock(broken), /header/);
    new DataView(broken).setUint32(0, 0x314b5243, true);
    new DataView(broken).setUint32(8, 70000, true);
    await assert.rejects(unpackFilmRock(broken), /size/);
  });

test("no light comes through the gap under the big stack's lowest slab in The falls", async () => {
  // tools/fill-stack-gap.mjs: the lens at 5.5 s, in the mesh's feet, and three places in the gap.
  const file = await readFile(path.join(folder, "rock-hero.bin")),
    { index, attributes } = await unpackFilmRock(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    ),
    stone = new Mesh(new BufferGeometry(), new MeshBasicMaterial()),
    eye = new Vector3(103.396, 10.25, 60.189);
  stone.geometry.setIndex(index);
  stone.geometry.setAttribute("position", attributes.position);
  for (const place of [
    [102.496, -11.474, 119.318],
    [102.329, -11.425, 119.186],
    [102.143, -11.425, 118.993],
  ]) {
    const to = new Vector3(...place),
      [hit] = new Raycaster(eye, to.clone().sub(eye).normalize()).intersectObject(stone);
    assert.ok(hit && Math.abs(hit.distance - eye.distanceTo(to)) < 5, `${place}: ${hit?.distance}`);
  }
  // The sea shows through the same gap in The broken coast and Over the fault, and stays: the
  // slats turn their backs to those lenses.
  const { array } = attributes.position,
    corners = [0, 1, 2].map(() => new Vector3()),
    face = new Triangle(...corners),
    normal = new Vector3();
  for (let t = index.count - 256 * 6; t < index.count; t += 3) {
    corners.forEach((corner, k) => corner.fromArray(array, index.array[t + k] * 3));
    face.getNormal(normal);
    const toward = (...lens) => new Vector3(...lens).sub(corners[0]).normalize().dot(normal);
    assert.ok(toward(...eye) > 0.2);
    for (const lens of [
      [66.7, 8.3, 46.8],
      [73.5, 8.3, 53.2],
      [62.7, 26.2, 51],
      [65.7, 23.3, 55.3],
    ])
      assert.ok(toward(...lens) < -0.03, `${lens}: ${toward(...lens)}`);
  }
});

test("the sea meets the filled gap in one line, with no teeth and no crack, all through The falls", async () => {
  const file = await readFile(path.join(folder, "rock-hero.bin")),
    { index, attributes } = await unpackFilmRock(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    ),
    { array } = attributes.position,
    // Every pixel of a 4K screen: more than high draws there (quality.js HIGH_PIXELS).
    [width, height] = [3840, 2160],
    lens = new PerspectiveCamera(46.68, width / height);
  // The lens at 1.5, 5.5 and 6.6 s, in the mesh's feet, and the way it looks.
  for (const [eye, back] of [
    [
      [104.822, 10.25, 58.812],
      [0.633, 0.475, -0.6113],
    ],
    [
      [103.396, 10.25, 60.189],
      [0.624, 0.4974, -0.6026],
    ],
    [
      [103.116, 10.25, 60.46],
      [0.6221, 0.502, -0.6008],
    ],
  ]) {
    lens.position.set(...eye);
    lens.lookAt(new Vector3(...eye).sub(new Vector3(...back)));
    lens.updateMatrixWorld();
    // Where water at a level cuts each slat's left side (its first edge) and its right (its fifth), in
    // pixels; a slat it leaves through the foot has no line across.
    for (const level of [-13, -12.6, -12.2, -11.9]) {
      const cuts = [];
      for (let slat = index.count - 256 * 6; slat < index.count; slat += 6) {
        const ends = [0, 4].flatMap((edge) => {
          const [a, b] = [edge, edge + 1].map((k) =>
            new Vector3().fromArray(array, index.array[slat + k] * 3),
          );
          if ((a.y - level) * (b.y - level) >= 0) return [];
          const at = a.lerp(b, (level - a.y) / (b.y - a.y)).project(lens);
          return [[((at.x + 1) / 2) * width, ((1 - at.y) / 2) * height]];
        });
        if (ends.length === 2) cuts.push(ends);
      }
      assert.ok(cuts.length > 90, `${cuts.length} slats at ${level}`);
      for (let k = 1; k < cuts.length; k++) {
        const left = cuts[k - 1][1],
          right = cuts[k][0];
        assert.ok(left[0] > right[0], `a crack of ${right[0] - left[0]} pixels at ${level}`);
        const tooth = Math.abs(left[1] - right[1]);
        assert.ok(tooth < 0.5, `a tooth of ${tooth} pixels at ${level}`);
      }
    }
  }
});

function rig({ load, ...more } = {}) {
  const freed = [],
    watch = (name, thing) => {
      thing.addEventListener("dispose", () => freed.push(name));
      return thing;
    },
    stone = (name) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
      return {
        geometry: watch(`${name} mesh`, geometry),
        maps: Object.fromEntries(
          ["light", "coastHue", "dayHue"].map((map) => [
            map,
            watch(`${name} ${map}`, new Texture()),
          ]),
        ),
      };
    },
    parent = new Object3D(),
    stand = new Object3D(),
    mood = { value: 0 },
    landed = [],
    sent = [];
  let calls = 0,
    shadows = 0;
  const owner = createFilmRock({
    uniforms: {},
    glsl: { level: -12, pars: "", weather: "" },
    layer: "0.6667",
    mood,
    parent,
    stand,
    frame: null,
    rendering: {
      renderer: { initTexture: (map) => sent.push(map) },
      invalidateShadows: () => shadows++,
    },
    onLand: () => landed.push("land"),
    onLeave: () => landed.push("leave"),
    load: async (options) => {
      calls++;
      return load
        ? load(options)
        : { stones: [stone("hero"), stone("side")], shore: watch("shore", new Texture()) };
    },
    ...more,
  });
  return {
    owner,
    parent,
    stand,
    mood,
    landed,
    sent,
    freed,
    calls: () => calls,
    shadows: () => shadows,
  };
}

test("no part of the film is asked for before the opening is over and settled", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = { classList: { contains: () => host.ready }, ready: false },
    doors = { state: "held" };
  let calls = 0;
  afterOpening(
    () => calls++,
    () => openingOver(host, doors),
  );
  const wait = (ms) => {
    for (let at = 0; at < ms; at += 100) t.mock.timers.tick(100);
    return calls;
  };
  assert.equal(wait(20000), 0, "the scene is not revealed");
  host.ready = true;
  for (const state of ["held", "settling", "open", "failsafe"]) {
    doors.state = state;
    assert.equal(wait(20000), 0, `the doors are ${state}`);
  }
  doors.state = "gone";
  assert.equal(wait(FILM_WAIT.settleMs - 100), 0, "the opening's own work settles first");
  assert.equal(wait(FILM_WAIT.watchMs + 200), 1);
  assert.equal(wait(20000), 1, "once");
  assert.equal(openingOver(host, undefined), true, "a page without doors");
  afterOpening(
    () => calls++,
    () => true,
  )();
  assert.equal(wait(20000), 1, "called off");
});

test("a tab in the background asks for nothing of the film until it is seen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = [],
    page = { hidden: true },
    wait = async (ms) => {
      for (let at = 0; at < ms; at += 100) {
        t.mock.timers.tick(100);
        await tick();
      }
      return log.splice(0);
    };
  globalThis.document = page;
  try {
    const open = () =>
      afterOpening(
        () => log.push("fetch"),
        () => true,
      );
    open();
    assert.deepEqual(await wait(20000), []);
    page.hidden = false;
    assert.deepEqual(await wait(FILM_WAIT.settleMs - 100), [], "seen, it settles first");
    assert.deepEqual(await wait(FILM_WAIT.watchMs + 100), ["fetch"]);
    open();
    await wait(FILM_WAIT.settleMs - 500);
    page.hidden = true;
    assert.deepEqual(await wait(20000), [], "hidden while it settles");
    page.hidden = false;
    assert.deepEqual(await wait(FILM_WAIT.settleMs + FILM_WAIT.watchMs), ["fetch"]);

    const turn = createFilmTurns(500);
    let end;
    void turn(() => (log.push("first"), new Promise((resolve) => (end = resolve))), true);
    assert.deepEqual(await wait(100), ["first"]);
    void turn(async () => log.push("second"), true);
    void turn(async () => log.push("third"));
    page.hidden = true;
    end();
    assert.deepEqual(await wait(20000), [], "the next piece waits, the begun one was let end");
    page.hidden = false;
    assert.deepEqual(await wait(500), ["second"]);
    assert.deepEqual(await wait(500), ["third"]);
  } finally {
    delete globalThis.document;
  }
});

test("the stacks' script and files both wait for the opening's end", async () => {
  const source = flat(
    await readFile(path.join(folder, "..", "..", "src", "scene", "ocean.js"), "utf8"),
  );
  assert.equal(source.split('import("./film-rock.js")').length, 2);
  assert.match(source, /const filmed = filmWanted\("rock", lib, rendering\);/);
  assert.match(source, /filmSwitch\?\.filmPart\(part\) && filmSwitch\.filmFits\(rendering\)/);
  // Data saver may come on, or the line prove slow, while the opening runs, so the fetch asks again.
  assert.match(
    source,
    /const fetchFilm = \(\) => \{ ?if \(!\(filmComes = filmWanted\("rock", lib, rendering\)\)\) return; void import\("\.\/film-rock\.js"\)/,
  );
  assert.match(
    source,
    /filmed \? lib\.filmSwitch\.afterOpening\( ?fetchFilm, \(\) => rock\.ready && lib\.filmSwitch\.openingOver\(/,
  );
  assert.equal(source.split("fetchFilm").length, 3, "nothing else fetches them");
});

test("the film's parts load one at a time, the next shot's first", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = createFilmTurns(500),
    log = [],
    piece = (name) => () => {
      log.push(name);
      return new Promise((resolve, reject) => Object.assign(ends, { [name]: { resolve, reject } }));
    },
    ends = {},
    wait = async (ms) => {
      t.mock.timers.tick(ms);
      await settle();
    };
  const rock = turn(piece("rock"));
  await wait(400);
  assert.deepEqual(log, [], "it leaves the next shot's own a moment to ask");
  const tree = turn(piece("tree"), true);
  await wait(0);
  assert.deepEqual(log, ["tree"]);
  await wait(5000);
  assert.deepEqual(log, ["tree"], "nothing starts beside it");
  const late = turn(piece("late"), true);
  ends.tree.reject(new Error("offline"));
  await assert.rejects(tree, /offline/);
  await wait(0);
  assert.deepEqual(log, ["tree", "late"], "a failure holds nobody up");
  ends.late.resolve(1);
  assert.equal(await late, 1);
  await wait(500);
  assert.deepEqual(log, ["tree", "late", "rock"]);
  ends.rock.resolve(2);
  assert.equal(await rock, 2);
});

test("the stacks load at once, wherever the tour is", async () => {
  const r = rig();
  r.owner.setActive(false);
  r.owner.take({ cut: true });
  await settle();
  assert.equal(r.calls(), 1, "asked for without a coast shot, or the shore, on screen");
  assert.equal(r.owner.status, "ready");
  assert.equal(r.sent.length, 7, "every map is on the card before it lands");
  assert.equal(r.owner.take({ cut: true }), false, "it stands with the shore alone");
  r.owner.dispose();
  assert.equal(r.freed.length, 9);
});

test("the stacks take their place only unseen and stand in the coast's shots alone", async () => {
  const r = rig();
  r.owner.setActive(true);
  await settle();
  r.mood.value = 1;
  assert.equal(r.owner.take({ eye: [0, 0, 0] }), false, "a coast shot is on screen");
  assert.equal(r.owner.take({ eye: [0.1, 0, 0] }), false);
  assert.equal(r.parent.children.length, 0);
  assert.equal(r.stand.visible, true);
  r.mood.value = 0;
  assert.equal(r.owner.take({ eye: [0.2, 0, 0] }), true, "another shot hides the change");
  assert.deepEqual([r.owner.status, r.landed, r.shadows()], ["landed", ["land"], 1]);
  assert.equal(r.stand.visible, true, "another shot keeps the page's stacks");
  assert.ok(r.parent.children.every((mesh) => !mesh.visible && mesh.castShadow));
  r.mood.value = 1;
  assert.equal(r.stand.visible, false);
  assert.ok(r.parent.children.every((mesh) => mesh.visible));
  r.owner.setActive(false);
  assert.equal(r.stand.visible, true);
  r.owner.dispose();
  assert.equal(r.parent.children.length, 0);
  assert.deepEqual(r.landed, ["land", "leave"]);
  assert.equal(r.freed.length, 9, "both meshes, their six maps and the shore are freed");
});

test("on a coast shot a cut or a jump of the eye lets the stacks land", async () => {
  for (const move of [{ cut: true }, { eye: [40, 0, 0] }]) {
    const r = rig();
    r.owner.setActive(true);
    r.mood.value = 1;
    r.owner.take({ eye: [0, 0, 0] });
    await settle();
    assert.equal(r.owner.take({ eye: [0, 0, 0] }), false);
    assert.equal(r.owner.take({ eye: [0, 0, 0], ...move }), true);
    r.owner.dispose();
  }
});

test("the stacks wait for their program to link before they can land", async () => {
  let done;
  const targets = [],
    r = rig({
      rendering: {
        camera: "camera",
        homeScene: "scene",
        composer: { readBuffer: "buffer" },
        compilePrograms: (renderer, batch, camera, scene, valid) => {
          assert.deepEqual(
            [batch.children.length, camera, scene, valid()],
            [2, "camera", "scene", true],
          );
          return new Promise((resolve) => (done = resolve));
        },
        renderer: {
          extensions: { has: () => true },
          getRenderTarget: () => null,
          setRenderTarget: (target) => targets.push(target),
          initTexture() {},
        },
      },
    });
  r.owner.setActive(true);
  await settle();
  assert.deepEqual([r.owner.status, targets], ["loading", ["buffer", null]]);
  assert.equal(r.owner.take({ cut: true }), false);
  done(true);
  await settle();
  assert.equal(r.owner.take({ cut: true }), true);
  assert.equal(r.parent.children.length, 2);
  r.owner.dispose();
});

test("stacks that wait for their cut link once more after a lost context", async () => {
  const links = [],
    renderer = {
      extensions: { has: () => true },
      getRenderTarget: () => null,
      setRenderTarget() {},
      initTexture() {},
      properties: {},
    },
    r = rig({
      rendering: {
        renderer,
        compilePrograms: (_, batch, camera, scene, valid) => {
          assert.deepEqual([batch.children.length, valid()], [2, true]);
          return new Promise((resolve) => links.push(resolve));
        },
      },
    });
  r.owner.setActive(true);
  await settle();
  links[0](true);
  await settle();
  // The renderer makes a new store as its context comes back.
  renderer.properties = {};
  assert.equal(r.owner.take({ cut: true }), false, "their programs went with the old one");
  assert.equal(r.owner.take({ cut: true }), false);
  assert.equal(links.length, 2, "linked again once");
  links[1](true);
  await settle();
  assert.equal(r.owner.take({ cut: true }), true);
  assert.equal(r.parent.children.length, 2);
  r.owner.dispose();
});

test("a load that fails is tried once more, then the page's stacks stand for good", async () => {
  const r = rig({ load: () => Promise.reject(new Error("offline")) });
  r.owner.setActive(true);
  r.mood.value = 1;
  await settle();
  for (let i = 0; i < 5; i++) {
    r.owner.take({ cut: true });
    await settle();
  }
  assert.equal(r.calls(), 2);
  assert.equal(r.owner.status, "failed");
  assert.equal(r.stand.visible, true);
});

test("a load that ends after its owner is gone frees what it brought", async () => {
  let finish;
  const r = rig({ load: () => new Promise((resolve) => (finish = resolve)) }),
    map = () => new Texture(),
    freed = [],
    rock = {
      stones: [{ geometry: new BufferGeometry(), maps: { coast: map(), day: map() } }],
      shore: map(),
    };
  rock.shore.addEventListener("dispose", () => freed.push("shore"));
  r.owner.setActive(true);
  await settle();
  r.owner.dispose();
  finish(rock);
  await settle();
  assert.deepEqual(freed, ["shore"]);
});

// A block read back as the card reads it.
function texel(data, across, x, y, stride = 16, offset = 0) {
  const at = ((y >> 2) * across + (x >> 2)) * stride + offset,
    [high, low] = [data[at], data[at + 1]],
    half = (y & 3) >> 1,
    bits = [2, 3, 4].reduce((sum, k, i) => sum | (data[at + half * 3 + k] << (i * 8)), 0),
    code = (bits >> (((y & 1) * 4 + (x & 3)) * 3)) & 7;
  return code === 0 || high === low
    ? high
    : code === 1
      ? low
      : ((8 - code) * high + (code - 1) * low) / 7;
}
const picture = (width, height, at) => ({ width, height, at, close() {} }),
  readRows = (image, y, count) => {
    const out = new Uint8ClampedArray(image.width * count * 4);
    for (let j = 0; j < count; j++)
      for (let i = 0; i < image.width; i++)
        out.set([...image.at(i, y + j), 255], (j * image.width + i) * 4);
    return out;
  };

test("only the small block at the big stack's foot loses its corners, and it stands lower", () => {
  const { at, reach, size } = FILM_ROCK.cube,
    points = [];
  for (let x = -2; x <= 2; x += 0.25)
    for (let y = -2; y <= 3; y += 0.25)
      for (let z = -2; z <= 2; z += 0.25) points.push(at[0] + x, at[1] + y, at[2] + z);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  const before = geometry.attributes.position.array.slice();
  chipBlock(geometry);
  const { array } = geometry.attributes.position;
  let moved = 0;
  for (let i = 0; i < array.length; i += 3) {
    const [x, y, z] = [0, 1, 2].map((k) => before[i + k] - at[k]);
    if (Math.hypot(x, z) > reach + 1e-4 || before[i + 1] > FILM_ROCK.cube.low + 1e-4) {
      assert.deepEqual([...array.slice(i, i + 3)], [...before.slice(i, i + 3)]);
      continue;
    }
    moved++;
    if (y > 0.5) assert.ok(array[i + 1] < before[i + 1], "its top is lower");
  }
  assert.ok(moved > 100);
  // A corner comes in by more than a side does.
  const drawn = (q) => {
    const one = new BufferGeometry();
    one.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(q.map((v, k) => at[k] + v * size[k])), 3),
    );
    chipBlock(one);
    return Math.hypot(...[0, 2].map((k) => (one.attributes.position.array[k] - at[k]) / size[k]));
  };
  assert.ok(drawn([1, 0, 1]) / Math.SQRT2 < drawn([1, 0, 0]));
});

test("the stacks take their tint Over the fault alone, at their own brightness", () => {
  const code = filmRockFragment({ pars: "", weather: "" }),
    line = code.split("\n").find((row) => row.startsWith("if(coastClouds>0.)c*="));
  assert.ok(line);
  const [shade, sun] = [...line.matchAll(/vec3\(([\d.]+),([\d.]+),([\d.]+)\)/g)].map((found) =>
    found.slice(1).map(Number),
  );
  for (const tint of [shade, sun])
    assert.ok(Math.abs(0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2] - 1) < 1e-3);
  assert.ok(shade[2] > shade[0] && sun[2] < sun[0], "a cool shade and a golden sun");
});

test("a packed block keeps its ends and every texel within half a step", () => {
  const src = Uint8Array.from({ length: 64 }, (_, i) => (i * 73) % 256),
    out = new Uint8Array(32);
  packBlocks(src, 8, 8, out, 0, 8);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const at = ((y >> 2) * 2 + (x >> 2)) * 8,
        step = (out[at] - out[at + 1]) / 7;
      assert.ok(Math.abs(texel(out, 2, x, y, 8) - src[y * 8 + x]) <= step / 2 + 0.01);
    }
  packBlocks(new Uint8Array(16).fill(77), 4, 4, out, 0, 8);
  assert.deepEqual([...out.slice(0, 8)], [77, 77, 0, 0, 0, 0, 0, 0]);
});

test("a stone's four pictures become three maps, both suns in one, down to the last copy", async () => {
  for (const blocks of [true, false]) {
    let slices = 0,
      clock = 0;
    const maps = await packLight(
      {
        coast: picture(16, 8, (x) => [x * 15, 0, 0]),
        day: picture(16, 8, (x, y) => [y * 30, 0, 0]),
        coastHue: picture(8, 4, () => [200, 150, 50]),
        dayHue: picture(8, 4, () => [255, 128, 64]),
      },
      { blocks, wait: async () => void slices++, read: readRows, now: () => (clock += 3) },
    );
    assert.ok(slices > 10, "the work leaves room between its slices");
    const { light, coastHue, dayHue } = maps,
      read = (map, x, y, c) =>
        blocks
          ? texel(map.mipmaps[0].data, map.image.width / 4, x, y, 16, c * 8)
          : map.mipmaps[0].data[(y * map.image.width + x) * 2 + c];
    assert.deepEqual(
      light.mipmaps.map(({ width, height }) => [width, height]),
      [
        [16, 8],
        [8, 4],
        [4, 2],
        [2, 1],
        [1, 1],
      ],
    );
    assert.ok(Math.abs(read(light, 9, 3, 0) - 135) < 4 && Math.abs(read(light, 9, 3, 1) - 90) < 8);
    assert.deepEqual(
      [0, 1].map((c) => read(coastHue, 3, 2, c)),
      [191, 64],
    );
    assert.deepEqual(
      [0, 1].map((c) => read(dayHue, 3, 2, c)),
      [128, 64],
    );
    assert.equal(light.generateMipmaps, false);
    const bytes = light.mipmaps[0].data.length;
    assert.equal(bytes, blocks ? 16 * 8 : 16 * 8 * 2);
  }
});

test("the stones' pictures are let go once packed, and all goes when the packing is called off", async () => {
  const mesh = await readFile(path.join(folder, "rock-hero.bin")),
    run = (options) => {
      let closed = 0;
      const load = loadFilmRock({
        fetcher: async () => new Response(mesh),
        loadImage: async () => ({ width: 4, height: 4, close: () => closed++ }),
        ...options,
      });
      return { load, closed: () => closed };
    };
  const kept = run({ pack: async () => ({ light: new Texture() }) });
  assert.equal((await kept.load).stones.length, 2);
  assert.equal(kept.closed(), 8, "all but the shore's, which the card is still to read");
  const off = run({
    pack: async () => {
      throw new Error("called off");
    },
  });
  await assert.rejects(off.load, /called off/);
  assert.ok(off.closed() >= 9);
});

test("the page's own stone is packed after the landing and changes over on a cut", async () => {
  const freed = [],
    map = (name) => {
      const texture = new Texture({ name });
      texture.addEventListener("dispose", () => freed.push(name));
      return texture;
    },
    swaps = [],
    packs = [];
  let maps = null;
  const r = rig({
    pageStone: { maps: () => maps, swap: (packed) => swaps.push(packed) },
    pack: async (images) => {
      packs.push(Object.keys(images));
      return { light: map("light"), coastHue: map("coastHue"), dayHue: map("dayHue") };
    },
  });
  r.owner.setActive(true);
  await settle();
  r.owner.take({ cut: true });
  await settle();
  assert.equal(packs.length, 0, "its maps are not here yet");
  maps = { coast: map("a"), coastHue: map("b"), day: map("c"), dayHue: map("d") };
  r.owner.take({ eye: [0, 0, 0] });
  await settle();
  r.owner.take({ eye: [0, 0, 0] });
  assert.deepEqual([packs, swaps.length], [[["coast", "coastHue", "day", "dayHue"]], 0]);
  r.owner.take({ eye: [0, 0, 0], cut: true });
  r.owner.take({ eye: [0, 0, 0], cut: true });
  assert.equal(swaps.length, 1);
  assert.deepEqual(Object.keys(swaps[0]), ["light", "coastHue", "dayHue"]);
  r.owner.dispose();
  assert.deepEqual(freed, ["light", "coastHue", "dayHue"]);
});

test("the sea's shader names nothing of the film's where it is left out, and gives way to its shore where it may load", () => {
  globalThis.location = { search: "?film=none" };
  const sea = createSea({ lib, clock: dripClock({ value: 0 }) });
  assert.doesNotMatch(sea.material.fragmentShader, /film(?!Limit\b)/i);
  assert.equal(sea.material.uniforms.filmShore, undefined);
  assert.match(sea.material.fragmentShader, /if\(coastStudy>\.5&&se<[\d.]+\)\{vec2 dw=/);
  sea.dispose();
  globalThis.location = { search: "?film=rock" };
  try {
    const film = createSea({ lib, clock: dripClock({ value: 0 }) });
    assert.match(film.material.fragmentShader, /texture2D\(filmShore,/);
    // The stone's image is met by the ripples' own ray, so it breaks up with them, and every
    // number of the film's reached the shader.
    assert.match(film.material.fragmentShader, /vec3 Rt=filmRay;/);
    // What a ripple opens in it is the sky: the page's own shaded rock must not fill it first.
    assert.match(film.material.fragmentShader, /if\(bs>0\.&&filmOutside>0\.\)\{ha=mix/);
    assert.match(film.material.fragmentShader, /filmRay\.xz\+=across\*/);
    // The foam's lace is averaged along the pixel's long footprint, by the sea and the stone's
    // foot with one function, and heaps up in every pocket.
    assert.match(film.material.fragmentShader, /for\(int i=0;i<4;i\+\+\)\{vec2 at=p\+al\*/);
    assert.equal(
      film.material.fragmentShader.split("pocket=max(pocket,").length - 1,
      FILM_SHORE.foam.pockets.length,
    );
    // It climbs, spreads and is carried by the swell's own phase, never by a surge that starts
    // again at each crest (a jump all along the waterline at once).
    const lap = filmLapGlsl();
    assert.match(lap, /reach=mix\([^\n]*\n?[^;]*wash\)/);
    assert.match(lap, /q=at-slosh\+/);
    assert.doesNotMatch(lap, /fract|seaWash|seaSurge/);
    // Stone the film's water bares under its level stands wet: foam painted there by its place
    // alone would hang down the wall in bars. The page's own swell keeps its lap.
    const foot = filmRockFragment({ pars: "", weather: "" });
    assert.match(foot, /filmLap\(c,vW\.xz,-4\.\*max\(hs,0\.\)\+3\.5\*tidal\*max\(-hs,0\.\),/);
    // Each stack's hit yields inside the page's own outline.
    assert.equal(
      film.material.fragmentShader.split("+filmOutside);if(sc>bs)").length - 1,
      STACKS.list.length,
    );
    // Laid into the page's own sea text, each at its place: the mirror's stone, and the drifting
    // foam, kept to the page's outlines past the film's field.
    assert.match(film.material.fragmentShader, /ss=seaSun,filmBs=bs;/);
    assert.match(film.material.fragmentShader, /\{bs=filmBs;rockHides=max\(rockHides,bs\);/);
    assert.match(
      film.material.fragmentShader,
      /near=min\(\(filmShoreOn\*coastStudy>\.5\?filmFrom:se\)\//,
    );
    // The page's own trails behind its stacks give way once the film's shore stands.
    assert.match(
      film.material.fragmentShader,
      /if\(coastStudy>\.5&&filmShoreOn<\.5&&se<[\d.]+\)\{vec2 dw=/,
    );
    // The film's own sea meets the film's stacks by the same shore, and never draws those trails.
    const { shore, stone } = filmSeaParts(film.material.fragmentShader, SEA, true);
    assert.equal(stone, true);
    assert.match(shore, /if\(filmShoreOn\*coastStudy>\.5\)\{filmFrom=se;/);
    assert.doesNotMatch(shore, /vec2 dw=/);
    const alone = filmSeaParts(sea.material.fragmentShader).shore;
    assert.doesNotMatch(alone, /filmShoreOn|vec2 dw=/, "nor beside the page's own");
    assert.doesNotMatch(film.material.fragmentShader, /\$\{|undefined|NaN/);
    assert.equal(film.material.uniforms.filmShore, FILM_SHORE.uniforms.filmShore);
    // The sea and the stone change from the low sun to the bay's at one height.
    assert.deepEqual(FILM_SHORE.low, FILM_ROCK.low);
    film.dispose();
  } finally {
    delete globalThis.location;
  }
});
