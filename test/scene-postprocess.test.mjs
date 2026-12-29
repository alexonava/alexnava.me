import assert from "node:assert/strict";
import test from "node:test";
import {
  AdditiveBlending,
  Color,
  CustomBlending,
  LinearFilter,
  OneFactor,
  PerspectiveCamera,
  SrcAlphaFactor,
  UnsignedByteType,
  Vector3,
  ZeroFactor,
} from "three";
import {
  DEPTH_LAYER,
  SKY_CODE,
  SKY_MARK,
  SKY_SHARE_GLSL,
  STAR_LAYER,
} from "../src/scene/depth-layers.js";
import {
  FILM_TONE,
  FILM_TONE_GLSL,
  FILM_TONE_UNIFORM,
  FILM_UNTONE_GLSL,
  FILM_UNTONE_SHOT_GLSL,
  FLASH_UNIFORMS,
  HORIZON_AIR_UNIFORM,
  HORIZON_SHARE,
  SHOT_LOOK_DEFAULT,
  applyShotTone,
  filmExposure,
  filmUntoneShot,
  shotLook,
  TEXT_NEAR,
} from "../src/scene/film-light.js";
import { DIRECTED_SHOTS, isUprightPhone } from "../src/scene/directed-shots.js";
import { GOLDEN_SKY } from "../src/scene/estate-sky.js";
import { COAST_SHOTS, FALLS_SHOT } from "../src/scene/ocean.js";
import { SOLAR_LOOK } from "../src/scene/solar-body.js";
import {
  CLEAN_EDGES,
  createPostprocessPipeline,
  DISSOLVE_BRUSH,
  DISSOLVE_SOFT,
  BLOOM_LIGHTS,
  FILM_LOOK,
  LAYER_STAGGER,
  SKY_INK,
  LENS_FX,
  TEXT_KNEE,
  LENS_NEAR,
  keepRows,
  lensSource,
  lensKeepRect,
} from "../src/scene/postprocess.js";
import { compactShaderSource } from "../tools/shader-compact.mjs";
import { flat, source } from "./support/code.mjs";

function createRendererMock() {
  return {
    autoClearColor: true,
    autoClearDepth: true,
    autoClearStencil: true,
    clear() {},
    getPixelRatio() {
      return 1;
    },
    getRenderTarget() {
      return null;
    },
    getSize(target) {
      target.width = 800;
      target.height = 600;
      return target;
    },
    setRenderTarget() {},
  };
}

function createMatchMedia(matches = false) {
  let changeHandler = null;
  const query = {
    matches,
    addEventListener(type, handler) {
      if (type === "change") changeHandler = handler;
    },
    removeEventListener(type, handler) {
      if (type === "change" && changeHandler === handler) changeHandler = null;
    },
  };
  const matchMedia = () => query;
  matchMedia.dispatch = (nextMatches) => {
    query.matches = nextMatches;
    changeHandler?.({ matches: nextMatches });
  };
  return matchMedia;
}

function createPipeline(
  profile,
  {
    reducedTransparency = false,
    matchMedia = createMatchMedia(reducedTransparency),
    onInvalidate,
    bloom,
  } = {},
) {
  return createPostprocessPipeline(createRendererMock(), {}, {}, profile, {
    bloom,
    matchMedia,
    onInvalidate,
  });
}

// The grade as balanced and lean compile it: without high's clean edges.
const plainGrade = (shader) => shader.replace(/#ifdef CLEAN_EDGES[^]*?#endif\n/g, "");

test("postprocess pipeline creates render, bloom, grading, and vignette-grain passes", () => {
  const pipeline = createPipeline({
    postprocessGrading: true,
    postprocessBloom: true,
    postprocessVignette: true,
    postprocessGrain: true,
  });

  assert.equal(pipeline.composer.passes.length, 4);
  assert.equal(pipeline.composer.passes[0], pipeline.passes.render);
  assert.ok(pipeline.composer.passes[1] === pipeline.passes.bloom);
  assert.equal(pipeline.composer.passes[2], pipeline.passes.grading);
  assert.equal(pipeline.composer.passes[3], pipeline.passes.vignetteGrain);
  assert.equal(pipeline.passes.bloom.strength, 0.18);
  assert.equal(pipeline.passes.bloom.radius, 0.45);
  assert.equal(pipeline.passes.bloom.threshold, 0.9);
  assert.equal(pipeline.passes.grading.uniforms.uHighlightWarmMix.value, 0.14);
  assert.equal(pipeline.passes.grading.uniforms.uShadowCoolMix.value, 0.25);
  assert.equal(pipeline.passes.grading.uniforms.uContrast.value, 1.06);
  assert.equal(pipeline.passes.grading.uniforms.uCelMix.value, 0.24);
  assert.deepEqual(pipeline.passes.grading.uniforms.uTexelSize.value.toArray(), [1 / 800, 1 / 600]);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteStrength.value, 0.08);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainStrength.value, 0.022);

  pipeline.dispose();
});

test("only the lean path draws the plain grain, whose cost its GPU can spare", () => {
  for (const lean of [true, false]) {
    const pipeline = createPipeline({ postprocessGrain: true, lean });
    const { defines, fragmentShader } = pipeline.passes.vignetteGrain.material;
    assert.equal(defines.LEAN_GRAIN, lean ? 1 : undefined);
    assert.match(
      fragmentShader,
      /#ifdef LEAN_GRAIN\s+vec2 cells = floor\(vUv [^#]+#else[^#]+#endif/,
    );
    pipeline.dispose();
  }
});

test("high tier enables bloom, grading, vignette, and grain", () => {
  const pipeline = createPipeline({
    postprocessGrading: true,
    postprocessBloom: true,
    postprocessVignette: true,
    postprocessGrain: true,
  });

  assert.equal(pipeline.passes.bloom.enabled, true);
  assert.equal(pipeline.passes.grading.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteEnabled.value, 1);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainEnabled.value, 1);

  pipeline.dispose();
});

test("balanced tier builds no bloom while keeping grading, vignette, and grain", () => {
  const balanced = {
    postprocessGrading: true,
    postprocessBloom: false,
    postprocessVignette: true,
    postprocessGrain: true,
  };
  const pipeline = createPipeline(balanced);

  // A startup that never blooms creates none of its targets and links none of its programs.
  assert.equal(pipeline.passes.bloom, null);
  assert.deepEqual(pipeline.composer.passes, [
    pipeline.passes.render,
    pipeline.passes.grading,
    pipeline.passes.vignetteGrain,
  ]);
  assert.equal(pipeline.passes.grading.uniforms.tHalation.value, null);
  // A startup that blooms builds it whatever profile it is built with, off until a
  // profile turns it on (index.js builds with high's and applies the startup tier's).
  const high = createPipeline(balanced, { bloom: true });
  assert.equal(high.passes.bloom.enabled, false);
  assert.ok(high.composer.passes[1] === high.passes.bloom);
  high.setQualityProfile({ ...balanced, postprocessBloom: true });
  assert.equal(high.passes.bloom.enabled, true);
  high.dispose();
  // And the high profile builds none where the startup never blooms.
  const lean = createPipeline({ ...balanced, postprocessBloom: true }, { bloom: false });
  assert.equal(lean.passes.bloom, null);
  assert.deepEqual(lean.passes.grading.uniforms.uHalation.value.toArray(), [0, 0, 0]);
  lean.dispose();
  assert.equal(pipeline.passes.grading.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteEnabled.value, 1);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainEnabled.value, 1);

  pipeline.dispose();
});

test("a grading-only profile keeps only grading enabled", () => {
  const pipeline = createPipeline({
    postprocessGrading: true,
    postprocessBloom: false,
    postprocessVignette: false,
    postprocessGrain: false,
  });

  assert.equal(pipeline.passes.bloom, null);
  assert.equal(pipeline.passes.grading.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.enabled, false);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteEnabled.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainEnabled.value, 0);

  pipeline.dispose();
});

test("reduced transparency disables vignette but leaves static grain enabled", () => {
  const pipeline = createPipeline(
    {
      postprocessGrading: true,
      postprocessBloom: false,
      postprocessVignette: true,
      postprocessGrain: true,
    },
    { reducedTransparency: true },
  );

  assert.equal(pipeline.passes.vignetteGrain.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteEnabled.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainEnabled.value, 1);

  pipeline.dispose();
});

test("live reduced-transparency changes invalidate a dirty-render scene", () => {
  const matchMedia = createMatchMedia(false);
  let invalidations = 0;
  const pipeline = createPipeline(
    {
      postprocessGrading: true,
      postprocessBloom: false,
      postprocessVignette: true,
      postprocessGrain: false,
    },
    {
      matchMedia,
      onInvalidate() {
        invalidations += 1;
      },
    },
  );

  matchMedia.dispatch(true);
  assert.equal(pipeline.passes.vignetteGrain.enabled, false);
  assert.equal(invalidations, 1);

  matchMedia.dispatch(false);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true);
  assert.equal(invalidations, 2);
  pipeline.dispose();
});

test("setQualityProfile updates adaptive pass enablement without rebuilding the composer", () => {
  const pipeline = createPipeline({
    postprocessGrading: true,
    postprocessBloom: true,
    postprocessVignette: true,
    postprocessGrain: true,
  });

  pipeline.setQualityProfile({
    postprocessGrading: true,
    postprocessBloom: false,
    postprocessVignette: false,
    postprocessGrain: false,
    postprocessSettings: {
      bloomStrength: 0,
      celMix: 0.2,
      contrast: 1.05,
      grainStrength: 0,
      highlightWarmMix: 0.14,
      shadowCoolMix: 0.22,
      vignetteStrength: 0,
    },
  });

  assert.equal(pipeline.passes.bloom.enabled, false);
  assert.equal(pipeline.passes.grading.enabled, true);
  assert.equal(pipeline.passes.vignetteGrain.enabled, false);
  assert.equal(pipeline.passes.bloom.strength, 0);
  assert.equal(pipeline.passes.grading.uniforms.uCelMix.value, 0.2);
  assert.equal(pipeline.passes.grading.uniforms.uContrast.value, 1.05);
  assert.equal(pipeline.passes.grading.uniforms.uHighlightWarmMix.value, 0.14);
  assert.equal(pipeline.passes.grading.uniforms.uShadowCoolMix.value, 0.22);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uVignetteStrength.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uGrainStrength.value, 0);

  pipeline.dispose();
});

test("resize updates texel sampling for the selective ink contour", () => {
  const pipeline = createPipeline({ postprocessGrading: true });
  pipeline.resize(1600, 900);
  assert.deepEqual(pipeline.passes.grading.uniforms.uTexelSize.value.toArray(), [
    1 / 1600,
    1 / 900,
  ]);
  pipeline.dispose();
});

function createWebGL2Renderer({ isWebGL2 = true, maxSamples = 8, colorBufferFloat = true } = {}) {
  return {
    ...createRendererMock(),
    capabilities: { isWebGL2, maxSamples },
    extensions: { has: (name) => colorBufferFloat && name === "EXT_color_buffer_float" },
  };
}

test("a view on its tripod draws half its picture a frame, and whole whatever would show the seam", () => {
  const log = [],
    stencil = { on: false, ref: null, locked: false },
    camera = new PerspectiveCamera(40, 0.6, 1, 100);
  let target = null,
    drawnTo = -1;
  const renderer = {
    ...createWebGL2Renderer(),
    autoClear: true,
    state: {
      buffers: {
        stencil: {
          setTest: (on) => (stencil.on = on),
          setFunc: (func, ref) => (stencil.ref = ref),
          setOp() {},
          setLocked: (on) => (stencil.locked = on),
        },
      },
    },
    getClearColor: (color) => color.set(0),
    getClearAlpha: () => 0,
    setRenderTarget: (next) => (target = next),
    clear: (color, depth, pattern) => log.push(["clear", color, depth, pattern]),
    render(object) {
      assert.equal(renderer.autoClear, false, "a clear would take the pattern");
      const half = stencil.on ? (assert.ok(stencil.locked), stencil.ref) : "whole";
      log.push([object.isMesh ? object.material.name : "scene", half]);
      drawnTo = pipeline.passes.render.weave.targets.indexOf(target);
    },
  };
  const phone = { tier: "balanced", postprocessGrading: true, postprocessSamples: 0 };
  const pipeline = createPostprocessPipeline(renderer, { isScene: true }, camera, phone, {
    matchMedia: createMatchMedia(),
  });
  const render = pipeline.passes.render,
    { readBuffer, writeBuffer } = pipeline.composer,
    { now } = performance;
  let clock = 1000;
  performance.now = () => clock;
  const frame = (ms = 17) => {
    clock += ms;
    log.length = 0;
    render.render(renderer, writeBuffer, readBuffer);
    assert.deepEqual([stencil.on, stencil.locked, renderer.autoClear], [false, false, true]);
    return log.find(([name]) => name === "scene")[1];
  };
  try {
    const { uWeave, tWeave } = pipeline.passes.grading.uniforms,
      names = () => log.map(([name]) => name);
    assert.equal(frame(), "whole");
    assert.deepEqual([names(), drawnTo], [["clear", "scene"], 0]);
    assert.deepEqual(uWeave.value.toArray(), [0, 0, 0]);
    // The halves in turn, each into the target it did not last use: both keep its last two drawings,
    // and the grade is told where the other half's newest lies.
    const seen = [];
    for (let i = 0; i < 6; i++) {
      const half = frame();
      if (i < 2)
        assert.ok(names().includes("BabelWeave") === (i === 0), "the pattern is laid once");
      seen.push([half, drawnTo, ...uWeave.value.toArray()]);
    }
    assert.deepEqual(seen, [
      [1, 1, 1, 1, 0],
      [0, 1, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 0, 1, 0, 0],
      [1, 1, 1, 1, 0],
      [0, 1, 1, 0, 1],
    ]);
    assert.deepEqual(log[0], ["clear", false, true, false], "the other half's colour stays");
    assert.deepEqual(log[1], ["BabelWeaveBlank", 0]);
    assert.equal(tWeave.value, render.weave.targets[1].texture);
    // A cut, or any move; a pause; a flash of lightning; a new size.
    camera.position.x = 1;
    camera.updateMatrixWorld();
    assert.equal(frame(), "whole");
    assert.deepEqual(names(), ["clear", "scene"]);
    assert.equal(frame(), 1);
    assert.equal(frame(400), "whole", "a frame drawn by itself is whole");
    assert.equal(frame(), 0);
    // A shot of fast water is drawn whole each frame, and the next one weaves again.
    pipeline.setWhole(true);
    assert.deepEqual([frame(), frame(), frame()], ["whole", "whole", "whole"]);
    assert.deepEqual(uWeave.value.toArray(), [0, 0, 0]);
    pipeline.setWhole(false);
    assert.equal(frame(), 1);
    assert.equal(frame(), 0);
    FLASH_UNIFORMS.babelFlashLight.value.w = 0.5;
    assert.equal(frame(), "whole");
    assert.equal(frame(), 1);
    FLASH_UNIFORMS.babelFlashLight.value.w = 0;
    assert.equal(frame(), "whole");
    pipeline.composer.setSize(640, 480);
    assert.equal(frame(), "whole");
    frame();
    assert.ok(
      log.some(([name]) => name === "BabelWeave"),
      "a new size lays it again",
    );
    // The grade reads the woven frame, never the read buffer.
    const read = [];
    pipeline.passes.grading.fsQuad.render = () =>
      read.push(pipeline.passes.grading.uniforms.tDiffuse.value);
    pipeline.passes.grading.render(renderer, writeBuffer, readBuffer);
    assert.deepEqual(read, [render.weave.targets[0].texture]);
    // The film's wander would have three frames in ten drawn whole: here the lens stands still.
    pipeline.setFilmTreatment(true);
    pipeline.setFilmTime(1.02);
    assert.deepEqual([...pipeline.weaveOffset()], [0, 0]);
  } finally {
    performance.now = now;
    FLASH_UNIFORMS.babelFlashLight.value.w = 0;
  }
  // Not on high, nor on WebGL1.
  pipeline.setQualityProfile({ ...phone, tier: "high", postprocessSamples: 4 });
  assert.equal(render.weave, null);
  pipeline.setFilmTime(1.02);
  assert.notDeepEqual([...pipeline.weaveOffset()], [0, 0], "whole frames keep the wander");
  pipeline.dispose();
  const old = createPostprocessPipeline(createRendererMock(), {}, {}, phone, {
    matchMedia: createMatchMedia(),
  });
  assert.equal(old.passes.render.weave, null);
  assert.equal(old.composer.renderTarget1.depthBuffer, true);
  old.dispose();
});

test("only the scene pass multisamples on the high tier, and a change rebuilds its target", () => {
  const high = { postprocessGrading: true, postprocessSamples: 4 };
  const balanced = { postprocessGrading: true, postprocessSamples: 0 };
  let ratio = 1;
  const renderer = { ...createWebGL2Renderer(), getPixelRatio: () => ratio };
  const pipeline = createPostprocessPipeline(renderer, {}, {}, high, {
    matchMedia: createMatchMedia(),
  });
  const render = pipeline.passes.render;
  const pingPong = [pipeline.composer.renderTarget1, pipeline.composer.renderTarget2];
  const pingPongState = () => pingPong.map((target) => [target.samples, target.depthBuffer]);

  const sampled = render.sampledTarget;
  assert.equal(sampled.samples, 4);
  assert.deepEqual([sampled.width, sampled.height], [800, 600]);
  assert.equal(sampled.depthBuffer, true, "the scene keeps its depth test");
  assert.deepEqual(
    pingPongState(),
    [
      [0, false],
      [0, false],
    ],
    "full-screen passes pay no resolve and need no depth",
  );
  ratio = 1.5;
  pipeline.composer.setPixelRatio(ratio);
  assert.deepEqual(
    [sampled.width, sampled.height],
    [1200, 900],
    "the target follows device pixels",
  );

  const pingPongDisposals = pingPong.map(() => 0);
  pingPong.forEach((target, index) =>
    target.addEventListener("dispose", () => (pingPongDisposals[index] += 1)),
  );
  let sampledDisposals = 0;
  sampled.addEventListener("dispose", () => (sampledDisposals += 1));
  pipeline.setQualityProfile(balanced);
  assert.equal(render.sampledTarget, null);
  assert.equal(sampledDisposals, 1);
  assert.deepEqual(
    pingPongState(),
    [
      [0, true],
      [0, true],
    ],
    "the scene draws straight into them",
  );
  assert.deepEqual(pingPongDisposals, [1, 1]);
  pipeline.setQualityProfile(balanced);
  assert.deepEqual(pingPongDisposals, [1, 1], "an unchanged count keeps the targets");
  pipeline.setQualityProfile(high);
  assert.equal(render.sampledTarget.samples, 4);
  assert.deepEqual([render.sampledTarget.width, render.sampledTarget.height], [1200, 900]);
  assert.deepEqual(pingPongState(), [
    [0, false],
    [0, false],
  ]);
  pipeline.dispose();

  for (const [limitedRenderer, expected] of [
    [createWebGL2Renderer({ isWebGL2: false, maxSamples: 0 }), 0],
    [createWebGL2Renderer({ colorBufferFloat: false }), 0],
    [createWebGL2Renderer({ maxSamples: 2 }), 2],
    [createRendererMock(), 0],
  ]) {
    const limited = createPostprocessPipeline(limitedRenderer, {}, {}, high, {
      matchMedia: createMatchMedia(),
    });
    assert.equal(limited.passes.render.sampledTarget?.samples ?? 0, expected);
    assert.equal(limited.composer.renderTarget1.samples, 0);
    assert.equal(limited.composer.renderTarget2.samples, 0);
    limited.dispose();
  }
});

test("a multisampled scene resolves once and is copied into the read buffer", () => {
  const draws = [];
  let target = null;
  const renderer = {
    ...createWebGL2Renderer(),
    autoClear: true,
    clear() {
      draws.push(["clear", target]);
    },
    setRenderTarget(next) {
      target = next;
    },
    render(object) {
      draws.push([object.isMesh ? "copy" : "scene", target]);
    },
  };
  const scene = { isScene: true };
  const pipeline = createPostprocessPipeline(
    renderer,
    scene,
    {},
    { postprocessGrading: true, postprocessSamples: 4 },
    { matchMedia: createMatchMedia() },
  );
  const render = pipeline.passes.render;
  const { readBuffer, writeBuffer } = pipeline.composer;

  render.render(renderer, writeBuffer, readBuffer);
  assert.deepEqual(draws, [
    ["clear", render.sampledTarget],
    ["scene", render.sampledTarget],
    ["copy", readBuffer],
  ]);
  assert.equal(render.copyQuad.material.uniforms.tDiffuse.value, render.sampledTarget.texture);
  assert.equal(render.needsSwap, false, "later passes read the copy from the read buffer");

  draws.length = 0;
  render.renderToScreen = true;
  render.render(renderer, writeBuffer, readBuffer);
  assert.deepEqual(
    draws,
    [
      ["clear", null],
      ["scene", null],
    ],
    "a final scene pass draws directly",
  );

  draws.length = 0;
  render.renderToScreen = false;
  pipeline.setQualityProfile({ tier: "high", postprocessGrading: true, postprocessSamples: 0 });
  render.render(renderer, writeBuffer, readBuffer);
  assert.deepEqual(
    draws,
    [
      ["clear", readBuffer],
      ["scene", readBuffer],
    ],
    "no samples, no copy",
  );
  pipeline.dispose();
});

// The nearest half-float, as the multisampled target and its resolve store a value.
const half = (v) => {
  if (!v) return 0;
  const step = 2 ** (Math.max(-14, Math.floor(Math.log2(Math.abs(v)))) - 10);
  return Math.round(v / step) * step;
};
const skyShare = new Function(
  "a",
  "ceil",
  SKY_SHARE_GLSL.slice(SKY_SHARE_GLSL.indexOf("{") + 1, SKY_SHARE_GLSL.lastIndexOf("}")),
);

test("a resolved pixel tells how many of its samples were sky, and its codes come back whole", () => {
  // Every four samples a pixel can hold: the sky, its star and glow, and the nearer layers.
  const samples = [
    [SKY_MARK, 0],
    [SKY_MARK + STAR_LAYER, STAR_LAYER],
    [SKY_MARK + 2 * STAR_LAYER, 2 * STAR_LAYER],
    ...[DEPTH_LAYER.mountains, DEPTH_LAYER.ground, 1].map((code) => [Number(code), Number(code)]),
  ];
  const mean = (list, at) => list.reduce((sum, sample) => sum + sample[at], 0) / 4;
  for (const a of samples)
    for (const b of samples)
      for (const c of samples)
        for (const d of samples) {
          const pixel = [a, b, c, d],
            alpha = half(
              mean(
                pixel.map(([written]) => [half(written)]),
                0,
              ),
            ),
            share = skyShare(alpha, Math.ceil);
          assert.equal(share, pixel.filter(([written]) => written < 0).length / 4);
          // The scene's copy takes the mark off again.
          assert.ok(Math.abs(alpha - SKY_MARK * share - mean(pixel, 1)) < 0.003);
        }
  assert.equal(skyShare(0, Math.ceil), 0, "an unmarked sky has no share to split");
  assert.equal(half(SKY_MARK), SKY_MARK, "a whole sky pixel's code is exact");
});

test("the sky is marked and edges are taken apart only in film, while the scene multisamples", () => {
  const high = { postprocessGrading: true, postprocessSamples: 4 },
    balanced = { postprocessGrading: true, postprocessSamples: 0 };
  const build = (profile, samples) =>
    createPostprocessPipeline(createWebGL2Renderer(), {}, {}, profile, {
      matchMedia: createMatchMedia(),
      samples,
    });
  const pipeline = build(high, 4),
    { grading, render } = pipeline.passes,
    state = () => [grading.uniforms.uEdges.value, grading.uniforms.tCover.value, SKY_CODE.value];
  assert.equal(grading.material.defines.CLEAN_EDGES, 1);
  assert.deepEqual(state(), [0, null, 0], "not outside the film");
  pipeline.setFilmTreatment(true);
  assert.deepEqual(state(), [1, render.sampledTarget.texture, SKY_MARK]);
  // The copy takes the mark off, so the bloom, the lens and the cut read the plain codes.
  assert.ok(
    flat(render.copyQuad.material.fragmentShader).includes(
      `gl_FragColor = texture2D(tDiffuse, vUv); gl_FragColor.a -= ${SKY_MARK} * skyShare(gl_FragColor.a);`,
    ),
  );
  // A drop to balanced leaves no mark behind and frees the target it read; back up, all returns.
  pipeline.setQualityProfile(balanced);
  assert.deepEqual(state(), [0, null, 0]);
  pipeline.setQualityProfile(high);
  assert.deepEqual(state(), [1, render.sampledTarget.texture, SKY_MARK]);
  pipeline.setFilmTreatment(false);
  assert.deepEqual(state(), [0, null, 0]);
  pipeline.setFilmTreatment(true);
  pipeline.dispose();
  assert.equal(SKY_CODE.value, 0, "a disposed pipeline leaves the sky unmarked");
  // A startup tier without samples never carries the code, so balanced and lean pay nothing: not even
  // built with high's profile, as index.js builds every pipeline before it applies the startup's.
  build(balanced).dispose();
  const lean = build(high, 0);
  assert.equal(lean.passes.grading.material.defines.CLEAN_EDGES, undefined);
  lean.setFilmTreatment(true);
  assert.deepEqual([lean.passes.grading.uniforms.uEdges.value, SKY_CODE.value], [0, 0]);
  lean.setQualityProfile(balanced);
  assert.equal(lean.passes.grading.material.defines.CLEAN_EDGES, undefined);
  assert.equal(SKY_CODE.value, 0);
  const shader = lean.passes.grading.material.fragmentShader;
  assert.ok(shader.includes("float share = splitEdge(texel, back)"));
  assert.doesNotMatch(
    shader.replace(/#ifdef (?:CLEAN_EDGES|WOVEN)[^]*?(?:#else|#endif)/g, ""),
    /splitEdge|tCover|uEdges|textureSize|share|behind|\bback\b|develop|finish/,
    "all of it stands behind the define",
  );
  lean.dispose();
});

test("an edge pixel shows its two surfaces' own tones laid together, not the tone of their average", () => {
  const pipeline = createPipeline({ postprocessGrading: true });
  const shader = flat(pipeline.passes.grading.material.fragmentShader);
  // What the pass computes, run below on whole surfaces; only nearer codes and
  // the sky with its star are read as whole.
  for (const line of [
    "if (share > 0.9 || (!sky && (code < 0.34 || wholeLayer(code)))) return 0.0;",
    "if (whole && tap.a > code) near = min(near, tap.a);",
    `if (sky ? tap.a < ${CLEAN_EDGES.sky} : whole && tap.a > 0.3 && tap.a < code) {`,
    "if (n < 0.5) return 0.0; back = sum / n; if (!sky) share = (near - code) / (near - back.a);",
    "front = vec4(max(front.rgb - share * back.rgb, 0.0) / (1.0 - share), sky ? min(code / (1.0 - share), 1.0) : near);",
    "vec4 back; float share = splitEdge(texel, back), sceneBehind = 0.0; vec3 behind = vec3(0.0); if (share > 0.0) behind = develop(back, sceneBehind);",
    ...[
      [
        "mix(",
        ", vec3(0.035, 0.055, 0.095), clamp(inkContour * uInkMix * skyInk * inkWeight, 0.0, 1.0));",
      ],
      ["1.0 - (1.0 - ", ") * (1.0 - clamp(halo * uHalation * warm, 0.0, 1.0));"],
    ].map(([a, b]) => `color = ${a}color${b} #ifdef CLEAN_EDGES behind = ${a}behind${b} #endif`),
    "if (share > 0.0) { color = mix(clamp(color, 0.0, 1.0), clamp(finish(behind, sceneBehind), 0.0, 1.0), share);",
    "if (share >= 0.5 && texel.a <= 0.8) texel.a = back.a;",
  ])
    assert.ok(shader.includes(line), line);
  // The star's code and its glow's still read as sky, a quarter of the ranges over the sky does not.
  assert.ok(
    2 * STAR_LAYER < CLEAN_EDGES.sky && CLEAN_EDGES.sky < Number(DEPTH_LAYER.mountains) / 4,
  );
  const whole = (code) => Math.abs(((code * 3 + 0.5) % 1) - 0.5) < 0.02;
  for (const code of Object.values(DEPTH_LAYER).map(Number)) assert.ok(whole(code));
  assert.ok(whole(1));
  // Portrait's tone on bark against the warm sky, and the lit layers over each other.
  const tone = [1.6 * filmExposure(), 1.85, 0.3],
    mix = (a, b, t) => a * (1 - t) + b * t,
    oetf = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
    show = (scene) => {
      const { balance, saturation, shade } = FILM_TONE,
        x = scene.map((v, i) => v * tone[0] * balance[i]),
        l = 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2],
        kept = mix(shade.saturation, saturation, glslSmoothstep(shade.from, shade.to, l)),
        t = l ** tone[1] / (l ** tone[1] + tone[2]);
      return x.map((v) => oetf((mix(l, v, kept) * t) / l));
    };
  const sky = [194, 125, 83].map((v) => v / 255),
    bark = [0.1, 0.07, 0.05],
    ground = [0.9, 0.6, 0.4],
    level = (c) => c.map((v) => Math.round(v * 255));
  const pixel = (nearer, farther, cover, isSky) => {
    const nearCode = 1,
      farCode = isSky ? 0 : Number(DEPTH_LAYER.ground),
      light = nearer.map((v, i) => half(mix(farther[i], v, cover))),
      marked = half(mix(isSky ? SKY_MARK : farCode, nearCode, cover));
    let share = skyShare(marked, Math.ceil);
    const code = marked - SKY_MARK * share;
    if (!isSky) share = (nearCode - code) / (nearCode - farCode);
    const front = light.map((v, i) => Math.max(v - share * farther[i], 0) / (1 - share));
    return show(front).map((v, i) => mix(v, isSky ? farther[i] : show(farther)[i], share));
  };
  assert.deepEqual(level(pixel(bark, sky, 0.25, true)), [151, 99, 67]);
  for (const cover of [0.25, 0.5, 0.75])
    for (const [farther, isSky] of [
      [sky, true],
      [ground, false],
    ]) {
      const film = show(bark).map((v, i) => mix(isSky ? farther[i] : show(farther)[i], v, cover));
      pixel(bark, farther, cover, isSky).forEach((v, i) =>
        assert.ok(Math.abs(v - film[i]) < 1.5 / 255, `${cover} over ${isSky ? "sky" : "ground"}`),
      );
    }
  pipeline.dispose();
});

test("bloom keeps its CSS-pixel resolution while the composer follows device pixels", () => {
  let ratio = 1;
  const renderer = { ...createRendererMock(), getPixelRatio: () => ratio };
  const pipeline = createPostprocessPipeline(
    renderer,
    {},
    {},
    { postprocessBloom: true },
    {
      matchMedia: createMatchMedia(),
    },
  );
  const bloom = pipeline.passes.bloom;
  assert.equal(bloom.renderTargetBright.width, 400);

  ratio = 1.5;
  pipeline.composer.setPixelRatio(ratio);
  pipeline.resize(800, 600);
  assert.equal(pipeline.composer.renderTarget1.width, 1200);
  assert.equal(pipeline.composer.renderTarget1.height, 900);
  assert.equal(bloom.renderTargetBright.width, 400, "the glow keeps its reviewed spread");
  assert.equal(bloom.renderTargetBright.height, 300);
  assert.deepEqual(
    pipeline.passes.grading.uniforms.uTexelSize.value.toArray(),
    [1 / 800, 1 / 600],
    "the ink contour samples one CSS pixel apart",
  );
  pipeline.dispose();
});

test("dispose releases pipeline resources without throwing", () => {
  const pipeline = createPipeline({
    postprocessGrading: true,
    postprocessBloom: true,
    postprocessVignette: true,
    postprocessGrain: true,
  });

  assert.doesNotThrow(() => pipeline.dispose());
});

test("film grading survives quality changes and restores the current profile without adding passes", () => {
  const profile = {
    postprocessBloom: true,
    postprocessGrading: true,
    postprocessVignette: true,
    postprocessGrain: true,
  };
  const pipeline = createPipeline(profile),
    g = pipeline.passes.grading.uniforms,
    v = pipeline.passes.vignetteGrain.uniforms;
  pipeline.setFilmTreatment(true);
  pipeline.setTextProtection(true, 0.3);
  assert.equal(pipeline.composer.passes.length, 4);
  // The cloud artwork keeps continuous shade and soft edges through quality changes.
  assert.equal(g.uCelMix.value, 0);
  assert.equal(g.uInkMix.value, SKY_INK.mix);
  assert.deepEqual(g.uInkVary.value.toArray(), [SKY_INK.vary, SKY_INK.scale]);
  // A firmer film contrast over the soft highlight shoulder; the print film's split
  // tone and grain (FILM_LOOK).
  assert.equal(g.uContrast.value, 1.06);
  assert.equal(g.uHighlightWarmMix.value, FILM_LOOK.print.warm);
  assert.equal(g.uShadowCoolMix.value, FILM_LOOK.print.cool);
  assert.equal(pipeline.passes.bloom.strength, 0.2);
  assert.equal(v.uGrainStrength.value, FILM_LOOK.grain.strength);
  assert.equal(v.uVignetteStrength.value, 0.12);
  // Halation where the bloom draws, the print's toe.
  assert.deepEqual(
    g.uHalation.value.toArray(),
    FILM_LOOK.halation.color.map((c) => c * FILM_LOOK.halation.strength),
  );
  assert.equal(g.tHalation.value, pipeline.passes.bloom.renderTargetsHorizontal[0].texture);
  assert.deepEqual(g.uPrint.value.toArray(), [FILM_LOOK.print.lift, FILM_LOOK.print.toe]);
  pipeline.setQualityProfile({ ...profile, postprocessBloom: false });
  assert.equal(pipeline.passes.bloom.enabled, false);
  assert.equal(g.uCelMix.value, 0);
  assert.equal(v.uTextProtection.value, 1);
  // The mountains' moonlit relief is exempt from the cel step and ink in film only.
  assert.equal(g.uLayerRelief.value, 1);
  pipeline.setFilmTreatment(false);
  assert.equal(g.uCelMix.value, 0.24);
  assert.equal(g.uInkMix.value, 0.14);
  assert.equal(g.uLayerRelief.value, 0);
  assert.equal(v.uTextProtection.value, 0);
  pipeline.dispose();
});

test("film keeps continuous cloud shade while preserving the classic grade's layer exclusions", () => {
  const pipeline = createPipeline({ postprocessGrading: true });
  const shader = plainGrade(pipeline.passes.grading.material.fragmentShader),
    g = pipeline.passes.grading.uniforms;
  assert.equal(g.uLayerRelief.value, 0, "outside film the grade is unchanged");
  pipeline.setFilmTreatment(true);
  assert.equal(g.uLayerRelief.value, 1);
  assert.equal(g.uCelMix.value, 0);
  assert.equal(g.uInkMix.value, 0);
  // The ground and the star's mark (depth-layers.js STAR_LAYER, 0.0005-0.28
  // over the sky's 0) take no band.
  assert.match(
    shader,
    /float starLayer = uLayerRelief \* smoothstep\(0\.0005, 0\.006, texel\.a\) \* \(1\.0 - smoothstep\(0\.22, 0\.28, texel\.a\)\);/,
  );
  // The sky alone uses the quantized palette; the environment's shadow toe
  // is independent of cel strength and eases smoothly out before .1 luma.
  assert.match(shader, /float skyLayer = 1\.0 - smoothstep\(0\.0, 0\.3, texel\.a\);/);
  assert.match(shader, /float celWeight = mix\(1\.0, skyLayer, uLayerRelief\);/);
  assert.match(
    shader,
    /color = mix\(color, celColor, uCelMix \* celWeight \* \(1\.0 - groundLayer\) \* \(1\.0 - starLayer\)\);/,
  );
  // The lit layers (codes from .2: the ranges, the ground, the subjects) pass the
  // film's tone curve in scene light (film-light.js FILM_TONE); the sky and the
  // star stay as shown, and the curve's toe is their deep shade.
  assert.match(
    shader,
    /float scene = uLayerRelief \* uTone\.w \* smoothstep\(0\.17, 0\.25, texel\.a\);\s*vec3 color = texel\.rgb;\s*\/\/[^\n]*\n\s*if \(scene > 0\.0\) color = mix\(color, filmTone\(color\), scene\);/,
  );
  assert.equal(g.uTone, FILM_TONE_UNIFORM, "the shared tone uniform");
  assert.doesNotMatch(shader, /uShadowToe/);
  assert.doesNotMatch(shader, /uSubjectCel|float relief|skySide/);
  // The star's mask, STAR_LAYER from each of its parts (the disc and the glow; four
  // would still fit), stays inside the exemption's plateau.
  assert.ok(4 * STAR_LAYER <= 0.22);
  // The sky's soft highlight shoulder from 0.75 rolls off toward white before the clamp.
  assert.match(
    shader,
    /vec3 over = max\(color - 0\.75, 0\.0\);\s*color = mix\(color, min\(color, 0\.75\) \+ 0\.25 \* \(1\.0 - exp\(-over \/ 0\.25\)\), uLayerRelief \* \(1\.0 - scene\)\);\s*gl_FragColor = vec4\(clamp\(color, 0\.0, 1\.0\), texel\.a\);/,
  );
  // The post ink, in film, only where the pixel and its four neighbours are all
  // sky (the clouds' own edges): no outline on the subjects, mountains or ground.
  assert.equal((shader.match(/texture2D\(tDiffuse, vUv [+-] vec2\(/g) || []).length, 4);
  assert.match(
    shader,
    /float skyInk = mix\(1\.0, \(1\.0 - smoothstep\(0\.0, 0\.006, texel\.a\)\) \* \(1\.0 - step\(0\.006, nearest\)\), uLayerRelief\);/,
  );
  assert.match(shader, /clamp\(inkContour \* uInkMix \* skyInk \* inkWeight, 0\.0, 1\.0\)\);/);
  // With uLayerRelief 0 every film factor is 1: the grade of every other view is unchanged.
  pipeline.dispose();
});

test("the generated film grade has no non-sky cel response; the lit layers' tone curve is monotone and anchored", () => {
  const pipeline = createPipeline({ postprocessGrading: true });
  pipeline.setFilmTreatment(true);
  const shader = pipeline.passes.grading.material.fragmentShader,
    smoothstep = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    mix = (a, b, t) => a * (1 - t) + b * t,
    expression = (name) => shader.match(new RegExp(`float ${name} = ([^;]+);`))[1],
    layer = (name) =>
      new Function("texel", "uLayerRelief", "smoothstep", "abs", `return ${expression(name)};`),
    sky = layer("skyLayer"),
    ground = layer("groundLayer"),
    star = layer("starLayer"),
    cel = new Function("skyLayer", "uLayerRelief", "mix", `return ${expression("celWeight")};`),
    lit = (code) => smoothstep(0.17, 0.25, code);
  for (const code of [
    0,
    STAR_LAYER,
    Number(DEPTH_LAYER.mountains),
    Number(DEPTH_LAYER.ground),
    1,
  ]) {
    const texel = { a: code },
      s = sky(texel, 1, smoothstep, Math.abs),
      g = ground(texel, 1, smoothstep, Math.abs),
      t = star(texel, 1, smoothstep, Math.abs),
      weight = cel(s, 1, mix) * (1 - g) * (1 - t);
    assert.equal(weight, code === 0 ? 1 : 0, `cel coverage for depth ${code}`);
    assert.equal(lit(code), code < 0.17 ? 0 : 1, `tone coverage for depth ${code}`);
    assert.equal(cel(s, 0, mix), 1, "the debug baseline retains its previous palette");
  }
  // The curve on luminance: exposure, x^p/(x^p+k), the display's encode. The
  // exposure shows FILM_TONE.anchor where it was; below it the toe keeps the
  // shade near as it was, above it the shoulder rolls highlights off, and it
  // rises continuously everywhere.
  const [exposure, p, k, on] = FILM_TONE_UNIFORM.value.toArray(),
    oetf = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
    curve = (v) => {
      const t = (v * exposure) ** p;
      return oetf(t / (t + k));
    };
  assert.equal(on, 1);
  assert.deepEqual([exposure, p, k], [filmExposure(), FILM_TONE.contrast, FILM_TONE.mid]);
  assert.ok(Math.abs(curve(FILM_TONE.anchor) - FILM_TONE.anchor) < 1e-9);
  assert.ok(Math.abs(curve(0.05) - 0.05) < 0.04, "the shade near as it was");
  assert.ok(curve(1) < 0.75 && curve(16) < 1, "highlights roll off, never clip");
  let last = 0;
  for (let i = 1; i <= 4000; i++) {
    const out = curve(i / 1000);
    assert.ok(out > last && out - last < 0.01, "continuous and monotone");
    last = out;
  }
  // The night's colour: a camera balanced a little warm of the moon, and dimmed colour.
  const [r, g, b] = FILM_TONE.balance;
  assert.ok(b > g && g > r && r > 0.9 && b < 1.1);
  assert.ok(FILM_TONE.saturation > 0.7 && FILM_TONE.saturation < 1);
  assert.match(shader, /uniform vec4 uTone;\nvec3 filmTone\(vec3 x\)\{/);
  pipeline.dispose();
});

test("the shade keeps less of its colour than the light, and the curve's inverse gives it back", () => {
  const { saturation, shade } = FILM_TONE;
  assert.ok(shade.saturation >= 0.5 && shade.saturation < saturation && shade.from < shade.to);
  // One share in both, of the same exposed luminance, multiplied in and divided out.
  const share = FILM_TONE_GLSL.match(/x=mix\(vec3\(l\),x,(mix\(.+?,l\)\))\);t\/=/)[1];
  assert.ok(FILM_UNTONE_GLSL.includes(`mix(vec3(l),x,1./${share})`));
  const mix = (a, b, t) => a * (1 - t) + b * t,
    kept = new Function("l", "mix", "smoothstep", `return ${share};`),
    at = (l) => kept(l, mix, glslSmoothstep),
    luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  assert.ok(Math.abs(at(0) - shade.saturation) < 1e-9 && Math.abs(at(1) - saturation) < 1e-9);
  for (const c of [
    [0.02, 0.008, 0.004],
    [0.09, 0.05, 0.03],
    [0.2, 0.3, 0.6],
    [1.4, 0.9, 0.4],
  ]) {
    const l = luma(c),
      toned = c.map((v) => mix(l, v, at(l))),
      back = luma(toned);
    toned.forEach((v, i) => assert.ok(Math.abs(mix(back, v, 1 / at(back)) - c[i]) < 1e-9));
  }
});

test("a shot's own inverse gives the light its tone shows as a colour, and the horizon's air follows it", () => {
  // The curve in script, as filmTone() draws it.
  const { balance, saturation, shade } = FILM_TONE,
    mix = (a, b, t) => a * (1 - t) + b * t,
    oetf = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
    show = (scene, [exposure, p, k]) => {
      const x = scene.map((v, i) => v * exposure * balance[i]),
        l = 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2],
        kept = mix(shade.saturation, saturation, glslSmoothstep(shade.from, shade.to, l)),
        c = x.map((v) => mix(l, v, kept)),
        t = l ** p / (l ** p + k),
        h = c.map((v) => (v * t) / l),
        white = glslSmoothstep(0.6, 1, Math.max(...h));
      return h.map((v, i) => oetf(mix(v, c[i] ** p / (c[i] ** p + k), white)));
    };
  const looks = [
    null,
    SHOT_LOOK_DEFAULT,
    ...Object.values(DIRECTED_SHOTS)
      .map((shot) => shotLook(shot))
      .filter((look) => look.tone),
  ];
  for (const look of looks) {
    applyShotTone(look);
    const tone = FILM_TONE_UNIFORM.value.toArray(),
      air = GOLDEN_SKY.horizon.map((c) => c * HORIZON_SHARE);
    for (const shown of [air, GOLDEN_SKY.horizon, GOLDEN_SKY.mid, [0.12, 0.1, 0.09]])
      show(filmUntoneShot(shown, tone), tone).forEach((v, i) =>
        assert.ok(Math.abs(v - shown[i]) < 2e-3, `${v} shows as ${shown[i]}`),
      );
    show(HORIZON_AIR_UNIFORM.value.toArray(), tone).forEach((v, i) =>
      assert.ok(Math.abs(v - air[i]) < 2e-3, "the air as shown, in every shot"),
    );
  }
  applyShotTone(null);
  // The shader's reads the grade's live uniform and the curve's own share of colour.
  assert.match(FILM_UNTONE_SHOT_GLSL, /^uniform vec4 uTone;\nvec3 filmUntoneShot\(vec3 d\)\{/);
  for (const part of [
    "l=pow(uTone.z*t/(1.-t),1./uTone.y)",
    ")/uTone.x;}",
    FILM_TONE_GLSL.match(/mix\(\d\.\d+,\d\.\d+,smoothstep\(.+?,l\)\)/)[0],
  ])
    assert.ok(FILM_UNTONE_SHOT_GLSL.includes(part), part);
});

// Records each draw as [scene or material name, render target].
function createRecordingRenderer(draws) {
  let target = null;
  return {
    ...createRendererMock(),
    autoClear: true,
    properties: { get: () => ({ currentProgram: { isReady: () => true } }) },
    getRenderTarget: () => target,
    setRenderTarget(next) {
      target = next;
    },
    render(object) {
      draws.push([object.isMesh ? object.material.name : "scene", target]);
    },
    compile(object) {
      const materials = new Set();
      object.traverse((child) => {
        if (child.material) {
          draws.push(["compile", child.material.name, target]);
          materials.add(child.material);
        }
      });
      return materials;
    },
  };
}

const linkPoll = () => new Promise((resolve) => setTimeout(resolve, 25));
function controlledCompiler(renderer, { ready = false, onPoll = () => {} } = {}) {
  const calls = [],
    settle = [],
    current = new WeakMap();
  renderer.properties = { get: (material) => ({ currentProgram: current.get(material) }) };
  renderer.compileAsync = () => assert.fail("never start r160's uncancellable poll");
  renderer.compile = (objects) => {
    calls.push({ objects, target: renderer.getRenderTarget() });
    let linked = ready;
    const program = {
      isReady: () => {
        onPoll();
        return linked;
      },
    };
    const materials = new Set(objects.children.map(({ material }) => material));
    for (const material of materials) current.set(material, program);
    settle.push(() => (linked = true));
    return materials;
  };
  return { calls, settle, current };
}

function createRecordedPipeline(profile, camera = {}, { bloom } = {}) {
  const draws = [];
  const renderer = createRecordingRenderer(draws);
  const pipeline = createPostprocessPipeline(renderer, { isScene: true }, camera, profile, {
    bloom,
    matchMedia: createMatchMedia(),
  });
  const frame = () => {
    draws.length = 0;
    pipeline.composer.render(0);
    return draws.slice();
  };
  const capture = () => {
    pipeline.setTransition({ capture: true, cut: false, progress: 1 });
    return frame();
  };
  return { capture, draws, frame, pipeline };
}

// Grading alone: no bloom, vignette or grain, so the final pass draws only for
// a crossfade or the film.
const GRADING_ONLY = { postprocessGrading: true };

test("a tour capture keeps grading's output with no added draw, and the cut mixes it out", () => {
  const elements = new Array(16).fill(0);
  elements[8] = -0.2;
  elements[9] = 0.1;
  const { capture, frame, pipeline } = createRecordedPipeline(
    { postprocessGrading: true, postprocessVignette: true },
    { projectionMatrix: { elements } },
  );
  const final = pipeline.passes.vignetteGrain.uniforms;
  const { readBuffer, writeBuffer } = pipeline.composer;
  const normal = frame();
  assert.deepEqual(normal, [
    ["scene", readBuffer],
    ["BabelGradingShader", writeBuffer],
    ["BabelVignetteGrainShader", null],
  ]);

  const captured = capture();
  const kept = captured[1][1];
  assert.deepEqual(
    captured,
    [
      ["scene", readBuffer],
      ["BabelGradingShader", kept],
      ["BabelVignetteGrainShader", null],
    ],
    "grading draws straight into the kept target: the draw count is unchanged",
  );
  assert.ok(![readBuffer, writeBuffer].includes(kept));
  assert.equal(final.tDiffuse.value, kept.texture, "the final pass reads the kept frame");
  assert.equal(final.tPrev.value, kept.texture);
  assert.equal(final.uProgress.value, 1, "the capture frame shows the outgoing shot alone");
  assert.deepEqual(
    final.uCodeTexel.value.toArray(),
    [1 / kept.width, 1 / kept.height],
    "one texel of the frame",
  );
  assert.equal(kept.texture.type, UnsignedByteType);
  assert.equal(kept.depthBuffer, false);
  assert.deepEqual([kept.width, kept.height], [readBuffer.width, readBuffer.height]);
  assert.equal(pipeline.composer.readBuffer, readBuffer, "the ping-pong is untouched");
  assert.equal(pipeline.composer.writeBuffer, writeBuffer);

  pipeline.setTransition({ capture: false, cut: true, progress: 0.5 });
  assert.deepEqual(frame(), normal, "the cut draws as an ordinary frame");
  assert.equal(final.tDiffuse.value, writeBuffer.texture);
  assert.equal(final.tPrev.value, kept.texture);
  assert.equal(final.uProgress.value, 0.5);
  pipeline.setTransition({ progress: 0.25 });
  assert.equal(final.uProgress.value, 0.25, "linear: the final pass eases it");

  pipeline.setQualityProfile(GRADING_ONLY);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true, "a quality step keeps the blend");
  pipeline.composer.setPixelRatio(1.5);
  pipeline.setTransition({ progress: 0.5 });
  assert.equal(final.uProgress.value, 0.5, "so does a pixel-ratio change");
  pipeline.setTransition({ capture: false, cut: false, progress: 1, zoom: 0 });
  assert.equal(final.uProgress.value, 1);
  assert.equal(
    pipeline.passes.vignetteGrain.enabled,
    false,
    "grading alone drops the final pass again",
  );
  pipeline.dispose();
});

test("the lens reads non-mipmapped frame targets at level zero before its per-pixel shortcut", () => {
  const { capture, pipeline } = createRecordedPipeline({ postprocessGrading: true });
  const material = pipeline.passes.vignetteGrain.material;
  assert.equal(material.extensions.shaderTextureLOD, true);
  const kept = capture()[1][1];
  for (const target of [pipeline.composer.renderTarget1, pipeline.composer.renderTarget2, kept]) {
    assert.equal(target.texture.generateMipmaps, false);
    assert.equal(target.texture.minFilter, LinearFilter);
    assert.equal(target.texture.magFilter, LinearFilter);
  }
  const shader = material.fragmentShader;
  const sample = shader.slice(shader.indexOf("vec4 lensSample("), shader.indexOf("vec4 lensBlur("));
  const edge = shader.slice(shader.indexOf("vec4 phoneEdge("), shader.indexOf("vec4 lensBlur("));
  // Four taps across an edge, and four along it where an upright phone has one.
  assert.equal((edge.match(/lensSample\(/g) || []).length, 8);
  assert.match(
    edge,
    /if \(!upright \|\| soft < 0\.1\) centre\.rgb = mix\(centre\.rgb, mean, 0\.70\*soft\);\s+#if __VERSION__ >= 300\s+else \{/,
  );
  assert.match(edge, /#ifdef LENS_LOD0\s[^#]*?if \(max\(uCssTexel.x, uCssTexel.y\) > 1.0 \/ 510.0/);
  assert.match(edge, /centre\.rgb = mix/);
  // Sharper on the phones the shots call upright, and on no other window: run as the shader's own rule.
  const single = Math.fround,
    rule = edge.match(/bool upright = (5\.0\*uCssTexel[^;{]*?);/)?.[1];
  assert.ok(rule, "one rule before the sharpening");
  assert.match(edge, /if \(upright\)\s+centre\.rgb \+=/);
  const sharper = new Function("uCssTexel", `return ${rule};`),
    texel = (w, h) => ({ x: single(1 / w), y: single(1 / h) });
  for (const [w, h] of [
    [390, 844],
    [390, 664],
    [430, 932],
    [360, 740],
    [375, 667],
    [412, 915],
  ])
    assert.equal(sharper(texel(w, h)), true, `${w}x${h}`);
  for (const [w, h] of [
    [500, 650],
    [480, 600],
    [500, 500],
    [844, 390],
  ])
    assert.equal(sharper(texel(w, h)), false, `${w}x${h}`);
  // (Wider than 510 px the outer test has already gone past.)
  for (let w = 280; w < 510; w++)
    for (let h = w; h <= 1000; h++)
      if (sharper(texel(w, h)) !== isUprightPhone(w, h)) assert.fail(`${w}x${h}`);
  assert.doesNotMatch(edge, /centre\.a\s*=/);
  const blur = shader.slice(shader.indexOf("vec4 lensBlur("), shader.indexOf("float hash("));
  assert.match(sample, /#ifdef LENS_LOD0\s+return texture2DLodEXT\(map, uv, 0\.0\);/);
  assert.match(sample, /#else\s+return texture2D\(map, uv\);/);
  assert.doesNotMatch(
    blur,
    /texture2D(?:LodEXT)?\(/,
    "no implicit derivatives in the shortcut's reads",
  );
  assert.match(blur, /#ifdef LENS_LOD0\s+if \(radius <= 0\.0\) return centre;\s+#endif/);
  assert.equal(
    (blur.match(/lensSample\(/g) || []).length,
    6,
    "center, disc tap and four edge reads use the same sampler",
  );
  // The cut's branch too: one implicit-derivative read and D3D flattens it into every frame.
  assert.equal(
    (shader.match(/texture2D\(/g) || []).length,
    1,
    "only lensSample's fallback reads without an explicit level",
  );
  // The scene, grading and the final pass (no bloom built here).
  assert.equal(pipeline.composer.passes.length, 3);
  pipeline.dispose();
});

test("the lens carries the edges' code from the first small page on, and a larger page's links without it", () => {
  const renderer = createRendererMock();
  renderer.getSize = (target) => target.set(300, 150);
  const pipeline = createPostprocessPipeline(renderer, {}, {}, GRADING_ONLY, {
      matchMedia: createMatchMedia(),
    }),
    { material } = pipeline.passes.vignetteGrain;
  assert.equal(material.defines.SMALL_PAGE, undefined, "nor from the canvas's own first size");
  pipeline.resize(1440, 900);
  const { version } = material;
  assert.equal(material.defines.SMALL_PAGE, undefined);
  pipeline.resize(1440, 510);
  assert.equal(material.version, version);
  pipeline.resize(844, 390);
  assert.equal(material.defines.SMALL_PAGE, 1);
  assert.equal(material.version, version + 1);
  pipeline.resize(1440, 900);
  pipeline.resize(402, 874);
  assert.equal(material.version, version + 1, "once");
  assert.match(material.fragmentShader, /#ifdef SMALL_PAGE\s+#ifdef LENS_LOD0/);
  pipeline.dispose();
});

test("explicit lens LOD is selected only with core or extension support", () => {
  for (const [webgl2, extension, expected] of [
    [true, false, 1],
    [false, true, 1],
    [false, false, undefined],
  ]) {
    const renderer = createRendererMock();
    renderer.capabilities = { isWebGL2: webgl2 };
    renderer.extensions = { has: (name) => extension && name === "EXT_shader_texture_lod" };
    const pipeline = createPostprocessPipeline(renderer, {}, {}, GRADING_ONLY, {
      matchMedia: createMatchMedia(),
    });
    assert.equal(pipeline.passes.vignetteGrain.material.defines.LENS_LOD0, expected);
    pipeline.dispose();
  }
});

test("grading alone adds the final pass only for a crossfade; a capture that never drew cuts hard", () => {
  const { capture, frame, pipeline } = createRecordedPipeline(GRADING_ONLY);
  const pass = pipeline.passes.vignetteGrain;
  assert.equal(pass.enabled, false);
  assert.deepEqual(frame().at(-1), ["BabelGradingShader", null], "grading draws to the canvas");

  pipeline.setTransition({ capture: true, cut: false, progress: 1 });
  assert.equal(pass.enabled, true, "grading draws off-screen for the capture");
  pipeline.setTransition({ capture: false, cut: true, progress: 0.1 });
  assert.equal(pass.uniforms.uProgress.value, 1, "nothing was kept, so the cut is hard");
  assert.equal(pass.enabled, false);
  pipeline.setTransition({ progress: 0.2 });
  assert.equal(pass.uniforms.uProgress.value, 1);

  const captured = capture();
  assert.deepEqual(
    captured.map(([name, target]) => [name, target === null]),
    [
      ["scene", false],
      ["BabelGradingShader", false],
      ["BabelVignetteGrainShader", true],
    ],
  );
  const kept = captured[1][1];
  pipeline.setTransition({ progress: 0.25 });
  assert.equal(pass.uniforms.uProgress.value, 0.25);
  const blending = capture();
  assert.notEqual(blending[1][1], kept, "a capture mid-blend is ignored");
  pipeline.dispose();
});

test("a CSS resize or a lost context ends a crossfade; the same size keeps it", () => {
  const { capture, pipeline } = createRecordedPipeline(GRADING_ONLY);
  const pass = pipeline.passes.vignetteGrain;
  const startBlend = () => {
    capture();
    pipeline.setTransition({ capture: false, cut: true, progress: 0.25 });
    assert.equal(pass.uniforms.uProgress.value, 0.25);
  };

  startBlend();
  pipeline.resize(800, 600);
  assert.equal(pass.uniforms.uProgress.value, 0.25, "the same CSS size keeps the blend");
  pipeline.resize(800, 520);
  assert.equal(pass.uniforms.uProgress.value, 1, "the kept frame no longer matches the canvas");
  assert.equal(pass.enabled, false);
  pipeline.setTransition({ progress: 0.5 });
  assert.equal(pass.uniforms.uProgress.value, 1, "an ended blend is not resumed");

  startBlend();
  pipeline.cancelTransition();
  assert.equal(pass.uniforms.uProgress.value, 1);
  assert.equal(pass.enabled, false);
  pipeline.cancelTransition();
  pipeline.dispose();
});

test("context loss retires compositor storage while preserving reusable targets and uniforms", () => {
  const { capture, pipeline, frame } = createRecordedPipeline(GRADING_ONLY, {}, { bloom: true });
  const kept = capture()[1][1];
  const { bloom, vignetteGrain } = pipeline.passes;
  const targets = new Set([
    pipeline.composer.renderTarget1,
    pipeline.composer.renderTarget2,
    kept,
    bloom.renderTargetBright,
    ...bloom.renderTargetsHorizontal,
    ...bloom.renderTargetsVertical,
  ]);
  const retired = [];
  for (const target of targets) target.addEventListener("dispose", () => retired.push(target));
  pipeline.invalidatePrograms();
  assert.equal(retired.length, 0, "ordinary program invalidation keeps GPU storage");
  pipeline.cancelTransition();
  pipeline.invalidatePrograms({ contextLost: true });
  assert.equal(retired.length, targets.size);
  assert.equal(new Set(retired).size, targets.size, "each owned target is retired once");
  assert.equal(
    vignetteGrain.uniforms.tPrev.value,
    kept.texture,
    "texture identities remain reusable",
  );
  assert.ok(targets.has(pipeline.composer.readBuffer));
  assert.ok(targets.has(pipeline.composer.writeBuffer));
  assert.doesNotThrow(frame, "fresh draws can allocate these targets in the restored context");
  pipeline.dispose();
});

test("the phone text band follows each pixel's dissolve instead of switching at the cut", () => {
  const { capture, pipeline } = createRecordedPipeline(GRADING_ONLY);
  const v = pipeline.passes.vignetteGrain.uniforms;
  pipeline.setFilmTreatment(true);
  pipeline.setTextProtection(true, 0.3);
  assert.equal(v.uTextProtection.value, 1);
  capture();
  pipeline.setTransition({ capture: false, cut: true, progress: 0.25 });
  pipeline.setTextProtection(false, 0.3);
  // The final pass mixes the kept frame's band into the live one by each pixel's weight.
  assert.equal(v.uTextProtectionFrom.value, 1);
  assert.equal(v.uTextProtection.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true);
  pipeline.setTransition({ progress: 1 });
  assert.equal(v.uProgress.value, 1);
  assert.equal(v.uTextProtection.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.enabled, true, "film keeps the final pass");
  pipeline.setTextProtection(true, 0.3);
  assert.equal(v.uTextProtection.value, 1, "outside a crossfade the band switches at once");
  // An upright phone asks for a share of it and the long knee; the next caller's own come back.
  assert.equal(v.uTextLong.value, 0);
  pipeline.setTextProtection(0.5, 0.3, 1);
  assert.deepEqual([v.uTextProtection.value, v.uTextLong.value], [0.5, 1]);
  pipeline.setTextProtection(true, 0.3);
  assert.deepEqual([v.uTextProtection.value, v.uTextLong.value], [1, 0]);
  pipeline.setFilmTreatment(false);
  assert.equal(v.uTextProtection.value, 0);
  assert.equal(v.uTextProtectionFrom.value, 0);
  assert.equal(pipeline.passes.vignetteGrain.enabled, false);
  pipeline.dispose();
});

test("compile awaits all compositor programs once for their real targets; dispose frees the frame", async () => {
  const { capture, draws, pipeline } = createRecordedPipeline(GRADING_ONLY, {}, { bloom: true });
  const renderer = pipeline.composer.renderer;
  const { calls, settle, current } = controlledCompiler(renderer);
  const previous = { isWebGLRenderTarget: true };
  renderer.setRenderTarget(previous);
  const pending = pipeline.compile();
  assert.equal(pipeline.compile(), pending, "concurrent warm-ups share readiness");
  assert.equal(calls.length, 0, "compositor compilation yields out of scene setup");
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The driver links them side by side. The canvas's own pair once waited for the first batch to be
  // seen ready, which came late whenever the opening's work held the main thread, and the opening with it.
  assert.equal(calls.length, 2, "both targets' programs are handed over in one task");
  const { render, bloom, grading, vignetteGrain } = pipeline.passes;
  assert.deepEqual(
    calls[0].objects.children.map((object) => object.material),
    [
      render.copyQuad.material,
      bloom.materialHighPassFilter,
      ...bloom.separableBlurMaterials,
      bloom.compositeMaterial,
      bloom.blendMaterial,
      grading.material,
    ],
  );
  assert.equal(calls[0].target, pipeline.composer.readBuffer);
  assert.equal(renderer.getRenderTarget(), previous, "restore the target while shaders link");
  // Each target waits for the programs it captured, whatever its materials hold later, and the
  // whole for both.
  for (const { objects } of calls)
    for (const object of objects.children) current.set(object.material, { isReady: () => true });
  let settled = false;
  void pending.then(() => (settled = true));
  await linkPoll();
  assert.equal(settled, false, "later material keys cannot settle the captured programs");
  settle.pop()();
  await linkPoll();
  assert.equal(settled, false, "the canvas's programs alone do not open the scene");
  assert.deepEqual(
    calls[1].objects.children.map((object) => object.material),
    [grading.material, vignetteGrain.material],
  );
  assert.equal(calls[1].target, null);
  assert.equal(renderer.getRenderTarget(), previous);
  assert.equal(draws.length, 0, "preparing adds no draw or render target");
  assert.equal(grading.fsQuad._mesh.parent, null, "the live fullscreen meshes stay in place");
  settle.shift()();
  assert.equal(await pending, true);
  assert.equal(pipeline.compile(), pending, "linked programs remain cached");

  renderer.setRenderTarget(null);
  // A lost context drops the programs: the next warm-up links them again.
  pipeline.invalidatePrograms();
  const next = controlledCompiler(renderer, { ready: true });
  const restored = pipeline.compile();
  assert.notEqual(restored, pending);
  assert.equal(await restored, true);
  assert.equal(next.calls.length, 2);

  const kept = capture()[1][1];
  let disposals = 0;
  kept.addEventListener("dispose", () => (disposals += 1));
  pipeline.dispose();
  assert.equal(disposals, 1);

  const bare = createPipeline(GRADING_ONLY);
  assert.equal(await bare.compile(), false, "a renderer without compilation skips it");
  bare.dispose();
});

test("without the bloom, compile prepares only the scene copy and grading off screen", async () => {
  const { pipeline } = createRecordedPipeline(GRADING_ONLY);
  const renderer = pipeline.composer.renderer;
  const { calls } = controlledCompiler(renderer, { ready: true });
  const { render, grading, vignetteGrain } = pipeline.passes;
  assert.equal(await pipeline.compile(), true);
  assert.deepEqual(
    calls.map((call) => call.objects.children.map((object) => object.material)),
    [
      [render.copyQuad.material, grading.material],
      [grading.material, vignetteGrain.material],
    ],
  );
  pipeline.dispose();
});

test("compositor preparation restores targets and settles false after compile or poll failure", async () => {
  for (const failedPoll of [false, true]) {
    const { pipeline } = createRecordedPipeline(GRADING_ONLY);
    const renderer = pipeline.composer.renderer;
    const previous = { isWebGLRenderTarget: true };
    renderer.setRenderTarget(previous);
    let calls = 0;
    renderer.compile = () => {
      calls += 1;
      if (failedPoll) return new Set([{}]);
      throw new Error("lost context");
    };
    renderer.properties = {
      get: () => ({
        currentProgram: {
          isReady() {
            throw new Error("lost");
          },
        },
      }),
    };
    assert.equal(await pipeline.compile(), false);
    assert.equal(renderer.getRenderTarget(), previous);
    assert.equal(await pipeline.compile(), false);
    assert.equal(calls, 2, "a failed attempt stays coalesced until context recovery");
    pipeline.dispose();
  }
});

test("one target's programs linked are not enough: a failed link on either keeps the opening waiting", async () => {
  // Which batch fails to link: none, the off-screen target's, the canvas's.
  for (const failed of [-1, 0, 1]) {
    const { pipeline } = createRecordedPipeline(GRADING_ONLY),
      { renderer } = pipeline.composer;
    let batch = -1;
    const programs = new Map();
    renderer.properties = { get: (material) => ({ currentProgram: programs.get(material) }) };
    renderer.compile = (objects) => {
      batch++;
      const program = { isReady: () => true, diagnostics: { runnable: batch !== failed } },
        materials = new Set(objects.children.map(({ material }) => material));
      for (const material of materials) programs.set(material, program);
      return materials;
    };
    assert.equal(await pipeline.compile(), failed < 0, `batch ${failed}`);
    assert.equal(batch, 1, "both were handed over");
    pipeline.dispose();
  }
});

test("a lost context cancels remaining preparation from an earlier generation", async () => {
  const { pipeline } = createRecordedPipeline(GRADING_ONLY);
  const renderer = pipeline.composer.renderer;
  const { calls, settle } = controlledCompiler(renderer);
  const old = pipeline.compile();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pipeline.invalidatePrograms();
  const fresh = pipeline.compile();
  assert.notEqual(old, fresh);
  assert.equal(await old, false);
  // Cancellation can settle before the fresh task gets its turn. Await the
  // observable compile boundary, rather than assuming a timer ordering.
  for (let n = 0; calls.length < 4 && n < 100; n++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(calls.length, 4, "the fresh work prepares both its targets");
  settle[2]();
  settle[3]();
  assert.equal(await fresh, true);
  pipeline.dispose();
});

test("pending compositor polls stop before disposed or physically lost programs are queried", async () => {
  for (const interruption of ["dispose", "physical loss"]) {
    const { pipeline } = createRecordedPipeline(GRADING_ONLY);
    const renderer = pipeline.composer.renderer;
    let freed = false,
      lost = false,
      reads = 0;
    renderer.getContext = () => ({ isContextLost: () => lost });
    const { calls } = controlledCompiler(renderer, {
      onPoll() {
        reads++;
        assert.equal(freed, false, "never query a freed program");
      },
    });
    const pending = pipeline.compile();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(reads, 2);
    if (interruption === "dispose") pipeline.dispose();
    else lost = true;
    freed = true;
    renderer.properties.get = () => assert.fail("no material-property lookup after capture");
    assert.equal(await pending, false, interruption);
    await linkPoll();
    assert.equal(reads, 2, "no old polling survives the lifecycle interruption");
    assert.equal(calls.length, 2, "nothing more is prepared after interruption");
    if (interruption !== "dispose") pipeline.dispose();
    pipeline.invalidatePrograms();
    assert.equal(await pipeline.compile(), false, "disposal stays terminal after invalidation");
    assert.equal(calls.length, 2);
  }
});

test("deferred compositor work restores the current borrowed target and skips retired generations", async () => {
  const { pipeline } = createRecordedPipeline(GRADING_ONLY),
    renderer = pipeline.composer.renderer;
  const { calls } = controlledCompiler(renderer, { ready: true });
  const pending = pipeline.compile(),
    externalTarget = { isWebGLRenderTarget: true };
  renderer.setRenderTarget(externalTarget);
  assert.equal(calls.length, 0);
  assert.equal(await pending, true);
  assert.equal(renderer.getRenderTarget(), externalTarget);
  pipeline.dispose();

  for (const interruption of ["dispose", "invalidate"]) {
    const { pipeline: retired } = createRecordedPipeline(GRADING_ONLY);
    const tracked = controlledCompiler(retired.composer.renderer, { ready: true });
    const stale = retired.compile();
    if (interruption === "dispose") retired.dispose();
    else retired.invalidatePrograms();
    assert.equal(await stale, false);
    assert.equal(tracked.calls.length, 0, "retired queued work cannot touch materials or targets");
    retired.dispose();
  }
});

test("film always draws the final pass, staggered and opaque; outside film it is the plain crossfade", () => {
  const { capture, frame, pipeline } = createRecordedPipeline(GRADING_ONLY);
  const pass = pipeline.passes.vignetteGrain;
  assert.equal(pass.enabled, false);
  assert.equal(pass.uniforms.uLayered.value, 0);
  pipeline.setFilmTreatment(true);
  assert.equal(pass.enabled, true, "layer codes never reach the transparent canvas");
  assert.equal(pass.uniforms.uLayered.value, 1);
  assert.deepEqual(frame().at(-1), ["BabelVignetteGrainShader", null]);
  pipeline.setQualityProfile({ ...GRADING_ONLY });
  assert.equal(pass.enabled, true);
  capture();
  pipeline.setTransition({ capture: false, cut: true, progress: 0.5 });
  pipeline.setTransition({ progress: 1 });
  assert.equal(pass.enabled, true, "and after a dissolve");
  pipeline.setFilmTreatment(false);
  assert.equal(pass.enabled, false, "grading alone out of film drops it again");
  assert.equal(pass.uniforms.uLayered.value, 0);
  assert.deepEqual(pass.uniforms.uStagger.value.toArray(), [
    LAYER_STAGGER.step,
    LAYER_STAGGER.window,
  ]);
  assert.ok(Object.isFrozen(LAYER_STAGGER));
  // The final pass writes opaque alpha only in film; elsewhere it passes alpha through.
  assert.match(
    pass.material.fragmentShader,
    /gl_FragColor = vec4\(clamp\(color, 0\.0, 1\.0\), uLayered > 0\.5 \? 1\.0 : texel\.a\);/,
  );
  // No grey layer-code view: the final pass has no debug uniform.
  assert.equal("showLayers" in pipeline, false);
  assert.equal(pass.uniforms.uLayerView, undefined);
  pipeline.dispose();
});

test("bloom adds light but keeps the layer codes in film", () => {
  const pipeline = createPipeline({ postprocessGrading: true, postprocessBloom: true });
  const blend = pipeline.passes.bloom.blendMaterial;
  assert.equal(blend.blending, AdditiveBlending);
  pipeline.setFilmTreatment(true);
  assert.equal(blend.blending, CustomBlending);
  assert.deepEqual(
    [blend.blendSrc, blend.blendDst, blend.blendSrcAlpha, blend.blendDstAlpha],
    [SrcAlphaFactor, OneFactor, ZeroFactor, OneFactor],
    "the same additive colour, and the target's alpha untouched",
  );
  pipeline.setQualityProfile({ postprocessGrading: true, postprocessBloom: false });
  assert.equal(blend.blending, CustomBlending);
  pipeline.setFilmTreatment(false);
  assert.equal(blend.blending, AdditiveBlending);
  pipeline.dispose();
});

test("only lights glow: the ground and the mountains give the bloom nothing, a hot subject texel little", () => {
  const pipeline = createPipeline({ postprocessGrading: true, postprocessBloom: true });
  const shader = pipeline.passes.bloom.materialHighPassFilter.fragmentShader;
  const at = shader.indexOf("float lit = "),
    end = shader.indexOf("vec4 outputColor");
  assert.ok(at > shader.indexOf("vec4 texel =") && end > at, "before the threshold's own test");
  // The shader's own lines, run on a grey texel of scene light `x` in layer `a`: the level it
  // meets the threshold with and the light it passes on.
  const body = shader
    .slice(at, end)
    .replace("float lit", "const lit")
    .replace("float v = dot( texel.xyz, luma )", "const v = x")
    .replace("texel.rgb *=", "const out = x *")
    .replaceAll("texel.a", "a");
  const smoothstep = (a, b, v) => glslSmoothstep(a, b, v),
    mix = (a, b, t) => a * (1 - t) + b * t,
    pass = new Function("x", "a", "smoothstep", "mix", "min", "max", `${body} return [v, out];`),
    glow = (x, a) => pass(x, a, smoothstep, mix, Math.min, Math.max);
  for (const layer of [DEPTH_LAYER.ground, DEPTH_LAYER.mountains].map(Number))
    for (const x of [0.5, 5, 80]) assert.equal(glow(x, layer)[1], 0, `none from layer ${layer}`);
  // The sky and its star, as shown.
  for (const code of [0, STAR_LAYER, 4 * STAR_LAYER])
    assert.deepEqual(glow(1, code), [1, 1], "the sky's light unchanged");
  // The subject: whole up to the cap, never past it.
  const { threshold, subject } = BLOOM_LIGHTS;
  const lit = 1 / glow(1, 1)[0];
  assert.ok(Math.abs(glow(threshold * lit, 1)[1] - threshold * lit) < 1e-9);
  for (const x of [10, 100])
    assert.ok(Math.abs(glow(x * lit, 1)[1] / lit - threshold * subject) < 2e-3, "capped");
  assert.equal(pipeline.passes.bloom.threshold, threshold);
  pipeline.dispose();
});

// JS restatement of the final pass's per-pixel weight, checked against its source below.
const glslSmoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
function layerWeight(progress, prevCode, liveCode, layered = true) {
  if (!layered) return glslSmoothstep(0, 1, progress);
  const start = 3 * LAYER_STAGGER.step * Math.min(1, Math.max(0, Math.max(prevCode, liveCode)));
  return glslSmoothstep(start, start + LAYER_STAGGER.window, progress);
}

test("the dissolve stages sky, mountains, ground and subject over the transition, never below either frame", () => {
  const codes = [DEPTH_LAYER.sky, DEPTH_LAYER.mountains, DEPTH_LAYER.ground, "1.0"].map(Number);
  codes.forEach((code, layer) =>
    assert.ok(Math.abs(3 * code - layer) < 1e-3, "evenly spaced codes"),
  );
  assert.ok(
    Math.abs(3 * LAYER_STAGGER.step + LAYER_STAGGER.window - 1) < 1e-12,
    "the subject settles at the end",
  );
  // Halfway points at 0.38, 0.46, 0.54 and 0.62 of the dissolve (1 s in the tour): mid-way
  // every layer holds a good share of both pictures.
  codes.forEach((code, layer) => {
    const start = 3 * LAYER_STAGGER.step * code,
      half = 0.38 + 0.08 * layer,
      mid = layerWeight(0.5, code, code);
    assert.ok(Math.abs(start + LAYER_STAGGER.window / 2 - half) < 1e-3);
    assert.ok(Math.abs(layerWeight(half, code, code) - 0.5) < 1e-3);
    assert.ok(mid > 0.25 && mid < 0.75, "both pictures read whole mid-way");
    assert.equal(layerWeight(start, code, code), 0);
    assert.equal(layerWeight(start + LAYER_STAGGER.window, code, code), 1);
  });
  for (let progress = 0; progress <= 1.0001; progress += 0.01) {
    const weights = codes.map((code) => layerWeight(progress, code, code));
    for (let i = 1; i < weights.length; i++)
      assert.ok(weights[i - 1] >= weights[i], "farther layers lead");
    for (const prev of codes)
      for (const live of codes) {
        const w = layerWeight(progress, prev, live);
        assert.ok(w >= 0 && w <= 1, "a mix of the two frames, never black");
        assert.equal(
          w,
          layerWeight(progress, Math.max(prev, live), Math.max(prev, live)),
          "the later layer wins",
        );
      }
    assert.equal(
      layerWeight(progress, 0, 1, false),
      glslSmoothstep(0, 1, progress),
      "outside film: the old crossfade",
    );
  }
  assert.equal(layerWeight(1, 1, 1), 1);
  assert.equal(layerWeight(0, 0, 0), 0);
});

// JS restatement of the wash (DISSOLVE_BRUSH): a pixel's turn (0-1, brushTurn) moves its
// start within its layer's window and narrows its own change to `edge` of it.
function washWeight(progress, code, turn, brush = 1) {
  const span = LAYER_STAGGER.window,
    start = 3 * LAYER_STAGGER.step * code + span * (1 - DISSOLVE_BRUSH.edge) * turn * brush;
  return glslSmoothstep(start, start + span * (1 + (DISSOLVE_BRUSH.edge - 1) * brush), progress);
}

test("only sky in both frames takes the painted wash; other layers dissolve evenly", () => {
  assert.equal(DISSOLVE_BRUSH.on, 1, "the owner's pick of 2026-10-13");
  assert.ok(Object.isFrozen(DISSOLVE_BRUSH));
  assert.ok(DISSOLVE_BRUSH.stretch[0] < DISSOLVE_BRUSH.stretch[1], "long patches along the brush");
  const pipeline = createPipeline(GRADING_ONLY);
  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  // The actual shader mask excludes a nearer layer in either frame, including
  // neighboring antialiased silhouettes, without changing the sky's brush field.
  assert.match(
    shader,
    /start \+= span \* \(1\.0 - 0\.75\) \* brushTurn\(vUv\) \* brush;\s*span \*= mix\(1\.0, 0\.75, brush\);/,
  );
  // About the incoming star the strokes ease off to its own even turn, past the glow it covers.
  assert.ok(
    shader.includes(
      "if (uStar.w > 0.0) brush *= smoothstep(3.0, 9.0, length((vUv - uStar.xy) * lensAspect()) / uStar.z);",
    ),
  );
  assert.ok(DISSOLVE_BRUSH.star[0] >= DISSOLVE_SOFT.foot[1]);
  const brushExpression = shader.match(/float brush = ([^;]+);/)[1],
    brushMask = new Function(
      "nearPrev",
      "nearNow",
      "smoothstep",
      "max",
      `return ${brushExpression};`,
    ),
    mask = (prev, now) => brushMask(prev, now, glslSmoothstep, Math.max);
  assert.equal(mask(0, 0), 1, "bare sky retains the original painted wash");
  for (const code of [
    0.006,
    STAR_LAYER,
    Number(DEPTH_LAYER.mountains),
    Number(DEPTH_LAYER.ground),
    1,
  ]) {
    assert.equal(mask(0, code), 0, "incoming non-sky is not painted");
    assert.equal(mask(code, 0), 0, "outgoing non-sky is not painted");
  }
  const turn = shader.slice(shader.indexOf("float brushTurn("), shader.indexOf("float layerCode("));
  assert.match(turn, /return clamp\(/, "a turn within 0..1");
  assert.ok(shader.indexOf("float hash(") < shader.indexOf("float brushNoise("));
  const codes = [DEPTH_LAYER.sky, DEPTH_LAYER.mountains, DEPTH_LAYER.ground, "1.0"].map(Number);
  for (const code of codes) {
    const start = 3 * LAYER_STAGGER.step * code,
      end = start + LAYER_STAGGER.window,
      brush = mask(code, code);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      assert.equal(washWeight(start, code, t, brush), 0, "nothing before the layer's window");
      assert.equal(washWeight(end, code, t, brush), 1, "every layer done by its end");
      let last = 0;
      for (let progress = 0; progress <= 1.0001; progress += 0.01) {
        const w = washWeight(progress, code, t, brush);
        assert.ok(w >= last && w >= 0 && w <= 1, "a mix of the two frames, only forward");
        if (code !== 0)
          assert.equal(
            w,
            layerWeight(progress, code, code),
            "non-sky does not depend on brush noise",
          );
        last = w;
      }
    }
  }
  assert.equal(washWeight(1, 1, 1), 1, "the subject settles as the transition ends");
  pipeline.dispose();
});

test("the final pass decodes each frame's layer from a 5-tap cross and mixes by it", () => {
  const pipeline = createPipeline(GRADING_ONLY);
  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  const start = shader.indexOf("float layerCode(");
  const layerCode = shader.slice(start, shader.indexOf("\n}\n", start) + 2);
  assert.equal((layerCode.match(/lensSample\(map, /g) || []).length, 5);
  assert.match(layerCode, /lensSample\(map, uv\)\.a/);
  for (const tap of ["uv - x", "uv + x", "uv - y", "uv + y"])
    assert.ok(layerCode.includes(`lensSample(map, ${tap}).a`), tap);
  assert.match(layerCode, /vec2 x = vec2\(uCodeTexel\.x, 0\.0\), y = vec2\(0\.0, uCodeTexel\.y\);/);
  // Each frame's code, softened (DISSOLVE_SOFT): the cross's maximum averaged with a disc
  // of taps `radius` of the frame's height across, so a silhouette turns over that width,
  // with its subject share of the taps.
  assert.ok(DISSOLVE_SOFT.on && DISSOLVE_SOFT.radius > 0 && DISSOLVE_SOFT.radius <= 0.05);
  const softAt = shader.indexOf("float softCode(");
  const soft = shader.slice(softAt, shader.indexOf("\n}\n", softAt));
  assert.match(soft, /float softCode\(sampler2D map, vec2 uv, float own, out float subject\)/);
  assert.match(soft, /sum = own;\s*subject = step\(0\.9, own\);/);
  assert.doesNotMatch(
    soft,
    /layerCode\(/,
    "reuse the nearest classification instead of adding texture fetches",
  );
  assert.ok(soft.includes(`for (int i = 1; i <= ${DISSOLVE_SOFT.taps}; i++)`));
  const taps = (DISSOLVE_SOFT.taps + 1).toFixed(1);
  assert.ok(soft.includes(`subject /= ${taps};`));
  assert.ok(soft.includes(`return sum / ${taps};`));
  assert.doesNotMatch(shader, /, own \* |closing/, "no subject held whole against the sky");
  assert.match(
    shader,
    /float nearPrev = layerCode\(tPrev, vUv\), nearNow = layerCode\(tDiffuse, vUv\);\s*float codePrev = min\(softCode\(tPrev, vUv, nearPrev, subPrev\), nearPrev\), codeNow = softCode\(tDiffuse, vUv, nearNow, subNow\);\s*start = 3\.0 \* uStagger\.x \* clamp\(max\(codePrev, codeNow\), 0\.0, 1\.0\);\s*span = uStagger\.y;/,
  );
  // The incoming subject washes in on one long weight, its gaps with it (`wash`): never a
  // stencil of the outgoing frame.
  assert.ok(DISSOLVE_SOFT.wash[0] < DISSOLVE_SOFT.wash[1] && DISSOLVE_SOFT.wash[1] <= 1);
  assert.ok(
    shader.includes(
      `if (uLayered > 0.5) w = mix(w, smoothstep(0.0, 1.0, uProgress), smoothstep(${DISSOLVE_SOFT.wash[0]}, ${DISSOLVE_SOFT.wash[1]}, subNow));`,
    ),
  );
  // The outgoing star stays with its frame and fades whole over `leave`, as the rest of the
  // frame does, into its own frame's sky about it (`ring` radii out, only sky taps), while the
  // incoming shot comes in under it on the same turn: no porthole onto the incoming shot.
  assert.ok(
    DISSOLVE_SOFT.foot[0] < DISSOLVE_SOFT.foot[1] && DISSOLVE_SOFT.foot[1] >= 2.78,
    "the glow's reach",
  );
  assert.ok(DISSOLVE_SOFT.ring > DISSOLVE_SOFT.foot[1], "the ring lies outside the footprint");
  assert.ok(
    DISSOLVE_SOFT.leave[0] >= LAYER_STAGGER.step && DISSOLVE_SOFT.leave[1] < 1,
    "the star leaves with its frame, not ahead of it",
  );
  assert.doesNotMatch(shader, /starCode/);
  const skyAt = shader.indexOf("vec3 starSky(");
  const sky = shader.slice(skyAt, shader.indexOf("\n}\n", skyAt));
  assert.match(sky, /for \(int i = 0; i < 8; i\+\+\)/);
  assert.match(sky, /\(1\.0 - smoothstep\(0\.02, 0\.05, tap\.a\)\)/, "sky taps only");
  assert.match(sky, /return weight > 1e-4 \? sum \/ weight : own;/);
  assert.match(
    shader,
    /turnPrev = smoothstep\([0-9.]+, [0-9.]+, uProgress\);\s*if \(foot > 0\.0\) \{\s*prevTexel\.rgb = mix\(prevTexel\.rgb, starSky\(vUv, uStarPrev\.xy, uStarPrev\.z, aspect, prevTexel\.rgb\), foot \* turnPrev\);/,
  );
  assert.match(shader, /w = mix\(w, min\(w, turnPrev\), foot\);/);
  // The incoming star turns as one when the outgoing frame's nearest layer over its disc turns.
  const turnAt = shader.indexOf("float starTurn(");
  const turn = shader.slice(turnAt, shader.indexOf("\n}\n", turnAt));
  assert.match(
    turn,
    /float start = 3\.0 \* uStagger\.x \* clamp\(code, 0\.0, 1\.0\);\s*return smoothstep\(start, start \+ uStagger\.y, uProgress\);/,
  );
  assert.equal((turn.match(/lensSample\(other, /g) || []).length, 5);
  // It is whole before that turn ends, so it never hangs there as a flat grey disc.
  assert.equal(DISSOLVE_SOFT.arrive, 0.6);
  // Only the disc runs ahead: its glow comes with the sky about it, never as a ring on the old sky.
  assert.ok(DISSOLVE_SOFT.disc[0] >= 1 && DISSOLVE_SOFT.disc[1] < DISSOLVE_SOFT.foot[1]);
  assert.ok(
    shader.includes(`smoothstep(${DISSOLVE_SOFT.disc[0]}, ${DISSOLVE_SOFT.disc[1]}, away))`),
  );
  assert.match(
    shader,
    /turnNow = smoothstep\(0\.0, 0\.6, starTurn\(tPrev, uStar\.xy, uStar\.z, aspect\)\);\s*w = mix\(w, turnNow, foot\);/,
  );
  assert.match(shader, /\(1\.0 - smoothstep\(0\.25, 0\.3, lensSample\(tPrev, vUv\)\.a\)\)/);
  assert.match(shader, /\(1\.0 - smoothstep\(0\.25, 0\.3, lensSample\(tDiffuse, vUv\)\.a\)\)/);
  // In film the kept frame dissolves through the outgoing shot's lens: its focus,
  // and its fringes and kept rect (LENS_FX).
  assert.match(
    shader,
    /w = smoothstep\(start, start \+ span, uProgress\);\s*vec4 prevTexel = uLayered > 0\.5 \? lensView\(tPrev, vUv, vUv, uBlurPrev, uBlurNearPrev, uGroundPrev, uStarPrev, uKeepPrev, guard\) : lensSample\(tPrev, vUv\);[\s\S]*?texel = mix\(prevTexel, texel, w\);\s*protection = mix\(uTextProtectionFrom, uTextProtection, w\);/,
  );
  assert.match(
    shader,
    /vec4 texel = uLayered > 0\.5 \? lensView\(tDiffuse, vUv, vUv, uBlur, uBlurNear, uGround, uStar, uKeep, guard\) : lensSample\(tDiffuse, vUv\);/,
  );
  assert.match(
    shader,
    /float start = 0\.0, span = 1\.0, subPrev = 0\.0, subNow = 0\.0;\s*if \(uLayered > 0\.5\)/,
    "unlayered: smoothstep(0, 1, progress)",
  );
  assert.match(shader, /if \(uProgress < 1\.0\)/);
  assert.doesNotMatch(shader, /uBlend/, "no old uniform");
  // Its comments never ship: the build's GLSL compaction strips them.
  const shipped = compactShaderSource("const s = `" + shader + "`;");
  assert.doesNotMatch(shipped, /\/\//, "no comments in the shipped GLSL");
  assert.match(shipped, /vec4 lensBlur\(/);
  assert.match(shipped, /vec4 lensView\(/);
  pipeline.dispose();
});

test("the lens's fringes and flare live in the final pass, in film, off the text; the fringes off the kept banks", () => {
  const { capture, frame, pipeline } = createRecordedPipeline(
    {
      tier: "high",
      postprocessGrading: true,
    },
    {},
    { bloom: true },
  );
  const final = pipeline.passes.vignetteGrain.uniforms;
  // No new pass: the scene, bloom, grading and the final pass.
  assert.equal(pipeline.composer.passes.length, 4);
  assert.ok(Object.isFrozen(LENS_FX));
  for (const part of ["aberration", "flare"]) assert.ok("on" in LENS_FX[part], part);
  // Outside film it is off; in film each part follows its switch.
  assert.deepEqual(final.uLens.value.toArray(), [0, 0]);
  pipeline.setFilmTreatment(true);
  assert.deepEqual(final.uLens.value.toArray(), [
    LENS_FX.aberration.on ? 1 : 0,
    LENS_FX.flare.on ? 1 : 0,
  ]);

  // Sources: [x, y, size, on] or none; the kept rect turns from the frame's
  // top-left shares to UV with y up, and none is an empty box.
  pipeline.setLensSources({ star: [0.8, 0.7, 0.04, 1], keep: [0, 0, 0.6875, 0.4889] });
  assert.deepEqual(final.uStar.value.toArray(), [0.8, 0.7, 0.04, 1]);
  const keep = final.uKeep.value.toArray();
  assert.deepEqual([keep[0], keep[2], keep[3]], [0, 0.6875, 1]);
  assert.ok(Math.abs(keep[1] - (1 - 0.4889)) < 1e-9);
  // The capture keeps the outgoing lens for the kept frame.
  capture();
  assert.deepEqual(final.uStarPrev.value.toArray(), [0.8, 0.7, 0.04, 1]);
  assert.deepEqual(final.uKeepPrev.value.toArray(), keep);
  pipeline.setLensSources();
  pipeline.setTransition({ capture: false, cut: true, progress: 0.4 });
  frame();
  assert.deepEqual(final.uStar.value.toArray(), [0, 0, 0, 0]);
  assert.deepEqual(final.uKeep.value.toArray(), [2, 2, -1, -1]);
  assert.deepEqual(final.uStarPrev.value.toArray(), [0.8, 0.7, 0.04, 1], "the dissolve keeps it");

  // The text boxes are the ground's own objects, lent once.
  const contacts = {
    slateText: { value: { x: 0.1, y: 0.2, z: 0.4, w: 0.6 } },
    slateAbout: { value: { x: 0, y: 0, z: 0.1, w: 0.05 } },
    slateAspect: { value: 16 / 9 },
  };
  pipeline.setTextGuard(contacts);
  for (const name of ["slateText", "slateAbout", "slateAspect"])
    assert.equal(final[name], contacts[name], name);

  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  // Behind the text and inside the kept rect the lens is open 0: no fringe.
  assert.match(shader, /float open = \(1\.0 - guard\) \* \(1\.0 - lensKeep\(keep, v, 0\.0\)\);/);
  assert.match(shader, /vec2 s = lensFringe\(v, star\) \* \(uLens\.x \* open\);/);
  // The flare keeps off the text but crosses the kept banks (the owner's call of 2026-10-25,
  // "Ghosts on desktops too").
  assert.match(shader, /color = 1\.0 - \(1\.0 - color\) \* exp\(-flare \* \(1\.0 - guard\)\);/);
  const flareAt = shader.indexOf("vec3 lensFlare("),
    flare = shader.slice(flareAt, shader.indexOf("\n}\n", flareAt));
  assert.doesNotMatch(flare, /lensKeep|keep/);
  // The focus's taps never sit behind a per-pixel branch: no early return in lensView.
  const viewAt = shader.indexOf("vec4 lensView("),
    view = shader.slice(viewAt, shader.indexOf("\n}\n", viewAt));
  assert.equal((view.match(/return /g) || []).length, 1);
  // The text guard reaches LENS_FX.text of the smaller side.
  assert.ok(shader.includes(`lensBehind(slateText, vUv, ${LENS_FX.text[0]})`));
  // The text's knee (TEXT_KNEE) holds the frame behind the name and intro under the light
  // that keeps the text (#f7f1ea, 0.886) at 5:1 as sRGB measures it, for the picture's warm tones too, and below its knee
  // the frame passes unchanged.
  assert.ok(shader.includes(`lensBehind(slateText, vUv, ${TEXT_KNEE.reach})`));
  assert.ok(TEXT_KNEE.reach >= 0.25, "it eases out over a long reach, with no patch's edge");
  // Upright phones alone ask for the longer one (index.js); every other screen's is the reach above.
  assert.ok(
    shader.includes(
      `float behind = uTextLong > 0.5 ? lensBehind(slateText, vUv, ${TEXT_KNEE.long}) : lensBehind(slateText, vUv, ${TEXT_KNEE.reach});`,
    ),
  );
  assert.ok(TEXT_KNEE.long > TEXT_KNEE.reach);
  assert.ok(TEXT_KNEE.knee < TEXT_KNEE.cap);
  const srgb = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    luma = (c, f) => 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  for (const hue of [
    [1, 1, 1],
    [1, 0.6, 0.35],
    [1, 0.75, 0.7],
    [0.55, 0.6, 1],
  ]) {
    const at = (TEXT_KNEE.cap / luma(hue, (v) => v ** 2.2)) ** (1 / 2.2),
      shown = luma(
        hue.map((v) => v * at),
        srgb,
      );
    assert.ok((0.886 + 0.05) / (shown + 0.05) >= 5, `${hue}`);
  }
  const k = TEXT_KNEE.knee,
    span = TEXT_KNEE.cap - k;
  for (const L of [0, 0.05, 0.12, 0.2, 0.5, 1, 4]) {
    const T = L < k ? L : k + span * (1 - Math.exp(-(L - k) / span));
    assert.ok(T <= TEXT_KNEE.cap && (L >= k || T === L));
  }
  // The star stays the whitest thing in the frame: a white disc standing .2 to .28 of the
  // smaller side from the text box keeps at least 250 of 255 (the shade's reach alone took it
  // under 240), while the shade is whole again a few radii out.
  assert.ok(
    shader.includes(
      `lensBehind(slateText, vUv, mix(${TEXT_KNEE.near}, ${TEXT_KNEE.water}, uTextNear))`,
    ),
  );
  // Beside the film's own white water the long shade may go; the near reach, which keeps the words, never does.
  assert.match(
    shader,
    /behind = max\(behind \* off \* \(1\.0 - uTextNear\), lensBehind\(slateText, vUv, mix\(0\.14, 0\.07, uTextNear\)\)\);/,
  );
  assert.ok(TEXT_KNEE.water > 0 && TEXT_KNEE.water <= TEXT_KNEE.near);
  assert.ok(TEXT_KNEE.cap < TEXT_KNEE.waterCap && TEXT_KNEE.waterCap <= 0.25);
  // A shot's own shade, set whole on its cut: what it leaves out is every shot's.
  assert.match(
    shader,
    /vec4 shade = mix\(uTextShadePrev, uTextShade, uProgress\);\s*float k = shade\.y, span = mix\(shade\.z, shade\.w, uTextNear\) - k, G = L \* shade\.x;/,
  );
  const now = pipeline.passes.vignetteGrain.uniforms.uTextShade.value,
    { gain, knee, cap, waterCap } = TEXT_KNEE;
  assert.deepEqual(now.toArray(), [gain, knee, cap, waterCap]);
  // Over the fault has sunlit stone behind the intro line, not froth: by the film's water alone it is held lower.
  const fault = COAST_SHOTS.find(({ name }) => name === "Over the fault");
  pipeline.setTextShade(fault.shade);
  assert.deepEqual(now.toArray(), [gain, fault.shade.knee, cap, fault.shade.waterCap]);
  assert.ok(fault.shade.waterCap > cap && fault.shade.waterCap <= 0.16 && fault.shade.knee < knee);
  // The broken coast's glints behind the words, each at 5.5:1 or more by itself.
  const coast = COAST_SHOTS.find(({ name }) => name === "The broken coast"),
    light = 0.886 + 0.05;
  for (const roof of [coast.shade.cap, coast.shade.waterCap])
    assert.ok(coast.shade.knee < roof && light / (roof + 0.002 + 0.05) >= 5.5);
  // Its white water runs under Contact on upright phones, dimmed there alone and evenly.
  const contact = pipeline.passes.vignetteGrain.uniforms.uAboutShade.value;
  assert.deepEqual(contact.toArray(), [fault.shade.about, 1]);
  assert.ok(fault.shade.about >= 0.85 && fault.shade.about < 1);
  assert.match(shader, /if \(about < 1\.0 && uTextLong > 0\.5\) color \*= mix\(1\.0, pow\(about/);
  pipeline.setTextShade({ gain: 0.62, knee: 0.085, cap: 0.118 });
  assert.deepEqual(now.toArray(), [0.62, 0.085, 0.118, waterCap]);
  pipeline.setTextShade(null);
  assert.deepEqual(now.toArray(), [gain, knee, cap, waterCap]);
  assert.equal(contact.x, 1);
  // Only a shot that asks for it ends the long shade under the words (The falls), and only on an upright phone.
  const under = pipeline.passes.vignetteGrain.uniforms.uTextUnder.value;
  assert.deepEqual(under.toArray(), [0, 0]);
  pipeline.setTextShade({ under: 0.16 });
  assert.deepEqual(under.toArray(), [0, 0.16]);
  pipeline.setTextShade(null);
  assert.deepEqual(under.toArray(), [0, 0]);
  assert.ok(COAST_SHOTS.every(({ shade }) => !shade?.under));
  // So too the knee behind its Contact, which with the page's own shade keeps white water there past 5.5:1.
  const froth = pipeline.passes.vignetteGrain.uniforms.uTextFroth.value;
  pipeline.setTextShade({ froth: true });
  assert.deepEqual(froth.toArray(), [0, 1]);
  pipeline.setTextShade(null);
  assert.deepEqual(froth.toArray(), [0, 0]);
  assert.ok(COAST_SHOTS.every(({ shade }) => !shade?.froth));
  // Contact takes one shade, never both: Over the fault's gain (`about`), or this.
  assert.ok([...COAST_SHOTS, FALLS_SHOT].every(({ shade }) => !(shade?.about && shade?.froth)));
  assert.deepEqual(TEXT_KNEE.froth, [0.12, 0.28, 0.2]);
  assert.match(shader, /if \(uTextLong > 0\.5 && uTextFroth\.x \+ uTextFroth\.y > 0\.0\)/);
  assert.match(shader, /if \(uTextLong > 0\.5 && uTextUnder\.x \+ uTextUnder\.y > 0\.0\)/);
  // ShaderPass copies its uniforms: the water's switch must be the shared one, or it never acts.
  assert.equal(pipeline.passes.vignetteGrain.uniforms.uTextNear, TEXT_NEAR);
  assert.match(
    shader,
    /off = mix\(1\.0, off, turnNow\) \* mix\(offPrev, 1\.0, turnPrev\);/,
    "each frame's star keeps clear through the dissolve",
  );
  const ease = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    shown = (gap, radii) => {
      const behind = Math.max(
          (1 - ease(0, TEXT_KNEE.reach, gap)) * ease(...TEXT_KNEE.star, radii),
          1 - ease(0, TEXT_KNEE.near, gap),
        ),
        T = k + span * (1 - Math.exp(-(1 - k) / span));
      return 255 * (1 + (T ** (1 / 2.2) - 1) * behind);
    };
  for (let gap = 0.2; gap <= 0.28; gap += 0.01)
    for (const radii of [0, 0.5, 1, 2]) assert.ok(shown(gap, radii) >= 250, `${gap} ${radii}`);
  assert.ok(shown(0.2, 5) < 240 && shown(0.05, 0) < 200, "the guard holds beside it");
  pipeline.dispose();
});

test("the sun through the lens: the aureole past the sun's own, no ghosts, no rays; none for the moon", () => {
  const { flare } = LENS_FX;
  const num = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  assert.ok(Object.isFrozen(flare));
  // No rays or lines out of the star: "just a tight ball of brightness" (the owner's ask of
  // 2026-10-25).
  assert.equal("burst" in flare || "streak" in flare, false);
  // No ghosts: the sky they stood in is the moon's, which causes none (2026-12-27).
  assert.equal("ghosts" in flare, false);
  const { pipeline } = createRecordedPipeline({ tier: "high", postprocessGrading: true });
  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  const at = shader.indexOf("vec3 lensFlare("),
    body = shader.slice(at, shader.indexOf("\n}\n", at));
  // Only while the star is in frame, easing in over the frame's edge, the bars' included.
  assert.match(body, /float shown = star\.w \* smoothstep\(-star\.z, 2\.0 \* star\.z, inside\);/);
  assert.match(body, /min\(star\.y - uBars, 1\.0 - uBars - star\.y\)/);
  assert.match(body, /return c \* shown;/);
  // The aureole carries on from the star's own (solar-body.js SOLAR_LOOK.near) after the
  // grade, so the grade's roll-off never steps it.
  assert.ok(
    body.includes(
      `vec3 c = solarAureole(h) * smoothstep(${num(SOLAR_LOOK.near[0])}, ${num(SOLAR_LOOK.near[1])}, r);`,
    ),
  );
  assert.ok(shader.indexOf("vec3 solarAureole(") < at);
  // Nothing in it runs by angle about the star: no spikes or streak.
  assert.doesNotMatch(body, /atan\(|spike/);
  // Each frame's flare goes with its own star's turn in the dissolve.
  assert.match(
    shader,
    /if \(uProgress < 1\.0\) flare = lensFlare\(vUv, uStarPrev\) \* \(1\.0 - turnPrev\) \+ flare \* turnNow;/,
  );
  pipeline.dispose();
});

test("a kept rect ends its lens's star radii short of the star beside it", () => {
  const keep = [0, 0, 0.5, 1],
    out = [9, 9, 9, 9];
  assert.equal(lensKeepRect(null, [0.6, 0.5, 0.04, 1], 2, out), null);
  // No star, or one left of the rect: kept whole.
  assert.deepEqual(lensKeepRect(keep, null, 2), [0, 0, 0.5, 1]);
  assert.deepEqual(lensKeepRect(keep, [0.6, 0.5, 0.04, 0], 2), [0, 0, 0.5, 1]);
  // A star at 0.52 (radius 0.04 of the frame's height, on a 2:1 frame): the rect ends 3 radii,
  // 0.06 of the width, short of it.
  const near = lensKeepRect(keep, [0.52, 0.5, 0.04, 1], 2, out);
  assert.equal(near, out);
  assert.ok(Math.abs(near[2] - (0.52 - (LENS_FX.keepStar * 0.04) / 2)) < 1e-12);
  assert.deepEqual([near[0], near[1], near[3]], [0, 0, 1]);
  // Far to the right, the rect keeps its own edge; never past its left edge.
  assert.equal(lensKeepRect(keep, [0.9, 0.5, 0.04, 1], 2)[2], 0.5);
  assert.equal(lensKeepRect(keep, [0.02, 0.5, 0.04, 1], 2)[2], 0);
  assert.deepEqual(LENS_FX.keep["The watch"], [0.08, 0.36, 0.78, 1]);
});

test("the lens sees a source at its screen centre, its radius in frame heights, and none behind it", () => {
  const camera = new PerspectiveCamera(30, 16 / 9, 0.1, 1000);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -1);
  camera.updateMatrixWorld(true);
  const ahead = lensSource(camera, new Vector3(0, 0, -50), 2);
  assert.ok(Math.abs(ahead[0] - 0.5) < 1e-9 && Math.abs(ahead[1] - 0.5) < 1e-9);
  assert.ok(Math.abs(ahead[2] - (2 * camera.projectionMatrix.elements[5]) / 50 / 2) < 1e-12);
  assert.equal(ahead[3], 1);
  // Up and right of centre reads up and right in UV (y up).
  const corner = lensSource(camera, new Vector3(5, 5, -50), 1);
  assert.ok(corner[0] > 0.5 && corner[1] > 0.5);
  const out = [9, 9, 9, 9];
  assert.equal(lensSource(camera, new Vector3(0, 0, 50), 2, out), out);
  assert.deepEqual(out, [0, 0, 0, 0]);
});

test("the shot's lens blurs only in film, the bars cut the frame and the grain steps at 24 a second", () => {
  const { capture, frame, pipeline } = createRecordedPipeline({
    postprocessGrading: true,
    postprocessVignette: true,
    postprocessGrain: true,
  });
  const final = pipeline.passes.vignetteGrain.uniforms;
  for (const name of ["uBlur", "uBlurPrev", "uBars", "uGrainTime"])
    assert.equal(final[name].value, 0, name + " starts at 0");
  // Lens blur radii are CSS pixels: one texel of the CSS viewport.
  assert.deepEqual(final.uCssTexel.value.toArray(), [1 / 800, 1 / 600]);
  pipeline.resize(1600, 900);
  assert.deepEqual(final.uCssTexel.value.toArray(), [1 / 1600, 1 / 900]);

  // Outside film a lens never blurs.
  pipeline.setLens({ blur: 8 });
  assert.equal(final.uBlur.value, 0);
  pipeline.setFilmTreatment(true);
  pipeline.setLens({ blur: 8 });
  assert.equal(final.uBlur.value, 8);
  pipeline.setLens({});
  assert.equal(final.uBlur.value, 0, "a lens without blur is sharp");
  pipeline.setLens({ blur: 10 });
  pipeline.setLens(null);
  assert.equal(final.uBlur.value, 0, "no lens is sharp");
  // The ground nearer the lens than the focus softens by at most LENS_NEAR radii, or the
  // shot's own lens.near.
  assert.equal(final.uBlurNear.value, LENS_NEAR);
  pipeline.setLens({ blur: 8, near: 0.35 });
  assert.equal(final.uBlurNear.value, 0.35);
  pipeline.setLens({ blur: 8 });
  assert.equal(final.uBlurNear.value, LENS_NEAR);

  // Its focus on the subject, on the plain: there a thin lens's circle is nil (the
  // focus's distance over the depth, uGround's dot with (u, v, 1), is 1), and the plain
  // farther along the ray and nearer the lens falls out of focus by its depth.
  const camera = new PerspectiveCamera(40, 16 / 9, 0.1, 500),
    subject = new Vector3(1, 0, 0),
    depth = (p) => p.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3())),
    focus = (p) => {
      const v = p.clone().project(camera),
        g = final.uGround.value;
      return g.x * (v.x * 0.5 + 0.5) + g.y * (v.y * 0.5 + 0.5) + g.z;
    };
  camera.position.set(0, 3, 10);
  camera.lookAt(0, 0.5, 0);
  camera.setViewOffset(1600, 900, 40, -30, 1600, 900);
  camera.updateMatrixWorld();
  pipeline.setLens({ blur: 8 }, camera, subject, 0);
  for (const p of [subject, new Vector3(-2, 0, -12), new Vector3(0.5, 0, 6)])
    assert.ok(Math.abs(focus(p) - depth(subject) / depth(p)) < 1e-9);
  pipeline.setLens({}, camera, subject, 0);
  assert.deepEqual(final.uGround.value.toArray(), [0, 0, 0], "no blur, no focus");

  // No per-shot grade: in film the subjects take no cel step at all.
  assert.equal(pipeline.setGrade, undefined);
  assert.equal(pipeline.passes.grading.uniforms.uSubjectCel, undefined);

  // The capture keeps the outgoing shot's focus for the kept frame; the next
  // shot's lens then changes only the live frame.
  pipeline.setLens({ blur: 5 });
  frame();
  assert.equal(final.uBlurPrev.value, 0, "an ordinary frame leaves the kept focus");
  const kept = final.uGround.value.clone();
  pipeline.setLens({ blur: 5, near: 0.5 });
  capture();
  assert.equal(final.uBlurPrev.value, 5);
  assert.equal(final.uBlurNearPrev.value, 0.5, "and its near softening");
  assert.deepEqual(final.uGroundPrev.value, kept, "and its focus");
  pipeline.setLens({ blur: 10 });
  pipeline.setTransition({ capture: false, cut: true, progress: 0.4 });
  assert.equal(final.uBlur.value, 10);
  assert.equal(final.uBlurPrev.value, 5, "the dissolve keeps the outgoing focus");

  // Bars: a share of the height at each edge, never negative.
  pipeline.setBars(0.165);
  assert.equal(final.uBars.value, 0.165);
  pipeline.setBars(-0.1);
  assert.equal(final.uBars.value, 0);
  pipeline.setBars();
  assert.equal(final.uBars.value, 0);

  // Grain frames: 24 a second, wrapping at 997 so the hash input stays small.
  pipeline.setFilmTime(0);
  assert.equal(final.uGrainTime.value, 0);
  pipeline.setFilmTime(1.02);
  assert.equal(final.uGrainTime.value, 24);
  pipeline.setFilmTime(1.04);
  assert.equal(final.uGrainTime.value, 24, "held within a frame");
  pipeline.setFilmTime(1.05);
  assert.equal(final.uGrainTime.value, 25);
  pipeline.setFilmTime(997 / 24 + 0.01);
  assert.equal(final.uGrainTime.value, 0);
  pipeline.setFilmTime(100);
  assert.equal(final.uGrainTime.value, 2400 % 997);

  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  assert.match(
    shader,
    /hash\(floor\(vUv \* vec2\(1280\.0, 720\.0\)\) \+ floor\(fract\(uGrainTime \* vec2\(0\.618034, 0\.414214\)\) \* 97\.0\)\)/,
  );
  assert.match(
    shader,
    /color = mix\(color, vec3\(\.012, \.014, \.022\), step\(min\(vUv\.y, 1\.0 - vUv\.y\), uBars\)\);/,
  );
  // The bars come after the text shade, so nothing draws over them.
  const shade = shader.indexOf("protection * textShade;");
  assert.ok(shade > 0 && shader.indexOf("uBars));") > shade);
  // The blur takes the ground (layer code 2/3) by its depth, at most 1 radius beyond the
  // focus and nearCap radii (the shot's lens.near) nearer the lens, skips the subject
  // (code 1) and takes no tap from a nearer layer.
  assert.ok(
    shader.includes(
      "float depth = max(dot(ground, vec3(uv, 1.0)), 0.0);\n    radius *= (depth > 1.0 ? min(depth - 1.0, nearCap) : 1.0 - depth) * step(centre.a, 0.8);",
    ),
  );
  assert.match(shader, /float w = step\(tap\.a, centre\.a \+ 0\.1\);/);
  // The subject's anti-aliased edge stays sharp: the nearest layer over a 1px
  // cross decides, not the edge pixel's own blended code.
  assert.match(
    shader,
    /float near = max\(max\(centre\.a, lensSample\(map, uv \+ vec2\(uCssTexel\.x, 0\.0\)\)\.a\)/,
  );
  assert.match(shader, /mix\(sum \/ weight, centre\.rgb, step\(0\.8, near\)\)/);
  pipeline.dispose();
});

test("the rows between the bars never lose one a bar leaves, at any size", () => {
  assert.deepEqual(keepRows(900, 0), [0, 900]);
  assert.deepEqual(keepRows(900, 0.1), [90, 720]);
  for (const height of [501, 768, 900, 1026.25, 1080, 1473, 2160])
    for (const share of [0.02, 0.0731, 0.1281, 0.1653, 0.27, 0.49]) {
      const [first, count] = keepRows(height, share);
      assert.ok(first <= share * height && first > share * height - 1, `${height} ${share}`);
      assert.ok(first + count >= height - share * height, `${height} ${share}`);
    }
});

test("no pass draws behind the bars: the rows they hide, past the lens's reach, are only cleared", () => {
  const draws = [];
  const scissor = { test: false, box: null };
  const clearColor = new Color(0, 0, 0);
  let target = null,
    clearAlpha = 0;
  // The rows a draw or clear can touch: the target's scissor, or the canvas's.
  const rows = () => {
    if (target) return target.scissorTest ? [target.scissor.y, target.scissor.w] : "whole";
    return scissor.test ? [scissor.box[1], scissor.box[3]] : "whole";
  };
  const renderer = {
    ...createWebGL2Renderer(),
    autoClear: true,
    getSize: (size) => size.set(1440, 900),
    getClearAlpha: () => clearAlpha,
    getClearColor: (color) => color.copy(clearColor),
    setClearColor(color, alpha) {
      clearColor.set(color);
      clearAlpha = alpha;
    },
    clear: (color, depth) =>
      draws.push(["clear", target, rows(), depth, [...clearColor.toArray(), clearAlpha]]),
    setRenderTarget: (next) => (target = next),
    setScissor: (...box) => (scissor.box = box),
    setScissorTest: (on) => (scissor.test = on),
    render: (object) =>
      draws.push([object.isMesh ? object.material.name || "bloom" : "scene", target, rows()]),
  };
  const profile = {
    tier: "high",
    postprocessGrading: true,
    postprocessBloom: false,
    postprocessVignette: true,
    postprocessGrain: true,
  };
  const pipeline = createPostprocessPipeline(renderer, { isScene: true }, {}, profile, {
    bloom: true,
    matchMedia: createMatchMedia(),
  });
  pipeline.setFilmTreatment(true);
  const { readBuffer, writeBuffer } = pipeline.composer;
  const frame = () => {
    draws.length = 0;
    pipeline.composer.render(0);
    assert.equal(scissor.test, false, "the canvas's scissor never outlives its pass");
    assert.deepEqual([...clearColor.toArray(), clearAlpha], [0, 0, 0, 0], "nor the bars' colour");
    return draws.slice();
  };
  // The scene's first drawn row: 0 when it draws the whole frame.
  const firstRow = () => {
    const at = frame().find(([name]) => name === "scene")[2];
    return at === "whole" ? 0 : at[0];
  };

  // Without bars every pass draws the whole frame, as it always did.
  const whole = frame();
  assert.deepEqual(
    whole.map(([name, to, at]) => [name, to, at]),
    [
      ["clear", readBuffer, "whole"],
      ["scene", readBuffer, "whole"],
      ["BabelGradingShader", writeBuffer, "whole"],
      ["BabelVignetteGrainShader", null, "whole"],
    ],
  );

  // 1440x900 hides 148.7 rows at each edge. The scene and the grade keep a few of them for the
  // final pass's own reads; the final pass draws the picture and the two rows at its edge over
  // bars already cleared in their colour.
  const share = (900 - 1440 / 2.39) / 1800;
  pipeline.setBars(share);
  const barred = frame();
  assert.deepEqual(
    barred.map(([name, to]) => [name, to]),
    [
      ["clear", readBuffer],
      ["scene", readBuffer],
      ["BabelGradingShader", writeBuffer],
      ["clear", null],
      ["BabelVignetteGrainShader", null],
    ],
    "no pass is added",
  );
  const [clear, scene, grade, bars, final] = barred;
  assert.deepEqual([clear[2], clear[3]], ["whole", true], "hidden rows hold no past frame");
  const [first, count] = scene[2];
  assert.ok(first >= 140 && first <= 145 && count === 900 - 2 * first, `${first} ${count}`);
  assert.deepEqual(grade[2], scene[2]);
  assert.deepEqual([bars[2], bars[3], bars[4]], ["whole", false, [0.012, 0.014, 0.022, 1]]);
  assert.deepEqual(final[2], [146, 608]);
  assert.match(
    pipeline.passes.vignetteGrain.material.fragmentShader,
    /vec3\(\.012, \.014, \.022\), step\(/,
    "the cleared bars and the shader's rows are one colour",
  );

  // The focus's disc (and its near softening) reads further.
  pipeline.setLens({ blur: 8, near: 2 });
  assert.equal(firstRow(), first - 16);
  pipeline.setLens(null);
  assert.equal(firstRow(), first);

  // The kept frame is whole (the incoming star is looked up in it, bar or not); the dissolve
  // then reads a softened mask's radius past the picture, and the settled shot no more.
  pipeline.setTransition({ capture: true, cut: false, progress: 1 });
  const kept = frame();
  assert.deepEqual([kept[0][2], kept[0][0]], ["whole", "clear"]);
  assert.equal(kept.find(([name]) => name === "BabelGradingShader")[2], "whole");
  assert.deepEqual(kept.at(-1)[2], [146, 608], "the canvas shows only the picture of it");
  pipeline.setTransition({ capture: false, cut: true, progress: 0.4 });
  assert.equal(firstRow(), Math.floor((first / 900 - DISSOLVE_SOFT.radius) * 900 + 0.9));
  pipeline.setTransition({ capture: false, cut: false, progress: 1, zoom: 0 });
  assert.equal(firstRow(), first);

  // The bars ease in and out with the walk, row by row.
  for (const eased of [0.75, 0.4, 0.1, 0.02]) {
    pipeline.setBars(share * eased);
    const at = firstRow();
    assert.ok(at < share * eased * 900 && at > share * eased * 900 - 8, `${eased}: ${at}`);
  }
  pipeline.setBars(0);
  assert.deepEqual(frame(), whole);

  // Bloom carries a star behind a bar into the picture, so the rows reach past its glow; a star
  // in the picture or off the screen costs none. A flash of lightning draws the frame whole.
  pipeline.setBars(share);
  pipeline.setLensSources({ star: [0.7, 0.95, 0.02, 1] });
  assert.equal(firstRow(), first, "without bloom nothing of it shows");
  pipeline.setQualityProfile({ ...profile, postprocessBloom: true });
  assert.equal(firstRow(), 0, "its glow passes the screen's edge");
  const glow = 0.02 * (SOLAR_LOOK.plane / 2);
  for (const [y, reach] of [
    [0.9, Math.floor((0.1 - glow) * 900)],
    [0.12, Math.floor((0.12 - glow) * 900)],
    [0.5, first],
    [1.2, first],
    [-0.2, first],
  ]) {
    pipeline.setLensSources({ star: [0.7, y, 0.02, 1] });
    assert.ok(Math.abs(firstRow() - reach) <= 1, `star at ${y}`);
  }
  pipeline.setLensSources({ star: [0, 0, 0, 0] });
  assert.equal(firstRow(), first, "a star behind the lens draws nothing");
  pipeline.setLensSources();
  assert.equal(firstRow(), first, "nor does a shot without one");
  pipeline.setLensSources({ star: [0.7, 0.5, 0.02, 1] });
  FLASH_UNIFORMS.babelFlashLight.value.w = 0.4;
  assert.equal(firstRow(), 0);
  FLASH_UNIFORMS.babelFlashLight.value.w = 0;

  // A multisampled scene: its own target and the read buffer bloom takes its light from are
  // both cleared whole, so nothing stale behind a bar can glow.
  pipeline.setQualityProfile({ ...profile, postprocessBloom: true, postprocessSamples: 4 });
  const { sampledTarget } = pipeline.passes.render;
  const sampled = frame().filter(([name]) => !name.startsWith("bloom"));
  assert.deepEqual(
    sampled.slice(0, 4).map(([name, to, at]) => [name, to, at]),
    [
      ["clear", sampledTarget, "whole"],
      ["scene", sampledTarget, [first, count]],
      ["clear", readBuffer, "whole"],
      ["BabelSceneCopy", readBuffer, [first, count]],
    ],
  );
  pipeline.dispose();

  // From a startup tier that multisamples, the grade reads an edge's neighbours too.
  const edges = createPostprocessPipeline(
    renderer,
    { isScene: true },
    {},
    { ...profile, postprocessSamples: 4 },
    { matchMedia: createMatchMedia() },
  );
  edges.setFilmTreatment(true);
  edges.setBars(share);
  draws.length = 0;
  edges.composer.render(0);
  const [low, rowsLeft] = draws.find(([name]) => name === "scene")[2];
  assert.equal(low, first - CLEAN_EDGES.reach);
  assert.equal(rowsLeft, count + 2 * CLEAN_EDGES.reach);
  edges.dispose();
});

test("the film look: halation where bloom draws, a print toe, midtone grain, and a gate weave, no canvas over the sky", () => {
  const profile = {
    postprocessGrading: true,
    postprocessBloom: true,
    postprocessGrain: true,
    postprocessVignette: true,
  };
  const pipeline = createPipeline(profile);
  pipeline.setFilmTreatment(true);
  const g = pipeline.passes.grading.uniforms,
    final = pipeline.passes.vignetteGrain.uniforms;
  assert.ok(g.uHalation.value.x > 0, "halation with the bloom");
  pipeline.setQualityProfile({ ...profile, postprocessBloom: false });
  assert.deepEqual(g.uHalation.value.toArray(), [0, 0, 0], "none where the bloom is off");
  assert.ok(FILM_LOOK.halation.color[0] > FILM_LOOK.halation.color[1], "a warm, red-leaning glow");
  const grading = plainGrade(pipeline.passes.grading.material.fragmentShader);
  // Both land before the soft shoulder, which stays the last step.
  const shoulder = grading.indexOf("vec3 over = max(color - 0.75, 0.0);");
  assert.ok(grading.indexOf("clamp(halo * uHalation * warm, 0.0, 1.0)") < shoulder);
  // Without halation (no bloom, or before the film) its tap is never read.
  assert.ok(
    flat(grading).includes(
      "if (uHalation != vec3(0.0)) { vec3 halo = texture2D(tHalation, vUv).rgb;",
    ),
  );
  // Only warm light bleeds: the halo's weight eases in with its red's lead over its blue.
  assert.match(
    grading,
    /smoothstep\(0\.100, 0\.350, \(halo\.r - halo\.b\) \/ max\(halo\.r, 1e-4\)\)/,
  );
  assert.deepEqual([...FILM_LOOK.halation.warm], [0.1, 0.35]);
  // It rolls off and is screened over the frame: never past white, never added raw.
  assert.ok(
    flat(grading).includes(
      "halo /= 1.0 + max(halo.r, max(halo.g, halo.b)); color = 1.0 - (1.0 - color) * (1.0 - clamp(halo * uHalation * warm, 0.0, 1.0));",
    ),
  );
  assert.ok(grading.indexOf("uPrintTint * uPrint.x") < shoulder);
  // The film's contrast takes nothing from black: what little light the deep shade has stays
  // above it and rises with it, before the toe's lift. Out of film it turns about mid-grey.
  const contrast = new Function(
      "color",
      "luma",
      "uContrast",
      "uLayerRelief",
      "smoothstep",
      "mix",
      `return ${grading.match(/color = (color \* uContrast[^;]+);/)[1]};`,
    ),
    grade = (v, film = 1) =>
      contrast(v, v, 1.06, film, glslSmoothstep, (a, b, t) => a * (1 - t) + b * t);
  assert.equal(grade(0), 0);
  let shade = 0;
  for (let v = 0.004; v <= 1; v += 0.004) {
    assert.ok(grade(v) > shade, `form kept at ${v.toFixed(3)}`);
    shade = grade(v);
  }
  assert.ok(
    Math.abs(grade(FILM_LOOK.print.shade) - ((FILM_LOOK.print.shade - 0.5) * 1.06 + 0.5)) < 1e-9,
  );
  assert.ok(Math.abs(grade(0.1, 0) - ((0.1 - 0.5) * 1.06 + 0.5)) < 1e-9);
  // The gate weave: up to its amount in CSS px, stepped at 24 frames a second, for the
  // scene to offset its camera's projection by; no pass resamples the finished frame.
  pipeline.resize(1600, 900);
  const reach = FILM_LOOK.weave.amount;
  let moved = 0;
  for (const t of [0, 0.5, 1.02, 7.3, 60]) {
    pipeline.setFilmTime(t);
    const [x, y] = pipeline.weaveOffset();
    assert.ok(Math.abs(x) <= reach + 1e-9 && Math.abs(y) <= reach + 1e-9);
    moved = Math.max(moved, Math.abs(x), Math.abs(y));
  }
  assert.ok(moved > 0, "it wanders in film");
  pipeline.setFilmTime(1.02);
  const held = [...pipeline.weaveOffset()];
  pipeline.setFilmTime(1.04);
  assert.deepEqual([...pipeline.weaveOffset()], held, "held within a frame");
  pipeline.setFilmTreatment(false);
  assert.deepEqual([...pipeline.weaveOffset()], [0, 0], "no weave out of film");
  pipeline.setFilmTime(7.3);
  assert.deepEqual([...pipeline.weaveOffset()], [0, 0], "nor once the clock moves");
  const shader = pipeline.passes.vignetteGrain.material.fragmentShader;
  assert.doesNotMatch(shader, /uWeave|vUv \+ uWeave/);
  assert.equal(final.uWeave, undefined);
  // The scene adds it to the shot's lens shift (cinematic.js rewrites that on every applied
  // frame), before the lens reads its sources, and only while a shot is applied in film.
  // Never a view offset: it rebuilds the projection and drops the shot's shift.
  const index = flat(source("src/scene/index.js"));
  const weaveAt = index.indexOf(
    "const weave = filmActive && cinematicApplied ? post.weaveOffset?.() : null;",
  );
  assert.ok(index.includes("const { width, height } = viewport;"), "one size snapshot per frame");
  assert.ok(weaveAt > index.indexOf("const cinematicApplied = cinematic.apply("));
  assert.ok(
    index.includes("shift[8] += (2 * weave[0]) / width; shift[9] += (2 * weave[1]) / height;"),
  );
  assert.ok(
    weaveAt < index.indexOf("const shot = filmActive && cinematicApplied ? cinematic.shot : null,"),
    "before the lens sources",
  );
  assert.doesNotMatch(index, /setViewOffset/);
  // Film grain: in CSS-pixel cells, each channel a little apart, weighted toward the midtones.
  // Soft specks on a lattice turned off the screen's rows and columns, moved by a part of a
  // cell each frame; four hashes a pixel, without a sine, serve all three channels.
  const { cell, turn, gain } = FILM_LOOK.grain,
    grainAt = shader.indexOf("vec2 g = vUv / (uCssTexel * "),
    grain = shader.slice(grainAt, shader.indexOf("float gl = ", grainAt));
  assert.ok(grain.startsWith(`vec2 g = vUv / (uCssTexel * ${cell});`));
  assert.ok(turn > 20 && turn < 40 && gain > 1);
  assert.match(grain, /\+ fract\(uGrainTime \* vec2\(0\.618034, 0\.414214\)\) \* 97\.0;/);
  assert.equal(grain.match(/grainHash\(/g).length, 4);
  assert.doesNotMatch(grain, /[^n]hash\(/i);
  // The specks as the shader draws them, one CSS px a pixel: the step to the next pixel is as
  // strong from every column and row of a 3 px period, where square cells left a grid.
  const fract = (v) => v - Math.floor(v),
    hash = (x, y) => {
      const q = [x, y, x].map((v) => fract(v * 0.1031)),
        d = q[0] * (q[1] + 33.33) + q[1] * (q[2] + 33.33) + q[2] * (q[0] + 33.33);
      return fract((q[0] + q[1] + 2 * d) * (q[2] + d));
    },
    c = Math.cos((turn * Math.PI) / 180),
    s = Math.sin((turn * Math.PI) / 180),
    speck = (px, py) => {
      const u = (px + 0.5) / cell,
        v = (py + 0.5) / cell,
        x = c * u - s * v + 12.3,
        y = s * u + c * v + 45.6,
        [i, j] = [Math.floor(x), Math.floor(y)],
        [f, g] = [x - i, y - j].map((t) => t * t * (3 - 2 * t));
      return (
        (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) +
        (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g
      );
    };
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    const steps = [0, 0, 0];
    for (let y = 0; y < 180; y++)
      for (let x = 0; x < 180; x++)
        steps[dx ? x % 3 : y % 3] += Math.abs(speck(x + dx, y + dy) - speck(x, y));
    assert.ok(Math.min(...steps) > 0.9 * Math.max(...steps), "no grid of cells");
  }
  assert.match(shader, /mix\(0\.25, 1\.0, 4\.0 \* gl \* \(1\.0 - gl\)\)/);
  // No canvas tooth over the sky: a woven one, fixed to the screen, read as a grid.
  assert.doesNotMatch(shader, /weft|warp/);
  assert.equal(SKY_INK.canvas, undefined);
  pipeline.dispose();
});
