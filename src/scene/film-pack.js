import {
  CompressedTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RED_GREEN_RGTC2_Format,
  RGFormat,
  UnsignedByteType,
} from "three";

// The film's light maps come as small pictures and stand on the card as block-compressed
// pairs of channels, a byte a texel (two on a card without that format), where the pictures
// themselves would take five for the same two suns. Red is the strongest channel of every
// hue, so a hue is stored as green and blue over red. All of it runs in slices of a few
// milliseconds a frame.
export const FILM_PACK = Object.freeze({ sliceMs: 4, rows: 128 });

const clampRow = (at, end) => (at < end ? at : end - 1);

// One channel's blocks (RGTC): two ends and sixteen steps between them, eight bytes each,
// `stride` bytes apart. src: one byte a texel.
export function packBlocks(src, width, height, out, offset, stride, from = 0, to = height) {
  const across = Math.ceil(width / 4);
  for (let y = from; y < to; y += 4)
    for (let bx = 0; bx < across; bx++) {
      let low = 255,
        high = 0;
      for (let j = 0; j < 4; j++) {
        const row = clampRow(y + j, height) * width;
        for (let i = 0; i < 4; i++) {
          const v = src[row + clampRow(bx * 4 + i, width)];
          if (v < low) low = v;
          if (v > high) high = v;
        }
      }
      const at = offset + ((y >> 2) * across + bx) * stride;
      out[at] = high;
      out[at + 1] = low;
      const scale = high > low ? 7 / (high - low) : 0;
      // Steps down from the high end: 0 is the high end, 1 the low one, 2 to 7 lie between.
      for (let half = 0; half < 2; half++) {
        let bits = 0;
        for (let j = 0; j < 2; j++) {
          const row = clampRow(y + half * 2 + j, height) * width;
          for (let i = 0; i < 4; i++) {
            const step = ((high - src[row + clampRow(bx * 4 + i, width)]) * scale + 0.5) | 0,
              code = step === 0 ? 0 : step === 7 ? 1 : step + 1;
            bits |= code << ((j * 4 + i) * 3);
          }
        }
        if (!scale) bits = 0;
        out[at + 2 + half * 3] = bits & 255;
        out[at + 3 + half * 3] = (bits >> 8) & 255;
        out[at + 4 + half * 3] = (bits >> 16) & 255;
      }
    }
}

function halve(src, width, height, out, from, to) {
  const across = Math.max(width >> 1, 1);
  for (let y = from; y < to; y++) {
    const a = clampRow(y * 2, height) * width,
      b = clampRow(y * 2 + 1, height) * width;
    for (let x = 0; x < across; x++) {
      const p = clampRow(x * 2, width),
        q = clampRow(x * 2 + 1, width);
      out[y * across + x] = (src[a + p] + src[a + q] + src[b + p] + src[b + q] + 2) >> 2;
    }
  }
}

// A picture's rows, `rows` at a time. A browser that guards its canvases may hand back
// noise: then nothing here can be trusted, and the load fails as a whole.
function reader(width, rows) {
  const canvas =
      typeof OffscreenCanvas === "function"
        ? new OffscreenCanvas(width, rows)
        : Object.assign(document.createElement("canvas"), { width, height: rows }),
    context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  context.fillStyle = "rgb(200,120,40)";
  context.fillRect(0, 0, 2, 2);
  const seen = context.getImageData(0, 0, 2, 2).data;
  if ([200, 120, 40].some((v, k) => Math.abs(seen[k] - v) > 3 || Math.abs(seen[12 + k] - v) > 3))
    throw new Error("Film maps unreadable");
  return (image, y, count) => {
    context.drawImage(image, 0, y, width, count, 0, 0, width, count);
    return context.getImageData(0, 0, width, count).data;
  };
}

// Two channels of one texture, with every smaller copy. planes: [first, second], each
// {image, take(pixels, i)}: one byte from the four of a pixel.
function* pack(planes, blocks, read) {
  let { width, height } = planes[0].image,
    source = planes.map(() => new Uint8Array(width * height));
  if (planes.some(({ image }) => image.width !== width || image.height !== height))
    throw new Error("Film maps differ in size");
  const lines = read ?? reader(width, FILM_PACK.rows);
  for (let k = 0; k < 2; k++)
    for (let y = 0; y < height; y += FILM_PACK.rows) {
      const count = Math.min(FILM_PACK.rows, height - y),
        pixels = lines(planes[k].image, y, count),
        out = source[k],
        { take } = planes[k];
      for (let i = 0, at = y * width; i < width * count; i++) out[at + i] = take(pixels, i * 4);
      yield;
    }
  const mipmaps = [];
  for (;;) {
    let data;
    if (blocks) {
      data = new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * 16);
      for (let k = 0; k < 2; k++)
        for (let y = 0; y < height; y += FILM_PACK.rows) {
          packBlocks(
            source[k],
            width,
            height,
            data,
            k * 8,
            16,
            y,
            Math.min(y + FILM_PACK.rows, height),
          );
          yield;
        }
    } else {
      data = new Uint8Array(width * height * 2);
      for (let i = 0; i < width * height; i++) {
        data[i * 2] = source[0][i];
        data[i * 2 + 1] = source[1][i];
      }
      yield;
    }
    mipmaps.push({ data, width, height });
    if (width === 1 && height === 1) return mipmaps;
    const w = Math.max(width >> 1, 1),
      h = Math.max(height >> 1, 1),
      smaller = [];
    for (const plane of source) {
      const out = new Uint8Array(w * h);
      for (let y = 0; y < h; y += FILM_PACK.rows) {
        halve(plane, width, height, out, y, Math.min(y + FILM_PACK.rows, h));
        yield;
      }
      smaller.push(out);
    }
    [source, width, height] = [smaller, w, h];
  }
}

function pairTexture(mipmaps, blocks, anisotropy) {
  const { width, height, data } = mipmaps[0],
    map = blocks
      ? new CompressedTexture(mipmaps, width, height, RED_GREEN_RGTC2_Format, UnsignedByteType)
      : new DataTexture(data, width, height, RGFormat, UnsignedByteType);
  map.mipmaps = mipmaps;
  map.colorSpace = NoColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = false;
  map.flipY = false;
  map.unpackAlignment = 1;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;
  return map;
}

// Runs a job made of short steps (a generator) to its end, a slice at a time. `wait` ends when the
// page can spare the next slice, and throws once nobody wants the job.
export async function inSlices(work, { wait, now = () => performance.now(), sliceMs }) {
  for (let until = 0; ;) {
    if (now() >= until) {
      await wait();
      until = now() + sliceMs;
    }
    const { done, value } = work.next();
    if (done) return value;
  }
}

const grey = (image) => ({ image, take: (p, i) => p[i] }),
  overRed = (image, channel) => ({
    image,
    take: (p, i) => Math.min(255, Math.round((p[i + channel] * 255) / Math.max(p[i], 1))),
  });

// {coast, coastHue, day, dayHue} pictures to {light, coastHue, dayHue} maps: `light` holds the
// low sun's grey in red and the higher sun's in green. wait, now: inSlices().
export async function packLight(images, { blocks, wait, read, now }) {
  const made = [];
  try {
    for (const [planes, anisotropy] of [
      [[grey(images.coast), grey(images.day)], 8],
      [[overRed(images.coastHue, 1), overRed(images.coastHue, 2)], 2],
      [[overRed(images.dayHue, 1), overRed(images.dayHue, 2)], 2],
    ]) {
      const { sliceMs } = FILM_PACK,
        mipmaps = await inSlices(pack(planes, blocks, read), { wait, now, sliceMs });
      made.push(pairTexture(mipmaps, blocks, anisotropy));
    }
  } catch (error) {
    for (const map of made) map.dispose();
    throw error;
  }
  const [light, coastHue, dayHue] = made;
  return { light, coastHue, dayHue };
}

// Whether the card reads the compressed form.
export const packsBlocks = (renderer) =>
  Boolean(renderer?.extensions?.has?.("EXT_texture_compression_rgtc"));
