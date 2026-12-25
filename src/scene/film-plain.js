import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NoColorSpace,
  OneFactor,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  RGBAFormat,
  RawShaderMaterial,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Color,
  SrcAlphaFactor,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";

import { riverGlsl, riverMain } from "./film-river.js";

// The film's fresh water and wet shore (part of ?film=water, built and landed by film-water.js):
// one skin laid over the page's own ground, on its own points, so it stands exactly where the
// ground does. It carries
// - the wet plain about the tree: damp sand, pebbles, and shallow pools that mirror the sky,
//   the tree and the lantern;
// - the river: clear water over a bed of stones, darker and greener with its depth, with the
//   current's own ripples and lines of foam, between wet banks, down to the falls' brink.
export const FILM_PLAIN = Object.freeze({
  file: "plain",
  // How many feet each tile covers, and the feet of relief its lightest grey stands for.
  sand: Object.freeze([12, 0.1]),
  stone: Object.freeze([4, 0.16]),
  // The wet shore: whole within the first distance of the tree, gone by the second; and how
  // near the fault it ends.
  reach: Object.freeze([74, 104]),
  shore: Object.freeze([6, 12]),
  // The share of level ground that lies under water, and how much the ground's own fall and
  // the pools' map each decide it.
  pools: Object.freeze([0.5, 0.5, 0.2]),
  // The river's pace, feet a second, quiet and at the brink.
  pace: Object.freeze([1.7, 3.2]),
  // The mirror: its share of the picture's size, how far off it is still drawn.
  mirror: Object.freeze({ size: 0.5, far: 190, layer: 3 }),
});

export const glsl = (value) =>
    Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(6)),
  vec = (values) => `vec${values.length}(${values.map(glsl).join(",")})`;

// The skin's points: the ground's own, near the tree or by the river, each with what the water
// needs to know there. Yields now and then, so it never holds a frame.
export function* plainSteps(land, shape = FILM_PLAIN) {
  const { geometry, riverAt, tree, water } = land,
    from = geometry.attributes,
    source = from.position.array,
    index = geometry.index.array,
    bed = geometry.userData.riverBedIndexCount ?? index.length,
    count = from.position.count,
    seen = new Int32Array(count).fill(-1),
    river = new Map(),
    far = shape.reach[1] + 4,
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
        in: at.r < 1.9 || Math.hypot(x - tree.x, z - tree.z) < far,
      };
    river.set(v, info);
    return info;
  };
  for (let i = 0; i < index.length; i += 3) {
    if (i % 6000 === 0) yield;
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
  const sides = [...rims]
    .filter(([, open]) => open)
    .map(([key]) => [Math.floor(key / count), key % count])
    .filter(([a, b]) => {
      const { at } = near(a),
        x = source[b * 3] - source[a * 3],
        z = source[a * 3 + 1] - source[b * 3 + 1];
      return Math.abs(x * at.dx + z * at.dz) > 0.8 * Math.hypot(x, z) * Math.hypot(at.dx, at.dz);
    });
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
    if (i % 4000 === 0) yield;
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
export function plainTiles(renderer, picture) {
  const scene = new Scene(),
    lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    triangle = new BufferGeometry(),
    before = renderer.getRenderTarget(),
    { autoClear } = renderer;
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const sheet = new Mesh(triangle);
  sheet.frustumCulled = false;
  scene.add(sheet);
  renderer.autoClear = false;
  const made = [
    [0, ...FILM_PLAIN.sand, STEEP[0]],
    [2, ...FILM_PLAIN.stone, STEEP[1]],
  ].map((tile) => {
    const target = new WebGLRenderTarget(512, 512, {
      type: UnsignedByteType,
      format: RGBAFormat,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      anisotropy: 8,
    });
    target.texture.colorSpace = NoColorSpace;
    target.texture.wrapS = target.texture.wrapT = RepeatWrapping;
    sheet.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader:
        "in vec3 position;out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader: TILE(...tile),
      uniforms: { tPlain: { value: picture } },
      depthTest: false,
      depthWrite: false,
    });
    renderer.setRenderTarget(target);
    renderer.render(scene, lens);
    sheet.material.dispose();
    return target;
  });
  renderer.setRenderTarget(before);
  renderer.autoClear = autoClear;
  triangle.dispose();
  return made;
}

// The one true mirror a shot may draw (docs/STYLE.md): the tree and the lantern, seen from
// under the water's level at half the picture's size. Its alpha is where they stand.
export function createMirror({ renderer, shape = FILM_PLAIN.mirror }) {
  const target = new WebGLRenderTarget(2, 2, {
      type: HalfFloatType,
      format: RGBAFormat,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
    }),
    eye = new PerspectiveCamera(),
    flip = new Matrix4(),
    turn = new Matrix4().makeScale(-1, 1, 1),
    size = new Vector4(),
    place = new Vector3(),
    plane = new Plane(),
    clip = new Vector4(),
    q = new Vector4(),
    clear = new Color(),
    matrix = new Matrix4();
  target.texture.colorSpace = NoColorSpace;
  eye.matrixAutoUpdate = false;
  eye.matrixWorldAutoUpdate = false;
  eye.layers.set(shape.layer);
  let marked = null,
    count = 0;
  const mark = (scene) =>
    scene.traverse((object) => {
      if (object.isLight) object.layers.enable(shape.layer);
      else if (object.name === "supplied-meshy-tree" || object.name === "supplied-meshy-lantern")
        object.traverse((part) => part.layers.enable(shape.layer));
    });
  return {
    texture: target.texture,
    matrix,
    // Draws the shot's mirror for a lens over the level; false where none is to be seen.
    update(scene, camera, level, tree) {
      place.setFromMatrixPosition(camera.matrixWorld);
      if (
        place.y < level + 0.2 ||
        Math.hypot(place.x - tree.x, place.z - tree.z) > shape.far ||
        !camera.isPerspectiveCamera
      )
        return false;
      if (marked !== scene || count++ % 45 === 0) mark((marked = scene));
      renderer.getCurrentViewport(size);
      const width = Math.max(2, Math.round(size.z * shape.size)),
        height = Math.max(2, Math.round(size.w * shape.size));
      if (target.width !== width || target.height !== height) target.setSize(width, height);
      // The lens under the level, turned in its own x so faces keep their winding.
      flip.set(1, 0, 0, 0, 0, -1, 0, 2 * level, 0, 0, 1, 0, 0, 0, 0, 1);
      eye.matrixWorld.multiplyMatrices(flip, camera.matrixWorld).multiply(turn);
      eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
      eye.projectionMatrix.copy(camera.projectionMatrix);
      eye.projectionMatrix.elements[8] *= -1;
      eye.near = camera.near;
      eye.far = camera.far;
      // Its near plane lies on the water, so nothing under it is drawn (Lengyel's).
      plane.set(place.set(0, 1, 0), -(level - 0.03)).applyMatrix4(eye.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const p = eye.projectionMatrix.elements;
      q.set(
        (Math.sign(clip.x) + p[8]) / p[0],
        (Math.sign(clip.y) + p[9]) / p[5],
        -1,
        (1 + p[10]) / p[14],
      );
      clip.multiplyScalar(2 / clip.dot(q));
      p[2] = clip.x;
      p[6] = clip.y;
      p[10] = clip.z + 1;
      p[14] = clip.w;
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      matrix.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
      const into = renderer.getRenderTarget(),
        face = renderer.getActiveCubeFace(),
        mip = renderer.getActiveMipmapLevel(),
        { autoClear } = renderer,
        { autoUpdate } = renderer.shadowMap,
        reset = renderer.info.autoReset,
        { background, matrixWorldAutoUpdate } = scene,
        alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = false;
      renderer.info.autoReset = false;
      scene.background = null;
      scene.matrixWorldAutoUpdate = false;
      try {
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(target);
        renderer.render(scene, eye);
      } finally {
        renderer.setClearColor(clear, alpha);
        renderer.setRenderTarget(into, face, mip);
        renderer.autoClear = autoClear;
        renderer.shadowMap.autoUpdate = autoUpdate;
        renderer.info.autoReset = reset;
        scene.background = background;
        scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
      }
      return true;
    },
    dispose() {
      target.dispose();
    },
  };
}

export const plainVertex = `attribute vec4 aRiver,aFlow;attribute vec3 aShade;
varying vec3 vSeaW,vN,vShade;varying vec4 vSlateClip,vRiver,vFlow;varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);vSeaW=w.xyz;vN=mat3(modelMatrix)*normal;vRiver=aRiver;vFlow=aFlow;vShade=aShade;vSeaY=w.y;
gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.));vSlateClip=gl_Position;
}`;

export const plainFragment = ({ pars }, { tree, foot }, shape = FILM_PLAIN) => {
  const [share, fall, rank] = shape.pools,
    turned = (a) => `mat2(${[Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a)].map(glsl)})`;
  return `${pars}
uniform sampler2D pSand,pStone,pMirror,wSlopeB,wSlopeC;
uniform mat4 pMirrorAt;uniform vec4 pLevel,pLamp,pLampColor,pLip;uniform vec3 pFogColor;uniform vec2 pFog;
varying vec3 vN,vShade;varying vec4 vRiver,vFlow;
const vec2 TREE=${vec([tree.x, tree.z])},FOOT=${vec([foot.x, foot.z])};
${riverGlsl}// Slopes come back in the ground's own x and z whatever way a tile is turned.
vec4 sandAt(vec2 p,mat2 m,float size){vec4 s=texture2D(pSand,m*p/size);s.xy=((s.xy-.5)*${glsl(2 * STEEP[0])})*m;return s;}
vec4 stoneAt(vec2 p,mat2 m,float size){vec4 s=texture2D(pStone,m*p/size);s.xy=((s.xy-.5)*${glsl(2 * STEEP[1])})*m;return s;}
// The ground's own light: the page's strengths, without the coast's division by pi.
vec3 landLight(vec3 n,vec3 P,float sky,float lamp){
vec3 c=seaKeyColor*max(dot(n,seaKey),0.)*seaSun*.36+(seaFillColor*max(dot(n,seaFill),0.)+seaAmbient+mix(seaHemiGround,seaHemiSky,.5*n.y+.5)+seaEnv(n,1.)*2.)*sky*1.95;
vec3 l=pLamp.xyz-P;float d=length(l);
return c+pLampColor.rgb*pow(clamp(1.-d/pLamp.w,0.,1.),pLampColor.w)*(.08+.92*max(dot(n,l/max(d,.01)),0.))*lamp*2.3;}
// What a ray leaving P along R meets: the sky, or the tree and the lantern in the shot's mirror.
vec3 mirrored(vec3 P,vec3 R,float rough){
vec3 sky=seaEnv(normalize(R+vec3(0.,.012,0.)),clamp(rough,0.,1.))*(1.+babelFlash.y*(1.-slateBehindText()));
if(pLevel.y<.5)return sky;
vec2 r=normalize(R.xz+1e-6),a=TREE-P.xz,b=FOOT-P.xz;float side=abs(b.x*r.y-b.y*r.x),ahead=dot(b,r);
// (It passes from one to the other softly, or the picture tears in two at the lantern's sides.)
float d=mix(length(a),max(ahead,.5),(1.-smoothstep(.7,2.4,side))*smoothstep(0.,2.,ahead));
vec4 q=pMirrorAt*vec4(P+R*(d/max(length(R.xz),.05)),1.);vec2 uv=q.xy/q.w*.5+.5;
if(q.w<=0.)return sky;
float lod=log2(1.+rough*64.),edge=smoothstep(0.,.02,min(uv.x,1.-uv.x))*smoothstep(0.,.02,min(uv.y,1.-uv.y));
vec4 m=textureLod(pMirror,uv,lod);
if(rough>.03){float k=rough*.16;m=m*.4+.3*textureLod(pMirror,uv+vec2(0.,k),lod)+.3*textureLod(pMirror,uv-vec2(0.,k),lod);}
return mix(sky,m.rgb+sky*(1.-clamp(m.a,0.,1.)),edge);}
float landSmith(float c){return .02+.98*pow(1.-clamp(c,0.,1.),5.);}
void main(){
vec3 P=vSeaW,V=P-cameraPosition;float L=length(V);V/=max(L,1e-4);vec3 E=-V,n=normalize(vN);
vec2 p=P.xz;float b=slateBehindText(),fp=max(length(dFdx(p)),length(dFdy(p)));
float sky=1.-vShade.x,lampOn=1.-vShade.z,near=1.-smoothstep(.02,.12,fp);
// The lantern keeps the sky off the ground under its foot.
{vec2 q=abs(p-FOOT);float e=length(max(q-.3,0.));sky*=1.-.55*exp(-e*4.5);}
float lipOn=step(1.5,vFlow.w);
seaSun=seaShadow(vFlow.w>.5?P+vec3(0.,.9*pLip.w*(1.-smoothstep(2.,9.,length(p-pLip.xy))),0.):P,n);
float toLip=length(p-pLip.xy),rapid=pLip.w*(1.-smoothstep(3.,27.,toLip)),toTree=length(p-TREE);
// How low the eye lies over it, in the coast's shots.
float low_=coastStudy*(1.-smoothstep(.2,.55,E.y)),half_=max(vRiver.z,.5),r=abs(vRiver.y)/half_;
// (In the coast's shots the river's last run has its own picture, film-river.js: only beyond it is this
// one drawn, and where the eye is low. From there a river is dark, and shows the sky, not its bed.)
vec2 rp=riverPlace();float pic=riverHas(rp)*step(abs(vRiver.y),7.)*step(.5,coastStudy)*smoothstep(.36,.46,E.y);if(vFlow.w<.5&&pic>0.&&textureLod(rForm,riverUv(rp),3.).r*2.2-1.45>.66)pic=0.;
vec3 c=vec3(0.);float T=1.;
if(pic>=1.){}else if(vFlow.w>.5){
// The river. Its water runs toward the falls: along (dn), across (ac).
vec2 dn=-normalize(vFlow.xy+1e-6),ac=vec2(-dn.y,dn.x);float along=-vRiver.x,over_=vRiver.y;
// Its edge: a thin sheet that runs out over the sand in tongues, never the ground's own bumps.
float side_=r+.26*(seaNoise(p*.55+2.)-.5)+.17*(seaNoise(p*1.9)-.5)+.07*(seaNoise(p*6.1)-.5),inset=mix(vRiver.w+.9*(seaNoise(p*1.7+6.)-.5)*smoothstep(0.,.5,vRiver.w),4.,lipOn),rim=smoothstep(.15,mix(1.9,1.1,coastStudy),inset),D=max(max(vFlow.z*rim,(1.-lipOn)*.40*smoothstep(1.10,.66,side_)*rim),.012);
float pace=${glsl(shape.pace[0])},beat=1.4,ph=seaTime/beat,p0=fract(ph),p1=fract(ph+.5),w0=abs(1.-2.*p0),go=mix(1.,${glsl(shape.pace[1] / shape.pace[0])},rapid);
vec2 a0=vec2(along-pace*go*beat*(p0-.5)+floor(ph)*3.7,over_),a1=vec2(along-pace*go*beat*(p1-.5)+floor(ph+.5)*3.7+1.9,over_);
// Its surface: broad heaves, the current's own ripples and a fine shiver, none of one size, each
// lying its own way; riffles stand where the bed lifts them, and between them it runs glassy.
float riffle=smoothstep(.34,.78,seaNoise(vec2(along*.13+2.,over_*.42))*.65+seaNoise(vec2(along*.37,over_*.9+5.))*.35);
mat2 m1=mat2(.92,.39,-.39,.92),m2=mat2(.85,-.53,.53,.85);vec2 st=mix(mix(vec2(.8,1.15),vec2(.45,1.3),rapid),vec2(1.35,2.3),low_);
vec4 s0=texture2D(wSlopeC,m1*(a0*st)/5.9),s1=texture2D(wSlopeC,m1*(a1*st)/5.9),t0=texture2D(wSlopeB,m2*(a0*st)/31.),t1=texture2D(wSlopeB,m2*(a1*st)/31.),u0=texture2D(wSlopeB,m1*(a0*st)/8.3+.3),u1=texture2D(wSlopeB,m1*(a1*st)/8.3+.3);
vec4 sf=mix(s0,s1,w0),sg=mix(t0,t1,w0),sh=mix(u0,u1,w0);
float shallow=1.-smoothstep(.15,.9,D),boil=.5+.5*seaFlowD(vec2(along*.16-seaTime*.12,over_*.4),seaTime*.15).x;
float amp=mix(mix(.30,.62,low_),1.,riffle)*mix(.7,1.15,boil)*mix(1.,mix(.55,.95,low_),shallow)*mix(1.,1.3,rapid)*mix(1.,mix(.45,.9,low_),smoothstep(.8,1.1,r))*mix(1.,2.5,low_),kf=.40*amp,kg=.42*amp*mix(.5,1.4,seaNoise(vec2(along*.21-seaTime*.2,over_*.6+9.))),kh=.50*amp*mix(.4,1.,riffle);
vec2 g=(sf.xy*m1*kf+sg.xy*m2*kg+sh.xy*m1*kh)*st;
float v=max(sf.z-dot(sf.xy,sf.xy),0.)*kf*kf+max(sg.z-dot(sg.xy,sg.xy),0.)*kg*kg+max(sh.z-dot(sh.xy,sh.xy),0.)*kh*kh+.0004;
g=dn*g.x+ac*g.y;
// Facets that lean away are hidden behind the ones before them when the eye is low.
// (And over the lip, where the skin turns from a low eye, its ripples still show their near sides.)
vec3 N=normalize(normalize(n+E*max(E.y*1.1-dot(n,E),0.)*low_)+vec3(-g.x,0.,-g.y)+vec3(E.x,0.,E.z)*.7*sqrt(v)*(1.-smoothstep(.1,.6,E.y)));
float ne=dot(N,E);if(ne<.03){N=normalize(N+E*(.03-ne));ne=.03;}
vec3 R=reflect(V,N);R.y=abs(R.y)+.01;float s=sqrt(v),F=(.02+.98*pow(1.-ne,5.*exp(-2.69*s))/(1.+22.7*v*s))*mix(mix(.25,.85,low_),1.,rim);
// The bed, bent through the surface: stones of three sizes in sand, lit through the water.
vec3 B=refract(V,N,.75);float run=min(length(B.xz)/max(-B.y,.2),1.3);vec2 q=p+normalize(B.xz+1e-6)*run*D;
vec4 k0=stoneAt(q,${turned(0.4)},${glsl(shape.stone[0] * 3.1)}),k1=stoneAt(q,${turned(1.7)},${glsl(shape.stone[0])}),z0=sandAt(q,${turned(0.9)},${glsl(shape.sand[0] * 0.5)});
float big=smoothstep(.36,.44,k0.z)*smoothstep(.35,1.,D),mid=smoothstep(.10,.2,k1.z)*smoothstep(.12,.55,D);
float tone=mix(.5,k1.w,mid);tone=mix(tone,k0.w,big);
vec3 bed=mix(vec3(.165,.135,.10)*(.8+.5*z0.z),mix(vec3(.075,.068,.058),vec3(.25,.21,.158),tone),max(big,mid*.9));
bed=mix(mix(vec3(.108,.076,.058),vec3(.150,.122,.098),rim)*(.8+.4*z0.z),bed,smoothstep(.04,.38,D));
// Moss and silt lie on some of the larger stones.
bed=mix(bed,vec3(.070,.072,.038),.5*big*smoothstep(.45,.7,seaNoise(q*.55+3.)));
vec2 bs=mix(mix(z0.xy*.6*(1.-smoothstep(.015,.08,fp)),k1.xy*.5,mid),k0.xy*.62,big);vec3 Nb=normalize(vec3(-bs.x,1.,-bs.y));
float hollow=mix(1.,mix(.45,1.,smoothstep(.0,.35,max(k0.z,k1.z*.8))),max(big,mid));
vec4 cz=texture2D(wSlopeC,(q+seaKey.xz*D*.6)/4.1+vec2(seaTime*.011,0.));float net=mix(1.,.75+.45*pow(clamp(1.75-cz.w,0.,1.6),3.),smoothstep(.1,.5,D)*near);
vec3 absorb=exp(-(D+.05)*(1.+run*run*.6)*vec3(.46,.37,.66));
float sunOn=seaSun;vec3 down;{vec3 k=landLight(Nb,P,sky,lampOn);down=mix(k,vec3(dot(k,vec3(.2126,.7152,.0722)))*vec3(1.18,1.,.78),.75*coastStudy)*net;}
// (Under a low eye the bed is lost, and the sand at its edge is dark with water.)
vec3 body=bed*hollow*down*absorb*mix(.58,.74,smoothstep(.05,.6,D))*mix(1.,.30,coastStudy*(1.-smoothstep(.2,.6,E.y)))+mix(vec3(.030,.035,.021),vec3(.018,.014,.018),low_)*landLight(vec3(0.,1.,0.),P,sky,0.)*(1.-absorb.g);
vec3 refl=mirrored(P,normalize(R),.10+1.1*s);
vec3 glit=seaGGX(N,E,sqrt(v+.0012),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=2.2*(1.-exp(-gY/2.2))/max(gY,1e-5)*mix(1.,.10,low_);
// The flame on the ripples.
{vec3 l=pLamp.xyz-P;float d=length(l);l/=max(d,.01);float nh=max(dot(N,normalize(l+E)),0.),a2=v*2.+.0016;glit+=pLampColor.rgb*pow(clamp(1.-d/pLamp.w,0.,1.),pLampColor.w)*exp(-(1.-nh)*2./a2)*(.05+F)*.5*lampOn;}
c=body*(1.-F)+(refl*F*mix(vec3(1.),mix(mix(mix(vec3(1.25,1.02,.84),vec3(.60,.45,.32)*mix(.45,1.35,smoothstep(.25,.75,seaNoise(vec2(along*.5-seaTime*.6,over_*1.3)))),low_),mix(vec3(.24,.22,.25),vec3(.135,.10,.135),low_),smoothstep(mix(.05,-.02,low_),mix(.27,.38,low_),R.y)),vec3(2.6),smoothstep(.25,.75,-V.y)),coastStudy)*mix(1.,1.8,(1.-coastStudy)*smoothstep(40.,70.,toTree))+glit)*(1.-.35*b);
// Foam: threads the current draws out, gathered in its slack lines, by the stones and in the rapid.
float line=seaFlowD(vec2(along*.05-seaTime*.03,over_*.75),seaTime*.05).x,lane=1.-smoothstep(.0,.20,abs(line));
float cover=max(.30*lane*smoothstep(.45,.75,boil),.14*smoothstep(.72,.97,r)*(1.-smoothstep(.97,1.08,r)));
cover=max(cover,rapid*(.05+.22*smoothstep(.45,.85,boil)+.20*lane))*smoothstep(.1,.8,rim);
vec2 fs=vec2(1.15,.62);vec2 f=mix(texture2D(rFoam,a0.yx*fs/7.).rg,texture2D(rFoam,a1.yx*fs/7.).rg,w0),f2=mix(texture2D(rFoam,a0*fs.yx/2.6).rg,texture2D(rFoam,a1*fs.yx/2.6).rg,w0);
float lace=clamp(.5+.75*mix(f.x,f2.x,.5),0.,1.),white=smoothstep(1.-cover-.26,1.-cover+.42,lace)*smoothstep(.01,.1,cover);
white=mix(white,cover*.55,smoothstep(.05,.3,fp));
// From a low eye that lace is finer than a pixel, so the white there is torn flecks and streaks the
// current carries, broad to fine, thickest where they gather and by the banks.
if(low_>0.){vec2 wq=vec2(along-seaTime*2.2,over_);wq.y+=.55*(seaNoise(wq*vec2(.33,.5)+4.)-.5)+.22*(seaNoise(wq*vec2(1.1,1.6))-.5);float a_=seaNoise(wq*vec2(.23,1.05)+7.),b_=seaNoise(wq*vec2(.55,2.6)+2.),c_=seaNoise(wq*vec2(1.5,5.6)+5.),d_=seaNoise(wq*vec2(4.7,13.));float e_=.27*a_+.34*b_+.23*c_+.16*d_+.06*smoothstep(1.2,.2,inset);white=mix(white,smoothstep(.63,.71,e_)*smoothstep(.05,.45,rim)*(.45+.95*d_*(.5+c_)),low_);}
vec3 Nf=n;
c=mix(c,mix(landLight(Nf,P,sky,lampOn),vec3(dot(landLight(Nf,P,sky,lampOn),vec3(.2126,.7152,.0722)))*vec3(1.14,1.02,.90),.7)*.2*(.50+.75*mix(f.y,f2.y,.5))*(1.-.5*b),white*.82);
// It thins out over its banks to a bare shine on the damp sand (the page's own river lies under it,
// so it never lets the ground through).
T=mix(0.,max(1.-smoothstep(.0,.30,vFlow.z),smoothstep(.35,1.,vRiver.w)),lipOn);c*=1.-T;
}else{
vec4 s1=sandAt(p,${turned(0.35)},${glsl(shape.sand[0])}),s2=sandAt(p,${turned(1.9)},${glsl(shape.sand[0] * 0.29)}),w1=sandAt(p,${turned(0.2)},61.),w2=sandAt(p,${turned(2.5)},19.);
float mask=seaNoise(p/7.3+4.)*.62+seaNoise(p/2.1)*.38,M=smoothstep(.57,.76,mask);
vec4 k1=stoneAt(p,${turned(0.7)},${glsl(shape.stone[0])}),k2=stoneAt(p,${turned(2.1)},${glsl(shape.stone[0] * 2.3)});
float h1=k1.z*${glsl(shape.stone[1])}-(1.-M)*.19-.012,h2=k2.z*${glsl(shape.stone[1] * 2.3)}-.20-(1.-M)*.34,stone=max(smoothstep(0.,.008,h1),smoothstep(0.,.012,h2)),up=max(max(h1,h2),0.);
float two=step(h1,h2);
// Stones a pixel cannot hold are no scales: they sink back into the sand's own tone.
{float hold=1.-smoothstep(.02,.11,fp);stone*=mix(.25,1.,hold)*(1.-coastStudy);up*=hold;}
float relief=(s1.z-.5)*${glsl(shape.sand[1])}+(s2.z-.5)*${glsl(shape.sand[1] * 0.29)};
float e=P.y-pLevel.x,riverSide=1.-smoothstep(1.,1.75,r),rise=mix(9.,vRiver.w,step(r,2.4));
// The water's height over the sand here, feet: where the ground lies low, and in the shallow pans between.
// (Hollows under the roots and beside the river fill whatever the map says.)
float H=clamp(e,-.10,.45)*${glsl(fall)}+(w1.w*.68+w2.w*.32-${glsl(share)})*${glsl(rank)};
H=min(H,min(rise,1.)*.9);H=min(H,(e+.16)*1.1);
float d=-(H+relief*.5+up),pool=smoothstep(.0,.030+fp*.2,d),film=smoothstep(-.11,.0,-(H+relief*.5+up*.4));
float damp=1.-smoothstep(.03,.16,H+relief);
// Sand: pale and dull where it has drained, dark and shining where water still fills it.
vec2 grit=(s2.xy*.55+s1.xy)*mix(.35,1.,near);float tone=.5+.5*seaFlowD(p/9.,1.).x;
vec3 sand=mix(vec3(.196,.160,.143),vec3(.160,.138,.133),tone)*(.70+.30*s1.z+.22*(s2.z-.5));
vec3 rock=mix(vec3(.17,.152,.142),vec3(.31,.27,.24),two>.5?k2.w:k1.w);
vec3 albedo=mix(sand*mix(1.,.46,max(damp,film)),rock*.8,stone);
vec2 ss=mix(grit*(1.-.75*film),(two>.5?k2.xy:k1.xy)*.55*mix(.4,1.,near),stone);
vec3 Ns=normalize(n+vec3(-ss.x,0.,-ss.y));
// The far side of a stone is hidden by its near one.
Ns=normalize(Ns+E*max(.30*stone-dot(Ns,E),0.));float crev=mix(1.,mix(.5,1.,smoothstep(0.,.05,up)),max(stone,M*.6)*near);
vec3 lit=albedo*landLight(Ns,P,sky*crev,lampOn);
// The wet skin on it.
float neS=max(dot(Ns,E),.04),wetness=max(film,damp*.55),rough=mix(.42,.10,film)*mix(1.,.8,stone);
vec3 Rs=reflect(V,Ns);Rs.y=abs(Rs.y)+.02;float Fs=(.035+.9*pow(1.-neS,5.))*wetness*mix(.75,1.,film);
vec3 gloss=mirrored(P,normalize(Rs),rough)*Fs*sky;
{vec3 g=seaGGX(Ns,E,mix(.34,.16,film),.03)*wetness;float gY=dot(g,vec3(.2126,.7152,.0722));gloss+=g*vec3(1.16,.98,.66)*.30*log(1.+gY/.5)/max(gY,1e-5);
vec3 l=pLamp.xyz-P;float dl=length(l);l/=max(dl,.01);float a2=mix(.09,.02,film),nh=max(dot(Ns,normalize(l+E)),0.);gloss+=pLampColor.rgb*pow(clamp(1.-dl/pLamp.w,0.,1.),pLampColor.w)*exp(-(1.-nh)*2./a2)*(.05+Fs)*.35*lampOn*wetness;}
vec3 shore=lit*(1.-Fs)+gloss;
if(pool>0.){
// A pool: still, level, a breath of wind on it; the sand and stones show through where one looks down.
vec4 sf=texture2D(wSlopeC,p/6.1+seaTime*.004),sg=texture2D(wSlopeB,p/37.+seaTime*.0012);float calm=smoothstep(.0,.07,d);
vec2 g=(sf.xy*.055+sg.xy*.075)*calm;vec3 N=normalize(mix(n,vec3(0.,1.,0.),.55+.45*calm)+vec3(-g.x,0.,-g.y));
float ne=max(dot(N,E),.02),F=landSmith(ne),v=max(sf.z-dot(sf.xy,sf.xy),0.)*.002+.00016;
vec3 R=reflect(V,N);R.y=abs(R.y)+.004;
vec3 under=lit*exp(-d*vec3(2.2,1.7,1.9))*.86,refl=mirrored(P,normalize(R),.6*sqrt(v))*F*mix(1.,sky,.85);
vec3 glit=seaGGX(N,E,sqrt(v+.0010),.02);float gY=dot(glit,vec3(.2126,.7152,.0722));glit*=vec3(1.16,.98,.66)*.52*log(1.+gY/.8)/max(gY,1e-5);
{vec3 l=pLamp.xyz-P;float dl=length(l);l/=max(dl,.01);float nh=max(dot(N,normalize(l+E)),0.);glit+=pLampColor.rgb*pow(clamp(1.-dl/pLamp.w,0.,1.),pLampColor.w)*(exp(-(1.-nh)*2./(.0010+v))*.9+exp(-(1.-nh)*2./.02)*.10)*(.06+F)*lampOn;}
shore=mix(shore,under*(1.-F)+refl+glit,pool);
}
// The evening's gold, not the pink of the clouds' undersides: what blue it has over its green goes.
{float pink=max(shore.b-shore.g*.86,0.)*smoothstep(0.,.25,1.-shore.b/max(shore.r,1e-4));shore+=pink*vec3(-.10,.24,-.85);}shore*=1.-.42*b;
float zone=(1.-smoothstep(${glsl(shape.reach[0])},${glsl(shape.reach[1])},toTree+9.*(w1.w-.5)))*smoothstep(${glsl(shape.shore[0])},${glsl(shape.shore[1])},seaCoast(p)+7.*(w1.w-.5))*(1.-coastStudy);
// Off the wet shore only the river's banks are wet: they darken and shine.
float bank=riverSide*riverSide*(1.-smoothstep(.05,.8,vRiver.w+relief+.5*(w2.w-.5)));
T=(1.-zone)*(1.-.45*bank);c=shore*zone+gloss*bank*(1.-zone)*.05;
}
if(pic>0.)${riverMain}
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
// passes); place: the matrix it stands by. The mirror belongs to the wet shore only.
export function createPlain({ name, geometry, own, glsl: lent, land, tiles, mirror, light, lip }) {
  land.ground.updateWorldMatrix(true, false);
  const level = land.level + land.ground.matrixWorld.elements[13],
    material = new ShaderMaterial({
      name,
      uniforms: {
        ...own,
        pSand: { value: tiles[0].texture },
        pStone: { value: tiles[1].texture },
        pMirror: { value: mirror?.texture ?? null },
        pMirrorAt: { value: mirror?.matrix ?? new Matrix4() },
        pLevel: { value: new Vector4(level, 0, 0, 0) },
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
  mesh.onBeforeRender = (renderer, scene, camera) => {
    relight();
    const { pLamp, pLampColor, pLevel, pFogColor, pFog } = material.uniforms,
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
    if (mirror) pLevel.value.y = mirror.update(scene, camera, level, land.tree) ? 1 : 0;
  };
  return mesh;
}
