import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Vector4 } from "three";
import { SPLASH, SPLASH_SHEET, createSplashes, splashAt } from "../src/scene/coast-splash.js";
import { COAST_PACE, SEA, surgeGlsl } from "../src/scene/ocean.js";

const G = 32.2,
  swell = SEA.swell.map(([length, a, heading]) => ({
    k: (2 * Math.PI) / length,
    a,
    d: [Math.cos((heading * Math.PI) / 180), Math.sin((heading * Math.PI) / 180)],
    w: Math.sqrt((G * 2 * Math.PI) / length),
  })),
  sets = SEA.surf.sets,
  slate = () => ({
    now: new Vector4(),
    a: new Vector4(),
    b: new Vector4(),
    from: new Vector4(),
    mix: new Vector4(),
    last: { value: 0 },
    late: { value: 0 },
  });

test("the sheet's cells lie apart inside it, and both tiers' files are the sheet they say", () => {
  const cells = Object.values(SPLASH_SHEET.runs).flatMap(({ times, cells }) => {
    assert.equal(times.length, cells.length);
    times.reduce((before, now) => (assert.ok(now > before), now));
    return cells;
  });
  for (const [i, [x, y, w, h]] of cells.entries()) {
    assert.ok(x >= 0 && y >= 0 && x + w <= SPLASH_SHEET.width && y + h <= SPLASH_SHEET.height);
    for (const [x2, y2, w2, h2] of cells.slice(i + 1))
      assert.ok(x + w <= x2 || x2 + w2 <= x || y + h <= y2 || y2 + h2 <= y, "two cells overlap");
  }
  for (const own of ["", "-balanced"]) {
    const file = readFileSync(
      new URL(`../images/materials/coast-water-burst${own}.webp`, import.meta.url),
    );
    assert.equal(file.toString("latin1", 12, 16), "VP8 ");
    const [w, h] = [file.readUInt16LE(26) & 16383, file.readUInt16LE(28) & 16383];
    // The quarter-size planes stand under the opacity, a quarter of its height.
    assert.ok(Math.abs(h / w - (SPLASH_SHEET.height * 1.25) / SPLASH_SHEET.width) < 0.01);
    assert.ok(own ? w < SPLASH_SHEET.width : w === SPLASH_SHEET.width);
  }
});

test("a wave goes up on the crest that whitens the rock's foot, and nothing hangs there between", () => {
  // surgeGlsl()'s own arithmetic: the seconds since the crest struck.
  assert.match(surgeGlsl(), /fract\(\(1\.5707963-dot\(vec2\([^)]+\),S\)\*/);
  for (const strike of SPLASH.strikes) {
    const [first] = swell,
      period = (2 * Math.PI) / first.w,
      at = slate(),
      phase =
        (Math.PI / 2 - (first.d[0] * strike.at[0] + first.d[1] * strike.at[1]) * first.k) /
        (2 * Math.PI);
    let up = 0,
      idle = 0;
    for (let t = 100; t < 300; t += 0.02) {
      const turn = phase + t / period,
        since = (turn - Math.floor(turn)) * period,
        shown = splashAt(strike, t, swell, sets, at);
      if (since < strike.late) assert.equal(shown, false, "before its crest");
      if (!shown) {
        idle++;
        continue;
      }
      up++;
      const [size, k] = [at.now.z, at.mix.x];
      assert.ok(size * SPLASH.tall[strike.runs[0]] <= strike.height + 1e-6);
      assert.ok(size * SPLASH.tall[strike.runs[0]] >= strike.height * SPLASH.least - 1e-6);
      assert.ok(k >= 0 && k <= 1 && at.last.value >= 0 && at.last.value <= 1);
    }
    assert.ok(up > 0 && idle > 0);
  }
});

test("between them the two strikes keep water in the air for most of every hold, never still for two seconds", () => {
  const at = slate(),
    step = 0.05;
  let air = 0,
    still = 0,
    longest = 0,
    n = 0;
  for (let t = 60; t < 900; t += step * COAST_PACE, n++) {
    const shown = SPLASH.strikes.some(
      (strike) => splashAt(strike, t, swell, sets, at) && at.last.value > 0.3,
    );
    if (shown) air++;
    still = shown ? 0 : still + step;
    longest = Math.max(longest, still);
  }
  assert.ok(air / n > 0.7, `in the air ${air / n}`);
  assert.ok(longest < 2, `still for ${longest} s`);
});

test("the splashes draw nothing without their picture and free what they made", () => {
  const picture = { value: null },
    clock = { uniform: { value: 0 } },
    { meshes, dispose } = createSplashes({
      uniforms: {},
      relight: () => () => {},
      clock,
      swell,
      sets,
      picture,
      pars: "",
      level: SEA.level ?? -12,
      text: 0.5,
      shade: 0.5,
    });
  assert.equal(meshes.length, SPLASH.strikes.length);
  let freed = 0;
  for (const mesh of meshes) {
    assert.equal(mesh.name, "estate-sea-splash");
    mesh.material.addEventListener("dispose", () => freed++);
    const { pLast } = mesh.material.uniforms,
      seen = () => {
        let most = 0;
        for (let t = 0; t < 8; t += 0.1) {
          clock.uniform.value = t;
          mesh.onBeforeRender();
          most = Math.max(most, pLast.value);
        }
        return most;
      };
    picture.value = null;
    assert.equal(seen(), 0);
    picture.value = {};
    assert.equal(seen(), 1);
  }
  meshes[0].geometry.addEventListener("dispose", () => freed++);
  dispose();
  assert.equal(freed, meshes.length + 1);
});
