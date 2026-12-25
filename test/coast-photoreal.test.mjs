import assert from "node:assert/strict";
import test from "node:test";
import { RAPIDS, SEA, createSea, rapidsFrame, rapidsGlsl, riverFalls } from "../src/scene/ocean.js";
import { RIVER_LINE } from "../src/scene/terrain-build.js";
import { flat } from "./support/code.mjs";

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lib = {
  MIST_UNIFORMS: {},
  RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
  FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
  SLATE_TEXT_GUARD: "",
  MIST_PARS: "",
};
const clock = () => ({ uniform: { value: 0 }, tick: () => 0 });

test("the delivered rapids keep crossing waves at the banks and coherent downstream flow in the centre", () => {
  const shader = flat(rapidsGlsl("probe", rapidsFrame(riverFalls(RIVER_LINE)))),
    bankExpression = shader.match(/float banks=(.+?),c2=/)?.[1],
    wave = shader.match(/g\+=([\d.]+)\*a\*vec2\(([^;]+)\);/);
  assert.ok(wave && bankExpression.startsWith("smoothstep("));
  const bank = new Function("r", "smoothstep", `return ${bankExpression};`),
    components = wave[2].split(/,(?![^()]*\))/),
    evaluate = components.map(
      (body) =>
        new Function("banks", "ph", "c2", "c3", `return ${body.replaceAll("cos(", "Math.cos(")};`),
    );
  assert.equal(evaluate.length, 2);
  assert.equal(bank(0, smoothstep), 0);
  assert.equal(bank(0.4, smoothstep), 0);
  assert.equal(bank(0.95, smoothstep), 1);
  let energy = 0;
  for (let i = 0; i < 300; i++) {
    const ph = i * 0.37,
      c2 = i * 0.51,
      c3 = i * 0.27 + 0.7;
    assert.equal(evaluate[0](bank(0, smoothstep), ph, c2, c3), Math.cos(ph));
    assert.ok(Math.abs(evaluate[1](bank(0, smoothstep), ph, c2, c3)) === 0);
    energy += evaluate[1](bank(0.95, smoothstep), ph, c2, c3) ** 2;
  }
  assert.ok(
    energy / 300 > 0.015,
    "banks retain lateral disturbance rather than flattening all water",
  );
});

test("the delivered fine white streaks converge to their mean once a pixel cannot resolve them", () => {
  const shader = flat(rapidsGlsl("probe", rapidsFrame(riverFalls(RIVER_LINE)))),
    expression = shader.match(/float streakFoam=([^;]+);/)?.[1];
  assert.ok(expression);
  const evaluate = new Function(
    "sx",
    "sp",
    "fp",
    "smoothstep",
    "mix",
    "min",
    `return ${expression.replaceAll("s.x", "sx")};`,
  );
  const mix = (a, b, t) => a + (b - a) * t;
  for (const speed of [RAPIDS.from, 1, RAPIDS.to]) {
    const resolved = [],
      unresolved = [];
    for (let sx = -1; sx <= 1; sx += 0.02) {
      resolved.push(evaluate(sx, speed, 0.001, smoothstep, mix, Math.min));
      unresolved.push(evaluate(sx, speed, 10, smoothstep, mix, Math.min));
    }
    assert.ok(Math.max(...resolved) - Math.min(...resolved) > 0.95);
    assert.ok(
      unresolved.every((value) => value === 0.22),
      "no raw s.x foam survives unresolved",
    );
  }
  assert.match(shader, /float foam=max\([^;]+streakFoam\*smoothstep/);
});

test("the sea mirror includes the actual displaced broad swell and its analytic slopes", () => {
  const sea = createSea({ lib, clock: clock() });
  try {
    const shader = flat(sea.material.fragmentShader),
      terms = [
        ...shader.matchAll(
          /g\+=vec2\(([-\d.]+),([-\d.]+)\)\*([\d.]+)\*cos\(dot\(vec2\([^)]+\),P.xz\)\*([\d.]+)-seaTime\*([\d.]+)\+([\d.]+)\)\*f;/g,
        ),
      ];
    assert.equal(terms.length, SEA.swell.length);
    for (let i = 0; i < terms.length; i++) {
      const [, dx, dz, slope, k, w, phase] = terms[i].map(Number),
        [length, amplitude, heading] = SEA.swell[i],
        direction = (heading * Math.PI) / 180;
      assert.ok(Math.abs(dx - Math.cos(direction)) < 1e-5);
      assert.ok(Math.abs(dz - Math.sin(direction)) < 1e-5);
      assert.ok(Math.abs(k - (2 * Math.PI) / length) < 1e-5);
      assert.ok(Math.abs(w - Math.sqrt((32.2 * 2 * Math.PI) / length)) < 1e-5);
      assert.ok(Math.abs(phase - i * 1.7) < 1e-5);
      for (let sample = 0; sample < 60; sample++) {
        const x = sample * 1.19,
          z = sample * -0.73,
          t = sample * 0.13,
          h = 0.001,
          height = (x, z) => amplitude * Math.sin((dx * x + dz * z) * k - t * w + phase),
          gx = (height(x + h, z) - height(x - h, z)) / (2 * h),
          gz = (height(x, z + h) - height(x, z - h)) / (2 * h),
          cosine = Math.cos((dx * x + dz * z) * k - t * w + phase);
        assert.ok(Math.abs(gx - dx * slope * cosine) < 1e-5);
        assert.ok(Math.abs(gz - dz * slope * cosine) < 1e-5);
      }
    }
    assert.ok(
      shader.indexOf(terms[0][0]) < shader.indexOf("vec2 gw=g"),
      "cliff reflection uses the swell too",
    );
  } finally {
    sea.dispose();
  }
});

test("near-shore foam follows the rastered swell while the raised horizon retains its level-plane projection", () => {
  const sea = createSea({ lib, clock: clock() });
  try {
    const shader = flat(sea.material.fragmentShader),
      rim = shader.match(/float rim=(smoothstep\([^;]+);/)?.[1],
      point = shader.match(/vec3 P=mix\(vSeaW,cameraPosition\+V\*t,([^;]+)\);/)?.[1],
      distance = shader.match(/float fp=max\((mix\([^;]+?\))\*length\(fwidth\(V\)\)/)?.[1];
    assert.ok(rim && point && distance);
    const weight = new Function(
        "radius",
        "smoothstep",
        `return ${rim.replace("length(vSeaW.xz-cameraPosition.xz)", "radius")};`,
      ),
      range = new Function("L", "t", "rim", "mix", `return ${distance};`),
      mix = (a, b, u) => a + (b - a) * u,
      eye = [0, 3, 0],
      sample = (radius, y) => {
        const surface = [radius * 0.8, y, radius * 0.6],
          delta = surface.map((n, i) => n - eye[i]),
          L = Math.hypot(...delta),
          V = delta.map((n) => n / L),
          t = Math.min(eye[1] / Math.max(-V[1], 1e-5), 1e4),
          mean = eye.map((n, i) => n + V[i] * t),
          rim = weight(radius, smoothstep);
        return {
          surface,
          mean,
          point: surface.map((n, i) => mix(n, mean[i], rim)),
          footprintDistance: range(L, t, rim, mix),
          L,
          t,
        };
      };
    assert.equal(point, "rim", "position and footprint share the same transition");
    const edges = rim
      .match(/smoothstep\(([\d.]+),([\d.]+),/)
      ?.slice(1)
      .map(Number);
    assert.ok(Math.abs(edges[0] - SEA.rim.from * SEA.radius) < 1e-5);
    assert.equal(edges[1], SEA.radius);
    const raisedEdges = flat(sea.material.vertexShader)
      .match(/float rim=smoothstep\(([\d.]+),([\d.]+),r\);/)
      ?.slice(1)
      .map(Number);
    assert.deepEqual(
      raisedEdges,
      edges,
      "the shading transition follows the existing raised rim, not a new shore mask",
    );
    for (const y of [-0.3, 0.3])
      for (const r of [5, 30, 80, edges[0]]) {
        const s = sample(r, y);
        assert.deepEqual(s.point, s.surface);
        assert.equal(s.footprintDistance, s.L);
        assert.ok(
          Math.hypot(s.mean[0] - s.surface[0], s.mean[2] - s.surface[2]) > 0.4,
          "the old mean plane can address foam across the actual rock-water boundary",
        );
      }
    const far = sample(SEA.radius, 1.5);
    assert.ok(far.point.every((n, i) => Math.abs(n - far.mean[i]) < 1e-10));
    assert.equal(far.footprintDistance, far.t);
    let previous = sample(edges[0] - 0.01, 0.3);
    for (let r = edges[0]; r <= SEA.radius + 0.01; r += 0.1) {
      const next = sample(r, 0.3);
      assert.ok(next.point.every(Number.isFinite));
      assert.ok(Math.hypot(...next.point.map((n, i) => n - previous.point[i])) < 0.2);
      assert.ok(Math.abs(next.footprintDistance - previous.footprintDistance) < 0.2);
      previous = next;
    }
  } finally {
    sea.dispose();
  }
});
