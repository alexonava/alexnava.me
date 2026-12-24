import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  LinearFilter,
  RGBAFormat,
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
  // The pool the falls keep dug in the sand: its water stands `pool` feet over the sea under the
  // far strands and climbs to `head` under the near ones, where it runs down to it over `slope`
  // of the landing; how deep, how far its floor reaches, how steeply its sides climb.
  pool: 2.02,
  head: 3.1,
  slope: 0.66,
  dig: Object.freeze([0.36, 1.35, 0.3]),
  // The stream that lets it out: its course to the sea (s, n), its half-width, its bed under the sand.
  stream: Object.freeze([
    Object.freeze([-28.6, 116]),
    Object.freeze([-27.2, 119]),
    Object.freeze([-28.4, 122.5]),
    Object.freeze([-30.6, 126]),
    Object.freeze([-30.2, 131]),
  ]),
  wide: 0.7,
  bed: 0.27,
  loop: 24,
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
  // The froth's own colour: thousands of bubbles deep, with sand in it, a cream white.
  foam: Object.freeze([0.71, 0.655, 0.575]),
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
// How high the pool stands at a share of the landing, from its near end (0) to its far one (1).
export const poolLevel = (at) =>
  BEACH.pool + (BEACH.head - BEACH.pool) * Math.max(1 - at / BEACH.slope, 0) ** 1.15;
// The pool the falls dig where they land, and the stream that drains it over the beach: the sand
// lowered (heights), with what the shore's water needs to know of it: the sand as the run-up
// knew it (before), the still water's own level (still; far under where there is none), and how
// far a place is the pool's alone (own). line: where the water lands, (x, z) from end to end.
export function digPool(shape, line) {
  const { size, s: s0, n: n0, span, heights } = shape,
    step = span / (size - 1),
    [deep, wide, climb] = BEACH.dig,
    to = ([x, z]) => [x * TX + z * TZ, x * 0.5 - z * TX],
    land = line.map(to),
    still = new Float32Array(size * size).fill(-9),
    own = new Float32Array(size * size),
    dug = heights.slice(),
    // The nearest place on a line: how far, how far along it, and on which side.
    near = (path, s, n) => {
      let best = [Infinity, 0, 0];
      for (let i = 0; i + 1 < path.length; i++) {
        const [a, b] = path[i],
          [u, v] = [path[i + 1][0] - a, path[i + 1][1] - b],
          k = Math.min(Math.max(((s - a) * u + (n - b) * v) / (u * u + v * v), 0), 1),
          [x, y] = [s - a - u * k, n - b - v * k],
          far = Math.hypot(x, y);
        if (far < best[0])
          best = [far, (i + k) / (path.length - 1), (u * y - v * x) / Math.hypot(u, v)];
      }
      return best;
    },
    soft = (v) => 0.35 * Math.log1p(Math.exp(v / 0.35)),
    lower = (a, b) => -0.12 * Math.log(Math.exp(-a / 0.12) + Math.exp(-b / 0.12));
  for (let i = 0; i < size; i++)
    for (let j = 0; j < size; j++) {
      const k = i * size + j,
        h = heights[k],
        s = s0 + i * step,
        n = n0 + j * step;
      if (Number.isNaN(h)) continue;
      const [far, at, side] = near(land, s, n);
      if (far > 14 && n < 114) continue;
      const wave = 0.34 * Math.sin(s * 1.3 + n * 0.7) + 0.24 * Math.sin(n * 2.1 - s * 0.9 + 1.7),
        // Toward the cliff it has worn the sand away farther than toward the sea.
        back = at > 0 && at < 1 ? Math.min(Math.max(-side / 1.6, 0), 1) : 0,
        r = far * (1 - 0.58 * back) + wave,
        level = poolLevel(at),
        bed = level - deep + climb * soft(r - wide);
      dug[k] = lower(h, bed);
      still[k] = Math.max(-9, level - 0.5 * Math.max(r - wide - 1.9, 0));
      own[k] = Math.min(Math.max((wide + 4.2 - r) / 1.2, 0), 1);
      const [off, along] = near(BEACH.stream, s, n),
        run = Math.min(h - 0.1, BEACH.pool),
        out = Math.max(off + wave * 0.5 - BEACH.wide * (1 + 1.6 * along), 0);
      if (along > 0 || off < 2) {
        dug[k] = lower(dug[k], run + 0.1 - BEACH.bed + 0.32 * soft(out));
        still[k] = Math.max(still[k], run - 0.5 * out);
      }
    }
  return { ...shape, heights: dug, before: heights, still, own };
}
// The sand's mesh, its still sea at `level`. Its rim runs on inside the stone and under the sea.
export function beachGeometry({ size, s, n, span, heights }, level) {
  const step = span / (size - 1),
    at = new Int32Array(size * size).fill(-1),
    position = [],
    index = [];
  for (let i = 0; i < size; i++)
    for (let j = 0; j < size; j++) {
      const h = heights[i * size + j];
      if (Number.isNaN(h)) continue;
      at[i * size + j] = position.length / 3;
      const [x, z] = fromBeach(s + i * step, n + j * step);
      position.push(x, level + h, z);
    }
  for (let i = 0; i + 1 < size; i++)
    for (let j = 0; j + 1 < size; j++) {
      const a = at[i * size + j],
        b = at[(i + 1) * size + j],
        c = at[(i + 1) * size + j + 1],
        d = at[i * size + j + 1];
      if (Math.min(a, b, c, d) >= 0) index.push(a, b, c, a, c, d); // faces up
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
  geometry.computeVertexNormals();
  return geometry;
}
// The same heights for the water's shader.
// How high the sand stands over the still sea at a place of the page, or null where there is none.
export function beachHeight({ size, s, n, span, heights }, x, z) {
  const step = span / (size - 1),
    i = Math.round((x * TX + z * 0.5 - s) / step),
    j = Math.round((x * 0.5 - z * TX - n) / step),
    h = i < 0 || j < 0 || i >= size || j >= size ? NaN : heights[i * size + j];
  return Number.isNaN(h) ? null : h;
}
// Where the water, or else the sand, stands there.
export function shoreHeight(shape, x, z) {
  const step = shape.span / (shape.size - 1),
    i = Math.round((x * TX + z * TZ - shape.s) / step),
    j = Math.round((x * 0.5 - z * TX - shape.n) / step);
  if (i < 0 || j < 0 || i >= shape.size || j >= shape.size) return null;
  const k = i * shape.size + j,
    h = shape.heights[k];
  return Number.isNaN(h) ? null : Math.max(h, shape.still?.[k] ?? h);
}
export function beachFloor({ size, heights, before = heights, still = null, own = null }) {
  const data = new Float32Array(size * size * 4),
    solid = (h) => (Number.isNaN(h) ? BEACH.deep : h);
  for (let i = 0; i < size * size; i++)
    data.set([solid(heights[i]), still?.[i] ?? -9, solid(before[i]), own?.[i] ?? 0], i * 4);
  const map = new DataTexture(data, size, size, RGBAFormat, FloatType);
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}
// The sand's colour keeps its own colour space.
export const beachColour = (map) => {
  map.colorSpace = SRGBColorSpace;
  return map;
};

// The shore at this instant, from the pictures about it: the feet of water over the sand (below
// 0: how far under the sand's face the sheet's edge has passed), its white water, the seconds
// since water last lay here, and the sand's height.
export const shoreFragment = () => {
  const [wash, scale] = BEACH.wash,
    [cx, cy] = BEACH.cells,
    [dx, dy] = BEACH.dry;
  return `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;
uniform sampler2D wWash,wDry,wGround;uniform float wTime,wSide;
// Two planes stand one above the other in the wash: feet of water, then white water.
vec2 cell(vec2 q,float k){k=mod(k,${glsl(cx * cy)});vec2 c=vec2(mod(k,${glsl(cx)}),floor(k/${glsl(cx)})),u=(c+clamp(q.yx,.5/96.,1.-.5/96.))/${vec([cx, cy])};
return vec2(texture(wWash,vec2(u.x,u.y*.5)).r,texture(wWash,vec2(u.x,u.y*.5+.5)).r);}
float dry(vec2 q,float k){k=mod(k,${glsl(dx * dy)});vec2 c=vec2(mod(k,${glsl(dx)}),floor(k/${glsl(dx)}));return texture(wDry,(c+clamp(q.yx,.5/96.,1.-.5/96.))/${vec([dx, dy])}).r*24.;}
// A smooth cubic read, two pictures mixed: the sheet's edge runs smooth.
vec2 water(vec2 at,float t){
vec2 q=at*96.-.5,i=floor(q),f=q-i,f2=f*f,f3=f2*f,w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3,u=(i-.5+w1/a)/96.,v=(i+1.5+w3/b)/96.;
float k=t*4.,j=floor(k),e1=k-j;vec2 r=vec2(0.);
for(int e=0;e<2;e++){r+=(e==0?1.-e1:e1)*(a.y*(a.x*cell(u,j)+b.x*cell(vec2(v.x,u.y),j))+b.y*(a.x*cell(vec2(u.x,v.y),j)+b.x*cell(v,j)));j+=1.;}
return vec2((r.x-${glsl(wash)})*${glsl(scale)},r.y);}
// The sand turns the sheet's edge a little everywhere: it comes on in scallops, never as a straight line.
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.547);}
float lump(vec2 p){vec2 i=floor(p),f=p-i;f*=f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y)-.5;}
void main(){
vec2 bent=vUv+vec2(1.7*lump(vUv*9.)+.7*lump(vUv*27.+3.),1.7*lump(vUv*9.+31.)+.7*lump(vUv*27.+57.))/48.;
vec2 w=water(bent,wTime);float j=floor(wTime),e=wTime-j,a=dry(bent,j),b=dry(bent,j+1.);
// g: the sand now, the pool's and its stream's own level, the sand the run-up ran over, the pool's share.
vec4 g=texture(wGround,(vUv.yx*(wSide-1.)+.5)/wSide);float since=b<a-1.5?a+e:mix(a,b,e);
float level=max(mix(mix(g.r,g.b,smoothstep(0.,.08,w.x))+w.x,g.g,g.a),g.g);
o=vec4(level-g.r,w.y*(1.-g.a),since*(1.-smoothstep(-1.1,-.1,g.g-g.r)),g.r);}`;
};
// Two grey planes, one above the other, become one map the card can tile and shrink.
export const PAIR = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=textureSize(wTile,0).y/2;o=vec4(texelFetch(wTile,p,0).r,texelFetch(wTile,p+ivec2(0,h),0).r,0.,1.);}`;

export const beachVertex = ({
  level,
}) => `varying vec3 vSeaW,vN;varying vec4 vSlateClip;varying vec2 vP;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vP=w.xz;vN=normal;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
// Froth's light: sun, its colour after shadow; sky, the light from all round. Half its sun has lost
// the shape of its lumps, and much comes through from behind. The sky's share leans to a warm grey,
// the return of the sunlit cliff.
export const frothGlsl = `vec3 frothLight(vec3 n,vec3 sunTo,vec3 sun,vec3 sky){float d=dot(n,sunTo);sky=mix(sky,vec3(dot(sky,vec3(.2126,.7152,.0722)))*vec3(1.16,1.04,.92),.82);
return ${vec(BEACH.foam)}*(sun*(.58*(.55*max(d,0.)+.45*max(sunTo.y,0.))+.42*max(-d,0.))+sky);}`;
const TURN = `vec2 turned(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(p.x*c-p.y*s,p.x*s+p.y*c);}`;
// The bed the sea sees through its shallows, anywhere in the bay (box: the bay's): the beach's own
// sand inside its square, then sand that thins out in tongues over dark stone. p: (s, n).
export const bedGlsl = ([s0, n0, ds, dn]) => {
  const [s, n, span] = BEACH.box;
  return `uniform sampler2D bSand,bGrain,bBay;
${TURN}
vec3 bayBed(vec2 p){
float g3=texture2D(bGrain,turned(p,1.1).yx/8.7).r-.5,g4=texture2D(bGrain,turned(p,.3).yx/23.).r-.5,t=texture2D(bGrain,turned(p,.3).yx/2.4).g-.5;
float v=texture2D(bBay,((p-${vec([s0, n0])})/${vec([ds, dn])}).yx).r,share=clamp(v+1.3*v*(1.-v)*(2.2*g3+1.6*g4),0.,1.);
vec3 c=mix(mix(vec3(.030,.031,.024),vec3(.105,.094,.070),clamp(.5+1.1*g3+1.5*g4+.8*t,0.,1.)),vec3(.293,.259,.201)*(1.+.5*t+.4*g3),share);
vec2 q=(p-${vec([s, n])})/${glsl(span)},e=smoothstep(vec2(0.),vec2(.06),q)*(1.-smoothstep(vec2(.94),vec2(1.),q));
return mix(c,texture2D(bSand,q).rgb/${glsl(BEACH.gain)},e.x*e.y);}`;
};
// white: the foam's own GLSL (film-water.js whiteGlsl).
// landing: the falls' own mark on what they strike (film-falls.js landingGlsl).
export const beachFragment = ({ pars, finish }, white, landing) => {
  const [s, n, span] = BEACH.box;
  return `${pars}
uniform sampler2D wShore,wFoam,bSand,bGround,bLay,bGrit,bGrain;varying vec3 vN;varying vec2 vP;
${TURN}
${white}
${landing}
${frothGlsl}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;vec3 P=vSeaW,E=-V,n=normalize(vN);
float b=slateBehindText(),d=seaCoast(P.xz),z=-d,h=P.y-vSeaY;
vec2 p=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([0.5, -TX])})),q=(p-${vec([s, n])})/${glsl(span)};vec4 now=texture2D(wShore,q);float since=now.z;
// The ground: sand with its ripples, pebbles and shell grit in it where the waves leave them.
vec3 albedo=texture2D(bSand,q).rgb/${glsl(BEACH.gain)};float relief=${glsl(BEACH.relief[0])}+${glsl(BEACH.relief[1])}*texture2D(bGround,q).r,lay=texture2D(bLay,q).r,st=0.,num=0.;
// The sand itself, one tile at three sizes: fine relief, speckle, broad mottling.
vec2 g1=texture2D(bGrain,turned(p,.3).yx/2.4).rg-.5,g2=texture2D(bGrain,turned(p,1.9).yx/.83).rg-.5;float g3=texture2D(bGrain,turned(p,1.1).yx/8.7).r-.5;
// How wet it is follows the waves' own film: dark where water lately lay, a mirror just after.
float wet=max(1.-smoothstep(.02,.34,h),exp(-max(since-1.5,0.)/7.)*(1.-smoothstep(20.,24.,since)));
float film=max(exp(-since/3.4)*(1.-smoothstep(19.,24.,since))*(1.-smoothstep(1.6,2.,h)),1.-smoothstep(-.02,.12,h));
wet=max(wet,.30*(1.-smoothstep(1.55,2.05,h+.5*g3)));
// Where the falls strike it, it is always soaked, and their spray darkens it well past that.
vec4 land=flowLanding(P.xz,seaTime);float struck=smoothstep(.02,.34,land.x+.10*g3);wet=max(wet,struck);film=max(film,smoothstep(.12,.5,land.x));
relief+=(.013*g1.x+.006*g2.x+.036*g3)*(1.-.55*wet);lay=clamp(lay*(1.+1.2*g3),0.,1.)*1.12;
${[
  [4, 0.5, 1],
  [2.3, 2.2, 0.62],
]
  .map(
    ([size, turn, k]) =>
      `{vec2 u=turned(p,${glsl(turn)}).yx/${glsl(size)};float a=texture2D(bGrit,u).r,i=texture2D(bGrit,u,-1.).g,o=i>.77?(i-.77)*2.2:i*1.3;a=${glsl(BEACH.grit * k)}*a*a;a*=smoothstep(o-.02,o+.06,lay)*step(.001,a);if(a>st){st=a;num=i;}}`,
  )
  .join("\n")}
float stone=smoothstep(.0015,.007,st);
vec3 tone=num>.77?vec3(.50,.45,.37):vec3(.185,.152,.120)+fract(num*7.3)*vec3(.155,.130,.100);
albedo=mix(albedo*(1.+.62*g1.y+.42*g2.y+.55*g3),tone,stone);
// Stones a pixel cannot hold lie flat, so they never sparkle or turn to black specks.
vec2 px=fwidth(p);relief=st>.003?mix(max(relief*.5+st*.62,relief),relief,smoothstep(.015,.07,max(px.x,px.y))):relief;
albedo*=(1.-wet*vec3(.64,.675,.71))*(1.-.12*film*(1.-stone));relief*=1.-.60*film*(1.-stone);film*=1.-.8*stone;
float rough=.94-.60*wet-.10*stone*(1.-wet);
// What a pixel cannot hold of its relief is roughness, not sparkle.
relief*=mix(1.,.22,smoothstep(.008,.05,max(px.x,px.y)));
vec3 A=dFdx(P),B=dFdy(P),U=cross(B,n),W=cross(n,A);float D=dot(A,U);
vec3 N=normalize(abs(D)*n-sign(D)*(dFdx(relief)*U+dFdy(relief)*W));
seaSun=seaShadow(P,n);
vec3 c=albedo*seaLight(N,babelFlash.x*(1.-b));
// The film on it lies smooth, on the sand's own slope: sky and the low sun shine along it.
float ne=max(dot(n,E),.03),F=.02+.98*pow(1.-ne,5.);vec3 R=reflect(V,normalize(mix(n,N,.30)));R.y=abs(R.y)+.02;
vec3 shine=seaEnv(normalize(R),.05+.25*(1.-film))*F*(1.+babelFlash.y*(1.-b));
vec3 glit=seaGGX(normalize(mix(N,n,film)),E,mix(rough*rough,.035,film),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=.9*(1.-exp(-gY/.9))/max(gY,1e-5);
glit*=mix(.35*wet,1.,film);c=c*(1.-F*film)+shine*film+glit;
// The froth a sheet leaves behind it as it slides back.
float foamed=0.,left=.58*now.y*(1.-smoothstep(-.01,.03,now.x))*smoothstep(-.42,-.06,now.x);left*=smoothstep(.10,.26,left);left=max(left,land.x*.9);
{vec2 dx=dFdx(vP),dy=dFdy(vP);vec4 f=whiteAt(vP,dx,dy,left,land.zw*3.*land.x,seaTime);foamed=f.x;
if(f.x>0.){float on=seaSun;seaSun=0.;vec3 sky=seaLight(n,babelFlash.x*(1.-b));seaSun=on;c=mix(c,frothLight(N,seaKey,seaKeyColor*on/SEA_PI,sky),f.x);}}
${finish.replace("seaSpray(P,vSeaY)", "seaSpray(P,vSeaY)*.35")}`;
};
