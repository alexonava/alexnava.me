import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { FrontSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import {
  FALLS,
  SEA,
  cliffGeometry,
  coastDistance,
  coastGeometrySettings,
  createFalls,
  fallsGeometry,
  fallsNotch,
  rapidsTravel,
  riverFalls,
  riverRunStart,
} from "../src/scene/ocean.js";
import { filmHeight, riverChannel, RIVER_LINE } from "../src/scene/terrain-build.js";
import { flat } from "./support/code.mjs";

// Use the live dune sampler and the actual river/fault intersection, rather
// than a flat substitute: the water must start under the delivered notch's
// shelf and run over its sunken lip to the brink.
const context = { window: { BabelSite: {} } };
vm.runInNewContext(
  readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
  context,
);
const height = riverChannel(filmHeight(context.window.BabelSite.scene.groundHeight, true)).bed,
  drop = riverFalls(RIVER_LINE);
const lib = {
  MIST_UNIFORMS: {},
  RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
  FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
  SLATE_TEXT_GUARD: "",
  MIST_PARS: "",
};

for (const tier of ["high", "balanced"])
  test(`${tier} falls run from under the real shelf over the sunken lip to their brink, clear of the rock`, () => {
    const settings = coastGeometrySettings(tier),
      cliff = new Mesh(
        cliffGeometry(height, settings.cliff, 190, fallsNotch(drop)),
        new MeshBasicMaterial({ side: 2 }),
      ),
      { geometry, plunge } = fallsGeometry(drop, height),
      positions = geometry.attributes.position,
      normals = geometry.attributes.normal,
      flow = geometry.attributes.aFall,
      ray = new Raycaster(),
      at = new Vector3();
    cliff.updateMatrixWorld();
    const { across, ring, rows } = geometry.userData.falls,
      rockAbove = () => {
        ray.set(new Vector3(at.x, at.y + 0.001, at.z), new Vector3(0, 1, 0));
        return ray.intersectObject(cliff)[0];
      };
    try {
      for (let r = 0; r <= FALLS.run; r++)
        for (let c = 0; c < across; c++) {
          const i = r * ring + c;
          at.fromBufferAttribute(positions, i);
          assert.ok(flow.getY(i) < 0.851, "its run to the brink is the glassy river");
          assert.ok(
            at.y <= height.water(at.x, at.z) + 0.15,
            "it runs at the river's upper surface, not the deep bed",
          );
          if (r === 0) {
            // It starts exactly on the same upper datum as the cap; the
            // physical shelf below it is the channel bed, not that surface.
            ray.set(new Vector3(at.x, 20, at.z), new Vector3(0, -1, 0));
            const shelf = ray.intersectObject(cliff)[0];
            assert.ok(Math.abs(height.water(at.x, at.z) - at.y) < 1e-5, "no upper cap/run step");
            if (Math.abs(flow.getX(i)) < 0.8)
              assert.ok(
                shelf && shelf.point.y < at.y - 0.2,
                "real channel bed lies below the joining water",
              );
          } else if (Math.abs(flow.getX(i)) < 0.8)
            // Its edges tuck under the banks beside the sunken lip.
            assert.ok(!rockAbove(), "it runs over the sunken lip, no rock rising through it");
          if (r === FALLS.run)
            assert.ok(
              Math.abs(coastDistance(at.x, at.z)) < 0.02,
              "each stream's brink is on the fault",
            );
        }
      // Falling, it hangs along the cliff, clear of its face but for a graze.
      let under = 0;
      for (let i = (FALLS.run + 4) * ring; i < rows * ring; i++) {
        at.fromBufferAttribute(positions, i);
        const hit = rockAbove();
        if (hit) {
          under++;
          assert.ok(hit.point.y - at.y < 0.3, "never deep inside the cliff");
        }
      }
      assert.ok(under <= 4, "the sheet stays clear of the face");
      // It must stay a continuous, downward falling sheet, including its first
      // strip, with no folded or invalid normals.
      for (let i = 0; i < positions.count; i++) {
        const n = new Vector3().fromBufferAttribute(normals, i);
        assert.ok(n.toArray().every(Number.isFinite));
        assert.ok(Math.abs(n.length() - 1) < 1e-5);
        if (i >= (FALLS.run + 4) * ring && i < rows * ring)
          assert.ok(positions.getY(i) < positions.getY(i - ring));
      }
      assert.ok(positions.getY(rows * ring - 1) < SEA.level);
      assert.ok(coastDistance(plunge[0], plunge[1]) < 0, "the sheet still lands at sea");
    } finally {
      cliff.geometry.dispose();
      cliff.material.dispose();
      geometry.dispose();
    }
  });

test("the waterfall is one watertight outward-facing solid, with irregular physical depth and two visible lateral currents", () => {
  const clock = { uniform: { value: 0 }, tick: () => 0 },
    falls = createFalls({ lib, clock, drop, height, rendering: { tier: "high" } }),
    other = createFalls({ lib, clock, drop, height, rendering: { tier: "balanced" } }),
    geometry = falls.mesh.geometry,
    p = geometry.attributes.position,
    f = geometry.attributes.aFall,
    { across, ring, rows } = geometry.userData.falls,
    a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    ab = new Vector3(),
    ac = new Vector3(),
    normal = new Vector3(),
    edges = new Map(),
    welded = new Map(),
    vertex = [];
  try {
    assert.equal(falls.material.side, FrontSide, "real outward skin is sufficient from every side");
    assert.equal(falls.material.transparent, false, "the depth stamp is not visual alpha blending");
    assert.equal(falls.material.depthWrite, true, "near skin occludes the back in the same draw");
    assert.equal(falls.material.depthTest, true);
    assert.deepEqual(
      falls.mesh.children,
      [falls.splash],
      "its splash its only child: one points draw",
    );
    assert.equal(geometry.groups.length, 0, "one mesh and material remain one draw");
    assert.ok(geometry.index.count / 3 <= 1700);
    assert.deepEqual(p.array, other.mesh.geometry.attributes.position.array);
    assert.deepEqual(geometry.index.array, other.mesh.geometry.index.array);
    let volume = 0;
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].join(":");
      if (!welded.has(key)) welded.set(key, i);
      vertex[i] = welded.get(key);
    }
    const lateralArea = [0, 0],
      sideEyes = [
        new Vector3(-drop.heading[1], 0, drop.heading[0]),
        new Vector3(drop.heading[1], 0, -drop.heading[0]),
      ];
    for (let i = 0; i < geometry.index.count; i += 3) {
      const indices = [0, 1, 2].map((n) => geometry.index.getX(i + n));
      a.fromBufferAttribute(p, indices[0]);
      b.fromBufferAttribute(p, indices[1]);
      c.fromBufferAttribute(p, indices[2]);
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      assert.ok(normal.lengthSq() > 1e-12, "no collapsed wall or cap triangles");
      if (indices.every((index) => f.getY(index) < 0.801))
        assert.ok(
          normal.x * drop.heading[0] + normal.z * drop.heading[1] < 0,
          "every head cap triangle faces upstream",
        );
      if (indices.every((index) => f.getY(index) > 1.999))
        assert.ok(
          normal.y < 0,
          "every concave toe strip faces down, without crossing fan triangles",
        );
      volume += a.dot(ab.crossVectors(b, c)) / 6;
      const lateral =
        indices.some((index) => f.getZ(index) > 0 && f.getZ(index) < 1) &&
        indices.every((index) => Math.abs(f.getX(index)) > 0.99);
      if (lateral)
        sideEyes.forEach((eye, side) => {
          lateralArea[side] += Math.max(0, normal.dot(eye)) / 2;
        });
      for (let j = 0; j < 3; j++) {
        const from = vertex[indices[j]],
          to = vertex[indices[(j + 1) % 3]],
          key = from < to ? `${from}:${to}` : `${to}:${from}`,
          value = edges.get(key) ?? { count: 0, direction: 0 };
        value.count++;
        value.direction += from < to ? 1 : -1;
        edges.set(key, value);
      }
    }
    assert.ok(volume > 2, "a flat DoubleSide curtain has no enclosed water volume");
    for (const edge of edges.values()) {
      assert.equal(edge.count, 2, "no open boundary at either side, head or toe");
      assert.equal(edge.direction, 0, "neighboring faces have coherent outward winding");
    }
    assert.ok(
      lateralArea.every((area) => area > 2),
      `real side-on projected skin area: ${lateralArea}`,
    );
    const depths = [],
      at = (row, column, back) => row * ring + (back ? across + 2 + across - 1 - column : column);
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < across; column++) {
        a.fromBufferAttribute(p, at(row, column, false));
        b.fromBufferAttribute(p, at(row, column, true));
        const depth = a.distanceTo(b);
        assert.ok(depth > 0.2 && depth < 1.9, "bounded positive front/back separation");
        assert.ok(a.y >= b.y - 1e-5);
        if (row >= FALLS.rows - 4) depths.push(depth);
      }
    assert.ok(Math.max(...depths) < 0.75 && Math.min(...depths) > 0.25);
    assert.ok(Math.max(...depths) / Math.min(...depths) > 1.3, "not an extruded constant slab");
    assert.ok([...geometry.attributes.normal.array].every(Number.isFinite));
    const headMiddle = at(0, (across - 1) / 2, false),
      bedMiddle = at(0, (across - 1) / 2, true);
    assert.ok(Math.abs(p.getY(headMiddle) - p.getY(bedMiddle) - FALLS.depth) < 0.001);
    assert.ok(
      geometry.attributes.normal.getY(headMiddle) > 0.95,
      "the upper join keeps a water-surface normal, not the upstream cap's",
    );
    const capMiddle = rows * ring + (across - 1) / 2;
    a.fromBufferAttribute(geometry.attributes.normal, headMiddle);
    b.fromBufferAttribute(geometry.attributes.normal, capMiddle);
    assert.ok(a.dot(b) < 0.1, "the submerged closure has its own normal across the welded seam");
    assert.ok(p.getY(rows * ring - 1) < SEA.level - 0.4, "the closed toe stays submerged");
  } finally {
    falls.dispose();
    other.dispose();
  }
});

test("the delivered width sampling resolves its physical folds instead of aliasing fine corrugations", (t) => {
  const { geometry } = fallsGeometry(drop, height),
    p = geometry.attributes.position,
    { across, ring, rows } = geometry.userData.falls,
    middle = (across - 1) / 2,
    back = (column) => across + 2 + across - 1 - column,
    [hx, hz] = drop.heading,
    expression = flat(fallsGeometry.toString()).match(
      /\bout\s*=\s*([\s\S]*?),\s*x\s*=\s*middle\.brink/,
    )?.[1];
  assert.ok(expression, "evaluate the delivered physical guide, not a copied fold formula");
  const out = new Function(
      "falls",
      "w",
      "t",
      "hw",
      "folding",
      "k",
      "v",
      "smooth",
      `return ${expression};`,
    ),
    smooth = (a, b, x) => {
      const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    },
    subdivisions = (across - 1) * 100,
    flightTimes = Array.from({ length: subdivisions + 1 }, (_, sample) => {
      const w = (sample / subdivisions) * 2 - 1,
        [x, z] = riverRunStart(drop, w);
      return Math.sqrt((2 * (height.water(x, z) - FALLS.draw - SEA.level + 1)) / 32.2);
    });
  let worstError = 0,
    worstRelativeError = 0,
    worstRelativeRms = 0;
  try {
    for (let row = FALLS.run + 1; row < rows; row++) {
      const k = (row - FALLS.run) / (FALLS.rows - FALLS.run),
        v = 0.85 + 1.15 * k,
        hw = drop.lip[2] * (1 + FALLS.spread * k),
        folding = smooth(1.2, 1.65, v),
        delivered = Array.from({ length: across }, (_, column) => {
          const w = (column / (across - 1)) * 2 - 1,
            time = k * flightTimes[column * 100],
            i = row * ring + back(column),
            brink = FALLS.run * ring + column,
            centre = FALLS.run * ring + middle,
            scale = 1 + FALLS.spread * k,
            x = p.getX(centre) + (p.getX(brink) - p.getX(centre)) * scale,
            z = p.getZ(centre) + (p.getZ(brink) - p.getZ(centre)) * scale,
            offset = (p.getX(i) - x) * hx + (p.getZ(i) - z) * hz;
          assert.ok(
            Math.abs(offset - out(FALLS, w, time, hw, folding, k, v, smooth)) < 2e-5,
            "dense evaluator matches actual inner-skin columns",
          );
          return offset - FALLS.push * time * (1 - FALLS.drag * w * w);
        });
      let lo = Infinity,
        hi = -Infinity,
        error = 0,
        squaredError = 0;
      for (let sample = 0; sample <= subdivisions; sample++) {
        const u = sample / 100,
          column = Math.min(across - 2, Math.floor(u)),
          fraction = u - column,
          w = (u / (across - 1)) * 2 - 1,
          time = k * flightTimes[sample],
          physical =
            out(FALLS, w, time, hw, folding, k, v, smooth) -
            FALLS.push * time * (1 - FALLS.drag * w * w),
          interpolated = delivered[column] + (delivered[column + 1] - delivered[column]) * fraction,
          difference = Math.abs(physical - interpolated);
        lo = Math.min(lo, physical);
        hi = Math.max(hi, physical);
        error = Math.max(error, difference);
        squaredError += difference * difference;
      }
      assert.ok(
        error <= 0.02 * hw,
        `row ${row}: physical fold error ${error} exceeds 2% of half-width ${hw}`,
      );
      if (row >= FALLS.rows - 5)
        assert.ok(hi - lo > hw * 0.05, "the lower skin retains real broad folds");
      worstError = Math.max(worstError, error);
      worstRelativeError = Math.max(worstRelativeError, error / (hi - lo));
      worstRelativeRms = Math.max(
        worstRelativeRms,
        Math.sqrt(squaredError / (subdivisions + 1)) / (hi - lo),
      );
    }
    t.diagnostic(JSON.stringify({ worstError, worstRelativeError, worstRelativeRms }));
  } finally {
    geometry.dispose();
  }
});

test("the closed lateral skin retains continuous filtered flow and cannot disappear through silhouette discard", () => {
  const falls = createFalls({ lib, clock: { uniform: { value: 0 }, tick: () => 0 }, drop, height });
  try {
    const shader = falls.material.fragmentShader,
      phase = shader.match(/q=vF.x\+([\d.]+)\*vF.z/),
      side = shader.match(/float side=([^,]+),edge=max\(side,/);
    assert.ok(phase && side);
    assert.ok(!/\bdiscard\b/.test(shader.replace(/\/\/[^\n]*/g, "")));
    assert.ok(shader.includes("fx=fwidth(q)"), "depth-wise current is footprint-filtered too");
    const surface = new Function("depth", `return ${side[1].replaceAll("vF.z", "depth")};`);
    assert.equal(surface(0), 0);
    assert.equal(surface(1), 0);
    assert.equal(surface(0.5), 1, "a grazing side carries water instead of the old clipped edge");
    let previous = -1;
    for (let depth = 0; depth <= 1; depth += 0.01) {
      const q = -1 + Number(phase[1]) * depth;
      assert.ok(q >= previous && q - previous < 0.01);
      previous = q;
    }
  } finally {
    falls.dispose();
  }
});

test("density packets follow the body's measured ballistic travel in seconds, continuously from its river run", () => {
  const falls = createFalls({ lib, clock: { uniform: { value: 0 }, tick: () => 0 }, drop, height }),
    geometry = falls.mesh.geometry,
    p = geometry.attributes.position,
    course = geometry.attributes.aFall,
    travel = geometry.attributes.aTravel,
    { across, ring, rows } = geometry.userData.falls,
    back = (column) => across + 2 + across - 1 - column;
  try {
    assert.ok(travel && travel.itemSize === 1 && travel.count === p.count);
    const vertex = flat(falls.material.vertexShader),
      shader = flat(falls.material.fragmentShader),
      tauExpression = shader.match(/float tau=([^;]+);/)?.[1],
      phaseExpressions = [
        ...shader.matchAll(/fallsSheet\(vec2\([^,]+,([^,]+)\),seaTime\*[\d.]+\)\.x/g),
      ].map((match) => match[1]);
    assert.ok(
      vertex.includes("vTravel=aTravel"),
      "the delivered attribute reaches the fragment shader",
    );
    assert.ok(
      tauExpression && phaseExpressions.length >= 2,
      "probe actual current and packet coordinates",
    );
    const tau = new Function(
        "vTravel",
        "v",
        "min",
        "max",
        "log",
        "clamp",
        `return ${tauExpression};`,
      ),
      clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
      at = (index) =>
        tau(travel.getX(index), course.getY(index), Math.min, Math.max, Math.log, clamp),
      phases = phaseExpressions.map(
        (expression) => new Function("tau", "seaTime", `return ${expression};`),
      ),
      sameCourse = new Map();
    for (let i = 0; i < p.count; i++) {
      const key = `${course.getX(i)}:${course.getY(i)}`;
      if (sameCourse.has(key))
        assert.equal(
          travel.getX(i),
          sameCourse.get(key),
          "front, back, lateral skin and cap use one material clock",
        );
      else sameCourse.set(key, travel.getX(i));
      assert.ok(Number.isFinite(at(i)));
    }
    for (let column = 0; column < across; column++) {
      const brink = FALLS.run * ring + column,
        edge = p.getY(brink);
      assert.ok(at(brink) === 0, "material travel is continuous through each stream's brink");
      for (let row = 0; row <= FALLS.run; row++) {
        const i = row * ring + column,
          remaining = Math.hypot(p.getX(brink) - p.getX(i), p.getZ(brink) - p.getZ(i));
        assert.ok(
          Math.abs(at(i) + rapidsTravel(remaining)) < 2e-6,
          "the upper run uses its actual distance and river speed law",
        );
      }
      let previous;
      for (let row = FALLS.run + 4; row < rows; row++) {
        const i = row * ring + back(column),
          physicalTime = Math.sqrt((2 * (edge - p.getY(i))) / 32.2);
        assert.ok(
          Math.abs(at(i) - physicalTime) < 2e-6,
          "density uses the same physical time as the falling water body",
        );
        if (previous) {
          const dt = physicalTime - previous.time;
          assert.ok(dt > 0);
          for (const phase of phases) {
            const initial = phase(at(previous.index), 2.7),
              advected = phase(at(i), 2.7 + dt),
              stationary = phase(at(previous.index), 2.7 + dt);
            assert.ok(
              Math.abs(initial - advected) < 2e-5,
              "a material packet stays with accelerating water rather than sliding through its volume",
            );
            assert.ok(
              stationary < initial,
              "the same field still moves downstream at a fixed position",
            );
          }
        }
        previous = { index: i, time: physicalTime };
      }
    }
  } finally {
    falls.dispose();
  }
});

test("the waterfall head takes the complete water datum once, independently of its deep channel bed", () => {
  let bedCalls = 0;
  const bed = Object.assign(
      () => {
        bedCalls++;
        return -5;
      },
      {
        water: (x, z) => 0.8 + 0.02 * Math.sin(x * 0.2 + z * 0.1),
      },
    ),
    { geometry } = fallsGeometry(drop, bed),
    p = geometry.attributes.position,
    { across } = geometry.userData.falls;
  try {
    for (let c = 0; c < across; c++) {
      const [x, z] = riverRunStart(drop, (c / (across - 1)) * 2 - 1);
      assert.ok(Math.abs(p.getX(c) - x) < 1e-5 && Math.abs(p.getZ(c) - z) < 1e-5);
      assert.ok(
        Math.abs(p.getY(c) - bed.water(x, z)) < 1e-6,
        "no second shelf lift or bed-height substitution",
      );
    }
    assert.equal(bedCalls, 0, "a provided upper datum is never reconstructed from the deep bed");
  } finally {
    geometry.dispose();
  }
});

test("mist renders at its full rising trajectory while drops retain both shutter endpoints", () => {
  const falls = createFalls({ lib, clock: { uniform: { value: 0 }, tick: () => 0 }, drop, height });
  try {
    const shader = falls.splash.material.vertexShader,
      branches = shader.match(/if\(mist<\.5\)\{(\n[\s\S]*?)\}else\{([\s\S]*?)\}\s*vMist/),
      ballistic = shader.match(/vec3 splashDrop\([^)]*\)\{([^}]+)\}/)?.[1],
      midpoint = shader.match(/gl_Position=mix\(c0,c1,([^;]+)\);/)?.[1];
    assert.ok(branches && ballistic && midpoint);
    const exposure = branches[1]
      .match(/age\+([\d.]+)\*\(1\.-[\d.]+\*coastStudy\)\*mix\(([\d.]+),1\.,r2\)\)/)
      ?.slice(1);
    assert.ok(exposure, "each drop streaks over its own share of the shutter");
    assert.ok(Math.abs(exposure[0] - FALLS.splash.shutter) < 1e-4, "the delivered film shutter");
    // (r2 is held at 0.5 below.)
    const shutter = (exposure[0] * (1 + +exposure[1])) / 2;
    // Run the delivered shader's vertical trajectory and endpoint assignments.
    // X/z do not affect this orthographic projection; GLSL vector assignments
    // copy values, so the tiny scalar evaluator must copy p as well.
    const scalar = (body) =>
        body
          .replace(/p\.xz\+=[^;]+;/g, "")
          .replace(/\bfloat\b/g, "let")
          .replace(/\bexp\(/g, "Math.exp(")
          .replace(/\bp1=p;/g, "p1={...p};"),
      splashDrop = new Function(
        "position",
        "dir",
        "v0",
        "h0",
        "age",
        `let p={...position};${scalar(ballistic)}`,
      ),
      mix = (a, b, t) => a + (b - a) * t,
      sample = (mist, age) => {
        const body = branches[mist ? 2 : 1].split(/\bsz=/)[0];
        return new Function(
          "position",
          "dir",
          "age",
          "r2",
          "r3",
          "splashDrop",
          "mix",
          "coastStudy",
          `let p={...position},p1={...p};${scalar(body)}return {p,p1,drawn:mix(p.y,p1.y,${midpoint})};`,
        )({ y: SEA.level + 0.1 }, null, age, 0.5, 0.5, splashDrop, mix, 0);
      };
    for (const age of [0.1, 1, 2]) {
      const { p, p1, drawn } = sample(true, age),
        expected =
          SEA.level +
          0.1 +
          FALLS.splash.rise[0] * FALLS.splash.rise[1] * (1 - Math.exp(-age / FALLS.splash.rise[1]));
      assert.ok(Math.abs(p.y - expected) < 1e-10);
      assert.equal(p1.y, p.y, "mist has no second shutter position at its old emitter");
      assert.equal(drawn, p.y, "the visible mote and its lighting use the same world position");
    }
    for (const age of [0.1, 0.4, 0.8]) {
      const { p, p1, drawn } = sample(false, age),
        v0 = mix(...FALLS.splash.up, 0.25),
        y = (t) => {
          const k = FALLS.splash.drag,
            e = (1 - Math.exp(-k * t)) / k;
          return SEA.level + 0.1 + v0 * e - (32.2 / k) * (t - e);
        };
      assert.ok(Math.abs(p.y - y(age)) < 1e-10);
      assert.ok(Math.abs(p1.y - y(age + shutter)) < 1e-10);
      assert.notEqual(p1.y, p.y, "drops still span the film shutter's ballistic travel");
      assert.equal(drawn, mix(p.y, p1.y, 0.5));
    }
  } finally {
    falls.dispose();
  }
});

test("the splash goes up in shared bursts under one torn veil, with today's counts on every tier", () => {
  const rendering = { tier: "high" },
    falls = createFalls({
      lib,
      clock: { uniform: { value: 0 }, tick: () => 0 },
      drop,
      height,
      rendering,
    }),
    { geometry, material } = falls.splash,
    seeds = geometry.attributes.aSeed,
    p = geometry.attributes.position,
    { drops, mist, bursts, line } = FALLS.splash,
    [hx, hz] = drop.heading,
    [px, pz, radius] = falls.plunge;
  try {
    assert.deepEqual(
      [drops, mist],
      [
        [3200, 1100],
        [260, 100],
      ],
    );
    assert.equal(seeds.count, drops[0] + mist[0]);
    const beats = new Map();
    let onLine = 0,
      puffs = 0;
    for (let i = 0; i < seeds.count; i++) {
      const outward = (p.getX(i) - px) * hx + (p.getZ(i) - pz) * hz;
      if (seeds.getW(i) > 0) {
        puffs++;
        if (seeds.getW(i) === 1) {
          onLine++;
          assert.ok(Math.abs(outward) <= 0.12 * radius + 1e-4, "born where the sheet strikes");
        }
        continue;
      }
      const along = -(p.getX(i) - px) * hz + (p.getZ(i) - pz) * hx,
        beat = beats.get(seeds.getY(i)) ?? [];
      beat.push(along / radius);
      beats.set(seeds.getY(i), beat);
    }
    assert.equal(puffs, mist[0]);
    assert.ok(
      Math.abs(onLine / puffs - line) < 0.08,
      `share on the landing line: ${onLine / puffs}`,
    );
    assert.equal(beats.size, bursts, "each burst's drops share one beat");
    for (const places of beats.values())
      assert.ok(Math.max(...places) - Math.min(...places) < 0.45, "and one place on the line");
    assert.match(material.vertexShader, /if\(mist<\.5\)\{float beat=/);
    // The noise that tears the mist is the high tier's alone; balanced draws its share.
    const renderer = { getDrawingBufferSize: (v) => v.set(1600, 900) };
    for (const [tier, tear, count] of [
      ["high", 1, drops[0] + mist[0]],
      ["balanced", 0, drops[1] + mist[1]],
    ]) {
      rendering.tier = tier;
      falls.splash.onBeforeRender(renderer);
      assert.equal(material.uniforms.splashTear.value, tear);
      assert.equal(geometry.drawRange.count, count);
    }
    assert.match(material.fragmentShader, /if\(vMist>\.5&&splashTear>\.5\)\{[^}]*shape\*=/);
  } finally {
    falls.dispose();
  }
});
