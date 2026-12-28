import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir, stat } from "node:fs/promises";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture, Vector4 } from "three";
import {
  createFilmTree,
  decodeFilmTree,
  FILM_TREE,
  FILM_TREE_PHONE_PICTURES,
  FILM_TREE_PICTURES,
  FILM_TREE_SETS,
  filmRetoneGLSL,
} from "../src/scene/film-tree.js";
import { FILM_TONE, filmExposure, SHOT_LOOK_DEFAULT } from "../src/scene/film-light.js";
import { PLAIN_SHOTS } from "../src/scene/plain-ground.js";
import { FILM_TREE_PHONE_SHOTS, FILM_TREE_SHOTS } from "../src/scene/film-switch.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";

const SHOTS = Object.values(DIRECTED_SHOTS).flat();
const folder = new URL("../images/film/", import.meta.url);
const file = async (name) => {
  const bytes = await readFile(new URL(name, folder));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

const KINDS = [
  { kind: "film", shots: FILM_TREE_SHOTS, stands: 0.1, bakes: 0.02 },
  // An upright phone sees less of the wood, and each still covers nearly all it sees.
  { kind: "phone", shots: FILM_TREE_PHONE_SHOTS, stands: 0.05, bakes: 0.02 },
];
for (const { kind, shots, stands, bakes } of KINDS)
  test(`the ${kind}'s tree file decodes to one whole tree at the page's height`, async () => {
    const { mesh, shares, pictures } = FILM_TREE_SETS[kind];
    assert.equal(shots.length, shares);
    let slices = 0,
      clock = 0;
    const geometry = await decodeFilmTree(await file(mesh), 22, {
        shares,
        wait: async () => void slices++,
        now: () => (clock += 1),
      }),
      { position, uv, share, face } = geometry.attributes;
    assert.ok(geometry.index.count / 3 <= 140000, `${geometry.index.count / 3} triangles`);
    assert.ok(geometry.index.count / 3 > 100000);
    assert.equal(uv.count, position.count);
    // Every shot shows its still on much of the wood, and the baked light on some of it.
    assert.equal(share.count, position.count);
    assert.equal(share.itemSize, FILM_TREE.shares);
    shots.forEach((shot, k) => {
      const { lens } = pictures[shot],
        row = (i, r) =>
          (lens[r] * position.getX(i) +
            lens[r + 1] * position.getY(i) +
            lens[r + 2] * position.getZ(i)) /
            22 +
          lens[r + 3];
      let still = 0,
        baked = 0,
        outside = 0;
      for (let i = 0; i < share.count; i++) {
        const shown = share.array[i * share.itemSize + k];
        if (shown === 255) still++;
        if (shown === 0) {
          baked++;
          continue;
        }
        // Wood that shows the still stands before its lens and inside its picture.
        const w = row(i, 8),
          u = row(i, 0) / w,
          v = row(i, 4) / w;
        if (!(w > 0 && u > 0 && u < 1 && v > 0 && v < 1)) outside++;
      }
      assert.equal(outside, 0, shot);
      assert.ok(
        still > share.count * stands && baked > share.count * bakes,
        `${shot} ${still} ${baked}`,
      );
    });
    assert.ok(slices > 20, "the unpacking leaves room between its slices");
    const { center, radius } = geometry.boundingSphere;
    for (let i = 0; i < position.count; i++)
      assert.ok(
        Math.hypot(
          position.getX(i) - center.x,
          position.getY(i) - center.y,
          position.getZ(i) - center.z,
        ) <=
          radius + 1e-4,
      );
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    assert.ok(Math.abs(max.y - min.y - 22) < 0.2, `${max.y - min.y} high`);
    const seen = new Uint8Array(position.count);
    for (const corner of geometry.index.array) seen[corner] = 1;
    assert.ok(seen.every(Boolean), "every point is used");
    // Every point faces some way, and points at one place face the same way.
    assert.equal(face.count, position.count);
    assert.ok(face.normalized);
    const ways = new Map();
    let apart = 0;
    for (let i = 0; i < position.count; i++) {
      const way = [face.array[i * 4], face.array[i * 4 + 1], face.array[i * 4 + 2]],
        place = [position.getX(i), position.getY(i), position.getZ(i)].join();
      assert.ok(Math.abs(Math.hypot(...way) - 127) < 2 || Math.hypot(...way) === 0);
      if (ways.has(place) && ways.get(place) !== way.join()) apart++;
      ways.set(place, way.join());
    }
    assert.equal(apart, 0);
    assert.ok(ways.size < position.count, "the pictures' seams share their places");
  });

test("the phone's tree is the film's own tree, point for point in place", async () => {
  const [film, phone] = await Promise.all(
      KINDS.map(async ({ kind }) => {
        const { mesh, shares } = FILM_TREE_SETS[kind];
        return decodeFilmTree(await file(mesh), 22, { shares });
      }),
    ),
    places = ({ attributes: { position } }) => {
      const seen = new Set();
      for (let i = 0; i < position.count; i++)
        seen.add([position.getX(i), position.getY(i), position.getZ(i)].join());
      return seen;
    },
    [ours, theirs] = [places(phone), places(film)];
  assert.equal(phone.index.count, film.index.count);
  assert.equal(ours.size, theirs.size);
  assert.ok([...ours].every((place) => theirs.has(place)));
});

test("the phone's shots are framed from where their pictures were made", () => {
  for (const [name, picture] of Object.entries(FILM_TREE_PHONE_PICTURES)) {
    const shot = SHOTS.find((entry) => entry.name === name);
    assert.ok(shot, name);
    if (shot.phone) assert.equal(shot.phone.azimuth ?? shot.azimuth, picture.azimuth, name);
  }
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
    shipped = (await readdir(folder)).filter((name) => !/^(?:rock|water|phone)-/.test(name)),
    wanted = ["tree.bin", "tree-mirror.webp"];
  assert.equal(FILM_TREE_SHOTS.length, FILM_TREE.shares);
  assert.deepEqual(Object.keys(FILM_TREE_PICTURES).sort(), [...FILM_TREE_SHOTS].sort());
  for (const [shot, picture] of Object.entries(FILM_TREE_PICTURES)) {
    const { file: name, top, red, blue, flame } = picture;
    assert.ok(names.includes(shot), shot);
    for (const kind of ["s", "d", "y", "c", ...(flame ? ["g", "f"] : [])])
      wanted.push(`${name}-${kind}.webp`);
  }
  assert.deepEqual(shipped.sort(), wanted.sort());
  let total = 0;
  for (const name of shipped) total += (await stat(new URL(name, folder))).size;
  assert.ok(total <= FILM_TREE.budget, `${total} bytes; the budget is ${FILM_TREE.budget}`);
});

test("a phone's set ships all its files, and no other, inside its own budget", async () => {
  const { mesh, pictures, mirror, whole, budget } = FILM_TREE_SETS.phone,
    shipped = (await readdir(folder)).filter((name) => name.startsWith("phone-"));
  assert.deepEqual(Object.keys(pictures), [...FILM_TREE_PHONE_SHOTS]);
  assert.deepEqual([mirror, whole], [null, false]);
  assert.deepEqual(
    shipped.sort(),
    [
      mesh,
      ...Object.values(pictures).flatMap(({ file: name }) =>
        ["s", "d", "y", "c"].map((kind) => `${name}-${kind}.webp`),
      ),
    ].sort(),
  );
  let total = 0;
  for (const name of shipped) total += (await stat(new URL(name, folder))).size;
  assert.ok(total <= budget, `${total} bytes; the budget is ${budget}`);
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

const settle = async (turns = 40) => {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
};
// A page's tree, a card that counts, and a network that answers (or `fails`, by name).
async function rig(t, { fails = () => false, kind = "film" } = {}) {
  const set = FILM_TREE_SETS[kind],
    mesh = await file(set.mesh),
    onCard = [],
    asked = [],
    sent = [],
    linked = [],
    failures = [],
    losses = [],
    materials = new Set(),
    real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  globalThis.fetch = async (url) => {
    const name = url.split("/").pop();
    asked.push(name);
    if (fails(name)) return { ok: false, status: 404 };
    return { ok: true, arrayBuffer: async () => mesh.slice(0), blob: async () => ({ name }) };
  };
  globalThis.createImageBitmap = async ({ name }) => ({ name, width: 4, height: 4, close() {} });
  t.after(() => Object.assign(globalThis, real));
  const root = new Group(),
    map = new Texture(),
    own = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map })),
    canvas = new EventTarget(),
    freed = [];
  own.name = "meshy-tree";
  root.add(own);
  map.addEventListener("dispose", () => freed.push("map"));
  own.geometry.addEventListener("dispose", () => freed.push("mesh"));
  const film = createFilmTree({
    renderer: { domElement: canvas, initTexture: (texture) => sent.push(texture) },
    set,
    onCard: () => onCard.push(sent.length),
    frame: (next) => setImmediate(next),
    link: async ({ material }) => {
      linked.push(material.name);
      materials.add(material);
    },
    lib: {
      breeze: { value: new Vector4() },
      exposure: filmExposure(),
      shots: kind === "phone" ? FILM_TREE_PHONE_SHOTS : FILM_TREE_SHOTS,
      sway: "",
      tone: FILM_TONE,
      toneUniform: { value: new Vector4() },
      treeHeight: 22,
    },
    onError: (error) => failures.push(error),
    onLost: () => losses.push(1),
  });
  return {
    film,
    onCard,
    tree: { root, lanternFlicker: 1 },
    own,
    map,
    canvas,
    asked,
    sent,
    linked,
    failures,
    losses,
    freed,
    linkedMaps: () =>
      [...materials].flatMap(({ uniforms }) => Object.values(uniforms).map(({ value }) => value)),
  };
}
const until = async (test) => {
  for (let i = 0; i < 400 && !test(); i++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(test());
};

test("the film tree fetches a shot's pictures only as that shot comes near, and stands in no other", async (t) => {
  const { film, tree, own, asked, sent, linked } = await rig(t);
  film.near(["The broken coast"]);
  await settle();
  assert.deepEqual(asked, [], "no shot of the tree is near");
  film.near(["Portrait"]);
  film.near(["Portrait"]);
  await until(() => film.shots.length === 1);
  assert.deepEqual(asked.sort(), [
    "portrait-c.webp",
    "portrait-d.webp",
    "portrait-s.webp",
    "portrait-y.webp",
    "tree-mirror.webp",
    "tree.bin",
  ]);
  assert.equal(sent.length, 5);
  assert.deepEqual(linked, ["FilmTree", "FilmTreeFlame"], "both programs before it shows");
  assert.equal(film.shown, null, "it waits for a cut");
  assert.equal(film.show("Close-up", tree), false, "this shot's pictures are not here");
  assert.equal(own.layers.mask, 1);
  assert.equal(film.mirror, null);
  assert.equal(film.show("Portrait", tree), true);
  assert.equal(own.layers.mask, 0, "the page's tree is drawn no more");
  assert.equal(film.mirror?.image.name, "tree-mirror.webp");
  assert.equal(film.show("The falls", tree), true);
  assert.equal(own.layers.mask, 1);
  assert.equal(film.mirror, null);
  film.dispose();
  film.dispose();
  assert.equal(own.children.length, 0);
});

test("a shot's front light falls on the film tree where the page's tree takes it, and in no other shot", async (t) => {
  const { film, tree } = await rig(t),
    fill = SHOTS.find((shot) => shot.name === "Close-up").fill;
  film.near(["Portrait"]);
  await until(() => film.shots.length === 1);
  film.near(["Close-up"]);
  await until(() => film.shots.length === 2);
  const shown = () => {
    let uniforms;
    tree.root.traverse(
      (part) => (uniforms = part.material?.uniforms?.uFront ? part.material.uniforms : uniforms),
    );
    return uniforms;
  };
  assert.ok(film.show("Close-up", tree, fill));
  const { uFront, uFrontWay } = shown(),
    way = uFrontWay.value;
  assert.ok(uFront.value.x > 0.5 && uFront.value.z < uFront.value.x);
  assert.ok(Math.abs(Math.hypot(way.x, way.y, way.z) - 1) < 1e-6);
  assert.ok(Math.abs(way.x / way.z - fill.at[0] / fill.at[2]) < 1e-6, "the shot's own way");
  film.show("Portrait", tree);
  assert.equal(shown().uFront.value.length(), 0);
  // Only the shots that have such a light ask for it.
  for (const shot of SHOTS)
    assert.equal(
      Boolean(FILM_TREE_PICTURES[shot.name]?.front),
      Boolean(shot.fill && FILM_TREE_PICTURES[shot.name]),
      shot.name,
    );
  film.dispose();
});

test("the page's tree leaves the card once no shot needs it, and comes back for the walk", async (t) => {
  const { film, tree, own, map, sent, freed } = await rig(t);
  film.near(FILM_TREE_SHOTS.slice(0, 3));
  await until(() => film.shots.length === 3);
  film.show("Portrait", tree);
  assert.deepEqual(freed, [], "Root and lantern still draws the page's tree");
  film.near(FILM_TREE_SHOTS);
  await until(() => film.shots.length === 4);
  film.show("Close-up", tree);
  assert.deepEqual(freed, ["map", "mesh"]);
  sent.length = 0;
  film.giveBack();
  film.giveBack();
  assert.deepEqual(sent, [map], "its maps go ahead of it, once");
  assert.equal(film.show(null, tree), true);
  assert.equal(own.layers.mask, 1);
  assert.equal(film.shown, null);
});

test("without a file the film tree leaves the page's own tree drawn, and asks twice at most", async (t) => {
  const { film, tree, own, asked, failures } = await rig(t, {
    fails: (name) => name === "tree.bin" || name === "close-y.webp",
  });
  for (let i = 0; i < 4; i++) {
    film.near(["Portrait"]);
    await settle();
  }
  // The mesh is every shot's: no other shot asks for it again either.
  film.near(["Close-up", "Lantern study", "Root and lantern", "Portrait"]);
  await settle();
  assert.deepEqual(asked, ["tree.bin", "tree.bin"]);
  assert.equal(failures.length, 2);
  assert.equal(film.show("Portrait", tree), false);
  assert.equal(own.layers.mask, 1);
});

test("a lost context gives the page its own tree until the film's is on the card again", async (t) => {
  const { film, tree, own, canvas, asked, failures, freed, losses, linkedMaps } = await rig(t),
    lose = () => canvas.dispatchEvent(new Event("webglcontextlost")),
    restore = () => canvas.dispatchEvent(new Event("webglcontextrestored"));
  film.near(FILM_TREE_SHOTS.slice(0, 2));
  await until(() => film.shots.length === 2);
  film.show("Portrait", tree);
  assert.ok(film.mirror);
  for (let time = 1; time < 4; time++) {
    lose();
    assert.equal(losses.length, time);
    assert.equal(own.layers.mask, 1);
    assert.deepEqual(
      [film.shots, film.mirror, film.shown, own.children.length],
      [[], null, null, 0],
    );
    assert.equal(film.show("Portrait", tree), false);
    asked.length = 0;
    film.near(["Portrait"]);
    await settle();
    assert.deepEqual(asked, [], "nothing is sent to a lost context");
    assert.equal(
      linkedMaps().filter((map) => map?.isTexture).length,
      0,
      "no map let go stays with a program",
    );
    restore();
    film.near(["Portrait"]);
    await until(() => film.shots.length === 1);
    assert.equal(asked.length, 6, "its mesh, the mirror and the shot's four");
    assert.equal(film.show("Portrait", tree), true, "on the next cut it stands again");
    assert.equal(own.layers.mask, 0);
  }
  assert.deepEqual([failures, freed.length], [[], 6], "the page's tree starts anew each time");
  film.dispose();
  lose();
  assert.equal(losses.length, 3, "nothing listens once it is gone");
});

test("a piece of the film tree that a lost context breaks off comes whole, and is no failure", async (t) => {
  let broken = false;
  const { film, tree, canvas, asked, failures } = await rig(t, {
    fails: (name) => broken && name === "close-y.webp",
  });
  for (let time = 0; time < 3; time++) {
    film.near(["Portrait"]);
    await settle(1 + time);
    canvas.dispatchEvent(new Event("webglcontextlost"));
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    assert.deepEqual([film.shots, failures], [[], []]);
  }
  // The page asks each frame.
  await until(() => {
    film.near(["Portrait"]);
    return film.shots.length === 1;
  });
  assert.deepEqual(failures, []);
  assert.equal(film.show("Portrait", tree), true);
  // A file that fails is still asked for twice at most, whatever the context does.
  broken = true;
  asked.length = 0;
  for (let time = 0; time < 4; time++) {
    const before = failures.length;
    film.near(["Close-up"]);
    await (time < 2 ? until(() => failures.length > before) : settle());
    canvas.dispatchEvent(new Event("webglcontextlost"));
    canvas.dispatchEvent(new Event("webglcontextrestored"));
  }
  assert.equal(asked.filter((name) => name === "close-y.webp").length, 2);
  film.dispose();
});

test("a phone's set stands in its own two shots, from the side it was baked for, beside the page's tree", async (t) => {
  const { film, tree, own, asked, sent, linked, freed, onCard } = await rig(t, { kind: "phone" }),
    from = (shot) => FILM_TREE_PHONE_PICTURES[shot].azimuth;
  film.near(["Lantern study", "Root and lantern"]);
  await settle();
  assert.deepEqual(asked, [], "the lantern's shots keep the page's tree");
  film.near(["Portrait"]);
  await until(() => film.shots.length === 1);
  film.near(["Close-up"]);
  await until(() => film.shots.length === 2);
  assert.ok(asked.every((name) => name.startsWith("phone-")));
  assert.equal(new Set(asked).size, 9);
  assert.equal(sent.length, 8, "no mirror sheet: the plain keeps the page's own");
  assert.deepEqual(linked, ["FilmTree"], "no flame's program");
  assert.deepEqual(onCard, [0, 1, 2, 3, 4, 5, 6, 7], "told before each picture");
  for (const shot of FILM_TREE_PHONE_SHOTS) {
    assert.equal(film.show(shot, tree, null, from(shot) - 12), false, "framed from elsewhere");
    assert.equal(film.show(shot, tree), false, "from who knows where");
    assert.equal(own.layers.mask, 1);
    assert.equal(film.show(shot, tree, null, from(shot)), true);
    assert.equal(own.layers.mask, 0);
    assert.equal(film.mirror, null);
    assert.equal(film.show("The falls", tree, null, 0), true);
  }
  assert.equal(onCard.length, 10, "and before the first frame of each");
  assert.deepEqual(freed, [], "the lantern's shots still draw the page's tree");
  film.dispose();
});

test("Root and lantern's wood and ground keep the light its pictures were baked with", () => {
  // Read from the still as its picture was packed (docs/ASSETS.md, "Film tree"): a number of an older
  // picture still draws a tree, a little too dark or off its colour, on sand that no longer meets it.
  // They change only with the picture, and so does this.
  const { top, red, blue, gain, sun, foot } = FILM_TREE_PICTURES["Root and lantern"];
  assert.deepEqual(
    { top, red, blue, gain, sun, foot },
    {
      top: 0.4484,
      red: [0.2054, 0.6845],
      blue: [0.0596, 0.5629],
      gain: 0.93,
      sun: [1.1, 1, 0.82],
      foot: [-6.38, 0.5, 0.45],
    },
  );
  const { wet, glow, sky, mirror, zenith } = PLAIN_SHOTS["Root and lantern"];
  assert.deepEqual(
    { wet, glow, sky, mirror, zenith },
    {
      wet: [0, 0.007, 0.42, 0.6],
      glow: [0.469, 0.06, 0.883, 0.2, 2.5],
      sky: [19, 15.2, 7.4],
      mirror: 2.6,
      zenith: [0.66, 0.65, 0.72, 0],
    },
  );
});

test("a phone's set that fails, or whose card gives up, leaves the page's tree", async (t) => {
  const { film, tree, own, canvas, failures } = await rig(t, {
      kind: "phone",
      fails: (name) => name === "phone-close-y.webp",
    }),
    { azimuth } = FILM_TREE_PHONE_PICTURES.Portrait;
  // Asked for again and again, as the page asks every frame.
  await until(() => {
    film.near(["Portrait", "Close-up"]);
    return film.shots.length === 1 && failures.length === 2;
  });
  film.near(["Portrait", "Close-up"]);
  await settle(80);
  assert.equal(failures.length, 2, "two tries, then no more");
  assert.equal(
    film.show("Close-up", tree, null, FILM_TREE_PHONE_PICTURES["Close-up"].azimuth),
    false,
  );
  assert.equal(film.show("Portrait", tree, null, azimuth), true);
  canvas.dispatchEvent(new Event("webglcontextlost"));
  assert.equal(own.layers.mask, 1);
  assert.equal(film.show("Portrait", tree, null, azimuth), false);
});
