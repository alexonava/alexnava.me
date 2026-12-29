import { BackSide, Color, ShaderMaterial, Vector2, Vector4 } from "three";
import { SKY_CODE } from "./depth-layers.js";
import { CLOUD_GLSL, cloudsMain } from "./clouds.js";

// Golden hour (the owner's pick of 2026-10-27, "golden hour between" night and a bright day):
// the sky as the frame shows it, an amber glow at the horizon (`horizon`) through a dusk blue
// (`mid`, from 0 to 0.3 of altitude's sine) to a deep blue overhead (`zenith`, from 0.25 to
// 0.95), deep enough that the light text keeps 5:1 over it. The shell shows its colour times
// its opacity (0.52), so the sky is given over it.
export const GOLDEN_SKY = Object.freeze({
  horizon: Object.freeze([0.8, 0.52, 0.34]),
  mid: Object.freeze([0.24, 0.26, 0.4]),
  zenith: Object.freeze([0.05, 0.08, 0.2]),
  shell: 0.52,
});
const goldenVec = (v) => `vec3(${v.map((c) => (c / GOLDEN_SKY.shell).toFixed(4)).join(",")})`;
// The film gradient by shell altitude, shared with the mountains, whose haze follows the sky
// behind them (hill-silhouette.js). At golden hour the glow is the sky's own: no horizon band
// or glow cap lifts it.
export const FILM_SKY_GLSL = `
vec3 filmSky(float a) {
vec3 c=mix(${goldenVec(GOLDEN_SKY.horizon)},${goldenVec(GOLDEN_SKY.mid)},smoothstep(-.02,.3,a));
return mix(c,${goldenVec(GOLDEN_SKY.zenith)},smoothstep(.25,.95,a));
}`;

// The clouds' text guard, `cloudTextAt()`: 1 behind the name and intro (slateText, the ground's
// box in the canvas's UV, y up, which index.js measures; mud-ground.js) easing to 0 over
// CLOUD_TEXT_REACH of the screen's smaller side (slateAspect, the canvas's), for a clip-space
// position. It expects those two uniforms in scope.
export const CLOUD_TEXT_REACH = 0.5;
export const CLOUD_TEXT_GLSL = `float cloudTextAt(vec4 clip){vec2 v=clip.xy/clip.w*.5+.5;
vec2 f=max(max(slateText.xy-v,v-slateText.zw),0.)*vec2(slateAspect,1.)/min(slateAspect,1.);
return 1.-smoothstep(0.,${CLOUD_TEXT_REACH},length(f));}`;
// A box beyond the canvas: nothing is behind the text.
const noText = () => ({ x: 2, y: 2, z: -1, w: -1 });

// The sky lives on the fixed world-space shell: no extra render pass, and outside film the
// shell keeps its baseline branch. The film's sky is the golden gradient (FILM_SKY_GLSL) under
// the shot's cloud plate (clouds.js); until a plate lands (uCloudMix 0) the gradient stands
// alone. atmosphere.js sets the plate's uniforms. The opaque film shell writes the sky's depth
// layer (0) into alpha for the tour's staggered dissolve, or its mark on high (SKY_CODE).
// textGuard: the ground's createSlateContacts() uniforms, whose slateText and slateAspect
// objects the clouds' text guard borrows; without it nothing is behind the text.
export function createEstateSkyMaterial(config, textGuard = null) {
  return new ShaderMaterial({
    side: BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      topColor: { value: new Color(config.skyTopColor) },
      bottomColor: { value: new Color(config.skyBottomColor) },
      glowColor: { value: new Color(config.skyGlowColor) },
      sunDirection: { value: config.sunDirection },
      sunColor: { value: new Color(config.sunColor) },
      uFilm: { value: 0 },
      uCloudMap: { value: null },
      uCloudMix: { value: 0 },
      // The same clouds later, the way there, how far along they are and how far that way reaches.
      uCloudNext: { value: null },
      uCloudFlow: { value: null },
      uCloudGrow: { value: 0 },
      uCloudReach: { value: 0 },
      uCloudFar: { value: 0 },
      // The plate's window and turn, and the shown sun's direction from the lens (clouds.js).
      uPlateTurn: { value: 0 },
      // How far the nearer, higher clouds have passed ahead, and the clock they billow by.
      uCloudDrift: { value: 0 },
      uCloudTime: { value: 0 },
      uPlateAz: { value: new Vector4(0, 0.5, 1, 1) },
      uPlateAlt: { value: new Vector4(0, 0.5, 0, 1) },
      uPlateTop: { value: new Vector2(0, 1) },
      uPlateSun: { value: new Vector4(0, 1, 0, 0) },
      // The environment's capture alone reads it (night-environment.js).
      uHorizonFill: { value: 0 },
      uSkyCode: SKY_CODE,
      slateText: textGuard?.slateText ?? { value: noText() },
      slateAspect: textGuard?.slateAspect ?? { value: 1 },
    },
    vertexShader: `
varying vec3 vWorldPosition;
varying vec4 vCloudClip;
void main() {
vec4 p = modelMatrix * vec4(position, 1.0);
vWorldPosition = p.xyz;
gl_Position = projectionMatrix * viewMatrix * p;
vCloudClip = gl_Position;
// At the far plane: drawn after everything opaque (index.js), it shades only the pixels
// nothing nearer covers, and never hazes over the ranges or the sea beyond its radius.
gl_Position.z = gl_Position.w;
}`,
    fragmentShader: `
uniform vec3 topColor, bottomColor, glowColor, sunDirection, sunColor;
uniform float uFilm, uSkyCode, slateAspect;
uniform vec4 slateText;
varying vec3 vWorldPosition;
varying vec4 vCloudClip;
${FILM_SKY_GLSL}
${CLOUD_TEXT_GLSL}
${CLOUD_GLSL}
void main() {
vec3 direction=normalize(vWorldPosition);
float h=normalize(vWorldPosition+vec3(0,40,0)).y;
vec3 col=mix(bottomColor,topColor,smoothstep(-.2,.7,h));
float glow=smoothstep(.02,.7,1.0-distance(direction.xz,vec2(0)));
col+=glowColor*glow*.031;
float sunDot=max(0.0,dot(direction,sunDirection));
col+=sunColor*(pow(sunDot,8.0)*.225+pow(sunDot,32.0)*.152);
if (uFilm>.5) {
col=filmSky(direction.y);
${cloudsMain(config.shellOpacity)}}
gl_FragColor=uFilm>.5?vec4(col*${config.shellOpacity},uSkyCode):vec4(col,${config.shellOpacity});
}`,
  });
}
