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
import { CLOUD_NEARER, cloudDrift, cloudGrowth, PLATE_WINDOWS, plateWarp } from "./clouds.js";

export function createSceneAtmosphere({
  parent,
  profile,
  assetTier = profile?.tier ?? "high",
  sendPlate = null,
  phone = false,
}) {
  const root = new Group();
  parent.add(root);

  let skyMaterial = null;
  let disposed = false;
  let film = false;
  // The clouds' clock (seconds of scene time; it holds under reduced motion).
  let clock = 0,
    // When the shot on screen was cut to, from which its clouds drift, and whether they hold still.
    cutAt = 0,
    // When what they grow into was there, if that was after the cut.
    growsAt = null,
    still = false;
  let wanted = null,
    cloudOwner = null,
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
          send: sendPlate,
          phone,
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

  function applyClouds() {
    cloudOwner?.setEnabled(film);
    prepareClouds();
  }

  // Shows a plate with its own window and horizon's fill (clouds.js PLATE_WINDOWS).
  function commitPlate(key) {
    const changed = cloudOwner?.commit(key) ?? false,
      shown = cloudOwner?.shown;
    if (shown) {
      const u = skyMaterial.uniforms,
        { turn, rise, top } = plateWarp(shown, key === "watch");
      u.uPlateAz.value.set(...turn);
      u.uPlateAlt.value.set(...rise);
      u.uPlateTop.value.set(...top);
      u.uHorizonFill.value = PLATE_WINDOWS[shown].fill ?? 0;
      u.uCloudReach.value = PLATE_WINDOWS[shown].flow ?? 0;
      u.uCloudFar.value = PLATE_WINDOWS[shown].far ?? 0;
    }
    if (changed) growsAt = null;
    wanted = key;
    if (shown && shown !== key)
      void cloudOwner.turnTo(key).then((here) => here && wanted === key && commitPlate(key));
    return changed;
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
    // The plate for the shot on screen (cloud-plate.js), or the shared one until it is here.
    commitSky: commitPlate,
    async prepareOpening(plate) {
      await prepareClouds();
      await cloudOwner?.want(plate);
      return commitPlate(plate);
    },
    // On a cut the shot's clouds start their drift.
    startShot() {
      cutAt = clock;
    },
    setRevealed() {
      cutAt = clock;
      cloudOwner?.startBackground();
    },
    // Each frame, and on a cut: the clouds drift, and a plate that shows its sun turns with the
    // star, both as far off as each other. `eye` and `star`: their world positions.
    followSun(eye, star, shown = false) {
      const u = skyMaterial?.uniforms;
      if (!u) return;
      const { sun, bare } = PLATE_WINDOWS[cloudOwner?.shown] ?? {},
        drift = still ? 0 : cloudDrift(clock - cutAt);
      u.uPlateTurn.value = drift;
      u.uCloudDrift.value = CLOUD_NEARER.share * drift;
      u.uCloudTime.value = clock;
      if (!cloudOwner?.grows) growsAt = null;
      else growsAt ??= clock;
      u.uCloudGrow.value =
        still || growsAt === null ? 0 : cloudGrowth(clock - Math.max(cutAt, growsAt));
      u.uPlateSun.value.w = 0;
      if (sun === undefined && !shown) return;
      const x = star.x - eye.x,
        y = star.y - eye.y,
        z = star.z - eye.z,
        reach = Math.hypot(x, y, z),
        turn = Math.atan2(z, x) - (sun * Math.PI) / 180 + drift;
      u.uPlateSun.value.set(x / reach, y / reach, z / reach, bare && !shown ? 0 : 1);
      if (sun !== undefined) u.uPlateTurn.value = Math.atan2(Math.sin(turn), Math.cos(turn));
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      cloudOwner?.dispose();
      root.visible = false;
      skyMaterial = null;
      return true;
    },
    setSkyMaterial(material) {
      if (disposed) return false;
      skyMaterial = material;
      cloudOwner?.setTarget(material?.uniforms);
      applyClouds();
      return true;
    },
    setFilmTreatment(active) {
      if (disposed) return false;
      film = Boolean(active);
      applyClouds();
      applyOverlayBlending();
      return true;
    },
    update({ elapsedSeconds = 0, reducedMotion = false } = {}) {
      if (disposed) return false;
      still = reducedMotion;
      if (!still) clock = elapsedSeconds;
      return true;
    },
  };
}
