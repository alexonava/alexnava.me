import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  ConstantAlphaFactor,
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
  createCoastAlbedo,
  createCoastDetail,
  loadCoastImage,
} from "./coast-detail.js";
import { coastRockStub, createCoastRock } from "./coast-rock.js";
import { afterOpening, filmFits, filmPart, openingOver } from "./film-switch.js";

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
// (still: the coast shots' own share of that). air: the one air over the water and the rock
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
// (moonlit white water) and its far mean. rim: past `from` of the radius the
// rim rises so any eye sees the sea out to `slope` below eye level (the open
// horizon), and the swell dies away with it, so the horizon is a straight line.
// margin: how far inland the sea still draws. text: how much of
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
  shaded: 0.4,
  // How far out from a stack's waterline its foot stands in its own shadow, fading all the way.
  foot: Object.freeze([0, 1.6]),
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
  }),
  rim: Object.freeze({ from: 0.55, slope: 0.0025 }),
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
// smoothly; where the corners and the middle agree (6 taps), no edge runs there.
// 1 off the map, before its near plane and where shadows are off. seaShadowStep: how many texels
// (odd) lie between the taps, 1 unless a shader sets it: a wider, softer edge for the same taps.
// seaSun: the share the key terms take (seaDiffuse(), seaGGX()), 1 unless a
// shader sets it.
const shadowGlsl = (shadow = COAST_SHADOW) => `uniform sampler2D seaShadowMap;
uniform mat4 seaShadowMatrix;
uniform vec2 seaShadowSet;
float seaSun=1.,seaShadowStep=1.;
float seaShadowTap(vec2 uv,float z){return step(z,dot(texture2D(seaShadowMap,uv),vec4(255./256.)/vec4(16777216.,65536.,256.,1.)));}
float seaShadowRow(vec2 uv,float z,float f,float d){return (1.-f)*seaShadowTap(uv,z)+seaShadowTap(uv+vec2(d,0.),z)+seaShadowTap(uv+vec2(2.*d,0.),z)+f*seaShadowTap(uv+vec2(3.*d,0.),z);}
float seaShadow(vec3 w,vec3 n){
if(seaShadowSet.x<.5)return 1.;
vec4 c=seaShadowMatrix*vec4(w+n*${glsl(shadow.normal)},1.);c.xyz/=c.w;
vec2 e=min(c.xy,1.-c.xy);float k=smoothstep(0.,${glsl(shadow.edge)},min(e.x,e.y))*step(c.z,1.)*step(0.,c.z);
if(k<=0.)return 1.;
float d=seaShadowStep/seaShadowSet.y,z=c.z-${glsl(shadow.bias)};vec2 t=c.xy/d-.5,f=fract(t),b=(floor(t)-.5)*d;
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
uniform vec3 seaKey,seaKeyColor,seaFill,seaFillColor,seaAmbient,seaHemiSky,seaHemiGround,seaAir;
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
uniform vec4 uMist, babelFlash, seaFalls, seaSheet;${film ? "\nuniform sampler2D filmShore;uniform float filmShoreOn;" : ""}
uniform mat4 projectionMatrix;
varying vec3 vSeaW;
varying vec4 vSlateClip;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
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
// slope, no farther than the height of the cliffs' top, its edges softened by the fine ripples' spread along it (never a patchwork
// of rock and sky from one ripple to the next).
float rockHides=0.;
if(z>-${glsl(sea.margin)}&&z<60.){vec3 Rt=reflect(V,normalize(vec3(-gw.x,1.,-gw.y)));float face=0.,th=1e4,sr=${glsl(spread)}*sa+s;
for(int i=0;i<5;i++){float tt=2.+3.*float(i*i),w=${glsl(sea.mirror)}*sr*tt;if(Rt.y*tt-w>${glsl(1.25 - sea.level + 1)})break;float f=smoothstep(1.-w,3.+w,seaCoast(P.xz+Rt.xz*tt))*(1.-smoothstep(${glsl(1.25 - sea.level - 1.5)}-w,${glsl(1.25 - sea.level + 1)}+w,Rt.y*tt));
face=max(face,f);if(th>1e3&&f>.5)th=tt;}
// What it meets is lit as it faces, the moon too (its own light, not the water's shadow), wet near the water:
// the face (its rock dark and wet at its foot, facing back between the ray and the fault's
// mean normal, leaning out), then the falls hung in front of it and the stacks out at sea.
float hy=Rt.y*min(th,60.),hwet=1.-smoothstep(0.,${glsl(CLIFF.wet)},hy),hw=face;
vec3 ha=${glslVec(...CLIFF.rock[0].map((v, i) => (v + CLIFF.rock[1][i]) / 2))}*(1.-.45*hwet),hn=normalize(vec3(${glsl(NX)}-Rt.x,-.3,${glsl(NZ)}-Rt.z));
${fallsMirrorGlsl(sea)}
${stacksMirrorGlsl(STACKS, sea, film)}
rockHides=hw;if(hw>0.){float ss=seaSun;seaSun=1.;
sky=mix(sky,ha*seaLight(hn,babelFlash.x*(1.-b))+seaGGX(hn,-Rt,mix(.6,.18,hwet),.04)*mix(.2,1.,hwet),hw);seaSun=ss;}${
    film
      ? `\nif(filmShoreOn*coastStudy>.5){rockHides=max(rockHides,bs);
bs*=1.-${glsl(FILM_SHORE.open)}*smoothstep(${glsl(FILM_SHORE.openAt[0])},${glsl(FILM_SHORE.openAt[1])},filmRay.y+V.y);bs*=1.-${glsl(FILM_SHORE.through[0])}*smoothstep(${glsl(FILM_SHORE.through[1])},${glsl(FILM_SHORE.through[2])},by);sky=mix(sky,${FILM_STONE},bs*${FILM_MIRROR});filmHides=bs;rockHides*=1.-bs;}`
      : ""
  }}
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
// Rock that stands in the mirrored ray stands before the sun there too.
glit*=1.-rockHides;
// Behind the text the water lies in a broad, even shade.
refl*=1.-${glsl(sea.shade)}*b;glit*=1.-${glsl(sea.shade)}*b;
// In shadow the water keeps SEA.shaded of the light it scatters: the sunlit water about it lends
// it the rest, so a shadow on the sea is darker water, never another colour.
float sunOn=seaSun;seaSun=1.;
vec3 scattered=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*mix(${glsl(sea.shaded)},1.,sunOn);
seaSun=sunOn;
// The water's own body: what of the moon's and the sky's light it scatters back
// up (body: deep water's albedo), clouded by the surf's sand and bubbles near the
// rock (turbid, fading out over turbidReach units), in drifting plumes.
vec3 c=mix(${glslVec(...sea.body)},${glslVec(...sea.turbid)},(1.-smoothstep(${glsl(sea.turbidReach[0])},${glsl(sea.turbidReach[1])},z))*(.55+.45*seaNoise(P.xz/7.+seaTime*vec2(.05,-.03))))*scattered*(1.-F)+refl+glit;
// White water at the cliffs' foot: swells breaking against the rock, broken along it, and a far mean where they fall under pixels.
float sf=0.,foamed=0.;
${stacksSurfGlsl(STACKS, sea, film)}
// Where a stack meets the water its shadow map leaves a lit gap, the width of the map's own bias:
// on the side away from the sun the water there keeps the shadow it stands in, easing out from the
// outline; the thin foam on it keeps its light, so the rock always meets the sea at a line.
if(se<${glsl(sea.foot[1])}){float foot=(1.-smoothstep(${glsl(sea.foot[0])},${glsl(sea.foot[1])},se))*smoothstep(.45,.85,-dot(normalize(sq+1e-4),normalize(seaKey.xz)));c-=glit*foot;}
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
float foam=mix(k,smoothstep(1.-k-fw,1.-k+fw,lace)*smoothstep(0.,.02,k),seaLace*(1.-far));foamed=foam;
foam=mix(foam,max(${glsl(surf.far)}*(1.-smoothstep(0.,${glsl(surf.reach)},z))*shore*(.6+.8*swash),.45*sf),far);
if(landing>0.)foam=mix(foam,.8*seaChurn((P.xz-seaFalls.xy)/seaFalls.z),landing);
foam*=1.-${glsl(sea.text)}*b;
vec3 lit=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));
c=mix(c,${glsl(surf.albedo)}*lit,clamp(foam,0.,1.));}
${sprayOver(FALLS, "P", "vSeaY")}
// The coast's air, to the horizon's own light: the drifting mist lies on the land.
c=coastAir(filmLimit(c,mix(babelLimit.x,babelLimit.y,clamp(max(foamed,dot(glit,vec3(.2126,.7152,.0722))/max(dot(c,vec3(.2126,.7152,.0722)),1e-4)),0.,1.))),P,vSeaY,${film ? "(1.-.42*filmShoreOn*coastStudy*(1.-filmHigh())*(1.-smoothstep(85.,320.,t)))*(" : ""}1.-${glsl(sea.shade)}*b${film ? ")" : ""},0.);
gl_FragColor=vec4(c,${SEA_SHARED.layer});
}`;
}

// What the film's sea (film-water.js) takes of this shader, word for word, so both stand in
// one light, air and mirrored rock: its pars, the rock its mirror meets, the distance to the
// stacks (`se`), and its last lines (the spray, the air, the output).
export function filmSeaParts(fragment, sea = SEA, film = false) {
  const main = fragment.indexOf("void main(){"),
    mirror = fragment.indexOf("if(z>-", main),
    mirrorEnd = fragment.indexOf("vec3 refl=sky*F;", mirror),
    finish = fragment.lastIndexOf(sprayOver(FALLS, "P", "vSeaY"));
  if (Math.min(main, mirror, mirrorEnd, finish) < 0) throw new Error("Sea shader seams");
  return {
    level: sea.level,
    slope: sea.rim.slope,
    f0: sea.f0,
    mask: sea.mask,
    shade: sea.shade,
    stone: film,
    pars: fragment.slice(0, main),
    mirror: fragment.slice(mirror, mirrorEnd),
    shore: stacksSurfGlsl(STACKS, sea, film),
    finish: fragment.slice(finish),
  };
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
    textNear: lib.TEXT_NEAR ?? { value: 0 },
    // The horizon's air and the highlight limit (film-light.js), set with the shot's tone.
    seaAir: lib.HORIZON_AIR_UNIFORM ?? { value: new Vector3() },
    babelLimit: lib.HIGHLIGHT_UNIFORM ?? { value: { x: 4, y: 5 } },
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
export function createSea({
  lib,
  clock,
  rendering,
  sea = SEA,
  curtain = null,
  plunge = null,
  sheet = null,
  land = null,
} = {}) {
  const uniforms = sharedUniforms(lib, clock, plunge),
    // Which of the film's parts this sea meets: its stacks, and its own water.
    filmed = filmFits(rendering),
    film = filmed && filmPart("rock");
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
  // The film's sea, behind the page's switch: its module and maps are fetched only with it
  // on, and it stands in this one's place, in this one's light and air (film-water.js).
  // It waits, as the film's stacks do, for the opening's end and for the page's own stone,
  // which its wet stone lies on.
  let water = null,
    waterActive = false,
    disposed = false;
  const fetchWater = () => {
    // Data saver may have come on while the opening ran.
    if (!filmFits(rendering)) return;
    void import("./film-water.js")
      .then(({ createFilmWater }) => {
        if (disposed) return;
        water = createFilmWater({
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
          light: (own, ownUniforms) => lighting(rendering, own, ownUniforms),
        });
        water.setActive(waterActive);
      })
      .catch((error) => {
        globalThis.BabelSite?.sceneDebug && console.warn("film water", error);
      });
  };
  const callOff =
    filmed && filmPart("water")
      ? afterOpening(
          fetchWater,
          () =>
            (land?.stoneHere?.() ?? true) &&
            openingOver(rendering?.renderer?.domElement?.parentNode),
        )
      : null;
  return {
    mesh,
    material,
    setActive(active) {
      waterActive = Boolean(active);
      water?.setActive(waterActive);
    },
    get film() {
      return water?.status ?? null;
    },
    take(state) {
      water?.take(state);
    },
    dispose() {
      disposed = true;
      callOff?.();
      water?.dispose();
      mesh.removeFromParent();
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
// under the sea each stands from; surf: how far its white water reaches; wet: its rock's share of the cliffs'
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

// The falls in the sea's mirror (seaFragment(), its ray Rt from P): a plane across
// their heading halfway from the brink to the plunge (seaSheet, seaFalls), as wide
// as the river and as tall as the cliffs, white water lit from every side.
const fallsMirrorGlsl = (sea = SEA) =>
  `if(seaFalls.w>0.){vec2 fo=mix(seaSheet.xy,seaFalls.xy,.5);float den=dot(Rt.xz,seaSheet.zw),t=den<-1e-3?dot(fo-P.xz,seaSheet.zw)/den:-1.;
if(t>0.){float w=${glsl(sea.mirror)}*sr*t+.3,fc=.85*(1.-smoothstep(seaFalls.z*${glsl(1 / FALLS.plunge)}-w,seaFalls.z*${glsl(1 / FALLS.plunge)}+w,abs(dot(P.xz+Rt.xz*t-fo,vec2(-seaSheet.w,seaSheet.z)))))*(1.-smoothstep(${glsl(1.25 - sea.level)}-w,${glsl(1.25 - sea.level)}+w,Rt.y*t));
ha=mix(ha,vec3(${glsl(FALLS.albedo)}),fc);hn=normalize(mix(hn,vec3(0.,1.,0.),fc));hwet*=1.-fc;hw=max(hw,fc);}}`;
// The stacks in the sea's mirror: each one's waterline section (an ellipse of its
// mean outline), leaning with it, up to its crown, where the reflected ray first
// enters it, its sides torn by the ripples (torn) and thinning with distance, never a ruled edge; in front of the cliffs' face or behind it (face). The stack it meets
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
float qa=max(dot(a,a),1e-6),qb=dot(a,q),d2=max(dot(q,q)-qb*qb/qa,0.),t=-qb/qa-sqrt(max(1.-d2,0.)/qa);
if(t>0.){float w=${glsl(sea.mirror)}*sr*t,y=Rt.y*t,sc=(1.-smoothstep(.62-w/${glsl(Math.min(A, B))},1.22+w/${glsl(Math.min(A, B))},sqrt(d2)+tornBy))*(1.-.55*smoothstep(1.,22.,t))*(1.-smoothstep(${glsl(top - 1.2)}-w,${glsl(top + 0.6)}+w,y))*(t<th?1.:1.-face);
if(sc>bs){vec2 m=a*t+q;bs=sc;by=y;bn=vec2(m.x*${glsl(U[0] / A)}+m.y*${glsl(h[0] / B)},m.x*${glsl(U[1] / A)}+m.y*${glsl(h[1] / B)});}}}`;
  });
  return `float bs=0.,by=0.,tornBy=.5*(seaNoise(P.xz*.8+seaTime*vec2(.09,-.06))-.5)+.3*(seaNoise(P.zx*2.3-seaTime*vec2(.11,.08))-.5);vec2 bn=vec2(1.,0.);${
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
// takes it, and their mirrored light, only with the switch on. mirror: the shaded stone's light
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
if(own)torn*=1.-smoothstep(.3,1.3,d);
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
sf=max(body,max(splash,tail))*mix(.28,1.32,smoothstep(.3,.62,torn));${film ? FILM_CONTACT : ""}}${film ? FILM_CALM : ""}`;
}

// The falls' spray, then a shot's low mist, at a point vW of the cliffs, their stacks or the
// falls: it lies on the land alone, gone 10 units past the fault, where the coast's own air
// (coastAir()) takes over. Needs seaCoast() (coastGlsl()) and the mist's uniforms.
const landMist = (sea = SEA) =>
  `${sprayOver(FALLS, "vW", "vSeaY")}
{float ml=length(vW-cameraPosition);
if(uMist.w>0.)c=mix(c,uMist.rgb,uMist.w*(1.-smoothstep(-2.,10.,-seaCoast(vW.xz)))*smoothstep(55.,190.,ml));}`;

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
  // Feet in from the fault: the plain's soil begins to lie over the shelf, and covers it (STONE_SEAT). Nearer the
  // fault the ground, on its wide cells, may already be falling to the sea.
  soil: Object.freeze([7.4, 9.7]),
  stain: 0.42,
  // The day sun's gold on lit stone; the land's light between and in the breaks of the cloud, and their size in feet.
  gold: Object.freeze([1.13, 1, 0.8]),
  breaks: Object.freeze([0.72, 0.72, 17]),
  // The least light in the land's joints and hollows, a share of the shot's highlight limit.
  floor: 0.0142,
});

// film: with the film's switch on, the stone's maps may stand packed (film-pack.js): both suns'
// greys in one map, a hue as green and blue over red. `rockPack` says so.
function cliffFragment(lib, film = false) {
  const light = (sun, map) =>
      film ? `dot(${map}.rg,vec2(${sun ? "1.-rockPack,rockPack" : "1.,0."}))` : `${map}.r`,
    hue = (map) => (film ? `rockHue(${map})` : `${map}.rgb`);
  return `#define SEA_PI 3.1415927
uniform float seaTime;
uniform vec4 uMist, babelFlash, cliffRiver;
uniform vec2 cliffFlow;
uniform sampler2D rockCoast, rockCoastHue, rockDay, rockDayHue;${film ? "\nuniform float rockPack;\nvec3 rockHue(vec4 h){return rockPack>.5?vec3(1.,h.rg):h.rgb;}" : ""}
uniform sampler2D coastAlbedo;
uniform sampler2D coastDetail;
uniform float coastAlbedoOn, coastDetailOn, rockOn;
uniform mat4 projectionMatrix;
varying vec3 vW, vN, vRock;
varying float vSeam;
varying vec2 vRockUv;
varying vec4 vSlateClip;
varying float vSeaY;
${lib.SLATE_TEXT_GUARD}
${lib.HIGHLIGHT_GLSL}
${ENV_PARS}
${NOISE_GLSL}
${sprayGlsl(FALLS)}
${coastGlsl()}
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
float bank=1.-smoothstep(cliffRiver.w+1.8,cliffRiver.w+4.2,abs((vW.x-cliffRiver.x)*cliffFlow.y-(vW.z-cliffRiver.y)*cliffFlow.x)+tongue);cover=1.-smoothstep(${glsl(ROCK_LOOK.soil[0])},${glsl(ROCK_LOOK.soil[1])},vSeam+tongue*2.8-4.5*bank);
cover=smoothstep(.5-w*2.2,.5+w*2.2,cover+(seaNoise(vRock.xz/.11)-.5)*.55*(1.-smoothstep(25.,70.,l)));
// The shelf's own inner end, and joints no light reaches, lie under the soil.
vec3 flat_=cross(dFdx(vRock),dFdy(vRock));float buried=smoothstep(7.8,8.6,vSeam);
cover*=1.-buried*(1.-smoothstep(.3,.6,abs(flat_.y)/max(length(flat_),1e-9))*smoothstep(.02,.1,dot(c,vec3(.2126,.7152,.0722))));
// Far off, seen along the ground, the sea stands behind this edge and is not drawn yet: there the stone is
// wholly here or not at all, or it would mix with black.
if(l>90.)cover=step(.5,cover);
if(cover<.02)discard;}
float level=smoothstep(.25,.8,N.y)*smoothstep(-4.,-1.5,vRock.y)*smoothstep(-3.,1.,vSeam);
c*=mix(1.,day>.5?${glsl(ROCK_LOOK.top[1])}:${glsl(ROCK_LOOK.top[0])},level)*(1.-${glsl(ROCK_LOOK.stain)}*level*smoothstep(1.5,7.5,inland));
// On the land the page's own scan carries the grain a map cannot hold.
float close=1.-smoothstep(${glsl(ROCK_LOOK.near[0])},${glsl(ROCK_LOOK.near[1])},l);
if(coastAlbedoOn>.5&&close>0.){vec3 dx=dFdx(vRock),dy=dFdy(vRock),a=cross(dx,dy);a=abs(a)/max(length(a),1e-9);ivec3 ma=a.x>a.y&&a.x>a.z?ivec3(0,1,2):a.y>a.z?ivec3(1,2,0):ivec3(2,0,1);
vec2 p=vec2(vRock[ma.y],vRock[ma.z])/${glsl(COAST_DETAIL.tile)},px=vec2(dx[ma.y],dx[ma.z])/${glsl(COAST_DETAIL.tile)},py=vec2(dy[ma.y],dy[ma.z])/${glsl(COAST_DETAIL.tile)};
c*=mix(vec3(1.),clamp(rockScan(p,px,py),vec3(.5),vec3(1.8)),${glsl(ROCK_LOOK.grain)}*close*(1.-.6*b));
if(coastDetailOn>.5){vec2 g=textureGrad(coastDetail,p,px,py).rg*2.-1.;vec3 t=vec3(0.);t[ma.y]=g.x;t[ma.z]=g.y;c*=clamp(1.+mix(${glsl(ROCK_LOOK.relief[0])}*smoothstep(.3,.7,s),${glsl(ROCK_LOOK.relief[1])},day)*close*(1.-.6*b)*dot(t,normalize(seaKey.xyz)+vec3(0.,.4,0.)),.55,1.6);}}
// The swell wets the foot as it rises and drains back between crests.
float hs=vW.y-vSeaY;
if(hs<4.){float line=.8+.35*sin(seaTime*.55+vW.x*.21+vW.z*.17)+.5*(seaNoise(vec2(vW.x*1.9+vW.z*1.3,vW.y*.7))-.5)+.22*(seaNoise(vec2(vW.x*6.1-vW.z*4.7,vW.y*2.3))-.5);c*=1.-.34*(1.-smoothstep(line-.12,line+.16,hs));}
c*=1.+babelFlash.x*(1.-b)*2.5;
// The evening's own gold on what the low sun reaches, and broad breaks of cloud over the land.
if(day>.5){float lit=smoothstep(.12,.6,dot(c,vec3(.2126,.7152,.0722)));c*=mix(vec3(1.),${glslVec(...ROCK_LOOK.gold)},lit);
c*=mix(1.,${glsl(ROCK_LOOK.breaks[0])}+${glsl(ROCK_LOOK.breaks[1])}*smoothstep(.36,.64,seaNoise(vW.xz/${glsl(ROCK_LOOK.breaks[2])}+3.7)),smoothstep(-4.,1.,vSeam)*(1.-b));}
if(day<.5){float land=smoothstep(-3.,1.,vSeam);
if(land*rockOn>0.){float wide=texture2D(rockCoast,vRockUv,bias+2.6).r,y=dot(c,vec3(.2126,.7152,.0722));wide*=wide;
c=mix(c,c*pow(clamp((s+.012)/(wide+.012),.35,2.4),${glsl(ROCK_LOOK.land.edge)})*pow(clamp(y/${glsl(ROCK_LOOK.land.pivot)},.2,1.),${glsl(ROCK_LOOK.land.part)})*pow(max(y/${glsl(ROCK_LOOK.land.lit)},1.),-.7),land*(1.-.6*b));}
c*=pow(max(dot(c,vec3(.2126,.7152,.0722))*${glsl(ROCK_LOOK.exposure)},1e-4),${glsl(ROCK_LOOK.contrast[0] / ROCK_LOOK.contrast[1] - 1)});
float y0=max(cameraPosition.y-vSeaY,0.),y1=max(hs,0.),dh=y0-y1;dh=abs(dh)<.05?.05:dh;
float tau=l*${glsl(ROCK_LOOK.air[0])}+${glsl(ROCK_LOOK.air[1] * ROCK_LOOK.air[2])}*l*(exp(-y1/${glsl(ROCK_LOOK.air[2])})-exp(-y0/${glsl(ROCK_LOOK.air[2])}))/dh;
tau*=1.-${glsl(ROCK_LOOK.airFoot[0])}*exp(-y1*y1/${glsl(ROCK_LOOK.airFoot[1] ** 2)});
c=mix(c,${glslVec(...ROCK_LOOK.airColour)}+${glslVec(...ROCK_LOOK.airSun)}*pow(max(-dot(E,seaKey),0.),40.),1.-exp(-tau));}
// The river's last run over the shelf to the lip (riverFalls(): lip xz, half-width; flow), dark fast
// water whitening at the lip, across the whole shelf (inland of it the terrain paints the river).
if(cliffRiver.w>0.&&N.y>.35&&vRock.y>-2.7){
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
function withSeam(geometry) {
  const p = geometry.attributes.position,
    seam = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) seam[i] = coastDistance(p.getX(i), p.getZ(i));
  geometry.setAttribute("seam", new BufferAttribute(seam, 1));
  return geometry;
}

// With the film's switch on, the page's own stacks can leave its one mesh to the film's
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
  return geometry;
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
  groundMaterial = null,
  drop = null,
  plunge = null,
} = {}) {
  const uniforms = sharedUniforms(lib, clock, plunge),
    tier = rendering?.assetTier ?? rendering?.tier ?? "high";
  for (const name of ["rockCoast", "rockCoastHue", "rockDay", "rockDayHue"])
    uniforms[name] = { value: null };
  const filmed = filmPart("rock") && filmFits(rendering);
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
vec4 w=modelMatrix*vec4(position,1.);
vW=w.xyz;vRock=position;vSeam=seam;vRockUv=uv;vN=normalize(mat3(modelMatrix)*normal);vSeaY=modelMatrix[3].y+${glsl(SEA.level)};
gl_Position=projectionMatrix*viewMatrix*w;
vSlateClip=gl_Position;
}`,
    // (The film's water takes the painted river's width away, film-water.js, but the banks keep
    // their stone: their width is written in.)
    fragmentShader:
      filmPart("water") && filmFits(rendering)
        ? cliffFragment(lib, filmed).replaceAll(
            "cliffRiver.w+",
            `${glsl(uniforms.cliffRiver.value.w)}+`,
          )
        : cliffFragment(lib, filmed),
    extensions: { derivatives: true },
  });
  const update = lighting(rendering, material, uniforms);
  // The stacks, the cliff and its shelf are one mesh (coast-rock.js); a stub
  // holds its place, and links its program, until the stone is here.
  const stand = { visible: true },
    own = filmed ? (geometry) => stacksLast(withSeam(geometry), stand) : withSeam,
    mesh = new Mesh(own(coastRockStub()), material);
  // After the ground, which shows through the shelf's inland edge.
  mesh.renderOrder = 0.1;
  mesh.name = "estate-cliff";
  // The rock casts the moon's shadow; its own shader reads it back (seaShadow()).
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.onBeforeRender = update;
  let stoneMaps = null;
  const rock = createCoastRock({
    tier,
    apply({ geometry, maps }) {
      if (filmed) stoneMaps = maps;
      mesh.geometry.dispose();
      mesh.geometry = own(geometry);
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
  // fetched only with it on, once the opening is over and the page's own stone is here (on a slow
  // line they would hold it up, and the tour its coast), whatever shot is on (the shore may
  // not be drawn for another twenty seconds), and stand in the coast's shots (film-rock.js).
  let film = null,
    filmActive = false,
    disposed = false;
  const fetchFilm = () => {
    // Data saver may have come on while the opening ran.
    if (!filmFits(rendering)) return;
    void import("./film-rock.js")
      .then(({ createFilmRock }) => {
        if (disposed) return;
        film = createFilmRock({
          tier: rendering?.assetTier ?? rendering?.tier ?? "high",
          uniforms,
          glsl: {
            level: SEA.level,
            pars: `${lib.SLATE_TEXT_GUARD}\n${lib.HIGHLIGHT_GLSL}\n${ENV_PARS}\n${NOISE_GLSL}\n${sprayGlsl(FALLS)}\n${coastGlsl()}\n${surgeGlsl()}\n${filmLapGlsl()}\n${filmTideGlsl()}`,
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
      .catch(() => {});
  };
  const callOff = filmed
    ? afterOpening(
        fetchFilm,
        () => rock.ready && openingOver(rendering?.renderer?.domElement?.parentNode),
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
// The falls' and the fault's own evening sun: azimuth 24, height 14 degrees. It keeps the shared
// key's bearing, lower, so its warm light rakes the rock and the shadows lie long, in the same
// evening as the shots that show the sun. It stands behind or above the lens, never in frame.
const COAST_SUN = Object.freeze({ at: Object.freeze([0.886, 0.242, 0.395]) });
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
    sun: COAST_SUN,
    light: Object.freeze({ ...COAST_LOOK.light, key: 2.4 }),
    look: Object.freeze({
      tone: Object.freeze([1.3, 1.75, 0.3]),
      ambient: 0.26,
      hemisphere: 0.45,
    }),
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
    sun: COAST_SUN,
    // The low sun only rakes its wide flat plain: the full key keeps the mud golden.
    light: Object.freeze({ ...COAST_LOOK.light, key: 2.4, fill: 0.35 }),
    // A little under the night's exposure: the sunlit clifftop lies behind the name.
    look: Object.freeze({
      tone: Object.freeze([0.72, 1.75, 0.3]),
      ambient: 0.24,
      hemisphere: 0.42,
    }),
    after: "Root and lantern",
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
// how much of the moon it carries toward an eye looking into the light.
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
    drops: Object.freeze([500, 180]),
    mist: Object.freeze([260, 100]),
    up: Object.freeze([4, 15]),
    out: Object.freeze([1, 6]),
    spread: 1.2,
    drag: 0.9,
    life: Object.freeze([0.8, 1.8, 3, 6]),
    size: Object.freeze([0.02, 0.06, 1, 4]),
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
    // The inland edge of the shelf's rock at along-shore s, which the river's
    // last run leaves: its distance inland of the fault, its height over the land.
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
  geometry.userData.falls = { across, ring, rows, run: falls.run };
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
${lib.HIGHLIGHT_GLSL}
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
// Its sides turn away into shade, so the sheet reads rounded, not cut from paper.
c*=mix(.4,1.,1.-smoothstep(.55,1.,a));
${landMist()}
c=coastAir(filmLimit(c,mix(babelLimit.x,babelLimit.y,max(white,clamp(foam,0.,1.)))),vW,vSeaY,1.-${glsl(SEA.shade)}*b,0.);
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
    half: drop.lip[2],
    splash: splash.points,
    dispose() {
      splash.dispose();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
