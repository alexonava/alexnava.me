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

export function createPictureDecoder({
  page = globalThis,
  scene = page.BabelSite?.scene,
  url = WORKER_URL,
  waitMs = WAIT_MS,
} = {}) {
  let worker = null,
    ids = 0;
  const waiting = new Map();
  const settle = (id, bitmap) => {
    const job = waiting.get(id);
    if (!job) return bitmap?.close?.();
    waiting.delete(id);
    clearTimeout(job.timer);
    job.done(bitmap ?? null);
  };
  // No more of it: whatever it still had, the page decodes.
  const stop = () => {
    worker?.terminate();
    worker = null;
    if (scene?.decodePicture === decode) delete scene.decodePicture;
    for (const id of [...waiting.keys()]) settle(id, null);
  };
  async function decode(blob, options) {
    if (worker) {
      const bitmap = await new Promise((done) => {
        const id = ++ids;
        waiting.set(id, { done, timer: setTimeout(stop, waitMs) });
        worker.postMessage({ id, blob, options });
      });
      if (bitmap) return bitmap;
    }
    return page.createImageBitmap(blob, options);
  }
  return {
    start() {
      if (worker || !scene || !url || typeof page.Worker !== "function") return;
      if (!/^Apple/.test(page.navigator?.vendor ?? "")) return;
      try {
        worker = new page.Worker(url);
        worker.onmessage = ({ data }) => settle(data.id, data.bitmap);
        worker.onerror = stop;
        scene.decodePicture = decode;
      } catch {
        worker = null;
      }
    },
    dispose: stop,
  };
}
