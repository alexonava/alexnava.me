import assert from "node:assert/strict";
import test from "node:test";
import { MeshStandardMaterial, ShaderLib } from "three";
import { coastDistance, COAST, SHORE } from "../src/scene/ocean.js";
import { configureGroundShading } from "../src/scene/mud-ground.js";
import {
  COAST_BEDROCK,
  COAST_ROCK,
  coastBedrockWeight,
  shadeCoastBedrock,
  shadeSlateGround,
} from "../src/scene/terrain-build.js";

test("exposed coastal bedrock has bounded continuous coverage, full at the lip and absent inland", () => {
  let lip = 0,
    inland = 0;
  const bearing = (COAST.bearing * Math.PI) / 180,
    n = [Math.cos(bearing), Math.sin(bearing)];
  for (let s = -160; s <= 160; s += 2.3) {
    // Bisect the unchanged shared coastline equation instead of restating it.
    const t = [-n[1] * s, n[0] * s];
    let lo = 70,
      hi = 165;
    for (let k = 0; k < 45; k++) {
      const mid = (lo + hi) / 2;
      if (coastDistance(t[0] + n[0] * mid, t[1] + n[1] * mid) > 0) lo = mid;
      else hi = mid;
    }
    const x = t[0] + (n[0] * (lo + hi)) / 2,
      z = t[1] + (n[1] * (lo + hi)) / 2;
    assert.equal(coastBedrockWeight(x, z), 1);
    lip++;
    for (let d = 0; d < 70; d += 0.125) {
      const a = coastBedrockWeight(x - n[0] * d, z - n[1] * d),
        b = coastBedrockWeight(x - n[0] * (d + 0.001), z - n[1] * (d + 0.001));
      assert.ok(Number.isFinite(a) && a >= 0 && a <= 1);
      assert.ok(Math.abs(a - b) < 0.005, "no threshold seam on a smooth coast segment");
      if (coastDistance(x - n[0] * d, z - n[1] * d) > COAST_BEDROCK.far + COAST_BEDROCK.wobble) {
        assert.equal(a, 0);
        inland++;
      }
    }
  }
  assert.ok(lip > 100 && inland > 1000);
});

test("the shelf and ground share optional albedo and detail bindings without recompiling when a tile lands", () => {
  const material = new MeshStandardMaterial();
  configureGroundShading(material, true, { detail: { isTexture: true } });
  const shader = {
    uniforms: {},
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
  };
  material.onBeforeCompile(shader);
  const uniforms = {
    coastAlbedo: { value: null },
    coastAlbedoOn: { value: 0 },
    coastDetail: { value: null },
    coastDetailOn: { value: 0 },
  };
  assert.equal(shadeSlateGround(shader, uniforms).shore, true);
  for (const name of Object.keys(uniforms)) assert.equal(shader.uniforms[name], uniforms[name]);
  const before = shader.fragmentShader;
  uniforms.coastAlbedo.value = uniforms.coastDetail.value = { isTexture: true };
  uniforms.coastAlbedoOn.value = uniforms.coastDetailOn.value = 1;
  assert.equal(shader.fragmentShader, before);
  assert.match(before, /if\(coastAlbedoOn>\.5\)/);
  // Two turned lookups of each map, blended by a noise, so the tile never repeats.
  assert.equal(before.match(/texture2D\(coastAlbedo,rock[UV]\)/g).length, 2);
  assert.equal(before.match(/texture2D\(coastDetail,rock[UV]\)/g).length, 2);
  assert.match(before, /rockV=mat2\(0\.28,0\.96,-0\.96,0\.28\)\*rockU\*0\.83\+vec2\(0\.41,0\.17\)/);
  // The rock's own detail in place of the soil's relief; without the map, the soil's flattened.
  assert.match(
    before,
    /\*rockR,slateBedrock\)\);\n\}else normal=normalize\(mix\(normal,nonPerturbedNormal,slateBedrock\*\.8\)\);/,
  );
  material.dispose();
});

test("the coast's bedrock runs dark and whole past the shelf, breaks raggedly, and never reaches the tree's ground", () => {
  const { band, ragged, shelf, line } = COAST_ROCK;
  // Whole and at the shelf's own tone where the ground meets the shelf's inner edge.
  assert.ok(SHORE.shelf + ragged[0] < Math.min(band[0], shelf[1]));
  assert.ok(shelf[0] < 1, "darkened toward the shelf, never the shelf lightened toward it");
  // Its edge wanders further than it fades, so it reads as broken rock, not a soft strip.
  assert.ok(ragged[1] > band[1] - band[0]);
  // The tree's ground, 60 units about the trunk, lies past its farthest reach.
  assert.ok(COAST.offset - line - 60 > band[1] + ragged[1]);
});

test("missing bedrock anchors leave every shader field and borrowed binding unchanged", () => {
  const shader = {
      uniforms: { keep: { value: 4 } },
      fragmentShader: "#define STANDARD\ndiffuseColor *= sampledDiffuseColor;",
    },
    original = shader.fragmentShader,
    originalUniforms = { ...shader.uniforms };
  assert.equal(
    shadeCoastBedrock(shader, {
      coastAlbedo: { value: {} },
      coastAlbedoOn: { value: 1 },
      coastDetail: { value: {} },
      coastDetailOn: { value: 1 },
    }),
    false,
  );
  assert.equal(shader.fragmentShader, original);
  assert.deepEqual(shader.uniforms, originalUniforms);
});
