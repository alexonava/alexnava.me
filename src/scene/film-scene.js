import { filmSwitch } from "./film-switch.js";
import { DIRECTED_SHOTS, measureShot, measureShotSteps } from "./directed-shots.js";
import { EARTH } from "./filmic-earth.js";
import { MIST_PARS, MIST_UNIFORMS } from "./drifting-mist.js";
import {
  CLOUD_BREAK_UNIFORM,
  SHOT_ROAD,
  UPRIGHT_SUN_UNIFORM,
  FOAM_LOOSE_UNIFORM,
  FALLS_FACE_UNIFORM,
  COAST_MOOD,
  FLASH_GROUND,
  HIGHLIGHT_GLSL,
  HIGHLIGHT_UNIFORM,
  HORIZON_AIR_UNIFORM,
  TEXT_NEAR,
} from "./film-light.js";
import { OPEN_SEA, RANGE_MIST } from "./hill-silhouette.js";
import { SLATE_TEXT_GUARD } from "./mud-ground.js";
import { createCinematicCamera, cinematicSafeArea } from "./cinematic.js";
import { grassMaterial, GROWTH } from "./estate-ground-detail.js";
import { ESTATE, estatePathDistance } from "./estate-layout.js";
import { rockKeepouts } from "./rock-scatter.js";
import { watchMeasure } from "./opening-star.js";

// Borrow existing resources; restore originals before freeing the derived terrain.
export function createFilmScene({
  ground,
  groundHeight,
  rendering,
  atmosphere,
  skyMaterial,
  onGroundChange = () => {},
  invalidate = () => {},
  tour,
  loadTerrain = () => import("./terrain-build.js"),
  groundDetail = () => null,
}) {
  let active = false,
    disposed = false,
    terrain = null,
    settled = null,
    pending = null,
    prelink = null,
    landed = false,
    failed = false,
    undo = [];
  const releasePrelink = () => prelink?.then((handle) => handle?.release());
  const originalGeometry = ground.geometry;
  // The scene opens in film: the sky is opaque and the lens graded for it before anything
  // links, so turning the film on changes no program. Turning it off restores both.
  const skyTransparent = skyMaterial.transparent;
  skyMaterial.transparent = false;
  rendering.postprocessPipeline?.setFilmTreatment?.(true);
  return {
    lifecycleOrder: 18,
    get ready() {
      return pending;
    },
    get active() {
      return active;
    },
    get openingState() {
      return settled?.openingState ?? null;
    },
    // Whether the film's own ground has landed (its first commit), or will not: until one
    // is true the tour holds its cut to a ground shot (index.js).
    get landed() {
      return landed;
    },
    get failed() {
      return failed;
    },
    // The ground's maps are final: its shaded program starts linking now
    // (terrain-build.js prelinkSlateGround()), beside the terrain's build.
    prelinkGround() {
      if (disposed || !active || settled || prelink) return;
      prelink = loadTerrain()
        .then(({ prelinkSlateGround }) =>
          disposed || settled ? null : (prelinkSlateGround?.(ground, rendering) ?? null),
        )
        .catch(() => null);
    },
    // Each of these meshes drawn once out of sight (draw-ahead.js, in the terrain's chunk), when
    // the driver has had its time after a link of `linkMs` (terrain-build.js driverWait()).
    async drawAhead(meshes, { linkMs = 0, valid }) {
      const { drawAhead, driverWait } = await loadTerrain();
      const wait = driverWait?.(linkMs);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      return drawAhead?.(rendering, meshes, { valid });
    },
    async prepareOpening(frame) {
      const height = await pending;
      if (disposed || !active || !height?.prepareOpening) return false;
      return height.prepareOpening(frame);
    },
    setActive(next) {
      if (disposed || active === Boolean(next)) return;
      active = Boolean(next);
      if (active) {
        if (terrain && !settled) ground.geometry = terrain;
        // The lazy owner prepares terrain and shore together, then lands them
        // unseen. Ready publishes the prepared sampler for parallel rock loads;
        // its delegated height follows the visible ground until that commit.
        pending ||= loadTerrain()
          .then(async ({ createEarthGeometry, prepareShore, settleRoots }) => {
            if (disposed) return;
            const built = await createEarthGeometry(
              groundHeight,
              EARTH,
              rendering,
              tour,
              () => disposed,
              typeof settleRoots === "function",
            );
            if (!built) return;
            // The roots' settlement seats the grass on this terrain and hangs the litter and
            // the rushes under it, so the grass stands first; the film's ground has then
            // landed with it (`landed`).
            await groundDetail();
            // A terrain finished after disposal is freed, never kept.
            if (disposed) return built.dispose();
            terrain = built;
            // The sea (ocean.js, in the terrain's chunk) borrows the entry's shared GLSL and
            // uniforms, and adds the fault's own shots to the tree's list while it stands.
            const lib = {
              SLATE_TEXT_GUARD,
              MIST_PARS,
              MIST_UNIFORMS,
              FLASH_GROUND,
              COAST_MOOD,
              TEXT_NEAR,
              HORIZON_AIR_UNIFORM,
              SHOT_ROAD,
              HIGHLIGHT_GLSL,
              HIGHLIGHT_UNIFORM,
              CLOUD_BREAK_UNIFORM,
              UPRIGHT_SUN_UNIFORM,
              FOAM_LOOSE_UNIFORM,
              FALLS_FACE_UNIFORM,
              RANGE_MIST,
              OPEN_SEA,
              DIRECTED_SHOTS,
              createCinematicCamera,
              cinematicSafeArea,
              measureShot,
              measureShotSteps,
              watchMeasure,
              grassMaterial,
              GROWTH,
              ESTATE,
              estatePathDistance,
              rockKeepouts,
              originalGeometry,
              filmSwitch,
            };
            // A page that shows builds the shore a part at a time.
            const shore = await prepareShore?.(
              terrain,
              ground,
              rendering,
              groundHeight,
              lib,
              () => disposed,
            );
            // Let go while it waited to settle: the shore is nobody else's to free.
            if (disposed) return shore?.parts.forEach((part) => part.dispose());
            settled = settleRoots?.(terrain, ground, rendering, groundHeight, invalidate, tour, {
              ...lib,
              shore,
              active,
            });
            // Its own link has taken the prelinked program from Three's cache.
            releasePrelink();
            if (settled) {
              Promise.resolve(settled.ready).then((ok) => {
                landed = ok === true;
                failed ||= ok === false;
              });
              return settled;
            }
            if (active) ground.geometry = terrain;
            landed = true;
            invalidate();
          })
          .catch(() => {
            terrain?.dispose();
            terrain = settled = null;
            failed = true;
          }); // Keep the borrowed procedural ground on failure.
        const sunColor = skyMaterial.uniforms.sunColor.value.clone();
        const filmUniform = skyMaterial.uniforms.uFilm,
          previousFilm = filmUniform?.value;
        undo.push(() => {
          skyMaterial.uniforms.sunColor.value.copy(sunColor);
          skyMaterial.transparent = skyTransparent;
          skyMaterial.needsUpdate = true;
          if (filmUniform) filmUniform.value = previousFilm;
        });
        skyMaterial.uniforms.sunColor.value.setHex(0x7e8eab).multiplyScalar(0.35);
        if (filmUniform) filmUniform.value = 1;
        // Opaque-list first: the nearer shell must never haze over distant hills.
        if (skyMaterial.transparent) {
          skyMaterial.transparent = false;
          skyMaterial.needsUpdate = true;
        }
      } else {
        ground.geometry = originalGeometry;
        undo
          .splice(0)
          .reverse()
          .forEach((fn) => fn());
      }
      rendering.setFilmTreatment(active);
      atmosphere.setFilmTreatment(active);
      onGroundChange(active);
      settled?.setActive(active);
    },
    finishFrame(camera, target, frame, phoneDetail = false, textBottom = 0.25, textLong = 0) {
      if (!active || disposed) return;
      rendering.focusFilmShadow(frame?.shadow || target, frame?.radius || 20);
      rendering.postprocessPipeline.setTextProtection?.(phoneDetail, textBottom, textLong);
    },
    update(frame) {
      if (!active || disposed) return false;
      return settled?.updateForeground?.(frame) ?? false;
    },
    dispose() {
      if (disposed) return false;
      this.setActive(false);
      disposed = true;
      skyMaterial.transparent = skyTransparent;
      releasePrelink();
      terrain?.dispose();
      terrain = null;
      return true;
    },
  };
}
