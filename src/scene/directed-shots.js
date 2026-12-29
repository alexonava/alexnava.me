import { Box3, Vector3 } from "three";

// Heights and focal widths are proportions of the selected authored subject.
// Detail shots intentionally crop incidental roof/canopy geometry; fitting the
// entire horizontal slice would turn every portrait detail into a wide shot.
// hold: seconds the tour stays on a shot, cut to cut; tour=3|5|20 overrides it.
//
// The tour is four views of moving water and cloud (the owner's call of 2026-12-29: "lets
// actually just uses shots 1,3,5 and 8 ... because we have moving water or clouds. i want to
// lean into that"): The watch, here, then The broken coast, The falls and Over the fault
// (ocean.js COAST_SHOTS), which join `coast` when their stone and water stand. The watch looks
// up from low on the terrace, so the horizon falls below the name and the clouds fill the frame.
// It frames the stored outline of the lookout it was composed around (opening-watch.js
// watchMeasure()), which is long gone, so the sky keeps that composition.
// One evening, one sun: where The broken coast shows it, over the sea at azimuth 58.5. `at` is its
// light (3.4 degrees up), `star` the drawn disc (1.4 degrees up, 1.9 across). Every shot after The
// watch that could see it, its glow or its path on the water takes it from here. The watch shows
// no disc at all (the owner's call of 2026-12-29). `road` lays the path on the
// sea under this sun where the light's own would not lie there (rendering.js setShotSun()).
export const EVENING_SUN = Object.freeze({
  at: Object.freeze([0.52, 0.06, 0.85]),
  star: Object.freeze({ at: Object.freeze([0.52, 0.025, 0.85]), reach: 190 }),
});
const GIANT_MOVE = Object.freeze({
  dolly: Object.freeze([1.04, 0.94]),
  tilt: Object.freeze([0, 2.5]),
  ease: 0.6,
});
const GIANT = Object.freeze({
  fov: 44,
  height: 0.1,
  arc: 2,
  margin: 0.9,
  anchor: Object.freeze([0.6, 0.54]),
  move: GIANT_MOVE,
});
// After the rain: the wet plain catches the sky, and a light, warm grey mist lies on the ranges'
// feet (mud-ground.js SLATE_LOOK).
const AFTER_RAIN = Object.freeze({
  mist: Object.freeze({ color: Object.freeze([0.27, 0.26, 0.29]), amount: 0.45 }),
  gloss: Object.freeze({ film: 0.65, gain: 1, cool: 0 }),
  pools: 0.8,
});
// A view set down as a photographer sets one, not fitted round a subject: `aim` (x, y, z from its
// root) seen from `reach` out on bearing `azimuth`, the lens `rise` over the root. Its lens is the
// one of its `page` (a DIRECT_PAGE unless it names its own); on longer and shorter pages it opens
// and closes with their shape, so every phone sees the same width of the scene (cinematic.js
// `open`).
const DIRECT_PAGE = Object.freeze([390, 844]);
export const DIRECT_VIEW = Object.freeze({
  focus: null,
  measure(root, shot) {
    const at = root.getWorldPosition(new Vector3()),
      target = new Vector3(...shot.aim).add(at);
    return {
      points: new Float32Array(target.toArray()),
      target,
      cameraY: at.y + shot.rise,
      footing: at.y,
      groundAnchor: at,
      height: 10,
      region: new Box3().setFromPoints([target]),
      radius: 10,
    };
  },
  fit(measured, shot, area, width, height) {
    const page = shot.page ?? DIRECT_PAGE;
    return {
      distance: shot.reach,
      open: (height * page[0]) / (width * page[1]),
      radius: measured.radius,
      region: measured.region,
      area,
    };
  },
});
// The watch on phones turned sideways, where the name stands at the frame's upper left and Contact
// at its lower left: the far cloud, lit through, fills the right. From up here (22 over the root)
// the great cloud, which stood behind the words, stays above the frame.
const WATCH_SIDEWAYS = Object.freeze({
  ...DIRECT_VIEW,
  page: Object.freeze([844, 390]),
  aim: Object.freeze([-72.25, 54.5, -11.9]),
  azimuth: 9.4,
  reach: 112,
  rise: 22,
  anchor: Object.freeze([0.24, 0.42]),
  move: Object.freeze({ zoom: Object.freeze([17, 15.2]), ease: 0.6 }),
});
export const DIRECTED_SHOTS = {
  watch: [
    {
      name: "The watch",
      // The opener: the clouds over the terrace, the name in the open sky on their left. Its
      // region, focus, height and target height select the stored outline it frames
      // (opening-outline-key.js), the lookout's cab and upper legs, from the foot of its legs.
      // (A longer tilt would make the fit back off and lower the cut's look up on 4:3 screens.)
      ...GIANT,
      move: { zoom: [46, 36], dollyZoom: true, tilt: GIANT_MOVE.tilt, ease: 0.6 },
      // One night (the owner's pick of 2026-10-12): the key and fill dimmed; far fires stay
      // out of the shot (far-fires.js FAR_FIRES.shots).
      // Lit as the owner's Artistic set (2026-10-27, v3), toward Graphics.
      light: { key: 2.2, fill: 0.35 },
      region: [0.5, 1],
      targetHeight: 0.66,
      azimuth: -16,
      anchor: [0.45, 0.54],
      // Long enough to see the clouds go over.
      hold: 12,
      ground: { ...AFTER_RAIN, mist: { ...AFTER_RAIN.mist, amount: 0.75 } },
      // Portrait screens, narrower, aim left of centre and keep the gentler dolly zoom. Portrait
      // monitors take it as it is.
      portrait: {
        azimuth: -12,
        anchor: [0.28, 0.54],
        margin: 0.88,
        focus: { width: 0.22, depth: [-0.3, 0.3] },
        move: { zoom: [44, 38], dollyZoom: true, tilt: GIANT_MOVE.tilt, ease: 0.6 },
      },
      tablet: { anchor: [0.31, 0.54] },
      // Upright phones: one great cloud, its rim lit, fills the lower right; the name stands on open
      // sky. (Turned further left, the next cloud stands behind the words.)
      phone: {
        ...DIRECT_VIEW,
        aim: [2.14, 18.95, -4.75],
        azimuth: 13.5,
        reach: 52,
        rise: 3.9,
        anchor: [0.5, 0.74],
        move: { zoom: [33, 29], dollyZoom: true, tilt: [0, 1], pan: [0, -1.3], ease: 0.6 },
      },
      landscape: { ...WATCH_SIDEWAYS },
      compact: { ...WATCH_SIDEWAYS, anchor: [0.32, 0.42] },
      // Squarish windows, short or not: the same view, the words across the page (`square`).
      squat: {
        ...WATCH_SIDEWAYS,
        rise: 24,
        anchor: [0.3, 0.37],
        move: { ...WATCH_SIDEWAYS.move, zoom: [14.5, 13] },
      },
      square: {
        ...WATCH_SIDEWAYS,
        page: [1, 1],
        anchor: [0.18, 0.57],
        move: { ...WATCH_SIDEWAYS.move, zoom: [21, 19] },
      },
      // Low windows set the name higher in the frame, where the great cloud's lit foot would open
      // behind it: they open looking lower, and rise to the same view.
      low: { move: { zoom: [46, 36], dollyZoom: true, tilt: [-3, 2.5], ease: 0.6 } },
    },
  ],
  // The coast's three views join when their stone and water stand (ocean.js COAST_SHOTS,
  // terrain-build.js landShots()), and leave with them.
  coast: [],
};

// Whether the name stacks above the subject. It follows styles.css, where the
// hero tops portrait screens (squares included) up to 1024px wide and landscape
// ones up to 760px wide or 500px tall. Of those, landscape screens up to 500px
// tall (phones turned sideways, of any width) or from 600px wide frame the
// subject beside the name. Elsewhere the hero sits bottom-left: beside the
// subject on desktops, below it on portrait monitors (cinematicSafeArea).
export function isStackedLayout(width, height) {
  return height >= width ? width <= 1024 : width < 600 && height > 500;
}

// Each portrait or short-landscape variant is built once, so a shot and
// orientation always resolve to the same object: the cinematic camera keys its
// measurements and fits on it. Tall canvases and stacked layouts take the
// portrait variant, wherever the name sits, and so do landscape screens up to
// 500px tall (the hero's own short-landscape breakpoint) narrower than
// SQUAT_LANDSCAPE: on those squarish windows the wide variants push the sun out
// past the right edge. Wider ones up to 500px tall, every landscape phone among
// them, take the landscape variant, or the compact one under 600px wide. A
// shot may give those squat windows a `squat` variant of their own instead.
export const SQUAT_LANDSCAPE = 1.55;
// Widescreen bars on landscape screens from 1000px wide and over 500px tall
// (short landscapes keep their own variants): the frame is cut to
// LETTERBOX.ratio, each bar a share of the height, none under 2% of it. A shot
// may give those letterboxed windows a `letterbox` variant of its own.
export const LETTERBOX = Object.freeze({ ratio: 2.39, minWidth: 1000 });
export function letterboxShare(width, height) {
  if (
    isStackedLayout(width, height) ||
    height > width ||
    height <= 500 ||
    width < LETTERBOX.minWidth
  )
    return 0;
  const share = (height - width / LETTERBOX.ratio) / (2 * height);
  return share > 0.02 ? share : 0;
}
// Where a shot's own sun (`sun`) stands on screen: its world direction from the camera as
// the shot opens, and how far off (SHOT_SUN_REACH: the disc about 3 degrees across). The key
// always comes from `sun.at`; a sun near the frame's top may draw its star a little apart from
// it (`sun.star`: `at` and `reach`), whole under the bars, and, where a bar deeper than
// `bar` (a share of the height) would cut it, wholly behind the bar (`under`).
export const SHOT_SUN_REACH = 118;
export function shotStar(sun, bar = 0) {
  const star = sun?.star;
  if (!star) return { at: sun.at, reach: SHOT_SUN_REACH };
  return { at: bar > star.bar ? star.under : star.at, reach: star.reach };
}
// Stacked layouts from this width (portrait tablets, and squares up to 1024px wide)
// may take a shot's `tablet` variant over its portrait one: their frame is wider than
// a phone's, so it reaches further round either side of the subject.
export const TABLET_WIDTH = 600;
// Upright phones: narrower than a tablet and at least 7:5 tall, as every phone's page is with its
// browser's bars (styles.css has the same bounds; a squarish window is no phone). A shot's `phone`
// variant, over its portrait one, frames them alone; tablets, portrait monitors, squat windows
// and the narrow squarish ones that stack the hero keep the portrait variant.
export const isUprightPhone = (width, height) => width < TABLET_WIDTH && 5 * height >= 7 * width;
// Squarish windows that stack the hero: narrower than a tablet and no phone, or a tablet's width
// and under 1.3 times as tall (every tablet held upright is taller). A shot's `square` variant
// frames them alone; that shot's `squat` one also takes the landscape windows that set the name at
// the top as they do (isSmallWindow: over 500px tall, up to styles.css's 760px wide).
export const isSquareWindow = (width, height) =>
  isStackedLayout(width, height) &&
  !isUprightPhone(width, height) &&
  (width < TABLET_WIDTH || 10 * height < 13 * width);
const isSmallWindow = (width, height) =>
  !isStackedLayout(width, height) && width > height && height > 500 && width <= 760;
// Low windows: landscape ones over 500px tall that are 1.7 times as wide as tall, up to 1000px tall
// (a laptop's browser, its bars showing), and the small ones too narrow for the widescreen bars.
// The name stands higher in their frame. A shot's `low` variant frames them alone.
export const isLowWindow = (width, height) =>
  width > 760 &&
  width > height &&
  height > 500 &&
  height <= 1000 &&
  (width >= 1.7 * height || width < LETTERBOX.minWidth);
// A phone's page shorter than SHORT_PAGE[0] times its width, its browser's bars out, is wide for its
// height: a view fitted by its height shrinks there, and one with a set lens shows more at its sides,
// slivers of what stands beside its subject. A `phone` view's `short` answers for it, in full from
// SHORT_PAGE[1] or its own `full`: an `anchor` and a `margin` of its own, and the lens held to the width that a page
// `wide` as wide as tall shows (cinematic.js lays it over the fit).
export const SHORT_PAGE = Object.freeze([2.16, 1.78]);
export function shortPage({ short, anchor = CENTRE, margin }, width, height) {
  const past = (SHORT_PAGE[0] - height / width) / (SHORT_PAGE[0] - (short?.full ?? SHORT_PAGE[1])),
    toward = (from, to = from, by = Math.min(1, past)) => from + (to - from) * by;
  if (!short || past <= 0) return null;
  return {
    anchor: anchor.map((at, i) => toward(at, short.anchor?.[i])),
    // (A margin makes up for the height the words leave, so it goes on growing as that shrinks.)
    ...(short.margin && { margin: toward(margin, short.margin, Math.min(1.4, past)) }),
    ...(short.wide && { open: Math.min(1, (short.wide * height) / width) }),
  };
}
const variantShots = new WeakMap();
export function resolveDirectedShot(shot, width, height) {
  const short = height <= 500,
    squat = short && width > height && width < SQUAT_LANDSCAPE * height,
    stacked = isStackedLayout(width, height);
  // Portrait monitors (taller than wide, too wide to stack the hero) set the name
  // below the subject, where phones set it above: a shot's `tall` variant, over its
  // portrait one, reframes them alone. Tablets, the hero stacked above the subject as
  // on phones, may take a `tablet` variant over the portrait one too.
  const tall = shot.tall && height > width && !stacked,
    tablet = shot.tablet && stacked && width >= TABLET_WIDTH,
    phone = shot.phone && isUprightPhone(width, height),
    square = shot.square && isSquareWindow(width, height),
    low = shot.low && isLowWindow(width, height);
  const variant =
    shot.letterbox && letterboxShare(width, height) > 0
      ? shot.letterbox
      : shot.squat && (squat || (shot.square && isSmallWindow(width, height)))
        ? shot.squat
        : square
          ? shot.square
          : low
            ? shot.low
            : tall
              ? shot.tall
              : tablet
                ? shot.tablet
                : phone
                  ? shot.phone
                  : height > width || stacked || squat
                    ? shot.portrait
                    : short && ((width < 600 && shot.compact) || shot.landscape);
  if (!variant) return shot;
  let resolved = variantShots.get(variant);
  if (!resolved)
    variantShots.set(
      variant,
      (resolved =
        !square && (tall || tablet || phone)
          ? { ...shot, ...shot.portrait, ...variant }
          : { ...shot, ...variant }),
    );
  return resolved;
}

// Clip each triangle against the directed volume, retaining intersections rather
// than discarding large triangles whose vertices lie outside the crop. The same
// world-space points drive the fit and its regression checks on both asset tiers.
// Synchronous callers and cooperative preparation drain the same arithmetic.
export function finishShotSteps(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
export function measureShot(root, shot) {
  return finishShotSteps(measureShotSteps(root, shot));
}
export function* measureShotSteps(root, shot) {
  root.updateWorldMatrix(true, true);
  const box = new Box3();
  // Decoration flagged excludeFromShot never enlarges the focal bounds or the clipped fit.
  root.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.visible || mesh.userData.excludeFromShot) return;
    mesh.geometry.computeBoundingBox();
    box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
  });
  const height = box.max.y - box.min.y;
  if (!Number.isFinite(height) || height <= 0) throw new Error("Empty cinematic subject");
  const footing = box.min.y;
  const lo = footing + height * shot.region[0];
  const hi = footing + height * shot.region[1];
  const center = box.getCenter(new Vector3());
  const yaw = (shot.azimuth * Math.PI) / 180;
  const right = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
  const front = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const planes = [
    { normal: new Vector3(0, 1, 0), limit: hi },
    { normal: new Vector3(0, -1, 0), limit: -lo },
  ];
  if (shot.focus) {
    const halfWidth = (shot.focus.width * height) / 2;
    planes.push(
      { normal: right, limit: center.dot(right) + halfWidth },
      { normal: right.clone().negate(), limit: -center.dot(right) + halfWidth },
      { normal: front, limit: center.dot(front) + shot.focus.depth[1] * height },
      { normal: front.clone().negate(), limit: -center.dot(front) - shot.focus.depth[0] * height },
    );
  }
  const points = [],
    region = new Box3();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  const meshes = [];
  root.traverse((mesh) => meshes.push(mesh));
  for (const mesh of meshes) {
    if (!mesh.isMesh || !mesh.visible || mesh.userData.excludeFromShot) continue;
    const position = mesh.geometry.attributes.position,
      index = mesh.geometry.index;
    if (!position) continue;
    const count = index ? index.count : position.count;
    for (let i = 0; i < count; i += 3) {
      if (i % 384 === 0) yield;
      const vertices = [a, b, c];
      vertices.forEach((p, k) =>
        p
          .fromBufferAttribute(position, index ? index.getX(i + k) : i + k)
          .applyMatrix4(mesh.matrixWorld),
      );
      let polygon = vertices;
      for (const { normal, limit } of planes) {
        const clipped = [];
        for (let j = 0; j < polygon.length; j++) {
          const p = polygon[j],
            q = polygon[(j + 1) % polygon.length];
          const d = p.dot(normal) - limit,
            next = q.dot(normal) - limit;
          if (d <= 0) clipped.push(p);
          if ((d < 0 && next > 0) || (d > 0 && next < 0))
            clipped.push(p.clone().lerp(q, d / (d - next)));
        }
        polygon = clipped;
        if (!polygon.length) break;
      }
      for (const p of polygon) {
        points.push(p.x, p.y, p.z);
        region.expandByPoint(p);
      }
    }
  }
  if (!points.length) throw new Error("Empty cinematic focal region");
  const target = region.getCenter(new Vector3());
  target.y = footing + height * (shot.targetHeight ?? (shot.region[0] + shot.region[1]) / 2);
  return {
    points: new Float32Array(points),
    target,
    cameraY: footing + shot.height * height,
    footing,
    groundAnchor: root.getWorldPosition(new Vector3()),
    height,
    region,
    radius: region.getSize(new Vector3()).length() / 2,
  };
}

// Largest dolly-in fraction of the fitted distance within one shot.
export const PUSH_IN = 0.045;

// The camera stands still (the owner's call of 2026-12-29: "these static sort of shots are actually
// much better now because we have moving water or clouds. i want to lean into that"), at this share
// of a shot's `move`: the middle of the framing the owner approved, which the fit still holds whole.
export const STAND = 0.5;

// A shot's `move`: the range its framing was approved over, each part a [from, to] pair. `dolly` scales the fitted distance, `crane`
// raises the camera by a share of the subject's height, `truck` slides camera
// and aim sideways by a share of the distance (positive to the camera's left),
// `zoom` sets the lens in degrees; with `dollyZoom` the distance follows the
// lens so the subject keeps its size while the background swells or sinks;
// `tilt` pitches the camera in degrees (positive up) about its own horizontal
// axis; and `pan` turns it in place in degrees (positive to the right), the
// camera standing still.
// The fit holds both. `ease` (0-1) eases the travel in and out, keeping
// 1 - ease of the mean speed at the ends.
export const MOVE_PHASES = Object.freeze([0, 0.25, 0.5, 0.75, 1]);
export function shotPose(shot, phase) {
  const move = shot.move;
  if (!move)
    return {
      yaw: (phase - 0.5) * shot.arc,
      scale: 1 - PUSH_IN * phase,
      crane: 0,
      truck: 0,
      fov: shot.fov,
      tilt: 0,
      pan: 0,
    };
  const ease = move.ease ?? 0,
    e = phase + ease * (phase * phase * (3 - 2 * phase) - phase),
    along = (pair, rest) => (pair ? pair[0] + (pair[1] - pair[0]) * e : rest);
  const fov = along(move.zoom, shot.fov);
  let scale = along(move.dolly, 1);
  if (move.dollyZoom && move.zoom)
    scale *= Math.tan((move.zoom[0] * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
  return {
    yaw: (e - 0.5) * shot.arc,
    scale,
    crane: along(move.crane, 0),
    truck: along(move.truck, 0),
    fov,
    tilt: along(move.tilt, 0),
    pan: along(move.pan, 0),
  };
}
// The poses a fit must hold: a move's sampled phases, or the drift's extremes
// (the 48-second breath without a tour swings the full arc either way).
export function fitPoses(shot) {
  return shot.move
    ? MOVE_PHASES.map((phase) => shotPose(shot, phase))
    : [-shot.arc, 0, shot.arc].map((yaw) => ({
        yaw,
        scale: 1,
        crane: 0,
        truck: 0,
        fov: shot.fov,
        tilt: 0,
        pan: 0,
      }));
}

// A shot's `anchor`: where its aim lands in the safe area, as shares of the
// area's width from its left edge and of its height from its top, so a subject
// can stand on a third rather than at the centre. The fit keeps the focal
// volume inside the area on every side of that point, a move's tilt and pan
// included: the pan turns the view about the camera before it looks at the
// aim, the pitch after. A
// shot's own `tilt` pitches the camera after the fit, moving the aim off its
// anchor; leave margin for it.
export const CENTRE = Object.freeze([0.5, 0.5]);
export function shotAnchor(shot) {
  return shot.anchor ?? CENTRE;
}

export function fitShot(measured, shot, area, width, height) {
  return finishShotSteps(fitShotSteps(measured, shot, area, width, height));
}
export function* fitShotSteps(measured, shot, area, width, height) {
  const aspect = width / height,
    margin = shot.margin ?? 0.85,
    [across, down] = shotAnchor(shot),
    poses = fitPoses(shot);
  // Per pose, the slopes the focal volume may reach from the aim: to the left
  // and right of it, then above and below it.
  const limits = poses.map(({ fov }) => {
    const tan = Math.tan((fov * Math.PI) / 360),
      wide = ((2 * tan * aspect * area.width) / width) * margin,
      tall = ((2 * tan * area.height) / height) * margin;
    return [wide * across, wide * (1 - across), tall * down, tall * (1 - down)];
  });
  const dy = measured.cameraY - measured.target.y;
  const projected = [];
  for (const { yaw: offset } of poses) {
    const yaw = ((shot.azimuth + offset) * Math.PI) / 180,
      co = Math.cos(yaw),
      si = Math.sin(yaw);
    const data = new Float32Array(measured.points.length);
    for (let i = 0; i < data.length; i += 3) {
      if (i % 768 === 0) yield;
      const x = measured.points[i] - measured.target.x,
        y = measured.points[i + 1] - measured.target.y,
        z = measured.points[i + 2] - measured.target.z;
      data[i] = -si * x + co * z;
      data[i + 1] = y;
      data[i + 2] = co * x + si * z;
    }
    projected.push(data);
  }
  function* fits(distance) {
    for (let k = 0; k < poses.length; k++) {
      const { scale, crane, truck, tilt = 0, pan = 0 } = poses[k],
        [left, right, above, below] = limits[k],
        reach = distance * scale,
        rise = dy + crane * measured.height,
        side = truck * reach,
        length = Math.hypot(reach, rise),
        c = reach / length,
        s = rise / length,
        ct = Math.cos((tilt * Math.PI) / 180),
        st = Math.sin((tilt * Math.PI) / 180),
        cp = Math.cos((pan * Math.PI) / 180),
        sp = Math.sin((pan * Math.PI) / 180),
        points = projected[k];
      // Across is positive to the camera's left, up is positive upward; the
      // pan turns the view right about the camera's vertical axis, then the
      // tilt pitches it up about its own horizontal axis. Without a pan the
      // arithmetic is the unpanned form exactly.
      for (let i = 0; i < points.length; i += 3) {
        if (i % 384 === 0) yield;
        let level, rising, across;
        if (pan) {
          const ahead = reach - points[i + 2],
            aside = points[i] - side,
            forward = ahead * cp - aside * sp,
            y = points[i + 1] - rise;
          across = aside * cp + ahead * sp;
          level = forward * c - y * s;
          rising = y * c + forward * s;
        } else {
          level = length - points[i + 2] * c - points[i + 1] * s;
          rising = points[i + 1] * c - points[i + 2] * s;
          across = points[i] - side;
        }
        const depth = level * ct + rising * st,
          up = rising * ct - level * st;
        if (
          depth <= 0.1 ||
          across > left * depth ||
          -across > right * depth ||
          up > above * depth ||
          -up > below * depth
        )
          return false;
      }
    }
    return true;
  }
  let lo = 0.1,
    hi = Math.max(20, measured.height * 3);
  while (!(yield* fits(hi)) && hi < 4096) hi *= 2;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (yield* fits(mid)) hi = mid;
    else lo = mid;
  }
  return { distance: hi, radius: measured.radius, region: measured.region, area };
}
