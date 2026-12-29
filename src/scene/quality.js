// The scene's quality: tier profiles, viewport composition, the adaptive
// governor and the quality state the scene samples.
//
// The startup tier's choice is the UI bundle's (shared/quality-tier.js), which
// always runs before main.js loads this bundle; its functions are read here.
(() => {
  const site = (window.BabelSite = window.BabelSite || {});
  const scene = (site.scene = site.scene || {});
  const {
    SCENE_QUALITY_TIERS: TIER_ORDER,
    detectSaveData,
    detectTouchPrimary,
    isLean,
    normalizeTier,
    readSceneQualityControls,
    selectSceneQualityTier,
  } = scene;

  const CAMERA_COMPOSITION = {
    fov: 48.52,
    heightBase: 21.9,
    heightScrollDelta: 0.9,
    lookAtBase: 11.68,
    lookAtScrollDelta: 2.1,
    orbitBase: 65.8,
    orbitScale: 1.14,
    orbitScrollDelta: 2.4,
    orbitTrim: 0.144,
  };
  const SCENE_COMPOSITION_PROFILES = {
    compact: {
      camera: { ...CAMERA_COMPOSITION, orbitBase: 74.8 },
      name: "compact",
      sceneOffsetY: -7.5,
    },
    desktop: {
      camera: CAMERA_COMPOSITION,
      name: "desktop",
      sceneOffsetY: -7.5,
    },
    portraitPhone: {
      camera: {
        ...CAMERA_COMPOSITION,
        fov: 50.32,
        heightBase: 19.8,
        heightScrollDelta: 0.5,
        lookAtBase: 12.44,
        lookAtScrollDelta: 1.55,
        orbitBase: 72.3,
        orbitScale: 1.08,
        orbitScrollDelta: 1.7,
        orbitTrim: 0.124,
      },
      name: "portraitPhone",
      sceneOffsetY: -6.8,
    },
    landscapePhone: {
      camera: {
        ...CAMERA_COMPOSITION,
        fov: 55.8,
        heightBase: 22.4,
        heightScrollDelta: 0.4,
        lookAtBase: 10.8,
        lookAtScrollDelta: 1.3,
        orbitBase: 63.2,
        orbitScale: 1.1,
        orbitScrollDelta: 1.9,
      },
      name: "landscapePhone",
      sceneOffsetY: -7.2,
    },
    tabletPortrait: {
      camera: {
        ...CAMERA_COMPOSITION,
        heightBase: 21.2,
        heightScrollDelta: 0.7,
        lookAtBase: 12.38,
        lookAtScrollDelta: 1.85,
        orbitBase: 71.8,
        orbitScale: 1.12,
        orbitScrollDelta: 2.1,
        orbitTrim: 0.134,
      },
      name: "tabletPortrait",
      sceneOffsetY: -7.2,
    },
  };
  // dprCap bounds the canvas and every composer target, so fragment cost grows
  // with its square; postprocessSamples multisamples those targets on WebGL2.
  const SCENE_QUALITY_PROFILES = {
    high: {
      dprCap: 1.5,
      anisotropy: { max: 8 },
      textures: {
        groundSize: 1024,
      },
      // The scene's fixed sky and ground segments, read from high alone (index.js).
      geometry: {
        skyWidthSegments: 24,
        skyHeightSegments: 14,
        circleSegments: 88,
      },
      shadows: {
        enabled: true,
        mapSize: 2048,
      },
      postprocessGrading: true,
      postprocessBloom: true,
      postprocessVignette: true,
      postprocessGrain: true,
      postprocessSamples: 4,
      postprocessSettings: {
        bloomStrength: 0.2,
        celMix: 0.24,
        contrast: 1.1,
        grainStrength: 0.018,
        highlightWarmMix: 0.2,
        shadowCoolMix: 0.34,
        vignetteStrength: 0.12,
      },
      lighting: {
        fogNear: 66,
        fogFar: 154,
        ambientIntensity: 0.2,
        hemisphereIntensity: 0.62,
        directionalIntensity: 3.25,
        fillIntensity: 0.46,
        extraDirectional: true,
        practicalIntensityScale: 1.08,
      },
    },
    balanced: {
      dprCap: 1.25,
      anisotropy: { max: 6 },
      textures: {
        groundSize: 768,
      },
      // Mobile and slow-CPU desktops land here. The moon key's shadow map is
      // half high's size: the scene's casters hold still, so it redraws only
      // on a cut or a change (rendering.js setStaticShadows), and each frame
      // pays only its lookups.
      shadows: {
        enabled: true,
        mapSize: 1024,
      },
      postprocessGrading: true,
      postprocessBloom: false,
      postprocessVignette: true,
      postprocessGrain: true,
      postprocessSamples: 0,
      postprocessSettings: {
        bloomStrength: 0,
        celMix: 0.24,
        contrast: 1.08,
        grainStrength: 0.016,
        highlightWarmMix: 0.18,
        shadowCoolMix: 0.3,
        vignetteStrength: 0.1,
      },
      lighting: {
        fogNear: 64,
        fogFar: 150,
        ambientIntensity: 0.22,
        hemisphereIntensity: 0.66,
        directionalIntensity: 2.95,
        fillIntensity: 0.28,
        extraDirectional: true,
        practicalIntensityScale: 0.84,
      },
    },
  };

  // The lean path (a laptop's or tablet's own GPU, quality-tier.js isLean(); the owner's call of 2026-10-27:
  // "colour and motion before quality"): balanced's materials at DPR 1 with its own cuts
  // (profile.lean, read by the scene's owners), at most LEAN_PIXELS drawn pixels, and
  // resolution steps down to LEAN_STEPS' last. High draws at most HIGH_PIXELS, so a 4K
  // monitor never shades eight million multisampled pixels.
  const LEAN_PIXELS = 2.1e6;
  const HIGH_PIXELS = 3.7e6;
  const LEAN_STEPS = Object.freeze([0.85, 0.7, 0.6]);
  const STEPS = Object.freeze([1, 0.85]);

  // The scene never renders the low tier: main.js and the scene keep the
  // static title card there, and a revealed scene's low step only lowers the
  // pixel ratio (createSceneQualityState). A low request reads balanced.
  function cloneProfile(tier, lean = false) {
    const name = tier === "low" ? "balanced" : tier;
    const profile = SCENE_QUALITY_PROFILES[name] || SCENE_QUALITY_PROFILES.high;
    const isLean = lean && name === "balanced";
    return {
      tier: name,
      lean: isLean,
      dprCap: isLean ? 1 : profile.dprCap,
      pixelBudget: isLean ? LEAN_PIXELS : name === "high" ? HIGH_PIXELS : 0,
      anisotropy: { ...profile.anisotropy },
      textures: { ...profile.textures },
      geometry: { ...profile.geometry },
      shadows: { ...profile.shadows },
      postprocessGrading: profile.postprocessGrading,
      postprocessBloom: profile.postprocessBloom,
      postprocessVignette: profile.postprocessVignette,
      postprocessGrain: profile.postprocessGrain,
      postprocessSamples: profile.postprocessSamples,
      postprocessSettings: { ...profile.postprocessSettings },
      lighting: { ...profile.lighting },
    };
  }

  function cloneCompositionProfile(name) {
    const profile = SCENE_COMPOSITION_PROFILES[name] || SCENE_COMPOSITION_PROFILES.desktop;
    return {
      camera: { ...profile.camera },
      name: profile.name,
      sceneOffsetY: profile.sceneOffsetY,
    };
  }

  // The scene's own probe, for limits the cached probe could not read
  // (createSceneQualityState without caps).
  function readWebGLQualityCaps({ canvas } = {}) {
    const fallback = { maxAnisotropy: 1, maxTextureSize: 0 };
    const probeCanvas = canvas || document.createElement("canvas");
    if (!probeCanvas || typeof probeCanvas.getContext !== "function") return fallback;

    let gl = null;
    try {
      gl =
        probeCanvas.getContext("webgl", { powerPreference: "default" }) ||
        probeCanvas.getContext("experimental-webgl");
    } catch (_err) {
      gl = null;
    }

    if (!gl) return fallback;

    let maxTextureSize = 0;
    let maxAnisotropy = 1;
    try {
      maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
    } catch (_err) {
      maxTextureSize = 0;
    }

    try {
      const ext =
        gl.getExtension("EXT_texture_filter_anisotropic") ||
        gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic") ||
        gl.getExtension("MOZ_EXT_texture_filter_anisotropic");
      if (ext) {
        maxAnisotropy = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1;
      }
    } catch (_err) {
      maxAnisotropy = 1;
    }

    try {
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose && typeof lose.loseContext === "function") {
        lose.loseContext();
      }
    } catch (_err) {
      // Ignore cleanup failures from probe contexts.
    }

    return {
      maxAnisotropy: Math.max(1, Math.round(maxAnisotropy || 1)),
      maxTextureSize,
    };
  }

  // Every composer target renders at this ratio, so fragment work grows with
  // its square: uncapped, a 3x phone would shade nine pixels per CSS pixel.
  // Apple hides deviceMemory, so phones can't be classified by memory; touch-
  // primary devices stop at 1.25 on every tier instead.
  function resolveEffectiveDprCap(profile, { touchPrimary = false, viewport = null } = {}) {
    const baseCap = profile && typeof profile.dprCap === "number" ? profile.dprCap : 1;
    const cap = touchPrimary ? Math.min(baseCap, 1.25) : baseCap;
    const area = (viewport?.width || 0) * (viewport?.height || 0);
    // The pixel budget bounds the drawn area, never below DPR 0.5.
    if (!(profile?.pixelBudget > 0) || area <= 0) return cap;
    return Math.min(cap, Math.max(0.5, Math.sqrt(profile.pixelBudget / area)));
  }

  function indexForTier(tier) {
    return Math.max(0, TIER_ORDER.indexOf(normalizeTier(tier, "high")));
  }

  function nextLowerTier(tier) {
    return TIER_ORDER[Math.max(0, indexForTier(tier) - 1)];
  }

  function nextHigherTier(tier, ceilingTier) {
    const current = indexForTier(tier);
    const ceiling = indexForTier(ceilingTier);
    return TIER_ORDER[Math.min(ceiling, current + 1)];
  }

  const ascending = (left, right) => left - right;
  // A 60 Hz display interval plus rAF jitter.
  const DISPLAY_FLOOR_MAX_MS = 17.5;
  // Frames after a resize, resume, context restore, pause release or asset
  // commit carry uploads and shader compiles, so they are not sampled.
  const SAMPLE_HOLD_MS = 750;
  // The most one frame counts for: over the slow line many times over, so a run of long frames
  // reads as before, while a single one (a file parsed, a program linked) cannot fill a window.
  const SAMPLE_MOST_MS = 50;

  function createSceneQualityGovernor({
    initialTier = "high",
    overrideTier = null,
    downsampleFrames = 60,
    warmupFrames = 60,
    recoveryFrames = 300,
    recoveryDelayMs = 10000,
    maxOscillations = 2,
    downgradeFrames = 120,
    resolutionSteps = 1,
  } = {}) {
    const stableInitialTier = normalizeTier(initialTier, "high");
    const fixedTier = normalizeTier(overrideTier, null);
    let currentTier = fixedTier || stableInitialTier;
    let resolutionLevel = 0;
    let highFrameStreak = 0;
    let recoveryFrameStreak = 0;
    let lastChangeMs = 0;
    let sampleCount = 0;
    let recovered = false;
    let oscillations = 0;
    const samples = [];
    const sortedSamples = [];
    let sampleSum = 0;

    function resetCounters() {
      highFrameStreak = 0;
      recoveryFrameStreak = 0;
    }

    // Samples are display intervals, not render cost, so a 60 Hz panel never
    // beats a fixed 15 ms. The window's 10th percentile is the display's own
    // interval only while frames keep up with it; under steady load it is the
    // load. Recovery counts only at a 60 Hz or faster floor: a slower one is a
    // capped or GPU-bound rate, which never shows that the heavier tier fits.
    // The threshold stays under the 20 ms downgrade line, so a tier under
    // pressure never climbs.
    function recoveryThreshold() {
      sortedSamples.length = 0;
      for (const value of samples) sortedSamples.push(value);
      sortedSamples.sort(ascending);
      const floor = Math.max(6, sortedSamples[Math.floor((sortedSamples.length - 1) * 0.1)]);
      return floor <= DISPLAY_FLOOR_MAX_MS ? Math.max(15, 1.1 * floor) : 0;
    }

    // One step down, as a sustained slow streak takes it: a tier, or below balanced a
    // resolution level. Returns the new tier, or null at the floor.
    function stepDown(nowMs) {
      if (currentTier === "low" && resolutionLevel >= resolutionSteps) return null;
      if (currentTier === "low") resolutionLevel++;
      else {
        currentTier = nextLowerTier(currentTier);
        resolutionLevel = currentTier === "low" ? 1 : 0;
      }
      if (recovered) oscillations += 1;
      recovered = false;
      lastChangeMs = nowMs;
      resetCounters();
      return currentTier;
    }

    return {
      // The opening's own measure of hidden frames asks for a step before the reveal.
      stepDown(nowMs = 0) {
        return fixedTier ? null : stepDown(nowMs);
      },
      getTier() {
        return currentTier;
      },
      getResolutionLevel() {
        return resolutionLevel;
      },
      // Where the governor stands: its tier and, below balanced, its resolution step.
      getLevel() {
        return { tier: currentTier, resolutionLevel };
      },
      // Moves to a level a shot has kept (shot-levels.js), starting its window afresh: the
      // new shot's frames are its own, after a warm-up. Climbing back is then the shots'
      // own (one step after a visit that kept up), so the governor's recovery stops.
      setLevel({ tier, resolutionLevel: level }, nowMs = 0) {
        if (fixedTier) return;
        oscillations = maxOscillations;
        currentTier = normalizeTier(tier, currentTier);
        resolutionLevel = Math.max(0, Math.min(resolutionSteps, Math.floor(level) || 0));
        samples.length = 0;
        sampleSum = 0;
        sampleCount = 0;
        lastChangeMs = nowMs;
        resetCounters();
      },
      isFixed() {
        return Boolean(fixedTier);
      },
      sample(frameTimeMs, nowMs = 0) {
        if (!Number.isFinite(frameTimeMs) || frameTimeMs < 0) return null;

        const counted = Math.min(frameTimeMs, SAMPLE_MOST_MS);
        samples.push(counted);
        sampleSum += counted;
        sampleCount += 1;
        if (samples.length > downsampleFrames) {
          sampleSum -= samples.shift();
        }

        if (fixedTier || samples.length < downsampleFrames) {
          return null;
        }

        // Skip streak accumulation during warmup: three.js startup, texture
        // uploads, and first-frame shader compilation all front-load frame
        // cost. Counting that window against the tier causes a visible
        // cold-start downgrade within the first second on phones.
        if (sampleCount <= downsampleFrames + warmupFrames) {
          return null;
        }

        const average = sampleSum / samples.length;
        // Each recovery that is followed by another downgrade doubles the
        // next recovery's streak and delay; after maxOscillations it stops.
        const backoff = 2 ** oscillations;
        const canRecover = currentTier !== stableInitialTier && oscillations < maxOscillations;

        highFrameStreak = average > 20 ? highFrameStreak + 1 : 0;
        recoveryFrameStreak =
          canRecover && average <= recoveryThreshold() ? recoveryFrameStreak + 1 : 0;

        if (highFrameStreak >= downgradeFrames) {
          const stepped = stepDown(nowMs);
          if (stepped) return stepped;
        }

        if (
          recoveryFrameStreak >= recoveryFrames * backoff &&
          nowMs - lastChangeMs >= recoveryDelayMs * backoff
        ) {
          if (currentTier === "low" && resolutionLevel > 1) resolutionLevel--;
          else {
            currentTier = nextHigherTier(currentTier, stableInitialTier);
            resolutionLevel = 0;
          }
          recovered = true;
          lastChangeMs = nowMs;
          resetCounters();
          return currentTier;
        }

        return null;
      },
    };
  }

  function createSceneQualityState({
    navigatorInfo = navigator,
    search = window.location?.search || "",
    viewport = { width: window.innerWidth, height: window.innerHeight },
    caps = null,
    touchPrimary = detectTouchPrimary(),
    saveData = detectSaveData({ navigatorInfo }),
  } = {}) {
    const controls = readSceneQualityControls(search);
    const resolvedCaps = caps || readWebGLQualityCaps();
    const initialTier = selectSceneQualityTier({
      controls,
      navigatorInfo,
      viewport,
      caps: resolvedCaps,
      touchPrimary,
      saveData,
    });
    const lean = isLean({ controls, caps: resolvedCaps, touchPrimary, viewport });
    const steps = lean ? LEAN_STEPS : STEPS;
    const governor = createSceneQualityGovernor({
      initialTier,
      overrideTier: controls.overrideTier,
      downsampleFrames: 30,
      warmupFrames: 15,
      downgradeFrames: 45,
      resolutionSteps: steps.length,
    });
    // A governor tier as a profile; below balanced, the current profile at its step's cap.
    // A tier keeps the pixel budget it steps from, so a large viewport's balanced never
    // draws more pixels than its high did.
    const stepProfile = (nextTier, profile) => {
      if (nextTier === "low")
        return {
          ...profile,
          dprCap: steps[Math.min(steps.length, governor.getResolutionLevel()) - 1],
        };
      const next = cloneProfile(nextTier, lean);
      next.pixelBudget ||= profile?.pixelBudget ?? 0;
      return next;
    };
    // A revealed scene never steps its visuals down to low. The governor's low
    // steps preserve material settings and request each step's cap in turn (STEPS: DPR 1,
    // then 0.85; the lean path's LEAN_STEPS: 0.85, 0.7, then 0.6).
    let sampleResumeAt = null;
    let skippedSamples = 0;
    return {
      caps: resolvedCaps,
      controls,
      governor,
      initialTier,
      lean,
      touchPrimary,
      getProfile(tier = governor.getTier()) {
        return cloneProfile(tier, lean);
      },
      getTier() {
        return governor.getTier();
      },
      resolveDprCap(profile, viewport = { width: window.innerWidth, height: window.innerHeight }) {
        return resolveEffectiveDprCap(profile, { touchPrimary, viewport });
      },
      // One step down now, for the hidden opening's slow frames: the profile to apply,
      // or null at the floor.
      stepDown({ nowMs = 0, profile }) {
        const nextTier = governor.stepDown(nowMs);
        return nextTier ? stepProfile(nextTier, profile) : null;
      },
      // Takes a level a shot has kept (shot-levels.js) now: the profile to apply at this cut.
      takeLevel(level, { nowMs = 0, profile } = {}) {
        governor.setLevel(level, nowMs);
        sampleResumeAt = null;
        return stepProfile(level.tier, profile);
      },
      // Skips samples for SAMPLE_HOLD_MS from the next sampled frame.
      holdSampling() {
        sampleResumeAt = null;
      },
      // Drops the next count revealed samples: a tour crossfade's capture, cut
      // and first dissolve frames carry one-off work, not frame pressure.
      skipSamples(count) {
        skippedSamples = Math.max(skippedSamples, Math.floor(count) || 0);
      },
      // Samples the revealed scene. timestamp is the rAF clock the hold runs
      // on; nowMs is the scene clock the governor's delays run on. Returns the
      // profile to publish on a cut, with its requested cap carried on the
      // profile itself, else null. `worked` frames carried one-time work (runtime.js createWorkWatch())
      // and are left out.
      sampleRevealed({ frameMs, nowMs, timestamp, profile, worked = false }) {
        sampleResumeAt ??= timestamp + SAMPLE_HOLD_MS;
        if (timestamp < sampleResumeAt) return null;
        if (skippedSamples > 0) {
          skippedSamples -= 1;
          return null;
        }
        if (worked) return null;
        const nextTier = governor.sample(frameMs, nowMs);
        if (!nextTier) return null;
        // The requested cap travels with the queued profile. Until its cut,
        // resizing keeps the active profile's cap rather than leaking a step.
        return stepProfile(nextTier, profile);
      },
    };
  }

  function getSceneCompositionProfile({
    width = window.innerWidth,
    height = window.innerHeight,
  } = {}) {
    const safeWidth = Math.max(1, width || 0);
    const safeHeight = Math.max(1, height || 0);
    const isPortrait = safeHeight > safeWidth;
    const isPortraitPhone = safeWidth <= 760 && isPortrait && safeHeight / safeWidth >= 1.15;
    // Short-height landscape viewports are dominated by rotated phones. Cap
    // at 1000px wide to keep small laptops out of this bucket.
    const isLandscapePhone = !isPortrait && safeHeight <= 500 && safeWidth <= 1000;
    // Tablet portrait: wider than a phone but still narrower than a small
    // laptop, held in portrait. Uses a touch-friendly frame without the
    // compact-desktop camera pullback.
    const isTabletPortrait = isPortrait && safeWidth > 760 && safeWidth <= 1024;

    if (isPortraitPhone) return cloneCompositionProfile("portraitPhone");
    if (isLandscapePhone) return cloneCompositionProfile("landscapePhone");
    if (isTabletPortrait) return cloneCompositionProfile("tabletPortrait");
    if (safeWidth < 1100) return cloneCompositionProfile("compact");
    return cloneCompositionProfile("desktop");
  }

  scene.createSceneQualityGovernor = createSceneQualityGovernor;
  scene.createSceneQualityState = createSceneQualityState;
  scene.getSceneCompositionProfile = getSceneCompositionProfile;
  scene.resolveEffectiveDprCap = resolveEffectiveDprCap;
  scene.getSceneQualityProfile = function getSceneQualityProfile(tier) {
    return cloneProfile(normalizeTier(tier, "high"));
  };
  scene.readWebGLQualityCaps = readWebGLQualityCaps;
})();
