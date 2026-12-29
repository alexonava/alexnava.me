// Authored materials are optional scene resources. Nothing here runs in the UI
// bundle or delays the first procedural frame.
async function loadStoneImage(url, { signal }) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Stone material response: ${response.status}`);
  return createImageBitmap(await response.blob());
}

export const GROUND_DETAIL_SETTINGS = Object.freeze({
  normalScale: 0.45,
});

// The slate preset's maps stay in the project alone: no page asks for them, so the build publishes none.
export const slateMaterialUrl = (kind, size) => `/images/materials/slate-${kind}-${size}.webp`;

export function createStoneDetailController({
  profile,
  apply,
  reset,
  report = () => {},
  loadImage = loadStoneImage,
  kinds,
  urlFor,
  // Pixel size of one kind at the tier's size: a shared map keeps its own.
  sizeFor = (kind, size) => size,
  // The kinds a tier loads (all of them unless a preset says otherwise).
  kindsFor = () => kinds,
}) {
  let disposed = false;
  let revision = 0;
  let currentTier;
  let pending = null;
  let rendered = false;

  // context.assetTier (adaptive quality) keeps the startup map size loaded.
  function applyQuality(nextProfile = {}, context = {}) {
    if (disposed) return false;
    const requested = context?.assetTier ?? nextProfile.tier;
    const tier = ["high", "balanced"].includes(requested) ? requested : null;
    if (tier === currentTier) return false;
    currentTier = tier;
    const requestRevision = ++revision;
    pending?.abort();
    pending = null;
    if (rendered) {
      reset({ disposing: false });
      rendered = false;
    }
    if (!tier) {
      report({ status: "procedural", tier: requested });
      return true;
    }

    const controller = new AbortController();
    pending = controller;
    const size = tier === "high" ? 1024 : 512,
      tierKinds = kindsFor(tier);
    report({ status: "loading", tier });
    void (async () => {
      const results = await Promise.allSettled(
        tierKinds.map(async (kind) => {
          try {
            return await loadImage(urlFor(kind, sizeFor(kind, size)), {
              signal: controller.signal,
            });
          } catch (error) {
            controller.abort();
            throw error;
          }
        }),
      );
      const images = results
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);
      try {
        if (disposed || requestRevision !== revision) return;
        pending = null;
        if (controller.signal.aborted || results.some((result) => result.status === "rejected")) {
          report({ status: "fallback", tier });
          return;
        }
        if (
          images.some(
            (image, i) =>
              image.width !== sizeFor(tierKinds[i], size) ||
              image.height !== sizeFor(tierKinds[i], size),
          )
        ) {
          report({ status: "fallback", tier });
          return;
        }
        try {
          apply({ ...Object.fromEntries(tierKinds.map((kind, i) => [kind, images[i]])), tier });
          rendered = true;
          report({ status: "ready", tier });
        } catch {
          // A failed canvas upload must not leave a partially authored surface.
          reset({ disposing: false });
          report({ status: "fallback", tier });
        }
      } finally {
        images.forEach((image) => image.close?.());
      }
    })();
    return true;
  }

  const controller = {
    lifecycleOrder: 21,
    applyQuality,
    dispose() {
      if (disposed) return false;
      disposed = true;
      revision += 1;
      pending?.abort();
      pending = null;
      if (rendered) reset({ disposing: true });
      rendered = false;
      return true;
    },
  };
  applyQuality(profile);
  return controller;
}
