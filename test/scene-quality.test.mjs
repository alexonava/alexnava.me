import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { Group } from "three";
import { createArchitectureAssetController } from "../src/scene/architecture-assets.js";
import { createEarthDetail } from "../src/scene/filmic-earth.js";
import { createWorkWatch } from "../src/scene/runtime.js";
import { createShotLevels } from "../src/scene/shot-levels.js";
import { createSceneSubsystemRegistry } from "../src/scene/subsystem.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));

const projectRoot = path.resolve(testDir, "..");

const qualityPath = path.join(projectRoot, "src", "scene", "quality.js");
// The UI bundle's tier choice, which the scene's quality.js reads from BabelSite.scene.
const tierPath = path.join(projectRoot, "src", "shared", "quality-tier.js");

function createContext({
  search = "",
  innerWidth = 1440,
  innerHeight = 900,
  navigatorInfo = { deviceMemory: 8, hardwareConcurrency: 8 },
  matchMedia,
  canvas,
} = {}) {
  const window = {
    BabelSite: {},
    location: { search },
    innerWidth,
    innerHeight,
    navigator: navigatorInfo,
    performance: { now: () => 0 },
    matchMedia: matchMedia || (() => ({ matches: false, addEventListener() {} })),
  };
  const document = {
    createElement() {
      return (
        canvas || {
          getContext() {
            return null;
          },
        }
      );
    },
  };
  return { window, document, navigator: navigatorInfo };
}

async function loadQuality(context) {
  const sandbox = vm.createContext({
    window: context.window,
    document: context.document,
    navigator: context.navigator,
    console,
    URLSearchParams,
  });
  for (const file of [tierPath, qualityPath])
    vm.runInContext(await readFile(file, "utf8"), sandbox, { filename: file });
  return context.window.BabelSite.scene;
}

test("selectSceneQualityTier resolves the full decision matrix", async () => {
  const scene = await loadQuality(createContext());
  const controls = { overrideTier: null, requestedTier: "auto", debug: false };
  const caps = { maxTextureSize: 8192, maxAnisotropy: 8 };
  const viewport = { width: 1440, height: 900 };

  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { deviceMemory: 2, hardwareConcurrency: 8 },
      viewport,
      caps,
    }),
    "low",
    "low deviceMemory drops to low",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
      viewport,
      caps: { maxTextureSize: 2048, maxAnisotropy: 8 },
    }),
    "low",
    "weak texture cap drops to low",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
      viewport,
      caps: { maxTextureSize: 8192, maxAnisotropy: 2 },
    }),
    "low",
    "weak anisotropy drops to low",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 4 },
      viewport,
      caps,
    }),
    "balanced",
    "low core count lands on balanced",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { hardwareConcurrency: 8 },
      viewport,
      caps,
      touchPrimary: true,
    }),
    "high",
    "larger touch-primary flagship hardware reaches high",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { hardwareConcurrency: 8 },
      viewport: { width: 390, height: 844 },
      caps,
      touchPrimary: true,
    }),
    "balanced",
    "touch-primary phone viewport caps at balanced for mobile thermals",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { hardwareConcurrency: 8 },
      viewport,
      caps: { maxTextureSize: 4096, maxAnisotropy: 4 },
      touchPrimary: true,
    }),
    "balanced",
    "touch-primary devices below flagship caps stay at balanced",
  );
  assert.equal(
    scene.selectSceneQualityTier({
      controls,
      navigatorInfo: { hardwareConcurrency: 8 },
      viewport: { width: 320, height: 640 },
      caps,
    }),
    "balanced",
    "tiny viewport short-side caps at balanced",
  );
  assert.equal(
    scene.selectSceneQualityTier({ controls, navigatorInfo: {}, viewport, caps }),
    "high",
    "unknown navigator + desktop viewport stays high",
  );
});

test("selectSceneQualityTier honors explicit overrides over hardware hints", async () => {
  const scene = await loadQuality(createContext());
  const tier = scene.selectSceneQualityTier({
    controls: { overrideTier: "high", requestedTier: "high", debug: false },
    navigatorInfo: { deviceMemory: 1, hardwareConcurrency: 1 },
    viewport: { width: 320, height: 320 },
    caps: { maxTextureSize: 1024, maxAnisotropy: 1 },
  });
  assert.equal(tier, "high");
});

test("main.js's startup tier is the one the scene's quality state starts on", async () => {
  const scene = await loadQuality(createContext());
  for (const search of ["", "?quality=balanced", "?quality=low", "?quality=potato"])
    for (const caps of [
      { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "discrete" },
      { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "integrated" },
      { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "apple" },
      { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "unknown" },
      { maxTextureSize: 2048, maxAnisotropy: 16 },
      { maxTextureSize: 4096, maxAnisotropy: 4 },
    ])
      for (const [touchPrimary, viewport] of [
        [false, { width: 1440, height: 900 }],
        [false, { width: 320, height: 568 }],
        [true, { width: 390, height: 844 }],
        [true, { width: 1024, height: 1366 }],
      ])
        for (const navigatorInfo of [
          { deviceMemory: 8, hardwareConcurrency: 8 },
          { deviceMemory: 2, hardwareConcurrency: 8 },
          { hardwareConcurrency: 4 },
          {},
        ])
          for (const saveData of [false, true]) {
            const inputs = { search, caps, touchPrimary, viewport, navigatorInfo, saveData };
            assert.equal(
              scene.selectStartupTier(inputs),
              scene.createSceneQualityState(inputs).initialTier,
              JSON.stringify(inputs),
            );
          }
  // Both read the page's address, viewport, navigator and preferences alike by default.
  const caps = { maxTextureSize: 8192, maxAnisotropy: 16 };
  for (const context of [
    createContext({ search: "?quality=balanced" }),
    createContext({ innerWidth: 390, innerHeight: 844, navigatorInfo: { hardwareConcurrency: 4 } }),
    createContext({ navigatorInfo: { connection: { saveData: true } } }),
    createContext({ matchMedia: (query) => ({ matches: query === "(pointer: coarse)" }) }),
  ]) {
    const defaults = await loadQuality(context);
    assert.equal(
      defaults.selectStartupTier({ caps }),
      defaults.createSceneQualityState({ caps }).initialTier,
    );
  }
});

test("readSceneQualityControls parses tier query strings and debug flag", async () => {
  const scene = await loadQuality(createContext());

  const blank = scene.readSceneQualityControls("");
  assert.equal(blank.debug, false);
  assert.equal(blank.overrideTier, null);
  assert.equal(blank.requestedTier, "auto");

  const forced = scene.readSceneQualityControls("?quality=HIGH&sceneDebug=true");
  assert.equal(forced.overrideTier, "high");
  assert.equal(forced.debug, true);

  const bogus = scene.readSceneQualityControls("?quality=potato&sceneDebug=0");
  assert.equal(bogus.overrideTier, null);
  assert.equal(bogus.requestedTier, "auto");
  assert.equal(bogus.debug, false);
});

test("quality profiles expose the postprocess tier matrix", async () => {
  const scene = await loadQuality(createContext());
  const high = scene.getSceneQualityProfile("high");
  const balanced = scene.getSceneQualityProfile("balanced");
  // The scene never renders low; a low request reads balanced.
  assert.deepEqual(scene.getSceneQualityProfile("low"), balanced);

  assert.deepEqual(
    [
      high.postprocessGrading,
      high.postprocessBloom,
      high.postprocessVignette,
      high.postprocessGrain,
    ],
    [true, true, true, true],
  );
  assert.deepEqual(
    [
      balanced.postprocessGrading,
      balanced.postprocessBloom,
      balanced.postprocessVignette,
      balanced.postprocessGrain,
    ],
    [true, false, true, true],
  );
  assert.deepEqual(
    [high.postprocessSamples, balanced.postprocessSamples],
    [4, 0],
    "only high multisamples the composer targets",
  );
  assert.deepEqual([high.dprCap, balanced.dprCap], [1.5, 1.25]);
  assert.equal("antialias" in high, false, "the renderer never multisamples the final quad");
  assert.equal(high.lighting.directionalIntensity, 3.25);
  assert.equal(high.lighting.fillIntensity, 0.46);
  assert.equal(high.lighting.practicalIntensityScale, 1.08);
  assert.equal(balanced.lighting.extraDirectional, true);
  assert.equal(balanced.lighting.practicalIntensityScale, 0.84);
  // The procedural world's particle counts and canvases are gone.
  for (const profile of [high, balanced]) {
    assert.equal(profile.counts, undefined);
    assert.deepEqual(Object.keys(profile.textures), ["groundSize"]);
    assert.deepEqual(Object.keys(profile.anisotropy), ["max"]);
  }
  // The scene's fixed sky and ground segments come from high alone.
  assert.deepEqual(Object.keys(high.geometry).sort(), [
    "circleSegments",
    "skyHeightSegments",
    "skyWidthSegments",
  ]);
  assert.equal(high.postprocessSettings.contrast, 1.1);
  assert.equal(balanced.postprocessSettings.vignetteStrength, 0.1);
});

test("readWebGLQualityCaps falls back when probing fails and reports parameters when it succeeds", async () => {
  const offline = await loadQuality(createContext());
  const fallback = offline.readWebGLQualityCaps({
    canvas: {
      getContext() {
        throw new Error("nope");
      },
    },
  });
  assert.equal(fallback.maxAnisotropy, 1);
  assert.equal(fallback.maxTextureSize, 0);

  const losing = {
    loseContext() {
      losing.called = true;
    },
  };
  const aniExt = { MAX_TEXTURE_MAX_ANISOTROPY_EXT: "ANI" };
  const glMock = {
    MAX_TEXTURE_SIZE: "MTS",
    getParameter(name) {
      if (name === "MTS") return 8192;
      if (name === "ANI") return 15.5;
      return 0;
    },
    getExtension(name) {
      if (name === "EXT_texture_filter_anisotropic") return aniExt;
      if (name === "WEBGL_lose_context") return losing;
      return null;
    },
  };
  const online = await loadQuality(createContext());
  const caps = online.readWebGLQualityCaps({
    canvas: {
      getContext() {
        return glMock;
      },
    },
  });
  assert.equal(caps.maxTextureSize, 8192);
  assert.equal(caps.maxAnisotropy, 16, "anisotropy is rounded to an integer");
  assert.equal(losing.called, true, "probe context is released after measurement");
});

test("quality governor drops to low under sustained stress and ignores invalid samples", async () => {
  const scene = await loadQuality(createContext());
  const governor = scene.createSceneQualityGovernor({ initialTier: "high" });

  for (let frame = 0; frame < 360; frame += 1) {
    governor.sample(40, frame * 40);
  }
  assert.equal(
    governor.getTier(),
    "low",
    "sustained >20ms frames walk the governor down two tiers",
  );

  assert.equal(governor.sample(-1, 0), null, "negative frame times are ignored");
  assert.equal(governor.sample(Number.NaN, 0), null, "NaN frame times are ignored");
});

function drive(governor, clock, frameMs, count) {
  const changes = [];
  for (let frame = 0; frame < count; frame += 1) {
    clock.now += frameMs;
    const tier = governor.sample(frameMs, clock.now);
    if (tier) changes.push({ tier, at: clock.now });
  }
  return changes;
}

test("quality governor recovers to the initial tier at a 60 Hz display floor", async () => {
  const scene = await loadQuality(createContext());
  for (const [displayMs, label] of [
    [1000 / 60, "60 Hz"],
    [1000 / 120, "120 Hz"],
  ]) {
    const governor = scene.createSceneQualityGovernor({ initialTier: "high" });
    const clock = { now: 0 };
    const [downgrade] = drive(governor, clock, 40, 240);
    assert.equal(downgrade?.tier, "balanced");
    // 16.7 ms can never beat the former fixed 15 ms recovery threshold.
    const changes = drive(governor, clock, displayMs, 2000);
    assert.deepEqual(
      changes.map(({ tier }) => tier),
      ["high"],
      `${label} frames recover exactly once`,
    );
    assert.ok(changes[0].at - downgrade.at >= 10000, "recovery keeps its 10 s delay");
    assert.equal(governor.getTier(), "high");
  }
});

test("quality governor never recovers while frames stay beyond the display floor", async () => {
  const scene = await loadQuality(createContext());
  const governor = scene.createSceneQualityGovernor({ initialTier: "high" });
  const clock = { now: 0 };
  const changes = drive(governor, clock, 40, 3000);
  assert.deepEqual(
    changes.map(({ tier }) => tier),
    ["balanced", "low"],
    "sustained 40 ms stress steps down to the floor without oscillating",
  );
});

// Frame cost follows the governor's current tier, as it does on a device.
function driveCosts(governor, clock, costs, count) {
  const changes = [];
  for (let frame = 0; frame < count; frame += 1) {
    const frameMs = costs[governor.getTier()];
    clock.now += frameMs;
    const tier = governor.sample(frameMs, clock.now);
    if (tier) changes.push({ tier, at: clock.now });
  }
  return changes;
}

test("quality governor never reads a capped or GPU-bound steady rate as headroom", async () => {
  const scene = await loadQuality(createContext());
  for (const [costs, label] of [
    [{ high: 1000 / 30, balanced: 1000 / 30, low: 1000 / 30 }, "30 Hz cap"],
    [{ high: 40, balanced: 28, low: 25 }, "25 ms at low"],
    [{ high: 45, balanced: 28, low: 25 }, "45/28/25 ms"],
    [{ high: 33, balanced: 25, low: 22 }, "33/25/22 ms"],
  ]) {
    const governor = scene.createSceneQualityGovernor({ initialTier: "high" });
    const changes = driveCosts(governor, { now: 0 }, costs, 12000);
    assert.deepEqual(
      changes.map(({ tier }) => tier),
      ["balanced", "low"],
      `${label} steps down once per tier and never climbs back`,
    );
  }
});

test("quality governor backs off and then stops recovering when the heavier tier oscillates", async () => {
  const scene = await loadQuality(createContext());
  const governor = scene.createSceneQualityGovernor({ initialTier: "high" });
  const clock = { now: 0 };
  // Balanced keeps up with a 60 Hz display; high does not.
  const costs = { high: 40, balanced: 1000 / 60, low: 1000 / 60 };
  const changes = driveCosts(governor, clock, costs, 8000);
  assert.deepEqual(
    changes.map(({ tier }) => tier),
    ["balanced", "high", "balanced", "high", "balanced"],
  );
  const firstRecovery = changes[1].at - changes[0].at;
  const secondRecovery = changes[3].at - changes[2].at;
  assert.ok(firstRecovery >= 10000 && firstRecovery < 20000);
  assert.ok(secondRecovery >= 2 * firstRecovery - 100, "one oscillation doubles the wait");
  assert.equal(drive(governor, clock, 1000 / 60, 6000).length, 0, "two oscillations end recovery");
  assert.equal(governor.getTier(), "balanced");
});

test("fixed-tier governor ignores samples entirely", async () => {
  const scene = await loadQuality(createContext());
  const governor = scene.createSceneQualityGovernor({ initialTier: "high", overrideTier: "low" });

  assert.equal(governor.isFixed(), true);
  assert.equal(governor.getTier(), "low");
  for (let frame = 0; frame < 600; frame += 1) {
    governor.sample(5, frame * 16);
  }
  assert.equal(governor.getTier(), "low", "a fixed tier never upgrades");
});

test("governor warmup window skips early over-budget frames before arming the streak", async () => {
  const scene = await loadQuality(createContext());
  const governor = scene.createSceneQualityGovernor({
    initialTier: "high",
    downsampleFrames: 10,
    warmupFrames: 20,
  });

  // First 30 samples (10 downsample + 20 warmup) stay in the warmup window and
  // must not count toward the downgrade streak even though every frame is slow.
  for (let frame = 0; frame < 30; frame += 1) {
    assert.equal(
      governor.sample(40, frame * 40),
      null,
      `warmup frame ${frame} should not trigger a tier change`,
    );
  }
  assert.equal(governor.getTier(), "high", "tier stays pinned to initial during warmup");
});

test("detectSaveData honors Save-Data header and prefers-reduced-data media query", async () => {
  const scene = await loadQuality(createContext());

  assert.equal(scene.detectSaveData({ navigatorInfo: {} }), false);
  assert.equal(
    scene.detectSaveData({ navigatorInfo: { connection: { saveData: true } } }),
    true,
    "connection.saveData === true flips the flag",
  );

  const prefersReduced = await loadQuality(
    createContext({
      matchMedia: (query) => ({
        matches: query === "(prefers-reduced-data: reduce)",
        addEventListener() {},
      }),
    }),
  );
  assert.equal(prefersReduced.detectSaveData({ navigatorInfo: {} }), true);
});

test("selectSceneQualityTier forces low when saveData is set", async () => {
  const scene = await loadQuality(createContext());
  const tier = scene.selectSceneQualityTier({
    controls: { overrideTier: null, requestedTier: "auto", debug: false },
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    saveData: true,
  });
  assert.equal(tier, "low");
});

test("resolveEffectiveDprCap caps every touch-primary device at 1.25", async () => {
  const scene = await loadQuality(createContext());
  const profile = scene.getSceneQualityProfile("high");

  assert.equal(
    scene.resolveEffectiveDprCap(profile, {
      touchPrimary: true,
      navigatorInfo: { hardwareConcurrency: 8 },
      caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    }),
    1.25,
    "flagship touch hardware is capped at 1.25",
  );
  assert.equal(
    scene.resolveEffectiveDprCap(profile, {
      touchPrimary: true,
      navigatorInfo: { hardwareConcurrency: 4 },
      caps: { maxTextureSize: 4096, maxAnisotropy: 4 },
    }),
    1.25,
    "unknown deviceMemory + weaker touch hardware is capped at 1.25",
  );
  assert.equal(
    scene.resolveEffectiveDprCap(profile, {
      touchPrimary: true,
      navigatorInfo: { deviceMemory: 8 },
    }),
    1.25,
    "known deviceMemory is capped at 1.25 too",
  );
  assert.equal(
    scene.resolveEffectiveDprCap(profile, { touchPrimary: false, navigatorInfo: {} }),
    1.5,
    "desktop devices keep the base cap",
  );
  assert.equal(
    scene.resolveEffectiveDprCap(scene.getSceneQualityProfile("balanced"), { touchPrimary: false }),
    1.25,
  );
  assert.equal(
    scene.resolveEffectiveDprCap({ dprCap: 1 }, { touchPrimary: true, navigatorInfo: {} }),
    1,
    "base cap below 1.25 wins",
  );
});

test("getSceneCompositionProfile picks the right profile across device classes", async () => {
  const scene = await loadQuality(createContext());

  // Phone portrait (iPhone 14): 390x844.
  assert.equal(scene.getSceneCompositionProfile({ width: 390, height: 844 }).name, "portraitPhone");
  // Phone landscape (iPhone 14 rotated): 844x390.
  assert.equal(
    scene.getSceneCompositionProfile({ width: 844, height: 390 }).name,
    "landscapePhone",
  );
  // Tablet portrait (iPad): 810x1080.
  assert.equal(
    scene.getSceneCompositionProfile({ width: 810, height: 1080 }).name,
    "tabletPortrait",
  );
  // Tablet landscape (iPad rotated): 1080x810 — wider than compact threshold only
  // for very large tablets, so this falls into compact framing.
  assert.equal(scene.getSceneCompositionProfile({ width: 1080, height: 810 }).name, "compact");
  // Small laptop: 1280x800.
  assert.equal(scene.getSceneCompositionProfile({ width: 1280, height: 800 }).name, "desktop");
  // Desktop: 1920x1080.
  assert.equal(scene.getSceneCompositionProfile({ width: 1920, height: 1080 }).name, "desktop");
});

test("landscapePhone and tabletPortrait profiles carry touch-friendly framing", async () => {
  const scene = await loadQuality(createContext());
  const landscape = scene.getSceneCompositionProfile({ width: 844, height: 390 });
  const tablet = scene.getSceneCompositionProfile({ width: 810, height: 1080 });

  assert.equal(tablet.name, "tabletPortrait");
  assert.ok(
    landscape.camera.heightBase > 21,
    "short landscape framing raises the camera enough to keep the estate composed",
  );
  assert.ok(
    landscape.camera.orbitBase < 65,
    "short landscape framing moves closer instead of shrinking the estate",
  );
});

test("createSceneQualityState exposes the startup tier, its profile and the governor", async () => {
  const context = createContext({ search: "?quality=auto", innerWidth: 1440, innerHeight: 900 });
  const scene = await loadQuality(context);

  const state = scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
  });

  assert.equal(state.initialTier, "high");
  assert.equal(state.getTier(), "high");
  assert.equal(state.getProfile().dprCap, 1.5);
  assert.equal(state.getProfile().postprocessSamples, 4);
  assert.equal(state.getProfile("balanced").dprCap, 1.25);
});

function driveRevealed(state, clock, frameMs, count, profile) {
  const steps = [];
  let current = profile;
  for (let frame = 0; frame < count; frame += 1) {
    clock.now += frameMs;
    const next = state.sampleRevealed({
      frameMs,
      nowMs: clock.now,
      timestamp: clock.now,
      profile: current,
    });
    if (!next) continue;
    current = next;
    steps.push({ tier: next.tier, dprCap: state.resolveDprCap(next), governor: state.getTier() });
  }
  return { steps, profile: current };
}

test("one isolated hitch cannot lower quality, and fixed state ignores sustained pressure", async () => {
  const scene = await loadQuality(createContext());
  const options = {
    navigatorInfo: { hardwareConcurrency: 8 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    viewport: { width: 390, height: 844 },
    touchPrimary: true,
    saveData: false,
  };
  const state = scene.createSceneQualityState(options),
    clock = { now: 0 },
    profile = state.getProfile();
  assert.deepEqual(driveRevealed(state, clock, 1000 / 60, 500, profile).steps, []);
  assert.deepEqual(driveRevealed(state, clock, 250, 1, profile).steps, []);
  assert.deepEqual(
    driveRevealed(state, clock, 1000 / 60, 180, profile).steps,
    [],
    "an outlier ages out before the pressure streak",
  );
  for (const frameMs of [Infinity, NaN, -1]) assert.equal(state.governor.sample(frameMs), null);
  const fixed = scene.createSceneQualityState({ ...options, search: "?quality=balanced" });
  assert.deepEqual(driveRevealed(fixed, { now: 0 }, 80, 2000, fixed.getProfile()).steps, []);
});

test("a proposed resolution step cannot leak into resize before its publication", async () => {
  const scene = await loadQuality(createContext());
  const state = scene.createSceneQualityState({
    navigatorInfo: { hardwareConcurrency: 8 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    viewport: { width: 390, height: 844 },
    touchPrimary: true,
    saveData: false,
  });
  const active = state.getProfile();
  let proposed;
  for (let at = 0; at < 10000 && !proposed; at += 40)
    proposed = state.sampleRevealed({ frameMs: 40, nowMs: at, timestamp: at, profile: active });
  assert.ok(proposed);
  assert.notEqual(proposed, active);
  assert.equal(state.resolveDprCap(proposed), 1);
  assert.equal(state.resolveDprCap(active), 1.25, "resizing still uses the active cap");
  assert.equal(
    state.resolveDprCap(state.getProfile("balanced")),
    1.25,
    "base profiles stay unmodified",
  );
});

test("a revealed scene's low step lowers only the pixel ratio, and recovery restores it", async () => {
  const scene = await loadQuality(createContext());
  const options = {
    navigatorInfo: { hardwareConcurrency: 8 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    saveData: false,
  };
  const phone = scene.createSceneQualityState({
    ...options,
    viewport: { width: 390, height: 844 },
    touchPrimary: true,
  });
  assert.equal(phone.initialTier, "balanced");
  const clock = { now: 0 };
  const start = phone.getProfile();
  assert.equal(phone.resolveDprCap(start), 1.25);

  const pressure = driveRevealed(phone, clock, 40, 600, start);
  assert.deepEqual(pressure.steps, [
    { tier: "balanced", dprCap: 1, governor: "low" },
    { tier: "balanced", dprCap: 0.85, governor: "low" },
  ]);
  assert.equal(pressure.profile.tier, start.tier, "the material profile stays balanced");
  assert.equal(phone.resolveDprCap(start), 1.25, "a queued step cannot alter the active cap");
  assert.equal(phone.resolveDprCap(pressure.profile), 0.85, "a resize keeps the committed relief");

  const recovered = driveRevealed(phone, clock, 1000 / 60, 1200, pressure.profile);
  assert.deepEqual(recovered.steps, [
    { tier: "balanced", dprCap: 1, governor: "low" },
    { tier: "balanced", dprCap: 1.25, governor: "balanced" },
  ]);

  const desktop = scene.createSceneQualityState({
    ...options,
    viewport: { width: 1440, height: 900 },
    touchPrimary: false,
  });
  const sustained = driveRevealed(desktop, { now: 0 }, 40, 900, desktop.getProfile());
  assert.deepEqual(sustained.steps, [
    { tier: "balanced", dprCap: 1.25, governor: "balanced" },
    { tier: "balanced", dprCap: 1, governor: "low" },
    { tier: "balanced", dprCap: 0.85, governor: "low" },
  ]);
  assert.equal(sustained.profile.tier, "balanced", "the revealed visuals never descend to low");
});

test("each shot keeps its own resolution: a heavy shot's step lowers that shot alone", async () => {
  const scene = await loadQuality(createContext());
  const phone = scene.createSceneQualityState({
    navigatorInfo: { hardwareConcurrency: 8 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    viewport: { width: 390, height: 844 },
    touchPrimary: true,
    saveData: false,
  });
  const clock = { now: 0 };
  const start = phone.getProfile();
  const shots = createShotLevels(phone);
  const enter = (key, profile) => shots.enter(key, { nowMs: clock.now, profile });
  // A visit's frames, fed to the governor and to the shot's own count, as index.js does.
  const visit = (frameMs, count, profile) => {
    for (let i = 0; i < count; i += 1) shots.sample(frameMs);
    return driveRevealed(phone, clock, frameMs, count, profile);
  };
  // The shot on screen at the reveal: nothing changes.
  assert.equal(enter("tree:1", start), null);
  // Lantern study under pressure steps down once (1.25 to 1), queued for a cut.
  const heavy = visit(40, 150, start);
  assert.deepEqual(heavy.steps, [{ tier: "balanced", dprCap: 1, governor: "low" }]);
  // A shot not yet seen starts at the level the tour holds (the queued step applies at its
  // cut); Lantern study keeps its step.
  assert.equal(enter("tree:2", start), null);
  assert.deepEqual({ ...shots.levelOf("tree:1") }, { tier: "low", resolutionLevel: 1 });
  // Close-up keeps up at 60 fps for its visit: it climbs a step for its next visit.
  assert.deepEqual(visit(1000 / 60, 600, heavy.profile).steps, []);
  assert.equal(enter("tree:1", heavy.profile), null, "Lantern study keeps its own step");
  assert.deepEqual({ ...shots.levelOf("tree:2") }, { tier: "balanced", resolutionLevel: 0 });
  visit(40, 30, heavy.profile);
  const climbed = enter("tree:2", heavy.profile);
  assert.equal(phone.resolveDprCap(climbed), 1.25, "Close-up back at full resolution");
  // A climb that fails steps back down and holds there: no further climbs for that shot.
  const failed = visit(40, 150, climbed);
  assert.deepEqual(failed.steps, [{ tier: "balanced", dprCap: 1, governor: "low" }]);
  enter("tree:1", failed.profile);
  assert.deepEqual({ ...shots.levelOf("tree:2") }, { tier: "low", resolutionLevel: 1 });
  enter("tree:2", failed.profile);
  visit(1000 / 60, 600, failed.profile);
  enter("tree:1", failed.profile);
  assert.deepEqual(
    { ...shots.levelOf("tree:2") },
    { tier: "low", resolutionLevel: 1 },
    "a failed climb holds",
  );
  // A pinned quality keeps one level everywhere.
  const pinned = scene.createSceneQualityState({
    navigatorInfo: { hardwareConcurrency: 8 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    viewport: { width: 390, height: 844 },
    touchPrimary: true,
    saveData: false,
    search: "?quality=balanced",
  });
  assert.equal(createShotLevels(pinned).enter("tree:1", { profile: pinned.getProfile() }), null);
});

// The holds an iPhone 16 Pro showed in its first round (?stats, 2026-12-28), ms by the frame of their view.
const PHONE_HOLDS = [
  [9, { 0: 50, 1: 25, 5: 26, 11: 23 }],
  [7, {}],
  [6, {}],
  [7, { 0: 168, 18: 52 }],
  [6, { 0: 52 }],
  [6, { 0: 54 }],
  [7, {}],
];
test("a phone's holds at its cuts are no slow card, a run of long frames is, whatever work is told of them", async () => {
  const scene = await loadQuality(createContext()),
    phone = () =>
      scene.createSceneQualityState({
        navigatorInfo: { hardwareConcurrency: 6 },
        caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
        viewport: { width: 402, height: 874 },
        touchPrimary: true,
        saveData: false,
      });
  for (const told of [true, false]) {
    const state = phone(),
      shots = createShotLevels(state);
    let now = 0,
      profile = state.getProfile();
    const frame = (frameMs, worked) => {
      now += frameMs;
      shots.sample(frameMs, worked);
      return state.sampleRevealed({ frameMs, nowMs: now, timestamp: now, profile, worked });
    };
    PHONE_HOLDS.forEach(([seconds, holds], view) => {
      profile = shots.enter(view, { nowMs: now, profile }) ?? profile;
      for (let i = 0; i < seconds * 60; i++)
        assert.equal(frame(holds[i] ?? 1000 / 60, told && i in holds), null, `view ${view}, ${i}`);
      assert.equal(state.resolveDprCap(profile), 1.25);
    });
    // The same phone in a view it cannot draw in time: down within some three seconds, as before.
    shots.enter("heavy", { nowMs: now, profile });
    let count = 0,
      step = null;
    while (!step && count < 200) {
      count++;
      step = frame(25, false);
    }
    assert.ok(count * 25 < 3200, `${count}`);
    assert.equal(state.resolveDprCap(step), 1);
  }
  // Nor can a scene that always has work in hand hide a slow card: at most so many a visit.
  const info = { programs: [], memory: { textures: 0, geometries: 0 } },
    watch = createWorkWatch(info, 5);
  const count = () => {
    let left = 0;
    for (let i = 0; i < 20; i++) {
      info.memory.textures++;
      if (watch.frame()) left++;
    }
    return left;
  };
  assert.equal(watch.frame(), false, "nothing to compare with");
  assert.equal(watch.frame(), false);
  assert.deepEqual([count(), count()], [5, 0]);
  watch.fresh();
  assert.equal(count(), 5);
});

test("a light view climbs all the way where the card says it has the room, and not at all where it has none", async () => {
  const scene = await loadQuality(createContext());
  for (const [room, expected] of [
    [true, { tier: "balanced", resolutionLevel: 0 }],
    [null, { tier: "low", resolutionLevel: 1 }],
    [false, { tier: "low", resolutionLevel: 2 }],
  ]) {
    const state = scene.createSceneQualityState({
        navigatorInfo: { hardwareConcurrency: 6 },
        caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
        viewport: { width: 402, height: 874 },
        touchPrimary: true,
        saveData: false,
      }),
      shots = createShotLevels(state);
    let profile = state.takeLevel(
      { tier: "low", resolutionLevel: 2 },
      { nowMs: 0, profile: state.getProfile() },
    );
    assert.equal(state.resolveDprCap(profile), 0.85);
    shots.enter("light", { profile });
    for (let i = 0; i < 300; i++) shots.sample(1000 / 60);
    shots.enter("other", { profile, room });
    assert.deepEqual({ ...shots.levelOf("light") }, expected);
  }
});

test("a desktop's step from high holds for every shot; below it each shot keeps its own", async () => {
  const scene = await loadQuality(createContext());
  const desktop = scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
    saveData: false,
  });
  const clock = { now: 0 };
  const start = desktop.getProfile();
  assert.equal(desktop.initialTier, "high");
  const shots = createShotLevels(desktop);
  assert.equal(shots.enter("tree:1", { nowMs: 0, profile: start }), null);
  const stepped = driveRevealed(desktop, clock, 40, 150, start);
  assert.deepEqual(stepped.steps, [{ tier: "balanced", dprCap: 1.25, governor: "balanced" }]);
  // The next shot stays balanced (no return to high per shot).
  assert.equal(shots.enter("tree:2", { nowMs: clock.now, profile: stepped.profile }), null);
  assert.equal(desktop.getTier(), "balanced");
});

test("revealed sampling excludes a short upload window after the first frame and each hold", async () => {
  const scene = await loadQuality(createContext());
  const state = scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
    saveData: false,
  });
  const profile = state.getProfile();
  const firstStep = (from, holdAt = null) => {
    for (let timestamp = from; timestamp < from + 20000; timestamp += 40) {
      if (timestamp === holdAt) state.holdSampling();
      if (state.sampleRevealed({ frameMs: 40, nowMs: timestamp, timestamp, profile })) {
        return timestamp - from;
      }
    }
    return null;
  };
  // 750 ms held, then 30 samples, 15 warm-up samples and a 45-frame streak.
  assert.equal(firstStep(0), 760 + 89 * 40);

  const held = scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
    saveData: false,
  });
  let sampled = 0;
  const sample = held.governor.sample;
  held.governor.sample = (...args) => {
    sampled += 1;
    return sample(...args);
  };
  for (let timestamp = 0; timestamp < 6000; timestamp += 40) {
    if (timestamp === 4000) held.holdSampling();
    held.sampleRevealed({ frameMs: 40 + timestamp / 1000, nowMs: timestamp, timestamp, profile });
  }
  // 81 samples before the hold, then 31 after its fresh 750 ms exclusion.
  assert.equal(sampled, 112);
});

test("skipped samples leave the governor untouched for exactly that many frames", async () => {
  const scene = await loadQuality(createContext());
  const state = scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
    saveData: false,
  });
  const profile = state.getProfile();
  const skipped = [];
  const sample = state.governor.sample;
  let sampled = false;
  state.governor.sample = (...args) => {
    sampled = true;
    return sample(...args);
  };
  for (let timestamp = 0; timestamp < 4000; timestamp += 40) {
    // A tour capture drops the intervals its capture, cut and first dissolve frames delay.
    if (timestamp === 3400) state.skipSamples(3);
    sampled = false;
    state.sampleRevealed({ frameMs: 40 + timestamp / 1000, nowMs: timestamp, timestamp, profile });
    if (timestamp >= 760 && !sampled) skipped.push(timestamp);
  }
  assert.deepEqual(skipped, [3400, 3440, 3480]);
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) });

async function loadQualityState() {
  const window = { BabelSite: {}, location: { search: "" }, innerWidth: 1440, innerHeight: 900 };
  const scene = await loadQuality({ window, document: {}, navigator: {} });
  return scene.createSceneQualityState({
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 1440, height: 900 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
    touchPrimary: false,
    saveData: false,
  });
}

test("adaptive quality steps change cost settings without refetching models or terrain maps", async () => {
  const qualityState = await loadQualityState();
  const requests = [],
    restores = [];
  const load =
    (kind) =>
    (url, { signal }) =>
      new Promise((resolve) => requests.push({ kind, url, signal, resolve }));
  const registry = createSceneSubsystemRegistry();
  const architecture = registry.register(
    createArchitectureAssetController({
      loadAsset: load("model"),
      onWatchReady: () => {},
      onTreeReady: () => () => {},
      onRestoreWatch: () => restores.push("watch"),
      onRestoreTree: () => restores.push("tree"),
    }),
  );
  // Mirrors the ground textures subsystem: the film slate's maps.
  const initialProfile = qualityState.getProfile();
  const layers = { profile: initialProfile, anisotropy: 4, createCanvas: canvas, publish() {} };
  const slate = createEarthDetail({
    ...layers,
    preset: "slate",
    loadImage: load("slate"),
    restore: () => restores.push("slate"),
  });
  registry.register({
    applyQuality(profile, context) {
      slate.applyQuality(profile, context);
    },
    dispose() {
      slate.dispose();
    },
  });

  // The scene's startup order: initial quality, film ground, first-frame live gate.
  const assetTier = qualityState.initialTier;
  const devicePixelRatio = 2;
  let profile = null;
  let pixelRatio = null;
  const applyProfile = (next) => {
    profile = next;
    pixelRatio = Math.min(devicePixelRatio, qualityState.resolveDprCap(profile));
    registry.applyQuality(profile, { pixelRatio, assetTier });
  };
  applyProfile(initialProfile);
  assert.equal(pixelRatio, 1.5);
  slate.setActive(true);
  architecture.setQuality(profile, true, { assetTier });
  requests.forEach(({ kind, resolve }) =>
    resolve(kind === "model" ? { scene: new Group() } : { width: 1024, height: 1024, close() {} }),
  );
  await flush();
  await flush();
  const settled = requests.length;
  // The tree's and the lantern's models (the watch has none) and the slate (color,
  // normal, detail, grit, relief).
  assert.equal(settled, 2 + 5);
  restores.length = 0;

  // Mirrors updateSceneFrame after the reveal.
  let now = 0;
  const steps = [];
  const frame = (frameMs) => {
    now += frameMs;
    const next = qualityState.sampleRevealed({ frameMs, nowMs: now, timestamp: now, profile });
    if (next) {
      applyProfile(next);
      steps.push(`${profile.tier}@${pixelRatio}`);
    }
  };
  for (let index = 0; index < 900; index += 1) frame(40);
  for (let index = 0; index < 2400; index += 1) frame(1000 / 60);

  assert.deepEqual(
    steps,
    ["balanced@1.25", "balanced@1", "balanced@0.85", "balanced@1", "balanced@1.25", "high@1.5"],
    "pressure steps down through both resolution rungs; sustained headroom recovers each",
  );
  assert.equal(requests.length, settled, "no model or terrain map is downloaded again");
  assert.ok(requests.every(({ signal }) => !signal.aborted));
  assert.deepEqual(restores, [], "live models and bound maps are never restored away");
  registry.dispose();
});

function createSceneContext({
  search = "",
  navigatorInfo = { deviceMemory: 8, hardwareConcurrency: 8 },
  innerWidth = 390,
  innerHeight = 844,
  localStorage = createStorageMock(),
} = {}) {
  const window = {
    BabelSite: {},
    location: { search },
    innerWidth,
    innerHeight,
    localStorage,
    navigator: navigatorInfo,
    performance: { now: () => 0 },
  };
  const document = {
    createElement() {
      return {
        getContext() {
          return null;
        },
      };
    },
  };
  return {
    window,
    document,
    localStorage,
    navigator: navigatorInfo,
    performance: window.performance,
  };
}

function createStorageMock(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

async function loadSceneQuality(context) {
  const sandbox = vm.createContext({
    window: context.window,
    document: context.document,
    localStorage: context.localStorage,
    navigator: context.navigator,
    performance: context.performance,
    console,
    URLSearchParams,
  });
  for (const file of [tierPath, qualityPath])
    vm.runInContext(await readFile(file, "utf8"), sandbox, { filename: file });
  return context.window.BabelSite.scene;
}

test("quality controls keep capable auto-tier devices on high and expose current balanced defaults", async () => {
  const context = createSceneContext({ search: "?quality=auto&sceneDebug=1" });
  const scene = await loadSceneQuality(context);

  const controls = scene.readSceneQualityControls(context.window.location.search);
  const tier = scene.selectSceneQualityTier({
    controls,
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 6 },
    viewport: { width: 390, height: 844 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
  });
  const balanced = scene.getSceneQualityProfile("balanced");

  assert.equal(controls.debug, true);
  assert.equal(controls.overrideTier, null);
  assert.equal(controls.requestedTier, "auto");
  assert.equal(tier, "high");
  assert.equal(balanced.dprCap, 1.25);
  assert.equal(balanced.textures.groundSize, 768);
  // Balanced draws the moon key's shadow at half high's map size.
  assert.equal(balanced.shadows.enabled, true);
  assert.equal(balanced.shadows.mapSize, 1024);
  assert.equal(scene.getSceneQualityProfile("high").shadows.mapSize, 2048);
});

test("quality overrides and governor transitions are deterministic", async () => {
  const context = createSceneContext({ search: "?quality=low" });
  const scene = await loadSceneQuality(context);

  const controls = scene.readSceneQualityControls(context.window.location.search);
  const forced = scene.selectSceneQualityTier({
    controls,
    navigatorInfo: { deviceMemory: 8, hardwareConcurrency: 8 },
    viewport: { width: 390, height: 844 },
    caps: { maxTextureSize: 8192, maxAnisotropy: 8 },
  });
  // Disable the warmup window for this legacy deterministic trace.
  const governor = scene.createSceneQualityGovernor({ initialTier: "high", warmupFrames: 0 });

  assert.equal(forced, "low");

  for (let frame = 0; frame < 180; frame += 1) {
    governor.sample(21, frame * 16.67);
  }
  assert.equal(governor.getTier(), "balanced");

  for (let frame = 0; frame < 720; frame += 1) {
    const now = 4000 + frame * 16.67;
    governor.sample(10, now);
  }
  assert.equal(governor.getTier(), "high");
});

test("composition profiles reframe portrait phones toward the estate", async () => {
  const context = createSceneContext();
  const scene = await loadSceneQuality(context);

  const portrait = scene.getSceneCompositionProfile({ width: 390, height: 844 });
  const compact = scene.getSceneCompositionProfile({ width: 900, height: 844 });
  const desktop = scene.getSceneCompositionProfile({ width: 1440, height: 900 });

  assert.equal(portrait.name, "portraitPhone");
  assert.equal(compact.name, "compact");
  assert.equal(desktop.name, "desktop");
  assert.ok(portrait.camera.fov >= compact.camera.fov);
  assert.ok(portrait.camera.orbitBase < compact.camera.orbitBase);
  assert.ok(portrait.camera.orbitBase > desktop.camera.orbitBase);
  assert.ok(portrait.camera.lookAtBase > desktop.camera.lookAtBase);
  assert.ok(portrait.sceneOffsetY > compact.sceneOffsetY);
});

test("a laptop's or tablet's own GPU takes the lean path", async () => {
  const scene = await loadQuality(createContext());
  const caps = { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "integrated" };
  const controls = scene.readSceneQualityControls("");
  const navigatorInfo = { deviceMemory: 8, hardwareConcurrency: 16 };
  const viewport = { width: 1536, height: 864 };
  for (const [gpuClass, touchPrimary, tier] of [
    ["integrated", false, "balanced"],
    ["apple", false, "balanced"],
    ["discrete", false, "high"],
    ["unknown", false, "balanced"],
    ["integrated", true, "balanced"],
    ["apple", true, "high"],
    ["discrete", true, "high"],
    ["unknown", true, "balanced"],
  ])
    assert.equal(
      scene.selectSceneQualityTier({
        controls,
        navigatorInfo,
        viewport,
        caps: { ...caps, gpuClass },
        touchPrimary,
      }),
      tier,
      `${gpuClass}${touchPrimary ? ", touch" : ""}`,
    );
  const state = scene.createSceneQualityState({
    caps,
    touchPrimary: false,
    viewport,
    navigatorInfo,
  });
  assert.equal(state.lean, true);
  assert.equal(state.initialTier, "balanced");
  const profile = state.getProfile();
  assert.equal(profile.lean, true, "the scene's owners read the lean cuts from the profile");
  assert.equal(profile.dprCap, 1);
  // Its resolution steps go further than the others' (0.85, 0.7, then 0.6).
  const caps1 = [];
  for (let step = state.stepDown({ profile }); step; step = state.stepDown({ profile: step }))
    caps1.push(step.dprCap);
  assert.deepEqual(caps1, [0.85, 0.7, 0.6]);
  // A Mac (Safari names every Apple GPU alike) is lean; an iPad with the same name, and
  // every phone, keeps the touch path; a touch laptop or an Android tablet is lean.
  const tablet = { width: 1024, height: 1366 };
  const phone = { width: 412, height: 915 };
  for (const [what, gpuClass, touchPrimary, size, lean, startup] of [
    ["Mac", "apple", false, viewport, true, "balanced"],
    ["iPad", "apple", true, tablet, false, "high"],
    ["iPhone", "apple", true, { width: 390, height: 844 }, false, "balanced"],
    ["Android phone", "integrated", true, phone, false, "balanced"],
    ["Android tablet", "integrated", true, tablet, true, "balanced"],
    ["touch laptop", "integrated", true, viewport, true, "balanced"],
    ["touch laptop with a card", "discrete", true, viewport, false, "high"],
    ["unnamed GPU", "unknown", false, viewport, false, "balanced"],
  ]) {
    const each = scene.createSceneQualityState({
      caps: { ...caps, gpuClass },
      touchPrimary,
      viewport: size,
      navigatorInfo,
    });
    assert.equal(each.lean, lean, what);
    assert.equal(each.initialTier, startup, what);
  }
  // The lean path never lifts a touch device over the gates that keep its title card.
  for (const limit of [
    { navigatorInfo: { deviceMemory: 2, hardwareConcurrency: 8 } },
    { saveData: true },
    { caps: { ...caps, maxTextureSize: 2048 } },
  ])
    assert.equal(
      scene.createSceneQualityState({
        caps,
        touchPrimary: true,
        viewport: tablet,
        navigatorInfo,
        ...limit,
      }).initialTier,
      "low",
      JSON.stringify(limit),
    );
  const forced = scene.createSceneQualityState({
    caps,
    touchPrimary: false,
    viewport,
    navigatorInfo,
    search: "?quality=high",
  });
  assert.equal(forced.lean, false, "an explicit tier wins");
  assert.equal(forced.initialTier, "high");
});

test("pixel budgets bound the lean path and high's drawn area, never below DPR 0.5", async () => {
  const scene = await loadQuality(createContext());
  const state = scene.createSceneQualityState({
    caps: { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "integrated" },
    touchPrimary: false,
    viewport: { width: 1536, height: 864 },
  });
  const lean = state.getProfile();
  assert.equal(lean.pixelBudget, 2.1e6);
  assert.equal(
    state.resolveDprCap(lean, { width: 1536, height: 864 }),
    1,
    "a laptop's window fits",
  );
  const wide = state.resolveDprCap(lean, { width: 2560, height: 1440 });
  assert.ok(Math.abs(2560 * 1440 * wide * wide - 2.1e6) < 1, "a large monitor draws its budget");
  assert.equal(state.resolveDprCap(lean, { width: 7680, height: 4320 }), 0.5);
  const high = scene.getSceneQualityProfile("high");
  assert.equal(scene.resolveEffectiveDprCap(high, { viewport: { width: 1440, height: 900 } }), 1.5);
  const fourK = scene.resolveEffectiveDprCap(high, { viewport: { width: 3840, height: 2160 } });
  assert.ok(Math.abs(3840 * 2160 * fourK * fourK - 3.7e6) < 1, "4K never shades 8 MP on high");
  assert.equal(
    scene.resolveEffectiveDprCap(scene.getSceneQualityProfile("balanced"), {
      viewport: { width: 3840, height: 2160 },
    }),
    1.25,
    "balanced off the lean path keeps its cap",
  );
});

test("no governor step raises the drawn resolution, even where high's budget held it down", async () => {
  const scene = await loadQuality(createContext());
  const viewport = { width: 2560, height: 1440 };
  const state = scene.createSceneQualityState({
    caps: { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "discrete" },
    touchPrimary: false,
    viewport,
  });
  let profile = state.getProfile();
  assert.equal(profile.tier, "high");
  // A 4K monitor at 150%: high draws its 3.7 MP budget, under its 1.5 cap.
  let ratio = state.resolveDprCap(profile, viewport);
  assert.ok(ratio < 1.25, `high draws at ${ratio}`);
  const taken = [];
  for (let step = state.stepDown({ profile }); step; step = state.stepDown({ profile })) {
    const next = state.resolveDprCap(step, viewport);
    assert.ok(next <= ratio, `${step.tier}@${step.dprCap} draws ${next} after ${ratio}`);
    [profile, ratio] = [step, next];
    taken.push(step.tier);
  }
  assert.deepEqual(taken, ["balanced", "balanced", "balanced"]);
});

test("the opening's hidden step goes one governor step at a time and stops at the floor", async () => {
  const scene = await loadQuality(createContext());
  const state = scene.createSceneQualityState({
    caps: { maxTextureSize: 8192, maxAnisotropy: 16, gpuClass: "discrete" },
    touchPrimary: false,
    viewport: { width: 1440, height: 900 },
  });
  let profile = state.getProfile();
  assert.equal(profile.tier, "high");
  const taken = [];
  for (let step = state.stepDown({ profile }); step; step = state.stepDown({ profile })) {
    profile = step;
    taken.push(`${step.tier}@${step.dprCap}`);
  }
  assert.deepEqual(taken, ["balanced@1.25", "balanced@1", "balanced@0.85"]);
  const fixed = scene.createSceneQualityState({
    caps: { maxTextureSize: 8192, maxAnisotropy: 16 },
    touchPrimary: false,
    search: "?quality=high",
  });
  assert.equal(fixed.stepDown({ profile: fixed.getProfile() }), null, "a fixed tier never steps");
});
