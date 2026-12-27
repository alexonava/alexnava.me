import { idle } from "./steps.js";

// The first draw of a mesh costs more than any after it: a driver may only then finish its own
// code for the program, and the mesh's points go up. A cut that shows many for the first time
// would wait for them all in one frame. So each is drawn once beforehand, out of sight: into a
// few pixels like the scene pass's own, under the scene's lights and with what hides it shown,
// one in an idle moment, the next once the card is done with it. A detached mesh stands under
// `parent` for its draw. A mesh's own draw hooks, which keep clocks, do not run. One whose programs
// are not linked for the lights of now (it joined late, or the lights changed) waits for them: its
// draw would link them here and hold the frame. Past LINK_MS it is left to its cut. Resolves to
// how many were drawn; `valid` false ends it.
const AHEAD_LAYER = 30,
  LINK_MS = 2000;
export async function drawAhead(rendering, meshes, { parent = null, valid = () => true } = {}) {
  const { renderer, homeScene: scene } = rendering,
    like = rendering.composer?.readBuffer;
  if (typeof renderer?.render !== "function" || typeof like?.clone !== "function") return 0;
  const target = like.clone(),
    lens = rendering.camera.clone();
  target.setSize(4, 4);
  lens.layers.set(AHEAD_LAYER);
  let drawn = 0;
  try {
    for (const mesh of meshes) {
      await idle();
      const apart = (work) => setApart(renderer, scene, lens, target, mesh, parent, work),
        linked = await untilLinked(
          () => apart(() => programsOf(renderer, scene, lens, mesh)),
          valid,
          () => renderer.getContext?.()?.isContextLost?.() === true,
        );
      if (!valid()) break;
      if (!linked) continue;
      // In the same task as the last look at its programs: nothing changes the lights between.
      apart(() => renderer.render(scene, lens));
      drawn++;
      await cardDone(renderer.getContext?.());
    }
  } finally {
    target.dispose();
  }
  return drawn;
}

// The programs a mesh's draw would use as the scene is lit now; those not made yet start linking,
// beside the page's frames.
function programsOf(renderer, scene, lens, mesh) {
  if (typeof renderer.compile !== "function") return [];
  const alone = { traverse: (visit) => visit(mesh), traverseVisible() {} };
  return [...renderer.compile(alone, lens, scene)].flatMap((material) => {
    const { programs, currentProgram } = renderer.properties.get(material);
    return programs ? [...programs.values()] : [currentProgram];
  });
}

// Whether they are linked, asked again until they are; true only for the programs of this very moment.
// A lost context makes none.
async function untilLinked(programsNow, valid, lost) {
  const from = performance.now(),
    ready = (program) => program?.isReady?.() !== false;
  while (!lost()) {
    const programs = programsNow();
    if (programs.every(ready)) return true;
    while (!programs.every(ready)) {
      if (!valid() || lost() || performance.now() - from > LINK_MS) return false;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  return false;
}

// `work` with the mesh as its draw apart has it, then all as it was.
function setApart(renderer, scene, lens, target, mesh, parent, work) {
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
  const into = renderer.getRenderTarget();
  try {
    if (top !== scene) {
      parent.add(top);
      undo.push(() => top.removeFromParent());
    }
    for (let above = mesh; above; above = above.parent)
      if (!above.visible) lend(above, { visible: true });
    scene.traverseVisible((object) => {
      if (object.isLight) lend(object.layers, { mask: object.layers.mask | lens.layers.mask });
    });
    lend(mesh.layers, { mask: lens.layers.mask });
    lend(mesh, { frustumCulled: false, onBeforeRender() {}, onAfterRender() {} });
    lend(scene, { background: null });
    lend(renderer, { autoClear: false });
    lend(renderer.shadowMap, { autoUpdate: false, needsUpdate: false });
    lend(renderer.info, { autoReset: false });
    renderer.setRenderTarget(target);
    return work();
  } finally {
    renderer.setRenderTarget(into);
    while (undo.length) undo.pop()();
  }
}

// Once the card has done all it was given so far, a second at the most.
async function cardDone(gl) {
  const mark = gl?.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!mark) return;
  gl.flush();
  const from = performance.now();
  while (
    !gl.isContextLost() &&
    gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED &&
    performance.now() - from < 1000
  )
    await new Promise((resolve) => setTimeout(resolve, 5));
  gl.deleteSync(mark);
}
