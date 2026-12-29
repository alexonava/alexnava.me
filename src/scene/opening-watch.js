import { Box3, Vector3 } from "three";
import { OPENING_OUTLINES } from "./opening-outline.js";
import { OUTLINE_RESOLUTION, outlineKey } from "./opening-outline-key.js";

// The watch's stored outline as measureShot() returned it for the lookout that stood on the
// terrace, its root at height y, per model tier and outlineKey().
let outlines = null,
  outlinesY = null;
function storedOutlines(y) {
  if (outlines && outlinesY === y) return outlines;
  outlines = new Map();
  outlinesY = y;
  for (const entry of OPENING_OUTLINES) {
    const binary = atob(entry.points),
      bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const view = new DataView(bytes.buffer),
      points = new Float32Array(bytes.length / 2);
    for (let i = 0; i < points.length; i++)
      points[i] = view.getInt16(2 * i, true) * OUTLINE_RESOLUTION + (i % 3 === 1 ? y : 0);
    const lift = new Vector3(0, y, 0);
    outlines.set(`${entry.tier} ${entry.key}`, {
      points,
      target: new Vector3(...entry.target).add(lift),
      cameraY: entry.cameraY + y,
      footing: entry.footing + y,
      groundAnchor: new Vector3(...entry.groundAnchor).add(lift),
      height: entry.height,
      region: new Box3(
        new Vector3(...entry.region.slice(0, 3)),
        new Vector3(...entry.region.slice(3)),
      ).translate(lift),
      radius: entry.radius,
    });
  }
  return outlines;
}

// How the watch is measured for a shot (cinematic.js `measure`): nothing stands on the terrace
// since the owner left the lookout out (2026-10-20), so The watch frames the outline the lookout
// left (opening-outline.js) for the `tier`, at its root's height; the sky and the move
// keep the composition picked with it. It lifts the outline only: the watch stands at the
// world origin, where the outline was measured. Null when The watch's framing has changed since.
const rootAt = new Vector3();
export function watchMeasure(tier = "high") {
  return (root, shot) =>
    storedOutlines(root.getWorldPosition(rootAt).y).get(`${tier} ${outlineKey(shot)}`) ?? null;
}
