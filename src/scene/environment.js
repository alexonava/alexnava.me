import { Group } from "three";

// The ground's root: the ground, the hills, the coast and the watch's marker hang under it.
export function createSceneEnvironment({ parent }) {
  const root = new Group();
  parent.add(root);
  let disposed = false;
  return {
    lifecycleOrder: 10,
    root,
    dispose() {
      if (disposed) return false;
      disposed = true;
      root.visible = false;
      return true;
    },
    resize({ composition } = {}) {
      if (disposed || !composition) return false;
      root.position.y = composition.sceneOffsetY;
      return true;
    },
  };
}
