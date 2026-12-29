// createImageBitmap(blob, options), away from the page's own thread. Chrome and Firefox decode on
// others by themselves. WebKit decodes in a task of the page (ImageBitmap::createFromBuffer), so the
// coast's sheets, which come together as the ground first shows, held the frames there one after another.
// On its engine the pictures that land while the scene is seen go through a worker's
// (picture-worker.js): from start(), at the reveal, their loaders find `scene.decodePicture`. The
// opening's own never wait for it, and what it cannot do, or leaves undone for WAIT_MS, the page
// decodes as before.
const WORKER_URL =
  typeof __BABEL_PICTURE_WORKER_URL__ === "undefined" ? "" : __BABEL_PICTURE_WORKER_URL__;
const WAIT_MS = 4000;
// WebKit copies a picture to the card on the page's thread too, some 5 ms a million pixels (an iPhone 16
// Pro). One over WHOLE pixels comes from the worker with its rows in strips of STRIP pixels as well, and
// send() gives the card one a frame, more while SLICE_MS lasts, and its smaller sizes in a frame after.
const WHOLE = 1.5e6,
  STRIP = 0.65e6,
  SLICE_MS = 4;
// Three's formats and WebGL's (RGBAFormat, RedFormat, RGFormat).
const FORMATS = { 1023: "RGBA", 1028: "RED", 1030: "RG" };

// The next frame's end, or a tenth of a second where none is drawn.
const frameEnd = (page) =>
  new Promise((resolve) => {
    const late = page.setTimeout(resolve, 100);
    page.requestAnimationFrame?.(() => {
      page.clearTimeout(late);
      page.setTimeout(resolve, 0);
    });
  });

// The strips a picture came in, taken from it: whoever takes them closes them.
const stripsOf = new WeakMap();
const takeStrips = (image) => {
  const strips = stripsOf.get(image) ?? [];
  stripsOf.delete(image);
  return strips;
};
const closeAll = (strips) => {
  for (const strip of strips.splice(0)) strip.close?.();
};

// Gives the card `texture`'s picture, in strips where it came in them. A shot that draws it meanwhile
// has Three send the whole picture then, as it would a new one. `live` false ends it.
export async function sendPicture(renderer, texture, live = () => true, page = globalThis) {
  const strips = takeStrips(texture.image),
    gl = renderer.getContext?.(),
    format = gl?.[FORMATS[texture.format]],
    { properties, state } = renderer,
    known = () => properties.get(texture).__version === texture.version;
  if (!strips.length || texture.flipY || !gl?.texStorage2D || !format || !properties || known()) {
    closeAll(strips);
    renderer.initTexture(texture);
    return;
  }
  // Its place on the card alone, with all its sizes: Three makes a kept frame's texture so.
  const { generateMipmaps } = texture;
  Object.assign(texture, { isFramebufferTexture: true, generateMipmaps: false });
  try {
    renderer.initTexture(texture);
  } finally {
    delete texture.isFramebufferTexture;
    texture.generateMipmaps = generateMipmaps;
  }
  texture.needsUpdate = true;
  const called = () => !live() || gl.isContextLost() || known(),
    bound = (work) => {
      state.bindTexture(gl.TEXTURE_2D, properties.get(texture).__webglTexture);
      work();
      state.unbindTexture();
    };
  try {
    let y = 0;
    while (strips.length) {
      await frameEnd(page);
      if (called()) return;
      const until = page.performance.now() + SLICE_MS;
      bound(() => {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, texture.premultiplyAlpha);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, texture.unpackAlignment);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        do {
          const strip = strips.shift();
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, format, gl.UNSIGNED_BYTE, strip);
          y += strip.height;
          strip.close?.();
        } while (strips.length && page.performance.now() < until);
      });
    }
    if (generateMipmaps) {
      await frameEnd(page);
      if (called()) return;
      bound(() => gl.generateMipmap(gl.TEXTURE_2D));
    }
    properties.get(texture).__version = texture.version;
    properties.get(texture.source).__version = texture.source.version;
  } finally {
    closeAll(strips);
  }
}

export function createPictureDecoder({
  page = globalThis,
  scene = page.BabelSite?.scene,
  url = WORKER_URL,
  waitMs = WAIT_MS,
} = {}) {
  let worker = null,
    ids = 0;
  const waiting = new Map();
  const settle = (id, bitmap, strips = []) => {
    const job = waiting.get(id);
    if (!job) return closeAll(bitmap ? [bitmap, ...strips] : strips);
    waiting.delete(id);
    clearTimeout(job.timer);
    if (bitmap && strips.length) {
      stripsOf.set(bitmap, strips);
      // One let go before it was sent takes its strips along.
      const close = bitmap.close;
      bitmap.close = () => {
        closeAll(takeStrips(bitmap));
        close?.call(bitmap);
      };
    }
    job.done(bitmap ?? null);
  };
  // No more of it: whatever it still had, the page decodes.
  const stop = () => {
    worker?.terminate();
    worker = null;
    if (scene?.decodePicture === decode) {
      delete scene.decodePicture;
      delete scene.sendPicture;
    }
    for (const id of [...waiting.keys()]) settle(id, null);
  };
  async function decode(blob, options, whole = WHOLE) {
    if (worker) {
      const bitmap = await new Promise((done) => {
        const id = ++ids;
        waiting.set(id, { done, timer: setTimeout(stop, waitMs) });
        worker.postMessage({ id, blob, options, whole, strip: STRIP });
      });
      if (bitmap) return bitmap;
    }
    return page.createImageBitmap(blob, options);
  }
  // For a picture whose alpha is its own, which a cut could cost the colour under it.
  decode.whole = (blob, options) => decode(blob, options, Infinity);
  return {
    start() {
      if (worker || !scene || !url || typeof page.Worker !== "function") return;
      if (!/^Apple/.test(page.navigator?.vendor ?? "")) return;
      try {
        worker = new page.Worker(url);
        worker.onmessage = ({ data }) => settle(data.id, data.bitmap, data.strips);
        worker.onerror = stop;
        scene.decodePicture = decode;
        // The lazy chunks' own way to it (steps.js stage(), film-tree.js).
        scene.sendPicture = sendPicture;
      } catch {
        worker = null;
      }
    },
    dispose: stop,
  };
}
