import "./quality.js";
import { createSolarBody, SOLAR_RADIUS } from "./solar-body.js";
import { LENS_FX, lensKeepRect, lensSource } from "./postprocess.js";
import { openingStar, watchMeasure } from "./opening-star.js";
import {
  DIRECTED_SHOTS,
  resolveDirectedShot,
  measureShot,
  measureShotSteps,
  shotStar,
} from "./directed-shots.js";
import { readTourInterval, createCameraTour, TOUR_IDLE, TOUR_TRANSITION } from "./camera-tour.js";
import { createFilmScene } from "./film-scene.js";
import { resolveSceneOpening } from "./scene-modes.js";
import {
  phonePageArea,
  letterboxShare,
  createCinematicCamera,
  isStackedLayout,
  isUprightPhone,
  layoutRect,
  loadPreparationTasks,
  SHOT_AIR,
} from "./cinematic.js";
import {
  COAST_MOOD,
  BARK_MOOD,
  FILM_TONE,
  FILM_TONE_UNIFORM,
  filmExposure,
  GLINT_MOOD,
  GRASS_MOOD,
  GROWTH_SHOT,
  FLASH_GROUND,
  FLASH_UNIFORMS,
  LANTERN_MOOD,
  STONE_MOOD,
  STORM_MONTHS,
  lendFlashText,
  shotLight,
  shotLook,
  applyShotTone,
} from "./film-light.js";
import {
  afterOpening,
  FILM_TREE_PHONE_SHOTS,
  FILM_TREE_SHOTS,
  filmFits,
  filmPart,
  filmTurn,
  openingOver,
  phoneFits,
  phoneTrial,
  uprightPhone,
} from "./film-switch.js";
import {
  configureGroundShading,
  createSlateContacts,
  filmGroundSurface,
  slateCalmFor,
} from "./mud-ground.js";
import { plainUniforms, setPlainShot, setPlainMaps } from "./plain-ground.js";
import { ESTATE, estateLantern } from "./estate-layout.js";
import { isWalkKey, walkAllowed } from "./walk-key.js";
import { createRockScatter, estateContacts } from "./rock-scatter.js";
import { createHillSilhouette } from "./hill-silhouette.js";
import { createFarFires } from "./far-fires.js";
import { markScene, measureScene, sceneNow } from "./perf-marks.js";
import { createPropScale, LANTERN_SCALE } from "./prop-scale.js";
import {
  BufferAttribute,
  BufferGeometry,
  PerspectiveCamera,
  CanvasTexture,
  CircleGeometry,
  ColorManagement,
  Group,
  Mesh,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  Object3D,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { createArchitectureAssetController, loadArchitectureAsset } from "./architecture-assets.js";
import { createLanternMount } from "./lantern.js";
import {
  advanceTreeBreeze,
  ARCHITECTURE,
  createTreeArchitecture,
  prepareArchitecture,
  setTreeBreezeTier,
  SWAY_VERTEX,
  TREE_BREEZE,
} from "./architecture.js";
import { createSceneAtmosphere } from "./atmosphere.js";
import { createSceneEnvironment } from "./environment.js";
import {
  advanceMist,
  lendMistText,
  MIST_UNIFORMS,
  setMistDatum,
  setMistLights,
  setMistShot,
  setMistTier,
} from "./drifting-mist.js";
import { CLOUD_TEXT_REACH, createEstateSkyMaterial } from "./estate-sky.js";
import { SKY_CODE, STAR_LAYER } from "./depth-layers.js";
import { createPerfReadout } from "./perf-readout.js";
import { createPhoneSharpness } from "./phone-sharpness.js";
import { createPictureDecoder } from "./pictures.js";
import { createSceneRendering } from "./rendering.js";
import { createShotLevels } from "./shot-levels.js";
import {
  cardMark,
  createDeferredQualityStep,
  createPixelRatioWatcher,
  createSceneFrameScheduler,
  createSceneResizeController,
  createShaderWarmup,
  createVisitorHold,
  createWorkWatch,
} from "./runtime.js";
import { createSceneSubsystemRegistry, runSceneInitialization } from "./subsystem.js";

// Upright phones' one shade behind the words: the band's share there on every shot (postprocess.js
// finishFrame(), elsewhere whole and on the arc-2 shots alone).
const PHONE_BAND = 0.5;
// Narrow compatibility injection for the procedural ground textures. Scene
// domains import their Three.js dependencies directly.
const THREE = {
  CanvasTexture,
  MirroredRepeatWrapping,
  SRGBColorSpace,
};

// r128-parity color / light pipeline. ColorManagement.enabled=true (the r152+
// default) treats material+light hex colors as sRGB and converts to linear
// before shading, which shifts every color in the scene. Disabling it when the
// API is available matches the pre-r152 workflow the scene was designed
// against. The renderer init also sets _useLegacyLights (the internal field
// js reads) to keep light intensities on pre-r155 units — the public
// .useLegacyLights accessor logs a deprecation warning on every get, so we
// bypass it.
ColorManagement.enabled = false;

// The orbit the hidden canvas keeps until a directed shot is ready: its start
// angle and its speed in radians per second, before a 0.95 easing.
const ORBIT_START_ANGLE = 0.12 * Math.PI;
const ORBIT_SPEED = 0.06;
// The lantern's light as the loading line and the opening's doors show it: its radius about the
// flame in world units, about the half-width of the lantern's glass.
const LANTERN_GLOW = 0.35;
// The hidden opening steps down before it shows when even its fastest frame interval is
// slower than this (25 fps; opening-presentation.js frameMs).
const OPENING_FRAME_MS = 40;
// A cut to one of the tree's shots waits, on the outgoing shot's last frame, until the film's
// own ground has landed (film-scene.js landed), at most this long: after a Watch opening a
// slower phone or laptop would otherwise cut to Portrait over the placeholder ground. 6 s (20
// before): a slow browser stayed on The watch's clouds far too long (the owner's note of
// 2026-11-02, his pick of a 6 s cap).
const GROUND_WAIT_S = 6;
// How long the frame after a cut waits for the card before it takes the canvas's new size.
const CUT_WAIT_MS = 60;
// The sky's other plates go to the card this long after the reveal, one every so often.
const PLATES_AFTER_S = 2.5,
  PLATE_EVERY_S = 0.25;

(() => {
  const site = (window.BabelSite = window.BabelSite || {});
  const scene = (site.scene = site.scene || {});
  const { groundHeight, supportsWebGL, GROUND_SURFACE_MATERIAL, createGroundTextures, WORLD } =
    scene;
  scene.initHomeScene = function () {
    const createOpeningPreparation = site.shared?.createOpeningPreparation;
    if (typeof createOpeningPreparation !== "function") return false;
    const initStart = sceneNow();
    const container = document.getElementById("home-scene");
    if (!container || !supportsWebGL()) return false;
    // Boot order:
    // 1. Renderer + fixed composition
    // 2. Camera-following atmosphere layers
    // 3. Scroll-driven animation loop
    let frameScheduler = null;
    let runtimeDisposed = false;
    let sceneReadyMarked = false;
    // A failed authored model leaves the static title card and stops rendering.
    let sceneFailed = false;
    // A visitor pause (scene.setVisitorPaused) holds rendering once revealed.
    let visitorHold = null;
    // Behind a visitor pause, content changes (models, maps, shaders, fonts)
    // still draw one still frame; scroll and tour cuts do not.
    function invalidateContent() {
      visitorHold?.redraw();
      frameScheduler?.invalidate();
    }
    let filmActive = false,
      filmScene = null;
    const groundRepeats = new WeakMap();
    let webglContextAvailable = true,
      retireOpening = () => {},
      linkAgain = () => {};
    const reducedMotionMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = Boolean(reducedMotionMQ.matches);
    // The fixed geometry (sky and ground segments) and the renderer's first
    // lighting come from the high profile; applyActiveQualityProfile then
    // applies the startup tier.
    const highProfile = scene.getSceneQualityProfile("high");
    const qualityState = scene.createSceneQualityState({
      navigatorInfo: navigator,
      search: window.location?.search || "",
      viewport: { width: window.innerWidth, height: window.innerHeight },
      // The cached WebGL probe already read these limits; null probes again.
      caps: scene.qualityCapsFromProbe?.(site.shared?.getWebGLCapabilities?.()) ?? null,
    });
    // The low tier keeps the static title card. main.js normally decides this
    // before the scene bundle loads; this covers an unknown probe there.
    if (qualityState.initialTier === "low") return false;
    const qualityControls = qualityState.controls;
    // ?stats: what the page draws and what held its frames (stats-readout.js), from the object below.
    const statsWanted = new URLSearchParams(window.location?.search).has("stats");
    let statsReadout = null;
    // ?sceneDebug=1: a plain status object for captures and checks
    // (docs/SCENE-MODES.md). It has no controls of its own.
    const qualityDebug =
      qualityControls.debug || statsWanted ? (window.BabelSite.sceneDebug = {}) : null;
    // ?perf=1: the frame rate, shot, resolution and governor level in the window's corner.
    const perfReadout = /^(1|true)$/.test(new URLSearchParams(window.location?.search).get("perf"))
      ? createPerfReadout(document.body)
      : null;
    // Each shot's own level (shot-levels.js), entered on each cut.
    const shotLevels = createShotLevels(qualityState);
    // Downloaded models and terrain maps keep the startup tier. Adaptive steps
    // change only per-frame cost (DPR, shadows, post).
    const assetTier = qualityState.initialTier;
    // The lite ground and lens (phones and laptops): fixed by the startup tier, so a desktop
    // stepping down at runtime keeps its own ground and links nothing new.
    const liteGround = assetTier !== "high";
    function updateSceneDebug(extra = {}) {
      if (!qualityDebug) return;
      Object.assign(qualityDebug, {
        caps: qualityState.caps || null,
        initialTier: qualityState.initialTier,
        overrideTier: qualityControls.overrideTier,
        requestedTier: qualityControls.requestedTier,
        tier: state.profile.tier,
        ...extra,
      });
    }
    let sceneIntersectionObserver = null;
    let sceneVisible = true;
    if (typeof IntersectionObserver === "function") {
      try {
        sceneIntersectionObserver = new IntersectionObserver(
          (entries) => {
            for (const ent of entries) {
              const nextVisible = ent.isIntersecting;
              if (nextVisible === sceneVisible) continue;
              sceneVisible = nextVisible;
              if (sceneVisible) {
                qualityState.holdSampling();
                frameScheduler?.resume();
              }
            }
          },
          {
            threshold: 0,
          },
        );
        sceneIntersectionObserver.observe(container);
      } catch (_err) {
        sceneIntersectionObserver = null;
        sceneVisible = true;
      }
    }
    const state = {
        profile: highProfile,
      },
      skyWidthSegments = state.profile.geometry.skyWidthSegments,
      skyHeightSegments = state.profile.geometry.skyHeightSegments,
      circleSegments = state.profile.geometry.circleSegments,
      lightingConfig = {
        fogColor: 0x2d3242,
        fogNear: state.profile.lighting.fogNear,
        fogFar: state.profile.lighting.fogFar,
        ambientColor: 0x9e9aa0,
        ambientIntensity: state.profile.lighting.ambientIntensity,
        hemisphereSkyColor: 0x596d96,
        hemisphereGroundColor: 0x20232f,
        hemisphereIntensity: state.profile.lighting.hemisphereIntensity,
        directionalColor: 0xf0bd78,
        directionalIntensity: state.profile.lighting.directionalIntensity,
        fillColor: 0x7486b5,
        fillIntensity: state.profile.lighting.fillIntensity ?? 0.46,
        directionalPosition: {
          x: 32,
          y: 17.8,
          z: 14,
        },
      },
      skyConfig = {
        skyTopColor: 0x181d2d,
        skyBottomColor: 0x4f4d55,
        skyGlowColor: 0xc0895d,
        sunDirection: new Vector3(...WORLD.SUN_DIRECTION).normalize(),
        sunColor: 0xdfb882,
        shellOpacity: 0.52,
      };
    const subsystemRegistry = createSceneSubsystemRegistry();
    const rendering = createSceneRendering({
      // The governor never climbs above the startup tier, so only a startup that
      // blooms builds the bloom.
      bloom: qualityState.getProfile(qualityState.initialTier).postprocessBloom === true,
      container,
      debugShaders: qualityControls.debug,
      height: window.innerHeight,
      // The lean path is the device's, not the high profile's the renderer is built with.
      lean: qualityState.getProfile(qualityState.initialTier).lean === true,
      lighting: lightingConfig,
      // Nor are its samples: only a startup that multisamples compiles the clean edges.
      samples: qualityState.getProfile(qualityState.initialTier).postprocessSamples,
      onInvalidate() {
        invalidateContent();
      },
      onContextLost() {
        webglContextAvailable = false;
        retireOpening();
        sceneReadyMarked = false;
        container.classList?.remove("is-ready");
      },
      onContextRestored() {
        webglContextAvailable = true;
        sceneReadyMarked = false;
        qualityState.holdSampling();
        linkAgain();
        // The restored canvas is blank; a paused scene draws it once.
        visitorHold?.redraw();
        frameScheduler?.resume();
      },
      profile: state.profile,
      width: window.innerWidth,
      world: WORLD,
    });
    subsystemRegistry.register(rendering);
    return runSceneInitialization(subsystemRegistry, () => {
      const { camera, homeScene, renderer } = rendering;
      const opening = resolveSceneOpening(window.location.search, {
        view: scene.cinematicSelection,
        angle: scene.cinematicAngle,
      });
      scene.cinematicSelection = opening.view;
      scene.cinematicAngle = opening.angle;
      rendering.openingPreparing = opening.view === "tree";
      let cinematicArea;
      // The hero uses layout geometry so scroll and its reveal/fade transforms do
      // not reframe the camera; the fixed bottom bar keeps its viewport rect.
      const cinematicGroundY = (x, z) =>
        groundHeight(x, z) + groundSurface.getWorldPosition(new Vector3()).y;
      // The page the words are laid out in, whatever the browser's bars do: the body's least height
      // (styles.css, `100svh`).
      const pageHeight = () =>
        Math.round(parseFloat(getComputedStyle(document.body).minHeight)) || 0;
      const measureCinematicArea = (width, height) =>
        phonePageArea(
          width,
          height,
          pageHeight(),
          layoutRect(document.getElementById("hero-minimal")),
          document.querySelector(".bottom-bar")?.getBoundingClientRect(),
          window.innerHeight - pageHeight(),
        );
      // The watch's marker (below) is measured by the lookout's stored outline for the
      // startup tier (opening-star.js watchMeasure()); the tree as it stands.
      const measureWatch = watchMeasure(assetTier);
      let watchRoot = null;
      const cinematic = createCinematicCamera({
        camera,
        fog: homeScene.fog,
        selected: scene.cinematicSelection,
        angle: scene.cinematicAngle,
        getSafeArea: (width, height) => cinematicArea || measureCinematicArea(width, height),
        getGroundY: (x, z) => cinematicGroundY(x, z),
        measure: (root, shot) =>
          root === watchRoot ? measureWatch(root, shot) : measureShot(root, shot),
        measureSteps: (root, shot) => (root === watchRoot ? null : measureShotSteps(root, shot)),
      });
      subsystemRegistry.register(cinematic);
      const tourInterval = readTourInterval(window.location.search);
      // Queue ownership and bounded preparation live in the lazy builder helper.
      function prepareTourShot(subject, angle) {
        void loadPreparationTasks()
          .then(({ queueTourShot }) =>
            queueTourShot(cinematic, subject, angle, () =>
              runtimeDisposed
                ? null
                : [viewport.width, viewport.height, cameraTour?.transition ?? TOUR_IDLE, tourCutIn],
            ),
          )
          .catch(() => {});
      }
      const cameraTour = tourInterval
        ? createCameraTour({
            camera: cinematic,
            interval: tourInterval,
            invalidate: () => frameScheduler?.invalidate(),
            prepare: prepareTourShot,
          })
        : null;
      // The walk (walk.js, a lazy chunk fetched on the first ` or ~): the visitor's
      // first-person camera on the ground. While it holds the tour, its own cuts
      // are the tour's for everything that lands only unseen (terrain, banks,
      // mountains, rocks, the lantern, governor steps), and no shot is on screen.
      let walk = null,
        walkLoad = null,
        walkGround = null;
      const liveView = {
        get running() {
          return walk?.holdsTour === true || cameraTour?.running === true;
        },
        get transition() {
          return walk?.transition ?? cameraTour?.transition ?? TOUR_IDLE;
        },
        // The tour stays on a shot's last frame until the next can show; the film's ground
        // may land meanwhile (terrain-build.js unseen()). The shot it waits on in practice is
        // The watch, which shows no ground.
        get waiting() {
          return walk?.holdsTour !== true && cameraTour?.waiting === true;
        },
        // The coast's shots have joined (terrain-build.js landShots()): the next may be another.
        prepareNext() {
          cameraTour?.prepareNext();
        },
      };
      const shotOnScreen = () => (walk?.drives ? null : cinematic.shot);
      // Seconds until the tour's next capture (Infinity without a running tour), set
      // each frame; the lightning dims a flash to nothing by then (LIGHTNING.cutFade).
      let tourCutIn = Infinity;
      if (cameraTour) subsystemRegistry.register({ dispose: () => cameraTour.dispose() });
      // The current profile's anisotropy, within the caller's maximum and the GPU's.
      function chooseAnisotropy(maximum) {
        const cap = Math.min(maximum, state.profile.anisotropy.max);
        return Math.max(1, Math.min(renderer.capabilities.getMaxAnisotropy(), cap));
      }
      // A new canvas size holds the page until the browser has handed on all it was given, 20 to
      // 90 ms on a slow laptop, whose card is frames behind. So on a `cut`, which also lands the
      // ground and draws the new shot, the canvas keeps its size, and the next frame, under the kept
      // one still, takes the new one: once the card has caught up, or CUT_WAIT_MS later (cutDrawn),
      // when little is left to wait for. The page is free meanwhile, and what the card is behind
      // with still shows.
      let ratioDue = 0,
        cutDrawn = () => true;
      // A phone's own pixels, a shot at a time, where its last visit left the room (phone-sharpness.js).
      const sharpness = createPhoneSharpness({
          view: () => (uprightPhone() ? viewport : null),
          settled: () => toursCuts > 1 && !programsWait(),
          gl: renderer.getContext?.(),
        }),
        workWatch = createWorkWatch(renderer.info),
        dueRatio = () =>
          Math.min(
            window.devicePixelRatio || 1,
            sharpness.ratio(qualityState.resolveDprCap(state.profile)),
          );
      let toursCuts = 0,
        programsWait = () => false;
      function applyActiveQualityProfile(profile, reason = "runtime", cut = false) {
        state.profile = profile;
        const due = dueRatio(),
          pixelRatio = cut ? renderer.getPixelRatio() : due;
        ratioDue = pixelRatio === due ? 0 : due;
        // A size taken at once (a window resize) clears the canvas: its frame waits for nothing.
        if (!cut) cutDrawn = () => true;
        // Built and loaded content follows the pinned asset tier (context).
        subsystemRegistry.applyQuality(state.profile, { pixelRatio, assetTier });
        if (reason === "adaptive" && !canvasShown) retireOpening();
        updateSceneDebug({
          assetTier,
          // "low" while a resolution-only step holds the current profile at DPR 1.
          governorTier: qualityState.getTier?.(),
          reason,
          pixelRatio,
        });
      }
      const sceneRoot = new Group();
      homeScene.add(sceneRoot);
      // The sky's other plates go to the card between two frames, before the cuts that first show them:
      // one at a time, once the reveal's own work has passed and nothing links, which a picture waits for.
      const platesDue = [];
      let plateAt = 0;
      function sendPlates(seconds) {
        if (!platesDue.length || !canvasShown || shaderWarmup.pending) return;
        if (seconds < Math.max(revealTime + PLATES_AFTER_S, plateAt + PLATE_EVERY_S)) return;
        plateAt = seconds;
        const { texture, live } = platesDue.shift();
        setTimeout(() => {
          if (!runtimeDisposed && webglContextAvailable && live()) renderer.initTexture(texture);
        });
      }
      const atmosphereSystem = createSceneAtmosphere({
        parent: homeScene,
        profile: state.profile,
        assetTier,
        sendPlate: (texture, live) => void platesDue.push({ texture, live }),
      });
      subsystemRegistry.register(atmosphereSystem);
      applyActiveQualityProfile(qualityState.getProfile(), "initial");
      // Spooky October's lightning comes by the visitor's own calendar month when the scene
      // starts (film-light.js STORM_MONTHS).
      const sceneDate = new Date();
      // The slate's contact darkening (tree roots, lantern, rocks) and detail map
      // slot: uniforms, so rocks arriving or shadows switching never recompile.
      // Its text boxes also guard the sky's clouds.
      const groundContacts = createSlateContacts(estateContacts());
      // The lite ground reads its value noise from a baked map (noise-map.js, a lazy chunk),
      // which lands during The watch, the opening of every lite startup.
      if (liteGround)
        import("./noise-map.js")
          .then(({ createSlateNoiseMap }) => {
            if (runtimeDisposed) return;
            const noise = createSlateNoiseMap();
            groundContacts.slateNoiseMap.value = noise;
            subsystemRegistry.register({ dispose: () => noise.dispose() });
          })
          .catch(() => {});
      const skyShell = new Mesh(
        new SphereGeometry(WORLD.SKY_DOME_RADIUS, skyWidthSegments, skyHeightSegments),
        createEstateSkyMaterial(skyConfig, groundContacts),
      );
      // Last of the opaque layer, at the far plane (estate-sky.js): the ground, tree and
      // water cover most of the frame, so the clouds shade only the open sky.
      skyShell.renderOrder = 1000;
      skyShell.material.depthWrite = false;
      atmosphereSystem.root.add(skyShell);
      atmosphereSystem.setSkyMaterial(skyShell.material);
      // The film's environment is captured from this shell's film sky.
      rendering.setEnvironmentSky(skyShell.material, skyConfig.shellOpacity);
      // The lens keeps its heat, fringes and flare off the same text boxes.
      rendering.postprocessPipeline.setTextGuard?.(groundContacts);
      const solarBody = createSolarBody({
        parent: atmosphereSystem.root,
        camera,
        position: new Vector3(...WORLD.SUN_POSITION),
        profile: state.profile,
      });
      subsystemRegistry.register(solarBody);
      // A shot's own sun (directed-shots.js `sun`: `at`, its world direction, and
      // `plate`, the sky's plate lit from there): the star stands in it, where shotStar() puts it
      // from the camera as the shot opens (`bar`: the letterbox bar's share); the key turns to
      // come from it and warms (rendering.js setShotSun()); the sky takes its plate
      // (cloud-plate.js); the mist's lights follow, and the mirrors' environment is drawn again
      // with all of it. Without one the shared key is restored, and the body is in its own place
      // (world.js SUN_POSITION): the moon in The watch, and nothing in any other shot.
      // The watch has a plate too, lit by the star where it stands, and the others share one.
      // The shot's tone is set with it: the environment is drawn at that tone, once a cut.
      const shotPlate = (sun) =>
        sun?.plate ?? (cinematic.shot?.name === "The watch" ? "watch" : "moon");
      const plateEye = new Vector3();
      const followSun = () =>
        atmosphereSystem.followSun(
          camera.getWorldPosition(plateEye),
          solarBody.root.position,
          Boolean(starShot),
        );
      let growthRoot = null;
      // The plain's own form, water and light (plain-ground.js).
      const plainGround = plainUniforms();
      const sunEye = new Vector3(),
        sunAt = new Vector3();
      let starShot = null,
        mistMoonlit = false,
        environmentDirty = false;
      function commitShotSky(sun, bar, look, name) {
        const toned = applyShotTone(look);
        let changed = rendering.setShotSun(sun) || toned;
        // Root and lantern's sun has its own share of the plain's baked light.
        plainGround.plainState.value.x = name === "Root and lantern" ? 1 : 0;
        setPlainShot(plainGround, name, look, sun?.sand);
        if (sun?.at || sun?.star) {
          const { at, reach } = shotStar(sun, bar);
          camera.updateMatrixWorld();
          solarBody.root.position
            .copy(camera.getWorldPosition(sunEye))
            .addScaledVector(sunAt.set(...at).normalize(), reach);
          starShot = sun;
        } else if (starShot) {
          solarBody.root.position.set(...WORLD.SUN_POSITION);
          starShot = null;
        }
        // A sun may be drawn (`star`) without lighting the shot (`at`).
        const moonlit = !starShot && name === "The watch";
        solarBody.show(starShot ? "sun" : moonlit ? "moon" : null);
        // The mist's warm light stands where the shot's sun does. Lantern study shows none, and
        // keeps the evening's from the body's place, as its approved picture has it.
        if (changed || starShot || moonlit !== mistMoonlit)
          setMistLights(
            sun?.at ?? WORLD.SUN_DIRECTION,
            moonlit ? null : solarBody.root.position.toArray(),
          );
        mistMoonlit = moonlit;
        if (atmosphereSystem.commitSky(shotPlate(sun))) changed = true;
        followSun();
        if (changed) {
          if (canvasShown) rendering.refreshEnvironment();
          else environmentDirty = true;
        }
      }
      // The film storm's lightning (lightning.js): now and then a far bolt in the sky, and the
      // flash on the subjects, the ground and the mist, on its own clock and only in film. A lazy
      // chunk, fetched only in its season; it borrows the entry's shared values (`lib`). The
      // flash's text boxes are lent now, before any film material links. The chunk takes the
      // current quality and size; landing before the opening's warm-up, its bolt's program links
      // in that one, else in its own.
      lendFlashText(groundContacts);
      let storm = null;
      if (STORM_MONTHS.includes(sceneDate.getMonth() + 1))
        import("./lightning.js")
          .then(({ createLightning }) => {
            if (runtimeDisposed) return;
            const lightning = createLightning({
              lib: {
                STAR_LAYER,
                SKY_CODE,
                CLOUD_TEXT_REACH,
                MIST_UNIFORMS,
                FLASH_GROUND,
                FLASH_UNIFORMS,
              },
              parent: atmosphereSystem.root,
              camera,
              rendering,
              textGuard: groundContacts,
              film: () => filmActive,
              shot: () => shotOnScreen()?.name ?? null,
              cutIn: () => tourCutIn,
              profile: state.profile,
              skyRadius: WORLD.SKY_DOME_RADIUS,
              date: sceneDate,
            });
            subsystemRegistry.register(lightning);
            lightning.applyQuality(state.profile, { pixelRatio: renderer.getPixelRatio() });
            lightning.resize(viewport);
            storm = lightning;
            if (qualityDebug) qualityDebug.lightning = lightning.state;
            if (openingShaderStarted || canvasShown) warmShaders("lightning");
          })
          .catch(() => {});
      // The drifting mist (drifting-mist.js): the ground's text boxes are lent for its
      // text guard (MIST_DRIFT.text, off by default: it keeps every text's contrast as
      // it is); the moon key and the star light it; its clock, tier and the shot's
      // share follow the frame (below).
      lendMistText(groundContacts);
      setMistLights(WORLD.SUN_DIRECTION, WORLD.SUN_POSITION);
      solarBody.show(null);
      const pictures = createPictureDecoder();
      subsystemRegistry.register(pictures);
      if (statsWanted)
        void import("./stats-readout.js").then(({ createStatsReadout }) => {
          if (runtimeDisposed) return;
          statsReadout = createStatsReadout({
            renderer,
            read: () => ({
              ratio: renderer.getPixelRatio(),
              page: pageHeight() || viewport.height,
              tier: state.profile.tier,
              step: qualityState.governor.getLevel().resolutionLevel ?? 0,
              sharp: uprightPhone() ? `${sharpness.step} of ${sharpness.ceiling}` : "no",
              tree:
                qualityDebug.filmTree ??
                (scene.detectSaveData?.()
                  ? "plain: data saver"
                  : phoneTrial.open
                    ? "plain: not for this screen"
                    : "plain: closed under it before"),
              pictures: scene.decodePicture ? "in a worker" : "by the browser",
            }),
            done: () => sharpness.done,
          });
          subsystemRegistry.register(statsReadout);
        }, console.warn);
      subsystemRegistry.register({
        applyQuality(profile) {
          setMistTier(liteGround ? "lean" : profile?.tier);
          setTreeBreezeTier(profile?.lean ? "lean" : profile?.tier);
        },
        update(frame) {
          advanceMist(frame);
          advanceTreeBreeze(frame);
        },
      });
      setMistTier(liteGround ? "lean" : state.profile?.tier);
      setTreeBreezeTier(state.profile?.lean ? "lean" : state.profile?.tier);
      const environmentSystem = createSceneEnvironment({
        groundHeight,
        parent: sceneRoot,
        profile: state.profile,
      });
      subsystemRegistry.register(environmentSystem);
      const filmDetailReady = environmentSystem.prepareFilmDetail().catch(() => null);
      const environmentRoot = environmentSystem.root;
      environmentRoot.visible = opening.view !== "watch";
      const circleGeometry = new CircleGeometry(
          WORLD.GROUND_RADIUS,
          circleSegments,
          0,
          2 * Math.PI,
        ),
        groundPositions = circleGeometry.attributes.position;
      for (let vertexIndex = 0; vertexIndex < groundPositions.count; vertexIndex += 1) {
        const localX = groundPositions.getX(vertexIndex),
          localY = groundPositions.getY(vertexIndex);
        // CircleGeometry's local +Y becomes world -Z after its -X quarter turn.
        // Sample in world coordinates so the ground matches groundHeight.
        groundPositions.setZ(vertexIndex, groundHeight(localX, -localY));
      }
      circleGeometry.computeVertexNormals();
      let groundSurface = null;
      // Set once the shader warm-up exists: a ground program that changes before
      // the reveal links through compileAsync instead of blocking the first draw.
      let warmGround = null;
      let groundMapsReady = false;
      let drawingAhead = Promise.resolve(); // drawGroundAhead()'s turns
      // The name and intro, and the footer (Contact and, while it shows them,
      // the email and LinkedIn), on the canvas, in its UV (y up), where
      // the ground's water eases off (mud-ground.js SLATE_WATER.text), and
      // beside the footer the bark's lantern highlights pass the same knee (the
      // tree takes these uniforms); the sky's clouds ease their tone behind the
      // name and intro too (estate-sky.js); measured on resize, on font loads,
      // every 30th frame and when the links show or hide. While the walk hides
      // the page there is no text to guard.
      function measureGroundText() {
        const canvas = renderer.domElement?.getBoundingClientRect?.();
        const box = (text, selectors) => {
          let x0 = Infinity,
            y0 = Infinity,
            x1 = -Infinity,
            y1 = -Infinity;
          for (const selector of walk?.textHidden ? [] : selectors)
            for (const element of document.querySelectorAll(selector)) {
              const r = element.getBoundingClientRect?.();
              if (!r?.width || !r.height) continue;
              x0 = Math.min(x0, r.left);
              x1 = Math.max(x1, r.right);
              y0 = Math.min(y0, r.top);
              y1 = Math.max(y1, r.bottom);
            }
          if (!canvas?.width || !canvas.height || x0 > x1)
            return Object.assign(text, { x: 2, y: 2, z: -1, w: -1 });
          return Object.assign(text, {
            x: (x0 - canvas.left) / canvas.width,
            z: (x1 - canvas.left) / canvas.width,
            y: 1 - (y1 - canvas.top) / canvas.height,
            w: 1 - (y0 - canvas.top) / canvas.height,
          });
        };
        if (canvas?.width && canvas.height)
          groundContacts.slateAspect.value = canvas.width / canvas.height;
        const words = box(groundContacts.slateText.value, [".hero h1", ".hero-intro"]);
        // On upright phones the words lie across the top of the frame: their box takes its whole
        // width up to the top edge, so what eases behind them falls once down it, with no sides.
        if (words.x <= words.z && isUprightPhone(canvas?.width, canvas?.height))
          Object.assign(words, { x: 0, z: 1, w: 1 });
        box(groundContacts.slateAbout.value, [".site-footer .site-footer__label"]);
      }
      subsystemRegistry.register({
        applyQuality() {
          // Every tier draws shadows.
          groundContacts.slateContactGain.value = 0.6;
        },
      });
      const groundTextures = createGroundTextures({
          THREE,
          qualityProfile: state.profile,
          chooseAnisotropy,
          invalidate() {
            invalidateContent();
          },
          onDetailStatus(status) {
            if (status.status === "ready") {
              qualityState.holdSampling();
              groundMapsReady = true;
              void drawingAhead.then(linkGroundAhead);
            }
            if (qualityDebug) qualityDebug.ground = status;
          },
          onDetailChange({
            colorMap,
            normalMap,
            normalScale,
            bumpMap,
            roughnessMap = null,
            detailMap = null,
            gritMap = null,
            reliefMap = null,
            filmTiled = false,
            plainMaps = null,
          }) {
            const material = groundSurface?.material;
            if (!material) return;
            // The slate tint and shading follow the film, not the published
            // maps, so the procedural loading and fallback surface is slate too.
            const surface = filmGroundSurface({
              film: filmActive,
              surface: GROUND_SURFACE_MATERIAL,
            });
            if (qualityDebug) qualityDebug.groundTreatment = filmActive ? "slate" : "baseline";
            // Phones and laptops (the balanced startup tier, the lean path's too) take the lite
            // ground: no close soil, the cheaper shadow filter and simpler water (mud-ground.js).
            configureGroundShading(material, filmActive, {
              detail: detailMap,
              grit: liteGround ? null : gritMap,
              relief: liteGround ? null : reliefMap,
              contacts: groundContacts,
              lite: liteGround,
              plain: plainGround,
            });
            setPlainMaps(plainGround, plainMaps);
            warmGround?.();
            plainMirror = plainMaps?.mirror ?? null;
            if (filmTree?.mirror) plainGround.plainMirror.value = filmTree.mirror;
            for (const texture of [colorMap, normalMap, roughnessMap, bumpMap].filter(Boolean)) {
              if (!groundRepeats.has(texture)) groundRepeats.set(texture, texture.repeat.clone());
              texture.repeat
                .copy(groundRepeats.get(texture))
                .multiplyScalar(filmActive && !filmTiled ? 384 / 176 : 1);
            }
            material.map = colorMap;
            material.roughnessMap = roughnessMap;
            material.roughness = surface.roughness;
            material.metalness = surface.metalness;
            material.color.setHex(surface.color);
            material.bumpMap = bumpMap;
            material.normalMap = normalMap;
            material.normalScale.set(normalScale, normalScale);
            material.needsUpdate = true;
            invalidateContent();
          },
        }),
        groundMesh = new Mesh(
          circleGeometry,
          new MeshStandardMaterial({
            color: GROUND_SURFACE_MATERIAL.color,
            map: groundTextures.colorMap,
            bumpMap: groundTextures.bumpMap,
            bumpScale: GROUND_SURFACE_MATERIAL.bumpScale,
            roughness: GROUND_SURFACE_MATERIAL.roughness,
            metalness: GROUND_SURFACE_MATERIAL.metalness,
          }),
        );
      groundMesh.rotation.x = -Math.PI / 2;
      groundMesh.receiveShadow = true;
      environmentRoot.add(groundMesh);
      groundSurface = groundMesh;
      subsystemRegistry.register(groundTextures);
      // The film's mountains: one picture strip for the startup tier, requested after the
      // reveal; it lands on a cut or fades in.
      const hillSilhouette = createHillSilhouette({
        groundHeight,
        skyRadius: WORLD.SKY_DOME_RADIUS,
        tier: assetTier,
        invalidate: invalidateContent,
        // Its program draws the plain's air from the film's first frame, so the strip that
        // arrives later needs no warm-up of its own.
        onStatus: (status) => {
          if (qualityDebug) qualityDebug.mountains = status;
        },
      });
      environmentRoot.add(hillSilhouette.mesh);
      subsystemRegistry.register(hillSilhouette);
      // The film's scattered rocks: loaded once the film is on and the tree has
      // settled (high and balanced only), seated on the film terrain's root
      // supports, committed on a tour cut below.
      const rockScatter = createRockScatter({
        parent: environmentRoot,
        groundHeight,
        terrain: () => filmScene.ready,
        tier: assetTier,
        anisotropy: chooseAnisotropy(6),
        // They stand on the ground, with its lights and beside its casters, which The watch hides.
        compile(objects) {
          const { visible } = environmentRoot;
          environmentRoot.visible = true;
          try {
            return rendering.compileShaders(2000, objects, objects, canvasShown);
          } finally {
            environmentRoot.visible = visible;
          }
        },
        ahead: async (meshes, valid) =>
          canvasShown &&
          filmScene?.drawAhead(meshes, {
            valid: () => valid() && !runtimeDisposed && webglContextAvailable,
          }),
        contacts: groundContacts.slateContacts.value,
        textGuard: groundContacts,
        onStatus: (status) => {
          if (qualityDebug) qualityDebug.rocks = status;
        },
      });
      subsystemRegistry.register(rockScatter);
      // The watch's marker: nothing is drawn on the terrace; The watch frames the outline
      // measured from the feet of the lookout's posts, which stood 0.22 into it.
      watchRoot = new Object3D();
      watchRoot.position.set(
        ESTATE.watch.x,
        groundHeight(ESTATE.watch.x, ESTATE.watch.z) - 0.22,
        ESTATE.watch.z,
      );
      environmentRoot.add(watchRoot);
      // Authored casters and the sun hold still within a shot, so the shadow map
      // redraws only on reported changes.
      rendering.setStaticShadows(true);
      let treeArchitecture = null;
      // The film's grounded lighting, on while the watch is committed.
      let groundedLighting = false;
      function setGroundedLighting(active) {
        if (groundedLighting === active) return;
        groundedLighting = active;
        rendering.setGroundedLighting(active);
      }
      subsystemRegistry.register({ dispose: () => setGroundedLighting(false) });
      const propScale = createPropScale({ groundRoot: environmentRoot, groundHeight });
      subsystemRegistry.register(propScale);
      // The film's distant firelights on the far plain (far-fires.js): out
      // behind the text and about the tree's silhouette.
      const farFires = createFarFires({
        parent: environmentRoot,
        camera,
        subjects: () => [treeArchitecture?.root],
        shot: shotOnScreen,
        textGuard: groundContacts,
        profile: state.profile,
      });
      subsystemRegistry.register(farFires);
      // The orbital sun stays in the directed scene: it is the one warm celestial
      // anchor in an otherwise cool night, and reads as distance rather than clutter.
      filmScene = createFilmScene({
        ground: groundSurface,
        groundHeight,
        rendering,
        atmosphere: atmosphereSystem,
        skyMaterial: skyShell.material,
        invalidate: invalidateContent,
        tour: liveView,
        groundDetail: () => environmentSystem.hurryFilmDetail(),
        onGroundChange(active) {
          environmentSystem.setFilmTreatment(active);
          hillSilhouette.setFilmTreatment(active);
          filmActive = active;
          groundTextures.setFilmActive(active);
          rockScatter.setFilmActive(active);
          farFires.setFilmActive(active);
          // Retain the film sampler; its shore gates walk entry until it lands.
          if (active)
            filmScene.ready?.then((height) => {
              walkGround = typeof height === "function" ? height : null;
            });
        },
      });
      subsystemRegistry.register(filmScene);
      // A failed scene cannot be revealed or retried. Leave the static title card
      // rather than a partial scene or a loop waiting on a status. A scene never
      // shown also hides its host, which retires the title card's loading line
      // (ui/scene-loader.js); a shown canvas fades out instead.
      function stopFailedScene(stage, error) {
        sceneFailed = true;
        container.classList?.remove("is-ready");
        if (!canvasShown) container.hidden = true;
        if (qualityDebug)
          qualityDebug.failure = { stage, message: String(error?.message || error) };
      }
      // A watch whose stage fails or a tree that cannot load shows the title card:
      // the scene stops at once and its runtime is disposed on a later tick,
      // outside the asset controller's callback.
      function failToTitle(stage, error) {
        if (sceneFailed) return;
        stopFailedScene(stage, error);
        stopOpeningPreparation();
        // Let the bounded in-flight warm-ups settle before runtime disposal.
        (function disposeWhenIdle() {
          if (shaderWarmup.pending) window.setTimeout(disposeWhenIdle, 50);
          else scene.disposeHomeSceneRuntime?.();
        })();
      }
      // Shader warm-up links new programs through bounded parallel polling instead of a
      // blocking first draw. Until the canvas is first shown nothing draws while
      // one is pending; afterwards a committed model that replaces nothing
      // visible stays hidden until its programs are ready.
      let openingFlame = null;
      let canvasShown = false;
      let openingPrepared = false,
        openingPresentation = null,
        openingFit = null,
        openingGeneration = 0,
        openingShaderStarted = false,
        openingTimer = null,
        lanternDeadline = null,
        revealTime = 0;
      const architectureStatus = {};
      const openingGate = createOpeningPreparation({
        totalMs: scene.takeOpeningBudget?.() ?? 30000,
        stages:
          opening.view === "tree"
            ? [
                "subjects",
                "lantern",
                "terrain",
                "materials",
                "details",
                "foreground",
                "rocks",
                "sky",
                "shaders",
                "presentation",
              ]
            : ["subjects", "sky", "shaders", "presentation"],
        report(snapshot) {
          site.sceneLoader?.preparation?.(snapshot);
          if (qualityDebug) qualityDebug.opening = snapshot;
        },
        fail(reason) {
          failToTitle("opening", reason);
        },
      });
      void loadPreparationTasks()
        .then(({ createOpeningPresentation, createOpeningFlame, retireShaderMaterial }) => {
          if (runtimeDisposed || sceneFailed) return;
          if (retireShaderMaterial)
            rendering.retireMaterial = (material) => retireShaderMaterial(renderer, material);
          openingPresentation = createOpeningPresentation(renderer.getContext?.());
          openingFlame = createOpeningFlame({
            BufferAttribute,
            BufferGeometry,
            Mesh,
            Object3D,
            PerspectiveCamera,
            Vector3,
            createCinematicCamera,
            DIRECTED_SHOTS,
            resolveDirectedShot,
            lensSource,
            LANTERN_SCALE,
          });
          predictLoaderStar();
          invalidateContent();
        })
        .catch((error) => {
          if (!runtimeDisposed && !sceneFailed) failToTitle("opening", error);
        });
      const openingProgress = () =>
        (site.sceneLoader?.state?.progress ?? 0) + (rendering.openingProgress ?? 0);
      const openingStart = [sceneNow(), !document.hidden && sceneVisible, openingProgress()];
      retireOpening = () => {
        if (canvasShown) return;
        ++openingGeneration;
        openingFit = null;
        openingPrepared = openingShaderStarted = false;
        openingPresentation?.reset();
        openingGate.reopen("foreground", "shaders", "presentation");
      };
      function stopOpeningPreparation() {
        clearTimeout(openingTimer);
        clearTimeout(lanternDeadline);
        openingTimer = lanternDeadline = null;
        openingGate.dispose();
        openingPresentation?.dispose();
        rendering.openingPreparing = false;
      }
      let openingStarted = false;
      function tickOpening() {
        if (!openingStarted) {
          openingStarted = true;
          openingGate.tick(...openingStart);
        }
        openingGate.tick(sceneNow(), !document.hidden && sceneVisible, openingProgress());
      }
      function settleOpening(stage) {
        tickOpening();
        openingGate.settle(stage);
      }
      function observeOpening() {
        if (runtimeDisposed || sceneFailed || canvasShown) return;
        tickOpening();
        const prepared = filmScene.openingState;
        for (const stage of ["terrain", "details", "foreground"])
          if (prepared?.[stage]) settleOpening(stage);
        if (prepared?.failed) failToTitle("terrain", "unavailable");
        openingTimer = window.setTimeout(observeOpening, 200);
      }
      let openingBackgroundStarted = false;
      const deferredWarmups = new Map();
      const shaderWarmup = createShaderWarmup({
        compile() {
          if (
            !canvasShown &&
            !openingBackgroundStarted &&
            (!openingPrepared || opening.view === "watch")
          )
            return rendering.compileShaders(2000, atmosphereSystem.root);
          // The opening's own warm-up covers all it draws. Once the scene shows, only what
          // stands on the ground is new: the sky and the star keep the programs they draw
          // with, which another set of lights would replace mid-shot. The lightning's bolt
          // hangs with them, so until it has struck it links here on its own, for the
          // lights of a sky shot and of a ground shot.
          const revealed = canvasShown || openingBackgroundStarted;
          const bolt = revealed ? (storm?.unstruck ?? null) : null;
          const visible = environmentRoot.visible;
          // The shadows' programs also for what still waits unseen for its cut (the rocks, whose
          // own link a lost context may have taken).
          const casters = { traverseVisible: (visit) => environmentRoot.traverse(visit) };
          const links = [];
          try {
            environmentRoot.visible = false;
            if (bolt) links.push(rendering.compileShaders(2000, bolt, null, canvasShown));
            environmentRoot.visible = true;
            if (bolt) links.push(rendering.compileShaders(2000, bolt, null, canvasShown));
            links.push(
              revealed
                ? rendering.compileShaders(2000, environmentRoot, casters, canvasShown)
                : rendering.compileShaders(),
            );
          } finally {
            environmentRoot.visible = visible;
          }
          return links.length > 1
            ? Promise.all(links).then((ready) => ready.every((linked) => linked === true))
            : links[0];
        },
      });
      // A detail change before the reveal links the ground's new program.
      warmGround = () => canvasShown || warmShaders("ground");
      function warmShaders(label, subject = null) {
        if (runtimeDisposed) return Promise.resolve(false);
        if (!canvasShown && !openingBackgroundStarted && !["scene", "opening"].includes(label)) {
          deferredWarmups.set(label, subject);
          return Promise.resolve(false);
        }
        const start = sceneNow();
        return new Promise((resolve) =>
          shaderWarmup.warm(subject, (ready) => {
            measureScene(`shaders:${label}`, start);
            if (qualityDebug) (qualityDebug.shaders ||= {})[label] = ready ? "ready" : "unwarmed";
            if (ready) drawGroundAhead(sceneNow() - start);
            rendering.invalidateShadows();
            invalidateContent();
            resolve(ready);
          }),
        );
      }
      // The watch hides all that stands on the ground, and its cut shows it: each mesh is drawn
      // once out of sight before then, as soon as its programs have linked.
      let drawnAhead = new WeakSet();
      function drawGroundAhead(linkMs) {
        const hidden = () =>
          canvasShown && !environmentRoot.visible && !runtimeDisposed && webglContextAvailable;
        drawingAhead = drawingAhead
          .then(() => {
            const meshes = [];
            if (!hidden()) return;
            for (const child of environmentRoot.children)
              child.traverseVisible((object) => {
                // On no layer at all it is never drawn (the page's tree under the film's).
                if (!object.material || object.layers.mask === 0 || drawnAhead.has(object)) return;
                drawnAhead.add(object);
                meshes.push(object);
              });
            return meshes.length && filmScene.drawAhead(meshes, { linkMs, valid: hidden });
          })
          .catch(() => {})
          .then(() => {
            // The lamp's light is part of the stones' program (rock-build.js).
            if (canvasShown && lanternMount.committed) rockScatter.warm();
            linkGroundAhead();
          });
      }
      // A lost context took every program and every first draw with it. The shot on screen gets its
      // own back as it draws; the later shots' link here, not in the cuts that show them: the
      // sky's under the lights it is drawn with now, then what stands on the ground.
      linkAgain = () => {
        drawnAhead = new WeakSet();
        if (!canvasShown) return;
        void rendering.compileShaders(2000, atmosphereSystem.root, null, true);
        warmShaders("restored");
      };
      // Then the ground's own shaded program, the longest link, starts beside its terrain's build,
      // once its maps are final. (An opening on the tree links it itself, opening-presentation.js.)
      function linkGroundAhead() {
        if (groundMapsReady && canvasShown && !environmentRoot.visible && !runtimeDisposed)
          filmScene.prelinkGround();
      }
      // Grass that joins after The watch's opening links before the cut that shows it.
      if (opening.view !== "tree")
        void filmDetailReady.then((detail) => detail && warmShaders("grass"));
      const lanternMount = createLanternMount({
        anisotropy: chooseAnisotropy(6),
        camera,
        onPrepared: invalidateContent,
        onChange({ committed, tree }) {
          if (runtimeDisposed) return;
          // Re-measure both lantern shots from the replacement, even though the
          // tree root's matrix is unchanged. Its normalized foot stays on the
          // existing grounded tree-lantern transform.
          cinematic.setSubject("tree", tree?.root ?? null);
          cameraTour?.prepareNext();
          rendering.invalidateShadows();
          qualityState.holdSampling();
          invalidateContent();
          if (committed) warmShaders("lantern");
          if (qualityDebug) qualityDebug.lanternCommitted = committed;
        },
      });
      subsystemRegistry.register(lanternMount);
      // The film level's tree (film-tree.js), by the rule of every film part (film-switch.js): on
      // strong computers alone, unless the address leaves it out, once the opening is over. Then the
      // shot on screen and the next one say which of its pieces to fetch, and it changes over on a cut.
      // A phone held upright has a set of its own, for two of the shots (phoneFits()).
      let filmTree = null,
        filmTreeDue = false,
        filmTreeShot = null,
        plainMirror = null;
      const phoneTree = !filmFits(rendering),
        filmTreeShots = phoneTree ? FILM_TREE_PHONE_SHOTS : FILM_TREE_SHOTS,
        filmTreeStands = () => !phoneTree || uprightPhone();
      // A phone's card that gave up is not asked for its detail again: the page's own tree, and the
      // water at the phone's size, come back.
      if (phoneTree) {
        const canvas = renderer.domElement,
          giveUp = () => {
            phoneTrial.fail();
            filmTreeDue = false;
          };
        canvas.addEventListener("webglcontextlost", giveUp);
        subsystemRegistry.register({
          dispose: () => canvas.removeEventListener("webglcontextlost", giveUp),
        });
      }
      const filmTreeFits = () =>
          filmPart("tree") && (phoneTree ? phoneFits(rendering) : filmFits(rendering)),
        reportFilmTree = (state) => qualityDebug && (qualityDebug.filmTree = state);
      if (filmTreeFits()) {
        reportFilmTree("waiting");
        const callOff = afterOpening(
          // Data saver may have come on, or the line proved slow, while the opening ran.
          () => (filmTreeDue = filmTreeFits()),
          () => openingOver(renderer.domElement.parentNode),
        );
        subsystemRegistry.register({ dispose: callOff });
      }
      function startFilmTree() {
        filmTreeDue = false;
        reportFilmTree("loading");
        import("./film-tree.js")
          .then(({ createFilmTree, FILM_TREE_SETS }) => {
            if (runtimeDisposed) return;
            filmTree = createFilmTree({
              renderer,
              anisotropy: chooseAnisotropy(8),
              turn: filmTurn,
              link: linkFilmTree,
              set: FILM_TREE_SETS[phoneTree ? "phone" : "film"],
              onCard: () => phoneTree && phoneTrial.watch(),
              onLost() {
                reportFilmTree("loading");
                showFilmTree(null);
                if (!phoneTree) return;
                reportFilmTree("failed");
                filmTree.dispose();
                filmTree = null;
                if (qualityDebug) qualityDebug.filmTreeShown = null;
              },
              onError: () => reportFilmTree("failed"),
              lib: {
                breeze: TREE_BREEZE,
                exposure: filmExposure(),
                shots: filmTreeShots,
                sway: SWAY_VERTEX,
                tone: FILM_TONE,
                toneUniform: FILM_TONE_UNIFORM,
                treeHeight: ARCHITECTURE.treeHeight,
              },
            });
            subsystemRegistry.register(filmTree);
          })
          .catch(() => reportFilmTree("failed"));
      }
      // Linked with the lights of the shots that show it: over The watch the tree's are off. Its
      // shadow's program with it: no other caster has needed that one yet when it lands.
      function linkFilmTree(mesh) {
        const visible = environmentRoot.visible;
        environmentRoot.visible = true;
        try {
          return rendering.compileShaders(60000, mesh, mesh);
        } finally {
          environmentRoot.visible = visible;
        }
      }
      // Asks for the pieces the tour comes to, each frame.
      function followFilmTree() {
        const next = [cinematic.shot?.name, cameraTour?.nextShot?.name].filter(
          (name) => filmTreeShots.includes(name) && filmTreeStands(),
        );
        if (filmTreeDue && next.length) startFilmTree();
        if (!filmTree) return;
        filmTree.near(next);
        if (qualityDebug) {
          qualityDebug.filmTreeShots = filmTree.shots;
          qualityDebug.filmTreeShown = filmTree.shown;
          if (filmTree.shots.length === filmTreeShots.length) reportFilmTree("ready");
        }
      }
      // The film's tree stands in its own shots alone, and the plain mirrors the tree that stands.
      // In the walk no lens is a shot's, so the page's own tree does.
      function showFilmTree(shot) {
        filmTreeShot = shot;
        if (filmTree?.show(shot, treeArchitecture, cinematic.shot?.fill, cinematic.shot?.azimuth))
          rendering.invalidateShadows();
        plainGround.plainMirror.value = filmTree?.mirror ?? plainMirror;
      }
      const architectureAssets = createArchitectureAssetController({
        async loadAsset(url, options) {
          const asset = await loadArchitectureAsset(url, options);
          if (options.role === "tree") await prepareArchitecture(asset, options);
          // Finish preparation in its own task before the atomic model commit.
          await new Promise((resolve) => window.setTimeout(resolve, 0));
          return asset;
        },
        onLanternReady: (asset) => lanternMount.stage(asset),
        // The watch waits on the sky's own programs and capture (they link while the tree
        // downloads), so its synchronous commit borrows a finished capture rather than
        // blocking to introspect shaders in fromScene(). Its commit switches the film on and
        // gives the camera the watch. A tree opening shows the ground, so it waits on the
        // grass too; The watch shows none, and the first shot that does has it (below).
        stage: () =>
          Promise.all([rendering.environment.ready, opening.view === "tree" && filmDetailReady]),
        onWatchReady() {
          const assemblyStart = sceneNow();
          setGroundedLighting(true);
          propScale.setActive(true);
          filmScene.setActive(true);
          treeArchitecture?.setFilmTreatment(filmActive);
          cinematic.setSubject("watch", watchRoot);
          rendering.invalidateShadows();
          invalidateContent();
          measureScene("assembly:watch", assemblyStart);
          warmShaders("watch");
        },
        onRestoreWatch() {
          cinematic.setSubject("watch", null);
          filmScene.setActive(false);
          treeArchitecture?.setFilmTreatment(false);
          propScale.setActive(false);
          setGroundedLighting(false);
          rendering.invalidateShadows();
          invalidateContent();
        },
        onTreeReady(asset) {
          const assemblyStart = sceneNow();
          const replacement = createTreeArchitecture({
            asset,
            groundHeight,
            anisotropy: chooseAnisotropy(6),
            anchor: [ESTATE.tree.x, ESTATE.tree.z],
            textGuard: groundContacts,
          });
          replacement.applyQuality(state.profile);
          environmentRoot.add(replacement.root);
          treeArchitecture = replacement;
          lanternMount.setTree(replacement);
          propScale.setTree(replacement);
          replacement.setFilmTreatment(filmActive);
          cinematic.setSubject("tree", replacement.root);
          rendering.invalidateShadows();
          invalidateContent();
          measureScene("assembly:tree", assemblyStart);
          warmShaders("tree", replacement.root);
          return () => {
            replacement.dispose();
            treeArchitecture = null;
          };
        },
        onRestoreTree() {
          lanternMount.setTree(null);
          cinematic.setSubject("tree", null);
          treeArchitecture?.setFilmTreatment(false);
          propScale.setTree(null);
          rendering.invalidateShadows();
          invalidateContent();
        },
        onStatus(status) {
          if (status.status === "ready") qualityState.holdSampling();
          architectureStatus[status.kind] = status.status;
          // Only a tree opening waits on the lantern. A downloaded lantern commits on the
          // next drawn frame, which a hidden tab postpones, so the deadline leaves it be.
          if (
            !canvasShown &&
            opening.view === "tree" &&
            status.kind === "lantern" &&
            status.status === "loading" &&
            !lanternDeadline
          )
            lanternDeadline = window.setTimeout(() => {
              if (
                !canvasShown &&
                !lanternMount.committed &&
                architectureStatus.lantern === "loading"
              )
                architectureAssets.cancelOptional("lantern");
              invalidateContent();
            }, 8000);
          // Record the status first: the camera must not wait on a load that
          // has already ended.
          cinematic.setStatus(status);
          // A model's arrival or loss clears the camera's fits and can change
          // the tour's next shot.
          cameraTour?.prepareNext();
          // The rocks wait for the tree channel to settle either way.
          if (status.kind === "tree") rockScatter.setTreeStatus(status.status);
          if (qualityDebug) {
            qualityDebug.architecture ||= {};
            qualityDebug.architecture[status.kind] = status;
          }
          // Without the watch or its authored tree the scene has nothing to show:
          // the static title card stays. A missing lantern keeps the scene.
          if (
            !runtimeDisposed &&
            status.kind !== "lantern" &&
            (status.status === "fallback" || (status.status === "procedural" && sceneReadyMarked))
          ) {
            failToTitle(`architecture:${status.kind}`, status.reason || status.status);
          }
          invalidateContent();
        },
      });
      subsystemRegistry.register(architectureAssets);
      subsystemRegistry.register({
        applyQuality(profile) {
          treeArchitecture?.applyQuality(profile);
        },
      });
      const viewport = {
          scrollTarget: 0,
          scroll: 0,
          width: window.innerWidth,
          height: window.innerHeight,
        },
        compositionState = {
          profile: scene.getSceneCompositionProfile({
            width: window.innerWidth,
            height: window.innerHeight,
          }),
        },
        visibilityScale = 1.15,
        lookTarget = new Vector3();
      function applySceneComposition(reason = "runtime") {
        compositionState.profile = scene.getSceneCompositionProfile({
          width: viewport.width,
          height: viewport.height,
        });
        updateSceneDebug({
          composition: compositionState.profile.name,
          compositionReason: reason,
        });
      }
      // The loading line's star (ui/scene-loader.js) waits where the opening shot will show
      // this one, in CSS px from the canvas's top-left: first where the opening fit to the
      // watch's stored outline puts it (opening-star.js), from the scene's start and again on
      // a resize or once the fonts load; then, once the scene's camera has fitted that shot
      // itself, where it does.
      // A shot that looks at the lantern gives the line the lantern's flame instead (`kind`
      // "lantern"), its light LANTERN_GLOW world units about the flame: Lantern study, when an
      // address or a script opens the film there, first where the opening fit to the supplied
      // lantern's stored outline puts it (opening-flame.js createOpeningFlame(), once the lazy
      // preparation chunk lands), then the camera's.
      let openingCameraStar = false;
      const openingSun = new Vector3(),
        openingWatch = new Vector3(),
        openingFoot = new Vector3(),
        openingSource = [0, 0, 0, 0],
        openingFlameSource = [0, 0, 0, 0];
      function reportLoaderStar(star, kind) {
        const rect = renderer.domElement?.getBoundingClientRect?.();
        site.sceneLoader?.star?.(
          star && rect?.width && rect.height
            ? {
                x: star[0] * rect.width,
                y: (1 - star[1]) * rect.height,
                radius: star[2] * rect.height,
                width: rect.width,
                height: rect.height,
                ...(kind ? { kind } : {}),
              }
            : null,
        );
      }
      function predictLoaderStar() {
        if (openingCameraStar || canvasShown || !site.sceneLoader?.star) return;
        // A tree opening: the lantern on the ground at its place on the estate, under the
        // composition's height, as prop-scale.js seats it.
        if (scene.cinematicSelection === "tree") {
          if (!openingFlame) return;
          const { x, z } = estateLantern();
          environmentRoot.updateWorldMatrix(true, false);
          reportLoaderStar(
            openingFlame({
              width: viewport.width,
              height: viewport.height,
              getSafeArea: (width, height) => cinematicArea || measureCinematicArea(width, height),
              getGroundY: cinematicGroundY,
              foot: environmentRoot.localToWorld(openingFoot.set(x, groundHeight(x, z), z)),
              glow: LANTERN_GLOW,
              tourPhase: cameraTour ? 0 : null,
              selected: scene.cinematicSelection,
              angle: scene.cinematicAngle,
              out: openingFlameSource,
            }),
            "lantern",
          );
          return;
        }
        // The watch's marker under the scene's composition height (environmentRoot),
        // which only lifts or lowers it.
        watchRoot.getWorldPosition(openingWatch);
        reportLoaderStar(
          openingStar({
            width: viewport.width,
            height: viewport.height,
            getSafeArea: (width, height) => cinematicArea || measureCinematicArea(width, height),
            getGroundY: cinematicGroundY,
            sun: solarBody.root.getWorldPosition(openingSun),
            watchY: openingWatch.y,
            tier: assetTier,
            tourPhase: cameraTour ? 0 : null,
            selected: scene.cinematicSelection,
            angle: scene.cinematicAngle,
            out: openingSource,
          }),
          "moon",
        );
      }
      function applySceneSize({ width, height }) {
        qualityState.holdSampling();
        sharpness.hold();
        cinematicArea = measureCinematicArea(width, height);
        measureGroundText();
        viewport.width = width;
        viewport.height = height;
        applySceneComposition("resize");
        applyActiveQualityProfile(state.profile, "resize");
        subsystemRegistry.resize({
          cameraFov: compositionState.profile.camera.fov,
          composition: compositionState.profile,
          height,
          width,
        });
        // After the composition has set the scene's height.
        predictLoaderStar();
        // Resizing clears the canvas; draw one frame behind a visitor pause.
        visitorHold?.redraw();
        frameScheduler?.invalidate();
        cameraTour?.prepareNext();
      }
      // The scene fills its fixed, full-bleed container. On iPhone Safari that
      // box can outgrow innerHeight (collapsing or translucent toolbars,
      // standalone mode), so the drawing buffer follows the container's own
      // size, and a ResizeObserver catches changes that fire no window resize.
      const resizeController = createSceneResizeController({
        onResize: applySceneSize,
        readSize() {
          const rect = container?.getBoundingClientRect?.();
          const measured = rect && rect.width > 0 && rect.height > 0;
          return {
            height: measured ? Math.round(rect.height) : window.innerHeight,
            pixelRatio: window.devicePixelRatio || 1,
            width: measured ? Math.round(rect.width) : window.innerWidth,
          };
        },
      });
      const containerResizeObserver =
        typeof ResizeObserver === "function" && container
          ? new ResizeObserver(() => resizeController.resize())
          : null;
      containerResizeObserver?.observe(container);
      // Moving the window to a display of another scale changes the pixel
      // ratio alone, which fires neither of those.
      const pixelRatioWatcher = createPixelRatioWatcher({
        onChange: () => resizeController.resize(),
      });
      // viewport.height is refreshed inside applySceneSize (the resize handler)
      // on every resize, so reading it inside the scroll handler avoids a
      // layout-flushing window.innerHeight access per scroll event.
      const onWindowResize = () => resizeController.resize();
      const onFontsLoaded = () => {
        cinematicArea = measureCinematicArea(viewport.width, viewport.height);
        cameraTour?.prepareNext();
        measureGroundText();
        invalidateContent();
        predictLoaderStar();
      };
      document.fonts?.addEventListener?.("loadingdone", onFontsLoaded);
      const onWindowScroll = () => {
        viewport.scrollTarget = Math.min(window.scrollY / (1.8 * viewport.height), 1.25);
        // The hero scrolls over the fixed canvas: the next frame re-measures
        // the ground's text guard (measuring here would flush layout per event).
        groundTextStale = true;
        frameScheduler?.invalidate();
      };
      window.addEventListener("resize", onWindowResize);
      window.addEventListener("scroll", onWindowScroll, { passive: true });
      resizeController.update({ force: true });
      let shownShot = null;
      let debugRenderFrameCount = 0,
        groundTextFrames = 0,
        groundTextStale = false;
      // Contact shows and hides its links (ui/contact.js): the next frame
      // guards them as it does the label.
      const footerLinksObserver =
        typeof ResizeObserver === "function"
          ? new ResizeObserver(() => {
              groundTextStale = true;
              frameScheduler?.invalidate();
            })
          : null;
      for (const links of document.querySelectorAll(".site-footer__links"))
        footerLinksObserver?.observe(links);
      let debugRenderWindowStart = null;
      let firstFrameDrawn = false;
      // The shot whose level the governor holds (shot-levels.js).
      let enteredShot = null;
      // Governor steps apply on a tour cut. Every step keeps the shadows and the fill
      // light, so none changes a program key and none links ahead.
      const adaptiveSteps = createDeferredQualityStep();
      // The lens's sources on screen (postprocess.js lensSource()) and its kept rect
      // (lensKeepRect()), reused each frame.
      const lensPoint = new Vector3(),
        lensStar = [0, 0, 0, 0],
        lensFlame = [0, 0, 0, 0],
        lensKeep = [0, 0, 0, 0];
      function updateSceneFrame({
        deltaSeconds,
        elapsedSeconds: elapsedTime,
        sampleDeltaSeconds,
        timestamp,
      }) {
        const frameStart = firstFrameDrawn ? 0 : sceneNow(),
          frameBegan = performance.now();
        statsReadout?.frame(canvasShown);
        sendPlates(elapsedTime);
        // Resize observers update the viewport between frames, never during one.
        const { width, height } = viewport;
        if (++groundTextFrames % 30 === 1 || groundTextStale) {
          groundTextStale = false;
          measureGroundText();
        }
        // Samples are rAF intervals, not render cost; take them only while the
        // revealed scene animates continuously, outside a post-event hold, and
        // not while a step waits for its cut.
        const revealed = canvasShown && cinematic.ready;
        const nowMs = 1000 * elapsedTime;
        const heldLevel = qualityState.governor.getLevel(),
          worked = workWatch.frame();
        const sampledProfile =
          revealed && !reducedMotion && !shaderWarmup.pending && !adaptiveSteps.pending
            ? qualityState.sampleRevealed?.({
                frameMs: 1000 * sampleDeltaSeconds,
                nowMs,
                timestamp,
                profile: state.profile,
                worked,
              })
            : null;
        // A phone drawn above its tier's ratio gives that up first (phone-sharpness.js).
        const softer = () => {
          ratioDue = dueRatio();
          qualityState.governor.setLevel(heldLevel, nowMs);
          qualityState.holdSampling();
        };
        if (sampledProfile) statsReadout?.note("frames over 20 ms on average");
        if (sampledProfile && sharpness.drop()) softer();
        else if (sampledProfile) adaptiveSteps.queue(sampledProfile, nowMs);
        // The shot's own visit: whether it kept up (shot-levels.js).
        if (revealed && !reducedMotion && !shaderWarmup.pending) {
          shotLevels.sample(1000 * sampleDeltaSeconds, worked);
          if (sharpness.frame(1000 * sampleDeltaSeconds, worked)) {
            statsReadout?.note("a run of long frames, sharper no more");
            softer();
          }
        }
        // The walk holds the tour: its shot and hold stay put. A cut to a tree shot waits for
        // the film's own ground (GROUND_WAIT_S).
        const groundPending =
          filmActive &&
          filmScene?.active === true &&
          !filmScene.landed &&
          !filmScene.failed &&
          cameraTour?.nextShot?.subject === "tree";
        const tourPhase =
          cameraTour?.update({
            elapsedSeconds: elapsedTime,
            ready: canvasShown && !site.sceneDoors?.closed,
            reducedMotion,
            held: walk?.holdsTour === true,
            cutReady: !groundPending || cameraTour.waited >= GROUND_WAIT_S,
          }) ?? null;
        const tourTransition = cameraTour?.transition ?? TOUR_IDLE;
        const transition = walk ? walk.step(elapsedTime, tourTransition) : tourTransition;
        const walking = walk?.drives === true;
        // Seconds until the tour's next capture, for the lightning (cutFade).
        tourCutIn =
          cameraTour?.running && tourPhase !== null
            ? Math.max(0, (1 - tourPhase) * cameraTour.state.dwell)
            : Infinity;
        // Each step changes the tier or, below balanced, only the pixel ratio. A
        // shown tour, even paused, or walk takes it on a cut, where the crossfade's
        // kept frame hides its one-off work; without either (tour=0) it lands at once.
        const queuedProfile = adaptiveSteps.take({
          cut: transition.cut,
          running:
            canvasShown && !site.sceneDoors?.closed && (cameraTour !== null || liveView.running),
          nowMs,
        });
        // Each shot keeps its own level (shot-levels.js): at a cut the incoming shot
        // takes its own, and a step queued on the outgoing shot stays that shot's, for its
        // next visit. The shot on screen at the reveal is the first entered.
        const shotKey = `${cinematic.current}:${cinematic.angle}`;
        let shotProfile = null;
        if (canvasShown && shotKey !== enteredShot && (transition.cut || enteredShot === null)) {
          enteredShot = shotKey;
          shotProfile = shotLevels.enter(shotKey, {
            nowMs,
            profile: state.profile,
            room: sharpness.room(),
          });
        }
        const adaptiveProfile = shotProfile ?? queuedProfile;
        if (transition.cut && canvasShown) {
          toursCuts++;
          programsWait = () => shaderWarmup.pending;
          workWatch.fresh();
          sharpness.cut(qualityState.resolveDprCap(adaptiveProfile ?? state.profile), shotKey);
          if (!queuedProfile) statsReadout?.note("this view's own");
        }
        if (adaptiveProfile) applyActiveQualityProfile(adaptiveProfile, "adaptive", transition.cut);
        else if (transition.cut && dueRatio() !== renderer.getPixelRatio()) {
          // As above: the cut keeps the canvas's size, and the frame after it takes the new one.
          ratioDue = dueRatio();
        } else if (ratioDue) {
          subsystemRegistry.setPixelRatio(ratioDue);
          updateSceneDebug({ pixelRatio: ratioDue });
          ratioDue = 0;
        }
        // The lantern hangs on a cut, or while the watch hides everything that stands on the
        // ground: its programs then link, and the next shot fits it, well before that shot's
        // cut, which would otherwise do both on its own frame.
        lanternMount.take({
          revealed: canvasShown,
          running: liveView.running,
          cut: transition.cut || !environmentRoot.visible,
        });
        if (filmTree || filmTreeDue) followFilmTree();
        // The rocks appear on a cut too, with their ground contacts.
        if (rockScatter.take({ cut: transition.cut, running: liveView.running, nowMs })) {
          groundContacts.slateRockContact.value = 1;
          rendering.invalidateShadows();
          qualityState.holdSampling();
          invalidateContent();
        }
        // The capture, cut and first dissolve frames carry one-off work, not load.
        // A frame samples the interval before it, so this frame's sample (above)
        // predates the capture; the next three cover capture, cut and dissolve, with the
        // canvas's new size (applyActiveQualityProfile()).
        if (transition.capture) qualityState.skipSamples?.(3);
        rendering.postprocessPipeline.setTransition?.(transition);
        const cameraProfile = compositionState.profile.camera;
        viewport.scroll = reducedMotion
          ? viewport.scrollTarget
          : viewport.scroll + 0.025 * (viewport.scrollTarget - viewport.scroll);
        // Until a subject is ready the hidden canvas keeps the orbit camera,
        // which the directed shot replaces before the reveal.
        const orbitTravel = elapsedTime * (0.95 * ORBIT_SPEED),
          orbitWobble = 0.09 * Math.sin(3 * orbitTravel) + 0.05 * Math.sin(2 * orbitTravel),
          orbitAngle = ORBIT_START_ANGLE + orbitTravel - orbitWobble,
          scrolledOrbitBase =
            cameraProfile.orbitBase - cameraProfile.orbitScrollDelta * viewport.scroll,
          orbitHeight =
            cameraProfile.heightBase +
            cameraProfile.heightScrollDelta * viewport.scroll +
            0.45 * Math.sin(0.28 * elapsedTime) +
            0.6 * Math.sin(0.13 * elapsedTime),
          lookAtHeight =
            cameraProfile.lookAtBase + cameraProfile.lookAtScrollDelta * viewport.scroll,
          orbitDistance = cameraProfile.orbitScale * (scrolledOrbitBase - cameraProfile.orbitTrim);
        // The walk drives the camera from its cut in to its cut back; the shot's
        // lens, bars, light mood, mist and ground calm then rest at no shot's.
        const cinematicApplied =
          !walking &&
          cinematic.apply({
            width,
            height,
            elapsedSeconds:
              canvasShown && !site.sceneDoors?.closed ? Math.max(0, elapsedTime - revealTime) : 0,
            reducedMotion,
            tourPhase: canvasShown ? tourPhase : 0,
            fallbackFov: cameraProfile.fov,
            prepare:
              !canvasShown &&
              (() => {
                retireOpening();
                invalidateContent();
              }),
          });
        // The film's clearer air over the shot's fitted fog (cinematic.js SHOT_AIR); apply()
        // fits the fog afresh on every frame it applies.
        if (cinematicApplied && filmActive && homeScene.fog) {
          homeScene.fog.near *= SHOT_AIR[0];
          homeScene.fog.far *= SHOT_AIR[1];
        }
        if (walking) walk.update(deltaSeconds, width, height);
        else if (!cinematicApplied) {
          camera.position.set(
            Math.cos(orbitAngle) * orbitDistance,
            orbitHeight,
            Math.sin(orbitAngle) * orbitDistance,
          );
          camera.lookAt(0, lookAtHeight, 0);
        }
        if (cinematicApplied) lookTarget.copy(cinematic.target);
        else if (walking) lookTarget.copy(walk.focus);
        else lookTarget.set(0, lookAtHeight, 0);
        // The watch looks wholly into the sky on every layout. Its physical
        // set returns on the incoming cut (or when entering the walk).
        const showEnvironment = walking || !filmActive || cinematic.current !== "watch";
        if (environmentRoot.visible !== showEnvironment) {
          environmentRoot.visible = showEnvironment;
          rendering.invalidateShadows();
        }
        // The shot on screen's own sun (directed-shots.js `sun`), or the moon: changed only
        // here, where it cannot show (hidden preparation and cuts), by commitShotSky().
        const shotSun = cinematicApplied ? (cinematic.shot?.sun ?? null) : null,
          look = shotLook(filmActive && cinematicApplied ? cinematic.shot : null, height > width);
        if (!canvasShown)
          commitShotSky(
            shotSun,
            letterboxShare(width, height),
            look,
            cinematicApplied ? cinematic.shot?.name : null,
          );
        if (cinematicApplied && cinematic.shot !== shownShot) {
          commitShotSky(
            shotSun,
            letterboxShare(width, height),
            look,
            cinematicApplied ? cinematic.shot?.name : null,
          );
          // Every shot but The watch shows the ground: its grass is whole by now, since the
          // film's ground lands on it, unless this cut stopped waiting for that ground
          // (GROUND_WAIT_S) or a script stepped here.
          if (cinematic.current !== "watch") environmentSystem.finishFilmDetail();
          // A moon's picture that failed at the opening is asked for once more.
          if (shownShot) void solarBody.prepareMoon();
          // The plain's grass stands only in a shot that asks for it (directed-shots.js
          // `growth`: Lantern study), as in the owner's Artistic set (2026-10-27).
          growthRoot ??= homeScene.getObjectByName("estate-ground-growth") ?? null;
          const growthShown = !filmActive || Boolean(cinematic.shot?.growth);
          if (growthRoot) growthRoot.visible = growthShown;
          GROWTH_SHOT.value = growthShown ? 1 : 0;
          shownShot = cinematic.shot;
        }
        if (filmTree) {
          const shot =
            filmActive && cinematicApplied && filmTreeStands()
              ? (cinematic.shot?.name ?? null)
              : null;
          if (shot !== filmTreeShot) showFilmTree(shot);
          if (walk?.active) filmTree.giveBack();
        }
        // The shot's light mood.
        {
          const mood = shotLight(filmActive && cinematicApplied ? cinematic.shot : null);
          rendering.setShotLight?.(mood, look);
          rendering.setShotFill?.(
            filmActive && cinematicApplied ? (cinematic.shot?.fill ?? null) : null,
          );
          // Off a cut (the walk, the film turned off) the tone may change here instead.
          if (applyShotTone(look)) {
            if (canvasShown) rendering.refreshEnvironment();
            else environmentDirty = true;
          }
          if (LANTERN_MOOD.value !== mood.lantern) {
            LANTERN_MOOD.value = mood.lantern;
            treeArchitecture?.refreshLantern?.();
          }
          COAST_MOOD.value = filmActive ? mood.coastStudy : 0;
          BARK_MOOD.value = mood.bark;
          GLINT_MOOD.value = filmActive ? mood.glintText : 0;
          GRASS_MOOD.value = filmActive ? mood.grassInside : 0;
          STONE_MOOD.value = filmActive ? mood.stoneText : 0;
          groundContacts.slatePoolAbout.value = filmActive ? mood.poolAbout : 0;
        }
        // The lens below reads this frame's camera.
        camera.updateMatrixWorld();
        // The shot's lens and the film's bars and grain follow the shot on screen;
        // the bars ease out under the dissolve into the walk and back in after it.
        const post = rendering.postprocessPipeline;
        // Phones and laptops keep every shot sharp: no lens blur (the owner's pick of 2026-10-28,
        // "Grain only"; the lean path's since 2026-10-27).
        post.setTextShade?.(filmActive && cinematicApplied ? cinematic.shot?.shade : null);
        post.setLens?.(
          cinematicApplied && !liteGround ? cinematic.shot?.lens : null,
          camera,
          lookTarget,
          cinematicGroundY(lookTarget.x, lookTarget.z),
        );
        post.setBars?.(
          filmActive && (cinematicApplied || walking)
            ? letterboxShare(width, height) * (walk?.bars ?? 1)
            : 0,
        );
        if (!reducedMotion && !visitorHold?.paused) post.setFilmTime?.(elapsedTime);
        // The gate weave (FILM_LOOK.weave) moves the lens, not the finished frame: the
        // shot's lens shift (cinematic.js, rewritten on every applied frame) takes a
        // fraction of a CSS px more, so fine detail never softens and sharpens with the
        // wander, and the lens's sources below follow it.
        {
          const weave = filmActive && (cinematicApplied || walking) ? post.weaveOffset?.() : null;
          if (weave && (weave[0] || weave[1])) {
            const shift = camera.projectionMatrix.elements;
            shift[8] += (2 * weave[0]) / width;
            shift[9] += (2 * weave[1]) / height;
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
          }
        }
        // The lens follows its sources on screen (LENS_FX): the star, the lantern's
        // flame in the shots that look at it, and the rect it keeps whole (The
        // watch's upper-left sky on desktop landscape frames). They change with the shot.
        {
          const shot = filmActive && cinematicApplied ? cinematic.shot : null,
            flame = shot && treeArchitecture?.light && LENS_FX.heat.flameShots.includes(shot.name),
            star = shot
              ? lensSource(
                  camera,
                  solarBody.root.getWorldPosition(lensPoint),
                  SOLAR_RADIUS,
                  lensStar,
                )
              : null;
          // Until the reveal the loading line's light waits where this shot shows its own: the
          // lantern's flame in a shot that looks at it, else the star.
          if (shot && !canvasShown) {
            openingCameraStar = true;
            if (flame)
              reportLoaderStar(
                lensSource(
                  camera,
                  treeArchitecture.light.getWorldPosition(lensPoint),
                  LANTERN_GLOW,
                  openingFlameSource,
                ),
                "lantern",
              );
            else reportLoaderStar(star, shot.name === "The watch" ? "moon" : null);
          }
          post.setLensSources?.({
            star: solarBody.root.visible ? star : null,
            sun: Boolean(starShot),
            flame: flame
              ? lensSource(camera, treeArchitecture.light.getWorldPosition(lensPoint), 1, lensFlame)
              : null,
            keep:
              shot && width >= 1000 && width > 1.2 * height
                ? lensKeepRect(LENS_FX.keep[shot.name], star, width / height, lensKeep)
                : null,
          });
        }
        // The mist's share is the shot's on screen, over the plain's datum.
        setMistShot(cinematic.shot?.name, filmActive && cinematicApplied);
        setMistDatum(environmentRoot.position.y + groundHeight(ESTATE.tree.x, ESTATE.tree.z));
        plainGround.plainRise.value = -environmentRoot.position.y;
        // The shot's ground calm follows the shot on screen, so it changes on a cut.
        slateCalmFor(
          groundContacts,
          cinematicApplied ? cinematic.shot : null,
          cinematic.frame?.distance,
          cinematic.target,
        );
        subsystemRegistry.update({
          camera,
          viewport,
          shot: cinematic.shot?.name,
          cut: transition.cut,
          still: !liveView.running,
          revealed: canvasShown,
          preparing: !canvasShown && cinematicApplied,
          nextShot: cameraTour?.nextShot?.name,
          profile: state.profile,
          deltaSeconds,
          elapsedSeconds: elapsedTime,
          motionPaused: visitorHold?.paused,
          reducedMotion,
          render: false,
          visibilityScale,
          bloom: rendering.postprocessPipeline.passes?.bloom?.enabled === true,
        });
        // The phone band shades the frame's top behind a name stacked above
        // the subject; beside it (landscape phones) it would dim the subject.
        // The walk's shadow follows its own snapped focus (walk.js WALK.shadow).
        if (filmActive)
          filmScene.finishFrame(
            camera,
            lookTarget,
            walking ? walk.frame : cinematic.frame,
            walking
              ? 0
              : isUprightPhone(width, height)
                ? PHONE_BAND
                : Number(
                    width < 900 && isStackedLayout(width, height) && cinematic.shot?.arc === 2,
                  ),
            (cinematicArea?.top || 200) / height,
            Number(isUprightPhone(width, height)),
          );
        followSun();
        if (qualityDebug)
          qualityDebug.cinematic = {
            tour: cameraTour ? { ...cameraTour.state, transition: { ...transition } } : null,
            film: filmActive,
            shot: cinematic.shot?.name,
            selected: cinematic.selected,
            angle: cinematic.angle + 1,
            current: cinematic.current,
          };
        if (qualityDebug) qualityDebug.walk = walk?.state ?? null;
        if (
          !canvasShown &&
          cinematicApplied &&
          cinematic.frame &&
          cinematic.current === opening.view &&
          !sceneFailed
        ) {
          settleOpening("subjects");
          const lanternSettled =
            opening.view !== "tree" ||
            lanternMount.committed ||
            architectureStatus.lantern === "fallback";
          if (lanternSettled) settleOpening("lantern");
          const refit = openingFit && openingFit !== cinematic.frame;
          if (lanternSettled && openingPresentation && (!openingFit || refit)) {
            openingFit = cinematic.frame;
            const generation = ++openingGeneration;
            openingPrepared = openingShaderStarted = false;
            if (refit) {
              openingPresentation?.reset();
              openingGate.reopen("foreground", "shaders", "presentation");
            }
            const frame = {
              camera,
              viewport: { ...viewport },
              shot: cinematic.shot?.name,
              profile: state.profile,
              nextShot: cameraTour?.nextShot?.name,
              tree: opening.view === "tree",
              plate: shotPlate(cinematic.shot?.sun),
            };
            openingPresentation
              .prepare(
                frame,
                {
                  atmosphere: atmosphereSystem,
                  rendering: { refreshEnvironment: () => (environmentDirty = true) },
                  solarBody,
                  filmScene,
                  groundTextures,
                  rockScatter,
                  groundContacts,
                },
                settleOpening,
              )
              .then((ready) => {
                if (
                  runtimeDisposed ||
                  sceneFailed ||
                  generation !== openingGeneration ||
                  !webglContextAvailable
                )
                  return;
                if (!ready) return failToTitle("terrain", "unavailable");
                for (const stage of ["terrain", "details", "foreground"]) settleOpening(stage);
                openingPrepared = true;
                invalidateContent();
              })
              .catch((error) => {
                if (!runtimeDisposed && !sceneFailed && generation === openingGeneration)
                  failToTitle("opening", error);
              });
          }
          if (openingPrepared && !openingShaderStarted && !shaderWarmup.pending) {
            if (environmentDirty) {
              rendering.refreshEnvironment();
              environmentDirty = false;
            }
            openingShaderStarted = true;
            const generation = openingGeneration;
            warmShaders("opening").then((ready) => {
              if (
                runtimeDisposed ||
                sceneFailed ||
                generation !== openingGeneration ||
                !webglContextAvailable
              )
                return;
              // Programs still linking past the budget (a slow driver on a first visit)
              // keep linking; the next frame waits on them again, inside the opening's
              // own deadlines, rather than giving the scene up. A failed link does not.
              if (!ready && renderer.extensions?.has?.("KHR_parallel_shader_compile")) {
                if (!rendering.programsPending?.())
                  return failToTitle("shaders", "programs-unavailable");
                openingShaderStarted = false;
                return invalidateContent();
              }
              // WebGL1 without parallel linking prepares through a real hidden
              // draw. It uses the same final materials and camera as reveal.
              if (!ready) {
                try {
                  rendering.update();
                  if (!rendering.programsLinked())
                    return failToTitle("shaders", "programs-unavailable");
                } catch (error) {
                  return failToTitle("shaders", error);
                }
              }
              settleOpening("shaders");
              invalidateContent();
            });
          }
        }
        // Partial preparation can still carry linking terrain programs. Only the
        // complete opening draws hidden; later visible frames retain their path.
        const presentingOpening =
          openingGate.state.status === "preparing" &&
          openingGate.state.stage === "presentation" &&
          openingPresentation;
        if (canvasShown || (presentingOpening && !shaderWarmup.pending)) {
          // Slate may still be loading at the reveal; keep the first visible
          // procedural surface detailed without painting an unused fallback.
          if (!canvasShown && cinematic.ready) groundTextures.ensureProcedural();
          const renderStart = sceneNow();
          const drawn = rendering.update();
          if (!canvasShown && drawn !== false) {
            if (openingPresentation.sample(timestamp, sceneNow() - renderStart)) {
              // Frames slower than OPENING_FRAME_MS step the resolution (or tier) down while
              // the paper still covers them, and the opening measures again; at the floor
              // the scene opens as it draws.
              const step =
                openingPresentation.frameMs > OPENING_FRAME_MS
                  ? qualityState.stepDown?.({ nowMs: 1000 * elapsedTime, profile: state.profile })
                  : null;
              if (qualityDebug)
                (qualityDebug.openingSteps ??= []).push({
                  gaps: openingPresentation.gaps?.map(Math.round),
                  step: step ? `${step.tier}@${step.dprCap ?? "-"}` : null,
                });
              if (step) {
                applyActiveQualityProfile(step, "opening");
                openingPresentation.reset();
              } else settleOpening("presentation");
            }
            if (openingPresentation.failed) failToTitle("opening", "draw-unavailable");
          }
          if (!firstFrameDrawn && drawn !== false) {
            firstFrameDrawn = true;
            measureScene("first-frame", frameStart);
          }
        }
        visitorHold?.frameRendered();
        if (canvasShown) sharpness.drawn(frameBegan);
        statsReadout?.drawn(cinematic.shot?.name);
        if (ratioDue) cutDrawn = cardMark(renderer.getContext(), CUT_WAIT_MS);
        if (perfReadout) {
          const level = qualityState.governor.getLevel();
          perfReadout.frame(timestamp, {
            shot: cinematic.shot?.name,
            pixelRatio: renderer.getPixelRatio(),
            width: renderer.domElement.width,
            height: renderer.domElement.height,
            level: `${level.tier}${level.resolutionLevel ? ` step ${level.resolutionLevel}` : ""}`,
          });
        }
        if (qualityDebug) {
          // Linked programs: a first crossfade or quality step should add none.
          qualityDebug.programs = renderer.info?.programs?.length ?? null;
          const { status, ms } = rendering.environment;
          qualityDebug.environment = { status, ms: Math.round(ms * 10) / 10 };
          debugRenderWindowStart ??= timestamp;
          debugRenderFrameCount += 1;
          const debugRenderWindowMs = timestamp - debugRenderWindowStart;
          if (debugRenderWindowMs >= 500) {
            qualityDebug.renderFps = (1000 * debugRenderFrameCount) / debugRenderWindowMs;
            debugRenderFrameCount = 0;
            debugRenderWindowStart = timestamp;
          }
        }
        if (!sceneReadyMarked) {
          sceneReadyMarked = true;

          architectureAssets.setQuality(state.profile, true, { assetTier });
        }
        const sceneShown =
          !sceneFailed &&
          cinematic.ready &&
          (canvasShown || (openingGate.ready && !shaderWarmup.pending));
        if (sceneShown && !canvasShown) {
          markScene("reveal");
          revealTime = elapsedTime;
          cameraTour?.reset();
          stopOpeningPreparation();
          // Close openings already settled their rocks and material maps. Other
          // openings retain the deferred path; later data publishes at cuts.
          hillSilhouette.setRevealed();
          rockScatter.setRevealed();
          pictures.start();
          atmosphereSystem.setRevealed();
          // A visitor already holding the scene may receive no following frame.
          // Start optional data here; its decode requests one refinement frame.
          groundTextures.update?.({ revealed: true });
          openingBackgroundStarted = true;
          for (const [label, subject] of deferredWarmups) warmShaders(label, subject);
          deferredWarmups.clear();
        }
        canvasShown = sceneShown;
        if (canvasShown && site.sceneDoors?.closed) revealTime = elapsedTime;
        container?.classList.toggle("is-ready", sceneShown && !rendering.refilling);
        // Until the reveal, the transparent canvas redraws only when invalidated
        // (status, model commit, resize) instead of animating through downloads.
        frameScheduler?.setStill(!sceneShown && !presentingOpening);
        // Under reduced motion a frame draws only when asked for: the opening asks for its next.
        if (reducedMotion && presentingOpening && !sceneShown) frameScheduler?.invalidate();
        // A paused visitor keeps the first revealed frame.
        if (sceneShown) visitorHold?.reveal();
      }
      frameScheduler = createSceneFrameScheduler({
        // Renders land evenly on every nth vsync near 60 Hz (144 Hz draws 72
        // fps); touch screens stay at or below 60 to save battery.
        displayCadence: { baseRate: 60, round: qualityState.touchPrimary ? "ceil" : "floor" },
        isRenderable() {
          return !document.hidden && sceneVisible && webglContextAvailable && !sceneFailed;
        },
        onUpdate: updateSceneFrame,
        readyToDraw: () => cutDrawn(),
        reducedMotion,
        targetFrameRate: 60,
      });
      const onReducedMotionChange = (event) => {
        reducedMotion = Boolean(event?.matches);
        if (reducedMotion) walk?.exit({ immediate: true });
        frameScheduler.setReducedMotion(reducedMotion);
      };
      reducedMotionMQ.addEventListener("change", onReducedMotionChange);
      const onDocumentVisibilityChange = () => {
        if (!canvasShown) tickOpening();
        if (!canvasShown) openingPresentation?.reset();
        sharpness.away(document.hidden);
        statsReadout?.hold();
        if (document.hidden) return;
        qualityState.holdSampling();
        frameScheduler.resume();
      };
      document.addEventListener("visibilitychange", onDocumentVisibilityChange);
      // scene.setVisitorPaused() stops the tour and the drift and holds
      // rendering; a visitorPausedPreference set before this bundle loads
      // applies at the start.
      visitorHold = createVisitorHold({
        onRelease: () => qualityState.holdSampling(),
        scheduler: frameScheduler,
      });
      scene.setVisitorPaused = (paused) => {
        const next = Boolean(paused);
        scene.visitorPausedPreference = next;
        if (next) walk?.exit({ immediate: true });
        cameraTour?.setPaused(next);
        return visitorHold.set(next);
      };
      scene.isVisitorPaused = () => visitorHold.paused;
      scene.setVisitorPaused(scene.visitorPausedPreference === true);
      // ` or ~ starts the walk over the revealed scene on a desktop and ends it
      // (walk-key.js). The first press captures the mouse inside its own gesture
      // and fetches walk.js; a refused capture leaves the drag look.
      const finePointer = window.matchMedia?.("(pointer: fine)"),
        forcedColors = window.matchMedia?.("(forced-colors: active)");
      const walkReady = () =>
        walkAllowed({
          shown: canvasShown && cinematic.ready && !runtimeDisposed && webglContextAvailable,
          failed: sceneFailed,
          ground: filmActive && walkGround?.shore?.(0, 0) < Infinity,
          reducedMotion,
          paused: visitorHold.paused,
          finePointer: !qualityState.touchPrimary && finePointer?.matches !== false,
          forcedColors: forcedColors?.matches === true,
        });
      function createSceneWalk({ createWalk }) {
        if (walk || runtimeDisposed || subsystemRegistry.disposed) return;
        walk = createWalk({
          camera,
          canvas: renderer.domElement,
          page: document.body,
          win: window,
          doc: document,
          ground: (x, z) => walkGround(x, z) + environmentRoot.position.y,
          shore: (x, z) => walkGround.shore?.(x, z),
          anchors: {
            trunk: {
              x: ESTATE.tree.x + ESTATE.tree.trunk[0],
              z: ESTATE.tree.z + ESTATE.tree.trunk[1],
            },
            lantern: estateLantern(),
          },
          rocks: () => rockScatter.footprints,
          view: () => ({ position: camera.position, target: cinematic.target }),
          fog: homeScene.fog,
          fogRange: () => [state.profile.lighting.fogNear, state.profile.lighting.fogFar],
          dissolve: TOUR_TRANSITION.dissolve,
          onText: measureGroundText,
        });
        subsystemRegistry.register({ dispose: () => walk.dispose() });
      }
      const onWalkKey = (event) => {
        if (!isWalkKey(event)) return;
        if (walk?.active) {
          event.preventDefault();
          walk.exit();
          return;
        }
        if (!walkReady()) return;
        event.preventDefault();
        try {
          renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
        } catch {
          // Refused: the walk looks by dragging instead.
        }
        walkLoad ||= import("./walk.js").then(createSceneWalk, () => {
          walkLoad = null;
        });
        walkLoad.then(() => {
          if (walk && walkReady()) walk.enter();
          else if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
        });
      };
      window.addEventListener("keydown", onWalkKey);
      scene.disposeHomeSceneRuntime = function disposeHomeSceneRuntime() {
        if (runtimeDisposed) return false;
        runtimeDisposed = true;
        perfReadout?.dispose();
        deferredWarmups.clear();
        stopOpeningPreparation();
        sceneReadyMarked = false;
        container.classList?.remove("is-ready");
        document.fonts?.removeEventListener?.("loadingdone", onFontsLoaded);
        window.removeEventListener("resize", onWindowResize);
        window.removeEventListener("scroll", onWindowScroll);
        window.removeEventListener("keydown", onWalkKey);
        document.removeEventListener("visibilitychange", onDocumentVisibilityChange);
        reducedMotionMQ.removeEventListener("change", onReducedMotionChange);
        sceneIntersectionObserver?.disconnect();
        sceneIntersectionObserver = null;
        visitorHold.dispose();
        pixelRatioWatcher.dispose();
        footerLinksObserver?.disconnect();
        containerResizeObserver?.disconnect();
        resizeController.dispose();
        frameScheduler.dispose();
        subsystemRegistry.dispose();
        const disposedResources = rendering.disposeResult;
        frameScheduler = null;
        scene.setVisitorPaused = () => false;
        scene.isVisitorPaused = () => false;
        scene.disposeHomeSceneRuntime = () => false;
        return disposedResources;
      };
      // A tree opening needs the physical ground. Begin its detached, sliced
      // work alongside the initial sky capture, rather than waiting for the
      // sky-only Watch assembly to release it. Admission still waits for all
      // opening owners and final scene draws.
      if (opening.view === "tree") filmScene.setActive(true);
      warmShaders("scene");
      observeOpening();
      frameScheduler.start();
      measureScene("init", initStart);
      return true;
    });
  };
})();
