import { readFile } from "node:fs/promises";
import { WebGLRenderer } from "three";

// A WebGL2 card that draws nothing and keeps every shader's text as three.js composes it, its own
// prefix, chunks and light counts included. `programs` gains { name, vertex, fragment } as each links.
export function noteCard() {
  const programs = [],
    numbers = new Map(),
    // A constant needs only to differ from every other.
    constant = (name) => {
      if (!numbers.has(name)) numbers.set(name, numbers.size + 1);
      return numbers.get(name);
    },
    named = (number) => [...numbers].find(([, own]) => own === number)?.[0] ?? "",
    calls = {
      getContextAttributes: () => ({}),
      getExtension: () => ({}),
      getSupportedExtensions: () => [],
      getShaderPrecisionFormat: () => ({ precision: 23 }),
      getParameter(number) {
        const name = named(number);
        if (name === "VERSION") return "WebGL 2.0";
        if (/BOX|VIEWPORT$/.test(name)) return [0, 0, 1, 1];
        if (/^MAX_/.test(name)) return /SIZE/.test(name) ? 16384 : 1024;
        return 0;
      },
      getShaderInfoLog: () => "",
      getProgramInfoLog: () => "",
      // Every program links, and has nothing to set.
      getProgramParameter: (_, number) => (/^ACTIVE_/.test(named(number)) ? 0 : true),
      isContextLost: () => false,
      createShader: (type) => ({ kind: named(type) === "VERTEX_SHADER" ? "vertex" : "fragment" }),
      shaderSource: (shader, text) => void (shader.text = text),
      attachShader: (program, { kind, text }) => void (program[kind] = text),
      linkProgram({ vertex, fragment }) {
        const [, name = ""] = /#define SHADER_NAME (.+)/.exec(fragment) ?? [];
        programs.push({ name, vertex, fragment });
      },
    },
    context = new Proxy(calls, {
      get(own, name) {
        // three.js knows WebGL2 by its class's name.
        if (name === "constructor") return { name: "WebGL2RenderingContext" };
        if (name in own) return own[name];
        if (/^[A-Z]/.test(String(name))) return constant(name);
        return /^create/.test(String(name)) ? () => ({}) : () => null;
      },
    }),
    canvas = {
      width: 1920,
      height: 1080,
      style: {},
      addEventListener() {},
      removeEventListener() {},
    };
  return { renderer: new WebGLRenderer({ canvas, context }), programs };
}

// What the scene's own loaders ask of a browser, answered from this repository: files as they are,
// pictures as blank ones, a frame at every turn of the event loop. Returns the way back.
export function browserStand(search = "") {
  const root = new URL("../../", import.meta.url),
    grey = [200, 120, 40, 255], // (film-pack.js reader() paints this and reads it back.)
    given = {
      location: { search },
      BabelSite: { scene: { detectSaveData: () => false, detectTouchPrimary: () => false } },
      WebGL2RenderingContext: class {},
      requestAnimationFrame: (run) => setImmediate(() => run(performance.now())),
      createImageBitmap: async () => ({ width: 8, height: 8, close() {} }),
      OffscreenCanvas: class {
        getContext = () => ({
          fillRect() {},
          drawImage() {},
          getImageData: (x, y, w, h) => ({
            data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => grey[i % 4]),
          }),
        });
      },
      async fetch(url) {
        // (The coast's stone is served from /models/, build.mjs.)
        const path = String(url).replace(/^\/models\/(?=coast-)/, "/images/materials/"),
          file = await readFile(new URL(path.replace(/^\//, ""), root));
        return new Response(file);
      },
    },
    was = Object.keys(given).map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]);
  for (const [name, value] of Object.entries(given))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return () => {
    for (const [name, own] of was)
      if (own) Object.defineProperty(globalThis, name, own);
      else delete globalThis[name];
  };
}
