// Film depth layers for the tour's staggered dissolve (postprocess.js): evenly
// spaced codes in the scene target's alpha, so the final pass decodes layer =
// 3 * code. Unstamped opaque surfaces keep 1: the subject. The mountain ranges are drawn as
// shown, over the sky and on its layer (hill-silhouette.js), so no surface stamps `mountains`
// now; the pass still times that code's window.
export const DEPTH_LAYER = Object.freeze({ sky: "0.0", mountains: "0.3333", ground: "0.6667" });

// High averages four samples a pixel (postprocess.js), and the grade tones the surfaces in an edge
// pixel apart from the sky in it, so it must know how many of the four were sky. While high's
// target is drawn the sky's samples take SKY_MARK in place of its code: more than the
// nearer samples' codes can add up to, so a pixel's alpha is below zero exactly where it holds
// sky, by the sky's share of it. The scene's copy takes the mark off again, so every later pass reads
// the plain codes. SKY_CODE is the sky's own uniform: 0, or the mark (createPostprocessPipeline()).
export const SKY_MARK = -3.5;
export const SKY_CODE = { value: 0 };
// The sky's share of a pixel by its marked alpha, in quarters; 0 without the mark.
export const SKY_SHARE_GLSL = `float skyShare(float a) {
  return a < 0.0 ? 0.25 * ceil(a * ${(4 / SKY_MARK).toFixed(6)} - 0.01) : 0.0;
}`;

// The star's mask over the sky: it adds STAR_LAYER times its
// own coverage, at most 1, to the code (constant-alpha blending), so the star
// and its glow read about 0.01-0.17, still sky to the dissolve, and the grade knows them from
// the clouds (postprocess.js).
export const STAR_LAYER = 0.035;
// Its blending: its light added premultiplied (its colour times its coverage,
// which may pass 1), adding its coverage, at most 1, times STAR_LAYER to the code.
// three constants: CustomBlending 5, OneFactor 201, ConstantAlphaFactor 213.
export const STAR_BLENDING = Object.freeze({
  blending: 5,
  blendSrc: 201,
  blendDst: 201,
  blendSrcAlpha: 213,
  blendDstAlpha: 201,
  blendAlpha: STAR_LAYER,
});

// Composes with a material's existing onBeforeCompile and program cache key.
export function stampDepthLayer(material, layer) {
  const before = material.onBeforeCompile,
    key = material.customProgramCacheKey;
  material.onBeforeCompile = function (shader, renderer) {
    before?.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <dithering_fragment>",
      `#include <dithering_fragment>\ngl_FragColor.a = ${layer};`,
    );
  };
  material.customProgramCacheKey = function () {
    return `${key?.call(this) ?? ""}|depth-layer-${layer}`;
  };
  return material;
}
