// WebGL feature probe shared by UI boot, its one-shot worker and the scene.
//
// `main.js` calls this before triggering the scene-bundle download so we skip
// the network cost on browsers without hardware WebGL. The UI bundle carries
// it; `scene/helpers.js` re-exposes it as `scene.supportsWebGL` for the
// scene-side guard at init time. The cached result also carries the texture
// limits the quality tier reads, so the scene does not open a second probe
// context for them.
(() => {
  const scope = typeof window !== "undefined" ? window : globalThis;
  const site = (scope.BabelSite = scope.BabelSite || {});
  const shared = (site.shared = site.shared || {});

  const SOFTWARE_RENDERER_PATTERN =
    /swiftshader|llvmpipe|software (?:rasterizer|renderer)|microsoft basic render driver/i;
  // The GPU's class from its renderer string, which sets the startup tier and the lean path
  // (quality-tier.js): "integrated" is built into the processor, with NVIDIA's entry MX parts,
  // which are no faster; "apple" is an Apple GPU, which Safari names no further ("Apple GPU")
  // on Macs, iPhones and iPads alike; "discrete" is a card. Anything else is "unknown".
  const GPU_CLASSES = [
    // Firefox names a similar card in place of the real one. These two stand for a card or a
    // processor's own GPU alike (any recent Radeon, any Arc), so they decide nothing.
    ["unknown", /\br9 200 series\b.*or similar|\barc\b.*or similar/i],
    // Apple's Pro, Max and Ultra chips draw like a card.
    ["discrete", /\bapple m\d+ (?:pro|max|ultra)\b/i],
    // Its base M chips, and the A chips ("A18 Pro") that a MacBook can carry too.
    ["apple", /\bapple (?:gpu|[am]\d)/i],
    // Intel's Arc cards (A770, Pro B50); Arc 140V, B390 and plain "Arc Graphics" are built in.
    ["discrete", /\barc(?:\(tm\))? (?:pro )?(?:a\d|b(?!3\d\d))\d/i],
    // AMD's: Radeon Graphics, R5 Graphics, 780M, 8060S, Vega up to 11, the Steam Deck's, the
    // old APUs' HD numbers in G or D (HD 8650G, HD 7660D), and Firefox's stand-in for them
    // (HD 3200 Graphics).
    [
      "integrated",
      /\bintel\b|radeon(?:\(tm\))? (?:(?:r\d|hd 3200) )?graphics|radeon(?:\(tm\))? \d{3}m\b|radeon(?:\(tm\))? 80\d0s\b|radeon(?:\(tm\))? hd \d{4}[dg]\b|\bvega (?:[1-9]|1[01]|mobile)\b|\bamd custom gpu\b|\b(?:adreno|mali|immortalis|powervr|xclipse|videocore|v3d|tegra)\b|\bgeforce mx\d/i,
    ],
    ["discrete", /\b(?:nvidia|geforce|quadro|radeon|firepro)\b/i],
  ];
  function gpuClassOf(renderer) {
    return GPU_CLASSES.find(([, pattern]) => pattern.test(renderer))?.[0] ?? "unknown";
  }
  let cachedCapabilities = null;
  let preparation = null;

  function releaseProbeContext(gl) {
    try {
      const loseContext = gl?.getExtension?.("WEBGL_lose_context");
      loseContext?.loseContext?.();
    } catch (_err) {
      // Context cleanup is best-effort; detection has already completed.
    }
  }

  function readRenderer(gl) {
    try {
      const debugInfo = gl?.getExtension?.("WEBGL_debug_renderer_info");
      if (debugInfo) {
        return String(gl.getParameter?.(debugInfo.UNMASKED_RENDERER_WEBGL) || "");
      }
    } catch (_err) {
      // Privacy-hardened browsers may deny the unmasked renderer.
    }

    try {
      if (typeof gl?.getParameter !== "function" || gl.RENDERER === undefined) return "";
      return String(gl.getParameter(gl.RENDERER) || "");
    } catch (_err) {
      return "";
    }
  }

  // A size of 0 means unknown; the scene then reads its own limits.
  function readTextureLimits(gl) {
    let maxTextureSize = 0;
    let maxAnisotropy = 1;
    try {
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    } catch (_err) {
      maxTextureSize = 0;
    }
    try {
      const ext =
        gl.getExtension("EXT_texture_filter_anisotropic") ||
        gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic") ||
        gl.getExtension("MOZ_EXT_texture_filter_anisotropic");
      if (ext) maxAnisotropy = Number(gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1;
    } catch (_err) {
      maxAnisotropy = 1;
    }
    return { maxAnisotropy: Math.max(1, Math.round(maxAnisotropy)), maxTextureSize };
  }

  function tryGetContext(probe, kind, options) {
    try {
      return probe.getContext(kind, options);
    } catch (_err) {
      return null;
    }
  }

  shared.getWebGLCapabilities = function getWebGLCapabilities() {
    if (cachedCapabilities) return cachedCapabilities;

    let gl = null;
    try {
      if (!scope.WebGLRenderingContext && !scope.WebGL2RenderingContext) {
        cachedCapabilities = Object.freeze({ available: false, softwareRenderer: false });
        return cachedCapabilities;
      }

      const probe =
        typeof document !== "undefined"
          ? document.createElement("canvas")
          : new scope.OffscreenCanvas(1, 1);
      if (!probe || typeof probe.getContext !== "function") {
        cachedCapabilities = Object.freeze({ available: false, softwareRenderer: false });
        return cachedCapabilities;
      }

      // The ambient scene does not need a discrete GPU; this matches the renderer.
      const options = { powerPreference: "default" };
      if (scope.WebGL2RenderingContext) gl = tryGetContext(probe, "webgl2", options);
      gl =
        gl || tryGetContext(probe, "webgl", options) || tryGetContext(probe, "experimental-webgl");

      if (!gl) {
        cachedCapabilities = Object.freeze({ available: false, softwareRenderer: false });
        return cachedCapabilities;
      }

      const renderer = readRenderer(gl);
      cachedCapabilities = Object.freeze({
        available: true,
        softwareRenderer: SOFTWARE_RENDERER_PATTERN.test(renderer),
        gpuClass: gpuClassOf(renderer),
        ...readTextureLimits(gl),
      });
      return cachedCapabilities;
    } catch (_err) {
      cachedCapabilities = Object.freeze({ available: false, softwareRenderer: false });
      return cachedCapabilities;
    } finally {
      releaseProbeContext(gl);
    }
  };

  // The capability worker (webgl-probe-worker.js) posts getWebGLCapabilities()
  // alone; its build defines __BABEL_WEBGL_PROBE_WORKER__, which leaves the
  // boot's companions below out of its bundle.
  if (typeof __BABEL_WEBGL_PROBE_WORKER__ !== "undefined") return;

  // Boot alone uses this async companion. Existing scene guards keep their
  // synchronous API and reuse the same frozen result once the worker answers.
  // A worker's missing context does not prove a document canvas cannot work.
  shared.prepareWebGLCapabilities = function prepareWebGLCapabilities() {
    if (cachedCapabilities) return cachedCapabilities;
    if (preparation) return preparation;
    const url = typeof __BABEL_WEBGL_PROBE_URL__ !== "undefined" ? __BABEL_WEBGL_PROBE_URL__ : "";
    if (
      !url ||
      (!scope.WebGLRenderingContext && !scope.WebGL2RenderingContext) ||
      typeof scope.Worker !== "function" ||
      typeof scope.OffscreenCanvas !== "function"
    ) {
      return shared.getWebGLCapabilities();
    }
    preparation = new Promise((resolve) => {
      let worker = null;
      let timer = null;
      let settled = false;
      const finish = (capabilities) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker?.terminate();
        if (
          !cachedCapabilities &&
          capabilities?.available === true &&
          typeof capabilities.softwareRenderer === "boolean" &&
          Number.isFinite(capabilities.maxTextureSize) &&
          capabilities.maxTextureSize >= 0 &&
          Number.isFinite(capabilities.maxAnisotropy) &&
          capabilities.maxAnisotropy >= 1
        ) {
          cachedCapabilities = Object.freeze({
            available: true,
            softwareRenderer: capabilities.softwareRenderer,
            gpuClass: ["integrated", "apple", "discrete"].includes(capabilities.gpuClass)
              ? capabilities.gpuClass
              : "unknown",
            maxTextureSize: capabilities.maxTextureSize,
            maxAnisotropy: Math.round(capabilities.maxAnisotropy),
          });
        }
        resolve(cachedCapabilities || shared.getWebGLCapabilities());
      };
      try {
        worker = new scope.Worker(url);
        worker.onmessage = (event) => finish(event.data);
        worker.onerror = () => finish();
        worker.onmessageerror = () => finish();
        // Cold GPU processes may take a moment; a stalled or blocked worker
        // must still fall back to the established document probe.
        timer = setTimeout(() => finish(), 2000);
      } catch {
        finish();
      }
    });
    return preparation;
  };

  shared.supportsWebGL = function supportsWebGL() {
    return shared.getWebGLCapabilities().available;
  };
})();
