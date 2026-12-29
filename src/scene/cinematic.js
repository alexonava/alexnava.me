import { Vector3 } from "three";
import {
  DIRECTED_SHOTS,
  measureShot,
  measureShotSteps,
  fitShotSteps,
  finishShotSteps,
  isStackedLayout,
  isUprightPhone,
  resolveDirectedShot,
  shortPage,
  fitPoses,
  shotPose,
  PUSH_IN,
  LETTERBOX,
  letterboxShare,
  shotAnchor,
} from "./directed-shots.js";

// The shots' air (the owner's Artistic set, 2026-10-27): in film each shot's fog, as apply()
// fits it, starts and ends these times farther out (index.js), so the far plain, the ranges
// and the sea read clearer.
export const SHOT_AIR = Object.freeze([1.8, 2]);

// The bootstrap reads the page's layout from here too.
export { isStackedLayout, isUprightPhone, PUSH_IN, LETTERBOX, letterboxShare };
let preparationTasks, cameraPreparation;
export const loadPreparationTasks = () =>
  (preparationTasks ||= import("./preparation-tasks.js").then(
    (module) => {
      cameraPreparation = module.createCameraPreparation;
      return module;
    },
    (error) => {
      cameraPreparation = false;
      throw error;
    },
  ));

// Stacked layouts frame the subject below the name. The others frame it beside
// the name, right of the hero, from 32px under the top edge down to the bottom
// bar, except portrait monitors: their name sits bottom-left, so the subject
// takes the full width above it.
export function cinematicSafeArea(width, height, hero, nav) {
  const stacked = isStackedLayout(width, height),
    above = !stacked && height > width,
    bar = letterboxShare(width, height) * height;
  const top = stacked ? Math.max(24, (hero?.bottom || 180) + 24) : Math.max(32, bar + 16);
  const floor = Math.min(height - Math.max(32, bar + 16), (nav?.top || height - 120) - 28);
  const bottom = Math.max(top + 120, above ? Math.min(floor, (hero?.top || height) - 24) : floor);
  const left =
    stacked || above
      ? 20
      : Math.min(width * 0.48, Math.max(width * 0.34, (hero?.right || 300) + 36));
  return {
    left,
    top,
    width: Math.max(140, width - left - 24),
    height: Math.max(120, bottom - top),
  };
}
// The page a phone's shots are framed for. On touch WebKit the canvas runs on beneath the browser's
// bottom bar (styles.css `100lvh`) while the words and Contact are laid out in the page above it
// (`svh`, `page` tall): framed for the canvas, a shot's foot lies under the bar and its middle comes
// up into the words. So the safe area is the page's, and carries its height (`page`) for the fit;
// what the canvas shows below it is only more of the same view, and a bar that folds away uncovers
// it. `fold` is how far it has: the fixed bottom bar has moved down that much with it.
export function phonePageArea(width, height, page, hero, nav, fold = 0) {
  if (!(page > 0 && page < height) || !isUprightPhone(width, page))
    return cinematicSafeArea(width, height, hero, nav);
  const top = nav?.top && nav.top - Math.max(0, fold);
  return { ...cinematicSafeArea(width, page, hero, { top }), page };
}
// Page-coordinate layout box from the offsetParent chain. Unlike
// getBoundingClientRect it ignores scroll and CSS transforms (the hero's reveal
// and scroll fade), so those cannot reframe the camera. Not for fixed elements.
export function layoutRect(element) {
  if (!element) return undefined;
  let left = 0,
    top = 0;
  for (let node = element; node; node = node.offsetParent) {
    left += node.offsetLeft || 0;
    top += node.offsetTop || 0;
  }
  const width = element.offsetWidth || 0,
    height = element.offsetHeight || 0;
  return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top };
}
// A tour shot keeps its fit through height-only resizes up to this share (a
// phone's address bar) until the next cut.
const DEFER_HEIGHT_SHARE = 0.2;
const sameMatrix = (a, b) => a.every((value, i) => value === b[i]);
// The fit in use is kept while the view is unchanged or, during a tour, while
// only the height changes a little and the subject stays on the canvas.
function keepsFit(lock, shot, measured, area, width, height, defer) {
  if (lock?.shot !== shot || lock.measured !== measured) return false;
  const a = lock.area;
  if (
    width === lock.width &&
    height === lock.height &&
    area.left === a.left &&
    area.top === a.top &&
    area.width === a.width &&
    area.height === a.height
  )
    return true;
  if (
    !defer ||
    Math.abs(width - lock.width) >= 1 ||
    Math.abs(height - lock.height) > DEFER_HEIGHT_SHARE * lock.height ||
    Math.abs(area.left - a.left) >= 1 ||
    Math.abs(area.top - a.top) >= 1 ||
    Math.abs(area.width - a.width) >= 1
  )
    return false;
  // The subject's reach below its aim, wherever the shot anchors it.
  const down = (lock.fitted.anchor ?? shotAnchor(shot))[1],
    margin = lock.fitted.margin ?? shot.margin ?? 0.85,
    extent = Math.min(1, margin / (1 - PUSH_IN)) * a.height * (1 - down);
  return a.top + a.height * down + extent <= height - 16;
}
export function createCinematicCamera({
  camera,
  fog,
  selected,
  angle = 0,
  getSafeArea,
  getGroundY,
  // How a subject is measured for a shot: the model itself (measureShot), or a
  // stored measurement (the watch's, opening-watch.js watchMeasure()). A shot
  // with its own measure and fit (ocean.js coastShot()) frames itself.
  measure = measureShot,
  measureSteps,
}) {
  let watch = null,
    coast = null,
    disposed = false,
    started = null,
    applied = false,
    preparation;
  let status = { watch: "pending", coast: "pending" };
  const target = new Vector3(),
    aim = new Vector3();
  // The fit in use: { shot, measured, fitted, width, height, area, areaKey }.
  let lock = null;
  let currentShot = null,
    nearestScale = 1;
  // Resolved shot -> { root, matrix, measured }; area key -> Map<shot, { measured, fitted }>.
  const measurements = new Map(),
    fits = new Map();
  const originalFog = fog ? { near: fog.near, far: fog.far } : null;
  function cachedMeasurement(root, shot) {
    const entry = measurements.get(shot);
    return entry?.root === root && sameMatrix(entry.matrix, root.matrixWorld.elements)
      ? entry.measured
      : null;
  }
  function* measurementFor(root, shot, cooperative) {
    let measured = cachedMeasurement(root, shot);
    if (!measured) {
      const steps =
        cooperative &&
        !shot.measure &&
        (measureSteps
          ? measureSteps(root, shot)
          : measure === measureShot
            ? measureShotSteps(root, shot)
            : null);
      measured = steps ? yield* steps : (shot.measure || measure)(root, shot);
      measurements.set(shot, {
        root,
        matrix: Array.from(root.matrixWorld.elements),
        measured,
      });
      if (cooperative) yield true;
    }
    return measured;
  }
  function areaKeyFor(area, width, height) {
    return [width, height, area.left, area.top, area.width, area.height].join(",");
  }
  function* fitWithClearance(shot, measured, area, width, height) {
    let cameraY = measured.cameraY,
      fitted;
    const short = shortPage(shot, width, height),
      view = short ? { ...shot, ...short } : shot;
    const targetFoot = measured.groundAnchor;
    for (let pass = 0; pass < 6; pass++) {
      fitted = shot.fit
        ? shot.fit({ ...measured, cameraY }, view, area, width, height)
        : yield* fitShotSteps({ ...measured, cameraY }, view, area, width, height);
      Object.assign(fitted, short, { cameraY });
      if (!getGroundY) break;
      let clearanceY = cameraY;
      // Sample the whole sweep and the dolly-in range (up to PUSH_IN), or a
      // move's path: its camera, raised by its crane, keeps the clearance.
      const path = shot.move
        ? Array.from({ length: 9 }, (_, i) => shotPose(shot, i / 8))
        : [-4, -3, -2, -1, 0, 1, 2, 3, 4].flatMap((step) =>
            [1, 1 - PUSH_IN].map((scale) => ({
              yaw: (step * shot.arc) / 4,
              scale,
              crane: 0,
              truck: 0,
            })),
          );
      for (const pose of path) {
        const yaw = ((shot.azimuth + pose.yaw) * Math.PI) / 180,
          reach = fitted.distance * pose.scale,
          side = pose.truck * reach,
          lift = pose.crane * measured.height;
        {
          const x = measured.target.x + Math.cos(yaw) * reach - Math.sin(yaw) * side,
            z = measured.target.z + Math.sin(yaw) * reach + Math.cos(yaw) * side;
          clearanceY = Math.max(clearanceY, getGroundY(x, z) + 0.8 - lift);
          // A low camera can be above the earth yet look through a hill.
          // Keep footing views clear without moving or resizing the subject.
          if (shot.region[0] === 0) {
            const footY = Math.max(measured.footing, getGroundY(targetFoot.x, targetFoot.z)) + 0.18;
            for (let sample = 1; sample < 24; sample++) {
              const t = sample / 24;
              const groundY = getGroundY(
                x * (1 - t) + targetFoot.x * t,
                z * (1 - t) + targetFoot.z * t,
              );
              clearanceY = Math.max(clearanceY, (groundY + 0.08 - footY * t) / (1 - t) - lift);
            }
          }
        }
      }
      yield;
      if (clearanceY - cameraY < 0.005) break;
      cameraY = clearanceY;
    }
    return fitted;
  }
  // Fits are kept for the last three viewport/safe-area generations; the
  // generation of the fit in use is never evicted.
  function* fitFor(shot, measured, area, width, height) {
    const key = areaKeyFor(area, width, height);
    let generation = fits.get(key);
    if (!generation) {
      fits.set(key, (generation = new Map()));
      for (const old of fits.keys())
        if (fits.size > 3 && old !== key && old !== lock?.areaKey) fits.delete(old);
    }
    const entry = generation.get(shot);
    if (entry?.measured === measured) return entry.fitted;
    const fitted = yield* fitWithClearance(shot, measured, area, width, height);
    generation.set(shot, { measured, fitted });
    return fitted;
  }
  function resolved() {
    if (status.watch === "fallback" || status.watch === "procedural") return "orbit";
    if (!watch || status.watch !== "ready") return null;
    // The watch stands in until the coast's views have joined.
    return selected === "coast" && controller.isAvailable("coast") ? "coast" : "watch";
  }
  const controller = {
    get selected() {
      return selected;
    },
    // The angle on screen (The watch's while it stands in for another).
    get angle() {
      return resolved() === selected ? angle : 0;
    },
    isAvailable(kind) {
      return (
        !disposed &&
        Boolean(watch) &&
        status.watch === "ready" &&
        (kind === "watch" ||
          (kind === "coast" &&
            Boolean(coast) &&
            status.coast === "ready" &&
            DIRECTED_SHOTS.coast.length > 0))
      );
    },
    setPreviewShot(kind, nextAngle) {
      if (
        !this.isAvailable(kind) ||
        !Number.isInteger(nextAngle) ||
        nextAngle < 0 ||
        nextAngle >= (DIRECTED_SHOTS[kind]?.length ?? 0)
      )
        return false;
      selected = kind;
      angle = nextAngle;
      started = null;
      lock = null;
      return true;
    },
    // Cooperative work is lazy; the public pending/ready contract stays the same.
    // The preparer owns only its job, never the current camera, fog or fit.
    prepare(kind, nextAngle, width, height, factory = cameraPreparation) {
      if (!DIRECTED_SHOTS[kind]?.[nextAngle] || !this.isAvailable(kind) || factory === false)
        return "unavailable";
      if (!factory) {
        void loadPreparationTasks().catch(() => {});
        return "pending";
      }
      preparation ||= factory(
        controller,
        () => ({ watch, coast }),
        DIRECTED_SHOTS,
        resolveDirectedShot,
        getSafeArea,
        measurementFor,
        fitFor,
      );
      return preparation.prepare(kind, nextAngle, width, height);
    },
    get shot() {
      return currentShot;
    },
    get frame() {
      return lock?.fitted ?? null;
    },
    get ready() {
      return resolved() !== null;
    },
    get current() {
      return resolved();
    },
    get target() {
      return target;
    },
    applyQuality(profile) {
      if (disposed || !originalFog || !profile?.lighting) return;
      originalFog.near = profile.lighting.fogNear;
      originalFog.far = profile.lighting.fogFar;
    },
    setSubject(kind, root) {
      if (disposed) return;
      preparation?.cancel();
      lock = null;
      measurements.clear();
      fits.clear();
      if (kind === "watch") watch = root;
      else coast = root;
    },
    setStatus(record) {
      if (!disposed) status[record.kind] = record.status;
    },
    apply({
      width,
      height,
      elapsedSeconds = 0,
      reducedMotion = false,
      fallbackFov = 45,
      tourPhase = null,
      prepare,
    }) {
      if (disposed) return false;
      const view = resolved(),
        at = view === selected ? angle : 0;
      if (!view || view === "orbit") {
        if (applied) {
          if (fog) Object.assign(fog, originalFog);
          camera.fov = fallbackFov;
          camera.updateProjectionMatrix();
          applied = false;
        }
        return false;
      }
      // Hidden openings finish the same cached fit cooperatively. Visible
      // cuts and resizes retain the synchronous fallback below.
      if (prepare && controller.prepare(view, at, width, height) === "pending") {
        prepare();
        return false;
      }
      started ??= elapsedSeconds;
      const root = view === "coast" ? coast : watch;
      root.updateWorldMatrix(true, true);
      // Fitted for the page (phonePageArea()): a canvas taller than it shows more below.
      const area = getSafeArea(width, height),
        page = area.page ?? height;
      const shot = resolveDirectedShot(
        DIRECTED_SHOTS[view][at] || DIRECTED_SHOTS[view][0],
        width,
        page,
      );
      const measured = finishShotSteps(measurementFor(root, shot));
      if (!keepsFit(lock, shot, measured, area, width, page, tourPhase !== null))
        lock = {
          shot,
          measured,
          fitted: finishShotSteps(fitFor(shot, measured, area, width, page)),
          width,
          height: page,
          area,
          areaKey: areaKeyFor(area, width, page),
        };
      const { fitted } = lock;
      if (shot.move && currentShot !== shot)
        nearestScale = Math.min(...fitPoses(shot).map((pose) => pose.scale));
      currentShot = shot;
      target.copy(measured.target);
      // A shot with a move travels its path (below). Others drift at a constant
      // rate so the camera never settles before a cut; a 2.5% breath follows the
      // 48-second arc without a tour. A tour shot's dolly-in reaches 4.5% at its
      // cut; the fit keeps a 15% margin.
      const phase = Math.min(1, Math.max(0, tourPhase ?? 0));
      let fov = shot.fov,
        nearest = fitted.distance,
        pitch = null;
      if (shot.move) {
        // A move travels its path through a tour hold; without a tour it
        // breathes out and back over the 48-second arc; reduced motion holds
        // its middle pose.
        const pose = shotPose(
          shot,
          reducedMotion
            ? 0.5
            : tourPhase !== null
              ? phase
              : 0.5 - 0.5 * Math.cos(((elapsedSeconds - started) * Math.PI * 2) / 48),
        );
        const yaw = ((shot.azimuth + pose.yaw) * Math.PI) / 180,
          reach = fitted.distance * pose.scale,
          side = pose.truck * reach,
          rightX = -Math.sin(yaw) * side,
          rightZ = Math.cos(yaw) * side;
        camera.position.set(
          target.x + Math.cos(yaw) * reach + rightX,
          fitted.cameraY + pose.crane * measured.height,
          target.z + Math.sin(yaw) * reach + rightZ,
        );
        aim.set(target.x + rightX, target.y, target.z + rightZ);
        // A pan turns the view to the right about the camera, which stays put.
        if (pose.pan) {
          const p = (pose.pan * Math.PI) / 180,
            dx = aim.x - camera.position.x,
            dz = aim.z - camera.position.z;
          aim.x = camera.position.x + dx * Math.cos(p) - dz * Math.sin(p);
          aim.z = camera.position.z + dz * Math.cos(p) + dx * Math.sin(p);
        }
        camera.lookAt(aim);
        fov = pose.fov;
        if (shot.move.tilt) pitch = pose.tilt;
        nearest = fitted.distance * nearestScale;
      } else {
        const arc = reducedMotion
          ? 0
          : tourPhase !== null
            ? (phase - 0.5) * shot.arc
            : Math.sin(((elapsedSeconds - started) * Math.PI * 2) / 48) * shot.arc;
        const push = reducedMotion
          ? 0
          : tourPhase !== null
            ? PUSH_IN * phase
            : 0.025 * (0.5 - 0.5 * Math.cos(((elapsedSeconds - started) * Math.PI * 2) / 48));
        const distance = fitted.distance * (1 - push);
        const yaw = ((shot.azimuth + arc) * Math.PI) / 180;
        camera.position.set(
          target.x + Math.cos(yaw) * distance,
          fitted.cameraY,
          target.z + Math.sin(yaw) * distance,
        );
        camera.lookAt(target);
      }
      // A move's tilt travels its path and ease (shotPose), inside the fit. A
      // shot's own tilt pitches the camera after the fit, from tilt[0] at its
      // cut to tilt[1] at the next; without a tour it breathes between them
      // over the 48-second arc.
      if (shot.tilt && pitch === null) {
        const [from, to] = shot.tilt;
        pitch = reducedMotion
          ? (from + to) / 2
          : tourPhase !== null
            ? from + (to - from) * phase
            : (from + to) / 2 +
              ((to - from) / 2) * Math.sin(((elapsedSeconds - started) * Math.PI * 2) / 48);
      }
      if (pitch) camera.rotateX((pitch * Math.PI) / 180);
      // The aim lands on the shot's anchor in the safe area (its centre unless
      // the shot places it). A kept fit becomes a crop anchored to the top of
      // the canvas: the pixel scale and the subject's distance from the top
      // edge stay constant.
      const [across, down] = fitted.anchor ?? shotAnchor(shot),
        centerX = lock.area.left + lock.area.width * across,
        centerY = lock.area.top + lock.area.height * down;
      fov = fitted.fov ?? fov;
      // A view set down for one page (directed-shots.js DIRECT_VIEW, shortPage()) opens its lens by the
      // page's own shape.
      if (fitted.open)
        fov = (360 / Math.PI) * Math.atan(Math.tan((fov * Math.PI) / 360) * fitted.open);
      camera.fov =
        height === lock.height
          ? fov
          : (360 / Math.PI) * Math.atan((Math.tan((fov * Math.PI) / 360) * height) / lock.height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      camera.projectionMatrix.elements[8] = -((2 * centerX) / width - 1);
      camera.projectionMatrix.elements[9] = -(1 - (2 * centerY) / height);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      if (fog) {
        fog.near = Math.max(originalFog.near, nearest * 0.88);
        fog.far = Math.max(originalFog.far, fitted.distance + 85);
      }
      applied = true;
      return true;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      preparation?.cancel();
      watch = coast = null;
      lock = currentShot = null;
      measurements.clear();
      fits.clear();
      if (fog) Object.assign(fog, originalFog);
      if (applied) {
        camera.fov = 45;
        camera.updateProjectionMatrix();
      }
      return true;
    },
  };
  return controller;
}
