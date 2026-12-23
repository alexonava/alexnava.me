// Film depth layers for the tour's staggered dissolve (postprocess.js): evenly
// spaced codes in the scene target's alpha, so the final pass decodes layer =
// 3 * code. Unstamped opaque surfaces keep 1: the subject.
export const DEPTH_LAYER = Object.freeze({ sky: "0.0", mountains: "0.3333", ground: "0.6667" });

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
