import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  ConstantAlphaFactor,
  CustomBlending,
  DoubleSide,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
} from "three";
import {
  COAST_ALBEDO,
  COAST_DETAIL,
  createCoastAlbedo,
  createCoastDetail,
  loadCoastImage,
} from "./coast-detail.js";
import {
  BEACH,
  beachFrameGlsl,
  beachGeometry,
  beachGroundGlsl,
  beachRunGlsl,
  foamGlsl,
} from "./coast-beach.js";
import { coastRockStub, createCoastRock, loadCoastRock } from "./coast-rock.js";
import { createSplashes } from "./coast-splash.js";
import {
  COAST_SHELF,
  coastBankSteps,
  coastRiverBox,
  coastRiverFragment,
  coastRiverSteps,
  coastRiverVertex,
  coastShelfFragment,
  coastShelfSteps,
  coastShelfVertex,
  LAND_EVENING,
  landGlsl,
  lipDipGlsl,
} from "./coast-river.js";
import { createCoastWater, loadCoastWater } from "./coast-water.js";
import {
  FORM,
  fallsFlowGeometry,
  fallsFootGeometry,
  fallsRunGeometry,
  flowGlsl,
  flowShadeGlsl,
  flowSkinGlsl,
  flowVertexGlsl,
  footGlsl,
  footVertexGlsl,
  landingGlsl,
  wetStoneGlsl,
} from "./falls-flow.js";
import { SEA_WAVES, waveMotion } from "./sea-waves.js";
import { drain } from "./steps.js";

// The sea beyond the fault. Only terrain-build.js imports this module, so it
// ships in the terrain's lazy chunk and lands with the film terrain
// (settleRoots()). Its optional data-map owner is lazy too; what it shares
// with the entry is restated here (test/ocean.test.mjs holds it equal) or lent in
// (createSea()'s and createCliff()'s `lib`).
//
// The owner's pick of 2026-10-17: "as if the earth violently broke open giving
// way to endless ocean". North-east of the estate the land ends at a fault, a
// broken line of tall cliffs above an open sea that runs to the horizon (the
// far plain stops there, hill-silhouette.js OPEN_SEA). The fault
// is one analytic signed distance, positive inland and about one unit per unit
// across it (coastDistance(), and seaCoast() in GLSL, written from the same
// terms): the terrain falls away past it (coastLand()), the cliff follows it
// (createCliff(), with the stacks off it), the sea's surf breaks at its foot
// (createSea()) and the river pours over it (riverFalls(), createFalls()).

const glsl = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(5)));
const glslVec = (...values) => `vec${values.length}(${values.map(glsl).join(",")})`;
const RAD = Math.PI / 180;

// The fault: the sea lies past `offset` units out along `bearing` (atan2(z, x),
// degrees, as the estate's own), the line broken into headlands and bays by
// `waves` [wavelength along it, amount, phase] and torn by `breaks`
// [wavelength, depth, phase]: fractures that cut sharp V-shaped bays inland
// between headlands (|sin| cusps).
export const COAST = Object.freeze({
  bearing: 60,
  offset: 120,
  waves: Object.freeze([
    Object.freeze([131, 9, 0.6]),
    Object.freeze([59, 4.5, 2.1]),
    Object.freeze([26, 2.2, 0.9]),
    Object.freeze([10.5, 1, 1.7]),
  ]),
  breaks: Object.freeze([Object.freeze([97, 11, 1.3]), Object.freeze([41, 5, 0.2])]),
});
const [NX, NZ] = [Math.cos(COAST.bearing * RAD), Math.sin(COAST.bearing * RAD)];
const [TX, TZ] = [-NZ, NX];
// How sharply a fracture's slope turns through its cusp (its smooth sign's width, squared).
const CUSP = 0.01;
// The line's offset and its slope along the shore at s (the along-shore coordinate).
function wobble(s) {
  let w = 0,
    dw = 0;
  for (const [length, amount, phase] of COAST.waves) {
    const k = (2 * Math.PI) / length;
    w += amount * Math.sin(k * s + phase);
    dw += amount * k * Math.cos(k * s + phase);
  }
  // A fracture: the line pulled inland most at each cusp (the bay's apex). Its
  // slope turns through the cusp over a few units (a smooth sign, CUSP), so the
  // distance's normalisation, and the distance off the line, never jump there.
  for (const [length, depth, phase] of COAST.breaks) {
    const k = Math.PI / length,
      v = Math.sin(k * s + phase);
    w += depth * (Math.abs(v) - 0.637);
    dw += (depth * k * Math.cos(k * s + phase) * v) / Math.sqrt(v * v + CUSP);
  }
  return [w, dw];
}

// The signed distance from the fault at world x/z: positive inland, negative
// out at sea, about one unit per unit near it.
export function coastDistance(x, z) {
  const [w, dw] = wobble(x * TX + z * TZ);
  return (COAST.offset - (x * NX + z * NZ) + w) / Math.sqrt(1 + dw * dw);
}
// The same in GLSL: float seaCoast(vec2 p).
export function coastGlsl() {
  // Six decimals: the far ends of the line, 250 units along, keep their phase.
  const glsl = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6))),
    glslVec = (...values) => `vec${values.length}(${values.map(glsl).join(",")})`;
  let w = "0.",
    dw = "0.";
  for (const [length, amount, phase] of COAST.waves) {
    const k = (2 * Math.PI) / length;
    w += `+${glsl(amount)}*sin(${glsl(k)}*s+${glsl(phase)})`;
    dw += `+${glsl(amount * k)}*cos(${glsl(k)}*s+${glsl(phase)})`;
  }
  const breaks = COAST.breaks.map(
    ([length, , phase], i) => `v${i}=sin(${glsl(Math.PI / length)}*s+${glsl(phase)})`,
  );
  COAST.breaks.forEach(([length, depth, phase], i) => {
    const k = Math.PI / length;
    w += `+${glsl(depth)}*(abs(v${i})-.637)`;
    dw += `+${glsl(depth * k)}*cos(${glsl(k)}*s+${glsl(phase)})*v${i}*inversesqrt(v${i}*v${i}+${glsl(CUSP)})`;
  });
  return `float seaCoast(vec2 p){float s=dot(p,${glslVec(TX, TZ)}),${breaks.join(",")},w=${w},dw=${dw};return (${glsl(COAST.offset)}-dot(p,${glslVec(NX, NZ)})+w)/sqrt(1.+dw*dw);}`;
}

// The land at the fault. Inland of `drop` the plain is as it was; past it the
// ground falls straight to `deep` (under the sea, out of sight behind the
// cliff). The cliff's rock shelf covers the plain's last `shelf` units, at
// least the drop and a coarse cell's diagonal (terrain-build.js: 3 units), so
// no triangle across the grid's step shows. Foothills fade out over `hills`
// inland of the shelf.
export const SHORE = Object.freeze({ drop: 3.5, deep: -24, hills: 30, shelf: 8 });
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// The land's height at distance d from the fault, given its height h inland.
export const coastLand = (d, h) => (d >= SHORE.drop ? h : SHORE.deep);
// How much of the foothills stands at distance d from the fault.
export const landFactor = (d) => smooth(SHORE.shelf, SHORE.shelf + SHORE.hills, d);

// The sea. level: its height in the estate's frame (the plain stands at 1.25,
// so the cliffs rise about 13 above it). radius: the disc's rim about the lens
// (the ranges draw behind it, at the camera's far plane, 450); rings and segments: its mesh,
// spaced geometrically from `first`. swell: [wavelength, amount, heading
// (degrees)] of the long waves that heave the mesh. chop: the wind's waves, on the normals only,
// from the wave map (sea-waves.js) laid down several times over ([feet across, slope, heading];
// `fine`: the high tier's two more), each wave at its own true speed; each laying fades where its
// waves fall under a pixel (`fades`, in the map's mips), its slope turning to roughness. swell: the
// share of the long waves' own slope that shows (the map gives them groups and ends); broad: how
// many of the layings bend the cliffs' image; calm: how much of the rest's slope sways it; lanes:
// the chop's strength (its variance) in a slick and in a gust; edge: how far, in feet, the waves
// bend a shadow's edge across them; coast: how much stronger (in variance) they stand in the coast's
// own shots, whose sea lies near. rough: a calm surface's own roughness. mirror: how far the
// waves' spread softens the cliffs' image in the water. body: the deep water's albedo (the share of
// the light it takes that it scatters back up); turbid: the clouded water's by
// the rock, out to turbidReach. sky, f0, knee: the river's mirror (terrain-build.js
// PUDDLE_MIRROR, at half its gain: a whole open sea at the river's would
// outshine the sky it mirrors); horizon: how far its sky is lifted where it is
// read (the open sea's horizon has no ranges to mirror). mask: how far the
// slopes a pixel holds lean toward the eye where it grazes (in their spread).
// glitter: the key's highlight: its gain, roughness floor (alpha: a facet's own, so it glints in
// broken points rather than a sheen), how much steeper its facets stand than the mirror's (facet: the waves' dark
// backs then cut through its road) and knee, and how
// far it widens where the surface's normal turns within a pixel (aa, at most
// aaMax of variance), so the ripples glint as fine sparkle, never flat tiles; sun: a low
// sun's own knee, taken as the key sinks between the two heights (its direction's y), so its
// road lies bright on the water where the high key's glints stay quiet. graze: how far the
// mirror blurs toward the horizon, where the ripples lie under a pixel and turn to sheen air: the one air over the water and the rock
// (coastAir()), of the horizon's light (film-light.js HORIZON_AIR_UNIFORM): the most it covers,
// the distance it gathers over, and low: the haze on the water, [its density there, the height
// it thins by], gone 6 to 10 units up; rock: the haze more on the stacks in the shots that look
// out to them from inland, so they stand soft against the sea; warmth: how much of that light's colour it keeps, so no
// water stands redder than its sky. shaded: the scattered light shaded water keeps. surf:
// the white water at the cliffs' foot, struck by the swell itself (seaSurge()):
// how far out it reaches; the swell heights at the rock (`sets`, the first
// swell's crest with the second's height then: groups of bigger and smaller
// breakers) over which a crest goes from `low` of a burst to a full one; `lag`,
// the seconds its white water takes to fall back down the rock after the crest
// strikes; `burst`, how far out it bursts; the backwash's speed carrying it out
// (`back`, units a second) and the seconds it takes to thin (`fade`); how much
// of the foot breaks at once (`cover`, in `cell`-unit patches), its albedo
// (moonlit white water) and its far mean; strewn: the foam earlier breakers left on the water in the
// coast's shots, how far from a stack and from the cliffs' foot it drifts, and its cover, seen along the water and
// from above (Over the fault). rim: past `from` of the radius the
// rim rises so any eye sees the sea out to `slope` below eye level (the open
// horizon), and the swell dies away with it, so the horizon is a straight line.
// margin: how far inland of its edge the sea still mirrors the rock. text: how much of
// the foam keeps behind the text (as the stream's); shade: how much of the mirror and the
// sun's road does (the frame's own knee, postprocess.js TEXT_KNEE, holds the text's 5:1).
// words: how far about the words the sun's path goes out in an upright frame (pathOffWords()).
// colour: the share of the sky's colour its mirror keeps.
export const SEA = Object.freeze({
  level: -12,
  radius: 330,
  rings: 64,
  segments: 160,
  first: 1.5,
  swell: Object.freeze([Object.freeze([64, 0.3, 230]), Object.freeze([41, 0.18, 205])]),
  chop: Object.freeze({
    layers: Object.freeze([
      Object.freeze([430, 0.03, 229]),
      Object.freeze([97, 0.045, 217]),
      Object.freeze([23, 0.05, 243]),
    ]),
    fine: Object.freeze([Object.freeze([5.3, 0.045, 222]), Object.freeze([51, 0.03, 266])]),
    swell: 0.5,
    broad: 2,
    fades: Object.freeze([1.6, 6.1]),
    lanes: Object.freeze([0.4, 1.45]),
    calm: 0.5,
    coast: 1.9,
    edge: 4,
  }),
  mirror: 0.5,
  rough: 0.03,
  body: Object.freeze([0.008, 0.02, 0.045]),
  // The same in the coast's shots, and how far a wave's slope toward the sun lights it there.
  violet: Object.freeze([0.03, 0.025, 0.05]),
  swelling: 7,
  turbid: Object.freeze([0.012, 0.021, 0.021]),
  turbidReach: Object.freeze([1, 13]),
  // The sky's share in the coast's shots, near the eye and far off.
  dusk: Object.freeze([Object.freeze([0.2, 0.2, 0.37]), Object.freeze([0.3, 0.3, 0.54])]),
  shaded: 0.4,
  // How far out from a stack's waterline its foot stands in its own shadow, fading all the way.
  foot: Object.freeze([0, 1.6]),
  sky: 2,
  f0: 0.02,
  knee: 0.5,
  horizon: 0.08,
  mask: 0.8,
  glitter: Object.freeze({
    gain: 0.6,
    alpha: 0.05,
    facet: 1.6,
    knee: 2.1,
    sun: Object.freeze({
      gain: 2.2,
      knee: 1.6,
      height: Object.freeze([0.1, 0.3]),
      tint: Object.freeze([1.08, 0.95, 0.74]),
      sheen: Object.freeze([0.5, 0.06, 0.05, 0.6]),
    }),
    aa: 0.25,
    aaMax: 0.18,
  }),
  graze: 0.4,
  air: Object.freeze({
    amount: 0.9,
    distance: 4600,
    low: Object.freeze([0.016, 3.2]),
    rock: 0.0012,
    warmth: 0.5,
  }),
  surf: Object.freeze({
    reach: 9,
    sets: Object.freeze([0.12, 0.44]),
    low: 0.3,
    lag: 0.45,
    burst: 0.8,
    back: 2.2,
    fade: 1.4,
    cover: 0.55,
    cell: 14,
    albedo: 0.8,
    far: 0.45,
    strewn: Object.freeze([15, 17, 0.84, 0.66]),
  }),
  rim: Object.freeze({ from: 0.55, slope: 0.0025 }),
  margin: 2,
  text: 0.9,
  shade: 0.35,
  words: 0.42,
  colour: 0.72,
});
// In an upright frame Over the fault's words stand over the sun's path on the sea. There the path
// goes out toward them (SEA.words, wider than the frame's own knee reaches) and leaves the dark waves:
// held under the knee instead, it lay behind the name as one flat pale patch.
const pathOffWords = (sea = SEA) =>
  `if(coastUpright>0.){float off=1.-slateBehind(slateText,vSlateClip.xy/vSlateClip.w*.5+.5,${glsl(sea.words)});off*=off;glit*=mix(1.,off*off,coastUpright);}`;

// Restated from the entry (ocean.test.mjs holds them equal): depth-layers.js
// DEPTH_LAYER.ground.
export const SEA_SHARED = Object.freeze({ layer: "0.6667" });

// The lens-riding disc: a centre and `rings` rings of `segments` points.
export function seaGeometry(sea = SEA) {
  const { rings, segments, first, radius } = sea,
    q = (radius / first) ** (1 / (rings - 1));
  const positions = new Float32Array((1 + rings * segments) * 3);
  for (let ring = 0; ring < rings; ring++) {
    const r = first * q ** ring;
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * 2 * Math.PI,
        i = 1 + ring * segments + s;
      positions[i * 3] = r * Math.cos(a);
      positions[i * 3 + 2] = r * Math.sin(a);
    }
  }
  const indices = new Uint16Array((segments + (rings - 1) * segments * 2) * 3);
  let k = 0;
  for (let s = 0; s < segments; s++) {
    indices[k++] = 0;
    indices[k++] = 1 + ((s + 1) % segments);
    indices[k++] = 1 + s;
  }
  for (let ring = 0; ring < rings - 1; ring++)
    for (let s = 0; s < segments; s++) {
      const a = 1 + ring * segments + s,
        b = 1 + ring * segments + ((s + 1) % segments),
        c = a + segments,
        d = b + segments;
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = c;
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}

// Waves as GLSL terms: unit heading, wavenumber and deep-water frequency (at
// the estate's scale, about 3.28 units a metre: g 32.2).
const waveTerms = (list) =>
  list.map(([length, amount, heading]) => ({
    k: (2 * Math.PI) / length,
    a: amount,
    d: [Math.cos(heading * RAD), Math.sin(heading * RAD)],
    w: Math.sqrt((32.2 * 2 * Math.PI) / length),
    length,
  }));

// The water's pictures (coast-water.js loads them after the reveal), shared by the sea, the beach,
// the cliffs and the falls. Until they come, or without them, the sea lies calm and plain, with no
// white water, no beach and no falling sheet (on: 1 once they are here).
export const WATER_MAPS = Object.freeze(
  Object.fromEntries(
    [
      "waves",
      "flow",
      "foot",
      "foam",
      "sand",
      "ground",
      "lay",
      "grit",
      "burst",
      "river",
      "riverRun",
      "slabs",
    ].map((name) => [name, { value: null }]),
  ),
);
export const WATER_ON = { value: 0 };

// Shared GLSL: the hash and value noise with derivatives; the environment
// (seaEnv(), its CubeUV radiance, or a plain night where there is none) and
// seaLight(), the scene's own lights as uniforms (lighting()).
const NOISE_GLSL = `float seaHash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 seaNoiseD(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f),du=6.*f*(1.-f);float a=seaHash(i),b=seaHash(i+vec2(1,0)),c=seaHash(i+vec2(0,1)),d=seaHash(i+1.),k=a-b-c+d;return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,du*(vec2(b-a,c-a)+k*u.yx));}
float seaNoise(vec2 p){return seaNoiseD(p).x;}`;
// Smooth 2D simplex noise with its gradient (x: value, yz: d/dp), named `name`
// over the hash `hash`: its lattice gradients turn by `a` radians, each corner
// at its own rate (flow noise), so its pattern evolves in place rather than
// sliding; unlike the value noise it has no lattice-aligned flat lines or
// creases, which a mirror shows as square tiles.
export const flowNoiseGlsl = (name, hash) => `vec3 ${name}(vec2 p,float a){
vec2 i=floor(p+dot(p,vec2(.3660254))),x0=p-i+dot(i,vec2(.2113249)),o=x0.x>x0.y?vec2(1.,0.):vec2(0.,1.),x1=x0-o+.2113249,x2=x0-.5773503;
vec3 h=vec3(${hash}(i),${hash}(i+o),${hash}(i+1.)),r=h*6.2831853+a*(h-.5)*4.;
vec2 g0=vec2(cos(r.x),sin(r.x)),g1=vec2(cos(r.y),sin(r.y)),g2=vec2(cos(r.z),sin(r.z));
vec3 t=max(.5-vec3(dot(x0,x0),dot(x1,x1),dot(x2,x2)),0.),t2=t*t,t4=t2*t2,gx=vec3(dot(g0,x0),dot(g1,x1),dot(g2,x2)),m=-8.*t2*t*gx;
return 70.*vec3(dot(t4,gx),m.x*x0+m.y*x1+m.z*x2+t4.x*g0+t4.y*g1+t4.z*g2);}`;
// The flow noise's RMS gradient per lattice unit (coast-water.test.mjs measures it).
export const FLOW_RMS = 2.571;
// The moon's shadow on the coast: its key's own shadow map (rendering.js, lent
// per draw by lighting()), in which the cliffs and the stacks cast. bias: the
// depth a lit surface may stand behind its stored depth (a share of the map's
// depth range); normal: how far along its normal a point is looked up (world
// units); edge: the share of the map in from its edge over which the shadow
// fades in, so no line marks where the map ends.
export const COAST_SHADOW = Object.freeze({ bias: 0.0006, normal: 0.05, edge: 0.06 });
// seaShadow(w, n): the share of the moon reaching world point w (normal n),
// filtered over 3x3 texels with bilinear weights (16 taps), so its edges slide
// smoothly; where the corners and the middle agree (6 taps), no edge runs there.
// 1 off the map, before its near plane and where shadows are off.
// seaSun: the share the key terms take (seaDiffuse(), seaGGX()), 1 unless a
// shader sets it.
const shadowGlsl = (shadow = COAST_SHADOW) => `uniform sampler2D seaShadowMap;
uniform mat4 seaShadowMatrix;
uniform vec2 seaShadowSet;
float seaSun=1.;
float seaShadowTap(vec2 uv,float z){return step(z,dot(texture2D(seaShadowMap,uv),vec4(255./256.)/vec4(16777216.,65536.,256.,1.)));}
float seaShadowRow(vec2 uv,float z,float f,float d){return (1.-f)*seaShadowTap(uv,z)+seaShadowTap(uv+vec2(d,0.),z)+seaShadowTap(uv+vec2(2.*d,0.),z)+f*seaShadowTap(uv+vec2(3.*d,0.),z);}
float seaShadow(vec3 w,vec3 n){
if(seaShadowSet.x<.5)return 1.;
vec4 c=seaShadowMatrix*vec4(w+n*${glsl(shadow.normal)},1.);c.xyz/=c.w;
vec2 e=min(c.xy,1.-c.xy);float k=smoothstep(0.,${glsl(shadow.edge)},min(e.x,e.y))*step(c.z,1.)*step(0.,c.z);
if(k<=0.)return 1.;
float d=1./seaShadowSet.y,z=c.z-${glsl(shadow.bias)};vec2 t=c.xy/d-.5,f=fract(t),b=(floor(t)-.5)*d;
float q=seaShadowTap(b+d,z)+seaShadowTap(b+2.*d,z)+seaShadowTap(b,z)+seaShadowTap(b+3.*d,z)+seaShadowTap(b+vec2(3.*d,0.),z)+seaShadowTap(b+vec2(0.,3.*d),z);
if(q<.5||q>5.5)return mix(1.,step(3.,q),k);
return mix(1.,((1.-f.y)*seaShadowRow(b,z,f.x,d)+seaShadowRow(b+vec2(0.,d),z,f.x,d)+seaShadowRow(b+vec2(0.,2.*d),z,f.x,d)+f.y*seaShadowRow(b+vec2(0.,3.*d),z,f.x,d))/9.,k);}`;
const ENV_PARS = `#include <envmap_common_pars_fragment>
#include <cube_uv_reflection_fragment>
vec3 seaEnv(vec3 d,float r){
#ifdef USE_ENVMAP
return textureCubeUV(envMap,d,r).rgb*envMapIntensity;
#else
return mix(vec3(.062,.065,.073),vec3(.07,.085,.13),smoothstep(0.,.5,d.y));
#endif
}
uniform vec3 seaRoad,seaKey,seaKeyColor,seaFill,seaFillColor,seaAmbient,seaHemiSky,seaHemiGround,seaAir;
uniform float coastStudy;
// The coast's one air (SEA.air): the sea, the stacks, the cliffs and the falls all stand in it.
// From the lens at height a over the sea to a point at height z it gathers, in closed form, a
// haze that thins upward by low[1] units, and a faint share of the plain distance; its light
// is the horizon's own as the shot shows it, a little under the sky behind, and keeps only
// a share (SEA.air warmth) of its colour, so no water stands redder than its sky.
vec3 coastAir(vec3 c,vec3 w,float y0,float keep,float haze){
float l=length(w-cameraPosition),a=max(cameraPosition.y-y0,0.),z=max(w.y-y0,0.),dy=a-z;
float low=abs(dy)<.05?exp(-z/${glsl(SEA.air.low[1])}):${glsl(SEA.air.low[1])}*(exp(-z/${glsl(SEA.air.low[1])})-exp(-a/${glsl(SEA.air.low[1])}))/dy;
return mix(c,mix(vec3(dot(seaAir,vec3(.2126,.7152,.0722))),seaAir,${glsl(SEA.air.warmth)}),${glsl(SEA.air.amount)}*keep*(1.-exp(-l*(${glsl(SEA.air.low[0])}*low+${glsl(+(1 / SEA.air.distance).toFixed(7))}+haze))));}
${shadowGlsl()}
vec3 seaDiffuse(vec3 n){return seaKeyColor*max(dot(n,seaKey),0.)*seaSun+seaFillColor*max(dot(n,seaFill),0.)+seaAmbient+mix(seaHemiGround,seaHemiSky,.5*n.y+.5);}
// The shore's subdued diffuse response: raw scene light intensities over pi,
// without the legacy-light pi boost used by the standard materials. The
// environment remains separate, lifted by a flash.
vec3 seaLight(vec3 n,float flash){return seaDiffuse(n)/SEA_PI+seaEnv(n,1.)*(1.+flash);}
// The moon's highlight off a surface of normal N seen from E: a GGX lobe of
// roughness ag (Smith-masked) with Schlick's Fresnel from f0.
vec3 seaGGX(vec3 N,vec3 E,float ag,float f0,vec3 K){vec3 H=normalize(K+E);float nh=max(dot(N,H),0.),nl=max(dot(N,K),0.),ne=max(dot(N,E),0.),a2=ag*ag,dn=nh*nh*(a2-1.)+1.;
return seaKeyColor*seaSun*(a2/(SEA_PI*dn*dn))*(f0+(1.-f0)*pow(1.-max(dot(E,H),0.),5.))*2.*nl/(nl+sqrt(a2+(1.-a2)*nl*nl)+1e-5)*nl/(2.*(ne+sqrt(a2+(1.-a2)*ne*ne))+1e-5);}
vec3 seaGGX(vec3 N,vec3 E,float ag,float f0){return seaGGX(N,E,ag,f0,seaKey);}
// The share of light a cloud of droplets scatters through angle cos c (Henyey-Greenstein, g forward).
float seaHG(float c,float g){float d=1.+g*g-2.*g*c;return (1.-g*g)/(4.*SEA_PI*d*sqrt(d));}`;

// How high the sea stands at world x/z over its own level: the long waves, dying down over the
// beach's shallows. The sea's mesh and the water on the sand take the same, so they meet.
const swellGlsl = (sea = SEA) => `float seaSwell(vec2 p){float sw=0.;
${waveTerms(sea.swell)
  .map(
    ({ k, a, d, w }, i) =>
      `sw+=${glsl(a)}*sin(dot(${glslVec(...d)},p)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 1.7)});`,
  )
  .join("")}
vec2 q=toBeach(p);float bay=(1.-smoothstep(142.,190.,q.y))*(1.-smoothstep(26.,60.,abs(q.x+38.)));
return sw*(1.-.45*bay)+.05*bay;}`;

function seaVertex(sea) {
  return `uniform float seaTime;
varying vec3 vSeaW;
varying vec4 vSlateClip;
varying float vSeaY;
${coastGlsl()}
${beachFrameGlsl}
${swellGlsl(sea)}
void main(){
float y0=modelMatrix[3].y+${glsl(sea.level)},r=length(position.xz);
vec2 p=cameraPosition.xz+position.xz;
float sw=seaSwell(p);
float rim=smoothstep(${glsl(sea.rim.from * sea.radius)},${glsl(sea.radius)},r);
vec3 w=vec3(p.x,y0+sw*(1.-rim),p.y);
// The far rim rises so every eye sees the open sea out to rim.slope below eye level; under the land it
// lies flat, out of sight.
w.y+=rim*(1.-smoothstep(20.,80.,seaCoast(p)))*max(cameraPosition.y-y0-r*${glsl(sea.rim.slope)},0.);
vSeaW=w;vSeaY=y0;
gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
vSlateClip=gl_Position;
}`;
}

function seaFragment(sea, lib, film = false) {
  const swell = waveTerms(sea.swell)
      .map(
        ({ k, a, d, w, length }, i) =>
          `{float f=smoothstep(1.5,3.,${glsl(length)}/fp)*${glsl(sea.chop.swell)};g+=${glslVec(...d)}*${glsl(a * k)}*cos(dot(${glslVec(...d)},P.xz)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 1.7)})*f;v+=${glsl((a * k) ** 2 * 0.5)}*(1.-f*f);}`,
      )
      .join("\n"),
    { surf, glitter, chop } = sea,
    // The slope the mirror of the rock blurs by: every wave too small to bend its image.
    spread = Math.hypot(
      ...[...chop.layers.slice(chop.broad), ...chop.fine].map(([, slope]) => slope),
    );
  // One laying of the wave map (sea-waves.js): `tile` feet wide along `heading`, its two
  // instants turned into each other as it slides, so each wave runs at its own speed. Waves
  // under the pixel leave the slope for the roughness (v), as the map's own mips lose them.
  const layer = ([tile, slope, heading]) => {
    const d = [Math.cos(heading * RAD), Math.sin(heading * RAD)],
      { slide, turn } = waveMotion(tile),
      gain = 2 * SEA_WAVES.range * slope;
    return `{float f=1.-smoothstep(${glsl(chop.fades[0])},${glsl(chop.fades[1])},lod+${glsl(Math.log2(SEA_WAVES.size / tile))});vec4 w=(texture2D(waterWaves,vec2(dot(P.xz,${glslVec(...d)})-${glsl(slide)}*waveTime,dot(P.xz,${glslVec(-d[1], d[0])}))/${glsl(tile)},-.5)-.5)*${glsl(gain)};float o=${glsl(turn)}*waveTime;vec2 q=w.xy*cos(o)+w.zw*sin(o);g+=(${glslVec(...d)}*q.x+${glslVec(-d[1], d[0])}*q.y)*sa*waterOn;v+=${glsl(slope * slope)}*sv*(1.-f*f*waterOn);}`;
  };
  const text = `#define SEA_PI 3.1415927
uniform float seaTime, seaFine;
uniform vec4 uMist, babelFlash, seaFalls, seaSheet;
uniform sampler2D waterWaves;
uniform float waterOn,coastClouds,coastUpright;
uniform mat4 projectionMatrix;
varying vec3 vSeaW;
varying vec4 vSlateClip;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${coastGlsl()}
${NOISE_GLSL}
${beachFrameGlsl}
${foamGlsl}
${beachRunGlsl}
${stackOutlineGlsl()}
${film ? "uniform sampler2D filmShore;uniform float filmShoreOn;\n" : ""}${surgeGlsl(sea)}${film ? `\n${filmLapGlsl()}` : ""}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);
float h=max(cameraPosition.y-vSeaY,.05),t=min(h/max(-V.y,1e-5),1e4);
// At the shore the foam and mirror belong to the displaced surface being drawn.
// Only the raised far rim returns to the level plane's projection along the ray.
float rim=smoothstep(${glsl(sea.rim.from * sea.radius)},${glsl(sea.radius)},length(vSeaW.xz-cameraPosition.xz));
vec3 P=mix(vSeaW,cameraPosition+V*t,rim);
// Its pixel footprint follows the same surface, stretched along a grazing ray.
float fp=max(mix(L,t,rim)*length(fwidth(V))/max(-V.y,.01),1e-3);
vec2 fq=toBeach(P.xz),fx=dFdx(fq),fy=dFdy(fq);
float d=seaCoast(P.xz);
float z=-d;
vec2 g=vec2(0.);float v=${glsl(sea.rough * sea.rough)};
// The waves run at their true speed whatever the shot's pace (COAST_PACE slows the falls and the surf).
float waveTime=seaTime*(1.+${glsl(1 / COAST_PACE - 1)}*coastStudy);
// Wind lanes: long bands along the wind where the chop lies down or stands up, and the slicks between them.
vec2 along=vec2(dot(P.xz,${glslVec(Math.cos(sea.swell[0][2] * RAD), Math.sin(sea.swell[0][2] * RAD))}),dot(P.xz,${glslVec(-Math.sin(sea.swell[0][2] * RAD), Math.cos(sea.swell[0][2] * RAD))}));
float lane=.6*seaNoise(along/vec2(1900.,560.)+vec2(-seaTime*.0011,3.7))+.4*seaNoise(mat2(.94,.34,-.34,.94)*along/vec2(610.,170.)+vec2(-seaTime*.003,8.1));
float sv=mix(${glsl(chop.lanes[0])},${glsl(chop.lanes[1])},smoothstep(.28,.72,lane))*mix(1.,${glsl(chop.coast)},coastStudy),sa=sqrt(sv);
// The displaced mesh's broad swell, at its own phase; the waves of the map give it its groups and ends.
${swell}
// The texture reads its level across the ray, twice finer than the footprint along it.
float lod=log2(fp*.55);
${chop.layers.slice(0, chop.broad).map(layer).join("\n")}
// The swell's and the longer waves' slope: the cliffs' image in the water follows it whole.
vec2 gw=g;
${chop.layers.slice(chop.broad).map(layer).join("\n")}
if(seaFine>.5){
${chop.fine.map(layer).join("\n")}
}else v+=${glsl(chop.fine.reduce((sum, [, slope]) => sum + slope * slope, 0))}*sv;
// The waves that come in to the beach (beachBore()): each one's face, steep on the land's side.
vec2 bore=vec2(0.);if(waterOn*coastStudy>.5&&fq.y<${glsl(BEACH.run.from[0])}){bore=beachBore(fq,seaTime);g+=.22*bore.y*${glslVec(0.5, -TX)};}
// The cliffs' and the stacks' shadows on the water near them (they fall landward of the stacks),
// their edges broken by the waves they lie across.
if(z<70.)seaSun=seaShadow(P+vec3(g.x,0.,g.y)*${glsl(chop.edge)},vec3(0.,1.,0.));
// At a graze the facets facing the eye hide the rest: the slopes the pixel holds tilt toward the eye, mirroring higher sky, more weakly.
float s=sqrt(v);vec2 eh=normalize(-V.xz+1e-6);
vec3 N=normalize(vec3(-g.x+eh.x*${glsl(sea.mask)}*s*(1.-smoothstep(.1,.6,-V.y)),1.,-g.y+eh.y*${glsl(sea.mask)}*s*(1.-smoothstep(.1,.6,-V.y)))),E=-V;
// Where the normal turns within the pixel its slopes spread (multisampling never
// filters shading): the mirror and the moon's lobe widen, so fine ripples
// sparkle rather than tile or crawl.
vec3 dN=fwidth(N);float sg=sqrt(2.*v+min(${glsl(glitter.aa)}*dot(dN,dN),${glsl(glitter.aaMax)}));
// Near the horizon the surface's slopes blur its mirror (grazing, the slopes along the ray stretch it).
float rough=sg+${glsl(sea.graze)}*(1.-smoothstep(.02,.3,-V.y));
vec3 R=reflect(V,N);R.y=${glsl(sea.horizon)}+(1.-${glsl(sea.horizon)})*max(R.y,0.);R=normalize(R);
float ne=max(dot(N,E),0.),F=${glsl(sea.f0)}+${glsl(1 - sea.f0)}*pow(1.-ne,5.);
float b=slateBehindText();
// In the coast's own shots the sky's rose light goes into the water dusk violet, deeper near the eye.
vec3 sky=seaEnv(R,clamp(rough*1.8,0.,1.))*${glsl(sea.sky)}*mix(vec3(1.),mix(${sea.dusk.map((v) => glslVec(...v)).join(",")},smoothstep(90.,700.,L)),coastStudy)*(1.+babelFlash.y*(1.-b));
// Under the cliffs the water mirrors their face, not the sky: the true reflected ray,
// sampled a few times out to 50 units, meets the rock (inside the fault by more than the
// face's lean) below the plain's height, along the wall and in the falls' slot too.
// Farther out it clears the cliffs and mirrors the sky. The ray follows the swell's
// slope, no farther than the height of the cliffs' top, its edges softened by the fine ripples' spread along it (never a patchwork
// of rock and sky from one ripple to the next).
float rockHides=0.;
if(z>-${glsl(sea.margin)}&&z<60.){vec2 gt=gw+(g-gw)*${glsl(chop.calm)};vec3 Rt=reflect(V,normalize(vec3(-gt.x,1.,-gt.y)));float face=0.,th=1e4,sr=${glsl(spread)}*sa+s;
for(int i=0;i<5;i++){float tt=2.+3.*float(i*i),w=${glsl(sea.mirror)}*sr*tt;if(Rt.y*tt-w>${glsl(1.25 - sea.level + 1)})break;float f=smoothstep(1.-w,3.+w,seaCoast(P.xz+Rt.xz*tt))*(1.-smoothstep(${glsl(1.25 - sea.level - 1.5)}-w,${glsl(1.25 - sea.level + 1)}+w,Rt.y*tt));
face=max(face,f);if(th>1e3&&f>.5)th=tt;}
// What it meets is lit as it faces, the moon too (its own light, not the water's shadow), wet near the water:
// the face (its rock dark and wet at its foot, facing back between the ray and the fault's
// mean normal, leaning out), then the falls hung in front of it and the stacks out at sea.
float hy=Rt.y*min(th,60.),hwet=1.-smoothstep(0.,${glsl(CLIFF.wet)},hy),hw=face;
vec3 ha=${glslVec(...CLIFF.rock[0].map((v, i) => (v + CLIFF.rock[1][i]) / 2))}*(1.-.45*hwet),hn=normalize(vec3(${glsl(NX)}-Rt.x,-.3,${glsl(NZ)}-Rt.z));
${fallsMirrorGlsl(sea)}
${stacksMirrorGlsl(STACKS, sea, film)}
rockHides=hw;float ss=seaSun;
if(hw>0.){seaSun=1.;sky=mix(sky,ha*seaLight(hn,babelFlash.x*(1.-b))+seaGGX(hn,-Rt,mix(.6,.18,hwet),.04)*mix(.2,1.,hwet),hw);}
// A stack mirrored on the sun's side also stands before the sun: its shade, where the shadow map does not reach.
// A little light comes round it on the tilted facets, less from a lower sun.
// Out from the foot the waves break it up: it narrows (bw: how far inside the stack's side), softens and
// lets go in patches before the crown's own shade (bt: 1) is reached.
if(bs>0.){float ragged=seaNoise(P.xz/3.1+g*9.)-.5,fine=seaNoise(P.xz/1.1+7.+g*6.)-.5;
bs*=smoothstep(0.,.1+.9*bt,bw+(.8*ragged+.5*fine)*(.15+bt))*(1.-smoothstep(.55,1.1,bt+.45*ragged+.3*fine));}
seaSun=min(ss,1.-(1.-.26*seaKey.y)*bs*smoothstep(.94,.985,dot(normalize(Rt.xz+1e-6),normalize(seaRoad.xz+1e-6))));}
// The water's mirror, through the river's knee (keeping its hue, a little paler than the
// sky it mirrors: the ripples under a pixel mix it from many parts of the sky).
vec3 refl=sky*F;float rY=dot(refl,vec3(.2126,.7152,.0722));refl=mix(vec3(rY),refl,${glsl(sea.colour)});refl*=${glsl(sea.knee)}*(1.-exp(-rY/${glsl(sea.knee)}))/max(rY,1e-5);
// The key's glitter: a GGX lobe at the slopes the pixel holds (Smith-masked), through its own knee.
float low=1.-smoothstep(${glsl(glitter.sun.height[0])},${glsl(glitter.sun.height[1])},seaKey.y);
vec3 glit=seaGGX(normalize(vec3(N.xz*${glsl(glitter.facet)},N.y).xzy),E,max(sg,${glsl(glitter.alpha)}),${glsl(sea.f0)},seaRoad);
// A low sun's road also carries the light of the countless facets under the pixel, so it runs
// unbroken to the horizon between the crests' glints; near the eye the facets show themselves.
if(low>0.)glit=mix(glit,seaGGX(normalize(mix(vec3(0.,1.,0.),N,.35)),E,max(sg,${glsl(glitter.alpha)})+${glsl(glitter.sun.sheen[1])},${glsl(sea.f0)},seaRoad),${glsl(glitter.sun.sheen[0])}*low*smoothstep(${glsl(glitter.sun.sheen[2])},${glsl(glitter.sun.sheen[3])},fp))*mix(vec3(1.),${glslVec(...glitter.sun.tint)},low);
glit*=mix(${glsl(glitter.gain)},${glsl(glitter.sun.gain)},low);
// A low sun's road keeps far more of its light than the high key's glints.
float gY=dot(glit,vec3(.2126,.7152,.0722)),gk=mix(${glsl(glitter.knee)},${glsl(glitter.sun.knee)},low);glit*=gk*(1.-exp(-gY/gk))/max(gY,1e-5);
// Rock that stands in the mirrored ray stands before the sun there too.
glit*=1.-rockHides;
// Behind the text the water lies in a broad, even shade.
refl*=1.-${glsl(sea.shade)}*b;glit*=1.-${glsl(sea.shade)}*b;
${pathOffWords(sea)}
// In shadow the water keeps SEA.shaded of the light it scatters: the sunlit water about it lends
// it the rest, so a shadow on the sea is darker water, never another colour.
float sunOn=seaSun;seaSun=1.;
vec3 scattered=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*mix(${glsl(sea.shaded)},1.,sunOn);
seaSun=sunOn;
// The water's own body: what of the moon's and the sky's light it scatters back
// up (body: deep water's albedo), clouded by the surf's sand and bubbles near the
// rock (turbid, fading out over turbidReach units), in drifting plumes.
vec3 deep=mix(${glslVec(...sea.body)},${glslVec(...sea.violet)}*clamp(1.-${glsl(sea.swelling)}*dot(g,normalize(seaKey.xz+1e-6)),.25,2.4),coastStudy);
vec3 c=mix(deep,${glslVec(...sea.turbid)},(1.-smoothstep(${glsl(sea.turbidReach[0])},${glsl(sea.turbidReach[1])},z))*(.55+.45*seaNoise(P.xz/7.+seaTime*vec2(.05,-.03))))*scattered*(1.-F)+refl+glit;
// White water at the cliffs' foot: swells breaking against the rock, broken along it, and a far mean where they fall under pixels.
float sf=0.,foamed=0.;
${stacksSurfGlsl(STACKS, sea, film)}
// Where a stack meets the water its shadow map leaves a lit gap, the width of the map's own bias:
// on the side away from the sun the water there keeps the shadow it stands in, easing out from the
// outline; the thin foam on it keeps its light, so the rock always meets the sea at a line.
if(se<${glsl(sea.foot[1])}){float foot=(1.-smoothstep(${glsl(sea.foot[0])},${glsl(sea.foot[1])},se))*smoothstep(.45,.85,-dot(normalize(sq+1e-4),normalize(seaKey.xz)));c-=glit*foot;}
float near=min(se/${glsl(surf.strewn[0])},max(z-1.,0.)/${glsl(surf.strewn[1])}),strewn=0.;
// Seen along the water it lies broad over the bay, as in the owner's picture; from above, in Over the fault, in thin
// drifts along the crests between the stacks' own trails.
if(coastStudy>.5&&near<1.)strewn=smoothstep(0.,.6,1.-near)*(coastClouds>.5?${glsl(surf.strewn[3])}*smoothstep(.5,.9,.6*seaNoise(along.yx/vec2(12.5,4.4)+seaTime*vec2(.012,.03)+g.yx*1.5)+.4*seaNoise(along.yx/vec2(4.6,1.9)-seaTime*vec2(.02,.036))+.13*(1.-near)):
${glsl(surf.strewn[2])}*smoothstep(.48,.92,.62*seaNoise(P.xz/7.3+seaTime*vec2(.024,.017)+g*2.)+.38*seaNoise(P.zx/2.9-seaTime*vec2(.03,.041))+.16*(1.-near)));
if(waterOn>.5&&(z<${glsl(surf.reach)}||sf>0.||strewn>0.||bore.x>0.)){
// The swell at the rock, z inland across the fault (the swell meets it nearly head on, so its
// mean heading serves in the bays too): the last crest to strike there, and what it left.
float swash=seaWash(seaSurge(P.xz-${glslVec(NX, NZ)}*max(z,0.)),z),n=seaNoise(P.xz/${glsl(surf.cell)}+seaTime*vec2(.03,-.02));
float burst=smoothstep(${glsl(1 - surf.cover)},${glsl(1 - surf.cover + 0.25)},n)*swash;
// How thick the white water lies: a narrow lace against the rock (the fault's distance
// runs short in its fractures' corners, so never a solid band there); a
// breaking swell surging in thinner near it, so it breaks into strands, never one
// flat sheet; and about the stacks (breathing with the swell).
float k=max(.75*(1.-smoothstep(.3,2.6+fp,z)),.7*burst*(1.-smoothstep(${glsl(surf.reach * 0.6)},${glsl(surf.reach)},z)));
k=max(k,sf*(.85+.15*sin(seaTime*1.3+P.x*.2+P.z*.13)));
// What earlier breakers left lies on the water about the rocks in patches that drift off and thin.
k=max(max(k,strewn),.86*bore.x);
// Thick, it covers the water; thinning, only its lace's strands stay, drifting.
// White water under the pixel takes its mean.
// Against the rock it lies solid; elsewhere the swell's patches thin it a little.
k*=.86+.14*smoothstep(.25,.75,n);
// From above the cells of what lies loose, off the stacks' own, would show as rings: there the swell pulls them about
// and tears them through.
if(coastClouds>.5&&strewn>sf){float loose=(1.-smoothstep(.02,.2,sf))*(1.-smoothstep(.45,.8,k)),a=seaNoise(fq*.55+3.),d=seaNoise(fq.yx*.8+7.);fq+=loose*vec2(1.1,.8)*(vec2(a,d)-.5);k*=1.-loose*.5*smoothstep(.45,.65,.6*seaNoise(fq*1.3+11.)+.4*d);}
vec2 tilt;vec2 fo=foamOver(fq+seaTime*vec2(.10,.05),fx,fy,clamp(k,0.,1.),tilt);foamed=fo.x;
float foam=mix(fo.x,max(${glsl(surf.far)}*(1.-smoothstep(0.,${glsl(surf.reach)},z))*(.6+.8*swash),max(.45*sf,.4*strewn)),clamp(fp*.4-.6,0.,1.))*(1.-${glsl(sea.text)}*b);
// It rides the waves: their faces catch the sun, their backs fall into shade.
vec3 fn=beachNormal(vec3(0.,1.,0.),tilt+2.*toBeach(g));seaSun=0.;vec3 fsky=seaLight(fn,babelFlash.x*(1.-b))*(1.+1.4*coastClouds*(1.-sunOn));seaSun=sunOn;
c=mix(c,foamLit(fn,seaKeyColor*sunOn/SEA_PI,fsky,fo.y),clamp(foam,0.,1.));}
// The coast's air, to the horizon's own light: the drifting mist lies on the land.
c=coastAir(filmLimit(c,mix(babelLimit.x,babelLimit.y,clamp(max(foamed,dot(glit,vec3(.2126,.7152,.0722))/max(dot(c,vec3(.2126,.7152,.0722)),1e-4)),0.,1.))),P,vSeaY,${film ? "(1.-.42*filmShoreOn*coastStudy*(1.-filmHigh())*(1.-smoothstep(85.,320.,t)))*(" : ""}1.-${glsl(sea.shade)}*b${film ? ")" : ""},0.);
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
  // Laid in afterwards, so that without the film the text is the page's own to the letter.
  return film
    ? text
        .replace("rockHides=hw;float ss=seaSun;", "rockHides=hw;float ss=seaSun,filmBs=bs;")
        // The drifting foam lies about the page's outlines: the film's own field ends a few feet out,
        // and would cut it off at a hard round edge.
        .replace("near=min(se/", "near=min((filmShoreOn*coastStudy>.5?filmFrom:se)/")
        .replace(
          "normalize(seaRoad.xz+1e-6))));}",
          () => `normalize(seaRoad.xz+1e-6))));
if(filmShoreOn*coastStudy>.5){bs=filmBs;rockHides=max(rockHides,bs);
bs*=1.-${glsl(FILM_SHORE.open)}*smoothstep(${glsl(FILM_SHORE.openAt[0])},${glsl(FILM_SHORE.openAt[1])},filmRay.y+V.y);bs*=1.-${glsl(FILM_SHORE.through[0])}*smoothstep(${glsl(FILM_SHORE.through[1])},${glsl(FILM_SHORE.through[2])},by);sky=mix(sky,${FILM_STONE},bs*${FILM_MIRROR});filmHides=bs;rockHides*=1.-bs;}}`,
        )
    : text;
}

// What the film's sea (film-water.js) takes of this shader, word for word, so both stand in
// one light, air and mirrored rock: its pars, the rock its mirror meets, the distance to the
// stacks (`se`), and its last lines (the air, the output).
export function filmSeaParts(fragment, sea = SEA, film = false) {
  const main = fragment.indexOf("void main(){"),
    mirror = fragment.indexOf("if(z>-", main),
    mirrorEnd = fragment.indexOf("vec3 refl=sky*F;", mirror),
    finish = fragment.lastIndexOf("c=coastAir(filmLimit(c,");
  if (Math.min(main, mirror, mirrorEnd, finish) < 0) throw new Error("Sea shader seams");
  return {
    level: sea.level,
    slope: sea.rim.slope,
    f0: sea.f0,
    mask: sea.mask,
    shade: sea.shade,
    words: pathOffWords(sea),
    stone: film,
    // (The film river takes the ripple noise the page's own sea no longer needs.)
    pars: `${fragment.slice(0, main)}\n${flowNoiseGlsl("seaFlowD", "seaHash")}\n`,
    mirror: fragment.slice(mirror, mirrorEnd),
    shore: stacksSurfGlsl(STACKS, sea, film, false),
    // What the evening's broken cloud lets through to the land about the river (film-fault.js).
    land: landGlsl().replace("uniform float coastClouds,coastUpright;\n", ""),
    finish: fragment.slice(finish),
  };
}

// How fast the water's clocks run in the coast's shots, a share of real time: big water
// falls and heaves slowly, so a little slow motion gives the falls and the swell their
// size (1 takes it away everywhere). The clocks themselves run at it (terrain-build.js
// dripClock()); the wind's waves, small in life, keep their own true speed.
export const COAST_PACE = 0.7;
// The share of the sky's colour the river mirrors in the coast's shots: the dusk its dark bed leaves
// it, on the shelf (terrain-build.js) and over the lip alike.
export const RIVER_DUSK = Object.freeze([0.42, 0.45, 0.56]);
// The clocks' rate for the shot's mood (film-light.js COAST_MOOD): exactly 1 off the coast.
export const coastPace = (mood) => 1 - (1 - COAST_PACE) * (mood?.value ?? 0);

// The scene's raw light colors/intensities and environment, read per draw.
// seaLight() applies the shore's own diffuse normalization; do not add r160's
// legacy-light pi boost, which would brighten the tuned cliffs and white water.
function lighting(rendering, material, uniforms) {
  const key = new Vector3(),
    target = new Vector3(),
    tone = (out, light, color = light.color) =>
      out.set(color.r, color.g, color.b).multiplyScalar(light.intensity);
  // Always the scene's own: a part built while the context was lost, with no sky to mirror,
  // would else link for none, and link again in the cut that first shows it.
  Object.defineProperty(material, "envMap", {
    configurable: true,
    enumerable: true,
    get: () => rendering?.homeScene?.environment ?? null,
  });
  uniforms.envMap.value = material.envMap;
  return () => {
    const env = material.envMap;
    if (uniforms.envMap.value !== env) {
      uniforms.envMap.value = env;
      material.needsUpdate = true;
    }
    const { sun, fill, ambient, hemisphere } = rendering?.lights ?? {};
    for (const [light, direction, color] of [
      [sun, uniforms.seaKey, uniforms.seaKeyColor],
      [fill, uniforms.seaFill, uniforms.seaFillColor],
    ]) {
      if (!light) continue;
      key
        .setFromMatrixPosition(light.matrixWorld)
        .sub(target.setFromMatrixPosition(light.target.matrixWorld));
      if (key.lengthSq() > 0) direction.value.copy(key.normalize());
      tone(color.value, light);
    }
    if (ambient) tone(uniforms.seaAmbient.value, ambient);
    if (hemisphere) {
      tone(uniforms.seaHemiSky.value, hemisphere);
      tone(uniforms.seaHemiGround.value, hemisphere, hemisphere.groundColor);
    }
    // The key's shadow map and its matrix as its last draw left them (the
    // shadow pass runs before the scene's draws); off while shadows are.
    const shadow = sun?.castShadow && rendering?.renderer?.shadowMap?.enabled ? sun.shadow : null,
      map = shadow?.map?.texture ?? null;
    uniforms.seaShadowMap.value = map;
    uniforms.seaShadowSet.value.x = map ? 1 : 0;
    if (map) {
      uniforms.seaShadowMatrix.value.copy(shadow.matrix);
      uniforms.seaShadowSet.value.y = shadow.mapSize.x;
    }
    if (uniforms.seaFine) uniforms.seaFine.value = rendering?.tier === "balanced" ? 0 : 1;
  };
}
// The uniforms the sea, the cliffs and the falls each take: the sea's clock,
// the scene's lights and environment (lighting()), the shot's mist, a
// lightning flash and the text boxes (lent by the entry through MIST_UNIFORMS,
// which index.js points at the ground's).
function sharedUniforms(lib, clock) {
  const mist = lib.MIST_UNIFORMS ?? {};
  return {
    ...mist,
    waterOn: WATER_ON,
    ...Object.fromEntries(
      Object.entries(WATER_MAPS).map(([name, map]) => [
        `water${name[0].toUpperCase()}${name.slice(1)}`,
        map,
      ]),
    ),
    seaTime: clock.uniform,
    seaFine: { value: 1 },
    coastStudy: lib.COAST_MOOD ?? { value: 0 },
    textNear: lib.TEXT_NEAR ?? { value: 0 },
    // The horizon's air and the highlight limit (film-light.js), set with the shot's tone.
    seaAir: lib.HORIZON_AIR_UNIFORM ?? { value: new Vector3() },
    babelLimit: lib.HIGHLIGHT_UNIFORM ?? { value: { x: 4, y: 5 } },
    coastClouds: lib.CLOUD_BREAK_UNIFORM ?? { value: 0 },
    coastUpright: lib.UPRIGHT_SUN_UNIFORM ?? { value: 0 },
    seaRoad: lib.SHOT_ROAD ?? { value: new Vector3(0.71, 0.62, 0.31) },
    foamLoose: lib.FOAM_LOOSE_UNIFORM ?? { value: 0 },
    fallsFace: lib.FALLS_FACE_UNIFORM ?? { value: 0 },
    seaKey: { value: new Vector3(0.71, 0.62, 0.31) },
    seaKeyColor: { value: new Vector3(1, 1, 1) },
    seaFill: { value: new Vector3(0, 1, 0) },
    seaFillColor: { value: new Vector3() },
    seaAmbient: { value: new Vector3() },
    seaHemiSky: { value: new Vector3() },
    seaHemiGround: { value: new Vector3() },
    // The moon's shadow (lighting()): its map, its matrix, and on and the map's size.
    seaShadowMap: { value: null },
    seaShadowMatrix: { value: new Matrix4() },
    seaShadowSet: { value: { x: 0, y: 1 } },
    envMap: { value: null },
    envMapIntensity: { value: 1 },
    uMist: lib.RANGE_MIST,
    babelFlash: lib.FLASH_GROUND.babelFlash,
    slateText: mist.mistText,
    slateAbout: mist.mistAbout,
    slateAspect: mist.mistAspect,
  };
}

// Whether a part of the film ("rock", "water") may load here: the one rule of them all
// (film-switch.js), lent by the entry.
const filmWanted = (part, { filmSwitch }, rendering) =>
  Boolean(filmSwitch?.filmPart(part) && filmSwitch.filmFits(rendering));

// The sea for a scene: its mesh, kept on the lens's light and environment
// each draw (and its clock ticking), and dispose(). lib lends the entry's
// shared GLSL and uniforms: SLATE_TEXT_GUARD, MIST_PARS and MIST_UNIFORMS (with
// the text boxes), FLASH_GROUND and RANGE_MIST. clock: a drip clock
// (terrain-build.js dripClock()) on the sea's own time.
export function createSea({
  lib,
  clock,
  rendering,
  sea = SEA,
  plunge = null,
  sheet = null,
  curtain = null,
  land = null,
} = {}) {
  const uniforms = sharedUniforms(lib, clock),
    // Which of the film's parts this sea meets: its stacks, and its own water.
    film = filmWanted("rock", lib, rendering);
  if (film) Object.assign(uniforms, FILM_SHORE.uniforms);
  // Where the falls land (x, z, radius), if they do.
  uniforms.seaFalls = {
    value: { x: plunge?.[0] ?? 0, y: plunge?.[1] ?? 0, z: plunge?.[2] ?? 1, w: plunge ? 1 : 0 },
  };
  // Where they leave the brink and their heading (fallsFrame() sheet), for its mirror.
  uniforms.seaSheet = {
    value: { x: sheet?.[0] ?? 0, y: sheet?.[1] ?? 0, z: sheet?.[2] ?? 1, w: sheet?.[3] ?? 0 },
  };
  const material = new ShaderMaterial({
    name: "EstateSea",
    uniforms,
    vertexShader: seaVertex(sea),
    fragmentShader: seaFragment(sea, lib, film),
    extensions: { derivatives: true },
  });
  const update = lighting(rendering, material, uniforms);
  const mesh = new Mesh(seaGeometry(sea), material);
  mesh.name = "estate-sea";
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 0.5;
  mesh.onBeforeRender = () => {
    clock.tick(performance.now());
    update();
  };
  const beach = createBeach({ lib, rendering, uniforms, sea });
  mesh.add(beach.mesh);
  const splashes = createSplashes({
    uniforms,
    picture: WATER_MAPS.burst,
    clock,
    relight: (own) => lighting(rendering, own, uniforms),
    swell: waveTerms(sea.swell),
    sets: sea.surf.sets,
    level: sea.level,
    text: sea.text,
    shade: sea.shade,
    pars: `#define SEA_PI 3.1415927
uniform vec4 babelFlash;
varying vec4 vSlateClip;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${coastGlsl()}
${NOISE_GLSL}`,
  });
  mesh.add(...splashes.meshes);
  const water = createCoastWater({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
    renderer: rendering?.renderer,
    compile: rendering?.compilePrograms,
    load: lib.filmSwitch?.phoneLoad?.("water", rendering, loadCoastWater),
    prepare: ({ beach: heights }) => beach.raise(heights),
    apply({ maps, beach: heights }) {
      lib.filmSwitch?.phoneShown?.();
      for (const [name, map] of Object.entries(maps)) WATER_MAPS[name].value = map;
      beach.lay(heights);
      WATER_ON.value = 1;
    },
  });
  // The film's sea: its module and maps are fetched only where the film may load
  // (filmWanted()), and it stands in the place of this one, its beach and its falls (film-water.js).
  // It waits, as the film's stacks do, for the opening's end and for the page's own stone,
  // which its wet stone lies on.
  let filmed = null,
    // Which asking for it counts: one before a lost context does not.
    asked = 0,
    // How often its files failed so far.
    failures = 0,
    active = false,
    disposed = false,
    filmComes = filmWanted("water", lib, rendering);
  const fetchWater = () => {
    // Data saver may have come on, or the line proved slow, while the opening ran.
    if (!(filmComes = filmWanted("water", lib, rendering))) return;
    const asking = ++asked;
    void import("./film-water.js")
      .then(({ createFilmWater }) => {
        if (disposed || asking !== asked) return;
        filmed = createFilmWater({
          uniforms,
          glsl: filmSeaParts(material.fragmentShader, sea, film),
          clock,
          parent: () => mesh.parent,
          stand: mesh,
          curtain,
          land,
          rendering,
          tide: FILM_TIDE.uniforms,
          loadImage: loadCoastImage,
          turn: lib.filmSwitch.filmTurn,
          failures,
          light: (own, ownUniforms) => lighting(rendering, own, ownUniforms),
        });
        filmed.setActive(active);
      })
      .catch((error) => {
        filmComes = false;
        globalThis.BabelSite?.sceneDebug && console.warn("film water", error);
      });
  };
  const callOff = filmComes
    ? lib.filmSwitch.afterOpening(
        fetchWater,
        () =>
          (land?.stoneHere?.() ?? true) &&
          lib.filmSwitch.openingOver(rendering?.renderer?.domElement?.parentNode),
      )
    : null;
  // Most of the water's maps are drawn once, so a lost context empties them for good. Both waters
  // go with it. The page's own comes back first, under the title card (rendering.js refill()), or
  // on a cut if it is slow; the film's then loads and lands beside it as it first did.
  const canvas = rendering?.renderer?.domElement;
  let emptied = false;
  const emptyWater = () => {
      WATER_ON.value = 0;
      for (const map of Object.values(WATER_MAPS)) map.value = null;
    },
    lose = () => {
      failures = filmed?.failures ?? failures;
      filmed?.dispose();
      filmed = null;
      emptied = water.lose() || emptied;
      // Its shape is laid anew too: let go now, it is still the old context's own.
      beach.mesh.geometry.dispose();
      emptyWater();
    },
    refill = () => {
      const back = water.refill();
      if (emptied)
        rendering.refill?.(back.then(() => rendering.refilling && water.take({ running: false })));
      emptied = false;
      if (asked && !filmed && failures < 2) fetchWater();
    };
  canvas?.addEventListener?.("webglcontextlost", lose);
  canvas?.addEventListener?.("webglcontextrestored", refill);
  return {
    mesh,
    material,
    beach: beach.mesh,
    // False until its pictures are here, or are known never to come: the fault's shots wait for them.
    get ready() {
      return water.ready;
    },
    get film() {
      return filmed?.status ?? null;
    },
    // Whether the film's own may still come: the tour's first cut to the coast waits for it a while.
    get filmDue() {
      return filmComes && !["landed", "failed"].includes(filmed?.status);
    },
    setActive(next) {
      active = Boolean(next);
      water.setActive(active);
      filmed?.setActive(active);
    },
    take(state) {
      water.take(state);
      filmed?.take(state);
    },
    dispose() {
      disposed = true;
      canvas?.removeEventListener?.("webglcontextlost", lose);
      canvas?.removeEventListener?.("webglcontextrestored", refill);
      callOff?.();
      filmed?.dispose();
      emptyWater();
      water.dispose();
      beach.dispose();
      splashes.dispose();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

// The wind's small waves on the shallows and the pool, from the sea's own wave map: their slope along (s, n).
const shallowWavesGlsl = (sea) => `vec2 shallowWaves(vec2 w,float t){vec2 g=vec2(0.);
${[sea.chop.fine[0], [2.1, 0.05, 251]]
  .map(([tile, slope, heading]) => {
    const d = [Math.cos(heading * RAD), Math.sin(heading * RAD)],
      { slide, turn } = waveMotion(tile);
    return `{vec4 x=(texture2D(waterWaves,vec2(dot(w,${glslVec(...d)})-${glsl(slide)}*t,dot(w,${glslVec(-d[1], d[0])}))/${glsl(tile)})-.5)*${glsl(2 * SEA_WAVES.range * slope)};float o=${glsl(turn)}*t;vec2 q=x.xy*cos(o)+x.zw*sin(o);g+=${glslVec(...d)}*q.x+${glslVec(-d[1], d[0])}*q.y;}`;
  })
  .join("\n")}
return toBeach(g);}`;
// The beach (coast-beach.js) and the water on it: the sand, the sea's edge running up and down it,
// the pool the falls land in and its way out. Its surface is the sand or the water over it,
// whichever stands higher; where the sea is deeper it lets the sea's own mesh show.
function beachFragment(sea) {
  return `#define SEA_PI 3.1415927
uniform float seaTime,waterOn;
uniform vec4 babelFlash;
varying vec3 vW,vSand;
varying float vHeight,vSeaY;
varying vec4 vSlateClip;
${sea.lib.SLATE_TEXT_GUARD}
${sea.lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${NOISE_GLSL}
${beachFrameGlsl}
${swellGlsl(sea.sea)}
${beachRunGlsl}
${beachGroundGlsl}
${foamGlsl}
${landingGlsl}
${wetStoneGlsl}
uniform sampler2D waterWaves;
${shallowWavesGlsl(sea.sea)}
vec3 beachSky(vec3 n,float flash){float on=seaSun;seaSun=0.;vec3 c=seaLight(n,flash);seaSun=on;return c;}
void main(){
vec2 p=toBeach(vW.xz),px=dFdx(p),py=dFdy(p);float b=slateBehindText(),flash=babelFlash.x*(1.-b),h=vHeight,t=seaTime;
vec3 E=normalize(cameraPosition-vW),n=normalize(vSand);
// How deep the sea stands here as its waves run up and slide back, their edge ragged, and the pool.
float torn=.16*(seaNoise(p*.9+3.)-.5)+.08*(seaNoise(p*2.7)-.5);vec4 waves=beachRun(p,h+torn,t);
float d=seaSwell(vW.xz)*smoothstep(0.,.9,-h)+waves.x-h-torn,pool=beachPool(p),q=pool-h+.02*sin(t*.9+p.x*1.3+p.y*.8),depth=max(d,q);
vec2 rim=min(p-BEACH_AT,BEACH_AT+BEACH_SPAN-p);
float shown=1.-smoothstep(${glsl(BEACH.sea[0])},${glsl(BEACH.sea[1])},d)*(1.-smoothstep(-.3,0.,q));shown*=mix(1.,smoothstep(0.,5.,min(rim.x,rim.y)),step(q,0.)*step(0.,d));
// (Left clear, never discarded: a shader that may discard is run before a card's own tests can spare it.)
if(shown<.004){gl_FragColor=vec4(0.);return;}
// The rocks that shade it stand well off: a soft, broken edge, three looks wide (one coarse look drew
// its own grid where the light grazes the sand).
float off=smoothstep(10.,17.,distance(p,${glslVec(...BEACH.plunge.slice(0, 2))}));
seaSun=1.;if(off<1.){vec3 sw=vW+vec3(seaNoise(p*1.7)-.5,0.,seaNoise(p.yx*1.9+7.)-.5)*.5;
seaSun=(seaShadow(sw+vec3(.32,0.,.05),n)+seaShadow(sw+vec3(-.21,0.,.25),n)+seaShadow(sw+vec3(-.13,0.,-.3),n))/3.;}
// Down the beach what shades it stands farther off yet: its shadow is wide and pale there, without a shape of its own.
if(off>0.){vec3 o=vW+vec3(seaNoise(p*.8+3.)-.5,0.,seaNoise(p.yx*.9+11.)-.5)*2.2;float wide=(seaShadow(o+vec3(1.5,0.,.3),n)+seaShadow(o+vec3(-.5,0.,1.4),n)+seaShadow(o+vec3(-1.2,0.,-.7),n)+seaShadow(o+vec3(.4,0.,-1.6),n)+seaShadow(o,n))/5.;seaSun=mix(seaSun,mix(1.,wide,.62),off);}
float on=seaSun;vec3 sun=seaKeyColor*on/SEA_PI;
BeachGround g=beachGroundAt(p,h,pool,flowWet(vW.xz,h),waves.yz);
vec3 m=beachNormal(n,g.slope);float bare=1.-smoothstep(.01,.10,depth),gleam=mix(${glsl(BEACH.gleam["The broken coast"])}*(1.-${glsl(BEACH.gleam.phone)}*foamLoose),1.,smoothstep(.12,.2,seaKey.y));
// The sunlit rock and sand about it lend its shaded side some of their light.
vec3 c=g.colour*(sun*max(dot(m,seaKey),0.)+beachSky(m,flash)*.9+seaKeyColor*vec3(1.,.86,.72)*(.045/SEA_PI));
c+=seaGGX(m,E,g.rough*g.rough,.028)*gleam*bare*(1.-.8*b);
// The film of water on it holds the sky and the sun.
vec3 fn=beachNormal(n,g.slope*.25);float F=.02+.98*pow(1.-max(dot(fn,E),0.),5.);
c=mix(c,seaEnv(reflect(-E,fn),.2),F*g.film*mix(gleam,1.,.4));c+=seaGGX(fn,E,${glsl(BEACH.sheet ** 2)},.02)*g.film*gleam*bare*(1.-.8*b);
// Water over it: the pool boils where the falls land, and its foam runs out from there.
vec4 land=flowLanding(vW.xz,t);land.xy*=smoothstep(0.,.12,q);vec2 run=toBeach(land.zw),tilt;
vec2 fr=foamRun(p,px,py,land.x,run*3.*smoothstep(0.,.5,q),t,tilt);
if(depth>0.){float a=smoothstep(0.,.10,depth);vec2 r=shallowWaves(vW.xz,t)*a+run*land.y;
vec3 wn=beachNormal(vec3(0.,1.,0.),r);float Fw=.02+.98*pow(1.-max(dot(wn,E),0.),5.);
c=mix(c,c*exp(-vec3(.42,.20,.18)*depth*(1.+1./max(E.y,.2)))+vec3(.031,.033,.034)*(1.-exp(-depth))*(sun*max(seaKey.y,0.)+beachSky(vec3(0.,1.,0.),flash)),a);
vec3 dusk=mix(vec3(1.),vec3(.55,.52,.68),coastStudy);
c=mix(c,seaEnv(normalize(max(reflect(-E,wn),vec3(-1.,.03,-1.))),.15)*dusk,Fw*a);c+=seaGGX(wn,E,.12,.02)*gleam*a*(1.-land.x)*(1.-.8*b);
if(fr.x>0.){vec3 w=beachNormal(wn,tilt);c=mix(c,foamLit(w,sun,beachSky(w,flash)*.9,fr.y),fr.x*(1.-.9*b));}}
// The lace the sea's edge carries, thick as a wave climbs; what it leaves on the sand as it slides back, thinning,
// and along its highest line; and the pool's thinner one. It rides with the water, and stays where that left it.
float climbs=smoothstep(.0,.5,1.-fract(beachBeat(p,t))/${glsl(BEACH.run.up)}),line=max(((.62+.3*climbs)*exp(-d*d/(.0036+.012*climbs))+(.38+.4*climbs)*smoothstep(-.03,.05,d)*exp(-max(d,0.)*2.6))*(1.-smoothstep(-.05,.10,q)),.08*exp(-pow((q-.05)/.05,2.))*smoothstep(.1,1.,sin(p.x*.63+1.7*sin(p.y*.47+t*.1))));
line=max(line,.86*beachBore(p,t).x*smoothstep(0.,.2,d)*(1.-smoothstep(-.05,.10,q)));
line=max(line,step(d,0.)*(1.-smoothstep(-.05,.10,q))*max(.42*waves.z*smoothstep(.02,.2,h),.46*waves.w));
vec2 rides=vec2(0.,1.7*clamp(max(waves.x,h),0.,1.4)*(1.-smoothstep(.3,1.2,d)));
vec2 lace=foamOver(p+rides,px,py,line,tilt);if(lace.x>0.){vec3 w=beachNormal(n,tilt);c=mix(c,foamLit(w,sun,beachSky(w,flash)*.9,lace.y),lace.x*(1.-.9*b));}
c=coastAir(filmLimit(c,mix(babelLimit.x,babelLimit.y,max(fr.x*step(0.,depth),lace.x))),vW,vSeaY,1.-${glsl(sea.sea.shade)}*b,0.);
gl_FragColor=vec4(c,shown);
}`;
}
function createBeach({ lib, rendering, uniforms, sea }) {
  const material = new ShaderMaterial({
    name: "EstateBeach",
    uniforms,
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    vertexShader: `uniform float seaTime,waterOn;
varying vec3 vW,vSand;
varying float vHeight,vSeaY;
varying vec4 vSlateClip;
${beachFrameGlsl}
${swellGlsl(sea)}
void main(){
vec4 w=modelMatrix*vec4(position,1.);vSeaY=modelMatrix[3].y+${glsl(sea.level)};vHeight=w.y-vSeaY;vSand=normal;
// The water's surface where it covers the sand, a little over the sea's own coarser mesh.
w.y=max(w.y,vSeaY+max(seaSwell(w.xz)+.08,beachPool(toBeach(w.xz))));
vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;
if(waterOn<.5)gl_Position=vec4(2.,2.,2.,1.);
}`,
    fragmentShader: beachFragment({ sea, lib }),
    extensions: { derivatives: true },
  });
  // A stub holds its place, and links its program, until its shape is here.
  const stub = new BufferGeometry();
  for (const name of ["position", "normal"])
    stub.setAttribute(name, new BufferAttribute(new Float32Array(9), 3));
  const mesh = new Mesh(stub, material);
  mesh.name = "estate-beach";
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 0.55;
  mesh.onBeforeRender = lighting(rendering, material, uniforms);
  // Raised while it waits for the cut that lays it, or by that cut.
  let raised = null;
  const raise = (heights) => (raised ??= beachGeometry(heights, sea.level));
  return {
    mesh,
    raise,
    lay(heights) {
      mesh.geometry.dispose();
      mesh.geometry = raise(heights);
      raised = null;
    },
    dispose() {
      mesh.removeFromParent();
      raised?.dispose();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

// What the water and the falls restate of the cliffs (their stone is coast-rock.js's mesh).
// shelfRows: the shelf's steps in from the lip, as the falls' brink counts them; rock: the
// stone's dark and pale tones, as the sea mirrors them; wet: the band above the sea the
// spray keeps dark.
export const CLIFF = Object.freeze({
  shelfRows: 6,
  rock: Object.freeze([Object.freeze([0.1, 0.09, 0.088]), Object.freeze([0.24, 0.215, 0.205])]),
  wet: 3.5,
});
const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise2(x, y) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy),
    b = hash(ix + 1, iy),
    c = hash(ix, iy + 1),
    d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const fbm = (x, y) =>
  0.55 * noise2(x, y) +
  0.3 * noise2(x * 2.07 + 5.1, y * 2.07 + 1.3) +
  0.15 * noise2(x * 4.3 + 9.7, y * 4.3 + 3.9);

// A point on the fault at along-shore s.
function faultPoint(s) {
  const [w] = wobble(s);
  return [TX * s + NX * (COAST.offset + w), TZ * s + NZ * (COAST.offset + w)];
}
// The fault's seaward normal at s, from its points `reach` either side, so it
// turns smoothly through a fracture's cusp.
function faultNormal(s, reach = 2.5) {
  const [ax, az] = faultPoint(s - reach),
    [bx, bz] = faultPoint(s + reach),
    l = Math.hypot(bx - ax, bz - az) || 1;
  return [(bz - az) / l, -(bx - ax) / l];
}
// The fault's along-shore coordinate at a world point.
export const faultAlong = (x, z) => x * TX + z * TZ;
// What the break left standing off the cliffs: sea stacks (remnants of the
// plateau, their caps at about its height) and tilted slabs (blocks that fell
// and rose on one edge), all dark with spray. Each: [along the fault (s), out
// (seaward of it), height (along its axis above the sea), half-thickness,
// stretch (its length over its thickness; past 2 a slab), lean (degrees), turn
// (degrees: the lean's heading off the fault's seaward normal)]. base: how far
// under the sea each stands from; surf: how far its white water reaches; collar: in the coast's shots, how far it stands
// off the rock at rest, and what a crest adds; trail: how far off it is drawn at all, the feet over which it thins, its cover; wet: its rock's share of the cliffs'
// albedo, so seen through the mist it never stands paler than the sea; weed,
// weedTone: the weedy band the tides keep about its foot (its top over the
// sea, its tint).
export const STACKS = Object.freeze({
  list: Object.freeze(
    [
      [-105, 38, 9, 6, 1.2, 4, 30],
      [-72.8, 26, 13.4, 4.2, 1.25, 3, -20],
      [-54, 48, 17, 3, 2.6, 30, 15],
      [-0.5, 32, 12.6, 3.8, 1.35, 5, 40],
      [18, 50, 19, 3.2, 2.4, 24, -35],
    ].map((stack) => Object.freeze(stack)),
  ),
  base: 6,
  surf: 3.5,
  collar: Object.freeze([0.9, 1.9]),
  trail: Object.freeze([26, 10, 0.8]),
  wet: 0.6,
  weed: 3,
  weedTone: Object.freeze([0.55, 0.6, 0.42]),
});
// A stack's frame: its waterline centre c (x/z) and axes U (its length,
// level), Y (up its lean) and W (its thickness, tipped with it), and how far
// its waterline section stretches along the lean's heading h.
function stackFrame([s, out, , , , lean, turn]) {
  const [nx, nz] = faultNormal(s),
    [px, pz] = faultPoint(s),
    t = turn * RAD,
    a = lean * RAD,
    h = [nx * Math.cos(t) - nz * Math.sin(t), nx * Math.sin(t) + nz * Math.cos(t)];
  return {
    c: [px + nx * out, pz + nz * out],
    h,
    tilt: 1 / Math.cos(a),
    U: [-h[1], 0, h[0]],
    Y: [h[0] * Math.sin(a), Math.cos(a), h[1] * Math.sin(a)],
    W: [h[0] * Math.cos(a), -Math.sin(a), h[1] * Math.cos(a)],
  };
}
// Each stack's own waterline, as the delivered stone has it (coast-rock.js, cut at the still sea): how far out
// it stands by the way from its middle, as a share of its ellipse, in five turns: [the mean, then cos and sin of
// one turn, two, ...]. The white water and the shade at its foot lie against it (ocean.test.mjs cuts the stone again).
export const STACK_FEET = Object.freeze(
  [
    [0.87, -0.033, 0.075, -0.012, 0.029, 0.005, 0.079, -0.004, 0.006, 0.039, -0.041],
    [0.917, 0.033, -0.085, 0.039, -0.072, 0.088, -0.065, 0.031, 0.001, 0.047, -0.012],
    [0.854, 0.042, 0.014, -0.075, 0.097, 0.01, -0.103, -0.028, -0.026, 0.012, 0.081],
    [0.833, 0.022, -0.048, -0.023, -0.017, -0.037, 0.043, 0, -0.013, -0.016, 0.032],
    [0.893, 0.008, -0.03, -0.045, 0.016, 0.061, 0.072, 0.002, -0.013, -0.054, -0.003],
  ].map(Object.freeze),
);
export const stackOutline = (k, angle) =>
  STACK_FEET[k].reduce(
    (sum, v, i) => sum + (i ? v * Math[i % 2 ? "cos" : "sin"](Math.ceil(i / 2) * angle) : v),
    0,
  );
// The same in GLSL, from the way itself (c: its cos and sin).
export const stackOutlineGlsl = () => `
float stackOutline(vec2 c,float m,vec4 a,vec4 b,vec2 e){vec2 d=vec2(c.x*c.x-c.y*c.y,2.*c.x*c.y),t=vec2(d.x*c.x-d.y*c.y,d.x*c.y+d.y*c.x),q=vec2(d.x*d.x-d.y*d.y,2.*d.x*d.y),p=vec2(q.x*c.x-q.y*c.y,q.x*c.y+q.y*c.x);return m+dot(a,vec4(c,d))+dot(b,vec4(t,q))+dot(e,p);}
`;
export function stackWaterlineProfile(stacks, k) {
  const stack = stacks.list[k],
    [, , height, half, stretch] = stack,
    v = stacks.base / (height + stacks.base),
    du = (fbm(k * 5.3, v * 3.1) - 0.5) * half * stretch * 0.35,
    dw = (fbm(k * 6.1 + 2, v * 3.1) - 0.5) * half * 0.35,
    frame = stackFrame(stack);
  return {
    v,
    du,
    dw,
    taper: stretch > 2 ? 1 : 1 - 0.28 * v * v,
    center: [
      frame.c[0] + frame.U[0] * du + frame.h[0] * dw * frame.tilt,
      frame.c[1] + frame.U[2] * du + frame.h[1] * dw * frame.tilt,
    ],
  };
}

// The falls in the sea's mirror (seaFragment(), its ray Rt from P): a plane across
// their heading halfway from the brink to the plunge (seaSheet, seaFalls), as wide
// as the river and as tall as the cliffs, white water lit from every side.
const fallsMirrorGlsl = (sea = SEA) =>
  `if(seaFalls.w>0.){vec2 fo=mix(seaSheet.xy,seaFalls.xy,.5);float den=dot(Rt.xz,seaSheet.zw),t=den<-1e-3?dot(fo-P.xz,seaSheet.zw)/den:-1.;
if(t>0.){float w=${glsl(sea.mirror)}*sr*t+.3,fc=.85*(1.-smoothstep(seaFalls.z*${glsl(1 / FALLS.plunge)}-w,seaFalls.z*${glsl(1 / FALLS.plunge)}+w,abs(dot(P.xz+Rt.xz*t-fo,vec2(-seaSheet.w,seaSheet.z)))))*(1.-smoothstep(${glsl(1.25 - sea.level)}-w,${glsl(1.25 - sea.level)}+w,Rt.y*t));
ha=mix(ha,vec3(${glsl(FALLS.albedo)}),fc);hn=normalize(mix(hn,vec3(0.,1.,0.),fc));hwet*=1.-fc;hw=max(hw,fc);}}`;
// The stacks in the sea's mirror: each one's waterline section (an ellipse of its
// mean outline), leaning with it, up to its crown, where the reflected ray first
// enters it (at once, from the water that laps inside the ellipse), its sides torn by the ripples (torn) and thinning with distance, never a ruled edge; in front of the cliffs' face or behind it (face). The stack it meets
// most is shaded: the cliffs' rock at STACKS.wet, its weedy band at the foot, wet up
// to the cliffs' wet band.
// film: the film's stacks are met by each resolved ripple's own ray (filmRay), softened mostly by
// the slopes under a pixel, so the waves break the stone's image up and let sky through between.
// A ray turned down toward the water meets the next wave, never a stack far off: it is held up.
// The page's own shaded rock (ha, hw) stays out of it, or it would fill every gap the ripples open.
// Inside the page's own outline, which this stone does not fill, FILM_CONTACT's distance decides.
export function stacksMirrorGlsl(stacks = STACKS, sea = SEA, film = false) {
  const rock = CLIFF.rock[0].map((v, i) => ((v + CLIFF.rock[1][i]) / 2) * stacks.wet);
  const hits = stacks.list.map((stack, k) => {
    const [, , height, half, stretch, lean] = stack,
      { h, tilt } = stackFrame(stack),
      profile = stackWaterlineProfile(stacks, k),
      A = half * stretch * profile.taper * 0.94,
      B = half * tilt * profile.taper * 0.94,
      U = [-h[1], h[0]],
      slope = Math.tan(lean * RAD),
      top = height * Math.cos(lean * RAD);
    return `{vec2 o=P.xz-${glslVec(...profile.center)},dv=Rt.xz-${glslVec(h[0] * slope, h[1] * slope)}*Rt.y,a=vec2(dot(dv,${glslVec(...U)})/${glsl(A)},dot(dv,${glslVec(...h)})/${glsl(B)}),q=vec2(dot(o,${glslVec(...U)})/${glsl(A)},dot(o,${glslVec(...h)})/${glsl(B)});
float qa=max(dot(a,a),1e-6),qb=dot(a,q),d2=max(dot(q,q)-qb*qb/qa,0.),t=dot(q,q)<1.?.05:-qb/qa-sqrt(max(1.-d2,0.)/qa);
if(t>0.){float w=${glsl(sea.mirror)}*sr*t,y=Rt.y*t,sc=(1.-smoothstep(.62-w/${glsl(Math.min(A, B))},1.22+w/${glsl(Math.min(A, B))},sqrt(d2)+tornBy))*(1.-.55*smoothstep(1.,22.,t))*(1.-smoothstep(${glsl(top - 1.2)}-w,${glsl(top + 0.6)}+w,y))*(t<th?1.:1.-face);
if(sc>bs){vec2 m=a*t+q;bs=sc;by=y;bw=1.-sqrt(d2);bt=t*length(Rt.xz)*seaKey.y/(max(length(seaKey.xz),.05)*${glsl(top)});bn=vec2(m.x*${glsl(U[0] / A)}+m.y*${glsl(h[0] / B)},m.x*${glsl(U[1] / A)}+m.y*${glsl(h[1] / B)});}}}`;
  });
  return `float bs=0.,by=0.,bw=0.,bt=0.,tornBy=.5*(seaNoise(P.xz*.8+seaTime*vec2(.09,-.06))-.5)+.3*(seaNoise(P.zx*2.3-seaTime*vec2(.11,.08))-.5);vec2 bn=vec2(1.,0.);${
    film
      ? `\nfilmRay=Rt;float filmOwn=0.,filmSpread=sr,filmOutside=9.;if(filmShoreOn*coastStudy>.5){filmOutside=0.;filmOwn=1.;tornBy=0.;float chop=mix(${glsl(FILM_SHORE.chop[0])},${glsl(FILM_SHORE.chop[1])},filmHigh());filmRay=reflect(V,normalize(vec3(-g.x*chop,1.,-g.y*chop)));filmRay.y=max(filmRay.y,-.8*V.y);filmSpread=s+(.55+${glsl(FILM_SHORE.tear[3])}*filmHigh())*sr;
vec2 across=normalize(vec2(-V.z,V.x)+1e-5);filmRay.xz+=across*mix(1.,${glsl(FILM_SHORE.tear[4])},filmHigh())*(${glsl(FILM_SHORE.tear[0])}*dot(g-gw,across)+${glsl(FILM_SHORE.tear[1])}*(seaNoise(vec2(dot(P.xz,${glslVec(-NZ, NX)})/3.4,dot(P.xz,${glslVec(NX, NZ)})/1.2-seaTime*.35))-.5)+${glsl(FILM_SHORE.tear[2])}*(seaNoise(vec2(dot(P.xz,${glslVec(-NZ, NX)})/1.1+9.,dot(P.xz,${glslVec(NX, NZ)})/.45+seaTime*.5))-.5));}{vec3 Rt=filmRay;float sr=filmSpread;`
      : ""
  }
${(film ? hits.map((hit) => hit.replace("smoothstep(.62-", "smoothstep(mix(.62,.96,filmOwn)-").replace(",1.22+", ",mix(1.22,1.04,filmOwn)+").replace("(1.-.55*", "(1.-.55*(1.-filmOwn)*").replace("if(sc>bs)", "sc*=smoothstep(.9,1.2,dot(q,q)+filmOutside);if(sc>bs)")) : hits).join("\n")}${film ? "}" : ""}
if(bs>0.${film ? "&&filmOutside>0." : ""}){ha=mix(ha,${glslVec(...rock)}*mix(${glslVec(...stacks.weedTone)},vec3(1.),smoothstep(${glsl(stacks.weed - 0.5)},${glsl(stacks.weed + 0.5)},by)),bs);
hn=normalize(mix(hn,normalize(vec3(bn.x,-.05,bn.y)),bs));hwet=mix(hwet,1.-smoothstep(0.,${glsl(CLIFF.wet)},by),bs);hw=max(hw,bs);}`;
}

// The swell at the rock (sea.swell, as the mesh heaves): seaSurge(S) is, at the
// rock's point S, the height of the last crest of the first swell to strike it
// with the second swell's height at that moment (sets: their beat groups bigger
// breakers and smaller), and the seconds since it struck. seaWash(surge, z) is
// the white water it leaves z units out: it bursts at the foot as the water
// falls back down the rock (lag), then the backwash carries it out (back),
// thinning (fade); a crest under sets[0] leaves `low` of a burst, over sets[1] a full one.
export function surgeGlsl(sea = SEA) {
  const [first, second] = waveTerms(sea.swell),
    { sets, low, lag, burst, back, fade } = sea.surf;
  return `vec2 seaSurge(vec2 S){float age=fract((1.5707963-dot(${glslVec(...first.d)},S)*${glsl(first.k)}+seaTime*${glsl(first.w)})/6.2831853)*${glsl((2 * Math.PI) / first.w)};
return vec2(${glsl(first.a)}+${glsl(second.a)}*sin(dot(${glslVec(...second.d)},S)*${glsl(second.k)}-seaTime*${glsl(second.w)}+1.7+${glsl(second.w)}*age),age);}
float seaWash(vec2 sg,float z){float t=max(sg.y-${glsl(lag)},0.),front=${glsl(burst)}+${glsl(back)}*t;
return mix(${glsl(low)},1.,smoothstep(${glsl(sets[0])},${glsl(sets[1])},sg.x))*smoothstep(0.,${glsl(lag)},sg.y)*(1.-smoothstep(front*.5,front+1.,z))*(.35+.65*exp(-t/${glsl(fade)}));}`;
}

// The film's stacks (?film=rock, film-rock.js) are cut from their own sculpt: `map` holds,
// over `box` (least x, z, width, depth in the estate's frame), how far each place of the sea
// lies out from their waterline (`span`: least, reach) with the water `tide` under, at and
// over its mean (red, green, blue), so the line runs true as the swell heaves. The sea's shader
// takes it, and their mirrored light, only where the film may load. mirror: the shaded stone's light
// as the water mirrors it, `foot` of it at the wet foot, rising to `crown` of it `rise` feet up.
// chop: how much steeper than its resolved slope a ripple turns the mirrored ray (the short, steep
// chop a pixel cannot hold), under the low sun and the bay's; open: how far the steepest let the sky
// through the stone's image, from and up to the turns of `openAt`; through: the sky the facets too
// small to see let in, between these heights (feet) of the stone met; tear: how far the ripples'
// sideways slopes, long dashes and short ones turn the ray aside (radians), so the image's sides
// fray with distance from the foot, then how much softer and how much less that is in the bay's.
// glint: the share of the sun's glints left where stone is mirrored, under the low sun and the
// bay's; clear: how far out the low sun clears the stone's top again, from none to all of them; dim: the share of the water's own scattered light the stone takes there, likewise; calm: how bright the water before the stone may stand. lap: the
// dark, glassy water against the stone (its colour, how far out, how much). foam: its cover and
// warmth; its lace's cells (feet); how far out it lies where it is thin, where it gathers and in
// `pockets` (x, z, radius), where the swell heaps it up and it never quite drains: between the hero
// and its pillar, and all round the near left stack's foot; `lag`, the seconds it takes to climb after a crest, and
// `slosh`, how far (feet) the swell carries it to and fro.
export const FILM_SHORE = Object.freeze({
  box: Object.freeze([72, 84, 120, 90]),
  span: Object.freeze([-1.5, 8.5]),
  tide: 0.5,
  // The sun's height between The broken coast's (0) and the bay's shots (1): these colours are
  // the low sun's. Under the higher one the sea mirrors less stone.
  low: Object.freeze([0.14, 0.18]),
  high: Object.freeze({ mirror: 0.85, foam: Object.freeze([0.84, 0.86, 0.79]) }),
  mirror: Object.freeze([0.126, 0.1, 0.102]),
  foot: 0.3,
  crown: 1.8,
  rise: 14,
  chop: Object.freeze([2.4, 1.6]),
  open: 0.88,
  openAt: Object.freeze([-0.02, 0.24]),
  through: Object.freeze([0.26, 0.2, 4.5]),
  tear: Object.freeze([2.6, 0.5, 0.3, 1.6, 0.6]),
  glint: Object.freeze([0.25, 0.12]),
  clear: Object.freeze([2.5, 7]),
  dim: Object.freeze([0.35, 0.25]),
  // Before the stone, on the lens's side, the low sun's glints pass `least` softly and end at
  // `most`; all of it within the first distance out, none past the second.
  calm: Object.freeze({ least: 0.11, most: 0.62, out: Object.freeze([4.5, 11]) }),
  lap: Object.freeze({ colour: Object.freeze([0.034, 0.026, 0.026]), reach: 0.38, most: 0.45 }),
  foam: Object.freeze({
    cover: 0.8,
    tint: Object.freeze([1.04, 0.94, 0.8]),
    cells: Object.freeze([1.5, 0.68, 0.3, 0.13]),
    reach: Object.freeze([0.5, 1.7, 5.2]),
    lag: 0.45,
    slosh: 0.8,
    pockets: Object.freeze([
      Object.freeze([99.4, 118.2, 5]),
      Object.freeze([121.6, 99.6, 5]),
      Object.freeze([126, 94.2, 4]),
      Object.freeze([133, 95, 5]),
    ]),
  }),
  uniforms: Object.freeze({ filmShore: { value: null }, filmShoreOn: { value: 0 } }),
});
// The film's water (?film=water, film-water.js), once it stands, lends the film's stone its own level:
// the bay's pictures at this instant, over `box` (that chunk's BAY.box: least s and n, their extent),
// so the stone is wet and foams where that water is, not where the page's calmer swell would be.
export const FILM_TIDE = Object.freeze({
  box: Object.freeze([-135, 78, 192, 156]),
  uniforms: Object.freeze({
    filmBayA: { value: null },
    filmBayC: { value: null },
    filmBayOn: { value: 0 },
  }),
});
// filmTideAt(p): the film water's height there and how much higher it lately stood; the second is
// under 0 while the page's own water stands.
export const filmTideGlsl = ([s, n, ds, dn] = FILM_TIDE.box) =>
  `uniform sampler2D filmBayA,filmBayC;uniform float filmBayOn;
vec2 filmTideAt(vec2 p){if(filmBayOn<.5)return vec2(0.,-1.);vec2 u=vec2((dot(p,${glslVec(NX, NZ)})-${glsl(n)})/${glsl(dn)},(dot(p,${glslVec(TX, TZ)})+${glsl(-s)})/${glsl(ds)});
float a=texture2D(filmBayA,u).x;return vec2(a,clamp(texture2D(filmBayC,u).z-a,0.,3.));}`;
// Where the water meets that stone, drawn by the sea and by the stone's own foot alike, so
// neither ends at a hard line. filmHeave(p): the swell's height there. filmLap(c, p, d, al,
// px, b): over the colour c of a point d feet out from the waterline (under 0 up the stone),
// the water darkens where it laps, then torn foam: a lace of thin borders round holes, thick
// against the stone and thinning outward, wide where it gathers and gone in other places,
// The swell works it: soon after a crest strikes, white water climbs and spreads, then drains slowly
// back and thins (wash), and the lace rides in and out with the waves (slosh). Up the stone it changes with
// the height, straight up as the lens sees it, or every shred would lean one way like a comb; how high it climbs strays along the foot. al: the pixel's footprint along the water, away
// from the lens, where it is longest; px: its width across. The lace is averaged over four places
// along it, so at a low angle it keeps every border the pixel's width can hold and never steps.
export function filmLapGlsl({ lap, foam, low, high } = FILM_SHORE, sea = SEA) {
  const [first, second] = waveTerms(sea.swell),
    heave = waveTerms(sea.swell)
      .map(
        ({ k, a, d, w }, i) =>
          `${glsl(a)}*sin(dot(${glslVec(...d)},p)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 1.7)})`,
      )
      .join("+"),
    // One size of border: where the noise crosses its middle, about 0 with spread 1.
    shares = [0.7, 0.65, 0.5, 0.35],
    turns = [
      "mat2(.8,.6,-.6,.8)",
      "mat2(.28,-.96,.96,.28)",
      "mat2(-.6,.8,-.8,-.6)",
      "mat2(.8,.6,-.6,.8)",
    ],
    drifts = [
      [0.05, -0.03],
      [-0.08, 0.06],
      [0.12, 0.09],
      [-0.17, 0.15],
    ],
    borders = foam.cells
      .map(
        (cell, i) =>
          `{float f=1.-smoothstep(.3,.95,fine/${glsl(cell)});lace+=${glsl(shares[i])}*f*(1.-abs(seaNoise(${turns[i]}*q/${glsl(cell)}+seaTime*${glslVec(...drifts[i])})-.5)*5.5);lost+=${glsl(shares[i] ** 2)}*(1.-f*f);}`,
      )
      .join("\n"),
    pockets = foam.pockets
      .map(
        ([x, z, radius]) =>
          `pk=(p-${glslVec(x, z)})*${glsl(1 / radius)};pocket=max(pocket,exp(-dot(pk,pk)*1.6));`,
      )
      .join("\n");
  return `// The film water's own height and how much higher it lately stood (filmTideAt()); y under 0: the page's swell.
vec2 filmTide=vec2(0.,-1.);
float filmHides=0.,filmFrom=1e4;vec2 filmWay=vec2(1.,0.);vec3 filmRay=vec3(0.,1.,0.);
float filmHigh(){return smoothstep(${glsl(low[0])},${glsl(low[1])},seaKey.y);}
float filmHeave(vec2 p){return filmTide.y<0.?${heave}:filmTide.x;}
vec3 filmLap(vec3 c,vec2 p,float d,vec2 al,float px,float b){
c=mix(c,${glslVec(...lap.colour)},${glsl(lap.most)}*exp(-d*d*${glsl(1 / lap.reach ** 2)}));
if(d>6.5)return c;
float a1=dot(${glslVec(...first.d)},p)*${glsl(first.k)}-seaTime*${glsl(first.w)},a2=dot(${glslVec(...second.d)},p)*${glsl(second.k)}-seaTime*${glsl(second.w)}+1.7,since=1.5707963-a1-${glsl(foam.lag * first.w)},
wash=(.5+.5*cos(since-.6*(1.-cos(since))))*mix(.5,1.,.5+.5*sin(a2));
vec2 slosh=${glsl(foam.slosh)}*(${glslVec(...first.d)}*cos(a1)+${glsl(second.a / first.a)}*${glslVec(...second.d)}*cos(a2));
float pocket=0.,fp=length(al),fine=max(px,fp*.25);vec2 pk;
${pockets}
wash=max(wash,.62*pocket);
// Under the film's water it is only the line where the two meet: that water's own froth lies beyond it.
bool own=filmTide.y>=0.;if(own){pocket=0.;wash=.34+.5*smoothstep(.1,1.2,filmTide.y);}
float gather=smoothstep(.3,.75,.6*seaNoise(p/2.3+seaTime*vec2(.012,.008))+.4*seaNoise(p.yx/.9-seaTime*vec2(.02,.014))),
reach=mix(${glsl(foam.reach[0])}+${glsl(foam.reach[1])}*gather*gather,${glsl(foam.reach[2])},pocket)*(.5+.8*wash);
// How thick it lies: 1 against the stone, 0 at its outer edge; a little way up the stone.
float thick=(1.-smoothstep(0.,1.,max(d,0.)/reach))*smoothstep(-(.35+.9*wash)*(.3+1.5*seaNoise(p*1.3+seaTime*.07)),-.05,d),lie=1.3*(wash-.4)+mix(-2.1,-.6,thick)+1.5*(gather-.5)+.9*pocket+.4*exp(-d*d*16.)*min(.25/fp,1.),torn=0.;
if(thick>0.)for(int i=0;i<4;i++){vec2 at=p+al*(float(i)*.25-.375),q=at-slosh+.45*min(d,0.)*normalize(al+1e-6)+.4*vec2(seaNoise(at*1.9+seaTime*.11),seaNoise(at.yx*1.9-seaTime*.09));
float lace=0.,lost=0.;
${borders}
float soft=.55+.5*sqrt(lost);torn+=.25*smoothstep(-soft,soft,1.5*lace+lie)*(.55+.45*smoothstep(-.4,1.,lace));}
// The sky alone lights white water in the shade: pale, never the shadow's violet.
vec3 lit=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));lit=mix(lit,dot(lit,vec3(.2126,.7152,.0722))*vec3(1.02,1.,.97),.7*filmHigh()*(1.-seaSun));
torn*=smoothstep(0.,.15+fp,reach-d)*smoothstep(0.,.45,thick)*(.6+.4*thick);
// (That water often falls lower than this line: what stays on the stone then is a few thin shreds of its own colour, no bar.)
if(own){torn*=(1.-smoothstep(.3,1.3,d))*mix(.12,.6,smoothstep(.38,.66,seaNoise(p*2.7+seaTime*.05)*.6+seaNoise(p*7.1)*.4));lit=dot(lit,vec3(.2126,.7152,.0722))*vec3(1.12,.965,.95);}
return mix(c,${glsl(sea.surf.albedo)}*${glslVec(...foam.tint)}*mix(vec3(1.),${glslVec(...high.foam)},filmHigh())*lit,${glsl(foam.cover)}*torn*(1.-${glsl(sea.text)}*b));}`;
}
// The stone's light in the sea's mirror at the height the ray meets it, and how much of it the
// sea mirrors under this sun.
const FILM_STONE = `(${glslVec(...FILM_SHORE.mirror)}*mix(${glsl(FILM_SHORE.foot)},${glsl(FILM_SHORE.crown)},smoothstep(0.,${glsl(FILM_SHORE.rise)},by)))`,
  FILM_MIRROR = `mix(1.,${glsl(FILM_SHORE.high.mirror)},filmHigh())`;
// Before the stone, on the lens's side, the low sun's glints ease off (FILM_SHORE.calm), out past
// the shore's own field: by the page's outline (filmFrom, filmWay), a foot or so from this stone's.
const FILM_CALM = (({ least, most, out }) =>
  `
{float calm=(1.-filmHigh())*(1.-smoothstep(${glsl(out[0])},${glsl(out[1])},filmFrom))*smoothstep(.1,.7,dot(normalize(filmWay+1e-5),-normalize(V.xz+1e-5))),cy=dot(c,vec3(.2126,.7152,.0722));
if(cy>${glsl(least)}){c*=mix(1.,(${glsl(most)}-${glsl(most - least)}*exp((${glsl(least)}-cy)/${glsl(most - least)}))/cy,calm);c=mix(c,dot(c,vec3(.2126,.7152,.0722))*vec3(1.18,.97,.8),.35*calm*smoothstep(${glsl(least)},${glsl(least * 2)},cy));}}`)(
  FILM_SHORE.calm,
);
// On the sea the page's own white water about the stacks gives way to it. Right at its foot the
// water mirrors the stone too: the page's own outline, which the mirrored ray meets, is not quite
// this stone's, and between the two a strip of bright sky would ring it. Only where the ripple's
// ray runs into the stone (sq points straight out from it): never beside it or on its sunny side.
const FILM_CONTACT = `
if(filmShoreOn*coastStudy>.5){sf=0.;float into=dot(normalize(filmRay.xz+1e-5),-normalize(sq+1e-5)),foot=smoothstep(.2,.6,into)*(1.-smoothstep(.8,2.4,se/max(into,.1)))*(1.-filmHides);
c+=foot*(min(F*${glslVec(...FILM_SHORE.mirror)}*${FILM_MIRROR}-refl,0.)-glit);glit*=1.-foot;
c=filmLap(c,P.xz,max(se,0.),normalize(V.xz+1e-6)*fp,fp*max(-V.y,.01),b);}`;
// The nearest stone's distance in `se`, its way out in `sq`; and a ripple whose ray meets stone
// does not see the low sun behind it either.
const filmShoreGlsl = ({ box, span, tide, dim, glint, clear } = FILM_SHORE) =>
  `if(filmShoreOn*coastStudy>.5){filmFrom=se;filmWay=sq;vec2 fq=(P.xz-vec2(${glsl(box[0])},${glsl(box[1])}))/vec2(${glsl(box[2])},${glsl(box[3])});se=1e4;
if(fq.x>0.&&fq.y>0.&&fq.x<1.&&fq.y<1.){float fy=clamp((P.y-vSeaY)*${glsl(1 / tide)},-1.,1.);vec3 fw=vec3(max(-fy,0.),1.-abs(fy),max(fy,0.));float ft=dot(texture2D(filmShore,fq).rgb,fw);
if(ft<.995){se=${glsl(span[0])}+${glsl(span[1])}*ft;sq=vec2(dot(texture2D(filmShore,fq+vec2(.004,0.)).rgb,fw)-ft,dot(texture2D(filmShore,fq+vec2(0.,.0053)).rgb,fw)-ft);}}
float cut=1.-mix(mix(${glsl(glint[0])},1.,smoothstep(${glsl(clear[0])},${glsl(clear[1])},se)),${glsl(glint[1])},filmHigh());c-=filmHides*(mix(${glsl(dim[0])},${glsl(dim[1])},filmHigh())*(c-refl-glit)+cut*glit);glit*=1.-cut*filmHides;}`;

// The white water about each stack's waterline (its section there: stretched
// along the lean's heading), reaching furthest on the side the swell comes
// from, as GLSL adding to `sf` at the sea's point P. trails: whether the coast's own shots draw a collar and
// trailing arms about each stack (the film's sea makes its own white water there; about the film's stacks the
// page's stands back, as the rest of it does).
export function stacksSurfGlsl(stacks = STACKS, sea = SEA, film = false, trails = true) {
  // The swell breaks on each stack's seaward side, white water hugging its
  // waterline all round, and in its lee only thin strands trail away (a third
  // of the thickness, so only the lace's strands show).
  // Each stack's distance out from its waterline (its outline, `se`, the nearest's, and `seNext`, the next one's):
  // they stand far enough apart that only the nearest's white water reaches a point,
  // and the swell strikes it there (seaSurge() at its rock) once.
  const heading = sea.swell[0][2] * RAD,
    seaward = [-Math.cos(heading), -Math.sin(heading)],
    near = stacks.list.map((stack, k) => {
      const [, , , half, stretch] = stack,
        { h, tilt } = stackFrame(stack),
        profile = stackWaterlineProfile(stacks, k);
      return `{vec2 q=P.xz-${glslVec(...profile.center)},p=vec2(dot(q,${glslVec(-h[1], h[0])})/${glsl(half * stretch * profile.taper)},dot(q,${glslVec(...h)})/${glsl(half * tilt * profile.taper)});float r=max(length(p),1e-4),e=(r-stackOutline(p/r,${glsl(STACK_FEET[k][0])},${glslVec(...STACK_FEET[k].slice(1, 5))},${glslVec(...STACK_FEET[k].slice(5, 9))},${glslVec(...STACK_FEET[k].slice(9))}))*${glsl(half)};if(e<se){seNext=se;se=e;sq=q;}else seNext=min(seNext,e);}`;
    });
  return `float se=1e4,seNext=1e4;vec2 sq=vec2(1.,0.);
${near.join("\n")}${film ? `\n${filmShoreGlsl()}` : ""}
if(se<${glsl(stacks.surf * 1.75)}){vec2 sd=normalize(sq+1e-4),sg=seaSurge(P.xz-sd*max(se,0.));float e=se,facing=.5+.5*dot(sd,${glslVec(...seaward)}),breaks=seaWash(sg,0.),torn=.6*seaNoise(P.xz*1.3+seaTime*vec2(.05,-.04))+.4*seaNoise(P.zx*3.1-seaTime*vec2(.07,.05)),ragged=e+.34*(torn-.5),body=(1.-smoothstep(.02,.25+1.1*max(facing,.7*coastStudy),ragged))*mix(.15+.8*coastStudy,1.,facing)*(.3+.7*breaks),splash=max(.55*(1.-smoothstep(0.,${glsl(stacks.surf)}*(.35+.9*facing),e)),seaWash(sg,max(e,0.)*${glsl(sea.surf.reach / stacks.surf)}/(.35+.9*facing)))*facing,tail=(1.-smoothstep(.25,${glsl(stacks.surf)}*(.4+1.1*(1.-facing)),e))*smoothstep(.2,.85,breaks)*(.32+.5*coastStudy)*(1.-facing);
sf=max(body,max(splash,tail))*mix(.28,1.32,smoothstep(.3,.62,torn));${film ? FILM_CONTACT : ""}}${film ? FILM_CALM : ""}${
    trails
      ? `
// In the coast's own shots, seen from near, each swell leaves a stack its own white water: a collar that wraps the
// whole foot, swells as the crest strikes and drains to a ragged line; and two arms that part round the rock and trail
// off with the swell, drawn out in threads that tear and go: short ones where the eye looks along them.
if(coastStudy>.5&&${film ? "filmShoreOn<.5&&" : ""}se<${glsl(stacks.trail[0])}){vec2 dw=${glslVec(Math.cos(heading), Math.sin(heading))},w=sq+g*1.6;w=vec2(dot(w,dw),dot(w,vec2(-dw.y,dw.x)));vec2 sd=normalize(sq+1e-4);
float out_=max(se,0.),wide=max(length(sq)-out_,2.5),struck=seaWash(seaSurge(P.xz-sd*out_),0.),facing=.5-.5*dot(sd,dw),rag=.5*seaNoise(P.xz*.55+seaTime*vec2(.04,-.03))+.32*seaNoise(P.zx*1.5-seaTime*vec2(.05,.06))+.18*seaNoise(P.xz*3.7);
float collar=max(1.-smoothstep(.15,(${glsl(stacks.collar[0])}+${glsl(stacks.collar[1])}*struck)*(.75+.5*facing),se+2.6*(rag-.5)),1.-smoothstep(.1,.85,se+1.1*(rag-.5)));
float past=max(w.x-wide*.3,0.),bend=1.6*(seaNoise(vec2(w.x*.17-seaTime*.05,sq.x*.02+4.))-.5)*min(past*.25,1.5),side=abs(w.y+bend),arm=abs(side-wide*(.92+.022*past))/(.8+.15*past);
float thread=.5*seaNoise(vec2(w.x*.15-seaTime*.11,(w.y+bend)*.75+7.))+.32*seaNoise(vec2(w.x*.42-seaTime*.26,(w.y+bend)*1.7))+.18*seaNoise(vec2(w.x*1.1,w.y*2.9));
float trail=max(1.-smoothstep(.15,1.35,arm),.55*(1.-smoothstep(wide*.6,wide*1.1,side)))*smoothstep(-.5*wide,.5*wide,w.x)*exp(-past/${glsl(stacks.trail[1])})*smoothstep(.36,.70,thread+.22*exp(-past*.22))*smoothstep(0.,2.5,seNext-se)*mix(1.-smoothstep(5.,13.,past),1.,coastClouds)*(1.-smoothstep(${glsl(stacks.trail[0] * 0.6)},${glsl(stacks.trail[0])},se));
sf=max(collar*mix(.62,1.1,smoothstep(.3,.6,rag)),${glsl(stacks.trail[2])}*trail);}`
      : ""
  }`;
}

// A shot's low mist, at a point vW of the cliffs, their stacks or the falls: it lies on the
// land alone, gone 10 units past the fault, where the coast's own air (coastAir()) takes over.
// Off the coast's own shots it takes the horizon's light, as the sea behind it and the wet plain before it
// do (hill-silhouette.js HORIZON_AIR): the mist's own colour drew the shelf as a blue step along the far rim.
// Needs seaCoast() (coastGlsl()) and the mist's uniforms.
const landMist = () =>
  `{float ml=length(vW-cameraPosition);
if(uMist.w>0.)c=mix(c,mix(mix(vec3(dot(seaAir,vec3(.2126,.7152,.0722))),seaAir,${glsl(SEA.air.warmth)}),uMist.rgb,coastStudy),uMist.w*mix(.75,1.,coastStudy)*(1.-smoothstep(-2.,10.,-seaCoast(vW.xz)))*smoothstep(55.,190.,ml));}`;

// Rock under the low evening sun of The falls and Over the fault turns gold, a little darker: the
// shelf's tops, and the bedrock inland of them (terrain-build.js shadeCoastBedrock()).
export const COAST_GOLD = Object.freeze([1.05, 0.86, 0.62]);

// The coast's stone (coast-rock.js): its light is baked, so nothing here lights it again. knee: a
// stored value s is light knee*s*s/(1-s*s). low: the key's height that parts the two suns.
// contrast, exposure: the low sun's light was graded at the first contrast and the shot is at the
// other; the stone alone makes up the difference. air: the thin air of the low sun's picture, per
// foot, with the salt mist's strength and height; airColour, airSun: its colours; airFoot: how much
// of it clears off the wet foot, and up to what height. sharpen: the maps are read a little sharper
// than their footprint face-on, a little softer where a face turns edge-on. grain: how far the
// scan's colour shows, close to the lens only.
export const ROCK_LOOK = Object.freeze({
  knee: 0.15,
  low: Object.freeze([0.14, 0.18]),
  contrast: Object.freeze([1.9, 1.75]),
  exposure: 0.549,
  air: Object.freeze([0.0074, 0.034, 2.6]),
  airColour: Object.freeze([0.376, 0.241, 0.214]),
  airSun: Object.freeze([0.09, 0.038, 0.007]),
  airFoot: Object.freeze([0.7, 1.6]),
  sharpen: Object.freeze([-0.5, 0.4]),
  grain: 0.45,
  // How much of the scan's own hue its grain keeps; the relief of the plain's own detail map near the lens.
  scanHue: 0.3,
  relief: Object.freeze([1.3, 0.5]), // under the low sun, by day
  // Feet from the lens at which that grain and relief begin to fade, and are gone: the land has them, the stacks
  // stand past it in their own baked detail.
  near: Object.freeze([45, 74]),
  // The land's level top beside the stacks' light: under the low sun, by day, and wet with the plain's soil at the seam.
  top: Object.freeze([0.8, 0.8]),
  // The land under the low sun: how far its lit edges and joints stand out from the light about them; the light
  // under which its shade deepens, and how far; the light its brightest tops ease off from, before the shot's limit.
  land: Object.freeze({ edge: 0.35, pivot: 0.12, part: 0.4, lit: 0.42 }),
  // The land's shaded and its lit stone as the low sun's map stores them.
  edge: Object.freeze([0.63, 0.83]),
  // One point of the rim stood over the others as a dark triangle before the beach: about its place (x, z, the feet
  // it reaches) no rock passes this height by more than a part of what it had.
  tooth: Object.freeze([80.6, 65.2, 1.9, 0.94, 0.25]),
  // Feet in from the fault: the plain's soil begins to lie over the shelf, and covers it (STONE_SEAT). Nearer the
  // fault the ground, on its wide cells, may already be falling to the sea.
  soil: Object.freeze([7.4, 9.7]),
  stain: 0.42,
  // The day sun's gold on lit stone; the land's light between and in the breaks of the cloud, and their size in feet.
  gold: Object.freeze([1.13, 1, 0.8]),
  breaks: Object.freeze([0.72, 0.72, 17]),
  // The day sun's stone as its map stores it: its colour, and its light where it lies level in the sun.
  stone: Object.freeze([1.45, 0.9, 0.64]),
  level: 1.1,
  // The least light in the land's joints and hollows, a share of the shot's highlight limit.
  floor: 0.0142,
});

// The falls seen from before, whole (a phone's frame, `fallsFace`). There the eye looks under the lip and through
// the thin water at the wall. wall: the light its wet stone keeps to, and how far its black joints and bright faces
// draw in to it. lip: how much of the clear water at the brink covers what is behind, and the white threads that
// run in it from there. veil: the fine spray between the strands. rag: over how many feet its left side thins into
// strands, and side: how far in from the sheet's own edge the last of them hangs. ends: about where along the lip
// (feet) the water over it ends on that side, and how raggedly. foot: the size of the water thrown up where it lands
// (whole, its drops read from here as white beads), and between which places along the lip (feet) it goes with those
// strands.
export const FALLS_FACE = Object.freeze({
  wall: Object.freeze([0.07, 0.6]),
  lip: Object.freeze([0.8, 0.75]),
  veil: 0.17,
  rag: 3,
  side: 2.4,
  ends: Object.freeze([2.4, 1.4]),
  foot: Object.freeze([0.75, 0.2, 2]),
});

// In the coast's own shots each swell runs up the stacks' feet, higher in a set and in some places than in
// others, and pours back down them: the sea's own lace, drawn out as it falls, thinning until it breaks
// (seaSurge()); the stone it leaves stands dark until the next. First what it wets, then its white over the rest.
const COAST_WASH = [
  `float pours=0.;if(coastStudy*waterOn>.5&&vSeam<-6.&&hs<5.){float along=vW.x*.83-vW.z*.56;vec2 sg=seaSurge(vW.xz);
float top=(.35+1.5*seaNoise(vec2(along*.31+4.,2.))+.8*(seaNoise(vec2(along*1.4,7.))-.5))*(.45+1.35*smoothstep(.2,1.5,sg.x))*smoothstep(-.05,.6,sg.y),fall=max(sg.y-.6,0.),ragged=.5*(seaNoise(vec2(along*2.7,vW.y*1.1+fall*.5))-.5);
c*=1.-.24*(1.-smoothstep(top*.8,top+.3,hs+ragged))*(1.-smoothstep(2.4,4.8,sg.y));
vec2 q=vec2(along+.35*(seaNoise(vec2(along*.9,vW.y*1.3))-.5),vW.y*.9+fall*.7*(1.+.25*fall)),u;
pours=foamOver(q,vec2(dFdx(along),dFdx(vW.y)*.9),vec2(dFdy(along),dFdy(vW.y)*.9),(.9*(1.-smoothstep(top*.1,top,hs+ragged)))*smoothstep(0.,.25,sg.y)*exp(-fall*.62),u).x;}`,
  `if(pours>0.){float lit=dot(seaLight(vec3(0.,1.,0.),0.),vec3(.2126,.7152,.0722));c=mix(c,lit*vec3(.90,.58,.53),pours*.85*(1.-.9*b));}`,
];

// film: where the film may load, the stone's maps may stand packed (film-pack.js): both suns'
// greys in one map, a hue as green and blue over red. `rockPack` says so.
function cliffFragment(lib, film = false) {
  const light = (sun, map) =>
      film ? `dot(${map}.rg,vec2(${sun ? "1.-rockPack,rockPack" : "1.,0."}))` : `${map}.r`,
    hue = (map) => (film ? `rockHue(${map})` : `${map}.rgb`);
  return `#define SEA_PI 3.1415927
uniform float seaTime, waterOn;
uniform vec4 uMist, babelFlash, cliffRiver;
uniform vec2 cliffFlow;
uniform sampler2D rockCoast, rockCoastHue, rockDay, rockDayHue;
uniform sampler2D coastAlbedo;
uniform sampler2D coastDetail;
uniform float coastAlbedoOn, coastDetailOn, rockOn, fallsFace;
uniform mat4 projectionMatrix;
varying vec3 vW, vN, vRock;
uniform sampler2D waterSlabs;
varying float vSeam;
varying vec2 vRockUv;
varying vec4 vSlateClip;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${NOISE_GLSL}
${film ? "uniform float rockPack;\nvec3 rockHue(vec4 h){return rockPack>.5?vec3(1.,h.rg):h.rgb;}\n" : ""}${coastGlsl()}
${wetStoneGlsl}
${landGlsl()}
${film ? "" : `${surgeGlsl()}\n${beachFrameGlsl}\n${foamGlsl}`}
// The slabs' cracks on a steep face, read along the two ways it may run and passed from one to the other over its turn:
// chosen point by point they met in cut steps.
float slabCut(vec2 ways,float high,float turn,float side){float a=turn>0.?texture2D(waterSlabs,vec2(ways.x,high+.15*ways.x)/side+.31).g:0.,c=turn<1.?texture2D(waterSlabs,vec2(ways.y,high+.15*ways.y)/side+.31).g:0.;a=mix(c,a,turn);return a*a*${glsl(COAST_SHELF.full / 0.44)};}
vec3 rockScan(vec2 p,vec2 px,vec2 py){vec3 a=textureGrad(coastAlbedo,p,px,py).rgb/${glslVec(...COAST_ALBEDO.mean)};return mix(vec3(dot(a,vec3(.2126,.7152,.0722))),a,${glsl(ROCK_LOOK.scanHue)});}
void main(){
vec3 N=normalize(vN),E=normalize(cameraPosition-vW);float l=length(vW-cameraPosition),b=slateBehindText(),day=smoothstep(${glsl(ROCK_LOOK.low[0])},${glsl(ROCK_LOOK.low[1])},seaKey.y);
// The light that leaves the full sculpt for the lens (coast-rock.js), under the sun of the shot.
float edge=1.-abs(dot(N,E)),bias=mix(${glsl(ROCK_LOOK.sharpen[0])},${glsl(ROCK_LOOK.sharpen[1])},smoothstep(.62,.95,edge)),s=day>.5?${light(1, "texture2D(rockDay,vRockUv,bias)")}:${light(0, "texture2D(rockCoast,vRockUv,bias)")};
// Seen from near, the map's points are wider than the picture's: the low sun's shadows on the land keep their edge.
if(day<.5&&vSeam>-3.){vec2 px=fwidth(vRockUv*vec2(textureSize(rockCoast,0)));float w=.5*clamp(max(px.x,px.y),.16,1.),t=clamp((s-${glsl(ROCK_LOOK.edge[0])})/${glsl(ROCK_LOOK.edge[1] - ROCK_LOOK.edge[0])},0.,1.);s+=${glsl(ROCK_LOOK.edge[1] - ROCK_LOOK.edge[0])}*(smoothstep(.5-w,.5+w,t)-t);}
vec3 hue=day>.5?${hue("texture2D(rockDayHue,vRockUv)")}:${hue("texture2D(rockCoastHue,vRockUv)")};s*=s;hue*=hue;
vec3 c=${glsl(ROCK_LOOK.knee)}*s/max(1.-s,.02)*hue/max(dot(hue,vec3(.2126,.7152,.0722)),.02);
// Until the stone is here its stand-in takes a plain light (coastRockStub()).
if(rockOn<.5){float br=seaNoise(vec2(vRock.x+vRock.z*.7,vRock.y*1.5)*.8)*.55+seaNoise(vec2(vRock.x-vRock.z,vRock.y*1.9)*2.1)*.45,bed=abs(fract(vRock.y/2.4+.5*br)-.5)*2.;
c=vec3(.40,.245,.165)*(.5+1.7*max(dot(normalize(N+vec3(br-.5,.6*(bed-.5),.5-br)*1.3),normalize(seaKey.xyz)),0.))*(.55+.9*br)*(1.-.4*smoothstep(.8,.97,bed));}
// The plain's own ground (drawn before this mesh) shows through where its soil has drifted over the shelf:
// long tongues, small drifts and grit, so the seam has no line of its own.
float tongue=seaNoise(vRock.xz/3.1+4.)*.55+seaNoise(vRock.xz/1.05)*.28+seaNoise(vRock.xz/.34)*.17-.5;
float cover=1.;
float inland=vSeam+tongue*5.2;
if(vSeam>2.5){float w=.06+.0012*l;
// Along the river's banks the stone keeps its cover: the ground falls away to the bed there.
float bank=1.-smoothstep(cliffRiver.w+1.8,cliffRiver.w+4.2,abs((vW.x-cliffRiver.x)*cliffFlow.y-(vW.z-cliffRiver.y)*cliffFlow.x)+tongue);cover=1.-smoothstep(${glsl(ROCK_LOOK.soil[0])},${glsl(ROCK_LOOK.soil[1])},vSeam+tongue*2.8-4.5*bank*(1.-coastStudy*waterOn));
cover=smoothstep(.5-w*2.2,.5+w*2.2,cover+(seaNoise(vRock.xz/.11)-.5)*.55*(1.-smoothstep(25.,70.,l)));
// The shelf's own inner end, and joints no light reaches, lie under the soil.
vec3 flat_=cross(dFdx(vRock),dFdy(vRock));float buried=smoothstep(7.8,8.6,vSeam);
cover*=1.-buried*(1.-smoothstep(.3,.6,abs(flat_.y)/max(length(flat_),1e-9))*smoothstep(.02,.1,dot(c,vec3(.2126,.7152,.0722))));
// Far off, or seen along the ground from a low eye, the sea stands behind this edge and is not drawn yet: there
// the stone is wholly here or not at all, or it would mix with black.
if(l>90.||E.y<.18)cover=step(.5,cover);
if(cover<.02)discard;}
float level=smoothstep(.25,.8,N.y)*smoothstep(-4.,-1.5,vRock.y)*smoothstep(-3.,1.,vSeam);
c*=mix(1.,day>.5?${glsl(ROCK_LOOK.top[1])}:${glsl(ROCK_LOOK.top[0])},level)*(1.-${glsl(ROCK_LOOK.stain)}*(1.-coastStudy*waterOn)*level*smoothstep(1.5,7.5,inland));
// On the level the plateau's own slabs run on over the sculpt to its broken edge (coast-river.js), under the
// sculpt's own light: no crack stops where the two meet. All of it stands in the evening's two colours.
float cloud=1.;if(day*coastStudy*waterOn>.5){vec3 lum=vec3(.2126,.7152,.0722);cloud=cloudBreak(vW.xz);float y=dot(c,lum),land=smoothstep(-6.,-2.,vSeam);
float flat_=smoothstep(mix(.8,.5,coastClouds),mix(.94,.74,coastClouds),N.y)*smoothstep(mix(-3.6,-5.5,coastClouds),mix(-2.2,-4.,coastClouds),vRock.y)*mix(smoothstep(3.,7.,vSeam+tongue*3.),smoothstep(-5.,-3.,vSeam+tongue),coastClouds);
vec3 light=c/max(y,1e-3);light=mix(vec3(1.),light/${glslVec(...ROCK_LOOK.stone)},.5)*y/${glsl(ROCK_LOOK.level)};
vec3 slab=slabLight(vW.xz,-.4);light=mix(light,slab*pow(clamp(y/${glsl(ROCK_LOOK.level * 0.55)},.08,1.4),.75),flat_);
// What stands steep is broken as they are, from its own side.
float steep=coastClouds*(1.-smoothstep(.5,.74,N.y));if(steep>0.){float cut=slabCut(vW.zx+.15*vW.y,vW.y*1.2,smoothstep(.4,.6,N.x*N.x/max(1.-N.y*N.y,1e-3)),${glsl(COAST_SHELF.side / 1.7)});light*=mix(1.,clamp(cut,.35,1.45),steep*mix(.45,.7,land));}
// What it turns from the sun, which stands beyond the stacks there, has the sky's light alone.
float turned=smoothstep(.16,-.14,dot(N,normalize(seaKey.xyz))+.16*coastUpright)*coastClouds;
c=mix(c,eveningOn(light*(1.-.12*turned),mix(1.,cloud,land)*(1.-turned),mix(${glsl(LAND_EVENING.warm[0])}+${glsl(LAND_EVENING.warm[1])}*coastUpright,${glsl(LAND_EVENING.warm[2])}*coastUpright,land)),max(coastClouds,flat_));}
// On the land the page's own scan carries the grain a map cannot hold.
float close=1.-smoothstep(${glsl(ROCK_LOOK.near[0])},${glsl(ROCK_LOOK.near[1])},l);
if(coastAlbedoOn>.5&&close>0.){vec3 dx=dFdx(vRock),dy=dFdy(vRock),a=cross(dx,dy);a=abs(a)/max(length(a),1e-9);ivec3 ma=a.x>a.y&&a.x>a.z?ivec3(0,1,2):a.y>a.z?ivec3(1,2,0):ivec3(2,0,1);
vec2 p=vec2(vRock[ma.y],vRock[ma.z])/${glsl(COAST_DETAIL.tile)},px=vec2(dx[ma.y],dx[ma.z])/${glsl(COAST_DETAIL.tile)},py=vec2(dy[ma.y],dy[ma.z])/${glsl(COAST_DETAIL.tile)};
c*=mix(vec3(1.),clamp(rockScan(p,px,py),vec3(.5),vec3(1.8)),${glsl(ROCK_LOOK.grain)}*close*(1.-.6*b));
if(coastDetailOn>.5){vec2 g=textureGrad(coastDetail,p,px,py).rg*2.-1.;vec3 t=vec3(0.);t[ma.y]=g.x;t[ma.z]=g.y;c*=clamp(1.+mix(${glsl(ROCK_LOOK.relief[0])}*smoothstep(.3,.7,s),${glsl(ROCK_LOOK.relief[1])},day)*close*(1.-.6*b)*dot(t,normalize(seaKey.xyz)+vec3(0.,.4,0.)),.55,1.6);}}
// The swell wets the foot as it rises and drains back between crests.
float hs=vW.y-vSeaY;
if(hs<4.){float line=.8+.35*sin(seaTime*.55+vW.x*.21+vW.z*.17)+.5*(seaNoise(vec2(vW.x*1.9+vW.z*1.3,vW.y*.7))-.5)+.22*(seaNoise(vec2(vW.x*6.1-vW.z*4.7,vW.y*2.3))-.5);line+=day*(.55+.7*seaNoise(vec2(vW.x*.9-vW.z*.7,vW.y*.12+3.)));c*=1.-mix(vec3(.34),vec3(.62,.64,.62),day*step(vSeam,-6.))*(1.-smoothstep(line-mix(.12,.5,day),line+.16,hs));}
${film ? "" : COAST_WASH[0]}
// The falls keep the stone behind and about them wet and dark.
float wet=cliffRiver.w>0.?flowWet(vW.xz,hs):0.;c*=1.-.55*wet;
// The wall about the falls is broken as the land's slabs are (coast-river.js COAST_SHELF): its picture is too broad
// to hold that. At its foot the pool laps up it, never to one line.
if(day*waterOn>.5&&N.y<.7&&vSeam<4.){vec2 to=vW.xz-cliffRiver.xy;float near=1.-smoothstep(13.,20.,length(to)),wall=near*(1.-smoothstep(.4,.7,N.y));
if(wall>0.){vec2 across=vec2(-cliffFlow.y,cliffFlow.x);float turn=smoothstep(.62,.88,abs(dot(N.xz,across))/max(length(N.xz),1e-3));vec2 ways=vec2(dot(to,cliffFlow)*1.1,dot(to,across));float along=turn>.5?ways.x:ways.y;
float cut=slabCut(ways+.12*hs,hs*1.25,turn,${glsl(COAST_SHELF.side / 1.9)});c*=mix(1.,clamp(cut,.3,1.5),.7*wall*(1.-.6*b));
float lap=hs-${glsl(BEACH.pool)},high=.12+.9*pow(seaNoise(vec2(along*.8+3.,seaTime*.23)),2.)+.2*seaNoise(vec2(along*2.9,seaTime*.6+5.));
// Wet and dark as high as it reaches, with rags of froth left hanging low on it: never a band of white.
if(lap<2.4){c*=1.-.5*(1.-smoothstep(high*.7,high+.45,lap))*wall;vec2 q=vec2(along,hs*1.3-seaTime*.12);
float rag=.5*seaNoise(q*2.3+seaNoise(q*1.1+7.)*2.)+.3*seaNoise(q*5.9+11.)+.2*seaNoise(q*13.7),froth=smoothstep(.5,.66,rag-.5*max(lap,0.)/high+.1)*(1.-smoothstep(high*.5,high,lap))*wall;
c=mix(c,${glslVec(...BEACH.foam)}*(seaLight(vec3(0.,1.,0.),0.)*.45),froth*.6*(1.-.9*b));}}}
if(fallsFace>0.)c*=mix(1.,pow(${glsl(FALLS_FACE.wall[0])}/max(dot(c,vec3(.2126,.7152,.0722)),1e-4),${glsl(FALLS_FACE.wall[1])}),fallsFace*wet);
c*=1.+babelFlash.x*(1.-b)*2.5;
// The evening's own gold on what the low sun reaches, and broad breaks of cloud over the land.
if(day>.5){float lit=smoothstep(.12,.6,dot(c,vec3(.2126,.7152,.0722)));c*=mix(vec3(1.),${glslVec(...ROCK_LOOK.gold)},lit);
c*=mix(1.,${glsl(ROCK_LOOK.breaks[0])}+${glsl(ROCK_LOOK.breaks[1])}*smoothstep(.36,.64,seaNoise(vW.xz/${glsl(ROCK_LOOK.breaks[2])}+3.7)),smoothstep(-4.,1.,vSeam)*(1.-b)*(1.-coastClouds));}
if(day<.5){float land=smoothstep(-3.,1.,vSeam);
if(land*rockOn>0.){float wide=texture2D(rockCoast,vRockUv,bias+2.6).r,y=dot(c,vec3(.2126,.7152,.0722));wide*=wide;
c=mix(c,c*pow(clamp((s+.012)/(wide+.012),.35,2.4),${glsl(ROCK_LOOK.land.edge)})*pow(clamp(y/${glsl(ROCK_LOOK.land.pivot)},.2,1.),${glsl(ROCK_LOOK.land.part)})*pow(max(y/${glsl(ROCK_LOOK.land.lit)},1.),-.7),land*(1.-.6*b));}
c*=pow(max(dot(c,vec3(.2126,.7152,.0722))*${glsl(ROCK_LOOK.exposure)},1e-4),${glsl(ROCK_LOOK.contrast[0] / ROCK_LOOK.contrast[1] - 1)});
float y0=max(cameraPosition.y-vSeaY,0.),y1=max(hs,0.),dh=y0-y1;dh=abs(dh)<.05?.05:dh;
float tau=l*${glsl(ROCK_LOOK.air[0])}+${glsl(ROCK_LOOK.air[1] * ROCK_LOOK.air[2])}*l*(exp(-y1/${glsl(ROCK_LOOK.air[2])})-exp(-y0/${glsl(ROCK_LOOK.air[2])}))/dh;
tau*=1.-${glsl(ROCK_LOOK.airFoot[0])}*exp(-y1*y1/${glsl(ROCK_LOOK.airFoot[1] ** 2)});
c=mix(c,${glslVec(...ROCK_LOOK.airColour)}+${glslVec(...ROCK_LOOK.airSun)}*pow(max(-dot(E,seaKey),0.),40.),1.-exp(-tau));}
${film ? "" : COAST_WASH[1]}
// The river's last run over the shelf to the lip (riverFalls(): lip xz, half-width; flow), dark fast
// water whitening at the lip, across the whole shelf (inland of it the terrain paints the river).
if(cliffRiver.w>0.&&fallsFace<.5&&N.y>.35&&vRock.y>-2.7){
vec2 rd=vW.xz-cliffRiver.xy;float ra=-dot(rd,cliffFlow),rx=abs(rd.x*cliffFlow.y-rd.y*cliffFlow.x);
// It stays inside the water's own edges (the cap's and the falls'): past them it painted the banks' slopes
// as dark mirror water with white streaks.
float river=(1.-smoothstep(cliffRiver.w-1.4,cliffRiver.w-.6,rx+.35*(seaNoise(vec2(ra*.9,3.1))-.5)))*step(-1.5,ra)*(1.-smoothstep(10.,12.,ra));
if(river>0.){
float rush=seaNoise(vec2(rx*1.7,ra*.6+seaTime*2.6))*.6+seaNoise(vec2(rx*4.3,ra*1.5+seaTime*4.))*.4;
vec3 rn=normalize(vec3(cliffFlow.x*(rush-.5)*.3,1.,cliffFlow.y*(rush-.5)*.3)),RR=reflect(-E,rn);RR.y=max(RR.y,.08);
// At the river's own mirror gain (twice the open sea's), through its knee.
vec3 water=seaEnv(normalize(RR),.25)*(.02+.98*pow(1.-max(dot(rn,E),0.),5.))*${glsl(2 * SEA.sky)};float wY=dot(water,vec3(.2126,.7152,.0722));water=vec3(.004,.007,.009)+water*${glsl(SEA.knee)}*(1.-exp(-wY/${glsl(SEA.knee)}))/max(wY,1e-5);
float white=(1.-smoothstep(0.,2.2,ra))*(.45+.55*rush)+smoothstep(.62,.92,rush)*.2;
water=mix(water,${glsl(FALLS.albedo)}*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b)),clamp(white,0.,1.)*(1.-${glsl(SEA.text)}*b));
c=mix(c*(1.-.45*smoothstep(-.3,.3,river)),water,smoothstep(.35,.65,river));}}
// Inland of the edge the shot's low mist lies as it does on the ground (the stand-in's shots and the
// day sun's); the low sun's picture has its own air above. The low sun's crown may stand as bright
// as white water: its relief is the picture's.
// No joint or hollow of the land is a hole: light finds its way in.
if(vSeam>-3.){float least=${glsl(ROCK_LOOK.floor)}*babelLimit.x;c+=vec3(1.12,.97,.86)*least*exp(-dot(c,vec3(.2126,.7152,.0722))/least);}
c=filmLimit(c,day>.5?babelLimit.x:babelLimit.y);
if(day>.5){
${landMist()}
c=coastAir(c,vW,vSeaY,1.-${glsl(SEA.shade)}*b,${glsl(SEA.air.rock)}*step(vSeam,-3.)*(1.-coastStudy));
}
gl_FragColor=vec4(c,cover);
}`;
}

// Each point's distance in from the fault (coastDistance()), for the seam with the plain.
export function* seamSteps(geometry) {
  const p = geometry.attributes.position,
    seam = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    if (i % 256 === 255) yield;
    seam[i] = coastDistance(p.getX(i), p.getZ(i));
  }
  geometry.setAttribute("seam", new BufferAttribute(seam, 1));
}

// Where the film may load, the page's own stacks can leave its one mesh to the film's
// (film-rock.js): their triangles, all well out at sea, are drawn last, and only while `stand` is.
const OFFSHORE = -14;
function stacksLast(geometry, stand) {
  const { index, attributes } = geometry,
    land = [],
    sea = [];
  for (let i = 0; i < index.count; i += 3)
    (attributes.seam.getX(index.getX(i)) < OFFSHORE ? sea : land).push(
      index.getX(i),
      index.getX(i + 1),
      index.getX(i + 2),
    );
  index.array.set(land);
  index.array.set(sea, land.length);
  const whole = { start: 0, count: Infinity },
    shore = { start: 0, count: land.length };
  // Read as each pass draws, so the picture and its shadows change over together.
  Object.defineProperty(geometry, "drawRange", {
    configurable: true,
    enumerable: true,
    get: () => (stand.visible ? whole : shore),
  });
}

// The cliff's text where the film's water stands in for the page's (film-water.js). That water takes the
// painted river's width away, but the banks keep their stone: their width (`wide`) is written in. The pool's
// painted froth goes with that width, since the film's pool has its own; the wall stays wet at its foot.
export function cliffUnderFilm(fragment, wide) {
  const banks = "cliffRiver.w+",
    froth = "froth*.6*(";
  // A reworded text would keep the page's froth in the film's pool, or lose the banks, and say nothing.
  if (fragment.split(banks).length !== 3 || fragment.split(froth).length !== 2)
    throw new Error("Cliff shader seams");
  return fragment
    .replaceAll(banks, `${glsl(wide)}+`)
    .replace(froth, "froth*.6*step(1e-3,cliffRiver.w)*(");
}

// The cliffs for a scene, beside the sea: their mesh (in the estate's frame,
// under the ground's parent), lit as the sea is lit, and dispose(). height:
// the land's height at x/z in that frame; drop: where the river falls
// (riverFalls()), whose slot the cliffs leave and whose last run their shelf
// paints.
export function createCliff({ lib, clock, rendering, groundMaterial = null, drop = null } = {}) {
  const uniforms = sharedUniforms(lib, clock),
    tier = rendering?.assetTier ?? rendering?.tier ?? "high";
  for (const name of ["rockCoast", "rockCoastHue", "rockDay", "rockDayHue"])
    uniforms[name] = { value: null };
  const filmed = filmWanted("rock", lib, rendering);
  if (filmed) Object.assign(uniforms, FILM_TIDE.uniforms, { rockPack: { value: 0 } });
  uniforms.coastAlbedo = { value: null };
  uniforms.coastAlbedoOn = { value: 0 };
  uniforms.rockOn = { value: 0 };
  uniforms.coastDetail = { value: null };
  uniforms.coastDetailOn = { value: 0 };
  uniforms.cliffRiver = {
    // The borrowed ground already draws the river up to the lip. Painting it
    // again on the rock bevel makes the notch read as folded flat panels.
    value: {
      x: drop?.lip[0] ?? 0,
      y: drop?.lip[1] ?? 0,
      z: 0,
      w: drop?.lip[2] ?? 0,
    },
  };
  uniforms.cliffFlow = { value: { x: drop?.heading[0] ?? 1, y: drop?.heading[1] ?? 0 } };
  const material = new ShaderMaterial({
    name: "EstateCliff",
    uniforms,
    // The seam's cover is the source's alpha; the picture's own alpha stays the ground's layer.
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ConstantAlphaFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    blendAlpha: +SEA_SHARED.layer,
    vertexShader: `attribute float seam;
varying vec3 vW, vN, vRock;
varying float vSeam;
varying vec2 vRockUv;
varying vec4 vSlateClip;
varying float vSeaY;
void main(){
float tooth=1.-smoothstep(.5,1.,distance(position.xz,vec2(${glsl(ROCK_LOOK.tooth[0])},${glsl(ROCK_LOOK.tooth[1])}))/${glsl(ROCK_LOOK.tooth[2])});
vec3 place=position;place.y-=${glsl(1 - ROCK_LOOK.tooth[4])}*tooth*max(position.y-${glsl(ROCK_LOOK.tooth[3])},0.);
vec4 w=modelMatrix*vec4(place,1.);
vW=w.xyz;vRock=place;vSeam=seam;vRockUv=uv;vN=normalize(mat3(modelMatrix)*normal);vSeaY=modelMatrix[3].y+${glsl(SEA.level)};
gl_Position=projectionMatrix*viewMatrix*w;
vSlateClip=gl_Position;
}`,
    fragmentShader: filmWanted("water", lib, rendering)
      ? cliffUnderFilm(cliffFragment(lib, filmed), uniforms.cliffRiver.value.w)
      : cliffFragment(lib, filmed),
    extensions: { derivatives: true },
  });
  const update = lighting(rendering, material, uniforms);
  // The stacks, the cliff and its shelf are one mesh (coast-rock.js); a stub
  // holds its place, and links its program, until the stone is here.
  const stand = { visible: true },
    stub = coastRockStub();
  drain(seamSteps(stub));
  if (filmed) stacksLast(stub, stand);
  const mesh = new Mesh(stub, material);
  // After the ground, which shows through the shelf's inland edge.
  mesh.renderOrder = 0.1;
  mesh.name = "estate-cliff";
  // The rock casts the moon's shadow; its own shader reads it back (seaShadow()).
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.onBeforeRender = update;
  let stoneMaps = null;
  const rock = createCoastRock({
    tier,
    renderer: rendering?.renderer,
    load: lib.filmSwitch?.phoneLoad?.("rock", rendering, loadCoastRock),
    // The stone's seam, 20 ms of a slow laptop's cut, is worked out while it waits for that cut.
    prepare: (stone) => (stone.seam = seamSteps(stone.geometry)),
    apply({ geometry, maps, seam }) {
      drain(seam);
      lib.filmSwitch?.phoneShown?.();
      if (filmed) {
        stoneMaps = maps;
        stacksLast(geometry, stand);
      }
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      uniforms.rockOn.value = 1;
      uniforms.rockCoast.value = maps.coast;
      uniforms.rockCoastHue.value = maps.coastHue;
      uniforms.rockDay.value = maps.day;
      uniforms.rockDayHue.value = maps.dayHue;
    },
  });
  let detailMap = null;
  const detail = createCoastDetail({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
    renderer: rendering?.renderer,
    apply(texture) {
      detailMap = uniforms.coastDetail.value = texture;
      uniforms.coastDetailOn.value = 1;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground) {
        ground.coastDetail.value = texture;
        ground.coastDetailOn.value = 1;
      }
    },
    reset() {
      const texture = detailMap;
      detailMap = uniforms.coastDetail.value = null;
      uniforms.coastDetailOn.value = 0;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground && ground.coastDetail.value === texture) {
        ground.coastDetailOn.value = 0;
        ground.coastDetail.value = null;
      }
    },
  });
  const albedo = createCoastAlbedo({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
    renderer: rendering?.renderer,
    apply(texture) {
      uniforms.coastAlbedo.value = texture;
      uniforms.coastAlbedoOn.value = 1;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground) {
        ground.coastAlbedo.value = texture;
        ground.coastAlbedoOn.value = 1;
      }
    },
    reset() {
      const texture = uniforms.coastAlbedo.value;
      uniforms.coastAlbedoOn.value = 0;
      uniforms.coastAlbedo.value = null;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground && ground.coastAlbedo.value === texture) {
        ground.coastAlbedoOn.value = 0;
        ground.coastAlbedo.value = null;
      }
    },
  });
  // The film's own stacks: their module, meshes and maps are fetched only where the film may
  // load (filmWanted()), once the opening is over and the page's own stone is here (on a slow
  // line they would hold it up, and the tour its coast), whatever shot is on (the shore may
  // not be drawn for another twenty seconds), and stand in the coast's shots (film-rock.js).
  let film = null,
    filmActive = false,
    disposed = false,
    filmComes = Boolean(filmed);
  const fetchFilm = () => {
    // Data saver may have come on, or the line proved slow, while the opening ran.
    if (!(filmComes = filmWanted("rock", lib, rendering))) return;
    void import("./film-rock.js")
      .then(({ createFilmRock }) => {
        if (disposed) return;
        film = createFilmRock({
          uniforms,
          glsl: {
            level: SEA.level,
            pars: `${lib.SLATE_TEXT_GUARD}\n${lib.HIGHLIGHT_GLSL}\n${ENV_PARS}\n${NOISE_GLSL}\n${coastGlsl()}\n${surgeGlsl()}\n${filmLapGlsl()}\n${filmTideGlsl()}`,
            weather: `c*=mix(vec3(1.),${glslVec(...ROCK_LOOK.gold)},smoothstep(.12,.6,dot(c,vec3(.2126,.7152,.0722))));c=filmLimit(c,babelLimit.x);
${landMist()}
c=coastAir(c,vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);`,
            limit: "if(day<.5)c=filmLimit(c,babelLimit.y);",
          },
          layer: SEA_SHARED.layer,
          mood: uniforms.coastStudy,
          parent: mesh,
          stand,
          rendering,
          loadImage: loadCoastImage,
          turn: lib.filmSwitch.filmTurn,
          // The cliff shares its sheets with the stacks the film replaces: they stay, packed.
          pageStone: {
            maps: () => stoneMaps,
            swap({ light, coastHue, dayHue }) {
              uniforms.rockCoast.value = uniforms.rockDay.value = light;
              uniforms.rockCoastHue.value = coastHue;
              uniforms.rockDayHue.value = dayHue;
              uniforms.rockPack.value = 1;
              for (const map of Object.values(stoneMaps)) {
                map.dispose();
                map.image?.close?.();
              }
            },
          },
          light: (stone) => lighting(rendering, stone, uniforms),
          onLand({ shore }) {
            FILM_SHORE.uniforms.filmShore.value = shore;
            FILM_SHORE.uniforms.filmShoreOn.value = 1;
          },
          onLeave() {
            FILM_SHORE.uniforms.filmShoreOn.value = 0;
            FILM_SHORE.uniforms.filmShore.value = null;
          },
        });
        film.setActive(filmActive);
      })
      .catch(() => {
        filmComes = false;
      });
  };
  const callOff = filmed
    ? lib.filmSwitch.afterOpening(
        fetchFilm,
        () => rock.ready && lib.filmSwitch.openingOver(rendering?.renderer?.domElement?.parentNode),
      )
    : null;
  return {
    mesh,
    material,
    // False until the stone is here: the fault's shots wait for it (terrain-build.js landShots()).
    get ready() {
      return rock.ready;
    },
    // The water it paints on its own lip (its half-width, w): the film's water takes its place.
    river: uniforms.cliffRiver.value,
    setActive(active) {
      rock.setActive(active);
      filmActive = Boolean(active);
      film?.setActive(filmActive);
      detail.setActive(active);
      albedo.setActive(active);
    },
    get film() {
      return film?.status ?? null;
    },
    get filmDue() {
      return filmComes && !["landed", "failed"].includes(film?.status);
    },
    take(state) {
      rock.take(state);
      film?.take(state);
      detail.take(state);
      albedo.take(state);
    },
    dispose() {
      rock.dispose();
      disposed = true;
      callOff?.();
      film?.dispose();
      albedo.dispose();
      detail.dispose();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

// The slate's edit list (terrain-build.js shadeSlateGround(), on its
// compacted-tolerant anchor): the fault's distance.
export function slateShoreEdits() {
  return [["fragmentShader", "|#define STANDARD", `${coastGlsl()}\n`]];
}

// The coast's three views (the owner's picks of 2026-10-17, A, B and D of the
// ocean sheet): they join the tour (camera-tour.js TOUR_ORDER) when the stone and
// the water stand, and leave with them (terrain-build.js). Each
// looks at its aim (x, y, z in the estate's frame: the plain stands at 1.25,
// the sea at SEA.level) from `reach` units out on bearing `azimuth` (degrees,
// from the aim, as a directed shot's), `rise` high: its framing is its own,
// not a subject's fit (coastShot()). The film's shadow centres on `shadow`
// (x, z), at the cliffs' edge: its square (48 either side, along the moon)
// holds the land at the camera's feet and the cliffs and stacks in view, so
// the rock's shadows fall there (seaShadow()). The rest is a directed shot's
// (directed-shots.js): a slow move each, the evening's mood and a light mist.
const COAST_LOOK = Object.freeze({
  region: Object.freeze([0.5, 1]),
  arc: 0,
  // Three waves of the swell, of a set of four (SEA.swell, at COAST_PACE).
  hold: 16,
  // Landscape phones hold it still, as every shot: no room about the name for a move.
  landscape: Object.freeze({ move: null }),
  // Lit as the owner's Artistic set (2026-10-27, v3), toward Graphics.
  // The coast's flat clifftops take the light full on: a little less key and exposure than the
  // plain once had, so the stone stays dark and wet, never pale as snow.
  light: Object.freeze({ key: 2, fill: 0.3, coastStudy: 1 }),
  look: Object.freeze({
    tone: Object.freeze([1.15, 1.75, 0.3]),
    ambient: 0.35,
    hemisphere: 0.6,
  }),
  ground: Object.freeze({
    mist: Object.freeze({ color: Object.freeze([0.27, 0.26, 0.29]), amount: 0.25 }),
    gloss: Object.freeze({ film: 0.32, gain: 1, cool: 0 }),
  }),
});
// The falls' and the fault's own evening sun: azimuth 24, height 14 degrees. It keeps the shared
// key's bearing, lower, so its warm light rakes the rock and the shadows lie long, in the same
// evening as the shots that show the sun. It stands behind or above the lens, never in frame.
const COAST_SUN = Object.freeze({ at: Object.freeze([0.886, 0.242, 0.395]) });
// The evening's one sun, as every shot shows it (directed-shots.js EVENING_SUN, which this chunk
// cannot import; test/coast-framing.test.mjs holds the two together).
const EVENING_STAR = Object.freeze({ at: Object.freeze([0.52, 0.025, 0.85]), reach: 190 });
// Over the fault's: the rock keeps the coast's light, and the sun's path lies on the sea along `road`.
const faultSun = (...road) =>
  Object.freeze({ ...COAST_SUN, star: EVENING_STAR, road: Object.freeze(road) });
const FALLS_LOOK = Object.freeze({
  tone: Object.freeze([1.3, 1.75, 0.3]),
  ambient: 0.26,
  hemisphere: 0.45,
});
// A little under the night's exposure: the sunlit clifftop lies behind the name.
const FAULT_LOOK = Object.freeze({
  tone: Object.freeze([1.3, 1.75, 0.3]),
  clouds: 1,
  // An upright frame holds the shadiest of its ground: more sun comes through there.
  upright: 1,
  ambient: 0.24,
  hemisphere: 0.42,
});
const BROKEN_COAST_VIEW = Object.freeze({
  aim: Object.freeze([140, -8.75, 115]),
  azimuth: -137.1,
  reach: 95.5,
  fov: 40,
});
export const COAST_SHOTS = Object.freeze([
  // High on the cliffs' edge, down the bay and out past the stacks to the
  // horizon, pushing in.
  Object.freeze({
    ...COAST_LOOK,
    name: "The broken coast",
    ...BROKEN_COAST_VIEW,
    // Its own sun (the owner's pick of 2026-10-27): low over the sea past the stacks, its
    // path on the water; the key comes from it and the clouds are lit from there
    // (rendering.js setShotSun(), cloud-plate.js).
    // Its star stands a little lower than the light, just over the horizon, and at the other
    // shots' size (1.9 degrees), so the disc is whole under the bars for the whole move; on
    // squarish windows, whose bars nearly reach the horizon, it stays behind the bar.
    sun: Object.freeze({
      at: Object.freeze([0.52, 0.06, 0.85]),
      star: Object.freeze({
        ...EVENING_STAR,
        bar: 0.175,
        under: Object.freeze([0.52, 0.1, 0.85]),
      }),
      plate: "broken-coast",
    }),
    // On upright phones a wider bearing holds the offshore pillar and tilted
    // slab apart across open water; the lens is as narrow as both allow, 76 degrees
    // (82 before: too wide). Wider canvases keep the wide view.
    portrait: Object.freeze({
      aim: Object.freeze([120.3, -8.75, 115]),
      azimuth: -127.8,
      reach: 82.2,
      fov: 76,
      // Phones keep their aim (a turn right takes the near stack past the frame's left edge)
      // and the night's exposure.
      move: Object.freeze({
        dolly: Object.freeze([1.05, 0.95]),
        ease: 0.6,
      }),
      look: COAST_LOOK.look,
    }),
    // Upright phones look level from the cliff's edge: the whole sun and its path down the left,
    // the big stack at the right, broken foam under them and the beach across the foot, which
    // the tilt keeps in view as the camera pushes in. The night's exposure, as upright before.
    phone: Object.freeze({
      aim: Object.freeze([114.83, 12, 128.95]),
      azimuth: -115.6,
      reach: 82,
      rise: 12,
      fov: 60,
      anchor: Object.freeze([0.5, 0.3]),
      short: Object.freeze({ wide: 0.515 }),
      move: Object.freeze({
        dolly: Object.freeze([1.01, 0.973]),
        tilt: Object.freeze([0, -2]),
        ease: 0.6,
      }),
      look: Object.freeze({ ...COAST_LOOK.look, foam: 1 }),
    }),
    tablet: BROKEN_COAST_VIEW,
    tall: BROKEN_COAST_VIEW,
    squat: BROKEN_COAST_VIEW,
    rise: 8.25,
    shadow: Object.freeze([85, 72]),
    // Turned right to take in the river and its falls (the owner's ask of 2026-10-27, "pan a
    // bit more to the right to capture the river"), and exposed for the sun behind the stacks.
    move: Object.freeze({
      dolly: Object.freeze([1.05, 0.95]),
      pan: Object.freeze([18, 18]),
      ease: 0.6,
    }),
    look: Object.freeze({ ...COAST_LOOK.look, tone: Object.freeze([1.8, 1.75, 0.3]) }),
    // Beside the name the water behind the words is dark but for its glints: those alone are held
    // lower, each at 5.5:1 or more, and the water round them keeps its light (postprocess.js TEXT_KNEE).
    shade: Object.freeze({ knee: 0.095, cap: 0.118, waterCap: 0.118 }),
  }),
  // Across the bay to the falls on the cliff wall, easing in toward them (from
  // within the sky's shell: the falls stand about 115 from the watch, so the
  // camera looks across the bay's head, never from out at sea).
  Object.freeze({
    ...COAST_LOOK,
    name: "The falls",
    hold: 14,
    sun: COAST_SUN,
    light: Object.freeze({ ...COAST_LOOK.light, key: 2.4 }),
    look: FALLS_LOOK,
    frameFalls: true,
    aim: Object.freeze([80.5, -8, 82.3]),
    // Upright screens stand farther back, round toward the land and higher, so
    // they look over the near rim into the bay, and may open the lens further
    // (their frame is narrow), so the falls never shrink into a thread.
    // Their shadow centres nearer them, so it still holds the land at their feet.
    portrait: Object.freeze({
      azimuth: -55,
      reach: 44,
      rise: 24,
      fovMax: 62,
      shadow: Object.freeze([62, 70]),
    }),
    // Upright phones stand before the falls, low over the bay: the wall and the water its whole
    // height at the frame's foot, the river and the ranges over the lip, sky behind the words.
    // The lens keeps its own width (fovMax).
    phone: Object.freeze({
      aim: Object.freeze([78.4, 3, 80.98]),
      azimuth: 14.5,
      reach: 44,
      rise: 3.1,
      fov: 43,
      fovMax: 43,
      anchor: Object.freeze([0.5, 0.405]),
      // (A little higher on a short page, the pool under them clear of its foot.)
      short: Object.freeze({ anchor: Object.freeze([0.5, 0.36]) }),
      shadow: Object.freeze([80, 82]),
      move: Object.freeze({
        dolly: Object.freeze([1.035, 1]),
        crane: Object.freeze([0.15, -0.05]),
        ease: 0.5,
      }),
      look: Object.freeze({ ...FALLS_LOOK, foam: 1, face: 1 }),
    }),
    // Short landscape phones hold it still, farther back, higher and a little
    // wider for their short frame.
    landscape: Object.freeze({
      move: null,
      azimuth: -55,
      reach: 42,
      rise: 15,
      fovMax: 48,
      shadow: Object.freeze([62, 70]),
    }),
    azimuth: -44,
    reach: 33,
    rise: 10.25,
    shadow: Object.freeze([83, 90]),
    fov: 34,
    // Its lens opens to fit the falls, their pool and spray, but no further.
    fovMax: 48,
    move: Object.freeze({ dolly: Object.freeze([1.04, 0.95]), ease: 0.5 }),
  }),
  // Down the fault's broken V from above, its stacks in their surf across the
  // top, craning down toward them.
  Object.freeze({
    ...COAST_LOOK,
    name: "Over the fault",
    // The path lies toward the evening sun, 6.5 degrees short of its bearing (52), where the water
    // lies open between the stacks (nearer it most of the path is behind the great double one), as
    // high as the coast's light, so it reaches the frame.
    sun: faultSun(0.597, 0.242, 0.765),
    // An upright tablet has its words there: its path lies as far past the sun's bearing (65),
    // on the open water beside them.
    tablet: Object.freeze({ sun: faultSun(0.41, 0.242, 0.879) }),
    // The low sun only rakes its wide flat plain: the full key keeps the mud golden.
    light: Object.freeze({ ...COAST_LOOK.light, key: 2.4, fill: 0.35 }),
    look: FAULT_LOOK,
    // With the film's water on, the drift brings that sunlit stone, not froth, behind the intro line: its
    // brightest is held lower there, with the text at 5.5:1 or more (postprocess.js TEXT_KNEE).
    shade: Object.freeze({ waterCap: 0.18, about: 0.9 }),
    // The moon through a break in the cloud lights the fault and the falls; the
    // cloud's shadow lies on the clifftop beyond, under the name (mud-ground.js
    // SLATE_LOOK: its moonlit crests held the name near 5:1 in full moonlight).
    ground: Object.freeze({
      ...COAST_LOOK.ground,
      clearing: Object.freeze({
        toward: 0,
        radius: Object.freeze([26, 58]),
        light: Object.freeze([2.5, 1.72, 0.92]),
        rest: 0.3,
        shade: Object.freeze([0, 22, 70]),
      }),
    }),
    aim: Object.freeze([90, -8.75, 90]),
    azimuth: -125,
    reach: 45,
    rise: 23.25,
    shadow: Object.freeze([85, 72]),
    fov: 58,
    // Upright phones stand higher and farther back: the stack clear of the words on dark sea, the
    // lit beach and its wave across the middle, the river running down to it from the corner.
    // (Its words stand on the sea there, where the evening sun's path would cross: it shows none.)
    phone: Object.freeze({
      sun: Object.freeze({ ...COAST_SUN, star: EVENING_STAR }),
      aim: Object.freeze([89.83, 3.96, 88.25]),
      azimuth: -127.4,
      rise: 31,
      fov: 54,
      anchor: Object.freeze([0.5, 0.47]),
      // (Its left neighbour goes out whole, and the river comes further in.)
      short: Object.freeze({ wide: 0.52, full: 2.04, anchor: Object.freeze([0.35, 0.56]) }),
      move: Object.freeze({
        dolly: Object.freeze([1.06, 0.95]),
        crane: Object.freeze([0.3, 0]),
        ease: 0.6,
      }),
      look: Object.freeze({ ...FAULT_LOOK, foam: 1 }),
    }),
    move: Object.freeze({
      dolly: Object.freeze([1.06, 0.94]),
      crane: Object.freeze([0.3, 0]),
      ease: 0.6,
    }),
  }),
]);

// A coast shot for the cinematic camera (cinematic.js): its own measure and
// fit stand in for a subject's, setting its aim and camera in the estate's
// frame (`frame`, whose world matrix places it); a move's crane is in tens of
// units. The fit's `shadow` is where the film's shadow centres (film-scene.js).
// How far the falls' framing holds their spray: its heart, 1.2 of its
// Gaussian scales; past it the cloud thins into a haze that may run past the
// frame's edge, as a real cloud does.
export const SPRAY_FIT = 1.2;
export function coastShot(shot, frame, falls = null) {
  const at = (x, y, z) => new Vector3(x, y, z).applyMatrix4(frame.matrixWorld);
  // Fit the river where it leaves the shelf and the visible plunge/spray envelope, not a
  // stand-in point. The camera keeps its established shore-side path; its lens fits the
  // whole move once per viewport, so it never breathes to follow the bounds.
  const detail = [];
  if (shot.frameFalls && falls) {
    detail.push(...falls.outline);
    const [x, z, radius] = falls.plunge,
      spray = radius * FALLS.spray[1] * SPRAY_FIT,
      centre = SEA.level + FALLS.spray[0],
      high = centre + spray / 0.8;
    // The plunge's fans end inside 1.15 radii. The spray is an
    // ellipsoid, not its mostly empty box: beyond 2.25 Gaussian scales even
    // its maximum integrated opacity is below 1%. The sea hides its bottom.
    for (let turn = 0; turn < 32; turn++) {
      const angle = (turn * Math.PI) / 16,
        co = Math.cos(angle),
        si = Math.sin(angle);
      detail.push([x + co * radius * 1.15, SEA.level, z + si * radius * 1.15]);
      for (let row = 0; row <= 12; row++) {
        const y = SEA.level + ((high - SEA.level) * row) / 12,
          v = ((y - centre) * 0.8) / spray,
          rim = spray * Math.sqrt(Math.max(0, 1 - v * v));
        detail.push([x + co * rim, y, z + si * rim]);
      }
    }
  }
  return {
    ...shot,
    // The cinematic variant cache keys by variant identity. A shared template
    // must not reuse another shot's or another estate's bound measurement.
    landscape: { ...shot.landscape },
    portrait: shot.portrait && { ...shot.portrait },
    phone: shot.phone && { ...shot.phone },
    tablet: shot.tablet && { ...shot.tablet },
    tall: shot.tall && { ...shot.tall },
    squat: shot.squat && { ...shot.squat },
    measure(root, view) {
      frame.updateWorldMatrix(true, false);
      const target = at(...view.aim),
        points = detail.length ? detail.map((point) => at(...point)) : [target];
      return {
        points: new Float32Array(points.flatMap((point) => point.toArray())),
        target,
        cameraY: at(view.aim[0], view.rise, view.aim[2]).y,
        footing: target.y,
        groundAnchor: target.clone(),
        height: 10,
        region: new Box3().setFromPoints(points),
        radius: 40,
      };
    },
    fit(measured, view, area, width, height) {
      const fitted = {
        distance: view.reach,
        radius: 40,
        region: measured.region,
        area,
        shadow: at(view.shadow[0], 1.25, view.shadow[1]),
      };
      if (!detail.length || !area) return fitted;
      const point = new Vector3(),
        eye = new Vector3(),
        forward = new Vector3(),
        right = new Vector3(),
        up = new Vector3(),
        delta = new Vector3(),
        yaw = view.azimuth * RAD,
        dolly = view.move?.dolly ?? [1, 0.955],
        crane = view.move?.crane ?? [0, 0],
        [across, down] = view.anchor ?? [0.5, 0.5];
      let slope = Math.tan((view.fov * RAD) / 2);
      for (let step = 0; step <= 8; step++) {
        const reach = view.reach * (dolly[0] + ((dolly[1] - dolly[0]) * step) / 8);
        eye.set(
          measured.target.x + Math.cos(yaw) * reach,
          measured.cameraY + (crane[0] + ((crane[1] - crane[0]) * step) / 8) * measured.height,
          measured.target.z + Math.sin(yaw) * reach,
        );
        forward.subVectors(measured.target, eye).normalize();
        right.crossVectors(forward, up.set(0, 1, 0)).normalize();
        up.crossVectors(right, forward);
        for (let i = 0; i < measured.points.length; i += 3) {
          delta.subVectors(point.fromArray(measured.points, i), eye);
          const depth = Math.max(0.001, delta.dot(forward)),
            horizontal = delta.dot(right),
            vertical = delta.dot(up);
          slope = Math.max(
            slope,
            (Math.abs(horizontal) * height) /
              (depth * area.width * 0.86 * 2 * (horizontal < 0 ? across : 1 - across)),
            (Math.abs(vertical) * height) /
              (depth * area.height * 0.86 * 2 * (vertical > 0 ? down : 1 - down)),
          );
        }
      }
      // Never wider than its fovMax (8 degrees past its lens unless set): wider, the
      // falls shrink into a thread and the frame's edges stretch.
      fitted.fov = Math.min(view.fovMax ?? view.fov + 8, (2 * Math.atan(slope)) / RAD);
      return fitted;
    },
  };
}

// The river's falls: where the river (reversed, it runs to the fault) meets the cliffs it pours
// over a slanted lip into the pool on the beach (falls-flow.js holds the water's own form). Its water
// starts on the cliffs' shelf's last row (about 1.4 inland, carrying the ground's own river), `lift`
// above the shelf there. The rest frames the shot and hangs the falls in the sea's mirror: draw: how
// far the surface draws down to the brink; push: its speed off it; plunge: the radius of the white
// water where it lands, as a share of the river's width; spray: the cloud it raises there, its centre's
// height over the sea and its size (a share of the plunge's radius); albedo: the white water's in the
// mirror. sun: the share of the key's light on the falling water; knee: the luminance it eases into;
// cards, sheet: how strongly the splash and the falling sheet cover.
export const FALLS = Object.freeze({
  lift: -0.01,
  draw: 0.12,
  push: 6.4,
  plunge: 2.2,
  spray: Object.freeze([3.4, 0.7]),
  albedo: 0.8,
  sun: 0.8,
  sky: 0.8,
  knee: 2.2,
});

// Where the river (its sampled line, [x, z, along, half-width], from its
// end at the fault inland) leaves the land: the lip ([x, z, half-width]), the
// flow's heading there and the fault's along-shore coordinate; null if it
// never crosses.
export function riverFalls(line) {
  let lip = -1;
  for (let i = 0; i < line.length - 1; i++)
    if (
      coastDistance(line[i][0], line[i][1]) < 0 &&
      coastDistance(line[i + 1][0], line[i + 1][1]) >= 0
    ) {
      lip = i + 1;
      break;
    }
  if (lip < 0) return null;
  // The lip on the fault itself, between the last inland sample and the first out at sea.
  const [ax, az] = line[lip],
    [bx, bz] = line[lip - 1],
    da = coastDistance(ax, az),
    db = coastDistance(bx, bz),
    t = da / (da - db),
    end = [ax + (bx - ax) * t, az + (bz - az) * t, line[lip][3]];
  const l = Math.hypot(bx - ax, bz - az) || 1;
  return {
    lip: end,
    heading: [(bx - ax) / l, (bz - az) / l],
    along: faultAlong(end[0], end[1]),
  };
}

// How far along the heading [hx, hz] from (x, z) the fault's distance is `d`.
export function alongToFault(x, z, [hx, hz], d) {
  let u = 0;
  for (let n = 0; n < 8; n++) {
    const g =
      (coastDistance(x + hx * (u + 0.01), z + hz * (u + 0.01)) -
        coastDistance(x + hx * (u - 0.01), z + hz * (u - 0.01))) /
      0.02;
    u -= (coastDistance(x + hx * u, z + hz * u) - d) / (g < -0.1 ? g : -0.8);
  }
  return u;
}

// The rapids (the owner's ask of 2026-10-18: "rushing water pouring off"):
// over its last `reach` units the river quickens from `from` (its own current,
// terrain-build.js RIVER.flow) to `to` units a second at the falls' brink, its
// speed growing exponentially, so its patterns, laid out by their travel time
// to the brink, stretch as it speeds up and never shear; its weight eases out
// over `ease` (shares of reach) and toward its banks. streak: streaks drawn
// out along the flow (per unit across, per second of travel) and their tilt
// along and across. waves: standing waves held in place (their spacing and
// tilt; the distances above the brink they rise over and fade over), crossing
// in a diamond off the banks. lace: its white water's cells (per unit across,
// per second of travel); white: its churn far up and at the brink; banks: more
// along them; crests: more on the waves' crests. rough: the mirror's blur at
// the brink; albedo: its froth, lit like the soil (as the stream's); run: the
// falls' run's froth light, so it meets the shelf's; brink: how far above each
// stream's brink it breaks white and how white, and how white the current's own
// foam gathers there in the coast's shots; tongue: how much later its
// smooth middle breaks; chop: the surface tumbling with the current [its
// coarse and fine cells per unit, their slope, the speed at which they are as
// long as they are wide], so its mirror breaks into small pieces and its white
// water into patches; text: how much of it thins behind
// the text.
export const RAPIDS = Object.freeze({
  reach: 14,
  from: 3.2,
  to: 6.4,
  ease: Object.freeze([0.3, 1]),
  streak: Object.freeze([1.2, 1.8, 0.05, 0.09]),
  waves: Object.freeze([1.7, 0.06, 1.5, 3.5, 7, 10]),
  lace: Object.freeze([3.5, 0.35]),
  white: Object.freeze([0.04, 0.75]),
  banks: 0.35,
  crests: 0.35,
  rough: 0.7,
  albedo: 0.34,
  run: 0.62,
  brink: Object.freeze([1.2, 0.9, 0.5]),
  tongue: 0.5,
  chop: Object.freeze([0.8, 2.2, 0.12, 5.5]),
  text: 0.9,
});
// The coastal run borrows the ground's water and froth albedos. Its manual
// light evaluation uses the same legacy-light gains, without another lookup.
export const RAPIDS_BODY = Object.freeze([0.034, 0.029, 0.019]);
// The rapids' speed's length scale (its speed grows by e over it).
const rapidsScale = (rapids) => rapids.reach / Math.log(rapids.to / rapids.from);
export const rapidsSpeed = (ra, rapids = RAPIDS) =>
  rapids.to * Math.exp(-Math.min(Math.max(ra, 0), rapids.reach) / rapidsScale(rapids));
// The travel time to the brink from `ra` units above it, and the rapids' weight
// there, `radius` river radii from its middle (as rapidsGlsl()'s).
export const rapidsTravel = (ra, rapids = RAPIDS) => {
  const L = rapidsScale(rapids);
  return (
    (L / rapids.to) * (Math.exp(Math.min(ra, rapids.reach) / L) - 1) +
    Math.max(ra - rapids.reach, 0) / rapids.from
  );
};
export const rapidsWeight = (ra, radius, rapids = RAPIDS) =>
  (1 - smooth(rapids.reach * rapids.ease[0], rapids.reach * rapids.ease[1], ra)) *
  (1 - smooth(1, 1.2, radius));
// The rapids' frame at the falls (drop: riverFalls()): the lip, the flow's
// heading, across it (perp: the sign of the river's own across), and each
// stream's brink on the fault, its distance up from the lip along the flow as
// a quadratic in the distance across (least squares over the falls' streams).
export function rapidsFrame(drop) {
  const { lip, heading } = drop,
    [hx, hz] = heading,
    perp = [hz, -hx],
    points = [...Array(15).keys()].map((c) => {
      const w = (c / 14) * 2 - 1,
        bx = lip[0] - hz * lip[2] * w,
        bz = lip[1] + hx * lip[2] * w,
        b = alongToFault(bx, bz, heading, 0),
        dx = bx + hx * b - lip[0],
        dz = bz + hz * b - lip[1];
      return [dx * perp[0] + dz * perp[1], -(dx * hx + dz * hz)];
    });
  // Normal equations for u = b0 + b1 q + b2 q^2.
  const S = (p) => points.reduce((sum, [q]) => sum + q ** p, 0),
    T = (p) => points.reduce((sum, [q, u]) => sum + u * q ** p, 0),
    A = [
      [S(0), S(1), S(2)],
      [S(1), S(2), S(3)],
      [S(2), S(3), S(4)],
    ],
    y = [T(0), T(1), T(2)],
    det = (m) =>
      m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
      m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
      m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]),
    D = det(A),
    brink = [0, 1, 2].map(
      (k) => det(A.map((row, i) => row.map((v, j) => (j === k ? y[i] : v)))) / D,
    );
  return Object.freeze({ lip: [lip[0], lip[1]], head: [hx, hz], perp, half: lip[2], brink });
}
// The rapids as GLSL for a program, its names prefixed `p` (frame:
// rapidsFrame()): p+"UQ"(xz), the distance up from the lip along the flow and
// across it; p+"RA"(uq), the distance above that stream's brink; p+"W"(ra, r),
// the weight; and p+"Rapids"(q, ra, r, t, fp): the surface's slope along +ra
// and across +q, its white water and its mirror's blur, r river radii from its
// middle at time t, fp units a pixel. Both the ground and the falls' run take
// the same copy, so their patterns meet at the shelf's edge. The lace's cell loop
// runs to `loop` (1; the ground's uniform slateLoop, mud-ground.js SLATE_LOOP).
export function rapidsGlsl(p, frame, rapids = RAPIDS, coastProfile = null, loop = "1") {
  const L = rapidsScale(rapids),
    R = rapids.reach,
    [SA, ST, TA, TQ] = rapids.streak,
    [SP, WT, W2, W3, W4, W5] = rapids.waves,
    K = (2 * Math.PI) / SP,
    [LA, LT] = rapids.lace,
    [CA, CB, CS, CV] = rapids.chop,
    [b0, b1, b2] = frame.brink;
  return `float ${p}H(vec2 q){vec3 r=fract(q.xyx*.1031);r+=dot(r,r.yzx+33.33);return fract((r.x+r.y)*r.z);}
${flowNoiseGlsl(`${p}F`, `${p}H`)}
vec2 ${p}UQ(vec2 xz){vec2 d=xz-${glslVec(...frame.lip)};return vec2(-dot(d,${glslVec(...frame.head)}),dot(d,${glslVec(...frame.perp)}));}
float ${p}RA(vec2 uq){return max(uq.x-(${glsl(b0)}+${glsl(b1)}*uq.y+${glsl(b2)}*uq.y*uq.y),0.);}
float ${p}W(float ra,float r){return (1.-smoothstep(${glsl(R * rapids.ease[0])},${glsl(R * rapids.ease[1])},ra))*(1.-smoothstep(1.,1.2,r));}
vec4 ${p}Rapids(float q,float ra,float r,float t,float fp){
float w=${p}W(ra,r),k=1.-min(ra/${glsl(R)},1.),e=min(ra,${glsl(R)}),sp=${glsl(rapids.to)}*exp(-e/${glsl(L)});
float T=${glsl(L / rapids.to)}*(exp(e/${glsl(L)})-1.)+max(ra-${glsl(R)},0.)/${glsl(rapids.from)}+t;
// Streaks drawn out along the flow, evolving as they go.
vec3 s=${p}F(vec2(q*${glsl(SA)},T*${glsl(ST)}),t*.5);
vec2 g=vec2(s.z*min(${glsl(ST)}/sp,2.)*${glsl(TA)},s.y*${glsl(SA * TQ)})*${glsl(1 / FLOW_RMS)}*smoothstep(1.5,3.,min(${glsl(1 / SA)},sp/${glsl(ST)})/fp);
// Chop: the surface tumbling with the current, about as long as it is wide, so the
// mirror breaks into small bright pieces rather than long brushed streaks; rougher
// toward the brink. It is laid out by travel time, as the streaks are: scaled by the
// local speed instead, the running clock would press it finer and finer, into rows.
float along=T*${glsl(CV)};vec3 ch1=${p}F(vec2(q*${glsl(CA)},along*${glsl(CA)}),t*1.1),ch2=${p}F(vec2(q*${glsl(CB)}+5.,along*${glsl(CB)}),t*1.7);
g+=(vec2(ch1.z,ch1.y)*smoothstep(1.5,3.,${glsl(1 / CA)}/fp)+.6*vec2(ch2.z,ch2.y)*smoothstep(1.5,3.,${glsl(1 / CB)}/fp))*${glsl(CS / FLOW_RMS)}*(.4+.6*k);
// Standing waves held in place where it quickens, and a crossing pair off the banks (a diamond).
vec3 waveBend=${p}F(vec2(q*.3,7.1+ra*.11),0.);
vec2 phaseGrad=vec2(${glsl(K)}+1.4*.11*waveBend.z,1.4*.3*waveBend.y);
float ph=ra*${glsl(K)}+1.4*waveBend.x,a=smoothstep(${glsl(W2)},${glsl(W3)},ra)*(1.-smoothstep(${glsl(W4)},${glsl(W5)},ra))*(.8+.2*sin(t*1.3+q))*smoothstep(1.5,3.,min(${glsl(SP)},6.28319/max(length(phaseGrad),1e-4))/fp);
float banks=smoothstep(.6,.95,r),c2=(ra*.92+q*.39)*${glsl(K)}+2.,c3=(ra*.92-q*.39)*${glsl(K)}+.7;
g+=${glsl(WT)}*a*vec2(cos(ph)+.22*banks*(cos(c2)+cos(c3)),.16*banks*(cos(c2)-cos(c3)));
// The wandering standing crest and its reflected normal are one height
// field. Its compressed local wavelength also sets the footprint filter.
g+=${glsl(WT)}*a*cos(ph)*(phaseGrad/${glsl(K)}-vec2(1.,0.));
// Its churn: thickening toward the brink, along the banks and on the waves' crests.
float churn=mix(${glsl(rapids.white[0])},${glsl(rapids.white[1])},k*k)+${glsl(rapids.banks)}*smoothstep(.5,.95,r)+${glsl(rapids.crests)}*a*smoothstep(.5,1.,sin(ph));
// The lace: the borders of cells drifting with the current, thicker where it churns;
// where its cells fall under a few pixels it gives way to its mean.
vec2 lc=vec2(q*${glsl(LA)},T*${glsl(LT)});lc+=.35*${p}F(lc*.45+3.,0.).yz*${glsl(1 / FLOW_RMS)};
vec2 li=floor(lc),lf=fract(lc);float f1=8.,f2=8.;
for(int j=-1;j<=${loop};j++)for(int i=-1;i<=${loop};i++){vec2 c=vec2(float(i),float(j)),o=c+vec2(${p}H(li+c),${p}H(li+c+17.3))*.8+.1-lf;float d=dot(o,o);if(d<f1){f2=f1;f1=d;}else if(d<f2)f2=d;}
float cell=min(${glsl(1 / LA)},sp/${glsl(LT)})/fp,lace=(1.-smoothstep(0.,mix(.08,.3,clamp(churn,0.,1.))+1./max(cell,.5),sqrt(f2)-sqrt(f1)))*smoothstep(.15,.6,churn+.3*${p}F(lc*.4+41.,0.).x);
// White streaks drawn out along the flow where it churns, whiter toward the brink.
float streakFoam=mix(.22,smoothstep(.05,.7,s.x),smoothstep(1.5,3.,min(${glsl(1 / SA)},sp/${glsl(ST)})/fp));
float foam=max(mix(lace,.3*churn,clamp(1.5-cell*.25,0.,1.)),streakFoam*smoothstep(.15,.6,churn)*mix(.55,1.,k)*mix(.25,1.15,smoothstep(.3,.75,.5+.5*ch1.x)));
${
  coastProfile
    ? `// Near the brink, advected rafts break the lace's cell borders into foam
// fragments; a complete bright cell scaffold cannot survive between packets.
// Both water owners use these same fields and clock over the existing support.
if(${coastProfile}>.5){
// The chop is pressed together where the water runs slower. Its analytic
// footprint needs no new noise sample or derivative inside the branch.
float coastStretch=${glsl(CV)}/sp;
float coastBrinkSlope=(${glsl(b1)})+2.*(${glsl(b2)})*q;
float coastChopSpan=1./(${glsl(CA)}*sqrt(1.+coastStretch*coastStretch*(1.+coastBrinkSlope*coastBrinkSlope)));
float coastChopResolve=smoothstep(1.5,3.,coastChopSpan/fp);
float coastChop=mix(.25,1.15,smoothstep(.3,.75,.5+.5*ch1.x));
// Mean of this multiplier over the existing flow field, numerically sampled;
// fully resolved water retains the original expression exactly.
if(coastChopResolve<1.)coastChop=mix(0.66589,coastChop,coastChopResolve);
float coastChurn=mix(${glsl(rapids.white[0])},${glsl(rapids.white[1])},k*k)+${glsl(rapids.banks)}*smoothstep(.5,.95,r);
float coastPacket=streakFoam*smoothstep(.15,.6,coastChurn)*mix(.55,1.,k)*coastChop;
float coastLace=mix(lace,.3*churn,clamp(1.5-cell*.25,0.,1.));
float coastTongue=1.-smoothstep(.15,.45,r);
float coastCrest=1.-smoothstep(0.,${glsl(rapids.brink[0])}*(1.-${glsl(rapids.tongue)}*coastTongue),ra);
float coastRaft=clamp(coastPacket*mix(.55,1.35,coastLace),0.,1.),coastTorn=mix(.5,1.,coastLace);
// At the brink the foam the current already carries gathers and whitens, tongues of
// dark water running out between its streaks: never a bar held along the edge.
coastRaft=max(coastRaft,${glsl(rapids.brink[2])}*coastCrest*mix(.3,smoothstep(.35,.8,.5+.5*s.x),smoothstep(1.5,3.,min(${glsl(1 / SA)},sp/${glsl(ST)})/fp))*coastChop*coastTorn);
// Break the rafts into fine, advected threads. The second chop octave
// is already sampled for the normal. Fade it before it becomes subpixel.
float thread=mix(.48,smoothstep(.1,.86,.43+.44*ch2.x+.18*ch1.y+.16*s.z),smoothstep(1.5,3.,${glsl(1 / CB)}/fp));
coastRaft*=mix(.23+.63*thread,.88+.12*thread,coastCrest);
foam=mix(foam,coastRaft,1.-smoothstep(${glsl(W5)},${glsl(R)},ra));
}
`
    : ""
}return vec4(g*w,clamp(foam*w,0.,1.),w*(k*${glsl(rapids.rough)}+min(length(g)*4.,.3)));}`;
}

// The upper river's continuous handoff to the cliff shelf, including the
// falls' small surface offset. The cap and the falls borrow this one datum;
// the channel bed remains independent below it.
export function riverShelfLift(x, z, falls = FALLS) {
  const s = faultAlong(x, z),
    last = CLIFF.shelfRows - 1,
    head = (SHORE.shelf + 1.2 * fbm(s / 9, 0.3)) / CLIFF.shelfRows;
  return (
    (0.04 + 0.12 * (last / CLIFF.shelfRows) * fbm(s / 3, last) + falls.lift) *
    (1 - smooth(head, SHORE.shelf, coastDistance(x, z)))
  );
}

// How many edges the ground's last row across the river has (terrain-build.js).
export const RUN_HEADS = 14;

// The cap's last cross-section is the falls' first, on the actual irregular
// shelf edge. Both owners use these points rather than nearby cutoff lines.
export function riverRunStart(drop, w) {
  const { lip, heading } = drop,
    [hx, hz] = heading,
    bx = lip[0] - hz * lip[2] * w,
    bz = lip[1] + hx * lip[2] * w,
    brink = alongToFault(bx, bz, heading, 0),
    shelf = (u) =>
      (SHORE.shelf + 1.2 * fbm(faultAlong(bx + hx * u, bz + hz * u) / 9, 0.3)) / CLIFF.shelfRows;
  let from = alongToFault(bx, bz, heading, shelf(brink));
  from = alongToFault(bx, bz, heading, shelf(from));
  return [bx + hx * from, bz + hz * from];
}

// Where the falls stand, for what frames and mirrors them. start(w): the ground's own last row, w -1 to 1
// across the river, the water's height there; plunge: where the river's middle lands and how wide its
// white water spreads; sheet: its middle's brink and heading; outline: the river at its banks where it
// leaves the shelf, which the shot's lens takes in (coastShot()).
export function fallsFrame(drop, height, falls = FALLS, level = SEA.level) {
  const { lip, heading } = drop,
    [hx, hz] = heading,
    last = CLIFF.shelfRows - 1,
    stream = (w) => {
      const bx = lip[0] - hz * lip[2] * w,
        bz = lip[1] + hx * lip[2] * w,
        brink = alongToFault(bx, bz, heading, 0),
        [sx, sz] = riverRunStart(drop, w),
        top =
          height.water?.(sx, sz) ??
          height(sx, sz) +
            0.04 +
            0.12 * (last / CLIFF.shelfRows) * fbm(faultAlong(sx, sz) / 3, last) +
            falls.lift;
      return { start: [sx, top, sz], brink: [bx + hx * brink, bz + hz * brink] };
    },
    middle = stream(0),
    out = falls.push * Math.sqrt((2 * (middle.start[1] - falls.draw - level + 1)) / 32.2);
  return {
    // On the straight edges between the ground's own points, so no crack opens at the join.
    start(w) {
      const at = Math.min(Math.max(((w + 1) / 2) * RUN_HEADS, 0), RUN_HEADS),
        i = Math.min(Math.floor(at), RUN_HEADS - 1),
        [a, b] = [i, i + 1].map((k) => stream((k / RUN_HEADS) * 2 - 1).start);
      return at === i ? a : a.map((v, k) => v + (b[k] - v) * (at - i));
    },
    plunge: [middle.brink[0] + hx * out, middle.brink[1] + hz * out, lip[2] * falls.plunge],
    sheet: [...middle.brink, hx, hz],
    outline: [-1, 1].flatMap((w) => {
      const { start, brink } = stream(w);
      // To the precision of a mesh's points, which the shot's approved lens was fitted to.
      return [0, 1 / 3, 2 / 3, 1].map((a) =>
        [
          start[0] + (brink[0] - start[0]) * a,
          start[1] - falls.draw * a * a,
          start[2] + (brink[1] - start[2]) * a,
        ].map(Math.fround),
      );
    }),
  };
}

// What the falls' three programs share: the scene's light, and falling white water's own.
const fallsPars = (lib, falls) => `#define SEA_PI 3.1415927
uniform float seaTime,waterOn;
uniform vec4 babelFlash;
varying vec4 vSlateClip;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${NOISE_GLSL}
${flowShadeGlsl}
// White water at w, facing the eye along E, under its own share of the sun.
vec3 fallsLit(float white,float light,vec3 E,float flash){float on=seaSun;seaSun=0.;vec3 sky=${glsl(falls.sky)}*seaLight(vec3(0.,1.,0.),flash);seaSun=on;
vec3 c=flowShade(white,light,seaKeyColor*on*${glsl(falls.sun)}/SEA_PI,sky,E);float y=dot(c,vec3(.2126,.7152,.0722));return c*${glsl(falls.knee)}*(1.-exp(-y/${glsl(falls.knee)}))/max(y,1e-4);}`;
// What the evening gives level water and the stone under it, as the ground's own lights give it.
const riverLightGlsl = `vec3 riverLight(float flash){float on=seaSun;seaSun=0.;vec3 env=seaEnv(vec3(0.,1.,0.),1.)*(1.+flash);seaSun=on;
return seaKeyColor*max(seaKey.y,0.)*on*1.35+seaFillColor*max(seaFill.y,0.)*.35+(.3*(seaAmbient+seaHemiSky)+1.5*env)*vec3(1.14,1.19,1.25);}`;
// The river's clear water at the lip, on its run and in the sheet's skin alike: its dark body, the sky and
// the key in its ripples (n), blurred by \`rough\`. Under the coast's own light it meets the ground's river.
const riverSkinGlsl = (rapids = RAPIDS) => `${riverLightGlsl}
vec3 riverSkin(vec3 n,vec3 E,float rough,float b){vec3 R=reflect(-E,n);R.y=mix(max(R.y,.08),R.y,coastStudy);float F=.02+.98*pow(1.-max(dot(n,E),0.),5.);
vec3 w=seaEnv(normalize(R),.25+.5*rough)*mix(vec3(1.),${glslVec(...RIVER_DUSK)},coastStudy)*F*mix(${glsl(2 * SEA.sky)},1.,coastStudy);float y=dot(w,vec3(.2126,.7152,.0722));w*=${glsl(SEA.knee)}*(1.-exp(-y/${glsl(SEA.knee)}))/max(y,1e-5);
w=mix((vec3(.004,.007,.009)+w)*vec3(1.25,1.25,1.5),w+riverLight(babelFlash.x*(1.-b))*${glslVec(...RAPIDS_BODY)}*(1.-F),coastStudy);
// Where it curls away its normal turns within a pixel: the highlight widens by that turn.
vec3 nx=dFdx(n),ny=dFdy(n);float gloss=.07+.3*rough;gloss=sqrt(gloss*gloss+min(.5*(dot(nx,nx)+dot(ny,ny)),.35)*coastStudy);
return w+seaGGX(n,E,gloss,.02)*(1.-.8*b)*mix(1.,smoothstep(.02,.15,dot(n,E)),coastStudy);}`;

function fallsRunFragment(falls, lib, frame, rapids = RAPIDS) {
  const [hx, hz] = frame.head;
  return `${fallsPars(lib, falls)}
uniform vec4 uMist;
uniform float fallsFlow,fallsFace;
varying vec3 vW,vN;
varying vec2 vCourse;
varying float vSeaY;
${coastGlsl()}
${riverSkinGlsl(rapids)}
${flowSkinGlsl}
${rapidsGlsl("fallsRp", frame, rapids, "coastStudy")}
void main(){
// Past its last strands the lip's water would hang in the air, a flat blade: it breaks off there.
if(fallsFace>0.&&vCourse.x>${glsl(FALLS_FACE.ends[0])}+${glsl(FALLS_FACE.ends[1])}*(seaNoise(vec2(vCourse.x*2.3,vCourse.y*3.1))+.5*seaNoise(vec2(vCourse.x*7.,vCourse.y*6.+3.))-.75))discard;
float b=slateBehindText();vec3 E=normalize(cameraPosition-vW),n=normalize(vN);seaSun=seaShadow(vW,n);
// The shelf's own rapids, on the ground's clock (RAPIDS), so they meet at its edge; toward the lip their
// ripples pass into the falling sheet's.
vec2 u=fallsRpUQ(vW.xz);float ra=fallsRpRA(u),fp=max(length(fwidth(vW.xz)),1e-4),r=mix(abs(u.y)/${glsl(frame.half)},abs(vCourse.x+1.37)/6.2,vCourse.y),over=smoothstep(.45,1.,vCourse.y);
vec4 rp=fallsRpRapids(u.y,ra,r,fallsFlow,fp);
vec3 rn=normalize(n-vec3((${glsl(-hx)})*rp.x+(${glsl(hz)})*rp.y,0.,(${glsl(-hz)})*rp.x-(${glsl(hx)})*rp.y));
rn=normalize(mix(rn,flowSkinNormal(n,vCourse.x,seaTime+(1.-vCourse.y)*.35),over));
float foam=rp.z*(1.-.75*over);vec3 c=riverSkin(rn,E,rp.w*(1.-.6*over),b);
vec3 froth=mix(seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*.8*${glsl(rapids.run)},riverLight(babelFlash.x*(1.-b))*${glsl(rapids.albedo)},coastStudy);
c=mix(c,froth,foam*(1.-${glsl(SEA.text)}*b));
c=filmLimit(c,mix(babelLimit.x,babelLimit.y,foam));
${landMist()}
c=coastAir(c,vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
}
const FALLING = {
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
  extensions: { derivatives: true },
};

// The falls for a scene (drop: riverFalls()), lit as the sea is, and dispose(): the river's last run to
// the lip (mesh), and on it the falling sheet and the splash at its foot, which wait for their pictures
// (WATER_MAPS). plunge ([x, z, radius]), sheet, outline: fallsFrame(). `terrain`: the ground it will land
// on, where that is known; its river and its slabs are laid on it as they are made.
export function* fallsSteps({
  lib,
  clock,
  rendering,
  drop,
  height,
  falls = FALLS,
  flow = null,
  river = null,
  scan = null,
  terrain = null,
} = {}) {
  const { start, plunge, sheet, outline } = fallsFrame(drop, height, falls),
    uniforms = sharedUniforms(lib, clock),
    tier = (rendering?.assetTier ?? rendering?.tier) === "balanced" ? "balanced" : "high",
    part = (name, geometry, order, options) => {
      const material = new ShaderMaterial({ name, uniforms, ...options }),
        mesh = new Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.renderOrder = order;
      mesh.onBeforeRender = lighting(rendering, material, uniforms);
      return mesh;
    };
  // Its lip in the shot that looks down on it (coast-river.js).
  const dip = river
    ? lipDipGlsl(river.riverPoint)
    : "uniform float fallsFace;\nfloat lipDip(vec2 p){return 0.;}";
  // The run keeps the ground's clock (terrain-build.js passes it), so its rapids meet the shelf's.
  uniforms.fallsFlow = flow ?? clock.uniform;
  const mesh = part("EstateFalls", fallsRunGeometry(start, SEA.level), 0.6, {
    side: DoubleSide,
    vertexShader: `attribute vec2 aCourse;
varying vec3 vW,vN;
varying vec4 vSlateClip;
varying vec2 vCourse;
varying float vSeaY;
${dip}
void main(){
vec4 w=modelMatrix*vec4(position,1.);w.y-=lipDip(w.xz);
vW=w.xyz;vN=normalize(mat3(modelMatrix)*normal);vCourse=aCourse;vSeaY=modelMatrix[3].y+${glsl(SEA.level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;
}`,
    fragmentShader: fallsRunFragment(falls, lib, rapidsFrame(drop)),
    extensions: { derivatives: true },
  });
  mesh.name = "estate-falls";
  yield;
  const curtain = part("EstateFallsSheet", fallsFlowGeometry(SEA.level), 0.65, {
    ...FALLING,
    vertexShader: `uniform float seaTime,waterOn;
attribute vec4 aCourse;
attribute float aLight;
varying vec3 vW,vN;
varying vec4 vSlateClip,vCourse;
varying float vSeaY,vLight;
${flowVertexGlsl}
${dip}
void main(){
vec4 w=modelMatrix*vec4(flowSwell(position,normal,aCourse,seaTime),1.);w.y-=lipDip(w.xz);
vW=w.xyz;vN=normalize(mat3(modelMatrix)*normal);vCourse=aCourse;vLight=aLight;vSeaY=modelMatrix[3].y+${glsl(SEA.level + FORM.pool)};
gl_Position=projectionMatrix*viewMatrix*w*waterOn;vSlateClip=gl_Position;
}`,
    fragmentShader: `${fallsPars(lib, falls)}
varying vec3 vW,vN;
uniform float coastClouds,fallsFace;
varying vec4 vCourse;
varying float vSeaY,vLight;
${riverSkinGlsl()}
${flowSkinGlsl}
${flowGlsl(tier === "high" ? 192 : 96)}
void main(){
float b=slateBehindText(),left=seaTime-vCourse.y-vCourse.z;vec3 E=normalize(cameraPosition-vW),N=normalize(vN);
Flow o=flowAt(vCourse,vLight,seaTime,vW.y-vSeaY);float fresh=mix(1.,smoothstep(.12,.4,vCourse.y),coastClouds);o.white*=fresh;o.glass*=fresh;float streak=.5;
if(fallsFace>0.){float x=vCourse.x,age=vCourse.y,front=step(abs(vCourse.z),.001),lip=1.-smoothstep(.08,.36,age);streak=.6*seaNoise(vec2(x*2.7,left*1.1))+.4*seaNoise(vec2(x*8.3,left*2.7+4.));
float edge=${glsl(FORM.wet[1])}-${glsl(FALLS_FACE.side)},side=smoothstep(${glsl(FORM.wet[0])},${glsl(FORM.wet[0] + 1.2)},x)*mix(1.-smoothstep(edge-2.7,edge-.5,x),1.,lip);
o.white=max(o.white,side*front*max(${glsl(FALLS_FACE.lip[1])}*lip*smoothstep(0.,.08,age)*smoothstep(.45,.75,streak),${glsl(FALLS_FACE.veil)}*(1.-lip)*(.5+streak)));o.glass*=mix(1.,${glsl(FALLS_FACE.lip[0])}*(.6+.8*streak),lip);
float reach=.62*(edge-x)/${glsl(FALLS_FACE.rag)}-.38*smoothstep(.04,.3,age);if(reach<.42){float in_=smoothstep(.12,.42,reach+.62*seaNoise(vec2(x*3.1+9.,left*3.7))+.38*seaNoise(vec2(x*9.7,left*8.3+5.)));o.white*=in_;o.glass*=in_;}}
if(o.white+o.glass<.004)discard;
o.white*=flowRim(N,E,o.white,vCourse.x,left);seaSun=seaShadow(vW,N);
vec3 lit=fallsLit(o.white,o.light,E,babelFlash.x*(1.-b)),n=flowSkinNormal(N,vCourse.x,left);n*=dot(n,E)<0.?-1.:1.;
float white=o.white*(1.-${glsl(SEA.text)}*b),glass=o.glass*(1.-white);
// Seen from before, white water lies over most of the clear: there its mirror is not read.
vec3 clear=vec3(0.);if(fallsFace<.5||glass>.03)clear=riverSkin(n,E,.15,b);if(fallsFace>0.)clear*=.45+1.1*streak;
vec3 c=(lit*white+clear*glass)/max(white+glass,1e-4);
c=coastAir(filmLimit(c,mix(babelLimit.x,babelLimit.y,white/max(white+glass,1e-4))),vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);
gl_FragColor=vec4(c*(white+glass),white+glass);
}`,
  });
  curtain.name = "estate-falls-sheet";
  curtain.frustumCulled = false;
  yield;
  const splash = part("EstateFallsSplash", fallsFootGeometry(tier), 0.7, {
    ...FALLING,
    vertexShader: `uniform float seaTime,waterOn,fallsFace;
attribute vec3 aCentre;
attribute vec4 aCard;
varying vec3 vW,vPlace;
varying vec4 vSlateClip,vCard;
varying float vSeaY,vSun;
${shadowGlsl()}
${footVertexGlsl}
void main(){
vSeaY=modelMatrix[3].y+${glsl(SEA.level + FORM.pool)};
vCard=aCard;if(fallsFace>.5&&abs(aCard.w)>.5)vCard.x*=(abs(aCard.w)<2.5?${glsl(FALLS_FACE.foot[0])}:1.)*(1.-smoothstep(${glsl(FALLS_FACE.foot[1])},${glsl(FALLS_FACE.foot[2])},dot(aCentre.xz-${glslVec(...FORM.lip)},${glslVec(...FORM.across)})));
vW=footAt((modelMatrix*vec4(aCentre,1.)).xyz,vCard,position.xy,vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x),vSeaY,seaTime,vPlace);
vSun=seaShadow(vW+vec3(0.,.4,0.),vec3(0.,1.,0.));
gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.)*waterOn;vSlateClip=gl_Position;
}`,
    fragmentShader: `${fallsPars(lib, falls)}
varying vec3 vW,vPlace;
varying vec4 vCard;
varying float vSeaY,vSun;
${footGlsl}
void main(){
float b=slateBehindText();vec2 m=footLook(vCard,vPlace,seaTime);
float a=min(m.x*smoothstep(.02,.75,vW.y-vSeaY),1.)*(1.-${glsl(SEA.text)}*b);if(a<.004)discard;
seaSun=vSun;vec3 c=coastAir(filmLimit(fallsLit(m.x,m.y,normalize(cameraPosition-vW),babelFlash.x*(1.-b)),babelLimit.y),vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);
gl_FragColor=vec4(c*a,a);
}`,
  });
  splash.name = "estate-falls-splash";
  splash.frustumCulled = false;
  yield;
  // The river up from the lip in the coast's own shots (coast-river.js), over the ground's and the run's.
  uniforms.riverFlow = uniforms.fallsFlow;
  const riverSteps = (ground) =>
      coastRiverSteps(
        ground,
        mesh.geometry,
        river.riverAt,
        coastRiverBox(river.riverPoint, river.from),
      ),
    skin =
      river &&
      part("EstateRiver", yield* riverSteps(terrain), 0.62, {
        transparent: true,
        depthWrite: false,
        // Its colour laid over the ground's; the depth layer the ground stamped stays.
        blending: CustomBlending,
        blendSrc: SrcAlphaFactor,
        blendDst: OneMinusSrcAlphaFactor,
        blendSrcAlpha: ZeroFactor,
        blendDstAlpha: OneFactor,
        polygonOffset: true,
        polygonOffsetFactor: -1.5,
        polygonOffsetUnits: -8,
        vertexShader: coastRiverVertex(SEA.level, dip),
        fragmentShader: coastRiverFragment({
          pars: `${fallsPars(lib, falls)}
uniform vec4 uMist;
varying float vSeaY;
${coastGlsl()}
${riverLightGlsl}`,
          dusk: glslVec(...RIVER_DUSK),
          air: `${landMist()}
c=coastAir(c,vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);`,
        }),
        extensions: { derivatives: true },
      });
  mesh.add(curtain, splash);
  yield;
  // The plateau's broken stone about the river: its slabs over the ground as far as the soil, before the
  // coast's own stone (createCliff()) lies over their seaward edge; then its banks, before the water.
  for (const name of ["coastAlbedo", "coastAlbedoOn", "coastDetail", "coastDetailOn"])
    uniforms[name] = scan?.[name] ?? { value: name.endsWith("On") ? 0 : null };
  // Whether the lip's blocks stand in the water: the film's own water takes them away while it is shown.
  const filmed = filmWanted("water", lib, rendering);
  if (filmed) uniforms.lipStones = { value: 1 };
  const shelfSteps = (ground) =>
      coastShelfSteps(ground, river.riverAt, coastDistance, COAST_SHELF.land),
    stone = river && {
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      vertexShader: coastShelfVertex(SEA.level, tier, filmed),
      fragmentShader: coastShelfFragment({
        pars: `${fallsPars(lib, falls)}
uniform vec4 uMist;
varying float vSeaY;
${coastGlsl()}`,
        dusk: glslVec(...RIVER_DUSK),
        air: `${landMist()}
c=coastAir(c,vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);`,
        gold: glslVec(...ROCK_LOOK.gold),
        breaks: `${glsl(ROCK_LOOK.breaks[0])}+${glsl(ROCK_LOOK.breaks[1])}*smoothstep(.36,.64,seaNoise(vW.xz/${glsl(ROCK_LOOK.breaks[2])}+3.7))`,
        near: ROCK_LOOK.near,
        grain: ROCK_LOOK.grain,
        tile: COAST_DETAIL.tile,
        mean: glslVec(...COAST_ALBEDO.mean),
        film: filmed,
      }),
      extensions: { derivatives: true },
    },
    shelf =
      river &&
      part("EstateShelf", yield* shelfSteps(terrain), 0.05, {
        ...stone,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1.5,
        polygonOffsetUnits: -8,
      }),
    banks =
      river &&
      part(
        "EstateRiverBanks",
        yield* coastBankSteps(
          river.riverPoint,
          (x, z) => height.water?.(x, z) ?? height(x, z),
          coastDistance,
          COAST_SHELF.cells[tier],
        ),
        0.61,
        { ...stone, side: DoubleSide },
      );
  if (skin) {
    skin.name = "estate-river";
    shelf.name = "estate-shelf";
    banks.name = "estate-river-banks";
    // Their stone stands where the picture puts it, not where the sheet lies.
    banks.frustumCulled = false;
    mesh.add(shelf, banks, skin);
    skin.userData.terrain = terrain;
  }
  return {
    mesh,
    material: mesh.material,
    plunge,
    sheet,
    // What the film's water takes the place of, and stands on (film-water.js).
    start,
    outline,
    curtain,
    splash,
    river: skin,
    shelf,
    banks,
    lipStones: uniforms.lipStones ?? null,
    // Lays the river on the ground that has just landed (terrain-build.js landShore()), if it
    // was not made on it.
    layRiver(ground) {
      if (!skin || skin.userData.terrain === ground) return;
      skin.geometry.dispose();
      skin.geometry = drain(riverSteps(ground));
      shelf.geometry.dispose();
      shelf.geometry = drain(shelfSteps(ground));
      skin.userData.terrain = ground;
    },
    dispose() {
      for (const object of [splash, curtain, ...(skin ? [skin, banks, shelf] : []), mesh]) {
        object.removeFromParent();
        object.geometry.dispose();
        object.material.dispose();
      }
    },
  };
}
export const createFalls = (options) => drain(fallsSteps(options));
