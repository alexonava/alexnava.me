import assert from "node:assert/strict";
import test from "node:test";
import { FORM, flight, landingGlsl, wetStoneGlsl } from "../src/scene/falls-flow.js";

// landingGlsl's flowLanding() and wetStoneGlsl's flowWet(), read back as JavaScript.
const smoothstep = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  mix = (a, b, t) => a + (b - a) * t,
  numbers = (code) => [...code.matchAll(/-?[\d.]+/g)].map(Number);
const line = [...landingGlsl.match(/vec3\[\]\((.+?)\);\n/)[1].matchAll(/vec3\(([^)]+)\)/g)].map(
    (m) => numbers(m[1]),
  ),
  body = landingGlsl.match(/float seaward=smoothstep\([^;]+;/)?.[0] ?? "",
  core = landingGlsl.match(/white=q\*\(([\d.]+)\*exp\(-r\*([\d.]+)\)/),
  solid = landingGlsl.match(/max\(white,([\d.]+)\*exp\(-r\*r\*([\d.]+)\)\)/);

test("the pool's white water follows the whole line the water lands on", () => {
  assert.equal(line.length, 9);
  const place = ([a, t]) => [
    FORM.lip[0] + FORM.across[0] * a + FORM.along[0] * t,
    FORM.lip[1] + FORM.across[1] * a + FORM.along[1] * t,
  ];
  for (let i = 0; i < 9; i++) {
    const b = mix(FORM.wet[0] + 0.1, FORM.wet[1] - 0.1, i / 8),
      [x, , z] = flight(b, FORM.fall),
      [px, pz] = place(line[i]);
    assert.ok(Math.hypot(px - x, pz - z) < 1e-3, `point ${i}`);
    assert.ok(line[i][2] >= 0.7 && line[i][2] <= 1, "even the thin side churns");
  }
});

test("the churn is solid froth at the landing, thins outward and is gone inside its own reach", () => {
  assert.ok(core && solid && body.includes("g.y"), "read the delivered fall-off");
  const white = (r) =>
    Math.max(+core[1] * Math.exp(-r * +core[2]), +solid[1] * Math.exp(-r * r * +solid[2]));
  assert.ok(white(0) > 0.9);
  for (let r = 0; r < 14; r += 0.1) assert.ok(white(r + 0.1) < white(r));
  // The early way out (15 ft from the middle of the line) cuts nothing but the last lace.
  const middle = [0, 5],
    bound = Math.sqrt(numbers(landingGlsl.match(/>(\d+)\.\)return vec4/)[1])[0]);
  assert.equal(bound, 15);
  const reach = Math.max(...line.map(([a, t]) => Math.hypot(a - middle[0], t - middle[1])));
  assert.ok(white(bound - reach) * smoothstep(0.05, 0.2, white(bound - reach)) < 0.2);
});

test("the falls wet the rock behind and beside them, never the plain above", () => {
  const js = wetStoneGlsl
      .match(/\{([\s\S]+)\}$/)[1]
      .replace(/vec2 d=[^;]+;float a=dot\([^)]+\)\),/, "let ")
      .replace(/dot\(d,vec2\([^)]+\)\)/g, "t")
      .replace(/\bsin\(/g, "Math.sin("),
    wet = new Function("a", "t", "h", "smoothstep", js);
  assert.ok(wet(0, -1, 6, smoothstep) > 0.95, "behind the sheet");
  assert.equal(wet(0, -1, 13.5, smoothstep), 0, "nothing over the lip");
  assert.equal(wet(-12, 0, 6, smoothstep), 0);
  assert.equal(wet(12, 0, 6, smoothstep), 0);
  assert.equal(wet(0, 14, 1, smoothstep), 0, "nor the far sand");
  assert.ok(wet(0, 6, 0.5, smoothstep) > 0.9, "the pool's edge is");
});
