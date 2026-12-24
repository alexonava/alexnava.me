import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector2,
  Vector3,
  ZeroFactor,
} from "three";
import {
  COAST_ALBEDO,
  COAST_DETAIL,
  createStackLight,
  createCoastAlbedo,
  createCoastDetail,
  loadCoastImage,
} from "./coast-detail.js";
import { afterOpening, filmPart, openingOver } from "./film-switch.js";

// The sea beyond the fault. Only terrain-build.js imports this module, so it
// ships in the terrain's lazy chunk and lands with the film terrain
// (settleRoots()). Its optional data-map owner is lazy too; what it shares
// with the entry is restated here (test/ocean.test.mjs holds it equal) or lent in
// (createSea()'s and createCliff()'s `lib`).
//
// The owner's pick of 2026-10-17: "as if the earth violently broke open giving
// way to endless ocean". North-east of the estate the land ends at a fault, a
// broken line of tall cliffs above an open sea that runs to the horizon (the
// ranges that stood there sink into it, hill-silhouette.js SEA_SINK). The fault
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
// The fault as a plane for the ranges (hill-silhouette.js SEA_SINK): the
// sea's direction and its mean offset.
export const coastPlane = () => [NX, NZ, COAST.offset];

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
// (in front of the ranges' rows, whose depth is pushed to the back, out to
// about 348; the camera's far plane is 450); rings and segments: its mesh,
// spaced geometrically from `first`. swell: [wavelength, amount, heading
// (degrees)] of the long waves that heave the mesh. waves: [wavelength,
// amount, heading] of the surface's slopes (normals only); ripple: the fine
// ripples (smooth flow noise, seaFlowD): `octaves` of them from `length` down by
// `ratio` each (`balanced` of them on that tier), the first's slope `slope`, each
// finer one's falling by ratio^fall, so a fine ripple is never steeper than a
// coarse one; they drift about the wind (`drift`, units a second at `length`),
// turn in place (`turn`, finer faster) and ride the coarser ones' slopes
// (`ride`). Each fades where it would fall under three pixels, its slope
// turning to roughness (rough: a calm surface's own); the far water's
// roughness is theirs together. mirror: how far the ripples' spread softens
// the cliffs' image in the water. body: the deep water's albedo (the share of
// the light it takes that it scatters back up); turbid: the clouded water's by
// the rock, out to turbidReach. sky, f0, knee: the river's mirror (terrain-build.js
// PUDDLE_MIRROR, at half its gain: a whole open sea at the river's would
// outshine the sky it mirrors); horizon: how far its sky is lifted where it is
// read (the open sea's horizon has no ranges to mirror). mask: how far the
// slopes a pixel holds lean toward the eye where it grazes (in their spread).
// glitter: the moon's highlight: its gain, roughness floor and knee, and how
// far it widens where the surface's normal turns within a pixel (aa, at most
// aaMax of variance), so the ripples glint as fine sparkle, never flat tiles; sun: a low
// sun's own knee, taken as the key sinks between the two heights (its direction's y), so its
// road lies bright on the water where the high key's glints stay quiet. graze: how far the
// mirror blurs toward the horizon, where the ripples lie under a pixel and turn to sheen
// (still: the coast shots' own share of that). air: the air over the water, [its most, the
// distance it gathers over] of the horizon's light (film-light.js HORIZON_AIR_UNIFORM), and
// over the rock (rock: [its most, where it starts, its distance]), each farther thing a step
// lighter. surf:
// the white water at the cliffs' foot, struck by the swell itself (seaSurge()):
// how far out it reaches; the swell heights at the rock (`sets`, the first
// swell's crest with the second's height then: groups of bigger and smaller
// breakers) over which a crest goes from `low` of a burst to a full one; `lag`,
// the seconds its white water takes to fall back down the rock after the crest
// strikes; `burst`, how far out it bursts; the backwash's speed carrying it out
// (`back`, units a second) and the seconds it takes to thin (`fade`); how much
// of the foot breaks at once (`cover`, in `cell`-unit patches), its albedo
// (moonlit white water) and its far mean. rim: past `from` of the radius the
// rim rises so any eye sees the sea out to `slope` below eye level (the open
// horizon), and the swell dies away with it, so the horizon is a straight line.
// mist: how much of a
// shot's low mist (RANGE_MIST, laid on the plain and the ranges' feet) lies on
// the open sea far below them; mistPast: how far past the fault's mean line
// the drifting mist still gathers along a ray (to its headlands' tips; it lies
// on the land). margin: how far inland the sea still draws. text: how much of
// the foam keeps behind the text (as the stream's); shade: how much of the mirror and the
// sun's road does (the frame's own knee, postprocess.js TEXT_KNEE, holds the text's 5:1).
// colour: the share of the sky's colour its mirror keeps.
export const SEA = Object.freeze({
  level: -12,
  radius: 330,
  rings: 64,
  segments: 160,
  first: 1.5,
  swell: Object.freeze([Object.freeze([64, 0.3, 230]), Object.freeze([41, 0.18, 205])]),
  waves: Object.freeze([
    Object.freeze([23, 0.11, 228]),
    Object.freeze([13, 0.055, 252]),
    Object.freeze([7.5, 0.03, 160]),
  ]),
  ripple: Object.freeze({
    length: 3.2,
    ratio: 0.5,
    octaves: 5,
    balanced: 3,
    slope: 0.041,
    fall: 0.1,
    drift: 0.12,
    turn: 0.5,
    ride: 0.25,
  }),
  mirror: 0.5,
  rough: 0.05,
  body: Object.freeze([0.008, 0.02, 0.045]),
  turbid: Object.freeze([0.03, 0.045, 0.042]),
  turbidReach: Object.freeze([2, 16]),
  sky: 2,
  f0: 0.02,
  knee: 0.5,
  horizon: 0.08,
  mask: 0.8,
  glitter: Object.freeze({
    gain: 3,
    alpha: 0.14,
    knee: 0.34,
    sun: Object.freeze({
      knee: 1.6,
      height: Object.freeze([0.1, 0.3]),
      tint: Object.freeze([1.08, 0.95, 0.74]),
      sheen: Object.freeze([0.5, 0.06, 0.05, 0.6]),
    }),
    aa: 0.25,
    aaMax: 0.18,
  }),
  graze: 0.4,
  still: 0.004,
  air: Object.freeze({
    amount: 0.75,
    distance: 4500,
    rock: Object.freeze([0.3, 45, 90]),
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
  }),
  rim: Object.freeze({ from: 0.55, slope: 0.0025 }),
  mist: 0.3,
  mistPast: 12,
  margin: 2,
  text: 0.9,
  shade: 0.35,
  colour: 0.72,
});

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

// Shared GLSL: the hash and value noise with derivatives; the environment
// (seaEnv(), its CubeUV radiance, or a plain night where there is none) and
// seaLight(), the scene's own lights as uniforms (lighting()).
const NOISE_GLSL = `float seaHash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 seaNoiseD(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f),du=6.*f*(1.-f);float a=seaHash(i),b=seaHash(i+vec2(1,0)),c=seaHash(i+vec2(0,1)),d=seaHash(i+1.),k=a-b-c+d;return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,du*(vec2(b-a,c-a)+k*u.yx));}
float seaNoise(vec2 p){return seaNoiseD(p).x;}
// White water's grain: two turned octaves, so up close it never shows the noise's square cells.
float seaFoam(vec2 p){return .6*seaNoise(mat2(.8,.6,-.6,.8)*p)+.4*seaNoise(mat2(.28,-.96,.96,.28)*p*2.13+5.2);}
// Cells (x: the distance between the nearest two centres' borders), their rows
// repeating every n (so the cells close round a circle with no seam).
float seaCells(vec2 p,float n){vec2 i=floor(p),f=fract(p);float d1=8.,d2=8.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 o=vec2(x,y),k=vec2(i.x+o.x,mod(i.y+o.y,n)),e=o+vec2(seaHash(k),seaHash(k+19.7))-f;float d=dot(e,e);if(d<d1){d2=d1;d1=d;}else d2=min(d2,d);}return sqrt(d2)-sqrt(d1);}`;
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
// The fine ripples' octaves (SEA.ripple): wavelength, turn (radians), slope,
// drift (lattice units a second) and turning rate.
export function rippleOctaves(ripple = SEA.ripple, swell = SEA.swell) {
  const wind = swell[0][2] * RAD;
  return [...Array(ripple.octaves).keys()].map((o) => {
    const l = ripple.length * ripple.ratio ** o,
      a = 0.4 + 2.39996 * o,
      heading = wind + (o % 2 ? -1 : 1) * (25 + 8 * o) * RAD,
      speed = (ripple.drift * Math.sqrt(l / ripple.length)) / l,
      d = [Math.cos(heading), Math.sin(heading)];
    return {
      l,
      a,
      slope: ripple.slope * ripple.ratio ** (o * ripple.fall),
      drift: [
        (Math.cos(a) * d[0] + Math.sin(a) * d[1]) * speed,
        (-Math.sin(a) * d[0] + Math.cos(a) * d[1]) * speed,
      ],
      turn: ripple.turn * Math.sqrt(ripple.length / l),
    };
  });
}
// The falls' spray: a soft cloud about their plunge (seaPlume: x, z, size, on),
// its centre spray[0] over the sea (y0), standing a little taller than wide;
// seaSpray() is the share of the light it veils along the ray from the eye to
// p (a Gaussian's integral, its erf through a logistic), billowing where the
// ray passes closest to its heart and breathing slowly.
const sprayGlsl = (falls) => `uniform vec4 seaPlume;
// The white water where the falls land, churned (pool: from its middle, in its radii):
// the pool and the sheet's foot take the same, so no line shows where they meet.
float seaChurn(vec2 pool){return mix(.3,1.,smoothstep(.26,.66,seaFoam(pool*12.+seaTime*vec2(.5,-.32))));}
float sprayErf(float x){return 1.-2./(exp(2.4*clamp(x,-8.,8.))+1.);}
float seaSpray(vec3 p,float y0){
if(seaPlume.w<=0.)return 0.;
vec3 k=vec3(1.,.8,1.);float plumeHeight=${glsl(falls.spray[0])},plumeSize=seaPlume.z;
// The coast study keeps the airborne core close to its actual landing instead
// of veiling the whole lower curtain with a broad elevated cloud.
if(coastStudy>.5){k.y=1.1;plumeHeight*=.6;plumeSize*=.65;}
vec3 O=(cameraPosition-vec3(seaPlume.x,y0+plumeHeight,seaPlume.y))*k,D=(p-cameraPosition)*k;
float L=length(D);D/=max(L,1e-4);
float t0=-dot(O,D),s=plumeSize,e=exp(-(dot(O,O)-t0*t0)/(s*s));
if(e<=0.)return 0.;
vec3 m=cameraPosition+(p-cameraPosition)*clamp(t0/max(L,1e-4),0.,1.);
float bill=.35+1.3*seaFoam(vec2(m.x+m.z,m.y*1.6)/(.45*s)+seaTime*vec2(.15,-.5));
if(coastStudy>.5)bill*=mix(.7,1.,1.-smoothstep(y0+1.,y0+4.,p.y));
return 1.-exp(-${glsl(falls.spray[2])}*e*bill*.886*s*(sprayErf((L-t0)/s)+sprayErf(t0/s))*(.8+.2*sin(seaTime*.9)));
}`;
// The spray over c at p (b: behind the text), lit as white water is; its light
// is computed only where a ray meets the spray (a ray far from it carries none).
const sprayOver = (falls, p, y0) =>
  `seaSun=1.;{float sprayA=seaSpray(${p},${y0});if(sprayA>0.)c=mix(c,${glsl(falls.spray[3])}*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b)),sprayA*(1.-${glsl(SEA.text)}*b));}`;
// The moon's shadow on the coast: its key's own shadow map (rendering.js, lent
// per draw by lighting()), in which the cliffs and the stacks cast. bias: the
// depth a lit surface may stand behind its stored depth (a share of the map's
// depth range); normal: how far along its normal a point is looked up (world
// units); edge: the share of the map in from its edge over which the shadow
// fades in, so no line marks where the map ends.
export const COAST_SHADOW = Object.freeze({ bias: 0.0006, normal: 0.05, edge: 0.06 });
// seaShadow(w, n): the share of the moon reaching world point w (normal n),
// filtered over 3x3 texels with bilinear weights (16 taps), so its edges slide
// smoothly; 1 off the map, before its near plane and where shadows are off.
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
float d=1./seaShadowSet.y,z=c.z-${glsl(shadow.bias)};vec2 t=c.xy*seaShadowSet.y-.5,f=fract(t),b=(floor(t)-.5)*d;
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
uniform vec3 seaKey,seaKeyColor,seaFill,seaFillColor,seaAmbient,seaHemiSky,seaHemiGround;
uniform float coastStudy;
${shadowGlsl()}
vec3 seaDiffuse(vec3 n){return seaKeyColor*max(dot(n,seaKey),0.)*seaSun+seaFillColor*max(dot(n,seaFill),0.)+seaAmbient+mix(seaHemiGround,seaHemiSky,.5*n.y+.5);}
// The shore's subdued diffuse response: raw scene light intensities over pi,
// without the legacy-light pi boost used by the standard materials. The
// environment remains separate, lifted by a flash.
vec3 seaLight(vec3 n,float flash){return seaDiffuse(n)/SEA_PI+seaEnv(n,1.)*(1.+flash);}
// The moon's highlight off a surface of normal N seen from E: a GGX lobe of
// roughness ag (Smith-masked) with Schlick's Fresnel from f0.
vec3 seaGGX(vec3 N,vec3 E,float ag,float f0){vec3 H=normalize(seaKey+E);float nh=max(dot(N,H),0.),nl=max(dot(N,seaKey),0.),ne=max(dot(N,E),0.),a2=ag*ag,dn=nh*nh*(a2-1.)+1.;
return seaKeyColor*seaSun*(a2/(SEA_PI*dn*dn))*(f0+(1.-f0)*pow(1.-max(dot(E,H),0.),5.))*2.*nl/(nl+sqrt(a2+(1.-a2)*nl*nl)+1e-5)*nl/(2.*(ne+sqrt(a2+(1.-a2)*ne*ne))+1e-5);}
// The share of light a cloud of droplets scatters through angle cos c (Henyey-Greenstein, g forward).
float seaHG(float c,float g){float d=1.+g*g-2.*g*c;return (1.-g*g)/(4.*SEA_PI*d*sqrt(d));}`;

function seaVertex(sea) {
  const swell = waveTerms(sea.swell)
    .map(
      ({ k, a, d, w }, i) =>
        `sw+=${glsl(a)}*sin(dot(${glslVec(...d)},p)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 1.7)});`,
    )
    .join("");
  return `uniform float seaTime;
varying vec3 vSeaW;
varying vec4 vSlateClip;
varying float vSeaY;
void main(){
float y0=modelMatrix[3].y+${glsl(sea.level)},r=length(position.xz),sw=0.;
vec2 p=cameraPosition.xz+position.xz;
${swell}
float rim=smoothstep(${glsl(sea.rim.from * sea.radius)},${glsl(sea.radius)},r);
vec3 w=vec3(p.x,y0+sw*(1.-rim),p.y);
// The far rim rises so every eye sees the open sea out to rim.slope below eye level.
w.y+=rim*max(cameraPosition.y-y0-r*${glsl(sea.rim.slope)},0.);
vSeaW=w;vSeaY=y0;
gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
vSlateClip=gl_Position;
}`;
}

function seaFragment(sea, lib, film = false) {
  const swell = waveTerms(sea.swell)
      .map(
        ({ k, a, d, w, length }, i) =>
          `{float f=smoothstep(1.5,3.,${glsl(length)}/fp);g+=${glslVec(...d)}*${glsl(a * k)}*cos(dot(${glslVec(...d)},P.xz)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 1.7)})*f;v+=${glsl((a * k) ** 2 * 0.5)}*(1.-f*f);}`,
      )
      .join("\n"),
    waves = waveTerms(sea.waves)
      .map(
        ({ k, a, d, w, length }, i) =>
          `{float f=smoothstep(1.5,3.,${glsl(length)}/fp),s=${glsl(a * k)}*cos(dot(${glslVec(...d)},P.xz)*${glsl(k)}-seaTime*${glsl(w)}+${glsl(i * 2.3)}+(phaseWarp.x-.5)*1.4*warpFade);g+=(${glslVec(...d)}+phaseWarp.yz*${glsl(1.4 / (31 * k))}*warpFade)*s*f;v+=${glsl((a * k) ** 2 * 0.5)}*(1.-f*f);}`,
      )
      .join("\n"),
    { surf, glitter } = sea,
    octaves = rippleOctaves(sea.ripple, sea.swell),
    spread = Math.sqrt(octaves.reduce((sum, { slope }) => sum + slope * slope, 0));
  // The fine ripples: each turned by the golden angle, drifting and turning in
  // place, riding the coarser ones' slopes; the balanced tier's finest stay
  // roughness (seaFine 0).
  const ripple = octaves
    .map(({ l, a, slope, drift, turn }, o) => {
      const m = `mat2(${glsl(Math.cos(a))},${glsl(Math.sin(a))},${glsl(-Math.sin(a))},${glsl(Math.cos(a))})`,
        body = `{float f=smoothstep(1.5,3.,${glsl(l)}/fp);vec3 n=seaFlowD(${m}*(P.xz+gr*${glsl(sea.ripple.ride * l)})/${glsl(l)}+rippleTime*${glslVec(...drift)},rippleTime*${glsl(turn)});vec2 go=(n.yz*${m})*${glsl(slope / FLOW_RMS)}*sa;g+=go*f;gr+=go*${glsl(1 / spread)};v+=${glsl(slope * slope)}*(1.-f*f);}`;
      return o < sea.ripple.balanced
        ? body
        : `if(seaFine>.5)${body}else v+=${glsl(slope * slope)};`;
    })
    .join("\n");
  return `#define SEA_PI 3.1415927
uniform float seaTime, seaLace, seaFine;
uniform vec4 uMist, babelFlash, seaFalls, seaSheet;
uniform vec3 seaAir;${film ? "\nuniform sampler2D filmShore;uniform float filmShoreOn;" : ""}
uniform mat4 projectionMatrix;
varying vec3 vSeaW;
varying vec4 vSlateClip;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.MIST_PARS}
${ENV_PARS}
${coastGlsl()}
${NOISE_GLSL}
${flowNoiseGlsl("seaFlowD", "seaHash")}
${sprayGlsl(FALLS)}
${stackOutlineGlsl()}
${surgeGlsl(sea)}${film ? `\n${filmLapGlsl()}` : ""}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);
float h=max(cameraPosition.y-vSeaY,.05),t=min(h/max(-V.y,1e-5),1e4);
// At the shore the foam and mirror belong to the displaced surface being drawn.
// Only the raised far rim returns to the level plane's projection along the ray.
float rim=smoothstep(${glsl(sea.rim.from * sea.radius)},${glsl(sea.radius)},length(vSeaW.xz-cameraPosition.xz));
vec3 P=mix(vSeaW,cameraPosition+V*t,rim);
// Its pixel footprint follows the same surface, stretched along a grazing ray.
float fp=max(mix(L,t,rim)*length(fwidth(V))/max(-V.y,.01),1e-3);
float d=seaCoast(P.xz);
if(d>${glsl(sea.margin)})discard;
float z=-d;
// The cliffs' and the stacks' shadows on the water near them (they fall landward of the stacks).
if(z<70.)seaSun=seaShadow(P,vec3(0.,1.,0.));
vec2 g=vec2(0.);float v=${glsl(sea.rough * sea.rough)};
// Broad, slow phase variation breaks long ruled crests; its derivative
// keeps the reflected normal consistent, and unresolved waves still fade.
float rippleTime=seaTime*(1.+${glsl(1 / COAST_PACE - 1)}*coastStudy);
vec3 phaseWarp=seaNoiseD(P.xz/31.+seaTime*vec2(.008,-.006));
float warpFade=smoothstep(1.5,3.,31./fp);
// The displaced mesh's broad swell and the mirror share the same phase and slope.
${swell}
${waves}
// The swell's and waves' slope alone: the cliffs' image in the water follows it.
vec2 gw=g,gr=vec2(0.);
// Broad slicks (turned, so never patches along the axes): calmer and rougher
// water drifting with the wind, calming or roughening the fine ripples too.
float slick=.5+(seaNoise(mat2(.8,.6,-.6,.8)*P.xz/90.+seaTime*vec2(.004,.003))-.5)*.65*smoothstep(1.5,3.,90./fp)+(seaNoise(mat2(.28,-.96,.96,.28)*P.xz/37.-seaTime*vec2(.006,.002))-.5)*.35*smoothstep(1.5,3.,37./fp);
float sv=mix(.45,1.6,smoothstep(.25,.75,slick)),sa=sqrt(sv);
${ripple}
v*=sv;
// The coast studies resolve less fine slope into a ruled reflection lattice;
// the removed slope energy broadens the same physical reflection lobe.
if(coastStudy>.5){vec2 fine=g-gw;float keep=.62;v+=dot(fine,fine)*(1.-keep*keep)+${glsl(sea.still)};g=gw+fine*keep;}
// Impact roughens only the plunge, leaving the open sea's calm swell intact.
float impact=0.;
if(seaFalls.w>0.){vec2 pool=(P.xz-seaFalls.xy)/max(seaFalls.z,1e-4);impact=1.-smoothstep(.15,.95,length(pool));
if(impact>0.){vec3 churn=seaFlowD(pool*4.+seaTime*vec2(.13,-.09),seaTime*.45);float resolve=smoothstep(1.5,3.,seaFalls.z/(4.*fp));
g+=churn.yz*${glsl(0.09 / FLOW_RMS)}*impact*resolve;v+=.006*impact+${glsl(0.09 ** 2)}*impact*impact*(1.-resolve*resolve);}}
// At a graze the facets facing the eye hide the rest: the slopes the pixel holds tilt toward the eye, mirroring higher sky, more weakly.
float s=sqrt(v);vec2 eh=normalize(-V.xz+1e-6);
vec3 N=normalize(vec3(-g.x+eh.x*${glsl(sea.mask)}*s*(1.-smoothstep(.1,.6,-V.y)),1.,-g.y+eh.y*${glsl(sea.mask)}*s*(1.-smoothstep(.1,.6,-V.y)))),E=-V;
// Where the normal turns within the pixel its slopes spread (multisampling never
// filters shading): the mirror and the moon's lobe widen, so fine ripples
// sparkle rather than tile or crawl.
vec3 dN=fwidth(N);float sg=sqrt(v+min(${glsl(glitter.aa)}*dot(dN,dN),${glsl(glitter.aaMax)}));
// Near the horizon the surface's slopes blur its mirror (grazing, the slopes along the ray stretch it).
float rough=sg+${glsl(sea.graze)}*(1.-smoothstep(.02,.3,-V.y));
vec3 R=reflect(V,N);R.y=${glsl(sea.horizon)}+(1.-${glsl(sea.horizon)})*max(R.y,0.);R=normalize(R);
float ne=max(dot(N,E),0.),F=${glsl(sea.f0)}+${glsl(1 - sea.f0)}*pow(1.-ne,5.);
float b=slateBehindText();
vec3 sky=seaEnv(R,clamp(rough*1.8,0.,1.))*${glsl(sea.sky)}*(1.+babelFlash.y*(1.-b));
// Under the cliffs the water mirrors their face, not the sky: the true reflected ray,
// sampled a few times out to 50 units, meets the rock (inside the fault by more than the
// face's lean) below the plain's height, along the wall and in the falls' slot too.
// Farther out it clears the cliffs and mirrors the sky. The ray follows the swell's
// slope, its edges softened by the fine ripples' spread along it (never a patchwork
// of rock and sky from one ripple to the next).
if(z>-${glsl(sea.margin)}&&z<60.){vec3 Rt=reflect(V,normalize(vec3(-gw.x,1.,-gw.y)));float face=0.,th=1e4,sr=${glsl(spread)}*sa+s;
for(int i=0;i<5;i++){float tt=2.+3.*float(i*i),w=${glsl(sea.mirror)}*sr*tt,f=smoothstep(1.-w,3.+w,seaCoast(P.xz+Rt.xz*tt))*(1.-smoothstep(${glsl(1.25 - sea.level - 1.5)}-w,${glsl(1.25 - sea.level + 1)}+w,Rt.y*tt));
face=max(face,f);if(th>1e3&&f>.5)th=tt;}
// What it meets is lit as it faces, the moon too (its own light, not the water's shadow), wet near the water:
// the face (its rock dark and wet at its foot, facing back between the ray and the fault's
// mean normal, leaning out), then the falls hung in front of it and the stacks out at sea.
float hy=Rt.y*min(th,60.),hwet=1.-smoothstep(0.,${glsl(CLIFF.wet)},hy),hw=face;
vec3 ha=${glslVec(...CLIFF.rock[0].map((v, i) => (v + CLIFF.rock[1][i]) / 2))}*(1.-.45*hwet),hn=normalize(vec3(${glsl(NX)}-Rt.x,-.3,${glsl(NZ)}-Rt.z));
${fallsMirrorGlsl(sea)}
${stacksMirrorGlsl(STACKS, sea, film)}
float ss=seaSun;seaSun=1.;
sky=mix(sky,ha*seaLight(hn,babelFlash.x*(1.-b))+seaGGX(hn,-Rt,mix(.6,.18,hwet),.04)*mix(.2,1.,hwet),hw);seaSun=ss;${film ? `\nif(filmShoreOn*coastStudy>.5){bs*=1.-${glsl(FILM_SHORE.open)}*smoothstep(0.,.4,filmRay.y+V.y);sky=mix(sky,${FILM_STONE},bs*${FILM_MIRROR});filmHides=bs;}` : ""}}
// The water's mirror, through the river's knee (keeping its hue, a little paler than the
// sky it mirrors: the ripples under a pixel mix it from many parts of the sky).
vec3 refl=sky*F;float rY=dot(refl,vec3(.2126,.7152,.0722));refl=mix(vec3(rY),refl,${glsl(sea.colour)});refl*=${glsl(sea.knee)}*(1.-exp(-rY/${glsl(sea.knee)}))/max(rY,1e-5);
// The key's glitter: a GGX lobe at the slopes the pixel holds (Smith-masked), through its own knee.
vec3 glit=seaGGX(N,E,max(sg,${glsl(glitter.alpha)}),${glsl(sea.f0)})*${glsl(glitter.gain)};
// A low sun's road also carries the light of the countless facets under the pixel, so it runs
// unbroken to the horizon between the crests' glints; near the eye the facets show themselves.
float low=1.-smoothstep(${glsl(glitter.sun.height[0])},${glsl(glitter.sun.height[1])},seaKey.y);
if(low>0.)glit=mix(glit,seaGGX(normalize(mix(vec3(0.,1.,0.),N,.35)),E,max(sg,${glsl(glitter.alpha)})+${glsl(glitter.sun.sheen[1])},${glsl(sea.f0)})*${glsl(glitter.gain)},${glsl(glitter.sun.sheen[0])}*low*smoothstep(${glsl(glitter.sun.sheen[2])},${glsl(glitter.sun.sheen[3])},fp))*mix(vec3(1.),${glslVec(...glitter.sun.tint)},low);
// A low sun's road keeps far more of its light than the high key's glints.
float gY=dot(glit,vec3(.2126,.7152,.0722)),gk=mix(${glsl(glitter.knee)},${glsl(glitter.sun.knee)},low);glit*=gk*(1.-exp(-gY/gk))/max(gY,1e-5);
// Aerated water scatters a low sun's light rather than glinting with it.
glit*=1.-.75*impact*low;
// Behind the text the water lies in a broad, even shade.
refl*=1.-${glsl(sea.shade)}*b;glit*=1.-${glsl(sea.shade)}*b;
// The water's own body: what of the moon's and the sky's light it scatters back
// up (body: deep water's albedo), clouded by the surf's sand and bubbles near the
// rock (turbid, fading out over turbidReach units), in drifting plumes.
vec3 c=mix(${glslVec(...sea.body)},${glslVec(...sea.turbid)},(1.-smoothstep(${glsl(sea.turbidReach[0])},${glsl(sea.turbidReach[1])},z))*(.55+.45*seaNoise(P.xz/7.+seaTime*vec2(.05,-.03))))*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*(1.-F)+refl+glit;
// Shadow cuts out the direct reflection. The suspended sand still
// receives light through adjacent sunlit water, especially in shallows.
c+=(1.-seaSun)*(1.-F)*(.45+.55*smoothstep(.1,.6,seaKey.y))*vec3(.044,.052,.068)*(1.-.5*b);
// White water at the cliffs' foot: swells breaking against the rock, broken along it, and a far mean where they fall under pixels.
float sf=0.;
${stacksSurfGlsl(STACKS, sea, film)}
if(z<${glsl(surf.reach)}||sf>0.||(seaFalls.w>0.&&length(P.xz-seaFalls.xy)<.95*seaFalls.z)){
// The swell at the rock, z inland across the fault (the swell meets it nearly head on, so its
// mean heading serves in the bays too): the last crest to strike there, and what it left.
float swash=seaWash(seaSurge(P.xz-${glslVec(NX, NZ)}*max(z,0.)),z),n=seaNoise(P.xz/${glsl(surf.cell)}+seaTime*vec2(.03,-.02));
float burst=smoothstep(${glsl(1 - surf.cover)},${glsl(1 - surf.cover + 0.25)},n)*swash;
// How thick the white water lies: a narrow lace against the rock (the fault's distance
// runs short in its fractures' corners, so never a solid band there); a
// breaking swell surging in thinner near it, so it breaks into strands, never one
// flat sheet; about the stacks (breathing with the swell) and in the churning heart
// of where the falls land; beyond, it thins into lace.
float k=max(.75*(1.-smoothstep(.3,2.6+fp,z)),.7*burst*(1.-smoothstep(${glsl(surf.reach * 0.6)},${glsl(surf.reach)},z))),shore=1.,landing=0.;
if(seaFalls.w>0.){
vec2 pool=(P.xz-seaFalls.xy)/seaFalls.z;
// A persistent turbulent core, with broken expanding fans carried seaward.
// Boils well up where it lands and spread outward (cells in log-polar space:
// they grow as they go), foam gathering along their borders (FALLS.boil).
float pr=length(pool),angle=atan(pool.y,pool.x),cell=seaCells(vec2(log(pr+.08)*${glsl(FALLS.boil[1])}-seaTime*${glsl(FALLS.boil[2])}+.35*seaNoise(pool*3.1-seaTime*.04),angle*${glsl(FALLS.boil[0] / (2 * Math.PI))}+.4*seaNoise(pool*2.+seaTime*.05)),${glsl(FALLS.boil[0])}),bw=.25+.35*seaFoam(pool*4.+seaTime*.1);
float core=1.-smoothstep(.06,.3,pr),wash=.45*(1.-smoothstep(.25,.95,pr))*mix(.35,1.,(1.-smoothstep(0.,bw,cell))*smoothstep(.15,.6,seaFoam(pool*7.-seaTime*.07)))*(.65+.35*seaFoam(pool*3.+seaTime*.08));
// Where the whole curtain lands, along the cliff its width (seaSheet: its heading),
// the water churns white end to end, never dark beside a round pool.
vec2 hd=seaSheet.zw;float la=dot(pool,vec2(-hd.y,hd.x)),lo=dot(pool,hd);
// (In the coast's shots its bounds wander with the churn, so it has no straight side or corner.)
if(coastStudy>.5){vec3 wander=seaNoiseD(pool*3.2-seaTime*vec2(.12,.07));la+=.34*(wander.x-.5);lo+=.1*wander.y;}
core=max(core,(1.-smoothstep(${glsl(0.85 / FALLS.plunge)},${glsl(1.35 / FALLS.plunge)},abs(la)))*(1.-smoothstep(.1,.3,abs(lo+.05)))*(.8+.2*seaFoam(pool*6.+seaTime*vec2(.2,-.1))));
// Aerated water persists at the landing line; the lace may break its outward
// fans, but cannot punch dark holes through the sheet's immediate contact.
if(coastStudy>.5)landing=core;
// The falling current clears the shore's steady blanket. Its broken fans,
// rather than a uniform contact band, carry foam across the exposed water.
shore=1.-.8*(1.-smoothstep(.25,.95,pr));
if(coastStudy>.5)shore=1.-.94*(1.-smoothstep(.3,1.15,pr));
// Without the lace (balanced) the contact band beside the falls takes the churn, or it lies as one flat pale sheet.
if(coastStudy>.5&&pr<1.6)k*=mix(seaLace>0.?.72:.7*seaChurn(pool),1.,smoothstep(1.2,1.6,pr));
k=max(k*shore,max(core,wash));}
k=max(k,sf*(.85+.15*sin(seaTime*1.3+P.x*.2+P.z*.13)));
// Thick, it covers the water; thinning, only its lace's strands stay, drifting.
// The balanced tier, and white water under the pixel, take its mean.
// Against the rock it lies solid; elsewhere the swell's patches thin it a little.
k*=.86+.14*smoothstep(.25,.75,n);
// (No lace, as on the balanced tier: the mix below takes k alone, so its noise is skipped.)
float far=clamp(fp*1.2-.6,0.,1.),lace=0.,fw=.18+fp*.6;
if(seaLace>0.){vec2 fq=mat2(.8,.6,-.6,.8)*(P.xz/1.6+seaTime*vec2(.12,-.08));
fq+=vec2(.4*sin(fq.y*.6+seaTime*.17),.3*sin(fq.x*.4-seaTime*.12));
lace=.65*seaFoam(fq)+.35*seaFoam(fq*2.7+3.1);}
float foam=mix(k,smoothstep(1.-k-fw,1.-k+fw,lace)*smoothstep(0.,.02,k),seaLace*(1.-far));
foam=mix(foam,max(${glsl(surf.far)}*(1.-smoothstep(0.,${glsl(surf.reach)},z))*shore*(.6+.8*swash),.45*sf),far);
if(landing>0.)foam=mix(foam,.8*seaChurn((P.xz-seaFalls.xy)/seaFalls.z),landing);
foam*=1.-${glsl(sea.text)}*b;
vec3 lit=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));
c=mix(c,${glsl(surf.albedo)}*lit,clamp(foam,0.,1.));}
${sprayOver(FALLS, "P", "vSeaY")}
if(uMist.w>0.)c=mix(c,uMist.rgb,uMist.w*${glsl(sea.mist)}*smoothstep(55.,190.,t));
// The air over miles of water, to the horizon's own light.
c=mix(c,seaAir,${glsl(sea.air.amount)}*(1.-exp(-t/${glsl(sea.air.distance)}))*(1.-${glsl(sea.shade)}*b));
${
  lib.MIST_PARS
    ? `// The drifting mist lies on the land: it gathers along the ray only until the ray leaves it (the fault's mean line, past its headlands)
// or sinks below the plain's level (mistFrame.x): under the cliffs lies the sea's own air, not the plain's densest.
float vn=dot(V.xz,${glslVec(NX, NZ)}),tc=vn>1e-4?max(${glsl(COAST.offset + sea.mistPast)}-dot(cameraPosition.xz,${glslVec(NX, NZ)}),0.)/vn:1e4;
float td=V.y<-1e-4?max(cameraPosition.y-mistFrame.x,0.)/-V.y:1e4;
c=mistOver(c,cameraPosition+V*min(min(t,800.),min(tc,td)));`
    : ""
}
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
}

// How fast the water's clocks run in the coast's shots, a share of real time: big water
// falls and heaves slowly, so a little slow motion gives the falls and the swell their
// size (1 takes it away everywhere). The clocks themselves run at it (terrain-build.js
// dripClock()); the fine ripples, small in life, keep their own quick pace, and a
// falling drop streaks no longer than it moves while the shutter is open.
export const COAST_PACE = 0.7;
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
  material.envMap = uniforms.envMap.value = rendering?.homeScene?.environment ?? null;
  return () => {
    const env = rendering?.homeScene?.environment ?? null;
    if (material.envMap !== env) {
      material.envMap = env;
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
    uniforms.seaLace.value = rendering?.tier === "balanced" ? 0 : 1;
    if (uniforms.seaFine) uniforms.seaFine.value = rendering?.tier === "balanced" ? 0 : 1;
  };
}
// The uniforms the sea, the cliffs and the falls each take: the sea's clock,
// the scene's lights and environment (lighting()), the shot's mist, a
// lightning flash and the text boxes (lent by the entry through MIST_UNIFORMS,
// which index.js points at the ground's).
function sharedUniforms(lib, clock, plunge = null, falls = FALLS) {
  const mist = lib.MIST_UNIFORMS ?? {};
  return {
    ...mist,
    // Where the falls' spray rises (x, z, size, on), if they fall.
    seaPlume: {
      value: {
        x: plunge?.[0] ?? 0,
        y: plunge?.[1] ?? 0,
        z: (plunge?.[2] ?? 1) * falls.spray[1],
        w: plunge ? 1 : 0,
      },
    },
    seaTime: clock.uniform,
    seaLace: { value: 1 },
    seaFine: { value: 1 },
    coastStudy: lib.COAST_MOOD ?? { value: 0 },
    // The horizon's air (film-light.js), set with the shot's tone.
    seaAir: lib.HORIZON_AIR_UNIFORM ?? { value: new Vector3() },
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

// The sea for a scene: its mesh, kept on the lens's light and environment
// each draw (and its clock ticking), and dispose(). lib lends the entry's
// shared GLSL and uniforms: SLATE_TEXT_GUARD, MIST_PARS and MIST_UNIFORMS (with
// the text boxes), FLASH_GROUND and RANGE_MIST. clock: a drip clock
// (terrain-build.js dripClock()) on the sea's own time.
export function createSea({ lib, clock, rendering, sea = SEA, plunge = null, sheet = null } = {}) {
  const uniforms = sharedUniforms(lib, clock, plunge),
    film = filmPart("rock");
  if (film) Object.assign(uniforms, FILM_SHORE.uniforms);
  // Where the falls land (x, z, radius), if they do.
  uniforms.seaFalls = {
    value: { x: plunge?.[0] ?? 0, y: plunge?.[1] ?? 0, z: plunge?.[2] ?? 1, w: plunge ? 1 : 0 },
  };
  // Where they leave the brink and their heading (fallsGeometry() sheet), for its mirror.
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
  return {
    mesh,
    material,
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

// The cliffs: a shelf over the plain's last `shelf` units (it hides the
// terrain's step, SHORE.drop), a broken lip, then the face falling
// from the plain to `foot` below the sea, leaning out `lean` over its height
// and broken by ledges and recesses `jag` deep (noise `cell` units along the
// fault and `band` tall). bed: the face's beds' thickness, each standing out or
// back by up to `ledge`, so ledges and overhangs break it; crag: its fine
// broken relief ([along, tall, depth]); beds: the thinner beds its rock shows,
// jointed into blocks. step: its columns' spacing along the fault; rows: the
// face's. lip: the broken edge's teeth (their least and most height over
// the shelf). rock: its albedo's dark and pale (strata) tones; dust: the
// plain's dusty tone the shelf's top takes up to the break, so it meets the
// terrain with no rim; wet: the band above the sea the spray keeps dark.
export const CLIFF = Object.freeze({
  step: 0.8,
  shelfRows: 6,
  rows: 30,
  foot: -16,
  lean: 2.6,
  jag: 2.4,
  cell: 7,
  band: 2.6,
  bed: 2.2,
  ledge: 0.8,
  crag: Object.freeze([2.3, 0.9, 0.55]),
  beds: 1.1,
  lip: Object.freeze([0.04, 0.48]),
  sink: 0.35,
  rock: Object.freeze([Object.freeze([0.1, 0.09, 0.088]), Object.freeze([0.24, 0.215, 0.205])]),
  dust: Object.freeze([0.3, 0.25, 0.25]),
  wet: 3.5,
  buttressColumns: 24,
  buttressRows: 12,
  rubble: 18,
});
// Ribs of the broken plateau left jutting from the face (the owner's call of
// 2026-10-17: sharp ribs below the clifftop, never rounded masses above it):
// along-shore centre, half-width, drop (how far, in thirds, their crest falls
// under the plain toward their broken ends) and their seaward reach. The
// falls keep their open slot.
export const COAST_BUTTRESSES = Object.freeze(
  [
    [-88, 14, 5.6, 3.8],
    [1, 13, 7.5, 4.6],
    [42, 16, 4.8, 4],
  ].map(Object.freeze),
);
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

// Retain the established modest lip through the waterfall's protected collar.
function modestLipProfile(s) {
  const knot = (j) => j * 8 + (hash(j, 5.7) - 0.5) * 2,
    ramp = (j) => 1.2 + 0.8 * hash(j, 8.3),
    block = (j) =>
      hash(j, 18.2) < 0.24
        ? [0.65 + 0.55 * hash(j, 3.7), 0.25 + 0.2 * hash(j, 6.1)]
        : [-0.2 + 0.13 * hash(j, 7.6), 0.65 + 0.15 * hash(j, 9.4)];
  let j = Math.floor(s / 8);
  if (s < knot(j)) j--;
  else if (s >= knot(j + 1)) j++;
  let a = block(j),
    b = a,
    t = 0;
  if (s - knot(j) < ramp(j) / 2) {
    a = block(j - 1);
    b = block(j);
    t = 0.5 + (s - knot(j)) / ramp(j);
  } else if (knot(j + 1) - s < ramp(j + 1) / 2) {
    b = block(j + 1);
    t = 0.5 - (knot(j + 1) - s) / ramp(j + 1);
  }
  return a.map((v, i) => v + (b[i] - v) * t);
}

// Faulted slabs: reach, crown loss, face width and face-depth fraction.
// Quiet 6–10-unit blocks meet over short angular ramps, independent of LOD.
function lipProfile(s) {
  const knot = (j) => j * 8 + (hash(j, 5.7) - 0.5) * 2,
    ramp = (j) => 1.2 + 0.8 * hash(j, 8.3),
    block = (j) =>
      hash(j, 18.2) < 0.28
        ? [
            1.7 + 0.7 * hash(j, 3.7),
            0.26 + 0.18 * hash(j, 6.1),
            0.55 + 0.45 * hash(j, 7.6),
            0.42 + 0.12 * hash(j, 9.4),
          ]
        : [
            0.7 + 0.45 * hash(j, 3.7),
            0.05 + 0.12 * hash(j, 6.1),
            0.12 + 0.22 * hash(j, 7.6),
            0.68 + 0.13 * hash(j, 9.4),
          ];
  let j = Math.floor(s / 8);
  if (s < knot(j)) j--;
  else if (s >= knot(j + 1)) j++;
  let a = block(j),
    b = a,
    t = 0;
  if (s - knot(j) < ramp(j) / 2) {
    a = block(j - 1);
    b = block(j);
    t = 0.5 + (s - knot(j)) / ramp(j);
  } else if (knot(j + 1) - s < ramp(j + 1) / 2) {
    b = block(j + 1);
    t = 0.5 - (knot(j + 1) - s) / ramp(j + 1);
  }
  return a.map((v, i) => v + (b[i] - v) * t);
}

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
// Analytic bedding and joint fields are shared with the rock shader. Unlike
// noise hashes their CPU/GPU phases agree, including through layout lifts.
export function coastBedPhase(s, y, bed = CLIFF.bed) {
  return (
    (y * (1 + 0.13 * Math.sin(s / 47 + 0.4)) +
      1.1 * Math.sin(y * 0.29 + s * 0.017) +
      1.5 * Math.sin(s / 31 + 0.7) +
      0.45 * Math.sin(s / 9.3 + 1.1) +
      s * 0.02 +
      0.15 * Math.sin(y * 0.91 + s * 0.035)) /
    bed
  );
}
export function coastFracture(s, y, v) {
  const joint = Math.floor(s / 13),
    seam = (joint + 0.5 + 0.16 * Math.sin(joint * 1.7 + 4)) * 13 + 0.35 * Math.sin(y * 0.7 + joint),
    width = 0.6 + 0.35 * (0.5 + 0.5 * Math.sin(joint * 2.1 + 2)),
    end = 0.45 + 0.25 * (0.5 + 0.5 * Math.sin(joint * 0.9 + 7));
  return (
    (1 - smooth(0, width, Math.abs(s - seam))) * smooth(0.03, 0.15, v) * (1 - smooth(end, 0.9, v))
  );
}
export const coastRockGlsl = () => `
float coastBedPhase(float s,float y,float bed){return (y*(1.+.13*sin(s/47.+.4))+1.1*sin(y*.29+s*.017)+1.5*sin(s/31.+.7)+.45*sin(s/9.3+1.1)+s*.02+.15*sin(y*.91+s*.035))/bed;}
float coastFracture(float s,float y,float v){float j=floor(s/13.),seam=(j+.5+.16*sin(j*1.7+4.))*13.+.35*sin(y*.7+j),width=.6+.35*(.5+.5*sin(j*2.1+2.)),end=.45+.25*(.5+.5*sin(j*.9+7.));return (1.-smoothstep(0.,width,abs(s-seam)))*smoothstep(.03,.15,v)*(1.-smoothstep(end,.9,v));}
`;

// The cliff's geometry, given the land's height at x/z (the terrain's sampler):
// rows across the fault from the shelf's inner edge to the face's foot, every
// `step` along it, within the terrain's square `half` (with a margin). notch:
// the slot the falls have cut (fallsNotch()): there the face stands
// straighter and set back, and under the river's run to the falls' brink the
// lip sinks `sink` beneath the water.
export function cliffGeometry(height, cliff = CLIFF, half = 190, notch = null) {
  return finishGeometry(cliffGeometrySteps(height, cliff, half, notch));
}
function finishGeometry(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
function* cliffGeometrySteps(height, cliff = CLIFF, half = 190, notch = null) {
  // The fault's along-shore span inside the square.
  const span = [];
  for (let column = 0; column * cliff.step <= half * 3; column++) {
    const s = -half * 1.5 + column * cliff.step;
    const [w] = wobble(s),
      x = TX * s + NX * (COAST.offset + w),
      z = TZ * s + NZ * (COAST.offset + w);
    if (Math.abs(x) <= half && Math.abs(z) <= half) span.push(s);
  }
  const shelfRows = cliff.shelfRows,
    lipRows = 2,
    cols = span.length,
    rows = shelfRows + lipRows + cliff.rows;
  const positions = new Float32Array(cols * rows * 3),
    attrs = new Float32Array(cols * rows * 3),
    uvs = new Float32Array(cols * rows * 2),
    roots = new Float32Array(cols * rows * 4);
  for (let i = 0; i < span.length; i++) {
    const s = span[i];
    const [ox, oz] = faultNormal(s),
      [px, pz] = faultPoint(s),
      slot = notch ? 1 - smooth(notch[1], notch[1] + 3, Math.abs(s - notch[0])) : 0;
    // Across the fault: the shelf from inland to the edge, the lip, then the face.
    const at = (off, y, row, v) => {
      const k = (i * rows + row) * 3;
      positions[k] = px + ox * off;
      positions[k + 1] = y;
      positions[k + 2] = pz + oz * off;
      attrs.set([s, v, off], (i * rows + row) * 3);
      uvs.set([positions[k] / 384 + 0.5, 0.5 - positions[k + 2] / 384], (i * rows + row) * 2);
      roots[(i * rows + row) * 4 + 3] = 1;
    };
    const ground = (off) => height(px + ox * off, pz + oz * off);
    const inner = -SHORE.shelf - 1.2 * fbm(s / 9, 0.3);
    for (let r = 0; r < shelfRows; r++) {
      const off = inner * (1 - r / shelfRows);
      at(off, ground(off) + 0.04 + 0.12 * (r / shelfRows) * fbm(s / 3, r), r, 0);
    }
    // The broken edge: low teeth along it (ridged noise) and a crisp, ragged break.
    const tooth = 1 - Math.abs(2 * fbm(s / 3.4, 7.1) - 1),
      top =
        ground(-1) +
        (cliff.lip[0] + (cliff.lip[1] - cliff.lip[0]) * tooth) * (1 - slot) +
        0.05 * slot,
      bevel = 0.25 + 0.35 * fbm(s / 1.1, 2),
      // Under the river's run to the falls' brink the lip sinks beneath the
      // water; beside it the rock stays, the banks its edges tuck under.
      under = (off) => {
        if (!notch || notch.length < 7) return 0;
        const [, , lx, lz, hx, hz, half] = notch,
          across = Math.abs((px + ox * off - lx) * -hz + (pz + oz * off - lz) * hx) / half;
        return cliff.sink * (1 - smooth(0.75, 0.95, across));
      };
    at(-0.9, top - under(-0.9), shelfRows, 0);
    at(bevel, top - 0.35 - 0.5 * fbm(s / 2.3, 4.2) - under(bevel), shelfRows + 1, 0.02);
    // A bed's step out (or back), varying along the fault.
    const bedOut = (b) =>
      (hash(b, 3.3) - 0.5) *
      2 *
      cliff.ledge *
      (0.4 + 0.6 * fbm(s / 11, b * 0.37)) *
      smooth(0.28, 0.58, noise2(s / 15, b * 0.7));
    for (let r = 0; r < cliff.rows; r++) {
      const v = (r + 1) / cliff.rows,
        y = top - 0.6 + (cliff.foot - top + 0.6) * v ** 0.9,
        jag = cliff.jag * (fbm(s / cliff.cell, y / cliff.band) - 0.5) * 2,
        // The beds dip gently along the fault; each meets the next over its top fifth.
        dip = coastBedPhase(s, y, cliff.bed),
        bed = Math.floor(dip),
        ledge = bedOut(bed) + (bedOut(bed + 1) - bedOut(bed)) * smooth(0.8, 1, dip - bed),
        crag = cliff.crag[2] * (fbm(s / cliff.crag[0], y / cliff.crag[1]) - 0.5) * 2,
        fissure = coastFracture(s, y, v);
      at(
        0.2 +
          cliff.lean * v * (1 - 0.8 * slot) +
          (jag + ledge + crag - fissure * 0.8) * (0.35 + 0.65 * Math.min(1, v * 3)) * (1 - slot) -
          1.2 * slot * Math.min(1, v * 4),
        y,
        shelfRows + lipRows + r,
        v,
      );
    }
    // Construct the established lip first, retaining its exact outer-neighbour
    // geometry about the waterfall before blending in stronger fractures.
    const modestDry = notch ? Math.abs(s - notch[0]) - notch[1] - 3 - 1.2 : Infinity;
    if (modestDry > 0) {
      const [off, fraction] = modestLipProfile(s),
        strength = Math.min(1, modestDry / 2),
        crest = positions[(i * rows + shelfRows) * 3 + 1],
        face = top - 0.6 + (cliff.foot - top + 0.6) * (1 / CLIFF.rows) ** 0.9,
        y = crest + (face - crest) * fraction,
        move = (row, offset, level, v) => {
          at(offset, level, row, v);
          const k = (i * rows + row) * 3,
            x = positions[k],
            z = positions[k + 2],
            [, slope] = wobble(faultAlong(x, z)),
            push = Math.max(0, coastDistance(x, z) - 0.2799) * Math.sqrt(1 + slope * slope);
          positions[k] = x + NX * push;
          positions[k + 2] = z + NZ * push;
          attrs[k + 2] = offset + push * (NX * ox + NZ * oz);
          uvs.set([positions[k] / 384 + 0.5, 0.5 - positions[k + 2] / 384], (i * rows + row) * 2);
        },
        bevelY = positions[(i * rows + shelfRows + 1) * 3 + 1];
      move(shelfRows + 1, bevel + (off - bevel) * strength, bevelY + (y - bevelY) * strength, 0.02);
      for (let r = 0; (r + 1) / cliff.rows < 0.12; r++) {
        const v = (r + 1) / cliff.rows,
          row = shelfRows + lipRows + r,
          k = (i * rows + row) * 3;
        move(row, attrs[k + 2] + (off - bevel) * strength * (1 - v / 0.12), positions[k + 1], v);
      }
    }
    // Leave the inner shelf and the river's entire feather intact.
    // An extra coarsest column keeps the full 1.2-unit collar's incident
    // normals stable too. The same world-space band is used on both tiers.
    const dry = notch ? Math.abs(s - notch[0]) - notch[1] - 3 - 1.2 - 1.2001 : Infinity;
    if (dry > 0) {
      const [reach, cut, width, fraction] = lipProfile(s),
        strength = Math.min(1, dry / 2),
        crown = (i * rows + shelfRows) * 3,
        innerCrown = crown - 3,
        faceCrown = crown + 3,
        crest = positions[crown + 1],
        // A fixed point on the continuous face, not the current LOD's first
        // row, gives both tiers the same slab height and keeps row7 above row8.
        face = top - 0.6 + (cliff.foot - top + 0.6) * (1 / CLIFF.rows) ** 0.9,
        oldD = coastDistance(positions[crown], positions[crown + 2]),
        innerD = coastDistance(positions[innerCrown], positions[innerCrown + 2]),
        slope = (crest - positions[innerCrown + 1]) / (innerD - oldD),
        // A crown already lower than its inner neighbour must lose enough
        // height that extending it cannot lift the old walk-side top plane.
        loss = Math.max(cut, Math.max(0, -slope) * reach),
        scale = Math.min(1, Math.max(0, crest - face - 0.36) / loss),
        out = reach * scale,
        targetCrest = crest - loss * scale,
        targetX = positions[crown] + NX * out,
        targetZ = positions[crown + 2] + NZ * out,
        targetFace = Math.max(
          face + 0.12,
          Math.min(targetCrest - 0.12, targetCrest + (face - targetCrest) * fraction),
        ),
        dx = targetX + NX * width - positions[faceCrown],
        dz = targetZ + NZ * width - positions[faceCrown + 2],
        move = (row, x, level, z, project) => {
          const k = (i * rows + row) * 3,
            [, slope] = wobble(faultAlong(x, z)),
            // Keep even a collapsed ledge outside the walk's body. A tiny
            // margin retains d <= .28 after storing world positions as floats.
            push = project
              ? Math.max(0, coastDistance(x, z) - 0.2799) * Math.sqrt(1 + slope * slope)
              : 0;
          positions[k] = x + NX * push;
          positions[k + 1] = level;
          positions[k + 2] = z + NZ * push;
          attrs[k + 2] = (positions[k] - px) * ox + (positions[k + 2] - pz) * oz;
          uvs.set([positions[k] / 384 + 0.5, 0.5 - positions[k + 2] / 384], (i * rows + row) * 2);
        },
        bevelY = positions[(i * rows + shelfRows + 1) * 3 + 1];
      // N preserves faultAlong and decreases coastDistance exactly. Never
      // project this fading crown: its original D is above the face limit.
      move(
        shelfRows,
        positions[crown] + NX * out * strength,
        crest + (targetCrest - crest) * strength,
        positions[crown + 2] + NZ * out * strength,
        false,
      );
      move(
        shelfRows + 1,
        positions[faceCrown] + dx * strength,
        bevelY + (targetFace - bevelY) * strength,
        positions[faceCrown + 2] + dz * strength,
        true,
      );
      for (let r = 0; (r + 1) / cliff.rows < 0.12; r++) {
        const v = (r + 1) / cliff.rows,
          row = shelfRows + lipRows + r,
          k = (i * rows + row) * 3;
        const blend = strength * (1 - v / 0.12);
        move(row, positions[k] + dx * blend, positions[k + 1], positions[k + 2] + dz * blend, true);
      }
    }
    if (i % 8 === 7) yield;
  }
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  const shelfCount = (cols - 1) * shelfRows * 6;
  let topIndex = 0,
    faceIndex = shelfCount;
  for (let i = 0; i < cols - 1; i++) {
    for (let r = 0; r < rows - 1; r++) {
      const a = i * rows + r,
        b = a + 1,
        c = a + rows,
        d = c + 1;
      const k = r < shelfRows ? topIndex : faceIndex;
      indices.set([a, c, b, b, c, d], k);
      if (r < shelfRows) topIndex += 6;
      else faceIndex += 6;
    }
    if (i % 8 === 7) yield;
  }
  // Added rock stays wholly seaward of the walk's body. Projection along N
  // keeps the fault coordinate unchanged, so this bound is exact at cusps too.
  const extra = [],
    marks = [],
    extraUv = [],
    extraIndices = [],
    parts = [];
  const vertex = (x, y, z, v) => {
    const s = faultAlong(x, z),
      [, slope] = wobble(s),
      push = Math.max(0, coastDistance(x, z) - 0.28) * Math.sqrt(1 + slope * slope),
      px = Math.fround(x + NX * push),
      pz = Math.fround(z + NZ * push),
      index = cols * rows + extra.length / 3;
    extra.push(px, y, pz);
    marks.push(s, v, Math.max(0.1, -coastDistance(px, pz)));
    extraUv.push(px / 384 + 0.5, 0.5 - pz / 384);
    return index;
  };
  const open = (s, reach = 0) => !notch || Math.abs(s - notch[0]) >= notch[1] + 3 + reach;
  for (const [centre, width, rise, out] of COAST_BUTTRESSES) {
    if (
      !cliff.buttressColumns ||
      !cliff.buttressRows ||
      !open(centre, width + out + 2.5) ||
      !span.length ||
      centre - width < span[0] ||
      centre + width > span.at(-1)
    )
      continue;
    const first = cols * rows + extra.length / 3,
      sections = [],
      columns = cliff.buttressColumns,
      levels = cliff.buttressRows;
    for (let column = 0; column <= columns; column++) {
      const t = column / columns,
        s = centre + (t * 2 - 1) * width,
        [px, pz] = faultPoint(s),
        [ox, oz] = faultNormal(s),
        // Steep, ragged ends: the rib breaks off, it never rounds over.
        envelope =
          smooth(0, 0.09, t) * (1 - smooth(0.91, 1, t)) * (0.78 + 0.22 * fbm(s / 1.7, 3.1)),
        ground = height(px, pz),
        split = (1 - smooth(0.5, 1.4, Math.abs(s - centre + 3))) * envelope,
        // The crest stays below the clifftop (`rise` at most), jagged along the rib
        // and dropping toward its broken ends.
        crest =
          ground -
          0.5 -
          rise * 0.32 * (1 - envelope) -
          1.1 * fbm(s / 2.1, 8.3) -
          0.5 * Math.abs(2 * fbm(s / 0.9, 2.7) - 1) -
          split * 1.1,
        section = [],
        at = (off, y, v) => section.push(vertex(px + ox * off, y, pz + oz * off, v));
      // A broken crown under the lip, its seaward edge stepping down: solid rock
      // jutting from the face, not a thin fin, nor a mass over the plain.
      at(0.6, crest - 0.3, 0);
      at(0.9, crest - 0.05, 0);
      at(1.4 + envelope * 0.5, crest - 0.2 * envelope - 0.35 * fbm(s / 1.3, 5.7), 0);
      at(1.5 + envelope * (out + 0.8), crest - 0.55 * envelope - 0.5 * fbm(s / 1.1, 6.2), 0);
      for (let r = 1; r <= levels; r++) {
        const v = r / levels,
          y = crest + (cliff.foot - crest) * v,
          bed = coastBedPhase(s, y, cliff.bed),
          b = Math.floor(bed),
          fullness = (n) => (hash(n, centre) - 0.5) * 0.7 * smooth(0.25, 0.65, noise2(s / 9, n)),
          ledge = fullness(b) + (fullness(b + 1) - fullness(b)) * smooth(0.75, 1, bed - b),
          fissure =
            (1 - smooth(0.5, 1.4, Math.abs(s - centre + 3 + 0.3 * Math.sin(y)))) *
            (1 - smooth(0.4, 0.85, v));
        at(
          1.5 +
            envelope *
              (out +
                0.8 +
                1.4 * Math.sin((v * Math.PI) / 2) +
                ledge -
                fissure * 0.8 +
                0.35 * (fbm(s / 3, y / 2) - 0.5)),
          y,
          v,
        );
      }
      at(0.6, cliff.foot, 1);
      sections.push(section);
      if (column % 8 === 7) yield;
    }
    const n = sections[0].length;
    for (let c = 0; c < columns; c++)
      for (let r = 0; r < n; r++) {
        const next = (r + 1) % n,
          a = sections[c][r],
          b = sections[c][next],
          d = sections[c + 1][r],
          e = sections[c + 1][next];
        extraIndices.push(a, d, b, b, d, e);
      }
    // End caps close the attached fragments, including their submerged backs.
    for (const c of [0, columns])
      for (let r = 1; r < n - 1; r++) {
        const face = [sections[c][0], sections[c][r], sections[c][r + 1]];
        extraIndices.push(...(c === 0 ? face : face.reverse()));
      }
    parts.push({
      kind: "buttress",
      along: centre,
      first,
      count: cols * rows + extra.length / 3 - first,
      columns,
      rows: n,
    });
  }
  // A few detached fragments seat the face in its wash, not a repeated apron.
  for (let k = 0; k < cliff.rubble; k++) {
    const s = -119 + k * 13.1 + 3 * hash(k, 8),
      size = 0.45 + hash(k, 5) * 1.05;
    if (!open(s, size * 2) || !span.length || s < span[0] || s > span.at(-1)) continue;
    const [px, pz] = faultPoint(s),
      [ox, oz] = faultNormal(s),
      out = 4 + 3 * hash(k, 2),
      first = cols * rows + extra.length / 3,
      rings = [],
      sides = 7;
    if (!open(faultAlong(px + ox * out, pz + oz * out), size * 2)) continue;
    for (let r = 0; r < 3; r++) {
      const v = r / 2,
        ring = [];
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2,
          radius =
            size * (r === 1 ? 1 : 0.55) * (0.8 + 0.3 * noise2(k * 3 + Math.cos(a), Math.sin(a))),
          x = px + ox * out + Math.cos(a) * radius * 1.4,
          z = pz + oz * out + Math.sin(a) * radius;
        ring.push(
          vertex(x, SEA.level - size + v * size * 2 + 0.12 * size * Math.sin(a * 2 + k), z, 0.85),
        );
      }
      rings.push(ring);
    }
    for (let r = 0; r < 2; r++)
      for (let j = 0; j < sides; j++) {
        const next = (j + 1) % sides,
          a = rings[r][j],
          b = rings[r][next],
          c = rings[r + 1][j],
          d = rings[r + 1][next];
        extraIndices.push(a, c, b, b, c, d);
      }
    for (const r of [0, 2])
      for (let j = 1; j < sides - 1; j++) {
        const face = [rings[r][0], rings[r][j], rings[r][j + 1]];
        extraIndices.push(...(r === 2 ? face.reverse() : face));
      }
    parts.push({ kind: "rubble", along: s, first, count: sides * 3 });
    if (k % 4 === 3) yield;
  }
  yield;
  const join = (base, added) => {
    const result = new Float32Array(base.length + added.length);
    result.set(base);
    result.set(added, base.length);
    return result;
  };
  const extraRoots = new Float32Array((extra.length / 3) * 4);
  for (let i = 3; i < extraRoots.length; i += 4) extraRoots[i] = 1;
  const allIndices = new Uint32Array(indices.length + extraIndices.length);
  allIndices.set(indices);
  allIndices.set(extraIndices, indices.length);
  const geometry = new BufferGeometry();
  let finished = false;
  try {
    geometry.setAttribute("position", new BufferAttribute(join(positions, extra), 3));
    geometry.setAttribute("aCliff", new BufferAttribute(join(attrs, marks), 3));
    // The shelf shares the ground's complete material and UV phase. Neutral
    // root attributes leave the estate's root treatment away from the fault.
    geometry.setAttribute("uv", new BufferAttribute(join(uvs, extraUv), 2));
    geometry.setAttribute("slateRoot", new BufferAttribute(join(roots, extraRoots), 4));
    geometry.setAttribute(
      "slateShade",
      new BufferAttribute(new Float32Array(cols * rows * 3 + extra.length), 3),
    );
    geometry.setAttribute(
      "slatePool",
      new BufferAttribute(new Float32Array(cols * rows + extra.length / 3), 1),
    );
    geometry.setIndex(new BufferAttribute(allIndices, 1));
    geometry.addGroup(0, shelfCount, 0);
    geometry.addGroup(shelfCount, allIndices.length - shelfCount, 1);
    geometry.userData.coastGeometry = { columns: cols, rows, baseVertices: cols * rows, parts };
    yield;
    geometry.computeVertexNormals();
    finished = true;
    return geometry;
  } finally {
    if (!finished) geometry.dispose();
  }
}

// What the break left standing off the cliffs: sea stacks (remnants of the
// plateau, their caps at about its height) and tilted slabs (blocks that fell
// and rose on one edge), all dark with spray. Each: [along the fault (s), out
// (seaward of it), height (along its axis above the sea), half-thickness,
// stretch (its length over its thickness; past 2 a slab), lean (degrees), turn
// (degrees: the lean's heading off the fault's seaward normal)]. base: how far
// under the sea each stands from; sides, rings: the faceted prism each is; bed:
// its beds' thickness, each a little fuller or leaner than the next;
// surf: how far its white water reaches; wet: its rock's share of the cliffs'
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
  sides: 24,
  rings: 36,
  bed: 1.8,
  surf: 3.5,
  wet: 0.6,
  weed: 3,
  weedTone: Object.freeze([0.55, 0.6, 0.42]),
});
const COAST_GEOMETRY = Object.freeze({
  high: Object.freeze({ cliff: CLIFF, stacks: STACKS, maxTriangles: 45000 }),
  balanced: Object.freeze({
    cliff: Object.freeze({
      ...CLIFF,
      step: 1.2,
      rows: 20,
      buttressColumns: 16,
      buttressRows: 8,
      rubble: 12,
    }),
    stacks: Object.freeze({ ...STACKS, sides: 16, rings: 24 }),
    maxTriangles: 25000,
  }),
});
// Both tiers sample the same fields; density changes never redraw the geology.
export const coastGeometrySettings = (tier = "high") =>
  COAST_GEOMETRY[tier] ?? COAST_GEOMETRY.balanced;

// The film's existing slice scheduler prepares this exact pair while detached.
// Closing the iterator frees completed or partly packed geometry; a successful
// return transfers both buffers to the coastal owner, with no later rebuild.
export function* coastGeometrySteps(height, tier = "high", drop = null, sculpt = null) {
  const settings = coastGeometrySettings(tier),
    notch = fallsNotch(drop);
  let cliff,
    stacks,
    finished = false;
  try {
    cliff = yield* cliffGeometrySteps(height, settings.cliff, 190, notch);
    yield;
    stacks = yield* stackGeometrySteps(settings.stacks, SEA.level, sculpt);
    finished = true;
    return { cliff, stacks };
  } finally {
    if (!finished) {
      cliff?.dispose();
      stacks?.dispose();
    }
  }
}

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
// The same broad, non-elliptical section seats the visible rock and its wash.
// Fine fractures remain geometry only, well inside the surf's feathered edge.
export function stackOutline(k, angle, v) {
  return (
    0.94 +
    0.11 * Math.sin(3 * angle + 1.7 * k + 1.2 * v) +
    0.07 * Math.cos(5 * angle - 0.9 * k + 2.1 * v) +
    0.05 * Math.sin(angle + 0.7 * k + 0.6 * v)
  );
}
export const stackOutlineGlsl = () => `
float stackOutline(float k,float angle,float v){return .94+.11*sin(3.*angle+1.7*k+1.2*v)+.07*cos(5.*angle-.9*k+2.1*v)+.05*sin(angle+.7*k+.6*v);}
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

// The stacks' fractured geometry (shallow joins smooth, deep creases sharp), with the cliff's
// attributes: around each (for its grain), a stack's mark (2: past the face's
// 0 to 1, so it takes STACKS.wet), and across (1: none of the shelf's dust).
export function stackGeometry(stacks = STACKS, level = SEA.level) {
  return finishGeometry(stackGeometrySteps(stacks, level));
}
function* stackGeometrySteps(stacks = STACKS, level = SEA.level, sculpt = null) {
  const positions = [],
    attrs = [],
    normals = [],
    crease = Math.cos(Math.PI / 6),
    edgeA = new Vector3(),
    edgeB = new Vector3(),
    average = new Vector3();
  if (sculpt) yield* sculpt(positions, attrs, normals);
  else
    for (let k = 0; k < stacks.list.length; k++) {
      const stack = stacks.list[k];
      const [, , height, half, stretch] = stack,
        { c, U, Y, W } = stackFrame(stack),
        { base, sides, rings } = stacks,
        slab = stretch > 2;
      const point = (lu, ly, lw) => [
        c[0] + U[0] * lu + Y[0] * ly + W[0] * lw,
        level + U[1] * lu + Y[1] * ly + W[1] * lw,
        c[1] + U[2] * lu + Y[2] * ly + W[2] * lw,
      ];
      // Ring r's points: a ragged section (broad lumps and fine fractures, so the
      // outline never reads as a polygon, even veiled in mist), its middle
      // wandering, ledged now and then, a stack tapering up. Broad ledges follow
      // height, independent of tessellation, and end unevenly around the rock.
      const ring = (r) => {
        const v = r / rings,
          ly = -base + (height + base) * v,
          taper = slab ? 1 : 1 - 0.28 * v * v,
          ledge = smooth(0.42, 0.7, fbm(k * 3.1, v * 3)),
          // Its beds, by height: each a little fuller or leaner, meeting over its top fifth.
          du = (fbm(k * 5.3, v * 3.1) - 0.5) * half * stretch * 0.35,
          dw = (fbm(k * 6.1 + 2, v * 3.1) - 0.5) * half * 0.35;
        const points = [...Array(sides).keys()].map((j) => {
          const a = (j / sides) * 2 * Math.PI,
            ca = Math.cos(a),
            sa = Math.sin(a),
            bedAt = (ly + 9 * k + 0.35 * sa) / stacks.bed,
            bi = Math.floor(bedAt),
            full = (b) =>
              1 +
              0.16 *
                (hash(k * 17 + b, 8.1) - 0.5) *
                smooth(0.2, 0.65, noise2(k * 3 + ca, b * 0.7 + sa)),
            bed = full(bi) + (full(bi + 1) - full(bi)) * smooth(0.8, 1, bedAt - bi),
            cover = smooth(
              0.3,
              0.7,
              noise2(k * 7.2 + Math.cos(a) * 1.3, Math.sin(a) * 1.3 + v * 1.1),
            ),
            rad =
              (stackOutline(k, a, v) +
                0.12 * (fbm(k * 13 + ca * 1.8, v * 4.1 + sa * 1.8) - 0.5) +
                0.06 * (noise2(k * 31 + ca * 3.1, v * 9.3 + sa * 3.1) - 0.5)) *
              taper *
              bed *
              (1 - 0.12 * ledge * cover),
            // The top ring is broken: its points stand at ragged heights.
            crown =
              smooth(0.78, 1, v) *
              ((fbm(k * 7 + ca * 1.3, 5.1 + sa * 1.3) - 0.5) * (slab ? 5 : 3.4) +
                (k === 3 ? 1.8 * Math.cos(2 * (a - 0.4)) - 1.1 : 0));
          return {
            p: point(
              du + Math.cos(a) * half * stretch * rad,
              ly + crown,
              dw + Math.sin(a) * half * rad,
            ),
            arc: k * 50 + a * half * (1 + stretch),
            up: ly + crown,
          };
        });
        // The last column closes on the first point, its grain carried on round
        // (no seam); it shades as that point.
        points.forEach((point) => (point.key = point));
        return [
          ...points,
          {
            p: points[0].p,
            arc: k * 50 + 2 * Math.PI * half * (1 + stretch),
            up: points[0].up,
            key: points[0],
          },
        ];
      };
      const faces = [],
        adjoining = new Map();
      const face = (a, b, d) => {
        edgeA.fromArray(b.p).sub(edgeB.fromArray(a.p));
        edgeB.fromArray(d.p).sub(average.fromArray(a.p));
        const points = [a, b, d],
          normal = edgeA.cross(edgeB).normalize().clone();
        faces.push({ points, normal });
        points.forEach((vertex) => {
          const { p, arc, up } = vertex;
          positions.push(...p);
          // Its height up the stack itself (always past 1), so its beds lean as it does.
          attrs.push(arc, 2, 1 + stacks.base + Math.max(up, -stacks.base));
          const key = vertex.key ?? vertex;
          if (!adjoining.has(key)) adjoining.set(key, []);
          adjoining.get(key).push(normal);
        });
      };
      let below = ring(0);
      for (let r = 1; r <= rings; r++) {
        const above = ring(r);
        for (let j = 0; j < sides; j++) {
          face(below[j], below[j + 1], above[j]);
          face(below[j + 1], above[j + 1], above[j]);
        }
        below = above;
        if (r % 2 === 0) yield;
      }
      // The cap: broken, a little domed.
      // Its peak follows the top ring's wandering middle. Separate vertices
      // keep the cap's broken rim sharp even where a side join is shallow.
      const rim = below.slice(0, sides),
        mid = [0, 1, 2].map((i) => rim.reduce((sum, { p }) => sum + p[i], 0) / sides),
        top = {
          p: [mid[0], mid[1] + (k === 3 ? -2.1 : 0.4 * fbm(k, 9.1)) * Y[1], mid[2]],
          arc: k * 50,
          up: rim.reduce((sum, { up }) => sum + up, 0) / sides,
        },
        cap = rim.map(({ p, arc, up }) => ({ p, arc, up }));
      cap.push({ p: cap[0].p, arc: below[sides].arc, up: cap[0].up, key: cap[0] });
      for (let j = 0; j < sides; j++) face(cap[j], cap[j + 1], top);
      yield;
      for (let i = 0; i < faces.length; i++) {
        const { points, normal } = faces[i];
        for (const vertex of points) {
          average.set(0, 0, 0);
          for (const other of adjoining.get(vertex.key ?? vertex))
            if (normal.dot(other) >= crease) average.add(other);
          average.normalize();
          normals.push(average.x, average.y, average.z);
        }
        if (i % 96 === 95) yield;
      }
    }
  yield;
  const geometry = new BufferGeometry();
  let finished = false;
  try {
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("aCliff", new BufferAttribute(new Float32Array(attrs), 3));
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
    yield;
    finished = true;
    return geometry;
  } finally {
    if (!finished) geometry.dispose();
  }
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
// enters it; in front of the cliffs' face or behind it (face). The stack it meets
// most is shaded: the cliffs' rock at STACKS.wet, its weedy band at the foot, wet up
// to the cliffs' wet band.
// film: the film's stacks are met by each resolved ripple's own ray (filmRay), softened mostly by
// the slopes under a pixel, so the waves break the stone's image up and let sky through between.
// A ray turned down toward the water meets the next wave, never a stack far off: it is held up.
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
float qa=max(dot(a,a),1e-6),qb=dot(a,q),d2=max(dot(q,q)-qb*qb/qa,0.),t=-qb/qa-sqrt(max(1.-d2,0.)/qa);
if(t>0.){float w=${glsl(sea.mirror)}*sr*t,y=Rt.y*t,sc=(1.-smoothstep(1.-w/${glsl(Math.min(A, B))}-.04,1.+w/${glsl(Math.min(A, B))}+.04,sqrt(d2)))*(1.-smoothstep(${glsl(top - 1.2)}-w,${glsl(top + 0.6)}+w,y))*(t<th?1.:1.-face);
if(sc>bs){vec2 m=a*t+q;bs=sc;by=y;bn=vec2(m.x*${glsl(U[0] / A)}+m.y*${glsl(h[0] / B)},m.x*${glsl(U[1] / A)}+m.y*${glsl(h[1] / B)});}}}`;
  });
  return `float bs=0.,by=0.;vec2 bn=vec2(1.,0.);${film ? `\nfilmRay=Rt;float filmSpread=sr,filmOutside=9.;if(filmShoreOn*coastStudy>.5){filmOutside=0.;float chop=mix(${glsl(FILM_SHORE.chop[0])},${glsl(FILM_SHORE.chop[1])},filmHigh());filmRay=reflect(V,normalize(vec3(-g.x*chop,1.,-g.y*chop)));filmRay.y=max(filmRay.y,-.8*V.y);filmSpread=s+.55*sr;}{vec3 Rt=filmRay;float sr=filmSpread;` : ""}
${(film ? hits.map((hit) => hit.replace("if(sc>bs)", "sc*=smoothstep(.9,1.2,dot(q,q)+filmOutside);if(sc>bs)")) : hits).join("\n")}${film ? "}" : ""}
if(bs>0.){ha=mix(ha,${glslVec(...rock)}*mix(${glslVec(...stacks.weedTone)},vec3(1.),smoothstep(${glsl(stacks.weed - 0.5)},${glsl(stacks.weed + 0.5)},by)),bs);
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
// takes it, and their mirrored light, only with the switch on. mirror: the shaded stone's light
// as the water mirrors it, `foot` of it at the wet foot, rising to `crown` of it `rise` feet up.
// chop: how much steeper than its resolved slope a ripple turns the mirrored ray (the short, steep
// chop a pixel cannot hold), under the low sun and the bay's; open: how far the steepest let the sky through the stone's image.
// glint: the share of the sun's glints left where stone is mirrored, under the low sun and the
// bay's; clear: how far out the low sun clears the stone's top again, from none to all of them; dim: the share of the water's own scattered light the stone takes there, likewise. lap: the
// dark, glassy water against the stone (its colour, how far out, how much). foam: its cover and
// warmth; its lace's cells (feet); how far out it lies where it is thin, where it gathers and in
// `pockets` (x, z, radius), where the swell heaps it up: between the hero and its pillar, and at
// both shoulders of the near left stack.
export const FILM_SHORE = Object.freeze({
  box: Object.freeze([72, 84, 120, 90]),
  span: Object.freeze([-1.5, 8.5]),
  tide: 0.5,
  // The sun's height between The broken coast's (0) and the bay's shots (1): these colours are
  // the low sun's. Under the higher one the sea mirrors less stone.
  low: Object.freeze([0.14, 0.18]),
  high: Object.freeze({ mirror: 0.85, foam: Object.freeze([0.84, 0.86, 0.79]) }),
  mirror: Object.freeze([0.126, 0.1, 0.102]),
  foot: 0.15,
  crown: 1.8,
  rise: 14,
  chop: Object.freeze([2.4, 1.6]),
  open: 0.8,
  glint: Object.freeze([0.25, 0.12]),
  clear: Object.freeze([2.5, 7]),
  dim: Object.freeze([0.6, 0.35]),
  lap: Object.freeze({ colour: Object.freeze([0.034, 0.026, 0.026]), reach: 0.38, most: 0.45 }),
  foam: Object.freeze({
    cover: 0.8,
    tint: Object.freeze([1.04, 0.94, 0.8]),
    cells: Object.freeze([1.5, 0.68, 0.3, 0.13]),
    reach: Object.freeze([0.5, 1.7, 3.4]),
    pockets: Object.freeze([
      Object.freeze([99.4, 118.2, 5]),
      Object.freeze([121.4, 100.4, 3.4]),
      Object.freeze([131.6, 95, 3.4]),
    ]),
  }),
  uniforms: Object.freeze({ filmShore: { value: null }, filmShoreOn: { value: 0 } }),
});
// Where the water meets that stone, drawn by the sea and by the stone's own foot alike, so
// neither ends at a hard line. filmHeave(p): the swell's height there. filmLap(c, p, d, al,
// px, wash, b): over the colour c of a point d feet out from the waterline (under 0 up the stone),
// the water darkens where it laps, then torn foam: a lace of thin borders round holes, thick
// against the stone and thinning outward, wide where it gathers and gone in other places,
// carried out as the last swell drains (wash). al: the pixel's footprint along the water, away
// from the lens, where it is longest; px: its width across. The lace is averaged over four places
// along it, so at a low angle it keeps every border the pixel's width can hold and never steps.
export function filmLapGlsl({ lap, foam, low, high } = FILM_SHORE, sea = SEA) {
  const heave = waveTerms(sea.swell)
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
      [0.03, -0.02],
      [-0.05, 0.04],
      [0.07, 0.05],
      [-0.09, 0.08],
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
  return `float filmHides=0.;vec3 filmRay=vec3(0.,1.,0.);
float filmHigh(){return smoothstep(${glsl(low[0])},${glsl(low[1])},seaKey.y);}
float filmHeave(vec2 p){return ${heave};}
vec3 filmLap(vec3 c,vec2 p,float d,vec2 al,float px,float wash,float b){
c=mix(c,${glslVec(...lap.colour)},${glsl(lap.most)}*exp(-d*d*${glsl(1 / lap.reach ** 2)}));
if(d>3.6)return c;
float pocket=0.,fp=length(al),fine=max(px,fp*.25);vec2 pk;
${pockets}
float gather=smoothstep(.3,.75,.6*seaNoise(p/2.3+seaTime*vec2(.012,.008))+.4*seaNoise(p.yx/.9-seaTime*vec2(.02,.014))),
reach=mix(${glsl(foam.reach[0])}+${glsl(foam.reach[1])}*gather*gather,${glsl(foam.reach[2])},pocket)*(.8+.3*wash);
// How thick it lies: 1 against the stone, 0 at its outer edge; a little way up the stone.
float thick=(1.-smoothstep(0.,1.,max(d,0.)/reach))*smoothstep(-.7,-.05,d),lie=mix(-2.1,-.6,thick)+1.5*(gather-.5)+.5*pocket+.4*exp(-d*d*16.)*min(.25/fp,1.),torn=0.;
if(thick>0.)for(int i=0;i<4;i++){vec2 at=p+al*(float(i)*.25-.375),q=at+.4*vec2(seaNoise(at*1.9+seaTime*.03),seaNoise(at.yx*1.9-seaTime*.025));
float lace=0.,lost=0.;
${borders}
float soft=.25+.5*sqrt(lost);torn+=.25*smoothstep(-soft,soft,1.5*lace+lie)*(.55+.45*smoothstep(-.4,1.,lace));}
torn*=smoothstep(0.,.15+fp,reach-d)*smoothstep(0.,.2,thick)*(.6+.4*thick);
return mix(c,${glsl(sea.surf.albedo)}*${glslVec(...foam.tint)}*mix(vec3(1.),${glslVec(...high.foam)},filmHigh())*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b)),${glsl(foam.cover)}*torn*(1.-${glsl(sea.text)}*b));}`;
}
// The stone's light in the sea's mirror at the height the ray meets it, and how much of it the
// sea mirrors under this sun.
const FILM_STONE = `(${glslVec(...FILM_SHORE.mirror)}*mix(${glsl(FILM_SHORE.foot)},${glsl(FILM_SHORE.crown)},smoothstep(0.,${glsl(FILM_SHORE.rise)},by)))`,
  FILM_MIRROR = `mix(1.,${glsl(FILM_SHORE.high.mirror)},filmHigh())`;
// On the sea the page's own white water about the stacks gives way to it. Right at its foot the
// water mirrors the stone too: the page's own outline, which the mirrored ray meets, is not quite
// this stone's, and between the two a strip of bright sky would ring it. Only where the ripple's
// ray runs into the stone (sq points straight out from it): never beside it or on its sunny side.
const FILM_CONTACT = `
if(filmShoreOn*coastStudy>.5){sf=0.;float into=dot(normalize(filmRay.xz+1e-5),-normalize(sq+1e-5)),foot=smoothstep(.2,.6,into)*(1.-smoothstep(.8,2.4,se/max(into,.1)))*(1.-filmHides);
c+=foot*(min(F*${glslVec(...FILM_SHORE.mirror)}*${FILM_MIRROR}-refl,0.)-glit);glit*=1.-foot;
c=filmLap(c,P.xz,max(se,0.),normalize(V.xz+1e-6)*fp,fp*max(-V.y,.01),seaWash(seaSurge(P.xz),0.),b);}`;
// The nearest stone's distance in `se`, its way out in `sq`; and a ripple whose ray meets stone
// does not see the low sun behind it either.
const filmShoreGlsl = ({ box, span, tide, dim, glint, clear } = FILM_SHORE) =>
  `if(filmShoreOn*coastStudy>.5){vec2 fq=(P.xz-vec2(${glsl(box[0])},${glsl(box[1])}))/vec2(${glsl(box[2])},${glsl(box[3])});se=1e4;
if(fq.x>0.&&fq.y>0.&&fq.x<1.&&fq.y<1.){float fy=clamp((P.y-vSeaY)*${glsl(1 / tide)},-1.,1.);vec3 fw=vec3(max(-fy,0.),1.-abs(fy),max(fy,0.));float ft=dot(texture2D(filmShore,fq).rgb,fw);
if(ft<.995){se=${glsl(span[0])}+${glsl(span[1])}*ft;sq=vec2(dot(texture2D(filmShore,fq+vec2(.004,0.)).rgb,fw)-ft,dot(texture2D(filmShore,fq+vec2(0.,.0053)).rgb,fw)-ft);}}
float cut=1.-mix(mix(${glsl(glint[0])},1.,smoothstep(${glsl(clear[0])},${glsl(clear[1])},se)),${glsl(glint[1])},filmHigh());c-=filmHides*(mix(${glsl(dim[0])},${glsl(dim[1])},filmHigh())*(c-refl-glit)+cut*glit);glit*=1.-cut*filmHides;}`;

// The white water about each stack's waterline (its section there: stretched
// along the lean's heading), reaching furthest on the side the swell comes
// from, as GLSL adding to `sf` at the sea's point P.
export function stacksSurfGlsl(stacks = STACKS, sea = SEA, film = false) {
  // The swell breaks on each stack's seaward side, white water hugging its
  // waterline all round, and in its lee only thin strands trail away (a third
  // of the thickness, so only the lace's strands show).
  // Each stack's distance out from its waterline (its outline, `se`, the nearest's):
  // they stand far enough apart that only the nearest's white water reaches a point,
  // and the swell strikes it there (seaSurge() at its rock) once.
  const heading = sea.swell[0][2] * RAD,
    seaward = [-Math.cos(heading), -Math.sin(heading)],
    near = stacks.list.map((stack, k) => {
      const [, , , half, stretch] = stack,
        { h, tilt } = stackFrame(stack),
        profile = stackWaterlineProfile(stacks, k);
      return `{vec2 q=P.xz-${glslVec(...profile.center)},p=vec2(dot(q,${glslVec(-h[1], h[0])})/${glsl(half * stretch * profile.taper)},dot(q,${glslVec(...h)})/${glsl(half * tilt * profile.taper)});float e=(length(p)-stackOutline(${glsl(k)},atan(p.y,p.x),${glsl(profile.v)}))*${glsl(half)};if(e<se){se=e;sq=q;}}`;
    });
  return `float se=1e4;vec2 sq=vec2(1.,0.);
${near.join("\n")}${film ? `\n${filmShoreGlsl()}` : ""}
if(se<${glsl(stacks.surf * 1.75)}){vec2 sd=normalize(sq+1e-4),sg=seaSurge(P.xz-sd*max(se,0.));float e=se,facing=.5+.5*dot(sd,${glslVec(...seaward)}),breaks=seaWash(sg,0.),torn=.6*seaNoise(P.xz*1.3+seaTime*vec2(.05,-.04))+.4*seaNoise(P.zx*3.1-seaTime*vec2(.07,.05)),ragged=e+.34*(torn-.5),body=(1.-smoothstep(.02,.25+1.1*facing,ragged))*mix(.15,1.,facing)*(.3+.7*breaks),splash=max(.55*(1.-smoothstep(0.,${glsl(stacks.surf)}*(.35+.9*facing),e)),seaWash(sg,max(e,0.)*${glsl(sea.surf.reach / stacks.surf)}/(.35+.9*facing)))*facing,tail=(1.-smoothstep(.25,${glsl(stacks.surf)}*(.4+1.1*(1.-facing)),e))*smoothstep(.2,.85,breaks)*.32*(1.-facing);
sf=max(body,max(splash,tail))*mix(.28,1.32,smoothstep(.3,.62,torn));${film ? FILM_CONTACT : ""}}`;
}

// The falls' spray, then the low mist and the drifting mist, at a point vW of the
// cliffs, their stacks or the falls, as the sea takes them: out past the fault
// only SEA.mist of a shot's low mist, and the drifting mist gathered only while
// the ray is over the land and above the plain's level. Needs seaCoast()
// (coastGlsl()) and the mist's uniforms.
const landMist = (lib, sea = SEA) =>
  `${sprayOver(FALLS, "vW", "vSeaY")}
{vec3 mv=vW-cameraPosition;float ml=length(mv);vec3 md=mv/max(ml,1e-4);
if(uMist.w>0.)c=mix(c,uMist.rgb,uMist.w*mix(1.,${glsl(sea.mist)},smoothstep(4.,16.,-seaCoast(vW.xz)))*smoothstep(55.,190.,ml));
${
  lib.MIST_PARS
    ? `float vn=dot(md.xz,${glslVec(NX, NZ)}),tc=vn>1e-4?max(${glsl(COAST.offset + sea.mistPast)}-dot(cameraPosition.xz,${glslVec(NX, NZ)}),0.)/vn:1e4;
float td=md.y<-1e-4?max(cameraPosition.y-mistFrame.x,0.)/-md.y:1e4;
c=mistOver(c,cameraPosition+md*min(ml,min(tc,td)));`
    : ""
}}`;

// The cliffs' stone (the owner's pick of 2026-10-27, bedrock at the coast): the shelf keeps
// only `dust` of the plain's dust at its break, so the rock's own beds run to the rim, and the
// stone is darker, `tone` of its albedo, its tops darker still (`top`). beds: how far the broad
// and the thin beds' own tones part. sky, bounce: what a face under the high key takes besides:
// that much more of the sky's light [cliffs, stacks], and this share of the key's own light off
// the lit shelf and the water.
export const CLIFF_STONE = Object.freeze({
  dust: 0.15,
  tone: 0.7,
  top: 0.8,
  beds: Object.freeze([0.42, 0.34]),
  sky: Object.freeze([0.3, 0.6]),
  bounce: 0.14,
});

function cliffFragment(cliff, lib) {
  const [dark, pale] = cliff.rock;
  return `#define SEA_PI 3.1415927
uniform float seaTime;
uniform vec4 uMist, babelFlash, cliffRiver;
uniform vec2 cliffFlow;
uniform sampler2D coastDetail;
uniform float coastDetailOn;
uniform sampler2D coastAlbedo;
uniform float coastAlbedoOn;
uniform sampler2D stackLight;
uniform float stackLightOn;
uniform mat4 projectionMatrix;
varying vec3 vW, vN, vRock;
varying vec4 vSlateClip;
varying vec3 vC;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.MIST_PARS}
${ENV_PARS}
${NOISE_GLSL}
${sprayGlsl(FALLS)}
${coastGlsl()}
${coastRockGlsl()}
void main(){
vec3 n=normalize(vN);
// The moon's shadow: the cliffs' ledges, ribs and walls, and the stacks, cast it.
seaSun=seaShadow(vW,n);
// The rock: beds of uneven thickness dipping along the fault, each jointed into
// blocks (their own tone and facet, dark cracks between them, a lip catching the
// light over a shadowed underside), fractures and grain over all and across the
// top. Detail finer than the pixel fades to its mean.
float top=smoothstep(.55,.85,n.y),side=1.-top;
// The stacks (vC.y 2) are toppled blocks: their beds run by their own height, leaning as they do.
float stack=step(1.5,vC.y),up=mix(vRock.y,vC.z,stack);
// Along the face; round a rib's flanks, which run out to sea, the way out carries it on, so
// the grain never smears where the along-shore line stands still.
float run=vC.x-(1.-stack)*side*max(vC.z,0.)*clamp(1.6*dot(vN.xz,${glslVec(TX, TZ)}),-1.,1.);
vec2 q=mix(vec2(run/3.,up/1.3),vRock.xz/2.2,top);
float px=max(fwidth(run),fwidth(up)),f1=1.-smoothstep(.35,1.1,px/1.3),f2=1.-smoothstep(.35,1.1,px*3.1/1.3),f3=1.-smoothstep(.35,1.1,px*9.7/1.3);
// Each noise only where the pixel can still show it: past that it is its mean either way.
vec3 n1=vec3(0.),n2=n1,n3=n1;if(f1>0.)n1=seaNoiseD(q);if(f2>0.)n2=seaNoiseD(q*3.1+7.);if(f3>0.)n3=seaNoiseD(q*9.7+3.);
n1=vec3(mix(.5,n1.x,f1),n1.yz*f1);n2=vec3(mix(.5,n2.x,f2),n2.yz*f2);n3=vec3(mix(.5,n3.x,f3),n3.yz*f3);
float yb=coastBedPhase(vC.x,up,${glsl(cliff.bed)});
// Weathering eats into each bed at different rates. Break up the seams
// with the same band-limited noise as the worn faces, without moving the lip.
yb+=(1.-stack)*side*(.23*(n1.x-.5)+.09*(n2.x-.5)+.036*(n3.x-.5));
float bi=floor(yb),bf=fract(yb);
float detail=(1.-smoothstep(.06,.3,px))*side,exposed=smoothstep(.25,.75,seaNoise(vec2(vC.x/11.,up/3.7)));
// The beds' own tones hold out to the farthest stacks, where the joints have gone.
float strata=(1.-smoothstep(.3,.8,px))*side*(.45+.55*max(exposed,stack));
// The joints only on a face near enough to show them: the tops and the far rock skip the work.
float hb=.5,hc=.5,crack=0.;
if(detail>0.){
// Long fractures run across several beds, with short splinters between them.
// They interrupt strata instead of making a staggered masonry grid.
float fracture=run/7.3+.24*seaNoise(vec2(up*.23,2.7))+.12*seaNoise(vec2(run*.29,up*.4));
// On the stacks, a joint or so across a face, each bed takes its own, shifted and mostly tight: never one crack from cap to foot.
float ub=fracture+(seaHash(vec2(floor(up/5.7),4.4))-.5)*.16+stack*(seaHash(vec2(bi,6.1))-.5)*.8;
float ji=floor(ub),jf=fract(ub);hb=seaHash(vec2(bi*1.31,ji));hc=seaHash(vec2(ji,bi*.73+5.));
// Joints: some open, some tight; the bedding planes open only here and there.
float joint=min(jf,1.-jf)*7.3*(.6+.8*seaNoise(vec2(up*1.7,ji))),plane=min(bf,1.-bf)*${glsl(cliff.bed)}*(.6+.8*seaNoise(vec2(vC.x*.9,bi)));
float fu=ub*3.1+hb,fine=(1.-smoothstep(.01,.04+px,min(fract(fu),1.-fract(fu))*7.3/3.1))*smoothstep(.5,.8,seaHash(vec2(floor(fu),bi*2.)))*.5*(1.-smoothstep(.02,.06,px));
crack=max(fine,max((1.-smoothstep(.02,.11+2.*px,joint))*smoothstep(.15+.4*stack,.55+.4*stack,seaHash(vec2(ji,mix(floor(bi/3.),bi,stack)+1.5))),(1.-smoothstep(.015,.07+2.*px,plane))*exposed*smoothstep(.3,.75,seaNoise(vec2(vC.x/5.,bi))))*(1.-smoothstep(.03,.16,px)))*detail;
}
if(side>0.){
  float eroded=vC.x+(.42*(n1.x-.5)+.24*(n2.x-.5))*(1.-stack);
  crack=max(crack,coastFracture(eroded,up,vC.y)*side*(.22+.67*n2.x));
  crack*=mix(.4,1.,smoothstep(.15,.76,.62*n1.x+.38*n3.x));
}
vec3 alb=mix(${glslVec(...dark)},${glslVec(...pale)},.5+.16*(hb-.5)*detail+.16*(n2.x-.5))*(.94+.12*n3.x);
// The scan is already linear from sRGB storage. Normalize its measured mean
// to the same stone reflectance as the shelf, preserving local colour and
// mineral variation without multiplying the night stone into black.
if(coastAlbedoOn>.5){vec3 scan=mix(texture2D(coastAlbedo,vec2(run,up)/${glsl(COAST_ALBEDO.tile)}).rgb,texture2D(coastAlbedo,vRock.xz/${glsl(COAST_ALBEDO.tile)}).rgb,top);
vec3 relative=clamp(scan/${glslVec(...COAST_ALBEDO.mean)},vec3(.5),vec3(1.8));alb=mix(alb,${glslVec(...dark.map((value, i) => (value + pale[i]) * 0.5))}*mix(vec3(1.),relative,.6),.9);}
// Thinner beds of uneven thickness within the broad ones, each its own tone, so the face never reads as regular stripes.
if(strata>0.){float yt=(up+.45*seaNoise(vec2(vC.x/6.,4.1))+.6*seaNoise(vec2(vC.x/23.,1.7))+.25*seaNoise(vec2(up*.37,9.3)))/${glsl(cliff.beds)};
float ft=fract(yt),thin=mix(seaHash(vec2(floor(yt),4.7)),seaHash(vec2(floor(yt)+1.,4.7)),smoothstep(.82,1.,ft));
alb*=1.+(${glsl(CLIFF_STONE.beds[0])}*(mix(seaHash(vec2(bi,3.3)),seaHash(vec2(bi+1.,3.3)),smoothstep(.88,1.,bf))-.5)+${glsl(CLIFF_STONE.beds[1])}*(thin-.5))*strata;}
// Broad weathering over the face, then the cracks and each bed's shaded underside.
alb*=(1.+(.12+.24*side)*(seaNoise(vec2(vC.x/8.,up/5.))-.5))*(1.-.5*crack)*mix(1.,.86+.14*smoothstep(0.,.35,bf),strata);
// Stains washed down the face under its ledges.
alb*=1.-mix(.16,.07,stack)*side*smoothstep(.55,.85,seaNoise(vec2(run*1.4,up*mix(.13,.4,stack))));
// The shelf takes the plain's dust up to the break, so it meets the terrain without a seam; the stacks stand dark with spray.
alb=mix(alb,${glslVec(...cliff.dust)}*(.85+.3*n3.x),top*smoothstep(.2,1.,-vC.z)*${glsl(CLIFF_STONE.dust)});
// ...darker, wetter-looking stone, its tops darkest (CLIFF_STONE).
alb*=${glsl(CLIFF_STONE.tone)}*mix(1.,${glsl(CLIFF_STONE.top)},top);
// The stacks stand in the swell: a weedy band the tides keep up to STACKS.weed
// over the sea, their own rock above it, darker than the cliffs' (wet).
float hs=vW.y-vSeaY+.7*seaNoise(vec2(vC.x*.6,vRock.y*.2+3.3));
alb*=mix(1.,${glsl(STACKS.wet)},stack)*mix(vec3(1.),mix(${glslVec(...STACKS.weedTone)},vec3(1.),smoothstep(${glsl(STACKS.weed - 0.5)},${glsl(STACKS.weed + 0.5)},hs)),stack);
vec3 t=normalize(mix(cross(n,vec3(0.,1.,0.)),cross(n,vec3(0.,0.,1.)),top)+1e-4),bt=cross(t,n);
// Each block's own facet, and the bed's lip tipped up to the light, its underside down.
n=normalize(n+(t*(hb-.5)*.24+bt*(hc-.5)*.2+vec3(0.,smoothstep(.72,1.,bf)*.16-(1.-smoothstep(0.,.3,bf))*.12,0.)*exposed)*detail+(t*(n1.y*.5+n2.y*.35+n3.y*.15)+bt*(n1.z*.5+n2.z*.35+n3.z*.15))*mix(.42,.24,stack));
// A single small, mipmapped scan adds pitting and worn stone, in the rock's
// existing basis. The data map never changes the established stone colours.
float rockRough=.8;
if(coastDetailOn>.5){
// On the face and on the tops each its own projection, blended by the slope, so it never stretches.
vec3 scan=mix(texture2D(coastDetail,vec2(run,up)/${glsl(COAST_DETAIL.tile)}).rgb,texture2D(coastDetail,vRock.xz/${glsl(COAST_DETAIL.tile)}).rgb,top);vec2 xy=scan.rg*2.-1.;
float relief=(1.-smoothstep(.06,.24,px))*mix(.66,.48,stack);
n=normalize(n*sqrt(max(.15,1.-dot(xy,xy)*relief*relief))+(t*xy.x+bt*xy.y)*relief);
rockRough=scan.b;}
// The fault studies reveal the dry upper mineral planes with the existing
// moon/sky lights. The spray-darkened foot and ground's dust seam stay put.
if(coastStudy>.5){float mineral=clamp(.5+.55*(n1.x-.5)+.3*(hc-.5)+.2*(n2.x-.5),0.,1.);
alb*=mix(vec3(1.),mix(vec3(.84,.88,.94),vec3(1.14,1.07,.96),mineral),side);
alb*=mix(1.,1.+.25*smoothstep(${glsl(STACKS.weed + 1)},${glsl(STACKS.weed + 6)},hs),stack);
rockRough=clamp(rockRough*(.86+.28*mineral),.45,.95);}
// Spray darkens and wets the foot.
float wet=1.-smoothstep(vSeaY,vSeaY+${glsl(cliff.wet)},vW.y);
alb*=1.-.45*wet;
float b=slateBehindText();
vec3 light=seaLight(n,babelFlash.x*(1.-b));
// Under the high key a face is lit by what stands before it too: more of the sky's own light,
// and the key's off the lit shelf and the water (a low sun only skims them: the rock stands dark).
if(side>0.)light+=side*(mix(${glsl(CLIFF_STONE.sky[0])},${glsl(CLIFF_STONE.sky[1])},stack)*smoothstep(.1,.5,seaKey.y)*(light-seaKeyColor*max(dot(n,seaKey),0.)*seaSun/SEA_PI)+${glsl(CLIFF_STONE.bounce)}*seaKeyColor*max(seaKey.y,0.)/SEA_PI);
// The joints in the cliff face catch skylight on their upper edge and
// deepen with the spray. Reuse the existing fracture and erosion samples.
// Scoured recesses retain moisture in broken vertical runs below the ledges.
float scour=smoothstep(.22,.74,.48*n1.x+.32*n2.x+.2*n3.x);
alb*=1.-side*(1.-stack)*detail*(.21*crack+.39*(1.-scour));
vec3 c=alb*light;
// A wet foot's dull sheen of the sky.
vec3 E=normalize(cameraPosition-vW),R=reflect(-E,n);R.y=max(R.y,.1);
c+=wet*seaEnv(normalize(R),.25+.4*rockRough)*(.09+.04*(1.-rockRough))*pow(1.-max(dot(n,E),0.),3.);
// The moon's sheen: broad on the dry rock, tighter and brighter where it is wet.
c+=seaGGX(n,E,mix(.6,.18,wet),.04)*mix(.2,1.,wet)*(1.-.8*b);
// Skylight reaches exposed ledges while the recessed seams lose diffuse bounce.
// A thin rim of low sunlight grazes the crests and broken edges.
if(vC.y>2.5){
  float exposure=clamp(vC.y-(vC.y>4.5?5.:3.),0.,1.);
  float ridge=smoothstep(.35,.86,exposure);
  float rim=pow(1.-clamp(dot(E,n),0.,1.),3.)*max(dot(n,seaKey),0.);
  c*=mix(.16,1.25,exposure)*(.87+.3*n.y);
  c+=seaKeyColor*(.03+mix(1.5,.64,smoothstep(.12,.25,seaKey.y))*rim)*ridge*max(dot(n,seaKey),0.)*seaSun*(1.-b);
}
// The river's last run over the shelf to the lip (riverFalls(): lip xz, half-width; flow), dark fast
// water whitening at the lip, across the whole shelf (inland of it the terrain paints the river).
if(cliffRiver.w>0.&&vC.y<.03){
vec2 rd=vW.xz-cliffRiver.xy;float ra=-dot(rd,cliffFlow),rx=abs(rd.x*cliffFlow.y-rd.y*cliffFlow.x);
// It stays inside the water's own edges (the cap's and the falls'): past them it painted the banks' slopes
// as dark mirror water with white streaks.
float river=1.-smoothstep(cliffRiver.w-1.4,cliffRiver.w-.6,rx+.35*(seaNoise(vec2(ra*.9,3.1))-.5));
if(river>0.){
float rush=seaNoise(vec2(rx*1.7,ra*.6+seaTime*2.6))*.6+seaNoise(vec2(rx*4.3,ra*1.5+seaTime*4.))*.4;
vec3 rn=normalize(vec3(cliffFlow.x*(rush-.5)*.3,1.,cliffFlow.y*(rush-.5)*.3)),RR=reflect(-E,rn);RR.y=max(RR.y,.08);
// At the river's own mirror gain (twice the open sea's), through its knee.
vec3 water=seaEnv(normalize(RR),.25)*(.02+.98*pow(1.-max(dot(rn,E),0.),5.))*${glsl(2 * SEA.sky)};float wY=dot(water,vec3(.2126,.7152,.0722));water=vec3(.004,.007,.009)+water*${glsl(SEA.knee)}*(1.-exp(-wY/${glsl(SEA.knee)}))/max(wY,1e-5);
float white=(1.-smoothstep(0.,2.2,ra))*(.45+.55*rush)+smoothstep(.62,.92,rush)*.2;
water=mix(water,${glsl(FALLS.albedo)}*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b)),clamp(white,0.,1.)*(1.-${glsl(SEA.text)}*b));
c=mix(c*(1.-.45*smoothstep(-.3,.3,river)),water,smoothstep(.35,.65,river));}}
${landMist(lib)}
// The air between: each farther rock stands a step lighter (the near rock, most of a frame, skips it).
float far=length(vW-cameraPosition)-${glsl(SEA.air.rock[1])};
if(far>0.){vec3 air=seaEnv(normalize(vec3(-E.x,.12,-E.z)),.6);
c=mix(c,mix(air,vec3(dot(air,vec3(.2126,.7152,.0722))),.4),${glsl(SEA.air.rock[0])}*(1.-exp(-far/${glsl(SEA.air.rock[2])}))*(1.-${glsl(SEA.shade)}*b));}
// A fixed model-space projector transfers only irradiance from the fine
// sculpt. Geometry, moving water and silhouettes still come from this view.
// Let the other bearings, low tide and a flash keep the dynamic lighting.
if(vC.y>4.5 && stackLightOn>.5 && seaKey.y<.14){
  // The bake camera saw the desktop estate translated down 7.5 feet.
  // Project the original mesh in that frame even when a portrait layout
  // lifts the entire estate. Using vW here paints a dark band on the crown.
  vec4 P=vec4(vRock.x,vRock.y-7.5,vRock.z,1.);
  vec2 uv=vec2(dot(P,vec4(-2.38209382,-0.05487018,1.67851798,82.99488254)),
    dot(P,vec4(0.45872711,2.77535410,0.82416996,-75.43947698))) /
    dot(P,vec4(0.47880382,-0.17530800,0.86024067,-76.43707289));
  float datum=texture2D(stackLight,clamp(uv,.002,.998)).r;
  float key=.16+3.*datum*datum*datum;
  vec3 baked=vec3(key,key*.625,key*.55)*mix(vec3(1.),vec3(1.,.82,.5),smoothstep(.43,1.1,key));
  float blend=.91*smoothstep(.06,.26,datum)*smoothstep(-.1,.7,vW.y-vSeaY)*(1.-clamp(babelFlash.x,0.,1.));
  c=mix(c,baked,blend);
}
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
}

// The cliffs for a scene, beside the sea: their mesh (in the estate's frame,
// under the ground's parent), lit as the sea is lit, and dispose(). height:
// the land's height at x/z in that frame; drop: where the river falls
// (riverFalls()), whose slot the cliffs leave and whose last run their shelf
// paints; plunge: where it lands (its spray veils them).
export function createCliff({
  lib,
  clock,
  rendering,
  height,
  groundMaterial = null,
  cliff: suppliedCliff = null,
  prepared = null,
  drop = null,
  plunge = null,
} = {}) {
  const settings = coastGeometrySettings(
      prepared?.tier ?? rendering?.assetTier ?? rendering?.tier ?? "high",
    ),
    cliff = suppliedCliff ?? settings.cliff,
    uniforms = sharedUniforms(lib, clock, plunge),
    notch = fallsNotch(drop);
  uniforms.stackLight = { value: null };
  uniforms.stackLightOn = { value: 0 };
  uniforms.coastDetail = { value: null };
  uniforms.coastDetailOn = { value: 0 };
  uniforms.coastAlbedo = { value: null };
  uniforms.coastAlbedoOn = { value: 0 };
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
    vertexShader: `attribute vec3 aCliff;
varying vec3 vW, vN, vRock;
varying vec4 vSlateClip;
varying vec3 vC;
varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);
vW=w.xyz;vRock=position;vN=normalize(mat3(modelMatrix)*normal);vC=aCliff;if(aCliff.y>1.5)vC.x*=.5;vSeaY=modelMatrix[3].y+${glsl(SEA.level)};
gl_Position=projectionMatrix*viewMatrix*w;
vSlateClip=gl_Position;
}`,
    fragmentShader: cliffFragment(cliff, lib),
    extensions: { derivatives: true },
  });
  const update = lighting(rendering, material, uniforms);
  const geometry = prepared?.cliff ?? cliffGeometry(height, cliff, 190, notch);
  if (groundMaterial && !geometry.getAttribute("slateRiverSurface"))
    geometry.setAttribute(
      "slateRiverSurface",
      new BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2),
    );
  if (!groundMaterial) geometry.clearGroups();
  // The shelf is drawn in the cliff's own stone (CLIFF_STONE), not the borrowed ground, which
  // lit flat under the moon read as snow along the rim; it paints the river's last run itself.
  const mesh = new Mesh(geometry, material),
    stacks = new Mesh(prepared?.stacks ?? stackGeometry(settings.stacks), material);
  mesh.name = "estate-cliff";
  stacks.name = "estate-stacks";
  // The rock casts the moon's shadow (its own shader reads it back, seaShadow());
  // the shelf, the ground's material, receives it as the plain does.
  stacks.castShadow = mesh.castShadow = mesh.receiveShadow = true;
  stacks.receiveShadow = false;
  mesh.add(stacks);
  mesh.onBeforeRender = stacks.onBeforeRender = update;
  const stackLight = createStackLight({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
    apply(texture) {
      uniforms.stackLight.value = texture;
      uniforms.stackLightOn.value = 1;
    },
    reset() {
      uniforms.stackLightOn.value = 0;
      uniforms.stackLight.value = null;
    },
  });
  const detail = createCoastDetail({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
    apply(texture) {
      uniforms.coastDetail.value = texture;
      uniforms.coastDetailOn.value = 1;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground) {
        ground.coastDetail.value = texture;
        ground.coastDetailOn.value = 1;
      }
    },
    reset() {
      const texture = uniforms.coastDetail.value;
      uniforms.coastDetailOn.value = 0;
      uniforms.coastDetail.value = null;
      const ground = groundMaterial?.userData.coastRockUniforms;
      if (ground && ground.coastDetail.value === texture) {
        ground.coastDetailOn.value = 0;
        ground.coastDetail.value = null;
      }
    },
  });
  const albedo = createCoastAlbedo({
    tier: rendering?.assetTier ?? rendering?.tier ?? "high",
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
  // The film's own stacks, behind the page's switch: their module, meshes and maps are
  // fetched only with it on and once the opening is over, whatever shot is on (the shore may
  // not be drawn for another twenty seconds), and stand in the coast's shots (film-rock.js).
  let film = null,
    filmActive = false,
    disposed = false;
  const fetchFilm = () =>
    void import("./film-rock.js")
      .then(({ createFilmRock }) => {
        if (disposed) return;
        film = createFilmRock({
          tier: rendering?.assetTier ?? rendering?.tier ?? "high",
          uniforms,
          glsl: {
            level: SEA.level,
            pars: `${lib.SLATE_TEXT_GUARD}\n${lib.MIST_PARS}\n${ENV_PARS}\n${NOISE_GLSL}\n${sprayGlsl(FALLS)}\n${coastGlsl()}\n${surgeGlsl()}\n${filmLapGlsl()}`,
            weather: landMist(lib),
          },
          layer: SEA_SHARED.layer,
          mood: uniforms.coastStudy,
          parent: mesh,
          stand: stacks,
          rendering,
          loadImage: loadCoastImage,
          light: (own) => lighting(rendering, own, uniforms),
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
      .catch(() => {});
  const callOff = filmPart("rock")
    ? afterOpening(fetchFilm, () => openingOver(rendering?.renderer?.domElement?.parentNode))
    : null;
  // The detached terrain owns these buffers until the complete shore owner
  // exists. Clearing its record transfers disposal to this owner exactly once.
  if (prepared) prepared.cliff = prepared.stacks = null;
  return {
    mesh,
    material,
    setActive(active) {
      filmActive = Boolean(active);
      film?.setActive(filmActive);
      detail.setActive(active);
      stackLight.setActive(active);
      albedo.setActive(active);
    },
    get film() {
      return film?.status ?? null;
    },
    take(state) {
      film?.take(state);
      detail.take(state);
      stackLight.take(state);
      albedo.take(state);
    },
    dispose() {
      disposed = true;
      callOff?.();
      film?.dispose();
      stackLight.dispose();
      albedo.dispose();
      detail.dispose();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      stacks.geometry.dispose();
      material.dispose();
    },
  };
}

// The slate's edit list (terrain-build.js shadeSlateGround(), on its
// compacted-tolerant anchor): the fault's distance.
export function slateShoreEdits() {
  return [["fragmentShader", "|#define STANDARD", `${coastGlsl()}\n`]];
}

// The fault's own shots (the owner's picks of 2026-10-17, A, B and D of the
// ocean sheet): they join the tree's list, and with it the tour (camera-tour.js
// TOUR_ORDER), when the sea lands, and leave with it (terrain-build.js). Each
// looks at its aim (x, y, z in the estate's frame: the plain stands at 1.25,
// the sea at SEA.level) from `reach` units out on bearing `azimuth` (degrees,
// from the aim, as a directed shot's), `rise` high: its framing is its own,
// not a subject's fit (coastShot()). The film's shadow centres on `shadow`
// (x, z), at the cliffs' edge: its square (48 either side, along the moon)
// holds the land at the camera's feet and the cliffs and stacks in view, so
// the rock's shadows fall there (seaShadow()). The rest is a directed shot's
// (directed-shots.js): a slow move each, the tree shots' moonlit mood and a
// light mist.
const COAST_LOOK = Object.freeze({
  region: Object.freeze([0.5, 1]),
  arc: 0,
  hold: 7,
  // Landscape phones hold it still, as every shot: no room about the name for a move.
  landscape: Object.freeze({ move: null }),
  // Lit as the owner's Artistic set (2026-10-27, v3), toward Graphics.
  // The coast's flat clifftops take the high moon full on: a little less key and exposure
  // than the tree's shots, so the stone stays dark and wet, never pale as snow.
  light: Object.freeze({ key: 2, fill: 0.3, lantern: 1.2, coastStudy: 1 }),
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
    after: "Portrait",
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
        at: Object.freeze([0.52, 0.025, 0.85]),
        reach: 190,
        bar: 0.175,
        under: Object.freeze([0.52, 0.1, 0.85]),
      }),
      plate: "broken-coast",
    }),
    // On upright phones a wider bearing holds the offshore pillar and tilted
    // slab apart across open water, from beyond the tree (farther back it
    // stands in the frame); the lens is as narrow as both allow, 76 degrees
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
  }),
  // Across the bay to the falls on the cliff wall, easing in toward them (from
  // within the sky's shell: the falls stand about 115 from the watch, so the
  // camera looks across the bay's head, never from out at sea).
  Object.freeze({
    ...COAST_LOOK,
    name: "The falls",
    after: "Lantern study",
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
  // top, craning down toward them; the tree stands behind the lens.
  Object.freeze({
    ...COAST_LOOK,
    name: "Over the fault",
    // Its wide flat plain takes the moon full on: a softer key, so it stays mud, not snow.
    light: Object.freeze({ ...COAST_LOOK.light, key: 1.4, fill: 0.35 }),
    // A little under the night's exposure: the sunlit clifftop lies behind the name.
    look: Object.freeze({ ...COAST_LOOK.look, tone: Object.freeze([1.15, 1.65, 0.3]) }),
    after: "Root and lantern",
    // The moon through a break in the cloud lights the fault and the falls; the
    // cloud's shadow lies on the clifftop beyond, under the name (mud-ground.js
    // SLATE_LOOK: its moonlit crests held the name near 5:1 in full moonlight).
    ground: Object.freeze({
      ...COAST_LOOK.ground,
      clearing: Object.freeze({
        toward: 0,
        radius: Object.freeze([14, 30]),
        light: Object.freeze([1, 1, 1]),
        rest: 0.6,
        shade: Object.freeze([0, 22, 70]),
      }),
    }),
    aim: Object.freeze([90, -8.75, 90]),
    azimuth: -125,
    reach: 45,
    rise: 23.25,
    shadow: Object.freeze([85, 72]),
    fov: 58,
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
  // Fit the delivered sheet and visible plunge/spray envelope, not a stand-in
  // point. The camera keeps its established shore-side path; its lens fits the
  // whole move once per viewport, so it never breathes to follow the bounds.
  const detail = [];
  if (shot.frameFalls && falls) {
    const p = falls.mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) detail.push([p.getX(i), p.getY(i), p.getZ(i)]);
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

// The river's falls: where the river (reversed, it runs to the fault) meets
// the cliffs it pours over the lip into the sea. Its water starts on the
// cliffs' shelf's last row (about 1.4 inland, carrying the ground's own river),
// `lift` above the shelf there; run: the rows it runs over the sunken lip to
// its brink on the fault, its surface drawing down by `draw`; rows: all of
// its rows; push: its speed off the brink; drag: how much slower its thinner
// edges leave it; spread: how much longer along the cliff it falls; albedo:
// the white water's; plunge: the radius of the white water where it lands, as
// a share of its width. spray: the cloud it raises there: its centre's height
// over the sea, its size (a share of the plunge's radius), its density and
// its albedo. boil: the boils where it lands: how many round, their size
// outward (in the log of the radius) and how fast they spread. packets: the
// dense white water falling through the streams ([its noise's band, its cells
// across the sheet, along its travel time, the thin water's share between]).
// splash: the water thrown into the air where it lands (createFallsSplash()):
// drops [high, balanced] thrown up at `up` and out at `out` units a second
// (spread radians about the outflow), slowed by `drag` (linear, a second) and
// falling back under gravity, thrown up in `bursts` places that each go off
// together; mist [high, balanced] motes rising at rise[0] (easing over rise[1]
// seconds) and driven out by the falls' own wind (carry: its speed, the seconds it
// eases over, the drift left), `line` of them born along the line the sheet lands
// on, the rest, thinner, about the pool; knee: the luminance the mist's light eases into; life: the drops' and
// the motes' lifetimes [min, max] in seconds; size: their sizes in units;
// alpha: their peak opacities; shutter: a drop streaks along its path over up to
// a film shutter's time; scatter: their light's forward lean (g) and
// how much of the moon they carry toward an eye looking into it.
// scatter: falling
// white water lit through, as a cloud of droplets is: its forward lean (g) and
// how much of the moon it carries toward an eye looking into the light; shoulder:
// the luminance its brightest folds roll off from in the coast's shots.
export const FALLS = Object.freeze({
  lift: -0.01,
  run: 3,
  draw: 0.12,
  rows: 22,
  push: 6.4,
  depth: 1.64,
  drag: 0.25,
  spread: 0,
  albedo: 0.8,
  plunge: 2.2,
  spray: Object.freeze([3.4, 0.7, 0.24, 0.42]),
  boil: Object.freeze([9, 2, 0.25]),
  packets: Object.freeze([0.3, 0.75, 3.5, 2.2, 0.3]),
  splash: Object.freeze({
    drops: Object.freeze([3200, 1100]),
    mist: Object.freeze([260, 100]),
    up: Object.freeze([4, 15]),
    out: Object.freeze([1, 6]),
    spread: 1.2,
    drag: 0.9,
    life: Object.freeze([0.8, 1.8, 3, 6]),
    size: Object.freeze([0.02, 0.09, 1, 4]),
    rise: Object.freeze([2.5, 2]),
    carry: Object.freeze([4.5, 1.1, 0.5]),
    line: 0.65,
    bursts: 24,
    knee: 1.6,
    alpha: Object.freeze([0.5, 0.11]),
    shutter: 1 / 48,
    scatter: Object.freeze([0.6, 1.6]),
  }),
  scatter: Object.freeze([0.55, 1.4]),
  shoulder: 2.5,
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

// The slot the falls cut in the cliffs (null without them): its along-shore
// centre and half-width, then the river's run to the brink (the lip, the flow's
// heading and its half-width) that the lip sinks under.
export const fallsNotch = (drop) =>
  drop
    ? [drop.along, drop.lip[2] + 1.5, drop.lip[0], drop.lip[1], ...drop.heading, drop.lip[2]]
    : null;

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
export const RAPIDS_BODY = Object.freeze([0.031, 0.034, 0.023]);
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

// The falls' geometry: across the river (aFall.x, -1 to 1) and along its
// course (aFall.y: 0.8 under the shelf, 0.85 at the brink, 2 at the sea).
// The river meets the fault at a slant, so each of its streams runs on to its
// own brink on the fault: from the shelf's edge, where the river on it ends
// (at the shelf's height there), over the sunken lip, its surface drawing down, then
// off the brink under gravity, pushed out along the flow. This guide carries
// a closed water body: an uneven front and back joined by rounded lateral
// currents, closed under the river at its head and below the sea at its toe.
export function fallsGeometry(drop, height, falls = FALLS, level = SEA.level) {
  const { lip, heading } = drop,
    across = 15,
    [hx, hz] = heading,
    falling = falls.rows - falls.run,
    reach = (x, z, d) => alongToFault(x, z, heading, d),
    // The shelf's last row (cliffGeometry()) at along-shore s: its distance
    // inland of the fault and its height over the land.
    last = CLIFF.shelfRows - 1,
    shelfEdge = (s) => [
      (SHORE.shelf + 1.2 * fbm(s / 9, 0.3)) / CLIFF.shelfRows,
      0.04 + 0.12 * (last / CLIFF.shelfRows) * fbm(s / 3, last),
    ],
    streams = [...Array(across).keys()].map((c) => {
      const w = (c / (across - 1)) * 2 - 1,
        bx = lip[0] - hz * lip[2] * w,
        bz = lip[1] + hx * lip[2] * w,
        brink = reach(bx, bz, 0);
      const [sx, sz] = riverRunStart(drop, w),
        top =
          height.water?.(sx, sz) ?? height(sx, sz) + shelfEdge(faultAlong(sx, sz))[1] + falls.lift,
        edge = top - falls.draw;
      return {
        w,
        start: [sx, sz],
        brink: [bx + hx * brink, bz + hz * brink],
        top,
        edge,
        fall: Math.sqrt((2 * (edge - level + 1)) / 32.2),
      };
    }),
    middle = streams[(across - 1) / 2],
    rows = falls.rows + 1,
    positions = new Float32Array(rows * across * 3),
    attrs = new Float32Array(rows * across * 2),
    times = new Float32Array(rows * across);
  for (let r = 0; r < rows; r++)
    streams.forEach(({ w, start, brink, top, edge, fall }, c) => {
      const i = r * across + c;
      if (r <= falls.run) {
        // Over the lip: from under the shelf to the brink, drawing down.
        const a = r / falls.run;
        positions.set(
          [
            start[0] + (brink[0] - start[0]) * a,
            top - (top - edge) * a * a,
            start[1] + (brink[1] - start[1]) * a,
          ],
          i * 3,
        );
        attrs.set([w, 0.8 + 0.05 * a], i * 2);
        times[i] = -rapidsTravel(Math.hypot(brink[0] - start[0], brink[1] - start[1]) * (1 - a));
        return;
      }
      const k = (r - falls.run) / falling,
        t = k * fall,
        v = 0.85 + 1.15 * k,
        hw = lip[2] * (1 + falls.spread * k),
        folding = smooth(1.2, 1.65, v),
        // The middle carries the most water and shoots out farthest; the
        // thinner edges fall closer to the rock, so the curtain bows outward
        // and has body from any side.
        out =
          falls.push * t * (1 - falls.drag * w * w) +
          // Only broad folds belong in the silhouette. Fine corrugation at
          // this width sampling aliases into a rigid zigzag down the fall;
          // smaller streams remain the fragment shader's filtered detail.
          hw *
            0.055 *
            (Math.sin(w * 7 + 0.7) * (1 - folding) +
              (Math.sin(w * 7 + 0.9 * Math.sin(w * 4) + k * 3.2) - Math.sin(k * 3.2)) * folding) *
            smooth(0.85, 1.2, v),
        // Along the cliff it spreads from its middle's brink.
        x = middle.brink[0] + (brink[0] - middle.brink[0]) * (1 + falls.spread * k),
        z = middle.brink[1] + (brink[1] - middle.brink[1]) * (1 + falls.spread * k);
      positions.set([x + hx * out, edge - 16.1 * t * t, z + hz * out], i * 3);
      attrs.set([w, v], i * 2);
      times[i] = t;
    });
  // Around each course station: the outer face, the rounded right side,
  // the inner face in reverse, and the rounded left side. The lip's surface
  // stays on the river; its depth turns outward as it leaves the brink, then
  // the guide is its inner face, retaining the known clearance from the rock.
  const ring = across * 2 + 4,
    count = rows * ring,
    body = new Float32Array((count + ring) * 3),
    course = new Float32Array((count + ring) * 3),
    travel = new Float32Array(count + ring),
    depths = new Float32Array(across),
    sides = [0, 1 / 3, 2 / 3, 1];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < across; c++) {
      const i = r * across + c,
        w = attrs[i * 2],
        v = attrs[i * 2 + 1],
        t = Math.max(0, (v - 0.85) / 1.15) * streams[c].fall,
        velocity = Math.hypot(falls.push, 32.2 * t),
        aeration = 1 + 0.25 * smooth(0.95, 1.8, v);
      depths[c] =
        ((falls.depth * falls.push) / velocity) *
        aeration *
        (0.78 + 0.22 * (1 - w * w)) *
        (1 + 0.07 * Math.sin(w * 7.3 + r * 0.43));
    }
    const put = (slot, c, depth) => {
      const source = r * across + c,
        i = r * ring + slot,
        w = attrs[source * 2],
        v = attrs[source * 2 + 1],
        front = smooth(0.85, 1.05, v),
        // The upper face leaves the brink on the river surface it carries (the
        // guide) and takes its outward depth only as the water drops away;
        // reaching it at once rolled a thick tube over the lip, seen from above.
        out = depths[c] * smooth(0.85, 1.45, v) * (1 - depth),
        down = depths[c] * (1 - front) * depth,
        bulge = 0.08 * Math.sin(depth * Math.PI) * Math.sign(w);
      body.set(
        [
          positions[source * 3] + hx * out - hz * bulge,
          positions[source * 3 + 1] - down,
          positions[source * 3 + 2] + hz * out + hx * bulge,
        ],
        i * 3,
      );
      course.set([w, v, depth], i * 3);
      travel[i] = times[source];
    };
    for (let c = 0; c < across; c++) put(c, c, sides[0]);
    put(across, across - 1, sides[1]);
    put(across + 1, across - 1, sides[2]);
    for (let c = 0; c < across; c++) put(across + 2 + c, across - 1 - c, sides[3]);
    put(ring - 2, 0, sides[2]);
    put(ring - 1, 0, sides[1]);
  }
  const indices = new Uint16Array(((rows - 1) * ring * 2 + ((across - 1) * 2 + 4) * 2) * 3);
  let k = 0;
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < ring; c++) {
      const a = r * ring + c,
        b = r * ring + ((c + 1) % ring),
        d = a + ring,
        e = b + ring;
      indices.set([a, b, d, b, e, d], k);
      k += 6;
    }
  // The submerged upstream closure has its own normal. Sharing it with the
  // water's first row would tilt the upper surface into a false raised bar.
  body.set(body.subarray(0, ring * 3), count * 3);
  course.set(course.subarray(0, ring * 3), count * 3);
  travel.set(travel.subarray(0, ring), count);
  for (const r of [0, rows - 1]) {
    // Paired front/back strips follow the concave folded profile. A fan from
    // its centroid would cross folds and reverse some submerged toe faces.
    const cap = (a, b, c) => {
      const at = r ? r * ring : count;
      indices.set(r ? [at + a, at + b, at + c] : [at + a, at + c, at + b], k);
      k += 3;
    };
    for (let c = 0; c < across - 1; c++) {
      const back = across + 2 + across - 1 - c;
      cap(c, c + 1, back);
      cap(c + 1, back - 1, back);
    }
    cap(across - 1, across, across + 1);
    cap(across - 1, across + 1, across + 2);
    cap(ring - 3, ring - 2, ring - 1);
    cap(ring - 3, ring - 1, 0);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(body, 3));
  geometry.setAttribute("aFall", new BufferAttribute(course, 3));
  geometry.setAttribute("aTravel", new BufferAttribute(travel, 1));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.userData.falls = { across, ring, rows };
  geometry.computeVertexNormals();
  const out = falls.push * middle.fall;
  return {
    geometry,
    plunge: [middle.brink[0] + hx * out, middle.brink[1] + hz * out, lip[2] * falls.plunge],
    // Its middle's brink and heading: the sea's mirror hangs it between there and the plunge.
    sheet: [middle.brink[0], middle.brink[1], hx, hz],
  };
}

function fallsFragment(falls, lib, run = [1, 41, 1, 0], frame = null, rapids = RAPIDS) {
  const [hx, hz] = frame?.head ?? [1, 0];
  return `#define SEA_PI 3.1415927
uniform float seaTime, fallsFlow;
uniform vec4 uMist, babelFlash;
uniform mat4 projectionMatrix;
varying vec3 vW, vN;
varying vec4 vSlateClip;
varying vec3 vF;
varying float vSeaY, vTravel;
${lib.SLATE_TEXT_GUARD}
${lib.MIST_PARS}
${ENV_PARS}
${NOISE_GLSL}
${sprayGlsl(falls)}
${coastGlsl()}
${flowNoiseGlsl("fallsSheet", "seaHash")}
${frame ? rapidsGlsl("fallsRp", frame, rapids, "coastStudy") : ""}
void main(){
// It whitens over the first eighth of its drop (its rows are spaced by time: v 1.25 is about 12% of the height down).
float a=abs(vF.x),v=vF.y,fall=smoothstep(.86,1.1,v),white=smoothstep(.9,1.25,v),q=vF.x+.18*vF.z;
// Its streams: ribbons sliding down with the water, finer ones over them (each
// fading to its mean under the pixel, across and along). They move with its
// travel time to v (slow over the lip, then speeding up; the falling rows are
// spaced by time), so they stretch as it speeds up and never shear as time
// runs on. Their density d keeps the same contrast whichever of them the pixel
// resolves, so from afar the falls still read as streams of white water, never
// one smooth band.
// The guide's own seconds from the brink: negative on the river, then the
// ballistic flight time. Remapping v again made foam outrun the falling water.
float tau=vTravel;
float fx=fwidth(q),ft=fwidth(tau);
float a1=1.-smoothstep(.3,1.05,max(fx*6.,ft*4.5)),a2=1.-smoothstep(.3,1.05,max(fx*16.,ft*5.)),a3=1.-smoothstep(.32,1.06,max(fx*40.,ft*10.));
// Broad channels wander and merge; finer aerated folds ride them. Their
// coordinates follow travel time, so neither the lip nor the falling sheet
// slides at a constant world speed or resets its clock at a cut.
vec3 bend=fallsSheet(vec2(q*2.3+.7,tau*.5-seaTime*.3),seaTime*.13);
float r1=mix(.5,.5+.5*fallsSheet(vec2(q*6.+bend.x*.9,4.5*(tau-seaTime)),seaTime*.35).x,a1),r2=mix(.5,.5+.5*fallsSheet(vec2(q*16.+bend.x*1.7+3.,5.*(tau-seaTime)),seaTime*.53).x,a2),r3=mix(.5,.5+.5*fallsSheet(vec2(q*40.+bend.x*2.4+7.,10.*(tau-seaTime)),seaTime*.71).x,a3);
float streak=r1*.45+r2*.35+r3*.2,d=smoothstep(.22,.78,.5+(streak-.5)*1.4/max(.3,sqrt(.2025*a1*a1+.1225*a2*a2+.04*a3*a3)));
// Broad aerated clusters interrupt the fine vertical ribbons without changing
// the closed body, travel clock, sample count or upper river's rapids.
if(coastStudy>.5){float cluster=clamp(.5+(r1-.5)*.6+.27*bend.x+(r2-.5)*.2,0.,1.);d=mix(d,smoothstep(.12,.88,cluster),.5);}
// The closed skin defines the silhouette. The same current turns around its
// real lateral faces; froth may thin, but never discards a wall of the body.
float side=4.*vF.z*(1.-vF.z),edge=max(side,1.-smoothstep(.62-fx,1.+fx,a+.3*(r2-.5)*smoothstep(.86,1.,v)+.4*smoothstep(1.2,2.,v)*(r1-.5)));
// Where it runs over the lip, in the rapids' frame (the shelf's, ocean.js rapidsFrame()).
${frame ? "vec2 rpU=fallsRpUQ(vW.xz);float rpA=fallsRpRA(rpU),rpFP=max(length(fwidth(vW.xz)),1e-4);" : ""}
float toe=1.-smoothstep(vSeaY+.15,vSeaY+1.8,vW.y);
// Its hem rides up and down with the streams that land, so it meets the pool in tongues.
float hem=.5*bend.x+.8*(r1-.5)+.5*(r2-.5);
if(coastStudy>.5)toe=1.-smoothstep(vSeaY+.05,vSeaY+max(1.2+hem,.35),vW.y);
vec3 E=normalize(cameraPosition-vW),n=normalize(vN);
if(coastStudy>.5)n=normalize(mix(vec3(0.,1.,0.),n,fall));
// The slot's walls may hide the moon from it.
// At contact the same lookup approaches the pool's sea-level/up-facing datum;
// a lit vertical skin cannot keep a different shadow from the water it enters.
vec3 shadowPoint=vW,shadowNormal=n;
if(coastStudy>.5){shadowPoint=mix(vW,vec3(vW.x,vSeaY,vW.z),toe);shadowNormal=normalize(mix(n,vec3(0.,1.,0.),toe));}
seaSun=seaShadow(shadowPoint,shadowNormal);
// Over the lip it is the river's rapids (RAPIDS: the shelf's own, on the ground's
// clock, so they meet at its edge): their streaks, standing waves and white
// water, breaking white at each stream's own brink (raV units up from it), its
// smooth middle (the tongue) last and its sides first. Falling, it whitens into
// its streams over thinner white water between them (never a mirror), and its
// edges feather into that thinner water.
float raV=max(.85-v,0.)*${glsl(run[1])};
${
  frame
    ? `float rpR=a;if(coastStudy>.5){rpR=abs(rpU.y)/${glsl(frame.half)};raV=rpA;}
vec4 rp=fallsRpRapids(rpU.y,rpA,rpR,fallsFlow,rpFP)*(1.-fall);
vec3 rn=normalize(n-vec3((${glsl(-hx)})*rp.x+(${glsl(hz)})*rp.y,0.,(${glsl(-hz)})*rp.x-(${glsl(hx)})*rp.y));`
    : "vec4 rp=vec4(0.);vec3 rn=n;"
}
float tongue=1.-smoothstep(.15,.45,a),crest=(1.-smoothstep(0.,${glsl(rapids.brink[0])}*(1.-${glsl(rapids.tongue)}*tongue),raV))*(1.-fall);
float runFoam=max(rp.z,${glsl(rapids.brink[1])}*crest*(.7+.3*rp.z));
// The accelerating water roughens before it curls: soften hard reflected
// cloud bands at the brink while the shared upstream handoff stays exact.
if(coastStudy>.5)runFoam=rp.z;
// Adjacent streams aerate at slightly different depths, keeping the head
// joined while white water gathers gradually into broader current clusters.
// It whitens a little way down the drop, never at the brink (Alex's pick of 2026-10-28, D): from
// above, the river runs on over the edge rather than ending in a white strip.
white=smoothstep(1.1+.045*bend.x-.04*smoothstep(.2,.5,a),1.5+.065*bend.x,v);
float headFoam=max(smoothstep(.5,.9,streak)*.4*smoothstep(.835,.87,v),runFoam)*.35;
if(coastStudy>.5)headFoam=runFoam;
float foam=mix(headFoam,mix(.03,1.,d),white)*mix(1.,smoothstep(.02,.45,edge),fall);
// Near the plunge, broken pockets of aerated water interrupt long ribbons
// without widening the sheet or adding another particle/effect pass.
// Packets of denser white water fall through the streams, each at its own pace.
// Packets of dense white water fall with the water (in its travel time, so
// they stretch as it speeds up), the thinner water between them darker:
// the sheet reads as water falling, never a curtain hanging still.
float pk=smoothstep(${glsl(falls.packets[0])},${glsl(falls.packets[1])},.5+.5*fallsSheet(vec2(q*${glsl(falls.packets[2])}+5.,${glsl(falls.packets[3])}*(tau-seaTime)),seaTime*.3).x);
foam*=mix(1.,mix(${glsl(falls.packets[4])},1.15,pk),white*a1);
float impact=smoothstep(1.5,2.,v)*(.5+.5*bend.x);
foam=mix(foam,max(foam,.4+.5*r2),impact*.45);
// Fine streams thin unevenly into the existing impact cloud. Lower coverage
// changes optical thickness, not geometry or an opaque grey overlay.
foam=mix(foam,max(foam,.75+.25*r2),toe*.8);
if(coastStudy>.5&&toe>0.)foam=mix(foam,.8*seaChurn((vW.xz-seaPlume.xy)*${glsl(falls.spray[1])}/seaPlume.z),toe);
float b=slateBehindText();
vec3 R=reflect(-E,rn);float runSky=${glsl(2 * SEA.sky)};
if(coastStudy>.5){R.y=mix(R.y,max(R.y,.08),white);runSky=mix(1.,runSky,white);}
else R.y=max(R.y,.08);
// Its mirror at the river's gain, through its knee, blurred where the rapids are steep.
vec3 water=seaEnv(normalize(R),.25+.5*rp.w)*(.02+.98*pow(1.-max(dot(rn,E),0.),5.))*runSky;
float wY=dot(water,vec3(.2126,.7152,.0722));water=vec3(.004,.007,.009)+water*${glsl(SEA.knee)}*(1.-exp(-wY/${glsl(SEA.knee)}))/max(wY,1e-5);
// Lit through as well as on: falling white water scatters the light from every side, as the surf does.
// Falling, it is a cloud of droplets: lit through, it glows toward an eye looking into the moon (FALLS.scatter).
vec3 poolLight=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));
vec3 lit=(mix(seaLight(n,babelFlash.x*(1.-b)),poolLight,white)+seaKeyColor*seaSun*(.25/SEA_PI+${glsl(falls.scatter[1])}*seaHG(dot(-seaKey,E),${glsl(falls.scatter[0])})*white))*${glsl(falls.albedo)};
// The already-submerged toe shares the pool's diffuse aeration instead of
// carrying the falling sheet's forward-scattering stripes to a straight edge.
if(coastStudy>.5)lit=mix(lit,poolLight*${glsl(SEA.surf.albedo)},toe);
// Falling, the water between its streams is thinner white water, never a mirror: only the lip is glassy.
// Over the lip it takes the river's bluer, brighter sheen (the ground's own mirror of the film's sky),
// and its froth the shelf's soil-lit froth's light, up from the crest (RAPIDS.run).
if(coastStudy<=.5)water*=mix(vec3(1.),vec3(1.25,1.25,1.5),1.-fall);
// Glassy over the lip, it catches the moon.
// Where it curls away the normal turns within a pixel: the highlight widens by that
// turn, or it lands on stray pixels as a dotted line along the lip.
float runGloss=.07+.3*rp.w;
if(coastStudy>.5){vec3 nx=dFdx(rn),ny=dFdy(rn);runGloss=sqrt(runGloss*runGloss+min(.5*(dot(nx,nx)+dot(ny,ny)),.35));}
water+=seaGGX(rn,E,runGloss,.02)*(1.-white)*(1.-.8*b)*(coastStudy>.5?smoothstep(.02,.15,dot(rn,E)):1.);
lit*=mix(1.,${glsl(rapids.run)},smoothstep(.3,1.6,raV)*(1.-fall));
if(coastStudy>.5){
// Match the ground's legacy-light Lambert balance and its indirect tint.
// poolLight already contains this environment lookup; recover that component
// rather than sampling the sky again. The white falling body keeps its own light.
vec3 runEnv=poolLight-seaDiffuse(vec3(0.,1.,0.))/SEA_PI;
vec3 runLight=seaKeyColor*max(seaKey.y,0.)*seaSun*1.35+seaFillColor*max(seaFill.y,0.)*.35;
runLight+=(.3*(seaAmbient+seaHemiSky)+1.5*runEnv)*vec3(1.14,1.19,1.25);
float runF=.02+.98*pow(1.-max(dot(rn,E),0.),5.);
float runCover=foam*(1.-${glsl(SEA.text)}*b),runDiffuse=1.-runF*(1.-runCover);
water+=(runLight*${glslVec(...RAPIDS_BODY)}*runDiffuse-vec3(.004,.007,.009))*(1.-white);
lit=mix(runLight*${glsl(rapids.albedo)}*runDiffuse,lit,white);
}
water=mix(water,lit*.12,white);
if(coastStudy>.5)water=mix(water,lit*.16,white);
vec3 c=mix(water,lit,foam*(1.-${glsl(SEA.text)}*b));
// Its brightest folds roll off as film does, so they keep their grain.
if(coastStudy>.5){float cY=dot(c,vec3(.2126,.7152,.0722)),over=max(cY-${glsl(falls.shoulder)},0.);c*=(cY-over+over/(1.+over/${glsl(falls.shoulder)}))/max(cY,1e-4);}
// Its sides turn away into shade, so the sheet reads rounded, not cut from paper.
c*=mix(.4,1.,1.-smoothstep(.55,1.,a));
${landMist(lib)}
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
}

// The water thrown into the air where the falls land (FALLS.splash): drops in
// ballistic arcs under gravity and linear drag, falling back to the sea, and
// mist motes rising from the impact, spreading and fading; one points draw,
// lit as the spray is (the moon's light scattered forward toward an eye that
// looks into it), thinning behind the text. Its emitters lie on the impact's
// ellipse about the plunge, along the cliff and out along the outflow.
const GRAVITY = 32.2;
function createFallsSplash({ lib, plunge, sheet, uniforms, falls = FALLS }) {
  const { drops, mist, up, out, spread, drag, life, size, rise, carry, alpha } = falls.splash,
    { scatter, shutter, knee } = falls.splash,
    count = drops[0] + mist[0],
    position = new Float32Array(count * 3),
    seed = new Float32Array(count * 4),
    [px, pz, radius] = plunge,
    [hx, hz] = [sheet[2], sheet[3]];
  let state = 0x9e3779b9;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    // The balanced share of each first (drops, then motes), then the rest of each.
    const isMist = (i >= drops[1] && i < drops[1] + mist[1]) || i >= drops[0] + mist[1] ? 1 : 0,
      // A drop's burst has its own place along the landing line and its own beat (its
      // seed's y); most of the mist is born on that line, where the sheet strikes.
      burst = isMist ? 0 : i % falls.splash.bursts,
      line = isMist && random() < falls.splash.line,
      along = isMist
        ? (random() * 2 - 1) * radius * (line ? 1 : 1.2)
        : (((burst * 0.618034) % 1) * 1.7 - 0.85 + (random() + random() - 1) * 0.22) * radius,
      outward = isMist
        ? (random() * 2 - 1) * radius * (line ? 0.12 : 0.8)
        : (random() * 0.6 - 0.1) * radius;
    position[i * 3] = px + hx * outward - hz * along;
    position[i * 3 + 1] = SEA.level + 0.1;
    position[i * 3 + 2] = pz + hz * outward + hx * along;
    seed.set(
      [
        random(),
        isMist ? random() : (burst * 0.7548777 + 0.1) % 1,
        random(),
        line ? 1 : isMist * 0.51,
      ],
      i * 4,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("aSeed", new BufferAttribute(seed, 4));
  const splashUniforms = {
    ...uniforms,
    splashScale: { value: 450 },
    splashView: { value: new Vector2(1600, 900) },
    splashHead: { value: { x: hx, y: hz } },
    splashTear: { value: 1 },
  };
  const material = new ShaderMaterial({
    name: "EstateFallsSplash",
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    vertexShader: `attribute vec4 aSeed;
uniform float seaTime,splashScale,coastStudy;
uniform vec2 splashHead,splashView;
varying float vAlpha,vMist;
varying vec4 vStreak;
varying vec3 vPuff;
// A drop's place at an age: thrown up and out, slowed by the air (linear drag), falling back under gravity.
vec3 splashDrop(vec3 p,vec2 dir,float v0,float h0,float age){float k=${glsl(drag)},e=(1.-exp(-k*age))/k;p.xz+=dir*h0*e;p.y+=v0*e-${glsl(GRAVITY)}/k*(age-e);return p;}
varying vec3 vW;
varying vec4 vSlateClip;
void main(){
float mist=step(.5,aSeed.w),r2=fract(aSeed.x*7.13+aSeed.z*3.7),r3=fract(aSeed.y*5.31+aSeed.x*2.9);
float life=mix(mix(${glsl(life[0])},${glsl(life[1])},aSeed.x),mix(${glsl(life[2])},${glsl(life[3])},aSeed.x),mist);
float age=mod(seaTime+aSeed.y*life*7.31,life);
// A burst's drops go up within a moment of each other, on the burst's own beat.
if(mist<.5){float beat=mix(${glsl(life[0])}+.3,${glsl(life[1])},fract(aSeed.y*5.7));age=mod(seaTime+aSeed.y*beat*7.31-.3*r3,beat);life=min(life,beat);}
float u=min(age/life,1.);
float turn=(aSeed.z-.5)*2.*${glsl(spread)};
vec2 side=vec2(-splashHead.y,splashHead.x),dir=splashHead*cos(turn)+side*sin(turn);
vec3 p=position;float sz;
vec3 p1=p;vStreak=vec4(1.,0.,0.,1.);
if(mist<.5){
// A drop, and where it is a film shutter later (its streak).
float v0=mix(${glsl(up[0])},${glsl(up[1])},r2*r2),h0=mix(${glsl(out[0])},${glsl(out[1])},r3);
p=splashDrop(position,dir,v0,h0,age);p1=splashDrop(position,dir,v0,h0,age+${glsl(shutter)}*(1.-${glsl(1 - COAST_PACE)}*coastStudy)*mix(.4,1.,r2));
sz=mix(${glsl(size[0])},${glsl(size[1])},aSeed.x*aSeed.x);
vAlpha=${glsl(alpha[0])}*mix(.35,1.,r3)*smoothstep(0.,.08,u)*(1.-smoothstep(.75,1.,u))*step(position.y-.05,p.y);
}else{
// A mote of mist: rising off the impact, spreading, growing and fading.
p.xz+=dir*(${glsl(carry[0])}*(1.-exp(-age/${glsl(carry[1])}))+${glsl(carry[2])}*age)+side*.4*sin(age*.7+aSeed.z*6.28);p.y+=${glsl(rise[0])}*${glsl(rise[1])}*(1.-exp(-age/${glsl(rise[1])}));
p1=p;
sz=mix(${glsl(size[2])},${glsl(size[3])},sqrt(u))*mix(.7,1.3,r2);
vAlpha=${glsl(alpha[1])}*sin(3.14159*u)*mix(.6,1.,r3)*aSeed.w;
}
vMist=mist;
vec4 w=modelMatrix*vec4(p,1.),c0=projectionMatrix*viewMatrix*w,c1=projectionMatrix*viewMatrix*modelMatrix*vec4(p1,1.);vW=w.xyz;
gl_Position=mix(c0,c1,.5);vSlateClip=gl_Position;
// Its size on screen; finer than a pixel, it fades by the share it covers rather than shrinks. A drop
// streaks along its screen path over the shutter, its light spread along the streak.
float px=sz*splashScale*projectionMatrix[1][1]/max(gl_Position.w,1e-3);
vAlpha*=min(1.,px*px);px=max(px,1.);
vec2 sd=(c1.xy/max(c1.w,1e-3)-c0.xy/max(c0.w,1e-3))*splashView*.5;float sl=length(sd)*(1.-mist),ps=clamp(px+sl,1.5,128.);
vStreak=vec4(sl>.01?vec2(sd.x,-sd.y)/max(length(sd),1e-4):vec2(1.,0.),sl/ps,px/ps);vAlpha*=px/(px+sl);
gl_PointSize=ps;
// Where the puff stands in one field shared by them all, square to the view and carried out
// with them, and its half-size there (as drawn, the size limit included).
vec3 field=w.xyz-vec3(${glsl(px)},0.,${glsl(pz)})-vec3(splashHead.x,.35,splashHead.y)*seaTime*.8;
vPuff=vec3((mat3(viewMatrix)*field).xy,.5*ps*gl_Position.w/(splashScale*projectionMatrix[1][1]));
}`,
    fragmentShader: `#define SEA_PI 3.1415927
uniform float seaTime,splashTear;
uniform vec4 babelFlash;
varying float vAlpha,vMist;
varying vec4 vStreak;
varying vec3 vPuff;
varying vec3 vW;
varying vec4 vSlateClip;
${lib.SLATE_TEXT_GUARD}
${NOISE_GLSL}
${flowNoiseGlsl("splashFlow", "seaHash")}
${ENV_PARS}
void main(){
vec2 c=gl_PointCoord*2.-1.;if(vAlpha<=0.)discard;
float d=dot(c,c),along=dot(c,vStreak.xy),dd=length(vec2(max(abs(along)-vStreak.z,0.),dot(c,vec2(-vStreak.y,vStreak.x))));
float shape=vMist>.5?max(1.-d,0.)*max(1.-d,0.):1.-smoothstep(.5*vStreak.w,vStreak.w,dd);
if(shape<=0.)discard;
// The puffs are torn by one drifting noise they share, so they read as a single ragged veil.
if(vMist>.5&&splashTear>.5){vec2 tearAt=(vPuff.xy+vec2(c.x,-c.y)*vPuff.z)*vec2(.62,.45);
shape*=mix(.5,1.4,smoothstep(-.55,.6,.7*splashFlow(tearAt,seaTime*.5).x+.3*splashFlow(mat2(1.88,1.32,-1.32,1.88)*tearAt+4.7,seaTime*.6).x));}
vec3 E=normalize(cameraPosition-vW);float b=slateBehindText();
// White water's light from every side, and the moon carried forward through it.
vec3 lit=${glsl(falls.albedo)}*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))+seaKeyColor*${glsl(scatter[1])}*seaHG(dot(-seaKey,E),${glsl(scatter[0])});
if(vMist>.5){float lY=dot(lit,vec3(.2126,.7152,.0722));lit*=${glsl(knee)}*(1.-exp(-lY/${glsl(knee)}))/max(lY,1e-4);}
gl_FragColor=vec4(lit,shape*vAlpha*(1.-${glsl(SEA.text)}*b));
}`,
  });
  const points = new Points(geometry, material);
  points.name = "estate-falls-splash";
  points.frustumCulled = false;
  points.renderOrder = 0.7;
  return {
    points,
    material,
    uniforms: splashUniforms,
    // Each draw: the frame's height for the points' sizes, and the tier's share.
    update(renderer, tier) {
      renderer.getDrawingBufferSize(splashUniforms.splashView.value);
      splashUniforms.splashScale.value = splashUniforms.splashView.value.y / 2;
      const balanced = tier === "balanced";
      splashUniforms.splashTear.value = balanced ? 0 : 1;
      geometry.setDrawRange(0, balanced ? drops[1] + mist[1] : count);
      return balanced;
    },
    dispose() {
      points.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

// The falls for a scene (drop: riverFalls()), lit as the sea is, and dispose().
// Its plunge ([x, z, radius]) is where the sea's white water gathers.
export function createFalls({
  lib,
  clock,
  rendering,
  drop,
  height,
  falls = FALLS,
  flow = null,
} = {}) {
  const { geometry, plunge, sheet } = fallsGeometry(drop, height, falls),
    uniforms = sharedUniforms(lib, clock, plunge, falls),
    frame = rapidsFrame(drop),
    // The run over the lip in the river's own units: its half-width, its length
    // per unit of aFall.y (the middle stream's) and the flow's heading.
    p = geometry.attributes.position,
    { across, ring } = geometry.userData.falls,
    middle = (across - 1) / 2,
    brink = falls.run * ring + middle,
    run = [
      drop.lip[2],
      Math.hypot(p.getX(brink) - p.getX(middle), p.getZ(brink) - p.getZ(middle)) / 0.05,
      ...drop.heading,
    ];
  // The run over the lip keeps the ground's clock (terrain-build.js passes it), so its rapids meet the shelf's.
  uniforms.fallsFlow = flow ?? clock.uniform;
  const material = new ShaderMaterial({
    name: "EstateFalls",
    uniforms,
    side: 0,
    vertexShader: `attribute vec3 aFall;
attribute float aTravel;
varying vec3 vW, vN;
varying vec4 vSlateClip;
varying vec3 vF;
varying float vSeaY, vTravel;
void main(){
vec4 w=modelMatrix*vec4(position,1.);
vW=w.xyz;vN=normalize(mat3(modelMatrix)*normal);vF=aFall;vTravel=aTravel;vSeaY=modelMatrix[3].y+${glsl(SEA.level)};
gl_Position=projectionMatrix*viewMatrix*w;
vSlateClip=gl_Position;
}`,
    fragmentShader: fallsFragment(falls, lib, run, frame),
    extensions: { derivatives: true },
  });
  const update = lighting(rendering, material, uniforms);
  const mesh = new Mesh(geometry, material);
  mesh.name = "estate-falls";
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 0.6;
  mesh.onBeforeRender = update;
  // The water thrown into the air where it lands, on the falls' own light and clock.
  const splash = createFallsSplash({ lib, plunge, sheet, uniforms, falls }),
    updateSplash = lighting(rendering, splash.material, splash.uniforms);
  splash.points.onBeforeRender = (renderer) => {
    updateSplash();
    splash.update(renderer, rendering?.tier);
  };
  mesh.add(splash.points);
  return {
    mesh,
    material,
    plunge,
    sheet,
    splash: splash.points,
    dispose() {
      splash.dispose();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
