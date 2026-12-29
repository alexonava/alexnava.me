import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";
import {
  createStoneDetailController,
  GROUND_DETAIL_SETTINGS,
  slateMaterialUrl,
} from "./stone-detail.js";
import { SLATE_TILING } from "./mud-ground.js";
import { createSoilRoughness } from "./soil-roughness.js";
import { PLAIN_KINDS, plainUrl, readyPlainTexture } from "./plain-ground.js";

export const EARTH = Object.freeze({ width: 384, subdivisions: 128 });

// The film terrain's map set, "slate": the seamless slate v2 tile, repeated
// every 22 units at the classic ground's normal strength, with no roughness
// map, plus a 512 detail map shared by both tiers and, on high, the close soil's grit
// and relief maps (mud-ground.js samples these at their own scales). Phones and laptops
// (balanced) take the lite ground, which has no close soil, so they load neither.
const SLATE_KINDS = Object.freeze(["color", "normal", "detail", "grit", "relief"]),
  SOIL_KINDS = Object.freeze(["grit", "relief"]);
export const FILM_GROUND_PRESETS = Object.freeze({
  slate: Object.freeze({
    kinds: SLATE_KINDS,
    urlFor: slateMaterialUrl,
    sizeFor: (kind, size) => (kind === "detail" ? 512 : size),
    kindsFor: (tier) =>
      tier === "high" ? SLATE_KINDS : SLATE_KINDS.filter((kind) => !SOIL_KINDS.includes(kind)),
    tile: SLATE_TILING.tile,
    wrap: RepeatWrapping,
    normalScale: GROUND_DETAIL_SETTINGS.normalScale,
    material: "Cracked Desert Ground",
  }),
  // The coast's wet plain (plain-ground.js): its form, water and light, each drawn once over the
  // plain, and one repeating tile. Plain damp sand shows until they land.
  plain: Object.freeze({
    kinds: PLAIN_KINDS,
    // `size` is the picture's own (sizeFor): 1024, or 512 on balanced, where the tile is 384.
    urlFor: (kind, size) => plainUrl(`plain-${kind}`, size === 1024 ? "high" : "balanced"),
    sizeFor: (kind, size) => (kind === "tile" && size === 512 ? 384 : size),
    kindsFor: () => PLAIN_KINDS,
    ready: (texture, kind, anisotropy) =>
      readyPlainTexture(texture, `plain-${kind}`, Math.min(4, anisotropy)),
    material: "Wet Sand",
  }),
});

export function createEarthDetail({
  preset: presetName = "plain",
  profile,
  anisotropy,
  publish,
  restore,
  report,
  loadImage,
  publishSoilRoughness,
  reportSoil,
  loadSoilImage,
  requestFrame,
  createCanvas = () => document.createElement("canvas"),
}) {
  const preset = FILM_GROUND_PRESETS[presetName];
  if (!preset) throw new Error(`Unknown film ground preset: ${presetName}`);
  let active = false,
    disposed = false,
    current = profile,
    context = {},
    maps = null;
  function sync() {
    detail.applyQuality(active ? current : { tier: "low" }, active ? context : {});
    soil?.setActive(active);
    soil?.applyQuality(current, context);
  }
  function clear() {
    restore(); // Restore material bindings before disposing their resources.
    if (maps) Object.values(maps).forEach((texture) => texture.dispose());
    maps = null;
  }
  const soil =
    typeof publishSoilRoughness === "function"
      ? createSoilRoughness({
          profile,
          anisotropy,
          publish: publishSoilRoughness,
          report: reportSoil,
          loadImage: loadSoilImage,
          requestFrame,
        })
      : null;
  const detail = createStoneDetailController({
    profile: { tier: "low" },
    loadImage,
    report,
    kinds: preset.kinds,
    urlFor: preset.urlFor,
    sizeFor: preset.sizeFor,
    kindsFor: preset.kindsFor,
    apply(sources) {
      const next = {};
      try {
        for (const kind of preset.kinds) {
          const source = sources[kind];
          if (!source) continue;
          const canvas = createCanvas();
          canvas.width = source.width;
          canvas.height = source.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Film ground canvas unavailable");
          ctx.drawImage(source, 0, 0);
          const texture = (next[kind] = new CanvasTexture(canvas));
          if (preset.ready) {
            preset.ready(texture, kind, anisotropy);
            continue;
          }
          texture.wrapS = texture.wrapT = preset.wrap;
          texture.repeat.setScalar(EARTH.width / preset.tile);
          texture.anisotropy = anisotropy;
          if (kind === "color") texture.colorSpace = SRGBColorSpace;
        }
        clear();
        maps = next;
        if (preset.ready) {
          publish({
            colorMap: null,
            normalMap: null,
            bumpMap: null,
            normalScale: 1,
            plainMaps: maps,
          });
          return;
        }
        // filmTiled: the repeat already spans the 384-unit film terrain, so
        // index.js must not rescale it from the 176-unit ground disc.
        publish({
          colorMap: maps.color,
          normalMap: maps.normal,
          roughnessMap: maps.roughness ?? null,
          detailMap: maps.detail ?? null,
          gritMap: maps.grit ?? null,
          reliefMap: maps.relief ?? null,
          bumpMap: null,
          normalScale: preset.normalScale,
          filmTiled: true,
        });
      } catch (error) {
        if (maps !== next) Object.values(next).forEach((texture) => texture.dispose());
        throw error;
      }
    },
    reset: clear,
  });
  return {
    setActive(next) {
      if (disposed) return;
      active = Boolean(next);
      sync();
    },
    applyQuality(next, nextContext = {}) {
      if (disposed) return;
      current = next;
      context = nextContext;
      sync();
    },
    update(frame) {
      return soil?.update(frame) ?? false;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      try {
        soil?.dispose();
      } finally {
        detail.dispose();
      }
      return true;
    },
  };
}
