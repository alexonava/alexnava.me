// How src/scene/index.js wires the scene's systems together. The systems
// themselves are tested on their own; these checks read the bootstrap's
// source, flattened so they hold however Prettier wraps it.
import assert from "node:assert/strict";
import test from "node:test";
import { flat, source } from "./support/code.mjs";
import { createDeferredQualityStep } from "../src/scene/runtime.js";

const index = flat(source("src/scene/index.js"));
// The text between two anchors of the flattened bootstrap. A missing anchor fails
// here, so a renamed one can never leave a doesNotMatch reading nothing.
const between = (from, to) => {
  const start = index.indexOf(from);
  const end = to ? index.indexOf(to, start) : index.length;
  assert.ok(start >= 0 && end > start, `${from} ... ${to ?? "end"}`);
  return index.slice(start, end);
};

test("the actual quality dispatch keeps a paused visible shot intact until its cut", async () => {
  const argument = index.match(/const queuedProfile = adaptiveSteps\.take\((\{[^]*?\})\);/)[1];
  const dispatch = new Function(
    "canvasShown",
    "site",
    "cameraTour",
    "liveView",
    "transition",
    "nowMs",
    `return (${argument});`,
  );
  const profile = { tier: "balanced", dprCap: 0.85 };
  const step = createDeferredQualityStep({ prepare: () => true });
  step.queue(profile, 0);
  await Promise.resolve();
  const args = (visible, closed, cut, tour = {}) =>
    dispatch(visible, { sceneDoors: { closed } }, tour, { running: false }, { cut }, 60000);
  assert.equal(
    step.take(args(true, false, false)),
    null,
    "a pause cannot bypass the cut even after the old timeout",
  );
  assert.equal(step.take(args(true, false, true)), profile);
  for (const [visible, closed] of [
    [false, false],
    [true, true],
  ]) {
    step.queue(profile, 0);
    await Promise.resolve();
    assert.equal(
      step.take(args(visible, closed, false)),
      profile,
      "concealed preparation still accepts resolution relief",
    );
  }
  // Without a tour (tour=0) no cut ever comes: a shown shot takes the step at once.
  step.queue(profile, 0);
  await Promise.resolve();
  assert.equal(step.take(args(true, false, false, null)), profile);
  assert.equal(step.pending, false, "sampling resumes");
});

test("a watch that cannot commit fails to the title card", () => {
  assert.match(
    index,
    /rendering\.environment\.ready ?\.then\(\(\) => \{ if \(runtimeDisposed \|\| sceneFailed\) return;[^]*?warmShaders\("watch"\); \}\) ?\.catch\(\(error\) => \{ if \(!runtimeDisposed && !sceneFailed\) failToTitle\("watch", error\); \}\);/,
  );
  // The scene stops at once; the runtime is disposed once warm-ups settle.
  assert.match(
    index,
    /function failToTitle\(stage, error\) \{ if \(sceneFailed\) return; stopFailedScene\(stage, error\);[^]*?\(function disposeWhenIdle\(\) \{ if \(shaderWarmup\.pending\) window\.setTimeout\(disposeWhenIdle, 50\); else scene\.disposeHomeSceneRuntime\?\.\(\);/,
  );
  // A scene never shown hides its host, retiring the loading line; a shown
  // canvas fades out to the title card.
  assert.match(
    between("function stopFailedScene", "function failToTitle"),
    /sceneFailed = true; container\.classList\?\.remove\("is-ready"\); if \(!canvasShown\) container\.hidden = true;/,
  );
  assert.match(index, /webglContextAvailable && !sceneFailed;/);
});

test("maps keep the startup tier, and quality samples only revealed frames (the opening measures its own)", () => {
  assert.match(index, /const assetTier = qualityState\.initialTier;/);
  assert.match(
    index,
    /subsystemRegistry\.applyQuality\(state\.profile, \{ pixelRatio, assetTier \}\);/,
  );
  assert.match(
    flat(source("src/scene/textures.js")),
    /applyQuality\(profile, context\) \{ filmMaps\.applyQuality\(profile, context\); \}/,
  );
  assert.match(index, /const revealed = canvasShown && cinematic\.ready;/);
  assert.match(
    index,
    /revealed && !reducedMotion && !shaderWarmup\.pending && !adaptiveSteps\.pending \? qualityState\.sampleRevealed\?\.\(/,
  );
  // A step lands on a tour cut, where the crossfade's kept frame hides it; the
  // one-off transition frames go unsampled.
  assert.match(index, /const adaptiveSteps = createDeferredQualityStep\(\);/);
  assert.match(
    index,
    /if \(sampledProfile && sharpness\.drop\(\)\) softer\(\); else if \(sampledProfile\) adaptiveSteps\.queue\(sampledProfile, nowMs\);/,
  );
  assert.match(
    index,
    /const queuedProfile = adaptiveSteps\.take\(\{ cut: transition\.cut, running: canvasShown && !site\.sceneDoors\?\.closed && cameraTour !== null, nowMs \}\);/,
  );
  // Each shot keeps its own level (shot-levels.js): the incoming shot's, entered on its cut (and
  // at the reveal), stands in for a step queued on the outgoing shot.
  assert.match(
    index,
    /if \(canvasShown && shotKey !== enteredShot && \(transition\.cut \|\| enteredShot === null\)\) \{ if \(enteredShot === null\) sharpness\.opens\(shotKey\); enteredShot = shotKey; atmosphereSystem\.startShot\(\); shotProfile = shotLevels\.enter\(shotKey, \{ nowMs, profile: state\.profile, room: sharpness\.room\(\) \}\); \} const adaptiveProfile = shotProfile \?\? queuedProfile;[^]*?if \(adaptiveProfile\) applyActiveQualityProfile\(adaptiveProfile, "adaptive", transition\.cut\);[^]*?else if \(ratioDue\) \{/,
  );
  assert.match(index, /if \(transition\.capture\) qualityState\.skipSamples\?\.\(3\);/);
});

test("each event that brings uploads or compiles restarts the sampling hold", () => {
  for (const [label, anchor] of [
    ["intersection resume", "if (sceneVisible) {"],
    ["context restore", "onContextRestored() {"],
    ["ground readiness", "onDetailStatus(status) {"],
    ["the watch's assembly", "const assemblyStart = sceneNow();"],
    ["resize", "function applySceneSize("],
    ["document resume", "const onDocumentVisibilityChange = () => {"],
    ["visitor hold release", "onRelease:"],
  ]) {
    const start = index.indexOf(anchor);
    assert.ok(start >= 0, label);
    assert.ok(index.slice(start, start + 320).includes("qualityState.holdSampling()"), label);
  }
});

test("each frame runs the tour, the quality step, the capture skip, the crossfade, the camera and the draw in order", () => {
  const frame = index.slice(index.indexOf("function updateSceneFrame("));
  assert.match(frame, /const \{ width, height \} = viewport;/);
  const anchors = [
    "const { width, height } = viewport;",
    "qualityState.sampleRevealed?.(",
    "cameraTour?.update(",
    "const transition = cameraTour?.transition ?? TOUR_IDLE;",
    "adaptiveSteps.take(",
    "applyActiveQualityProfile(adaptiveProfile",
    "qualityState.skipSamples?.(3)",
    "rendering.postprocessPipeline.setTransition?.(transition);",
    "cinematic.apply(",
    "subsystemRegistry.update(",
    "if (canvasShown || (presentingOpening && !shaderWarmup.pending)) {",
    "visitorHold?.frameRendered();",
  ];
  const order = anchors.map((anchor) => frame.indexOf(anchor));
  anchors.forEach((anchor, i) => assert.ok(order[i] >= 0, `${anchor} is wired`));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

test("only a visitor pause holds rendering, and a resize draws one frame behind it", () => {
  assert.match(
    index,
    /function applySceneSize\([^]*?visitorHold\?\.redraw\(\); frameScheduler\?\.invalidate\(\);/,
  );
  assert.match(
    between("function disposeHomeSceneRuntime"),
    /visitorHold\.dispose\(\);[^]*?frameScheduler\.dispose\(\);/,
  );
});

test("the visitor pause stops the tour and holds rendering; content changes still draw one frame", () => {
  assert.match(
    index,
    /scene\.setVisitorPaused = \(paused\) => \{ const next = Boolean\(paused\); scene\.visitorPausedPreference = next; cameraTour\?\.setPaused\(next\); return visitorHold\.set\(next\); \};/,
  );
  assert.match(index, /scene\.isVisitorPaused = \(\) => visitorHold\.paused;/);
  assert.match(index, /scene\.setVisitorPaused\(scene\.visitorPausedPreference === true\);/);
  assert.match(index, /if \(sceneShown\) visitorHold\?\.reveal\(\);/);
  assert.match(index, /onContextRestored\(\) \{[^}]*?visitorHold\?\.redraw\(\);/);
  assert.match(
    index,
    /function invalidateContent\(\) \{ visitorHold\?\.redraw\(\); frameScheduler\?\.invalidate\(\); \}/,
  );
  assert.doesNotMatch(
    between("const onWindowScroll", 'window.addEventListener("resize"'),
    /invalidateContent|redraw/,
  );
  assert.match(
    between("function disposeHomeSceneRuntime"),
    /scene\.setVisitorPaused = \(\) => false; scene\.isVisitorPaused = \(\) => false;/,
  );
});

test("the first frame and reveal wait for the complete opening and linked shaders", () => {
  assert.match(
    index,
    /const shaderWarmup = createShaderWarmup\(\{ compile\(\) \{[^]*?rendering\.compileShaders\(2000, atmosphereSystem\.root\);[^]*?finally \{ environmentRoot\.visible = visible; \}/,
  );
  assert.match(
    index,
    /openingGate\.state\.stage === "presentation"[^]*?const drawn = rendering\.update\(\);[^]*?openingPresentation\.sample\(timestamp, sceneNow\(\) - renderStart\)[^]*?settleOpening\("presentation"\);[^]*?if \(!firstFrameDrawn && drawn !== false\) \{ firstFrameDrawn = true; measureScene\("first-frame", frameStart\);/,
  );
  // Hidden preparation starts only once the cooperative fit has been applied.
  assert.match(index, /preparing: !canvasShown && cinematicApplied,/);
  assert.match(
    index,
    /if \(!canvasShown && cinematicApplied && cinematic\.frame && !sceneFailed\) \{ settleOpening\("subjects"\);/,
  );
  assert.match(
    index,
    /if \(openingPrepared && !openingShaderStarted && !shaderWarmup\.pending\) \{[^]*?openingShaderStarted = true; const generation = openingGeneration; warmShaders\("opening"\)/,
  );
  assert.match(
    index,
    /const sceneShown = !sceneFailed && cinematic\.ready && \(canvasShown \|\| \(openingGate\.ready && !shaderWarmup\.pending\)\);/,
  );
  assert.match(index, /warmShaders\("scene"\); observeOpening\(\); frameScheduler\.start\(\);/);
  // The watch's commit links the film's programs before the reveal.
  assert.match(index, /measureScene\("assembly:watch", assemblyStart\); warmShaders\("watch"\);/);
  // A ground program that changes before the reveal links through compileAsync.
  assert.equal(
    (
      index.match(
        /contacts: groundContacts, lite: liteGround, plain: plainGround,? \}\); setPlainMaps\(plainGround, plainMaps\); warmGround\?\.\(\);/g,
      ) || []
    ).length,
    1,
  );
  assert.match(index, /warmGround = \(\) => canvasShown \|\| warmShaders\("ground"\);/);
});

test("the hidden canvas idles until the reveal, which marks it and lets the ranges load", () => {
  assert.match(
    index,
    /container\?\.classList\.toggle\("is-ready", sceneShown && !rendering\.refilling\);[^]*?frameScheduler\?\.setStill\(!sceneShown && !presentingOpening,?\);/,
  );
  assert.match(
    index,
    /if \(sceneShown && !canvasShown\) \{ markScene\("reveal"\); revealTime = elapsedTime; cameraTour\?\.reset\(\); stopOpeningPreparation\(\); hillSilhouette\.setRevealed\(\); pictures\.start\(\); atmosphereSystem\.setRevealed\(\); groundTextures\.update\?\.\(\{ revealed: true \}\); openingBackgroundStarted = true;[^]*?deferredWarmups\.clear\(\); \}/,
  );
});

test("renders keep an even display cadence near 60 Hz: desktops at or above it, touch screens at or below", () => {
  assert.match(
    index,
    /createSceneFrameScheduler\(\{ displayCadence: \{ baseRate: 60, round: qualityState\.touchPrimary \? "ceil" : "floor" \},[^]*?targetFrameRate: 60 \}\);/,
  );
});

test("the text band shades only a name stacked above the subject, half as deep on every phone shot", () => {
  assert.match(index, /const PHONE_BAND = 0\.5;/);
  assert.match(
    index,
    /filmScene\.finishFrame\(camera, lookTarget, cinematic\.frame, isUprightPhone\(width, height\) \? PHONE_BAND : Number\( ?width < 900 && isStackedLayout\(width, height\) && cinematic\.shot\?\.arc === 2,? ?\), \(cinematicArea\?\.top \|\| 200\) \/ height, Number\(isUprightPhone\(width, height\)\),? ?\);/,
  );
  // The words' box spans an upright phone's frame, so the knee behind them has no sides.
  assert.match(
    index,
    /if \(words\.x <= words\.z && isUprightPhone\(canvas\?\.width, canvas\?\.height\)\) Object\.assign\(words, \{ x: 0, z: 1, w: 1 \}\);/,
  );
});

test("the authored scene's shadow map redraws only on reported changes", () => {
  assert.match(index, /rendering\.setStaticShadows\(true\);/);
  assert.match(
    index,
    /rendering\.invalidateShadows\(\); invalidateContent\(\); resolve\(ready\); \}\)\);/,
  );
});

test("the drawing buffer follows the full-bleed container while the canvas keeps its CSS size", () => {
  const rendering = flat(source("src/scene/rendering.js"));
  assert.match(rendering, /renderer\.setSize\(nextWidth, nextHeight, false\);/);
  assert.doesNotMatch(rendering, /renderer\.setSize\([^)]*\b(?:height|Height)\)/);
  assert.match(index, /readSize\(\) \{ const rect = container\?\.getBoundingClientRect\?\.\(\);/);
  assert.match(index, /new ResizeObserver\(\(\) => resizeController\.resize\(\)\)/);
  assert.match(index, /containerResizeObserver\?\.observe\(container\);/);
  assert.match(index, /containerResizeObserver\?\.disconnect\(\); resizeController\.dispose\(\);/);
  // A pixel-ratio change alone, as on a move between displays, resizes too.
  assert.match(
    index,
    /const pixelRatioWatcher = createPixelRatioWatcher\(\{ onChange: \(\) => resizeController\.resize\(\) \}\);/,
  );
  assert.match(between("function disposeHomeSceneRuntime"), /pixelRatioWatcher\.dispose\(\);/);
});

test("the ground shading has one call site, which takes the tint and shading from the film", () => {
  assert.equal((index.match(/configureGroundShading\(/g) || []).length, 1);
  assert.match(
    index,
    /const surface = filmGroundSurface\(\{ film: filmActive, surface: GROUND_SURFACE_MATERIAL \}\);[^]*?configureGroundShading\(material, filmActive, \{\s*detail: detailMap,\s*grit: liteGround \? null : gritMap,\s*relief: liteGround \? null : reliefMap,\s*contacts: groundContacts,\s*lite: liteGround,\s*plain: plainGround,?\s*\}\);\s*setPlainMaps\(plainGround, plainMaps\);[^]*?material\.roughness = surface\.roughness; material\.metalness = surface\.metalness; material\.color\.setHex\(surface\.color\);/,
  );
});

test("the wet plain, which has no close soil, asks for no soil roughness on any tier", () => {
  assert.doesNotMatch(index, /onSoilRoughnessChange/);
});

test("main.js gates the scene on preferences and capabilities, with no user-agent, Lighthouse or viewport escape hatch", () => {
  const main = source("src/main.js");
  assert.doesNotMatch(main, /userAgent|Lighthouse|Chrome-Lighthouse/i);
  assert.doesNotMatch(main, /shortSide|longSide|phoneViewport/);
});

test("the scene declines the low tier before it builds a renderer", () => {
  const declines = index.indexOf('if (qualityState.initialTier === "low") return false;');
  assert.ok(declines > 0 && declines < index.indexOf("createSceneRendering({"));
});

test("rendering registers before initialization, and quality reaches every system through the registry", () => {
  const created = index.indexOf("const rendering = createSceneRendering({"),
    registered = index.indexOf("subsystemRegistry.register(rendering);"),
    initialized = index.indexOf("runSceneInitialization(subsystemRegistry");
  assert.ok(created >= 0 && registered > created && initialized > registered);
  assert.equal(index.match(/subsystemRegistry\.register\(rendering\);/g)?.length, 1);
  assert.doesNotMatch(index, /rendering\.applyQuality\(/);
  for (const system of ["environmentSystem", "atmosphereSystem"])
    assert.match(index, new RegExp(`subsystemRegistry\\.register\\(${system}\\);`));
});

test("the scene entry marks its evaluation first, and the bootstrap reuses the probe's limits", () => {
  const entry = source("src/scene-entry.js");
  assert.match(
    entry,
    /^import \{ markSceneEvaluated \} from "\.\/scene\/perf-marks\.js";\r?\nimport "\.\/scene\/helpers\.js";/m,
  );
  assert.match(entry, /import "\.\/scene\/index\.js";\s*markSceneEvaluated\(\);\s*$/);
  // The UI bundle has always run the probe and the tier choice before main.js
  // loads this entry: the scene reads them from BabelSite, never bundling them again.
  assert.doesNotMatch(entry, /shared\//);
  assert.doesNotMatch(index, /from "\.\.\/shared\/|import "\.\.\/shared\//);
  assert.match(
    index,
    /caps: scene\.qualityCapsFromProbe\?\.\(site\.shared\?\.getWebGLCapabilities\?\.\(\)\) \?\? null/,
  );
  for (const name of ["init", "first-frame", "assembly:watch"])
    assert.ok(index.includes(`measureScene("${name}"`), name);
  assert.match(index, /measureScene\(`shaders:\$\{label\}`, start\);/);
  for (const path of [
    "src/shared/webgl-probe.js",
    "src/shared/quality-tier.js",
    "src/scene/quality.js",
    "src/scene/rendering.js",
  ])
    assert.doesNotMatch(source(path), /high-performance/, path);
});

test("the tour fits its next shot in idle slices and refits after a resize, a font load or a change of the tour", () => {
  const preparation = flat(source("src/scene/preparation-tasks.js"));
  const request = between("function prepareTourShot(", "const cameraTour =");
  // The lazy helper owns the bounded preparation queue, and failed optional
  // imports are handled. A disposed scene retires its queued request.
  assert.match(request, /loadPreparationTasks\(\)\s*\.then\(/);
  assert.match(
    request,
    /queueTourShot\(cinematic, subject, angle, \(\) => runtimeDisposed \? null : \[viewport\.width, viewport\.height, cameraTour\?\.transition \?\? TOUR_IDLE, tourCutIn\]\)/,
  );
  assert.match(request, /\.catch\(\(\) => \{\}\);/);
  // Idle work retains its timer fallback on browsers without requestIdleCallback.
  assert.match(
    preparation,
    /if \(!host\.requestIdleCallback\) return host\.setTimeout\(step, 50\);/,
  );
  // One chain at a time, on the latest request; a slot that lands on a
  // hidden page, capture or crossfade waits for the next one.
  assert.match(
    preparation,
    /let job = tourPreparations\.get\(camera\); if \(job\) \{ job\.shot = \[subject, angle\]; job\.frame = frame; return; \}/,
  );
  assert.match(
    preparation,
    /const current = job\.frame\(\); tourPreparations\.delete\(camera\); if \(!current\) return;/,
  );
  assert.match(
    preparation,
    /host\.document\?\.hidden \|\| transition\.capture \|\| transition\.progress < 1 \|\| \(slice\(\) === "pending" && \(!\(cutIn < 1\) \|\| slice\(\) === "pending"\)\)\) \{ tourPreparations\.set\(camera, job\); soon\(\); \}/,
  );
  assert.match(index, /createCameraTour\(\{[^}]*prepare: prepareTourShot \}\)/);
  assert.match(
    index,
    /function applySceneSize\([^]*?frameScheduler\?\.invalidate\(\); cameraTour\?\.prepareNext\(\); \}/,
  );
  assert.match(
    index,
    /const onFontsLoaded = \(\) => \{ cinematicArea = measureCinematicArea\([^)]*\); cameraTour\?\.prepareNext\(\);/,
  );
  assert.match(
    index,
    /cinematic\.setStatus\(\{ kind: "watch", status: "ready" \}\); cameraTour\?\.prepareNext\(\);/,
  );
});

test("the film terrain is film-scene.js's lazy chunk with explicit hidden preparation", () => {
  // It builds in short slices and lands only where it cannot show mid-shot,
  // so the film takes the tour, not the scene's warm-up.
  assert.match(index, /createFilmScene\(\{[^}]*tour: liveView,/);
  assert.doesNotMatch(index, /createFilmScene\(\{[^}]*warm[:,]/);
  assert.equal(index.match(/import\("\.\/terrain-build\.js"\)/g), null);
});

test("the first cut waits for the coast, for the programs still linking and for what is drawn ahead, but not for ever; content lands meanwhile", () => {
  const gate = index.match(/heldSince = cameraTour[^;]*;/)[0],
    ready = index.match(/cutReady: (.*?),? \}\) \?\? null/)[1],
    look = new Function(
      "o",
      `let { toursCuts, shaderWarmup, aheadDue, heldSince, cameraTour, timestamp } = o;
       const FIRST_CUT_MS = 12000; ${gate} return [${ready}, heldSince];`,
    ),
    first = { toursCuts: 0, shaderWarmup: { pending: 0 }, aheadDue: 0, heldSince: null },
    at = (more) => look({ ...first, cameraTour: { waiting: false }, timestamp: 90000, ...more });
  assert.deepEqual(at({}), [true, null]);
  assert.deepEqual(at({ shaderWarmup: { pending: 1 } }), [false, null]);
  assert.deepEqual(at({ aheadDue: 1 }), [false, null], "linked, but not all drawn yet");
  assert.deepEqual(at({ aheadDue: 1, toursCuts: 1 }), [true, null], "only the first cut waits");
  // A driver that never ends holds the tour from the moment the cut was due, not from the page's start.
  const cameraTour = { waiting: true };
  assert.deepEqual(at({ aheadDue: 1, cameraTour }), [false, 90000]);
  assert.deepEqual(at({ aheadDue: 1, cameraTour, heldSince: 79000 }), [false, 79000]);
  assert.deepEqual(at({ aheadDue: 1, cameraTour, heldSince: 77000 }), [true, 77000]);
  // Until the coast's views have joined the camera has none but The watch to cut to, so it holds on.
  assert.match(
    flat(source("src/scene/cinematic.js")),
    /kind === "coast" && Boolean\(coast\) && status\.coast === "ready" && DIRECTED_SHOTS\.coast\.length > 0/,
  );
  const terrain = flat(source("src/scene/terrain-build.js"));
  assert.match(
    terrain,
    /return \(\) => !tour\?\.running \|\| tour\.transition\.cut \|\| tour\.hidden === true/,
  );
});

test("the film's environment, the ground's text guard and the bloom are wired from the bootstrap", () => {
  // The environment is captured from the sky shell's own film sky.
  assert.match(
    index,
    /atmosphereSystem\.setSkyMaterial\(skyShell\.material\); rendering\.setEnvironmentSky\(skyShell\.material, skyConfig\.shellOpacity\);/,
  );
  // The ground's water eases off behind the name and intro and behind the
  // footer's labels (Contact, and the email and LinkedIn while they show),
  // measured on the canvas on resize, on font loads, every 30th frame and on
  // the first frame after a scroll or after the links show or hide.
  assert.match(index, /box\(groundContacts\.slateText\.value, \[".hero h1", ".hero-intro"\]\);/);
  assert.match(
    index,
    /box\(groundContacts\.slateAbout\.value, \[".site-footer .site-footer__label"\]\);/,
  );
  assert.match(
    index,
    /cinematicArea = measureCinematicArea\(width, height\); measureGroundText\(\);/,
  );
  assert.match(
    index,
    /cameraTour\?\.prepareNext\(\); measureGroundText\(\); invalidateContent\(\);/,
  );
  assert.match(
    index,
    /if \(\+\+groundTextFrames % 30 === 1 \|\| groundTextStale\) \{ groundTextStale = false; measureGroundText\(\); \}/,
  );
  // The hero scrolls over the fixed canvas: the scroll handler only flags the
  // guard (measuring there would flush layout on every scroll event).
  const onScroll = index.match(/const onWindowScroll = \(\) => \{[^}]*\};/)?.[0] ?? "";
  assert.match(onScroll, /groundTextStale = true; frameScheduler\?\.invalidate\(\);/);
  assert.doesNotMatch(onScroll, /measureGroundText|getBoundingClientRect/);
  // So does Contact showing or hiding its links: a ResizeObserver on them.
  assert.match(
    index,
    /new ResizeObserver\(\(\) => \{ groundTextStale = true; frameScheduler\?\.invalidate\(\); \}\)/,
  );
  assert.match(
    index,
    /for \(const links of document\.querySelectorAll\(".site-footer__links"\)\) footerLinksObserver\?\.observe\(links\);/,
  );
  assert.match(
    between("function disposeHomeSceneRuntime"),
    /footerLinksObserver\?\.disconnect\(\);/,
  );
  assert.match(index, /bloom: rendering\.postprocessPipeline\.passes\?\.bloom\?\.enabled === true/);
  // The bloom is built only where the startup tier blooms: the governor never climbs
  // above it, so a balanced startup links none of its programs.
  assert.match(
    index,
    /createSceneRendering\(\{ bloom: qualityState\.getProfile\(qualityState\.initialTier\)\.postprocessBloom === true,/,
  );
  // So is the clean edges' code: built with high's profile, only a multisampling startup compiles it.
  assert.match(
    index,
    /samples: qualityState\.getProfile\(qualityState\.initialTier\)\.postprocessSamples,/,
  );
  assert.match(
    flat(source("src/scene/rendering.js")),
    /createPipeline\(renderer, homeScene, camera, profile, \{ bloom, lean, onInvalidate, samples \}\)/,
  );
  // sceneDebug reports the capture.
  assert.match(
    index,
    /qualityDebug\.environment = \{ status, ms: Math\.round\(ms \* 10\) \/ 10 \};/,
  );
});

test("a cut's quality step leaves the canvas its size for that frame and takes the new one in the next", () => {
  // How long the new size may wait for the card: longer shows, shorter holds a slow laptop's page.
  const CUT_WAIT_MS = Number(index.match(/const CUT_WAIT_MS = ([\d.]+);/)?.[1]);
  assert.equal(CUT_WAIT_MS, 60);
  // index.js's own lines, run over a registry that only notes what it is told.
  const apply = between("let ratioDue = 0,", "const sceneRoot = new Group();"),
    land = between("if (transition.cut && canvasShown)", "if (transition.capture)"),
    drawn = between("if (ratioDue) cutDrawn", "if (perfReadout)"),
    marks = [],
    calls = [],
    debug = [];
  let canvas = 1.25,
    sharp = 1.25,
    sharper = 1.25;
  const set = (ratio) => {
      if (ratio !== canvas) calls.push(["size", ratio]);
      canvas = ratio;
    },
    scene = new Function(
      ...["state", "window", "qualityState", "renderer", "subsystemRegistry", "assetTier"],
      ...["updateSceneDebug", "canvasShown", "retireOpening", "cardMark", "CUT_WAIT_MS"],
      ...["createPhoneSharpness", "createWorkWatch", "shaderWarmup"],
      `${apply}; return { apply: applyActiveQualityProfile, ready: () => cutDrawn(), frame(adaptiveProfile, transition) { const shotKey = "watch", queuedProfile = null, statsReadout = null; ${land} ${drawn} } };`,
    )(
      { profile: { name: "first" } },
      { devicePixelRatio: 2 },
      { resolveDprCap: (profile) => profile.cap },
      { getPixelRatio: () => canvas, getContext: () => "gl" },
      {
        applyQuality(profile, { pixelRatio }) {
          calls.push(["profile", profile.name]);
          set(pixelRatio);
        },
        setPixelRatio: set,
      },
      "high",
      ({ pixelRatio }) => debug.push(pixelRatio),
      true,
      () => {},
      (gl, limit) => {
        const mark = { gl, limit, done: false };
        marks.push(mark);
        return () => mark.done;
      },
      CUT_WAIT_MS,
      () => ({
        ratio: (cap) => (cap === 1.25 ? sharp : cap),
        cut: () => (sharp = sharper),
        room: () => null,
        drawn() {},
      }),
      () => ({ fresh() {}, frame: () => false }),
      { pending: false },
    ),
    cut = { cut: true },
    after = { cut: false },
    taken = () => calls.splice(0);
  assert.equal(scene.ready(), true);
  scene.frame({ name: "a", cap: 1 }, cut);
  assert.deepEqual(taken(), [["profile", "a"]], "its lights and samples on the cut, not its size");
  // The next frame, which resizes, waits for the cut's own to be drawn.
  assert.match(index, /readyToDraw: \(\) => cutDrawn\(\),/);
  assert.deepEqual(marks, [{ gl: "gl", limit: 60, done: false }]);
  assert.equal(scene.ready(), false);
  marks[0].done = true;
  assert.equal(scene.ready(), true);
  scene.frame(null, after);
  assert.equal(marks.length, 1, "no other frame waits");
  assert.deepEqual(taken(), [["size", 1]], "the size alone a frame later");
  scene.frame(null, after);
  assert.deepEqual(taken(), [], "once");
  assert.deepEqual(debug.splice(0), [1.25, 1], "a check reads the size the canvas has");
  // A cut that changes no size owes nothing.
  scene.frame({ name: "b", cap: 1 }, cut);
  scene.frame(null, after);
  assert.deepEqual(taken(), [["profile", "b"]]);
  // Off a cut (tour=0) both at once, as a resize does, which also settles a size still due.
  scene.frame({ name: "c", cap: 0.85 }, after);
  assert.deepEqual(taken(), [
    ["profile", "c"],
    ["size", 0.85],
  ]);
  // The window's own resize clears the canvas while the page waits: the next frame draws at once.
  scene.frame({ name: "d", cap: 1.25 }, cut);
  assert.equal(marks.length, 2);
  assert.equal(scene.ready(), false, "the card is still behind");
  scene.apply({ name: "d", cap: 1.25 }, "resize");
  assert.equal(scene.ready(), true);
  assert.equal(marks[1].done, false);
  assert.deepEqual(taken(), [
    ["profile", "d"],
    ["profile", "d"],
    ["size", 1.25],
  ]);
  scene.frame(null, after);
  assert.deepEqual(taken(), []);
  // A phone that keeps up earns its step on a cut (phone-sharpness.js), and takes it as any other.
  sharper = 1.5;
  scene.frame(null, cut);
  assert.deepEqual(taken(), []);
  assert.equal(marks.length, 3);
  scene.frame(null, after);
  assert.deepEqual(taken(), [["size", 1.5]]);
  scene.frame(null, cut);
  scene.frame(null, after);
  assert.deepEqual(taken(), []);
  scene.frame({ name: "e", cap: 1.06 }, cut);
  scene.frame(null, after);
  assert.deepEqual(taken(), [
    ["profile", "e"],
    ["size", 1.06],
  ]);
});
