import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  LinearFilter,
  RedFormat,
  SRGBColorSpace,
} from "three";
import { glsl, vec } from "./film-plain.js";

// The beach (part of ?film=water, landed by film-water.js): a pocket of sand in the head of the
// bay, between the rocks under the falls. This file holds its shape and its shading; the run-up
// over it is its own shallow-water run, on the bay's clock and drawn by the sea's shader.
//
// Frame: s runs along the shore, n out to sea, in feet (the bay's own axes); heights are over
// the still sea.
export const BEACH = Object.freeze({
  // The square the beach's own maps cover: its least s and n, its width.
  box: Object.freeze([-62, 98, 48]),
  loop: 24,
  // Pictures whose relief is lit, kept with their slopes: how steep a slope the map holds (per side
  // of the picture), whether its height goes with the square, whether it holds two planes and repeats.
  sloped: Object.freeze({
    "beach-ground": Object.freeze([170, false, false]),
    "beach-grain": Object.freeze([90, false, true]),
    "beach-grit": Object.freeze([90, true, true]),
  }),
  // The relief map: feet = [0] + value * [1]; the dry colour is held times `gain`.
  relief: Object.freeze([-0.045, 0.09]),
  gain: 2,
  // The pebbles: feet = value^2 * this.
  grit: 0.12,
  // The run-up: feet of water = (value - [0]) * [1]; its sheet and the drying sheet, in cells.
  wash: Object.freeze([0.375, 1.6]),
  cells: Object.freeze([12, 8]),
  dry: Object.freeze([6, 4]),
  // The map of the shore at this instant, across.
  size: 256,
  // Wet sand's colour against dry, and how much more the film of water on it takes. Sand under the
  // sea takes both, everywhere in the bay, so no line shows where the water ends.
  soaked: Object.freeze([0.5, 0.465, 0.43]),
  film: 0.2,
  // How much darker it is yet where a sheet has only just gone, and the seconds that takes to fade.
  fresh: Object.freeze([0.26, 2.6]),
  // The sand's own fine relief at its three tile sizes, feet; and twice the mean square of the
  // slopes a far pixel cannot hold.
  grain: Object.freeze([0.0045, 0.0022, 0.012]),
  lost: 0.014,
  // How much smoother soaked sand is than dry: once its film has drained, and what the film adds.
  polish: Object.freeze([0.24, 0.3]),
  // How much of the film's mirror is left where it is torn, and what a shred adds.
  torn: Object.freeze([0.26, 0.64]),
  // The film's own roughness, and twice the mean square of its waves' slopes, for a pixel that
  // cannot hold them.
  sheet: Object.freeze([0.11, 0.004]),
  // How much of the mirror of film and soaked sand shows, under the coast's low sun and under the
  // bay's higher one (more, and the sand's tip in Over the fault burned pale).
  gleam: Object.freeze([0.1, 0.35]),
  // The shreds behind a falling sheet mirror the sky for an eye beside the beach (The falls'), its
  // place along the shore from [0] to [1]; for no other. shine: how much. (All of it lay under the
  // page's orange sky as pink specks.)
  beside: Object.freeze([-44, -52]),
  shine: 0.2,
  // Where there is no sand its floor lies this deep.
  deep: -8,
});
const TX = -Math.sqrt(3) / 2,
  TZ = 0.5;
export const fromBeach = (s, n) => [s * TX + n * 0.5, s * TZ - n * TX];

// The height file: { size, heights } (size x size, s first; NaN where there is no beach).
export async function readBeach(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x31484342) throw new Error("not a beach height file");
  const size = view.getUint16(4, true),
    [s, n, span, low, scale] = [8, 12, 16, 20, 24].map((at) => view.getFloat32(at, true)),
    steps = view.getFloat32(28, true),
    stream = new Blob([new Uint8Array(buffer, 32)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer()),
    count = size * size,
    held = new Uint16Array(count),
    heights = new Float32Array(count);
  for (let i = 0; i < size; i++)
    for (let j = 0; j < size; j++) {
      const k = i * size + j,
        z = raw[k] | (raw[k + count] << 8),
        up = i ? held[k - size] : 0,
        left = j ? held[k - 1] : 0,
        guess = i && j ? up + left - held[k - size - 1] : up + left;
      held[k] = guess + (z & 1 ? -(z + 1) / 2 : z / 2); // wraps at 65,536, as it was written
      heights[k] = held[k] ? low + ((held[k] - 1) / steps) * scale : NaN;
    }
  return { size, s, n, span, heights };
}
// The sand's mesh, its still sea at `level`, in steps (film-water.js paced()). Its rim runs on
// inside the stone and under the sea.
export function* beachSteps({ size, s, n, span, heights }, level) {
  const step = span / (size - 1),
    at = new Int32Array(size * size).fill(-1),
    position = [],
    index = [];
  for (let i = 0; i < size; i++) {
    if (i % 16 === 0) yield;
    for (let j = 0; j < size; j++) {
      const h = heights[i * size + j];
      if (Number.isNaN(h)) continue;
      at[i * size + j] = position.length / 3;
      const [x, z] = fromBeach(s + i * step, n + j * step);
      position.push(x, level + h, z);
    }
  }
  for (let i = 0; i + 1 < size; i++) {
    if (i % 16 === 0) yield;
    for (let j = 0; j + 1 < size; j++) {
      const a = at[i * size + j],
        b = at[(i + 1) * size + j],
        c = at[(i + 1) * size + j + 1],
        d = at[i * size + j + 1];
      if (Math.min(a, b, c, d) >= 0) index.push(a, b, c, a, c, d); // faces up
    }
  }
  yield;
  const geometry = new BufferGeometry(),
    p = new Float32Array(position),
    normal = new Float32Array(p.length);
  geometry.setAttribute("position", new BufferAttribute(p, 3));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  // three.js's own computeVertexNormals(), which takes a frame's half in one go.
  for (let i = 0; i < index.length; i += 3) {
    if (i % 12000 === 0) yield;
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3],
      cx = p[c] - p[b],
      cy = p[c + 1] - p[b + 1],
      cz = p[c + 2] - p[b + 2],
      ax = p[a] - p[b],
      ay = p[a + 1] - p[b + 1],
      az = p[a + 2] - p[b + 2],
      [x, y, z] = [cy * az - cz * ay, cz * ax - cx * az, cx * ay - cy * ax];
    for (const at of [a, b, c]) {
      normal[at] += x;
      normal[at + 1] += y;
      normal[at + 2] += z;
    }
  }
  yield;
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.normalizeNormals();
  return geometry;
}
// The same heights for the water's shader; deep where there is no beach.
export function beachFloor({ size, heights }) {
  const map = new DataTexture(
    heights.map((h) => (Number.isNaN(h) ? BEACH.deep : h)),
    size,
    size,
    RedFormat,
    FloatType,
  );
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}
// How high the water (or the bare sand) stands at p (world x, z) now, over the still sea, as the sea's own shader draws it
// about the falls: what stands on their pool rises and sinks with it (box: the bay's).
export const poolGlsl = ([s0, n0, ds, dn]) => {
  const [s, n, span] = BEACH.box;
  return `uniform sampler2D wBayA,wShore;
float poolAt(vec2 p){vec2 q=vec2(dot(p,${vec([TX, TZ])}),dot(p,${vec([0.5, -TX])}));vec4 w=textureLod(wShore,(q-${vec([s, n])})/${glsl(span)},0.);
return max(mix(textureLod(wBayA,((q-${vec([s0, n0])})/${vec([ds, dn])}).yx,0.).x,w.w+w.x,1.-smoothstep(.55,.92,w.x)),w.w);}`;
};
// The sand's colour keeps its own colour space.
export const beachColour = (map) => {
  map.colorSpace = SRGBColorSpace;
  return map;
};

// The shore at this instant, from the pictures about it. First: the feet of water over the sand
// (below 0: how far under the sand's face the sheet's edge has passed), its white water, how fast
// the water rises (feet a second), and the sand's height. Second: the seconds since water last lay
// here as the pictures tell it, and whether the sheet still climbs; sinceGlsl ends the count in each pixel.
export const shoreFragment = (told) => {
  const [wash, scale] = BEACH.wash,
    [cx, cy] = BEACH.cells,
    [dx, dy] = BEACH.dry,
    when = `// Small tongues, a hand to a foot across.
vec2 p=vUv*${glsl(BEACH.box[2])}+${vec(BEACH.box.slice(0, 2))},at=bent+(.34*vec2(sin(p.y*2.1+1.6*sin(p.x*1.3)),sin(p.x*2.4+1.4*sin(p.y*1.7+1.)))+.07*sin(vec2(p.y*6.1+2.*sin(p.x*3.7),p.x*5.3+2.*sin(p.y*4.3))))/${glsl(BEACH.box[2])};
// Each second ends where the next begins, so nothing jumps when the picture changes. Sliding back:
// over to the later picture early, for water may have come and gone. Climbing: sand soaks past the
// edge only once the sheet stops, so a second earlier is read, or a dark rim runs before it.
float j=floor(wTime),e=wTime-j,up=smoothstep(.04,.16,w.z),now=dry(at,j);
float a=mix(now,dry(at,j+1.)-1.,pow(max(e,1e-6),1.-.88*(1.-smoothstep(-.06,.02,w.z)))),b=mix(dry(at,j-1.)+1.,now,e*e*e);
o=vec4(max(mix(a,b,up),0.)+e,up,0.,1.);`;
  return `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;
uniform sampler2D wWash,wDry,wGround;uniform float wTime,wSide;
// Two planes stand one above the other in the wash: feet of water, then white water.
vec2 cell(vec2 q,float k){k=mod(k,${glsl(cx * cy)});vec2 c=vec2(mod(k,${glsl(cx)}),floor(k/${glsl(cx)})),u=(c+clamp(q.yx,.5/96.,1.-.5/96.))/${vec([cx, cy])};
return vec2(texture(wWash,vec2(u.x,u.y*.5)).r,texture(wWash,vec2(u.x,u.y*.5+.5)).r);}
float dryAt(vec2 q,float k){vec2 c=vec2(mod(k,${glsl(dx)}),floor(k/${glsl(dx)}));return texture(wDry,(c+clamp(q.yx,.5/96.,1.-.5/96.))/${vec([dx, dy])}).r;}
// (Read as smoothly as the water: half-foot cells would show as steps along the drying edge.)
float dry(vec2 at,float k){k=mod(k,${glsl(dx * dy)});vec2 q=at*96.-.5,i=floor(q),f=q-i,f2=f*f,f3=f2*f,w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3,u=(i-.5+w1/a)/96.,v=(i+1.5+w3/b)/96.;
return 24.*(a.y*(a.x*dryAt(u,k)+b.x*dryAt(vec2(v.x,u.y),k))+b.y*(a.x*dryAt(vec2(u.x,v.y),k)+b.x*dryAt(v,k)));}
// A smooth cubic read, two pictures mixed: the sheet's edge runs smooth. (Its rise runs from one
// step to the next: a plain difference would jump four times a second.)
vec3 water(vec2 at,float t){
vec2 q=at*96.-.5,i=floor(q),f=q-i,f2=f*f,f3=f2*f,w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3,u=(i-.5+w1/a)/96.,v=(i+1.5+w3/b)/96.;
float k=t*4.,j=floor(k),e1=k-j,z=0.;vec2 r=vec2(0.);
for(int e=0;e<3;e++){vec2 c=a.y*(a.x*cell(u,j)+b.x*cell(vec2(v.x,u.y),j))+b.y*(a.x*cell(vec2(u.x,v.y),j)+b.x*cell(v,j));r+=c*(e==0?1.-e1:e==1?e1:0.);z+=c.x*(e==0?e1-1.:e==1?1.-2.*e1:e1);j+=1.;}
return vec3((r.x-${glsl(wash)})*${glsl(scale)},r.y,z*${glsl(scale * 4)});}
// The sand turns the sheet's edge a little everywhere: it comes on in scallops, never as a straight line.
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.547);}
float lump(vec2 p){vec2 i=floor(p),f=p-i;f*=f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y)-.5;}
void main(){
vec2 bent=vUv+vec2(1.7*lump(vUv*9.)+.7*lump(vUv*27.+3.),1.7*lump(vUv*9.+31.)+.7*lump(vUv*27.+57.))/48.;
vec3 w=water(bent,wTime);
${told ? when : `o=vec4(w,texture(wGround,(vUv.yx*(wSide-1.)+.5)/wSide).r);`}}`;
};
// The seconds since water lay here. Past a run-up's highest line they grow by 17 a foot, so that
// line is a soft one; inside a climbing sheet the soaking starts .012 ft deep, not at its lip.
const sinceGlsl = `float sinceAt(vec4 now,vec2 told){return min(told.x,max(.012*told.y-now.x-.02*(1.-told.y),0.)*(154.+1400.*told.y));}`;
// Two grey planes, one above the other, become one map the card can tile and shrink.
export const PAIR = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=textureSize(wTile,0).y/2;o=vec4(texelFetch(wTile,p,0).r,texelFetch(wTile,p+ivec2(0,h),0).r,0.,1.);}`;
// The same with the slope of the first plane's height beside it, along the picture's columns and rows
// (128 is level): the card averages it like any colour, so relief finer than a pixel fades by itself.
export const PAIR_SLOPES = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;uniform vec3 wTilt;
void main(){ivec2 p=ivec2(gl_FragCoord.xy),n=textureSize(wTile,0),d=n;if(wTilt.z>.5)d.y/=2;
#define READ(q) texelFetch(wTile,q,0).r
#define AT(q) (wTilt.z>.5?(q+d)%d:clamp(q,ivec2(0),d-1))
float l=READ(AT(p-ivec2(1,0))),r=READ(AT(p+ivec2(1,0))),u=READ(AT(p-ivec2(0,1))),w=READ(AT(p+ivec2(0,1)));
if(wTilt.y>.5){l*=l;r*=r;u*=u;w*=w;}
o=vec4(READ(p),wTilt.z>.5?READ(p+ivec2(0,d.y)):0.,clamp(128.+127./wTilt.x*vec2(r-l,w-u)*vec2(d)*.5,1.,255.)/255.);}`;

export const beachVertex = ({
  level,
}) => `varying vec3 vSeaW,vN;varying vec4 vSlateClip;varying vec2 vP;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vP=w.xz;vN=normal;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
const TURN = `vec2 turned(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(p.x*c-p.y*s,p.x*s+p.y*c);}`;
const SOAK = vec(BEACH.soaked.map((v) => +(v * (1 - BEACH.film)).toFixed(4)));
// The bed the sea sees through its shallows, anywhere in the bay (box: the bay's): the beach's own
// sand inside its square, then sand that thins out in tongues over dark stone, all of it soaked. p: (s, n).
export const bedGlsl = ([s0, n0, ds, dn]) => {
  const [s, n, span] = BEACH.box;
  return `uniform sampler2D bSand,bGrain,bBay;
${TURN}
vec3 bayBed(vec2 p){
float g3=texture2D(bGrain,turned(p,1.1).yx/8.7).r-.5,g4=texture2D(bGrain,turned(p,.3).yx/23.).r-.5,t=texture2D(bGrain,turned(p,.3).yx/2.4).g-.5;
float v=texture2D(bBay,((p-${vec([s0, n0])})/${vec([ds, dn])}).yx).r,share=clamp(v+1.3*v*(1.-v)*(2.2*g3+1.6*g4),0.,1.);
vec3 c=mix(mix(vec3(.030,.031,.024),vec3(.105,.094,.070),clamp(.5+1.1*g3+1.5*g4+.8*t,0.,1.)),vec3(.293,.259,.201)*${SOAK}*(1.+.37*t+.33*g3),share);
vec2 q=(p-${vec([s, n])})/${glsl(span)},e=smoothstep(vec2(0.),vec2(.06),q)*(1.-smoothstep(vec2(.94),vec2(1.),q));
return mix(c,texture2D(bSand,q).rgb/${glsl(BEACH.gain)}*${SOAK}*(1.+.37*t+.33*g3),e.x*e.y);}`;
};
// The ground (the beach package's own beachGroundAt()). p: (s, n); h: height over the still sea;
// since: seconds since water last lay here; struck: how white the falls' own water lies there.
// slope: the relief's, feet a foot along (s, n), for shoreNormal(). film: the mirror of the thin
// water, never one sheet: it tears into shreds down the slope and lies over the grain in small
// waves (wave: their slope; sheet: its roughness), so a low sun comes back in broken streaks.
// shine: the torn film that mirrors the sky behind a falling sheet.
const tilt = (map) => glsl(BEACH.sloped[map][0]),
  GROUND = `struct BeachGround{vec3 colour;float relief,wet,film,rough,stone,shine,sheet;vec2 slope,wave;};
// A stored slope, per side of the picture, along (rows, columns); of a tile laid down turned by a: along (s, n).
vec2 shoreTilt(vec4 x,float full){return (x.ab*255.-128.)*full/127.;}
vec2 shoreTilt(vec4 x,float full,float a){return turned(shoreTilt(x,full),-a);}
BeachGround beachGroundAt(vec2 p,float h,float since,float struck){
vec2 q=(p-${vec(BEACH.box.slice(0, 2))})/${glsl(BEACH.box[2])};BeachGround g;g.colour=texture2D(bSand,q).rgb/${glsl(BEACH.gain)};
vec2 px=fwidth(p);float pix=max(px.x,px.y);vec4 gr=texture2D(bGround,q);
float relief=${glsl(BEACH.relief[0])}+${glsl(BEACH.relief[1])}*gr.r,lay=texture2D(bLay,q).r,st=0.,num=0.,whole;vec2 tl=${glsl(BEACH.relief[1] / BEACH.box[2])}*shoreTilt(gr,${tilt("beach-ground")}).yx,ts=vec2(0.);
// The sand itself, the same tile at three sizes: fine relief, speckle, broad mottling. (Where the
// wind and the sheet have combed it into ripples, coarse grains would cut their crests into beads.)
vec4 a1=texture2D(bGrain,turned(p,.3).yx/2.4,.5),a2=texture2D(bGrain,turned(p,1.9).yx/.83,.5),a3=texture2D(bGrain,turned(p,1.1).yx/8.7,1.6);vec2 g1=a1.rg-.5,g2=a2.rg-.5;float g3=a3.r-.5;
vec2 tg=(${BEACH.grain.map((v, i) => `${glsl(+(v / [2.4, 0.83, 8.7][i]).toFixed(6))}*shoreTilt(a${i + 1},${tilt("beach-grain")},${[0.3, 1.9, 1.1][i]})`).join("+")})*(1.-.85*smoothstep(.02,.12,length(tl)));
since*=clamp(1.+2.3*g1.x+1.9*g2.x+2.6*g3,.25,2.); // sand dries grain by grain: the line of a run-up is broken by them
g.wet=max(1.-smoothstep(.02,.34,h),exp(-max(since-1.5,0.)/7.)*(1.-smoothstep(20.,24.,since)));
g.film=max(exp(-since/4.2)*(1.-smoothstep(19.,24.,since))*(1.-smoothstep(1.6,2.,h)),1.-smoothstep(-.02,.12,h));
g.wet=max(g.wet,.30*(1.-smoothstep(1.55,2.05,h+.5*g3)));
// Where the falls strike it, it is always soaked, and their spray darkens it well past that.
g.wet=max(g.wet,smoothstep(.02,.34,struck+.10*g3));g.film=max(g.film,smoothstep(.12,.5,struck));
float dry=1.-.55*g.wet;relief+=(${BEACH.grain.map((v, i) => `${glsl(v)}*g${i + 1}${i < 2 ? ".x" : ""}`).join("+")})*dry;tl+=tg*dry;lay=clamp(lay*(1.+1.2*g3),0.,1.)*1.12;
${[
  [4, 0.5, 1],
  [2.3, 2.2, 0.62],
]
  .map(
    ([size, turn, k]) =>
      `{vec2 u=turned(p,${glsl(turn)}).yx/${glsl(size)};vec4 x=texture2D(bGrit,u);float a=x.r,i=texture2D(bGrit,u,-1.).g,o=i>.77?(i-.77)*2.2:i*1.3;a=${glsl(+(BEACH.grit * k).toFixed(4))}*a*a;float on=smoothstep(o-.02,o+.06,lay)*step(.001,a);a*=on;if(a>st){st=a;num=i;ts=on*${glsl(+((BEACH.grit * k) / size).toFixed(5))}*shoreTilt(x,${tilt("beach-grit")},${glsl(turn)});}}`,
  )
  .join("\n")}
g.stone=smoothstep(.0015,.007,st);
vec3 tone=num>.77?vec3(.50,.45,.37):vec3(.185,.152,.120)+fract(num*7.3)*vec3(.155,.130,.100);
// Stones a pixel cannot hold lie flat and take the sand's own tone, so they never sparkle or turn to black specks.
tone=mix(tone,g.colour,.8*smoothstep(.010,.045,pix));
g.colour=mix(g.colour*(1.+(1.-.4*g.wet)*(.62*g1.y+.42*g2.y+.55*g3)),tone,g.stone);
float up=st>.003&&st*.62>relief*.5?1.-smoothstep(.015,.07,pix):0.;g.relief=relief+up*(st*.62-relief*.5);g.slope=tl+up*(ts*.62-tl*.5);
g.colour*=(1.-g.wet*${vec(BEACH.soaked.map((v) => +(1 - v).toFixed(3)))})*(1.-${glsl(BEACH.film)}*g.film*(1.-g.stone));
// Where the sheet has only just gone it is darkest, and pales as the last water sinks in.
g.colour*=1.-${glsl(BEACH.fresh[0])}*exp(-since/${glsl(BEACH.fresh[1])})*(1.-g.stone);
float sunk=1.-.60*g.film*(1.-g.stone);g.relief*=sunk;g.slope*=sunk;
// The part of that film that mirrors the sky is gone in two seconds, on the sea's side only: the pool hardly moves.
float shred=texture2D(bGrain,turned(p*vec2(1.,.34),.25).yx/5.3,1.).r-.42+.4*g1.x;whole=smoothstep(-.14,.36,shred+.4*g2.x-.06*since);
g.shine=(1.-smoothstep(.1,1.8,since))*smoothstep(123.,130.,p.y)*smoothstep(-.16,.30,shred-.17*since)*(1.-g.stone)*(1.-smoothstep(1.6,2.,h));
g.film*=(1.-.8*g.stone)*(${glsl(BEACH.torn[0])}+${glsl(BEACH.torn[1])}*whole);g.wave=tg;g.sheet=pow(${glsl(+(BEACH.sheet[0] ** 4).toFixed(7))}+${glsl(BEACH.sheet[1])}*pix*pix/(pix*pix+.0004),.25);
g.rough=.94-g.wet*(${glsl(BEACH.polish[0])}+${glsl(BEACH.polish[1])}*whole)-.10*g.stone*(1.-g.wet);
// What the pixel could not hold of the slopes comes back as roughness, so a far wet beach does not turn to polish.
g.rough=pow(pow(g.rough,4.)+${glsl(BEACH.lost)}*smoothstep(.02,.20,pix)*dry*dry,.25);
return g;}
// k: how much of its mirrors shows in the shot, before the sand and its film are lit.
void beachGleam(inout BeachGround g,float k){g.film*=k;g.rough=mix(.94,g.rough,k);g.sheet=mix(.5,g.sheet,k);}
vec3 shoreNormal(vec3 n,vec2 slope){return normalize(n-n.y*vec3(dot(slope,vec2(${glsl(TX)},.5)),0.,dot(slope,vec2(.5,${glsl(-TX)}))));}
// The film's own normal and its mirror straight on: its small waves lean it a little, so it shows the lighter sky lower down.
vec4 beachFilm(vec3 n,vec3 V,float shine,vec2 wave){n=shoreNormal(n,wave);return vec4(normalize(n-shine*.34*vec3(normalize(V.xz+1e-5),0.).xzy),mix(.053,.25,shine));}`;

// white: the foam's own GLSL (film-froth.js laceGlsl, frothLitGlsl).
// landing: the falls' own mark on what they strike (film-falls.js landingGlsl).
export const beachFragment = ({ pars, finish }, white, landing) => {
  const [s, n, span] = BEACH.box;
  return `${pars}
uniform sampler2D wShore,wDrying,wBayA,wBayC,bSand,bGround,bLay,bGrit,bGrain;varying vec3 vN;varying vec2 vP;
${TURN}
${white}
${landing}
${sinceGlsl}
${GROUND}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;vec3 P=vSeaW,E=-V,n=normalize(vN);
float b=slateBehindText(),d=seaCoast(P.xz),z=-d,h=P.y-vSeaY;
vec2 p=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([0.5, -TX])})),q=(p-${vec([s, n])})/${glsl(span)};vec4 now=texture2D(wShore,q),land=flowLanding(P.xz,seaTime);
// Water creeps on between the grains, further here than there, so the line a run-up leaves is ragged.
vec2 creep=(texture2D(bGrain,p.yx/2.1,1.).rg+texture2D(bGrain,p/.7,1.).rg-1.)*.62/${glsl(span)};
BeachGround g=beachGroundAt(p,h,sinceAt(texture2D(wShore,q+creep),texture2D(wDrying,q+creep).xy),land.x);
float high=smoothstep(.14,.18,seaKey.y),beside=smoothstep(${BEACH.beside.map(glsl).join(",")},dot(cameraPosition.xz,${vec([TX, TZ])})),gleam=mix(${glsl(BEACH.gleam[0])},${glsl(BEACH.gleam[1])},high),shine=${glsl(BEACH.shine)}*high*beside;beachGleam(g,gleam);
vec2 slope=g.slope;vec3 N=shoreNormal(n,slope);
seaSun=seaShadow(P,n);
vec3 c=g.colour*seaLight(N,babelFlash.x*(1.-b));
// The sand's own mirror and the film's; the sun's shadow falls on both (seaGGX() holds seaSun), and
// neither shows on ground under water: it would glow through.
float bare=1.-smoothstep(.01,.10,now.x);vec4 fm=beachFilm(n,E,g.shine*shine,g.wave);
c+=seaGGX(N,E,g.rough*g.rough,.028)*gleam*bare;
float F=(fm.w+(1.-fm.w)*pow(1.-max(dot(fm.xyz,E),0.),5.))*g.film;vec3 R=reflect(V,fm.xyz);R.y=abs(R.y)+.02;
vec3 over=seaEnv(normalize(R),g.sheet);over=mix(over,vec3(dot(over,vec3(.2126,.7152,.0722))),.6);
c=mix(c,over*(1.+babelFlash.y*(1.-b)),F)+seaGGX(fm.xyz,E,g.sheet*g.sheet,fm.w)*g.film*bare;
// (All of it is sand to the shot's highlight limit in the finish; only froth may stand brighter.)
const vec3 glit=vec3(0.);
// The froth a sheet leaves behind it as it slides back: the same lace, sunk onto the sand and breaking up.
float foamed=0.,left=.58*now.y*(1.-smoothstep(-.01,.03,now.x))*smoothstep(-.42,-.06,now.x);left=max(left,land.x*.9*smoothstep(.30,.62,land.x));
if(left>.04){vec2 dx=dFdx(vP),dy=dFdy(vP),da=vec2(dot(dx,${vec([TX, TZ])}),dot(dx,${vec([0.5, -TX])})),db=vec2(dot(dy,${vec([TX, TZ])}),dot(dy,${vec([0.5, -TX])}));
vec2 bumps;vec4 f=laceAt(p,da,db,left,bumps);foamed=f.x*.92;f.w=1.;vec2 m=slope*.4+bumps*.5;vec3 Nf=normalize(n-vec3(m.x*${glsl(TX)}+m.y*.5,0.,m.x*${glsl(TZ)}+m.y*${glsl(-TX)}));
float on=seaSun;seaSun=0.;vec3 sky=seaLight(n,babelFlash.x*(1.-b));seaSun=on;vec3 sun=seaKeyColor*on/SEA_PI;c=mix(c,frothText(frothLit(f,Nf,seaKey,sun,sky),frothLit(vec4(0.,.8,.05,1.),n,seaKey,sun,sky),1.),foamed);}
// (Behind the words the sunlit sand is a little darker, so they stand clear of it on a small screen: after its
// highlight limit, which would take the difference back.)
${finish.replace("coastAir(filmLimit(c,", "coastAir((1.-.44*b*(1.-foamed))*filmLimit(c,")}`;
};
