import {
  BufferAttribute,
  BufferGeometry,
  GLSL3,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
} from "three";

// What the film water draws into its own maps with (part of ?film=water, for film-water.js): one
// triangle over a whole map, a fragment shader a map. Every shader here writes one picture, never
// two at once: Chrome on Windows readies a linked program for its first picture alone, and one that
// writes more is compiled again inside the frame that first draws it (it held that frame 300 ms).
const SCREEN = `in vec3 position;out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;

// three.js r160 shrinks no layered map by itself: done once its layers are drawn.
export function shrinkLayers(renderer, { texture }) {
  const gl = renderer.getContext();
  renderer.setRenderTarget(null);
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(texture).__webglTexture);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  renderer.state.unbindTexture();
}

export function createSheet(renderer) {
  const scene = new Scene(),
    lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    triangle = new BufferGeometry();
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const sheet = new Mesh(triangle);
  sheet.frustumCulled = false;
  scene.add(sheet);
  return {
    material: (fragmentShader, uniforms) =>
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: SCREEN,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      }),
    // What a material is drawn on, to link its program ahead.
    part: (material) => new Mesh(triangle, material),
    draw(into, material, layer = 0) {
      sheet.material = material;
      renderer.setRenderTarget(into, layer);
      renderer.render(scene, lens);
    },
    // Runs draws into these maps and hands the renderer back as it was.
    within(work) {
      const into = renderer.getRenderTarget(),
        face = renderer.getActiveCubeFace(),
        level = renderer.getActiveMipmapLevel(),
        { autoUpdate } = renderer.shadowMap,
        { autoClear } = renderer,
        reset = renderer.info.autoReset;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = false;
      renderer.info.autoReset = false;
      try {
        work();
      } finally {
        renderer.setRenderTarget(into, face, level);
        renderer.shadowMap.autoUpdate = autoUpdate;
        renderer.autoClear = autoClear;
        renderer.info.autoReset = reset;
      }
    },
    dispose: () => triangle.dispose(),
  };
}

// The maps made once. draws: { into, layer, fragment, uniforms, then }: a map (and its layer), what
// is drawn there, and what is left to do after it. Their programs link ahead (`parts`), then each
// step draws one map, for a frame of its own.
export function createBake(sheet, draws) {
  const materials = draws.map(({ fragment, uniforms }) => sheet.material(fragment, uniforms));
  return {
    // One for each program: draws that share a shader share it.
    parts: materials
      .filter((_, i) => draws.findIndex(({ fragment }) => fragment === draws[i].fragment) === i)
      .map(sheet.part),
    *steps() {
      for (const [i, { into, layer, then }] of draws.entries()) {
        sheet.within(() => {
          sheet.draw(into, materials[i], layer);
          then?.();
        });
        yield;
      }
    },
    dispose() {
      for (const material of materials) material.dispose();
    },
  };
}
