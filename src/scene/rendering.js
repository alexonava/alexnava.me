import {
  AmbientLight,
  BackSide,
  ColorManagement,
  DirectionalLight,
  Fog,
  FrontSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshDepthMaterial,
  NoToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  RGBADepthPacking,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from "three";
import { createNightEnvironment } from "./night-environment.js";
import { FILM_LIGHT, SHOT_KEY, SHOT_ROAD, SUN_KEY } from "./film-light.js";
import { createPostprocessPipeline } from "./postprocess.js";
import { disposeSceneRuntimeResources } from "./runtime.js";
import { compilePrograms, linkedPrograms } from "./shader-programs.js";

// The longest the title card stands for what a lost context emptied (refill()).
const REFILL_MS = 2000;
// `bloom`, `lean`, `samples`: whether any profile it takes can bloom, whether this device takes the
// lean path, and its samples a pixel (postprocess.js): all the startup's, fixed for the visit.
export function createSceneRendering({
  bloom,
  container,
  debugShaders = false,
  height,
  lean,
  lighting,
  onContextLost,
  onContextRestored,
  onInvalidate,
  profile,
  samples,
  width,
  world,
  createPipeline = createPostprocessPipeline,
  createRenderer = (options) => new WebGLRenderer(options),
  disposeResources = disposeSceneRuntimeResources,
}) {
  if (ColorManagement) ColorManagement.enabled = false;

  const homeScene = new Scene();
  homeScene.fog = new Fog(lighting.fogColor, lighting.fogNear, lighting.fogFar);

  const camera = new PerspectiveCamera(
    world.CAMERA_FOV,
    width / height,
    world.CAMERA_NEAR,
    world.CAMERA_FAR,
  );
  // The scene renders into the composer's targets, so default-framebuffer MSAA
  // would only smooth the final quad; the pipeline multisamples on high. The
  // ambient scene does not need a discrete GPU.
  const renderer = createRenderer({
    alpha: true,
    antialias: false,
    powerPreference: "default",
  });
  // r160 enables synchronous shader diagnostic queries by default. Keep them
  // for explicit scene debugging; normal visits do not flush the GPU queue to
  // read successful program/shader logs on every program's first use.
  if (renderer.debug) renderer.debug.checkShaderErrors = debugShaders;
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer._useLegacyLights = true;
  // PCF soft filters a fixed bilinear 3x3 texel footprint: in r160 it ignores
  // shadow.radius (only PCFShadowMap and VSM read it), so the shadow map's texel
  // size alone sets how soft an edge falls.
  renderer.shadowMap.type = PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const postprocessPipeline = createPipeline(renderer, homeScene, camera, profile, {
    bloom,
    lean,
    onInvalidate,
    samples,
  });
  const composer = postprocessPipeline.composer;

  const handleContextLost = (event) => {
    event?.preventDefault?.();
    compileGeneration += 1;
    // The kept crossfade frame and the linked programs go with the context.
    postprocessPipeline.cancelTransition?.();
    postprocessPipeline.invalidatePrograms?.({ contextLost: true });
    environment.contextLost();
    homeScene.environment = null;
    sunLight.shadow.map?.dispose();
    sunLight.shadow.map = null;
    sunLight.shadow.mapPass?.dispose();
    sunLight.shadow.mapPass = null;
    onContextLost?.(event);
  };
  const handleContextRestored = (event) => {
    // A restored context has an empty shadow map, even when its casters are static,
    // and an empty environment target: the sky is drawn into it again, also with
    // the film off, so the film's next start finds it whole.
    sunLight.shadow.needsUpdate = true;
    const restored = environment.restore();
    if (filmLighting) homeScene.environment = restored;
    onContextRestored?.(event);
  };
  renderer.domElement?.addEventListener?.("webglcontextlost", handleContextLost);
  renderer.domElement?.addEventListener?.("webglcontextrestored", handleContextRestored);

  const ambientLight = new AmbientLight(lighting.ambientColor, lighting.ambientIntensity);
  const hemisphereLight = new HemisphereLight(
    lighting.hemisphereSkyColor,
    lighting.hemisphereGroundColor,
    lighting.hemisphereIntensity,
  );
  const sunLight = new DirectionalLight(lighting.directionalColor, lighting.directionalIntensity);
  const fillLight = new DirectionalLight(
    lighting.fillColor ?? 0x596b9c,
    lighting.fillIntensity ?? 0.58,
  );
  sunLight.position.set(
    lighting.directionalPosition.x,
    lighting.directionalPosition.y,
    lighting.directionalPosition.z,
  );
  sunLight.shadow.camera.left = -world.SHADOW_CAMERA_HALF_EXTENT;
  sunLight.shadow.camera.right = world.SHADOW_CAMERA_HALF_EXTENT;
  sunLight.shadow.camera.top = world.SHADOW_CAMERA_HALF_EXTENT;
  sunLight.shadow.camera.bottom = -world.SHADOW_CAMERA_HALF_EXTENT;
  sunLight.shadow.camera.near = world.SHADOW_CAMERA_NEAR;
  sunLight.shadow.camera.far = world.SHADOW_CAMERA_FAR;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.028;
  fillLight.position.set(...(lighting.fillPosition ?? world.FILL_LIGHT_POSITION));
  homeScene.add(ambientLight, hemisphereLight, sunLight, fillLight, sunLight.target);
  // The film's night sky as the scene's environment (night-environment.js),
  // captured once, from the sky shell's own shader, when the film starts.
  const environment = createNightEnvironment(renderer, {
    keyDirection: [
      lighting.directionalPosition.x,
      lighting.directionalPosition.y,
      lighting.directionalPosition.z,
    ],
  });

  let groundedLighting = false,
    filmLighting = false;
  const originalSunPosition = sunLight.position.clone(),
    originalSunTarget = sunLight.target.position.clone();
  // The key's offset from its target: the moon's, or a shot's own sun's (setShotSun()).
  const moonOffset = originalSunPosition.clone().sub(originalSunTarget),
    sunOffset = moonOffset.clone();
  let shotSun = "",
    shotSunColor = null,
    shotFill = null;
  const originalFillPosition = fillLight.position.clone();
  const originalShadow = {
    left: sunLight.shadow.camera.left,
    right: sunLight.shadow.camera.right,
    top: sunLight.shadow.camera.top,
    bottom: sunLight.shadow.camera.bottom,
  };
  let shadowKey = "";
  const baselineKeyColor = sunLight.color.clone();
  const baselineGroundColor = hemisphereLight.groundColor.clone(),
    baselineSkyColor = hemisphereLight.color.clone(),
    baselineFillColor = fillLight.color.clone(),
    baselineFogColor = homeScene.fog?.color.clone();
  const baselineShadowBias = sunLight.shadow.bias,
    baselineNormalBias = sunLight.shadow.normalBias;
  let baselineKeyIntensity = sunLight.intensity;
  let baselineFillIntensity = fillLight.intensity;
  let baselineHemisphereIntensity = hemisphereLight.intensity;
  let baselineAmbientIntensity = ambientLight.intensity;
  // Film: the supplied maps already carry daylight, so the key drops and cools
  // while fill, sky and ambient rise to open eaves, brackets and shadow ground.
  let shotMood = { key: 1, fill: 1, ambient: 1, hemisphere: 1 };
  function applyLightingTreatment() {
    sunLight.color.copy(baselineKeyColor);
    if (groundedLighting) sunLight.color.setHex(0xd9e2f2);
    if (filmLighting) sunLight.color.setRGB(...(shotSunColor ?? FILM_LIGHT.moon));
    const film = filmLighting ? FILM_LIGHT : null;
    sunLight.intensity =
      baselineKeyIntensity * (groundedLighting ? 0.8 : 1) * (film ? film.key * shotMood.key : 1);
    fillLight.intensity =
      baselineFillIntensity *
      (groundedLighting ? 1.5 : 1) *
      (film ? film.fill * shotMood.fill * (shotFill?.gain ?? 1) : 1);
    hemisphereLight.intensity =
      baselineHemisphereIntensity * (film ? film.hemisphere * shotMood.hemisphere : 1);
    hemisphereLight.groundColor.copy(baselineGroundColor);
    hemisphereLight.color.copy(baselineSkyColor);
    fillLight.color.copy(baselineFillColor);
    homeScene.fog?.color.copy(baselineFogColor);
    if (filmLighting) {
      hemisphereLight.groundColor.setRGB(...FILM_LIGHT.ground);
      hemisphereLight.color.setRGB(...FILM_LIGHT.sky);
      fillLight.color.setRGB(...(shotFill?.color ?? FILM_LIGHT.sky));
      homeScene.fog?.color.setRGB(...FILM_LIGHT.haze);
    }
    ambientLight.intensity =
      baselineAmbientIntensity * (film ? film.ambient * shotMood.ambient : 1);
    // Lit, relief-mapped earth shows acne bands at grazing moonlight; bias more.
    sunLight.shadow.bias = filmLighting ? -0.0016 : baselineShadowBias;
    sunLight.shadow.normalBias = filmLighting ? 0.09 : baselineNormalBias;
  }

  const renderTargets = new Set();
  const depthMaterials = new WeakMap();
  const ownedDepthMaterials = new Set();
  let disposed = false,
    refills = 0,
    compileGeneration = 0;
  let disposeResult = null;

  // Uploads the scope's visible maps before a shot first shows its subject, so a
  // cut never uploads mid-crossfade; uploaded maps only rebind. While the page shows
  // (`spread`) each new map takes a frame of its own, for one large picture holds a slow
  // processor for most of a frame: then a promise of the last, else all at once.
  let uploads = null;
  function uploadTextures(objects = homeScene, spread = false, valid = () => true) {
    if (typeof renderer.initTexture !== "function") return true;
    const materials = new Set(),
      maps = new Set();
    const upload = (value) => {
      const image = value?.isTexture && !value.isRenderTargetTexture ? value.image : null;
      if (image && image.complete !== false) maps.add(value);
    };
    objects.traverseVisible((object) => {
      // On no layer at all it is never drawn (the page's tree under the film's, film-tree.js).
      if (object.layers?.mask === 0) return;
      for (const material of [object.material].flat()) {
        if (!material || materials.has(material)) continue;
        materials.add(material);
        Object.values(material).forEach(upload);
        Object.values(material.uniforms ?? {}).forEach((uniform) => upload(uniform?.value));
      }
    });
    if (!spread) {
      maps.forEach((map) => renderer.initTexture(map));
      return true;
    }
    // A map let go while it waits is never uploaded again.
    const drop = ({ target }) => take(target),
      take = (map) => {
        map.removeEventListener("dispose", drop);
        return maps.delete(map);
      },
      known = (map) => renderer.properties?.get(map).__version === map.version;
    maps.forEach((map) => map.addEventListener("dispose", drop));
    const nextFrame = globalThis.requestAnimationFrame ?? ((task) => setTimeout(task, 16));
    // Calls that overlap take turns: one picture a frame between them all.
    const turn = uploads;
    return (uploads = new Promise((resolve) => {
      function step() {
        for (const map of maps) if (!valid() || known(map)) take(map);
        const [map] = maps;
        if (!map) return resolve(true);
        nextFrame(() => {
          // A picture the card refuses waits for the draw that needs it; the next ones, and
          // every later call, still get their turn.
          try {
            if (take(map) && valid()) renderer.initTexture(map);
          } catch (error) {
            globalThis.BabelSite?.sceneDebug && console.warn("texture upload", error);
          }
          step();
        });
      }
      if (turn) turn.then(step);
      else step();
    }));
  }

  // Three's color compile does not prepare the separate shadow-depth programs.
  // Borrow only the caster geometry; these probes never draw or enter the live
  // graph. Keep the depth materials until disposal so their program leases hold
  // the warmed variants for WebGLShadowMap's first use. Of root's casters, with the scene's:
  // one material draws every plain caster, and an instanced one that joins has it look up the
  // programs of all that follow.
  function prepareShadowPrograms(valid, timeoutMs, root = homeScene) {
    if (!renderer.shadowMap.enabled || !sunLight.castShadow) return Promise.resolve(true);
    const probes = new Group(),
      known = new Set();
    const probeCaster = (object) => {
      if (!object.castShadow || !object.isMesh || known.has(object)) return;
      known.add(object);
      for (const source of [object.material].flat()) {
        if (!source || source.visible === false) continue;
        let material = object.customDepthMaterial;
        if (!material) {
          material = depthMaterials.get(source);
          if (!material) {
            material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
            depthMaterials.set(source, material);
            ownedDepthMaterials.add(material);
          }
          material.side =
            source.shadowSide ??
            (source.side === FrontSide
              ? BackSide
              : source.side === BackSide
                ? FrontSide
                : source.side);
          for (const key of [
            "map",
            "alphaMap",
            "alphaTest",
            "wireframe",
            "displacementMap",
            "displacementScale",
            "displacementBias",
            "clipShadows",
            "clippingPlanes",
            "clipIntersection",
          ])
            material[key] = source[key];
        }
        const probe = new Mesh(object.geometry, material);
        for (const key of ["isInstancedMesh", "instanceMatrix", "instanceColor", "isSkinnedMesh"])
          probe[key] = object[key];
        probes.add(probe);
      }
    };
    root.traverseVisible(probeCaster);
    if (root !== homeScene) homeScene.traverseVisible(probeCaster);
    // Three keys these programs too by the scene's fog and lights, though they read neither: it
    // draws shadows with no fog, and with the lights of the frame before, so a cut from the sky
    // (The watch), which hides the lantern's, looks for them without it. A key that misses links
    // the program again inside the cut, and waits there for all the card has been given.
    const lights = [];
    homeScene.traverse((object) => object.isLight && object.visible && lights.push(object));
    const sky = lights.filter((light) => !light.isPointLight);
    return Promise.all(
      (sky.length < lights.length ? [lights, sky] : [lights]).map((lit) =>
        compilePrograms(
          renderer,
          probes,
          sunLight.shadow.camera,
          { isScene: true, fog: null, traverseVisible: (visit) => lit.forEach(visit) },
          valid,
          timeoutMs,
        ),
      ),
    ).then((ready) => ready.every(Boolean));
  }

  const rendering = {
    camera,
    compilePrograms,
    // Whether any program still links (KHR_parallel_shader_compile's nonblocking status).
    programsPending() {
      return renderer.info.programs?.some((program) => program?.isReady?.() === false) ?? false;
    },
    programsLinked() {
      const generation = compileGeneration;
      return linkedPrograms(
        renderer,
        renderer.info.programs,
        () => !disposed && generation === compileGeneration,
      );
    },
    composer,
    get disposeResult() {
      return disposeResult;
    },
    // What a lost context emptied is being filled again: until it is (`job` settles), or REFILL_MS
    // pass, the canvas stays off the page (index.js) and the title card stands.
    get refilling() {
      return refills > 0;
    },
    refill(job) {
      refills++;
      let timer = 0;
      const late = new Promise((done) => (timer = setTimeout(done, REFILL_MS)));
      return Promise.race([job, late])
        .catch(() => {})
        .then(() => {
          clearTimeout(timer);
          refills--;
          // A scene that stands still draws it once.
          if (!disposed) onInvalidate?.();
        });
    },
    homeScene,
    lifecycleOrder: 100,
    // The quality tier last applied (applyQuality), null before.
    tier: null,
    environment,
    lights: {
      ambient: ambientLight,
      fill: fillLight,
      hemisphere: hemisphereLight,
      sun: sunLight,
    },
    postprocessPipeline,
    renderer,
    setFilmTreatment(active) {
      if (disposed) return false;
      filmLighting = Boolean(active);
      applyLightingTreatment();
      sunLight.shadow.needsUpdate = true;
      // Every standard material takes the film sky as its environment; without
      // the film (or a sky) none does.
      homeScene.environment = filmLighting ? environment.capture() : null;
      postprocessPipeline.setFilmTreatment?.(filmLighting);
      if (!filmLighting) {
        sunLight.position.copy(originalSunPosition);
        sunLight.target.position.copy(originalSunTarget);
        Object.assign(sunLight.shadow.camera, originalShadow);
        sunLight.shadow.camera.updateProjectionMatrix();
        shadowKey = "";
      }
      return true;
    },
    // The sky shell whose film sky the environment captures (index.js).
    setEnvironmentSky(material, shellOpacity) {
      if (disposed) return;
      environment.setSky(material, shellOpacity);
      environment.ready.then((texture) => {
        if (disposed || !texture || environment.texture !== texture) return;
        if (filmLighting) homeScene.environment = texture;
        onInvalidate?.();
      });
    },
    // Draws the environment again after a cut changed the sky (its plate or key), so
    // the mirrors take the new sky with the shot; the film's materials take the new texture.
    refreshEnvironment() {
      if (disposed) return false;
      const texture = environment.refresh();
      if (!texture) return false;
      if (filmLighting) homeScene.environment = texture;
      return true;
    },
    focusFilmShadow(target, radius) {
      if (disposed || !filmLighting) return;
      // The extent never drops to the shot's own tight subject radius (about
      // 12 for a close detail shot): a shadow camera that small doesn't cover
      // the visible ground in a wide, low, grazing-angle frame, and the area
      // outside its frustum takes the frustum edge's clamped depth-texture
      // value, a hard-edged dark wedge across the ground with no relation to
      // any real occluder. The wide floor costs some shadow resolution on the
      // near subject, whose larger texels also soften the PCF edge.
      const extent = Math.max(32, Math.min(48, radius + 8));
      const key = [...target.toArray(), extent].join(",");
      if (key === shadowKey) return;
      shadowKey = key;
      sunLight.target.position.copy(target);
      sunLight.position.copy(target).add(sunOffset);
      sunLight.target.updateMatrixWorld();
      const shadow = sunLight.shadow.camera;
      shadow.left = shadow.bottom = -extent;
      shadow.right = shadow.top = extent;
      shadow.updateProjectionMatrix();
      sunLight.shadow.needsUpdate = true;
    },
    // A shot's own sun (directed-shots.js `sun`: `at`, its world direction, toward it):
    // the key turns to come from it and warms (film-light.js SUN_KEY); null is the moon.
    // Called on a cut; the shadow map redraws, and the environment is drawn again with
    // the new key by refreshEnvironment(). Returns whether the key turned.
    setShotSun(sun = null) {
      const at = sun?.at ?? null,
        id = sun ? [at, sun.road, sun.star?.at].join("/") : "";
      if (disposed || id === shotSun) return false;
      shotSun = id;
      if (at)
        sunOffset
          .set(...at)
          .normalize()
          .multiplyScalar(moonOffset.length());
      else sunOffset.copy(moonOffset);
      shotSunColor = at ? (sun.color ?? SUN_KEY.color) : null;
      SHOT_KEY.babelKeyDir.value.copy(sunOffset).normalize();
      if (sun?.road) SHOT_ROAD.value.set(...sun.road).normalize();
      else SHOT_ROAD.value.copy(sunOffset).normalize();
      environment.setKeyDirection(sunOffset);
      applyLightingTreatment();
      if (filmLighting) {
        sunLight.position.copy(sunLight.target.position).add(sunOffset);
        sunLight.updateMatrixWorld();
      }
      shadowKey = "";
      sunLight.shadow.needsUpdate = true;
      return true;
    },
    // A shot's own fill (directed-shots.js `fill`: `at`, its world direction, toward it,
    // `color` and `gain` over the film's): Close-up's low sun catching the branches from the
    // lens's side. null restores the cool fill. Called on a cut. Returns whether it changed.
    setShotFill(fill = null) {
      if (disposed || fill === shotFill) return false;
      shotFill = fill;
      if (fill?.at)
        fillLight.position
          .set(...fill.at)
          .normalize()
          .multiplyScalar(originalFillPosition.length());
      else fillLight.position.copy(originalFillPosition);
      fillLight.updateMatrixWorld();
      applyLightingTreatment();
      return true;
    },
    // The shot's mood over the film balance (film-light.js); intensities only,
    // so a cut never recompiles or redraws the shadow map.
    // A look's ambient and hemisphere shares (film-light.js shotLook()) scale the film's flat
    // and sky light alike.
    setShotLight(mood = null, look = null) {
      const next = {
        key: mood?.key ?? 1,
        fill: mood?.fill ?? 1,
        ambient: look?.ambient ?? 1,
        hemisphere: look?.hemisphere ?? 1,
      };
      if (disposed || Object.keys(next).every((name) => next[name] === shotMood[name]))
        return false;
      shotMood = next;
      applyLightingTreatment();
      return true;
    },
    setGroundedLighting(active) {
      if (disposed) return false;
      groundedLighting = Boolean(active);
      applyLightingTreatment();
      sunLight.shadow.needsUpdate = true;
      return true;
    },
    // Static shadows redraw the sun's map only when a caster, the light or its
    // focus changes; animated scenes keep Three's per-frame redraw.
    setStaticShadows(active) {
      if (disposed) return false;
      sunLight.shadow.autoUpdate = !active;
      sunLight.shadow.needsUpdate = true;
      return true;
    },
    invalidateShadows() {
      if (!disposed) sunLight.shadow.needsUpdate = true;
    },
    // Links every scene program before its first draw. Program keys differ for
    // an off-screen target (its color space and tone mapping), where the scene
    // pass draws, so compile() runs against a composer target;
    // captured programs then poll KHR_parallel_shader_compile instead of blocking a
    // frame. Without that extension the draw would link anyway (and Three warns
    // per call), so it is skipped; the crossfade's own programs and the visible
    // maps are prepared either way. Always settles: true once linked, false if
    // skipped, rejected or still pending after timeoutMs. Shadow depths are prepared for
    // shadowRoot's casters: the scene's for a whole-scene link, none for a scoped one
    // unless named (the rocks name their own). `spread`: the page shows, so the maps go up
    // one a frame, and the result waits for them too.
    compileShaders(
      timeoutMs = 2000,
      objects = homeScene,
      shadowRoot = objects === homeScene ? homeScene : null,
      spread = false,
    ) {
      if (disposed || renderer.getContext?.()?.isContextLost?.()) return Promise.resolve(false);
      const postprocessReady = postprocessPipeline.compile?.();
      const generation = compileGeneration;
      const valid = () => !disposed && generation === compileGeneration;
      const uploaded = uploadTextures(objects, spread, valid);
      if (
        typeof renderer.compile !== "function" ||
        renderer.extensions?.has?.("KHR_parallel_shader_compile") !== true
      )
        return Promise.resolve(uploaded).then(() => false);
      const previousTarget = renderer.getRenderTarget?.() ?? null;
      let pending;
      let shadows;
      try {
        renderer.setRenderTarget?.(composer.readBuffer ?? null);
        pending = compilePrograms(renderer, objects, camera, homeScene, valid, timeoutMs);
        shadows = shadowRoot ? prepareShadowPrograms(valid, timeoutMs, shadowRoot) : true;
      } catch {
        return Promise.resolve(false);
      } finally {
        renderer.setRenderTarget?.(previousTarget);
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        Promise.all([pending, postprocessReady, shadows, uploaded])
          .then(
            (results) => results.every((ready) => ready !== false),
            () => false,
          )
          .then((ready) => {
            clearTimeout(timer);
            resolve(ready);
          });
      });
    },
    applyQuality(nextProfile, { pixelRatio } = {}) {
      if (disposed) return false;
      rendering.tier = nextProfile.tier ?? null;
      homeScene.fog.near = nextProfile.lighting.fogNear;
      homeScene.fog.far = nextProfile.lighting.fogFar;
      baselineAmbientIntensity = nextProfile.lighting.ambientIntensity;
      baselineHemisphereIntensity = nextProfile.lighting.hemisphereIntensity;
      baselineKeyIntensity = nextProfile.lighting.directionalIntensity;
      if (Number.isFinite(nextProfile.lighting.fillIntensity)) {
        baselineFillIntensity = nextProfile.lighting.fillIntensity;
      }
      applyLightingTreatment();
      fillLight.visible = Boolean(nextProfile.lighting.extraDirectional);
      renderer.shadowMap.enabled = Boolean(nextProfile.shadows.enabled);
      sunLight.castShadow = Boolean(nextProfile.shadows.enabled);
      if (nextProfile.shadows.enabled && nextProfile.shadows.mapSize > 0) {
        // Three keeps a drawn map at its first size: a step between tiers'
        // sizes frees it, and the next shadow draw allocates one at the new size.
        if (sunLight.shadow.map && sunLight.shadow.map.width !== nextProfile.shadows.mapSize) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
        sunLight.shadow.mapSize.width = nextProfile.shadows.mapSize;
        sunLight.shadow.mapSize.height = nextProfile.shadows.mapSize;
        sunLight.shadow.needsUpdate = true;
      }
      rendering.setPixelRatio(pixelRatio);
      postprocessPipeline.setQualityProfile(nextProfile);
      return true;
    },
    // The canvas's own size alone: a cut's quality step takes it a frame later (index.js).
    setPixelRatio(pixelRatio) {
      if (disposed || !Number.isFinite(pixelRatio)) return;
      renderer.setPixelRatio(pixelRatio);
      // EffectComposer captured the renderer's construction-time ratio of 1;
      // its targets and passes now follow the canvas in device pixels.
      composer.setPixelRatio?.(pixelRatio);
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      renderer.domElement?.removeEventListener?.("webglcontextlost", handleContextLost);
      renderer.domElement?.removeEventListener?.("webglcontextrestored", handleContextRestored);
      homeScene.environment = null;
      environment.dispose();
      ownedDepthMaterials.forEach((material) => material.dispose());
      ownedDepthMaterials.clear();
      disposeResult = disposeResources({
        postprocessPipeline,
        renderer,
        renderTargets: [...renderTargets],
        scene: homeScene,
      });
      renderTargets.clear();
      return disposeResult;
    },
    resize({ cameraFov, height: nextHeight, width: nextWidth }) {
      if (disposed) return false;
      if (Number.isFinite(cameraFov)) camera.fov = cameraFov;
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      // The canvas keeps its CSS size (100% of the full-bleed scene container);
      // only the drawing buffer follows the measured size.
      renderer.setSize(nextWidth, nextHeight, false);
      composer.setSize(nextWidth, nextHeight);
      // Grading samples its ink contour in CSS pixels.
      postprocessPipeline.resize?.(nextWidth, nextHeight);
      // Composition offsets move shadow casters.
      sunLight.shadow.needsUpdate = true;
      return true;
    },
    trackRenderTarget(renderTarget) {
      if (!disposed && renderTarget) renderTargets.add(renderTarget);
      return renderTarget;
    },
    update({ render = true } = {}) {
      if (disposed) return false;
      // Physical loss precedes the queued contextlost event. Do not enter
      // Three's shader/uniform setup while its event-driven flag is still stale.
      if (render && renderer.getContext?.()?.isContextLost?.()) return false;
      if (render) composer.render();
      return true;
    },
  };

  return rendering;
}
