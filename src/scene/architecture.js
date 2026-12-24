import {
  CustomBlending,
  OneFactor,
  SrcAlphaFactor,
  ZeroFactor,
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  ShaderChunk,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  Vector4,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { smoothTreeNormals, smoothTreeNormalSteps } from "./tree-normals.js";
import { ESTATE } from "./estate-layout.js";
import { SLATE_TEXT_GUARD } from "./mud-ground.js";
import { mistHook } from "./drifting-mist.js";
import {
  GLINT,
  GLINT_MOOD,
  LANTERN_MOOD,
  SHOT_KEY,
  STONE_MOOD,
  STONE_TEXT,
  flashHook,
  FILM_LIGHT,
} from "./film-light.js";

export const ARCHITECTURE = Object.freeze({
  treeHeight: 22,
});

const MATERIAL_PROFILES = Object.freeze({
  tree: {
    color: 0xffffff,
    normalScale: 0.75,
    roughness: 1,
    roughnessFloor: 0.82,
    roughnessCeiling: 1,
    highlights: 0.12,
  },
  // The film's scattered Meshy rocks (rock-scatter.js): baked colour with its
  // ambient occlusion and a tangent-space normal map made for scale 1, wet
  // from the rain (roughness 0.5: the moon and the lantern glint on their
  // edges). Their geometry is unit height, so materialFor darkens local y
  // 0.1-0.5 toward the base: rock-build.js sinks each stone 0.12-0.35 of its
  // height, so the band must reach above the slate for the stones to sit in it
  // rather than on it.
  rock: { color: 0xc8c4bc, normalScale: 1, roughness: 0.5 },
});

// The tree's bark is wet at its base after the rain (film only): below the
// local height `band` (tree units: the tree is authored 22 tall, then
// prop-scale.js scales it 1.26x and sinks it 0.45, so about the lowest 1.5
// world units above the soil) its roughness eases to `roughness`, so it
// mirrors the night sky (the film's environment) at grazing angles. Where the
// roots and the trunk enter the soil (`mud`: local heights, about the lowest
// 0.1-0.55 world units above it) the bark is muddy: darker (`mudTone`) and
// wetter still (`mudRoughness`). Without the environment a faint grazing
// sheen of the fog colour (`sheen`) stands in for the reflection.
export const WET_BARK = Object.freeze({
  band: Object.freeze([1.1, 1.9]),
  roughness: 0.55,
  sheen: 0.12,
  mud: Object.freeze([0.45, 0.85]),
  mudTone: Object.freeze([0.55, 0.52, 0.5]),
  mudRoughness: 0.35,
});
// Damp moss on the roots where they meet the soil (film only): on the faces
// that turn to the sky (`up`: object normal y), between local heights `band`
// (tree units: rising from just above the mud line, fading out between about
// 1.6 and 2.7 world units above the tree's lowest point), in patches of a
// two-scale value noise (`patch`, `scale` per tree unit). It is a dark
// grey-green (`tone`, never saturated, under the role's tint like the bark),
// mottled by the fine noise, and matte (`roughness`).
export const ROOT_MOSS = Object.freeze({
  band: Object.freeze([0.5, 0.8, 1.6, 2.5]),
  up: Object.freeze([0.12, 0.55]),
  patch: Object.freeze([0.38, 0.66]),
  scale: Object.freeze([2.2, 11]),
  tone: Object.freeze([0.062, 0.078, 0.042]),
  cover: 0.9,
  roughness: 0.92,
});
const ROOT_MOSS_GLSL = `float babelHash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float babelNoise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(babelHash(i),babelHash(i+vec3(1,0,0)),f.x),mix(babelHash(i+vec3(0,1,0)),babelHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(babelHash(i+vec3(0,0,1)),babelHash(i+vec3(1,0,1)),f.x),mix(babelHash(i+vec3(0,1,1)),babelHash(i+vec3(1,1,1)),f.x),f.y),f.z);}`;
const f2 = (v) => v.toFixed(3);
// The moss's noise runs only in its band up the trunk: elsewhere it is 0 and leaves the bark as it is.
const ROOT_MOSS_MAP = `float babelMossBand = babelFilm*smoothstep(${f2(ROOT_MOSS.band[0])}, ${f2(ROOT_MOSS.band[1])}, babelLocal.y)*(1.0-smoothstep(${f2(ROOT_MOSS.band[2])}, ${f2(ROOT_MOSS.band[3])}, babelLocal.y));
float babelMoss = 0.0;
if (babelMossBand > 0.0) {
float babelMossFine = babelNoise(babelLocal*${f2(ROOT_MOSS.scale[1])});
babelMoss = babelMossBand*smoothstep(${f2(ROOT_MOSS.up[0])}, ${f2(ROOT_MOSS.up[1])}, normalize(babelLocalN).y)*smoothstep(${f2(ROOT_MOSS.patch[0])}, ${f2(ROOT_MOSS.patch[1])}, .7*babelNoise(babelLocal*${f2(ROOT_MOSS.scale[0])})+.3*babelMossFine);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${ROOT_MOSS.tone.map(f2).join(", ")})*(.65+.7*babelMossFine), babelMoss*${f2(ROOT_MOSS.cover)});
}`;

// How each film material takes the night sky (night-environment.js) once the
// film sets it as the scene's environment: [the share of the flat ambient and
// hemisphere it keeps, the sky's diffuse light, its reflection]. The sky lights
// and is mirrored at its own radiance; the flat lights keep only what it leaves
// out (the ground's bounce among them).
export const ENVIRONMENT_ROLES = Object.freeze({
  tree: Object.freeze([0.4, 1, 1]),
  rock: Object.freeze([0.4, 1, 1]),
});

// Beside Contact the bark's highlights from the point lights (the lantern and
// the crown's fill) pass the ground's luminance knee (mud-ground.js
// SLATE_TEXT_GUARD: Contact's box, the same reach and knee): in tree-4 a root's
// wet, muddy base caught the lantern in a warm glint beside the small, dim
// label, the brightest pixel of its backdrop. Behind the name and intro, large
// and bright, the bark keeps its highlights unless a shot asks
// (BARK_TEXT_GLINT). After the lights the point lights' highlight is taken
// again as RE_Direct_Physical takes it, and only what the knee removes comes
// off; away from Contact nothing runs. Beside Contact the moon's broad sheen stays
// as it is.
export const BARK_TEXT_LIGHTS = `float babelBehind = slateBehindAbout(vSlateClip.xy/vSlateClip.w*.5+.5);
if (babelBehind > 0.0) {
  vec3 babelPoint = vec3(0.0);
  #if NUM_POINT_LIGHTS > 0
  IncidentLight babelLight;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
    getPointLightInfo(pointLights[ i ], geometryPosition, babelLight);
    babelPoint += saturate(dot(geometryNormal, babelLight.direction))*babelLight.color*BRDF_GGX(babelLight.direction, geometryViewDir, geometryNormal, material);
  }
  #pragma unroll_loop_end
  #endif
  reflectedLight.directSpecular -= babelPoint-slateTextKnee(babelPoint, babelBehind);
}
`;

// Behind the name and intro, by the shot's share (babelGlint, its mood's
// glintText), all the bark's direct highlights pass the same knee, easing out
// over film-light.js GLINT.reach. The lantern shots' wet roots catch the
// brightest glints behind their text: Lantern study's lantern on a root beside
// the name (4.67:1 at 1920x1080, the end of the push-in) and Root and lantern's
// moon on a root under the intro's end (4.32:1 at 1440x900, the start of the
// pull-back); Close-up's a twig's one-pixel sparkle behind the intro on the small
// window (5.25:1 at 599x499). At 0, every other shot, nothing runs.
export const BARK_TEXT_GLINT = `float babelGlintBehind = babelGlint*slateBehind(slateText, vSlateClip.xy/vSlateClip.w*.5+.5, ${GLINT.reach.toFixed(2)});
if (babelGlintBehind > 0.0) reflectedLight.directSpecular = slateTextKnee(reflectedLight.directSpecular, babelGlintBehind);
`;

// The bark's edges against the light. Where the normal turns within a pixel (a twig, a
// rim, a ridge at a distance), the pixel holds many facets: the turn widens the
// highlight as roughness (`turn`, of the normal's squared screen derivative), so an
// edge does not sparkle as one mirror. How bright it gets is the shot's one highlight
// limit's (film-light.js HIGHLIGHT).
export const BARK_EDGE = Object.freeze({ turn: 0.5 });
// The bark meets that limit by its light, not its colour: each texel keeps its own
// share of it (up to `most`, and half that at an albedo of `half`), so the grain stands in the
// brightest wood; and as the light rolls off it takes the low sun's amber (`warm`), so a rim
// against the sun is warm wood, never a white outline. Wood in plain sun takes a share of the
// amber too (`lit`), so its moss reads gold in the evening light; shaded wood keeps its own colour.
export const BARK_LIMIT = Object.freeze({
  half: 0.04,
  most: 1.12,
  lit: 0.4,
  warm: Object.freeze([1.22, 0.84, 0.46]),
});
const BARK_LIMIT_GLSL = `{vec3 barkLit = outgoingLight-totalEmissiveRadiance;
float barkShare = max(dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)), .005);
barkShare *= ${BARK_LIMIT.most.toFixed(2)}/(barkShare+${BARK_LIMIT.half.toFixed(2)});
barkLit /= barkShare;
float barkWas = max(dot(barkLit, vec3(.2126, .7152, .0722)), 1e-5);
barkLit = filmLimit(barkLit, babelLimit.x);
barkLit *= mix(vec3(1.0), vec3(${BARK_LIMIT.warm.map((v) => v.toFixed(2)).join(", ")}), babelFilm*max(1.0-dot(barkLit, vec3(.2126, .7152, .0722))/barkWas, ${BARK_LIMIT.lit.toFixed(2)}*smoothstep(.15, .6, barkWas/babelLimit.x)));
outgoingLight = barkLit*barkShare+totalEmissiveRadiance;}`;
export const BARK_EDGE_ROUGHNESS = `{vec3 babelTx=dFdx(normal),babelTy=dFdy(normal);
roughnessFactor=sqrt(roughnessFactor*roughnessFactor+${BARK_EDGE.turn.toFixed(2)}*min(dot(babelTx,babelTx)+dot(babelTy,babelTy),1.));roughnessFactor=min(roughnessFactor,1.);}`;

// The crown moves in the grass's light breeze: nothing below `from` units (the trunk,
// roots and low limbs stand still), all of it by `full`, more out along the limbs than
// over the trunk (`reach`). The limbs lean and swing together (`limb`: units at the
// tip, cycles a second), the twigs shiver over them on high alone (`twig`), and the
// breeze swells and falls over `gust` seconds. The field is smooth in space, so no
// joint opens. Only the drawn place moves: the shadows are read where the wood rests, so
// they lie still on it as the static map has them. Its clock is the grass's: drawn frames, held for reduced motion and a
// visitor's pause, and the crown stands as modelled until it first runs. The lean path
// keeps it still; a tier that changes mid-shot takes the limbs' and twigs' shares over
// `settle` seconds of that clock, so the crown never snaps.
export const TREE_SWAY = Object.freeze({
  from: 9,
  full: 26,
  reach: Object.freeze([2, 10]),
  limb: Object.freeze([0.14, 0.37]),
  twig: Object.freeze([0.04, 1.1]),
  gust: 17,
  ease: 3,
  settle: 2,
});
// The limbs' and twigs' phases and their strengths now, shared by the tree's programs.
export const TREE_BREEZE = { value: new Vector4(0, 0, 0, 0) };
let breezeClock = 0,
  breezeTier = "high",
  limbShare = 1,
  twigShare = 1;
export function setTreeBreezeTier(tier) {
  breezeTier = tier;
}
export function advanceTreeBreeze({
  deltaSeconds = 0,
  reducedMotion = false,
  motionPaused = false,
} = {}) {
  const step =
      !reducedMotion && !motionPaused && Number.isFinite(deltaSeconds)
        ? Math.max(0, Math.min(0.1, deltaSeconds))
        : 0,
    { limb, twig, gust, ease, settle } = TREE_SWAY,
    turn = 2 * Math.PI,
    // Before the breeze first runs nothing shows, so the tier's shares are taken whole.
    toward = (share, target) =>
      breezeClock > 0
        ? share + Math.max(-step / settle, Math.min(step / settle, target - share))
        : target;
  limbShare = toward(limbShare, breezeTier === "lean" ? 0 : 1);
  twigShare = toward(twigShare, breezeTier === "high" ? 1 : 0);
  breezeClock += step;
  const strength =
    Math.min(1, breezeClock / ease) * (0.7 + 0.3 * Math.sin((turn * breezeClock) / gust));
  TREE_BREEZE.value.set(
    (turn * limb[1] * breezeClock) % turn,
    (turn * twig[1] * breezeClock) % turn,
    limb[0] * strength * limbShare,
    twig[0] * strength * twigShare,
  );
  return breezeClock;
}
const SWAY_VERTEX = `if (babelBreeze.z > 0.0) {
  float babelBend = smoothstep(${TREE_SWAY.from.toFixed(1)}, ${TREE_SWAY.full.toFixed(1)}, position.y)*(.4+.6*smoothstep(${TREE_SWAY.reach.map((v) => v.toFixed(1)).join(", ")}, length(position.xz)));
  transformed.xz += vec2(.85, .53)*(babelBend*babelBreeze.z*sin(babelBreeze.x+dot(position.xz, vec2(.16, .11))));
  transformed += vec3(.5, .6, -.6)*(babelBend*babelBreeze.w*sin(babelBreeze.y+dot(position, vec3(.9, .7, .8))));
}`;

// Low on the trunk a root's ridge stands under a unit before a shallow groove whose coarse
// facets turn from the sun: two square black holes, one over the other. About that groove (the
// line from `from` to `to`, `reach` out) the wood is looked up in the shadow map `lift` units
// nearer the sun, so only what stands farther off shades it, and its normal leans by `ease`
// toward the root's own broad face (`face`), so the groove lies in soft light.
export const TREE_GROOVE = Object.freeze({
  from: Object.freeze([3.9, 5, -2.6]),
  to: Object.freeze([4.5, 2.8, -4.4]),
  reach: Object.freeze([1.1, 2]),
  lift: 0.9,
  face: Object.freeze([0.55, 0.5, -0.67]),
  ease: 0.8,
});
const grooveVec = (v) => `vec3(${v.map((c) => c.toFixed(3)).join(", ")})`;
const GROOVE_NORMAL = `float babelGroove;
{vec3 grooveD = position-${grooveVec(TREE_GROOVE.from)}, grooveL = ${grooveVec(TREE_GROOVE.to.map((v, i) => v - TREE_GROOVE.from[i]))};
babelGroove = 1.0-smoothstep(${TREE_GROOVE.reach.map((v) => v.toFixed(2)).join(", ")}, length(grooveD-grooveL*clamp(dot(grooveD, grooveL)/dot(grooveL, grooveL), 0.0, 1.0)));
objectNormal = normalize(mix(objectNormal, ${grooveVec(TREE_GROOVE.face)}, babelGroove*${TREE_GROOVE.ease.toFixed(2)}));}`;
const GROOVE_VERTEX = `#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
if (babelGroove > 0.0) vDirectionalShadowCoord[0] += directionalShadowMatrix[0]*vec4(babelKeyDir*(babelGroove*${TREE_GROOVE.lift.toFixed(2)}), 0.0);
#endif`;

// Behind the name and intro, by the shot's share (babelStone, its mood's
// stoneText), the stones' lamplight passes a luminance knee (film-light.js
// STONE_TEXT), easing out over its reach: the point lights' direct diffuse and
// highlight, taken again as RE_Direct_Physical takes them (the lamps cast no
// shadow), keep 1/(1+L/knee) of themselves at their luminance L. In Lantern
// study the lantern lights the near face of a stone in the stream at the
// corner of the name's box (4.76:1 at 1440x900, phase 32.35 of the move). At
// 0, every other shot, nothing runs.
export const ROCK_TEXT_LIGHTS = `float babelStoneBehind = babelStone*slateBehind(slateText, vSlateClip.xy/vSlateClip.w*.5+.5, ${STONE_TEXT.reach.toFixed(2)});
#if NUM_POINT_LIGHTS > 0
if (babelStoneBehind > 0.0) {
  vec3 babelLampDiffuse = vec3(0.0), babelLampSpecular = vec3(0.0), babelLampIrradiance;
  IncidentLight babelLight;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
    getPointLightInfo(pointLights[ i ], geometryPosition, babelLight);
    babelLampIrradiance = saturate(dot(geometryNormal, babelLight.direction))*babelLight.color;
    babelLampDiffuse += babelLampIrradiance*BRDF_Lambert(material.diffuseColor);
    babelLampSpecular += babelLampIrradiance*BRDF_GGX(babelLight.direction, geometryViewDir, geometryNormal, material);
  }
  #pragma unroll_loop_end
  float babelLampLuma = dot(babelLampDiffuse+babelLampSpecular, vec3(.2126, .7152, .0722));
  float babelLampOff = babelStoneBehind*(2.0-babelStoneBehind)*(1.0-1.0/(1.0+babelLampLuma/${STONE_TEXT.knee.toFixed(3)}));
  reflectedLight.directDiffuse -= babelLampDiffuse*babelLampOff;
  reflectedLight.directSpecular -= babelLampSpecular*babelLampOff;
}
#endif
`;

// The supplied maps carry baked daylight in their brightest texels: in film
// those highlights come down by the role's share, and the moon, the sky and the
// lantern light the maps as they are (the camera's balance and night's
// colour are the tone curve's, film-light.js FILM_TONE).
// The bark's palest texels come down the most: under the low key they are the brightest wood.
export const FILM_GRADES = Object.freeze({ tree: 0.29, rock: 0.15 });
// In film the bark's pale texels (a luminance past `from`) also turn from the scan's daylight
// lime toward weathered brown; its dark ones keep their own colour.
export const BARK_TONE = Object.freeze({
  tint: Object.freeze([0.8, 0.7, 0.68]),
  from: Object.freeze([0.03, 0.14]),
});
export function applyFilmGrade(material, active) {
  const grade = material?.userData?.babelGrade;
  if (!grade) return false;
  const film = active ? FILM_GRADES[grade.role] : undefined;
  const profile = MATERIAL_PROFILES[grade.role] || {};
  grade.uniforms.babelHighlights.value = film ?? profile.highlights ?? 0;
  grade.uniforms.babelFilm.value = active ? 1 : 0;
  grade.uniforms.babelEnvironment.value.set(
    ...((active && ENVIRONMENT_ROLES[grade.role]) || [1, 0, 0]),
  );
  return true;
}

const TREE_LANTERN_INTENSITY = 4.0;
// The film lantern, a candle (its colour FILM_LIGHT.candle): its light falls off
// with the square of the distance, as a real light's does (decay 2), at its
// `intensity` `anchor` units out, held at its value `hold` units out within
// that (the lantern's own glass and frame), and eased to nothing at `distance` (r160's physical window). Three's
// legacy lights fall off linearly to their reach, so the falloff is patched in
// for decay 2 alone; the near roots and stones take a hot core that the tone
// curve's shoulder rolls off (film-light.js FILM_TONE).
export const LANTERN_REACH = Object.freeze({
  distance: 12,
  decay: 2,
  anchor: 2,
  hold: 1.25,
  intensity: 16,
});
const LEGACY_FALLOFF =
  "return pow( saturate( - lightDistance / cutoffDistance + 1.0 ), decayExponent );";
ShaderChunk.lights_pars_begin = ShaderChunk.lights_pars_begin.replace(
  LEGACY_FALLOFF,
  `if ( decayExponent == 2.0 ) return ${(LANTERN_REACH.anchor ** 2).toFixed(2)} / max( lightDistance * lightDistance, ${(LANTERN_REACH.hold ** 2).toFixed(2)} ) * pow2( saturate( 1.0 - pow4( lightDistance / cutoffDistance ) ) );
${LEGACY_FALLOFF}`,
);
// The flame's anamorphic streak: world length and height, peak opacity.
export const FLAME_STREAK = Object.freeze({ length: 4.2, height: 0.3, strength: 0.1, near: 0.9 });

const TREE_FILL_INTENSITY = 2.4;

export function sourceMesh(asset) {
  const meshes = [];
  asset?.scene?.updateMatrixWorld(true);
  asset?.scene?.traverse((object) => {
    if (object.isMesh) meshes.push(object);
  });
  if (
    meshes.length !== 1 ||
    !meshes[0].geometry?.attributes.uv ||
    !meshes[0].material?.isMaterial ||
    Array.isArray(meshes[0].material)
  ) {
    throw new Error("Architecture asset must contain one UV-mapped mesh.");
  }
  return meshes[0];
}

export function editableGeometry(source) {
  const geometry = source.clone();
  // Quantized GLB attributes are compact transport data. Decode before applying
  // transforms: normalized Int16 setters cannot store world-space coordinates.
  for (const name of ["position", "normal"]) {
    const attribute = geometry.getAttribute(name);
    if (!attribute) continue;
    const values = new Float32Array(attribute.count * 3);
    for (let index = 0; index < attribute.count; index += 1) {
      values[index * 3] = attribute.getX(index);
      values[index * 3 + 1] = attribute.getY(index);
      values[index * 3 + 2] = attribute.getZ(index);
    }
    geometry.setAttribute(name, new Float32BufferAttribute(values, 3));
  }
  return geometry;
}

const preparedArchitecture = new WeakMap();

// The model has already parsed when this helper is requested. Keep cooperative
// geometry work out of the entry payload; an unavailable chunk preserves the
// established synchronous constructor and the controller's source-resource lease.
export async function prepareArchitecture(asset, options = {}) {
  if (options.role !== "tree" || options.signal?.aborted) return false;
  if (preparedArchitecture.has(asset)) return true;
  try {
    const { prepareArchitectureGeometry } = await import("./architecture-prepare.js");
    return await prepareArchitectureGeometry(asset, options, preparedArchitecture, {
      source: sourceMesh(asset),
      treeHeight: ARCHITECTURE.treeHeight,
      smoothTreeNormalSteps,
    });
  } catch {
    return false;
  }
}

function takePreparedArchitecture(asset, role) {
  const record = preparedArchitecture.get(asset);
  if (record?.role !== role) return null;
  preparedArchitecture.delete(asset);
  record.detach();
  return record;
}

// On high an edge pixel's samples can lie on a twig its centre misses. Shaded at the centre the twig is
// read past its own rim, where its normal runs on: beads of light and dark along every thin
// branch. A centroid varying is read inside the samples covered; without samples (balanced, lean,
// low) that is the centre, as ever.
export function shadeInside(shader) {
  const centroid = (way) =>
    `#if __VERSION__ >= 300\n#undef varying\n#define varying centroid ${way}\n#endif\n`;
  shader.vertexShader = centroid("out") + shader.vertexShader;
  shader.fragmentShader = centroid("in") + shader.fragmentShader;
}

// textGuard: the ground's createSlateContacts() uniforms, for the bark's guards
// beside Contact (BARK_TEXT_LIGHTS) and, by the shot's shares, its glints behind
// the name and intro (BARK_TEXT_GLINT); the tree takes these, the rocks their
// own light guard. The exported legacy rim expression is no longer injected.
export function materialFor(asset, anisotropy, role, textGuard = null) {
  const material = sourceMesh(asset).material.clone();
  const profile = MATERIAL_PROFILES[role] || {};
  try {
    material.color?.setHex(profile.color ?? 0xffffff);
    material.metalness = 0;
    // Metalness 0 reads nothing from a metalness map: dropping it saves its sample.
    material.metalnessMap = null;
    material.roughness = profile.roughness ?? 0.94;
    material.emissive.setHex(profile.emissive ?? 0);
    material.emissiveIntensity = 0;
    material.emissiveMap = null;
    material.vertexColors = false;
    // Retain the tree map's variation within a matte range. The rocks have no
    // roughness map: keep their scalar direct rather than lifting it. Compress
    // bright baked edge detail in linear color without repainting maps.
    const roughnessFloor = profile.roughnessFloor ?? 0.86;
    const roughnessCeiling = profile.roughnessCeiling ?? 1;
    const directRoughness = role === "rock" && !material.roughnessMap;
    const roughnessFragment =
      "#include <roughnessmap_fragment>" +
      (directRoughness
        ? ""
        : `\nroughnessFactor = mix(${roughnessFloor.toFixed(3)}, ${roughnessCeiling.toFixed(3)}, roughnessFactor);`) +
      (role === "tree"
        ? `\nfloat babelWet = babelFilm*(1.0-smoothstep(${WET_BARK.band[0].toFixed(2)}, ${WET_BARK.band[1].toFixed(2)}, babelLocal.y));\nroughnessFactor = mix(roughnessFactor, ${WET_BARK.roughness.toFixed(2)}, babelWet);\nfloat babelMud = babelFilm*(1.0-smoothstep(${WET_BARK.mud[0].toFixed(2)}, ${WET_BARK.mud[1].toFixed(2)}, babelLocal.y));\nroughnessFactor = mix(roughnessFactor, ${WET_BARK.mudRoughness.toFixed(2)}, babelMud);
roughnessFactor = mix(roughnessFactor, ${ROOT_MOSS.roughness.toFixed(2)}, babelMoss);`
        : "");
    const guarded = role === "tree" && Boolean(textGuard);
    const stoneGuarded = role === "rock" && Boolean(textGuard);
    const uniforms = {
      babelHighlights: { value: profile.highlights ?? 0 },
      babelFilm: { value: 0 },
      babelEnvironment: { value: new Vector3(1, 0, 0) },
    };
    material.userData.babelGrade = { role, uniforms };
    material.customProgramCacheKey = () =>
      `babel-estate-material-v16-${role}-${roughnessFloor}-${roughnessCeiling}-${directRoughness}${guarded || stoneGuarded ? "-text" : ""}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      if (role === "tree") {
        Object.assign(shader.uniforms, {
          babelBreeze: TREE_BREEZE,
          babelKeyDir: SHOT_KEY.babelKeyDir,
        });
        shadeInside(shader);
      }
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nvarying vec3 babelLocal;\nvarying vec3 babelLocalN;${role === "tree" ? "\nuniform vec4 babelBreeze;\nuniform vec3 babelKeyDir;" : ""}`,
        )
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nbabelLocal = position;\nbabelLocalN = objectNormal;",
        );
      if (role === "tree")
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <project_vertex>",
            `vec3 babelRest = transformed;\n${SWAY_VERTEX}` +
              "\n#include <project_vertex>\ntransformed = babelRest;",
          )
          .replace(
            "#include <beginnormal_vertex>",
            `#include <beginnormal_vertex>\n${GROOVE_NORMAL}`,
          )
          .replace("#include <shadowmap_vertex>", `#include <shadowmap_vertex>\n${GROOVE_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float babelHighlights;
          uniform float babelFilm;
          uniform vec3 babelEnvironment;
          varying vec3 babelLocal;
          varying vec3 babelLocalN;
          ${role === "tree" ? ROOT_MOSS_GLSL : ""}`,
        )
        // The role's share of the flat ambient and of the sky's light; without an
        // environment (the film off, or a failed capture) the ambient stays whole.
        .replace(
          "#include <lights_fragment_maps>",
          `#include <lights_fragment_maps>
          #ifdef USE_ENVMAP
          irradiance *= babelEnvironment.x;
          iblIrradiance *= babelEnvironment.y;
          radiance *= babelEnvironment.z;
          #endif`,
        )
        .replace("#include <roughnessmap_fragment>", roughnessFragment)
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          float babelLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb *= 1.0 - babelHighlights * smoothstep(0.30, 0.85, babelLuma);
          ${role === "rock" ? "diffuseColor.rgb *= mix(.62, 1., smoothstep(.1, .5, babelLocal.y));" : ""}
          ${
            role === "tree"
              ? `diffuseColor.rgb *= mix(vec3(1.0), vec3(${WET_BARK.mudTone.map((v) => v.toFixed(2)).join(", ")}), babelFilm*(1.0-smoothstep(${WET_BARK.mud[0].toFixed(2)}, ${WET_BARK.mud[1].toFixed(2)}, babelLocal.y)));
${ROOT_MOSS_MAP}
diffuseColor.rgb *= mix(vec3(1.0), ${grooveVec(BARK_TONE.tint)}, babelFilm*smoothstep(${BARK_TONE.from.map((v) => v.toFixed(2)).join(", ")}, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))));`
              : ""
          }`,
        );
      // The bark's edges (BARK_EDGE); without the environment, the wet bark's faint
      // grazing sheen.
      if (role === "tree")
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>\n${BARK_EDGE_ROUGHNESS}`,
          )
          .replace(
            "#include <lights_fragment_end>",
            `#include <lights_fragment_end>
          #if defined( USE_FOG ) && !defined( USE_ENVMAP )
          reflectedLight.indirectSpecular += fogColor*(babelWet*${WET_BARK.sheen.toFixed(2)}*pow(1.0-saturate(dot(geometryNormal, geometryViewDir)), 3.0));
          #endif`,
          );
      if (guarded || stoneGuarded) {
        const mood = guarded ? "babelGlint" : "babelStone";
        Object.assign(shader.uniforms, {
          slateText: textGuard.slateText,
          slateAbout: textGuard.slateAbout,
          slateAspect: textGuard.slateAspect,
          [mood]: guarded ? GLINT_MOOD : STONE_MOOD,
        });
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec4 vSlateClip;")
          .replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nvSlateClip = gl_Position;",
          );
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <common>",
          () =>
            `#include <common>\nvarying vec4 vSlateClip;\nuniform float ${mood};\n${SLATE_TEXT_GUARD}`,
        );
      }
      if (guarded)
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <lights_fragment_begin>",
            () => `#include <lights_fragment_begin>\n${BARK_TEXT_LIGHTS}`,
          )
          .replace(
            "#include <lights_fragment_end>",
            () => `#include <lights_fragment_end>\n${BARK_TEXT_GLINT}`,
          );
      // The stones' lamplight behind the name and intro (ROCK_TEXT_LIGHTS).
      if (stoneGuarded)
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_end>",
          () => `#include <lights_fragment_end>\n${ROCK_TEXT_LIGHTS}`,
        );
    };
    if (material.normalScale && profile.normalScale) {
      material.normalScale.set(profile.normalScale, profile.normalScale);
    }
    for (const value of Object.values(material)) {
      if (value?.isTexture) value.anisotropy = anisotropy;
    }
    // A lightning flash after the lights (film-light.js flashHook(), the sky's
    // share as the role's own), then the
    // drifting mist after the fog (drifting-mist.js): the tree and the rocks.
    flashHook(material, {
      sky: "babelEnvironment.x",
      ...(role === "tree" && { limit: BARK_LIMIT_GLSL }),
    });
    return mistHook(material);
  } catch (error) {
    material.dispose();
    throw error;
  }
}

// textGuard: the ground's createSlateContacts() uniforms (materialFor()).
export function createTreeArchitecture({
  asset,
  groundHeight,
  anisotropy = 4,
  anchor = [58, 38],
  textGuard = null,
}) {
  const root = new Group();
  root.name = "supplied-meshy-tree";
  const [treeX, treeZ] = anchor;
  root.position.set(treeX, groundHeight(treeX, treeZ), treeZ);
  const geometries = new Set();
  const materials = new Set();
  const ownGeometry = (geometry) => {
    geometries.add(geometry);
    return geometry;
  };
  const ownMaterial = (material) => {
    materials.add(material);
    return material;
  };
  let disposed = false;
  const dispose = () => {
    if (disposed) return false;
    disposed = true;
    root.removeFromParent();
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    geometries.clear();
    materials.clear();
    return true;
  };
  try {
    const prepared = takePreparedArchitecture(asset, "tree");
    let geometry;
    if (prepared) geometry = ownGeometry(prepared.geometry);
    else {
      const source = sourceMesh(asset);
      geometry = ownGeometry(editableGeometry(source.geometry));
      geometry.applyMatrix4(source.matrixWorld);
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      const height = bounds.max.y - bounds.min.y;
      if (!Number.isFinite(height) || height <= 0) throw new Error("Tree asset has empty bounds.");
      const scale = ARCHITECTURE.treeHeight / height;
      geometry.translate(0, -bounds.min.y, 0);
      geometry.scale(scale, scale, scale);
      geometry.computeBoundingSphere();
    }
    const material = ownMaterial(materialFor(asset, anisotropy, "tree", textGuard));
    const tree = new Mesh(geometry, material);
    tree.name = "meshy-tree";
    tree.castShadow = tree.receiveShadow = true;
    root.add(tree);
    const normalAttribute = geometry.attributes.normal;
    const originalNormals = prepared?.originalNormals ?? normalAttribute.array.slice(),
      softenedNormals = prepared?.softenedNormals ?? smoothTreeNormals(geometry).array;
    const lantern = new Group();
    lantern.name = "tree-lantern";
    const direction = new Vector3(ESTATE.watch.x - treeX, 0, ESTATE.watch.z - treeZ).normalize();
    lantern.position.copy(direction.multiplyScalar(ESTATE.lantern.offset));
    lantern.position.y =
      groundHeight(treeX + lantern.position.x, treeZ + lantern.position.z) - root.position.y;
    // Iron post lantern, authored 2.48 units tall: foot, post, tray, four
    // stiles, top plate, pyramid cap and finial ring merge into one frame. The
    // candle flame is the emitter, seen through four tinted glass panes.
    const frameMaterial = ownMaterial(
      flashHook(
        mistHook(new MeshStandardMaterial({ color: 0x45413d, roughness: 0.84, metalness: 0.38 })),
      ),
    );
    const frameParts = [];
    let frameGeometry;
    try {
      const part = (shape, x, y, z, yaw = 0) => {
        shape.rotateY(yaw);
        shape.translate(x, y, z);
        frameParts.push(shape);
      };
      part(new CylinderGeometry(0.17, 0.21, 0.08, 10), 0, 0.04, 0);
      part(new CylinderGeometry(0.05, 0.07, 1.2, 8), 0, 0.64, 0);
      part(new BoxGeometry(0.74, 0.07, 0.74), 0, 1.265, 0);
      for (const x of [-0.31, 0.31])
        for (const z of [-0.31, 0.31]) part(new BoxGeometry(0.055, 0.7, 0.055), x, 1.65, z);
      part(new BoxGeometry(0.78, 0.05, 0.78), 0, 2.025, 0);
      part(new CylinderGeometry(0.03, 0.5, 0.27, 4), 0, 2.185, 0, Math.PI / 4);
      part(new TorusGeometry(0.06, 0.016, 6, 12), 0, 2.4, 0);
      frameGeometry = mergeGeometries(frameParts, false);
      if (!frameGeometry) throw new Error("Lantern frame cannot be merged.");
      ownGeometry(frameGeometry);
    } finally {
      frameParts.forEach((item) => item.dispose());
    }
    const frame = new Mesh(frameGeometry, frameMaterial);
    frame.name = "lantern-frame";
    lantern.add(frame);
    const glassMaterial = ownMaterial(
      new MeshStandardMaterial({
        color: 0xb7c9d0,
        emissive: 0xffb562,
        emissiveIntensity: 0.3,
        roughness: 0.72,
        metalness: 0,
        transparent: true,
        opacity: 0.065,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    const paneGeometry = ownGeometry(new BoxGeometry(0.6, 0.66, 0.02));
    for (const [x, z, yaw] of [
      [0, 0.31, 0],
      [0, -0.31, 0],
      [0.31, 0, Math.PI / 2],
      [-0.31, 0, Math.PI / 2],
    ]) {
      const pane = new Mesh(paneGeometry, glassMaterial);
      pane.name = "lantern-glass";
      pane.position.set(x, 1.65, z);
      pane.rotation.y = yaw;
      lantern.add(pane);
    }
    const candle = new Mesh(
      ownGeometry(new CylinderGeometry(0.06, 0.065, 0.3, 8)),
      ownMaterial(
        flashHook(mistHook(new MeshStandardMaterial({ color: 0xe9dcbc, roughness: 0.85 }))),
      ),
    );
    candle.name = "lantern-candle";
    candle.position.y = 1.45;
    lantern.add(candle);
    const glowGeometry = ownGeometry(new SphereGeometry(0.04, 12, 12));
    const glowMaterial = ownMaterial(
      new MeshStandardMaterial({
        color: 0xffcf82,
        emissive: 0xffa640,
        emissiveIntensity: 2.0,
        roughness: 1,
      }),
    );
    const glow = new Mesh(glowGeometry, glowMaterial);
    glow.name = "lantern-flame";
    glow.scale.set(0.82, 2.0, 0.82);
    glow.position.y = 1.665;
    lantern.add(glow);
    const light = new PointLight(0xffbe72, TREE_LANTERN_INTENSITY, 23, 1.45);
    light.name = "tree-lantern-light";
    light.position.y = 1.665;
    light.castShadow = false;
    lantern.add(light);
    // The lens's anamorphic streak across the flame (film only), riding on the
    // practical, so it follows the supplied lantern's flame and its flicker. A
    // billboard drawn `near` units toward the lens, clear of the lantern's own
    // glass and cage, yet still behind any root in front.
    const streakUniforms = { uStrength: { value: 0 } };
    const streak = new Mesh(
      ownGeometry(new PlaneGeometry(1, 1)),
      ownMaterial(
        new ShaderMaterial({
          name: "LanternStreak",
          uniforms: streakUniforms,
          vertexShader: `varying vec2 vUv;
void main(){
vUv=uv*2.-1.;
vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.);
mv.xy+=position.xy*vec2(${FLAME_STREAK.length.toFixed(2)},${FLAME_STREAK.height.toFixed(2)});
mv.xyz+=normalize(-mv.xyz)*${FLAME_STREAK.near.toFixed(2)};
gl_Position=projectionMatrix*mv;
}`,
          fragmentShader: `uniform float uStrength;
varying vec2 vUv;
void main(){
float x=abs(vUv.x), y=abs(vUv.y);
float line=exp(-y*y*30.)*(.7*exp(-x*3.6)+.5*exp(-x*x*45.))*(1.-smoothstep(.8,1.,x));
gl_FragColor=vec4(vec3(1.,.66,.34)*line*uStrength,1.);
}`,
          // Added light that keeps the film's depth layer in alpha.
          blending: CustomBlending,
          blendSrc: SrcAlphaFactor,
          blendDst: OneFactor,
          blendSrcAlpha: ZeroFactor,
          blendDstAlpha: OneFactor,
          depthWrite: false,
          transparent: true,
          fog: false,
        }),
      ),
    );
    streak.name = "lantern-streak";
    streak.frustumCulled = false;
    streak.renderOrder = 5;
    streak.userData.excludeFromShot = true;
    light.add(streak);
    root.add(lantern);
    const fillLight = new PointLight(0xffd49a, TREE_FILL_INTENSITY, 30, 1.25);
    fillLight.name = "tree-fill-light";
    fillLight.position.set(-3.8, ARCHITECTURE.treeHeight * 0.42, -2.5);
    fillLight.castShadow = false;
    root.add(fillLight);
    let film = false,
      currentProfile = {},
      savedDistance = light.distance,
      savedDecay = light.decay;
    let lanternBaseIntensity = TREE_LANTERN_INTENSITY,
      lanternFlicker = 1;
    const originalLampColor = light.color.clone();
    function applyTreeLighting() {
      const intensityScale = currentProfile.lighting?.practicalIntensityScale ?? 1;
      lanternBaseIntensity =
        (film ? LANTERN_REACH.intensity : TREE_LANTERN_INTENSITY) * intensityScale;
      light.intensity = lanternBaseIntensity * lanternFlicker * (film ? LANTERN_MOOD.value : 1);
      streakUniforms.uStrength.value = film
        ? FLAME_STREAK.strength * lanternFlicker * LANTERN_MOOD.value
        : 0;
      fillLight.intensity = TREE_FILL_INTENSITY * intensityScale;
      // In film the moon, the sky and the lantern light the tree: the crown fill
      // stands where no light is, so it goes.
      fillLight.visible = !film;
      glowMaterial.emissiveIntensity = film ? 1.35 : 2;
      glassMaterial.emissiveIntensity = film ? 0.018 : 0.3;
      light.color.copy(originalLampColor);
      if (film) light.color.setRGB(...FILM_LIGHT.candle);
      applyFilmGrade(material, film);
      normalAttribute.array.set(film ? softenedNormals : originalNormals);
      normalAttribute.needsUpdate = true;
      if (film) {
        light.distance = LANTERN_REACH.distance;
        light.decay = LANTERN_REACH.decay;
      }
    }
    return {
      root,
      light,
      fillLight,
      // Per-frame flicker changes only the existing practical. Reapplying the
      // whole tree treatment here would upload its normals every frame.
      // Reapplies the lantern's mood (film-light.js LANTERN_MOOD) at the
      // current flicker, for a lantern with no flame module driving it.
      refreshLantern() {
        if (disposed) return;
        light.intensity = lanternBaseIntensity * lanternFlicker * (film ? LANTERN_MOOD.value : 1);
        streakUniforms.uStrength.value = film
          ? FLAME_STREAK.strength * lanternFlicker * LANTERN_MOOD.value
          : 0;
      },
      setLanternFlicker(value = 1) {
        if (disposed) return;
        lanternFlicker = Math.max(0.88, Math.min(1.12, Number.isFinite(value) ? value : 1));
        light.intensity = lanternBaseIntensity * lanternFlicker * (film ? LANTERN_MOOD.value : 1);
        streakUniforms.uStrength.value = film
          ? FLAME_STREAK.strength * lanternFlicker * LANTERN_MOOD.value
          : 0;
      },
      setFilmTreatment(active) {
        const next = Boolean(active);
        if (disposed || next === film) return;
        if (next) {
          savedDistance = light.distance;
          savedDecay = light.decay;
        }
        film = next;
        if (!film) {
          light.distance = savedDistance;
          light.decay = savedDecay;
        }
        applyTreeLighting();
      },
      applyQuality(profile = {}) {
        currentProfile = profile;
        applyTreeLighting();
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
