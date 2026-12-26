import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OneFactor,
  RGBAFormat,
  RepeatWrapping,
  ShaderMaterial,
  Color,
  SrcAlphaFactor,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";

import { faultGlsl, faultMain } from "./film-fault.js";
import { RIVER_RIPPLES, riverGlsl, riverMain, WIND_LAYER, WIND_MAP } from "./film-river.js";

// The film's river (part of ?film=water, built and landed by film-water.js): one skin laid over
// the page's own ground, on its own points, so it stands exactly where the ground does. Clear
// water over a bed of stones, darker with its depth, with the current's own ripples and lines of
// foam, between banks it keeps wet, down to the falls' brink. It is drawn in the coast's shots
// alone: about the tree the page's own wet plain (plain-ground.js) and its river stay.
export const FILM_PLAIN = Object.freeze({
  file: "plain",
  // How many feet each tile covers, and the feet of relief its lightest grey stands for.
  sand: Object.freeze([12, 0.1]),
  stone: Object.freeze([4, 0.16]),
  // How far from the river's middle its banks are drawn, in its own half widths.
  banks: 1.9,
  // The river's pace, feet a second, quiet and at the brink.
  pace: Object.freeze([1.7, 3.2]),
});

export const glsl = (value) =>
    Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6)),
  vec = (values) => `vec${values.length}(${values.map(glsl).join(",")})`;

// The skin's points: the ground's own by the river, each with what the water
// needs to know there. In steps short enough that no frame waits (film-water.js paced()).
export function* plainSteps(land, shape = FILM_PLAIN) {
  const { geometry, riverAt, water } = land,
    from = geometry.attributes,
    source = from.position.array,
    index = geometry.index.array,
    bed = geometry.userData.riverBedIndexCount ?? index.length,
    count = from.position.count,
    seen = new Int32Array(count).fill(-1),
    river = new Map(),
    kept = [],
    list = [],
    rims = new Map();
  const near = (v) => {
    if (river.has(v)) return river.get(v);
    const x = source[v * 3],
      z = -source[v * 3 + 1],
      at = riverAt(x, z),
      info = {
        at,
        rise: source[v * 3 + 2] - water(x, z),
        in: at.r < shape.banks,
      };
    river.set(v, info);
    return info;
  };
  for (let i = 0; i < index.length; i += 3) {
    if (i % 600 === 0) yield;
    const cap = i >= bed;
    if (!cap && ![0, 1, 2].some((k) => near(index[i + k]).in)) continue;
    for (let k = 0; k < 3; k++) {
      const v = index[i + k];
      if (seen[v] < 0) {
        seen[v] = list.length;
        list.push(v);
      }
      kept.push(seen[v]);
    }
    // The sides of the river's own surface: the edges only one of its triangles has.
    if (cap)
      for (let k = 0; k < 3; k++) {
        const [a, b] = [index[i + k], index[i + ((k + 1) % 3)]],
          key = Math.min(a, b) * count + Math.max(a, b);
        rims.set(key, !rims.has(key));
      }
  }
  // (Where it runs on over the lip, or in from upstream, its end is no side.)
  const sides = [];
  let looked = 0;
  for (const [key, open] of rims) {
    if (++looked % 2000 === 0) yield;
    if (!open) continue;
    const [a, b] = [Math.floor(key / count), key % count],
      { at } = near(a),
      x = source[b * 3] - source[a * 3],
      z = source[a * 3 + 1] - source[b * 3 + 1];
    if (Math.abs(x * at.dx + z * at.dz) > 0.8 * Math.hypot(x, z) * Math.hypot(at.dx, at.dz))
      sides.push([a, b]);
  }
  // How far a point lies from the nearest side, up to four feet.
  const inside = (x, z) => {
    let best = 16;
    for (const [a, b] of sides) {
      const ax = source[a * 3],
        az = -source[a * 3 + 1];
      if (Math.abs(ax - x) > 9 || Math.abs(az - z) > 9) continue;
      const ex = source[b * 3] - ax,
        ez = -source[b * 3 + 1] - az,
        at = Math.min(Math.max(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0), 1);
      best = Math.min(best, (ax + ex * at - x) ** 2 + (az + ez * at - z) ** 2);
    }
    return Math.sqrt(best);
  };
  yield;
  const made = {
    position: new Float32Array(list.length * 3),
    normal: new Float32Array(list.length * 3),
    // Along the river, across it, its half-width there, height over its water (on the river's own
    // surface: how far in from its side).
    aRiver: new Float32Array(list.length * 4),
    // The way it runs (x, z), its depth, and whether this point is its surface.
    aFlow: new Float32Array(list.length * 4),
    // How much of the sky, the sun and the lantern the roots keep off.
    aShade: new Float32Array(list.length * 3),
  };
  for (let i = 0; i < list.length; i++) {
    if (i % 100 === 0) yield;
    const v = list[i],
      { at, rise } = near(v),
      half = at.r > 1e-4 ? at.d / at.r : at.w;
    made.position.set(source.subarray(v * 3, v * 3 + 3), i * 3);
    made.normal.set(from.normal.array.subarray(v * 3, v * 3 + 3), i * 3);
    const surface = from.slateRiverSurface?.array[v * 2] > 0.5;
    made.aRiver.set(
      [at.s, at.d * at.side, half, surface ? inside(source[v * 3], -source[v * 3 + 1]) : rise],
      i * 4,
    );
    made.aFlow.set(
      [
        at.dx,
        at.dz,
        from.slateRiverSurface?.array[v * 2 + 1] ?? 0,
        from.slateRiverSurface?.array[v * 2] ?? 0,
      ],
      i * 4,
    );
    if (from.slateShade) made.aShade.set(from.slateShade.array.subarray(v * 3, v * 3 + 3), i * 3);
  }
  const out = new BufferGeometry();
  for (const [name, data] of Object.entries(made))
    out.setAttribute(name, new BufferAttribute(data, data.length / list.length));
  const Index = list.length > 65535 ? Uint32Array : Uint16Array;
  out.setIndex(new BufferAttribute(new Index(kept), 1));
  return out;
}

// The four grey tiles of the picture become two maps the card can filter: the sand (its slope,
// its height, where water lies first) and the stones (their slope, height, which stone).
const TILE = (first, size, relief, steep) => `precision highp float;precision highp sampler2D;
in vec2 vUv;out vec4 o;uniform sampler2D tPlain;
float at(ivec2 p,int k){return texelFetch(tPlain,ivec2(p.x&511,(p.y&511)+512*k),0).r;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);
vec2 g=vec2(at(p+ivec2(1,0),${first})-at(p-ivec2(1,0),${first}),at(p+ivec2(0,1),${first})-at(p-ivec2(0,1),${first}))*${glsl((relief * 256) / size)};
o=vec4(clamp(g/${glsl(steep)}*.5+.5,0.,1.),at(p,${first}),at(p,${first + 1}));}`;
const STEEP = [1.4, 5];
// draws: how the card makes them (film-bake.js createBake()).
export function plainTiles(picture) {
  const made = [
    [0, ...FILM_PLAIN.sand, STEEP[0]],
    [2, ...FILM_PLAIN.stone, STEEP[1]],
  ].map((tile) => {
    const into = new WebGLRenderTarget(512, 512, {
      type: UnsignedByteType,
      format: RGBAFormat,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      anisotropy: 8,
    });
    into.texture.colorSpace = NoColorSpace;
    into.texture.wrapS = into.texture.wrapT = RepeatWrapping;
    return { into, fragment: TILE(...tile), uniforms: { tPlain: { value: picture } } };
  });
  return {
    textures: made.map(({ into }) => into.texture),
    draws: made,
    dispose: () => made.forEach(({ into }) => into.dispose()),
  };
}

export const plainVertex = `attribute vec4 aRiver,aFlow;attribute vec3 aShade;
varying vec3 vSeaW,vN,vShade;varying vec4 vSlateClip,vRiver,vFlow;varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vN=mat3(modelMatrix)*normal;vRiver=aRiver;vFlow=aFlow;vShade=aShade;vSeaY=w.y;
gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.));vSlateClip=gl_Position;
}`;

// The near ripples of the coast's river: two of the wind's patches (film-water.js WIND), [patch, feet a tile
// (along, across), turn, strength]. turned: how each patch's slopes lie to its picture (film-river.js).
const CLOSE = [
  ["C", [5.4, 3.4], 0.4, 0.36],
  ["C", [2.9, 1.9], -0.45, 0.4],
  ["B", [19, 12], 1.2, 0.24],
];
const crossing = ([patch, tile, turn, strength], i) => {
  const mat = (a) =>
      vec([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a)]).replace("vec4", "mat2"),
    at = (c) =>
      `texture(wWind,vec3(${mat(turn)}*(${c}/${vec(tile)})+${glsl(0.37 * i)},${WIND_LAYER[`slope${patch}`]}.))`;
  return `{vec4 x=mix(${at("c0")},${at("c1")},wn);float k=kc*${glsl(strength)};vc+=max(x.z-dot(x.xy,x.xy),0.)*k*k;gc+=x.xy*${mat(turn + RIVER_RIPPLES.turned[patch])}*k*${vec(tile.map((feet) => Math.sqrt(tile[0] * tile[1]) / feet))};}`;
};

export const plainFragment = ({ pars, land = "" }, { foot }, shape = FILM_PLAIN) => {
  const turned = (a) => `mat2(${[Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a)].map(glsl)})`;
  return `${pars}
uniform sampler2D pSand,pStone;${WIND_MAP}
uniform vec4 pLamp,pLampColor,pLip;uniform vec3 pFogColor;uniform vec2 pFog;
varying vec3 vN,vShade;varying vec4 vRiver,vFlow;
const vec2 FOOT=${vec([foot.x, foot.z])};
${riverGlsl}${faultGlsl()}${land}
// Slopes come back in the ground's own x and z whatever way a tile is turned.
vec4 sandAt(vec2 p,mat2 m,float size){vec4 s=texture2D(pSand,m*p/size);s.xy=((s.xy-.5)*${glsl(2 * STEEP[0])})*m;return s;}
vec4 stoneAt(vec2 p,mat2 m,float size){vec4 s=texture2D(pStone,m*p/size);s.xy=((s.xy-.5)*${glsl(2 * STEEP[1])})*m;return s;}
// The ground's own light: the page's strengths, without the coast's division by pi.
vec3 landLight(vec3 n,vec3 P,float sky,float lamp){
vec3 c=seaKeyColor*max(dot(n,seaKey),0.)*seaSun*.36+(seaFillColor*max(dot(n,seaFill),0.)+seaAmbient+mix(seaHemiGround,seaHemiSky,.5*n.y+.5)+seaEnv(n,1.)*2.)*sky*1.95;
vec3 l=pLamp.xyz-P;float d=length(l);
return c+pLampColor.rgb*pow(clamp(1.-d/pLamp.w,0.,1.),pLampColor.w)*(.08+.92*max(dot(n,l/max(d,.01)),0.))*lamp*2.3;}
// What a ray leaving P along R meets: the sky.
vec3 mirrored(vec3 R,float rough){return seaEnv(normalize(R+vec3(0.,.012,0.)),clamp(rough,0.,1.))*(1.+babelFlash.y*(1.-slateBehindText()));}
void main(){
vec3 P=vSeaW,V=P-cameraPosition;float L=length(V);V/=max(L,1e-4);vec3 E=-V,n=normalize(vN);
vec2 p=P.xz;float b=slateBehindText(),fp=max(length(dFdx(p)),length(dFdy(p)));
float sky=1.-vShade.x,lampOn=1.-vShade.z,near=1.-smoothstep(.02,.12,fp);
// The lantern keeps the sky off the ground under its foot.
{vec2 q=abs(p-FOOT);float e=length(max(q-.3,0.));sky*=1.-.55*exp(-e*4.5);}
float lipOn=step(1.5,vFlow.w);
seaSun=seaShadow(vFlow.w>.5?P+vec3(0.,.9*pLip.w*(1.-smoothstep(2.,9.,length(p-pLip.xy))),0.):P,n);
float toLip=length(p-pLip.xy),rapid=pLip.w*(1.-smoothstep(3.,27.,toLip));
// How low the eye lies over it, in the coast's shots.
float low_=coastStudy*(1.-smoothstep(.2,.55,E.y)),day=smoothstep(.10,.22,seaKey.y),half_=max(vRiver.z,.5),r=abs(vRiver.y)/half_;
// (In the coast's shots the river's last run has its own picture, film-river.js: only beyond it is this
// one drawn, and where the eye is low. From there a river is dark, and shows the sky, not its bed.)
vec2 rp=riverPlace();float pic=riverHas(rp)*step(abs(vRiver.y),7.)*step(.5,coastStudy)*smoothstep(.36,.46,E.y);if(vFlow.w<.5&&pic>0.&&textureLod(rForm,riverUv(rp),3.).r*2.2-1.45>.66)pic=0.;
vec3 c=vec3(0.);float T=1.;
// (Over the fault looks down on it: there it has a bed of its own, film-fault.js.)
if(coastClouds>.5)${faultMain()}
else if(pic>=1.){}else if(vFlow.w>.5){
// The river. Its water runs toward the falls: along (dn), across (ac).
vec2 dn=-normalize(vFlow.xy+1e-6),ac=vec2(-dn.y,dn.x);float along=-vRiver.x,over_=vRiver.y;
// Its edge: a thin sheet that runs out over the sand in tongues, never the ground's own bumps.
float side_=r+.26*(seaNoise(p*.55+2.)-.5)+.17*(seaNoise(p*1.9)-.5)+.07*(seaNoise(p*6.1)-.5),inset=mix(vRiver.w+.9*(seaNoise(p*1.7+6.)-.5)*smoothstep(0.,.5,vRiver.w),4.,lipOn),rim=smoothstep(.10,mix(mix(1.9,1.1,coastStudy),.55,low_),inset),D=max(max(vFlow.z*rim,(1.-lipOn)*.40*smoothstep(1.10,.66,side_)*rim),.012);
float pace=${glsl(shape.pace[0])},beat=1.9,ph=seaTime/beat+1.9*seaNoise(p/15.+3.)+.5*seaNoise(p/5.1),p0=fract(ph),p1=fract(ph+.5),w0=abs(1.-2.*p0),go=mix(1.,${glsl(shape.pace[1] / shape.pace[0])},rapid);
// (Each place turns over in its own time, or the whole river would beat like one drum.)
vec2 a0=vec2(along-pace*go*beat*(p0-.5)+floor(ph)*3.7,over_),a1=vec2(along-pace*go*beat*(p1-.5)+floor(ph+.5)*3.7+1.9,over_);
// (Its ripples in the coast's shots lie by the way to the low sun, which the eye looks along: drawn out that way
// they keep their own shape from so low down, where round ones would close up into level lines.)
vec2 ex=dn,ey=ac,b0=a0,b1=a1;if(coastStudy>.5){ex=normalize(seaKey.xz+.55*vec2(-seaKey.z,seaKey.x)+1e-6);ey=vec2(-ex.y,ex.x);vec2 c0=p-dn*pace*go*beat*(p0-.5)+floor(ph)*vec2(3.7,1.3),c1=p-dn*pace*go*beat*(p1-.5)+floor(ph+.5)*vec2(3.7,1.3)+1.9;b0=vec2(dot(c0,ex),dot(c0,ey));b1=vec2(dot(c1,ex),dot(c1,ey));vec2 wv=vec2(seaNoise(p*.42+3.),seaNoise(p*.37+9.))-.5;b0+=wv*.7;b1+=wv*.7;}
// Its surface: broad heaves, the current's own ripples and a fine shiver, none of one size, each
// lying its own way; riffles stand where the bed lifts them, and between them it runs glassy.
float riffle=smoothstep(.34,.78,seaNoise(vec2(along*.13+2.,over_*.42))*.65+seaNoise(vec2(along*.37,over_*.9+5.))*.35);
mat2 m3=mat2(0.259,-0.966,0.966,0.259),m1=mat2(.92,.39,-.39,.92),m2=mat2(.85,-.53,.53,.85);vec2 st=mix(mix(vec2(.8,1.15),vec2(.45,1.3),rapid),mix(vec2(.55,1.35),vec2(.7,1.15),day),low_);
vec4 s0=texture(wWind,vec3(m1*(b0*st)/5.9,${WIND_LAYER.slopeC}.)),s1=texture(wWind,vec3(m1*(b1*st)/5.9,${WIND_LAYER.slopeC}.)),t0=texture(wWind,vec3(m2*(b0*st)/31.,${WIND_LAYER.slopeB}.)),t1=texture(wWind,vec3(m2*(b1*st)/31.,${WIND_LAYER.slopeB}.)),u0=coastStudy>.5?texture(wWind,vec3(m3*(b0*st)/3.3+.3,${WIND_LAYER.slopeC}.)):texture(wWind,vec3(m1*(b0*st)/8.3+.3,${WIND_LAYER.slopeB}.)),u1=coastStudy>.5?texture(wWind,vec3(m3*(b1*st)/3.3+.3,${WIND_LAYER.slopeC}.)):texture(wWind,vec3(m1*(b1*st)/8.3+.3,${WIND_LAYER.slopeB}.));
// Two copies half and half are flatter than one: their slopes are brought back to one copy's strength.
vec4 sf=mix(s0,s1,w0),sg=mix(t0,t1,w0),sh=mix(u0,u1,w0);{float k=1./sqrt(w0*w0+(1.-w0)*(1.-w0));sf*=vec4(k,k,1.,1.);sg*=vec4(k,k,1.,1.);sh*=vec4(k,k,1.,1.);}
float shallow=1.-smoothstep(.15,.9,D),boil=.5+.5*seaFlowD(vec2(along*.16-seaTime*.12,over_*.4),seaTime*.15).x;
float amp=mix(mix(.30,.62,low_),1.,riffle)*mix(.7,1.15,boil)*mix(1.,mix(.55,.95,low_),shallow)*mix(1.,1.3,rapid)*mix(1.,mix(.45,.9,low_),smoothstep(.8,1.1,r))*mix(1.,mix(4.4,2.6,day),low_),kf=.40*amp,kg=.42*amp*mix(.5,1.4,seaNoise(vec2(along*.21-seaTime*.2,over_*.6+9.)))*mix(1.,mix(.34,.55,day),low_),kh=.50*amp*mix(.4,mix(1.25,1.,day),max(riffle,low_));
vec2 g=(sf.xy*m1*kf+sg.xy*m2*kg+sh.xy*(coastStudy>.5?m3:m1)*kh)*st;
float v=max(sf.z-dot(sf.xy,sf.xy),0.)*kf*kf+max(sg.z-dot(sg.xy,sg.xy),0.)*kg*kg+max(sh.z-dot(sh.xy,sh.xy),0.)*kh*kh+.0004;
g=ex*g.x+ey*g.y;
// (Drawn out like that they would lie as long strokes towards the bank where the eye is close enough to look
// down on them: there the current's own small ripples stand, round and bent, three headings crossing.)
float close_=low_*(1.-day)*smoothstep(.245,.30,E.y);
if(close_>0.){vec2 sun_=normalize(seaKey.xz+1e-6),ax=normalize(.74*vec2(-sun_.y,sun_.x)-.67*sun_),ay=vec2(-ax.y,ax.x),wc=(vec2(seaNoise(p*.46+3.),seaNoise(p*.41+9.))-.5)*.8+(vec2(seaNoise(p*1.35+5.),seaNoise(p*1.2+8.))-.5)*.2,
gc=vec2(0.);
// (Their own turns change little from place to place: what turned over sooner beside what turned later would be combed into lines.)
float pn=seaTime/beat+1.1*seaNoise(p/19.+3.),h0=fract(pn),h1=fract(pn+.5),wn=abs(1.-2.*h0),vc=.0004,kc=amp/sqrt(wn*wn+(1.-wn)*(1.-wn));vec2 c0=p-dn*pace*go*beat*(h0-.5)+floor(pn)*vec2(3.7,1.3)+wc,c1=p-dn*pace*go*beat*(h1-.5)+floor(pn+.5)*vec2(3.7,1.3)+1.9+wc;
c0=vec2(dot(c0,ax),dot(c0,ay));c1=vec2(dot(c1,ax),dot(c1,ay));
${CLOSE.map(crossing).join("\n")}
float o=1.-close_,k=1./sqrt(close_*close_+o*o);g=(g*o+(ax*gc.x+ay*gc.y)*close_)*k;v=mix(v,vc,close_);}
// Facets that lean away are hidden behind the ones before them when the eye is low.
// (And over the lip, where the skin turns from a low eye, its ripples still show their near sides.)
vec3 N=normalize(normalize(n+E*max(E.y*1.1-dot(n,E),0.)*low_)+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=(.02+.98*pow(max(1.-ne,1e-4),5.*exp(-2.69*s))/(1.+22.7*v*s))*mix(mix(.25,.85,low_),1.,rim);
// The bed, bent through the surface: stones of three sizes in sand, lit through the water.
vec3 B=refract(V,normalize(mix(N,n,.75*low_)),.75);float run=min(length(B.xz)/max(-B.y,.2),1.3);// (Bent so far under a low eye, the bed of a steep bank would be drawn out into a fence.)
vec2 q=p+normalize(B.xz+1e-6)*run*D*mix(1.,.3,low_);
vec4 k0=stoneAt(q,${turned(0.4)},${glsl(shape.stone[0] * 3.1)}),k1=stoneAt(q,${turned(1.7)},${glsl(shape.stone[0])}),z0=sandAt(q,${turned(0.9)},${glsl(shape.sand[0] * 0.5)});
float big=smoothstep(.36,.44,k0.z)*smoothstep(.35,1.,D),mid=smoothstep(.10,.2,k1.z)*smoothstep(.12,.55,D);
float tone=mix(.5,k1.w,mid);tone=mix(tone,k0.w,big);
vec3 bed=mix(vec3(.165,.135,.10)*(.8+.5*z0.z),mix(vec3(.075,.068,.058),vec3(.25,.21,.158),tone),max(big,mid*.9));
bed=mix(mix(vec3(.108,.076,.058),vec3(.150,.122,.098),rim)*(.8+.4*z0.z)*mix(1.,mix(.5,.85,day),low_),bed,smoothstep(.04,.38,D));
// Moss and silt lie on some of the larger stones.
bed=mix(bed,vec3(.070,.072,.038),.5*big*smoothstep(.45,.7,seaNoise(q*.55+3.)));
vec2 bs=mix(mix(z0.xy*.6*(1.-smoothstep(.015,.08,fp)),k1.xy*.5,mid),k0.xy*.62,big);vec3 Nb=normalize(vec3(-bs.x,1.,-bs.y));
float hollow=mix(1.,mix(.45,1.,smoothstep(.0,.35,max(k0.z,k1.z*.8))),max(big,mid));
vec4 cz=texture(wWind,vec3((q+seaKey.xz*D*.6)/4.1+vec2(seaTime*.011,0.),${WIND_LAYER.slopeC}.));float net=mix(1.,.75+.45*pow(clamp(1.75-cz.w,0.,1.6),3.),smoothstep(.1,.5,D)*near);
vec3 absorb=exp(-(D+.05)*(1.+run*run*.6)*vec3(.46,.37,.66));
float sunOn=seaSun;vec3 down;{vec3 k=landLight(Nb,P,sky,lampOn);down=mix(k,vec3(dot(k,vec3(.2126,.7152,.0722)))*vec3(1.18,1.,.78),.75*coastStudy)*net;}
// (Under a low eye the bed is lost, and the sand at its edge is dark with water.)
vec3 body=bed*hollow*down*absorb*mix(.58,.74,smoothstep(.05,.6,D))*mix(1.,mix(.30,1.25,day),coastStudy*(1.-smoothstep(.2,.6,E.y)))+mix(vec3(.030,.035,.021),vec3(.019,.012,.019),low_)*landLight(vec3(0.,1.,0.),P,sky,0.)*(1.-absorb.g);
// (Beside the falls its bed is the brown of the rock it runs over.)
body*=mix(vec3(1.),vec3(1.26,.92,.88)*mix(1.,.55,smoothstep(.12,.8,D)),low_*day);
vec3 refl=mirrored(normalize(R),.10+1.1*s);
vec3 glit=seaGGX(N,E,sqrt(v+.0012),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=2.2*(1.-exp(-gY/2.2))/max(gY,1e-5);
// The flame on the ripples.
{vec3 l=pLamp.xyz-P;float d=length(l);l/=max(d,.01);float nh=max(dot(N,normalize(l+E)),0.),a2=v*2.+.0016;glit+=pLampColor.rgb*pow(clamp(1.-d/pLamp.w,0.,1.),pLampColor.w)*exp(-(1.-nh)*2./a2)*(.05+F)*.5*lampOn;}
// (From a low eye the page's sky is one red glow: there the river takes its brightness alone, brown gold on the
// crests that lean to it under the low sun, slate under the higher one, and near black behind them.)
vec3 seen=refl*F*mix(vec3(1.),mix(mix(vec3(1.25,1.02,.84),vec3(.24,.22,.25),smoothstep(.05,.27,R.y)),vec3(2.6),smoothstep(.25,.75,-V.y)),coastStudy);
if(low_>0.){float rY=dot(refl,vec3(.2126,.7152,.0722))*F,patch_=mix(.35,1.2,smoothstep(.28,.68,seaNoise(vec2(along*.35-seaTime*.6,over_*.9))));
vec3 crest=mix(vec3(1.66,.91,.62)*mix(2.8,2.5,close_),vec3(1.10,.99,.92)*1.5,day)*patch_,dim=mix(vec3(.135,.10,.135),vec3(.70,.62,.66),day);
vec3 q_=rY*mix(crest,dim,smoothstep(mix(mix(.10,.0,close_),-.02,day),mix(mix(.46,.42,close_),.40,day),R.y));float qY=dot(q_,vec3(.2126,.7152,.0722)),qk=mix(.15,.42,day);q_*=qk*(1.-exp(-qY/qk))/max(qY,1e-5);seen=mix(seen,q_,low_);
glit*=1.-low_;}
c=body*(1.-F)+(seen+glit)*(1.-.35*b);
// Foam: threads the current draws out, gathered in its slack lines, by the stones and in the rapid.
float line=seaFlowD(vec2(along*.05-seaTime*.03,over_*.75),seaTime*.05).x,lane=1.-smoothstep(.0,.20,abs(line));
float cover=max(.30*lane*smoothstep(.45,.75,boil),.14*smoothstep(.72,.97,r)*(1.-smoothstep(.97,1.08,r)));
cover=max(cover,rapid*(.05+.22*smoothstep(.45,.85,boil)+.20*lane))*smoothstep(.1,.8,rim);
vec2 fs=vec2(1.15,.62);vec2 f=mix(texture2D(rFoam,a0.yx*fs/7.).rg,texture2D(rFoam,a1.yx*fs/7.).rg,w0),f2=mix(texture2D(rFoam,a0*fs.yx/2.6).rg,texture2D(rFoam,a1*fs.yx/2.6).rg,w0);
float lace=clamp(.5+.75*mix(f.x,f2.x,.5),0.,1.),white=smoothstep(1.-cover-.26,1.-cover+.42,lace)*smoothstep(.01,.1,cover);
white=mix(white,cover*.55,smoothstep(.05,.3,fp));
// From a low eye that lace is finer than a pixel, so the white there is torn flecks and streaks the
// current carries, broad to fine, thickest where they gather and by the banks.
if(low_>0.){vec2 wq=vec2(along-seaTime*2.2,over_);wq.y+=.55*(seaNoise(wq*vec2(.33,.5)+4.)-.5)+.22*(seaNoise(wq*vec2(1.1,1.6))-.5);float a_=seaNoise(wq*vec2(.23,1.05)+7.),b_=seaNoise(wq*vec2(.55,2.6)+2.),c_=seaNoise(wq*vec2(1.5,5.6)+5.),d_=seaNoise(wq*vec2(4.7,13.));float e_=.27*a_+.34*b_+.23*c_+.16*d_+.06*smoothstep(1.2,.2,inset);white=mix(white,smoothstep(.685,0.775,e_)*smoothstep(.05,.45,rim)*(.45+.95*d_*(.5+c_)),low_);}
vec3 Nf=n;
c=mix(c,mix(landLight(Nf,P,sky,lampOn),vec3(dot(landLight(Nf,P,sky,lampOn),vec3(.2126,.7152,.0722)))*vec3(1.14,1.02,.90),.7)*.2*(.50+.75*mix(f.y,f2.y,.5))*(1.-.5*b),white*.82);
// It thins out over its banks to a bare shine on the damp sand (the page's own river lies under it,
// so it never lets the ground through).
T=mix(0.,max(1.-smoothstep(.0,.30,vFlow.z),smoothstep(.35,1.,vRiver.w)),lipOn);c*=1.-T;
}else{
// The ground beside it: sand and pebbles the current keeps wet, dark and shining at the water's
// edge, drying as the bank climbs, along no even line.
vec4 s1=sandAt(p,${turned(0.35)},${glsl(shape.sand[0] * 0.5)}),k1=stoneAt(p,${turned(0.7)},${glsl(shape.stone[0])});
float lie=vRiver.w+.55*(seaNoise(p*.9+4.)-.5)+.30*(seaNoise(p*3.1)-.5)+.12*(s1.z-.5),beside=1.-smoothstep(1.05,${glsl(shape.banks - 0.05)},r+.3*(seaNoise(p*.6)-.5));
float damp=beside*(1.-smoothstep(.05,1.15,lie)),film=beside*(1.-smoothstep(-.05,.22,lie)),pebble=smoothstep(.12,.24,k1.z)*film;
vec3 Ns=normalize(n+vec3(-1.,0.,-1.)*mix(vec3(s1.x,0.,s1.y)*.5,vec3(k1.x,0.,k1.y)*.45,pebble)*near);
float neS=max(dot(Ns,E),.05),Fs=(.03+.85*pow(1.-neS,5.))*(film+.25*damp);
vec3 Rs=reflect(V,Ns);Rs.y=abs(Rs.y)+.02;
c=mirrored(Rs,mix(.45,.16,film));if(coastStudy>.5){float m=dot(c,vec3(.2126,.7152,.0722));c=vec3(.60,.50,.41)*.35*(1.-exp(-m/.35));}c*=Fs*sky*(1.-.35*b);
{vec3 g=seaGGX(Ns,E,mix(.34,.17,film),.03)*(film+.2*damp);float gY=dot(g,vec3(.2126,.7152,.0722));c+=mix(g*.22*log(1.+gY/.5)/max(gY,1e-5),vec3(1.2,.98,.76)*.04*(1.-exp(-gY)),coastStudy)*(1.-.35*b);}
T=1.-.62*damp-.12*film+.10*pebble*k1.w;
}
if(pic>0.&&coastClouds<=.5)${riverMain}
// (The lip's right end lies in the falls' own spray: what shows past the water there is wet stone.)
if(vFlow.w>1.5){float high_=smoothstep(.15,.2,seaKey.y)*(1.-coastClouds);T*=1.-.58*high_*smoothstep(.02,.12,vFlow.z+.08*(1.-vRiver.w))*(.75+.5*seaNoise(p*3.));}
if(T>.996)discard;
float keep=1.-T;
{float f=smoothstep(pFog.x,pFog.y,L);c=mix(c,pFogColor*keep,f);}
if(uMist.w>0.)c=mix(c,uMist.rgb*keep,uMist.w*.3*smoothstep(55.,190.,L));
${pars.includes("vec3 mistOver(") ? "c=mix(mistOver(c,P),mistOver(c,P)*keep,step(.004,T));" : ""}
float cY=dot(c,vec3(.2126,.7152,.0722));c*=(cY<1.5?cY:1.5+(1.-exp(-(cY-1.5)/1.5))*1.5)/max(cY,1e-5);
gl_FragColor=vec4(c,T);
}`;
};

// The skin itself. geometry: plainSteps(); own: the film water's uniforms (its clock, light and
// passes).
export function createPlain({ name, geometry, own, glsl: lent, land, tiles, light, lip }) {
  const material = new ShaderMaterial({
      name,
      uniforms: {
        ...own,
        pSand: { value: tiles[0] },
        pStone: { value: tiles[1] },
        pLamp: { value: new Vector4(0, 0, 0, 1) },
        pLampColor: { value: new Vector4(0, 0, 0, 1) },
        pLip: { value: new Vector4(lip?.[0] ?? 0, lip?.[1] ?? 0, 0, lip ? 1 : 0) },
        pFogColor: { value: new Color(0, 0, 0) },
        pFog: { value: { x: 1e5, y: 2e5 } },
      },
      vertexShader: plainVertex,
      fragmentShader: plainFragment(lent, land),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      // Colour laid over what is there, by its own share; the picture keeps its depth layer.
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: SrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      extensions: { derivatives: true },
    }),
    mesh = new Mesh(geometry, material),
    relight = light(material, material.uniforms),
    at = new Vector3();
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.onBeforeRender = (renderer, scene) => {
    relight();
    const { pLamp, pLampColor, pFogColor, pFog } = material.uniforms,
      lamp = land.lantern?.();
    if (lamp) {
      lamp.getWorldPosition(at);
      pLamp.value.set(at.x, at.y, at.z, lamp.distance || 100);
      const { r, g, b } = lamp.color,
        k = lamp.visible ? lamp.intensity : 0;
      pLampColor.value.set(r * k, g * k, b * k, lamp.decay);
    }
    if (scene.fog) {
      pFogColor.value.copy(scene.fog.color);
      pFog.value.x = scene.fog.near;
      pFog.value.y = scene.fog.far;
    }
  };
  return mesh;
}
