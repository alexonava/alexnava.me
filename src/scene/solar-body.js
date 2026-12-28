import {
  Group,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
} from "three";
import { STAR_BLENDING } from "./depth-layers.js";

// The disc's radius in world units.
export const SOLAR_RADIUS = (6.5 * 1.15 * 0.81) / 2;
// The star as a camera sees it (the owner's pick of 2026-10-25, "As a camera sees it", its glow
// "bright … just … tight", the tighter of two; its lens flare is postprocess.js LENS_FX.flare):
// the night is exposed for the moon and the clouds, so the star lies far past the exposure and
// its clipped light spreads a little past the limb before it falls away. Its disc is `exposure`
// times the night's white in `color` (its light), darkened toward the limb by channel (`limb`:
// the share each loses at the limb, I = 1 - u(1 - mu)), so the limb is dimmer and redder; its
// edge softens over `soft` radii either side of the limb (the air's seeing and a slight
// defocus), never a hard painted edge, and it has no texture, as a clipped disc shows none. The
// lens spreads it in a steep wing (`wing`: at the limb, and its scale in radii, falling as the
// cube), and about it the air's forward scatter, the aureole, is `aureole[0]` at the limb and
// falls as the inverse square of the distance from the limb (`aureole[1]` radii its scale), both
// shading from `inner` near the disc to `outer`; the aureole eases out over the second half of
// its `reach` (radii). All of it clips softly, channel by channel, at `white`, the camera's
// white as the grade shows it: a flat, pale gold core, so among the clouds it never reads as a
// moon. `bloom` holds where the frame's bloom adds its own light to the disc and `plain` where
// none draws (balanced and below), so every tier shows the same gold. The star draws the wing and the aureole out to
// `near` (easing out between the two radii), where the lens (LENS_FX.flare) carries the aureole
// on. The star mask (depth-layers.js STAR_LAYER) is held whole over the
// near part out past its end (`hold.reach` radii) and feathered over `hold.feather` radii beyond
// (`hold.cover`: the coverage that marks it whole). It
// neither breathes nor leans. The glow's plane is `plane` radii across.
export const SOLAR_LOOK = Object.freeze({
  exposure: 10,
  color: Object.freeze([1, 0.86, 0.62]),
  limb: Object.freeze([0.45, 0.6, 0.8]),
  soft: 0.12,
  wing: Object.freeze([6, 0.2]),
  aureole: Object.freeze([0.6, 0.6]),
  inner: Object.freeze([1, 0.88, 0.7]),
  outer: Object.freeze([1, 0.6, 0.3]),
  white: Object.freeze({
    bloom: Object.freeze([1.7, 0.55, 0.26]),
    plain: Object.freeze([1.7, 0.7, 0.385]),
  }),
  near: Object.freeze([1.5, 2.4]),
  reach: 2.5,
  hold: Object.freeze({ reach: 2.5, feather: 0.45, cover: 0.18 }),
  plane: 7,
});
// The moon, which stands in the body's own place (world.js SUN_POSITION) in The watch and nowhere
// else (the owner's decision of 2026-12-27, "Add the moon"): large and nearly full, its bright
// limb toward the evening sun low behind the lens's left shoulder. Its picture
// (images/materials/moon.webp, made by tools/bake-moon.py) is the moon's light alone, a grey as
// the frame shows it, the disc's radius `map` of its width; its own radius is `size` disc radii
// (SOLAR_RADIUS), and `color` is the low air's ivory. That light joins the sky's as light does
// (`sky`: the grey the sky about it shows), so its dark side is the sky itself, never black, and
// its seas keep a little of the sky's blue. It has no glow, and the lens draws no flare and no
// coloured fringe for it (index.js setLensSources(), postprocess.js lensFringe()).
export const MOON_LOOK = Object.freeze({
  map: 0.47,
  size: 1.9,
  color: Object.freeze([1.08, 0.995, 0.85]),
  sky: 0.27,
});
const defaultMoonUrl =
  typeof __BABEL_MOON_URL__ === "string" ? __BABEL_MOON_URL__ : "/images/materials/moon.webp";
const MOON_LIMITS = Object.freeze({ bytes: 32 * 1024, pixels: 512 * 512 });
const MOON_TIMEOUT = 8000;
// The aureole's furthest reach in world units (framing.test keeps it clear of the text and of
// The watch's crests).
export const SOLAR_GLOW_RADIUS = SOLAR_RADIUS * SOLAR_LOOK.reach;
const glsl = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(value));
const vec3 = (values) => `vec3(${values.map(glsl).join(",")})`;
export function seededRandom(seed = 23917) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const L = SOLAR_LOOK;
// The aureole at h radii past the limb (SOLAR_LOOK.aureole, gone by its reach), shared with the
// lens.
export const SOLAR_AUREOLE_GLSL = `
vec3 solarAureole(float h){
  float k=1.0+h/${glsl(L.aureole[1])};
  return mix(${vec3(L.outer)},${vec3(L.inner)},1.0/k)*${glsl(L.aureole[0])}/(k*k)*(1.0-smoothstep(${glsl(L.reach / 2 - 1)},${glsl(L.reach - 1)},h));
}`;
// The star's light r radii from its centre on screen: the disc, limb-darkened and softened at
// its edge, and the lens's wing and the near aureole about it, coming in over the limb, all
// clipped softly at the camera's white (uWhite, the tier's SOLAR_LOOK.white).
const LIGHT = `uniform vec3 uWhite;${SOLAR_AUREOLE_GLSL}
vec3 solarLight(float r){
  float mu=sqrt(max(1.0-r*r,0.0)), h=max(r-1.0,0.0), w=1.0+h/${glsl(L.wing[1])};
  vec3 halo=(solarAureole(h)+mix(${vec3(L.outer)},${vec3(L.inner)},1.0/w)*${glsl(L.wing[0])}/(w*w*w))*smoothstep(${glsl(1 - 3 * L.soft)},1.0,r)*(1.0-smoothstep(${glsl(L.near[0])},${glsl(L.near[1])},r));
  vec3 light=${glsl(L.exposure)}*${vec3(L.color)}*(1.0-${vec3(L.limb)}*(1.0-mu))*(1.0-smoothstep(${glsl(-L.soft)},${glsl(L.soft)},r-1.0))+halo, q=light/uWhite;
  q*=q;
  return light*inversesqrt(sqrt(1.0+q*q));
}`;
const GLOW_VERTEX = `
varying vec2 vUv;
void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
`;
// The glow draws the whole star as seen, its disc and softened edge and the near aureole past
// the limb; the sphere behind it only writes the star's depth.
const GLOW_FRAGMENT = `
varying vec2 vUv;
uniform sampler2D uMoonMap;
uniform float uMoon;
${LIGHT}
void main() {
  vec2 q=(vUv-.5)*${glsl(L.plane)};
  if (uMoon>.5) {
    float m=texture2D(uMoonMap,clamp(.5+vec2(q.x,-q.y)*${glsl(Number((MOON_LOOK.map / MOON_LOOK.size).toFixed(5)))},0.,1.),-.5).r;
    // The sum of two lights as the frame shows them, laid over the sky: right where the sky's grey
    // is \`sky\`, and nearly so about it.
    float o=pow(pow(m,2.2)+${glsl(MOON_LOOK.sky ** 2.2)},.454545), rest=pow(${glsl(MOON_LOOK.sky)}/o,1.2);
    gl_FragColor=vec4(${vec3(MOON_LOOK.color)}*max(o-${glsl(MOON_LOOK.sky)}*rest,0.),1.-rest);
    return;
  }
  float r=length(q);
  vec3 color=solarLight(r);
  float alpha=min(dot(color,vec3(.2126,.7152,.0722)),1.0)*(1.0-smoothstep(${glsl(L.plane / 2 - 0.6)},${glsl(L.plane / 2)},r));
  // The mask alone (its light is added with factor one): whole over the near aureole, past its end.
  float hold=${glsl(L.hold.cover)}*(1.0-smoothstep(${glsl(L.hold.reach)},${glsl(L.hold.reach + L.hold.feather)},r));
  gl_FragColor=vec4(color,min(max(alpha,hold),1.0));
  #include <colorspace_fragment>
}
`;

// The moon's picture, read as the sky's plates are, from the page's own early request where it
// made one (cloud-plate.js).
async function loadMoonMap(signal) {
  const { fetchPlate, loadCloudPlateTexture } = await import("./cloud-plate.js");
  return loadCloudPlateTexture(defaultMoonUrl, signal, {
    fetchImpl: (url, options) => fetchPlate(url, { ...options, slot: "prefetchedMoon" }),
    limits: MOON_LIMITS,
  });
}

export function createSolarBody({
  parent,
  camera,
  position,
  profile = {},
  loadMoon = loadMoonMap,
}) {
  const root = new Group(),
    parentQuaternion = new Quaternion();
  root.name = "solar-body";
  root.position.copy(position);
  parent.add(root);
  const uniforms = {
      uWhite: { value: null },
      uMoon: { value: 0 },
      uMoonMap: { value: null },
    },
    setWhite = ({ postprocessBloom }) =>
      (uniforms.uWhite.value = SOLAR_LOOK.white[postprocessBloom === true ? "bloom" : "plain"]);
  setWhite(profile);
  const glowMaterial = new ShaderMaterial({
    name: "SolarGlow",
    uniforms,
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    ...STAR_BLENDING,
  });
  const glow = new Mesh(
    new PlaneGeometry(SOLAR_RADIUS * SOLAR_LOOK.plane, SOLAR_RADIUS * SOLAR_LOOK.plane),
    glowMaterial,
  );
  glow.name = "solar-glow";
  glow.renderOrder = 99;
  root.add(glow);
  const discMaterial = new ShaderMaterial({
    name: "SolarDisc",
    vertexShader: "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
    fragmentShader: "void main(){gl_FragColor=vec4(1.0);}",
    transparent: true,
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    fog: false,
  });
  const disc = new Mesh(new SphereGeometry(SOLAR_RADIUS, 48, 32), discMaterial);
  disc.name = "solar-disc";
  disc.renderOrder = 100;
  root.add(disc);
  let disposed = false,
    moonPending = null,
    moonFailures = 0,
    moonAbort = null,
    moonMap = null;
  const controller = {
    lifecycleOrder: 31,
    root,
    // What stands in the body's place: a shot's own "sun", the "moon", or nothing (null). Called
    // only where a change cannot show (hidden preparation and cuts), so a late picture of the moon
    // never pops into a moving shot: it waits for the next one of these. Until then the sky is clear.
    show(body) {
      if (disposed) return;
      const moon = body === "moon";
      if (moon) uniforms.uMoonMap.value = moonMap;
      uniforms.uMoon.value = moon ? 1 : 0;
      // The moon's light covers the sky as it adds to it; the sun's adds alone (STAR_BLENDING).
      glowMaterial.blendDst = moon ? OneMinusSrcAlphaFactor : OneFactor;
      root.visible = moon ? moonMap !== null : body === "sun";
    },
    // Asks for the moon's picture. Nothing waits for it. One that failed may be asked for once
    // more, at a later cut (index.js); after that the shot stays without it.
    prepareMoon() {
      if (disposed) return Promise.resolve(false);
      return (moonPending ||= (async () => {
        moonAbort = new AbortController();
        const timer = setTimeout(() => moonAbort.abort(), MOON_TIMEOUT);
        try {
          const texture = await loadMoon(moonAbort.signal);
          if (disposed) {
            texture.dispose();
            texture.image?.close?.();
            return false;
          }
          moonMap = texture;
          return true;
        } catch {
          if (++moonFailures < 2) moonPending = null;
          return false;
        } finally {
          clearTimeout(timer);
        }
      })());
    },
    applyQuality(next = {}) {
      if (!disposed) setWhite(next);
    },
    update() {
      if (disposed) return false;
      if (camera) {
        camera.getWorldQuaternion(glow.quaternion);
        root.getWorldQuaternion(parentQuaternion).invert();
        glow.quaternion.premultiply(parentQuaternion);
      }
      return true;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      moonAbort?.abort();
      moonMap?.dispose();
      moonMap?.image?.close?.();
      uniforms.uMoonMap.value = moonMap = null;
      root.removeFromParent();
      for (const object of [disc, glow]) {
        object.geometry.dispose();
        object.material.dispose();
      }
      root.clear();
      return true;
    },
  };
  return controller;
}
