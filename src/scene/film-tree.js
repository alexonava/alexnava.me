import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  RedFormat,
  RGFormat,
  ShaderMaterial,
  Texture,
  Vector3,
  Vector4,
} from "three";

// The film level's tree: the full-detail trunk, roots and limbs under light that was
// path-traced on the 12-million-point master for each shot by itself. The page asks for it
// only when the address does (?film=tree), after the scene has opened, and shows it from the
// next cut.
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
// in the scene, undrawn: the cameras, the ground and the reflections go on measuring it.
//
// It is a lazy chunk, so it takes what it shares with the scene's entry (the breeze and the
// tone) as `lib`, never by import (build.mjs fingerprintChunks()).
export const FILM_TREE = Object.freeze({
  // The curve the pictures were judged under: a shot's own tone never changes the wood.
  tone: Object.freeze([1.3, 1.7, 0.3]),
  // The master's height in its own units (the page's file stores 32767 for it).
  height: 27.709,
  timeoutMs: 60000,
  // The whole piece, the mesh and every picture (test/film-tree.test.mjs).
  budget: 9e6,
  // The order of the mesh file's shares, one a shot.
  shots: Object.freeze(["Portrait", "Lantern study", "Close-up", "Root and lantern"]),
});

// Each picture's numbers, as tools print them (see docs/ASSETS.md, "Film tree"): `top`, the
// light a full texel stands for; `red` and `blue`, the shares its colour runs between; `lens`, the
// way from a place on the wood (in tree heights) to the still, three rows of four; `gain`,
// the still's own exposure, trimmed
// until the wood's tones in the page read as the still's; `flame`, the flame picture's top and colour.
export const FILM_TREE_PICTURES = Object.freeze({
  Portrait: {
    file: "portrait",
    top: 1.8637,
    red: [0.1747, 0.6972],
    blue: [0.0499, 0.6033],
    // prettier-ignore
    lens: [-0.8670634, 0.01778272, -0.122352, 0.4531511, -0.07345392, -0.9298276, 0.2258096, 0.9799775, -0.09055357, 0.03427826, 0.2783768, 1.0],
  },
  "Lantern study": {
    file: "study",
    top: 0.6196,
    red: [0.2329, 0.68],
    blue: [0.0611, 0.5049],
    flame: [0.5257, 0.2071, 0.043],
    // prettier-ignore
    lens: [-0.434533, -0.06493603, 2.242159, 0.6496697, 0.7468268, -4.590177, 1.066579, 0.8958858, 1.19875, -0.08549254, 1.711993, 1.0],
  },
  "Close-up": {
    file: "close",
    top: 1.3234,
    red: [0.1881, 0.6203],
    blue: [0.1294, 0.5863],
    // prettier-ignore
    lens: [0.009189946, 0.1303365, 1.070097, 0.555629, 0.6458555, -1.148199, 0.3014533, 1.291191, 0.6975996, 0.2176919, 0.3256049, 1.0],
  },
  "Root and lantern": {
    file: "root",
    top: 0.4093,
    red: [0.206, 0.6847],
    blue: [0.0596, 0.5624],
    gain: 0.93,
    flame: [0.4151, 0.1611, 0.0338],
    // prettier-ignore
    lens: [-0.9258465, -0.06537831, 1.264114, 0.6019084, 0.2680081, -2.12438, 0.4642036, 0.8852966, 0.5244664, -0.1085375, 0.9084025, 1.0],
  },
});

const URLS =
  typeof __BABEL_FILM_TREE_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_FILM_TREE_URLS__)
    : new Proxy({}, { get: (_, name) => `/images/film/${String(name)}` });

// The page file (tools: pack2.py): 'FT02', the counts, then one deflated run of byte planes,
// every value the zigzagged difference from the one before it.
export async function decodeFilmTree(buffer, treeHeight = 22) {
  const head = new DataView(buffer);
  if (buffer.byteLength < 16 || head.getUint32(0, true) !== 0x32305446)
    throw new Error("Not a film tree file");
  const points = head.getUint32(4, true),
    triangles = head.getUint32(8, true),
    shots = head.getUint32(12, true);
  if (!points || !triangles || shots !== FILM_TREE.shots.length || points > 4e5 || triangles > 4e5)
    throw new Error("Film tree counts out of range");
  const stream = new Blob([new Uint8Array(buffer, 16)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length !== points * (10 + shots) + triangles * 9)
    throw new Error("Film tree file is cut short");
  let at = 0;
  const plane = (out, stride, offset, signed) => {
    const high = at + points;
    let value = 0;
    for (let i = 0; i < points; i++) {
      const z = raw[at + i] | (raw[high + i] << 8);
      value = (value + ((z >>> 1) ^ -(z & 1))) & 0xffff;
      out[i * stride + offset] = signed ? (value << 16) >> 16 : value;
    }
    at += 2 * points;
  };
  const place = new Float32Array(points * 3),
    uv = new Uint16Array(points * 2),
    unit = treeHeight / 32767;
  for (let k = 0; k < 3; k++) plane(place, 3, k, true);
  for (let k = 0; k < 2; k++) plane(uv, 2, k, false);
  for (let i = 0; i < place.length; i++) place[i] *= unit;
  const share = new Uint8Array(points * shots);
  for (let k = 0; k < shots; k++) {
    let value = 0;
    for (let i = 0; i < points; i++) {
      const z = raw[at + i];
      value = (value + ((z >>> 1) ^ -(z & 1))) & 0xff;
      share[i * shots + k] = value;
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
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(place, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2, true));
  geometry.setAttribute("share", new BufferAttribute(share, shots, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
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
#include <common>
void main(){
vUv=uv;
vec4 rest=vec4(position,1.);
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
uniform vec3 uFlame;
#include <common>
${filmRetoneGLSL(tone)}
void main(){
vec2 at=vStill.xy/vStill.z;
float s=smoothstep(0.,1.,vShare),y=mix(texture2D(tLight,vUv).r,texture2D(tStill,at).r,s);
vec2 h=uHue.xz+uHue.yw*mix(texture2D(tHue,vUv).rg,texture2D(tStillHue,at).rg,s);
vec3 hue=vec3(h.x,1.-h.x-h.y,h.y),light=hue*(uTop*y*y/dot(hue,vec3(.2126,.7152,.0722)));
#ifdef FLAME
float f=mix(texture2D(tFlame,vUv).r,texture2D(tStillFlame,at).r,s);
light+=uFlame*(f*f);
#endif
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
  const response = await fetch(URLS[name], { signal });
  if (!response.ok) throw new Error(`Film tree ${name}: ${response.status}`);
  return response;
}
async function picture(name, format, anisotropy, signal) {
  const image = await createImageBitmap(await (await get(name, signal)).blob(), {
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    }),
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

// `warm(object)` links a program ahead of its first frame. show(shot, tree) runs on a cut and
// returns whether the object drawn has changed.
export function createFilmTree({ renderer, lib, anisotropy = 8, warm, onError }) {
  const abort = new AbortController(),
    timer = setTimeout(() => abort.abort(), FILM_TREE.timeoutMs),
    textures = {},
    waiting = [];
  let mesh = null,
    linked = false,
    host = null,
    architecture = null,
    current = null,
    retired = false,
    disposed = false;
  const materials = [material(false, lib), material(true, lib)];
  const ready = (async () => {
    const geometry = await decodeFilmTree(
      await (await get("tree.bin", abort.signal)).arrayBuffer(),
      lib.treeHeight,
    );
    if (disposed) {
      geometry.dispose();
      return false;
    }
    mesh = new Mesh(geometry, materials[0]);
    mesh.name = "film-tree";
    mesh.castShadow = true;
    mesh.visible = false;
    // The cameras fit the page's own tree (directed-shots.js measureShotSteps()).
    mesh.userData.excludeFromShot = true;
    for (const [shot, { file, flame }] of Object.entries(FILM_TREE_PICTURES)) {
      const take = (kind, format) =>
        picture(`${file}-${kind}.webp`, format, anisotropy, abort.signal);
      const [still, stillHue, light, hue, stillGlow, glow] = await Promise.all([
        take("s", RedFormat),
        take("d", RGFormat),
        take("y", RedFormat),
        take("c", RGFormat),
        flame ? take("g", RedFormat) : null,
        flame ? take("f", RedFormat) : null,
      ]);
      const set = [still, stillHue, light, hue, stillGlow, glow].filter(Boolean);
      if (disposed) {
        set.forEach((texture) => texture.dispose());
        return false;
      }
      waiting.push(...set);
      textures[shot] = { still, stillHue, stillGlow, light, hue, glow };
    }
    for (const entry of materials) {
      mesh.material = entry;
      await warm?.(mesh);
    }
    linked = !retired;
    return linked;
  })()
    .catch((error) => {
      if (!disposed) onError?.(error);
      return false;
    })
    .finally(() => clearTimeout(timer));
  function restore() {
    if (host) host.material.visible = true;
    if (mesh) mesh.visible = false;
    current = null;
  }
  // The decoded pictures are let go once the card has them (some 360 MB), so a lost context
  // cannot be filled again: the page's tree, which three.js restores, takes over for good.
  const canvas = renderer.domElement,
    lost = () => {
      restore();
      linked = false;
      retired = true;
    };
  canvas?.addEventListener?.("webglcontextlost", lost);
  return {
    ready,
    get shown() {
      return current;
    },
    show(shot, tree) {
      const own = tree?.root.getObjectByName("meshy-tree") ?? null,
        set = own && linked && !waiting.length ? textures[shot] : null;
      if (host && host !== own) {
        restore();
        mesh?.removeFromParent();
      }
      host = own;
      architecture = tree;
      if (!set) {
        const changed = current !== null;
        restore();
        return changed;
      }
      if (mesh.parent !== own) own.add(mesh);
      const numbers = FILM_TREE_PICTURES[shot],
        chosen = materials[set.glow ? 1 : 0],
        u = chosen.uniforms,
        { red, blue, top, lens, gain = 1, flame } = numbers,
        [exposure, contrast, mid] = FILM_TREE.tone;
      u.tLight.value = set.light;
      u.tHue.value = set.hue;
      u.tFlame.value = set.glow;
      u.tStill.value = set.still;
      u.tStillHue.value = set.stillHue;
      u.tStillFlame.value = set.stillGlow;
      u.uShot.value.fromArray(FILM_TREE.shots.map((name) => Number(name === shot)));
      // The lens reads places in tree heights, the mesh stands in the page's units.
      u.uLens.value.forEach((row, i) => {
        row.fromArray(lens, i * 4);
        row.set(row.x / lib.treeHeight, row.y / lib.treeHeight, row.z / lib.treeHeight, row.w);
      });
      u.uHue.value.set(red[0], red[1] - red[0], blue[0], blue[1] - blue[0]);
      u.uTop.value = top;
      u.uBaked.value.set(lib.exposure * exposure * gain, contrast, mid);
      mesh.material = chosen;
      mesh.userData.flame = flame ?? null;
      const changed = current === null;
      current = shot;
      mesh.visible = true;
      own.material.visible = false;
      return changed;
    },
    // Every frame: one picture goes to the card, or the flame flickers with the page's own.
    update() {
      const texture = waiting.shift();
      if (texture && !retired) {
        renderer.initTexture(texture);
        texture.image.close?.();
      }
      const flame = current && mesh.userData.flame;
      if (flame)
        materials[1].uniforms.uFlame.value
          .fromArray(flame)
          .multiplyScalar(architecture?.lanternFlicker ?? 1);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      canvas?.removeEventListener?.("webglcontextlost", lost);
      restore();
      mesh?.removeFromParent();
      mesh?.geometry.dispose();
      materials.forEach((entry) => entry.dispose());
      for (const set of Object.values(textures))
        for (const texture of Object.values(set)) texture?.dispose();
    },
  };
}
