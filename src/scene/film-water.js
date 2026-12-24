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
import {
  createMirror,
  createPlain,
  glsl,
  lipGeometry,
  plainSteps,
  plainTiles,
  vec,
} from "./film-plain.js";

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
    Object.freeze({ width: 163, waves: [62, 8.5], slope: 0.115, turn: 24, spread: 34, chop: 1.15 }),
    Object.freeze({ width: 31.7, waves: [8.4, 1.6], slope: 0.125, turn: 17, spread: 44, chop: 1 }),
    Object.freeze({ width: 5.9, waves: [1.6, 0.3], slope: 0.075, turn: 31, spread: 62, chop: 0.6 }),
  ]),
});
// Spilling crests out at sea: how wide a run of crest is, how far it travels while it breaks,
// the share of them that do, how high it rears and how far it leans.
export const BREAK = Object.freeze({ wide: 84, run: 118, share: 0.5, rear: 1.8, lean: 2.6 });
// Where and when the bay's waves strike stone in its loop (read from the run itself): the
// second, place (s, n), how high the water is thrown, and which of the two filmed bursts.
// Each comes back at its own height, and now and then not at all, so no two sets repeat.
export const BURSTS = Object.freeze(
  [
    [1.95, -39.4, 161.2, 5, 1],
    [8.0, -39.2, 161.2, 10, 0],
    [14.0, -39.4, 161.2, 8.8, 1],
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
// The falls: how many thin sheets of water make them and their grid, how fast the water leaves
// the brink, how much slower its sides, the rows of the page's own falls that stay (its lip),
// and how the water tears: [packets a second, packets a foot across, share] from broad to fine.
export const FALL = Object.freeze({
  sheets: 4,
  grid: Object.freeze([28, 72]),
  push: 6.4,
  drag: 0.25,
  keep: 4,
  torn: Object.freeze([
    [5, 0.75, 0.4],
    [12, 1.8, 0.3],
    [27, 4.1, 0.2],
    [52, 9, 0.1],
  ]),
  // The water thrown up where it lands: seconds between throws, and how high (feet).
  throws: Object.freeze([1.72, 2.8]),
  // The mist standing where it lands, feet across and high.
  mist: Object.freeze([17, 11]),
});
export const FILM_WATER = Object.freeze({
  timeoutMs: 30000,
  maxBytes: 420 * 1024,
  grid: Object.freeze([420, 330]),
  files: Object.freeze([
    "level",
    "white",
    "inshore",
    "along",
    "floor",
    "burst",
    "lace",
    "froth",
    "plain",
  ]),
  // What a foot of this water takes; what its depth gives back; its bed; its lit crests.
  absorb: Object.freeze([0.08, 0.062, 0.096]),
  bed: Object.freeze([0.03, 0.036, 0.032]),
  deep: Object.freeze([0.016, 0.031, 0.034]),
  glow: Object.freeze([0.78, 0.66, 0.3]),
  sky: 1.05,
  lace: 14,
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

// The bay at this instant, from the two pictures about it: each moved along with its waves
// to the instant between, so a breaking front slides on and never fades across.
const bayFragment = () => {
  const { box, columns, rows, level, speed, floor, rate } = BAY,
    [, , along, out] = box;
  return `${HEAD}
layout(location=0) out vec4 oA;layout(location=1) out vec4 oB;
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
float w0=mix(plain(wWhite,p-slip*f,i),plain(wWhite,p+slip*(1.-f),i+1.),f);
float r=mix(plain(wWhite,p-go*f,i),plain(wWhite,p+go*(1.-f),i+1.),f);
float old=min(w0*2.,1.),roll=smoothstep(.5,.9,r);
// How steeply the water climbs toward where it runs.
vec2 grad=vec2(e1-e2,e3-e4)*.5,way=vec2(-u.y,u.x);float pace=length(way);
float front=max(-dot(grad,way/max(pace,.05)),0.)*smoothstep(.6,2.2,pace);
oA=vec4(e,old,roll,bed);
oB=vec4(${glsl(TX)}*u.x-${glsl(NX)}*u.y,${glsl(TZ)}*u.x-${glsl(NZ)}*u.y,front,pace);}`;
};

// The foam's map: how long foam lasts at a place, its relief as a slope, its height.
const FOAM = `${HEAD}
out vec4 o;uniform sampler2D wLace,wFroth;
float h(vec2 d){return texture(wFroth,vUv+d/1024.).r;}
void main(){vec2 g=vec2(h(vec2(-1.5,0.))-h(vec2(1.5,0.)),h(vec2(0.,-1.5))-h(vec2(0.,1.5)));
o=vec4(texture(wLace,vUv).r,clamp(g*2.2+.5,0.,1.),h(vec2(0.)));}`;

// The large water at p (world x, z), shared by the mesh and its shading: seaBig() moves the
// place and returns (move, height above still water) and `crest`, how far it rears.
const bigGlsl = () => {
  const [s0, n0, ds, dn] = BAY.box,
    [, k0, w0] = SWELL[0],
    head = [SWELL[0][3] * TX + SWELL[0][4] * NX, SWELL[0][3] * TZ + SWELL[0][4] * NZ],
    speed = w0 / k0;
  return `uniform sampler2D wBayA,wBayB;uniform vec4 wSwell[${SWELL.length + 3}];uniform vec2 wCount;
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
vec4 seaBig(vec2 p,out float crest){
vec2 uv=bayAt(p);float in_=bayShare(uv),h=0.,x=0.;vec2 mv=vec2(0.);crest=0.;
if(in_<1.){
for(int i=0;i<${SWELL.length + 3};i++){float t=dot(wSwell[i].xy,p)+wSwell[i].w;h+=wSwell[i].z*sin(t);mv+=normalize(wSwell[i].xy)*wSwell[i].z*cos(t);}
vec3 q=seaBreak(p);float k=q.y*smoothstep(.2,1.1,h)*(1.-in_);
float ridge=exp(-q.x*q.x/(q.x>0.?9.:110.));
h+=k*${glsl(BREAK.rear)}*ridge;mv+=${vec(head)}*k*${glsl(BREAK.lean)}*exp(-(q.x-.4)*(q.x-.4)/14.);crest=k*ridge*1.4;
}
if(in_>0.){vec4 a=textureLod(wBayA,uv,0.);float mean=textureLod(wBayA,uv,4.).x,hi=max(a.x-mean,0.);
vec4 b1=textureLod(wBayB,uv,1.6);float fr=b1.z,pk=clamp(smoothstep(.10,.40,fr)*2.2,0.,1.),ln=clamp(smoothstep(.16,.42,fr)*1.8,0.,1.);
float rear=pk*hi*.75;vec2 way=b1.xy/max(length(b1.xy),.05);
h=mix(h,a.x+rear,in_);mv=mix(mv,way*ln*.55*hi*(1.+.25*hi),in_);crest=max(crest,in_*(pk*hi+.35*hi));}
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
float crest,c1,c2,e=clamp(gap*.5,.7,24.);
vec4 big=seaBig(p,crest),b1=seaBig(p+vec2(e,0.),c1),b2=seaBig(p+vec2(0.,e),c2);
float far=smoothstep(12.,70.,gap);
vec3 px=vec3(e,0.,0.)+(b1.xyz-big.xyz),pz=vec3(0.,0.,e)+(b2.xyz-big.xyz),n=normalize(cross(pz,px));
vec2 g=-n.xz/max(n.y,.25);
vec3 mv=big.xyz;
float lodA=log2(max(gap*${glsl(WIND.size / a.width)}*.7,1.)),lodB=log2(max(gap*${glsl(WIND.size / b.width)}*.7,1.));
float still=mix(1.,.62,big.w);
mv+=textureLod(wMoveA,${patchUv(a, "p")},lodA).xyz*still;
if(gap<6.)mv+=textureLod(wMoveB,${patchUv(b, "p")},lodB).xyz*still;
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
    { absorb, deep, bed, glow, sky, lace } = FILM_WATER;
  return `${pars}
uniform sampler2D wSlopeA,wSlopeB,wSlopeC,wFoam;
varying vec4 vBig;varying vec2 vP;
${bigGlsl()}
// The foam at p (feet) for a cover k: (its share of the light, its slope, its height). It rides the
// current: two copies carried along by turns, each let go as the other takes over.
vec4 foamAt(vec2 p,vec2 dx,vec2 dy){vec4 f=textureGrad(wFoam,mat2(.8,.6,-.6,.8)*p/${glsl(lace)},mat2(.8,.6,-.6,.8)*dx/${glsl(lace)},mat2(.8,.6,-.6,.8)*dy/${glsl(lace)});
vec4 g=textureGrad(wFoam,mat2(.28,-.96,.96,.28)*p/${glsl(lace * 3.3)},mat2(.28,-.96,.96,.28)*dx/${glsl(lace * 3.3)},mat2(.28,-.96,.96,.28)*dy/${glsl(lace * 3.3)});
f.yz=((f.yz-.5)*mat2(.8,.6,-.6,.8));f.x=.62*f.x+.38*g.x;f.w=.7*f.w+.3*g.w;return f;}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;
vec3 P=vSeaW,E=-V;vec2 dx=dFdx(vP),dy=dFdy(vP);float fp=max(length(dx),length(dy));
float fine=min(length(dx),length(dy));
float d=seaCoast(P.xz),z=-d,b=slateBehindText();
if(z<70.)seaSun=seaShadow(P,vec3(0.,1.,0.));
vec2 uv=bayAt(vP);float in_=bayShare(uv);
vec4 A=vec4(0.,0.,0.,-30.),B=vec4(0.);
if(in_>0.){A=texture2D(wBayA,uv);B=texture2D(wBayB,uv);}
float eta=P.y-vSeaY,depth=mix(30.,max(eta-A.w,0.),in_);
// Slicks: the breeze lies on the water in broad, wandering patches.
float slick=seaNoise(mat2(.8,.6,-.6,.8)*vP/118.+seaTime*vec2(.006,.004))*.6+seaNoise(mat2(.28,-.96,.96,.28)*vP/43.-seaTime*vec2(.009,.003))*.4;
float breeze=mix(.55,1.35,smoothstep(.28,.72,slick)),lee=mix(1.,.62,in_);
vec4 sa=texture2D(wSlopeA,${patchUv(a, "vP")}),sb=texture2D(wSlopeB,${patchUv(b, "vP")}),sc=texture2D(wSlopeC,${patchUv(c, "vP")}+seaTime*.003);
float ka=lee,kb=lee*mix(1.,breeze,.6),kc=breeze;
vec2 gw=vBig.xy,g=gw+sa.xy*ka+sb.xy*kb+sc.xy*kc;
float v=.0006+max(sa.z-dot(sa.xy,sa.xy),0.)*ka*ka+max(sb.z-dot(sb.xy,sb.xy),0.)*kb*kb+max(sc.z-dot(sc.xy,sc.xy),0.)*kc*kc;
// Where the falls land the water boils.
float pool=9.;vec2 pq=vec2(0.);
if(seaFalls.w>0.){pq=(P.xz-seaFalls.xy)/max(seaFalls.z,1e-4);pool=length(pq);
if(pool<1.6){float k=1.-smoothstep(.3,1.6,pool);vec3 q=seaFlowD(pq*5.-seaTime*vec2(.1,.2),seaTime*.7);g+=q.yz*.07*k;v+=.01*k;}}
float s=sqrt(v);vec2 eh=normalize(-V.xz+1e-6);
float graze=1.-smoothstep(.1,.6,-V.y);
vec3 N=normalize(vec3(-g.x+eh.x*${glsl(mask)}*s*graze,1.,-g.y+eh.y*${glsl(mask)}*s*graze));
// Facets turned from the eye are never seen: they turn back to its edge.
float ne=dot(N,E);if(ne<.02){N=normalize(N+E*(.02-ne));ne=.02;}
vec3 dN=fwidth(N);float turn=min(.25*dot(dN,dN),.12);
vec3 R=reflect(V,N);R.y=abs(R.y)+.012;R=normalize(R);
float F=${glsl(f0)}+${glsl(1 - f0)}*pow(1.-ne,5.*exp(-2.69*s))/(1.+22.7*v*s);
vec3 sky=seaEnv(R,clamp(1.5*sqrt(v+turn),0.,1.))*${glsl(sky)}*(1.+babelFlash.y*(1.-b));
float rockHides=0.;
{float sa=1.;
${mirror}
}
vec3 refl=sky*F;
// The sun's road: what each facet throws, the finest ones by their spread.
float ag=sqrt(v*mix(1.,.5,smoothstep(120.,900.,L))+turn+.0009);
// (Its own facets, untilted: a sun low before the eye lights the slopes that lean away.)
vec3 Ns=normalize(vec3(-g.x,1.,-g.y));Ns=normalize(Ns+E*max(.004-dot(Ns,E),0.));vec3 glit=seaGGX(Ns,E,ag,${glsl(f0)});float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=1.+3.4*smoothstep(150.,1200.,L);float gk=mix(.8,3.2,1.-smoothstep(.1,.24,seaKey.y));glit*=gk*(1.-exp(-gY/gk))/max(gY,1e-5);
glit*=1.-rockHides;
refl*=1.-${glsl(shade)}*b;glit*=1.-${glsl(shade)}*b;
// The water's own body: light gone down, scattered back up and dyed by its depth; the bed
// under the shallows; air beaten into it pales it.
float sunOn=seaSun;seaSun=1.;vec3 down=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))*mix(.4,1.,sunOn);seaSun=sunOn;
vec3 thick=exp(-${vec(absorb)}*depth*2.4)*in_,body=mix(${vec(deep)},${vec(bed)},thick)*down;
// Sun through a rearing crest: the thinner the lip, the brighter and greener.
float rear=max(vBig.w,0.)+max(eta-.9,0.)*.22,through=pow(clamp(dot(normalize(V.xz),normalize(seaKey.xz)),0.,1.),3.);
float face=smoothstep(-.02,.3,dot(gw*.7+g*.6,normalize(V.xz)));
vec3 shine=seaKeyColor*(.35+.65*sunOn)*through*${vec(glow)}*.13*min(rear,1.6)*(.05+.95*face)*smoothstep(.3,1.9,eta);
body+=shine;
vec3 c=body*(1.-F)+refl+glit;
// White water. What lies old on the bay, rolls down a front, trails a spilt crest, or
// gathers where stone and falls beat it.
float sf=0.;
${shore}
vec3 q=in_<1.?seaBreak(vP):vec3(0.);float out_=1.-in_;
float roll=min(A.z*1.5,1.)*in_,old=pow(clamp(A.y,0.,1.),.68)*in_*.94;
float away=1.-smoothstep(420.,1050.,L),spill=q.y*out_*away;
roll=max(roll,spill*smoothstep(-4.,-.5,q.x)*(1.-smoothstep(1.5,6.,q.x)));
old=max(old,spill*step(q.x,0.)*exp(-q.z/3.8)*.9);
// A few small caps where the chop gathers most.
float cap=(1.-smoothstep(.30,.52,sa.w*mix(1.,sb.w,.8)))*smoothstep(.62,.8,slick)*out_*away;old=max(old,cap*.5);
float wetEdge=.8+1.7*smoothstep(-.8,1.6,eta),rim=min(z,se);
float lap=(1.-smoothstep(0.,wetEdge*2.2,rim))*(.35+.65*smoothstep(.3,.62,seaNoise(vP*.33+seaTime*vec2(.03,.02))));
old=max(old,lap*.8);
vec2 flow=B.xy;flow*=min(1.,6./max(length(flow),.01));
if(pool<1.7){float churn=1.-smoothstep(.25,1.6,pool);vec2 r=pq/max(pool,.05);flow+=(r*2.6+vec2(-r.y,r.x)*1.2*sin(pool*9.+seaTime*.4))*churn;old=max(old,.74*(1.-smoothstep(.10,1.35,pool+.55*(seaNoise(pq*2.3-r*seaTime*.35)-.5)+.25*(seaNoise(pq*6.5-r*seaTime*.8)-.5))));roll=max(roll,.94*(1.-smoothstep(.10,.46,pool+.24*(seaNoise(pq*6.-seaTime*.6)-.5))));}
float k=clamp(max(old*.88,roll*.97),0.,.97),foamed=0.;
if(k>.004){
float ph=seaTime*.34,p0=fract(ph),p1=fract(ph+.5),w0=abs(1.-2.*p0);
vec2 o0=vP-flow*(p0-.5)*2.9+floor(ph)*vec2(3.1,1.7),o1=vP-flow*(p1-.5)*2.9+floor(ph+.5)*vec2(1.3,4.1)+5.;
vec4 f=mix(foamAt(o0,dx,dy),foamAt(o1,dx,dy),w0),h=mix(foamAt(o0*3.7,dx*3.7,dy*3.7),foamAt(o1*3.7,dx*3.7,dy*3.7),w0);
// Fresh foam lies thick with soft edges; as it ages holes open and only its thin borders last.
float blur=smoothstep(.3,1.8,fp),near=1.-smoothstep(.05,.3,fine),fizz=(1.-smoothstep(.012,.09,fine))*(foamAt(o0*13.7,dx*13.7,dy*13.7).w-.5),last=clamp((mix(f.x,h.x,.36*near)-.5)*mix(1.3,1.6,near)+.5+fizz*.34,0.,1.);
float over=last-(1.-k),soft=mix(.13,.22,roll)+min(fp*.2,.2);
float cover=mix(smoothstep(-soft,soft,over),clamp(k*k*1.1,0.,1.),blur)*smoothstep(.004,.05,k);
// Its froth: how thick it stands, its bubbles' relief, its hollows.
float deepFroth=clamp(over*2.2,0.,1.)*(1.-blur)+blur*k,froth=mix(f.w,h.w,.45*near),body_=mix(.3,1.,smoothstep(0.,.6,deepFroth));
vec2 fg=((f.yz-.5)*1.1+(h.yz-.5)*.9*near)*(1.-blur)*mix(.5,1.,deepFroth);
vec3 Nf=normalize(vec3(-gw.x-sa.x-fg.x,1.,-gw.y-sa.y-fg.y));
// The low sun only grazes it: its lumps catch a rim of light and the rest lies in the sky's.
float graze_=max(dot(Nf,seaKey),0.),flat_=max(seaKey.y,0.);
vec3 up_=seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))+seaKeyColor*seaSun*(flat_+clamp((graze_-flat_)*.5,-flat_*.8,.10)-flat_)/SEA_PI;
up_=mix(up_,vec3(dot(up_,vec3(.2126,.7152,.0722)))*vec3(1.03,1.,.96),.5);
float hollow=clamp(mix(1.,smoothstep(.12,.8,froth)+fizz*.9,.75*(1.-blur)),0.,1.2);
vec3 thru=seaKeyColor*seaSun*seaHG(dot(-seaKey,E),.5)*.05*(1.-deepFroth)*froth;
vec3 white=(up_*mix(.13,1.,hollow*hollow)+thru)*mix(.7,.56,smoothstep(1.6,.5,pool));
foamed=clamp(cover*body_,0.,1.)*(1.-.9*b);
// Under and about it the water is pale with drowned bubbles.
c=mix(c,down*vec3(.07,.095,.095)+refl*.8+glit*.6,clamp(k*.8,0.,.6)*(1.-foamed));
c=mix(c,white,foamed);
}
${
  // The standing mist (mistFragment()) takes the place of most of the page's own spray here.
  finish.replace("seaSpray(P,vSeaY)", "seaSpray(P,vSeaY)*.35")
}`;
}

// Where the falls land (foot: middle x, z, heading x, z, half-width) water is thrown up
// all the time, in smaller bursts across their width, each on its own turn.
function footThrows(foot) {
  if (!foot) return [];
  const [x, z, hx, hz, half] = foot,
    [period, height] = FALL.throws;
  return [-0.85, -0.5, -0.15, 0.2, 0.55, 0.9, 0].map((w, i) => {
    const a = x - hz * half * w - hx * w * w * 0.9,
      b = z + hx * half * w - hz * w * w * 0.9;
    return [
      ((i * 0.618) % 1) * period,
      a * TX + b * TZ,
      a * NX + b * NZ,
      height * (1.05 - 0.35 * Math.abs(w)),
      i & 1,
      period + 0.07 * i,
    ];
  });
}

// The falls' sheets: each point's place across (w), its seconds from the brink and its sheet,
// on the streams the page's own falls leave the lip by (body: its positions, by rows of `ring`).
export function fallSheets({ body, across, ring, run, level, heading, shape = FALL }) {
  const [columns, rows] = shape.grid,
    count = shape.sheets * (columns + 1) * (rows + 1),
    position = new Float32Array(count * 3),
    fall = new Float32Array(count * 4),
    index = new Uint16Array(shape.sheets * columns * rows * 6),
    [hx, hz] = heading;
  let i = 0,
    k = 0;
  for (let sheet = 0; sheet < shape.sheets; sheet++)
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= columns; c++, i++) {
        const u = (c / columns) * (across - 1),
          a = Math.min(Math.floor(u), across - 2),
          at = (axis) => {
            const p = body[(run * ring + a) * 3 + axis];
            return p + (body[(run * ring + a + 1) * 3 + axis] - p) * (u - a);
          },
          w = (c / columns) * 2 - 1,
          deep = sheet / (shape.sheets - 1),
          time = Math.sqrt((2 * (at(1) - level + 0.7)) / 32.2),
          t = (r / rows) ** 0.8 * time,
          // The inner sheets leave a little slower: they part from the outer as they fall.
          out = shape.push * t * (1 - shape.drag * w * w) * (0.86 + 0.2 * deep) + 0.5 * deep;
        position.set([at(0) + hx * out, at(1) - 16.1 * t * t, at(2) + hz * out], i * 3);
        fall.set([w, t, deep, t / time], i * 4);
        if (r < rows && c < columns) {
          const n = columns + 1;
          index.set([i, i + 1, i + n, i + 1, i + n + 1, i + n], k);
          k += 6;
        }
      }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("aFall", new BufferAttribute(fall, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}
// Behind the sheets the closed curtain hid where the cliff opens under the lip: wet rock in
// its own shade closes it, on the curtain's inner face, gone again a few feet below the brink.
export function fallBacking({ body, across, ring, run }) {
  const rows = 11,
    position = new Float32Array(rows * across * 3),
    fall = new Float32Array(rows * across * 4),
    index = new Uint16Array((rows - 1) * (across - 1) * 6);
  let k = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < across; c++) {
      const i = r * across + c,
        from = ((run + r) * ring + 2 * across + 1 - c) * 3;
      position.set(body.subarray(from, from + 3), i * 3);
      fall.set([(c / (across - 1)) * 2 - 1, r / (rows - 1), 0, 0], i * 4);
      if (r === rows - 1 || c === across - 1) continue;
      index.set([i, i + 1, i + across, i + 1, i + across + 1, i + across], k);
      k += 6;
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("aFall", new BufferAttribute(fall, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}
const backingVertex = ({ level }) => `attribute vec4 aFall;
varying vec3 vSeaW;varying vec4 vSlateClip,vF;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vF=aFall;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
const backingFragment = ({ pars }) => `${pars}
varying vec4 vF;
void main(){
float n=seaNoise(vec2(vF.x*5.,vSeaW.y*2.3))*.6+seaNoise(vec2(vF.x*17.,vSeaW.y*8.))*.4;seaSun=.5;
vec3 c=vec3(.42,.27,.155)*(.3+.8*n)*dot(seaLight(vec3(0.,1.,0.),0.),vec3(.2126,.7152,.0722));
gl_FragColor=vec4(c,1.-smoothstep(.45,1.,vF.y+.35*(n-.5)+.9*smoothstep(.62,.95,abs(vF.x))));
}`;
export const fallVertex = ({ level }, { heading: [hx, hz], half }) => `uniform float seaTime;
attribute vec4 aFall;varying vec3 vSeaW,vN;varying vec4 vSlateClip,vF;varying float vSeaY;
float wave(float a,float b){return sin(a*2.1+b*1.7)+.6*sin(a*4.7-b*3.1+1.3);}
void main(){
// Water leaves the lip in uneven pushes; what left faster runs ahead and the sheet folds.
float L=aFall.y-seaTime,id=aFall.z*7.3,go=smoothstep(.06,.7,aFall.y)*aFall.y;
float push=wave(aFall.x*1.6+id,L*2.6)*.62*go,side=wave(L*3.1+id,aFall.x*1.1)*.34*go;
vec4 w=modelMatrix*vec4(position+vec3(${glsl(hx)},0.,${glsl(hz)})*push+vec3(${glsl(-hz)},0.,${glsl(hx)})*(side+aFall.x*.5*go),1.);
vSeaW=w.xyz;vF=vec4(aFall.x*${glsl(half)},aFall.yzw);vSeaY=modelMatrix[3].y+${glsl(level)};
vN=normalize(vec3(${glsl(hx)},.0,${glsl(hz)})*(1.+aFall.y*3.)+vec3(0.,.55/(.25+aFall.y),0.)+vec3(${glsl(-hz)},0.,${glsl(hx)})*aFall.x*.7);
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;
}`;
export const fallFragment = ({ pars }, { heading: [hx, hz], half }) => `${pars}
uniform sampler2D wFoam;varying vec3 vN;varying vec4 vF;
void main(){
// Each drop keeps the instant it left the lip (vF.y less the clock), so what is torn stays
// torn, stretches as it speeds up, and never slides against the water about it.
float t=vF.y,L=t-seaTime,id=vF.z*17.3,b=slateBehindText(),go=smoothstep(.05,.75,t);
vec3 bend=seaFlowD(vec2(vF.x*.55+id,L*2.2),seaTime*.2);
float q=vF.x+bend.x*.2*go;
vec2 px=vec2(fwidth(q),fwidth(L));
float D=0.,G=0.,H=0.,W=0.;vec3 n;float e;
${FALL.torn
  .map(
    ([rate, wide, share], i) =>
      `e=${glsl(share)}*(1.-smoothstep(.35,1.1,max(px.x*${glsl(wide)},px.y*${glsl(rate)})))*${
        i ? `mix(${glsl(0.5 / i)},1.,go)` : "1."
      };n=seaFlowD(vec2(q*${glsl(wide)}+id*${glsl(1.3 + i)},L*${glsl(rate)}+${glsl(i * 3.7)}),seaTime*${glsl(0.35 + 0.3 * i)});D+=n.x*e;G+=n.y*e*${glsl(Math.sqrt(wide))};H+=n.z*e*${glsl(Math.sqrt(rate) * 0.5)};W+=e*e;`,
  )
  .join("\n")}
D/=max(sqrt(W),.12)*1.5;
// What tears first tears as foam does: along threads, with holes between them that open as it falls.
vec2 lq=vec2(q*.105+id*.13,L*.40),lp=vec2(q*.29-id*.11,L*1.05+.3);
float web=(texture2D(wFoam,lq).x-.5)*1.2+(texture2D(wFoam,lp).x-.5)*.9;
D+=web*mix(.2,1.25,go);
// Whole at the brink, the water parts into clumps, ropes and shreds as it falls; its sides first.
float a=abs(vF.x)/${glsl(half)},gone=mix(-1.1,mix(.04,.66,smoothstep(.4,1.05,t)),smoothstep(.0,.62,t))+.9*smoothstep(.55,1.02,a+.12*bend.x)*mix(.7,1.4,go)+1.5*smoothstep(.74,1.,a+.16*D);
float body=(D-gone)*mix(2.4,3.4,go)*(1.-smoothstep(.93,1.04,a+.05*D));
// Shreds let fall drops of their own about them.
vec2 cell=vec2(q*15.,L*66.),ci=floor(cell),cf=fract(cell)-.5;float pick=seaHash(ci+floor(id));
vec2 off=vec2(seaHash(ci+7.1),seaHash(ci+3.3))-.5;
float drop=(1.-smoothstep(.10,.26,length((cf-off*.5)*vec2(1.,.55))))*step(pick,.34*smoothstep(-1.1,.1,D-gone))*smoothstep(.22,.6,t)*(1.-smoothstep(.4,1.2,px.x*15.));
float thick=max(body,0.)*.95+drop*.5;
// It meets the pool in its own froth.
float foot=smoothstep(vSeaY-.1,vSeaY+1.1+.6*D,vSeaW.y);thick*=foot;
float A=1.-exp(-thick);A*=smoothstep(.0,.03,t);
if(A<.004)discard;
vec3 E=normalize(cameraPosition-vSeaW),N=normalize(normalize(vN)+vec3(${glsl(-hz)},0.,${glsl(hx)})*clamp(-G*.62,-1.3,1.3)+vec3(0.,clamp(H*.14,-.5,.5),0.));
seaSun=seaShadow(vSeaW,normalize(vN));
float white=smoothstep(.06,.46,t+.13*D+.22*web*smoothstep(0.,.2,t)),inside=(1.-exp(-thick*1.4))/max(thick*1.4,1e-3);
// Lit through as well as on: thin edges glow toward the sun, thick clumps take shade in their folds.
vec3 lit=mix(seaLight(N,babelFlash.x*(1.-b)),seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b)),.25)*.36*.86*mix(1.,.46,smoothstep(.3,2.4,thick)*(1.-smoothstep(-.6,.5,G)))*(.55+.65*vF.z);
lit=mix(lit,vec3(dot(lit,vec3(.2126,.7152,.0722))),.42);
vec3 thru=seaKeyColor*seaSun*(seaHG(dot(-seaKey,E),.6)*.55+.04)*inside*mix(1.4,.7,smoothstep(.1,1.,thick));
vec3 c=lit+thru;
// Near the brink it is still clear water: dark, with the sky on it.
vec3 R=reflect(-E,normalize(vN));R.y=max(R.y,.3);float F=.02+.14*pow(1.-max(dot(normalize(vN),E),0.),5.);
vec3 clear=vec3(.055,.050,.040)*seaLight(vec3(0.,1.,0.),0.)*2.2+seaEnv(normalize(R),.35)*F;
c=mix(clear,c,white);
float cY=dot(c,vec3(.2126,.7152,.0722));c*=2.2*(1.-exp(-cY/2.2))/max(cY,1e-4);
gl_FragColor=vec4(c,A*(1.-.9*b));
}`;

// Mist stands where the falls land: one soft card turned to the lens, its smoke folded by the
// falls' own wind, thrown up and out and thinning as it rises.
export const mistVertex = ({ level }, { foot: [x, z, hx, hz] }) => `
varying vec3 vSeaW;varying vec4 vSlateClip;varying float vSeaY;varying vec2 vCard;
void main(){
float y0=modelMatrix[3].y+${glsl(level)};vec2 at=vec2(${glsl(x + hx * 1.6)},${glsl(z + hz * 1.6)}),to=normalize(at-cameraPosition.xz);
vCard=position.xy;vSeaW=vec3(at.x-to.x*2.2,y0-.6,at.y-to.y*2.2)+vec3(-to.y,0.,to.x)*position.x*${glsl(FALL.mist[0])}+vec3(0.,position.y*${glsl(FALL.mist[1])},0.);
vSeaY=y0;gl_Position=projectionMatrix*viewMatrix*vec4(vSeaW,1.);vSlateClip=gl_Position;
}`;
export const mistFragment = ({ pars }) => `${pars}
varying vec2 vCard;
float fold(vec2 p,float t){vec3 a=seaFlowD(p*.5+vec2(0.,-t*.32),t*.16),b=seaFlowD(p*1.1+a.yz*.10+vec2(.3*t,-t*.62),t*.3),c=seaFlowD(p*2.7+b.yz*.05+vec2(0.,-t*1.1),t*.5);return .5+.5*(a.x*.55+b.x*.33+c.x*.2);}
void main(){
vec2 q=vec2(vCard.x*${glsl(FALL.mist[0])},vCard.y*${glsl(FALL.mist[1])});
float n=fold(q*.42,seaTime),h=vCard.y,wide=length(vec2(vCard.x*2.,0.));
float body=exp(-h*3.1)*smoothstep(1.,.15,wide+.35*(n-.5)+h*.25)*smoothstep(0.,.10,h+.06*n)*smoothstep(1.,.6,h);
float A=clamp(body*smoothstep(.22,.85,n+.25*(1.-h))*1.6,0.,.62)*smoothstep(.0,1.7,vSeaW.y-vSeaY);if(A<.004)discard;
float b=slateBehindText();vec3 E=normalize(cameraPosition-vSeaW);seaSun=seaShadow(vSeaW,vec3(0.,1.,0.));
vec3 c=.46*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))+seaKeyColor*seaSun*(seaHG(dot(-seaKey,E),.55)*.42+.03)*(1.-.5*A);
gl_FragColor=vec4(c,A*(1.-.9*b));
}`;

// The bursts: a card each, turned to the lens about its foot, standing on the water's level.
export function burstGeometry(bursts = BURSTS, foot = null) {
  bursts = [...bursts.map((burst) => [...burst, BAY.loop]), ...footThrows(foot)];
  const position = new Float32Array(bursts.length * 12),
    strike = new Float32Array(bursts.length * 16),
    kind = new Float32Array(bursts.length * 12),
    index = new Uint16Array(bursts.length * 6);
  bursts.forEach(([time, s, n, height, which, period], i) => {
    for (let k = 0; k < 4; k++) {
      position.set([(k & 1) - 0.5, k >> 1, 0], (i * 4 + k) * 3);
      strike.set([time, s * TX + n * NX, s * TZ + n * NZ, height], (i * 4 + k) * 4);
      kind.set([which, i, period], (i * 4 + k) * 3);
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
vSeaW=vec3(at.x,y0+still*.6,at.y)+vec3(-toward.y,0.,toward.x)*position.x*${glsl(BURST.span[0])}*size+vec3(0.,position.y*${glsl(BURST.span[1])}-${glsl(BURST.sink)},0.)*size;
vCard=vec3(position.x*flip+.5,1.-position.y,age/${glsl(BURST.step)}+aKind.x*${glsl(BURST.moments)});vSeaY=y0;
gl_Position=age<${glsl(BURST.step * (BURST.moments - 1))}&&size>0.?projectionMatrix*viewMatrix*vec4(vSeaW,1.):vec4(2.,2.,2.,1.);
vSlateClip=gl_Position;
}`;
export const burstFragment = ({ pars }) => `${pars}
uniform sampler2D wBurst;varying vec3 vCard;varying float vFoot;
float moment(float f){vec2 cell=vec2(mod(f,${glsl(BURST.columns)}),floor(f/${glsl(BURST.columns)}));return texture2D(wBurst,(cell+clamp(vCard.xy,.004,.996))/${vec([BURST.columns, BURST.rows])}).r;}
void main(){
float i=floor(vCard.z),f=vCard.z-i,A=mix(moment(i),moment(i+1.),f);
if(A<.004)discard;
float b=slateBehindText(),thick=-log(1.-min(A,.985)),inside=(1.-exp(-thick))/max(thick,1e-3);
vec3 E=normalize(cameraPosition-vSeaW);seaSun=seaShadow(vSeaW,vec3(0.,1.,0.));
// Drops pass the sun on, forward most of all: thin edges burn, the thick heart takes the sky's light.
vec3 sun=seaKeyColor*seaSun*(seaHG(dot(-seaKey,E),.72)*.34+.04)*mix(.12,1.,inside);
float sY=dot(sun,vec3(.2126,.7152,.0722));sun*=1.15*(1.-exp(-sY/1.15))/max(sY,1e-4);
vec3 c=.42*seaLight(vec3(0.,1.,0.),babelFlash.x*(1.-b))+sun;A*=smoothstep(-.5,1.5,vSeaW.y-vSeaY-vFoot+1.4*(seaNoise(vSeaW.xz*1.7+vCard.z*.05)-.5));
gl_FragColor=vec4(c,min(A*1.05,1.)*(1.-.9*b));
}`;

// A picture sent to the card as one channel.
function plane(image, { repeat = false } = {}) {
  const map = new Texture(image);
  map.format = RedFormat;
  map.colorSpace = NoColorSpace;
  map.minFilter = map.magFilter = LinearFilter;
  map.generateMipmaps = false;
  map.flipY = false;
  map.unpackAlignment = 1;
  if (repeat) map.wrapS = map.wrapT = RepeatWrapping;
  map.needsUpdate = true;
  return map;
}
export async function loadFilmWater({ signal, fetcher, loadImage } = {}) {
  const made = {};
  try {
    await Promise.all(
      FILM_WATER.files.map(async (name) => {
        const image = await loadImage(urls[`water-${name}.webp`], {
          signal,
          maxBytes: FILM_WATER.maxBytes,
          orientation: "from-image",
          ...(fetcher ? { fetcher } : {}),
        });
        made[name] = plane(image, { repeat: name === "lace" || name === "froth" });
      }),
    );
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
      { type = HalfFloatType, repeat = true, anisotropy = 8 } = {},
    ) => {
      const options = {
          type,
          format: RGBAFormat,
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
        map.format = RGBAFormat;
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
      target: target(BAY.box[3] * 2, BAY.box[2] * 2, 2, { repeat: false, anisotropy: 4 }),
      material: pass(bayFragment(), {
        wLevel: { value: maps.level },
        wWhite: { value: maps.white },
        wInshore: { value: maps.inshore },
        wAlong: { value: maps.along },
        wFloor: { value: maps.floor },
        wFrame: { value: 0 },
      }),
    },
    foam = target(1024, 1024, 1, { type: UnsignedByteType });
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
      wFoam: foam.texture,
    },
    bakeFoam() {
      const material = pass(FOAM, { wLace: { value: maps.lace }, wFroth: { value: maps.froth } });
      within(() => draw(foam, material));
      material.dispose();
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
      bay.material.uniforms.wFrame.value = (((time % BAY.loop) + BAY.loop) % BAY.loop) * BAY.rate;
      within(() => {
        for (const { target: into, material } of wind) draw(into, material);
        draw(bay.target, bay.material);
      });
      return true;
    },
    dispose() {
      for (const { target: into, material } of [...wind, bay]) {
        into.dispose();
        material.dispose();
      }
      foam.dispose();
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
        shown() ? (land ? 0 : (lip.run + FALL.keep) * lip.ring * 6) : whole,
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
        const { run } = lip,
          [x, z, hx, hz] = lipAt;
        lay(
          "FilmLip",
          lipGeometry(
            { ...lip, body: curtain.mesh.geometry.attributes.position.array },
            { heading: [hx, hz], lip: [x, z], riverAt: land.riverAt, rows: run },
          ),
          curtain.mesh,
          null,
          0.62,
        );
      }
    }
    let foot = null;
    if (curtain) {
      const { sheet, plunge, half } = curtain,
        heading = sheet.slice(2),
        frame = { heading, half };
      foot = [plunge[0], plunge[1], ...heading, half];
      const page = { ...lip, body: curtain.mesh.geometry.attributes.position.array };
      veil(
        "FilmFallsRock",
        fallBacking(page),
        {},
        backingVertex(lent),
        backingFragment(lent),
        0.64,
      );
      veil(
        "FilmFalls",
        fallSheets({
          ...page,
          level: lent.level,
          heading,
        }),
        {},
        fallVertex(lent, frame),
        fallFragment(lent, frame),
        0.65,
      );
    }
    if (foot) {
      const card = new BufferGeometry();
      card.setAttribute(
        "position",
        new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3),
      );
      card.setIndex([0, 1, 2, 1, 3, 2]);
      veil("FilmMist", card, {}, mistVertex(lent, { foot }), mistFragment(lent), 0.69);
    }
    veil(
      "FilmBursts",
      burstGeometry(BURSTS, foot),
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
        passes.bakeFoam();
        for (const name of ["lace", "froth"]) {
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
          part.geometry.dispose();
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
