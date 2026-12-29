// A thread of its own to decode pictures on, for scene/pictures.js: { id, blob, options } in,
// { id, bitmap } back, the bitmap handed over, or { id } alone where it could not.
globalThis.onmessage = async ({ data: { id, blob, options } }) => {
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob, options);
  } catch {
    // The page decodes it itself.
  }
  globalThis.postMessage({ id, bitmap }, bitmap ? [bitmap] : []);
};
