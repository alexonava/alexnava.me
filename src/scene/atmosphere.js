import {
  AdditiveBlending,
  CustomBlending,
  Group,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  ZeroFactor,
} from "three";
import { celestialTier } from "./solar-body.js";
import { plateWarp, readCloudLook } from "./cloud-look.js";

export function createSceneAtmosphere({ parent, profile, assetTier = profile?.tier ?? "high" }) {
  const root = new Group();
  parent.add(root);

  let skyMaterial = null;
  let disposed = false;
  let skyTier = celestialTier(profile),
    lean = Boolean(profile?.lean);
  let film = false;
  const look = readCloudLook();
  // A path-traced plate brings its own window (cloud-look.js).
  function setPlateWarp() {
    const u = skyMaterial?.uniforms;
    if (!u?.uPlateAz || !cloudOwner?.shown) return;
    const warp = plateWarp(cloudOwner.shown);
    u.uPlateAz.value.set(...warp.turn);
    u.uPlateAlt.value.set(...warp.rise);
    u.uPlateTop.value.set(...warp.top);
    u.uLowFill.value = { "broken-coast": 11, "root-and-lantern": 0.6 }[cloudOwner.shown] ?? 0;
  }
  let cloudOwner = null,
    cloudPending = null;

  function prepareClouds() {
    if (
      disposed ||
      cloudOwner ||
      cloudPending ||
      !skyMaterial?.uniforms.uCloudMap ||
      typeof window === "undefined"
    )
      return cloudPending ?? cloudOwner?.prepare() ?? Promise.resolve(false);
    cloudPending = import("./cloud-plate.js")
      .then((module) => {
        if (disposed) return;
        cloudOwner = module.createCloudPlate({
          uniforms: skyMaterial.uniforms,
          tier: assetTier,
          ...(look === "painted" ? {} : module.cloudLookPlates(look)),
        });
        cloudOwner.setEnabled(film);
        return cloudOwner.prepare();
      })
      .catch(() => {})
      .finally(() => {
        cloudPending = null;
      });
    return cloudPending;
  }

  function applySkyQuality() {
    const layers = skyMaterial?.uniforms.uNebulaLayers;
    // The lean path (quality.js) draws one nebula layer.
    if (layers) layers.value = film ? (lean ? 1 : skyTier === "balanced" ? 2 : 3) : 0;
    cloudOwner?.setEnabled(film);
    prepareClouds();
  }

  // In film a normal or additive overlay under this root blends its colour as
  // before but keeps the alpha the opaque sky wrote, its depth layer
  // (depth-layers.js), so it dissolves with the sky. film-scene.js makes the sky
  // opaque first, so it is skipped.
  const overlayBlending = new Map();
  function applyOverlayBlending() {
    if (!film) {
      overlayBlending.forEach((original, material) => Object.assign(material, original));
      overlayBlending.clear();
      return;
    }
    root.traverse((object) => {
      for (const material of [object.material].flat()) {
        if (!material?.transparent || overlayBlending.has(material)) continue;
        const { blending, blendSrc, blendDst, blendSrcAlpha, blendDstAlpha } = material;
        if (blending !== NormalBlending && blending !== AdditiveBlending) continue;
        const original = { blending, blendSrc, blendDst, blendSrcAlpha, blendDstAlpha };
        overlayBlending.set(material, original);
        Object.assign(material, {
          blending: CustomBlending,
          blendSrc: SrcAlphaFactor,
          blendDst: blending === AdditiveBlending ? OneFactor : OneMinusSrcAlphaFactor,
          blendSrcAlpha: ZeroFactor,
          blendDstAlpha: OneFactor,
        });
      }
    });
  }

  return {
    lifecycleOrder: 30,
    root,
    // The plate for the shot on screen (cloud-plate.js): its own sun's, else the moon's.
    commitSky(plate = "moon") {
      const changed = cloudOwner?.commit(plate) ?? false;
      setPlateWarp();
      return changed;
    },
    get shownPlate() {
      return cloudOwner?.shown ?? null;
    },
    async prepareOpening(plate = "moon") {
      await prepareClouds();
      await cloudOwner?.want?.(plate);
      const changed = cloudOwner?.commit(plate) ?? false;
      setPlateWarp();
      return changed;
    },
    setRevealed(watchOpening = false) {
      cloudOwner?.startBackground(watchOpening);
    },
    applyQuality(nextProfile = {}) {
      if (disposed) return false;
      skyTier = celestialTier(nextProfile);
      lean = Boolean(nextProfile?.lean);
      applySkyQuality();
      return true;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      cloudOwner?.dispose();
      root.visible = false;
      if (skyMaterial?.uniforms.uNebulaLayers) skyMaterial.uniforms.uNebulaLayers.value = 0;
      skyMaterial = null;
      return true;
    },
    setSkyMaterial(material) {
      if (disposed) return false;
      if (skyMaterial !== material && skyMaterial?.uniforms.uNebulaLayers) {
        skyMaterial.uniforms.uNebulaLayers.value = 0;
      }
      skyMaterial = material;
      cloudOwner?.setTarget(material?.uniforms);
      applySkyQuality();
      return true;
    },
    setFilmTreatment(active) {
      if (disposed) return false;
      film = Boolean(active);
      applySkyQuality();
      applyOverlayBlending();
      return true;
    },
    update({ elapsedSeconds = 0, reducedMotion = false } = {}) {
      if (disposed) return false;
      if (!reducedMotion && skyMaterial?.uniforms.uTime)
        skyMaterial.uniforms.uTime.value = elapsedSeconds;
      return true;
    },
  };
}
