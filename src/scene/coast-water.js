import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  RawShaderMaterial,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Scene,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
  WebGLRenderTarget,
} from "three";
import { readBeach, TILT } from "./coast-beach.js";
import { loadCoastImage } from "./coast-detail.js";
import { raiseSeaWaves, seaWaveTexture } from "./sea-waves.js";
import { idle, stage } from "./steps.js";

// The coast's water: the picture of the falls and of the splash at their foot, the waves thrown up
// by the stacks (coast-splash.js), the foam, the beach's sand and shape, and the sea's own waves (raised in script). None of it is part of the
// opening: it loads at low priority once the page is shown and lands whole on an unseen tour cut,
// as the coast's stone does (coast-rock.js). Without it the sea lies calm and plain.
const FILES = {
    flow: "coast-water-flow.webp",
    foot: "coast-water-foot.webp",
    foam: "coast-water-foam.webp",
    sand: "coast-water-sand.webp",
    ground: "coast-water-ground.webp",
    lay: "coast-water-lay.webp",
    grit: "coast-water-grit.webp",
    burst: "coast-water-burst.webp",
    river: "coast-water-river.webp",
    slabs: "coast-water-slabs.webp",
    beach: "coast-water-beach.bin",
  },
  urls =
    typeof __BABEL_COAST_WATER_URLS__ !== "undefined"
      ? JSON.parse(__BABEL_COAST_WATER_URLS__)
      : Object.fromEntries(
          ["high", "balanced"].map((tier) => [
            tier,
            Object.fromEntries(
              Object.entries({
                ...FILES,
                ...(tier === "balanced" && {
                  flow: "coast-water-flow-balanced.webp",
                  burst: "coast-water-burst-balanced.webp",
                  river: "coast-water-river-balanced.webp",
                  slabs: "coast-water-slabs-balanced.webp",
                }),
              }).map(([key, name]) => [key, `/images/materials/${name}`]),
            ),
          ]),
        );
export const COAST_WATER = Object.freeze({
  timeoutMs: 20000,
  maxBytes: Object.freeze({
    flow: 132 * 1024,
    foot: 36 * 1024,
    foam: 32 * 1024,
    sand: 10 * 1024,
    ground: 28 * 1024,
    lay: 8 * 1024,
    grit: 44 * 1024,
    burst: 64 * 1024,
    river: 78 * 1024,
    slabs: 44 * 1024,
    beach: 8 * 1024,
  }),
});

// The pictures that come as grey planes, one above the other, each made into one map the card
// can shrink. slope: which plane is a height whose slopes the map keeps too (blue and alpha,
// about .5), at what full scale; square: that height goes with the value's square.
const PLANES = {
  flow: { planes: 2, wrap: [ClampToEdgeWrapping, RepeatWrapping], anisotropy: 4 },
  foot: { planes: 2, wrap: [ClampToEdgeWrapping, ClampToEdgeWrapping], anisotropy: 1 },
  foam: { planes: 2, slope: 2, full: TILT.foam },
  grit: { planes: 2, slope: 1, full: TILT.grit, square: true },
  ground: { planes: 1, slope: 1, full: TILT.ground, clamp: true },
  // The river's bed (stone, sun, height, foam) and its current (slopes, clock, stream): four planes a map.
  river: { planes: 8, four: 0, wrap: [ClampToEdgeWrapping, ClampToEdgeWrapping] },
  riverRun: { from: "river", planes: 8, four: 4, wrap: [ClampToEdgeWrapping, ClampToEdgeWrapping] },
};
const BAKE = `precision highp float;precision highp int;uniform highp sampler2D tile;uniform ivec4 plan;uniform vec2 scale;out vec4 o;
// plan: width, height, the second plane's first row (0: none), the sloped plane's. scale: full scale, 1 to square.
float at(ivec2 p){p=scale.y>1.5?clamp(p,ivec2(0),plan.xy-1):(p+plan.xy)%plan.xy;float v=texelFetch(tile,p+ivec2(0,plan.w),0).r;return scale.y==1.?v*v:v;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);
// scale.x under 0: four whole planes, from the row in plan.z.
if(scale.x<0.){ivec2 a=p+ivec2(0,plan.z),h=ivec2(0,plan.y);o=vec4(texelFetch(tile,a,0).r,texelFetch(tile,a+h,0).r,texelFetch(tile,a+2*h,0).r,texelFetch(tile,a+3*h,0).r);return;}
o=vec4(texelFetch(tile,p,0).r,plan.z>0?texelFetch(tile,p+ivec2(0,plan.z),0).r:0.,0.,1.);
if(scale.x>0.){vec2 d=vec2(at(p+ivec2(1,0))-at(p-ivec2(1,0)),at(p+ivec2(0,1))-at(p-ivec2(0,1)))*vec2(plan.xy)*.5;o.ba=clamp((128.+127.*d/scale.x)/255.,.004,1.);}}`;

// How long the planes wait for their program to link; past it the first draw links it.
const LAY_LINK_MS = 12000;

// The one small program that lays the planes, linked from the start against such a target
// by `compile`, shader-programs.js's compilePrograms(), which the rendering lends (linked
// settles once it is, or in LAY_LINK_MS), so that no draw waits for it. lay() draws one
// plane's map and hands the renderer back as it was.
export function createPlanePress(renderer, compile = null) {
  const triangle = new BufferGeometry(),
    material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: "in vec3 position;void main(){gl_Position=vec4(position,1.);}",
      fragmentShader: BAKE,
      uniforms: { tile: { value: null }, plan: { value: [0, 0, 0, 0] }, scale: { value: [0, 0] } },
      depthTest: false,
      depthWrite: false,
    }),
    sheet = new Mesh(triangle, material),
    scene = new Scene().add(sheet),
    lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  sheet.frustumCulled = false;
  function link() {
    const into = renderer.getRenderTarget(),
      target = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    try {
      renderer.setRenderTarget(target);
      return compile(renderer, scene, lens, null, () => true, LAY_LINK_MS);
    } finally {
      renderer.setRenderTarget(into);
      target.dispose();
    }
  }
  // The load starts inside a draw (terrain-build.js beforeRender()), where Three cannot
  // compile: in a moment of its own instead.
  const linked = Promise.resolve()
    .then(() => (compile ? link() : false))
    .catch(() => false);
  return {
    linked,
    // The grey picture `name`'s plane is drawn from, whose owner disposes it.
    tile: (name, images) =>
      picture(images[PLANES[name].from ?? name], { format: RedFormat, mips: false }),
    lay(name, tile) {
      const plane = PLANES[name],
        image = tile.image,
        height = image.height / plane.planes,
        into = renderer.getRenderTarget(),
        { autoClear } = renderer,
        shadows = renderer.shadowMap.autoUpdate,
        counts = renderer.info.autoReset,
        target = new WebGLRenderTarget(image.width, height, {
          type: UnsignedByteType,
          format: plane.slope || plane.from || plane.four === 0 ? RGBAFormat : RGFormat,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
          magFilter: LinearFilter,
          colorSpace: NoColorSpace,
          anisotropy: plane.anisotropy ?? 8,
        });
      [target.texture.wrapS, target.texture.wrapT] =
        plane.wrap ?? Array(2).fill(plane.clamp ? ClampToEdgeWrapping : RepeatWrapping);
      material.uniforms.tile.value = tile;
      material.uniforms.plan.value = [
        image.width,
        height,
        plane.four !== undefined ? plane.four * height : plane.planes > 1 ? height : 0,
        plane.slope === 2 ? height : 0,
      ];
      material.uniforms.scale.value = [
        plane.four !== undefined ? -1 : (plane.full ?? 0),
        plane.clamp ? 2 : plane.square ? 1 : 0,
      ];
      renderer.shadowMap.autoUpdate = renderer.autoClear = renderer.info.autoReset = false;
      try {
        renderer.setRenderTarget(target);
        renderer.render(scene, lens);
      } catch (error) {
        target.dispose();
        throw error;
      } finally {
        renderer.setRenderTarget(into);
        renderer.autoClear = autoClear;
        renderer.shadowMap.autoUpdate = shadows;
        renderer.info.autoReset = counts;
      }
      return target;
    },
    // The program is let go once it has linked: letting go of one still compiling waits for it.
    dispose() {
      linked.then(() => {
        triangle.dispose();
        material.dispose();
      });
    },
  };
}

// Draws the grey planes into maps of their own, one in each idle moment, once their program
// has linked, each picture sent to the card once for all the planes in it (and ahead, in strips,
// where it came in them: pictures.js sendPicture()); none once `signal` stops them. Those already
// drawn go with the signal itself: a lost context is still lost then, and by the next idle moment
// another may stand in its place.
export async function layPlanes(renderer, images, press = createPlanePress(renderer), signal) {
  const made = {},
    free = () => {
      for (const name of Object.keys(made)) {
        made[name].dispose();
        delete made[name];
      }
    };
  signal?.addEventListener("abort", free);
  let tile = null;
  try {
    await press.linked;
    for (const name of Object.keys(PLANES)) {
      if (!tile || tile.image !== images[PLANES[name].from ?? name]) {
        tile?.dispose();
        tile = press.tile(name, images);
        if (globalThis.BabelSite?.scene?.sendPicture)
          await stage(renderer, [tile], () => !signal?.aborted);
      }
      await idle();
      if (signal?.aborted) throw new Error("Coast water stopped");
      made[name] = press.lay(name, tile);
    }
  } catch (error) {
    free();
    throw error;
  } finally {
    signal?.removeEventListener("abort", free);
    tile?.dispose();
    press.dispose();
  }
  return made;
}
function picture(
  image,
  { format = RGBAFormat, colorSpace = NoColorSpace, mips = true, wrap = ClampToEdgeWrapping } = {},
) {
  const map = new Texture(image);
  map.wrapS = map.wrapT = wrap;
  map.format = format;
  map.colorSpace = colorSpace;
  map.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = mips;
  map.flipY = false;
  map.unpackAlignment = 1;
  map.anisotropy = mips ? 8 : 1;
  map.needsUpdate = true;
  return map;
}

async function fetchBeach(url, { signal, fetcher }) {
  const response = await fetcher(url, { signal });
  if (!response.ok) throw new Error("Beach response");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > COAST_WATER.maxBytes.beach) throw new Error("Beach too large");
  return readBeach(buffer);
}

// Everything at once: { maps: name -> texture, beach: readBeach()'s, dispose() }.
export async function loadCoastWater(
  tier,
  {
    signal,
    fetcher = globalThis.fetch,
    renderer,
    compile,
    lay = layPlanes,
    raise = raiseSeaWaves,
    decode,
    onCard = () => {},
  } = {},
) {
  // Links while the pictures load.
  const press = lay === layPlanes ? createPlanePress(renderer, compile) : null;
  const url = urls[tier] ?? urls.balanced,
    later = (address, options) => fetcher(address, { ...options, priority: "low" }),
    names = Object.keys(FILES).filter((name) => name !== "beach"),
    [waves, beach, ...pictures] = await Promise.all([
      new Promise((resolve, reject) => {
        const stop = raise(resolve);
        signal?.addEventListener("abort", () => {
          stop?.();
          reject(new Error("Coast water stopped"));
        });
      }),
      fetchBeach(url.beach, { signal, fetcher: later }),
      ...names.map((name) =>
        loadCoastImage(url[name], {
          signal,
          maxBytes: COAST_WATER.maxBytes[name],
          orientation: null,
          fetcher: later,
          ...(decode ? { decode } : {}),
        }),
      ),
    ]).catch((error) => {
      press?.dispose();
      throw error;
    }),
    images = Object.fromEntries(names.map((name, i) => [name, pictures[i]])),
    targets = await new Promise((resolve) => {
      onCard();
      resolve(lay(renderer, images, press, signal));
    }).catch((error) => {
      for (const image of pictures) image?.close?.();
      throw error;
    }),
    maps = {
      waves: seaWaveTexture(waves),
      sand: picture(images.sand, { colorSpace: SRGBColorSpace }),
      lay: picture(images.lay, { format: RedFormat }),
      burst: picture(images.burst, { format: RedFormat }),
      slabs: picture(images.slabs, { wrap: RepeatWrapping }),
    };
  for (const [name, target] of Object.entries(targets)) {
    maps[name] = target.texture;
    images[name]?.close?.();
  }
  return {
    maps,
    beach,
    dispose() {
      for (const map of Object.values(maps)) {
        map.dispose();
        map.image?.close?.();
      }
      for (const target of Object.values(targets)) target.dispose();
    },
  };
}

// The water's owner. A load that fails is tried once more; after that the coast keeps its plain
// sea. ready: it is here (the next cut lands it) or never will be, so the fault's shots need
// wait no longer (terrain-build.js landShots()).
export function createCoastWater({
  tier = "high",
  renderer,
  compile,
  prepare = null,
  apply,
  load = loadCoastWater,
} = {}) {
  let active = false,
    revealed = false,
    disposed = false,
    landed = false,
    lost = false,
    tries = 0,
    last = null,
    pending = null,
    owned = null;
  function start() {
    if (disposed || lost || !active || !revealed || pending || owned || tries >= 2) return;
    tries++;
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), COAST_WATER.timeoutMs),
      current = (pending = { abort });
    load(tier, { signal: abort.signal, renderer, compile })
      .then(
        (water) => {
          if (pending !== current || disposed) return water.dispose();
          owned = water;
          // What the cut would have to make or send is ready before it, a piece an idle moment.
          const waits = () => owned === water;
          idle()
            .then(() => waits() && !landed && prepare?.(water))
            .then(() => stage(renderer, Object.values(water.maps ?? {}), waits))
            // What failed here the cut makes or sends itself.
            .catch(() => {});
        },
        (error) => {
          globalThis.BabelSite?.sceneDebug && console.warn("coast water", error);
        },
      )
      .finally(() => {
        clearTimeout(timer);
        if (pending === current) pending = null;
        current.done?.();
      });
  }
  return {
    get ready() {
      return Boolean(owned) || (tries >= 2 && !pending);
    },
    setActive(next) {
      active = Boolean(next);
      if (active || !pending) return;
      pending.abort.abort();
      pending = null;
      tries--;
    },
    take({
      revealed: shown = false,
      running = true,
      cut = false,
      hidden = false,
      eye = null,
    } = {}) {
      if (shown) revealed = true;
      start();
      if (landed) return false;
      const jumped = Boolean(eye && last && Math.hypot(...eye.map((v, k) => v - last[k])) > 3);
      last = eye;
      if (disposed || !active || !owned || (running && !cut && !hidden && !jumped)) return false;
      apply(owned);
      landed = true;
      return true;
    },
    // A lost context empties the maps drawn from the pictures, and the pictures were let go: all
    // of it goes, while the old context can still be told. Returns whether there was any.
    lose() {
      const had = Boolean(owned || pending);
      lost = true;
      if (owned) tries = 0;
      else if (pending) tries--;
      pending?.abort.abort();
      pending = null;
      owned?.dispose();
      owned = null;
      landed = false;
      return had;
    },
    // The context is back: the same load again, from the browser's cache. Resolves once it is
    // here, or has failed.
    refill() {
      lost = false;
      start();
      const current = pending;
      return current ? new Promise((done) => (current.done = done)) : Promise.resolve();
    },
    dispose() {
      disposed = true;
      pending?.abort.abort();
      pending = null;
      owned?.dispose();
      owned = null;
    },
  };
}
