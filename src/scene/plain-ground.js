// The plain's wet sand, drawn from three pictures instead of the slate maps, the puddle zones, the
// pool noise and the crumbs: one owner for the ground's form, its water and its light.
//   plain-broad  256 units from (-68, -108), 1024    plain-near  48 units from (32, 14), 1024
//     r, g: slope along x and z   b: height above the nearest water (.5 is the shoreline)
//   plain-tile   1024, repeating: the ebb's ripples (13 units), sand grain (3.4), slow tone (13 and 37)
//   plain-light-broad / -near: r the sun, b the open sky (b^.7)
// The shoreline is found per pixel, by the height against the water, so it stays sharp at any distance
// and has no drawn edge: sand under a clear skin, a film of water, damp sand, drier sand.
import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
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
});
// The plain's light, against the page's own key and environment (film-light.js): the slate's shares were set for dark
// rock and drown wet sand. `sun`: the key's share on the sand. `sky`: the environment's on the sand, and its tint.
// `mirror`: the environment's in the water. `gloss`: the damp sand's [roughness, reflectance, sun's glint]. `waves`: the
// water's wavelets, in units.
export const PLAIN_SHARES = Object.freeze({
  sun: 0.2,
  sky: Object.freeze([4.3, 3.2, 1.35]),
  mirror: 1.4,
  gloss: Object.freeze([0.44, 0.028, 0.15]),
  waves: 0.013,
});
export const PLAIN_FILES = Object.freeze([
  "plain-broad",
  "plain-near",
  "plain-tile",
  "plain-light-broad",
  "plain-light-near",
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
  texture.wrapS = texture.wrapT = name === "plain-tile" ? RepeatWrapping : ClampToEdgeWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
// The sun's glint on the wet sand holds under this share of the shot's highlight limit.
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
  // 1 once the pictures are up (0: plain damp sand)
  plainReady: { value: 0 },
  // the least blur the water reads the sky with (a look's `pool`): at its sharpest the environment's cube is not
  // whole across its faces' borders, and a cloud lying on one ends in the wet sand in a ruled upright line
  plainStill: { value: PLAIN_STILL },
  // how far the plain a long way off is calmed (PLAIN_FAR): 1 in a look with a `face`
  plainFar: { value: 0 },
});
// What the shot on screen asks of the plain, at its cut (index.js commitShotSky()).
export function setPlainShot(uniforms, look = null) {
  uniforms.plainStill.value = look?.pool ?? PLAIN_STILL;
  uniforms.plainFar.value = look?.face ?? 0;
}

// The pictures a map set carries (null: none, the plain fallback), bound to the uniforms.
export function setPlainMaps(uniforms, maps) {
  const key = (kind) =>
    `plain${kind.replace(/(^|-)(\w)/g, (_, dash, letter) => letter.toUpperCase())}`;
  for (const kind of PLAIN_KINDS) uniforms[key(kind)].value = maps?.[kind] ?? null;
  uniforms.plainReady.value = maps ? 1 : 0;
}

const f = (v) => (Number.isInteger(v) ? `${v}.` : `${v}`);
const v3 = (v) => `vec3(${v.map(f).join(",")})`;
export const PLAIN_PARS = `
uniform sampler2D plainBroad, plainNear, plainTile, plainLightBroad, plainLightNear;
uniform float plainReady, plainStill;
// The far plain's calm (PLAIN_FAR). PLAIN_LITE stands before this text on the lite path (shadePlain()): SLATE_LITE itself
// is written after it. PLAIN_OFF: a read that many sizes smaller far away.
#ifdef PLAIN_LITE
uniform float plainFar;
#define PLAIN_OFF(off) ,far*off
#else
#define PLAIN_OFF(off)
#endif
struct PlainGround { vec2 slope; float c; float damp; float film; float water; float lies; float depth; float lost; vec2 wave; vec3 color; float rough; float sun; float sky; vec2 grain; };
vec3 plainForm(vec3 t){ vec3 s=(t-.5)*2.; s=sign(s)*s*s; return vec3(s.xy*${f(PLAIN.slope)},s.z); }
// The tile's ripples travel as brightness, its grain and slow tone as colour (tools' plates.py pack()).
vec3 plainTone(vec3 t){ return vec3((t.g-.2)/.6,(t.b-t.g)*2.+.5,(t.r-t.g)/.34+.5); }
vec3 plainTileAt(vec2 uv){ return plainTone(texture2D(plainTile,uv).rgb); }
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
  float tone=.45*t13.b+.55*t37, c=form.z;
  // ripples in patches with clear bounds; none in deep water or on dry crowns
  float a=smoothstep(.47,.56,.35*t13.b+.65*t37), k=${f(PLAIN.ripple)}*(${f(PLAIN.calm)}+${f(1 - PLAIN.calm)}*a)*smoothstep(.42,.22,c)*smoothstep(-.16,-.03,c); g.lost=k*smoothstep(.10,.9,px); k*=seen;
#ifdef PLAIN_LITE
  k*=1.-far; form.xy*=1.-far;
#endif
  vec2 rs=vec2(plainTileAt((p+vec2(reach,0.))/13.).r,plainTileAt((p+vec2(0.,reach))/13.).r)-t13.r;
  float rel=(t13.r-.56)*k; g.wave=rs/reach; g.slope=form.xy+g.wave*k;
  float grain=plainTileAt(p/3.4).g;
#ifdef SLATE_LITE
  g.grain=vec2(0.);
#else
  g.grain=(vec2(plainTileAt((p+vec2(.0066,0.))/3.4).g,plainTileAt((p+vec2(0.,.0066))/3.4).g)-grain)*(.016/.0066)*fine;
#endif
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
  col*=mix(1.,mix(.80,1.22,smoothstep(.25,.75,grain)),.55*max(fine,.25)); col*=mix(vec3(1.),mix(vec3(.90,.90,.93),vec3(1.10,1.08,1.04),smoothstep(.34,.66,tone)),.5);
  col*=mix(.52,1.10,smoothstep(-.050,.030,rel));                                                   // finer, wetter sand settles between the ripples
  g.color=col*exp(-g.depth*vec3(1.5,1.4,1.7))*mix(.80,1.,smoothstep(.02,.115,cw));                 // soaked sand is darker
  g.rough=clamp(mix(.92,.34,g.damp)+(grain-.5)*.12*fine,.3,1.);
  // a mipmapped slope far away is a flat one: what it lost comes back as roughness
  g.rough=min(1.,g.rough+.18*(1.-seen)*g.damp);
  g.sun=light.r; g.sky=pow(light.b,1./.7);
  if(plainReady<.5){ g.slope=vec2(0.); g.grain=vec2(0.); g.water=g.film=g.lies=g.lost=0.; g.wave=vec2(0.); g.damp=.6; g.depth=0.; g.color=mix(${v3(PLAIN.tone.sand)},${v3(PLAIN.tone.damp)},.6); g.rough=.7; g.sun=g.sky=1.; }
  return g;
}
// The sky the water shows: the page's own.
vec3 plainHeaven(vec3 c){ return c*vec3(1.,.98,.84); }
vec3 plainNormal(vec2 s){ return normalize(vec3(-s.x,1.,-s.y)); }
// The slope of the water's skin: two crossing trains of wavelets where it runs about the roots, drifting slowly.
vec2 plainWaves(vec2 p, float px, float t, float run, vec2 still){
  float k=${f(PLAIN_SHARES.waves)}*smoothstep(26.,15.,length(p-vec2(57.,32.)))+run*.09;
#ifdef SLATE_LITE
  return still*k*1.1;
#else
  if(k<=0.) return vec2(0.);
  float e=max(.012,px), la=log2(max(px,.0005)/6.2*1024.), lb=la-.65; vec2 q=p+vec2(.11,.05)*t, a=mat2(-.3233,.9463,-.9463,-.3233)*q/6.2+vec2(.31,.17), b=mat2(.9004,-.4350,.4350,.9004)*(p-vec2(.04,.09)*t)/9.7+vec2(.62,.44);
  float a0=textureLod(plainTile,a,la).g,b0=textureLod(plainTile,b,lb).g; vec2 u=mat2(-.3233,.9463,-.9463,-.3233)[0]*e/6.2,v=mat2(-.3233,.9463,-.9463,-.3233)[1]*e/6.2,m=mat2(.9004,-.4350,.4350,.9004)[0]*e/9.7,n=mat2(.9004,-.4350,.4350,.9004)[1]*e/9.7;
  return k/(.6*e)*(.62*vec2(textureLod(plainTile,a+u,la).g-a0,textureLod(plainTile,a+v,la).g-a0)+vec2(textureLod(plainTile,b+m,lb).g-b0,textureLod(plainTile,b+n,lb).g-b0));
#endif
}
`;
// The plain's own light, at the end of the ground's: what the slate's lights and its mirror gave the plain is laid aside. The page's key and
// environment (film-light.js) at PLAIN_SHARES, through the baked sun and sky; then the water's skin, which gives back the
// sky as it stands, by water's own Fresnel, over the sand it dims by as much.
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
  plSun=directionalLights[0].color*RECIPROCAL_PI*${f(PLAIN_SHARES.sun)}*plain.sun;
  #endif
  #ifdef USE_ENVMAP
  plSky=iblIrradiance*(RECIPROCAL_PI/PLAIN_SKY)*${v3(PLAIN_SHARES.sky)}*plain.sky;
  #endif
  vec3 plC=plain.color*(plSun*max(dot(plN,babelKeyDir),0.)+plSky);
  if(babelFlashLight.w>0.) plC+=plain.color*(1.-slateBehind)*(1.-slateBehind)*(babelFlashLight.rgb*max(dot(plN,babelFlashKey),0.)*.35+(babelFlashSky.rgb*(.5+.5*plN.y)+babelFlashSky.w)*.3);
  float plCover=max(plain.water,plain.film);
  #ifdef USE_ENVMAP
  float plFlash=1.+babelFlash.y*(1.-slateBehind);
  // damp sand's own dull gloss
  float plNV=max(dot(plN,plV),.02), plA=plain.rough; vec2 plE=DFGApprox(plN,plV,mix(.92,${f(PLAIN_SHARES.gloss[0])},plain.damp));
  float plG=mix(.02,${f(PLAIN_SHARES.gloss[1])},plain.damp)*plE.x;
  #ifndef SLATE_LITE
  // its lobe is half under the ground at this height, so what it gives back comes from well over the horizon,
  // and never the deep blue overhead, which a steep little bank showed as a speck
  vec3 plD=reflect(-plV,plN); plD.y=min(abs(plD.y)+.055+${f(PLAIN_SHARES.gloss[0])}*${f(PLAIN_SHARES.gloss[0])},max(.22,plV.y+.08)); plD=normalize(plD);
  plC+=PLAIN_GLOSS*plainHeaven(textureCubeUV(envMap,plD,${f(PLAIN_SHARES.gloss[0])}).rgb)*envMapIntensity*${f(PLAIN_SHARES.mirror)}*plG*(1.-plCover)*plain.sky;
  { vec3 plH=normalize(plV+babelKeyDir); float a2=pow2(pow2(mix(.92,${f(PLAIN_SHARES.gloss[0])},plain.damp))),nh=max(dot(plN,plH),0.),nl=max(dot(plN,babelKeyDir),0.),dd=nh*nh*(a2-1.)+1.;
  plC+=plSun*${f(PLAIN_SHARES.gloss[2])}*nl*a2/(dd*dd)*.25/max(.1,nl*plNV+.05)*mix(.02,${f(PLAIN_SHARES.gloss[1])},plain.damp)*(1.-plCover)*(1.-slateBehind); }
  #endif
  if(plCover>0.){
    // plPx: a pixel's mean reach on the ground; plPm: its long side. At a low lens the long side is many times the mean, and
    // ripples filtered by the mean alone sparkle in motion.
    float plPa=length(dFdx(vMudWorld.xz)),plPb=length(dFdy(vMudWorld.xz)),plPx=sqrt(plPa*plPb),plPm=max(plPa,plPb);
    // The sky lies in every ripple the water wets.
    vec2 plWv=plainWaves(vMudWorld.xz,plPm,slateFlow,plainRun,plain.wave), plRip=plain.slope*(1.-plain.water)*(1.-.7*smoothstep(.015,.12,plPm));
    vec3 plW=plainNormal(plWv+mix(PLAIN_FILM_RIPPLE,PLAIN_FILM_SLOPE,plain.lies)*plRip), plR=reflect(-plV,plW);
    // ripples too far to see still turn the mirror up, to the violet over the horizon's orange
    float plLost=1.1*plain.lost*(1.-plain.lies)*(1.-plain.water)+plainRun*(.1+.1*smoothstep(.02,.35,plPx));
    plR.y=abs(plR.y); plR.y+=.055*exp(-8.*plR.y)+plLost;
    // A steep little face would show the deep blue overhead, a speck in the evening's gold: it stops short of that.
    float plTop=max(.16,plV.y+.05); plR.y=min(plR.y,plTop+.08*(1.-exp(min(plTop-plR.y,0.)/.08))); plR=normalize(plR);
    // A face turned from the lens is hidden by the one before it: it mirrors no more than level water, never whole.
    float plF=.02+.98*pow(1.-clamp(max(dot(plW,plV),plV.y)+.5*plLost,0.,1.),5.);
    vec3 plM=plainHeaven(textureCubeUV(envMap,plR,clamp(sqrt(1.4*plLost+${f(+(0.5 * PLAIN_SHARES.waves).toFixed(5))}),plainStill,.5)).rgb)*envMapIntensity*${f(PLAIN_SHARES.mirror)};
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
    light = PLAIN_LIGHT.replace(/PLAIN_SKY/g, f(1.5))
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
slateShadowRock=max(slateShadowRock,plainW*plainReady);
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
