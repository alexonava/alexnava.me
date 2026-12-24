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
  NearestFilter,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RGBAFormat,
  RGFormat,
  RawShaderMaterial,
  RedFormat,
  RepeatWrapping,
  GLSL3,
  Scene,
  ShaderMaterial,
  SrcAlphaFactor,
  Texture,
  UnsignedByteType,
  Vector4,
  WebGLMultipleRenderTargets,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import { createMirror, createPlain, glsl, plainSteps, plainTiles, vec } from "./film-plain.js";
import {
  beachColour,
  beachFloor,
  beachFragment,
  beachGeometry,
  beachHeight,
  beachVertex,
  BEACH,
  bedGlsl,
  frothGlsl,
  PAIR,
  readBeach,
  shoreFragment,
} from "./film-beach.js";
import {
  fallsGeometryFilm,
  footFragment,
  footGeometry,
  footVertex,
  landingGlsl,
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
  typeof __BABEL_FILM_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_FILM_URLS__)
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
// Where and when the bay's waves strike stone in its loop (read from the run itself): the
// second, place (s, n), how high the water is thrown, and which of the filmed bursts
// (2: both at once, the great stack's own, lit from behind).
// Each comes back at its own height, and now and then not at all, so no two sets repeat.
export const BURSTS = Object.freeze(
  [
    [1.95, -40.9, 161.2, 7, 2],
    [8.0, -40.4, 161.2, 11, 2],
    [14.0, -40.8, 161.2, 9.4, 2],
    [2.4, -26.5, 159.5, 6, 0],
    [8.4, -56.5, 151.5, 5, 1],
    [13.6, -64.5, 154, 6, 0],
    [4.4, 4.5, 143.5, 6.5, 0],
    [5.4, 19.5, 134.5, 6.5, 1],
    [9.65, 8.5, 142.5, 6, 1],
    [10.4, 19.5, 134.5, 7.5, 0],
    [15.65, 19.5, 134.5, 6, 1],
    [20.9, 25.5, 132.5, 5, 0],
    [4.4, -87.5, 128.5, 6, 1],
    [10.15, -87.5, 128.5, 7.5, 0],
    [15.65, -87.5, 128.5, 8, 1],
    [9.65, -98.5, 134.5, 6, 0],
    [15.15, -100.5, 134.5, 7, 1],
    [11.4, -99.5, 177.5, 6, 0],
    [10.15, -8.5, 134.5, 5, 1],
    [19.2, -40.9, 161.2, 5, 2],
  ].map(Object.freeze),
);
// The filmed bursts: cells across and down, moments each, seconds between, and the feet a cell spans.
export const BURST = Object.freeze({
  columns: 8,
  rows: 6,
  moments: 24,
  step: 0.068,
  span: Object.freeze([16, 13.5]),
  sink: 0.8,
  height: 9,
});
export const FILM_WATER = Object.freeze({
  timeoutMs: 30000,
  maxBytes: 640 * 1024,
  grid: Object.freeze([420, 330]),
  files: Object.freeze([
    "level",
    "white",
    "inshore",
    "along",
    "floor",
    "burst",
    "foam",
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
  ]),
  // The sand's own points (film-beach.js readBeach()).
  mesh: "beach",
  // Pictures of two grey planes, one above the other: each becomes one map the card can shrink.
  pairs: Object.freeze(["beach-grain", "beach-grit", "falls", "splash"]),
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

const SCREEN = `in vec3 position;out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const HEAD = `precision highp float;precision highp sampler2D;in vec2 vUv;`;

// One patch of the wind's sea: how far each place moves (x, up, z), then its slope, the
// slope's square (so a far pixel knows how rough the water under it is) and how far the
// surface gathers there.
const windFragment = (patch) => {
  const a =
      Math.atan2(SWELL[0][3] * TZ + SWELL[0][4] * NZ, SWELL[0][3] * TX + SWELL[0][4] * NX) +
      patch.turn * RAD,
    [c, s] = [Math.cos(a), Math.sin(a)];
  return `${HEAD}
layout(location=0) out vec4 oMove;layout(location=1) out vec4 oSlope;
uniform sampler2D wWaves;uniform float wRow;
void main(){
vec3 m=vec3(0.);vec2 g=vec2(0.);vec3 j=vec3(0.);
for(int i=0;i<${WIND.waves};i++){vec4 w=texelFetch(wWaves,ivec2(i,int(wRow)),0);
float t=6.2831853*dot(w.xy,vUv)+w.w,k=${glsl((2 * Math.PI) / patch.width)}*length(w.xy),S=sin(t),C=cos(t);
vec2 d=mat2(${glsl(c)},${glsl(s)},${glsl(-s)},${glsl(c)})*normalize(w.xy);
m+=vec3(-d.x*S,C,-d.y*S)*w.z;g-=d*k*w.z*S;j-=vec3(d*d,d.x*d.y)*k*w.z*C;}
j*=${glsl(patch.chop)};m.xz*=${glsl(patch.chop)};
float J=(1.+j.x)*(1.+j.y)-j.z*j.z;
g/=max(1.+j.xy,.4);
oMove=vec4(m,1.);oSlope=vec4(g,dot(g,g),J);}`;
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
// to the instant between, so a breaking front slides on and never fades across.
const bayFragment = () => {
  const { box, columns, rows, level, speed, floor, rate } = BAY,
    [, , along, out] = box;
  return `${HEAD}
layout(location=0) out vec4 oA;layout(location=1) out vec4 oB;layout(location=2) out vec4 oC;
uniform sampler2D wLevel,wWhite,wInshore,wAlong,wFloor;uniform float wFrame;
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
void main(){
vec2 p=vUv*${vec([out, along])};float i=floor(wFrame),f=wFrame-i;
float bed=texture(wFloor,vUv).r*${glsl(floor[1])}${floor[0] < 0 ? "-" : "+"}${glsl(Math.abs(floor[0]))};
// Waves run in toward the shore (n falls), as fast as the water is deep.
float run=sqrt(32.2*clamp(-bed,.6,12.))/${glsl(rate)};vec2 go=vec2(-run,.15*run);
float e=at(p,go,f,i),e1=at(p+vec2(1.,0.),go,f,i),e2=at(p-vec2(1.,0.),go,f,i),e3=at(p+vec2(0.,1.),go,f,i),e4=at(p-vec2(0.,1.),go,f,i);
vec2 u=mix(flow(p,i),flow(p,i+1.),f);
vec2 slip=vec2(-u.y,u.x)/${glsl(rate)};
float w0=mix(smoothRead(wWhite,p-slip*f,i),smoothRead(wWhite,p+slip*(1.-f),i+1.),f);
float r=mix(smoothRead(wWhite,p-go*f,i),smoothRead(wWhite,p+go*(1.-f),i+1.),f);
float old=min(w0*2.,1.),roll=smoothstep(.5,.9,r);
// How steeply the water climbs toward where it runs.
vec2 grad=vec2(e1-e2,e3-e4)*.5,way=vec2(-u.y,u.x);float pace=length(way);
float front=max(-dot(grad,way/max(pace,.05)),0.)*smoothstep(.6,2.2,pace);
oA=vec4(e,old,roll,bed);
oB=vec4(${glsl(TX)}*u.x-${glsl(NX)}*u.y,${glsl(TZ)}*u.x-${glsl(NZ)}*u.y,front,pace);
// Back along the water that is here now: where each front it has met broke, it still carries
// that front's foam; and how high the water has stood here of late, falling as it drains.
vec2 q=p;float trail=0.,high=e;
for(int k=0;k<${TRAIL};k++){float a=wFrame-.5-float(k),j=floor(a);vec2 v=(vec2(plain(wAlong,q,j),plain(wInshore,q,j))*2.-1.);v=sign(v)*v*v*${glsl(speed)};
q-=vec2(-v.y,v.x)*${glsl(1 / rate)};float age=(float(k)+.5)*${glsl(1 / rate)},b=smoothstep(.52,.86,mix(plain(wWhite,q,j),plain(wWhite,q,j+1.),a-j));
trail=max(trail,b*exp(-age/1.9));high=max(high,plain(wLevel,p,j)*${glsl(level[1])}-${glsl(level[0] * level[1])}-age*.42);}
oC=vec4(${vec([NX, NZ])}*grad.x+${vec([TX, TZ])}*grad.y,high,trail);}`;
};

// The foam's map: its rank (a cover A whitens the A highest share), its relief as a slope, its height.
const FOAM = `${HEAD}
out vec4 o;uniform sampler2D wTile;
float at(vec2 u,float k){return texture(wTile,vec2(fract(u.x),(clamp(fract(u.y),.001,.999)+k)*.5)).r;}
void main(){const float d=1./512.;vec2 g=vec2(at(vUv+vec2(d,0.),1.)-at(vUv-vec2(d,0.),1.),at(vUv+vec2(0.,d),1.)-at(vUv-vec2(0.,d),1.));
o=vec4(at(vUv,0.),clamp(g*1.6+.5,0.,1.),at(vUv,1.));}`;
// White water at p (world x, z) for a cover k. Low cover is lace: threads that hang together, thin
// and part see-through, thicker where they meet; more closes the cells; full cover is froth. Two
// copies ride the current in turn and fade into each other. Returns (how white, its slope, its height).
export const whiteGlsl = `
vec4 whiteTile(vec2 p,vec2 dx,vec2 dy,float a,float size,vec2 off){float c=cos(a),s=sin(a);mat2 T=mat2(s,c,c,-s)/size;vec4 t=textureGrad(wFoam,T*p+off,T*dx,T*dy);vec2 g=t.yz-.5;t.yz=vec2(g.x*s+g.y*c,g.x*c-g.y*s);return t;}
vec4 whiteAt(vec2 p,vec2 dx,vec2 dy,float k,vec2 flow,float t){
if(k<.012)return vec4(0.);
float A=clamp(k+1.5*(whiteTile(p,dx,dy,.9,17.3,vec2(0.)).x-.5)*k*(1.-k),0.,1.)*smoothstep(.012,.10,k),px=max(length(dx),length(dy));
vec2 o=p+.62*(vec2(whiteTile(p,dx,dy,.2,10.4,vec2(0.)).w,whiteTile(p,dx,dy,1.7,10.4,vec2(.4,.2)).w)-.5);
// Far off a pixel holds the whole pattern: its share of white is then the cover itself.
float w=mix(.085+.10*A,.5,smoothstep(3.,40.,px*160.)),op=0.,milk=0.;vec3 h=vec3(0.);
for(int i=0;i<2;i++){float x=t/3.+.5*float(i),j=floor(x),ph=x-j,m=1.-abs(2.*ph-1.),a=i==0?.35:1.75;
vec2 off=fract(vec2(.37,.71)*j+vec2(.61,.23)*float(i)),q=o-flow*(ph-.5)*1.65;
vec4 r=whiteTile(q,dx,dy,a,3.2,off);float fine=whiteTile(q,dx,dy,a+1.1,.83,off).x-.5;
r.x=clamp(r.x+.20*fine*(.4+A),0.,1.);
op+=m*smoothstep(1.-A-w,1.-A+w,r.x)*mix(.40+.38*A,1.,smoothstep(0.,.22+.35*A,r.x-1.+A+w));milk+=m*clamp(.75+1.1*fine,0.,1.2);h+=m*r.yzw;}
milk=min(milk,1.)*.55*smoothstep(.22,.95,A);h.xy*=1.-smoothstep(.02,.2,px);
return vec4((1.-(1.-min(op,1.))*(1.-milk))*.97,h);}`;

// The large water at p (world x, z), shared by the mesh and its shading: seaBig() moves the
// place and returns (move, height above still water) and `crest`, how far it rears.
const bigGlsl = () => {
  const [s0, n0, ds, dn] = BAY.box,
    [, k0, w0] = SWELL[0],
    head = [SWELL[0][3] * TX + SWELL[0][4] * NX, SWELL[0][3] * TZ + SWELL[0][4] * NZ],
    speed = w0 / k0;
  return `uniform sampler2D wBayA,wBayB,wBayC,wFoam,wShore;uniform vec4 wBeach;uniform vec4 wSwell[${SWELL.length + 3}];uniform vec2 wCount;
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
// How high the white water rolling down a front stands, feet.
float rollLift(vec2 p,float roll,float lod){return roll<.02?0.:roll*(.8*(textureLod(wFoam,mat2(.8,.6,-.6,.8)*p/15.,lod+4.).w-.4)+.28);}
// slope: the open sea's alone (the bay's own comes from its pictures, by the pixel).
vec4 seaBig(vec2 p,out float crest,out vec2 slope){
vec2 uv=bayAt(p);float in_=bayShare(uv),h=0.;vec2 mv=vec2(0.);crest=0.;slope=vec2(0.);
if(in_<1.){
for(int i=0;i<${SWELL.length + 3};i++){float t=dot(wSwell[i].xy,p)+wSwell[i].w,c=cos(t);h+=wSwell[i].z*sin(t);mv+=normalize(wSwell[i].xy)*wSwell[i].z*c;slope+=wSwell[i].xy*wSwell[i].z*c;}
vec3 q=seaBreak(p);float k=q.y*smoothstep(.1,1.,h)*(1.-in_);
float side=q.x>0.?9.:110.,ridge=exp(-q.x*q.x/side);
h+=k*${glsl(BREAK.rear)}*ridge;slope-=${vec(head)}*k*${glsl(BREAK.rear)}*ridge*2.*q.x/side;slope*=1.-in_;
mv+=${vec(head)}*k*${glsl(BREAK.lean)}*exp(-(q.x-.4)*(q.x-.4)/14.);crest=k*ridge*1.4;
}
if(in_>0.){vec4 a=textureLod(wBayA,uv,0.),b=textureLod(wBayB,uv,1.6);float mean=textureLod(wBayA,uv,4.).x,hi=max(a.x-mean,0.);
vec2 k=bayRear(b.z),way=b.xy/max(length(b.xy),.05);
h=mix(h,a.x+k.x*hi*${glsl(BREAK.bay)}+rollLift(p,min(a.z*1.2,1.),0.),in_);mv=mix(mv,way*k.y*.75*hi*(1.+.25*hi),in_);crest=max(crest,in_*(k.x*hi+.35*hi));
if(wBeach.z>0.){vec2 q=shoreUv(p);if(all(greaterThan(q,vec2(0.)))&&all(lessThan(q,vec2(1.)))){vec4 w=textureLod(wShore,q,0.);float own=shoreOwns(q,w.x)*in_;h=mix(h,w.w+w.x+rollLift(p,w.y*smoothstep(.02,.4,w.x)*.35,0.),own);mv*=1.-own;crest*=1.-own;}}}
return vec4(mv.x,h,mv.y,in_);}`;
};

export function filmSeaVertex({ level, slope }) {
  const [a, b] = WIND.patches;
  return `uniform sampler2D wMoveA,wMoveB;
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
float crest;vec2 g;vec4 big=seaBig(p,crest,g);vec3 mv=big.xyz;
float lodA=log2(max(gap*${glsl(WIND.size / a.width)}*.7,1.)),lodB=log2(max(gap*${glsl(WIND.size / b.width)}*.7,1.));
float still=mix(1.,.8,big.w);
if(big.w>0.){vec4 a=textureLod(wBayA,bayAt(p),0.);still*=mix(1.,smoothstep(.3,3.,a.x-a.w),big.w);}
mv+=textureLod(wMoveA,${patchUv(a, "p")},lodA).xyz*still;
if(gap<6.)mv+=textureLod(wMoveB,${patchUv(b, "p")},lodB).xyz*still;
// Far out nothing it does is seen to move it: the horizon is one straight line.
mv*=1.-smoothstep(500.,1500.,t);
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
export function filmSeaFragment({ pars, mirror, shore, finish, f0, mask, shade }) {
  const [a, b, c] = WIND.patches,
    { absorb, deep, bed, glow, sky } = FILM_WATER;
  return `${pars}
uniform sampler2D wSlopeA,wSlopeB,wSlopeC;
${bedGlsl(BAY.box)}
${frothGlsl}
varying vec4 vBig;varying vec2 vP;
${bigGlsl()}
${whiteGlsl}
${landingGlsl}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;
vec3 P=vSeaW,E=-V;vec2 dx=dFdx(vP),dy=dFdy(vP);float fp=max(length(dx),length(dy));
float d=seaCoast(P.xz),z=-d,b=slateBehindText();
if(z<70.)seaSun=seaShadow(P,vec3(0.,1.,0.));
vec2 uv=bayAt(vP);float in_=bayShare(uv),own=0.;
vec4 A=vec4(0.,0.,0.,-30.),B=vec4(0.),C=vec4(0.),S=vec4(0.,0.,99.,-30.);vec2 bs=vec2(0.);
if(in_>0.){A=texture2D(wBayA,uv);B=texture2D(wBayB,uv);C=texture2D(wBayC,uv);bs=C.xy*(1.+bayRear(B.z).x*${glsl(BREAK.bay)});}
float eta=P.y-vSeaY,depth=mix(30.,max(A.x-A.w,0.),in_);
// Over the beach the water is the run-up's own sheet, on the sand.
if(in_>0.&&wBeach.z>0.){vec2 q=shoreUv(vP);if(all(greaterThan(q,vec2(0.)))&&all(lessThan(q,vec2(1.)))){
S=texture2D(wShore,q);own=shoreOwns(q,S.x);
if(S.x<-.012&&own>.5)discard;
vec2 e=vec2(1.5/256.,0.);vec4 n1=texture2D(wShore,q+e.xy),n2=texture2D(wShore,q-e.xy),n3=texture2D(wShore,q+e.yx),n4=texture2D(wShore,q-e.yx);
vec2 g=vec2(max(n1.x,-.05)+n1.w-max(n2.x,-.05)-n2.w,max(n3.x,-.05)+n3.w-max(n4.x,-.05)-n4.w)*${glsl(256 / 3 / 48)};
bs=mix(bs,${vec([TX, TZ])}*g.x+${vec([NX, NZ])}*g.y,own);depth=mix(depth,max(S.x,0.),own);}}
// Slicks: the breeze lies on the water in broad, wandering patches.
float slick=seaNoise(mat2(.8,.6,-.6,.8)*vP/118.+seaTime*vec2(.006,.004))*.6+seaNoise(mat2(.28,-.96,.96,.28)*vP/43.-seaTime*vec2(.009,.003))*.4;
// (Cat's paws, smaller and quicker, so no two stretches of it are ruffled alike.)
float paws=seaNoise(mat2(.6,-.8,.8,.6)*vP/19.+seaTime*vec2(.03,.05))*.65+seaNoise(mat2(.96,.28,-.28,.96)*vP/7.3-seaTime*vec2(.06,.02))*.35;
float breeze=mix(.55,1.35,smoothstep(.28,.72,slick)),lee=mix(1.,.85,in_)*mix(1.,smoothstep(0.,1.2,depth),in_);
vec4 sa=texture2D(wSlopeA,${patchUv(a, "vP")}),sb=texture2D(wSlopeB,${patchUv(b, "vP")}),sc=texture2D(wSlopeC,${patchUv(c, "vP")}+seaTime*.003);
float ka=lee,kb=lee*mix(1.,breeze,.6)*mix(.5,1.45,smoothstep(.25,.75,paws)),kc=breeze*mix(.35,1.5,smoothstep(.2,.8,paws))*mix(.3,1.,lee);
vec2 gw=vBig.xy+bs*in_,g=gw+sa.xy*ka+sb.xy*kb+sc.xy*kc;
float v=.0006+max(sa.z-dot(sa.xy,sa.xy),0.)*ka*ka+max(sb.z-dot(sb.xy,sb.xy),0.)*kb*kb+max(sc.z-dot(sc.xy,sc.xy),0.)*kc*kc;
// Where the falls land the water boils.
vec4 land=flowLanding(P.xz,seaTime);g+=land.zw*land.y;v+=.012*land.x;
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
float ag=sqrt(v*mix(1.,.5,smoothstep(120.,900.,L))+turn+.0009);
// (Its own facets, untilted: a sun low before the eye lights the slopes that lean away.)
vec3 Ns=normalize(vec3(-g.x,1.,-g.y));Ns=normalize(Ns+E*max(.004-dot(Ns,E),0.));vec3 glit=seaGGX(Ns,E,ag,${glsl(f0)});float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=1.+4.6*smoothstep(150.,1200.,L);
// Near the eye each glint stands alone and keeps its gold; only the far road runs to white.
float gk=mix(.8,mix(1.35,5.,smoothstep(90.,380.,L)),1.-smoothstep(.1,.24,seaKey.y));// Seen from above each keeps its own light and dark: a soft shoulder, never one flat tone.
glit*=mix(gk*(1.-exp(-gY/gk)),.30*gk*log(1.+gY/gk),smoothstep(.26,.50,E.y)*coastStudy)/max(gY,1e-5);
// Far off the road gathers gold under the sun.
glit*=mix(vec3(1.),vec3(1.5,1.28,.98),coastStudy*smoothstep(350.,1500.,L));
glit*=1.-rockHides;
refl*=1.-${glsl(shade)}*b;glit*=1.-${glsl(shade)}*b;
// The water's own body: light gone down, scattered back up and dyed by its depth; the bed
// under the shallows; air beaten into it pales it.
float sunOn=seaSun;seaSun=1.;vec3 down=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*mix(.5,1.,sunOn);seaSun=sunOn;
vec3 floor_=${vec(bed)};
if(in_>0.&&depth<22.){vec3 T=refract(V,N,.75);vec2 q=vP+T.xz/max(-T.y,.3)*min(depth,8.);floor_=bayBed(vec2(dot(q,${vec([TX, TZ])}),dot(q,${vec([NX, NZ])})))*.44;}
vec3 thick=exp(-${vec(absorb)}*depth*2.4)*in_,body=mix(${vec(deep)},floor_,thick)*down;
// Sun through a rearing crest: the thinner the lip, the brighter and greener.
float rear=max(vBig.w,0.)+max(eta-.9,0.)*.22,through=pow(clamp(dot(normalize(V.xz),normalize(seaKey.xz)),0.,1.),3.);
float face=smoothstep(-.02,.3,dot(gw*.7+g*.6,normalize(V.xz)));
vec3 shine=seaKeyColor*(.35+.65*sunOn)*through*${vec(glow)}*.09*min(rear,1.8)*(.05+.95*face)*smoothstep(.3,1.9,eta);
body+=shine;
vec3 c=body*(1.-F)+refl+glit;
// White water: what rolls down a breaking front, the trail it leaves, what the bay still
// carries, what a crest spills out at sea, and what gathers where stone and falls beat it.
float sf=0.;
${shore}
vec3 q=in_<1.?seaBreak(vP):vec3(0.);float out_=1.-in_;
vec2 sn=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([NX, NZ])}));
float roll=smoothstep(.05,.7,A.z)*in_;
// Old foam lies in lines along the crests that left it, drawn thin between them.
float lines=seaNoise(vec2(sn.x/19.+3.,(sn.y+2.6*seaNoise(sn/11.+seaTime*.02))/2.9+seaTime*.22))*.65+seaNoise(vec2(sn.x/7.,(sn.y+1.4*seaNoise(sn/5.))/1.35-seaTime*.15))*.35;
float old=max(pow(clamp(A.y,0.,1.),.8)*mix(.10,1.05,smoothstep(.34,.7,lines)),C.w*mix(.55,.95,lines))*in_*(1.-own);
float away=1.-smoothstep(420.,1050.,L),spill=q.y*out_*away*smoothstep(.1,1.,vBig.z);
roll=max(roll,spill*smoothstep(-3.5,-.3,q.x)*(1.-smoothstep(1.5,6.,q.x)));
old=max(old,spill*step(q.x,0.)*exp(-q.z/3.4)*mix(.35,1.,smoothstep(.3,.65,seaNoise(vP/3.1)))*.8);
// A few small caps where the chop gathers most.
float cap=(1.-smoothstep(.30,.52,sa.w*mix(1.,sb.w,.8)))*smoothstep(.62,.8,slick)*out_*away;old=max(old,cap*.45);
// At the stone: a thin line where it laps, and what each wave throws back.
float rim=min(z,se),lift=max(C.z-A.x,0.)*in_;
float lap=(1.-smoothstep(0.,.5+1.5*smoothstep(-.6,1.6,eta)+1.6*smoothstep(.2,1.4,lift),rim))*(.25+.75*smoothstep(.3,.62,seaNoise(vP*.6+seaTime*vec2(.05,.03))));
old=max(old,lap*.62*(1.-own));
// And the broken water that heaves about its foot, fed by every wave that has just struck it.
float heave=seaNoise(vP/6.1+seaTime*vec2(.03,-.05))*.6+seaNoise(vP/2.3-seaTime*vec2(.08,.05))*.4;
old=max(old,(1.-smoothstep(1.,11.,rim+7.*(heave-.5)))*smoothstep(.36,.62,heave)*(.42+.4*smoothstep(.3,1.6,lift))*step(L,420.)*(1.-own));
// The run-up: its own white water, and the bright thread along the sheet's edge.
old=max(old,own*max(S.y,.6*(1.-smoothstep(.02,.09,S.x))*(.45+S.y)));
vec2 flow=B.xy;flow*=min(1.,7./max(length(flow),.01));
flow+=land.zw*3.*land.x;old=max(old,land.x*.86);roll=max(roll,smoothstep(.62,1.,land.x)*.9);
float k=clamp(max(old,roll*.97),0.,.97),foamed=0.;
if(k>.012){
vec4 f=whiteAt(vP,dx,dy,k,flow,seaTime);
// (Its lumps are read soft: only their broad slope leans the froth to the light.)
vec2 ax=vec2(max(.46,fp),0.);vec4 r1=whiteTile(vP,ax,ax.yx,.6435,15.,vec2(0.)),r2=whiteTile(vP,ax*.42,ax.yx*.42,-1.287,5.3,vec2(0.));
vec2 fg=f.yz*2.4*(1.-smoothstep(.015,.09,fp))+(r1.yz*7.+r2.yz*6.)*mix(.25,1.,roll)*(1.-smoothstep(.12,.7,fp));fg/=max(length(fg)/1.5,1.);
vec3 Nf=normalize(vec3(-gw.x-sa.x*ka-fg.x,1.,-gw.y-sa.y*ka-fg.y));
float keep=seaSun;seaSun=0.;vec3 skyOn=seaLight(normalize(Nf+vec3(0.,1.,0.)),babelFlash.x*(1.-b));seaSun=keep;
float hollow=mix(.66,1.,smoothstep(.12,.72,f.w));
vec3 white=frothLight(Nf,seaKey,seaKeyColor*seaSun/SEA_PI*mix(.7,1.,hollow),skyOn*hollow*1.3);
// Behind the text it stands in shade, not thinner: past the frame's text knee it would go one flat tone.
white*=mix(1.,.5*hollow*hollow,b);foamed=clamp(f.x,0.,1.)*(1.-.2*b);
// Under and about it the water is pale with drowned bubbles.
c=mix(c,down*vec3(.045,.062,.058)+refl*.8+glit*.5,clamp(k*k*.8,0.,.5)*(1.-foamed)*(1.-own));
c=mix(c,white,foamed);
}
${
  // The standing mist (mistFragment()) takes the place of most of the page's own spray here.
  finish.replace("seaSpray(P,vSeaY)", "seaSpray(P,vSeaY)*.35")
}`;
}

// The bursts: a card each, turned to the lens about its foot, standing on the water's level.
export function burstGeometry(bursts = BURSTS) {
  const position = new Float32Array(bursts.length * 12),
    strike = new Float32Array(bursts.length * 16),
    kind = new Float32Array(bursts.length * 12),
    index = new Uint16Array(bursts.length * 6);
  bursts.forEach(([time, s, n, height, which], i) => {
    for (let k = 0; k < 4; k++) {
      position.set([(k & 1) - 0.5, k >> 1, 0], (i * 4 + k) * 3);
      strike.set([time, s * TX + n * NX, s * TZ + n * NZ, height], (i * 4 + k) * 4);
      kind.set([which, i, BAY.loop], (i * 4 + k) * 3);
    }
    index.set(
      [0, 1, 2, 1, 3, 2].map((k) => i * 4 + k),
      i * 6,
    );
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("aStrike", new BufferAttribute(strike, 4));
  geometry.setAttribute("aKind", new BufferAttribute(kind, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}
export const burstVertex = ({ level }) => `uniform float seaTime;
attribute vec4 aStrike;attribute vec3 aKind;
varying vec3 vSeaW;varying vec4 vSlateClip;varying float vSeaY,vFoot;varying vec3 vCard;
${bigGlsl()}
void main(){
float y0=modelMatrix[3].y+${glsl(level)},age=mod(seaTime-aStrike.x,aKind.z),turn=floor((seaTime-aStrike.x)/aKind.z);
float luck=wHash(vec3(aKind.y*1.7,mod(turn,977.),4.2)),size=aStrike.w/${glsl(BURST.height)}*(aKind.y<2.5?mix(.8,1.12,luck):mix(.55,1.18,luck)*step(.12,luck));
vec2 at=aStrike.yz,toward=normalize(at-cameraPosition.xz);
float still=textureLod(wBayA,bayAt(at),1.).x;
vFoot=still*.6;float flip=wHash(vec3(turn,aKind.y,9.1))>.5&&aKind.y>2.5?-1.:1.;
vSeaW=vec3(at.x,y0+still*.6,at.y)+vec3(-toward.y,0.,toward.x)*position.x*${glsl(BURST.span[0])}*size*(aKind.x>1.5?.66:1.)+vec3(0.,position.y*(aKind.x>1.5?.98:1.)*${glsl(BURST.span[1])}-${glsl(BURST.sink)},0.)*size;
vCard=vec3(position.x*flip+.5,1.-position.y,age/${glsl(BURST.step)}+aKind.x*${glsl(BURST.moments)});vSeaY=y0;
gl_Position=age<${glsl(BURST.step * (BURST.moments - 1))}&&size>0.?projectionMatrix*viewMatrix*vec4(vSeaW,1.):vec4(2.,2.,2.,1.);
vSlateClip=gl_Position;
}`;
export const burstFragment = ({ pars }) => `${pars}
uniform sampler2D wBurst;varying vec3 vCard;varying float vFoot;
float moment(float f,vec2 at){vec2 cell=vec2(mod(f,${glsl(BURST.columns)}),floor(f/${glsl(BURST.columns)}));return texture2D(wBurst,(cell+clamp(at,.004,.996))/${vec([BURST.columns, BURST.rows])}).r;}
void main(){
float i=floor(vCard.z),f=vCard.z-i,own=step(${glsl(2 * BURST.moments)},vCard.z);
float A,tone=1.;vec2 at=vCard.xy;
if(own<.5)A=mix(moment(i,at),moment(i+1.,at),f);
else{i-=${glsl(2 * BURST.moments)};vec2 to=vec2(1.02-at.x,at.y*.80+.19);float a=mix(moment(i,at),moment(i+1.,at),f),o=mix(moment(i+${glsl(BURST.moments)},to),moment(i+${glsl(BURST.moments + 1)},to),f);A=1.-pow((1.-a)*(1.-o),1.9);
// Its foot is torn, not a line: it stands in the wave that threw it.
A*=smoothstep(.04,.30,1.-at.y+.24*(seaNoise(vec2(at.x*9.,vCard.z*.6))-.5));tone=mix(.45,1.25,clamp(a-o*.6+.35,0.,1.));}
if(A<.004)discard;
float b=slateBehindText(),thick=-log(1.-min(A,.985)),inside=(1.-exp(-thick))/max(thick,1e-3);
vec3 E=normalize(cameraPosition-vSeaW);seaSun=seaShadow(vSeaW,vec3(0.,1.,0.));
// Drops pass the sun on, forward most of all: thin edges burn, the thick heart takes the sky's light.
vec3 sun=seaKeyColor*seaSun*(seaHG(dot(-seaKey,E),.72)*.34+.04)*mix(mix(.12,1.,inside),mix(.6,1.9,inside),own);
sun*=tone;float sY=dot(sun,vec3(.2126,.7152,.0722)),top=mix(1.15,1.02,own);sun*=top*(1.-exp(-sY/top))/max(sY,1e-4);
vec3 c=.42*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))+sun;A*=smoothstep(-.5,1.5,vSeaW.y-vSeaY-vFoot+1.4*(seaNoise(vSeaW.xz*1.7+vCard.z*.05)-.5));
gl_FragColor=vec4(c,min(A*1.05,1.)*(1.-.9*b));
}`;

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
  "beach-ground": { mips: true },
  "beach-lay": { mips: true },
  "bay-sand": { mips: true },
};
export async function loadFilmWater({ signal, fetcher = globalThis.fetch, loadImage } = {}) {
  const made = {},
    own = fetcher === globalThis.fetch ? {} : { fetcher };
  try {
    await Promise.all([
      ...FILM_WATER.files.map(async (name) => {
        const image = await loadImage(urls[`water-${name}.webp`], {
          signal,
          maxBytes: FILM_WATER.maxBytes,
          orientation: "from-image",
          ...own,
        });
        made[name] = plane(image, LOOK[name]);
      }),
      (async () => {
        const response = await fetcher(urls[`water-${FILM_WATER.mesh}.bin`], { signal });
        if (!response.ok) throw new Error("Beach response");
        const shape = await readBeach(await response.arrayBuffer());
        made.shore = beachFloor(shape);
        made.shore.userData.shape = shape;
      })(),
    ]);
    beachColour(made["beach-sand"]);
    return made;
  } catch (error) {
    releaseMaps(made);
    throw error;
  }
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
  const scene = new Scene(),
    lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    triangle = new BufferGeometry(),
    target = (
      width,
      height,
      count,
      { type = HalfFloatType, format = RGBAFormat, repeat = true, anisotropy = 8 } = {},
    ) => {
      const options = {
          type,
          format,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
          magFilter: LinearFilter,
        },
        made =
          count > 1
            ? new WebGLMultipleRenderTargets(width, height, count, options)
            : new WebGLRenderTarget(width, height, options);
      for (const map of [made.texture].flat()) {
        map.type = type;
        map.format = format;
        map.colorSpace = NoColorSpace;
        map.generateMipmaps = true;
        map.minFilter = LinearMipmapLinearFilter;
        map.magFilter = LinearFilter;
        map.anisotropy = anisotropy;
        if (repeat) map.wrapS = map.wrapT = RepeatWrapping;
      }
      return made;
    };
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const sheet = new Mesh(triangle);
  sheet.frustumCulled = false;
  scene.add(sheet);
  const waves = WIND.patches.map((patch, i) => windWaves(patch, WIND.waves, i + 11)),
    data = new Float32Array(WIND.waves * waves.length * 4),
    table = new DataTexture(data, WIND.waves, waves.length, RGBAFormat, FloatType);
  table.minFilter = table.magFilter = NearestFilter;
  waves.forEach((list, row) =>
    list.forEach(({ n, height }, i) => data.set([...n, height, 0], (row * WIND.waves + i) * 4)),
  );
  const pass = (fragmentShader, uniforms) =>
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: SCREEN,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      }),
    wind = WIND.patches.map((patch, row) => ({
      target: target(WIND.size, WIND.size, 2),
      material: pass(windFragment(patch), { wWaves: { value: table }, wRow: { value: row } }),
    })),
    bay = {
      target: target(BAY.box[3] * 2, BAY.box[2] * 2, 3, { repeat: false, anisotropy: 4 }),
      material: pass(bayFragment(), {
        wLevel: { value: maps.level },
        wWhite: { value: maps.white },
        wInshore: { value: maps.inshore },
        wAlong: { value: maps.along },
        wFloor: { value: maps.floor },
        wFrame: { value: 0 },
      }),
    },
    foam = target(512, 512, 1, { type: UnsignedByteType }),
    // The beach's run-up at this instant; with no beach (a test's own maps) there is none.
    ground = maps.shore?.userData.shape,
    shore = ground && {
      target: target(BEACH.size, BEACH.size, 1, { repeat: false, anisotropy: 1 }),
      material: pass(shoreFragment(), {
        wWash: { value: maps["beach-wash"] },
        wDry: { value: maps["beach-dry"] },
        wGround: { value: maps.shore },
        wSide: { value: ground.size },
        wTime: { value: 0 },
      }),
    },
    pairs = {};
  const draw = (into, material) => {
    sheet.material = material;
    renderer.setRenderTarget(into);
    renderer.render(scene, lens);
  };
  // Draws into the water's own targets and hands the renderer back as it was.
  const within = (work) => {
    const into = renderer.getRenderTarget(),
      face = renderer.getActiveCubeFace(),
      level = renderer.getActiveMipmapLevel(),
      { autoUpdate } = renderer.shadowMap,
      { autoClear } = renderer,
      reset = renderer.info.autoReset;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    try {
      work();
    } finally {
      renderer.setRenderTarget(into, face, level);
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.autoClear = autoClear;
      renderer.info.autoReset = reset;
    }
  };
  let last = null;
  return {
    textures: {
      wMoveA: wind[0].target.texture[0],
      wSlopeA: wind[0].target.texture[1],
      wMoveB: wind[1].target.texture[0],
      wSlopeB: wind[1].target.texture[1],
      wSlopeC: wind[2].target.texture[1],
      wBayA: bay.target.texture[0],
      wBayB: bay.target.texture[1],
      wBayC: bay.target.texture[2],
      wFoam: foam.texture,
      wShore: shore ? shore.target.texture : null,
    },
    pairs,
    // The maps made once: the foam's, and those that come as two grey planes.
    bake() {
      const material = pass(FOAM, { wTile: { value: maps.foam } }),
        pair = pass(PAIR, { wTile: { value: null } });
      within(() => {
        draw(foam, material);
        for (const name of FILM_WATER.pairs) {
          const { width, height } = maps[name].image;
          pairs[name] = target(width, height / 2, 1, {
            type: UnsignedByteType,
            format: RGFormat,
          });
          pair.uniforms.wTile.value = maps[name];
          draw(pairs[name], pair);
        }
      });
      material.dispose();
      pair.dispose();
    },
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
      bay.material.uniforms.wFrame.value = at * BAY.rate;
      if (shore) shore.material.uniforms.wTime.value = at;
      within(() => {
        for (const { target: into, material } of wind) draw(into, material);
        draw(bay.target, bay.material);
        if (shore) draw(shore.target, shore.material);
      });
      return true;
    },
    dispose() {
      for (const { target: into, material } of [...wind, bay, ...(shore ? [shore] : [])]) {
        into.dispose();
        material.dispose();
      }
      foam.dispose();
      for (const map of Object.values(pairs)) map.dispose();
      table.dispose();
      triangle.dispose();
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
  light = () => () => {},
  loadImage,
  load = loadFilmWater,
  passes: makePasses = createWaterPasses,
  frame = globalThis.requestAnimationFrame,
} = {}) {
  let active = false,
    revealed = false,
    disposed = false,
    landed = false,
    tries = 0,
    pending = null,
    owned = null,
    status = "waiting",
    last = null,
    sea = null;
  const shown = () => landed && active && (rendering?.tier ?? "high") === "high",
    kept = stand.visible,
    swap = (object, get) =>
      Object.defineProperty(object, "visible", {
        configurable: true,
        enumerable: true,
        get,
        set() {},
      });
  swap(stand, () => kept && !shown());
  if (curtain?.splash) swap(curtain.splash, () => !shown());
  // The page's falls keep their lip; below it the film's sheets fall.
  const lip = curtain?.mesh.geometry.userData.falls,
    whole = curtain?.mesh.geometry.index.count,
    before = curtain?.mesh.onBeforeRender;
  if (curtain)
    curtain.mesh.onBeforeRender = (...seen) => {
      before.apply(curtain.mesh, seen);
      curtain.mesh.geometry.setDrawRange(
        0,
        shown() ? (land ? 0 : (lip.run + 4) * lip.ring * 6) : whole,
      );
    };
  function build({ passes, maps, skin, tiles, mirror }) {
    const own = {
        ...uniforms,
        ...Object.fromEntries(
          Object.entries(passes.textures).map(([name, value]) => [name, { value }]),
        ),
        wSwell: { value: swellAt(0) },
        wCount: { value: { x: 0, y: 0 } },
        // The beach's square (least s and n, its width; 0 with no beach).
        wBeach: { value: new Vector4(...(maps.shore ? BEACH.box : [0, 0, 0]), 0) },
        bSand: { value: maps["beach-sand"] ?? null },
        bBay: { value: maps["bay-sand"] ?? null },
        bGrain: { value: passes.pairs?.["beach-grain"]?.texture ?? null },
      },
      material = new ShaderMaterial({
        name: "FilmSea",
        uniforms: own,
        vertexShader: filmSeaVertex(lent),
        fragmentShader: filmSeaFragment(lent),
        extensions: { derivatives: true },
      }),
      mesh = new Mesh(seaGrid(), material),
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
          polygonOffset: name === "FilmWetStone",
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
    };
    // The wet shore and the river, on the ground's own points (film-plain.js).
    if (skin) {
      const { ground } = land,
        lipAt = curtain?.sheet,
        lay = (name, geometry, over, looks, order) => {
          const part = createPlain({
            name,
            geometry,
            own,
            glsl: lent,
            land,
            tiles,
            mirror: looks,
            light,
            lip: lipAt,
          });
          part.matrix.copy(over.matrix);
          part.renderOrder = order;
          mesh.add(part);
        };
      ground.updateMatrix();
      lay("FilmPlain", skin, ground, mirror, 0.6);
      if (curtain) {
        const [x, z] = lipAt;
        lay(
          "FilmLip",
          wideLip(
            { ...lip, body: curtain.mesh.geometry.attributes.position.array },
            { lip: [x, z], riverAt: land.riverAt },
            RISE,
          ),
          curtain.mesh,
          null,
          0.62,
        );
      }
    }
    const pairs = Object.fromEntries(
      Object.entries(passes.pairs ?? {}).map(([name, { texture }]) => [name, { value: texture }]),
    );
    if (maps.shore) {
      const sand = new Mesh(
        beachGeometry(maps.shore.userData.shape, lent.level),
        new ShaderMaterial({
          name: "FilmBeach",
          uniforms: {
            ...own,
            bGround: { value: maps["beach-ground"] },
            bLay: { value: maps["beach-lay"] },
            bGrit: pairs["beach-grit"],
          },
          vertexShader: beachVertex(lent),
          fragmentShader: beachFragment(lent, whiteGlsl, landingGlsl),
          extensions: { derivatives: true },
        }),
      );
      sand.name = "estate-beach";
      sand.frustumCulled = false;
      sand.renderOrder = stand.renderOrder;
      sand.onBeforeRender = light(sand.material, sand.material.uniforms);
      mesh.add(sand);
    }
    if (curtain) {
      const cliff = stand.parent?.getObjectByName("estate-cliff");
      if (cliff)
        veil(
          "FilmWetStone",
          cliff.geometry,
          {},
          wetStoneVertex(lent),
          wetStoneFragment(lent),
          0.61,
        );
      veil(
        "FilmFalls",
        fallsGeometryFilm(RISE),
        { wFalls: pairs.falls ?? { value: null } },
        wideFallVertex(lent),
        wideFallFragment(lent),
        0.65,
      );
      veil(
        "FilmSplash",
        footGeometry(
          (x, z) =>
            lent.level +
            (maps.shore
              ? Math.max(BEACH.pool, beachHeight(maps.shore.userData.shape, x, z) ?? 0)
              : 0),
        ),
        { wSplash: pairs.splash ?? { value: null } },
        footVertex(lent),
        footFragment(lent),
        0.69,
      );
    }
    veil(
      "FilmBursts",
      burstGeometry(),
      { wBurst: { value: maps.burst } },
      burstVertex(lent),
      burstFragment(lent),
      0.7,
    );
    return mesh;
  }
  function start() {
    if (disposed || !active || !revealed || pending || owned || tries >= 2) return;
    if ((rendering?.tier ?? "high") !== "high") return;
    tries++;
    status = "loading";
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), FILM_WATER.timeoutMs),
      current = (pending = { abort }),
      live = () => pending === current && !disposed;
    load({ signal: abort.signal, loadImage })
      .then(async (maps) => {
        const passes = makePasses(rendering.renderer, maps),
          drop = () => {
            passes.dispose();
            releaseMaps(maps);
          };
        for (const map of Object.values(maps)) {
          if (!live()) return drop();
          rendering.renderer.initTexture?.(map);
          if (frame) await new Promise((next) => frame(next));
        }
        if (!live()) return drop();
        passes.bake();
        for (const name of ["foam", ...FILM_WATER.pairs]) {
          maps[name].dispose();
          maps[name].image?.close?.();
          delete maps[name];
        }
        owned = { maps, passes };
        if (land) {
          owned.tiles = plainTiles(rendering.renderer, maps.plain);
          owned.mirror = createMirror({ renderer: rendering.renderer });
          maps.plain.dispose();
          maps.plain.image?.close?.();
          delete maps.plain;
          for (const steps = plainSteps(land); ;) {
            const { done, value } = steps.next();
            if (done) {
              owned.skin = value;
              break;
            }
            if (frame) await new Promise((next) => frame(next));
            if (disposed) return;
          }
        }
        status = "ready";
      })
      .catch((error) => {
        if (pending === current) status = "failed";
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
    get mesh() {
      return sea;
    },
    setActive(next) {
      active = Boolean(next);
      if (active || !pending) return;
      pending.abort.abort();
      pending = null;
      tries--;
      status = "waiting";
    },
    take({ revealed: open = false, running = true, cut = false, eye = null } = {}) {
      if (open) revealed = true;
      start();
      // The Next button is no cut of the tour's, but its eye jumps.
      const jumped = Boolean(eye && last && Math.hypot(...eye.map((v, k) => v - last[k])) > 3);
      last = eye;
      if (landed || disposed || !active || status !== "ready" || (running && !cut && !jumped))
        return false;
      sea = build(owned);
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
      status = "landed";
      return true;
    },
    dispose() {
      disposed = true;
      if (curtain) {
        curtain.mesh.onBeforeRender = before;
        curtain.mesh.geometry.setDrawRange(0, Infinity);
      }
      pending?.abort.abort();
      pending = null;
      if (sea) {
        sea.removeFromParent();
        for (const part of [sea, ...sea.children]) {
          // The wet stone lies on the cliff's own points, which are the cliff's to free.
          if (part.name !== "FilmWetStone") part.geometry.dispose();
          part.material.dispose();
        }
      }
      if (owned) {
        owned.passes.dispose();
        owned.mirror?.dispose();
        for (const tile of owned.tiles ?? []) tile.dispose();
        if (!sea) owned.skin?.dispose();
        releaseMaps(owned.maps);
      }
      owned = null;
      landed = false;
    },
  };
}
