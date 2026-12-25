import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from "three";

// The sea's waves: one tileable map of slopes from a wind-wave spectrum, built in script in
// idle slices (no download), laid over the water at a few sizes and headings (SEA.chop).
//
// The map holds a whole group of waves at two instants a quarter period apart (red and green:
// the slopes along and across the heading; blue and alpha: the same a quarter period on), so
// its crests run through their groups as real ones do instead of the picture sliding as one
// piece. Deep-water waves of wavenumber k turn at w = sqrt(g k). Over the map's two octaves
// that is a straight line, w = turn + slide * k, to within a few percent: sliding the map at
// `slide` (about the group speed) and turning its two instants into each other at `turn`
// gives every wave in it its own true speed.
export const SEA_WAVES = Object.freeze({
  size: 256,
  // Waves across the tile, longest to shortest, and how softly the band ends (octaves), so
  // that maps a band apart in size join into one even spectrum.
  band: Object.freeze([4.6, 20]),
  soft: 0.7,
  // How the energy gathers about the heading, for the longest and the shortest (cos^2s of
  // half the angle): the long waves keep their line, the short ones run every way.
  gather: Object.freeze([16, 5]),
  seed: 0x51ea,
  // The map's slope, in its own root mean squares, at the ends of its 8 bits.
  range: 4,
});
// Feet, as the estate's: g in feet a second squared.
export const WAVE_GRAVITY = 32.2;

const smoother = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
// The share of the slope's energy (per octave) the map holds at n waves across the tile.
export function waveBand(n, { band, soft } = SEA_WAVES) {
  const o = Math.log2(n);
  return (
    smoother((o - Math.log2(band[0])) / soft + 0.5) *
    (1 - smoother((o - Math.log2(band[1])) / soft + 0.5))
  );
}

// In-place radix-2 inverse transform of one line of `size` complex values (no scaling).
function lineTransform(re, im, size, at, step, tables) {
  const { order, cos, sin } = tables;
  for (let i = 0; i < size; i++) {
    const j = order[i];
    if (j <= i) continue;
    const a = at + i * step,
      b = at + j * step,
      r = re[a],
      m = im[a];
    re[a] = re[b];
    im[a] = im[b];
    re[b] = r;
    im[b] = m;
  }
  for (let half = 1; half < size; half *= 2) {
    const turn = size / (2 * half);
    for (let start = 0; start < size; start += 2 * half)
      for (let k = 0; k < half; k++) {
        const c = cos[k * turn],
          s = sin[k * turn],
          a = at + (start + k) * step,
          b = a + half * step,
          r = re[b] * c - im[b] * s,
          m = re[b] * s + im[b] * c;
        re[b] = re[a] - r;
        im[b] = im[a] - m;
        re[a] += r;
        im[a] += m;
      }
  }
}

// The map's bytes and what the shader needs of it, in short steps:
//   data    size x size RGBA bytes
//   slide   how fast it slides along its heading and `turn` how fast its instants turn, both
//           for a tile 1 unit wide with g = 1 (waveMotion() scales them)
//   strays  how far its waves' speeds stray from the true ones (root mean square, a share)
export function* seaWaveSteps(settings = SEA_WAVES) {
  const { size, gather, band, seed, range } = settings,
    cells = size * size;
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state + 0.5) / 4294967296;
  };
  const along = [new Float32Array(cells), new Float32Array(cells)],
    across = [new Float32Array(cells), new Float32Array(cells)];
  // w = turn + slide k, fitted by least squares over the spectrum's energy.
  let e = 0,
    ek = 0,
    ekk = 0,
    ew = 0,
    ekw = 0;
  const waves = [],
    top = Math.min(size / 2 - 1, Math.ceil(band[1] * 2 ** settings.soft)),
    octaves = Math.log2(band[1] / band[0]);
  for (let z = -top; z <= top; z++) {
    for (let x = -top; x <= top; x++) {
      const n = Math.hypot(x, z);
      if (n < 1) continue;
      const share = waveBand(n, settings);
      if (share <= 0) continue;
      const u = smoother(Math.log2(n / band[0]) / octaves),
        s = gather[0] + (gather[1] - gather[0]) * u,
        // Even energy an octave: each wave's share falls with the number at its size.
        spread = Math.max(0, (1 + x / n) / 2) ** s * (0.6 + 0.4 * Math.sqrt(s / Math.PI)),
        energy = (share * spread) / (n * n);
      if (energy < 1e-7) continue;
      // A Gaussian sea: random phase, Rayleigh height.
      const a = Math.sqrt(-Math.log(random()) * energy),
        phase = 2 * Math.PI * random(),
        k = 2 * Math.PI * n,
        kx = 2 * Math.PI * x,
        w = Math.sqrt(k),
        at = ((z + size) % size) * size + ((x + size) % size);
      along[0][at] = (a * Math.cos(phase) * x) / n;
      along[1][at] = (a * Math.sin(phase) * x) / n;
      across[0][at] = (a * Math.cos(phase) * z) / n;
      across[1][at] = (a * Math.sin(phase) * z) / n;
      e += energy;
      ek += energy * kx;
      ekk += energy * kx * kx;
      ew += energy * w;
      ekw += energy * kx * w;
      waves.push(energy, kx, w);
    }
    if ((z + top) % 8 === 7) yield;
  }
  const slide = (ekw - (ek * ew) / e) / (ekk - (ek * ek) / e),
    turn = (ew - slide * ek) / e;
  let strays = 0;
  for (let i = 0; i < waves.length; i += 3)
    strays += waves[i] * ((turn + slide * waves[i + 1]) / waves[i + 2] - 1) ** 2;
  strays = Math.sqrt(strays / e);
  yield;
  const bits = Math.log2(size),
    tables = {
      order: Uint16Array.from({ length: size }, (_, i) => {
        let r = 0;
        for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
        return r;
      }),
      cos: Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size)),
      sin: Float32Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size)),
    };
  for (const [re, im] of [along, across])
    for (const [stride, step] of [
      [size, 1],
      [1, size],
    ])
      for (let line = 0; line < size; line++) {
        lineTransform(re, im, size, line * stride, step, tables);
        if (line % 16 === 15) yield;
      }
  let sum = 0;
  for (let i = 0; i < cells; i++)
    sum += along[0][i] ** 2 + across[0][i] ** 2 + along[1][i] ** 2 + across[1][i] ** 2;
  // The slope's root mean square is 1 (both ways together) before `range`.
  const scale = 127.5 / (range * Math.sqrt(sum / (2 * cells)));
  yield;
  const data = new Uint8Array(cells * 4),
    planes = [along[0], across[0], along[1], across[1]];
  for (let c = 0; c < 4; c++) {
    const plane = planes[c];
    for (let i = 0; i < cells; i++)
      data[i * 4 + c] = Math.min(255, Math.max(0, Math.round(127.5 + plane[i] * scale)));
    yield;
  }
  return { size, data, slide, turn, strays };
}
// The whole map at once (tests and tools).
export function seaWaveMap(settings = SEA_WAVES) {
  const steps = seaWaveSteps(settings);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

// The map raised in idle slices of at most `sliceMs`, then handed to `done`; returns its stop().
export function raiseSeaWaves(done, { host = globalThis, sliceMs = 8, now = Date.now } = {}) {
  const steps = seaWaveSteps();
  let stopped = false;
  const idle = (task) =>
    host.requestIdleCallback
      ? host.requestIdleCallback(task, { timeout: 100 })
      : host.setTimeout(task, 50);
  idle(function slice(deadline) {
    if (stopped) return;
    const room = Math.min(sliceMs, deadline?.timeRemaining?.() ?? sliceMs) / 2,
      from = now();
    let next;
    // Half the slice at most is begun, so a step that runs long still ends inside it.
    do next = steps.next();
    while (!next.done && now() - from < room);
    if (next.done) done(next.value);
    else idle(slice);
  });
  return () => {
    stopped = true;
  };
}

// The fit of SEA_WAVES' own spectrum, restated for the shader (test/sea-waves.test.mjs holds
// it to the map): slide and turn for a tile 1 wide with g = 1.
export const WAVE_FIT = Object.freeze({ slide: 0.057737, turn: 4.59998 });
// A map laid `tile` feet wide: feet a second along its heading, radians a second of its turn.
export const waveMotion = (tile, fit = WAVE_FIT) => ({
  slide: fit.slide * Math.sqrt(WAVE_GRAVITY * tile),
  turn: fit.turn * Math.sqrt(WAVE_GRAVITY / tile),
});

export function seaWaveTexture({ size, data }) {
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.name = "sea-waves";
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 2;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}
