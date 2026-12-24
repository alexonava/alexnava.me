import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir, stat } from "node:fs/promises";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector4 } from "three";
import {
  createFilmTree,
  decodeFilmTree,
  FILM_TREE,
  FILM_TREE_PICTURES,
  filmRetoneGLSL,
} from "../src/scene/film-tree.js";
import { FILM_TONE, filmExposure, SHOT_LOOK_DEFAULT } from "../src/scene/film-light.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";

const SHOTS = Object.values(DIRECTED_SHOTS).flat();
const folder = new URL("../images/film/", import.meta.url);
const file = async (name) => {
  const bytes = await readFile(new URL(name, folder));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

test("the film tree's file decodes to one whole tree at the page's height", async () => {
  const geometry = await decodeFilmTree(await file("tree.bin"), 22),
    { position, uv } = geometry.attributes;
  assert.ok(geometry.index.count / 3 <= 140000, `${geometry.index.count / 3} triangles`);
  assert.ok(geometry.index.count / 3 > 100000);
  assert.equal(uv.count, position.count);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  assert.ok(Math.abs(max.y - min.y - 22) < 0.2, `${max.y - min.y} high`);
  const seen = new Uint8Array(position.count);
  for (const corner of geometry.index.array) seen[corner] = 1;
  assert.ok(seen.every(Boolean), "every point is used");
});

test("a damaged film tree file is refused, never drawn", async () => {
  const whole = await file("tree.bin");
  await assert.rejects(decodeFilmTree(new ArrayBuffer(8)), /Not a film tree/);
  await assert.rejects(decodeFilmTree(whole.slice(100)), /Not a film tree/);
  const counts = whole.slice(0);
  new DataView(counts).setUint32(4, 9e6, true);
  await assert.rejects(decodeFilmTree(counts), /out of range/);
  await assert.rejects(decodeFilmTree(whole.slice(0, whole.byteLength >> 1)));
});

test("each picture names a real shot, ships all its files and stays in the film tree's budget", async () => {
  const names = SHOTS.map((shot) => shot.name),
    shipped = await readdir(folder),
    wanted = ["tree.bin"];
  for (const [shot, { file: name, top, red, blue, flame }] of Object.entries(FILM_TREE_PICTURES)) {
    assert.ok(names.includes(shot), shot);
    assert.ok(top > 0 && red[0] < red[1] && blue[0] < blue[1], shot);
    wanted.push(`${name}-y.webp`, `${name}-c.webp`, ...(flame ? [`${name}-f.webp`] : []));
  }
  assert.deepEqual(shipped.sort(), wanted.sort());
  let total = 0;
  for (const name of shipped) total += (await stat(new URL(name, folder))).size;
  assert.ok(total <= FILM_TREE.budget, `${total} bytes; the budget is ${FILM_TREE.budget}`);
});

// The emitted GLSL, run as JavaScript on greys: the shot's own curve then shows the wood at the
// level the pictures' curve gives it.
test("the wood shows the same tones whatever the shot's own curve is", () => {
  assert.match(filmRetoneGLSL(FILM_TONE), /vec3 filmRetone\(vec3 x\)/);
  const curve = (l, contrast, mid) => l ** contrast / (l ** contrast + mid),
    [exposure, contrast, mid] = FILM_TREE.tone;
  for (const shot of SHOTS) {
    const tone = shot.look?.tone ?? SHOT_LOOK_DEFAULT.tone,
      uTone = new Vector4(filmExposure() * tone[0], tone[1], tone[2], 1);
    for (const light of [0.01, 0.05, 0.2, 0.6, 1.4]) {
      const wanted = curve(light * filmExposure() * exposure, contrast, mid),
        m = ((uTone.z * wanted) / Math.max(1 - wanted, 1e-4)) ** (1 / uTone.y);
      assert.ok(Math.abs(curve(m, uTone.y, uTone.z) - wanted) < 1e-6, shot.name);
    }
  }
});

test("without its files the film tree leaves the page's own tree drawn", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  try {
    const root = new Group(),
      own = new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
      failures = [];
    own.name = "meshy-tree";
    root.add(own);
    const film = createFilmTree({
      renderer: { initTexture: () => assert.fail("nothing to upload") },
      lib: {
        breeze: { value: new Vector4() },
        exposure: filmExposure(),
        sway: "",
        tone: FILM_TONE,
        toneUniform: { value: new Vector4() },
        treeHeight: 22,
      },
      onError: (error) => failures.push(error),
    });
    assert.equal(await film.ready, false);
    assert.equal(failures.length, 1);
    assert.equal(film.show("Portrait", { root }), false);
    assert.equal(own.material.visible, true);
    film.dispose();
    film.dispose();
  } finally {
    globalThis.fetch = realFetch;
  }
});
