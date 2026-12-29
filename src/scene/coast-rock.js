import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RedFormat,
  RGBAFormat,
  Texture,
} from "three";
import { loadCoastImage } from "./coast-detail.js";
import { COAST_STAND_IN } from "./coast-stand-in.js";
import { stage, unhurried } from "./steps.js";

// The coast's stone: the five stacks, the cliff and its shelf as one mesh, cut
// from a fine sculpt, with the light that leaves the full sculpt for the lens
// laid over it: once under The broken coast's low sun, once under the sun the
// falls and the fault share. Each light is two pictures, how much of it there is
// in one grey (ocean.js ROCK_LOOK.knee) and its hue at half the size.
const urls =
  typeof __BABEL_COAST_ROCK_URLS__ !== "undefined"
    ? JSON.parse(__BABEL_COAST_ROCK_URLS__)
    : Object.fromEntries(
        ["high", "balanced"].map((tier) => [
          tier,
          {
            mesh: `/models/coast-rock-${tier}.bin`,
            coast: `/images/materials/coast-rock-${tier}-coast.webp`,
            coastHue: `/images/materials/coast-rock-${tier}-coast-hue.webp`,
            day: `/images/materials/coast-rock-${tier}-day.webp`,
            dayHue: `/images/materials/coast-rock-${tier}-day-hue.webp`,
          },
        ]),
      );
export const COAST_STONE = Object.freeze({
  timeoutMs: 20000,
  maxBytes: Object.freeze({
    mesh: 288 * 1024,
    coast: 256 * 1024,
    coastHue: 48 * 1024,
    day: 256 * 1024,
    dayHue: 48 * 1024,
  }),
});

// The mesh file (Assets/…/rock/coast/source/pack.mjs): a 40-byte header ("CRK1",
// points, faces, unpacked bytes, the box's corners), then one raw deflate stream
// of byte planes: indices counted back from the highest used so far, then x, y,
// z, u and v as differences from the point before.
export async function unpackCoastRock(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 40 || view.getUint32(0, true) !== 0x314b5243)
    throw new Error("Coast rock header");
  const points = view.getUint32(4, true),
    faces = view.getUint32(8, true),
    size = view.getUint32(12, true),
    box = Array.from({ length: 6 }, (_, i) => view.getFloat32(16 + i * 4, true));
  if (points > 65535 || faces > 65535 || size !== faces * 6 + points * 10)
    throw new Error("Coast rock size");
  const stream = new Blob([new Uint8Array(buffer, 40)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw")),
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length !== size) throw new Error("Coast rock stream");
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
  return { position, uv, index };
}

// For each point, the first one that stands at the same place: a table of the places met so
// far, looked up by the bits of their numbers (a zero has one form only).
function firstPlaces(position) {
  const count = position.length / 3,
    first = new Uint16Array(count),
    places = Float32Array.from(position, (value) => value + 0),
    bits = new Uint32Array(places.buffer);
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  for (let i = 0; i < count; i++) {
    const x = bits[i * 3],
      y = bits[i * 3 + 1],
      z = bits[i * 3 + 2];
    let slot = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    slot = (slot ^ (slot >>> 15)) & (size - 1);
    for (; table[slot] >= 0; slot = (slot + 1) & (size - 1)) {
      const at = table[slot] * 3;
      if (bits[at] === x && bits[at + 1] === y && bits[at + 2] === z) break;
    }
    if (table[slot] < 0) table[slot] = i;
    first[i] = table[slot];
  }
  return first;
}

// Smooth normals over each place, summed by area across the charts' seams, as
// the sheet's bake summed them.
export function coastRockGeometry({ position, uv, index }) {
  const normal = new Float32Array(position.length),
    first = firstPlaces(position);
  // Plain numbers all the way: the stone lands as the camera moves, and on a slow phone
  // small arrays here held a frame for a tenth of a second.
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3,
      b = index[t + 1] * 3,
      c = index[t + 2] * 3,
      ux = position[b] - position[a],
      uy = position[b + 1] - position[a + 1],
      uz = position[b + 2] - position[a + 2],
      vx = position[c] - position[a],
      vy = position[c + 1] - position[a + 1],
      vz = position[c + 2] - position[a + 2],
      nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const at = first[index[t + k]] * 3;
      normal[at] += nx;
      normal[at + 1] += ny;
      normal[at + 2] += nz;
    }
  }
  for (let i = 0; i < first.length; i++) {
    const at = first[i] * 3,
      length = Math.hypot(normal[at], normal[at + 1], normal[at + 2]);
    // Faces that fold back on themselves leave no direction: such a place looks up.
    if (first[i] === i)
      for (let k = 0; k < 3; k++) normal[at + k] = length ? normal[at + k] / length : k % 2;
    else for (let k = 0; k < 3; k++) normal[i * 3 + k] = normal[at + k];
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// The stacks alone, in under a thousand triangles, with the mesh's attributes: the
// program links with it, and the far shots keep their rocks, before the mesh is here.
export function coastRockStub({ box, points, index } = COAST_STAND_IN) {
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
    place = new Uint16Array(bytes(points).buffer),
    corners = new Uint16Array(bytes(index).buffer),
    position = new Float32Array(corners.length * 3);
  corners.forEach((point, i) => {
    for (let k = 0; k < 3; k++)
      position[i * 3 + k] = box[k] + (place[point * 3 + k] / 65535) * (box[k + 3] - box[k]);
  });
  return coastRockGeometry({
    position,
    uv: new Uint16Array(corners.length * 2),
    index: Uint16Array.from(corners, (_, i) => i),
  });
}

async function fetchBytes(url, { signal, maxBytes, fetcher = globalThis.fetch }) {
  const response = await fetcher(url, { signal, priority: "low" });
  if (!response.ok) throw new Error("Coast rock response");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error("Coast rock too large");
  return buffer;
}

const LIGHTS = ["coast", "coastHue", "day", "dayHue"];
export async function loadCoastRock(tier, { signal, fetcher } = {}) {
  const url = urls[tier] ?? urls.balanced,
    picture = (kind) =>
      loadCoastImage(url[kind], {
        signal,
        maxBytes: COAST_STONE.maxBytes[kind],
        orientation: null,
        ...(fetcher ? { fetcher } : {}),
      });
  const [mesh, ...lights] = await Promise.all([
    fetchBytes(url.mesh, { signal, maxBytes: COAST_STONE.maxBytes.mesh, fetcher }).then(
      unpackCoastRock,
    ),
    ...LIGHTS.map(picture),
  ]);
  const texture = (image, format, colorSpace, anisotropy) => {
    const map = new Texture(image);
    map.format = format;
    map.colorSpace = colorSpace;
    map.minFilter = LinearMipmapLinearFilter;
    map.magFilter = LinearFilter;
    map.generateMipmaps = true;
    map.flipY = false;
    map.unpackAlignment = 1;
    map.anisotropy = anisotropy;
    map.needsUpdate = true;
    return map;
  };
  return {
    geometry: coastRockGeometry(mesh),
    maps: Object.fromEntries(
      LIGHTS.map((kind, i) => [
        kind,
        i % 2
          ? texture(lights[i], RGBAFormat, NoColorSpace, 2)
          : texture(lights[i], RedFormat, NoColorSpace, 8),
      ]),
    ),
  };
}

// The stone's owner. It loads at low priority once the opening is revealed, and
// lands whole on an unseen tour cut, as the coast's maps do. A load that fails is
// tried once more. Until it is here the fault's shots stay out of the tour
// (terrain-build.js landShots()), and if it never comes they stay out for good.
export function createCoastRock({
  tier = "high",
  renderer,
  prepare = null,
  apply,
  load = loadCoastRock,
} = {}) {
  let active = false,
    revealed = false,
    disposed = false,
    landed = false,
    tries = 0,
    last = null,
    pending = null,
    owned = null;
  function start() {
    if (disposed || !active || !revealed || pending || owned || tries >= 2) return;
    tries++;
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), COAST_STONE.timeoutMs),
      current = (pending = { abort });
    load(tier, { signal: abort.signal })
      .then(
        (rock) => {
          if (pending !== current || disposed) return release(rock);
          owned = rock;
          // What its cut would have to send or work out is done before it, a piece an idle
          // moment. `prepare` gives the working out as steps, and apply() takes what is left.
          const steps = prepare?.(rock);
          stage(renderer, Object.values(rock.maps ?? {}), () => owned === rock)
            .catch(() => {})
            .then(() => steps && unhurried(steps, () => owned === rock && !landed))
            .catch(() => {});
        },
        () => {},
      )
      .finally(() => {
        clearTimeout(timer);
        if (pending === current) pending = null;
      });
  }
  return {
    // It is here, and the next cut lands it: the fault's shots can join the tour.
    get ready() {
      return landed || Boolean(owned);
    },
    setActive(next) {
      active = Boolean(next);
      if (active || !pending) return;
      pending.abort.abort();
      pending = null;
      tries--;
    },
    // eye: where the camera about to draw stands. The Next button's change of view is no
    // cut of the tour's, but the eye jumps.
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
    dispose() {
      disposed = true;
      pending?.abort.abort();
      pending = null;
      if (owned) release(owned);
      owned = null;
    },
  };
}
function release({ geometry, maps }) {
  geometry.dispose();
  for (const map of Object.values(maps)) {
    map.dispose();
    map.image?.close?.();
  }
}
