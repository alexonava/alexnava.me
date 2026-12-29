// The wet plain (plain-ground.js, plain-shape.js): its pictures' and files' own promises, each shot's
// light, and its place in the ground's program. How it joins the scene is in terrain-build.test.mjs.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { MeshStandardMaterial, ShaderLib } from "three";
import { configureGroundShading, createSlateContacts } from "../src/scene/mud-ground.js";
import {
  PLAIN,
  PLAIN_ANCHORS,
  PLAIN_FILES,
  PLAIN_KINDS,
  plainUniforms,
  setPlainMaps,
  setPlainShot,
  shadePlain,
} from "../src/scene/plain-ground.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";
import { PLAIN_LIFT, loadPlainLift } from "../src/scene/plain-shape.js";
import { shadedCompile, shadeSlateGround } from "../src/scene/terrain-build.js";
import { compactShaderSource } from "../tools/shader-compact.mjs";
import { preprocess } from "./support/glsl.mjs";

const file = (name) => new URL(`../images/materials/${name}`, import.meta.url);
const values = (uniforms) =>
  Object.fromEntries(
    Object.entries(uniforms)
      .filter(([, { value }]) => value?.toArray)
      .map(([name, { value }]) => [name, value.toArray()]),
  );
const program = (lite, landed = true) => {
  const material = new MeshStandardMaterial();
  if (landed) material.userData.slateRoot = (shader) => shadeSlateGround(shader);
  configureGroundShading(material, true, {
    contacts: createSlateContacts(),
    plain: plainUniforms(),
    lite,
  });
  const shader = {
    uniforms: {},
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
};

test("every picture and file of the plain is here, for each tier", () => {
  for (const name of PLAIN_FILES)
    for (const tail of ["", "-balanced"]) assert.ok(existsSync(file(`${name}${tail}.webp`)), name);
  assert.deepEqual([...PLAIN_LIFT.corner, PLAIN_LIFT.size], [...PLAIN.broad]);
});

test("the plain asks its two shares of each shot's look, and a cut leaves nothing of the last one", () => {
  const moving = plainUniforms();
  assert.equal(moving.plainStill.value, 0.05);
  assert.equal(moving.plainFar.value, 0);
  // Far off it is calmed where a phone sees the falls from before (its look's `face`), and nowhere else.
  for (const { name, look, portrait, phone } of COAST_SHOTS)
    for (const own of [look, portrait?.look, phone?.look]) {
      setPlainShot(moving, own);
      assert.equal(moving.plainFar.value, Number(name === "The falls" && own === phone.look), name);
      assert.equal(moving.plainStill.value, own?.pool ?? 0.05, name);
    }
  setPlainShot(moving, { pool: 0.15 });
  assert.equal(moving.plainStill.value, 0.15);
  setPlainShot(moving, null);
  assert.deepEqual([moving.plainStill.value, moving.plainFar.value], [0.05, 0]);
  // On the lite path alone: high's program never names it.
  const [lite, high] = [true, false].map((small) =>
    preprocess(program(small).fragmentShader)
      .map(([token]) => token)
      .join(" "),
  );
  assert.match(lite, /plainFar/);
  assert.doesNotMatch(high, /plainFar/);
});

test("the pictures bind and withdraw as one, and without them the plain is damp sand", () => {
  const uniforms = plainUniforms(),
    maps = Object.fromEntries(PLAIN_KINDS.map((kind) => [kind, { kind }]));
  const bound = () => Object.values(uniforms).filter(({ value }) => value?.kind).length;
  setPlainMaps(uniforms, maps);
  assert.equal(bound(), PLAIN_KINDS.length);
  assert.equal(uniforms.plainLightNear.value.kind, "light-near");
  assert.equal(uniforms.plainReady.value, 1);
  setPlainMaps(uniforms, null);
  assert.equal(bound(), 0);
  assert.equal(uniforms.plainReady.value, 0);
});

test("the plain owns the ground's light in both programs, and leaves the coast its rock, river and mist", () => {
  for (const lite of [false, true]) {
    const { fragmentShader: code, uniforms } = program(lite);
    for (const name of Object.keys(plainUniforms())) assert.ok(uniforms[name], name);
    assert.equal(code.match(/float plainW ?= ?1\.0-slateBedrock\*slateCoastStudy;/g)?.length, 1);
    assert.ok(code.includes("plainRun=1.-slateCoastStudy; plainW*=plainRun;"), "the river's sheet");
    // The slate's own lights and mirror are laid aside where the plain lies, by as much as it lies there.
    for (const term of [
      "reflectedLight.indirectDiffuse*=1.-plainW",
      "reflectedLight.directSpecular*=1.-plainW",
      "reflectedLight.indirectSpecular*=1.-plainW",
      "slateLampGlint*=1.-plainW",
      "slateMist.w*(1.-plainW*mix(.95,.5,",
      "slateClearShade.w*(1.-plainW) > 0.",
      // Its ripples are filtered by the long side of a pixel's reach, or they sparkle as the lens moves.
      "plPm=max(plPa,plPb)",
      "plainWaves(vMudWorld.xz,plPm,",
      // Its far edge keeps its own tone, and no face turned from the lens mirrors more than level water does.
      "earthHorizon *= (1.-plainW)*smoothstep(",
      "max(dot(plW,plV),plV.y)",
      "smoothstep(.015,.12,plPm)",
    ])
      assert.ok(code.includes(term), term);
    assert.doesNotMatch(code, /PLAIN_(SKY|FLAME|LAMP)\b/);
    assert.equal(/^#define SLATE_LITE/m.test(code), lite);
  }
  // Before the film's terrain lands the ground has no rock and no river's clock: the plain reads neither.
  for (const lite of [false, true]) {
    const { fragmentShader: code } = program(lite, false);
    assert.doesNotMatch(code, /\bfloat slateBedrock\b/);
    assert.match(code, /float plainW ?= ?1\.0;/);
    assert.equal(code.match(/\b(?:const|uniform) float slateFlow\b/g)?.length, 1);
  }
  const untouched = { uniforms: {}, fragmentShader: "void main(){}" };
  assert.equal(shadePlain(untouched, plainUniforms()), false);
  assert.deepEqual(untouched, { uniforms: {}, fragmentShader: "void main(){}" });
});

test("a file that cannot be had, or read, is nothing: never an error", async () => {
  const tries = [
    async () => ({ ok: false, status: 404 }),
    async () => {
      throw new TypeError("offline");
    },
    async () => new Response("not gzip"),
  ];
  for (const get of tries) {
    assert.equal(await loadPlainLift({ get }), null);
  }
  const wanted = [];
  const lift = loadPlainLift({
    get: async (url) => {
      wanted.push(url);
      return new Response(readFileSync(new URL(`..${url}`, import.meta.url)));
    },
  });
  assert.equal(typeof (await lift), "function");
  assert.deepEqual(wanted, ["/images/materials/plain-lift.bin"]);
});

test("the plain finds its places in the ground's shader as written and as the build compacts it", async () => {
  const source = await readFile(new URL("../src/scene/mud-ground.js", import.meta.url), "utf8");
  const built = compactShaderSource(source);
  assert.notEqual(built, source);
  for (const [name, anchor] of Object.entries(PLAIN_ANCHORS))
    for (const text of [source, built])
      assert.equal(text.match(new RegExp(anchor, "g"))?.length, 1, name);
});

test("a stand-in of the ground's material links the very program the ground draws with", () => {
  for (const lite of [false, true]) {
    const material = new MeshStandardMaterial();
    configureGroundShading(material, true, {
      detail: {},
      contacts: createSlateContacts(),
      lite,
      plain: plainUniforms(),
    });
    const compile = (onBeforeCompile) => {
      const shader = {
        uniforms: {},
        vertexShader: ShaderLib.standard.vertexShader,
        fragmentShader: ShaderLib.standard.fragmentShader,
      };
      onBeforeCompile(shader, null);
      return shader;
    };
    const standIn = compile(shadedCompile(material, shadeSlateGround));
    assert.equal(material.userData.slateRoot, undefined, "the ground's own state is left alone");
    material.userData.slateRoot = shadeSlateGround;
    const own = compile(material.onBeforeCompile);
    assert.equal(standIn.vertexShader, own.vertexShader);
    assert.equal(standIn.fragmentShader, own.fragmentShader);
    // The plain comes after the terrain's terms, which it reads: the river, the roots, the coast's rock.
    assert.ok(own.fragmentShader.includes("min(slateRiverR,slateStreamR)"));
  }
});
