import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BufferAttribute, BufferGeometry, Object3D, Texture } from "three";
import { createFilmRock, FILM_ROCK, unpackFilmRock } from "../src/scene/film-rock.js";
import { afterOpening, FILM_WAIT, filmPart, openingOver } from "../src/scene/film-switch.js";
import { dripClock } from "../src/scene/terrain-build.js";
import { createSea, FILM_SHORE, STACKS } from "../src/scene/ocean.js";
import { flat } from "./support/code.mjs";

const lib = {
  MIST_UNIFORMS: {},
  RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
  FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
  SLATE_TEXT_GUARD: "",
  MIST_PARS: "",
  HIGHLIGHT_GLSL: "",
};
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "images", "film"),
  tick = () => new Promise((resolve) => setImmediate(resolve)),
  settle = async (turns = 12) => {
    for (let i = 0; i < turns; i++) await tick();
  };

test("the film's switch is off unless the address names the part", () => {
  for (const search of ["", "?film=", "?film=rocks", "?film=tree", "?rock=1", "?view=film"])
    assert.equal(filmPart("rock", search), false, search);
  for (const search of ["?film=rock", "?film=tree,rock", "?tour=0&film=all"])
    assert.equal(filmPart("rock", search), true, search);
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
    if (!name.endsWith("-1024.webp")) high += size;
  }
  assert.ok(high <= 6.5 * 1024 * 1024, `the high tier downloads ${high} bytes`);
});

for (const [name, faces] of [
  ["rock-hero.bin", 57487],
  ["rock-side.bin", 44993],
])
  test(`${name} unpacks to whole triangles standing in the sea`, async () => {
    const file = await readFile(path.join(folder, name)),
      buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
      geometry = await unpackFilmRock(buffer),
      { position, uv } = geometry.attributes,
      index = geometry.index.array;
    assert.equal(index.length, faces * 3);
    assert.equal(uv.count, position.count);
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

function rig({ load } = {}) {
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
          ["coast", "coastHue", "day", "dayHue"].map((map) => [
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

test("the stacks' script and files both wait for the opening's end", async () => {
  const source = flat(
    await readFile(path.join(folder, "..", "..", "src", "scene", "ocean.js"), "utf8"),
  );
  assert.equal(source.split('import("./film-rock.js")').length, 2);
  assert.match(source, /const fetchFilm = \(\) => void import\("\.\/film-rock\.js"\)/);
  assert.match(source, /filmPart\("rock"\) \? afterOpening\(fetchFilm, \(\) => openingOver\(/);
  assert.equal(source.split("fetchFilm").length, 3, "nothing else fetches them");
});

test("the stacks load at once, wherever the tour is", async () => {
  const r = rig();
  r.owner.setActive(false);
  r.owner.take({ cut: true });
  await settle();
  assert.equal(r.calls(), 1, "asked for without a coast shot, or the shore, on screen");
  assert.equal(r.owner.status, "ready");
  assert.equal(r.sent.length, 9, "every map is on the card before it lands");
  assert.equal(r.owner.take({ cut: true }), false, "it stands with the shore alone");
  r.owner.dispose();
  assert.equal(r.freed.length, 11);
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
  assert.equal(r.freed.length, 11, "both meshes, their eight maps and the shore are freed");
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

test("without the switch the sea's shader names nothing of the film's", () => {
  const sea = createSea({ lib, clock: dripClock({ value: 0 }) });
  assert.doesNotMatch(sea.material.fragmentShader, /film(?!Limit\b)/i);
  assert.equal(sea.material.uniforms.filmShore, undefined);
  sea.dispose();
  globalThis.location = { search: "?film=rock" };
  try {
    const film = createSea({ lib, clock: dripClock({ value: 0 }) });
    assert.match(film.material.fragmentShader, /texture2D\(filmShore,/);
    // The stone's image is met by the ripples' own ray, so it breaks up with them, and every
    // number of the film's reached the shader.
    assert.match(film.material.fragmentShader, /vec3 Rt=filmRay;/);
    // The foam's lace is averaged along the pixel's long footprint, by the sea and the stone's
    // foot with one function, and heaps up in every pocket.
    assert.match(film.material.fragmentShader, /for\(int i=0;i<4;i\+\+\)\{vec2 at=p\+al\*/);
    assert.equal(
      film.material.fragmentShader.split("pocket=max(pocket,").length - 1,
      FILM_SHORE.foam.pockets.length,
    );
    // Each stack's hit yields inside the page's own outline.
    assert.equal(
      film.material.fragmentShader.split("+filmOutside);if(sc>bs)").length - 1,
      STACKS.list.length,
    );
    assert.doesNotMatch(film.material.fragmentShader, /\$\{|undefined|NaN/);
    assert.equal(film.material.uniforms.filmShore, FILM_SHORE.uniforms.filmShore);
    // The sea and the stone change from the low sun to the bay's at one height.
    assert.deepEqual(FILM_SHORE.low, FILM_ROCK.low);
    film.dispose();
  } finally {
    delete globalThis.location;
  }
});
