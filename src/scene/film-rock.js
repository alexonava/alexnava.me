import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  ShaderMaterial,
  Texture,
} from "three";

// The film's five sea stacks (?film=rock): two meshes cut from our own sculpt, and the
// light that leaves the full sculpt for the lens, path-traced and laid on them, once
// for the low sun of The broken coast and once for the higher sun of the bay's shots.
// The maps hold light, not colour: nothing in the page lights this stone again.
const NAMES = ["rock-hero", "rock-side"],
  LIGHTS = ["coast", "day"],
  urls =
    typeof __BABEL_FILM_URLS__ !== "undefined"
      ? JSON.parse(__BABEL_FILM_URLS__)
      : new Proxy({}, { get: (_, file) => `/images/film/${String(file)}` });
export const FILM_ROCK = Object.freeze({
  timeoutMs: 30000,
  maxBytes: Object.freeze({ mesh: 560 * 1024, light: 1700 * 1024, shore: 48 * 1024 }),
  // A stored value s is light knee*s*s/(1-s*s): fine steps in the shade, room for the sun.
  knee: 0.15,
  // The target was graded at this contrast, the shot at the other; the stone alone makes
  // up the difference, about the shot's exposure (film-light.js).
  contrast: Object.freeze([1.9, 1.75]),
  exposure: 0.549,
  // The key's height that parts the two suns.
  low: Object.freeze([0.14, 0.18]),
  // The thin air of the target: per foot, the salt mist's strength and height, and colour.
  // A little thinner and darker than the picture's own, by as much as the page's bloom
  // (postprocess.js) lays over the stone, so the cracks keep the target's depth.
  air: Object.freeze([0.0074, 0.034, 2.6]),
  airColour: Object.freeze([0.376, 0.241, 0.214]),
  airSun: Object.freeze([0.09, 0.038, 0.007]),
  // How much of it clears off the wet foot, and up to what height.
  airFoot: Object.freeze([0.7, 1.6]),
  // The maps are read a little sharper than their footprint on the face, and a little
  // softer where it turns edge-on, so the sunlit crests never sparkle.
  sharpen: Object.freeze([0.4, -0.5]),
  // The bay's higher sun: its shade warmed and lifted to the pale stone of the coast's.
  dayTint: Object.freeze([1.58, 1.43, 1.06]),
  // Its sunlit faces: gain, and from what light up they are eased by what power, which
  // keeps the stone's relief in the sun at the page's exposure there.
  daySun: Object.freeze([1.45, 0.34, -0.42]),
});

// The mesh file (docs/ASSETS.md): a 40-byte header ("CRK1", points, faces, unpacked
// bytes, the box's corners), then one raw deflate stream of byte planes: indices counted
// back from the highest used so far, then x, y, z, u and v as differences.
export async function unpackFilmRock(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 40 || view.getUint32(0, true) !== 0x314b5243)
    throw new Error("Film rock header");
  const points = view.getUint32(4, true),
    faces = view.getUint32(8, true),
    size = view.getUint32(12, true),
    box = Array.from({ length: 6 }, (_, i) => view.getFloat32(16 + i * 4, true));
  if (points > 65535 || faces > 65535 || size !== faces * 6 + points * 10)
    throw new Error("Film rock size");
  const stream = new Blob([new Uint8Array(buffer, 40)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length !== size) throw new Error("Film rock stream");
  let at = 0;
  const plane = (count, take) => {
    for (let i = 0; i < count; i++) take(i, raw[at + i] | (raw[at + count + i] << 8));
    at += count * 2;
  };
  const index = new Uint16Array(faces * 3),
    position = new Float32Array(points * 3),
    uv = new Uint16Array(points * 2);
  let next = 0;
  plane(index.length, (i, code) => {
    index[i] = next - code;
    if (!code) next++;
  });
  for (let axis = 0; axis < 5; axis++) {
    let value = 0;
    const span = (box[axis + 3] - box[axis]) / 65535;
    plane(points, (i, code) => {
      value = (value + ((code >> 1) ^ -(code & 1))) & 65535;
      if (axis < 3) position[i * 3 + axis] = box[axis] + value * span;
      else uv[i * 2 + axis - 3] = value;
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(placeNormals(position, index), 3, true));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// Smooth normals over each place, summed across the charts' seams (the maps hold the
// stone's own relief; these only tell how nearly edge-on a face stands to the lens).
function placeNormals(position, index) {
  const sum = new Float32Array(position.length),
    packed = new Int8Array(position.length),
    places = new Map(),
    first = new Uint16Array(position.length / 3);
  for (let i = 0; i < first.length; i++) {
    const key = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
    if (!places.has(key)) places.set(key, i);
    first[i] = places.get(key);
  }
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3],
      ux = position[b] - position[a],
      uy = position[b + 1] - position[a + 1],
      uz = position[b + 2] - position[a + 2],
      vx = position[c] - position[a],
      vy = position[c + 1] - position[a + 1],
      vz = position[c + 2] - position[a + 2];
    for (let k = 0; k < 3; k++) {
      const at = first[index[t + k]] * 3;
      sum[at] += uy * vz - uz * vy;
      sum[at + 1] += uz * vx - ux * vz;
      sum[at + 2] += ux * vy - uy * vx;
    }
  }
  for (let i = 0; i < first.length; i++) {
    const at = first[i] * 3,
      length = Math.hypot(sum[at], sum[at + 1], sum[at + 2]) || 1;
    for (let k = 0; k < 3; k++) packed[i * 3 + k] = Math.round((sum[at + k] / length) * 127);
  }
  return packed;
}

const glsl = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(5))),
  vec = (values) => `vec3(${values.map(glsl).join(",")})`;

// pars: the page's text guard, mist, noise, coast, swell and spray GLSL (ocean.js lends
// them, so this chunk restates none); weather: the bay shots' mist at a point.
export function filmRockFragment({ pars, weather }) {
  const {
    knee,
    contrast,
    exposure,
    low,
    air,
    airColour,
    airSun,
    airFoot,
    sharpen,
    dayTint,
    daySun,
  } = FILM_ROCK;
  return `#define SEA_PI 3.1415927
uniform sampler2D filmCoast, filmDay;
uniform float seaTime;
uniform vec4 uMist, babelFlash;
uniform mat4 projectionMatrix;
varying vec3 vW, vN;
varying vec2 vRockUv;
varying vec4 vSlateClip;
varying float vSeaY;
${pars}
void main(){
float day=smoothstep(${glsl(low[0])},${glsl(low[1])},seaKey.y),b=slateBehindText();
vec3 v=vW-cameraPosition;float l=length(v);v/=l;
float edge=1.-abs(dot(normalize(vN),v)),bias=mix(${glsl(sharpen[1])},${glsl(sharpen[0])},smoothstep(.62,.95,edge));
vec3 s=day>.5?texture2D(filmDay,vRockUv,bias).rgb:texture2D(filmCoast,vRockUv,bias).rgb;
s*=s;vec3 c=${glsl(knee)}*s/max(1.-s,.02);
// The swell wets the foot as it rises and drains back between crests: the baked foot is
// the tide's own damp, this the water's last reach.
float hs=vW.y-vSeaY;
if(hs<4.){vec2 sg=seaSurge(vW.xz);float run=.55+1.5*max(sg.x,0.)*smoothstep(0.,.5,sg.y)*exp(-max(sg.y-.6,0.)/2.6);
float line=run+.5*(seaNoise(vec2(vW.x*1.9+vW.z*1.3,vW.y*.7))-.5)+.22*(seaNoise(vec2(vW.x*6.1-vW.z*4.7,vW.y*2.3))-.5);
c*=1.-.34*(1.-smoothstep(line-.12,line+.16,hs));}
c*=1.+babelFlash.x*(1.-b)*2.5;
if(day<.5){
// The target's grade, then its air: both from the light the picture was made in.
c*=pow(max(dot(c,vec3(.2126,.7152,.0722))*${glsl(exposure)},1e-4),${glsl(contrast[0] / contrast[1] - 1)});
float y0=max(cameraPosition.y-vSeaY,0.),y1=max(hs,0.),dy=y0-y1;dy=abs(dy)<.05?.05:dy;
float tau=l*${glsl(air[0])}+${glsl(air[1] * air[2])}*l*(exp(-y1/${glsl(air[2])})-exp(-y0/${glsl(air[2])}))/dy;
tau*=1.-${glsl(airFoot[0])}*exp(-y1*y1/${glsl(airFoot[1] ** 2)});
c=mix(c,${vec(airColour)}+${vec(airSun)}*pow(max(dot(v,seaKey),0.),40.),1.-exp(-tau));
}else{
float lit=dot(c,vec3(.2126,.7152,.0722));
c=c*mix(${vec(dayTint)},vec3(${glsl(daySun[0])}),smoothstep(.35,.9,lit))*pow(max(lit/${glsl(daySun[1])},1.),${glsl(daySun[2])})+${vec([0.012, 0.0095, 0.0085])};
${weather}
}
gl_FragColor=vec4(c,LAYER);
}`;
}

async function bytes(url, { signal, maxBytes, fetcher = globalThis.fetch }) {
  const response = await fetcher(url, { signal, priority: "low" });
  if (!response.ok) throw new Error("Film rock response");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error("Film rock too large");
  return buffer;
}
export function filmTexture(image, { mipmaps = true, anisotropy = 8 } = {}) {
  const map = new Texture(image);
  map.colorSpace = NoColorSpace;
  map.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = mipmaps;
  map.flipY = false;
  map.anisotropy = mipmaps ? anisotropy : 1;
  map.needsUpdate = true;
  return map;
}
// Everything the stacks need, or nothing: a part that fails fails the whole load.
// loadImage: the coast's bounded picture loader (coast-detail.js), lent by the owner: a
// lazy chunk that imported it would split it from the terrain's.
export async function loadFilmRock({ tier = "high", signal, fetcher, loadImage } = {}) {
  const { maxBytes } = FILM_ROCK,
    end = tier === "high" ? "" : "-1024",
    options = { signal, ...(fetcher ? { fetcher } : {}) },
    picture = (name, limit) =>
      loadImage(urls[name], { ...options, maxBytes: limit, orientation: "from-image" });
  const made = [];
  try {
    const parts = await Promise.all([
      ...NAMES.map(async (name) => {
        const [geometry, ...lights] = await Promise.all([
          bytes(urls[`${name}.bin`], { ...options, maxBytes: maxBytes.mesh }).then(unpackFilmRock),
          ...LIGHTS.map((light) => picture(`${name}-${light}${end}.webp`, maxBytes.light)),
        ]);
        const maps = lights.map((image) => filmTexture(image));
        made.push(geometry, ...maps);
        return { geometry, coast: maps[0], day: maps[1] };
      }),
      picture("rock-shore.webp", maxBytes.shore).then((image) => {
        const map = filmTexture(image, { mipmaps: false });
        made.push(map);
        return map;
      }),
    ]);
    const shore = parts.pop();
    return { stones: parts, shore };
  } catch (error) {
    for (const part of made) {
      part.dispose();
      part.image?.close?.();
    }
    throw error;
  }
}

// The stacks' owner. It loads at low priority once the opening is revealed, sends its
// maps to the card one a frame, and stands from the next unseen tour cut on, in the
// coast's own shots alone: its light belongs to their suns. The page's stacks stand
// everywhere else, before it is here, and for good if it fails.
export function createFilmRock({
  tier = "high",
  uniforms,
  glsl: lent,
  layer,
  mood,
  parent,
  stand,
  rendering,
  light = () => () => {},
  onLand = () => {},
  onLeave = () => {},
  loadImage,
  load = loadFilmRock,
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
    last = null;
  const meshes = [],
    shown = () => landed && active && mood.value > 0.5,
    kept = stand.visible;
  // Read as the frame is drawn, by the shadow's pass too, so a cut never shows one frame
  // of the other stone.
  Object.defineProperty(stand, "visible", {
    configurable: true,
    enumerable: true,
    get: () => kept && !shown(),
    set() {},
  });
  function stoneMesh({ geometry, coast, day }, k) {
    const material = new ShaderMaterial({
      name: "FilmRock",
      uniforms: { ...uniforms, filmCoast: { value: coast }, filmDay: { value: day } },
      vertexShader: `varying vec3 vW, vN;
varying vec2 vRockUv;
varying vec4 vSlateClip;
varying float vSeaY;
void main(){
vec4 w=modelMatrix*vec4(position,1.);
vW=w.xyz;vN=mat3(modelMatrix)*normal;vRockUv=uv;vSeaY=modelMatrix[3].y+${glsl(lent.level)};
gl_Position=projectionMatrix*viewMatrix*w;
vSlateClip=gl_Position;
}`,
      fragmentShader: filmRockFragment(lent).replace("LAYER", layer),
      extensions: { derivatives: true },
    });
    const mesh = new Mesh(geometry, material);
    mesh.name = `film-${NAMES[k]}`;
    mesh.castShadow = true;
    mesh.onBeforeRender = light(material);
    Object.defineProperty(mesh, "visible", {
      configurable: true,
      enumerable: true,
      get: shown,
      set() {},
    });
    return mesh;
  }
  function start() {
    if (disposed || !active || !revealed || pending || owned || tries >= 2) return;
    tries++;
    status = "loading";
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), FILM_ROCK.timeoutMs),
      current = (pending = { abort });
    load({ tier, signal: abort.signal, loadImage })
      .then(async (rock) => {
        for (const map of [...rock.stones.flatMap(({ coast, day }) => [coast, day]), rock.shore]) {
          if (pending !== current || disposed) return release(rock);
          rendering?.renderer?.initTexture?.(map);
          if (frame) await new Promise((next) => frame(next));
        }
        if (pending !== current || disposed) return release(rock);
        owned = rock;
        status = "ready";
      })
      .catch(() => {
        if (pending === current) status = "failed";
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
    meshes,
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
      if (landed || disposed || !active || !owned || (running && !cut && !jumped)) return false;
      owned.stones.forEach((stone, k) => meshes.push(stoneMesh(stone, k)));
      parent.add(...meshes);
      landed = true;
      status = "landed";
      onLand(owned);
      rendering?.invalidateShadows?.();
      return true;
    },
    dispose() {
      disposed = true;
      pending?.abort.abort();
      pending = null;
      for (const mesh of meshes.splice(0)) {
        mesh.removeFromParent();
        mesh.material.dispose();
      }
      if (landed) onLeave();
      if (owned) release(owned);
      owned = null;
      landed = false;
    },
  };
}
function release({ stones, shore }) {
  for (const { geometry, coast, day } of stones) {
    geometry.dispose();
    for (const map of [coast, day]) {
      map.dispose();
      map.image?.close?.();
    }
  }
  shore.dispose();
  shore.image?.close?.();
}
