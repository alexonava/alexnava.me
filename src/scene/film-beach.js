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
  // Tiles whose relief is lit: kept with their slopes (times 2, about .5, from one texel to two on).
  sloped: Object.freeze(["beach-grain", "beach-grit"]),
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
float dryAt(vec2 q,float k){vec2 c=vec2(mod(k,${glsl(dx)}),floor(k/${glsl(dx)}));return texture(wDry,(c+clamp(q.yx,.5/96.,1.-.5/96.))/${vec([dx, dy])}).r;}
// (Read as smoothly as the water: half-foot cells would show as steps along the drying edge.)
float dry(vec2 at,float k){k=mod(k,${glsl(dx * dy)});vec2 q=at*96.-.5,i=floor(q),f=q-i,f2=f*f,f3=f2*f,w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3,u=(i-.5+w1/a)/96.,v=(i+1.5+w3/b)/96.;
return 24.*(a.y*(a.x*dryAt(u,k)+b.x*dryAt(vec2(v.x,u.y),k))+b.y*(a.x*dryAt(vec2(u.x,v.y),k)+b.x*dryAt(v,k)));}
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
float g=texture(wGround,(vUv.yx*(wSide-1.)+.5)/wSide).r,since=b<a-1.5?a+e:mix(a,b,e);
o=vec4(w,since,g);}`;
};
// Two grey planes, one above the other, become one map the card can tile and shrink.
export const PAIR = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=textureSize(wTile,0).y/2;o=vec4(texelFetch(wTile,p,0).r,texelFetch(wTile,p+ivec2(0,h),0).r,0.,1.);}`;
// The same with the first plane's slope beside them (one texel either way, smoothed across; the tile repeats).
export const PAIR_SLOPES = `precision highp float;precision highp sampler2D;in vec2 vUv;out vec4 o;uniform sampler2D wTile;
void main(){ivec2 p=ivec2(gl_FragCoord.xy),n=textureSize(wTile,0);n.y/=2;
#define H(x,y) texelFetch(wTile,(p+ivec2(x,y)+n)%n,0).r
vec2 g=vec2(H(1,-1)+2.*H(1,0)+H(1,1)-H(-1,-1)-2.*H(-1,0)-H(-1,1),H(-1,1)+2.*H(0,1)+H(1,1)-H(-1,-1)-2.*H(0,-1)-H(1,-1))*.25;
o=vec4(H(0,0),texelFetch(wTile,p+ivec2(0,n.y),0).r,clamp(g*2.+.5,0.,1.));}`;

export const beachVertex = ({
  level,
}) => `varying vec3 vSeaW,vN;varying vec4 vSlateClip;varying vec2 vP;varying float vSeaY;
void main(){vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vP=w.xz;vN=normal;vSeaY=modelMatrix[3].y+${glsl(level)};
gl_Position=projectionMatrix*viewMatrix*w;vSlateClip=gl_Position;}`;
const TURN = `// And a slope read there (u, v), turned back.
vec2 unturned(vec2 g,float a){float c=cos(a),s=sin(a);return g.x*vec2(s,c)+g.y*vec2(c,-s);}
vec2 turned(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(p.x*c-p.y*s,p.x*s+p.y*c);}`;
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
// white: the foam's own GLSL (film-froth.js laceGlsl, frothLitGlsl).
// landing: the falls' own mark on what they strike (film-falls.js landingGlsl).
export const beachFragment = ({ pars, finish }, white, landing) => {
  const [s, n, span] = BEACH.box;
  return `${pars}
uniform sampler2D wShore,wBayA,wBayC,bSand,bGround,bLay,bGrit,bGrain;varying vec3 vN;varying vec2 vP;
${TURN}
${white}
${landing}
void main(){
vec3 V=vSeaW-cameraPosition;float L=length(V);V/=max(L,1e-4);float t=L;vec3 P=vSeaW,E=-V,n=normalize(vN);
float b=slateBehindText(),d=seaCoast(P.xz),z=-d,h=P.y-vSeaY;
vec2 p=vec2(dot(vP,${vec([TX, TZ])}),dot(vP,${vec([0.5, -TX])})),q=(p-${vec([s, n])})/${glsl(span)};vec4 now=texture2D(wShore,q);float since=now.z;
// The ground: sand with its ripples, pebbles and shell grit in it where the waves leave them.
vec3 albedo=texture2D(bSand,q).rgb/${glsl(BEACH.gain)};float relief=${glsl(BEACH.relief[0])}+${glsl(BEACH.relief[1])}*texture2D(bGround,q).r,lay=texture2D(bLay,q).r,st=0.,num=0.;
// Every relief brings its own slope, read from the maps beside it: slopes taken between pixels stand in blocks of two by two.
vec2 e=vec2(1./float(textureSize(bGround,0).x),0.),slope=vec2(texture2D(bGround,q+e).r-texture2D(bGround,q-e).r,texture2D(bGround,q+e.yx).r-texture2D(bGround,q-e.yx).r)*${glsl(BEACH.relief[1])}/(2.*e.x*${glsl(span)}),rise=vec2(0.);
// The sand itself, one tile at three sizes: fine relief, speckle, broad mottling.
vec4 g1=texture2D(bGrain,turned(p,.3).yx/2.4)-.5,g2=texture2D(bGrain,turned(p,1.9).yx/.83)-.5,g0=texture2D(bGrain,turned(p,1.1).yx/8.7)-.5;float g3=g0.x,cells=float(textureSize(bGrain,0).x)*.25;
// How wet it is follows the waves' own film: dark where water lately lay, a mirror just after.
float wet=max(1.-smoothstep(.02,.34,h),exp(-max(since-1.5,0.)/7.)*(1.-smoothstep(20.,24.,since)));
float film=max(exp(-since/4.2)*(1.-smoothstep(19.,24.,since))*(1.-smoothstep(1.6,2.,h)),1.-smoothstep(-.02,.12,h));
wet=max(wet,.30*(1.-smoothstep(1.55,2.05,h+.5*g3)));
// Where the falls strike it, it is always soaked, and their spray darkens it well past that.
vec4 land=flowLanding(P.xz,seaTime);float struck=smoothstep(.02,.34,land.x+.10*g3);wet=max(wet,struck);film=max(film,smoothstep(.12,.5,land.x));
relief+=(.013*g1.x+.006*g2.x+.036*g3)*(1.-.55*wet);// (Where the wind has combed it into ripples, coarse grains would cut their crests into beads.)
float plain_=(1.-.55*wet)*.62*(1.-.85*smoothstep(.02,.12,length(slope)));
slope+=cells*plain_*(.008/2.4*unturned(g1.zw,.3)+.004/.83*unturned(g2.zw,1.9)+.036/8.7*unturned(g0.zw,1.1));lay=clamp(lay*(1.+1.2*g3),0.,1.)*1.12;
${[
  [4, 0.5, 1],
  [2.3, 2.2, 0.62],
]
  .map(
    ([size, turn, k]) =>
      `{vec2 u=turned(p,${glsl(turn)}).yx/${glsl(size)};vec4 m=texture2D(bGrit,u);float i=texture2D(bGrit,u,-1.).g,o=i>.77?(i-.77)*2.2:i*1.3,a=${glsl(BEACH.grit * k)}*m.r*m.r,on=smoothstep(o-.02,o+.06,lay)*step(.001,a);a*=on;if(a>st){st=a;num=i;rise=${glsl((BEACH.grit * k * 2) / size)}*m.r*on*float(textureSize(bGrit,0).x)*.25*unturned(m.zw-.5,${glsl(turn)});}}`,
  )
  .join("\n")}
float stone=smoothstep(.0015,.007,st);
vec3 tone=num>.77?vec3(.50,.45,.37):vec3(.185,.152,.120)+fract(num*7.3)*vec3(.155,.130,.100);
albedo=mix(albedo*(1.+(1.-.4*wet)*(.62*g1.y+.42*g2.y+.55*g3)),tone,stone);
// Stones a pixel cannot hold lie flat, so they never sparkle or turn to black specks.
vec2 px=fwidth(p);if(st>.003&&st*.62>relief*.5)slope=mix(slope*.5+rise*.62,slope,smoothstep(.015,.07,max(px.x,px.y)));
albedo*=(1.-wet*${vec(BEACH.soaked.map((v) => +(1 - v).toFixed(3)))})*(1.-${glsl(BEACH.film)}*film*(1.-stone));slope*=1.-.60*film*(1.-stone);film*=1.-.8*stone;
float rough=.94-.60*wet-.10*stone*(1.-wet);
// What a pixel cannot hold of its relief is roughness, not sparkle.
slope*=mix(1.,.7,smoothstep(.02,.12,max(px.x,px.y)));
vec3 N=normalize(n-vec3(slope.x*${glsl(TX)}+slope.y*.5,0.,slope.x*${glsl(TZ)}+slope.y*${glsl(-TX)}));
seaSun=seaShadow(P,n);
vec3 c=albedo*seaLight(N,babelFlash.x*(1.-b));
// The film on it lies smooth, on the sand's own slope: sky and the low sun shine along it.
float ne=max(dot(n,E),.03),F=.02+.98*pow(1.-ne,5.);vec3 R=reflect(V,normalize(mix(n,N,.30)));R.y=abs(R.y)+.02;
vec3 shine=seaEnv(normalize(R),.05+.25*(1.-film))*F*(1.+babelFlash.y*(1.-b));
vec3 glit=seaGGX(normalize(mix(N,n,film)),E,mix(rough*rough,.035,film),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=.9*(1.-exp(-gY/.9))/max(gY,1e-5);
// (It is thin and lies in patches: the sand's own rises stand through it.)
float sheen=film*smoothstep(.30,.75,.5+1.6*g3+.9*g1.x+.5*(film-.6));glit*=mix(.25*wet,.6,sheen);c=c*(1.-F*sheen)+shine*sheen*.7+glit;
// The froth a sheet leaves behind it as it slides back: the same lace, sunk onto the sand and breaking up.
float foamed=0.,left=.58*now.y*(1.-smoothstep(-.01,.03,now.x))*smoothstep(-.42,-.06,now.x);left=max(left,land.x*.9*smoothstep(.30,.62,land.x));
if(left>.04){vec2 dx=dFdx(vP),dy=dFdy(vP),da=vec2(dot(dx,${vec([TX, TZ])}),dot(dx,${vec([0.5, -TX])})),db=vec2(dot(dy,${vec([TX, TZ])}),dot(dy,${vec([0.5, -TX])}));
vec2 bumps;vec4 f=laceAt(p,da,db,left,bumps);foamed=f.x*.92;f.w=1.;vec2 m=slope*.4+bumps*.5;vec3 Nf=normalize(n-vec3(m.x*${glsl(TX)}+m.y*.5,0.,m.x*${glsl(TZ)}+m.y*${glsl(-TX)}));
float on=seaSun;seaSun=0.;vec3 sky=seaLight(n,babelFlash.x*(1.-b));seaSun=on;vec3 sun=seaKeyColor*on/SEA_PI;c=mix(c,frothText(frothLit(f,Nf,seaKey,sun,sky),frothLit(vec4(0.,.8,.05,1.),n,seaKey,sun,sky),1.),foamed);}
${finish.replace("seaSpray(P,vSeaY)", "seaSpray(P,vSeaY)*.35")}`;
};
