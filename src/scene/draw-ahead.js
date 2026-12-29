import { NearestFilter, WebGLRenderTarget } from "three";
import { idle, nextFrame } from "./steps.js";

// The first draw of a mesh costs more than any after it: a driver may only then finish its own
// code for the program, and the mesh's points go up. A cut that shows many for the first time
// would wait for them all in one frame. So each is drawn once beforehand, out of sight: into a
// few pixels of the very target the scene pass draws into, under the scene's lights and with what
// hides it shown, one in an idle moment. A detached mesh stands under `parent` for its draw. A
// mesh's own draw hooks, which keep clocks, do not run. One that casts a shadow through a material
// of its own (ocean.js casterMaterial()) draws that too. One whose programs are not linked for the
// lights of now (it joined late, or the lights changed) waits for them: its draw would link them
// here and hold the frame. Past `linkMs` it is left to its cut. Resolves to how many were drawn;
// `valid` false ends it.
//
// A phone's driver (Metal) finishes a program for one kind of target: its colour format, its
// depth and stencil, its samples, and the material's blending. Drawn ahead into another kind, all
// of it is done again in the cut: 0.8 s on an iPhone 16 Pro. Nor is the card asked whether it is
// done: WebKit answers only once it has got there, and holds the page meanwhile. The next mesh waits two
// frames instead, which no browser hands over far ahead of its card.
const AHEAD_LAYER = 30,
  LINK_MS = 12000;
export async function drawAhead(
  rendering,
  meshes,
  { parent = null, valid = () => true, linkMs = LINK_MS } = {},
) {
  const { renderer, homeScene: scene } = rendering,
    like = sceneTarget(rendering);
  if (typeof renderer?.render !== "function" || typeof like?.clone !== "function") return 0;
  const target = like.clone(),
    // As three makes a light's map.
    shade = new WebGLRenderTarget(4, 4, { minFilter: NearestFilter, magFilter: NearestFilter }),
    lens = rendering.camera.clone();
  target.setSize(4, 4);
  lens.layers.set(AHEAD_LAYER);
  let drawn = 0;
  try {
    for (const mesh of meshes) {
      await idle();
      const apart = (work) => setApart(renderer, scene, lens, target, shade, mesh, parent, work),
        linked = await untilLinked(
          () => apart(() => programsOf(renderer, scene, lens, mesh)),
          valid,
          () => renderer.getContext?.()?.isContextLost?.() === true,
          linkMs,
        );
      if (!valid()) break;
      if (!linked) continue;
      // In the same task as the last look at its programs: nothing changes the lights between.
      apart(() => renderer.render(scene, lens));
      drawn++;
      await nextFrame();
      await nextFrame();
    }
  } finally {
    target.dispose();
    shade.dispose();
  }
  return drawn;
}

// What the scene pass draws into (postprocess.js SceneRenderPass): the woven frame's target, the
// one with samples, or the composer's own.
function sceneTarget({ composer, postprocessPipeline }) {
  const pass = postprocessPipeline?.passes?.render;
  return pass?.weave?.targets[0] ?? pass?.sampledTarget ?? composer?.readBuffer;
}

// The grade writes the frame a cut dissolves from into a target of its own, on that frame alone:
// once here, so that the cut is not its first.
export function drawKeptAhead({ renderer, postprocessPipeline }) {
  const quad = postprocessPipeline?.passes?.grading?.fsQuad;
  if (!quad || renderer.getContext?.()?.isContextLost?.()) return;
  const target = new WebGLRenderTarget(4, 4, { depthBuffer: false }),
    into = renderer.getRenderTarget(),
    counts = renderer.info.autoReset;
  try {
    renderer.info.autoReset = false;
    renderer.setRenderTarget(target);
    quad.render(renderer);
  } finally {
    renderer.setRenderTarget(into);
    renderer.info.autoReset = counts;
    target.dispose();
  }
}

// Its own material for the shadow map, where one is drawn.
const casterOf = (renderer, mesh) =>
  (renderer.shadowMap?.enabled && mesh.castShadow && mesh.customDepthMaterial) || null;

// The programs a mesh's draw would use as the scene is lit now; those not made yet start linking,
// beside the page's frames.
function programsOf(renderer, scene, lens, mesh) {
  if (typeof renderer.compile !== "function") return [];
  const caster = casterOf(renderer, mesh),
    alone = {
      traverse(visit) {
        visit(mesh);
        if (caster) visit(Object.create(mesh, { material: { value: caster } }));
      },
      traverseVisible() {},
    };
  return [...renderer.compile(alone, lens, scene)].flatMap((material) => {
    const { programs, currentProgram } = renderer.properties.get(material);
    return programs ? [...programs.values()] : [currentProgram];
  });
}

// Whether they are linked, asked again until they are; true only for the programs of this very moment.
// A lost context makes none.
async function untilLinked(programsNow, valid, lost, linkMs) {
  const from = performance.now(),
    ready = (program) => program?.isReady?.() !== false;
  while (!lost()) {
    const programs = programsNow();
    if (programs.every(ready)) return true;
    while (!programs.every(ready)) {
      if (!valid() || lost() || performance.now() - from > linkMs) return false;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  return false;
}

// `work` with the mesh as its draw apart has it, then all as it was.
function setApart(renderer, scene, lens, target, shade, mesh, parent, work) {
  const undo = [],
    lend = (object, values) => {
      for (const [key, value] of Object.entries(values)) {
        const own = Object.hasOwn(object, key),
          before = object[key];
        undo.push(() => (own ? (object[key] = before) : delete object[key]));
        object[key] = value;
      }
    };
  let top = mesh;
  while (top.parent) top = top.parent;
  const into = renderer.getRenderTarget(),
    casts = casterOf(renderer, mesh) !== null;
  try {
    if (top !== scene) {
      parent.add(top);
      undo.push(() => top.removeFromParent());
    }
    for (let above = mesh; above; above = above.parent)
      if (!above.visible) lend(above, { visible: true });
    scene.traverseVisible((object) => {
      if (!object.isLight) return;
      lend(object.layers, { mask: object.layers.mask | lens.layers.mask });
      // Its shadow falls into a few pixels too: the light's own map stays as it was last drawn.
      if (casts && object.castShadow && object.shadow)
        lend(object.shadow, { map: shade, needsUpdate: true });
    });
    lend(mesh.layers, { mask: lens.layers.mask });
    lend(mesh, { frustumCulled: false, onBeforeRender() {}, onAfterRender() {} });
    lend(scene, { background: null });
    lend(renderer, { autoClear: false });
    lend(renderer.shadowMap, { autoUpdate: false, needsUpdate: casts });
    lend(renderer.info, { autoReset: false });
    renderer.setRenderTarget(target);
    return work();
  } finally {
    renderer.setRenderTarget(into);
    while (undo.length) undo.pop()();
  }
}
