import { filmSwitch } from "./film-switch.js";
import { DIRECTED_SHOTS } from "./directed-shots.js";
import { EARTH } from "./filmic-earth.js";
import { MIST_PARS, MIST_UNIFORMS } from "./drifting-mist.js";
import {
  CLOUD_BREAK_UNIFORM,
  SHOT_ROAD,
  UPRIGHT_SUN_UNIFORM,
  FOAM_LOOSE_UNIFORM,
  COAST_MOOD,
  FLASH_GROUND,
  HIGHLIGHT_GLSL,
  HIGHLIGHT_UNIFORM,
  HORIZON_AIR_UNIFORM,
  TEXT_NEAR,
} from "./film-light.js";
import { OPEN_SEA, RANGE_MIST } from "./hill-silhouette.js";
import { SLATE_TEXT_GUARD } from "./mud-ground.js";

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
    // Whether the film's own ground has landed (its first commit), or will not.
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
      const { drawAhead, drawKeptAhead, driverWait } = await loadTerrain();
      const wait = driverWait?.(linkMs);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (valid()) drawKeptAhead?.(rendering);
      // The bare ground's program, a phone's fifth of a second, is never seen once the terrain
      // lands, which draws its own ahead (terrain-build.js).
      return drawAhead?.(rendering, failed ? meshes : meshes.filter((mesh) => mesh !== ground), {
        valid,
      });
    },
    setActive(next) {
      if (disposed || active === Boolean(next)) return;
      active = Boolean(next);
      if (active) {
        if (terrain && !settled) ground.geometry = terrain;
        // The lazy owner prepares terrain and shore together, then lands them
        // unseen.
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
            // A terrain finished after disposal is freed, never kept.
            if (disposed) return built.dispose();
            terrain = built;
            // The sea (ocean.js, in the terrain's chunk) borrows the entry's shared GLSL and
            // uniforms, and adds the coast's shots to the tour while it stands.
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
              RANGE_MIST,
              OPEN_SEA,
              DIRECTED_SHOTS,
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
