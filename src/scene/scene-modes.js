// Shared by UI boot and the scene without importing the renderer. Angles here
// are zero-based; public ?angle= values remain one-based and keep their meaning.
// The four views: The watch (`watch`), and the coast's three (`coast`: The broken coast, The falls
// and Over the fault).
export const SCENE_VIEWS = Object.freeze(["watch", "coast"]);
export const DEFAULT_SCENE_OPENING = Object.freeze({ view: "watch", angle: 0 });
const ANGLES = Object.freeze({ watch: 1, coast: 3 });

export function resolveSceneOpening(search = "", overrides = {}) {
  const query = new URLSearchParams(search);
  const requested = query.get("view");
  let view = SCENE_VIEWS.includes(requested) ? requested : DEFAULT_SCENE_OPENING.view;
  // A script selecting a subject retains the subject's first-shot fallback.
  if (overrides.view != null)
    view = SCENE_VIEWS.includes(overrides.view) ? overrides.view : DEFAULT_SCENE_OPENING.view;
  const validAngle = (value) => Number.isInteger(value) && value >= 0 && value < ANGLES[view];
  const publicAngle = Number(query.get("angle")) - 1;
  let angle = validAngle(publicAngle) ? publicAngle : 0;
  if (overrides.angle != null) angle = validAngle(overrides.angle) ? overrides.angle : 0;
  return { view, angle };
}
