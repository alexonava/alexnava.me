import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  CustomBlending,
  DoubleSide,
  FrontSide,
  Mesh,
  MeshLambertMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  ZeroFactor,
} from "three";
import { FILM_SKY_GLSL } from "./estate-sky.js";
import { FILM_TONE_GLSL, FILM_TONE_UNIFORM, HORIZON_AIR_UNIFORM } from "./film-light.js";
import { MIST_PARS, MIST_RANGES, MIST_UNIFORMS, mistOn } from "./drifting-mist.js";

// South Downs elevation traverse, 48 samples (SRTM-derived public-domain
// data). Reused at different phases for fixed, continuous ridges.
export const HILL_PROFILE = Object.freeze([
  0.091, 0.081, 0.081, 0.09, 0.092, 0.098, 0.12, 0.151, 0.219, 0.246, 0.269, 0.281, 0.311, 0.413,
  0.567, 0.72, 0.839, 0.927, 0.858, 0.716, 0.621, 0.529, 0.415, 0.338, 0.326, 0.249, 0.199, 0.183,
  0.166, 0.141, 0.129, 0.107, 0.08, 0.057, 0.038, 0.021, 0.02, 0.029, 0.046, 0.068, 0.091, 0.1,
  0.111, 0.123, 0.134, 0.125, 0.115, 0.104,
]);
export const HILL = Object.freeze({
  innerRadius: 135,
  outerRadius: 210,
  amplitude: 22,
  radialSegments: 144,
  ringSegments: 3,
  color: 0x262b39,
});

// The film's mountains: one picture strip of the whole skyline, on a cylinder that rides on
// the camera (images/materials/ranges.webp, ranges-balanced.webp; docs/ASSETS.md "The mountain
// ranges"). Real terrain traced offline in the evening's own light and air, with its colours as
// shown, like the cloud plates: premultiplied by cover, its cover in the alpha.
// - azimuth: the degrees (atan2(z, x)) from its left edge to its right, the long way round the
//   land; between them, north-east, lies the open sea. altitude: the degrees from its bottom
//   row to its top.
// - tint: how far its haze follows the sky the page draws. The strip was traced against the
//   film's sky by altitude; the page reads that sky off a near shell, so from a low lens (a
//   phone's most) it stands bluer behind the summits.
// - foot: the degrees below eye level over which the strip gives way to the plain's air.
// - coast: the degrees from either edge over which the plain below the land gives way to the sea.
// - spray: the salt haze that lies on the sea at the land's foot: how high it stands (degrees, and how much more
//   by turns along the shore) and how much of the land it takes, or the two met in one ruled line.
// - radius: the cylinder's, in units from the lens.
// - fade: the seconds it takes to come in where it lands mid-shot. timeout: the milliseconds
//   its request may take.
// - rim: the land's own hue at its skyline (colour over luminance). The picture's outermost
//   pixels, up to half covered, carry its light right but a red hue; the shader gives them this.
// - tiers: each strip's own size, limits and texels per degree along the skyline ([azimuth,
//   density], straight between), finest where a shot looks, from which the strip was packed.
export const RANGES = Object.freeze({
  azimuth: Object.freeze([117, 361.4]),
  altitude: Object.freeze([-0.35, 6.65]),
  tint: 0.7,
  foot: 0.35,
  rim: Object.freeze([1.31, 0.95, 0.82]),
  coast: 3,
  spray: Object.freeze([0.5, 0.9, 0.72]),
  radius: 230,
  fade: 1.8,
  timeout: 8000,
  renderOrder: -0.5,
  tiers: Object.freeze({
    high: Object.freeze({
      size: Object.freeze([3072, 256]),
      bytes: 150 * 1024,
      density: Object.freeze(
        [
          [117, 29.4],
          [131.3, 29.4],
          [132.5, 23],
          [149, 23],
          [153, 14],
          [164, 10.5],
          [170, 9.3],
          [325, 9.3],
          [338, 10],
          [344.5, 23],
          [361.4, 23],
        ].map(Object.freeze),
      ),
    }),
    balanced: Object.freeze({
      size: Object.freeze([2048, 160]),
      bytes: 75 * 1024,
      density: Object.freeze(
        [
          [117, 20.5],
          [131, 20.5],
          [131.3, 23.6],
          [149, 23.6],
          [152, 10],
          [164, 7],
          [170, 5.6],
          [325, 5.6],
          [339, 6.5],
          [344.5, 16.5],
          [361.4, 16.5],
        ].map(Object.freeze),
      ),
    }),
  }),
});
const RANGE_URLS =
  typeof __BABEL_RANGE_URLS__ === "string"
    ? JSON.parse(__BABEL_RANGE_URLS__)
    : {
        high: "/images/materials/ranges.webp",
        balanced: "/images/materials/ranges-balanced.webp",
      };

// Linear-light slate: the distant terrain's dark tone, which the puddles'
// mirror takes for its horizon (terrain-build.js) and HORIZON_AIR lifts for the
// slate's far edge. It is tuned against balanced, the phone default, whose lit slate is
// darker than high's.
export const TERRAIN_HORIZON = "vec3(.062,.065,.073)";
// The far plain's air, below eye level and past the terrain's edge: the horizon's own air
// (film-light.js HORIZON_AIR_UNIFORM) at eye level, where the land's feet stand in it, easing to
// `edge` of it, keeping `warmth` of its colour, where the terrain ends (TERRAIN_EDGE): the wet
// plain mirrors that same air, so the two meet without a seam. A shot's low mist (RANGE_MIST) lies
// there in `mist` of it: its own colour was mixed for dark slate, and drew a blue step along the sand. Bare slate's far edge darkens
// toward `ground` x the slate but never lightens.
export const HORIZON_AIR = Object.freeze({ edge: 0.6, mist: 0.85, warmth: 0.6, ground: 1.75 });
// The film terrain's half-width (filmic-earth.js EARTH, 384 units wide about the
// world origin); a test holds them equal.
export const TERRAIN_EDGE = 192;
// 1 while the open sea lies past the fault (ocean.js; terrain-build.js sets it as the sea lands
// with the film terrain): the far plain then stops at the coast (RANGES.coast), so the sea runs
// to the sky. 0 before, when the plain runs all the way round.
export const OPEN_SEA = { value: 0 };

function sampleProfile(angle) {
  const n = HILL_PROFILE.length,
    t = ((((angle / (Math.PI * 2)) % 1) + 1) % 1) * n;
  const i = Math.floor(t),
    f = t - i;
  return HILL_PROFILE[i % n] * (1 - f) + HILL_PROFILE[(i + 1) % n] * f;
}

export function createHillGeometry({
  groundHeight,
  innerRadius = HILL.innerRadius,
  outerRadius = HILL.outerRadius,
  amplitude = HILL.amplitude,
  radialSegments = HILL.radialSegments,
  ringSegments = HILL.ringSegments,
}) {
  const cols = radialSegments + 1,
    rows = ringSegments + 1;
  const positions = new Float32Array(cols * rows * 3);
  let cursor = 0;
  for (let ring = 0; ring < rows; ring++) {
    const rt = ring / ringSegments,
      radius = innerRadius + (outerRadius - innerRadius) * rt,
      blend = rt * rt * (3 - 2 * rt);
    for (let seg = 0; seg <= radialSegments; seg++) {
      const angle = (seg / radialSegments) * Math.PI * 2;
      const x = Math.cos(angle) * radius,
        z = Math.sin(angle) * radius;
      const base = groundHeight(x, z);
      positions[cursor] = x;
      positions[cursor + 1] = base + (amplitude * sampleProfile(angle) - base) * blend;
      positions[cursor + 2] = z;
      cursor += 3;
    }
  }
  const indices = [];
  for (let ring = 0; ring < ringSegments; ring++)
    for (let seg = 0; seg < radialSegments; seg++) {
      const a = ring * cols + seg,
        b = a + cols,
        c = a + 1,
        d = b + 1;
      indices.push(a, b, c, b, d, c);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const glslFloat = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(value));
const RAD = Math.PI / 180;

// The strip's columns, [azimuth, share of its width]: one a degree and one at each change of
// density, the share its running total. The picture was packed with these very steps.
export function rangeColumns(tier) {
  const { density } = RANGES.tiers[tier],
    [from, to] = RANGES.azimuth,
    at = density.map(([azimuth]) => azimuth);
  for (let azimuth = from; azimuth < to; azimuth++) at.push(azimuth);
  const azimuths = [...new Set(at)].sort((a, b) => a - b);
  const texels = (azimuth) => {
    const i = Math.max(
      1,
      density.findIndex(([end]) => end >= azimuth),
    );
    const [a, p] = density[i - 1],
      [b, q] = density[i];
    return p + ((q - p) * (azimuth - a)) / (b - a);
  };
  let total = 0;
  const sums = azimuths.map((azimuth, i) => {
    if (i) total += ((azimuth - azimuths[i - 1]) * (texels(azimuth) + texels(azimuths[i - 1]))) / 2;
    return total;
  });
  return azimuths.map((azimuth, i) => [azimuth, sums[i] / total]);
}

// The cylinder about the lens: over the land from `low` to the strip's top, over the sea only
// the plain's part, up to eye level. uv.x is the strip's (its height is each pixel's own), uv.y
// how far the plain stands there with the sea in place (OPEN_SEA).
export function createRangeGeometry(tier, low = -20) {
  const columns = rangeColumns(tier),
    [from, to] = RANGES.azimuth,
    sea = [];
  for (let azimuth = to; azimuth < from + 360; azimuth += 5) sea.push([azimuth, 1]);
  sea.push([from + 360, 1]);
  const position = [],
    uv = [],
    index = [];
  for (const [arc, high] of [
    [columns, RANGES.altitude[1]],
    [sea, 0],
  ])
    arc.forEach(([azimuth, u], i) => {
      const x = Math.cos(azimuth * RAD) * RANGES.radius,
        z = Math.sin(azimuth * RAD) * RANGES.radius,
        plain = Math.max(
          0,
          Math.min(1, (azimuth - from) / RANGES.coast, (to - azimuth) / RANGES.coast),
        ),
        at = position.length / 3;
      for (const altitude of [low, high]) {
        position.push(x, Math.tan(altitude * RAD) * RANGES.radius, z);
        uv.push(u, plain);
      }
      if (i) index.push(at - 2, at, at - 1, at - 1, at, at + 1);
    });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(index);
  return geometry;
}

// A shot's low mist on the far plain (mud-ground.js SLATE_LOOK, written each
// frame by slateCalmFor(), whose ground mist matches it at the ground line):
// below the ground line (view slope RANGE_MIST_SHAPE.floor) up to w of its
// colour (xyz, linear), thinning by `top` of view slope above it, the top
// wavering along the ring. Off (w 0) unless a shot asks for it.
export const RANGE_MIST = { value: { x: 0, y: 0, z: 0, w: 0 } };
export const RANGE_MIST_SHAPE = Object.freeze({ floor: -0.03, top: 0.016 });

// The strip over the plain's air. Drawn after the sky at the far plane, behind all that stands
// nearer, and blended over it by its cover, keeping the sky's depth layer (depth-layers.js):
// the strip, like the clouds, is display-referred, so the grade shows it as it is. The air
// below eye level is the scene's light, with the drifting mist (MIST_RANGES) and the shot's own
// over it, so it passes the shot's tone here (filmTone()) and meets the terrain's edge as graded.
const [LOW, HIGH] = RANGES.altitude;
function rangeMaterial(skyRadius) {
  return new ShaderMaterial({
    name: "EstateRanges",
    transparent: true,
    premultipliedAlpha: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    depthTest: true,
    depthWrite: false,
    side: FrontSide,
    uniforms: {
      uRanges: { value: null },
      uLand: { value: 0 },
      uTone: FILM_TONE_UNIFORM,
      uAir: HORIZON_AIR_UNIFORM,
      uMist: RANGE_MIST,
      uSea: OPEN_SEA,
      ...(mistOn ? MIST_UNIFORMS : {}),
    },
    vertexShader: `
varying vec3 vL;
varying vec2 vU;
varying float vH;
void main() {
vL=position; vU=uv;
vH=cameraPosition.y-modelMatrix[3].y;
gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);
gl_Position.z=gl_Position.w;
}`,
    fragmentShader: `
uniform sampler2D uRanges;
uniform float uLand, uSea;
uniform vec3 uAir;
uniform vec4 uMist;
varying vec3 vL;
varying vec2 vU;
varying float vH;
${mistOn ? `uniform mat4 projectionMatrix;\n${MIST_PARS}` : ""}
${FILM_SKY_GLSL}
${FILM_TONE_GLSL}
void main() {
float r=length(vL.xz), slope=vL.y/r, el=degrees(atan(slope));
vec3 d=normalize(vL), o=cameraPosition;
// The strip, its haze turned to the sky the page draws here (RANGES.tint), the ray cast onto
// the sky's shell.
vec4 land=texture2D(uRanges,vec2(vU.x,(${glslFloat(HIGH)}-el)/${glslFloat(HIGH - LOW)}));
land.rgb=mix(dot(land.rgb,vec3(.2126,.7152,.0722))*vec3(${RANGES.rim.map(glslFloat)}),land.rgb,smoothstep(0.,.5,land.a));
land*=uLand*smoothstep(${glslFloat(-RANGES.foot)},0.,el);
float b=dot(o,d), t=-b+sqrt(max(b*b-dot(o,o)+${glslFloat(skyRadius ** 2)},0.));
land.rgb*=mix(vec3(1.),filmSky((o.y+d.y*t)/${glslFloat(skyRadius)})/filmSky(max(d.y,0.)),${glslFloat(RANGES.tint)});
float along=atan(vL.z,vL.x),spray=uSea*${glslFloat(RANGES.spray[2])}*(1.-smoothstep(-.05,${glslFloat(RANGES.spray[0])}+${glslFloat(RANGES.spray[1])}*(.5+.3*sin(along*23.+.7)+.2*sin(along*61.+2.)),el));
land.rgb=mix(land.rgb,land.a*filmTone(uAir),spray);
vec4 shown=land;
if(slope<0.){
// The far plain's air (HORIZON_AIR), from the horizon's own at eye level to the terrain's edge
// (the ray's horizontal reach to its square).
vec2 hz=vL.xz/r, ah=max(abs(hz),1e-4), eq=(${glslFloat(TERRAIN_EDGE)}-hz/ah*o.xz)/ah;
vec3 c=mix(uAir,mix(vec3(dot(uAir,vec3(.2126,.7152,.0722))),uAir,${glslFloat(HORIZON_AIR.warmth)})*${glslFloat(HORIZON_AIR.edge)},smoothstep(0.,1.,-slope*min(eq.x,eq.y)/max(vH,.01)));
${MIST_RANGES}if(uMist.w>0.){float a=atan(vL.z,vL.x),wave=.5+.3*sin(a*17.+1.3)+.2*sin(a*41.+.4);
c=mix(c,mix(vec3(dot(uAir,vec3(.2126,.7152,.0722))),uAir,${glslFloat(HORIZON_AIR.warmth)})*${glslFloat(HORIZON_AIR.mist)},uMist.w*(1.-smoothstep(${glslFloat(RANGE_MIST_SHAPE.floor)},${glslFloat(RANGE_MIST_SHAPE.top)}*(.6+.8*wave),slope)));}
shown+=(1.-land.a)*mix(1.,vU.y,uSea)*vec4(filmTone(c),1.);}
gl_FragColor=shown;
}`,
  });
}

// The strip for a tier: requested once, within its limits and its time, through the sky
// plates' own loader (a chunk the opening already holds).
async function loadRanges(url, signal, { size: [width, height], bytes }) {
  const { loadCloudPlateTexture } = await import("./cloud-plate.js");
  const texture = await loadCloudPlateTexture(url, signal, {
    fetchImpl: (...request) => globalThis.fetch(...request),
    limits: { bytes, pixels: width * height },
  });
  texture.wrapS = ClampToEdgeWrapping;
  return texture;
}

// The baseline keeps the South Downs ring; film swaps in the ranges. The plain's air stands from
// the film's first frame; the strip is asked for only once the film is on and the scene has
// been revealed (setRevealed()), so nothing of it holds the opening. It lands at once on a tour
// cut or while the tour is not running, and fades in over RANGES.fade otherwise; until then, or
// if it fails, clean sky stands there. onStatus reports "loading", "ready" or "fallback".
export function createHillSilhouette({
  groundHeight,
  skyRadius = 130,
  tier = null,
  invalidate = () => {},
  onStatus = () => {},
  load = loadRanges,
  urls = RANGE_URLS,
  scheduleTimeout = setTimeout,
  cancelTimeout = clearTimeout,
  ...overrides
} = {}) {
  const baseline = {
    geometry: createHillGeometry({ groundHeight, ...overrides }),
    material: new MeshLambertMaterial({ color: HILL.color, side: DoubleSide }),
  };
  const strip = tier in RANGES.tiers ? tier : "balanced";
  const mesh = new Mesh(baseline.geometry, baseline.material);
  mesh.name = "hill-silhouette";
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  let disposed = false,
    active = false,
    revealed = false,
    film = null,
    texture = null,
    pending = null,
    abort = null;
  const release = (loaded) => {
    loaded?.dispose();
    loaded?.image?.close?.();
  };
  function request() {
    if (pending || disposed || !active || !revealed) return;
    onStatus("loading");
    abort = new AbortController();
    const { signal } = abort,
      timer = scheduleTimeout(() => abort.abort(), RANGES.timeout);
    pending = Promise.resolve()
      .then(() => load(urls[strip], signal, RANGES.tiers[strip]))
      .then((loaded) => {
        if (signal.aborted) {
          release(loaded);
          throw new Error("Ranges cancelled");
        }
        texture = film.material.uniforms.uRanges.value = loaded;
        onStatus("ready");
        invalidate();
      })
      .catch(() => {
        if (!disposed) onStatus("fallback");
      })
      .finally(() => cancelTimeout(timer));
  }
  return {
    mesh,
    lifecycleOrder: 24,
    // The request's promise (null until it is made), settled once the strip is here or failed.
    get ready() {
      return pending;
    },
    setFilmTreatment(next) {
      if (disposed) return false;
      active = Boolean(next);
      if (active)
        film ||= { geometry: createRangeGeometry(strip), material: rangeMaterial(skyRadius) };
      Object.assign(mesh, active ? film : baseline);
      // The ranges surround the camera, so their world bounds never apply.
      mesh.frustumCulled = !active;
      mesh.renderOrder = active ? RANGES.renderOrder : 0;
      request();
      return true;
    },
    setRevealed() {
      revealed = true;
      request();
    },
    update({ cut = false, still = false, deltaSeconds = 0 } = {}) {
      const land = film?.material.uniforms.uLand;
      if (!texture || land.value === 1) return;
      land.value = cut || still ? 1 : Math.min(1, land.value + deltaSeconds / RANGES.fade);
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      abort?.abort();
      mesh.removeFromParent();
      for (const part of [baseline, film]) {
        part?.geometry.dispose();
        part?.material.dispose();
      }
      release(texture);
      return true;
    },
  };
}
