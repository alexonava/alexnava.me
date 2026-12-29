import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector3,
} from "three";
import { createCinematicCamera, cinematicSafeArea, phonePageArea } from "../src/scene/cinematic.js";
import {
  DIRECTED_SHOTS,
  letterboxShare,
  resolveDirectedShot,
  shotStar,
  EVENING_SUN,
} from "../src/scene/directed-shots.js";
import {
  COAST_SHOTS,
  FALLS,
  SEA,
  SHORE,
  SPRAY_FIT,
  STACKS,
  coastShot,
  coastDistance,
  createFalls,
  riverFalls,
  stackWaterlineProfile,
} from "../src/scene/ocean.js";
import { FORM, flight } from "../src/scene/falls-flow.js";
import { dripClock, filmHeight, riverChannel, RIVER_LINE } from "../src/scene/terrain-build.js";
import { MIST_UNIFORMS } from "../src/scene/drifting-mist.js";
import { SOLAR_LOOK, SOLAR_RADIUS } from "../src/scene/solar-body.js";
import {
  createCoastObservation,
  assertCoastObservation,
} from "./support/preferred-coast-signatures.mjs";
import { coastStone } from "./support/coast-stone.mjs";
import { PHONES, beforePhones } from "./support/phone-framing.mjs";
import { unpackFilmRock } from "../src/scene/film-rock.js";

const drain = (steps) => {
    for (;;) {
      const { done, value } = steps.next();
      if (done) return value;
    }
  },
  filmStone = (name) => {
    const file = readFileSync(new URL(`../images/film/${name}.bin`, import.meta.url));
    return unpackFilmRock(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  };

// Actual page layout measurements for phones, with short/full desktop boxes.
const layouts = [
  [390, 844, { right: 299, bottom: 177 }, { top: 766 }],
  [844, 390, { right: 262, bottom: 138 }, { top: 316 }],
  [1280, 720, { right: 430, bottom: 570 }, { top: 638 }],
  [1920, 1080, { right: 534, bottom: 900 }, { top: 998 }],
  [820, 1180, { left: 16, right: 323, top: 48, bottom: 226 }, { top: 1098 }],
  [1080, 1920, { left: 16, right: 283, top: 1496, bottom: 1726 }, { top: 1838 }],
];

for (const tier of ["high", "balanced"])
  for (const shifted of [false, true])
    for (const shotName of ["Over the fault"])
      test(`${tier} ${shotName} retains the selected before camera through the complete move${shifted ? " in a transformed estate" : ""}`, () => {
        const estate = new Group(),
          watch = new Mesh(new BoxGeometry(10, 30, 10), new MeshBasicMaterial()),
          tree = new Mesh(new BoxGeometry(10, 20, 10), watch.material);
        estate.position.set(shifted ? 13 : 0, -6.8, shifted ? -9 : 0);
        if (shifted) {
          estate.rotation.y = 0.17;
          estate.scale.setScalar(1.06);
        }
        estate.add(watch, tree);
        const falls = createFalls({
            lib: {
              MIST_UNIFORMS,
              FLASH_GROUND: { babelFlash: { value: new Color() } },
              RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
              SLATE_TEXT_GUARD: "",
              MIST_PARS: "",
            },
            clock: dripClock({ value: 0 }),
            rendering: { homeScene: new Scene(), tier },
            drop: riverFalls(RIVER_LINE),
            height: riverChannel(filmHeight(() => 0, true)).bed,
          }),
          // As every other screen takes them, and as phones did: their own views are held below.
          coast = COAST_SHOTS.map((base) => coastShot(beforePhones(base), estate, falls)),
          shot = coast.find((base) => base.name === shotName),
          camera = new PerspectiveCamera(45, 1, 0.1, 450);
        estate.add(falls.mesh);
        DIRECTED_SHOTS.coast.push(...coast);
        let area;
        const observation = createCoastObservation();
        const controller = createCinematicCamera({
          camera,
          selected: "coast",
          getSafeArea: () => area,
        });
        for (const [kind, root] of [
          ["watch", watch],
          ["coast", tree],
        ]) {
          controller.setSubject(kind, root);
          controller.setStatus({ kind, status: "ready" });
        }
        const points = [];
        // Assert the river's last run and the falling sheet as delivered, independently of fit's point table.
        for (const mesh of [falls.mesh, falls.curtain]) {
          const p = mesh.geometry.attributes.position;
          for (let i = 0; i < p.count; i++) points.push(new Vector3().fromBufferAttribute(p, i));
        }
        const sheetCount = points.length,
          [x, z, radius] = falls.plunge,
          sigma = radius * FALLS.spray[1],
          spray = sigma * SPRAY_FIT,
          centre = SEA.level + FALLS.spray[0];
        // A denser independent contour than the fit's proxy: all of the
        // shader's radial fan support and the spray's heart above sea (its
        // thinner haze beyond may run past the frame, as a cloud does).
        for (let turn = 0; turn < 96; turn++) {
          const angle = (turn * Math.PI) / 48;
          points.push(
            new Vector3(
              x + Math.cos(angle) * radius * 1.15,
              SEA.level,
              z + Math.sin(angle) * radius * 1.15,
            ),
          );
          for (let row = 0; row <= 32; row++) {
            const phi = (row * Math.PI) / 32,
              y = centre + (Math.cos(phi) * spray) / 0.8;
            if (y >= SEA.level)
              points.push(
                new Vector3(
                  x + Math.cos(angle) * Math.sin(phi) * spray,
                  y,
                  z + Math.sin(angle) * Math.sin(phi) * spray,
                ),
              );
          }
        }
        try {
          // Resolve all short-landscape shots consecutively: a shared variant
          // cache once reused the first shot's bound aim for its siblings and
          // for a second estate. The two wide shots keep their original lenses.
          area = cinematicSafeArea(844, 390, layouts[1][2], layouts[1][3]);
          for (const bound of coast) {
            assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(bound)));
            controller.apply({ width: 844, height: 390, tourPhase: 0.5 });
            estate.updateWorldMatrix(true, true);
            assert.equal(controller.shot.name, bound.name);
            assert.ok(
              controller.target.distanceTo(
                new Vector3(...bound.aim).applyMatrix4(estate.matrixWorld),
              ) < 1e-8,
              `${bound.name} keeps its own estate's target`,
            );
            assert.equal(camera.fov, bound.fov, `${bound.name} keeps its lens`);
            assert.equal(controller.shot.hold, bound.hold);
            assert.equal(controller.shot.move, null, "short-landscape variant remains still");
          }
          for (const [width, height, hero, nav] of layouts.slice(0, 4)) {
            area = cinematicSafeArea(width, height, hero, nav);
            assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(shot)));
            let lens;
            for (let i = 0; i <= 40; i++) {
              controller.apply({ width, height, elapsedSeconds: i, tourPhase: i / 40 });
              camera.updateMatrixWorld();
              estate.updateWorldMatrix(true, true);
              observation.add(width, height, i, camera.fov, ...camera.position.toArray());
              lens ??= camera.fov;
              assert.equal(camera.fov, lens, "one stable lens through the whole move");
              let vertex = 0;
              for (const local of points) {
                const ndc = local.clone().applyMatrix4(estate.matrixWorld).project(camera),
                  sx = ((ndc.x + 1) * width) / 2,
                  sy = ((1 - ndc.y) * height) / 2;
                // The camera is held to the before by what the water's new form cannot move.
                if (vertex++ >= sheetCount) observation.add(sx, sy, ndc.z);
                assert.ok(
                  ndc.z > -1 && ndc.z < 1,
                  `${width}x${height} phase ${i / 40}: ${ndc.toArray()} eye ${camera.position.toArray()} target ${controller.target.toArray()}`,
                );
                // The selected wide bay view's crop is verified against its before-camera signature.
              }
            }
          }
          assertCoastObservation(`projection:${tier}:${shotName}:${shifted}`, observation.finish());
        } finally {
          for (const bound of coast)
            DIRECTED_SHOTS.coast.splice(DIRECTED_SHOTS.coast.indexOf(bound), 1);
          controller.dispose();
          falls.dispose();
          watch.geometry.dispose();
          tree.geometry.dispose();
          watch.material.dispose();
        }
      });

test("The broken coast's sun stands whole over the sea, or wholly behind the bar, through the whole move", () => {
  const estate = new Group(),
    tree = new Mesh(new BoxGeometry(10, 20, 10), new MeshBasicMaterial()),
    watch = new Mesh(tree.geometry, tree.material);
  estate.position.y = -6.8;
  estate.add(tree, watch);
  estate.updateWorldMatrix(true, true);
  const base = COAST_SHOTS.find((s) => s.name === "The broken coast"),
    shot = coastShot(base, estate),
    camera = new PerspectiveCamera(45, 1, 0.1, 450),
    [kx, , kz] = base.sun.at,
    { at, under, reach } = base.sun.star;
  // The evening's one sun, which the tree's shots take from directed-shots.js.
  assert.deepEqual(
    [base.sun.at, at, reach],
    [EVENING_SUN.at, EVENING_SUN.star.at, EVENING_SUN.star.reach],
  );
  const fault = COAST_SHOTS.find((s) => s.name === "Over the fault").sun,
    bearing = ([x, , z]) => (Math.atan2(z, x) * 180) / Math.PI;
  assert.deepEqual(fault.star, EVENING_SUN.star);
  // The path lies toward the sun, a little short of its bearing, where the water lies open
  // between the stacks; at the sun's own the great double one hides most of it.
  const short = bearing(EVENING_SUN.at) - bearing(fault.road);
  assert.ok(short > 5 && short < 8, `${short} degrees`);
  // On an upright tablet it lies as far past it, on the open water beside the words.
  const over = COAST_SHOTS.find((s) => s.name === "Over the fault"),
    upright = resolveDirectedShot(over, 820, 1180),
    past = bearing(upright.sun.road) - bearing(EVENING_SUN.at);
  assert.ok(past > 5 && past < 8, `${past} degrees`);
  const { road, ...lit } = upright.sun,
    { road: wide, ...same } = fault;
  assert.deepEqual(lit, same, "the light and the shown sun stay");
  assert.ok(Math.abs(Math.hypot(...road) - Math.hypot(...wide)) < 0.01 && road[1] === wide[1]);
  assert.equal(resolveDirectedShot(over, 1440, 900).sun, fault);
  // Upright phones have their words on that sea: the same light and shown sun, and no path.
  for (const size of [
    [390, 844],
    [375, 667],
  ])
    assert.deepEqual(resolveDirectedShot(over, ...size).sun, same);
  // Its star stands over the light's own path on the water, at the other shots' size.
  for (const [x, , z] of [at, under]) assert.deepEqual([x, z], [kx, kz]);
  const across = (2 * Math.asin(SOLAR_RADIUS / reach) * 180) / Math.PI;
  assert.ok(across > 1.6 && across < 2, `${across} degrees`);
  // A shot whose sun has no star of its own keeps the light's direction.
  assert.deepEqual(shotStar({ at: [1, 2, 3] }, 0.2), { at: [1, 2, 3], reach: 118 });
  DIRECTED_SHOTS.coast.push(shot);
  let area;
  const controller = createCinematicCamera({
    camera,
    selected: "coast",
    getSafeArea: () => area,
  });
  try {
    for (const [kind, root] of [
      ["watch", watch],
      ["coast", tree],
    ]) {
      controller.setSubject(kind, root);
      controller.setStatus({ kind, status: "ready" });
    }
    assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(shot)));
    const hidden = [];
    for (const [width, height] of [
      [1920, 1080],
      [1440, 900],
      [1280, 720],
      [1366, 768],
      [2560, 1080],
      [1680, 1050],
      [1500, 1000],
      [1024, 768],
      [1280, 1024],
      ...PHONES,
      [844, 390],
      [768, 1024],
      [900, 700],
    ]) {
      area = cinematicSafeArea(
        width,
        height,
        { right: 300, bottom: height * 0.8 },
        { top: height * 0.9 },
      );
      const share = letterboxShare(width, height),
        bar = share * height,
        sun = new Vector3(),
        away = new Vector3(),
        centre = new Vector3();
      for (const phase of [0, 0.5, 1]) {
        controller.apply({ width, height, tourPhase: phase });
        camera.updateMatrixWorld(true);
        if (!phase) {
          const star = shotStar(shot.sun, share);
          sun
            .set(...star.at)
            .normalize()
            .multiplyScalar(star.reach)
            .add(camera.position);
        }
        const depth = -centre.copy(sun).applyMatrix4(camera.matrixWorldInverse).z,
          radius = ((SOLAR_RADIUS * camera.projectionMatrix.elements[5]) / depth / 2) * height,
          y = ((1 - centre.copy(sun).project(camera).y) * height) / 2;
        camera.getWorldDirection(away).setY(0).normalize();
        const horizon =
            ((1 - away.multiplyScalar(1e5).add(camera.position).project(camera).y) * height) / 2,
          at = `${width}x${height} at ${phase}: ${(y - radius).toFixed(1)} to ${(y + radius).toFixed(1)}, bar ${bar.toFixed(1)}, horizon ${horizon.toFixed(1)}`;
        if (share > shot.sun.star.bar) {
          // Behind the bar, its near glow with it.
          assert.ok(y + radius * SOLAR_LOOK.near[0] < bar, at);
          if (!phase) hidden.push(`${width}x${height}`);
        } else {
          // Whole, clear of the bar, and just above the sea's edge.
          assert.ok(y - radius > bar + 0.005 * height, at);
          assert.ok(y + radius < horizon && y + radius > horizon - 1.2 * radius, at);
        }
      }
    }
    assert.deepEqual(hidden, ["1500x1000", "1024x768", "1280x1024"]);
  } finally {
    DIRECTED_SHOTS.coast.splice(DIRECTED_SHOTS.coast.indexOf(shot), 1);
    controller.dispose();
    tree.geometry.dispose();
    tree.material.dispose();
  }
});

for (const tier of ["high", "balanced"])
  test(`${tier} portrait broken coast shows two separate offshore forms through its full move`, async () => {
    const stone = await coastStone(tier),
      estate = new Group(),
      material = new MeshBasicMaterial({ side: 2 }),
      coast = new Mesh(stone, material),
      watch = new Mesh(new BoxGeometry(10, 30, 10), material),
      tree = new Mesh(new BoxGeometry(10, 20, 10), material),
      base = beforePhones(COAST_SHOTS[0]),
      shot = coastShot(base, estate),
      camera = new PerspectiveCamera(45, 1, 0.1, 450),
      ray = new Raycaster(),
      area = cinematicSafeArea(390, 844, layouts[0][2], layouts[0][3]),
      controller = createCinematicCamera({ camera, selected: "coast", getSafeArea: () => area });
    estate.position.y = -6.8;
    estate.add(coast, watch, tree);
    DIRECTED_SHOTS.coast.push(shot);
    for (const [kind, root] of [
      ["watch", watch],
      ["coast", tree],
    ]) {
      controller.setSubject(kind, root);
      controller.setStatus({ kind, status: "ready" });
    }
    // The stone's own points over the water, nearest each of the shot's two stacks.
    const p = stone.attributes.position,
      centers = STACKS.list.map((stack, k) => stackWaterlineProfile(STACKS, k).center),
      points = STACKS.list.map(() => []);
    for (let i = 0; i < p.count; i++) {
      const point = new Vector3().fromBufferAttribute(p, i);
      if (point.y < SEA.level || coastDistance(point.x, point.z) > -SEA.surf.reach - 2) continue;
      const far = centers.map(([x, z]) => Math.hypot(x - point.x, z - point.z));
      points[far.indexOf(Math.min(...far))].push(point);
    }
    const forms = [points[1], points[2]];
    try {
      // The variant changes only portrait phones, preserving desktop, tablet,
      // short landscape and squat compositions and their existing motion.
      for (const [width, height] of [
        [1280, 720],
        [1920, 1080],
        [844, 390],
        [768, 1024],
        [1200, 1600],
        [600, 450],
      ]) {
        const resolved = resolveDirectedShot(shot, width, height);
        assert.deepEqual(resolved.aim, base.aim);
        assert.equal(resolved.fov, base.fov);
      }
      const shiftedEstate = new Group();
      shiftedEstate.position.set(11, -3, -7);
      shiftedEstate.updateMatrixWorld();
      const shifted = coastShot(base, shiftedEstate);
      for (const [width, height] of [
        [390, 844],
        [768, 1024],
        [1200, 1600],
        [600, 450],
      ]) {
        const local = resolveDirectedShot(shot, width, height),
          other = resolveDirectedShot(shifted, width, height),
          measured = other.measure(tree, other);
        assert.notEqual(local, other, "variant caches retain their bound estate owner");
        assert.ok(
          measured.target.distanceTo(
            new Vector3(...other.aim).applyMatrix4(shiftedEstate.matrixWorld),
          ) < 1e-8,
        );
      }
      assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(shot)));
      for (let phase = 0; phase <= 1; phase += 0.125) {
        controller.apply({ width: 390, height: 844, tourPhase: phase });
        camera.updateMatrixWorld();
        estate.updateWorldMatrix(true, true);
        assert.equal(controller.shot.hold, 7);
        assert.deepEqual(controller.shot.move, base.portrait.move ?? base.move);
        assert.ok(Math.hypot(camera.position.x, camera.position.z) < 122);
        const bounds = forms.map((points) => {
          const b = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
          for (const local of points) {
            const world = local.clone().applyMatrix4(estate.matrixWorld),
              ndc = world.clone().project(camera),
              x = ((ndc.x + 1) * 390) / 2,
              y = ((1 - ndc.y) * 844) / 2;
            assert.ok(ndc.z > -1 && ndc.z < 1);
            b.left = Math.min(b.left, x);
            b.right = Math.max(b.right, x);
            b.top = Math.min(b.top, y);
            b.bottom = Math.max(b.bottom, y);
          }
          assert.ok(
            b.left >= area.left &&
              b.right <= area.left + area.width &&
              b.top >= area.top &&
              b.bottom <= area.top + area.height,
            `${phase}: ${JSON.stringify(b)}`,
          );
          assert.ok(
            b.right - b.left >= 30 && b.bottom - b.top >= 65,
            "each complete offshore form remains readable",
          );
          const samples = points
            .filter((_, i) => i % 53 === 0)
            .sort((a, b) => b.y - a.y)
            .slice(0, 12);
          let visible = 0;
          for (const sample of samples) {
            const world = sample.clone().applyMatrix4(estate.matrixWorld),
              direction = world.clone().sub(camera.position);
            ray.set(camera.position, direction.clone().normalize());
            ray.far = direction.length() - 0.1;
            const hit = ray.intersectObject(coast)[0];
            if (!hit || coastDistance(hit.point.x, hit.point.z) < -SEA.surf.reach) visible++;
          }
          assert.ok(visible >= 6, "actual headland geometry leaves the stack crown visible");
          return b;
        });
        assert.ok(bounds[1].left - bounds[0].right >= 12, "water separates the two silhouettes");
        const x = (bounds[0].right + bounds[1].left) / 2,
          y = Math.min(bounds[0].bottom, bounds[1].bottom) - 4;
        ray.setFromCamera({ x: (x / 390) * 2 - 1, y: 1 - (y / 844) * 2 }, camera);
        const seaY = SEA.level + estate.position.y,
          distance = (seaY - camera.position.y) / ray.ray.direction.y;
        assert.ok(distance > 0);
        ray.far = distance - 0.1;
        assert.equal(
          ray.intersectObject(coast).length,
          0,
          "the projected gap reaches open water without foreground rock",
        );
        const horizon = controller.target
          .clone()
          .sub(camera.position)
          .setY(0)
          .normalize()
          .multiplyScalar(10000)
          .add(camera.position)
          .project(camera);
        const horizonY = ((1 - horizon.y) * 844) / 2;
        assert.ok(
          horizonY > layouts[0][2].bottom + 24 && horizonY < area.top + area.height * 0.4,
          "open horizon stays below the title with breathing room",
        );
      }
    } finally {
      DIRECTED_SHOTS.coast.splice(DIRECTED_SHOTS.coast.indexOf(shot), 1);
      controller.dispose();
      for (const mesh of [coast, watch, tree]) mesh.geometry.dispose();
      material.dispose();
    }
  });

for (const tier of ["high", "balanced"])
  for (const shotName of ["Over the fault"])
    for (const [width, height, hero, nav, shifted, phone] of [
      [...layouts[0], false],
      [...layouts[0], false, true],
    ])
      test(`${tier} ${width}x${height} ${shotName} ${phone ? "keeps the phone's own" : "retains the before"} framing of the brink, curtain and plunge${shifted ? " in a transformed estate" : ""}`, async () => {
        const context = { window: { BabelSite: {} } };
        vm.runInNewContext(
          readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
          context,
        );
        const estate = new Group(),
          material = new MeshBasicMaterial({ side: 2 }),
          watch = new Mesh(new BoxGeometry(10, 30, 10), material),
          tree = new Mesh(new BoxGeometry(10, 20, 10), material),
          terrainHeight = riverChannel(
            filmHeight(context.window.BabelSite.scene.groundHeight, true),
          ).bed,
          drop = riverFalls(RIVER_LINE),
          cliff = new Mesh(await coastStone(tier), material),
          falls = createFalls({
            lib: {
              MIST_UNIFORMS,
              FLASH_GROUND: { babelFlash: { value: new Color() } },
              RANGE_MIST: { value: { x: 0, y: 0, z: 0, w: 0 } },
              SLATE_TEXT_GUARD: "",
              MIST_PARS: "",
            },
            clock: dripClock({ value: 0 }),
            rendering: { homeScene: new Scene(), tier },
            drop,
            height: terrainHeight,
          }),
          own = COAST_SHOTS.find((base) => base.name === shotName),
          shot = coastShot(phone ? own : beforePhones(own), estate, falls),
          camera = new PerspectiveCamera(45, 1, 0.1, 450),
          area = cinematicSafeArea(width, height, hero, nav),
          controller = createCinematicCamera({
            camera,
            selected: "coast",
            getSafeArea: () => area,
          }),
          ray = new Raycaster(),
          targets = [];
        estate.position.set(shifted ? 13 : 0, -6.8, shifted ? -9 : 0);
        if (shifted) {
          estate.rotation.y = 0.17;
          estate.scale.setScalar(1.06);
        }
        estate.add(watch, tree, cliff, falls.mesh);
        // The water itself, across its whole width and down its whole drop, and last the line it
        // lands on (falls-flow.js). A point can project inside the safe area while the near shelf
        // still hides it.
        const across = 24,
          ages = [0.12, 0.28, 0.45, 0.62, FORM.fall];
        for (const age of ages)
          for (let i = 0; i <= across; i++) {
            const b = FORM.wet[0] + ((FORM.wet[1] - FORM.wet[0]) * i) / across,
              [x, , z] = flight(b, age),
              y = age === FORM.fall ? FORM.pool + 0.05 : flight(b, age)[1];
            targets.push(new Vector3(x, SEA.level + y, z));
          }
        DIRECTED_SHOTS.coast.push(shot);
        for (const [kind, root] of [
          ["watch", watch],
          ["coast", tree],
        ]) {
          controller.setSubject(kind, root);
          controller.setStatus({ kind, status: "ready" });
        }
        const observation = createCoastObservation();
        let sights = 0,
          hidden = 0;
        try {
          assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(shot)));
          for (let phase = 0; phase <= 16; phase++) {
            controller.apply({ width, height, tourPhase: phase / 16 });
            camera.updateMatrixWorld();
            estate.updateWorldMatrix(true, true);
            observation.add(phase, camera.fov, ...camera.position.toArray());
            const inverseEstate = estate.matrixWorld.clone().invert();
            for (const local of targets) {
              const world = local.clone().applyMatrix4(estate.matrixWorld),
                direction = world.clone().sub(camera.position);
              ray.set(camera.position, direction.clone().normalize());
              ray.far = direction.length() - 0.08;
              sights++;
              if (ray.intersectObject(cliff).length) hidden++;
              // The mesh includes the cliff's own shelf. Inland of that shelf,
              // check the live terrain sampler too: fitting a point inside the
              // viewport does not establish that foreground land leaves it visible.
              for (let step = 1; step < 80; step++) {
                const point = camera.position
                  .clone()
                  .lerp(world, step / 80)
                  .applyMatrix4(inverseEstate);
                if (coastDistance(point.x, point.z) >= SHORE.shelf) {
                  const ground = terrainHeight(point.x, point.z);
                  if (Number.isFinite(ground))
                    assert.ok(point.y > ground, "no foreground land before the falls");
                }
              }
            }
          }
          // The camera and the land are the owner's to the last bit; the stone is new (2026-12-24).
          assertCoastObservation(
            `sight:${tier}:${width}x${height}:${shotName}:${shifted}${phone ? ":phone" : ""}`,
            observation.finish(),
          );
          // The old cliff hid 64% of the sheet, seen from behind the brink.
          assert.ok(hidden <= sights * 0.71, `the stone hides ${hidden} of ${sights} sight lines`);
        } finally {
          DIRECTED_SHOTS.coast.splice(DIRECTED_SHOTS.coast.indexOf(shot), 1);
          controller.dispose();
          falls.dispose();
          for (const mesh of [cliff, watch, tree]) mesh.geometry.dispose();
          material.dispose();
        }
      });

// The phones' own views of the coast (2026-12-27), on every phone and through every phase of their moves.
test("upright phones see the coast whole: a stack and the sun, a stack over the beach", async () => {
  const stone = await coastStone("balanced"),
    estate = new Group(),
    material = new MeshBasicMaterial({ side: 2 }),
    cliff = new Mesh(stone, material),
    watch = new Mesh(new BoxGeometry(10, 30, 10), material),
    tree = new Mesh(new BoxGeometry(10, 20, 10), material),
    camera = new PerspectiveCamera(45, 1, 0.1, 450);
  estate.position.y = -6.8;
  estate.add(cliff, watch, tree);
  estate.updateWorldMatrix(true, true);
  const coast = COAST_SHOTS.map((base) => coastShot(base, estate));
  DIRECTED_SHOTS.coast.push(...coast);
  let area;
  const controller = createCinematicCamera({
    camera,
    selected: "coast",
    getSafeArea: () => area,
  });
  for (const [kind, root] of [
    ["watch", watch],
    ["coast", tree],
  ]) {
    controller.setSubject(kind, root);
    controller.setStatus({ kind, status: "ready" });
  }
  // The great stack's own points over the water (STACKS.list[2]).
  const p = stone.attributes.position,
    centers = STACKS.list.map((stack, k) => stackWaterlineProfile(STACKS, k).center),
    stacks = STACKS.list.map(() => []),
    great = stacks[2];
  for (let i = 0; i < p.count; i++) {
    const point = new Vector3().fromBufferAttribute(p, i);
    if (point.y < SEA.level || coastDistance(point.x, point.z) > -SEA.surf.reach - 2) continue;
    const far = centers.map(([x, z]) => Math.hypot(x - point.x, z - point.z));
    stacks[far.indexOf(Math.min(...far))].push(point);
  }
  const words = 177,
    bounds = (points, width, height) => {
      const b = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      for (const local of points) {
        const ndc = local.clone().applyMatrix4(estate.matrixWorld).project(camera),
          x = ((ndc.x + 1) * width) / 2,
          y = ((1 - ndc.y) * height) / 2;
        assert.ok(ndc.z > -1 && ndc.z < 1);
        b.left = Math.min(b.left, x);
        b.right = Math.max(b.right, x);
        b.top = Math.min(b.top, y);
        b.bottom = Math.max(b.bottom, y);
      }
      return b;
    };
  try {
    // Every page as its canvas's own, then those of touch WebKit, whose canvas runs on beneath the
    // browser's bar: each height a phone's page can have as its bars come and go.
    const pages = [
      ...PHONES.map(([width, height]) => [width, height, height]),
      ...Array.from({ length: 11 }, (_, i) => [402, 874, 660 + 20 * i]),
      [393, 852, 659],
      [440, 956, 763],
    ];
    for (const [width, height, page] of pages)
      for (const shot of coast) {
        area = phonePageArea(
          width,
          height,
          page,
          { right: 299, bottom: words },
          { top: page - 78 },
        );
        assert.ok(controller.setPreviewShot("coast", DIRECTED_SHOTS.coast.indexOf(shot)));
        for (let phase = 0; phase <= 1; phase += 0.125) {
          controller.apply({ width, height, tourPhase: phase });
          camera.updateMatrixWorld();
          const b = bounds(great, width, height),
            at = `${shot.name} ${width}x${page} of ${height} at ${phase}: ${JSON.stringify(b)}`;
          assert.deepEqual(controller.shot.move, shot.phone.move, at);
          // Whole on the page, clear of the words over it.
          assert.ok(b.left > 0 && b.right < width, at);
          assert.ok(b.top > words + 16 && b.bottom < page - 40, at);
          // And large: the phone's own subject, not a detail of a wider view.
          assert.ok(b.right - b.left > width * 0.22, at);
          // A page wider for its height than the tall phones' cuts none of the stacks beside it at its edge.
          if (page < 2.08 * width)
            for (const [k, stack] of stacks.entries()) {
              if (!stack.length) continue;
              const { left, right } = bounds(stack, width, height);
              assert.ok(
                right < -4 || left > width + 4 || (left > 4 && right < width - 4),
                `${at}, stack ${k}: ${left.toFixed(1)} to ${right.toFixed(1)}`,
              );
            }
        }
      }
  } finally {
    for (const shot of coast) DIRECTED_SHOTS.coast.splice(DIRECTED_SHOTS.coast.indexOf(shot), 1);
    controller.dispose();
    for (const mesh of [cliff, watch, tree]) mesh.geometry.dispose();
    material.dispose();
  }
});
