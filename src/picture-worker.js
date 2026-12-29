// A thread of its own to decode pictures on, for scene/pictures.js: { id, blob, options } in,
// { id, bitmap } back, the bitmap handed over, or { id } alone where it could not. A picture over
// `whole` pixels comes with its rows cut into `strips` of at most `strip` pixels, top to bottom, for the
// page to give the card one at a time. Only opaque pictures are that large (test/pictures.test.mjs): a
// copy of one with an alpha of its own could lose the colour under it.
globalThis.onmessage = async ({ data: { id, blob, options, whole = Infinity, strip = whole } }) => {
  let bitmap = null;
  const strips = [];
  try {
    bitmap = await createImageBitmap(blob, options);
    const { width, height } = bitmap,
      rows = Math.max(1, Math.floor(strip / width));
    if (width * height > whole)
      for (let y = 0; y < height; y += rows)
        strips.push(
          await createImageBitmap(bitmap, 0, y, width, Math.min(rows, height - y), {
            premultiplyAlpha: options?.premultiplyAlpha ?? "default",
            colorSpaceConversion: options?.colorSpaceConversion ?? "default",
          }),
        );
  } catch {
    // The page decodes it itself, or gives the card the whole picture.
    for (const part of strips.splice(0)) part.close();
  }
  globalThis.postMessage({ id, bitmap, strips }, bitmap ? [bitmap, ...strips] : []);
};
