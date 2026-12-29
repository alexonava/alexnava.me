// The frozen evening light, shot by shot, worked out from the scene's own constants: what every
// baked light on the tree, the rock, the ground and the water is made under. A bake goes stale
// when any of it moves, so test/frozen-light.test.mjs holds it to
// test/support/frozen-light.json. `node tools/freeze-light.mjs <file>` writes the table there.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { SHOT_AIR } from "../src/scene/cinematic.js";
import { DIRECTED_SHOTS } from "../src/scene/directed-shots.js";
import { GOLDEN_SKY } from "../src/scene/estate-sky.js";
import {
  FILM_LIGHT,
  FILM_TONE,
  filmExposure,
  filmUntoneShot,
  HIGHLIGHT,
  highlightLimits,
  HORIZON_SHARE,
  shotLight,
  shotLook,
  SUN_KEY,
} from "../src/scene/film-light.js";
import { NIGHT_SKY } from "../src/scene/night-environment.js";
import { COAST_SHOTS, FALLS_SHOT, SEA } from "../src/scene/ocean.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const tidy = (value) =>
  Array.isArray(value)
    ? value.map(tidy)
    : typeof value === "number"
      ? +value.toFixed(5)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, tidy(v)]))
        : value;
const unit = (v) => v.map((c) => c / Math.hypot(...v));

// The tiers' own light intensities (quality.js) and the fixed directions (world.js).
function sceneConstants() {
  const window = { location: { search: "" }, innerWidth: 1920, innerHeight: 1080 },
    scope = vm.createContext({ window, navigator: {}, URLSearchParams, document: {} });
  for (const path of ["src/scene/world.js", "src/shared/quality-tier.js", "src/scene/quality.js"])
    vm.runInContext(read(path), scope);
  const { WORLD, createSceneQualityState } = window.BabelSite.scene,
    lighting = (tier) =>
      createSceneQualityState({
        navigatorInfo: {},
        search: `?quality=${tier}`,
        viewport: { width: 1920, height: 1080 },
        caps: {},
        touchPrimary: false,
        saveData: false,
      }).getProfile(tier).lighting;
  return { world: WORLD, tiers: { high: lighting("high"), balanced: lighting("balanced") } };
}

const fogOf = ({ fogNear, fogFar }) => [fogNear, fogFar];

export function frozenLight() {
  const { world, tiers } = sceneConstants(),
    shots = {};
  for (const shot of [...DIRECTED_SHOTS.watch, COAST_SHOTS[0], FALLS_SHOT, COAST_SHOTS[1]]) {
    const light = shotLight(shot),
      look = shotLook(shot),
      at = unit(shot.sun?.at ?? world.SUN_DIRECTION),
      exposure = filmExposure() * look.tone[0],
      tone = [exposure, look.tone[1], look.tone[2]],
      [lit, white] = highlightLimits(tone, look.limit);
    shots[shot.name] = tidy({
      sun: {
        direction: at,
        azimuth: (Math.atan2(at[2], at[0]) * 180) / Math.PI,
        height: (Math.asin(at[1]) * 180) / Math.PI,
        color: shot.sun?.color ?? (shot.sun?.at ? SUN_KEY.color : FILM_LIGHT.moon),
        strength: Object.fromEntries(
          Object.entries(tiers).map(([tier, l]) => [
            tier,
            l.directionalIntensity * FILM_LIGHT.key * light.key,
          ]),
        ),
        shared: !shot.sun?.at,
        plate: shot.sun?.plate ?? "moon",
      },
      fill: {
        direction: unit(shot.fill?.at ?? world.FILL_LIGHT_POSITION),
        color: shot.fill?.color ?? FILM_LIGHT.sky,
        strength: tiers.high.fillIntensity * FILM_LIGHT.fill * light.fill * (shot.fill?.gain ?? 1),
      },
      hemisphere: {
        sky: FILM_LIGHT.sky,
        ground: FILM_LIGHT.ground,
        strength: tiers.high.hemisphereIntensity * FILM_LIGHT.hemisphere * look.hemisphere,
      },
      ambientStrength: tiers.high.ambientIntensity * FILM_LIGHT.ambient * look.ambient,
      lantern: light.lantern,
      tone: { exposure, contrast: look.tone[1], mid: look.tone[2], share: look.tone[0] },
      highlightLimit: { lit, whiteWater: white },
      // An upright phone's own look, where the shot has one.
      phoneTone: shot.portrait?.look?.tone ?? null,
      horizonAir: filmUntoneShot(
        GOLDEN_SKY.horizon.map((c) => c * HORIZON_SHARE),
        tone,
      ),
      environment: {
        // The sky, the ranges and the ground as the frame shows them, in this shot's scene light.
        skyHorizon: filmUntoneShot(GOLDEN_SKY.horizon, tone),
        skyMid: filmUntoneShot(GOLDEN_SKY.mid, tone),
        skyZenith: filmUntoneShot(GOLDEN_SKY.zenith, tone),
        ranges: filmUntoneShot(NIGHT_SKY.ranges.tone, tone),
        ground: filmUntoneShot(NIGHT_SKY.ground, tone),
      },
      mist: shot.ground?.mist ?? null,
    });
  }
  return {
    units:
      "Linear scene light, y up; azimuth is atan2(z, x) in degrees. The lights are three r160's legacy ones: on the tree, the rocks and the ground a Lambert face square to the sun gives albedo x color x strength; the coast's own shaders (ocean.js) divide that by pi.",
    shown: {
      HIGHLIGHT,
      balance: FILM_TONE.balance,
      saturation: FILM_TONE.saturation,
      shade: FILM_TONE.shade,
    },
    fog: {
      // Its near and far are fitted to the camera each frame, then drawn out by these.
      color: FILM_LIGHT.haze,
      tier: { high: fogOf(tiers.high), balanced: fogOf(tiers.balanced) },
      stretch: SHOT_AIR,
    },
    coastAir: { ...SEA.air, shadedSea: SEA.shaded },
    shots,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error("usage: node tools/freeze-light.mjs <file>");
  writeFileSync(process.argv[2], `${JSON.stringify(frozenLight(), null, 2)}\n`);
}
