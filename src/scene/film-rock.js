import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LinearFilter,
  Mesh,
  NoColorSpace,
  ShaderMaterial,
  Texture,
} from "three";
import { inSlices, packLight, packsBlocks } from "./film-pack.js";

// The film's five sea stacks (?film=rock): two meshes cut from our own sculpt, and the
// light that leaves the full sculpt for the lens, path-traced and laid on them, once
// for the low sun of The broken coast and once for the higher sun of the bay's shots.
// Nothing in the page lights this stone again. Each light is two pictures: how much of
// it there is, at full size, and its hue at half: a crest one pixel wide in the sun keeps
// its true colour against the shade beside it. The card holds them packed (film-pack.js).
const NAMES = ["rock-hero", "rock-side"],
  LIGHTS = ["coast", "day"],
  urls =
    typeof __BABEL_FILM_ROCK_URLS__ !== "undefined"
      ? JSON.parse(__BABEL_FILM_ROCK_URLS__)
      : new Proxy({}, { get: (_, file) => `/images/film/${String(file)}` });
export const FILM_ROCK = Object.freeze({
  timeoutMs: 30000,
  linkMs: 60000,
  // How long unpacking one mesh may hold a frame (the two unpack side by side).
  sliceMs: 2,
  maxBytes: Object.freeze({
    mesh: 560 * 1024,
    light: 1900 * 1024,
    hue: 260 * 1024,
    shore: 160 * 1024,
  }),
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
  // The band the tide keeps wet: how high it stands over the mean water, how far its torn upper
  // edge strays, and how much light it swallows, under the low sun and the bay's: less where it
  // looks up or the sun itself strikes it, for a wet stone shines there.
  band: Object.freeze([0.8, 0.5, 0.78, 0.55]),
  // The low blocks at the hero's foot (x, z, radius), how much of that band they are spared, and how
  // much more light their shaded sides take.
  blocks: Object.freeze([113.2, 116.2, 2.6, 0.5, 2.6]),
  // The smaller of them, before the other (x, z, radius), spared nothing: it stands in shade by this
  // much, wet to its top, under the thin line of sun its upper edge catches.
  second: Object.freeze([112.2, 114.9, 1.3, 0.25]),
  // Over the fault alone, beside the cliff's violet shade: a tint for the stone's shade and one for what the
  // sun strikes (each keeps its luminance), and the light between which one passes into the other.
  over: Object.freeze(
    [
      [0.92, 1, 1.45],
      [1.09, 0.985, 0.8],
      [0.17, 0.42],
    ].map(Object.freeze),
  ),
  // Its piece of the mesh (feet in the mesh): its middle, how far its points lie from it and under what height,
  // its half size, how much of a ball it becomes, and what is left of its height.
  cube: Object.freeze({
    at: Object.freeze([112.15, -12.35, 114.95]),
    reach: 1.1,
    low: -11.4,
    size: Object.freeze([0.75, 0.85, 0.65]),
    round: 0.85,
    rise: 0.5,
  }),
  // The maps are read a little sharper than their footprint on the face, and a little
  // softer where it turns edge-on, so the sunlit crests never sparkle.
  sharpen: Object.freeze([0.4, -0.5]),
});

// The mesh file (docs/ASSETS.md): a 40-byte header ("CRK1", points, faces, unpacked
// bytes, the box's corners), then one raw deflate stream of byte planes: indices counted
// back from the highest used so far, then x, y, z, u and v as differences. wait, now: inSlices().
export async function unpackFilmRock(buffer, { wait = async () => {}, now } = {}) {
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
  const { sliceMs } = FILM_ROCK;
  return inSlices(unpack(raw, points, faces, box), { wait, now, sliceMs });
}

// How many points or corners a step takes.
const STEP = 2000;
function* unpack(raw, points, faces, box) {
  let at = 0;
  function* plane(count, take) {
    for (let i = 0; i < count; i++) {
      take(i, raw[at + i] | (raw[at + count + i] << 8));
      if (i % STEP === STEP - 1) yield;
    }
    at += count * 2;
  }
  const index = new Uint16Array(faces * 3),
    position = new Float32Array(points * 3),
    uv = new Uint16Array(points * 2);
  let next = 0;
  yield* plane(index.length, (i, code) => {
    index[i] = next - code;
    if (!code) next++;
  });
  for (let axis = 0; axis < 5; axis++) {
    let value = 0;
    const span = (box[axis + 3] - box[axis]) / 65535;
    yield* plane(points, (i, code) => {
      value = (value + ((code >> 1) ^ -(code & 1))) & 65535;
      if (axis < 3) position[i * 3 + axis] = box[axis] + value * span;
      else uv[i * 2 + axis - 3] = value;
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  chipBlock(geometry);
  geometry.setAttribute(
    "normal",
    new BufferAttribute(yield* placeNormals(position, index), 3, true),
  );
  geometry.setAttribute("uv", new BufferAttribute(uv, 2, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// Smooth normals over each place, summed across the charts' seams (the maps hold the
// stone's own relief; these only tell how nearly edge-on a face stands to the lens).
function* placeNormals(position, index) {
  const sum = new Float32Array(position.length),
    packed = new Int8Array(position.length),
    places = new Map(),
    first = new Uint16Array(position.length / 3);
  for (let i = 0; i < first.length; i++) {
    const key = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
    if (!places.has(key)) places.set(key, i);
    first[i] = places.get(key);
    if (i % STEP === STEP - 1) yield;
  }
  for (let t = 0; t < index.length; t += 3) {
    if (t % (STEP * 3) === 0) yield;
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
    if (i % STEP === STEP - 1) yield;
  }
  return packed;
}

const glsl = (value) => (Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(5))),
  vec2 = ([x, z]) => `vec2(${glsl(x)},${glsl(z)})`,
  vec = (values) => `vec3(${values.map(glsl).join(",")})`,
  // A tint that leaves the luminance of white as it is.
  even = ([r, g, b]) => vec([r, g, b].map((v) => v / (0.2126 * r + 0.7152 * g + 0.0722 * b)));

// That smaller block was cut as a cube. Its corners are knocked off and half of it lies lower in the water: only
// its own points move, a piece of the mesh for itself.
export function chipBlock({ attributes: { position } }) {
  const { at, reach, low, size, round, rise } = FILM_ROCK.cube,
    { array } = position;
  for (let i = 0; i < array.length; i += 3) {
    if (Math.hypot(array[i] - at[0], array[i + 2] - at[2]) > reach || array[i + 1] > low) continue;
    const q = [0, 1, 2].map((k) => (array[i + k] - at[k]) / size[k]),
      long = Math.hypot(...q) || 1,
      turn = Math.atan2(q[2], q[0]),
      // From the cube's own reach that way to a ball's, no two sides of it alike.
      ball = Math.max(...q.map(Math.abs)) / long,
      uneven = 1 + 0.13 * Math.sin(2 * turn + 0.6) + 0.09 * Math.sin(5 * turn + 3 * q[1]),
      k = (1 + (ball - 1) * round) * uneven;
    array[i] = at[0] + q[0] * k * size[0];
    array[i + 1] = at[1] + (q[1] > 0 ? q[1] * k * rise + 0.14 * q[0] : q[1]) * size[1];
    array[i + 2] = at[2] + q[2] * k * size[2];
  }
}

// pars: the page's text guard, mist, noise, coast and swell GLSL (ocean.js lends
// them, so this chunk restates none); weather: the bay shots' mist at a point.
export function filmRockFragment({ pars, weather, limit = "" }) {
  const { knee, contrast, exposure, low, air, airColour, airSun, airFoot, band, sharpen } =
    FILM_ROCK;
  return `#define SEA_PI 3.1415927
uniform sampler2D filmLight, filmCoastHue, filmDayHue;
uniform float seaTime, coastClouds;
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
vec2 both=texture2D(filmLight,vRockUv,bias).rg;float s=day>.5?both.g:both.r;
vec3 hue=vec3(1.,day>.5?texture2D(filmDayHue,vRockUv).rg:texture2D(filmCoastHue,vRockUv).rg);
s*=s;hue*=hue;vec3 c=${glsl(knee)}*s/max(1.-s,.02)*hue/max(dot(hue,vec3(.2126,.7152,.0722)),.02);
// The tide's own damp stands dark along the waterline, its upper edge torn by the stone's
// grain; over it the swell wets the foot as it rises and drains back between crests.
float hs=vW.y-vSeaY;filmTide=filmTideAt(vW.xz);float tidal=step(0.,filmTide.y),stood=filmTide.x+max(filmTide.y,0.);
// The low blocks at the hero's foot dry off between crests: only their feet stand dark, and the
// sky's light off the water keeps their sides pale.
vec2 low=(vW.xz-${vec2(FILM_ROCK.blocks)})*${glsl(1 / FILM_ROCK.blocks[2])};float block=1.-${glsl(FILM_ROCK.blocks[3])}*(1.-smoothstep(.55,1.15,dot(low,low)));
low=(vW.xz-${vec2(FILM_ROCK.second)})*${glsl(1 / FILM_ROCK.second[2])};float second=1.-smoothstep(.75,1.,dot(low,low));block=mix(block,1.,second);
c*=1.-${glsl(FILM_ROCK.second[3])}*second*(1.-smoothstep(.06,.3,dot(c,vec3(.2126,.7152,.0722))));
c*=1.+${glsl(FILM_ROCK.blocks[4])}*(1.-block)*(1.-smoothstep(.06,.3,dot(c,vec3(.2126,.7152,.0722))))*smoothstep(.36,.62,hs);
if(hs<4.){vec2 sg=seaSurge(vW.xz);float run=mix(.55+1.5*max(sg.x,0.)*smoothstep(0.,.5,sg.y)*exp(-max(sg.y-.6,0.)/2.6),stood+.3,tidal);
float line=run+.5*(seaNoise(vec2(vW.x*1.9+vW.z*1.3,vW.y*.7))-.5)+.22*(seaNoise(vec2(vW.x*6.1-vW.z*4.7,vW.y*2.3))-.5);
c*=1.-.34*(1.-smoothstep(line-.12,line+.16,hs))*block;
float damp=${glsl(band[0])}+${glsl(band[1])}*(.5*seaNoise(vec2(vW.x*.7-vW.z*.6,vW.y*.4)+3.)+.32*seaNoise(vec2(vW.x*3.7+vW.z*2.9,vW.y*1.7))+.18*seaNoise(vec2(vW.x*15.-vW.z*11.,vW.y*5.))-.5);
// (Under the film's water it follows the highest that water lately stood, and is no black band: a
// thin skin, drying upward.)
damp=mix(damp*block,stood+.7*damp,tidal);
c*=1.-mix(${glsl(band[2])},${glsl(band[3])},day)*(1.-.45*tidal)*(1.-smoothstep(damp-.04-.7*tidal,damp+.05+.2*tidal,hs))*(1.-.55*max(smoothstep(.35,.9,normalize(vN).y),smoothstep(.25,.9,dot(c,vec3(.2126,.7152,.0722)))));}
if(coastClouds>0.)c*=mix(vec3(1.),mix(${even(FILM_ROCK.over[0])},${even(FILM_ROCK.over[1])},smoothstep(${FILM_ROCK.over[2].map(glsl).join(",")},dot(c,vec3(.2126,.7152,.0722)))),coastClouds);
c*=1.+babelFlash.x*(1.-b)*2.5;
if(day<.5){
// The target's grade, then its air: both from the light the picture was made in.
c*=pow(max(dot(c,vec3(.2126,.7152,.0722))*${glsl(exposure)},1e-4),${glsl(contrast[0] / contrast[1] - 1)});
float y0=max(cameraPosition.y-vSeaY,0.),y1=max(hs,0.),dy=y0-y1;dy=abs(dy)<.05?.05:dy;
float tau=l*${glsl(air[0])}+${glsl(air[1] * air[2])}*l*(exp(-y1/${glsl(air[2])})-exp(-y0/${glsl(air[2])}))/dy;
tau*=1.-${glsl(airFoot[0])}*block*exp(-y1*y1/${glsl(airFoot[1] ** 2)});
c=mix(c,${vec(airColour)}+${vec(airSun)}*pow(max(dot(v,seaKey),0.),40.),1.-exp(-tau));
}else{
${weather}
}
// Where the water stands against it now, the stone goes under its film: the same dark lap and
// the same torn foam as the sea draws there (filmLap()), in the shade of the water before it,
// so no edge shows between the two.
// Between the wind's own crests the film's water bares stone under that level: wet, never a bar of foam.
hs-=filmHeave(vW.xz);
float fp=l*length(fwidth(v))/max(-v.y,.01);
if(hs<.4){vec3 bare=c;seaSun=seaShadow(vec3(vW.x-1.2*v.x,vSeaY,vW.z-1.2*v.z),vec3(0.,1.,0.));c=filmLap(c,vW.xz,-4.*max(hs,0.)+3.5*tidal*max(-hs,0.),normalize(v.xz+1e-6)*fp,fp*max(-v.y,.01),b);
// (From above, over the fault, a trough of that water leaves the foot in the open: its foam went with it.)
c=mix(c,min(c,bare),tidal*day);}
${limit}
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
// The shore's distances: read as they are, never smaller.
function shoreTexture(image) {
  const map = new Texture(image);
  map.colorSpace = NoColorSpace;
  map.minFilter = map.magFilter = LinearFilter;
  map.generateMipmaps = false;
  map.flipY = false;
  map.needsUpdate = true;
  return map;
}
// One stone's three maps, for the shader's own names.
const lightMaps = (maps) => ({
  filmLight: maps.light,
  filmCoastHue: maps.coastHue,
  filmDayHue: maps.dayHue,
});
const closeAll = (images) => images.forEach((image) => image?.close?.());
// Everything the stacks need, or nothing: a part that fails fails the whole load.
// loadImage: the coast's bounded picture loader (coast-detail.js), lent by the owner: a
// lazy chunk that imported it would split it from the terrain's. blocks, wait: see packLight();
// rest: the same wait while the files still come, for the meshes.
export async function loadFilmRock({
  signal,
  fetcher,
  loadImage,
  blocks = false,
  wait = async () => {},
  rest = async () => {},
  pack = packLight,
} = {}) {
  const { maxBytes } = FILM_ROCK,
    options = { signal, ...(fetcher ? { fetcher } : {}) },
    picture = (name, limit) =>
      loadImage(urls[name], { ...options, maxBytes: limit, orientation: "from-image" });
  const made = [],
    images = [],
    keep = (list, item) => (list.push(item), item),
    late = async (list, promise) => keep(list, await promise);
  try {
    const parts = await settled([
      late(images, picture("rock-shore.webp", maxBytes.shore)),
      ...NAMES.map((name) =>
        settled([
          late(
            made,
            bytes(urls[`${name}.bin`], { ...options, maxBytes: maxBytes.mesh }).then((file) =>
              unpackFilmRock(file, { wait: rest }),
            ),
          ),
          ...LIGHTS.flatMap((light) => [
            late(images, picture(`${name}-${light}.webp`, maxBytes.light)),
            late(images, picture(`${name}-${light}-hue.webp`, maxBytes.hue)),
          ]),
        ]),
      ),
    ]);
    const [shoreImage, ...stones] = parts,
      shore = keep(made, shoreTexture(shoreImage)),
      done = [];
    for (const [geometry, coast, coastHue, day, dayHue] of stones) {
      const maps = await pack({ coast, coastHue, day, dayHue }, { blocks, wait });
      made.push(...Object.values(maps));
      done.push({ geometry, maps });
    }
    closeAll(images.filter((image) => image !== shoreImage));
    return { stones: done, shore };
  } catch (error) {
    closeAll(images);
    for (const part of made) {
      part.dispose();
      part.image?.close?.();
    }
    throw error;
  }
}
// All of them, or the first failure once every one has ended, so nothing is left behind.
async function settled(promises) {
  const ends = await Promise.allSettled(promises),
    failed = ends.find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
  return ends.map(({ value }) => value);
}

// The stacks' owner, made once the opening is over (afterOpening(), film-switch.js). It loads
// at low priority at once, sends its maps to the card one a frame, and takes its place while no
// coast shot is on screen or on a cut, never in a view that shows the stacks. It stands in the
// coast's own shots alone: its light belongs to their suns. The page's stacks stand everywhere
// else, before it is here, and for good if it fails. Then it packs the maps of the page's own
// stone as well (pageStone: maps() they stand on, swap() to the packed ones), which its cliff
// still needs: they change over on a cut, and the first ones leave the card.
export function createFilmRock({
  uniforms,
  glsl: lent,
  layer,
  mood,
  parent,
  stand,
  shadow,
  rendering,
  light = () => () => {},
  onLand = () => {},
  onLeave = () => {},
  loadImage,
  pageStone = null,
  load = loadFilmRock,
  pack = packLight,
  turn = (job) => job(),
  frame = globalThis.requestAnimationFrame,
} = {}) {
  let active = false,
    withdrawn = false,
    disposed = false,
    landed = false,
    tries = 0,
    pending = null,
    owned = null,
    status = "waiting",
    last = null,
    stones = [],
    pageMaps = null,
    packing = false,
    swapped = false,
    // Where the stones' programs are kept: a lost context takes them with it.
    programs = null;
  const blocks = packsBlocks(rendering?.renderer),
    // A slice of work a frame, for as long as somebody wants it.
    spare = (wanted) => async () => {
      if (frame) await new Promise((next) => frame(next));
      if (!wanted()) throw new Error("Film rock called off");
    },
    send = async (maps, wait) => {
      for (const map of maps) {
        rendering?.renderer?.initTexture?.(map);
        await wait();
      }
    };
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
  function stoneMesh({ geometry, maps }, k) {
    const material = new ShaderMaterial({
      name: "FilmRock",
      uniforms: {
        ...uniforms,
        ...Object.fromEntries(
          Object.entries(lightMaps(maps)).map(([name, value]) => [name, { value }]),
        ),
      },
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
    mesh.customDepthMaterial = shadow;
    mesh.onBeforeRender = light(material);
    Object.defineProperty(mesh, "visible", {
      configurable: true,
      enumerable: true,
      get: shown,
      set() {},
    });
    return mesh;
  }
  // Its program links beside the page's frames, never in the draw of the cut that shows it.
  async function link(built, valid) {
    const { renderer, compilePrograms, camera, homeScene, composer } = rendering ?? {};
    if (!compilePrograms || !renderer.extensions?.has?.("KHR_parallel_shader_compile")) return;
    const batch = new Group().add(...built),
      previous = renderer.getRenderTarget();
    programs = renderer.properties;
    let linked = null;
    try {
      // Against the composer's target, whose program keys the scene's own pass uses.
      renderer.setRenderTarget(composer?.readBuffer ?? null);
      linked = compilePrograms(renderer, batch, camera, homeScene, valid, FILM_ROCK.linkMs);
    } finally {
      renderer.setRenderTarget(previous);
      batch.remove(...built);
    }
    await linked;
  }
  function start() {
    if (disposed || withdrawn || pending || owned || tries >= 2) return;
    tries++;
    status = "loading";
    const abort = new AbortController(),
      current = (pending = { abort });
    // The stacks wait their turn among the film's parts (film-switch.js filmTurn).
    void turn(() => (pending === current && !disposed ? fetchStones(abort, current) : null));
  }
  function fetchStones(abort, current) {
    const timer = setTimeout(() => abort.abort(), FILM_ROCK.timeoutMs),
      wanted = spare(() => pending === current && !disposed),
      // The time limit is the network's: a page in the background may pack for minutes.
      wait = () => (clearTimeout(timer), wanted());
    return load({ signal: abort.signal, loadImage, blocks, wait, rest: wanted })
      .then(async (rock) => {
        try {
          await send([...rock.stones.flatMap(({ maps }) => Object.values(maps)), rock.shore], wait);
        } catch (error) {
          release(rock);
          throw error;
        }
        const built = rock.stones.map(stoneMesh);
        await link(built, () => pending === current && !disposed);
        if (pending !== current || disposed) {
          for (const { material } of built) material.dispose();
          return release(rock);
        }
        stones = built;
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
  function packPage() {
    const from = landed && !packing && pageStone?.maps();
    if (!from) return;
    packing = true;
    const wait = spare(() => !disposed),
      images = Object.fromEntries(Object.entries(from).map(([name, map]) => [name, map.image]));
    void turn(() => (disposed ? null : pack(images, { blocks, wait }).then(sendPage))).catch(
      () => {},
    );
    async function sendPage(maps) {
      try {
        await send(Object.values(maps), wait);
        pageMaps = maps;
      } catch {
        for (const map of Object.values(maps)) map.dispose();
      }
    }
  }
  start();
  return {
    get status() {
      return status;
    },
    meshes,
    setActive(next) {
      withdrawn = active && !next;
      active = Boolean(next);
      if (active) return start();
      if (!withdrawn || !pending) return;
      pending.abort.abort();
      pending = null;
      tries--;
      status = "waiting";
    },
    take({ cut = false, hidden = false, eye = null } = {}) {
      start();
      // The Next button is no cut of the tour's, but its eye jumps.
      const jumped = Boolean(eye && last && Math.hypot(...eye.map((v, k) => v - last[k])) > 3);
      last = eye;
      if (pageMaps && !swapped && (cut || hidden || jumped)) {
        swapped = true;
        pageStone.swap(pageMaps);
      }
      packPage();
      const unseen = !(mood.value > 0.5) || cut || jumped;
      if (landed || disposed || !active || !owned || pending) return false;
      // The context they linked in has gone: once more, so the cut that shows them links nothing.
      if (programs && programs !== rendering.renderer.properties) {
        const current = (pending = { abort: new AbortController() });
        void link(stones, () => pending === current && !disposed)
          .catch(() => {})
          .then(() => pending === current && (pending = null));
        return false;
      }
      if (!unseen) return false;
      meshes.push(...stones.splice(0));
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
      for (const mesh of [...stones.splice(0), ...meshes.splice(0)]) {
        mesh.removeFromParent();
        mesh.material.dispose();
      }
      if (landed) onLeave();
      if (owned) release(owned);
      for (const map of Object.values(pageMaps ?? {})) map.dispose();
      pageMaps = null;
      owned = null;
      landed = false;
    },
  };
}
function release({ stones, shore }) {
  for (const { geometry, maps } of stones) {
    geometry.dispose();
    for (const map of Object.values(maps)) {
      map.dispose();
      map.image?.close?.();
    }
  }
  shore.dispose();
  shore.image?.close?.();
}
