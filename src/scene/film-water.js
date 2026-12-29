import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  DataTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  RGFormat,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  SrcAlphaFactor,
  Texture,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGLArrayRenderTarget,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import { createBake, createSheet, shrinkLayers } from "./film-bake.js";
import { FAULT, FAULT_BAKE } from "./film-fault.js";
import { RIVER, RIVER_BAKE, WIND_LAYER, WIND_MAP } from "./film-river.js";
import { createPlain, glsl, plainSteps, plainTiles, vec } from "./film-plain.js";
import {
  beachColour,
  beachFloor,
  beachFragment,
  beachSteps,
  beachVertex,
  poolGlsl,
  BEACH,
  bedGlsl,
  PAIR,
  PAIR_SLOPES,
  readBeach,
  shoreFragment,
} from "./film-beach.js";
import {
  FROTH,
  FROTH_CREST,
  FROTH_LAYER,
  FRONTS,
  frontsGlsl,
  frothLitGlsl,
  laceCover,
  laceGlsl,
  frothTileGlsl,
  rollerGlsl,
  traceGlsl,
} from "./film-froth.js";
import {
  RUNOFF,
  createSplashes,
  drainFragment,
  drainSteps,
  drainVertex,
  drainsAt,
  splashMaps,
} from "./film-splash.js";
import { createLeap, LEAP } from "./film-drops.js";
import {
  fallsSteps,
  footFragment,
  footGeometry,
  footVertex,
  landingGlsl,
  landingLeap,
  BLOCKS,
  lipBlockGlsl,
  lipBlockSteps,
  setBackSteps,
  wetStoneFragment,
  wetStoneVertex,
  wideFallFragment,
  wideFallVertex,
  wideLip,
} from "./film-falls.js";

// The film's sea (?film=water): real moving water in every shot that sees the sea, for the
// high tier. Three things make its shape, all on the page's own sea clock:
// - the open swell, eight long waves arriving in sets, and a few of their crests that rear,
//   lean and spill (SWELL, BREAK);
// - the bay, a shallow-water run of that same swell over the bay's own floor and round its
//   rocks, kept as small moving pictures (images/film/water-*.webp, BAY): waves that steepen,
//   break, run up the stone and drain;
// - the wind's sea, three seamless patches summed on the card each frame from true wave
//   speeds (WIND), so it never repeats in time.
// The mesh is a grid laid on the screen, not on the sea: every part of the picture gets the
// same share of its points, near water or far (seaGrid(), the vertex shader).
const urls =
  typeof __BABEL_FILM_WATER_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_FILM_WATER_URLS__)
    : new Proxy({}, { get: (_, file) => `/images/film/${String(file)}` });

const RAD = Math.PI / 180;
// The bay's frame: s along the shore, n out to sea, as the coast's own (ocean.js COAST).
const [NX, NZ] = [Math.cos(60 * RAD), Math.sin(60 * RAD)];
const [TX, TZ] = [-NZ, NX];

// Each wave of the swell: height, wave number, speed, heading (along, out), phase. The bay's
// run was made from these same waves, so its pictures and the open sea meet.
export const SWELL = Object.freeze(
  [
    [0.442, 0.05076699, 1.04719755, 0.20791169, -0.9781476, 0.57476986],
    [0.425, 0.0672256, 1.30899694, 0.08715574, -0.9961947, 5.05752124],
    [0.289, 0.05076699, 1.04719755, 0.27563736, -0.9612617, 5.12689651],
    [0.255, 0.0672256, 1.30899694, 0.15643447, -0.98768834, 3.57179067],
    [0.221, 0.05076699, 1.04719755, 0.01745241, -0.9998477, 4.24037261],
    [0.153, 0.08679249, 1.57079633, 0.32556815, -0.94551858, 0.71671665],
    [0.1105, 0.11054727, 1.83259571, 0.06975647, -0.99756405, 4.93102587],
    [0.0765, 0.13940988, 2.0943951, 0.40673664, -0.91354546, 5.77303508],
  ].map(Object.freeze),
);
// box: the pictures' least s and n and their extent; loop: seconds; cells of the sheet.
export const BAY = Object.freeze({
  box: Object.freeze([-135, 78, 192, 156]),
  loop: 24,
  rate: 4,
  columns: 12,
  rows: 8,
  // The pictures' edges blend into the open swell over this far.
  edge: 22,
  // The level: (v - .4) * 6; the speeds: v's distance from .5, squared, times 14; the floor.
  level: Object.freeze([0.4, 6]),
  speed: 14,
  floor: Object.freeze([-12, 16]),
});
// The wind's sea: each patch's width, its longest and shortest wave, the slope it carries,
// how far it turns from the swell's heading, how wide its headings spread, and its chop
// (how far crests gather). The last keeps its own quick pace on the coast's slowed clock.
export const WIND = Object.freeze({
  size: 256,
  waves: 72,
  patches: Object.freeze([
    Object.freeze({ width: 163, waves: [62, 7], slope: 0.12, turn: -14, spread: 50, chop: 1.15 }),
    Object.freeze({ width: 31.7, waves: [8.4, 1.2], slope: 0.125, turn: 26, spread: 64, chop: 1 }),
    Object.freeze({ width: 5.9, waves: [1.6, 0.3], slope: 0.07, turn: -37, spread: 80, chop: 0.6 }),
  ]),
});
// Spilling crests out at sea: how wide a run of crest is, how far it travels while it breaks,
// the share of them that do, how high it rears and how far it leans.
// bay: how much of its own height a front in the bay rears by as it breaks.
export const BREAK = Object.freeze({
  wide: 84,
  run: 118,
  share: 0.6,
  rear: 2,
  lean: 2.8,
  bay: 1.05,
});
export const FILM_WATER = Object.freeze({
  timeoutMs: 30000,
  // How long its programs may take to link before it lands without them.
  linkMs: 60000,
  // How long its own building may hold a frame before it waits for the next.
  sliceMs: 3,
  maxBytes: 640 * 1024,
  grid: Object.freeze([336, 264]),
  files: Object.freeze([
    "level",
    "inshore",
    "along",
    "floor",
    "foam",
    "froth",
    "crest",
    "fronts",
    "plain",
    "beach-sand",
    "beach-ground",
    "beach-grit",
    "beach-grain",
    "beach-lay",
    "bay-sand",
    "beach-wash",
    "beach-dry",
    "falls",
    "splash",
    "river",
    "river-foam",
    "fault",
    "burst",
    "drain",
  ]),
  // The sand's own points (film-beach.js readBeach()).
  mesh: "beach",
  // Pictures of two grey planes, one above the other: each becomes one map the card can shrink.
  pairs: Object.freeze([
    "beach-ground",
    "beach-grain",
    "beach-grit",
    "falls",
    "splash",
    "river-foam",
  ]),
  // What a foot of this water takes; what its depth gives back; its bed; its lit crests.
  absorb: Object.freeze([0.1, 0.084, 0.088]),
  bed: Object.freeze([0.03, 0.036, 0.032]),
  deep: Object.freeze([0.016, 0.031, 0.034]),
  glow: Object.freeze([0.62, 0.6, 0.42]),
  sky: 1.05,
  // How far up the coast's water looks for its sky: past the low band the haze burns orange.
  lift: 0.12,
  // How much of that sky it keeps, near and far (the owner's coast: a dark violet sea).
  dusk: Object.freeze([Object.freeze([0.2, 0.2, 0.37]), Object.freeze([0.3, 0.3, 0.54])]),
});

// The wind's waves for a patch: whole waves across its width, so it tiles; slopes as a calm
// evening's breeze lays them. Returns rows of [x, y whole waves, height, speed].
export function windWaves(patch, count = WIND.waves, seed = 1) {
  let state = (seed * 2654435761) >>> 0;
  const random = () => {
      state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
      return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
    },
    normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()),
    [long, short] = patch.waves,
    seen = new Set(),
    list = [];
  for (let tries = 0; list.length < count && tries < count * 40; tries++) {
    const k = (2 * Math.PI) / (long * (short / long) ** ((list.length + random()) / count)),
      a = normal() * patch.spread * RAD,
      n = [Math.cos(a), Math.sin(a)].map((d) => Math.round((d * k * patch.width) / (2 * Math.PI)));
    if ((!n[0] && !n[1]) || seen.has(n.join())) continue;
    seen.add(n.join());
    const real = (Math.hypot(...n) * 2 * Math.PI) / patch.width,
      rough = Math.sqrt(-Math.log(1 - 0.98 * random()));
    list.push({
      n,
      k: real,
      height: (patch.slope * rough * Math.sqrt(2 / count)) / real,
      // Gravity's pull, and the skin's on the smallest.
      speed: Math.sqrt(32.2 * real + 0.0026 * real ** 3),
      phase: random() * 2 * Math.PI,
    });
  }
  return list;
}

// A grid over the unit square, its rows running from the picture's foot to the horizon.
export function seaGrid([columns, rows] = FILM_WATER.grid) {
  const position = new Float32Array((columns + 1) * (rows + 1) * 3),
    index = new Uint32Array(columns * rows * 6);
  let i = 0;
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= columns; c++) {
      position[i++] = (c / columns) * 2 - 1;
      position[i++] = r / rows;
      i++;
    }
  i = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c,
        b = a + columns + 1;
      index.set([a, a + 1, b, a + 1, b + 1, b], i);
      i += 6;
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

const HEAD = `precision highp float;precision highp sampler2D;in vec2 vUv;`;

// One patch of the wind's sea: how far each place moves (x, up, z), or its slope, the
// slope's square (so a far pixel knows how rough the water under it is) and how far the
// surface gathers there. (One picture a shader: film-bake.js.)
const windFragment = (patch, move) => {
  const a =
      Math.atan2(SWELL[0][3] * TZ + SWELL[0][4] * NZ, SWELL[0][3] * TX + SWELL[0][4] * NX) +
      patch.turn * RAD,
    [c, s] = [Math.cos(a), Math.sin(a)];
  return `${HEAD}
out vec4 o;uniform sampler2D wWaves;uniform float wRow;
void main(){
vec3 m=vec3(0.);vec2 g=vec2(0.);vec3 j=vec3(0.);
for(int i=0;i<${WIND.waves};i++){vec4 w=texelFetch(wWaves,ivec2(i,int(wRow)),0);
float t=6.2831853*dot(w.xy,vUv)+w.w,k=${glsl((2 * Math.PI) / patch.width)}*length(w.xy),S=sin(t),C=cos(t);
vec2 d=mat2(${glsl(c)},${glsl(s)},${glsl(-s)},${glsl(c)})*normalize(w.xy);
m+=vec3(-d.x*S,C,-d.y*S)*w.z;g-=d*k*w.z*S;j-=vec3(d*d,d.x*d.y)*k*w.z*C;}
j*=${glsl(patch.chop)};m.xz*=${glsl(patch.chop)};
${move ? "o=vec4(m,1.);" : "float J=(1.+j.x)*(1.+j.y)-j.z*j.z;g/=max(1.+j.xy,.4);o=vec4(g,dot(g,g),J);"}}`;
};
// The patch a place at p (world x, z) falls on, turned as its waves are.
const patchUv = (patch, p) => {
  const a =
      Math.atan2(SWELL[0][3] * TZ + SWELL[0][4] * NZ, SWELL[0][3] * TX + SWELL[0][4] * NX) +
      patch.turn * RAD,
    [c, s] = [Math.cos(a), Math.sin(a)];
  return `(mat2(${glsl(c)},${glsl(-s)},${glsl(s)},${glsl(c)})*(${p})/${glsl(patch.width)})`;
};

// How many of the bay's pictures back each place looks for the foam that has come to it.
const TRAIL = 14;
// The bay at this instant, from the two pictures about it: each moved along with its waves
// to the instant between, so a breaking front slides on and never fades across. Its three pictures:
// a, the level, the fronts' trace and the bed; b, the flow; c, the slope and how high it stood.
// The level and the trace cost the most and two of the three hold them: "trace" works them out once.
const bayFragment = (picture) => {
  const { box, columns, rows, level, speed, floor, rate } = BAY,
    [, , along, out] = box,
    known = "vec4 known=texelFetch(wTrace,ivec2(gl_FragCoord.xy),0);",
    // How steeply the water climbs.
    climb = `float e1=at(p+vec2(1.,0.),go,f,i),e2=at(p-vec2(1.,0.),go,f,i),e3=at(p+vec2(0.,1.),go,f,i),e4=at(p-vec2(0.,1.),go,f,i);
vec2 grad=vec2(e1-e2,e3-e4)*.5;`,
    own = {
      trace: `vec3 drawn=bed<2.2?traced(p,wFrame):vec3(0.);
o=vec4(at(p,go,f,i),drawn.zxy);`,
      a: `${known}
o=vec4(known.xyz,bed);`,
      // (Toward where it runs: a front.)
      b: `${climb}
vec2 u=mix(flow(p,i),flow(p,i+1.),f),way=vec2(-u.y,u.x);float pace=length(way);
float front=max(-dot(grad,way/max(pace,.05)),0.)*smoothstep(.6,2.2,pace);
o=vec4(${glsl(TX)}*u.x-${glsl(NX)}*u.y,${glsl(TZ)}*u.x-${glsl(NZ)}*u.y,front,pace);`,
      // How high the water has stood here of late, falling as it drains.
      c: `${known}${climb}
float high=known.x;for(int k=0;k<${TRAIL};k++){float j=floor(wFrame-.5-float(k));high=max(high,plain(wLevel,p,j)*${glsl(level[1])}-${glsl(level[0] * level[1])}-(float(k)+.5)*${glsl(0.42 / rate)});}
o=vec4(${vec([NX, NZ])}*grad.x+${vec([TX, TZ])}*grad.y,high,known.w);`,
    }[picture];
  return `${HEAD}
out vec4 o;uniform sampler2D wLevel,wInshore,wAlong,wFloor,wTrace;uniform float wFrame;
// A smooth cubic read of a picture's cell: 8-bit steps never show in a mirror.
vec4 cell(vec2 p,float f){p=clamp(p,vec2(1.5),vec2(${glsl(out - 1.5)},${glsl(along - 1.5)}));f=mod(f,${glsl(columns * rows)});
return vec4(p+vec2(mod(f,${glsl(columns)}),floor(f/${glsl(columns)}))*vec2(${glsl(out)},${glsl(along)}),0.,0.);}
const vec2 SIZE=${vec([out * columns, along * rows])};
float smoothRead(sampler2D t,vec2 p,float f){
p=clamp(p,vec2(2.5),vec2(${glsl(out - 2.5)},${glsl(along - 2.5)}))-.5;vec2 i=floor(p),x=p-i,x2=x*x,x3=x2*x;
vec2 w0=(1.-3.*x+3.*x2-x3)/6.,w1=(4.-6.*x2+3.*x3)/6.,w3=x3/6.,w2=1.-w0-w1-w3,s0=w0+w1,s1=w2+w3,a=i-.5+w1/s0,b=i+1.5+w3/s1;
vec2 o=cell(vec2(20.),f).xy-20.+.5;a=(a+o+.0)/SIZE;b=(b+o)/SIZE;
return s0.y*(s0.x*texture(t,a).r+s1.x*texture(t,vec2(b.x,a.y)).r)+s1.y*(s0.x*texture(t,vec2(a.x,b.y)).r+s1.x*texture(t,b).r);}
float plain(sampler2D t,vec2 p,float f){return texture(t,cell(p,f).xy/SIZE).r;}
vec2 flow(vec2 p,float f){vec2 v=vec2(smoothRead(wAlong,p,f),smoothRead(wInshore,p,f))*2.-1.;return sign(v)*v*v*${glsl(speed)};}
float at(vec2 p,vec2 go,float f,float i){return mix(smoothRead(wLevel,p-go*f,i),smoothRead(wLevel,p+go*(1.-f),i+1.),f)*${glsl(level[1])}-${glsl(level[0] * level[1])};}
${traceGlsl}
void main(){
vec2 p=vUv*${vec([out, along])};float i=floor(wFrame),f=wFrame-i;
float bed=texture(wFloor,vUv).r*${glsl(floor[1])}${floor[0] < 0 ? "-" : "+"}${glsl(Math.abs(floor[0]))};
// Waves run in toward the shore (n falls), as fast as the water is deep.
float run=sqrt(32.2*clamp(-bed,.6,12.))/${glsl(rate)};vec2 go=vec2(-run,.15*run);
${own}}`;
};

// The foam's map: its rank (a cover A whitens the A highest share), its relief as a slope, its height.
const FOAM = `${HEAD}
out vec4 o;uniform sampler2D wTile;
float at(vec2 u,float k){return texture(wTile,vec2(fract(u.x),(clamp(fract(u.y),.001,.999)+k)*.5)).r;}
void main(){const float d=1./512.;vec2 g=vec2(at(vUv+vec2(d,0.),1.)-at(vUv-vec2(d,0.),1.),at(vUv+vec2(0.,d),1.)-at(vUv-vec2(0.,d),1.));
o=vec4(at(vUv,0.),clamp(g*1.6+.5,0.,1.),at(vUv,1.));}`;
// The large water at p (world x, z), shared by the mesh and its shading: seaBig() moves the
// place and returns (move, height above still water) and `crest`, how far it rears.
const bigGlsl = () => {
  const [s0, n0, ds, dn] = BAY.box,
    [, k0, w0] = SWELL[0],
    head = [SWELL[0][3] * TX + SWELL[0][4] * NX, SWELL[0][3] * TZ + SWELL[0][4] * NZ],
    speed = w0 / k0;
  return `uniform sampler2D wBayA,wBayB,wBayC,wShore;
${frontsGlsl}${rollerGlsl}${frothTileGlsl}uniform vec4 wBeach;uniform vec4 wSwell[${SWELL.length + 3}];uniform vec2 wCount;
vec2 bayAt(vec2 p){return vec2((dot(p,${vec([NX, NZ])})-${glsl(n0)})/${glsl(dn)},(dot(p,${vec([TX, TZ])})+${glsl(-s0)})/${glsl(ds)});}
// How far a place is the bay's: 1 inside its pictures, 0 in the open sea.
float bayShare(vec2 uv){vec2 q=uv*${vec([dn, ds])},e=min(q,${vec([dn, ds])}-q);e.x=min(${glsl(dn)}-q.x,60.);return smoothstep(1.,${glsl(BAY.edge)},min(e.x,e.y));}
float wHash(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
// The spilling crests: where p stands about the swell's first wave (x: feet ahead of its
// crest, y: how hard that crest is breaking here, z: seconds since it passed).
vec3 seaBreak(vec2 p){float t=wSwell[0].w+dot(wSwell[0].xy,p)-1.5707963,n=floor((t-.35)/6.2831853)+1.,x=(t-n*6.2831853)/${glsl(k0)};
float a=dot(p,${vec([-head[1], head[0]])}),b=dot(p,${vec(head)}),id=n+wCount.x,row=wHash(vec3(id,3.7,1.3)),j=a/${glsl(BREAK.wide)}+row,m=b/${glsl(BREAK.run)}+wHash(vec3(floor(j),id,7.1));
float on=step(1.-${glsl(BREAK.share)},wHash(vec3(floor(j),floor(m),id+.5))),u=fract(j),v=fract(m);
float width=sin(3.14159*u);width*=width;
return vec3(x,on*smoothstep(.05,.8,width)*smoothstep(0.,.3,v)*(1.-smoothstep(.62,1.,v)),max(-x,0.)/${glsl(speed)});}
// The beach's own square, and how far its run-up stands in for the bay's level at a depth there.
vec2 shoreUv(vec2 p){return (vec2(dot(p,${vec([TX, TZ])}),dot(p,${vec([NX, NZ])}))-wBeach.xy)/max(wBeach.z,1.);}
float shoreOwns(vec2 q,float depth){q=smoothstep(vec2(0.),vec2(.06,.02),q)*(1.-smoothstep(vec2(.94,.90),vec2(1.),q));return q.x*q.y*(1.-smoothstep(.55,.92,depth));}
// How far a front of the bay rears here (x), and leans (y), for how steeply it climbs.
vec2 bayRear(float front){return clamp(vec2(smoothstep(.08,.36,front)*2.2,smoothstep(.16,.42,front)*1.8),0.,1.);}
// The heap a front pushes before it, with the froth's own lumps on it (feet).
float heapAt(vec4 roll,vec2 q){if(roll.w<=0.)return 0.;vec2 u=q/${glsl(FROTH.tile)};float near=exp(-roll.x/7.);near*=clamp(.85+1.7*frothLump(q/7.7+3.),.15,1.6);
// (Broad lumps and small by turns: of one size they stood along the crest as a row of knobs.)
float lump=mix(textureLod(wFroth,vec3(u,0.),3.4).z,textureLod(wFroth,vec3(u*.43+.21,0.),2.6).z,smoothstep(-.14,.16,frothLump(q/9.1+17.)));return roll.w*(.52+2.1*near*(lump*.8-.25)+.35*near*(textureLod(wFroth,vec3(u*1.7+.37,0.),3.4).z*.8-.25));}
// slope: the open sea's alone (the bay's own comes from its pictures, by the pixel).
// rowsWide: 1 where the grid's rows stand wider apart than that heap: it would climb them in even teeth, and lies lower.
float rowsWide=0.;
vec4 seaBig(vec2 p,out float crest,out vec2 slope){
vec2 uv=bayAt(p);float in_=bayShare(uv),h=0.;vec2 mv=vec2(0.);crest=0.;slope=vec2(0.);
if(in_<1.){
for(int i=0;i<${SWELL.length + 3};i++){float t=dot(wSwell[i].xy,p)+wSwell[i].w,c=cos(t);h+=wSwell[i].z*sin(t);mv+=normalize(wSwell[i].xy)*wSwell[i].z*c;slope+=wSwell[i].xy*wSwell[i].z*c;}
vec3 q=seaBreak(p);float k=q.y*smoothstep(.1,1.,h)*(1.-in_);
float side=q.x>0.?9.:110.,ridge=exp(-q.x*q.x/side);
h+=k*${glsl(BREAK.rear)}*ridge;slope-=${vec(head)}*k*${glsl(BREAK.rear)}*ridge*2.*q.x/side;slope*=1.-in_;
mv+=${vec(head)}*k*${glsl(BREAK.lean)}*exp(-(q.x-.4)*(q.x-.4)/14.);crest=k*ridge*1.4;
}
if(in_>0.){vec4 a=textureLod(wBayA,uv,0.),b=textureLod(wBayB,uv,1.6);float mean=textureLod(wBayA,uv,4.).x,hi=max(textureLod(wBayA,uv,2.).x-mean,0.);
vec2 k=bayRear(b.z),way=b.xy/max(length(b.xy),.05),come,sn=vec2(dot(p,${vec([TX, TZ])}),dot(p,${vec([NX, NZ])}));vec4 roll=rollerAt(sn,uv*${vec([dn, ds])},come);float heap=heapAt(roll,sn-come)*(1.-.8*rowsWide);
h=mix(h,a.x+k.x*hi*${glsl(BREAK.bay)}+heap,in_);mv=mix(mv,way*k.y*.75*hi*(1.+.25*hi),in_);crest=max(crest,in_*(k.x*hi+.35*hi));
if(wBeach.z>0.){vec2 q=shoreUv(p);if(all(greaterThan(q,vec2(0.)))&&all(lessThan(q,vec2(1.)))){vec4 w=textureLod(wShore,q,0.);float own=shoreOwns(q,w.x)*in_;h=mix(h,w.w+w.x+heap*smoothstep(.0,.35,w.x)*.8,own);mv*=1.-own;crest*=1.-own;}}}
return vec4(mv.x,h,mv.y,in_);}`;
};

export const shoalGlsl = `// One set of the ripples below. (Called twice, for in a loop the compiler warns that a map may be read at a wrong size.)
void shoalSet(vec2 p,vec2 flow,float x,inout vec2 g,inout float v){float j=floor(x),h=x-j,m=1.-abs(2.*h-1.);vec2 q=p-flow*(h-.5)*1.1+vec2(3.7,8.1)*j;
vec4 a=texture(wWind,vec3(mat2(.8,.6,-.6,.8)*q/5.2,${WIND_LAYER.slopeC}.),1.2),b=texture(wWind,vec3(mat2(.28,.96,-.96,.28)*q/2.3,${WIND_LAYER.slopeC}.),1.);
g+=m*(a.xy*mat2(.8,-.6,.6,.8)*2.3+b.xy*mat2(.28,-.96,.96,.28)*1.0);v+=m*(max(a.z-dot(a.xy,a.xy),0.)*.9+max(b.z-dot(b.xy,b.xy),0.)*.16);}
// The clear water between the surf and the sand. Its own small ripples run with the current, two sets that take turns; each
// sheet that slides back runs smooth and thin, and the sky lies on it. Returns (slope, how rough, how much more sky it shows).
vec4 shoalAt(vec2 p,float depth,vec2 flow,float t){
float thin=(1.-smoothstep(.7,2.6,depth))*smoothstep(.0,.05,depth);if(thin<=0.)return vec4(0.);
float quick=length(flow);flow*=min(1.,5./max(quick,.01));float out_=smoothstep(.4,3.,dot(flow,${vec([NX, NZ])}));
vec2 g=vec2(0.);float v=0.;
shoalSet(p,flow,t/1.7,g,v);shoalSet(p,flow,t/1.7+.5,g,v);
float k=thin*mix(1.,.45,out_)*mix(.6,1.25,smoothstep(.5,4.,quick));
g*=k;return vec4(g/(1.+3.2*length(g)),v*k*k*.6,thin*(.4+4.5*out_*smoothstep(-.03,.05,g.x+g.y)));}
// Sun drawn into threads on the bed by the ripples over it, and the ripples' own shadows.
float shoalNet(vec2 q,float depth,float t){float k=smoothstep(.03,.30,depth)*(1.-smoothstep(1.2,3.5,depth));if(k<=0.)return 1.;
float a=texture(wWind,vec3((q+vec2(t*.13,-t*.09))/3.3,${WIND_LAYER.slopeC}.)).w,b=texture(wWind,vec3(mat2(.6,.8,-.8,.6)*(q-vec2(t*.10,t*.12))/5.1,${WIND_LAYER.slopeC}.)).w;
return mix(1.,.52+.48*pow(clamp(1.-3.2*((a+b)*.5-1.),0.,1.9),2.),k);}
`;
export function filmSeaVertex({ level, slope }) {
  const [a, b] = WIND.patches;
  return `uniform float coastStudy;uniform vec3 seaKey;${WIND_MAP}
varying vec3 vSeaW;varying vec4 vSlateClip,vBig;varying vec2 vP;varying float vSeaY;
${bigGlsl()}
vec3 place(vec2 p,vec3 mv,float y0){return vec3(p.x+mv.x,y0+mv.y,p.y+mv.z);}
void main(){
float y0=modelMatrix[3].y+${glsl(level)};
// This point's ray, by its place on the screen: rows part the picture from a little under
// its foot to the horizon evenly, whatever way the lens looks.
vec3 up=viewMatrix[1].xyz;float sx=1./projectionMatrix[0][0],sy=1./projectionMatrix[1][1];
float xv=(position.x*1.12+projectionMatrix[2][0])*sx;
float yh=(up.z-up.x*xv-${glsl(slope)}*sqrt(1.+xv*xv))/up.y,lo=(-1.3+projectionMatrix[2][1])*sy,hi=min(yh,(1.15+projectionMatrix[2][1])*sy);
float v=position.y,yv=mix(lo,hi,v);
vec3 d=vec3(xv,yv,-1.)*mat3(viewMatrix);
float h=max(cameraPosition.y-y0,.5),t=h/max(-d.y,1e-5);
vec2 p=cameraPosition.xz+d.xz*t;
// How far apart the grid's rows stand here.
float gap=t/max(-d.y,1e-5)*(hi-lo)/${glsl(FILM_WATER.grid[1])},wide=t*sx*2.24/${glsl(FILM_WATER.grid[0])};
rowsWide=smoothstep(.3,.75,gap)*smoothstep(.1,.24,seaKey.y);rollFine=0.;float crest;vec2 g;vec4 big=seaBig(p,crest,g);vec3 mv=big.xyz;
float lodA=log2(max(gap*${glsl(WIND.size / a.width)}*.7,1.)),lodB=log2(max(gap*${glsl(WIND.size / b.width)}*.7,1.));
float still=mix(1.,.8,big.w);
if(big.w>0.){vec4 a=textureLod(wBayA,bayAt(p),0.);still*=mix(1.,smoothstep(.3,3.,a.x-a.w),big.w);}
mv+=textureLod(wWind,vec3(${patchUv(a, "p")},${WIND_LAYER.moveA}.),lodA).xyz*still;
if(gap<6.)mv+=textureLod(wWind,vec3(${patchUv(b, "p")},${WIND_LAYER.moveB}.),lodB).xyz*still;
// Far out the grid's rows stand as far apart as the swell's own crests, and single points of it
// would stand up like boats before the horizon: there the level lies still, and every pixel
// works out the swell's slope for itself (the fragments' farSwell()). In the coast's three shots.
float held=1.-smoothstep(300.,520.,t)*coastStudy;mv*=held*(1.-smoothstep(500.,1500.,t));g*=held;crest*=held;
if(hi<=lo)mv=vec3(1e6);
vSeaW=place(p,mv,y0);vP=p;vSeaY=y0;vBig=vec4(g,big.y,crest);
gl_Position=projectionMatrix*viewMatrix*vec4(vSeaW,1.);
vSlateClip=gl_Position;
// Miles of sea stand inside the lens's far plane, before the ranges' own depth.
float w=gl_Position.w;if(w>260.){float z=260.+70.*(1.-260./w);gl_Position.z=(-projectionMatrix[2][2]*z+projectionMatrix[3][2])/z*w;}
}`;
}

// pars: the page's own sea shader up to main(); mirror: its rock's mirror; surf: its
// distance to the stacks; finish: its air, limit and output (ocean.js lends them, so this
// chunk restates none and the film's water stands in the same air and light as the page's).
// stone: whether the film's own stacks may stand here (film-rock.js): then the stone's foot and this
// water draw one line of foam between them (ocean.js filmLapGlsl()), and the froth here begins past it.
export function filmSeaFragment({
  pars,
  mirror,
  shore,
  finish,
  f0,
  mask,
  shade,
  words = "",
  stone = false,
}) {
  const [a, b, c] = WIND.patches,
    { absorb, deep, bed, glow, sky } = FILM_WATER;
  return `${pars}
${WIND_MAP}
${bedGlsl(BAY.box)}
varying vec4 vBig;varying vec2 vP;
${bigGlsl()}
${laceGlsl}
${frothLitGlsl}
${landingGlsl}
${shoalGlsl}
// The swell's slope (x, z) past the reach of the grid, each wave as far as a pixel can hold it; w: the rest, as roughness.
vec3 farSwell(vec2 p,vec2 dx,vec2 dy){vec3 s=vec3(0.);for(int i=0;i<${SWELL.length + 3};i++){vec2 k=wSwell[i].xy;float a=dot(k,dx),b=dot(k,dy),w=exp(-1.8*(a*a+b*b)),h=wSwell[i].z;s.xy+=k*h*w*cos(dot(k,p)+wSwell[i].w);s.z+=.5*dot(k,k)*h*h*(1.-w*w);}return s;}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;
vec3 P=vSeaW,E=-V;vec2 dx=dFdx(vP),dy=dFdy(vP),dUp=vec2(dFdx(vSeaW.y),dFdy(vSeaW.y));float fp=max(length(dx),length(dy));
float d=seaCoast(P.xz),z=-d,b=slateBehindText();
vec2 uv=bayAt(vP);float in_=bayShare(uv),own=0.,run=99.,finger=0.,blunt=1.,sandy=0.;
vec4 A=vec4(0.,0.,0.,-30.),B=vec4(0.),C=vec4(0.),S=vec4(0.,0.,99.,-30.);vec2 bs=vec2(0.);vec3 sandAt=vec3(0.,1.,0.);
if(in_>0.){A=texture2D(wBayA,uv);B=texture2D(wBayB,uv);C=texture2D(wBayC,uv);bs=C.xy*(1.+bayRear(B.z).x*${glsl(BREAK.bay)});}
// (bank: where the sand falls away steeply under it, as beside the falls' pool.)
float gulf=0.,bank=0.,eta=P.y-vSeaY,depth=mix(30.,max(A.x-A.w,0.),in_);
// Over the beach the water is the run-up's own sheet, on the sand.
if(in_>0.&&wBeach.z>0.){vec2 q=shoreUv(vP);if(all(greaterThan(q,vec2(0.)))&&all(lessThan(q,vec2(1.)))){
S=texture2D(wShore,q);own=shoreOwns(q,S.x);{vec2 k=min(q,1.-q)+.10*vec2(seaNoise(vP/3.7+5.)-.5,seaNoise(vP/3.7+51.)-.5);k=smoothstep(vec2(.02),vec2(.24),k);sandy=k.x*k.y;}
if(own>0.){vec2 e=vec2(1.5/256.,0.);vec4 n1=texture2D(wShore,q+e.xy),n2=texture2D(wShore,q-e.xy),n3=texture2D(wShore,q+e.yx),n4=texture2D(wShore,q-e.yx);
// How far in from the sheet's edge this is, feet. The sand's own unevenness lets the sheet through here and holds it
// there, from a stride down to a finger's width, so its edge is torn like water's and never a drawn curve.
{vec2 a_=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([NX, NZ])}));float steep_=max(length(vec2(n1.x-n2.x,n3.x-n4.x))*${glsl(256 / 3 / 48)},.012);
// (A wave's own front stands on the sand whole, down to its toe: only as deep as a thin sheet is it ever torn.)
blunt=clamp(.055/steep_,.10,1.);run=(S.x+.004)/steep_-blunt*max(.30+1.5*frothLump(a_/3.3+9.)+.95*frothLump(a_/1.15+3.)+.55*frothLump(a_/.43)+.3*frothLump(a_/.17+5.),0.);
vec2 g3=vec2(n1.x-n2.x,n3.x-n4.x);g3/=max(length(g3),1e-5);finger=1.-smoothstep(.0,.035,max(texture2D(wShore,q+g3*3.2/48.).x,texture2D(wShore,q+g3*2.1/48.).x));
// (Along its very middle the sheet has no slope to say which way is in: there both sides are asked.)
if(S.x<.08){vec2 w_=vec2(1.05/48.,0.);finger=max(finger,1.-smoothstep(.0,.035,min(max(textureLod(wShore,q+w_.xy,0.).x,textureLod(wShore,q-w_.xy,0.).x),max(textureLod(wShore,q+w_.yx,0.).x,textureLod(wShore,q-w_.yx,0.).x))));}
// (gulf: and whether another sheet lies just before this edge, over a strip of sand no wider than a step.)
gulf=smoothstep(-.004,.012,max(texture2D(wShore,q-g3*2.4/48.).x,texture2D(wShore,q-g3*1.4/48.).x));
// (And it runs out in shreds.)
run-=finger*max(1.7+2.6*frothLump(a_/1.9+5.)+1.2*frothLump(a_/.6),0.);
if(run<0.&&own>.5)discard;}
vec2 g=vec2(max(n1.x,-.05)+n1.w-max(n2.x,-.05)-n2.w,max(n3.x,-.05)+n3.w-max(n4.x,-.05)-n4.w)*${glsl(256 / 3 / 48)};
bs=mix(bs,${vec([TX, TZ])}*g.x+${vec([NX, NZ])}*g.y,own);depth=mix(depth,max(S.x,0.),own);
sandAt=normalize(vec3(0.,1.,0.)-${vec([TX, 0, TZ])}*(n1.w-n2.w)*${glsl(256 / 3 / 48)}-${vec([NX, 0, NZ])}*(n3.w-n4.w)*${glsl(256 / 3 / 48)});bank=own*smoothstep(.21,.40,length(sandAt.xz)/sandAt.y);}}}
// (A cliff's shadow bends over the heaving water: no ruled line lies on it. The thin sheet on the sand takes the sand's.)
if(z<70.){vec2 heave=vec2(0.);if(in_>0.)heave=in_*smoothstep(.15,.9,depth)*(7.*vec2(seaNoise(vP/7.9+3.)-.5,seaNoise(vP/7.9+53.)-.5)+2.4*vec2(seaNoise(vP/2.1+17.)-.5,seaNoise(vP/2.1+71.)-.5));seaSun=seaShadow(P+vec3(heave.x,0.,heave.y),sandAt);}
// Slicks: the breeze lies on the water in broad, wandering patches.
float slick=seaNoise(mat2(.8,.6,-.6,.8)*vP/118.+seaTime*vec2(.006,.004))*.6+seaNoise(mat2(.28,-.96,.96,.28)*vP/43.-seaTime*vec2(.009,.003))*.4;
// (Cat's paws, smaller and quicker, so no two stretches of it are ruffled alike.)
float paws=seaNoise(mat2(.6,-.8,.8,.6)*vP/19.+seaTime*vec2(.03,.05))*.65+seaNoise(mat2(.96,.28,-.28,.96)*vP/7.3-seaTime*vec2(.06,.02))*.35;
paws=mix(paws,.5,smoothstep(2.5,9.,fp)*coastStudy);slick=mix(slick,.5,smoothstep(16.,50.,fp)*coastStudy);
float breeze=mix(.55,1.35,smoothstep(.28,.72,slick)),lee=mix(1.,.85,in_)*mix(1.,smoothstep(0.,1.2,depth),in_);
vec4 sa=texture(wWind,vec3(${patchUv(a, "vP")},${WIND_LAYER.slopeA}.)),sb=texture(wWind,vec3(${patchUv(b, "vP")},${WIND_LAYER.slopeB}.)),sc=texture(wWind,vec3(${patchUv(c, "vP")}+seaTime*.003,${WIND_LAYER.slopeC}.));
{float far_=smoothstep(170.,330.,L)*coastStudy;if(far_>0.){float major=max(log2(fp*1.3),0.);
sa=mix(sa,textureLod(wWind,vec3(${patchUv(a, "vP")},${WIND_LAYER.slopeA}.),max(major+${glsl(Math.log2(WIND.size / a.width))},0.)),far_);sb=mix(sb,textureLod(wWind,vec3(${patchUv(b, "vP")},${WIND_LAYER.slopeB}.),major+${glsl(Math.log2(WIND.size / b.width))}),far_);}}
float ka=lee,kb=lee*mix(1.,breeze,.6)*mix(.5,1.45,smoothstep(.25,.75,paws)),kc=breeze*mix(.35,1.5,smoothstep(.2,.8,paws))*mix(.3,1.,lee);
vec3 fs_=L>300.&&coastStudy>.5?farSwell(vP,dx,dy)*smoothstep(300.,520.,L):vec3(0.);
vec2 gw=vBig.xy+bs*in_+fs_.xy,g=gw+sa.xy*ka+sb.xy*kb+sc.xy*kc;
float v=.0006+max(sa.z-dot(sa.xy,sa.xy),0.)*ka*ka+max(sb.z-dot(sb.xy,sb.xy),0.)*kb*kb+max(sc.z-dot(sc.xy,sc.xy),0.)*kc*kc+fs_.z;
// Where the falls land the water boils.
vec4 land=flowLanding(P.xz,seaTime);g+=land.zw*land.y;v+=.012*land.x;
vec4 shoal=in_>0.?shoalAt(vP,depth,B.xy,seaTime):vec4(0.);g+=shoal.xy*in_;v+=shoal.z*in_;
float s=sqrt(v);vec2 eh=normalize(-V.xz+1e-6);
float graze=1.-smoothstep(.1,.6,-V.y);
vec3 N=normalize(vec3(-g.x+eh.x*${glsl(mask)}*s*graze,1.,-g.y+eh.y*${glsl(mask)}*s*graze));
// Facets turned from the eye are never seen: they turn back to its edge.
float ne=dot(N,E);if(ne<.02){N=normalize(N+E*(.02-ne));ne=.02;}
vec3 dN=fwidth(N);float turn=min(.25*dot(dN,dN),.12);
vec3 R=reflect(V,N);
// A ray thrown down meets the next wave, not the sky: the troughs lie dark.
float open_=mix(.30,1.,smoothstep(-.16,.05,R.y));
R.y=abs(R.y)+.012+${glsl(FILM_WATER.lift)}*coastStudy;R=normalize(R);
float F=${glsl(f0)}+${glsl(1 - f0)}*pow(1.-ne,5.*exp(-1.9*s))/(1.+22.7*v*s);
vec3 sky=seaEnv(R,clamp(1.5*sqrt(v+turn),0.,1.))*open_*${glsl(sky)}*mix(vec3(1.),mix(${FILM_WATER.dusk.map(vec).join(",")},smoothstep(90.,700.,L)),coastStudy)*(1.+babelFlash.y*(1.-b));
float rockHides=0.;
{float sa=1.;
${mirror}
}
vec3 refl=sky*F;
// The sun's road: what each facet throws, the finest ones by their spread.
// (And how far the eye looks down on it, in the bay's shots under the higher sun.)
float over_=smoothstep(.08,.28,E.y)*smoothstep(.1,.24,seaKey.y)*coastStudy;
float road=smoothstep(110.,420.,L)*coastStudy*(1.-smoothstep(.1,.24,seaKey.y)),ag=sqrt(v*mix(1.,.5,smoothstep(120.,900.,L))*mix(1.,.45,over_)+turn*mix(1.,.14,over_)+.0009+.012*road);
// (Its own facets, untilted: a sun low before the eye lights the slopes that lean away.)
vec3 Ns=normalize(vec3(-g.x,1.,-g.y));Ns=normalize(Ns+E*max(.004-dot(Ns,E),0.));vec3 glit=seaGGX(Ns,E,ag,${glsl(f0)},seaRoad);
// (A far pixel holds many facets: half its light comes from the wide spread of them, so no glint ends in a hard level step.)
if(road>0.)glit=mix(glit,seaGGX(normalize(Ns+vec3(0.,.06,0.)),E,min(ag*2.1,.6),${glsl(f0)},seaRoad)*1.,.55*road);
float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=1.+4.6*smoothstep(150.,1200.,L)+30.*road*smoothstep(330.,900.,L);
// Near the eye each glint stands alone and keeps its gold; only the far road runs to white.
float gk=mix(.8,mix(1.35,5.,smoothstep(90.,380.,L)),1.-smoothstep(.1,.24,seaKey.y));// Seen from above each keeps its own light and dark: a soft shoulder, never one flat tone.
// (And there only the facets that truly face the sun burn, gold on the dark sea; the rest of its light is no beige veil.)
glit*=mix(gk*(1.-exp(-gY/gk)),2.*gk*pow(gY/(gY+6.*gk),1.5),over_)/max(gY,1e-5);glit*=mix(vec3(1.),vec3(1.34,.93,.56),over_);
// Far off the road gathers gold under the sun.
glit*=mix(vec3(1.),vec3(1.5,1.24,.92),coastStudy*smoothstep(300.,1100.,L));
glit*=1.-rockHides;
refl*=mix(vec3(1.),vec3(1.22,1.02,1.42),over_);refl*=1.-${glsl(shade)}*b;glit*=1.-${glsl(shade)}*b;
${words}
// The water's own body: light gone down, scattered back up and dyed by its depth; the bed
// under the shallows; air beaten into it pales it.
float sunOn=seaSun;seaSun=1.;vec3 down=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*mix(.5,1.,sunOn);seaSun=sunOn;
vec3 floor_=${vec(bed)};
if(in_>0.&&depth<22.){vec3 T=refract(V,N,.75);vec2 q=vP+T.xz/max(-T.y,.3)*min(depth,8.);floor_=bayBed(vec2(dot(q,${vec([TX, TZ])}),dot(q,${vec([NX, NZ])})))*mix(vec3(1.),mix(vec3(.92,.90,.80),vec3(.62,.70,.56),smoothstep(.05,1.1,depth)),smoothstep(.1,.2,seaKey.y)*smoothstep(.0,.05,depth))*shoalNet(q,depth,seaTime);}
vec3 thick=exp(-(${vec(absorb)}*2.4+vec3(.42,.32,.46)*smoothstep(.1,.2,seaKey.y))*depth)*in_,body=mix(${vec(deep)},floor_,thick)*down;
// (Under a thin sheet the bed takes the light of the sand's own slope, as the bare sand beside it does.)
if(own>0.){vec3 bed_=seaLight(sandAt,babelFlash.x*(1.-b));body=mix(body,floor_*thick*bed_+${vec(deep)}*(1.-thick)*down,own*(1.-smoothstep(.05,1.1,depth)));}
// Sun through a rearing crest: the thinner the lip, the brighter and greener.
float rear=max(vBig.w,0.)+max(eta-.9,0.)*.22,through=pow(clamp(dot(normalize(V.xz),normalize(seaKey.xz)),0.,1.),3.);
float face=smoothstep(-.02,.3,dot(gw*.7+g*.6,normalize(V.xz)));
// (Its edge against what lies behind it is thin and burns; down the face it thickens, dims and goes
// violet, drawn into streaks that climb with the water and broken by the ripples on it.)
float lit_=min(rear,1.8)*smoothstep(.35,1.7,eta);
if(through*lit_>0.){vec2 goes=normalize(V.xz+1e-6),along=vec2(-goes.y,goes.x);float lean=dot(normalize(vec3(-gw.x-sa.x*ka,1.,-gw.y-sa.y*ka)),E);
float brim=1.-smoothstep(.15,.46,lean),up_=vP.x*goes.x+vP.y*goes.y,side_=dot(vP,along)+.5*seaNoise(vP*.7);
side_+=.9*seaNoise(vec2(up_*.8,side_*.35+7.));float streak=seaNoise(vec2(side_*1.7,up_*.7-seaTime*.55))*.5+seaNoise(vec2(side_*4.7+3.,up_*1.3-seaTime*.9))*.5,rip=clamp(.5+4.5*dot(sb.xy*kb+sc.xy*kc,goes),0.,1.);
// (Seen from above, under the higher sun or far out it is only a hint: there it would lie on the sea like a lamp.)
float crown_=mix(.22,1.,(1.-smoothstep(.1,.24,seaKey.y))*(1.-smoothstep(80.,170.,L)));
float veil_=smoothstep(.30,.85,streak)*rip*rip*2.;
vec3 shine=seaKeyColor*(.35+.65*sunOn)*through*.09*lit_*(vec3(2.3,1.72,1.22)*crown_*brim*smoothstep(.25,.9,rear)*(.35+.65*rip)+vec3(.46,.31,.33)*face*(.08+.92*veil_)*(1.-.7*brim));
body+=shine;}
refl=mix(refl,vec3(dot(refl,vec3(.2126,.7152,.0722)))*vec3(.95,.995,1.09),.7*in_*smoothstep(.1,.2,seaKey.y));refl*=1.+shoal.w*in_;
// (Beaten water on the sand is too torn to throw the low sun back whole.)
glit*=1.-.8*sandy*(1.-smoothstep(1.5,3.2,depth))*(1.-smoothstep(.1,.24,seaKey.y));
// (At its very edge the sheet is as thin as the wet sand beside it, and shines no more than that.)
refl*=1.-own*(1.-mix(.45,1.,smoothstep(0.,max(1.2,3.*fp),run)));
vec3 c=body*(1.-F)+refl+glit;
// White water: what rolls down a breaking front, the trail it leaves, what the bay still
// carries, what a crest spills out at sea, and what gathers where stone and falls beat it.
float sf=0.,lift=max(C.z-A.x,0.)*in_;
${stone ? "filmTide=vec2(eta,lift);" : ""}
${shore}
// How far out from the nearest stack: the film stone's own field near it, the page's outline past its reach.
// (The one runs into the other before that field ends: at its end it climbs a few feet within a hand, and drew a dark dashed ring in the foam.)
float st=${stone ? "filmFrom<1e4?(se<50.?mix(se,filmFrom,smoothstep(3.,6.5,se)):filmFrom):se" : "se"};
vec3 q=in_<1.?seaBreak(vP):vec3(0.);float out_=1.-in_;
vec2 sn=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([NX, NZ])}));
float old=0.,roll=0.;
float away=(1.-smoothstep(420.,1050.,L))*(1.-smoothstep(5.,13.,fp)*coastStudy),spill=q.y*out_*away*smoothstep(.1,1.,vBig.z);
roll=max(roll,spill*smoothstep(-3.5,-.3,q.x)*(1.-smoothstep(1.5,6.,q.x)));
old=max(old,spill*step(q.x,0.)*exp(-q.z/3.4)*mix(.35,1.,smoothstep(.3,.65,seaNoise(vP/3.1)))*.8);
// A few small caps where the chop gathers most.
float cap=(1.-smoothstep(.30,.52,sa.w*mix(1.,sb.w,.8)))*smoothstep(.62,.8,slick)*out_*away;old=max(old,cap*.45);
// At the stone: a thin line where it laps, and what each wave throws back.
float rim=min(z,st);
float lap=(1.-smoothstep(0.,.5+1.5*smoothstep(-.6,1.6,eta)+1.6*smoothstep(.2,1.4,lift),rim))*(.25+.75*smoothstep(.3,.62,seaNoise(vP*.6+seaTime*vec2(.05,.03))));
old=max(old,lap*.62*(1.-own));
// And the broken water that heaves about its foot, fed by every wave that has just struck it.
if(rim<14.6){float heave=seaNoise(vP/6.1+seaTime*vec2(.03,-.05))*.6+seaNoise(vP/2.3-seaTime*vec2(.08,.05))*.4;
old=max(old,(1.-smoothstep(1.,11.,rim+7.*(heave-.5)))*smoothstep(.36,.62,heave)*(.42+.4*smoothstep(.3,1.6,lift))*step(L,420.)*(1.-own));}
// About a stack's foot the sea is always broken: it heaps on one side and drains to the other, thick against
// the stone, torn and thin outward, reaching far in some places and hardly at all in others.
if(st<13.){vec2 w=vP+1.6*vec2(seaNoise(vP/4.1+7.),seaNoise(vP/4.1+31.));float far_=seaNoise(w/6.7+seaTime*vec2(.035,-.025)+17.)*.62+seaNoise(w/2.4-seaTime*vec2(.05,.07))*.38,out_=mix(1.6,10.5,smoothstep(.30,.68,far_))*(.72+.4*smoothstep(.1,1.3,lift));
old=max(old,(1.-smoothstep(.25,1.,max(st,0.)/out_))*(.50+.30*smoothstep(.05,1.3,lift)+.22*exp(-max(st,0.)/1.6))*step(L,520.)*(1.-own));}
// White water. In the bay every bit of it was made by a front and rides on the water since: its life and how far it has come
// (A.y; A.z, C.w) come from the bay's pass, and the newest front, its roller and its lip are drawn here, to the pixel.
old=max(old,land.x*.95);
// Air is beaten deep into the pool about the landing: pale water, not dark.
c=mix(c,down*vec3(.105,.118,.108)+refl*.7+glit*.4,.72*smoothstep(.0,.38,land.x));
vec2 come=vec2(0.),ds_=vec2(dot(dx,${vec([TX, TZ])}),dot(dx,${vec([NX, NZ])})),dt_=vec2(dot(dy,${vec([TX, TZ])}),dot(dy,${vec([NX, NZ])}));
vec4 front=in_>0.?rollerAt(sn,uv*${vec([BAY.box[3], BAY.box[2]])},come):vec4(-1.,0.,9.,0.);front.yw*=in_;
// (On the sand the sheet is too thin to heap.)
float wade=mix(1.,smoothstep(.0,.3,S.x),own);front.w*=wade;
float fresh=smoothstep(-.06,.20,front.x)*smoothstep(.01,.10,front.y),lifeR=front.y>.0?clamp(front.y*1.5,0.,1.)*exp(-front.z/${glsl(FROTH.tau)}):0.;
float ride=fresh*(1.-smoothstep(1.6,6.5,front.x+3.*frothLump(sn/2.7)));
// (Behind the stacks no front ever breaks. The froth about such a lee drifts in and thins, so it has no edge.)
float lifeB=A.y;if(in_>0.){vec2 r=uv+vec2(frothLump(sn/2.9+11.),frothLump(sn/2.9+43.))*4./${vec([BAY.box[3], BAY.box[2]])};float w0=textureLod(wBayA,r,3.2).y,w1=textureLod(wBayA,r,4.8).y;lifeB=max(min(lifeB,1.9*w0),max(.8*w0,.7*w1));}
lifeB*=in_;lifeB=max(lifeB,own*S.y*.55);
// Far from any front thin lace still lies in the bay, and at the stone.
float life=max(lifeB,old);
// A small wave on sand is no clear water: its face is thick with the sand and the air it has beaten up, and hides the
// bed. Only the last thin run-up is clear, and what has lain still for a while.
float murk=0.;if(sandy>0.&&depth<3.2){float beat_=front.y*smoothstep(-1.4,.3,front.x)*exp(-max(front.z,0.)/2.6),stir=clamp(.10+1.5*beat_+.8*lifeB+.5*own*S.y,0.,1.)*(.8+.6*frothLump(sn/1.9+seaTime*.1)+.4*frothLump(sn/.62));
murk=sandy*mix(1.,.45,smoothstep(.1,.24,seaKey.y))*(1.-smoothstep(1.5,3.2,depth))*(1.-exp(-5.*stir*max(depth-.05,0.)/max(E.y,.2)));
if(murk>.004){float keep=seaSun;seaSun=0.;vec3 sk=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b));seaSun=keep;vec3 even=frothLit(vec4(0.,.8,.05,1.),vec3(0.,1.,0.),seaKey,seaKeyColor*seaSun/SEA_PI,sk);
// (A face that has not broken has no roller's way: it climbs from the sea.)
vec2 q=sn-(dot(rollWay,rollWay)>0.?rollWay:vec2(0.,-1.))*1.35*eta;float air=.52+.8*beat_+1.1*frothLump(q/.83+vec2(3.,seaTime*.5))+.9*frothLump(q/.29+vec2(seaTime*.7,9.))+.6*frothLump(q/.11);
vec3 mud=mix(vec3(.30,.245,.185),vec3(.56,.51,.445),clamp(air,0.,1.));c=mix(c,frothText(frothLit(vec4(0.,.8,.05,1.),normalize(vec3(-gw.x,1.3,-gw.y)),seaKey,seaKeyColor*seaSun/SEA_PI,sk)*mud,even,1.)+refl*.45+glit*.25,murk);}}
// (Laid from above, foam would be drawn out into a fence down the steep front of a sheet: there it lies along the slope.)
{float k=1.35*own;sn.y+=k*eta;ds_.y+=k*dUp.x;dt_.y+=k*dUp.y;}
float px=max(length(ds_),length(dt_)),far=smoothstep(.05,.45,px),foamed=0.,k=max(life,ride*lifeR);
if(k>.03){
// Two fronts' froths lie in two frames, and where they meet the drift jumps. The four texels round a place are blended only with
// those of the nearest one's own frame, so the pattern is never combed across the jump; the seam wanders, and along it lies lace
// that has no frame of its own.
vec2 carried=vec2(0.);float tear=0.,lent=0.;
if(in_>0.){vec2 e=vec2(textureSize(wBayA,0))-1.,t_=clamp((uv+vec2(frothLump(sn/1.3+31.),frothLump(sn/1.3+57.))*1.1/${vec([BAY.box[3], BAY.box[2]])})*(e+1.)-.5,vec2(0.),e),i=floor(t_),h=t_-i;ivec2 q=ivec2(i);
vec3 s4[4];vec3 mid=vec3(0.),sum=vec3(0.);float most=-1.,n=0.;
for(int k=0;k<4;k++){ivec2 d=ivec2(k&1,k>>1),at=min(q+d,ivec2(e));vec4 a4=texelFetch(wBayA,at,0);float w=(d.x==0?1.-h.x:h.x)*(d.y==0?1.-h.y:h.y);s4[k]=vec3(a4.z,texelFetch(wBayC,at,0).w,w*step(.012,a4.y));if(s4[k].z>most){most=s4[k].z;mid=s4[k];}}
for(int k=0;k<4;k++){float w=s4[k].z*(1.-smoothstep(.5,.9,length(s4[k].xy-mid.xy)));sum+=vec3(s4[k].xy,1.)*w;}
for(int k=0;k<4;k++)n+=s4[k].z;carried=sum.xy/max(sum.z,1e-4);tear=(1.-smoothstep(.5,1.,sum.z/max(n,1e-4)))*step(.01,n)*(1.-far);
// (Froth that has only drifted in has no frame of its own.)
lent=1.-smoothstep(.35,.75,n);}
float lifeF=max(life,fresh*lifeR*(1.-ride)),lifeK=mix(lifeF,lifeR,ride);
// Behind the roller: sheets and lace, carried on the water they lie on.
// (Over the beach it lies along the steep face before that has broken, too: from above it would be combed into upright lines.)
float up_=1.35*(max(own,sandy)-own);vec2 lie=sn+vec2(0.,up_*eta),dl_=ds_+vec2(0.,up_*dUp.x),dm_=dt_+vec2(0.,up_*dUp.y);
vec4 f=vec4(0.,1.,0.,0.);vec2 bumps=vec2(0.);float cover=${laceCover("lifeF")};
if(ride<1.&&lifeF>.03){
if(land.x>.03){f.y=0.;vec2 go_=vec2(dot(land.zw,${vec([TX, TZ])}),dot(land.zw,${vec([NX, NZ])}))*3.4;for(int i=0;i<2;i++){float x=seaTime/2.6+.5*float(i),j=floor(x),h=x-j,m=1.-abs(2.*h-1.);vec2 g2;f+=m*laceAt(sn-go_*(h-.5)*2.6+vec2(7.3,3.1)*(j+.5*float(i)),ds_,dt_,cover,g2);bumps+=m*g2;}}
else{
// Where the current has wound the water up or drawn it out, the froth's own frame would comb the lace into hairs: there it
// is carried only a little way at a time, in two copies that take turns.
vec2 e=vec2(3.,0.),q=vec2(1.)/vec2(textureSize(wBayA,0));vec4 g0=vec4(textureLod(wBayA,uv+e.xy*q,1.5).z-textureLod(wBayA,uv-e.xy*q,1.5).z,textureLod(wBayC,uv+e.xy*q,1.5).w-textureLod(wBayC,uv-e.xy*q,1.5).w,textureLod(wBayA,uv+e.yx*q,1.5).z-textureLod(wBayA,uv-e.yx*q,1.5).z,textureLod(wBayC,uv+e.yx*q,1.5).w-textureLod(wBayC,uv-e.yx*q,1.5).w)/3.;
// (On the sand the front came to a halt: there the froth's frame is always wound, and would draw it out into a fence.)
float wound=in_>0.?max(max(smoothstep(.46-.32*own,.58-.30*own,length(g0)),lent),smoothstep(.08,.5,tear)):0.;
if(wound<1.)f=laceAt(lie-carried,dl_,dm_,cover,bumps);
// (By the current of a stride about: from one place to the next it may turn, and would comb the lace too.)
if(wound>0.){vec4 f2=vec4(0.);vec2 b2=vec2(0.),go_=textureLod(wBayB,uv,3.).xy;go_=vec2(dot(go_,${vec([TX, TZ])}),dot(go_,${vec([NX, NZ])}));go_*=min(1.,4./max(length(go_),.01));for(int i=0;i<2;i++){float x=seaTime/2.4+.5*float(i),j=floor(x),h=x-j,m=1.-abs(2.*h-1.);vec2 g2;f2+=m*laceAt(lie-go_*(h-.5)*1.3+vec2(5.1,8.7)*(j+.5*float(i)),dl_,dm_,cover,g2);b2+=m*g2;}f=mix(f,f2,wound);bumps=mix(bumps,b2,wound);}}
}
foamed=f.x;f.w=1.;float grain=1.;
// The roller: froth simulated for its first two seconds.
// (It lies along the wave's own skin: laid from above it would be drawn out long down the steep face.)
if(ride>0.){vec2 down_=rollWay*1.35*(1.-own),fp_=sn-come-down_*eta,fx=ds_-down_*dUp.x,fy=dt_-down_*dUp.y;vec4 r=frothTile(fp_,fx,fy,clamp(lifeR*1.05,0.,1.));r.w=1.;
// Finer bubbles than the picture holds, near the eye; far off a pixel holds the whole pattern and takes its mean.
float fine=1.-smoothstep(.05,.22,px);
if(fine>0.){vec2 k2=frothCrest(fp_,fx,fy,smoothstep(.35,.65,seaNoise(fp_/2.7)));r.x+=fine*(.42*(k2.y-1.)+.05*(min(k2.x,3.)-1.));r.y*=mix(1.,.42+.72*k2.x,fine);r.w=mix(1.,k2.y*k2.y,fine);grain=mix(1.,min(1.05*pow(k2.x+.02,.55)*k2.y*k2.y*k2.y,1.9),fine*ride);}
float th=mix(.46,.27,smoothstep(.25,.7,front.y))-.09*smoothstep(.40,.75,lifeR)+.60*(1.-smoothstep(.03,.24,lifeR))+.42*(1.-smoothstep(-.05,1.1,front.x))+(.34*frothLump(fp_/8.7+3.)+.22*frothLump(fp_/3.1+11.))*.4;
float w=mix(.15,.5,far),op=smoothstep(th-w,th+w,r.x),on=mix(op*mix(.45,1.,smoothstep(th-.05,th+.34,r.x)),1.,.5*op);
foamed=mix(foamed,on,ride);f=mix(f,r,ride);bumps*=1.-ride;}
// The lip: a thin bright line where the front has only just begun to break.
{float lip=smoothstep(-.30,-.02,front.x)*(1.-smoothstep(.12,.5,front.x))*smoothstep(.03,.2,front.y)*(1.-smoothstep(.22,.5,front.y))*wade;foamed=max(foamed,lip*.85*smoothstep(-.22,.12,frothLump(sn/.8)+.25*front.y));}
${stone ? "foamed*=mix(1.,smoothstep(0.,.9,se),filmShoreOn*coastStudy);" : ""}
// (What rides on the sheet thins out before its edge, and is torn there.)
if(own>0.)foamed*=(1.-.6*finger*own)*mix(1.,smoothstep(-.1,1.,(run/max(blunt,.6*bank)-.25-.9*frothLump(sn/.9+21.)-.5*frothLump(sn/.31))/1.5),own);
// The water's slope under it, with the heap's own.
vec2 hg=vec2(0.);if(front.w>0.){vec2 q=sn-come;float h0=heapAt(front,q),e=max(.16,px*1.5),r=min(h0/max(front.w,1e-3),1.6);
hg=vec2(heapAt(front,q+vec2(e,0.))-h0,heapAt(front,q+vec2(0.,e))-h0)/e-rollWay*wade*r*(heapShape(front.x+.2,front.y)-heapShape(front.x-.2,front.y))/.4;hg*=min(1.,1.3/max(length(hg),1e-3));}
hg+=bumps*.6;vec2 lean=gw+sa.xy*ka+.6*sb.xy*kb+hg.x*${vec([TX, TZ])}+hg.y*${vec([NX, NZ])};vec3 Nm=normalize(vec3(-lean.x,1.,-lean.y));
f.y=mix(f.y,1.15,far*ride);
float keep=seaSun;seaSun=0.;vec3 skyOn=seaLight(normalize(Nm+vec3(0.,1.,0.)),babelFlash.x*(1.-b));seaSun=keep;
vec3 white=frothLit(f,Nm,seaKey,seaKeyColor*seaSun/SEA_PI,skyOn);
// Behind the text it stands in shade, not thinner, and keeps its own light and dark.
white*=mix(1.,.86+.14*foamed,1.-ride);white=frothText(white,frothLit(vec4(0.,.8,.05,1.),vec3(0.,1.,0.),seaKey,seaKeyColor*seaSun/SEA_PI,skyOn),grain);
// Under and about it the water is pale with drowned bubbles.
c=mix(c,down*vec3(.075,.092,.092)+refl*.7+glit*.4,clamp(1.1*lifeK*(.4+foamed),0.,.72)*(1.-foamed)*smoothstep(.05,.3,lifeK)*(1.-murk));
c=mix(c,white,foamed);
}
// The sheet's edge on the sand: the bubbles it pushes before it lie there in a thin line, thick in some places and
// gone in others; behind it the sheet is clear, and under it the sand is dark and wet.
if(own>.5){
// (A tongue so narrow that three feet in from its edge lies dry sand again is only a wet gleam: a line round it would draw a worm.)
float climb=smoothstep(-.05,.06,S.z),patch_=frothLump(sn/2.6+9.),wide_=(.10+.55*smoothstep(-.18,.34,patch_))*(.6+.7*climb)+.9*px,bead=.5+.75*frothLump(sn/.52+5.)+.8*frothLump(sn/.21)+.45*frothLump(sn/.10+7.);
// (It ends within a pixel, not at one; and a sheet that only drains leaves a few shreds of it, never an outline.)
float t_=(1.-smoothstep(.25*wide_,wide_,run))*smoothstep(.30,.72,bead+.5*patch_+.30*climb+.3*S.y)*(1.-.85*finger)*smoothstep(0.,1.4,run/max(px,1e-3))*mix(.75*smoothstep(-.02,.30,patch_),1.,climb)*(1.-.9*gulf)*mix(1.,smoothstep(-.12,.42,frothLump(sn/1.35+17.)+.3*climb),.85);
// (Down a steep bank no wave runs out, so none lays a line of bubbles there: it would lie as a row of white dashes.)
t_*=1.-bank;c*=1.-.20*exp(-run/.5)*(1.-foamed)*(1.-bank);float keep=seaSun;seaSun=0.;vec3 sk=seaLight(vec3(0.,1.,0.),0.);seaSun=keep;
vec4 thin_=vec4(0.,.62+.5*bead,.02,1.);if(t_>.01){vec2 g2;vec4 l_=laceAt(sn*1.9+vec2(3.,7.),ds_*1.9,dt_*1.9,.62+.2*patch_,g2);t_*=smoothstep(.10,.75,l_.x+.25*(bead-.5));thin_.y*=l_.y;}vec3 bub=frothText(frothLit(thin_,vec3(0.,1.,0.),seaKey,seaKeyColor*seaSun/SEA_PI,sk),frothLit(vec4(0.,.8,.05,1.),vec3(0.,1.,0.),seaKey,seaKeyColor*seaSun/SEA_PI,sk),1.);
c=mix(c,bub,t_*.8*(1.-foamed));foamed=max(foamed,t_*.8);}
${finish.replace(
  "gl_FragColor=",
  "c*=1.+.87*road*smoothstep(300.,700.,L)*gY*gY/(gY*gY+1.);gl_FragColor=",
)}`;
}

// A picture sent to the card as one channel (or, colour: as it is).
function plane(image, { repeat = false, colour = false, mips = false } = {}) {
  const map = new Texture(image);
  map.format = colour ? RGBAFormat : RedFormat;
  map.colorSpace = NoColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
  map.generateMipmaps = mips;
  if (mips) map.anisotropy = 8;
  map.flipY = false;
  map.unpackAlignment = 1;
  if (repeat) map.wrapS = map.wrapT = RepeatWrapping;
  map.needsUpdate = true;
  return map;
}
const LOOK = {
  foam: { repeat: true },
  "beach-sand": { colour: true, mips: true },
  river: { colour: true },
  fault: { colour: true },
  "beach-lay": { mips: true },
  "bay-sand": { mips: true },
};
// Every picture and the beach's mesh. held: what an earlier try brought, which is not asked for again;
// a try that fails leaves there what did come (the caller frees it).
export async function loadFilmWater({
  signal,
  fetcher = globalThis.fetch,
  loadImage,
  held: made = {},
} = {}) {
  const own = fetcher === globalThis.fetch ? {} : { fetcher },
    done = await Promise.allSettled([
      ...FILM_WATER.files.map(async (name) => {
        if (made[name]) return;
        const image = await loadImage(urls[`water-${name}.webp`], {
          signal,
          maxBytes: FILM_WATER.maxBytes,
          orientation: "from-image",
          ...own,
        });
        made[name] = plane(image, LOOK[name]);
      }),
      (async () => {
        if (made.shore) return;
        const response = await fetcher(urls[`water-${FILM_WATER.mesh}.bin`], { signal });
        if (!response.ok) throw new Error("Beach response");
        const shape = await readBeach(await response.arrayBuffer());
        made.shore = beachFloor(shape);
        made.shore.userData.shape = shape;
      })(),
    ]),
    failed = done.find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
  beachColour(made["beach-sand"]);
  return made;
}
function releaseMaps(maps) {
  for (const map of Object.values(maps)) {
    map.dispose();
    map.image?.close?.();
  }
}

// The water's own passes on the card: the wind's patches and the bay at the sea clock's
// instant, drawn before the sea is, and the foam's map once.
export function createWaterPasses(renderer, maps) {
  const sheet = createSheet(renderer),
    target = (
      width,
      height,
      { type = HalfFloatType, format = RGBAFormat, repeat = true, anisotropy = 8 } = {},
    ) => {
      const made = new WebGLRenderTarget(width, height, {
        type,
        format,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
        magFilter: LinearFilter,
        anisotropy,
      });
      made.texture.colorSpace = NoColorSpace;
      if (repeat) made.texture.wrapS = made.texture.wrapT = RepeatWrapping;
      return made;
    };
  const waves = WIND.patches.map((patch, i) => windWaves(patch, WIND.waves, i + 11)),
    data = new Float32Array(WIND.waves * waves.length * 4),
    table = new DataTexture(data, WIND.waves, waves.length, RGBAFormat, FloatType);
  table.minFilter = table.magFilter = NearestFilter;
  waves.forEach((list, row) =>
    list.forEach(({ n, height }, i) => data.set([...n, height, 0], (row * WIND.waves + i) * 4)),
  );
  const layered = (size, layers, type) => {
      const made = new WebGLArrayRenderTarget(size, size, layers);
      made.depthBuffer = false;
      Object.assign(made.texture, {
        type,
        minFilter: LinearMipmapLinearFilter,
        magFilter: LinearFilter,
        wrapS: RepeatWrapping,
        wrapT: RepeatWrapping,
        generateMipmaps: false,
        anisotropy: 8,
        colorSpace: NoColorSpace,
      });
      return made;
    },
    gusts = layered(WIND.size, Object.keys(WIND_LAYER).length, HalfFloatType),
    wind = (row, move) => ({
      target: gusts,
      layer: WIND_LAYER[(move ? "move" : "slope") + "ABC"[row]],
      material: sheet.material(windFragment(WIND.patches[row], move), {
        wWaves: { value: table },
        wRow: { value: row },
      }),
    }),
    foam = target(512, 512, { type: UnsignedByteType }),
    froth = layered(FROTH.size, FROTH.ages + 1, UnsignedByteType),
    fronts = target(...FROTH.map, { repeat: false, anisotropy: 1 }),
    tick = { value: 0 },
    seen = {
      wLevel: { value: maps.level },
      wFronts: { value: fronts.texture },
      wClock: { value: 0 },
      wInshore: { value: maps.inshore },
      wAlong: { value: maps.along },
      wFloor: { value: maps.floor },
      wFrame: { value: 0 },
    },
    bayMap = () => target(BAY.box[3] * 2, BAY.box[2] * 2, { repeat: false, anisotropy: 4 }),
    // (Read by the next two alone, a texel at a time.)
    trace = bayMap(),
    bay = (picture, target = bayMap()) => ({
      target,
      material: sheet.material(bayFragment(picture), seen),
    }),
    // The beach's run-up at this instant; with no beach (a test's own maps) there is none.
    ground = maps.shore?.userData.shape,
    wash = ground && {
      wWash: { value: maps["beach-wash"] },
      wDry: { value: maps["beach-dry"] },
      wGround: { value: maps.shore },
      wSide: { value: ground.size },
      wTime: { value: 0 },
    },
    shore = (told) => ({
      target: target(BEACH.size, BEACH.size, { repeat: false, anisotropy: 1 }),
      material: sheet.material(shoreFragment(told), wash),
    }),
    // What each instant is drawn into, by the name the sea's shader has for it.
    // (Of the shortest waves only the slope is seen.)
    winds = [wind(0, true), wind(0, false), wind(1, true), wind(1, false), wind(2, false)],
    live = {
      wBayA: bay("a"),
      wBayB: bay("b"),
      wBayC: bay("c"),
      ...(ground ? { wShore: shore(false), wDrying: shore(true) } : {}),
    },
    pairs = {};
  for (const { texture } of [fronts, trace]) {
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
  }
  seen.wTrace = { value: trace.texture };
  // The maps made once: the foam's, and those that come as grey planes.
  const draws = [
    { into: foam, fragment: FOAM, uniforms: { wTile: { value: maps.foam } } },
    ...Array.from({ length: FROTH.ages }, (_, k) => ({
      into: froth,
      layer: k,
      fragment: FROTH_LAYER,
      uniforms: { wTile: { value: maps.froth }, wLayer: { value: k } },
    })),
    {
      into: froth,
      layer: FROTH.ages,
      fragment: FROTH_CREST,
      uniforms: { wTile: { value: maps.crest } },
      then: () => shrinkLayers(renderer, froth),
    },
    { into: fronts, fragment: FRONTS, uniforms: { wTile: { value: maps.fronts } } },
  ];
  for (const name of FILM_WATER.pairs) {
    const { width, height } = maps[name].image,
      // The sand is lit by its relief's own stored slopes.
      sloped = BEACH.sloped[name],
      [full, squared, paired] = sloped ?? [1, false, true];
    pairs[name] = target(width, paired ? height / 2 : height, {
      type: UnsignedByteType,
      format: sloped ? RGBAFormat : RGFormat,
      repeat: paired,
    });
    draws.push({
      into: pairs[name],
      fragment: sloped ? PAIR_SLOPES : PAIR,
      uniforms: {
        wTile: { value: maps[name] },
        ...(sloped ? { wTilt: { value: new Vector3(full, Number(squared), Number(paired)) } } : {}),
      },
    });
  }
  // The river's picture becomes three maps, its bed in Over the fault one.
  for (const [picture, sizes, bakes] of [
    [maps.river, RIVER.maps, RIVER_BAKE],
    [maps.fault, FAULT.maps, FAULT_BAKE],
  ])
    for (const [name, size] of Object.entries(picture ? sizes : {})) {
      pairs[name] = target(...size, { type: UnsignedByteType, repeat: false });
      draws.push({
        into: pairs[name],
        fragment: bakes[name],
        uniforms: { wTile: { value: picture } },
      });
    }
  const passes = [bay("trace", trace), ...winds, ...Object.values(live)];
  let last = null;
  return {
    textures: {
      wShore: null,
      wDrying: null,
      ...Object.fromEntries(
        Object.entries(live).map(([name, { target }]) => [name, target.texture]),
      ),
      wWind: gusts.texture,
      wFoam: foam.texture,
      wFroth: froth.texture,
      wFronts: fronts.texture,
    },
    pairs,
    tick,
    // What update() draws with, to link ahead.
    parts: () => passes.map(({ material }) => sheet.part(material)),
    // The maps made once, and the caller's own (film-bake.js createBake()).
    bake: (more = []) => createBake(sheet, [...draws, ...more]),
    // time: the sea clock's; quick: the finest ripples' own pace on it.
    update(time, quick = 1) {
      if (time === last) return false;
      last = time;
      waves.forEach((list, row) => {
        const own = row === 2 ? time * quick : time;
        list.forEach(({ speed, phase }, i) => {
          data[(row * WIND.waves + i) * 4 + 3] =
            (phase - ((speed * own) % (2 * Math.PI))) % (2 * Math.PI);
        });
      });
      table.needsUpdate = true;
      const at = ((time % BAY.loop) + BAY.loop) % BAY.loop;
      seen.wFrame.value = at * BAY.rate;
      seen.wClock.value = tick.value = at;
      if (wash) wash.wTime.value = at;
      sheet.within(() => {
        for (const { target: into, material, layer } of passes) sheet.draw(into, material, layer);
        shrinkLayers(renderer, gusts);
      });
      return true;
    },
    dispose() {
      for (const { target: into, material } of passes) {
        into.dispose();
        material.dispose();
      }
      foam.dispose();
      froth.dispose();
      fronts.dispose();
      for (const map of Object.values(pairs)) map.dispose();
      table.dispose();
      sheet.dispose();
    },
  };
}

// The swell at an instant, as the shaders take it: [heading * wave number, height, phase],
// and three long, slow waves of the open sea that the bay's loop does not hold, so its sets
// never come round the same.
export function swellAt(time, out = SWELL.map(() => new Vector4())) {
  const own = [
    [0.2, 0.0392, 0.92143, 0.31, -0.951, 1.9],
    [0.16, 0.0571, 1.35311, -0.12, -0.993, 4.4],
    [0.11, 0.0763, 1.56822, 0.42, -0.907, 0.6],
  ];
  while (out.length < SWELL.length + own.length) out.push(new Vector4());
  [...SWELL, ...own].forEach(([a, k, w, ds, dn, phase], i) =>
    out[i].set(
      k * (ds * TX + dn * NX),
      k * (ds * TZ + dn * NZ),
      a,
      phase - ((w * time) % (2 * Math.PI)),
    ),
  );
  return out;
}

// Runs a job made of short steps (a generator), a few milliseconds of it a frame. next: ends with the
// next frame; wanted: false once nobody wants it. Returns the job's own result, or null when dropped.
export async function paced(steps, { next, wanted, now = () => performance.now() }) {
  for (;;) {
    await next();
    if (!wanted()) return null;
    const until = now() + FILM_WATER.sliceMs;
    do {
      const { done, value } = steps.next();
      if (done) return value;
    } while (now() < until);
  }
}

// The same job at once, for the rare one a cut cannot wait for.
function whole(steps) {
  let step;
  do step = steps.next();
  while (!step.done);
  return step.value;
}

// The falls' own form stands on heights over the page's origin; the coast's frame lies this far over it.
const RISE = 7.5;
// The film's sea and its owner. It loads at low priority once the opening is revealed, warms
// on the card, and takes the page's sea's place on an unseen tour cut; the page's own stands
// everywhere else, before it is here, on lighter tiers, and for good if it fails.
export function createFilmWater({
  uniforms,
  glsl: lent,
  clock,
  parent,
  stand,
  curtain = null,
  land = null,
  rendering,
  // Where the film's stone reads this water's level (ocean.js FILM_TIDE).
  tide = null,
  light = () => () => {},
  loadImage,
  load = loadFilmWater,
  passes: makePasses = createWaterPasses,
  turn = (job) => job(),
  frame = globalThis.requestAnimationFrame,
  // Tries that failed before a lost context: they count.
  failures = 0,
} = {}) {
  let active = false,
    revealed = false,
    disposed = false,
    landed = false,
    tries = failures,
    pending = null,
    // What a try that failed did bring, for the second.
    held = {},
    owned = null,
    status = "waiting",
    last = null,
    eased = 0,
    sea = null,
    fitStone = null,
    fitting = false,
    fitCliff = () => {},
    standCliff = () => {},
    looked = 0;
  // Parts not drawn yet, and those of them whose programs have linked.
  const waiting = new Set(),
    linked = new Set();
  const near = uniforms?.textNear,
    shown = () => landed && active && (rendering?.tier ?? "high") === "high",
    kept = stand.visible,
    swap = (object, get) =>
      Object.defineProperty(object, "visible", {
        configurable: true,
        enumerable: true,
        get,
        set() {},
      });
  swap(stand, () => kept && !shown());
  // The blocks of the ledge in the page's lip go with its water, which dips and whitens about them
  // (coast-river.js): this lip runs whole, and they would stand up through it.
  if (curtain?.lipStones)
    Object.defineProperty(curtain.lipStones, "value", {
      configurable: true,
      enumerable: true,
      get: () => (shown() ? 0 : 1),
      set() {},
    });
  // The page's falls too: the river's last run, its skin, the sheet and the splash. Not the plateau's slabs
  // and the river's banks, which hang on the run: they are stone, and this water runs between them. So the
  // run leaves by its material, which takes nothing that hangs on it along.
  if (curtain)
    for (const part of [
      curtain.mesh.material,
      ...[curtain.curtain, curtain.splash, curtain.river].filter(Boolean),
    ])
      swap(part, () => !shown());
  const next = () => (frame ? new Promise((done) => frame(done)) : null),
    wanted = () => !disposed;
  // Its programs link beside the page's frames, one part a frame, never in the draw of the cut that
  // shows them: all at once they held the first coast shot still for seconds.
  // valid: false once they are not wanted, so nothing freed is compiled again.
  async function link(parts, valid = wanted) {
    const { renderer, compilePrograms, camera, homeScene, composer } = rendering ?? {};
    if (!compilePrograms || !renderer.extensions?.has?.("KHR_parallel_shader_compile")) return;
    const waits = [],
      // A program's first use asks the card for its uniforms and waits for the answer: asked here,
      // a program at a time, the cut need not wait for all of them.
      ask =
        ({ material }) =>
        (linkedNow) => {
          if (linkedNow && valid())
            renderer.properties?.get(material).currentProgram?.getUniforms?.();
        };
    for (const part of parts) {
      // (Never from inside a draw, where take() may be called: compiling there ends that draw's lights.)
      await next();
      if (!valid()) return;
      const previous = renderer.getRenderTarget(),
        // This part alone, not what hangs on it.
        alone = { traverse: (visit) => visit(part), traverseVisible() {} };
      try {
        // Against the composer's target, whose program keys the scene's own pass uses.
        renderer.setRenderTarget(composer?.readBuffer ?? null);
        waits.push(
          compilePrograms(renderer, alone, camera, homeScene, valid, FILM_WATER.linkMs).then(
            ask(part),
          ),
        );
      } finally {
        renderer.setRenderTarget(previous);
      }
    }
    await Promise.all(waits);
  }
  // A part made after the others linked (the film's stone may come later): drawn from the first unseen moment after its program links.
  const whenLinked = (part, when = () => true) => {
    waiting.add(part);
    swap(part, () => !waiting.has(part) && when());
    if (status === "ready" || landed) link([part]).then(() => linked.add(part));
  };
  // The whole of it, in steps (paced()): nothing stands in the scene before the last.
  function* build({ passes, maps, skin, tiles, splashes }) {
    // three.js measures a mesh as it first sorts it: here, not on the cut that shows it.
    const measured = (geometry) => {
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      return geometry;
    };
    const own = {
        ...uniforms,
        ...Object.fromEntries(
          Object.entries(passes.textures).map(([name, value]) => [name, { value }]),
        ),
        wSwell: { value: swellAt(0) },
        wCount: { value: { x: 0, y: 0 } },
        wClock: passes.tick ?? { value: 0 },
        // The beach's square (least s and n, its width; 0 with no beach).
        wBeach: { value: new Vector4(...(maps.shore ? BEACH.box : [0, 0, 0]), 0) },
        bSand: { value: maps["beach-sand"] ?? null },
        bBay: { value: maps["bay-sand"] ?? null },
        bGrain: { value: passes.pairs?.["beach-grain"]?.texture ?? null },
        ...Object.fromEntries(
          Object.keys({ ...RIVER.maps, ...FAULT.maps }).map((name) => [
            name,
            { value: passes.pairs?.[name]?.texture ?? null },
          ]),
        ),
        rFoam: { value: passes.pairs?.["river-foam"]?.texture ?? null },
      },
      material = new ShaderMaterial({
        name: "FilmSea",
        uniforms: own,
        vertexShader: filmSeaVertex(lent),
        fragmentShader: filmSeaFragment(lent),
        extensions: { derivatives: true },
      }),
      mesh = new Mesh(measured(seaGrid()), material),
      relight = light(material, own);
    mesh.name = "film-sea";
    mesh.frustumCulled = false;
    mesh.renderOrder = stand.renderOrder;
    mesh.onBeforeRender = () => {
      clock.tick(performance.now());
      relight();
      const time = clock.uniform.value;
      if (passes.update(time, 1 + (1 / 0.7 - 1) * (own.coastStudy?.value ?? 0))) {
        swellAt(time, own.wSwell.value);
        own.wCount.value.x = 4096 - (Math.floor((SWELL[0][2] * time) / (2 * Math.PI)) % 4096);
      }
    };
    swap(mesh, shown);
    // Thin water over the picture: its alpha is only its cover, and the picture keeps the
    // depth layer it holds there.
    const veil = (name, geometry, extra, vertexShader, fragmentShader, order) => {
      const part = new Mesh(
        geometry,
        new ShaderMaterial({
          name,
          uniforms: { ...own, ...extra },
          vertexShader,
          fragmentShader,
          side: DoubleSide,
          transparent: true,
          depthWrite: false,
          polygonOffset: name === "FilmWetStone" || name === "FilmRunoff",
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
          blending: CustomBlending,
          blendSrc: SrcAlphaFactor,
          blendDst: OneMinusSrcAlphaFactor,
          blendSrcAlpha: ZeroFactor,
          blendDstAlpha: OneFactor,
          extensions: { derivatives: true },
        }),
      );
      part.name = name;
      part.frustumCulled = false;
      part.renderOrder = order;
      part.onBeforeRender = light(part.material, part.material.uniforms);
      mesh.add(part);
      return part;
    };
    // What runs back down the stacks after a strike, on the film's own rock (it may land on a
    // later cut than the water).
    const drains = new Map();
    // Small ones of the film's own stones lie along the foot of the pool's far wall.
    let block = null;
    let blockOf = null;
    function* fitBlock() {
      const rock = curtain && stand.parent?.getObjectByName(BLOCKS.mesh);
      if (!rock?.geometry || blockOf === rock) return;
      const geometry = yield* lipBlockSteps(rock.geometry, lent.level);
      blockOf = rock;
      if (!geometry) return;
      measured(geometry);
      yield;
      block?.geometry.dispose();
      block?.material.dispose();
      block?.removeFromParent();
      waiting.delete(block);
      const { uniforms: maps, vertexShader, fragmentShader } = rock.material;
      block = new Mesh(
        geometry,
        new ShaderMaterial({
          name: "FilmLipBlock",
          uniforms: { ...maps, wBayA: own.wBayA, wShore: own.wShore },
          vertexShader,
          // They stand in the pool's own water, and the dark foot the stack has in the sea is stone here.
          fragmentShader: fragmentShader
            .replace("void main(){", `${poolGlsl(BAY.box)}\n$&`)
            .replace("filmTide=filmTideAt(vW.xz);", "filmTide=vec2(poolAt(vW.xz),.35);")
            .replace(
              "float hs=vW.y-vSeaY;",
              `c*=vec3(${BLOCKS.dim.join()});${lipBlockGlsl}c+=vec3(.104,.080,.062)*exp(-dot(c,vec3(.2126,.7152,.0722))/.05);$&`,
            ),
          extensions: { derivatives: true },
        }),
      );
      block.name = "FilmLipBlock";
      block.onBeforeRender = rock.onBeforeRender;
      // The low sun's picture sees the cliff from behind, as the owner chose it.
      whenLinked(block, () => own.seaKey.value.y > 0.16);
      mesh.add(block);
    }
    // One stone at a time, each put in place whole. (Nothing to fit takes one step.)
    fitStone = function* () {
      for (const [name, stone] of Object.entries(RUNOFF.stones)) {
        const rock = stand.parent?.getObjectByName(stone.mesh),
          was = drains.get(name);
        if (!rock?.geometry || was?.rock === rock) continue;
        rock.updateWorldMatrix(true, false);
        const geometry = yield* drainSteps(rock, stand.parent.matrixWorld, lent.level, name);
        was?.part?.geometry.dispose();
        was?.part?.material.dispose();
        was?.part?.removeFromParent();
        waiting.delete(was?.part);
        drains.set(name, { rock, part: null });
        if (!geometry) continue;
        measured(geometry);
        yield;
        const runs = [new Vector4(-1), new Vector4(-1)],
          part = veil(
            "FilmRunoff",
            geometry,
            { pStone: { value: splashes.stone }, pRuns: { value: runs } },
            drainVertex(lent, name),
            drainFragment(lent, name),
            0.62,
          ),
          relit = part.onBeforeRender;
        part.onBeforeRender = (...seen) => {
          relit(...seen);
          drainsAt(clock.uniform.value, BAY.loop, name, runs);
        };
        whenLinked(part);
        drains.set(name, { rock, part });
        yield;
      }
      yield* fitBlock();
    };
    yield;
    yield* fitStone();
    yield;
    // The river, on the ground's own points (film-plain.js): in the coast's shots alone, but for
    // its last run over the lip, which takes the place of the page's own everywhere.
    if (skin) {
      const { ground } = land,
        lipAt = curtain?.sheet,
        lay = (name, geometry, over, order) => {
          const part = createPlain({
            name,
            geometry,
            own,
            glsl: lent,
            land,
            tiles: tiles.textures,
            light,
            lip: lipAt,
          });
          part.matrix.copy(over.matrix);
          part.renderOrder = order;
          measured(geometry);
          if (over === ground) swap(part, () => own.coastStudy.value > 0.5);
          mesh.add(part);
        };
      ground.updateMatrix();
      lay("FilmPlain", skin, ground, 0.6);
      yield;
      if (curtain) {
        const [x, z] = lipAt;
        const last = wideLip(curtain.start, { lip: [x, z], riverAt: land.riverAt }, RISE),
          over = new BufferGeometry();
        lay("FilmLip", last, curtain.mesh, 0.62);
        // The river hides what falls behind its edge: up to the brink it stands in the depth too.
        over.setAttribute("position", last.attributes.position);
        over.setIndex(last.userData.over);
        const screen = new Mesh(
          measured(over),
          new MeshBasicMaterial({ colorWrite: false, side: DoubleSide }),
        );
        screen.name = "FilmLipDepth";
        screen.frustumCulled = false;
        screen.matrixAutoUpdate = false;
        screen.matrix.copy(curtain.mesh.matrix);
        screen.renderOrder = 0.63;
        mesh.add(screen);
        yield;
      }
    }
    const pairs = Object.fromEntries(
      Object.entries(passes.pairs ?? {}).map(([name, { texture }]) => [name, { value: texture }]),
    );
    if (maps.shore) {
      const sand = new Mesh(
        measured(yield* beachSteps(maps.shore.userData.shape, lent.level)),
        new ShaderMaterial({
          name: "FilmBeach",
          uniforms: {
            ...own,
            bGround: pairs["beach-ground"],
            bLay: { value: maps["beach-lay"] },
            bGrit: pairs["beach-grit"],
          },
          vertexShader: beachVertex(lent),
          fragmentShader: beachFragment(lent, `${laceGlsl}${frothLitGlsl}`, landingGlsl),
          extensions: { derivatives: true },
        }),
      );
      sand.name = "estate-beach";
      sand.frustumCulled = false;
      sand.renderOrder = stand.renderOrder;
      sand.onBeforeRender = light(sand.material, sand.material.uniforms);
      mesh.add(sand);
      yield;
    }
    if (curtain) {
      const cliff = stand.parent?.getObjectByName("estate-cliff");
      if (cliff) {
        const wet = veil(
          "FilmWetStone",
          cliff.geometry,
          {},
          wetStoneVertex(lent),
          wetStoneFragment(lent, poolGlsl(BAY.box)),
          0.61,
        );
        // The cliff changes only as the water lands; the page's stone may come later still, with
        // points of its own.
        let fitted = null,
          ready = cliff.geometry,
          setBack = yield* setBackSteps(ready, lent.level);
        fitCliff = () => {
          if (fitted === cliff.geometry) return;
          fitted = wet.geometry = cliff.geometry;
          if (ready !== fitted) setBack = whole(setBackSteps((ready = fitted), lent.level));
          standCliff = setBack();
          rendering?.invalidateShadows?.();
        };
      }
      veil(
        "FilmFalls",
        measured(yield* fallsSteps(RISE)),
        { wFalls: pairs.falls ?? { value: null } },
        wideFallVertex(lent),
        wideFallFragment(lent),
        0.65,
      );
      yield;
      veil(
        "FilmSplash",
        measured(footGeometry()),
        { wSplash: pairs.splash ?? { value: null } },
        footVertex(lent, poolGlsl(BAY.box)),
        footFragment(lent),
        0.69,
      );
      mesh.add(
        createLeap({
          own,
          glsl: lent,
          light,
          pool: poolGlsl(BAY.box),
          ...landingLeap(LEAP.line),
        }),
      );
      yield;
    }
    mesh.add(
      ...createSplashes({
        own,
        glsl: lent,
        bay: BAY.box,
        loop: BAY.loop,
        light,
        clock,
        maps: splashes,
      }),
    );
    for (const { geometry } of mesh.children) measured(geometry);
    return mesh;
  }
  function start() {
    if (disposed || !active || !revealed || pending || owned || tries >= 2) return;
    if ((rendering?.tier ?? "high") !== "high") return;
    tries++;
    status = "loading";
    const abort = new AbortController(),
      current = (pending = { abort });
    // It waits its turn among the film's parts (film-switch.js filmTurn).
    void turn(() => (pending === current && !disposed ? fetchWater(abort, current) : null));
  }
  function fetchWater(abort, current) {
    const timer = setTimeout(() => abort.abort(), FILM_WATER.timeoutMs),
      live = () => pending === current && !disposed,
      kept = held;
    return load({ signal: abort.signal, loadImage, held: kept })
      .then(async (maps) => {
        if (live()) held = {};
        const { renderer } = rendering,
          passes = makePasses(renderer, maps),
          splashes = splashMaps(maps.burst, maps.drain),
          tiles = land ? plainTiles(maps.plain) : null,
          bake = passes.bake([...splashes.draws, ...(tiles?.draws ?? [])]),
          drop = () => {
            bake.dispose();
            for (const made of [passes, splashes, tiles]) made?.dispose();
            releaseMaps(maps);
          };
        try {
          // The passes' programs link while the pictures go to the card, one of each a frame.
          const linked = link([...bake.parts, ...passes.parts()], live);
          for (const map of Object.values(maps)) {
            if (!live()) return drop();
            renderer.initTexture?.(map);
            await next();
          }
          await linked;
          // Then each map made once is drawn in a frame of its own.
          for (const steps = bake.steps(); live() && !steps.next().done;) await next();
          if (!live()) return drop();
        } catch (error) {
          drop();
          throw error;
        }
        bake.dispose();
        for (const name of [
          "foam",
          "river",
          "fault",
          "froth",
          "crest",
          "fronts",
          "burst",
          "drain",
          ...(land ? ["plain"] : []),
          ...FILM_WATER.pairs,
        ]) {
          maps[name].dispose();
          maps[name].image?.close?.();
          delete maps[name];
        }
        owned = { maps, passes, splashes, tiles };
        if (land) owned.skin = await paced(plainSteps(land), { next, wanted });
        const made = disposed ? null : await paced(build(owned), { next, wanted });
        if (!made) return;
        sea = made;
        await link([sea, ...sea.children]);
        if (disposed) return;
        waiting.clear();
        status = "ready";
      })
      .catch((error) => {
        if (pending === current) status = "failed";
        // Nothing asks a third time, nor after it was let go.
        if (!live() || tries >= 2 || held !== kept) releaseMaps(kept);
        globalThis.BabelSite?.sceneDebug && console.warn("film water", error);
      })
      .finally(() => {
        clearTimeout(timer);
        if (pending === current) pending = null;
      });
  }
  return {
    get status() {
      return status;
    },
    get failures() {
      return owned ? 0 : tries - Number(Boolean(pending));
    },
    get mesh() {
      return sea;
    },
    setActive(next) {
      active = Boolean(next);
      if (!active) {
        releaseMaps(held);
        held = {};
      }
      if (active || !pending) return;
      pending.abort.abort();
      pending = null;
      tries--;
      status = "waiting";
    },
    take({ revealed: open = false, running = true, cut = false, hidden = false, eye = null } = {}) {
      if (open) revealed = true;
      start();
      // The words' shade draws in and lets out again over a second and a half, never at a cut.
      const now = performance.now(),
        step = Math.min((now - eased) / 1500, 0.1);
      eased = now;
      if (tide) tide.filmBayOn.value = Number(shown());
      if (landed && near) {
        const want = shown() ? uniforms.coastStudy.value : 0;
        near.value += Math.max(-step, Math.min(step, want - near.value));
      }
      // The Next button is no cut of the tour's, but its eye jumps.
      const jumped = Boolean(eye && last && Math.hypot(...eye.map((v, k) => v - last[k])) > 3);
      last = eye;
      const unseen = cut || jumped || !(uniforms.coastStudy?.value > 0.5);
      if ((landed || status === "ready") && !disposed) {
        if (landed) fitCliff();
        // (The film's stone may land after the water.)
        if (!fitting && (cut || jumped || ++looked % 30 === 0)) {
          fitting = true;
          paced(fitStone(), { next, wanted })
            .catch((error) => {
              globalThis.BabelSite?.sceneDebug && console.warn("film water", error);
            })
            .finally(() => {
              fitting = false;
            });
        }
        if (unseen && linked.size) {
          for (const part of linked) waiting.delete(part);
          linked.clear();
        }
      }
      if (landed || disposed || !active || status !== "ready") return false;
      if (running && !cut && !hidden && !jumped) return false;
      fitCliff();
      // The cliff paints no water on its lip while the film's own runs over it.
      const run = land?.run?.();
      if (run) {
        const { w } = run;
        Object.defineProperty(run, "w", {
          configurable: true,
          enumerable: true,
          get: () => (shown() ? 0 : w),
          set() {},
        });
      }
      parent().add(sea);
      landed = true;
      if (tide) {
        tide.filmBayA.value = owned.passes.textures.wBayA;
        tide.filmBayC.value = owned.passes.textures.wBayC;
      }
      status = "landed";
      return true;
    },
    dispose() {
      disposed = true;
      releaseMaps(held);
      held = {};
      if (near) near.value = 0;
      if (tide) {
        tide.filmBayOn.value = 0;
        tide.filmBayA.value = tide.filmBayC.value = null;
      }
      pending?.abort.abort();
      pending = null;
      if (sea) {
        standCliff();
        sea.removeFromParent();
        for (const part of [sea, ...sea.children]) {
          // The wet stone lies on the cliff's own points, which are the cliff's to free.
          if (part.name !== "FilmWetStone") part.geometry.dispose();
          part.material.dispose();
        }
      }
      if (owned) {
        owned.passes.dispose();
        owned.splashes?.dispose();
        owned.tiles?.dispose();
        if (!sea) owned.skin?.dispose();
        releaseMaps(owned.maps);
      }
      owned = null;
      landed = false;
    },
  };
}
