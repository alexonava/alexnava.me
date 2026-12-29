import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  RedFormat,
  RGFormat,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  Texture,
  Vector3,
  Vector4,
} from "three";

// The film level's tree: the full-detail trunk, roots and limbs under light that was
// path-traced on the 12-million-point master for each shot by itself. It loads by the film's one
// rule (film-switch.js), a piece at a time: the mesh with the pictures of the first shot that
// needs it, then each other shot's pictures as that shot comes near. It takes over on a cut, and
// only in a shot whose own pictures are all here; anywhere else the page's tree stands.
//
// Two pictures make each shot. `still` is the shot itself, path-traced through its own lens at
// the middle of its move and laid back onto the wood through that lens (`lens`), so the page
// shows the still's own cracks at the still's own sharpness. `light` is the same light baked
// onto the mesh: it takes over where that lens could not see the wood (behind a limb, round an
// edge). Each point carries its share of the still for every shot, so one passes into the other.
//
// The wood takes no live light. Each shot's picture already holds the sun with its shadows,
// the sky, the sand's bounce and the wood's own colour, so the picture is drawn as it is.
// Nothing is laid over it either: the scene's haze and ground mist filled the cracks and took
// a quarter of the relief the pictures hold, so the wood stands clear of both.
// The lantern's flame is a picture of its own, so it still flickers. The page's tree stays
// in the scene, undrawn: the cameras and the ground go on measuring it. The wet plain takes its
// reflection from this tree too (`mirror`, in the place of plain-ground.js's own sheet).
//
// It is a lazy chunk, so it takes what it shares with the scene's entry (the breeze and the
// tone) as `lib`, never by import (build.mjs fingerprintChunks()).
export const FILM_TREE = Object.freeze({
  // The curve the pictures were judged under: a shot's own tone never changes the wood.
  tone: Object.freeze([1.3, 1.7, 0.3]),
  // The master's height in its own units (the page's file stores 32767 for it).
  height: 27.709,
  timeoutMs: 60000,
  // How much of a frame the unpacking may take, and how many numbers it does between looks at the
  // clock; how often a piece that fails is asked for.
  sliceMs: 4,
  step: 8192,
  tries: 2,
  // The whole piece, the mesh and every picture (test/film-tree.test.mjs).
  budget: 9e6,
  // How many shots share the mesh file (film-switch.js FILM_TREE_SHOTS, in its order).
  shares: 4,
});

// Each picture's numbers, as tools print them (see docs/ASSETS.md, "Film tree"): `top`, the
// light a full texel stands for; `red` and `blue`, the shares its colour runs between; `lens`, the
// way from a place on the wood (in tree heights) to the still, three rows of four; `gain`,
// the still's own exposure, trimmed
// until the wood's tones in the page read as the still's; `flame`, the flame picture's top and colour.
// Three fit it to the wet plain it stands on, and take no relief from the wood: `glow`, how many times
// brighter the lantern burns there than in the render, by channel (its light on the roots is the page's own); `sun`, the plain's warmer sun on the lit wood
// (a tint, at the wood's own brightness); `foot`, where the water stands (the page's height), how
// far the wood drinks it, and how much darker it is there.
// `front`: a shot's own front light (directed-shots.js `fill`, whose way it takes) falls on the page's tree but
// was not in the render: how many times the wood's own light it adds where it strikes square, how far it
// reaches round, and its tint on this wood.
export const FILM_TREE_PICTURES = Object.freeze({
  Portrait: {
    file: "portrait",
    top: 1.8637,
    red: [0.1747, 0.6972],
    blue: [0.0499, 0.6033],
    sun: [1.1, 1, 0.84],
    foot: [-6.265, 0.6, 0.45],
    // prettier-ignore
    lens: [-0.8670634, 0.01778272, -0.122352, 0.4531511, -0.07345392, -0.9298276, 0.2258096, 0.9799775, -0.09055357, 0.03427826, 0.2783768, 1.0],
  },
  "Lantern study": {
    file: "study",
    top: 0.6196,
    red: [0.2329, 0.68],
    blue: [0.0611, 0.5049],
    flame: [0.5257, 0.2071, 0.043],
    glow: [5.7, 6.4, 7],
    sun: [1.12, 1, 0.78],
    foot: [-6.23, 0.45, 0.45],
    // prettier-ignore
    lens: [-0.434533, -0.06493603, 2.242159, 0.6496697, 0.7468268, -4.590177, 1.066579, 0.8958858, 1.19875, -0.08549254, 1.711993, 1.0],
  },
  "Close-up": {
    file: "close",
    top: 1.155,
    red: [0.1892, 0.6291],
    blue: [0.1232, 0.5849],
    sun: [1.09, 1, 0.86],
    front: [0.74, 0.3, [1.02, 1, 0.74]],
    // prettier-ignore
    lens: [0.009189946, 0.1303365, 1.070097, 0.555629, 0.6458555, -1.148199, 0.3014533, 1.291191, 0.6975996, 0.2176919, 0.3256049, 1.0],
  },
  "Root and lantern": {
    file: "root",
    top: 0.4484,
    red: [0.2054, 0.6845],
    blue: [0.0596, 0.5629],
    gain: 0.93,
    flame: [0.4151, 0.1611, 0.0338],
    glow: [6.5, 7.4, 8.3],
    sun: [1.1, 1, 0.82],
    foot: [-6.38, 0.5, 0.45],
    // prettier-ignore
    lens: [-0.9258465, -0.06537831, 1.264114, 0.6019084, 0.2680081, -2.12438, 0.4642036, 0.8852966, 0.5244664, -0.1085375, 0.9084025, 1.0],
  },
});

// The same tree for a phone held upright (film-switch.js phoneFits()): its own stills and light, for
// the phone's own cameras. `azimuth` is the one they were made at: a shot framed from any other side
// would look past them, so there the page's tree stands.
export const FILM_TREE_PHONE_PICTURES = Object.freeze({
  Portrait: {
    file: "phone-portrait",
    azimuth: -52,
    top: 1.7334,
    red: [0.1895, 0.6966],
    blue: [0.0478, 0.5845],
    gain: 0.95,
    sun: [1.1, 1, 0.84],
    foot: [-6.265, 0.6, 0.45],
    // prettier-ignore
    lens: [-0.8124633, 0.006008057, -0.4376419, 0.5125896, -0.09688748, -0.9004374, 0.1240103, 0.9457512, -0.1691442, 0.01062619, 0.2164948, 1.0],
  },
  "Close-up": {
    file: "phone-close",
    azimuth: -155,
    top: 1.0954,
    red: [0.1924, 0.6246],
    blue: [0.1262, 0.5814],
    gain: 0.92,
    sun: [1.09, 1, 0.86],
    front: [0.74, 0.3, [1.02, 1, 0.74]],
    // prettier-ignore
    lens: [-0.3225994, 0.04734277, 1.287022, 0.4388371, 0.4108804, -1.044487, 0.1915967, 1.223952, 0.4621149, 0.09596507, 0.2154877, 1.0],
  },
});

// What a kind of visitor loads: the mesh file with its count of shots, their pictures, the plain's
// mirror sheet (a phone keeps the page's own), and whether every tree shot is among them, so that
// the page's tree can leave the card.
export const FILM_TREE_SETS = Object.freeze({
  film: Object.freeze({
    mesh: "tree.bin",
    shares: FILM_TREE.shares,
    mirror: "tree-mirror.webp",
    pictures: FILM_TREE_PICTURES,
    whole: true,
  }),
  phone: Object.freeze({
    mesh: "phone-tree.bin",
    shares: 2,
    mirror: null,
    pictures: FILM_TREE_PHONE_PICTURES,
    whole: false,
    // The phone's whole set, and how far (degrees) a shot may stand from where it was baked.
    budget: 1.75e6,
    turned: 3,
  }),
});

const URLS =
  typeof __BABEL_FILM_TREE_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_FILM_TREE_URLS__)
    : new Proxy({}, { get: (_, name) => `/images/film/${String(name)}` });

// The page file (tools: pack2.py): 'FT02', the counts, then one deflated run of byte planes,
// every value the zigzagged difference from the one before it. `wait` ends when the page can
// spare the next slice, and throws once nobody wants the tree.
export async function decodeFilmTree(
  buffer,
  treeHeight = 22,
  { wait = async () => {}, now = () => performance.now(), shares = FILM_TREE.shares } = {},
) {
  const head = new DataView(buffer);
  if (buffer.byteLength < 16 || head.getUint32(0, true) !== 0x32305446)
    throw new Error("Not a film tree file");
  const points = head.getUint32(4, true),
    triangles = head.getUint32(8, true),
    shots = head.getUint32(12, true);
  if (!points || !triangles || shots !== shares || points > 4e5 || triangles > 4e5)
    throw new Error("Film tree counts out of range");
  const stream = new Blob([new Uint8Array(buffer, 16)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length !== points * (10 + shots) + triangles * 9)
    throw new Error("Film tree file is cut short");
  const work = unpack(raw, points, triangles, shots, treeHeight / 32767);
  for (let until = 0; ;) {
    if (now() >= until) {
      await wait();
      until = now() + FILM_TREE.sliceMs;
    }
    const { done, value } = work.next();
    if (done) return value;
  }
}

function* unpack(raw, points, triangles, shots, unit) {
  let at = 0;
  const { step } = FILM_TREE,
    place = new Float32Array(points * 3),
    uv = new Uint16Array(points * 2),
    // Four to a point whatever the file holds: a card reads them by the whole word.
    room = FILM_TREE.shares,
    share = new Uint8Array(points * room),
    low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 5; k++) {
    const above = at + points;
    let value = 0;
    for (let i = 0; i < points; i++) {
      const z = raw[at + i] | (raw[above + i] << 8);
      value = (value + ((z >>> 1) ^ -(z & 1))) & 0xffff;
      if (k > 2) uv[i * 2 + k - 3] = value;
      else {
        const v = ((value << 16) >> 16) * unit;
        place[i * 3 + k] = v;
        if (v < low[k]) low[k] = v;
        if (v > high[k]) high[k] = v;
      }
      if (i % step === step - 1) yield;
    }
    at += 2 * points;
  }
  for (let k = 0; k < shots; k++) {
    let value = 0;
    for (let i = 0; i < points; i++) {
      const z = raw[at + i];
      value = (value + ((z >>> 1) ^ -(z & 1))) & 0xff;
      share[i * room + k] = value;
      if (i % step === step - 1) yield;
    }
    at += points;
  }
  const corners = triangles * 3,
    index = new Uint32Array(corners);
  let next = 0;
  for (let i = 0; i < corners; i++) {
    const z = raw[at + i] | (raw[at + corners + i] << 8) | (raw[at + 2 * corners + i] << 16),
      point = next - ((z >>> 1) ^ -(z & 1));
    if (point < 0 || point >= points) throw new Error("Film tree corner out of range");
    index[i] = point;
    if (point >= next) next = point + 1;
    if (i % step === step - 1) yield;
  }
  // The sphere three.js would otherwise measure in one go, about the box's middle.
  const middle = low.map((v, k) => (v + high[k]) / 2);
  let reach = 0;
  for (let i = 0; i < points; i++) {
    let square = 0;
    for (let k = 0; k < 3; k++) square += (place[i * 3 + k] - middle[k]) ** 2;
    if (square > reach) reach = square;
    if (i % step === step - 1) yield;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(place, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2, true));
  geometry.setAttribute("share", new BufferAttribute(share, room, true));
  geometry.setAttribute("face", new BufferAttribute(yield* faces(place, index, unit), 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.boundingSphere = new Sphere(new Vector3(...middle), Math.sqrt(reach));
  return geometry;
}

// Which way the wood faces, smooth over each place and across the seams of its pictures.
function* faces(place, index, unit) {
  const { step } = FILM_TREE,
    count = place.length / 3,
    first = new Uint32Array(count),
    seen = new Map(),
    sum = new Float32Array(place.length),
    face = new Int8Array(count * 4);
  for (let i = 0; i < count; i++) {
    // (Every coordinate is one of 65536 steps, so the three make one exact number.)
    const [x, y, z] = [0, 1, 2].map((k) => Math.round(place[i * 3 + k] / unit) + 32768),
      key = (x * 65536 + y) * 65536 + z;
    if (!seen.has(key)) seen.set(key, i);
    first[i] = seen.get(key);
    if (i % step === step - 1) yield;
  }
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3],
      ux = place[b] - place[a],
      uy = place[b + 1] - place[a + 1],
      uz = place[b + 2] - place[a + 2],
      vx = place[c] - place[a],
      vy = place[c + 1] - place[a + 1],
      vz = place[c + 2] - place[a + 2],
      way = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (let k = 0; k < 3; k++)
      for (let axis = 0; axis < 3; axis++) sum[first[index[i + k]] * 3 + axis] += way[axis];
    if (i % (step * 3) === 0) yield;
  }
  for (let i = 0; i < count; i++) {
    const at = first[i] * 3,
      long = Math.hypot(sum[at], sum[at + 1], sum[at + 2]) || 1;
    for (let k = 0; k < 3; k++) face[i * 4 + k] = Math.round((sum[at + k] / long) * 127);
    if (i % step === step - 1) yield;
  }
  return face;
}

const f4 = (v) => v.toFixed(4);

// The scene light that the shot's own curve shows exactly as the pictures' curve shows theirs
// (film-light.js FILM_TONE_GLSL, both ways round, on the luminance).
export function filmRetoneGLSL({ saturation, shade, balance }) {
  const kept = (l) =>
    `mix(${f4(shade.saturation)},${f4(saturation)},smoothstep(${f4(shade.from)},${f4(shade.to)},${l}))`;
  return `uniform vec4 uTone;
uniform vec3 uBaked;
vec3 filmRetone(vec3 x){const vec3 Y=vec3(.2126,.7152,.0722),B=vec3(${balance.map(f4).join(",")});
x=max(x*uBaked.x*B,0.);float l=max(dot(x,Y),1e-6),t=pow(l,uBaked.y);t/=t+uBaked.z;
float m=pow(uTone.z*t/max(1.-t,1e-4),1./uTone.y);
return max(vec3(m)*(1.+(x/l-1.)*${kept("l")}/${kept("m")}),0.)/B/uTone.x;}`;
}

// The still is laid on by where the wood stands at rest, before the breeze moves it.
const vertex = (sway) => `varying vec2 vUv;
varying vec3 vStill;
varying float vShare;
attribute vec4 share;
uniform vec4 uShot;
uniform vec4 uLens[3];
uniform vec4 babelBreeze;
attribute vec4 face;
varying float vHeight;
varying vec3 vFace;
#include <common>
void main(){
vFace=mat3(modelMatrix)*face.xyz;
vUv=uv;
vec4 rest=vec4(position,1.);
vHeight=(modelMatrix*rest).y;
vStill=vec3(dot(uLens[0],rest),dot(uLens[1],rest),dot(uLens[2],rest));
vShare=dot(share,uShot);
vec3 transformed=position;
${sway}
gl_Position=projectionMatrix*modelViewMatrix*vec4(transformed,1.);
}`;

const fragment = (tone) => `varying vec2 vUv;
varying vec3 vStill;
varying float vShare;
uniform sampler2D tLight,tHue,tFlame,tStill,tStillHue,tStillFlame;
uniform vec4 uHue;
uniform float uTop;
uniform vec3 uFlame,uSun,uFoot,uFront;
uniform vec4 uFrontWay;
varying vec3 vFace;
varying float vHeight;
#include <common>
${filmRetoneGLSL(tone)}
void main(){
vec2 at=vStill.xy/vStill.z;
float s=smoothstep(0.,1.,vShare),y=mix(texture2D(tLight,vUv).r,texture2D(tStill,at).r,s);
vec2 h=uHue.xz+uHue.yw*mix(texture2D(tHue,vUv).rg,texture2D(tStillHue,at).rg,s);
vec3 hue=vec3(h.x,1.-h.x-h.y,h.y),light=hue*(uTop*y*y/dot(hue,vec3(.2126,.7152,.0722)));
light*=mix(vec3(1.),uSun,smoothstep(.2,.6,y));
light*=1.+uFront*smoothstep(-uFrontWay.w,1.,dot(normalize(vFace),uFrontWay.xyz));
#ifdef FLAME
float f=mix(texture2D(tFlame,vUv).r,texture2D(tStillFlame,at).r,s);
light+=uFlame*(f*f);
#endif
light*=1.-uFoot.z*(1.-smoothstep(.15,1.,(vHeight-uFoot.x)/uFoot.y+.5*(y-.3)));
gl_FragColor=vec4(filmRetone(light),1.);
}`;

function material(flame, lib) {
  const made = new ShaderMaterial({
    name: flame ? "FilmTreeFlame" : "FilmTree",
    defines: flame ? { FLAME: 1 } : {},
    uniforms: {
      tLight: { value: null },
      tHue: { value: null },
      tFlame: { value: null },
      tStill: { value: null },
      tStillHue: { value: null },
      tStillFlame: { value: null },
      uShot: { value: new Vector4() },
      uLens: { value: [new Vector4(), new Vector4(), new Vector4()] },
      uHue: { value: new Vector4() },
      uTop: { value: 1 },
      uFlame: { value: new Vector3() },
      uSun: { value: new Vector3(1, 1, 1) },
      uFoot: { value: new Vector3(0, 1, 0) },
      uFront: { value: new Vector3() },
      uFrontWay: { value: new Vector4(0, 1, 0, 0) },
      uBaked: { value: new Vector3() },
    },
    vertexShader: vertex(lib.sway),
    fragmentShader: fragment(lib.tone),
  });
  Object.assign(made.uniforms, {
    babelBreeze: lib.breeze,
    uTone: lib.toneUniform,
  });
  return made;
}

async function get(name, signal) {
  const response = await fetch(URLS[name], { signal, priority: "low" });
  if (!response.ok) throw new Error(`Film tree ${name}: ${response.status}`);
  return response;
}
async function picture(name, format, anisotropy, signal) {
  const image = await (globalThis.BabelSite?.scene?.decodePicture ?? createImageBitmap)(
      await (await get(name, signal)).blob(),
      {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      },
    ),
    texture = new Texture(image);
  texture.format = format;
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.unpackAlignment = 1;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
function free(textures) {
  for (const texture of textures) {
    texture?.dispose();
    texture?.image?.close?.();
  }
}
// All of them, or the first failure once every one has ended, so nothing is left behind.
async function all(promises) {
  const ends = await Promise.allSettled(promises),
    failed = ends.find(({ status }) => status === "rejected");
  if (!failed) return ends.map(({ value }) => value);
  free(ends.map(({ value }) => value));
  throw failed.reason;
}

// `turn(job)` runs a piece when the film's others are done (film-switch.js filmTurn), `link(mesh)`
// links a program ahead of its first frame, `frame` is the page's next frame. near(shots) names
// the shot on screen and the next one; show(shot, tree) runs on a cut and returns whether the
// object drawn has changed. `onCard` is called before each thing that goes to the card.
export function createFilmTree({
  renderer,
  lib,
  set: {
    mesh: meshFile,
    shares,
    mirror: mirrorFile,
    pictures,
    whole,
    turned,
  } = FILM_TREE_SETS.film,
  anisotropy = 8,
  turn = (job) => job(),
  link = async () => true,
  frame = globalThis.requestAnimationFrame,
  onError,
  onLost = () => {},
  onCard = () => {},
}) {
  const sets = {},
    asked = {},
    pending = new Set(),
    materials = [false, true]
      .slice(0, Object.values(pictures).some(({ flame }) => flame) ? 2 : 1)
      .map((flame) => material(flame, lib));
  let mesh = null,
    mirror = null,
    host = null,
    architecture = null,
    current = null,
    // The page's own maps still to go back to the card, once its tree has left it.
    parted = [],
    abort = null,
    // How often the mesh all the shots share failed to come.
    meshFailed = 0,
    // Lost contexts so far, whether one is lost now, and how many there were as a piece began.
    losses = 0,
    away = false,
    began = 0,
    disposed = false;
  const gone = () => disposed || away || began !== losses;
  async function nextFrame() {
    if (frame) await new Promise((next) => frame(next));
    if (gone()) throw new Error("Film tree called off");
  }
  // One picture a frame goes to the card, and its decoded copy (some 360 MB in all) is let go.
  async function send(textures) {
    for (const texture of textures) {
      await nextFrame();
      onCard();
      const inStrips = globalThis.BabelSite?.scene?.sendPicture;
      if (inStrips) await inStrips(renderer, texture, () => !gone());
      else renderer.initTexture(texture);
      if (gone()) throw new Error("Film tree called off");
      texture.image?.close?.();
    }
  }
  async function takeMesh(signal, wait) {
    const file = await (await get(meshFile, signal)).arrayBuffer(),
      geometry = await decodeFilmTree(file, lib.treeHeight, { wait, shares }),
      sheets = mirrorFile ? [await picture(mirrorFile, RGBAFormat, 4, signal)] : [];
    try {
      await send(sheets);
    } catch (error) {
      free(sheets);
      throw error;
    }
    const made = new Mesh(geometry, materials[0]);
    made.name = "film-tree";
    made.castShadow = true;
    // The cameras fit the page's own tree (directed-shots.js measureShotSteps()).
    made.userData.excludeFromShot = true;
    for (const entry of materials) {
      made.material = entry;
      await link(made);
    }
    made.visible = false;
    if (gone()) {
      geometry.dispose();
      free(sheets);
      throw new Error("Film tree called off");
    }
    mesh = made;
    mirror = sheets[0] ?? null;
  }
  async function takeSet(shot, signal) {
    const { file, flame } = pictures[shot],
      take = (kind, format) => picture(`${file}-${kind}.webp`, format, anisotropy, signal),
      taken = await all([
        take("s", RedFormat),
        take("d", RGFormat),
        take("y", RedFormat),
        take("c", RGFormat),
        ...(flame ? [take("g", RedFormat), take("f", RedFormat)] : []),
      ]);
    try {
      await send(taken);
    } catch (error) {
      free(taken);
      throw error;
    }
    const [still, stillHue, light, hue, stillGlow = null, glow = null] = taken;
    sets[shot] = { still, stillHue, stillGlow, light, hue, glow };
  }
  async function piece(shot) {
    if (disposed || (!mesh && meshFailed >= FILM_TREE.tries)) return;
    began = losses;
    if (away) throw new Error("Film tree called off");
    const stop = (abort = new AbortController()),
      timer = setTimeout(() => stop.abort(), FILM_TREE.timeoutMs);
    try {
      // The time limit is the network's: a page in the background may unpack for minutes.
      if (!mesh) {
        try {
          await takeMesh(stop.signal, nextFrame);
        } catch (error) {
          if (!gone()) meshFailed++;
          throw error;
        }
      }
      await takeSet(shot, stop.signal);
    } finally {
      clearTimeout(timer);
      if (abort === stop) abort = null;
    }
  }
  const faced = (shot, azimuth) =>
    turned === undefined || Math.abs(pictures[shot]?.azimuth - azimuth) <= turned;
  function restore() {
    if (host) host.layers.enable(0);
    if (mesh) mesh.visible = false;
    current = null;
  }
  // The page's tree with nothing left to draw gives its maps and its mesh's copy on the card back.
  // Their sources stay, so three.js puts them there again whenever it is drawn after all; giveBack()
  // sends the maps ahead.
  function part() {
    if (!whole || lib.shots.some((shot) => !sets[shot])) return;
    parted = unload();
  }
  function unload() {
    const maps = mapsOf(host.material);
    for (const map of maps) map.dispose();
    host.geometry.dispose();
    return maps;
  }
  function letGo() {
    restore();
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    free([mirror, ...Object.values(sets).flatMap(Object.values)]);
    mesh = mirror = null;
    // Nor may a program's link send one of them to the card again.
    for (const { uniforms } of materials)
      for (const uniform of Object.values(uniforms))
        if (uniform.value?.isTexture) uniform.value = null;
    parted = [];
  }
  // The decoded pictures are gone once the card has them, so what a lost context held cannot be
  // sent again: the page's tree, which three.js restores, stands until near() has asked for the
  // pieces once more.
  const canvas = renderer.domElement,
    lost = () => {
      losses++;
      away = true;
      abort?.abort();
      letGo();
      for (const shot of Object.keys(sets)) {
        delete sets[shot];
        asked[shot] = 0;
      }
      onLost();
      // part() may let the page's tree go in the next context: this one's copy goes with it.
      if (host) unload();
    },
    found = () => (away = false);
  canvas?.addEventListener?.("webglcontextlost", lost);
  canvas?.addEventListener?.("webglcontextrestored", found);
  return {
    get shown() {
      return current;
    },
    // Which shots it can stand in now.
    get shots() {
      return Object.keys(sets);
    },
    // What the wet plain mirrors in the shot on screen; null: the page's own sheet.
    get mirror() {
      return current ? mirror : null;
    },
    near(shots) {
      for (const shot of shots) {
        if (disposed || away || !lib.shots.includes(shot) || sets[shot] || pending.has(shot))
          continue;
        if ((asked[shot] ?? 0) >= FILM_TREE.tries || (!mesh && meshFailed >= FILM_TREE.tries))
          continue;
        asked[shot] = (asked[shot] ?? 0) + 1;
        pending.add(shot);
        Promise.resolve(turn(() => piece(shot), true))
          .catch((error) => {
            // One a lost context broke off is no failure.
            if (gone()) asked[shot]--;
            else onError?.(error, shot);
          })
          .finally(() => pending.delete(shot));
      }
    },
    // `azimuth`: the side the shot is framed from now, for a set that was baked for one.
    show(shot, tree, fill = null, azimuth = null) {
      const own = tree?.root.getObjectByName("meshy-tree") ?? null,
        set = own && mesh && !disposed && faced(shot, azimuth) ? sets[shot] : null;
      if (host && host !== own) {
        restore();
        mesh?.removeFromParent();
        parted = [];
      }
      host = own;
      architecture = tree;
      if (!set) {
        const changed = current !== null;
        restore();
        parted = [];
        return changed;
      }
      if (current === null) onCard();
      if (mesh.parent !== own) own.add(mesh);
      const numbers = pictures[shot],
        chosen = materials[set.glow ? 1 : 0],
        u = chosen.uniforms,
        { red, blue, top, lens, gain = 1, flame, glow, sun, foot = [0, 1, 0], front } = numbers,
        way = front && fill?.at,
        [exposure, contrast, mid] = FILM_TREE.tone;
      u.tLight.value = set.light;
      u.tHue.value = set.hue;
      u.tFlame.value = set.glow;
      u.tStill.value = set.still;
      u.tStillHue.value = set.stillHue;
      u.tStillFlame.value = set.stillGlow;
      u.uShot.value.set(...[0, 1, 2, 3].map((k) => Number(lib.shots[k] === shot)));
      // The lens reads places in tree heights, the mesh stands in the page's units.
      u.uLens.value.forEach((row, i) => {
        row.fromArray(lens, i * 4);
        row.set(row.x / lib.treeHeight, row.y / lib.treeHeight, row.z / lib.treeHeight, row.w);
      });
      u.uHue.value.set(red[0], red[1] - red[0], blue[0], blue[1] - blue[0]);
      u.uTop.value = top;
      u.uSun.value.fromArray(luminance(sun));
      u.uFoot.value.fromArray(foot);
      u.uFront.value
        .fromArray(way ? luminance(front[2]) : [0, 0, 0])
        .multiplyScalar(front?.[0] ?? 0);
      if (way) {
        const long = Math.hypot(...way);
        u.uFrontWay.value.set(...way.map((v) => v / long), front[1]);
      }
      u.uBaked.value.set(lib.exposure * exposure * gain, contrast, mid);
      mesh.material = chosen;
      mesh.userData.flame = flame?.map((v, k) => v * glow[k]) ?? null;
      const changed = current === null;
      current = shot;
      mesh.visible = true;
      // Off every layer the page's tree is skipped by each pass, its shadow's too, and its mesh is
      // not sent to the card; what hangs under it (this tree) is still drawn.
      own.layers.disableAll();
      part();
      return changed;
    },
    // A page that is about to draw its own tree (the walk) gets its maps ahead of it, one a call.
    giveBack() {
      const map = parted.shift();
      if (map) renderer.initTexture(map);
    },
    // Every frame: the flame flickers with the page's own.
    update() {
      const flame = current && mesh.userData.flame;
      if (flame)
        materials[1].uniforms.uFlame.value
          .fromArray(flame)
          .multiplyScalar(architecture?.lanternFlicker ?? 1);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort?.abort();
      canvas?.removeEventListener?.("webglcontextlost", lost);
      canvas?.removeEventListener?.("webglcontextrestored", found);
      letGo();
      materials.forEach((entry) => entry.dispose());
    },
  };
}
// A tint that leaves the luminance of white as it is.
const luminance = ([r, g, b]) => [r, g, b].map((v) => v / (0.2126 * r + 0.7152 * g + 0.0722 * b));
const mapsOf = (material) => [
  ...new Set(Object.values(material).filter((value) => value?.isTexture)),
];
