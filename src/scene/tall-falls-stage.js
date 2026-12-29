import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  Texture,
} from "three";
import { createTallFalls } from "./tall-falls.js";
import { unpackFallsForm } from "./tall-falls-form.js";

// Loads the falls (tall-falls.js) once the opening is over, readies all of it out of sight, and puts it
// before the lens in its own shot. That shot joins the tour only then: without its files the other three
// go on alone. The falls stand by themselves: while they are on screen the lens sees their layer only,
// so none of the plain's or the coast's own land is drawn behind them.
export const FALLS_LAYER = 29;
const URLS =
  typeof __BABEL_TALL_FALLS_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_TALL_FALLS_URLS__)
    : new Proxy({}, { get: (_, name) => `/images/film/${String(name)}` });
export const FALLS_FILES = Object.freeze({
  timeoutMs: 45000,
  maxBytes: Object.freeze({ picture: 1800 * 1024, map: 420 * 1024, form: 260 * 1024 }),
});

// Each map: its file, and how it lies. The lens's own pictures go by the set for the window's shape.
const LENS_MAPS = ["rock", "data", "water", "fall"],
  WATER_MAPS = Object.freeze({
    plumes: "plumes",
    stream: "stream",
    lace: "lace",
    waves: "waves",
    plan: "plan",
    spill: "spill",
  });
export const fallsSetFor = (width, height) => (height > width ? "up" : "wide");

function texture(name, image, anisotropy) {
  const map = new Texture(image),
    lens = LENS_MAPS.includes(name),
    still = lens || ["plan", "stream", "spill"].includes(name);
  map.name = `falls-${name}`;
  map.colorSpace = NoColorSpace;
  map.flipY = false;
  map.wrapT = still ? ClampToEdgeWrapping : RepeatWrapping;
  map.wrapS = still ? ClampToEdgeWrapping : RepeatWrapping;
  map.minFilter = lens && name !== "rock" ? LinearFilter : LinearMipmapLinearFilter;
  map.generateMipmaps = map.minFilter !== LinearFilter;
  map.anisotropy = name === "plumes" ? anisotropy : 1;
  map.needsUpdate = true;
  return map;
}

export async function loadFalls(
  set,
  { signal, loadImage, fetcher = globalThis.fetch, anisotropy = 4 } = {},
) {
  const { picture, map, form: most } = FALLS_FILES.maxBytes,
    files = {
      ...Object.fromEntries(LENS_MAPS.map((name) => [name, `falls-${set}-${name}.webp`])),
      ...Object.fromEntries(
        Object.entries(WATER_MAPS).map(([name, file]) => [name, `falls-${file}.webp`]),
      ),
    },
    maps = {};
  const ends = await Promise.allSettled([
      fetcher(URLS["falls-form.bin"], { signal }).then(async (response) => {
        if (!response.ok || Number(response.headers.get("content-length")) > most)
          throw new Error("Falls form response");
        return unpackFallsForm(await response.arrayBuffer());
      }),
      ...Object.entries(files).map(async ([name, file]) => {
        const image = await loadImage(URLS[file], {
          signal,
          maxBytes: name === "rock" ? picture : map,
          // Only the lens's pictures stand on their foot; the others are read by row.
          orientation: LENS_MAPS.includes(name) ? "flipY" : null,
        });
        maps[name] = texture(name, image, anisotropy);
      }),
    ]),
    failed = ends.find(({ status }) => status === "rejected");
  if (failed) {
    for (const made of Object.values(maps)) {
      made.dispose();
      made.image?.close?.();
    }
    throw failed.reason;
  }
  return { form: ends[0].value, maps };
}

// `parent` is the estate's frame, `shots` the list the shot joins (in its order: `place(list)`), `shot`
// the shot itself, `view` its lens (falls-lens.js) and `clock` the water's. What the page's other chunks
// hold already is lent, so that this one brings no chunk of theirs apart: `loadImage` (coast-detail.js),
// `stage` (steps.js) and `drawAhead` (draw-ahead.js).
export function createFallsStage({
  rendering,
  parent,
  view,
  loadImage,
  stage,
  drawAhead,
  shot,
  shots,
  clock,
  tour = null,
  turn = (job) => job(),
  onCard = () => {},
  load = loadFalls,
  invalidate = () => {},
  size = () => [globalThis.innerWidth, globalThis.innerHeight],
}) {
  let falls = null,
    set = null,
    loading = null,
    failures = 0,
    active = true,
    disposed = false,
    ready = false,
    before = null,
    context = null;
  const { renderer, camera } = rendering,
    lights = () => Object.values(rendering.lights ?? {}).filter((light) => light?.layers);
  function letGo() {
    ready = false;
    falls?.dispose();
    falls = null;
  }
  function leave() {
    const at = shots.indexOf(shot);
    if (at >= 0) shots.splice(at, 1);
  }
  // Last in the coast's list, after its own shots stand there: the camera and each shot's sharpness go by
  // the place in the list, so none of theirs may move. The tour goes by name (camera-tour.js TOUR_ORDER).
  function join() {
    if (!active || !ready || !shots.length || shots.includes(shot)) return;
    shots.push(shot);
    tour?.prepareNext?.();
    // (A page held still draws only when asked, and the camera has read the list for this frame already.)
    invalidate();
  }
  async function fetchSet(want) {
    const abort = new AbortController(),
      current = (loading = { abort, want }),
      wanted = () => loading === current && !disposed,
      timer = setTimeout(() => abort.abort(), FALLS_FILES.timeoutMs);
    try {
      await turn(async () => {
        if (!wanted()) return;
        const parts = await load(want, {
          signal: abort.signal,
          loadImage,
          anisotropy: Math.min(4, renderer.capabilities?.getMaxAnisotropy?.() ?? 1),
        });
        clearTimeout(timer);
        const made = createTallFalls({
          ...parts,
          view,
          box: view.boxes[want],
          tier:
            want === "up" && size()[0] < 600
              ? "lean"
              : (rendering.assetTier ?? rendering.tier ?? "high"),
          time: clock.uniform,
        });
        for (const mesh of made.parts) mesh.layers.set(FALLS_LAYER);
        // Everything on the card and drawn once, a piece at a time, before the shot can be cut to.
        try {
          onCard();
          await stage(renderer, Object.values(made.maps), wanted);
          // (The tour runs on without this shot, so its links may take their time.)
          if (wanted())
            await drawAhead(rendering, made.parts, { parent, valid: wanted, linkMs: 30000 });
        } catch (error) {
          made.dispose();
          throw error;
        }
        if (!wanted()) return made.dispose();
        const old = falls;
        falls = made;
        set = want;
        ready = true;
        failures = 0;
        context = renderer.properties;
        parent.add(falls.root);
        old?.dispose();
        join();
        invalidate();
      });
    } catch {
      if (wanted()) failures++;
    } finally {
      clearTimeout(timer);
      if (loading === current) loading = null;
    }
  }
  function look() {
    if (disposed || !active || failures >= 2 || renderer.getContext?.()?.isContextLost?.()) return;
    // (A lost context takes the maps and the programs with it.)
    if (ready && context !== renderer.properties) {
      leave();
      letGo();
    }
    const want = fallsSetFor(...size());
    if (loading?.want === want || (!loading && ready && set === want)) return;
    loading?.abort.abort();
    void fetchSet(want);
  }
  look();
  return {
    get status() {
      return ready ? "ready" : loading ? "loading" : failures >= 2 ? "failed" : "waiting";
    },
    get root() {
      return falls?.root ?? null;
    },
    setActive(next) {
      active = Boolean(next);
      if (active) {
        look();
        join();
      } else {
        leave();
        this.frame({});
      }
    },
    // Each frame, before it is drawn.
    frame({ shot: name } = {}) {
      look();
      join();
      const on = Boolean(active && ready && name === shot.name);
      if (on) clock.tick(performance.now());
      if (on === (before !== null)) return on;
      invalidate();
      if (on) {
        before = camera.layers.mask;
        // The lights stay counted, so no other material's program changes over a cut.
        for (const light of lights()) light.layers.enable(FALLS_LAYER);
        camera.layers.set(FALLS_LAYER);
      } else {
        camera.layers.mask = before;
        before = null;
        // A shadow map drawn meanwhile holds nothing.
        rendering.invalidateShadows?.();
      }
      return on;
    },
    dispose() {
      disposed = true;
      loading?.abort.abort();
      loading = null;
      leave();
      if (before !== null) camera.layers.mask = before;
      before = null;
      letGo();
    },
  };
}
