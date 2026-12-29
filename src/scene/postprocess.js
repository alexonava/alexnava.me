import {
  AdditiveBlending,
  AlwaysStencilFunc,
  Color,
  CustomBlending,
  EqualStencilFunc,
  Group,
  HalfFloatType,
  KeepStencilOp,
  Mesh,
  NoBlending,
  OneFactor,
  ReplaceStencilOp,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import {
  FLASH_UNIFORMS,
  FILM_TONE,
  FILM_TONE_GLSL,
  FILM_TONE_UNIFORM,
  filmExposure,
  TEXT_NEAR,
} from "./film-light.js";
import { SKY_CODE, SKY_MARK, SKY_SHARE_GLSL } from "./depth-layers.js";
import { SOLAR_AUREOLE_GLSL, SOLAR_LOOK } from "./solar-body.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { CopyShader } from "three/examples/jsm/shaders/CopyShader.js";
import { compilePrograms } from "./shader-programs.js";

const PASS_VERTEX_SHADER = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The motion-picture film look (the owner's ask of 2026-10-14, "lean in slightly further to
// go for a motion picture film look"), in film only; each part switches off with its `on`.
// - `halation`: the warm glow film stock bleeds about bright lights (the star):
//   the bloom's own light (its composite, already drawn on high; no pass
//   of its own) laid over the frame again in `color` times `strength`, only as far as that
//   light is warm: its red's lead over its blue, as a share of its red, eases in across
//   `warm`, so cool glints keep their colour. It rolls off as a second exposure does (its light over one more than its
//   brightest channel, then screened), so it warms what lies under it and never burns it
//   out. None where bloom is off (balanced).
// - `print`: a print film's toe, the blacks lifted `lift` toward `tint` (cool, milky)
//   below `toe` graded luma, over a contrast that eases off below `shade` luma, so the deep
//   shade keeps its form instead of clipping, and the grade's split tone a little stronger in film
//   (`cool` shadows, `warm` highlights).
// - `grain`: `strength` at mid-grey, weighted toward the midtones (`floor` of it in the
//   deep shade and the highlights), in soft specks `cell` CSS px across on a lattice turned `turn`
//   degrees, each channel `chroma` apart, times `gain` (what the softening takes); plain cells on the lean path; at 24 frames a second and held with the scene.
// - `weave`: the frame drifts up to `amount` CSS px on a slow wander, stepped at 24 frames
//   a second, as film running through a gate; the bars, the text band and the page's
//   text stay put, and it holds whenever the grain does. Where the frame is woven (WEAVE: phones, tablets,
//   balanced laptops) the lens stands still: each step would have the whole frame drawn again.
export const FILM_LOOK = Object.freeze({
  halation: Object.freeze({
    on: 1,
    strength: 0.8,
    color: Object.freeze([1, 0.32, 0.12]),
    warm: Object.freeze([0.1, 0.35]),
  }),
  print: Object.freeze({
    on: 1,
    lift: 0.016,
    toe: 0.12,
    shade: 0.25,
    tint: Object.freeze([0.8, 0.92, 1.2]),
    cool: 0.2,
    warm: 0.15,
  }),
  grain: Object.freeze({
    on: 1,
    strength: 0.03,
    floor: 0.25,
    cell: 1.5,
    chroma: 0.35,
    turn: 31,
    gain: 1.35,
  }),
  weave: Object.freeze({ on: 1, amount: 0.35 }),
});

// The live cloud plate keeps continuous shade and soft edges. The baseline's ink
// remains available outside film; the film sky takes none of its contour treatment.
export const SKY_INK = Object.freeze({
  mix: 0,
  vary: 0.5,
  scale: 9,
});

// Clean edges, on high: its pixels average four samples in the scene's light, but film shows each
// sample's own tone, and a bright sky averaged with dark bark before the curve comes out as a
// dull rim. So the grade takes an edge pixel apart, tones its two surfaces on their own and
// lays them together by their shares of it. The share is the sky's mark (depth-layers.js) or,
// where a nearer layer meets a farther one, how far the pixel's code lies between theirs. The farther
// surface is read from the nearest pixels it fills alone, at most `reach` device pixels away,
// and the nearer one is what it leaves of this pixel. Two surfaces of one layer keep their
// average, as does a pixel with nothing whole beside it.
export const CLEAN_EDGES = Object.freeze({ reach: 3, sky: 0.077 });
const CLEAN_EDGES_GLSL = `uniform sampler2D tCover;
uniform float uEdges;
${SKY_SHARE_GLSL}
// Whether a code is a layer's own, no average of two.
bool wholeLayer(float code) {
  return abs(fract(code * 3.0 + 0.5) - 0.5) < 0.02;
}
// The farther surface's share of the pixel, its light in \`back\` and the nearer one's in \`front\`.
float splitEdge(inout vec4 front, out vec4 back) {
  back = front;
  if (uEdges < 0.5) return 0.0;
  float code = front.a, share = skyShare(texture2DLodEXT(tCover, vUv, 0.0).a), near = 1.0, n = 0.0;
  bool sky = share > 0.0;
  if (share > 0.9 || (!sky && (code < 0.34 || wholeLayer(code)))) return 0.0;
  vec2 texel = 1.0 / vec2(textureSize(tDiffuse, 0));
  vec4 sum = vec4(0.0);
  for (int ring = 1; ring <= ${CLEAN_EDGES.reach} && n < 0.5; ring++)
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec4 tap = texture2DLodEXT(tDiffuse, vUv + vec2(x, y) * float(ring) * texel, 0.0);
        bool whole = wholeLayer(tap.a);
        if (whole && tap.a > code) near = min(near, tap.a);
        // The sky with its star reads at most ${CLEAN_EDGES.sky}; a quarter of the ranges over it reads more.
        if (sky ? tap.a < ${CLEAN_EDGES.sky} : whole && tap.a > 0.3 && tap.a < code) {
          sum += tap;
          n += 1.0;
        }
      }
  if (n < 0.5) return 0.0;
  back = sum / n;
  if (!sky) share = (near - code) / (near - back.a);
  front = vec4(max(front.rgb - share * back.rgb, 0.0) / (1.0 - share), sky ? min(code / (1.0 - share), 1.0) : near);
  return share;
}`;

// One surface's grade, in two parts about the ink and the halation of its place: `texel`'s light as
// the film shows it (`scene`: how far it is light, not a colour already shown), then the print's toe
// and soft shoulder. Shared as text, so that a grade without CLEAN_EDGES is main() alone.
const GRADE_TONE_GLSL = `  float scene = uLayerRelief * uTone.w * smoothstep(0.17, 0.25, texel.a);
  vec3 color = texel.rgb;
  // The sky is a colour already shown, so only the lit layers pay for the curve.
  if (scene > 0.0) color = mix(color, filmTone(color), scene);
  float luma = dot(color, vec3(0.299, 0.587, 0.114));

  // Contrast about mid-grey. In film it eases off toward black (FILM_LOOK.print.shade), so it
  // takes nothing from the deep shade and the print's toe holds its form.
  color = color * uContrast - 0.5 * (uContrast - 1.0) * mix(1.0, smoothstep(0.0, ${FILM_LOOK.print.shade.toFixed(3)}, luma), uLayerRelief);

  vec3 shadowLift = vec3(0.045, 0.055, 0.09);
  vec3 coolShadow = color * vec3(0.88, 0.94, 1.09);
  vec3 warmMidtone = color * vec3(1.025, 1.012, 0.965);
  vec3 parchmentHighlight = color * vec3(1.055, 1.025, 0.94);

  float shadowMix = 1.0 - smoothstep(0.08, 0.32, luma);
  float midMix = smoothstep(0.22, 0.46, luma) * (1.0 - smoothstep(0.62, 0.82, luma));
  float highlightMix = smoothstep(0.72, 0.97, luma);

  color = mix(color, max(coolShadow, shadowLift * (1.0 - scene)), uShadowCoolMix * shadowMix);
  color = mix(color, warmMidtone, 0.3 * midMix);
  color = mix(color, parchmentHighlight, uHighlightWarmMix * highlightMix);

  float gradedLuma = max(0.02, dot(color, vec3(0.299, 0.587, 0.114)));
  float tonalBand = floor(gradedLuma * 5.0 + 0.5) / 5.0;
  vec3 celColor = color * (tonalBand / gradedLuma);
  float groundLayer = uLayerRelief * (1.0 - smoothstep(0.04, 0.12, abs(texel.a - 0.6667)));
  float starLayer = uLayerRelief * smoothstep(0.0005, 0.006, texel.a) * (1.0 - smoothstep(0.22, 0.28, texel.a));
  float skyLayer = 1.0 - smoothstep(0.0, 0.3, texel.a);
  float celWeight = mix(1.0, skyLayer, uLayerRelief);
  color = mix(color, celColor, uCelMix * celWeight * (1.0 - groundLayer) * (1.0 - starLayer));
  color = saturateColor(color, 1.04);`;
const GRADE_PRINT_GLSL = `  color += uPrintTint * uPrint.x * (1.0 - smoothstep(0.0, uPrint.y, dot(color, vec3(0.299, 0.587, 0.114))));
  vec3 over = max(color - 0.75, 0.0);
  color = mix(color, min(color, 0.75) + 0.25 * (1.0 - exp(-over / 0.25)), uLayerRelief * (1.0 - scene));`;

// Which half of the woven frame (WEAVE) a pixel lies in, and what the grade reads there: the half
// just drawn, halfway to its last drawing; the other, its newest.
const WEAVE_HALF =
  "vec2 block_=floor(gl_FragCoord.xy*.5);float half_=step(.5,mod(block_.x+block_.y,2.));";
const WEAVE_GLSL = `uniform sampler2D tWeave;
uniform vec3 uWeave;
// What the other half shows at v: that half was drawn last where fresh is not this pixel's own.
vec4 wovenBeside(vec2 v, bool fresh) {
  if (!fresh) return 0.5 * (texture2D(tDiffuse, v) + texture2D(tWeave, v));
  return uWeave.z > 0.5 ? texture2D(tWeave, v) : texture2D(tDiffuse, v);
}
vec4 wovenAt(vec4 first) {
  if (uWeave.x < 0.5) return first;
  ${WEAVE_HALF}
  vec4 second = texture2D(tWeave, vUv);
  bool fresh = abs(half_ - uWeave.y) < 0.5;
  vec4 own = fresh ? 0.5 * (first + second) : uWeave.z > 0.5 ? second : first;
  // Where the picture moves fast the two halves still tell a little apart, as a fine chessboard: there each
  // block takes half its light from its neighbours, along the line that changes least. Still water keeps all.
  float moved = smoothstep(0.03, 0.15, dot(abs(first.rgb - second.rgb), vec3(1.0)) / (0.15 + dot(own.rgb, vec3(1.0))));
  if (moved <= 0.0) return own;
  vec2 px = 2.0 / vec2(textureSize(tWeave, 0));
  vec4 l = wovenBeside(vUv - vec2(px.x, 0.0), fresh), r = wovenBeside(vUv + vec2(px.x, 0.0), fresh);
  vec4 d = wovenBeside(vUv - vec2(0.0, px.y), fresh), u = wovenBeside(vUv + vec2(0.0, px.y), fresh);
  float across = dot(abs(l.rgb - r.rgb), vec3(1.0)), up = dot(abs(d.rgb - u.rgb), vec3(1.0));
  vec3 beside = 0.5 * mix(l.rgb + r.rgb, d.rgb + u.rgb, across / max(across + up, 1e-5));
  return vec4(mix(own.rgb, beside, 0.5 * moved), own.a);
}`;

const GRADING_SHADER = {
  name: "BabelGradingShader",
  uniforms: {
    tDiffuse: { value: null },
    uCelMix: { value: 0.24 },
    uInkMix: { value: 0.14 },
    uContrast: { value: 1.1 },
    uHighlightWarmMix: { value: 0.2 },
    uShadowCoolMix: { value: 0.34 },
    uTexelSize: { value: new Vector2(1, 1) },
    uLayerRelief: { value: 0 },
    // The film look (FILM_LOOK): the bloom's composite and its halation tint (0: none,
    // and then never read),
    // the print toe (lift, toe) and its tint, and the ink's brush weight (vary, scale).
    tHalation: { value: null },
    uHalation: { value: new Vector3() },
    uPrint: { value: new Vector2(0, 0.12) },
    uPrintTint: { value: new Vector3(1, 1, 1) },
    uInkVary: { value: new Vector2(0, 9) },
    // Clean edges: the multisampled scene, whose alpha still holds the sky's mark, and 1 where it is drawn.
    tCover: { value: null },
    uEdges: { value: 0 },
    // The woven frame's second target, and how the two make a frame (FrameWeave).
    tWeave: { value: null },
    uWeave: { value: new Vector3() },
  },
  vertexShader: PASS_VERTEX_SHADER,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tHalation;
uniform vec3 uHalation;
uniform vec2 uPrint;
uniform vec3 uPrintTint;
uniform vec2 uInkVary;
uniform float uCelMix;
uniform float uInkMix;
uniform float uContrast;
uniform float uHighlightWarmMix;
uniform float uShadowCoolMix;
uniform vec2 uTexelSize;
uniform float uLayerRelief;
varying vec2 vUv;
${FILM_TONE_GLSL}

float inkHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float inkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(inkHash(i), inkHash(i + vec2(1.0, 0.0)), f.x), mix(inkHash(i + vec2(0.0, 1.0)), inkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec3 saturateColor(vec3 color, float amount) {
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  return mix(vec3(luma), color, amount);
}
#ifdef WOVEN
${WEAVE_GLSL}
#endif
#ifdef CLEAN_EDGES
${CLEAN_EDGES_GLSL}
// The same grade for the farther surface: before the ink and the halation, and after.
vec3 develop(vec4 texel, out float light) {
${GRADE_TONE_GLSL}
  light = scene;
  return color;
}
vec3 finish(vec3 color, float scene) {
${GRADE_PRINT_GLSL}
  return color;
}
#endif

void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
#ifdef WOVEN
  texel = wovenAt(texel);
#endif
#ifdef CLEAN_EDGES
  vec4 back;
  float share = splitEdge(texel, back), sceneBehind = 0.0;
  vec3 behind = vec3(0.0);
  if (share > 0.0) behind = develop(back, sceneBehind);
#endif
${GRADE_TONE_GLSL}

  if (uInkMix > 0.0) {
  vec3 Y = vec3(0.299, 0.587, 0.114);
  vec4 e1 = texture2D(tDiffuse, vUv + vec2(uTexelSize.x, 0.0)), e2 = texture2D(tDiffuse, vUv - vec2(uTexelSize.x, 0.0));
  vec4 e3 = texture2D(tDiffuse, vUv + vec2(0.0, uTexelSize.y)), e4 = texture2D(tDiffuse, vUv - vec2(0.0, uTexelSize.y));
  float horizontalEdge = abs(dot(e1.rgb, Y) - dot(e2.rgb, Y));
  float verticalEdge = abs(dot(e3.rgb, Y) - dot(e4.rgb, Y));
  float inkContour = smoothstep(0.2, 0.48, max(horizontalEdge, verticalEdge));
  float nearest = max(max(e1.a, e2.a), max(e3.a, e4.a));
  float skyInk = mix(1.0, (1.0 - smoothstep(0.0, 0.006, texel.a)) * (1.0 - step(0.006, nearest)), uLayerRelief);
  float inkWeight = 1.0 + uInkVary.x * (2.0 * inkNoise(vUv * vec2(uTexelSize.y / uTexelSize.x, 1.0) * uInkVary.y) - 1.0);
  color = mix(color, vec3(0.035, 0.055, 0.095), clamp(inkContour * uInkMix * skyInk * inkWeight, 0.0, 1.0));
#ifdef CLEAN_EDGES
  behind = mix(behind, vec3(0.035, 0.055, 0.095), clamp(inkContour * uInkMix * skyInk * inkWeight, 0.0, 1.0));
#endif
  }
  if (uHalation != vec3(0.0)) {
  vec3 halo = texture2D(tHalation, vUv).rgb;
  float warm = smoothstep(${FILM_LOOK.halation.warm[0].toFixed(3)}, ${FILM_LOOK.halation.warm[1].toFixed(3)}, (halo.r - halo.b) / max(halo.r, 1e-4));
  halo /= 1.0 + max(halo.r, max(halo.g, halo.b));
  color = 1.0 - (1.0 - color) * (1.0 - clamp(halo * uHalation * warm, 0.0, 1.0));
#ifdef CLEAN_EDGES
  behind = 1.0 - (1.0 - behind) * (1.0 - clamp(halo * uHalation * warm, 0.0, 1.0));
#endif
  }
${GRADE_PRINT_GLSL}

#ifdef CLEAN_EDGES
  if (share > 0.0) {
    color = mix(clamp(color, 0.0, 1.0), clamp(finish(behind, sceneBehind), 0.0, 1.0), share);
    // The lens and the cut take the pixel for one layer: the subject, or whichever holds more of it.
    if (share >= 0.5 && texel.a <= 0.8) texel.a = back.a;
  }
#endif
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), texel.a);
}
`,
};

// The tour's depth-staggered dissolve. In film every surface writes its depth
// layer (depth-layers.js) into the scene target's alpha, which bloom, grading
// and the kept frame preserve. Each pixel waits for the later of its outgoing
// and incoming layers, start = 3 * step * code, then dissolves over `window`
// of the progress: sky, mountains, ground, subject, each a little after the one
// behind it, so mid-way both pictures read whole. 3 * step + window = 1, so
// the subject settles as the transition ends. A layer's code is the maximum over
// a 5-tap cross, so anti-aliased edges travel with the nearer layer. Every
// weight stays in 0..1, a mix of two frames, so no frame can go black.
export const LAYER_STAGGER = Object.freeze({ step: 0.08, window: 0.76 });

// The dissolve as a wash of paint: within its layer's window each pixel takes its turn
// from a soft field of long patches laid along a brush's direction (`angle` degrees;
// `stretch`: the patches' frequency [along, across] the screen's height, a finer
// `detail` share at `fine` times it), with a slight `sweep` across the frame, so the
// incoming shot bleeds in through brush-like strokes rather than evenly; a pixel
// turns over `edge` of the window, softly; the strokes ease in over `star` [none, full] radii
// of the incoming star, whose glow turns as one. Every turn ends by the window's end, so the
// sky still settles within its layer's window. Only bare sky in both frames takes
// these strokes; mountains, ground and subjects dissolve evenly. `on`: 0 dissolves
// every layer evenly.
export const DISSOLVE_BRUSH = Object.freeze({
  on: 1,
  angle: -12,
  stretch: Object.freeze([2.5, 12]),
  detail: 0.35,
  fine: 2.6,
  sweep: 0.25,
  edge: 0.75,
  star: Object.freeze([3, 9]),
});

// The dissolve's mask, softened (the review of 2026-10-14: each cut first showed the
// incoming subject as a hard-edged cut-out of the outgoing frame): each frame's layer
// code is averaged over a disc `radius` of the frame's height across (`taps` taps about
// the cross's maximum at its centre), so a silhouette turns over that width rather than
// at one pixel. The incoming subject washes in on one long weight, from the sky's start to
// the end (`wash` [from, full], its share of the disc's taps): twigs and the gaps between
// them, a lattice's braces and the sky among them come in together and softly, never as a
// stencil of the outgoing frame or shards of it (the re-checks of 2026-10-15). `foot` [full,
// gone] (the star's disc radii, from the lens's source): where its frame shows sky, the
// outgoing star (disc and glow) stays with its frame and fades whole over `leave` [from, to]
// of the progress, as the rest of that frame does (the owner's note of 2026-11-02: the sun
// left before the camera), into that frame's own sky about it (`ring` radii out, along its
// ray) while the incoming shot comes in under it; nothing of the incoming shot shows early through it. The incoming star
// turns as one when the outgoing frame's nearest layer over its disc turns, whole by `arrive` of
// that turn, so it lights the frame it enters and never hangs there as a flat grey disc. Only the disc does
// (`disc` [whole within, none by]): its glow comes with the sky about it, or it would
// stand on the old sky as a ring. `on`: 0 keeps the hard mask.
export const DISSOLVE_SOFT = Object.freeze({
  on: 1,
  radius: 0.03,
  taps: 12,
  wash: Object.freeze([0.15, 0.6]),
  foot: Object.freeze([2, 3]),
  ring: 3.3,
  arrive: 0.6,
  disc: Object.freeze([1.1, 2.2]),
  leave: Object.freeze([0.2, 0.9]),
});

// The shallow focus softens ground nearer the lens than its focus by at most
// this many radii of its blur, unless the shot's lens sets its own (`near`).
export const LENS_NEAR = 1.5;

// The text's knee (golden hour, 2026-10-27): behind the name and intro, out to `reach` of the
// screen's smaller side, the finished frame's light (linear luminance) passes `knee` softly
// toward `cap`, so no sunlit sky, cloud, ground or water behind them reads brighter than the
// light text keeps 5:1 over (#f7f1ea, 0.886: 0.137 as sRGB measures it; `cap` a little under, since a 2.2 power reads warm
// tones up to 0.002 dark). Darker frames pass unchanged,
// and the long reach eases it out as a gradual shade, with no edge to a patch. The star is the
// whitest thing in the frame: past `near` (the guard's own reach) the shade leaves it alone,
// coming back from `star` [none, whole] of its radii out. The film water keeps its own white water in
// shade behind the words (film-froth.js frothText()), so there the knee ends sooner still (`water`)
// and leaves the froth's own light and dark some room (`waterCap`).
// A shot over pale sand sets its own (directed-shots.js `shade`): `gain` first dims the frame behind the words
// evenly, light and shade alike, so the ground keeps its relief instead of flattening against `cap`; and one
// with dry sunlit stone, not froth, behind the words where the film's water stands, its own `waterCap` (ocean.js).
// `under` ends an upright phone's long shade that far below the words, for a subject that starts there; and `froth` has
// white water that runs under its Contact pass a soft knee of its own, [knee, cap, reach]: what is
// dark there stays as it is, and the page's own shade under its foot takes the rest.
export const TEXT_KNEE = Object.freeze({
  gain: 1,
  knee: 0.12,
  cap: 0.132,
  near: 0.14,
  water: 0.07,
  waterCap: 0.24,
  reach: 0.3,
  // Upright phones, whose words lie across the frame's top (index.js): farther, so the shade falls
  // down the page as slowly as the evening's sky does (`uTextLong`).
  long: 0.45,
  star: Object.freeze([2, 5]),
  froth: Object.freeze([0.12, 0.28, 0.2]),
  // On those phones a shot may also dim the frame evenly behind Contact, easing out over this reach
  // (its `shade.about`: the light it keeps).
  about: 0.16,
});
const textShade = (shade, into = new Vector4()) => {
  const { gain, knee, cap, waterCap } = { ...TEXT_KNEE, ...(shade ?? {}) };
  return into.set(gain, knee, cap, waterCap);
};
// The lens (the owner's pick of the Eye breakdown, 2026-10-09), all of it in the
// final pass, in film only; each part switches off with its `on`.
export const LENS_FX = Object.freeze({
  // Chromatic aberration: red read outward and blue inward, growing with the
  // square of the distance from the frame's centre to `edge` CSS px apart at a
  // 1600x900 frame's corners (scaled with the frame's diagonal), and `star` px
  // apart across the star's edge: a film lens (the owner's ask of
  // 2026-10-13, "more lens artifacts"), stronger about the sun.
  aberration: Object.freeze({ on: 1, edge: 1.2, star: 1 }),
  // The sun through the lens (the owner's pick of 2026-10-25, "As a camera sees it", "just a tight
  // ball of brightness", no rays), only while a shot's own sun is in frame: the aureole's far part,
  // past where the sun draws it (solar-body.js SOLAR_LOOK, from its `near` on). Its light adds as
  // light does to film, never past white.
  flare: Object.freeze({ on: 1 }),
  // None of it reaches the text: it eases out over `text[0]` of the screen's
  // smaller side about the name and intro, and `text[1]` about Contact.
  text: Object.freeze([0.1, 0.05]),
  // Nor do the fringes reach The watch's upper-left sky on
  // desktop landscape frames: the frame's share [x0, y0, x1, y1] from its top-left corner, kept
  // whole, with the lens easing in over `keepSoft` frame heights beyond it. The flare's light
  // crosses them (the owner's call of 2026-10-25, "Ghosts on desktops too"). Looking up toward
  // the star from the east, The watch sees them across the lower middle of the frame, behind
  // the name (0.09-0.76 of the width, from 0.37 of the height down, at 1440x800
  // to 2560x1080); the star stands to their right.
  keep: Object.freeze({ "The watch": Object.freeze([0.08, 0.36, 0.78, 1]) }),
  keepSoft: 0.03,
  // A kept rect ends this many of the star's radii short of it (lensKeepRect()), so the star
  // beside it keeps its whole fringe.
  keepStar: 3,
});

// How far the final pass reads from a pixel's own place, at most (hiddenShare()): the fringe as a share of the frame's
// diagonal, and the last CSS px: the star's fringe, the edge taps and their filtering.
const LENS_REACH = Object.freeze({
  fringe: (0.5 * LENS_FX.aberration.edge) / 1835.76,
  taps: 4,
});

// The widescreen bars' colour, cleared under the picture; the final pass's own rows match it.
const BARS_COLOR = new Color(0.012, 0.014, 0.022);

const lensNumber = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(value));
// A page with a side under this many CSS pixels has its edges resolved in the lens (phoneEdge()).
const SMALL_PAGE = 510;
const lensVec3 = (values) => `vec3(${values.map(lensNumber).join(", ")})`;
const LENS_FLARE = LENS_FX.flare;
const LENS_GLSL = `
uniform vec4 uStar;
uniform vec4 uStarPrev;
uniform vec4 uKeep;
uniform vec4 uKeepPrev;
uniform vec2 uLens;
uniform vec4 slateText;
uniform float uTextNear;
uniform vec4 slateAbout;
uniform float slateAspect;

// The frame in frame heights: (its aspect, 1).
vec2 lensAspect() {
  return vec2(uCssTexel.y / uCssTexel.x, 1.0);
}
// 1 behind a text box (canvas UV, y up), easing to 0 over d of the smaller side.
float lensBehind(vec4 r, vec2 v, float d) {
  vec2 f = max(max(r.xy - v, v - r.zw), 0.0) * vec2(slateAspect, 1.0) / min(slateAspect, 1.0);
  return 1.0 - smoothstep(0.0, d, length(f));
}
// 1 inside the kept rect and out to grow frame heights, easing to 0 beyond.
float lensKeep(vec4 r, vec2 v, float grow) {
  float d = length(max(max(r.xy - v, v - r.zw), 0.0) * lensAspect());
  return 1.0 - smoothstep(grow, grow + ${lensNumber(LENS_FX.keepSoft)}, d);
}
// The aberration's shift at v in UV (red reads it outward, blue inward): half
// the fringe, from the frame's centre and across the star's edge.
vec2 lensFringe(vec2 v, vec4 star) {
  vec2 aspect = lensAspect(), c = (v - 0.5) * aspect;
  float corner = 0.25 * (aspect.x * aspect.x + 1.0);
  float frame = length(1.0 / uCssTexel) / 1835.76;
  vec2 px = c * (${lensNumber(LENS_FX.aberration.edge * 0.5)} * frame * length(c) / corner);
  if (star.w > 0.0) {
    vec2 d = (v - star.xy) * aspect / star.z;
    float r = length(d);
    px += d / max(r, 1e-4) * (${lensNumber(LENS_FX.aberration.star * 0.5)} * star.w * smoothstep(0.95, 1.25, r) * (1.0 - smoothstep(1.7, 2.6, r)));
  }
  return px * uCssTexel;
}
// The scene through the lens at uv (screen position v): the shot's focus, then the aberration's fringes, all eased off behind the text
// and the kept banks.
vec4 lensView(sampler2D map, vec2 uv, vec2 v, float blur, float nearCap, vec3 ground, vec4 star, vec4 keep, float guard) {
  // No early return: the focus's taps stay in uniform control flow.
  float open = (1.0 - guard) * (1.0 - lensKeep(keep, v, 0.0));
  vec4 texel = lensBlur(map, uv, blur, nearCap, ground);
  if (uLens.x > 0.0) {
    vec2 s = lensFringe(v, star) * (uLens.x * open);
    vec4 centre = blur > 0.0 ? lensSample(map, uv) : texel;
    // Blurred sky and ranges keep their focus: only sharp layers fringe there.
    float sharp = blur > 0.0 ? step(0.5, centre.a) : 1.0;
    texel.r += (lensSample(map, uv + s).r - centre.r) * sharp;
    texel.b += (lensSample(map, uv - s).b - centre.b) * sharp;
  }
  return texel;
}
${
  LENS_FLARE.on
    ? `${SOLAR_AUREOLE_GLSL}
// The star through the lens at v (LENS_FX.flare), easing in over the frame's edge with it: the
// aureole past the star's own.
vec3 lensFlare(vec2 v, vec4 star) {
  vec2 aspect = lensAspect();
  float inside = min(min(star.x, 1.0 - star.x) * aspect.x, min(star.y - uBars, 1.0 - uBars - star.y));
  float shown = star.w * smoothstep(-star.z, 2.0 * star.z, inside);
  if (shown <= 0.0) return vec3(0.0);
  float r = length((v - star.xy) * aspect) / star.z, h = max(r - 1.0, 0.0);
  vec3 c = solarAureole(h) * smoothstep(${lensNumber(SOLAR_LOOK.near[0])}, ${lensNumber(SOLAR_LOOK.near[1])}, r);
  return c * shown;
}
`
    : ""
}`;

// The grain lattice's turn (FILM_LOOK.grain.turn): its cosine and sine.
const GRAIN_TURN = [Math.cos, Math.sin].map((f) =>
  lensNumber(Number(f((FILM_LOOK.grain.turn * Math.PI) / 180).toFixed(5))),
);
const VIGNETTE_GRAIN_SHADER = {
  name: "BabelVignetteGrainShader",
  uniforms: {
    tDiffuse: { value: null },
    uVignetteEnabled: { value: 1 },
    uVignetteStrength: { value: 0.12 },
    uGrainEnabled: { value: 1 },
    uGrainStrength: { value: 0.018 },
    uTextProtection: { value: 0 },
    uTextProtectionFrom: { value: 0 },
    uTextBottom: { value: 0.25 },
    // 1: the text's knee eases out over TEXT_KNEE.long, 0: over its reach.
    uTextLong: { value: 0 },
    tPrev: { value: null },
    uProgress: { value: 1 },
    uLayered: { value: 0 },
    uStagger: { value: new Vector2(LAYER_STAGGER.step, LAYER_STAGGER.window) },
    uCodeTexel: { value: new Vector2(1, 1) },
    uCssTexel: { value: new Vector2(1, 1) },
    // The text's knee, live and kept (setTextShade()): gain, knee, cap, waterCap.
    uTextShade: { value: textShade() },
    uTextShadePrev: { value: textShade() },
    // How far under the words the long shade ends, kept and live, as a share of the smaller side; 0: at its own reach.
    uTextUnder: { value: new Vector2() },
    // Whether bright froth is held down behind an upright phone's Contact, kept and live (TEXT_KNEE.froth).
    uTextFroth: { value: new Vector2() },
    // Contact's gain, live and kept.
    uAboutShade: { value: new Vector2(1, 1) },
    uBlur: { value: 0 },
    uBlurPrev: { value: 0 },
    // How far the ground nearer the lens than the focus softens, at most, in
    // radii (the shot's lens.near, LENS_NEAR without one), live and kept.
    uBlurNear: { value: LENS_NEAR },
    uBlurNearPrev: { value: LENS_NEAR },
    // The focus over the plain's depth, affine in UV (setLens()), live and kept.
    uGround: { value: new Vector3() },
    uGroundPrev: { value: new Vector3() },
    uBars: { value: 0 },
    uGrainTime: { value: 0 },
    // The gate weave (FILM_LOOK.weave): the frame's offset in UV.
    // The lens (LENS_FX): its sources on screen, as (x, y) in UV, a size in frame
    // heights (the star's radius) and whether it is on,
    // and the kept rect, for the live frame and the kept one.
    uStar: { value: new Vector4(0, 0, 0, 0) },
    uStarPrev: { value: new Vector4(0, 0, 0, 0) },
    uKeep: { value: new Vector4(2, 2, -1, -1) },
    uKeepPrev: { value: new Vector4(2, 2, -1, -1) },
    // Aberration and flare on (1) or off.
    uLens: { value: new Vector2(0, 0) },
    // The text boxes the lens keeps off (index.js lends the ground's).
    slateText: { value: { x: 2, y: 2, z: -1, w: -1 } },
    uTextNear: TEXT_NEAR,
    slateAbout: { value: { x: 2, y: 2, z: -1, w: -1 } },
    slateAspect: { value: 1 },
  },
  vertexShader: PASS_VERTEX_SHADER,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform int uVignetteEnabled;
uniform float uVignetteStrength;
uniform int uGrainEnabled;
uniform float uGrainStrength;
uniform float uTextProtection;
uniform float uTextProtectionFrom;
uniform float uTextBottom;
uniform float uTextLong;
uniform sampler2D tPrev;
uniform float uProgress;
uniform float uLayered;
uniform vec2 uStagger;
uniform vec2 uCodeTexel;
uniform vec2 uCssTexel;
uniform vec4 uTextShade;
uniform vec4 uTextShadePrev;
uniform vec2 uTextUnder;
uniform vec2 uTextFroth;
uniform vec2 uAboutShade;
uniform float uBlur;
uniform float uBlurPrev;
uniform float uBlurNear;
uniform float uBlurNearPrev;
uniform vec3 uGround;
uniform vec3 uGroundPrev;
uniform float uBars;
uniform float uGrainTime;
varying vec2 vUv;

// The lens's shallow focus: the sky and the ranges (film depth layers below
// the ground's) soften over a disc of radius CSS px; the ground as a thin lens
// sees it, by how far it lies from the focus along this pixel's ray (ground:
// the focus's distance over the plain's depth there, affine in uv), at most
// nearCap radii nearer the lens (the shot's lens.near); the subject never. Only taps from the same layer
// or a farther one count, so the subject never bleeds into the sky.
// Composer and kept-frame textures have no mipmaps. Explicit level zero keeps
// their filtering unchanged and permits the per-pixel sharp-subject shortcut
// without implicit derivatives inside divergent control flow (ANGLE/D3D11).
// Every read in this pass goes through it: with an implicit derivative inside,
// D3D flattens the cut's branch and every frame paid for its taps (1.7 of the
// pass's 2.6 ms on an integrated GPU at phone size).
vec4 lensSample(sampler2D map, vec2 uv) {
#ifdef LENS_LOD0
  return texture2DLodEXT(map, uv, 0.0);
#else
  return texture2D(map, uv);
#endif
}
// Resolve narrow silhouettes in the existing lens pass. Four fractional taps
// cover both sides of a missed twig. Preserve the centre layer for the cut.
// phoneRim: how much of an edge this pixel is, and the least and the greatest luma about it.
vec3 phoneRim = vec3(0.0);
vec4 phoneEdge(sampler2D map, vec2 uv, vec4 centre) {
#ifdef SMALL_PAGE
#ifdef LENS_LOD0
  // The phone is held upright (isUprightPhone(): 5 x height >= 7 x width; the texel is one over each).
  bool upright = 5.0*uCssTexel.x > 6.999*uCssTexel.y;
  if (max(uCssTexel.x, uCssTexel.y) > 1.0 / ${lensNumber(SMALL_PAGE)}) {
    vec2 d = uCssTexel * 0.43;
    vec4 a = lensSample(map, uv + d), b = lensSample(map, uv - d);
    vec4 c = lensSample(map, uv + vec2(d.x, -d.y)), e = lensSample(map, uv - vec2(d.x, -d.y));
    float span = max(max(a.a,b.a),max(c.a,e.a))-min(min(a.a,b.a),min(c.a,e.a));
    vec3 mean = (a.rgb+b.rgb+c.rgb+e.rgb)*0.25;
    float edge = max(span, abs(dot(centre.rgb-mean, vec3(.2126,.7152,.0722))));
    float soft = smoothstep(.04,.22,edge);
    // There the fine detail between those edges is drawn a little harder, less in the deepest shade
    // and the brightest light. It costs no further tap.
    if (upright)
      centre.rgb += (centre.rgb-mean)*((1.0-soft)*min(1.0, 6.0*max(0.0, min(centre.g, 1.0-centre.g))));
    if (!upright || soft < 0.1) centre.rgb = mix(centre.rgb, mean, 0.70*soft);
#if __VERSION__ >= 300
    else {
      // Along the edge, not only across it: a phone's few pixels climb a slant in long stairs and break a
      // twig into dots, which four more taps, up to three pixels either way, turn into a ramp and a line.
      const vec3 Y = vec3(.2126,.7152,.0722);
      vec4 l = vec4(dot(a.rgb,Y), dot(b.rgb,Y), dot(c.rgb,Y), dot(e.rgb,Y));
      vec2 way = vec2(l.y+l.z-l.x-l.w, l.x+l.z-l.y-l.w);
      way = clamp(way/(min(abs(way.x),abs(way.y)) + 0.02), -6.0, 6.0)/vec2(textureSize(map,0));
      float low = min(min(l.x,l.y),min(l.z,l.w)), high = max(max(l.x,l.y),max(l.z,l.w));
      vec3 near = 0.5*(lensSample(map, uv - way/6.0).rgb + lensSample(map, uv + way/6.0).rgb);
      vec3 along = 0.5*near + 0.25*(lensSample(map, uv - way*0.5).rgb + lensSample(map, uv + way*0.5).rgb);
      float shown = dot(along, Y);
      if (shown < low || shown > high) along = near;
      centre.rgb = mix(centre.rgb, mix(mean, along, 0.6), 0.85*soft);
      phoneRim = vec3(soft, low, high);
    }
#else
    else centre.rgb = mix(centre.rgb, mean, 0.70*soft);
#endif
  }
#endif
#endif
  return centre;
}
vec4 lensBlur(sampler2D map, vec2 uv, float radius, float nearCap, vec3 ground) {
  vec4 centre = phoneEdge(map, uv, lensSample(map, uv));
  if (radius <= 0.0) return centre;
  if (centre.a > 0.5) {
    float depth = max(dot(ground, vec3(uv, 1.0)), 0.0);
    radius *= (depth > 1.0 ? min(depth - 1.0, nearCap) : 1.0 - depth) * step(centre.a, 0.8);
    // The subject (and ground at the focus) is sharp: every tap would read the centre.
#ifdef LENS_LOD0
    if (radius <= 0.0) return centre;
#endif
  }
  vec3 sum = centre.rgb;
  float weight = 1.0;
  for (int i = 1; i < 13; i++) {
    float r = sqrt(float(i) / 12.0) * radius, a = float(i) * 2.39996;
    vec4 tap = lensSample(map, uv + vec2(cos(a), sin(a)) * r * uCssTexel);
    float w = step(tap.a, centre.a + 0.1);
    sum += tap.rgb * w;
    weight += w;
  }
  // The subject stays sharp, its anti-aliased edges too: the nearest layer
  // over a 1px cross decides.
  float near = max(max(centre.a, lensSample(map, uv + vec2(uCssTexel.x, 0.0)).a), max(lensSample(map, uv - vec2(uCssTexel.x, 0.0)).a, max(lensSample(map, uv + vec2(0.0, uCssTexel.y)).a, lensSample(map, uv - vec2(0.0, uCssTexel.y)).a)));
  return vec4(mix(sum / weight, centre.rgb, step(0.8, near)), centre.a);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
// The film grain's hash, without a sine: a card's sine is too coarse this far from zero and
// weaves a faint pattern through soft grain.
float grainHash(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

${
  DISSOLVE_BRUSH.on
    ? `float brushNoise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float brushTurn(vec2 uv) {
  float aspect = uCodeTexel.y / uCodeTexel.x, c = cos(${lensNumber((DISSOLVE_BRUSH.angle * Math.PI) / 180)}), s = sin(${lensNumber((DISSOLVE_BRUSH.angle * Math.PI) / 180)});
  vec2 p = vec2(uv.x * aspect, uv.y), q = vec2(c * p.x + s * p.y, c * p.y - s * p.x);
  vec2 k = vec2(${lensNumber(DISSOLVE_BRUSH.stretch[0])}, ${lensNumber(DISSOLVE_BRUSH.stretch[1])});
  float wash = mix(brushNoise(q * k), brushNoise(q * k * ${lensNumber(DISSOLVE_BRUSH.fine)} + 17.0), ${lensNumber(DISSOLVE_BRUSH.detail)});
  return clamp((1.0 - ${lensNumber(DISSOLVE_BRUSH.sweep)}) * smoothstep(0.2, 0.8, wash) + ${lensNumber(DISSOLVE_BRUSH.sweep)} * clamp(p.x / aspect, 0.0, 1.0), 0.0, 1.0);
}
`
    : ""
}
float layerCode(sampler2D map, vec2 uv) {
  vec2 x = vec2(uCodeTexel.x, 0.0), y = vec2(0.0, uCodeTexel.y);
  return max(max(lensSample(map, uv).a, max(lensSample(map, uv - x).a, lensSample(map, uv + x).a)),
    max(lensSample(map, uv - y).a, lensSample(map, uv + y).a));
}
${
  DISSOLVE_SOFT.on
    ? `float softCode(sampler2D map, vec2 uv, float own, out float subject) {
  float aspect = uCodeTexel.y / uCodeTexel.x, sum = own;
  subject = step(0.9, own);
  for (int i = 1; i <= ${DISSOLVE_SOFT.taps}; i++) {
    float r = sqrt(float(i) / ${lensNumber(DISSOLVE_SOFT.taps)}) * ${lensNumber(DISSOLVE_SOFT.radius)}, a = float(i) * 2.39996;
    float code = lensSample(map, uv + vec2(cos(a) / aspect, sin(a)) * r).a;
    sum += code;
    subject += step(0.9, code);
  }
  subject /= ${lensNumber(DISSOLVE_SOFT.taps + 1)};
  return sum / ${lensNumber(DISSOLVE_SOFT.taps + 1)};
}
`
    : ""
}${LENS_GLSL}${
    DISSOLVE_SOFT.foot
      ? `
// A star's one turn: the other frame's nearest layer over the disc (its centre c and four
// points a radius r out, in that frame's UV) decides when it turns, over the layer's window.
float starTurn(sampler2D other, vec2 c, float r, vec2 aspect) {
  vec2 dx = vec2(r / aspect.x, 0.0), dy = vec2(0.0, r);
  float code = max(lensSample(other, c).a, max(max(lensSample(other, c + dx).a, lensSample(other, c - dx).a), max(lensSample(other, c + dy).a, lensSample(other, c - dy).a)));
  float start = 3.0 * uStagger.x * clamp(code, 0.0, 1.0);
  return smoothstep(start, start + uStagger.y, uProgress);
}
// The outgoing frame's own sky about its star (centre c, radius r, in its UV), for the
// place at uv: eight taps on a ring (DISSOLVE_SOFT.ring radii out), each weighted by how near it lies
// to the place's own ray from the centre (evenly at the centre), and only those that read
// sky (no star, subject or edge of the frame); none, and the place keeps its own colour.
vec3 starSky(vec2 uv, vec2 c, float r, vec2 aspect, vec3 own) {
  vec2 d = (uv - c) * aspect;
  float l = length(d), even = 1.0 - smoothstep(0.0, 1.5 * r, l);
  vec2 ray = l > 1e-5 ? d / l : vec2(1.0, 0.0);
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 dir = vec2(cos(a), sin(a)), p = c + dir * r * ${lensNumber(DISSOLVE_SOFT.ring)} / aspect;
    vec4 tap = lensSample(tPrev, p);
    float along = dot(dir, ray), near = mix(exp(4.0 * (along - 1.0)), 1.0, even);
    float k = near * (1.0 - smoothstep(0.02, 0.05, tap.a)) * step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
    sum += tap.rgb * k;
    weight += k;
  }
  return weight > 1e-4 ? sum / weight : own;
}
`
      : ""
  }
void main() {
  float guard = uLayered > 0.5 ? max(lensBehind(slateText, vUv, ${lensNumber(LENS_FX.text[0])}), lensBehind(slateAbout, vUv, ${lensNumber(LENS_FX.text[1])})) : 0.0;
  vec4 texel = uLayered > 0.5 ? lensView(tDiffuse, vUv, vUv, uBlur, uBlurNear, uGround, uStar, uKeep, guard) : lensSample(tDiffuse, vUv);
  float protection = uTextProtection, w = 1.0, turnPrev = 1.0, turnNow = 1.0;
  if (uProgress < 1.0) {
    float start = 0.0, span = 1.0, subPrev = 0.0, subNow = 0.0;
    if (uLayered > 0.5) {
      // The outgoing frame never holds a place past its own layer: the sky beside a subject
      // turns as sky (no rim of old cloud along it), and the subject leaves from its edges in.
      float nearPrev = layerCode(tPrev, vUv), nearNow = layerCode(tDiffuse, vUv);
      float codePrev = ${DISSOLVE_SOFT.on ? "min(softCode(tPrev, vUv, nearPrev, subPrev), nearPrev)" : "nearPrev"}, codeNow = ${DISSOLVE_SOFT.on ? "softCode(tDiffuse, vUv, nearNow, subNow)" : "nearNow"};
      start = 3.0 * uStagger.x * clamp(max(codePrev, codeNow), 0.0, 1.0);
      span = uStagger.y;${
        DISSOLVE_BRUSH.on
          ? /* glsl */ `
      // The sky's wash; a nearer layer in either frame keeps an even dissolve.
      float brush = 1.0 - smoothstep(0.0, 0.006, max(nearPrev, nearNow));
      // About the incoming star the sky turns evenly with it, so its glow never stands as a disc
      // on strokes that turn before or after it.
      if (uStar.w > 0.0) brush *= smoothstep(${lensNumber(DISSOLVE_BRUSH.star[0])}, ${lensNumber(DISSOLVE_BRUSH.star[1])}, length((vUv - uStar.xy) * lensAspect()) / uStar.z);
      start += span * (1.0 - ${lensNumber(DISSOLVE_BRUSH.edge)}) * brushTurn(vUv) * brush;
      span *= mix(1.0, ${lensNumber(DISSOLVE_BRUSH.edge)}, brush);`
          : ""
      }
    }
    w = smoothstep(start, start + span, uProgress);
    vec4 prevTexel = uLayered > 0.5 ? lensView(tPrev, vUv, vUv, uBlurPrev, uBlurNearPrev, uGroundPrev, uStarPrev, uKeepPrev, guard) : lensSample(tPrev, vUv);${
      DISSOLVE_SOFT.on
        ? /* glsl */ `
    // The incoming subject washes in on one long weight, its gaps with it (DISSOLVE_SOFT.wash).
    if (uLayered > 0.5) w = mix(w, smoothstep(0.0, 1.0, uProgress), smoothstep(${lensNumber(DISSOLVE_SOFT.wash[0])}, ${lensNumber(DISSOLVE_SOFT.wash[1])}, subNow));`
        : ""
    }${
      DISSOLVE_SOFT.foot
        ? `
    if (uLayered > 0.5) {
      // Each frame's star (DISSOLVE_SOFT.foot), where that frame shows sky, fades whole. The
      // outgoing one fades with its frame (DISSOLVE_SOFT.leave) into its own frame's sky about it
      // (starSky) as the incoming shot comes in under it; the incoming one comes when the outgoing frame's nearest layer over
      // its disc turns (starTurn), so it never shows through that layer early.
      vec2 aspect = lensAspect();
      if (uStarPrev.w > 0.0) {
        float away = length((vUv - uStarPrev.xy) * aspect) / uStarPrev.z;
        float foot = (1.0 - smoothstep(${lensNumber(DISSOLVE_SOFT.foot[0])}, ${lensNumber(DISSOLVE_SOFT.foot[1])}, away)) * (1.0 - smoothstep(0.25, 0.3, lensSample(tPrev, vUv).a));
        turnPrev = smoothstep(${lensNumber(DISSOLVE_SOFT.leave[0])}, ${lensNumber(DISSOLVE_SOFT.leave[1])}, uProgress);
        if (foot > 0.0) {
          prevTexel.rgb = mix(prevTexel.rgb, starSky(vUv, uStarPrev.xy, uStarPrev.z, aspect, prevTexel.rgb), foot * turnPrev);
          w = mix(w, min(w, turnPrev), foot);
        }
      }
      if (uStar.w > 0.0) {
        float away = length((vUv - uStar.xy) * aspect) / uStar.z;
        float foot = (1.0 - smoothstep(${lensNumber(DISSOLVE_SOFT.disc[0])}, ${lensNumber(DISSOLVE_SOFT.disc[1])}, away)) * (1.0 - smoothstep(0.25, 0.3, lensSample(tDiffuse, vUv).a));
        turnNow = smoothstep(0.0, ${lensNumber(DISSOLVE_SOFT.arrive)}, starTurn(tPrev, uStar.xy, uStar.z, aspect));
        w = mix(w, turnNow, foot);
      }
    }`
        : ""
    }
    texel = mix(prevTexel, texel, w);
    protection = mix(uTextProtectionFrom, uTextProtection, w);
  }
  vec3 color = texel.rgb;${
    LENS_FLARE.on
      ? `
  // The star through the lens, going with each frame's own star's turn (starTurn), off the text.
  if (uLayered > 0.5 && uLens.y > 0.0) {
    vec3 flare = lensFlare(vUv, uStar);
    if (uProgress < 1.0) flare = lensFlare(vUv, uStarPrev) * (1.0 - turnPrev) + flare * turnNow;
    color = 1.0 - (1.0 - color) * exp(-flare * (1.0 - guard));
  }`
      : ""
  }

  if (uVignetteEnabled == 1) {
    float dist = distance(vUv, vec2(0.5));
    float vignette = smoothstep(0.42, 1.0, dist);
    color *= 1.0 - uVignetteStrength * vignette;
  }

  if (uGrainEnabled == 1) {
    if (uLayered > 0.5) {
      // Film grain (FILM_LOOK.grain): soft specks on a turned lattice that lands somewhere new each
      // frame, so no row or column of cells shows; each channel a little apart (from the same
      // four hashes), strongest in the midtones. The lean path draws plain cells.
      #ifdef LEAN_GRAIN
      vec2 cells = floor(vUv / (uCssTexel * ${lensNumber(FILM_LOOK.grain.cell)})) + floor(fract(uGrainTime * vec2(0.618034, 0.414214)) * 97.0);
      vec3 grain = vec3(hash(cells) - 0.5) + ${lensNumber(FILM_LOOK.grain.chroma)} * (vec3(hash(cells + 17.0), hash(cells + 31.0), hash(cells + 47.0)) - 0.5);
      #else
      vec2 g = vUv / (uCssTexel * ${lensNumber(FILM_LOOK.grain.cell)});
      g = vec2(${GRAIN_TURN[0]} * g.x - ${GRAIN_TURN[1]} * g.y, ${GRAIN_TURN[1]} * g.x + ${GRAIN_TURN[0]} * g.y) + fract(uGrainTime * vec2(0.618034, 0.414214)) * 97.0;
      vec2 gi = floor(g), gf = g - gi;
      gf *= gf * (3.0 - 2.0 * gf);
      vec4 corners = vec4(grainHash(gi), grainHash(gi + vec2(1.0, 0.0)), grainHash(gi + vec2(0.0, 1.0)), grainHash(gi + 1.0)),
        near = vec4((1.0 - gf.x) * (1.0 - gf.y), gf.x * (1.0 - gf.y), (1.0 - gf.x) * gf.y, gf.x * gf.y);
      vec3 grain = ${lensNumber(FILM_LOOK.grain.gain)} * (vec3(dot(corners, near) - 0.5) + ${lensNumber(FILM_LOOK.grain.chroma)} * (vec3(dot(fract(corners * 17.0), near), dot(fract(corners * 31.0), near), dot(fract(corners * 47.0), near)) - 0.5));
      #endif
      float gl = clamp(dot(color, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
      color += grain * uGrainStrength * mix(${lensNumber(FILM_LOOK.grain.floor)}, 1.0, 4.0 * gl * (1.0 - gl));
    } else {
      float grain = hash(floor(vUv * vec2(1280.0, 720.0)) + floor(fract(uGrainTime * vec2(0.618034, 0.414214)) * 97.0)) - 0.5;
      color += grain * uGrainStrength;
    }
  }

  if (uLayered > 0.5) {
    // The text's knee (TEXT_KNEE), on the frame as shown.
    float behind = uTextLong > 0.5 ? lensBehind(slateText, vUv, ${lensNumber(TEXT_KNEE.long)}) : lensBehind(slateText, vUv, ${lensNumber(TEXT_KNEE.reach)});
    if (behind > 0.0) {
      // The long shade keeps off each frame's star, going with that star's own turn.
      float off = uStar.w > 0.0 ? smoothstep(${lensNumber(TEXT_KNEE.star[0])}, ${lensNumber(TEXT_KNEE.star[1])}, length((vUv - uStar.xy) * lensAspect()) / uStar.z) : 1.0;
      if (uProgress < 1.0) {
        float offPrev = uStarPrev.w > 0.0 ? smoothstep(${lensNumber(TEXT_KNEE.star[0])}, ${lensNumber(TEXT_KNEE.star[1])}, length((vUv - uStarPrev.xy) * lensAspect()) / uStarPrev.z) : 1.0;
        off = mix(1.0, off, turnNow) * mix(offPrev, 1.0, turnPrev);
      }
      behind = max(behind * off * (1.0 - uTextNear), lensBehind(slateText, vUv, mix(${lensNumber(TEXT_KNEE.near)}, ${lensNumber(TEXT_KNEE.water)}, uTextNear)));
      // A shot whose subject starts right under an upright phone's words ends the shade there.
      if (uTextLong > 0.5 && uTextUnder.x + uTextUnder.y > 0.0) {
        vec2 clear = step(1e-4, uTextUnder) * smoothstep(vec2(0.0), max(uTextUnder, 1e-4), vec2(slateText.y - vUv.y) / min(slateAspect, 1.0));
        behind *= 1.0 - mix(clear.x, clear.y, uProgress);
      }
      float L = dot(pow(max(color, 0.0), vec3(2.2)), vec3(.2126, .7152, .0722));
      vec4 shade = mix(uTextShadePrev, uTextShade, uProgress);
      float k = shade.y, span = mix(shade.z, shade.w, uTextNear) - k, G = L * shade.x;
      float T = G < k ? G : k + span * (1.0 - exp(-(G - k) / span));
      // The knee brings a half-covered pixel and a whole one to the same light, which cuts the ramp of a
      // bright edge back into stairs: there the ramp runs between what the knee makes of its two sides.
      if (phoneRim.x > 0.0 && uProgress >= 1.0 && phoneRim.z > phoneRim.y) {
        vec2 E = pow(phoneRim.yz, vec2(2.2))*shade.x;
        E = mix(E, k + span * (1.0 - exp(-(max(E, k) - k) / span)), step(k, E));
        float t = clamp((dot(color, vec3(.2126,.7152,.0722)) - phoneRim.y)/(phoneRim.z - phoneRim.y), 0.0, 1.0);
        T = mix(T, min(T, pow(mix(pow(E.x, 1.0/2.2), pow(E.y, 1.0/2.2), t), 2.2)), phoneRim.x);
      }
      color *= mix(1.0, pow(T / max(L, 1e-5), 1.0 / 2.2), behind);
    }
    if (uTextLong > 0.5 && uTextFroth.x + uTextFroth.y > 0.0) {
      float L = dot(pow(max(color, 0.0), vec3(2.2)), vec3(.2126, .7152, .0722)), over = max(L - ${lensNumber(TEXT_KNEE.froth[0])}, 0.0);
      if (over > 0.0) {
        const float span = ${lensNumber(TEXT_KNEE.froth[1] - TEXT_KNEE.froth[0])};
        float T = ${lensNumber(TEXT_KNEE.froth[0])} + span * (1.0 - exp(-over / span));
        color *= mix(1.0, pow(T / L, 1.0 / 2.2), lensBehind(slateAbout, vUv, ${lensNumber(TEXT_KNEE.froth[2])}) * mix(uTextFroth.x, uTextFroth.y, uProgress));
      }
    }
    // Contact's own (TEXT_KNEE.about), a plain gain: the water under it keeps its light and dark.
    float about = mix(uAboutShade.y, uAboutShade.x, uProgress);
    if (about < 1.0 && uTextLong > 0.5) color *= mix(1.0, pow(about, 1.0 / 2.2), lensBehind(slateAbout, vUv, ${lensNumber(TEXT_KNEE.about)}));
  }
  float textShade = smoothstep(1.0 - uTextBottom - .12, 1.0 - uTextBottom + .10, vUv.y);
  color *= 1.0 - .28 * protection * textShade;
  // Widescreen bars: uBars of the height at the top and the bottom.
  color = mix(color, vec3(.012, .014, .022), step(min(vUv.y, 1.0 - vUv.y), uBars));
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), uLayered > 0.5 ? 1.0 : texel.a);
}
`,
};

// A source as the lens sees it, into out: its centre in the frame's UV (y up),
// radius world units as frame heights, and 1 while it lies in front of the lens.
const lensPoint = new Vector3();
export function lensSource(camera, position, radius = 1, out = [0, 0, 0, 0]) {
  lensPoint.copy(position).applyMatrix4(camera.matrixWorldInverse);
  const depth = -lensPoint.z;
  if (!(depth > 0)) {
    out[0] = out[1] = out[2] = out[3] = 0;
    return out;
  }
  lensPoint.applyMatrix4(camera.projectionMatrix);
  out[0] = (lensPoint.x + 1) / 2;
  out[1] = (lensPoint.y + 1) / 2;
  out[2] = (radius * camera.projectionMatrix.elements[5]) / depth / 2;
  out[3] = 1;
  return out;
}

// The rect the lens keeps whole this frame (frame shares from the top-left corner), or null:
// a shot's LENS_FX.keep, its right edge ended short of the star (a lensSource()) by
// LENS_FX.keepStar of its radii when the star stands to the rect's right.
export function lensKeepRect(keep, star, aspect, out = [0, 0, 0, 0]) {
  if (!keep) return null;
  out[0] = keep[0];
  out[1] = keep[1];
  out[2] = keep[2];
  out[3] = keep[3];
  if (star?.[3] > 0 && star[0] > keep[0])
    out[2] = Math.max(keep[0], Math.min(keep[2], star[0] - (LENS_FX.keepStar * star[2]) / aspect));
  return out;
}

function getSize(renderer) {
  if (renderer && typeof renderer.getSize === "function") {
    return renderer.getSize(new Vector2());
  }
  return new Vector2(1, 1);
}

// The rows of a frame `height` device pixels tall left between bars of `share` of it at each
// edge, as a scissor's [first, count]; never fewer than the shares leave.
export function keepRows(height, share) {
  const first = Math.max(0, Math.floor(share * height));
  return [first, Math.max(0, Math.ceil(height) - 2 * first)];
}

// The scene's copy: the picture as it was resolved, with the sky's mark (depth-layers.js) taken off its codes.
const SCENE_COPY_SHADER = `uniform sampler2D tDiffuse;
varying vec2 vUv;
${SKY_SHARE_GLSL}
void main() {
  gl_FragColor = texture2D(tDiffuse, vUv);
  gl_FragColor.a -= ${lensNumber(SKY_MARK)} * skyShare(gl_FragColor.a);
}`;

// The woven frame, where the scene has one sample a pixel (phones, tablets and the balanced laptops). The tour's
// views stand on a tripod, so from one frame to the next only the water, the clouds and what falls
// change, a fraction of a pixel in a sixtieth of a second. So each frame draws one half of the picture,
// in blocks of two pixels as a card shades them, turned about like the squares of a chessboard, and
// takes the other half as the frame before drew it: a picture that stands still is the same to the
// bit, and a view of water costs little over half. Shown as they come, two halves a frame apart
// would part along every moving glint; so the half just drawn is shown halfway to its own last
// drawing, two frames back, and both stand for the same moment (WEAVE_GLSL). The pattern
// lies in the targets' stencil, so no material knows of it. A frame is drawn whole after a cut, a new size, a
// flash, any move of the camera past `turn` (radians), `shift` (units) and `lens`, and after a pause
// (`gap` ms), so one drawn by itself is always whole. A shot may ask to be drawn whole always (`whole`:
// The falls, whose water moves many pixels from frame to frame: its two halves would lie apart as doubled strands).
export const WEAVE = Object.freeze({
  on: 1,
  turn: 1e-4,
  shift: 3e-3,
  lens: 1e-4,
  gap: 60,
  flash: 0.01,
});
const weaveMaterial = (name, fragmentShader, options) =>
  new ShaderMaterial({
    name,
    uniforms: { uClear: { value: new Vector4() } },
    vertexShader: CopyShader.vertexShader,
    fragmentShader,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    ...options,
  });
class FrameWeave {
  constructor(uniforms) {
    // tDiffuse: the first target; uWeave: [woven, the half just drawn, the target of the other half].
    this.uniforms = uniforms;
    this.targets = [];
    this.laid = [false, false];
    this.newest = [0, 0];
    this.half = 0;
    // Set for a view that every frame draws whole (setWhole()).
    this.whole = false;
    this.last = null;
    this.at = -Infinity;
    this.flash = 0;
    this.colour = new Color();
    this.pattern = weaveMaterial(
      "BabelWeave",
      `void main(){${WEAVE_HALF}if(half_<.5)discard;gl_FragColor=vec4(0.);}`,
      {
        colorWrite: false,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: AlwaysStencilFunc,
        stencilZPass: ReplaceStencilOp,
      },
    );
    this.blank = weaveMaterial(
      "BabelWeaveBlank",
      "uniform vec4 uClear;void main(){gl_FragColor=uClear;}",
    );
    this.quad = new FullScreenQuad(this.pattern);
  }
  // The materials its first frames would else link in passing.
  get materials() {
    return [this.pattern, this.blank];
  }
  size(width, height) {
    if (this.targets.length) return this.targets.forEach((target) => target.setSize(width, height));
    this.targets = [0, 1].map((k) => {
      const target = new WebGLRenderTarget(width, height, {
        type: HalfFloatType,
        stencilBuffer: true,
      });
      // A new size and a lost context both let go of its storage, and the pattern with it.
      target.addEventListener("dispose", () => {
        this.laid[k] = false;
        this.last = null;
      });
      return target;
    });
    this.uniforms.tWeave.value = this.targets[1].texture;
  }
  // Whether this frame may stand on the last one.
  follows(camera, now, flash) {
    camera.updateMatrixWorld();
    const pose = [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements],
      was = this.last,
      follows =
        !this.whole &&
        was !== null &&
        now - this.at <= WEAVE.gap &&
        Math.abs(flash - this.flash) <= WEAVE.flash &&
        pose.every(
          (value, i) =>
            Math.abs(value - was[i]) <=
            (i >= 16 ? WEAVE.lens : i >= 12 && i < 15 ? WEAVE.shift : WEAVE.turn),
        );
    // Measured from the last whole frame, so a slow drift is drawn whole now and then, never smeared.
    if (!follows) this.last = pose;
    this.at = now;
    this.flash = flash;
    return follows;
  }
  clear(renderer, target, colour, pattern) {
    const { scissorTest } = target;
    target.scissorTest = false;
    renderer.setRenderTarget(target);
    renderer.clear(colour, true, pattern);
    target.scissorTest = scissorTest;
  }
  // Draws the frame with `draw(target)`.
  render(renderer, camera, flash, draw) {
    // Three clears a target before each quad of its own accord, the pattern with it.
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try {
      if (this.follows(camera, performance.now(), flash)) this.renderHalf(renderer, draw);
      else {
        this.clear(renderer, this.targets[0], true, false);
        this.newest = [0, 0];
        this.uniforms.uWeave.value.set(0, 0, 0);
        draw(this.targets[0]);
      }
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  renderHalf(renderer, draw) {
    const half = (this.half = 1 - this.half),
      to = 1 - this.newest[half],
      target = this.targets[to],
      { stencil } = renderer.state.buffers;
    this.clear(renderer, target, false, !this.laid[to]);
    if (!this.laid[to]) {
      this.quad.material = this.pattern;
      this.quad.render(renderer);
      this.laid[to] = true;
    }
    stencil.setTest(true);
    stencil.setFunc(EqualStencilFunc, half, 1);
    stencil.setOp(KeepStencilOp, KeepStencilOp, KeepStencilOp);
    stencil.setLocked(true);
    try {
      renderer.getClearColor(this.colour);
      this.blank.uniforms.uClear.value.set(
        this.colour.r,
        this.colour.g,
        this.colour.b,
        renderer.getClearAlpha(),
      );
      this.quad.material = this.blank;
      this.quad.render(renderer);
      draw(target);
    } finally {
      stencil.setLocked(false);
      stencil.setTest(false);
    }
    this.newest[half] = to;
    this.uniforms.uWeave.value.set(1, half, this.newest[1 - half]);
  }
  dispose() {
    for (const target of this.targets) target.dispose();
    this.targets = [];
    this.uniforms.tWeave.value = null;
    this.uniforms.uWeave.value.set(0, 0, 0);
    this.pattern.dispose();
    this.blank.dispose();
    this.quad.dispose();
  }
}

// The composer's scene pass. With samples it draws into its own multisampled
// target, which Three resolves once per frame, and copies the result into the
// read buffer. Bloom and grading then draw their full-screen quads into
// single-sample buffers and pay no resolve of their own. Without samples, or as
// the final pass, it is a plain RenderPass.
class SceneRenderPass extends RenderPass {
  constructor(scene, camera) {
    super(scene, camera);
    this.samples = 0;
    this.sampledTarget = null;
    this.width = 1;
    this.height = 1;
    // The woven frame (setWeave()), read by the grade in the read buffer's place.
    this.weave = null;
    this.copyQuad = new FullScreenQuad(
      new ShaderMaterial({
        name: "BabelSceneCopy",
        uniforms: { tDiffuse: { value: null } },
        vertexShader: CopyShader.vertexShader,
        fragmentShader: SCENE_COPY_SHADER,
        blending: NoBlending,
        depthTest: false,
        depthWrite: false,
      }),
    );
  }

  // Returns whether the count changed; a change replaces the target.
  setSamples(samples) {
    if (samples === this.samples) return false;
    this.samples = samples;
    this.sampledTarget?.dispose();
    this.sampledTarget =
      samples > 0
        ? new WebGLRenderTarget(this.width, this.height, { type: HalfFloatType, samples })
        : null;
    return true;
  }

  // Only for a scene without samples; returns whether it changed.
  setWeave(on, uniforms) {
    if (on === (this.weave !== null)) return false;
    this.weave?.dispose();
    this.weave = on ? new FrameWeave(uniforms) : null;
    this.weave?.size(this.width, this.height);
    return true;
  }

  // Device pixels, from the composer.
  setSize(width, height) {
    this.width = width;
    this.height = height;
    this.weave?.size(width, height);
    this.sampledTarget?.setSize(width, height);
  }

  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    const woven = this.renderToScreen ? null : this.weave;
    if (woven) {
      this.clear = false;
      return woven.render(renderer, this.camera, FLASH_UNIFORMS.babelFlashLight.value.w, (target) =>
        super.render(renderer, writeBuffer, target, deltaTime, maskActive),
      );
    }
    const target = this.renderToScreen ? null : this.sampledTarget;
    this.clear = !this.clearWhole(renderer, target ?? readBuffer, true);
    super.render(renderer, writeBuffer, target ?? readBuffer, deltaTime, maskActive);
    if (!target) return;
    this.clearWhole(renderer, readBuffer, false);
    this.copyQuad.material.uniforms.tDiffuse.value = target.texture;
    renderer.setRenderTarget(readBuffer);
    this.copyQuad.render(renderer);
  }

  // A target drawn between the bars alone (keepRows()) is still cleared whole, the fast clear,
  // so its hidden rows are empty sky and never a past frame. Returns whether it was.
  clearWhole(renderer, target, depth) {
    if (!target.scissorTest || this.renderToScreen) return false;
    target.scissorTest = false;
    renderer.setRenderTarget(target);
    renderer.clear(true, depth, depth);
    target.scissorTest = true;
    return true;
  }

  dispose() {
    this.sampledTarget?.dispose();
    this.sampledTarget = null;
    this.weave?.dispose();
    this.weave = null;
    this.copyQuad.material.dispose();
    this.copyQuad.dispose();
  }
}

// The scene light the tone curve shows at .9 (EOTF .787), over .9.
const BLOOM_LIT =
  ((FILM_TONE.mid * 0.787) / 0.213) ** (1 / FILM_TONE.contrast) / filmExposure() / 0.9;

// Only lights glow. The sky and its star give the bloom their light as shown. The
// mountains and the ground's layer (soil, sea, cliffs, falls) give it none, however hard the
// sun strikes them: what they send back is a surface's light, and film rolls it off. The
// subject's layer gives what passes the threshold, no pixel more than `subject` times it, so a
// hot texel never spreads as a blob.
export const BLOOM_LIGHTS = Object.freeze({ threshold: 0.9, subject: 3 });

function createBloomPass(renderer, size) {
  const bloomPass = new UnrealBloomPass(size, 0.18, 0.45, BLOOM_LIGHTS.threshold);
  // The lit layers' (codes from .2) scene light meets the threshold as the tone curve shows
  // it (BLOOM_LIT: the scene light shown at .9, over .9); the sky's as shown.
  bloomPass.materialHighPassFilter.fragmentShader =
    bloomPass.materialHighPassFilter.fragmentShader.replace(
      "float v = dot( texel.xyz, luma );",
      `float lit = smoothstep( 0.17, 0.25, texel.a );
			float v = dot( texel.xyz, luma ) / mix( 1.0, ${BLOOM_LIT.toFixed(3)}, lit );
			texel.rgb *= mix( 1.0, smoothstep( 0.85, 0.95, texel.a ) * min( 1.0, ${(BLOOM_LIGHTS.threshold * BLOOM_LIGHTS.subject).toFixed(3)} / max( v, 1e-4 ) ), lit );`,
    );
  // Bloom adds light, not depth: in film its composite keeps the layer codes.
  Object.assign(bloomPass.blendMaterial, {
    blendSrc: SrcAlphaFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });
  // The composer sizes passes in device pixels. Bloom keeps the CSS-pixel
  // resolution it is tuned for: its blur radius is counted in its own texels.
  const setBloomSize = bloomPass.setSize.bind(bloomPass);
  bloomPass.setSize = (width, height) => {
    const ratio = renderer.getPixelRatio?.() || 1;
    setBloomSize(width / ratio, height / ratio);
  };
  return bloomPass;
}

// options.bloom: whether any profile the pipeline takes can bloom (index.js: the
// startup tier's, which the governor never climbs above); options.lean: whether the device takes
// the lean path; options.samples: the startup tier's samples a pixel. The given profile's by default.
export function createPostprocessPipeline(renderer, scene, camera, qualityProfile, options = {}) {
  const composer = new EffectComposer(renderer);
  const renderPass = new SceneRenderPass(scene, camera);
  const size = getSize(renderer);
  // Built only where it can draw: a balanced startup creates none of its targets
  // and links none of its programs.
  const bloomPass =
    (options.bloom ?? qualityProfile?.postprocessBloom === true)
      ? createBloomPass(renderer, size)
      : null;
  const gradingPass = new ShaderPass(GRADING_SHADER);
  // ShaderPass clones its uniforms: the tone curve's is the shared one.
  gradingPass.uniforms.uTone = FILM_TONE_UNIFORM;
  // Only a startup tier that multisamples carries the clean edges' code (CLEAN_EDGES): a driver
  // may run both sides of its branches, so switched off by a uniform it still costs a frame.
  const cleanEdges =
    sampleCount({ postprocessSamples: options.samples ?? qualityProfile?.postprocessSamples }) > 0;
  if (cleanEdges) gradingPass.material.defines.CLEAN_EDGES = 1;
  // One that does not may weave its frames (WEAVE), and carries that code.
  const canWeave = WEAVE.on === 1 && !cleanEdges && renderer.capabilities?.isWebGL2 === true;
  if (canWeave) gradingPass.material.defines.WOVEN = 1;
  const vignetteGrainPass = new ShaderPass(VIGNETTE_GRAIN_SHADER);
  // (A pass copies its shader's uniforms: a shared one has to be handed over.)
  vignetteGrainPass.uniforms.uTextNear = TEXT_NEAR;
  // WebGL2 has explicit LOD; WebGL1 requests its optional equivalent. Without
  // that extension lensSample keeps the original full-loop sampling path.
  vignetteGrainPass.material.extensions.shaderTextureLOD = true;
  if (
    renderer.capabilities?.isWebGL2 === true ||
    renderer.extensions?.has?.("EXT_shader_texture_lod") === true
  )
    vignetteGrainPass.material.defines.LENS_LOD0 = 1;
  // The edges' code comes with the first page under SMALL_PAGE pixels either way: a driver takes some
  // tens of milliseconds more to link it, which a larger page's opening need not wait for. (The page's
  // own size comes with the first resize(), before anything links: until then the canvas has its default.)
  const smallPage = (width, height) => {
    const { material } = vignetteGrainPass;
    if (material.defines.SMALL_PAGE || !(Math.min(width, height) < SMALL_PAGE)) return;
    material.defines.SMALL_PAGE = 1;
    material.needsUpdate = true;
  };
  // The lean path keeps the plain grain: the soft specks cost its GPU a quarter of a millisecond more.
  if (options.lean ?? qualityProfile?.lean) vignetteGrainPass.material.defines.LEAN_GRAIN = 1;
  const matchMedia = options.matchMedia || globalThis.window?.matchMedia?.bind(globalThis.window);
  const onInvalidate = typeof options.onInvalidate === "function" ? options.onInvalidate : () => {};
  const transparencyQuery = matchMedia?.("(prefers-reduced-transparency: reduce)");

  composer.addPass(renderPass);
  if (bloomPass) {
    // Halation reads the bloom's composite, which it draws anyway on high (no pass of its own).
    gradingPass.uniforms.tHalation.value = bloomPass.renderTargetsHorizontal[0].texture;
    composer.addPass(bloomPass);
  }
  composer.addPass(gradingPass);
  composer.addPass(vignetteGrainPass);

  let reducedTransparency = Boolean(transparencyQuery?.matches);
  let film = false;
  // The gate weave in CSS px, [right, up] (setFilmTime, weaveOffset()).
  const weave = [0, 0];

  // Tour crossfade: IDLE → ARMED (a capture is due) → CAPTURED (grading drew
  // the outgoing frame into prevTarget) → BLENDING (the cut) → IDLE.
  const IDLE = 0,
    ARMED = 1,
    CAPTURED = 2,
    BLENDING = 3;
  const finalUniforms = vignetteGrainPass.uniforms;
  let phase = IDLE,
    capturing = false,
    disposed = false,
    compilePromise = null,
    compileGeneration = 0,
    prevTarget = null,
    protectionFrom = 0,
    protectionTarget = 0,
    cssWidth = 0,
    cssHeight = 0;

  // The widescreen bars hide a quarter to a third of a desktop frame, so no pass draws there: the
  // composer's targets take a scissor between the bars for the frame, wider by what the final
  // pass reads past a pixel's own place (the focus's disc, the fringes, a
  // dissolve's softened mask), and the final pass draws the picture alone over cleared bars. The
  // kept frame is drawn whole: a dissolve looks up the incoming star in it wherever that stands.
  // Bloom carries a light behind a bar into the picture, so where it draws, the rows reach past
  // the star's glow there, and the frame is whole under a flash of lightning.
  function hiddenShare() {
    const bars = finalUniforms.uBars.value;
    if (!(bars > 0) || !vignetteGrainPass.enabled || phase === ARMED || !(cssHeight > 0)) return 0;
    const { uBlur, uBlurNear, uLens, uStar } = finalUniforms,
      fringe = uLens.value.x * LENS_REACH.fringe * Math.hypot(cssWidth, cssHeight),
      disc = uBlur.value * Math.max(1, uBlurNear.value),
      mask = phase === BLENDING ? DISSOLVE_SOFT.radius : 0;
    let share = bars - mask - (disc + fringe + LENS_REACH.taps) / cssHeight;
    if (gradingPass.uniforms.uEdges.value) share -= CLEAN_EDGES.reach / renderPass.height;
    if (bloomPass?.enabled) {
      const star = uStar.value,
        glow = (star.z * SOLAR_LOOK.plane) / 2;
      if (FLASH_UNIFORMS.babelFlashLight.value.w > 0) return 0;
      if (star.w > 0 && star.y > -glow && star.y < 1 + glow)
        share = Math.min(share, star.y - glow, 1 - star.y - glow);
    }
    return Math.max(0, share);
  }
  const renderScene = renderPass.render.bind(renderPass);
  renderPass.render = (passRenderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
    const share = hiddenShare();
    for (const target of [
      writeBuffer,
      readBuffer,
      renderPass.sampledTarget,
      ...(renderPass.weave?.targets ?? []),
    ]) {
      if (!target) continue;
      const [first, count] = keepRows(target.height, share);
      target.scissor.set(0, first, target.width, count);
      target.scissorTest = first > 0;
    }
    renderScene(passRenderer, writeBuffer, readBuffer, deltaTime, maskActive);
  };

  // The capture adds no draw: on the capture frame grading writes straight
  // into the kept target and the final pass reads it from there, so the
  // composer's ping-pong is untouched. The kept frame pushes in about the
  // outgoing camera's off-axis principal point, the shot's anchor in the safe area.
  const renderGrading = gradingPass.render.bind(gradingPass);
  gradingPass.render = (passRenderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
    capturing = phase === ARMED && !gradingPass.renderToScreen;
    if (capturing) {
      const { width, height } = writeBuffer;
      if (!prevTarget) {
        prevTarget = new WebGLRenderTarget(width, height, { depthBuffer: false });
        finalUniforms.tPrev.value = prevTarget.texture;
      } else if (prevTarget.width !== width || prevTarget.height !== height) {
        prevTarget.setSize(width, height);
      }
      finalUniforms.uCodeTexel.value.set(1 / width, 1 / height);
      // The kept frame keeps its lens: the outgoing star and kept rect.
      finalUniforms.uStarPrev.value.copy(finalUniforms.uStar.value);
      finalUniforms.uKeepPrev.value.copy(finalUniforms.uKeep.value);
      protectionFrom = finalUniforms.uTextProtection.value;
      phase = CAPTURED;
    }
    renderGrading(
      passRenderer,
      capturing ? prevTarget : writeBuffer,
      renderPass.weave?.targets[0] ?? readBuffer,
      deltaTime,
      maskActive,
    );
  };
  const renderFinal = vignetteGrainPass.render.bind(vignetteGrainPass);
  const barsUnder = new Color();
  vignetteGrainPass.render = (passRenderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
    // Two rows of each bar stay the shader's own, so its edge falls where it always did.
    const ratio = passRenderer.getPixelRatio?.() || 1,
      [first, count] = keepRows(
        cssHeight * ratio,
        finalUniforms.uBars.value - 2 / (cssHeight * ratio),
      ),
      barred = first > 0 && vignetteGrainPass.renderToScreen;
    if (barred) {
      const alpha = passRenderer.getClearAlpha();
      passRenderer.getClearColor(barsUnder);
      passRenderer.setRenderTarget(null);
      passRenderer.setClearColor(BARS_COLOR, 1);
      passRenderer.clear(true, false, false);
      passRenderer.setClearColor(barsUnder, alpha);
      // In CSS pixels; three floors the device rows.
      passRenderer.setScissor(0, first / ratio, cssWidth, count / ratio);
      passRenderer.setScissorTest(true);
    }
    renderFinal(
      passRenderer,
      writeBuffer,
      capturing ? prevTarget : readBuffer,
      deltaTime,
      maskActive,
    );
    if (barred) passRenderer.setScissorTest(false);
    capturing = false;
  };

  // The phone text band follows each pixel's dissolve instead of switching at
  // the cut: the final pass mixes from the kept frame's band to the live one.
  function syncProtection() {
    finalUniforms.uTextProtection.value = film ? protectionTarget : 0;
    finalUniforms.uTextProtectionFrom.value = film ? protectionFrom : 0;
  }

  // A CSS resize or a lost context ends a crossfade on its incoming shot.
  function cancelTransition() {
    if (phase === IDLE) return;
    phase = IDLE;
    finalUniforms.uProgress.value = 1;
    syncProtection();
    applyProfile(currentProfile);
  }

  function applyProfile(profile = {}) {
    const baseline = profile.postprocessSettings || {};
    const settings = film
      ? {
          ...baseline,
          bloomStrength: 0.2,
          contrast: 1.06,
          grainStrength: FILM_LOOK.grain.on ? FILM_LOOK.grain.strength : 0.008,
          highlightWarmMix: FILM_LOOK.print.on ? FILM_LOOK.print.warm : 0.12,
          shadowCoolMix: FILM_LOOK.print.on ? FILM_LOOK.print.cool : 0.16,
          vignetteStrength: 0.12,
        }
      : baseline;
    const gradingEnabled = profile.postprocessGrading !== false;
    const bloomEnabled = bloomPass !== null && profile.postprocessBloom === true;
    const vignetteEnabled = profile.postprocessVignette === true && !reducedTransparency;
    const grainEnabled = profile.postprocessGrain === true;

    if (bloomPass) {
      bloomPass.enabled = bloomEnabled;
      bloomPass.strength = settings.bloomStrength ?? 0.18;
      bloomPass.blendMaterial.blending = film ? CustomBlending : AdditiveBlending;
    }
    gradingPass.enabled = gradingEnabled;
    gradingPass.uniforms.uCelMix.value = film ? 0 : (settings.celMix ?? 0.24);
    gradingPass.uniforms.uInkMix.value = film ? SKY_INK.mix : 0.14;
    gradingPass.uniforms.uInkVary.value.set(film ? SKY_INK.vary : 0, SKY_INK.scale);
    // The film look: halation only where the bloom draws.
    const halation =
      film && bloomEnabled && FILM_LOOK.halation.on ? FILM_LOOK.halation.strength : 0;
    gradingPass.uniforms.uHalation.value.set(...FILM_LOOK.halation.color).multiplyScalar(halation);
    gradingPass.uniforms.uPrint.value.set(
      film && FILM_LOOK.print.on ? FILM_LOOK.print.lift : 0,
      FILM_LOOK.print.toe,
    );
    gradingPass.uniforms.uPrintTint.value.set(...FILM_LOOK.print.tint);
    if (!film) weave[0] = weave[1] = 0;
    gradingPass.uniforms.uContrast.value = settings.contrast ?? 1.06;
    gradingPass.uniforms.uHighlightWarmMix.value = settings.highlightWarmMix ?? 0.14;
    gradingPass.uniforms.uShadowCoolMix.value = settings.shadowCoolMix ?? 0.25;
    gradingPass.uniforms.uLayerRelief.value = film ? 1 : 0;
    syncEdges();
    // In film the final pass always draws: it staggers the dissolve and writes
    // opaque alpha, so layer codes never reach the transparent canvas.
    vignetteGrainPass.enabled = film || vignetteEnabled || grainEnabled || phase !== IDLE;
    finalUniforms.uLayered.value = film ? 1 : 0;
    vignetteGrainPass.uniforms.uVignetteEnabled.value = vignetteEnabled ? 1 : 0;
    vignetteGrainPass.uniforms.uVignetteStrength.value = settings.vignetteStrength ?? 0.08;
    vignetteGrainPass.uniforms.uGrainEnabled.value = grainEnabled ? 1 : 0;
    vignetteGrainPass.uniforms.uGrainStrength.value = settings.grainStrength ?? 0.022;
    // The colour fringe only on the high tier: phones and laptops keep grain and the
    // vignette alone (the owner's pick of 2026-10-28, "Grain only"), its two taps saved.
    finalUniforms.uLens.value.set(
      film && LENS_FX.aberration.on && profile.tier === "high" ? 1 : 0,
      film && LENS_FX.flare.on ? 1 : 0,
    );
  }

  function onTransparencyChange(event) {
    const nextReducedTransparency = Boolean(event?.matches);
    if (nextReducedTransparency === reducedTransparency) return;
    reducedTransparency = nextReducedTransparency;
    applyProfile(currentProfile);
    onInvalidate();
  }

  // The scene draws off-screen, so the renderer's own antialias would reach
  // only the final quad. High multisamples the scene pass's target instead;
  // half-float multisample storage needs WebGL2 with EXT_color_buffer_float.
  function sampleCount(profile) {
    const capabilities = renderer.capabilities;
    const supported =
      capabilities?.isWebGL2 === true && renderer.extensions?.has?.("EXT_color_buffer_float");
    const requested = supported ? Math.max(0, Math.floor(profile?.postprocessSamples) || 0) : 0;
    return Math.min(requested, capabilities?.maxSamples ?? requested);
  }

  // The sky marks its samples and the grade takes edges apart only in film, while the target
  // holds samples: the copy that takes the mark off again draws only then.
  function syncEdges() {
    const target = cleanEdges && film ? renderPass.sampledTarget : null;
    gradingPass.uniforms.tCover.value = target?.texture ?? null;
    gradingPass.uniforms.uEdges.value = target ? 1 : 0;
    SKY_CODE.value = target ? SKY_MARK : 0;
  }

  function applySamples(profile) {
    const samples = sampleCount(profile),
      // Never on high, whose bloom reads the read buffer itself.
      woven =
        canWeave &&
        samples === 0 &&
        profile?.postprocessBloom !== true &&
        profile?.tier !== "high" &&
        profile?.postprocessGrading !== false,
      changed = renderPass.setSamples(samples);
    if (!renderPass.setWeave(woven, gradingPass.uniforms) && !changed) return;
    syncEdges();
    // With its own target the scene leaves only full-screen passes in the
    // ping-pong targets, which need no depth. Three allocates GPU storage on
    // first use; disposal forces a rebuild.
    for (const target of [composer.renderTarget1, composer.renderTarget2]) {
      target.depthBuffer = samples === 0 && !woven;
      target.dispose();
    }
  }

  let currentProfile = qualityProfile || {};
  applyProfile(currentProfile);
  applySamples(currentProfile);

  // width and height are CSS pixels. The composer's targets follow device
  // pixels, but the ink contour keeps sampling one CSS pixel apart, the offset
  // it is tuned for. The kept frame is sampled by UV, so only a CSS size
  // change, not a pixel ratio or quality step, ends a crossfade.
  function resize(width, height) {
    if (width !== cssWidth || height !== cssHeight) cancelTransition();
    cssWidth = width;
    cssHeight = height;
    gradingPass.uniforms.uTexelSize.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
    finalUniforms.uCssTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
  }

  resize(size.width, size.height);

  transparencyQuery?.addEventListener?.("change", onTransparencyChange);

  return {
    composer,
    passes: {
      bloom: bloomPass,
      grading: gradingPass,
      render: renderPass,
      vignetteGrain: vignetteGrainPass,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      compileGeneration += 1;
      compilePromise = Promise.resolve(false);
      transparencyQuery?.removeEventListener?.("change", onTransparencyChange);
      for (const pass of composer.passes) {
        if (typeof pass.dispose === "function") pass.dispose();
      }
      if (typeof composer.dispose === "function") composer.dispose();
      SKY_CODE.value = 0;
      prevTarget?.dispose();
      prevTarget = null;
    },
    // A lost context takes its programs with it: the next warm-up links the
    // crossfade's programs again instead of the first dissolve after recovery.
    invalidatePrograms({ contextLost = false } = {}) {
      if (disposed) return;
      compileGeneration += 1;
      compilePromise = null;
      if (contextLost)
        for (const target of new Set([
          composer.renderTarget1,
          composer.renderTarget2,
          prevTarget,
          renderPass.sampledTarget,
          ...(renderPass.weave?.targets ?? []),
          bloomPass?.renderTargetBright,
          ...(bloomPass?.renderTargetsHorizontal ?? []),
          ...(bloomPass?.renderTargetsVertical ?? []),
        ]))
          target?.dispose();
    },
    // Prepare every compositor program, including the bloom's (where it is built)
    // and the scene-copy variants, without drawing or waiting on a first-use link.
    // Grading also draws to the canvas when it is the last enabled pass.
    // Keep each target's captured program keys through its bounded link poll.
    compile() {
      if (compilePromise) return compilePromise;
      const generation = compileGeneration;
      const valid = () => generation === compileGeneration;
      if (typeof renderer.compile !== "function") return Promise.resolve(false);
      const geometry = gradingPass.fsQuad._mesh.geometry;
      const group = (materials) => {
        const objects = new Group();
        for (const material of materials) objects.add(new Mesh(geometry, material));
        return objects;
      };
      const offscreen = group([
        renderPass.copyQuad.material,
        ...(renderPass.weave?.materials ?? []),
        ...(bloomPass
          ? [
              bloomPass.materialHighPassFilter,
              ...bloomPass.separableBlurMaterials,
              bloomPass.compositeMaterial,
              bloomPass.blendMaterial,
            ]
          : []),
        gradingPass.material,
      ]);
      const screen = group([gradingPass.material, vignetteGrainPass.material]);
      const prepareTarget = (objects, target) => {
        const previous = renderer.getRenderTarget?.() ?? null;
        try {
          renderer.setRenderTarget(target);
          return compilePrograms(renderer, objects, camera, null, valid);
        } finally {
          renderer.setRenderTarget(previous);
        }
      };
      // These light-free fullscreen materials have no transient scene keys.
      // Yield before their compilation so scene uploads and material capture
      // retain their synchronous flags without sharing one long setup task.
      // Both targets' programs are handed over together, so the driver links them side by side:
      // the screen's, sent only once the others were seen ready, came up to a third of a second
      // later where the opening's own work held that look back.
      compilePromise = new Promise((resolve) => setTimeout(resolve, 0))
        .then(
          () =>
            valid() &&
            Promise.all([
              prepareTarget(offscreen, composer.readBuffer),
              prepareTarget(screen, null),
            ]),
        )
        .then((ready) => valid() && Array.isArray(ready) && ready.every(Boolean))
        .catch(() => false)
        .then((ready) => {
          // A link still running past its poll is asked about again, never remembered
          // as failed: the opening retries its warm-up (scene/index.js). A failed one
          // stays coalesced until context recovery.
          const linking = renderer.info?.programs?.some(
            (program) => program?.isReady?.() === false,
          );
          if (!ready && linking && valid()) compilePromise = null;
          return ready;
        });
      return compilePromise;
    },
    cancelTransition,
    setFilmTreatment(active) {
      film = Boolean(active);
      if (!film) protectionTarget = 0;
      syncProtection();
      applyProfile(currentProfile);
    },
    // Takes the tour's { capture, cut, progress } once per frame, before
    // the draw. The capture frame keeps grading's output; from the cut the
    // final pass mixes it out along a smoothstep, staggered by depth layer in
    // film. A capture that never drew, or any settled frame, leaves a hard cut;
    // a capture mid-blend is ignored.
    setTransition(transition = null) {
      const value = transition?.progress;
      const progress = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
      const wasIdle = phase === IDLE;
      if (transition?.capture === true) {
        // The kept frame dissolves with the outgoing shot's focus.
        if (phase !== BLENDING) {
          phase = ARMED;
          finalUniforms.uBlurPrev.value = finalUniforms.uBlur.value;
          finalUniforms.uBlurNearPrev.value = finalUniforms.uBlurNear.value;
          finalUniforms.uGroundPrev.value.copy(finalUniforms.uGround.value);
          finalUniforms.uTextShadePrev.value.copy(finalUniforms.uTextShade.value);
          finalUniforms.uTextUnder.value.x = finalUniforms.uTextUnder.value.y;
          finalUniforms.uTextFroth.value.x = finalUniforms.uTextFroth.value.y;
          finalUniforms.uAboutShade.value.y = finalUniforms.uAboutShade.value.x;
        }
      } else if (progress >= 1 || phase === ARMED) {
        phase = IDLE;
      } else if (phase === CAPTURED) {
        phase = BLENDING;
      }
      finalUniforms.uProgress.value = phase === BLENDING ? progress : 1;
      syncProtection();
      if (wasIdle !== (phase === IDLE)) applyProfile(currentProfile);
    },
    // The shot's own shade behind the name and intro (TEXT_KNEE without one), set on its cut.
    setTextShade(shade = null) {
      textShade(shade, finalUniforms.uTextShade.value);
      finalUniforms.uTextUnder.value.y = shade?.under ?? 0;
      finalUniforms.uTextFroth.value.y = shade?.froth ? 1 : 0;
      finalUniforms.uAboutShade.value.x = shade?.about ?? 1;
    },
    // The shot's lens: background blur in CSS px, set with the shot (on a cut), and
    // its focus on the camera's subject at `focus`: the plain (a level plane at
    // `ground`) lies out of focus by its depth along each ray, whose inverse is
    // affine in the frame's UV (uGround: that times the focus's distance).
    setLens(lens = null, camera = null, focus = null, ground = 0) {
      const blur = film ? (lens?.blur ?? 0) : 0,
        g = finalUniforms.uGround.value.set(0, 0, 0);
      finalUniforms.uBlur.value = blur;
      finalUniforms.uBlurNear.value = lens?.near ?? LENS_NEAR;
      if (blur && camera && focus) {
        const m = camera.matrixWorld.elements,
          p = camera.projectionMatrix.elements,
          f =
            ((focus.x - m[12]) * m[8] + (focus.y - m[13]) * m[9] + (focus.z - m[14]) * m[10]) /
            (m[13] - ground),
          a = m[1] / p[0],
          b = m[5] / p[5];
        g.set(2 * a * f, 2 * b * f, ((p[8] - 1) * a + (p[9] - 1) * b - m[9]) * f);
      }
    },
    // Whether the shot on screen is drawn whole each frame and never woven (WEAVE).
    setWhole(whole = false) {
      if (renderPass.weave) renderPass.weave.whole = Boolean(whole);
    },
    // Widescreen bars as a share of the height at each edge.
    setBars(share = 0) {
      finalUniforms.uBars.value = Math.max(0, share);
    },
    // The grain's frame, 24 a second; held while the scene holds still.
    setFilmTime(seconds = 0) {
      finalUniforms.uGrainTime.value = Math.floor(seconds * 24) % 997;
      // The gate's slow wander (FILM_LOOK.weave), stepped at 24 frames a second, in CSS px
      // (x right, y up); the scene moves its lens by it (weaveOffset()).
      const frame = Math.floor(seconds * 24) / 24,
        reach = film && FILM_LOOK.weave.on && !renderPass.weave ? FILM_LOOK.weave.amount : 0;
      weave[0] = (Math.sin(frame * 2.1) * 0.6 + Math.sin(frame * 5.3 + 1.7) * 0.4) * reach;
      weave[1] = (Math.sin(frame * 1.7 + 0.5) * 0.6 + Math.sin(frame * 4.1 + 2.3) * 0.4) * reach;
    },
    // The gate weave this frame in CSS px, [right, up]: [0, 0] out of film and on a woven frame. The scene
    // offsets its camera's projection by it, so the whole frame and its lens move a fraction
    // of a pixel as rendered, and no pass resamples the finished frame (which would soften
    // and sharpen fine twigs in step with the wander).
    weaveOffset() {
      return weave;
    },
    // The lens's sources this frame (lensSource()): the shot's own sun as
    // [x, y, size, on], or null for none, and the rect it keeps whole as the
    // frame's [x0, y0, x1, y1] from its top-left corner (LENS_FX.keep), or null.
    setLensSources({ star = null, keep = null } = {}) {
      finalUniforms.uStar.value.set(...(star ?? [0, 0, 0, 0]));
      if (keep) finalUniforms.uKeep.value.set(keep[0], 1 - keep[3], keep[2], 1 - keep[1]);
      else finalUniforms.uKeep.value.set(2, 2, -1, -1);
    },
    // Lends the text boxes (mud-ground.js createSlateContacts()) the lens keeps off.
    setTextGuard(contacts = {}) {
      for (const name of ["slateText", "slateAbout", "slateAspect"])
        if (contacts[name]) finalUniforms[name] = contacts[name];
    },
    // The band's share (true: whole), where the words end, and whether their shade is the long one.
    setTextProtection(share, bottom = 0.25, long = 0) {
      protectionTarget = film ? Number(share) : 0;
      syncProtection();
      vignetteGrainPass.uniforms.uTextBottom.value = bottom;
      vignetteGrainPass.uniforms.uTextLong.value = long;
    },
    setQualityProfile(profile = {}) {
      currentProfile = profile;
      applyProfile(currentProfile);
      applySamples(currentProfile);
    },
    resize(width, height) {
      smallPage(width, height);
      resize(width, height);
    },
  };
}
