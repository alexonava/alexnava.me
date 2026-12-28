import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Raycaster,
  Texture,
  Vector3,
  Vector4,
} from "three";
import {
  BAY,
  createFilmWater,
  createWaterPasses,
  FILM_WATER,
  filmSeaFragment,
  loadFilmWater,
  seaGrid,
  SWELL,
  swellAt,
  WIND,
  windWaves,
} from "../src/scene/film-water.js";
import {
  drainSteps,
  drainsAt,
  RUNOFF,
  SPLASH,
  STRIKES,
  strikesAt,
} from "../src/scene/film-splash.js";
import { DRAIN, SHEET } from "../src/scene/film-splash-sheet.js";
import { BEACH, beachFloor, beachSteps, fromBeach, readBeach } from "../src/scene/film-beach.js";
import {
  BLOCKS,
  discharge,
  FALLS_FILM,
  fallsSteps,
  flight,
  footGeometry,
  landingLeap,
  lipBlockSteps,
  setBackSteps,
  wideFallFragment,
  wideLip,
} from "../src/scene/film-falls.js";
import { FORM } from "../src/scene/film-falls-form.js";
import { FAULT, FAULT_BAKE } from "../src/scene/film-fault.js";
import { plainFragment, plainSteps } from "../src/scene/film-plain.js";
import { COAST_RIVER } from "../src/scene/coast-river.js";
import { unpackFilmRock } from "../src/scene/film-rock.js";
import { TEXT_KNEE } from "../src/scene/postprocess.js";
import { filmPart, filmSwitch } from "../src/scene/film-switch.js";
import {
  cliffUnderFilm,
  createCliff,
  createFalls,
  createSea,
  FILM_TIDE,
  filmSeaParts,
  riverFalls,
  SEA,
} from "../src/scene/ocean.js";
import { RAPIDS_AT, RIVER_LINE, riverAt, riverPoint } from "../src/scene/terrain-build.js";
import { coastStone } from "./support/coast-stone.mjs";
import { drain } from "./support/steps.mjs";
import { otherValues, sameValues } from "./support/same.mjs";

const lib = {
    MIST_UNIFORMS: {},
    RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
    FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
    SLATE_TEXT_GUARD: "",
    MIST_PARS: "",
    filmSwitch,
  },
  drop = { lip: [80, 80, 3], heading: [-0.8, 0.6], along: 20 },
  folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "images", "film"),
  settle = async (turns = 30) => {
    for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
  };

test("the water is on unless the address leaves it out", () => {
  for (const search of ["?film=none", "?film=", "?film=waters", "?film=rock"])
    assert.equal(filmPart("water", search), false, search);
  for (const search of ["", "?water=1", "?film=water", "?film=rock,water", "?film=all"])
    assert.equal(filmPart("water", search), true, search);
});

test("the water's maps are the ones its loader asks for, inside its limits", async () => {
  const names = (await readdir(folder)).filter((name) => name.startsWith("water-"));
  assert.deepEqual(
    names.sort(),
    [
      ...FILM_WATER.files.map((name) => `water-${name}.webp`),
      `water-${FILM_WATER.mesh}.bin`,
    ].sort(),
  );
  let total = 0;
  for (const name of names) {
    const { size } = await stat(path.join(folder, name));
    assert.ok(size <= FILM_WATER.maxBytes, `${name} is ${size} bytes`);
    total += size;
  }
  // (With its script, about 130,000 bytes, it stays inside the 2.6 million allowed.)
  assert.ok(total <= 2_330_000, `the water downloads ${total} bytes`);
});

test("the sea shader lends whole parts, and the film's sea is built from them", () => {
  const sea = createSea({ lib, clock: { uniform: { value: 0 }, tick() {} } }),
    parts = filmSeaParts(sea.material.fragmentShader),
    braces = (text) => [text.split("{").length, text.split("}").length];
  assert.ok(parts.pars.includes("float seaCoast(") && !parts.pars.includes("void main"));
  assert.match(parts.mirror, /^if\(z>-/);
  assert.match(parts.finish, /gl_FragColor=vec4\(c,0\.6667\);\s*\}$/);
  assert.equal(parts.level, SEA.level);
  const [open, shut] = braces(filmSeaFragment(parts));
  assert.equal(open, shut);
  assert.throws(() => filmSeaParts("void main(){}"), /seams/);
  // Upright, the sun's path goes out toward the words in both seas, after their even shade; the
  // frame's knee then has only dark water to hold, never a flat pale patch.
  const words = /if\(coastUpright>0\.\)\{float off=.*\}/;
  for (const text of [sea.material.fragmentShader, filmSeaFragment(parts)]) {
    const [line] = text.match(words);
    assert.ok(text.indexOf(line) > text.search(/glit\*=1\.-[\d.]+\*b;/));
    assert.ok(text.includes("uniform float waterOn,coastClouds,coastUpright;"));
    const left = (upright, behind) =>
      Function(
        "coastUpright",
        "slateBehind",
        `const mix=(a,b,t)=>a+(b-a)*t,slateText=0,vSlateClip={};let glit=1;${line.replace("float off", "let off")}return glit;`,
      )(upright, (_box, _at, reach) => (assert.equal(reach, SEA.words), behind));
    assert.equal(left(0, 1), 1, "a wide frame keeps its path");
    assert.equal(left(1, 0), 1, "clear of the words it is whole");
    assert.equal(left(1, 1), 0, "behind them there is none");
    assert.ok(left(1, 0.5) < 0.1, "it is out before the knee takes hold");
  }
  assert.ok(SEA.words >= TEXT_KNEE.reach);
  assert.equal(sea.material.uniforms.coastUpright.value, 0);
  assert.equal(sea.film, null, "without the switch nothing of the film's water is asked for");
  sea.dispose();
});

test("the wind's waves are whole across their patch and carry the slope they are given", () => {
  WIND.patches.forEach((patch, i) => {
    const waves = windWaves(patch, WIND.waves, i + 11);
    assert.equal(waves.length, WIND.waves);
    assert.equal(new Set(waves.map(({ n }) => n.join())).size, waves.length);
    const slope = Math.sqrt(waves.reduce((sum, { height, k }) => sum + (height * k) ** 2 / 2, 0));
    assert.ok(waves.every(({ n }) => n.every(Number.isInteger)));
    assert.ok(
      waves.every(({ n }) => Math.hypot(...n) < WIND.size / 2),
      "none finer than the map",
    );
    assert.ok(Math.abs(slope / patch.slope - 1) < 0.35, `patch ${i} slopes ${slope}`);
    assert.deepEqual(waves, windWaves(patch, WIND.waves, i + 11));
  });
});

test("the open sea keeps the bay's loop at its edge and never repeats as a whole", () => {
  assert.equal(SWELL.length, 8);
  const waves = swellAt(3),
    later = swellAt(3 + BAY.loop),
    turned = (a, b) => Math.abs(Math.sin((a.w - b.w) / 2));
  assert.ok(SWELL.every((_, i) => turned(waves[i], later[i]) < 1e-3));
  assert.ok(
    waves.slice(SWELL.length).some((wave, i) => turned(wave, later[SWELL.length + i]) > 0.1),
  );
  // About two and a half feet either side of still water, at most (the owner's size).
  const heights = Array.from({ length: 4000 }, (_, i) =>
    swellAt(i * 0.37).reduce((sum, { z, w }) => sum + z * Math.sin(w), 0),
  );
  assert.ok(Math.max(...heights) < 2.6 && Math.min(...heights) > -2.6);
});

test("the grid and the splashes are whole, and each strikes inside the bay's loop", () => {
  const [columns, rows] = FILM_WATER.grid,
    grid = seaGrid();
  assert.equal(grid.index.count, columns * rows * 6);
  assert.ok(grid.index.array.every((i) => i < grid.attributes.position.count));
  const [s0, n0, along, out] = BAY.box;
  for (const [time, s, n, height, run, way] of STRIKES) {
    assert.ok(time >= 0 && time < BAY.loop && height > 0 && height <= 10);
    assert.ok(s > s0 && s < s0 + along && n > n0 && n < n0 + out);
    assert.ok(SHEET.runs[run] && [-1, 0, 1].includes(way));
  }
  // Every picture of every run lies inside the sheet, and their moments follow one another.
  for (const { cells, times } of Object.values(SHEET.runs)) {
    assert.equal(cells.length, times.length);
    assert.ok(times.every((t, i) => !i || t > times[i - 1]));
    for (const [x, y, w, h] of cells)
      assert.ok(x >= 0 && y >= 0 && x + w <= SHEET.width && y + h <= SHEET.height);
  }
});

test("only the strikes in the air are drawn, never more than there is room for", () => {
  const set = () => Array.from({ length: SPLASH.most }, () => new Vector4()),
    now = { at: set(), now: set(), next: set(), from: set(), mix: set(), last: set() };
  let most = 0,
    quiet = 0;
  for (let time = 0; time < BAY.loop * 6; time += 0.1) {
    const count = strikesAt(time, BAY.loop, now);
    most = Math.max(most, count);
    quiet += count ? 0 : 1;
    for (let i = 0; i < count; i++) {
      for (const list of Object.values(now))
        assert.ok([list[i].x, list[i].y, list[i].z, list[i].w].every(Number.isFinite));
      assert.ok(now.at[i].z > 0 && now.at[i].z < 1.3, "about the size it was thrown at");
      assert.ok(now.last[i].x >= 0 && now.last[i].x <= 1 && now.last[i].z >= 0);
    }
  }
  assert.ok(most > 1 && most <= SPLASH.most, `${most} at once`);
  assert.ok(quiet > 0, "between the waves nothing is drawn");
  // The great stack's strikes come back every loop, each at its own height.
  const at = (time) => {
    strikesAt(time, BAY.loop, now);
    return now.at[0].z;
  };
  assert.ok(at(8.3) > 0 && at(8.3) !== at(8.3 + BAY.loop));
  // What they leave on the stone drains away, and starts again with the next.
  const runs = [new Vector4(), new Vector4()];
  assert.ok(Math.abs(drainsAt(9, BAY.loop, "hero", runs)[0].x - 1) < 1e-6 && runs[0].y > 0);
  drainsAt(8 - 0.1, BAY.loop, "hero", runs);
  assert.ok(runs[0].x > 1 && runs[0].x < RUNOFF.life, "the strike before is still draining");
});

test("the running water takes only the stone its picture shows", () => {
  // A place on the great stack's foot that the picture's lens sees, and one far off.
  const [s] = RUNOFF.stones.hero.near,
    [x, y, z] = [s * -Math.sqrt(0.75) + 160 * 0.5, 4, s * 0.5 + 160 * Math.sqrt(0.75)],
    rock = new Mesh(new BufferGeometry());
  rock.geometry.setAttribute(
    "position",
    new BufferAttribute(
      new Float32Array(
        [0, 400].flatMap((far) => [x + far, y, z, x + far, y + 0.1, z, x + far + 0.1, y, z]),
      ),
      3,
    ),
  );
  rock.geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(Array(6).fill([0, 0, 1]).flat()), 3),
  );
  const own = drain(drainSteps(rock, new Matrix4(), 0, "hero"));
  assert.deepEqual([own.attributes.position.count, own.index.count], [3, 3]);
  assert.deepEqual([...own.attributes.normal.array.slice(0, 3)], [0, 0, 1]);
  const away = new Matrix4().makeTranslation(0, 500, 0);
  rock.matrixWorld.copy(away);
  assert.equal(
    drain(drainSteps(rock, new Matrix4(), 0, "hero")),
    null,
    "nothing in sight, no mesh",
  );
});

const beach = async () => {
  const bytes = await readFile(path.join(folder, `water-${FILM_WATER.mesh}.bin`));
  return readBeach(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
test("the beach lies in the bay's head, faces up and runs on under the sea", async () => {
  const shape = await beach(),
    geometry = drain(beachSteps(shape, SEA.level)),
    { position, normal } = geometry.attributes,
    known = [...shape.heights].filter(Number.isFinite);
  assert.ok(known.length > 1000 && known.length < 65536);
  assert.ok(Math.min(...known) < -1 && Math.max(...known) > 1, "from under the water to dry sand");
  assert.ok(geometry.index.array.every((i) => i < position.count));
  for (let i = 0; i < position.count; i++) assert.ok(normal.getY(i) > 0);
  // Its square is the one the run-up is drawn on.
  const [s, n, width] = BEACH.box;
  assert.ok(shape.s >= s - 1 && shape.s + shape.span <= s + width + 1);
  assert.ok(shape.n >= n - 1 && shape.n + shape.span <= n + width + 1);
  const floor = beachFloor(shape);
  assert.equal(floor.image.width, shape.size);
  assert.ok(floor.image.data.every(Number.isFinite), "no hole reaches the card");
  await assert.rejects(readBeach(new ArrayBuffer(64)), /height file/);
});

test("the falls leave the whole slanted lip and land in the pool the sand holds", async () => {
  const geometry = drain(fallsSteps(7.5)),
    { position, normal, aCourse } = geometry.attributes,
    wide = FORM.wet[1] - FORM.wet[0];
  assert.ok(wide > 8, `${wide} feet of falling water`);
  assert.ok(geometry.index.array.every((i) => i < position.count));
  for (const name of Object.keys(geometry.attributes))
    assert.ok(geometry.attributes[name].array.every(Number.isFinite), name);
  for (let i = 0; i < position.count; i++) {
    const age = aCourse.getY(i);
    if (age === 0) assert.ok(Math.abs(position.getY(i) - (FORM.top + 7.5)) < 1e-5, "at the lip");
    if (age > FORM.fall + 0.03) assert.ok(position.getY(i) < FORM.sea + 7.5, "under the pool");
    assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-4);
  }
  assert.ok(discharge(0) > 0.9 && discharge(FORM.lo) === 0 && discharge(FORM.hi) === 0);
  // Every strand lands over the hollow the sand keeps there, well under the still sea.
  const shape = await beach(),
    step = shape.span / (shape.size - 1);
  for (const [lx, lz] of [flight(0, FORM.fall), ...landingLeap(9).line].map((p) =>
    p.length === 3 ? [p[0], p[2]] : p,
  )) {
    let best = [Infinity, 0];
    for (let i = 0; i < shape.size; i++)
      for (let j = 0; j < shape.size; j++) {
        const [bx, bz] = fromBeach(shape.s + i * step, shape.n + j * step),
          far = Math.hypot(bx - lx, bz - lz),
          h = shape.heights[i * shape.size + j];
        if (Number.isFinite(h) && far < best[0]) best = [far, h];
      }
    assert.ok(best[0] < 1 && best[1] < -0.3, `the bed at the landing lies at ${best[1]}`);
  }
  const foot = footGeometry();
  assert.ok(foot.index.array.every((i) => i < foot.attributes.position.count));
});

const inFlow = (x, z) =>
  [FORM.across, FORM.along].map(([dx, dz]) => (x - FORM.lip[0]) * dx + (z - FORM.lip[1]) * dz);
test("broken stone stands at the lip and the pool's far wall, clear of the falling water", async () => {
  const file = await readFile(path.join(folder, "rock-side.bin")),
    rock = await unpackFilmRock(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)),
    stones = drain(lipBlockSteps(rock, SEA.level)),
    { position, normal, uv } = stones.attributes;
  let chips = 0;
  assert.ok(position.count <= 65535 && stones.index.array.every((i) => i < position.count));
  for (let i = 0; i < position.count; i++) {
    const [a, t] = inFlow(position.getX(i), position.getZ(i));
    assert.ok(a > -11 && a < 5 && t > -8 && t < 4, `a stone at ${a}, ${t}`);
    // The chips stand behind the lip's block, in its slit, and only they are drawn as chips (lipBlockGlsl).
    if (t < -5 && position.getY(i) > SEA.level + 5) {
      const h = position.getY(i) - SEA.level;
      chips++;
      // (The block's own foot is 8 ft over the sea: nothing hangs under it.)
      assert.ok(a < -4 && h > 8 && h < 13, `a chip at ${a}, ${t}, ${h}`);
    }
    assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-4);
  }
  assert.ok(chips > 1000 && chips % BLOCKS.chips.stones.length === 0, `${chips} points of chips`);
  assert.equal(uv.normalized, rock.attributes.uv.normalized);
  // Water of any depth falls clear of them; only its last drops wet the block's side.
  for (let b = FORM.wet[0]; b < FORM.wet[1]; b += 0.25) {
    if (discharge(b) < 0.08) continue;
    for (let age = 0.05; age < FORM.fall; age += 0.1) {
      const [x, y, z] = flight(b, age),
        h = y - FORM.sea + SEA.level;
      let near = Infinity;
      for (let i = 0; i < position.count; i++)
        near = Math.min(
          near,
          Math.hypot(position.getX(i) - x, position.getY(i) - h, position.getZ(i) - z),
        );
      assert.ok(near > 0.4, `the water at ${b} passes ${near} from a stone`);
    }
  }
});

test("the cliff clears the falls for as long as they stand, and gets every point back", () => {
  const points = [];
  for (let a = -9; a <= 9; a += 0.5)
    for (let t = -9; t <= 9; t += 0.5)
      for (let h = -4; h <= 16; h += 1)
        points.push(
          FORM.lip[0] + FORM.across[0] * a + FORM.along[0] * t,
          SEA.level + h,
          FORM.lip[1] + FORM.across[1] * a + FORM.along[1] * t,
        );
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  const { array } = geometry.attributes.position,
    before = array.slice(),
    setBack = drain(setBackSteps(geometry, SEA.level));
  sameValues(array, before, "nothing moves before the cut");
  const undo = setBack();
  otherValues(array, before);
  for (let i = 0; i < array.length; i += 3) {
    const [a, t] = inFlow(before[i], before[i + 2]),
      [, now] = inFlow(array[i], array[i + 2]),
      moved = Math.hypot(array[i] - before[i], array[i + 2] - before[i + 2]);
    assert.equal(array[i + 1], before[i + 1]);
    if (moved) assert.ok(a > -7.01 && a < 6.01 && t > -7.01 && t < 6.01, `${a}, ${t} moved`);
    // What comes forward is the foot of the wall under the falling water, and the two flat ends of the block
    // beside it, clear of every drop.
    const h = before[i + 1] - SEA.level;
    if (now > t + 0.01)
      assert.ok(h < 3.7 || (a < -3.9 && h > 7.9 && h < 12.8), `${a}, ${t}, ${h} came forward`);
  }
  undo();
  sameValues(array, before);
});

test("the water covers the cliff's whole lip, from stone to stone, and falls before no stone", async () => {
  const stone = await coastStone("high");
  drain(setBackSteps(stone, SEA.level))();
  const cliff = new Mesh(stone, new MeshBasicMaterial({ side: DoubleSide })),
    ray = new Raycaster(),
    first = (from, way) => {
      ray.set(new Vector3(...from), new Vector3(...way));
      return ray.intersectObject(cliff)[0]?.point ?? null;
    },
    // From the falls' own heights to the page's (film-water.js RISE).
    rise = 7.5,
    brink = FORM.top + rise,
    // The rock `up` feet up the flow from the brink at b, and `aside` feet past it.
    under = (b, up, aside = 0) => {
      const [x, , z] = flight(b, 0),
        [px, pz] = [0, 1].map((k) => [x, z][k] - up * FORM.along[k] + aside * FORM.across[k]);
      return first([px, brink + 9, pz], [0, -1, 0])?.y ?? -Infinity;
    };
  for (let b = FORM.wet[0]; b <= FORM.wet[1]; b += 0.25) {
    if (discharge(b) > 0.005) assert.ok(under(b, 0.6) < brink, `dry rock on the lip at ${b}`);
    for (let age = 0.05; age < FORM.fall; age += 0.1) {
      const [x, y, z] = flight(b, age),
        met = first([x, y + rise, z], [FORM.along[0], 0, FORM.along[1]]);
      assert.ok(!met || Math.hypot(met.x - x, met.z - z) > 20, `stone before the sheet at ${b}`);
    }
  }
  // Past either end the rock behind the rim stands out of the water: no notch is left without any.
  for (const [b, side] of [
    [FORM.wet[0], -1],
    [FORM.wet[1], 1],
  ])
    for (const aside of [0.5, 1, 2])
      assert.ok(
        Math.max(...[0.6, 1.6, 2.6].map((up) => under(b, up, side * aside))) > brink,
        `an open notch ${aside} ft beyond ${b}`,
      );
  stone.dispose();
});

test("the stone reads the water's level from the bay's own square", () => {
  assert.deepEqual([...FILM_TIDE.box], [...BAY.box]);
  assert.equal(
    FILM_TIDE.uniforms.filmBayOn.value,
    0,
    "the page's own swell until the water stands",
  );
});

test("Over the fault alone the river has its own bed, in the frame its banks are cut to", () => {
  for (const key of ["start", "size", "lip", "turn", "height", "steep", "drift"])
    assert.deepEqual(FAULT[key], COAST_RIVER[key], key);
  const sea = createSea({ lib, clock: { uniform: { value: 0 }, tick() {} } }),
    code = plainFragment(filmSeaParts(sea.material.fragmentShader), { foot: { x: 0, z: 0 } }),
    branch = code.indexOf("if(coastClouds>.5){");
  // Its own reads all lie inside its branch, and the other shots' river outside it.
  assert.ok(branch > 0);
  assert.equal(code.split("faultBed(").length - 1, 2);
  assert.ok(code.indexOf("faultBed(faultUv") > branch);
  assert.ok(code.includes("if(pic>0.&&coastClouds<=.5)"));
  assert.ok(FAULT_BAKE.rFault.includes(`ivec2(0,${FAULT.maps.rFault[1]})`));
});

test("the river's banks keep their stone while the cliff paints no water of its own", () => {
  const was = globalThis.location,
    text = (search) => {
      globalThis.location = { search };
      const { mesh, river } = createCliff({
        lib,
        clock: { uniform: { value: 0 }, tick() {} },
        drop,
      });
      return [mesh.material.fragmentShader, river.w];
    };
  try {
    const [plain] = text("?film=none"),
      [film, width] = text("?film=water");
    assert.ok(plain.includes("smoothstep(cliffRiver.w+1.8,cliffRiver.w+4.2,"));
    assert.ok(!film.includes("cliffRiver.w+") && film.includes("if(cliffRiver.w>0."));
    assert.equal(width, drop.lip[2]);
    // The froth the cliff paints at its foot goes with that width: the film's pool has its own.
    assert.ok(film.includes("froth*.6*step(1e-3,cliffRiver.w)*("));
    assert.ok(plain.includes("froth*.6*(") && !plain.includes("froth*.6*step("));
    assert.equal(cliffUnderFilm(plain, width), film);
    // A text either edit no longer finds is an error, never a cliff left as it was.
    for (const seam of ["cliffRiver.w+4.2", "froth*.6*("])
      assert.throws(() => cliffUnderFilm(plain.replace(seam, "0.*("), width), /seams/, seam);
  } finally {
    globalThis.location = was;
  }
});

test("the beach's mirror stays low and its sand keeps its slopes", () => {
  // (Steeper slopes than the map holds would cut its ripples flat: sand-r2's reach 168.)
  assert.ok(BEACH.sloped["beach-ground"][0] >= 168);
  assert.ok(BEACH.gleam.every((share) => share > 0 && share <= 0.35));
  assert.ok(BEACH.shine <= 0.2);
});

test("the river's skin keeps the ground's own points and knows the river on each", () => {
  // A square of ground about the river's lip end and one cap triangle.
  const [x, z] = RIVER_LINE[Math.floor(RIVER_LINE.length / 2)],
    geometry = new BufferGeometry(),
    points = [
      [x - 1, z - 1, 0],
      [x + 1, z - 1, 0],
      [x, z + 1, 0],
      [x + 9000, z, 0],
      [x + 9001, z, 0],
      [x + 9000, z + 1, 0],
    ];
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(points.flatMap(([a, b, h]) => [a, -b, h])), 3),
  );
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(18).fill(1), 3));
  geometry.setAttribute(
    "slateRiverSurface",
    new BufferAttribute(new Float32Array([1, 0.7, 1, 0.7, 1, 0.7, 0, 0, 0, 0, 0, 0]), 2),
  );
  geometry.setIndex([3, 4, 5, 0, 1, 2]);
  geometry.userData.riverBedIndexCount = 3;
  const { attributes, index } = drain(plainSteps({ geometry, riverAt, water: () => -0.25 }));
  assert.deepEqual([...index.array], [0, 1, 2], "far ground is left out, the river's cap kept");
  assert.equal(attributes.position.getX(0), geometry.attributes.position.getX(0));
  assert.ok(Math.abs(attributes.aFlow.getZ(0) - 0.7) < 1e-6);
  assert.equal(attributes.aFlow.getW(0), 1);
  assert.equal(attributes.aRiver.getW(0), 0, "a point on the river's own side lies no way in");
  const at = riverAt(x - 1, z - 1);
  assert.ok(Math.abs(attributes.aRiver.getX(0) - at.s) < 1e-3);
  assert.ok(Math.abs(Math.abs(attributes.aRiver.getY(0)) - at.d) < 1e-3);
});

test("the river runs whole over the slanted lip in the river's own frame", () => {
  const end = RIVER_LINE[0],
    { dx, dz, w } = riverAt(end[0], end[1]),
    falls = createFalls({
      lib,
      clock: { uniform: { value: 0 } },
      drop: { lip: [end[0], end[1], w], heading: [-dx, -dz], along: 0 },
      height: () => 0,
    }),
    lip = wideLip(falls.start, { lip: [end[0], end[1]], riverAt }, 7.5),
    { position, aRiver, aFlow, normal } = lip.attributes;
  assert.ok(lip.index.array.every((i) => i < position.count));
  for (const name of Object.keys(lip.attributes))
    assert.ok(lip.attributes[name].array.every(Number.isFinite), name);
  const across = [];
  for (let i = 0; i < position.count; i++) {
    assert.ok(normal.getY(i) >= 0, "it faces up");
    assert.ok(aFlow.getZ(i) >= 0);
    across.push(aRiver.getY(i));
  }
  assert.ok(Math.max(...across) - Math.min(...across) > 7, "the whole width of the river");
  // From above its streams bend over it (film-fault.js): by where it begins and how long it is there.
  const [from, slant, long] = FAULT.swing,
    rows = position.count / (FALLS_FILM.lip[0] + 1);
  let length = 0;
  for (let i = 0; i < position.count; i += rows) {
    const y = aRiver.getY(i),
      x = aRiver.getX(i) - FAULT.start,
      ends = aRiver.getX(i + FALLS_FILM.lip[1]) - FAULT.start,
      begins = from + slant * y;
    assert.ok(Math.abs(begins - x) < 0.45, `it begins at ${x}, not ${begins}`);
    length += (x - ends) / (FALLS_FILM.lip[0] + 1);
  }
  assert.ok(Math.abs(length - long) < 0.4, `it is ${length} long`);
  // Its left end stops short of the bank there, and the falling sheet's with it: in that shot alone.
  const fall = wideFallFragment({ pars: "" });
  assert.match(fall, /A\*=1\.-coastClouds\*\(1\.-smoothstep\(-4\.4,-2\.8,vF\.x\+/);
  falls.dispose();
});

function rig({
  load,
  tier = "high",
  uniforms = {},
  passes,
  frame = null,
  land = null,
  falls = null,
} = {}) {
  const freed = [],
    parent = new Object3D(),
    stand = new Mesh(),
    rendering = {
      tier,
      renderer: {
        initTexture() {},
        getRenderTarget: () => null,
        setRenderTarget() {},
        render() {},
      },
    },
    curtain = falls ?? {
      mesh: new Mesh(),
      // What hangs on the river's last run (ocean.js createFalls()): water, and the stone about it.
      ...Object.fromEntries(
        ["curtain", "splash", "river", "shelf", "banks"].map((name) => [name, new Mesh()]),
      ),
      start: (w) => [w, 0, 0],
      sheet: [0, 0, 1, 0],
    };
  if (!falls)
    curtain.mesh.add(curtain.curtain, curtain.splash, curtain.river, curtain.shelf, curtain.banks);
  let calls = 0;
  const owner = createFilmWater({
    uniforms,
    glsl: {
      pars: "",
      mirror: "",
      shore: "",
      finish: "}",
      f0: 0.02,
      mask: 0.8,
      shade: 0.3,
      level: -12,
      slope: 0.0025,
    },
    clock: { uniform: { value: 0 }, tick() {} },
    parent: () => parent,
    stand,
    curtain,
    rendering,
    frame,
    land,
    load: async (options) => {
      calls++;
      if (load) return load(options);
      return Object.fromEntries(
        FILM_WATER.files.map((name) => {
          const map = new Texture();
          map.addEventListener("dispose", () => freed.push(name));
          return [name, map];
        }),
      );
    },
    passes:
      passes ??
      (() => ({
        textures: {},
        pairs: {},
        parts: () => [],
        bake: () => ({ parts: [], *steps() {}, dispose() {} }),
        update: () => false,
        dispose: () => freed.push("passes"),
      })),
  });
  return { owner, parent, stand, rendering, curtain, freed, calls: () => calls };
}

// The meshes three.js would draw of an object, as its projectObject() goes down it.
const drawn = (object) =>
  object.visible
    ? [
        ...(object.isMesh && object.material.visible ? [object] : []),
        ...object.children.flatMap(drawn),
      ]
    : [];
// Whether the page's own falling and running water is drawn whole, in part or not at all.
const pageFalls = ({ curtain: { mesh, curtain, splash, river } }) => {
  const seen = drawn(mesh),
    n = [mesh, curtain, splash, river].filter((part) => seen.includes(part)).length;
  return n === 4 ? "whole" : n ? "part" : "none";
};

test("the water loads after the opening, lands on a cut, and gives way on lighter tiers", async () => {
  const r = rig();
  r.owner.setActive(true);
  r.owner.take({ cut: true });
  await settle();
  assert.equal(r.calls(), 0, "nothing before the opening is revealed");
  r.owner.take({ revealed: true, eye: [0, 0, 0] });
  await settle();
  assert.deepEqual([r.calls(), r.owner.status], [1, "ready"]);
  assert.equal(r.owner.take({ eye: [0.1, 0, 0] }), false, "never in sight");
  assert.equal(r.stand.visible, true);
  assert.equal(r.owner.take({ cut: true, eye: [0.2, 0, 0] }), true);
  assert.equal(r.owner.status, "landed");
  const [sea] = r.parent.children;
  // Its sea and falls stand in the place of the page's own, never beside them.
  const three = () => [sea.visible, r.stand.visible, pageFalls(r)];
  assert.deepEqual(three(), [true, false, "none"]);
  // The plateau's slabs and the river's banks hang on that river, and are stone: they stay.
  sameValues(drawn(r.curtain.mesh), [r.curtain.shelf, r.curtain.banks]);
  r.rendering.tier = "balanced";
  assert.deepEqual(three(), [false, true, "whole"]);
  assert.equal(drawn(r.curtain.mesh).length, 6);
  r.rendering.tier = "high";
  assert.equal(sea.visible, true);
  r.owner.dispose();
  assert.equal(r.parent.children.length, 0);
  assert.deepEqual([r.stand.visible, pageFalls(r)], [true, "whole"]);
  assert.deepEqual([...r.freed].sort(), [...FILM_WATER.files, "passes"].sort());
});

test("over the fault no block of the page's lip stands up through the film's water", async () => {
  const was = globalThis.location,
    make = (search) => {
      globalThis.location = { search };
      return createFalls({
        // The shot that looks down on the lip: its cloud is broken.
        lib: { ...lib, CLOUD_BREAK_UNIFORM: { value: 1 } },
        clock: { uniform: { value: 0 }, tick() {} },
        rendering: { tier: "high" },
        drop: riverFalls(RIVER_LINE),
        height: () => 0,
        river: { riverAt, riverPoint, from: RAPIDS_AT.s },
      });
    };
  let plain, falls;
  try {
    [plain, falls] = [make("?film=none"), make("?film=water")];
  } finally {
    globalThis.location = was;
  }
  // Whether each of the banks' two programs raises the blocks, by its own words and values.
  const raised = ({ banks: { material } }) =>
    [material.vertexShader, material.fragmentShader].map((text) => {
      const uses = [...text.matchAll(/(?:return |=)([^=;?{}]+)\?[^?;]*lipBlocks\(at\)/g)];
      assert.equal(uses.length, 1);
      assert.equal(text.split("lipBlocks(").length, 3, "the blocks are read behind that alone");
      return Function(
        "coastClouds",
        "lipStones",
        `return ${uses[0][1]}`,
      )(material.uniforms.coastClouds.value, material.uniforms.lipStones?.value);
    });
  assert.deepEqual(raised(plain), [true, true]);
  assert.doesNotMatch(plain.banks.material.vertexShader, /lipStones/, "the page's own text stays");
  assert.doesNotMatch(plain.banks.material.fragmentShader, /lipStones/);
  const r = rig({ falls });
  r.owner.setActive(true);
  r.owner.take({ revealed: true });
  await settle();
  assert.equal(r.owner.status, "ready");
  assert.deepEqual(raised(falls), [true, true], "they stand in the page's water till the cut");
  r.owner.take({ cut: true });
  assert.equal(r.owner.status, "landed");
  assert.deepEqual(raised(falls), [false, false]);
  sameValues(drawn(falls.mesh), [falls.shelf, falls.banks], "the banks themselves stay");
  r.rendering.tier = "balanced";
  assert.deepEqual(raised(falls), [true, true], "and they come back with the page's water");
  r.rendering.tier = "high";
  assert.deepEqual(raised(falls), [false, false]);
  r.owner.dispose();
  assert.deepEqual(raised(falls), [true, true]);
  plain.dispose();
  falls.dispose();
});

test("the cliff steps back from the falls as the water lands, late stone too, and returns", async () => {
  const stone = await coastStone("high"),
    set = stone.clone(),
    cliff = new Mesh(stone, new MeshBasicMaterial()),
    coast = new Object3D(),
    r = rig(),
    // (Counted: a failed comparison of the arrays themselves would print them whole.)
    apart = (a, b) =>
      a.attributes.position.array.reduce(
        (n, v, i) => n + Number(v !== b.attributes.position.array[i]),
        0,
      );
  cliff.name = "estate-cliff";
  coast.add(r.stand, cliff);
  const own = stone.clone(),
    late = stone.clone();
  drain(setBackSteps(set, SEA.level))();
  assert.ok(apart(set, own) > 0);
  r.owner.setActive(true);
  r.owner.take({ revealed: true });
  await settle();
  assert.equal(apart(stone, own), 0, "not before the cut");
  r.owner.take({ cut: true });
  assert.equal(r.owner.status, "landed");
  assert.equal(apart(stone, set), 0, "on the cut it stands clear");
  cliff.geometry = late;
  r.owner.take({});
  assert.equal(apart(late, set), 0, "and so does stone that comes after");
  r.owner.dispose();
  assert.equal(apart(late, own), 0, "every point comes back");
  for (const geometry of [stone, set, own, late]) geometry.dispose();
});

test("the water's programs link before it lands, and what comes later waits for its own", async () => {
  const linking = [],
    { owner, parent, stand, rendering } = rig({
      uniforms: { coastStudy: { value: 1 }, seaKey: { value: { y: 0.3 } } },
    }),
    coast = new Object3D();
  coast.add(stand);
  rendering.renderer.extensions = { has: (name) => name === "KHR_parallel_shader_compile" };
  rendering.compilePrograms = (renderer, part) =>
    new Promise((resolve) => part.traverse((mesh) => linking.push({ mesh, resolve })));
  owner.setActive(true);
  owner.take({ revealed: true, cut: false });
  await settle();
  assert.ok(linking.length > 5, "every part's program is sent");
  assert.notEqual(owner.status, "ready");
  assert.equal(owner.take({ revealed: true, cut: true }), false, "no cut waits for them");
  linking.splice(0).forEach(({ resolve }) => resolve(true));
  await settle();
  assert.equal(owner.status, "ready");
  assert.equal(owner.take({ revealed: true, cut: true }), true);
  assert.equal(parent.children.length, 1);
  // The film's stone comes: its own small stones hide until they are linked and nobody looks.
  const file = await readFile(path.join(folder, "rock-side.bin")),
    rock = new Mesh(
      await unpackFilmRock(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)),
      { uniforms: {}, vertexShader: "", fragmentShader: "void main(){float hs=vW.y-vSeaY;}" },
    );
  rock.name = BLOCKS.mesh;
  coast.add(rock);
  owner.take({ revealed: true, cut: true });
  assert.equal(linking.length, 0, "nothing compiles inside the draw that asked");
  await settle();
  const block = parent.children[0].getObjectByName("FilmLipBlock");
  assert.equal(block.visible, false);
  assert.ok(linking.some(({ mesh }) => mesh === block));
  linking.splice(0).forEach(({ resolve }) => resolve(true));
  await settle();
  owner.take({ revealed: true, cut: false });
  assert.equal(block.visible, false, "never in the middle of a shot");
  owner.take({ revealed: true, cut: true });
  assert.equal(block.visible, true);
  owner.dispose();
});

// The film's water on a card that only takes notes, with its real passes, beach and stone: a frame
// passes when the test says so, and each reading of the clock takes half a millisecond.
async function watched({ early = [] } = {}) {
  const shape = await beach(),
    frames = [],
    prepared = new Set(),
    drawn = [],
    linking = [],
    coast = new Object3D(),
    key = ({ vertexShader, fragmentShader }) => `${vertexShader}\n${fragmentShader}`,
    [x, z] = RIVER_LINE[Math.floor(RIVER_LINE.length / 2)],
    ground = new Mesh(new BufferGeometry()),
    // A field across the river, a little of it the river's own surface.
    n = 60,
    at = (i, j) => [x + (i - n / 2) * 0.5, z + (j - n / 2) * 0.5],
    grid = Array.from({ length: n * n }, (_, k) => at(Math.floor(k / n), k % n)),
    index = [];
  for (let i = 0; i + 1 < n; i++)
    for (let j = 0; j + 1 < n; j++) index.push(i * n + j, i * n + j + 1, (i + 1) * n + j);
  const put = (name, size, of) =>
    ground.geometry.setAttribute(
      name,
      new BufferAttribute(new Float32Array(grid.flatMap(([a, b]) => of(a, b))), size),
    );
  put("position", 3, (a, b) => [a, -b, 0]);
  put("normal", 3, () => [0, 0, 1]);
  put("slateRiverSurface", 2, (a, b) => [Number(riverAt(a, b).r < 1), 0.5]);
  ground.geometry.setIndex(index);
  ground.geometry.userData.riverBedIndexCount = index.length / 2;
  const land = {
      ground,
      geometry: ground.geometry,
      riverAt,
      water: () => -0.25,
      foot: { x: 0, z: 0 },
    },
    r = rig({
      uniforms: { coastStudy: { value: 1 }, seaKey: { value: { y: 0.3 } } },
      frame: (run) => frames.push(run),
      passes: createWaterPasses,
      land,
      load: async () => {
        const maps = Object.fromEntries(
          FILM_WATER.files.map((name) => [name, new Texture({ width: 64, height: 64 })]),
        );
        maps.shore = beachFloor(shape);
        maps.shore.userData.shape = shape;
        return maps;
      },
    }),
    { renderer } = r.rendering;
  coast.add(r.stand);
  for (const name of early) coast.add(await stone(name));
  Object.assign(renderer, {
    extensions: { has: () => true },
    properties: { get: () => ({}) },
    state: { bindTexture() {}, unbindTexture() {} },
    shadowMap: { autoUpdate: true },
    info: { autoReset: true },
    getContext: () => ({ generateMipmap() {} }),
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: (into) => (renderer.into = into),
    render: (scene) =>
      drawn.push({
        frame: count,
        into: renderer.into,
        material: scene.children[0].material,
        ready: prepared.has(key(scene.children[0].material)),
      }),
  });
  r.rendering.compilePrograms = async (_, part) => {
    part.traverse(({ material }) => {
      prepared.add(key(material));
      linking.push(material);
    });
    return true;
  };
  let count = 0,
    now = 0;
  const clock = performance.now,
    // Frames until `done`, with whatever each of them started.
    play = async (done, most = 4000) => {
      performance.now = () => (now += 0.5);
      try {
        for (const from = count; !done(); count++) {
          assert.ok(count - from < most, "it ends");
          await settle(2);
          for (const run of frames.splice(0)) run(0);
          await settle(2);
        }
      } finally {
        performance.now = clock;
      }
    };
  return { ...r, coast, drawn, prepared, linking, key, play, frame: () => count };
}
const stone = async (name) => {
  const file = await readFile(path.join(folder, `rock-${name}.bin`)),
    rock = new Mesh(
      await unpackFilmRock(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)),
      { uniforms: {}, vertexShader: "", fragmentShader: "void main(){float hs=vW.y-vSeaY;}" },
    );
  rock.name = `film-rock-${name}`;
  return rock;
};

test("each pass of the water draws one picture, with a program that was linked for it", async () => {
  const w = await watched();
  w.owner.setActive(true);
  w.owner.take({ revealed: true });
  await w.play(() => w.owner.status === "ready");
  // The maps made once: one a frame, none in the frame of another.
  assert.ok(w.drawn.length >= 20, `${w.drawn.length} maps`);
  assert.equal(new Set(w.drawn.map(({ frame }) => frame)).size, w.drawn.length, "one a frame");
  const baked = w.drawn.length;
  w.owner.take({ revealed: true, cut: true });
  assert.equal(w.owner.status, "landed");
  const [sea] = w.parent.children;
  sea.onBeforeRender();
  assert.ok(w.drawn.length > baked, "the sea draws its passes");
  for (const { into, material, ready } of w.drawn) {
    const [name] = material.fragmentShader.match(/uniform sampler2D [^;]*/);
    assert.ok(ready, `drawn before it was linked: ${name}`);
    // Chrome compiles a program that writes several pictures again, inside its first draw.
    assert.ok(!into.isWebGLMultipleRenderTargets && !Array.isArray(into.texture), name);
    assert.equal(material.fragmentShader.match(/\bout vec4 \w+;/g).length, 1, name);
  }
  // And every part of the sea itself.
  for (const { name, material } of [sea, ...sea.children])
    assert.ok(w.prepared.has(w.key(material)), `${name} was never linked`);
  for (const { name, geometry } of [sea, ...sea.children])
    assert.ok(geometry.boundingSphere, `${name} is measured before it is shown`);
  w.owner.dispose();
});

test("the water is built a few steps a frame, and stone that comes late is too", async () => {
  // A step is short by its count: how many points of the stone, the sand or the ground it reads.
  const steps = (work) => {
      let count = 1;
      while (!work.next().done) count++;
      return count;
    },
    side = await stone("side"),
    points = side.geometry.attributes.position.count,
    shape = await beach();
  assert.ok(steps(drainSteps(side, new Matrix4(), SEA.level, "side")) > points / 1000);
  assert.ok(steps(lipBlockSteps(side.geometry, SEA.level)) > points / 1000);
  assert.ok(steps(setBackSteps(side.geometry, SEA.level)) >= points / 2000);
  assert.ok(steps(beachSteps(shape, SEA.level)) > (2 * shape.size) / 16);
  const w = await watched({ early: ["hero"] }),
    { geometry } = w.stand.parent.children[1];
  w.owner.setActive(true);
  w.owner.take({ revealed: true });
  await w.play(() => w.drawn.length > 20);
  await w.play(() => w.linking.some(({ name }) => name === "FilmSea"));
  const start = w.drawn.at(-1).frame;
  // (The clock moves half a millisecond a reading, a step reads it once.)
  assert.ok(FILM_WATER.sliceMs <= 4, "a slice leaves most of a frame to the page");
  const most = FILM_WATER.sliceMs * 2;
  const least = steps(
    drainSteps({ geometry, matrixWorld: new Matrix4() }, new Matrix4(), 0, "hero"),
  );
  assert.ok(w.frame() - start > least / most, `${w.frame() - start} frames`);
  await w.play(() => w.owner.status === "ready");
  w.owner.take({ revealed: true, cut: true });
  const [sea] = w.parent.children,
    before = sea.children.length;
  w.coast.add(side);
  w.owner.take({ revealed: true, cut: true });
  assert.equal(sea.children.length, before, "nothing is built inside the draw that asked");
  const asked = w.frame();
  await w.play(() => sea.getObjectByName("FilmLipBlock"));
  assert.ok(w.frame() - asked > points / 1000 / most, `${w.frame() - asked} frames`);
  // Half built or not linked, none of it shows; and it waits for a cut.
  const late = sea.children.slice(before);
  assert.deepEqual(
    late.map(({ name, visible }) => [name, visible]),
    [
      ["FilmRunoff", false],
      ["FilmLipBlock", false],
    ],
  );
  await w.play(() => late.every(({ material }) => w.linking.includes(material)));
  await settle();
  w.owner.take({ revealed: true });
  assert.ok(late.every(({ visible }) => !visible));
  w.owner.take({ revealed: true, cut: true });
  assert.ok(late.every(({ visible }) => visible));
  w.owner.dispose();
});

test("the water let go half way leaves nothing behind", async () => {
  for (const stop of [3, 30, 45, 60, 120]) {
    const w = await watched();
    w.owner.setActive(true);
    w.owner.take({ revealed: true });
    await w.play(() => w.frame() >= stop);
    const drawn = w.drawn.length,
      targets = new Set(w.drawn.map(({ into }) => into)),
      freed = new Set();
    for (const into of targets) into.addEventListener("dispose", () => freed.add(into));
    w.owner.dispose();
    const linked = w.linking.length;
    let more = 20;
    await w.play(() => more-- < 0);
    assert.equal(w.drawn.length, drawn, `nothing more is drawn after ${stop} frames`);
    assert.equal(w.linking.length, linked, "nor linked");
    assert.equal(freed.size, targets.size);
    assert.equal(w.parent.children.length, 0);
  }
});

test("the words' long shade draws in by degrees where the film's sea stands, and comes back", async () => {
  const uniforms = { coastStudy: { value: 1 }, textNear: { value: 0 } },
    r = rig({ uniforms }),
    clock = performance.now;
  let now = 1e6;
  performance.now = () => (now += 16);
  try {
    r.owner.setActive(true);
    r.owner.take({ revealed: true });
    await settle();
    assert.equal(uniforms.textNear.value, 0, "not before it has landed");
    r.owner.take({ cut: true });
    r.owner.take();
    assert.ok(uniforms.textNear.value > 0 && uniforms.textNear.value < 0.05, "never at the cut");
    for (let i = 0; i < 120; i++) r.owner.take();
    assert.equal(uniforms.textNear.value, 1);
    uniforms.coastStudy.value = 0;
    r.owner.take();
    assert.ok(uniforms.textNear.value > 0.95);
    for (let i = 0; i < 120; i++) r.owner.take();
    assert.equal(uniforms.textNear.value, 0, "off the coast it is whole");
    uniforms.coastStudy.value = 1;
    for (let i = 0; i < 120; i++) r.owner.take();
  } finally {
    performance.now = clock;
  }
  r.owner.dispose();
  assert.equal(uniforms.textNear.value, 0, "and whole again when it is gone");
});

test("a failed load is tried once more, then the page's own sea stands", async () => {
  const r = rig({ load: () => Promise.reject(new Error("offline")) });
  r.owner.setActive(true);
  for (let i = 0; i < 5; i++) {
    r.owner.take({ revealed: true, cut: true });
    await settle();
  }
  assert.deepEqual([r.calls(), r.owner.status, r.stand.visible], [2, "failed", true]);
  r.owner.dispose();
  const light = rig({ tier: "balanced" });
  light.owner.setActive(true);
  light.owner.take({ revealed: true, cut: true });
  await settle();
  assert.equal(light.calls(), 0, "lighter tiers never ask for it");
  light.owner.dispose();
});

test("a second try asks only for what the first did not bring", async () => {
  const asked = [],
    freed = [],
    brought = (name) => {
      const map = new Texture();
      map.addEventListener("dispose", () => freed.push(name));
      return map;
    };
  let seen = null;
  const load = async ({ held }) => {
      asked.push(["level", "wall"].filter((name) => !held[name]));
      seen ??= held;
      held.level ??= brought("level");
      throw new Error("one picture failed");
    },
    r = rig({ load });
  r.owner.setActive(true);
  r.owner.take({ revealed: true, cut: true });
  await settle();
  assert.deepEqual([asked, freed], [[["level", "wall"]], []], "what came is kept");
  r.owner.take({ revealed: true, cut: true });
  await settle();
  assert.deepEqual(asked[1], ["wall"], "and not asked for again");
  assert.deepEqual([freed, r.owner.status], [["level"], "failed"], "after the last try it goes");
  r.owner.dispose();
  // Let go between the two tries, nothing of the first stays behind.
  freed.length = 0;
  seen = null;
  const left = rig({ load });
  left.owner.setActive(true);
  left.owner.take({ revealed: true, cut: true });
  await settle();
  left.owner.setActive(false);
  assert.deepEqual(freed, ["level"]);
  left.owner.dispose();
});

test("the film water's loader keeps what came beside a file that failed", async () => {
  const calls = [],
    held = {},
    loadImage = async (url) => {
      calls.push(url);
      if (calls.length === 1) throw new Error("lost");
      return { width: 4, height: 4, close() {} };
    },
    fetcher = async (url) => {
      calls.push(url);
      return { ok: false };
    };
  await assert.rejects(loadFilmWater({ loadImage, fetcher, held }));
  const first = calls.length;
  assert.equal(first, FILM_WATER.files.length + 1, "each file once");
  assert.equal(Object.keys(held).length, FILM_WATER.files.length - 1);
  await assert.rejects(loadFilmWater({ loadImage, fetcher, held }));
  assert.equal(calls.length - first, 2, "only the two that failed, again");
  assert.equal(calls[first], calls[0]);
  for (const map of Object.values(held)) map.dispose();
});

test("leaving while it loads drops what arrives late", async () => {
  let give;
  const freed = [],
    r = rig({ load: () => new Promise((resolve) => (give = resolve)) });
  r.owner.setActive(true);
  r.owner.take({ revealed: true });
  r.owner.setActive(false);
  const map = new Texture();
  map.addEventListener("dispose", () => freed.push("late"));
  give({ level: map });
  await settle();
  assert.deepEqual([freed, r.owner.status], [["late"], "waiting"]);
  r.owner.dispose();
});

test("the page asks for the water's module only once the opening is over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const before = globalThis.location,
    site = globalThis.BabelSite;
  globalThis.location = { search: "?film=water" };
  try {
    let ready = false,
      stone = false;
    const clock = { uniform: { value: 0 }, tick() {} },
      host = { classList: { contains: () => ready } },
      rendering = { renderer: { domElement: { parentNode: host } } },
      wait = async (ms) => {
        for (let gone = 0; gone < ms; gone += 100) {
          t.mock.timers.tick(100);
          await settle(2);
        }
      },
      open = (tier) => {
        const sea = createSea({
          lib,
          clock,
          rendering: { ...rendering, assetTier: tier, tier },
          land: { stoneHere: () => stone },
        });
        sea.setActive(true);
        sea.take({ cut: true, running: true });
        return sea;
      },
      sea = open("high"),
      light = open("balanced");
    await wait(4000);
    assert.equal(sea.film, null, "nothing while the opening plays");
    ready = true;
    await wait(4000);
    assert.equal(sea.film, null, "nor before the page's own stone is here");
    stone = true;
    await wait(1000);
    assert.equal(sea.film, null, "nor before the opening's own work has settled");
    await wait(1500);
    for (let i = 0; i < 50 && !sea.film; i++) await settle();
    assert.notEqual(sea.film, null, "then it is fetched");
    assert.equal(light.film, null, "and never where the film does not fit");
    sea.dispose();
    light.dispose();
    // Data saver that comes on while the opening runs: asked again at its end, the answer is no.
    ready = false;
    const saved = open("high");
    await wait(1000);
    globalThis.BabelSite = { ...site, scene: { detectSaveData: () => true } };
    ready = true;
    await wait(4000);
    for (let i = 0; i < 50; i++) await settle();
    assert.equal(saved.film, null, "nor once the visitor saves data");
    saved.dispose();
  } finally {
    if (site === undefined) delete globalThis.BabelSite;
    else globalThis.BabelSite = site;
    if (before === undefined) delete globalThis.location;
    else globalThis.location = before;
  }
});
