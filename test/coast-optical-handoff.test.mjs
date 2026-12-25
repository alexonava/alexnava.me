import assert from "node:assert/strict";
import test from "node:test";
import { MeshStandardMaterial, Scene, ShaderLib, Vector3 } from "three";
import {
  createFalls,
  RAPIDS,
  RAPIDS_BODY,
  RIVER_DUSK,
  rapidsWeight,
  riverFalls,
  SEA,
} from "../src/scene/ocean.js";
import {
  RAPIDS_AT,
  PUDDLE_MIRROR,
  RIVER_LINE,
  filmHeight,
  riverAt,
  riverPoint,
  shadeSlateGround,
} from "../src/scene/terrain-build.js";
import { configureGroundShading, SLATE_LIGHT } from "../src/scene/mud-ground.js";

function owners() {
  const mood = { value: 1 },
    ground = new MeshStandardMaterial(),
    shader = {
      uniforms: {},
      vertexShader: ShaderLib.physical.vertexShader,
      fragmentShader: ShaderLib.physical.fragmentShader,
    };
  configureGroundShading(ground, true, { detail: { isTexture: true } });
  ground.onBeforeCompile(shader);
  assert.equal(
    shadeSlateGround(shader, {
      coastStudy: mood,
      coastAlbedo: { value: null },
      coastAlbedoOn: { value: 0 },
      coastDetail: { value: null },
      coastDetailOn: { value: 0 },
    }).puddles,
    true,
  );
  const lib = {
      COAST_MOOD: mood,
      MIST_UNIFORMS: {},
      RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
      FLASH_GROUND: { babelFlash: { value: { x: 0, y: 0, z: 0, w: 0 } } },
      SLATE_TEXT_GUARD: "",
      MIST_PARS: "",
    },
    clock = { uniform: { value: 0 }, tick: () => 0 };
  const falls = createFalls({
    lib,
    clock,
    flow: shader.uniforms.slateFlow,
    rendering: { homeScene: new Scene(), tier: "high" },
    drop: riverFalls(RIVER_LINE),
    height: filmHeight(() => 0, true),
  });
  return {
    ground,
    shader,
    falls,
    lib,
    clock,
    dispose() {
      falls.dispose();
      ground.dispose();
    },
  };
}

// Read the coefficients delivered to each actual shader, then sample real
// joining geometry. This catches unequal caller frames even with an identical
// shared field implementation.
function coordinates(source, prefix) {
  const body = source.match(new RegExp(`vec2 ${prefix}UQ\\(vec2 xz\\)\\{([^}]+)\\}`))?.[1],
    vectors = [...body.matchAll(/vec2\(([-\d.]+),([-\d.]+)\)/g)].map((m) => m.slice(1).map(Number)),
    polynomial = source
      .match(
        new RegExp(
          `float ${prefix}RA\\(vec2 uq\\)\\{return max\\(uq.x-\\(([-\\d.]+)\\+([-\\d.]+)\\*uq.y\\+([-\\d.]+)\\*uq.y\\*uq.y\\),0.\\);\\}`,
        ),
      )
      ?.slice(1)
      .map(Number);
  assert.equal(vectors.length, 3);
  assert.equal(polynomial?.length, 3);
  const radius = source.match(
    prefix === "slateRp" ? /abs\(slateRpWorld.y\)\/([\d.]+)/ : /r=mix\(abs\(u.y\)\/([\d.]+),/,
  )?.[1];
  assert.ok(Number(radius) > 0);
  return (x, z) => {
    const [origin, head, perp] = vectors,
      d = [x - origin[0], z - origin[1]],
      u = -(d[0] * head[0] + d[1] * head[1]),
      q = d[0] * perp[0] + d[1] * perp[1],
      ra = Math.max(0, u - polynomial[0] - polynomial[1] * q - polynomial[2] * q * q),
      r = Math.abs(q) / Number(radius);
    return { q, ra, r, weight: rapidsWeight(ra, r), direction: [-head[0], -head[1]], across: perp };
  };
}

test("actual shared-head stations use one world frame, radius, slope basis and physical crest", () => {
  const o = owners();
  try {
    const ground = o.shader.fragmentShader,
      body = o.falls.material.fragmentShader,
      groundAt = coordinates(ground, "slateRp"),
      bodyAt = coordinates(body, "fallsRp"),
      { position: p, aCourse } = o.falls.mesh.geometry.attributes;
    assert.match(
      ground,
      /if \(slateCoastStudy > \.5\) slateRpU = mix\(slateRpU, slateRpWorld, slateRpBlend\)/,
    );
    assert.match(ground, /slateRpDir = normalize\(mix\(slateRpDir, vec2\(/);
    assert.doesNotMatch(ground, /slateGC \*= 1\.0-\.55/);
    let stations = 0;
    for (let i = 0; i < p.count; i++)
      if (aCourse.getY(i) === 0) {
        stations++;
        const g = groundAt(p.getX(i), p.getZ(i)),
          f = bodyAt(p.getX(i), p.getZ(i));
        assert.deepEqual(g, f, `same world input at actual station ${i}`);
        assert.ok(g.ra < 3, "every joining station uses the fully canonical frame");
        assert.ok(g.weight > 0.99, "the complete shared head is within full common support");
        for (const slope of [
          [0.1, 0.03],
          [-0.06, 0.07],
          [0, 0],
        ]) {
          const normal = (frame) =>
            new Vector3(
              -(frame.direction[0] * slope[0] + frame.across[0] * slope[1]),
              1,
              -(frame.direction[1] * slope[0] + frame.across[1] * slope[1]),
            ).normalize();
          assert.ok(normal(g).distanceTo(normal(f)) < 1e-12);
        }
      }
    assert.ok(stations > 20);
    assert.ok(
      Math.abs(RAPIDS_AT.half - Number(body.match(/r=mix\(abs\(u.y\)\/([\d.]+),/)[1])) < 1e-5,
    );
  } finally {
    o.dispose();
  }
});

test("the canonical join returns to the unchanged curved upstream frame before calm water", () => {
  const o = owners();
  try {
    const expression = o.shader.fragmentShader.match(
      /slateRpBlend = (1\.0-smoothstep\([^;]+);/,
    )?.[1];
    assert.ok(expression);
    const smoothstep = (a, b, x) => {
        const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
        return u * u * (3 - 2 * u);
      },
      f = RAPIDS_AT,
      ra = ([u, q]) => Math.max(0, u - f.brink[0] - f.brink[1] * q - f.brink[2] * q * q),
      blend = new Function("slateRpWorld", "slateRpRA", "smoothstep", `return ${expression};`);
    let calm = 0;
    for (let distance = 0; distance <= 40; distance += 0.25)
      for (let across = -1; across <= 1; across += 0.1) {
        const [x, z, dx, dz] = riverPoint(f.s + distance),
          p = [x - dz * across * f.half, z + dx * across * f.half],
          r = riverAt(...p),
          d = [p[0] - f.lip[0], p[1] - f.lip[1]],
          world = [-d[0] * f.head[0] - d[1] * f.head[1], d[0] * f.perp[0] + d[1] * f.perp[1]],
          oldBlend = smoothstep(3, 8, world[0]),
          old = [
            world[0] + (r.s - f.s - world[0]) * oldBlend,
            world[1] + (r.d * r.side - world[1]) * oldBlend,
          ],
          b = blend(world, ra, smoothstep),
          current = old.map((v, i) => v + (world[i] - v) * b),
          radius = r.r + (Math.abs(world[1]) / f.half - r.r) * b;
        if (ra(old) >= RAPIDS.reach) {
          calm++;
          assert.equal(b, 0);
          assert.deepEqual(current, old);
          assert.equal(radius, r.r);
          assert.equal(rapidsWeight(ra(current), radius), 0);
        }
      }
    assert.ok(calm > 1500, "exercise real calm upstream water across its banks");
  } finally {
    o.dispose();
  }
});

test("the river's clear water keeps the ground's albedo, light balance and mirror on its way over the lip", () => {
  const o = owners();
  try {
    const ground = o.shader.fragmentShader,
      albedo = `vec3(${RAPIDS_BODY.map((v) => String(v)).join(",")})`;
    assert.ok(ground.replaceAll(" ", "").includes(albedo));
    const dusk = `vec3(${RIVER_DUSK.map((v) => String(v)).join(",")})`;
    assert.ok(ground.replaceAll(" ", "").includes(`if(slateCoastStudy>.5)slateSkyW*=${dusk};`));
    // One water: on its run to the lip and in the clear skin of the sheet that leaves it.
    for (const { material } of [o.falls.mesh, o.falls.curtain]) {
      const body = material.fragmentShader;
      assert.equal(Number(body.match(/seaKey.y,0\.\)\*on\*([\d.]+)/)?.[1]), SLATE_LIGHT.key);
      assert.equal(Number(body.match(/seaFill.y,0\.\)\*([\d.]+)/)?.[1]), SLATE_LIGHT.fill);
      assert.match(
        body,
        /\(\.3\*\(seaAmbient\+seaHemiSky\)\+1\.5\*env\)\*vec3\(1\.14,1\.19,1\.25\)/,
      );
      assert.ok(body.includes(`${albedo}*(1.-F)`), "what it mirrors it does not also scatter");
      assert.ok(body.includes(`mix(vec3(1.),${dusk},coastStudy)`), "the same dusk in its mirror");
      assert.match(body, /float F=\.02\+\.98\*pow\(/);
    }
    assert.equal(PUDDLE_MIRROR.f0, 0.02);
    assert.equal(PUDDLE_MIRROR.knee, SEA.knee);
    const [plain, coast] = o.falls.material.fragmentShader
      .match(/\*F\*mix\(([\d.]+),([\d.]+),coastStudy\)/)
      .slice(1)
      .map(Number);
    assert.equal(coast, PUDDLE_MIRROR.sky);
    assert.equal(plain, 2 * SEA.sky);
    assert.ok(
      o.falls.material.fragmentShader.includes(
        `riverLight(babelFlash.x*(1.-b))*${RAPIDS.albedo},coastStudy)`,
      ),
    );
  } finally {
    o.dispose();
  }
});

test("every low view filters the river's ripples by the pixel's own ground, and the coast's own edits stay the coast's", () => {
  const o = owners();
  try {
    const body = o.shader.fragmentShader;
    // Far ripples become sheen in every shot (Portrait looks as low along the river as the coast does).
    assert.match(
      body,
      /slateFPG = slateFP;\s*\{ slateFP = max\(slateFP, [\d.]+\*length\(fwidth\(vMudWorld\.xz\)\)\)/,
    );
    // Each coast-only edit sits behind the shot's switch, so every other shot keeps its river.
    for (const edit of [/slateR\.y = abs\(slateR\.y\);/, /riverBank=smoothstep\(\.8,1\.05,/]) {
      const at = body.search(edit);
      assert.ok(at > 0, `${edit}`);
      assert.equal(body.slice(at).search(edit), 0);
      assert.match(body.slice(at - 40, at), /if ?\(slateCoastStudy ?> ?\.5\) ?\{? ?$/);
    }
    const gains = [...body.matchAll(/riverBank=[^;]*\*(\.\d+);/g)].map((m) => Number(m[1]));
    assert.deepEqual(gains, [0.24, 0.1], "the coast's bank foam is thinner than the plain's");
  } finally {
    o.dispose();
  }
});
