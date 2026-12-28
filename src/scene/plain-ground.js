// The plain's wet sand, drawn from three pictures instead of the slate maps, the puddle zones, the
// pool noise and the crumbs: one owner for the ground's form, its water and its light.
//   plain-broad  256 units from (-68, -108), 1024    plain-near  48 units from (32, 14), 1024
//     r, g: slope along x and z   b: height above the nearest water (.5 is the shoreline)
//   plain-tile   1024, repeating: the ebb's ripples (13 units), sand grain (3.4), slow tone (13 and 37)
//   plain-light-broad / -near: r the shared sun, g Root and lantern's sun, b the open sky (b^.7)
//   plain-mirror  1024: the tree as the water of Portrait, Root and lantern and Lantern study sees it, and the
//     lantern, each on a standing plane (PLAIN_SHOTS `mirror`): rgb the light's root over `range`, a where it stands
// The shoreline is found per pixel, by the height against the water, so it stays sharp at any distance
// and has no drawn edge: sand under a clear skin, a film of water, damp sand, drier sand.
import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  Vector2,
  Vector3,
  Vector4,
} from "three";

export const PLAIN = Object.freeze({
  broad: Object.freeze([-68, -108, 256]),
  near: Object.freeze([32, 14, 48]),
  slope: 1.2,
  tone: Object.freeze({
    dry: [0.3, 0.222, 0.155],
    sand: [0.235, 0.172, 0.122],
    damp: [0.15, 0.106, 0.076],
  }),
  // The ripples the ebb left: relief in units, and the share of it left on the calm sand between their patches.
  ripple: 0.28,
  calm: 0.14,
  // Heights here are the tools', from the estate's own zero. The page's world stands this much lower on wide
  // screens; upright ones have their own (quality.js sceneOffsetY), so the uniform follows the world on screen.
  rise: 7.5,
  // The flame's light on the sand at one unit, and its colour.
  // The lantern stands on a low hump of sand, this much over the plain: its light needs dry sand to lie on.
  apron: 0.09,
  flame: Object.freeze({ gain: 20, color: [1, 0.45, 0.13], height: 0.62 * 0.7984 }),
});
// The plain's light, shot by shot, against the page's own key and environment (film-light.js): the slate's shares were
// set for dark rock and drown wet sand. `sun`: the key's share on the sand. `sky`: the environment's on the sand, and
// its tint. `mirror`: the environment's in the water. `gloss`: the damp sand's [roughness, reflectance, sun's glint].
// `film`: how far the sand's ripples turn the mirror of a film: 0 on Portrait's still pool, where they tore the tree's limb.
// `grit`: how much of the sand close to the lens shows its coarse grain and its small stones, the last water lying between them.
// `plane`: the standing plane the tree's reflection is drawn on: [x, z] on it, its normal toward the lens, the window
// [left, right, foot, top] in units and [x, y, w, h] in the sheet's pixels (tools' mirror.py).
const SHARED = Object.freeze({
  sun: 0.2,
  sky: Object.freeze([4.3, 3.2, 1.35]),
  mirror: 1.4,
  gloss: Object.freeze([0.44, 0.028, 0.15]),
  wet: Object.freeze([0, 0.013, 0, 1]),
  zenith: Object.freeze([1, 1, 1, 1]),
});
export const PLAIN_SHOTS = Object.freeze({
  Portrait: Object.freeze({
    sun: 0.23,
    sky: Object.freeze([4.35, 3.2, 1.28]),
    mirror: 1.12,
    gloss: Object.freeze([0.34, 0.03, 0.6]),
    flame: 0.6,
    film: 0,
    wet: Object.freeze([0.003, 0.003, 0, 3]),
    zenith: Object.freeze([0.8, 0.82, 1.3, 1]),
    plane: Object.freeze({
      at: [59.755, 32.596],
      to: [0.2516, -0.9678],
      window: [-10.8, 20.6, 0.4, 28.8562],
      sheet: [0, 0, 512, 464],
      range: 2,
    }),
  }),
  "Lantern study": Object.freeze({
    sun: 0.22,
    sky: Object.freeze([8.6, 8.7, 5.3]),
    mirror: 1.9,
    gloss: Object.freeze([0.52, 0.018, 0.1]),
    flame: 1.6,
    wet: Object.freeze([0, 0.009, 0, 0.42]),
    zenith: Object.freeze([0.5, 0.46, 0.5, 0]),
    grit: 1,
    plane: Object.freeze({
      at: [54.911, 32.622],
      to: [-0.8178, -0.5755],
      window: [-10.0, 13.0, 0.5, 5.4414],
      sheet: [0, 804, 1024, 220],
      range: 2,
    }),
  }),
  "Root and lantern": Object.freeze({
    sun: 0.185,
    sky: Object.freeze([19, 15.2, 7.4]),
    mirror: 2.6,
    gloss: Object.freeze([0.52, 0.018, 0.1]),
    flame: 1.3,
    wet: Object.freeze([0, 0.007, 0.42, 0.6]),
    // The shown sun's soft light on the wet sand beside the trunk: toward it, its spread and its limit.
    glow: Object.freeze([0.469, 0.06, 0.883, 0.2, 2.5]),
    zenith: Object.freeze([0.66, 0.65, 0.72, 0]),
    grit: 0.8,
    plane: Object.freeze({
      at: [56.25, 31.938],
      to: [-0.6112, -0.7915],
      window: [-13.0, 14.0, 0.3, 9.2648],
      sheet: [0, 464, 1024, 340],
      range: 2,
    }),
  }),
});
const LANTERN_PLANE = Object.freeze({
  at: [50.918, 33.36],
  to: [-0.4071, -0.9134],
  window: [-0.75, 0.75, 1.27, 3.52],
  sheet: [512, 0, 256, 384],
  range: 8,
});
export const PLAIN_FILES = Object.freeze([
  "plain-broad",
  "plain-near",
  "plain-tile",
  "plain-light-broad",
  "plain-light-near",
  "plain-mirror",
]);
export const PLAIN_KINDS = Object.freeze(PLAIN_FILES.map((name) => name.slice(6)));
const PLAIN_URLS =
  typeof __BABEL_PLAIN_URLS__ !== "undefined" ? JSON.parse(__BABEL_PLAIN_URLS__) : {};
export function plainUrl(name, tier) {
  const file = `${name}${tier === "balanced" ? "-balanced" : ""}.webp`;
  return PLAIN_URLS[file] ?? `/images/materials/${file}`;
}

// Pictures of numbers: no colour space, no flip (row 0 is the smallest z), whole colour (no premultiply).
export function readyPlainTexture(texture, name, anisotropy = 4) {
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.premultiplyAlpha = false;
  // the reflections' colour is read whole, their alpha apart: nothing here is drawn as a picture
  texture.wrapS = texture.wrapT = name === "plain-tile" ? RepeatWrapping : ClampToEdgeWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
// The sun's glint on the wet sand holds under this share of the shot's highlight limit.
const GLOW_LIMIT = 0.4;
const PLAIN_STILL = 0.05;
// The far plain where a phone sees it edge on, over the falls (a look's `face`; the lite path alone): a pixel there
// covers more ground than its dunes, whose bounds and slopes came out as gold and dark steps and flickering specks.
// from: over which feet from the lens it calms; blur: how many sizes smaller its plates and its tile are read;
// film, water: how wide the bounds of its wet sand and its pools grow; hills: past which feet none of it is wet.
export const PLAIN_FAR = Object.freeze({
  from: Object.freeze([50, 100]),
  blur: Object.freeze([3.5, 3]),
  film: 0.4,
  water: 0.12,
  hills: Object.freeze([195, 212]),
});
export const plainUniforms = () => ({
  plainBroad: { value: null },
  plainNear: { value: null },
  plainTile: { value: null },
  plainLightBroad: { value: null },
  plainLightNear: { value: null },
  plainMirror: { value: null },
  // x: 0 the shared sun, 1 Root and lantern's own; y: 1 once the five pictures are up (0: plain damp sand)
  plainState: { value: new Vector2(0, 0) },
  // how far the page's world stands below the estate's own zero (index.js sets it with the frame)
  plainRise: { value: PLAIN.rise },
  // the lantern's foot: x, z, and the reach its ripples keep clear of
  plainFoot: { value: new Vector4(50.9177, 33.3599, 0.9, 2.2) },
  // the shot's own light (PLAIN_SHOTS): x the key's share, y the mirrored sky's, z the flame's; the sky's on the sand; the damp gloss
  plainShare: { value: new Vector4(SHARED.sun, SHARED.mirror, 1, 0) },
  plainSkyTint: { value: new Vector3(...SHARED.sky) },
  plainGloss: { value: new Vector4(...SHARED.gloss, 1) },
  // the water's wavelets, in units: x everywhere, y about the roots and the lantern; z the sun's glint on it, w the flame's
  plainWet: { value: new Vector4(...SHARED.wet) },
  // the sun's glint where a shot shows its sun elsewhere than its light comes from (`glow`): toward it, w its
  // spread; 0 takes the light's own. Then its limit, a share of the shot's highlight limit
  plainGlow: { value: new Vector4(0, 1, 0, 0) },
  plainGlowLimit: { value: GLOW_LIMIT },
  // the mirrored sky's tint well over the horizon, and the share of the lantern's own picture in the water
  plainZenith: { value: new Vector4(...SHARED.zenith) },
  // the coarse grain and small stones close to the lens
  plainGrit: { value: 0 },
  // the least blur the water reads the sky with (a look's `pool`): at its sharpest the environment's cube is not
  // whole across its faces' borders, and a cloud lying on one ends in the wet sand in a ruled upright line
  plainStill: { value: PLAIN_STILL },
  // how far the plain a long way off is calmed (PLAIN_FAR): 1 in a look with a `face`
  plainFar: { value: 0 },
  // the tree's plane: its place and normal; its window; the sheet's part. No plane: w of plainShare is 0
  plainPlane: { value: new Vector4(0, 0, 0, 1) },
  plainWindow: { value: new Vector4(0, 1, 0, 1) },
  plainSheet: { value: new Vector4(0, 0, 1, 1) },
});
// The light and the reflection of the shot on screen, at its cut (index.js commitShotSky()).
// `sand`: where a variant's own sun glints on the sand, in place of the shot's `glow`.
export function setPlainShot(uniforms, name, look = null, sand = null) {
  const shot = PLAIN_SHOTS[name] ?? SHARED,
    { plane } = shot;
  uniforms.plainShare.value.set(shot.sun, shot.mirror, shot.flame ?? 1, plane ? 1 : 0);
  uniforms.plainSkyTint.value.set(...shot.sky);
  uniforms.plainGloss.value.set(...shot.gloss, shot.film ?? 1);
  uniforms.plainWet.value.set(...(shot.wet ?? SHARED.wet));
  const [x, y, z, spread, limit] = shot.glow ?? [0, 1, 0, 0, GLOW_LIMIT];
  uniforms.plainGlow.value.set(x, y, z, spread);
  if (shot.glow && sand) uniforms.plainGlow.value.set(...sand, spread);
  uniforms.plainGlowLimit.value = limit;
  uniforms.plainZenith.value.set(...(shot.zenith ?? SHARED.zenith));
  uniforms.plainGrit.value = shot.grit ?? 0;
  uniforms.plainStill.value = look?.pool ?? PLAIN_STILL;
  uniforms.plainFar.value = look?.face ?? 0;
  if (!plane) return;
  uniforms.plainPlane.value.set(...plane.at, ...plane.to);
  uniforms.plainWindow.value.set(...plane.window);
  uniforms.plainSheet.value.set(...plane.sheet.map((v) => v / 1024));
}

// The pictures a map set carries (null: none, the plain fallback), bound to the uniforms.
export function setPlainMaps(uniforms, maps) {
  const key = (kind) =>
    `plain${kind.replace(/(^|-)(\w)/g, (_, dash, letter) => letter.toUpperCase())}`;
  for (const kind of PLAIN_KINDS) uniforms[key(kind)].value = maps?.[kind] ?? null;
  uniforms.plainState.value.y = maps ? 1 : 0;
}

const f = (v) => (Number.isInteger(v) ? `${v}.` : `${v}`);
const v3 = (v) => `vec3(${v.map(f).join(",")})`;
export const PLAIN_PARS = `
uniform sampler2D plainBroad, plainNear, plainTile, plainLightBroad, plainLightNear, plainMirror;
uniform vec4 plainGloss, plainWet, plainZenith, plainShare, plainPlane, plainWindow, plainSheet;
uniform vec3 plainSkyTint;
uniform vec2 plainState;
uniform vec4 plainGlow;
uniform float plainRise, plainGrit, plainStill, plainGlowLimit;
uniform vec4 plainFoot;
// Where the coarse sand begins, and how much more of the last water has drained from it: the lite path sees it from higher up.
#ifdef SLATE_LITE
#define PLAIN_CLOSE .022,.085
#define PLAIN_DRAIN .10
#define PLAIN_WORN .74
#else
#define PLAIN_CLOSE .006,.026
#define PLAIN_DRAIN .05
#define PLAIN_WORN .3
#endif
// The far plain's calm (PLAIN_FAR). PLAIN_LITE stands before this text on the lite path (shadePlain()): SLATE_LITE itself
// is written after it. PLAIN_OFF: a read that many sizes smaller far away.
#ifdef PLAIN_LITE
uniform float plainFar;
#define PLAIN_OFF(off) ,far*off
#else
#define PLAIN_OFF(off)
#endif
struct PlainGround { vec2 slope; float c; float damp; float film; float water; float lies; float depth; float lost; vec2 wave; vec3 color; float rough; float sun; float sky; vec2 grain; float stone; };
vec3 plainForm(vec3 t){ vec3 s=(t-.5)*2.; s=sign(s)*s*s; return vec3(s.xy*${f(PLAIN.slope)},s.z); }
// The tile's ripples travel as brightness, its grain and slow tone as colour (tools' plates.py pack()).
vec3 plainTone(vec3 t){ return vec3((t.g-.2)/.6,(t.b-t.g)*2.+.5,(t.r-t.g)/.34+.5); }
vec3 plainTileAt(vec2 uv){ return plainTone(texture2D(plainTile,uv).rgb); }
float plainHash(vec2 p){ vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
// Small stones half sunk in the sand, one to a cell and none in most: xy the slope of the stone's face, z how far it stands out
// (0: sand), w the shade at its foot.
vec4 plainStones(vec2 p, float cell, float some){
  vec2 i=floor(p/cell), at=(i+.5+(vec2(plainHash(i),plainHash(i+31.7))-.5)*.44)*cell; float h=plainHash(i+7.3);
  if(h>some) return vec4(0.);
  float turn=h*83., r=cell*mix(.08,.24,pow(plainHash(i+19.1),2.)); vec2 d=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*(p-at)/vec2(r,r*mix(.62,.9,plainHash(i+3.3)));
  float q=length(d)*(1.+.10*sin(3.*atan(d.y,d.x)+turn)), up=sqrt(max(1.-q*q,0.)), w=fwidth(q); vec2 g=(d*mat2(cos(turn),sin(turn),-sin(turn),cos(turn)))*.62/max(up,.28);
  return vec4(-g,1.-smoothstep(1.-w,1.+w,q),1.-smoothstep(.9,1.5,q));
}
PlainGround plainAt(vec2 p, float dist){
  PlainGround g;
#ifdef PLAIN_LITE
  float far=plainFar*smoothstep(${f(PLAIN_FAR.from[0])},${f(PLAIN_FAR.from[1])},dist);
#endif
  vec2 b=(p-vec2(${f(PLAIN.broad[0])},${f(PLAIN.broad[1])}))/${f(PLAIN.broad[2])}, n=(p-vec2(${f(PLAIN.near[0])},${f(PLAIN.near[1])}))/${f(PLAIN.near[2])};
  vec2 e2=min(n,1.-n)*${f(PLAIN.near[2])}; float e=smoothstep(0.,2.,min(e2.x,e2.y));
  // both are read everywhere (no branch about a mipmapped read), then the finer one wins where it lies
  vec3 form=mix(plainForm(texture2D(plainBroad,b PLAIN_OFF(${f(PLAIN_FAR.blur[0])})).rgb),plainForm(texture2D(plainNear,n PLAIN_OFF(${f(PLAIN_FAR.blur[0])})).rgb),e);
  vec3 light=mix(texture2D(plainLightBroad,b).rgb,texture2D(plainLightNear,n).rgb,e);
  // past the plates' edge: level damp sand in full light
  vec2 b2=min(b,1.-b)*${f(PLAIN.broad[2])}; float on=smoothstep(0.,12.,min(b2.x,b2.y)); form=mix(vec3(0.,0.,.25),form,on); light=mix(vec3(1.),light,on);
  float px=max(length(dFdx(p)),length(dFdy(p))), seen=1.-smoothstep(.30,1.1,px), fine=1.-smoothstep(.008,.05,px), reach=max(.019,px*.7);
  vec3 t13=plainTone(texture2D(plainTile,p/13. PLAIN_OFF(${f(PLAIN_FAR.blur[1])})).rgb); float t37=plainTone(texture2D(plainTile,mat2(.6216,.7833,-.7833,.6216)*p/37.+vec2(.8333,.3333) PLAIN_OFF(${f(PLAIN_FAR.blur[1])})).rgb).b;
  float tone=.45*t13.b+.55*t37, lamp=length(p-plainFoot.xy), c=form.z+${f(PLAIN.apron)}*(1.-smoothstep(.7,2.4,lamp+2.6*(tone-.5)));
  // ripples in patches with clear bounds; none in deep water, on dry crowns or about the lantern
  float close=(1.-smoothstep(PLAIN_CLOSE,px))*plainGrit, a=smoothstep(.47,.56,.35*t13.b+.65*t37), k=${f(PLAIN.ripple)}*(${f(PLAIN.calm)}+${f(1 - PLAIN.calm)}*a)*smoothstep(.42,.22,c)*smoothstep(-.16,-.03,c)*smoothstep(plainFoot.z,plainFoot.w,lamp); g.lost=k*smoothstep(.10,.9,px); k*=seen*(1.-PLAIN_WORN*close);
#ifdef PLAIN_LITE
  k*=1.-far; form.xy*=1.-far;
#endif
  vec2 rs=vec2(plainTileAt((p+vec2(reach,0.))/13.).r,plainTileAt((p+vec2(0.,reach))/13.).r)-t13.r;
  float rel=(t13.r-.56)*k; g.wave=rs/reach; g.slope=form.xy*(1.-.7*PLAIN_WORN*close)+g.wave*k;
  float grain=plainTileAt(p/3.4).g;
#ifdef SLATE_LITE
  g.grain=vec2(0.);
#else
  g.grain=(vec2(plainTileAt((p+vec2(.0066,0.))/3.4).g,plainTileAt((p+vec2(0.,.0066))/3.4).g)-grain)*(.016/.0066)*fine;
#endif
  // close to the lens the sand is coarse, and the last water stands between its grains
  g.stone=0.; vec4 st=vec4(0.);
  if(plainGrit>0.){ vec2 q=mat2(.8,.6,-.6,.8)*p/1.13; float o=.011, g2=plainTileAt(q).g; vec2 s2=vec2(plainTileAt(q+vec2(o,0.)).g,plainTileAt(q+vec2(0.,o)).g)-g2;
    float g3=plainTileAt(q*3.1+.37).g; grain=mix(grain,clamp(.5+1.5*(.55*g2+.45*g3-.5),0.,1.),.85*close); g.grain+=(s2*mat2(.8,.6,-.6,.8))*2.1*close; c+=((g2-.5)*.10+PLAIN_DRAIN)*close;
    st=plainStones(p,.47,.26*smoothstep(.40,.60,tone)); vec4 s1=plainStones(p+17.,.19,.34*smoothstep(.46,.58,.5*tone+.5*t13.g)); st=mix(s1,st,step(s1.z,st.z)); st*=(1.-smoothstep(.012,.05,px))*plainGrit; g.stone=st.z; }
  // the last water lies level between the ripples: its edge is where the sand rises out of it
  c+=rel; float cw=c+(tone-.5)*.22*smoothstep(0.,.16,form.z), dry=smoothstep(.30,.62,cw), w=clamp(1.4*fwidth(c),.004,.16), wet=w;
#ifdef PLAIN_LITE
  w=mix(w,${f(PLAIN_FAR.water)},far); wet=mix(wet,${f(PLAIN_FAR.film)},far);
#endif
  g.c=c; g.water=1.-smoothstep(-w,w,c); g.film=(1.-smoothstep(.055-wet,.105+wet,cw))*(1.-.2*smoothstep(.0,.05,cw)); g.lies=(1.-smoothstep(.060,.112+2.*w,cw))*.95; g.damp=1.-smoothstep(.07,.34,cw); g.depth=max(-c,0.);
#ifdef PLAIN_LITE
  g.film*=1.-plainFar*smoothstep(${f(PLAIN_FAR.hills[0])},${f(PLAIN_FAR.hills[1])},dist);
#endif
  vec3 col=mix(mix(${v3(PLAIN.tone.sand)},${v3(PLAIN.tone.damp)},g.damp),${v3(PLAIN.tone.dry)},dry);
  col*=mix(1.,mix(.80,1.22,smoothstep(.25,.75,grain)),.55*max(fine,.25)+.9*close); col*=mix(vec3(1.),mix(vec3(.90,.90,.93),vec3(1.10,1.08,1.04),smoothstep(.34,.66,tone)),.5);
  col*=mix(.52,1.10,smoothstep(-.050,.030,rel));                                                   // finer, wetter sand settles between the ripples
  g.color=col*exp(-g.depth*vec3(1.5,1.4,1.7))*mix(.80,1.,smoothstep(.02,.115,cw));                 // soaked sand is darker
  g.rough=clamp(mix(.92,.34,g.damp)+(grain-.5)*.12*fine,.3,1.);
  // a mipmapped slope far away is a flat one: what it lost comes back as roughness
  g.rough=min(1.,g.rough+.18*(1.-seen)*g.damp);
  g.sun=mix(light.r,light.g,plainState.x); g.sky=pow(light.b,1./.7);
  { float k=plainHash(floor(p/.23)+2.); g.color*=1.-.5*st.w*(1.-st.z); g.color=mix(g.color,mix(vec3(.040,.034,.030),vec3(.135,.112,.088),k*k)*mix(.8,1.15,grain)*clamp(.72-.34*dot(st.xy,normalize(p-cameraPosition.xz)),.3,1.35),g.stone); g.rough=mix(g.rough,.62,g.stone); g.slope=mix(g.slope,st.xy,g.stone); g.grain*=1.-.8*g.stone; float bare=1.-g.stone; g.film*=bare; g.lies*=bare; g.water*=bare; g.lost*=bare; }
  if(plainState.y<.5){ g.slope=vec2(0.); g.grain=vec2(0.); g.water=g.film=g.lies=g.lost=0.; g.wave=vec2(0.); g.damp=.6; g.depth=0.; g.color=mix(${v3(PLAIN.tone.sand)},${v3(PLAIN.tone.damp)},.6); g.rough=.7; g.sun=g.sky=1.; }
  return g;
}
// The sky the water shows: the page's own, toward the shot's violet well over the horizon.
vec3 plainHeaven(vec3 c, float up){ return c*vec3(1.,.98,.84)*mix(vec3(1.),plainZenith.rgb,smoothstep(.05,.3,up)); }
vec3 plainNormal(vec2 s){ return normalize(vec3(-s.x,1.,-s.y)); }
// A light's glint on a face of the water, over its Fresnel (GGX, a the width of the lobe).
float plainGlint(vec3 n, vec3 v, vec3 l, float a){ vec3 h=normalize(v+l); float nh=max(dot(n,h),0.), d=nh*nh*(a*a-1.)+1.; return step(0.,dot(n,l))*a*a/(d*d)*.25/max(.12,dot(n,v)); }
// The slope of the water's skin: two crossing trains of wavelets where it runs about the roots, drifting slowly.
vec2 plainWaves(vec2 p, float px, float t, float run, vec2 still){
  float k=mix(plainWet.x,plainWet.y,smoothstep(26.,15.,length(p-vec2(57.,32.))))+run*.09;
#ifdef SLATE_LITE
  return still*k*1.1;
#else
  if(k<=0.) return vec2(0.);
  float e=max(.012,px), la=log2(max(px,.0005)/6.2*1024.), lb=la-.65; vec2 q=p+vec2(.11,.05)*t, a=mat2(-.3233,.9463,-.9463,-.3233)*q/6.2+vec2(.31,.17), b=mat2(.9004,-.4350,.4350,.9004)*(p-vec2(.04,.09)*t)/9.7+vec2(.62,.44);
  float a0=textureLod(plainTile,a,la).g,b0=textureLod(plainTile,b,lb).g; vec2 u=mat2(-.3233,.9463,-.9463,-.3233)[0]*e/6.2,v=mat2(-.3233,.9463,-.9463,-.3233)[1]*e/6.2,m=mat2(.9004,-.4350,.4350,.9004)[0]*e/9.7,n=mat2(.9004,-.4350,.4350,.9004)[1]*e/9.7;
  return k/(.6*e)*(.62*vec2(textureLod(plainTile,a+u,la).g-a0,textureLod(plainTile,a+v,la).g-a0)+vec2(textureLod(plainTile,b+m,lb).g-b0,textureLod(plainTile,b+n,lb).g-b0));
#endif
}
// Where the ray from p along r meets a standing plane, read from the sheet; a is 0 off its window. The plane is met behind p too: the
// picture is the tree's from under the water, right for any water on the ray's line. Toward the picture's foot it softens
// and gives out: its last rows hold the roots' cut ends, and drawn on they stood as a block with a ruled side.
vec4 plainStand(vec3 p, vec3 r, vec4 plane, vec4 window, vec4 sheet, float range, float soft){
  float d=dot(r.xz,plane.zw); float off=step(-1e-3,d); d=min(d,-1e-3);
  vec3 h=p+r*(dot(plane.xy-p.xz,plane.zw)/d); vec2 q=vec2(dot(h.xz-plane.xy,vec2(plane.w,-plane.z)),h.y+plainRise), s=(q-window.xz)/(window.yw-window.xz), c=clamp(s,.004,.996); float low=smoothstep(-.03,.08,s.y);
  // as blurred as neighbouring pixels' rays stand apart on the plane: ripples far below break the picture softly, never into dashes
  vec2 e=(window.yw-window.xz)/(sheet.zw*1024.), px=fwidth(q); vec4 t=textureLod(plainMirror,sheet.xy+vec2(c.x,1.-c.y)*sheet.zw,clamp(log2(max(px.x/e.x,px.y/e.y)),0.,4.5)+soft+2.*(1.-low));
  t.a*=(1.-off)*step(abs(s.x-.5),.5)*low; t.rgb*=t.rgb*range; return t;
}
`;
// The plain's own light, at the end of the ground's: what the slate's lights and its mirror gave the plain is laid aside. The page's key and
// environment (film-light.js) at the shot's shares, through the baked sun and sky; the flame; then the water's skin, which gives back the
// sky as it stands, the tree and the lantern, by water's own Fresnel, over the sand it dims by as much.
const PLAIN_LIGHT = `
// How far the ripples under level water turn its mirror: less on the lite path, whose plates are half the size.
#ifdef SLATE_LITE
#define PLAIN_GLOSS 1.
#define PLAIN_FILM_SLOPE .02
#define PLAIN_FILM_RIPPLE .35
#else
#define PLAIN_GLOSS 2.5
#define PLAIN_FILM_SLOPE .05
#define PLAIN_FILM_RIPPLE .55
#endif
if(plainW>0.){
  vec3 plV=normalize(cameraPosition-vMudWorld), plN=plainNormal(plain.slope+plain.grain*(1.-.2*plain.damp)), plSun=vec3(0.), plSky=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
  plSun=directionalLights[0].color*RECIPROCAL_PI*plainShare.x*plain.sun;
  #endif
  #ifdef USE_ENVMAP
  plSky=iblIrradiance*(RECIPROCAL_PI/PLAIN_SKY)*plainSkyTint*plain.sky;
  #endif
  vec3 plLd=vec3(plainFoot.x,PLAIN_FLAME_Y,plainFoot.y)-vMudWorld; float plL2=dot(plLd,plLd);
  vec3 plLamp=PLAIN_FLAME*(plainShare.z*max(dot(plN,plLd),0.)/(plL2*sqrt(plL2)))*1.9*smoothstep(.55,1.1,length(plLd.xz));
  vec3 plC=plain.color*(plSun*max(dot(plN,babelKeyDir),0.)+plSky+plLamp);
  if(babelFlashLight.w>0.) plC+=plain.color*(1.-slateBehind)*(1.-slateBehind)*(babelFlashLight.rgb*max(dot(plN,babelFlashKey),0.)*.35+(babelFlashSky.rgb*(.5+.5*plN.y)+babelFlashSky.w)*.3);
  float plCover=max(plain.water,plain.film);
  #ifdef USE_ENVMAP
  float plFlash=1.+babelFlash.y*(1.-slateBehind);
  // damp sand's own dull gloss
  float plNV=max(dot(plN,plV),.02), plA=plain.rough; vec2 plE=DFGApprox(plN,plV,mix(.92,plainGloss.x,plain.damp));
  float plG=mix(.02,plainGloss.y,plain.damp)*plE.x+plE.y*clamp((plainGloss.y-.028)*100.,0.,1.);
  #ifndef SLATE_LITE
  // its lobe is half under the ground at this height, so what it gives back comes from well over the horizon,
  // and never the deep blue overhead, which a steep little bank showed as a speck
  vec3 plD=reflect(-plV,plN); plD.y=min(abs(plD.y)+.055+plainGloss.x*plainGloss.x,max(.22,plV.y+.08)); plD=normalize(plD);
  plC+=PLAIN_GLOSS*plainHeaven(textureCubeUV(envMap,plD,plainGloss.x).rgb,plD.y)*envMapIntensity*plainShare.y*plG*(1.-plCover)*plain.sky;
  { vec3 plH=normalize(plV+babelKeyDir); float a2=pow2(pow2(mix(.92,plainGloss.x,plain.damp))),nh=max(dot(plN,plH),0.),nl=max(dot(plN,babelKeyDir),0.),dd=nh*nh*(a2-1.)+1.;
  plC+=plSun*plainGloss.z*nl*a2/(dd*dd)*.25/max(.1,nl*plNV+.05)*mix(.02,plainGloss.y,plain.damp)*(1.-plCover)*(1.-slateBehind); }
  #endif
  if(plCover>0.){
    // A tall screen looks down on the lantern, against the orange: there its own picture carries the gold.
    float plTall=1.-smoothstep(.7,1.,slateAspect);
    // plPx: a pixel's mean reach on the ground; plPm: its long side. At a low lens the long side is many times the mean, and
    // ripples filtered by the mean alone sparkle in motion.
    float plPa=length(dFdx(vMudWorld.xz)),plPb=length(dFdy(vMudWorld.xz)),plPx=sqrt(plPa*plPb),plPm=max(plPa,plPb);
    // The sky lies in every ripple the water wets; the standing things in the water's own level, or the ripples tear them into dashes.
    vec2 plWv=plainWaves(vMudWorld.xz,plPm,slateFlow,plainRun,plain.wave), plRip=plain.slope*(1.-plain.water)*(1.-.7*smoothstep(.015,.12,plPm)), plGr=plain.grain*plainGrit*.16*(1.-.6*plain.water);
    vec3 plW=plainNormal(plWv+mix(PLAIN_FILM_RIPPLE,PLAIN_FILM_SLOPE,plain.lies)*plRip+plGr), plR=reflect(-plV,plW), plT=reflect(-plV,plainNormal(plWv+plGr*.8+plainGloss.w*mix(.12,PLAIN_FILM_SLOPE,plain.lies)*plRip));
    // ripples too far to see still turn the mirror up, to the violet over the horizon's orange
    float plLost=1.1*plain.lost*(1.-plain.lies)*(1.-plain.water)+plainRun*(.1+.1*smoothstep(.02,.35,plPx));
    plR.y=abs(plR.y); plR.y+=.055*exp(-8.*plR.y)+plLost;
    // A steep little face would show the deep blue overhead, a speck in the evening's gold: it stops short of that.
    float plTop=max(.16,plV.y+.05); plR.y=min(plR.y,plTop+.08*(1.-exp(min(plTop-plR.y,0.)/.08))); plR=normalize(plR); plT.y=max(abs(plT.y),.004);
    // A face turned from the lens is hidden by the one before it: it mirrors no more than level water, never whole.
    float plF=.02+.98*pow(1.-clamp(max(dot(plW,plV),plV.y)+.5*plLost,0.,1.),5.);
    vec3 plM=plainHeaven(textureCubeUV(envMap,plR,clamp(sqrt(1.4*plLost+.5*plainWet.y),plainStill,.5)).rgb,plR.y)*envMapIntensity*plainShare.y;
    if(plainShare.w>0.){ float still=max(plain.water,.4*plain.lies)*(1.-.45*plainRun);
      // A breath of wind bends the picture slowly along its height, so a trunk never stands in it as a ruled post.
      vec3 plB=plT;float plE=length(cameraPosition.xz-vMudWorld.xz);plB.xz+=vec2(plainPlane.w,-plainPlane.z)*(.0065*sin(plE*1.9+slateFlow*.5+1.4*sin(plE*.83))+.0038*sin(plE*5.3-slateFlow*.8+vMudWorld.x*.6));
      vec4 t=plainStand(vMudWorld,plB,plainPlane,plainWindow,plainSheet,2.,3.4*(1.-still)); plM=mix(plM,t.rgb,t.a*mix(.5,.86,smoothstep(.1,1.,still))); }
    { vec2 to=normalize(cameraPosition.xz-plainFoot.xy); vec4 t=plainStand(vMudWorld,plT,vec4(plainFoot.xy,to),PLAIN_LAMP_WINDOW,PLAIN_LAMP_SHEET,8.*plainShare.z,0.); plM=mix(plM,t.rgb,t.a*max(plainZenith.w,plTall)); }
    // the low sun's and the flame's own light on the water, broken by its ripples: glints, never a sheet
    // The flame's stands in one long path: it is read on half the ripples' slope, over a lobe that is theirs.
    float plAl=clamp(.04+.4*plPx,.04,.34);
    vec3 plG2=plainNormal(1.1*(plWv+mix(PLAIN_FILM_RIPPLE,PLAIN_FILM_SLOPE,plain.lies)*plRip+plGr));
    // The sun's is held under the shot's highlight limit, in its own gold: a pool that faces it would be one white hole.
    vec3 plSg=plSun*plainWet.z*plainGlint(plW,plV,plainGlow.w>0.?normalize(plainGlow.xyz):babelKeyDir,max(plAl,plainGlow.w>0.?plainGlow.w:.11));plSg*=vec3(1.,.8,.55)/(1.+dot(plSg,vec3(.2126,.7152,.0722))/(plainGlowLimit*babelLimit.x));
    plM+=(plSg+PLAIN_FLAME*(plainWet.w*(1.+plTall)*smoothstep(.6,2.,length(plLd.xz))/plL2)*plainGlint(plG2,plV,plLd/sqrt(plL2),max(plAl,.13)))*(1.-slateBehind);
    plC=plC*(1.-plF*plCover)+plM*plF*plCover*plFlash*mix(1.,.6,slateBehind);
  }
  #endif
  reflectedLight.directDiffuse=mix(reflectedLight.directDiffuse,plC,plainW);
  reflectedLight.indirectDiffuse*=1.-plainW; reflectedLight.directSpecular*=1.-plainW; reflectedLight.indirectSpecular*=1.-plainW; slateLampGlint*=1.-plainW;
}
`;

// The places in the ground's own shader the plain edits. The build strips the spaces round GLSL punctuation
// (tools/shader-compact.mjs), so each is found with or without them; written as plain text they were missed in every built page.
const loose = (text) =>
  new RegExp(
    [...text.replace(/\s+/g, "")]
      .map((char) => char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s*"),
  );
export const PLAIN_ANCHORS = Object.freeze({
  mist: loose("0.,1.)*slateMist.w);"),
  edge: loose("earthHorizon *= smoothstep("),
  limit: loose("mix(babelLimit.x,1.4*babelLimit.y,"),
  clearing: loose("if(slateClearShade.w>0.){"),
});
// The film ground's program (mud-ground.js configureGroundShading) with the plain as its one owner: applied
// last, over the slate's own terms, so its lights, its water mirror (terrain-build.js MIRROR), the text's
// guard, the flash, the shot's look and the air stay as they are. The rock by the fault and the river's
// sheet keep their own surface. Returns false, the shader unchanged, if an anchor is missing.
export function shadePlain(shader, uniforms) {
  const source = shader.fragmentShader,
    before = "#include <metalnessmap_fragment>",
    after = "#include <clearcoat_normal_fragment_begin>",
    has = (name) => new RegExp(`\\b${name}\\b`).test(source);
  if (!source.includes(before) || !source.includes(after) || !has("slatePuddle")) return false;
  const rooted = has("slateKeyOcc"),
    zoned = has("vSlateRiverSurface"),
    // Declared, not only named: until the film's terrain lands the ground names the rock but has none.
    rocky = /\bfloat slateBedrock\b/.test(source),
    { window, sheet } = LANTERN_PLANE,
    v4 = (v) => `vec4(${v.map((x) => f(+x.toFixed(5))).join(",")})`,
    light = PLAIN_LIGHT.replace(/PLAIN_SKY/g, f(1.5))
      .replace("PLAIN_FLAME_Y", `${f(+(1.3383 + PLAIN.flame.height).toFixed(4))}-plainRise`)
      .replace(
        /PLAIN_FLAME\*/g,
        `${v3(PLAIN.flame.color.map((c) => +(c * PLAIN.flame.gain).toFixed(3)))}*`,
      )
      .replace("PLAIN_LAMP_WINDOW", v4(window))
      .replace("PLAIN_LAMP_SHEET", v4(sheet.map((v) => v / 1024)))
      // the lamp's own glint is only in the grounds that carry it
      .replace("slateLampGlint*=1.-plainW;", has("slateLampGlint") ? "$&" : "");
  shader.fragmentShader =
    (/\buniform float [^;]*\bslateFlow\b/.test(source) ? "" : "const float slateFlow = 0.;\n") +
    (/^#define SLATE_LITE\b/m.test(source) ? "#define PLAIN_LITE\n" : "") +
    PLAIN_PARS +
    source
      .replace(
        before,
        `PlainGround plain = plainAt(vMudWorld.xz, length(vViewPosition));
float plainW = 1.0${rocky ? (zoned ? "-slateBedrock*slateCoastStudy" : "-slateBedrock") : ""};
float plainRun = ${zoned ? "smoothstep(1.35,1.,min(slateRiverR,slateStreamR))" : "0."};
${
  zoned
    ? `// The river's sheet is the plain's own water in the shots that stand on it; by the coast it keeps its rapids.
if(vSlateRiverSurface.x>.5){ plainRun=1.-slateCoastStudy; plainW*=plainRun; float d=max(plain.depth,.02+.6*max(vSlateRiverSurface.y,0.)); plain.color*=exp(-(d-plain.depth)*vec3(1.5,1.4,1.7)); plain.depth=d; plain.water=1.; plain.film=plain.lies=1.; plain.slope=plain.grain=vec2(0.); }`
    : ""
}
diffuseColor.rgb=mix(diffuseColor.rgb,plain.color,plainW);
roughnessFactor=mix(roughnessFactor,mix(plain.rough,.06,max(plain.water,.8*plain.lies*plain.film)),plainW);
slatePuddle=mix(slatePuddle,max(plain.water,plain.film*plain.lies),plainW);
slateWet=mix(slateWet,max(plain.film,.35*plain.damp),plainW);
slateDry=mix(slateDry,1.-max(plain.water,plain.damp),plainW);
slateLanternPuddle=mix(slateLanternPuddle,plain.water,plainW);
slateMatte*=1.-plainW;
damp=mix(damp,plain.damp,plainW);
${rooted ? "slateSky=mix(slateSky,1.-plain.sky,plainW);slateSkyVis=1.-slateSky;slateLampOcc*=1.-plainW;" : ""}
#if defined(USE_SHADOWMAP)
slateShadowRock=max(slateShadowRock,plainW*plainState.y);
#endif
${rooted ? "slateKeyOcc=mix(slateKeyOcc,1.-plain.sun,plainW);" : ""}
${zoned ? "slateZoneW*=1.-plainW;" : ""}
${before}`,
      )
      .replace(
        after,
        `if(plainW>0.)normal=normalize(mix(normal,normalize((viewMatrix*vec4(plainNormal(plain.slope+plain.grain*(1.-.2*plain.damp)),0.)).xyz),plainW));
${after}`,
      )
      // The shot's low mist was laid for dark rock: over wet sand it hides the sky's own colour, so it
      // comes in only far out, toward the horizon's.
      .replace(
        PLAIN_ANCHORS.mist,
        "0., 1.)*slateMist.w*(1.-plainW*mix(.95,.5,smoothstep(120.,180.,length(vViewPosition)))));",
      )
      // Its far edge meets the far plain's air in its own tone, never the slate's dark one.
      .replace(PLAIN_ANCHORS.edge, "earthHorizon *= (1.-plainW)*smoothstep(")
      // The slate's lights and its mirror are done: the plain's own take their place.
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n${light}`)
      // The highlight limit of water, whose mirror stands over any lit sand; and none of the slate's clearing.
      .replace(
        PLAIN_ANCHORS.limit,
        "mix(mix(babelLimit.x, babelLimit.y, plainW), 1.4*babelLimit.y,",
      )
      .replace(PLAIN_ANCHORS.clearing, "if (slateClearShade.w*(1.-plainW) > 0.) {");
  Object.assign(shader.uniforms, uniforms);
  return true;
}
