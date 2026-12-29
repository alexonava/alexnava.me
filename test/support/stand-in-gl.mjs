// A WebGL2 context for Three's own renderer in Node: nothing is drawn, every program links at
// once, and `linked` lists each program handed over, by its fragment shader's text.
const VALUES = {
  MAX_TEXTURE_SIZE: 16384,
  MAX_CUBE_MAP_TEXTURE_SIZE: 16384,
  MAX_TEXTURE_IMAGE_UNITS: 16,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 32,
  MAX_VERTEX_TEXTURE_IMAGE_UNITS: 16,
  MAX_VERTEX_ATTRIBS: 16,
  MAX_VERTEX_UNIFORM_VECTORS: 1024,
  MAX_FRAGMENT_UNIFORM_VECTORS: 1024,
  MAX_VARYING_VECTORS: 30,
  MAX_SAMPLES: 4,
};
export function standInGl() {
  const names = new Map(),
    linked = [];
  let next = 1;
  // Each constant is a number of its own, known by its name.
  const constant = (name) => {
    if (!names.has(name)) names.set(name, 0x10000 + names.size);
    return names.get(name);
  };
  const named = (value) => [...names].find(([, number]) => number === value)?.[0];
  const calls = {
    getContextAttributes: () => ({ antialias: false }),
    getExtension: (name) =>
      name === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR: 0x91b1 } : {},
    getParameter: (key) => {
      const name = named(key);
      if (name === "VERSION") return "WebGL 2.0";
      if (name === "SHADING_LANGUAGE_VERSION") return "WebGL GLSL ES 3.00";
      if (name === "SCISSOR_BOX" || name === "VIEWPORT") return new Int32Array(4);
      return VALUES[name] ?? 0;
    },
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    isContextLost: () => false,
    shaderSource: (shader, text) => (shader.text = text),
    attachShader: (program, shader) => (program.text = shader.text),
    linkProgram: (program) => linked.push(program.text),
    getProgramParameter: (program, key) =>
      /ACTIVE_/.test(named(key) ?? "") ? 0 : key === 0x91b1 || named(key) === "LINK_STATUS",
    getShaderParameter: () => true,
    getProgramInfoLog: () => "",
    getShaderInfoLog: () => "",
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    getError: () => 0,
  };
  // Three asks the context's class for its version.
  globalThis.WebGL2RenderingContext ??= class WebGL2RenderingContext {};
  Object.setPrototypeOf(calls, globalThis.WebGL2RenderingContext.prototype);
  const gl = new Proxy(calls, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key !== "string") return undefined;
      if (/^[A-Z][A-Z0-9_]*$/.test(key)) return constant(key);
      if (key.startsWith("create")) return () => ({ id: next++ });
      return () => undefined;
    },
    has: () => true,
  });
  return { gl, linked };
}
export function standInCanvas() {
  return { width: 64, height: 36, style: {}, addEventListener() {}, removeEventListener() {} };
}
