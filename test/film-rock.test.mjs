import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BufferAttribute, BufferGeometry, Object3D, Texture } from "three";
import { createFilmRock, FILM_ROCK, unpackFilmRock } from "../src/scene/film-rock.js";
import { filmPart } from "../src/scene/film-switch.js";
import { dripClock } from "../src/scene/terrain-build.js";
import { createSea, FILM_SHORE } from "../src/scene/ocean.js";

const lib = {
  MIST_UNIFORMS: {},
  RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
  FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
  SLATE_TEXT_GUARD: "",
  MIST_PARS: "",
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
      kind = name.endsWith(".bin") ? "mesh" : name === "rock-shore.webp" ? "shore" : "light";
    if (!name.startsWith("rock-")) continue;
    assert.ok(size <= FILM_ROCK.maxBytes[kind], `${name} is ${size} bytes`);
    if (!name.endsWith("-1024.webp")) high += size;
  }
  assert.ok(high <= 6.5 * 1024 * 1024, `the high tier downloads ${high} bytes`);
});

for (const [name, faces] of [
  ["rock-hero.bin", 57588],
  ["rock-side.bin", 41000],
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
        coast: watch(`${name} coast`, new Texture()),
        day: watch(`${name} day`, new Texture()),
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

test("the stacks load after the opening, land on a cut and stand in the coast's shots alone", async () => {
  const r = rig();
  r.owner.setActive(true);
  r.owner.take({ revealed: false, cut: true });
  await settle();
  assert.equal(r.calls(), 0, "nothing before the opening is revealed");
  r.owner.take({ revealed: true });
  await settle();
  assert.equal(r.calls(), 1);
  assert.equal(r.sent.length, 5, "every map is on the card before the cut");
  assert.equal(r.owner.take({ revealed: true, running: true, cut: false }), false);
  assert.equal(r.parent.children.length, 0);
  assert.equal(r.stand.visible, true);
  assert.equal(r.owner.take({ revealed: true, running: true, cut: true }), true);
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
  assert.equal(r.freed.length, 7, "both meshes, their four maps and the shore are freed");
});

test("a load that fails is tried once more, then the page's stacks stand for good", async () => {
  const r = rig({ load: () => Promise.reject(new Error("offline")) });
  r.owner.setActive(true);
  r.mood.value = 1;
  for (let i = 0; i < 5; i++) {
    r.owner.take({ revealed: true, cut: true });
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
      stones: [{ geometry: new BufferGeometry(), coast: map(), day: map() }],
      shore: map(),
    };
  rock.shore.addEventListener("dispose", () => freed.push("shore"));
  r.owner.setActive(true);
  r.owner.take({ revealed: true });
  await settle();
  r.owner.dispose();
  finish(rock);
  await settle();
  assert.deepEqual(freed, ["shore"]);
});

test("without the switch the sea's shader names nothing of the film's", () => {
  const sea = createSea({ lib, clock: dripClock({ value: 0 }) });
  assert.doesNotMatch(sea.material.fragmentShader, /film/i);
  assert.equal(sea.material.uniforms.filmShore, undefined);
  sea.dispose();
  globalThis.location = { search: "?film=rock" };
  try {
    const film = createSea({ lib, clock: dripClock({ value: 0 }) });
    assert.match(film.material.fragmentShader, /texture2D\(filmShore,/);
    assert.equal(film.material.uniforms.filmShore, FILM_SHORE.uniforms.filmShore);
    film.dispose();
  } finally {
    delete globalThis.location;
  }
});
