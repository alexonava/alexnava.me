import { idle } from "./steps.js";

// The first draw of a mesh costs more than any after it: a driver may only then finish its own
// code for the program, and the mesh's points go up. A cut that shows many for the first time
// would wait for them all in one frame. So each is drawn once beforehand, out of sight: into a
// few pixels like the scene pass's own, under the scene's lights and with what hides it shown,
// one in an idle moment, the next once the card is done with it. A detached mesh stands under
// `parent` for its draw. A mesh's own draw hooks, which keep clocks, do not run. Resolves to how
// many were drawn; `valid` false ends it.
const AHEAD_LAYER = 30;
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
      if (!valid()) break;
      drawApart(renderer, scene, lens, target, mesh, parent);
      drawn++;
      await cardDone(renderer.getContext?.());
    }
  } finally {
    target.dispose();
  }
  return drawn;
}

function drawApart(renderer, scene, lens, target, mesh, parent) {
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
    renderer.render(scene, lens);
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
