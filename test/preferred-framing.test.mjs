import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DIRECTED_SHOTS,
  DIRECT_VIEW,
  isUprightPhone,
  resolveDirectedShot,
} from "../src/scene/directed-shots.js";
import { COAST_SHOTS } from "../src/scene/ocean.js";
import { PHONES, beforePhones } from "./support/phone-framing.mjs";

// Independently captured from the owner's selected before version. Lighting,
// surface response and optical softness can evolve without changing its cameras.
const approved = JSON.parse(
  readFileSync(new URL("./support/preferred-framing-approved.json", import.meta.url), "utf8"),
);
approved.shots = framingOnly(approved.shots);
// The owner's ask of 2026-12-27: each shot framed for the phone. Those views alone, over the before,
// and The watch's own for sideways phones, squarish windows and low ones (`watch`).
const phones = JSON.parse(
  readFileSync(new URL("./support/phone-framing-approved.json", import.meta.url), "utf8"),
);
function framingOnly(value) {
  if (Array.isArray(value)) return value.map(framingOnly);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          !["light", "ground", "lens", "look", "sun", "growth", "fill", "shade", "hold"].includes(
            key,
          ),
      )
      .map(([key, item]) => [key, framingOnly(item)])
      // A viewport variant that changes the light alone frames nothing (the sizes below hold it to that).
      .filter(([key, item]) => key !== "tablet" || Object.keys(item).length > 0),
  );
}

test("the three selected cameras retain the selected before framing and every viewport variant", () => {
  assert.equal(approved.source, "046ba230f9cdc273a76210a1272eb8e8417d2296");
  const shots = [...DIRECTED_SHOTS.watch, ...COAST_SHOTS];
  // (The falls' lens is the owner's of 2026-12-29: tall-falls.test.mjs.)
  assert.equal(shots.length, 3);
  assert.deepEqual(framingOnly(shots.map(beforePhones)), approved.shots);
  for (const [index, shot] of shots.entries()) {
    for (const [width, height] of [
      [1920, 1080],
      [2560, 1080],
      [1440, 900],
      [1080, 1920],
      [820, 1180],
      [844, 390],
      [700, 480],
      [568, 320],
      // Around the phones: tablets from 600 px wide, and every window at least as wide as tall.
      [600, 900],
      [600, 750],
      [599, 838],
      [480, 671],
      [599, 599],
      [599, 499],
      [430, 400],
    ]) {
      assert.equal(isUprightPhone(width, height), false);
      assert.deepEqual(
        beforePhones(resolveDirectedShot(beforePhones(framingOnly(shot)), width, height)),
        resolveDirectedShot(approved.shots[index], width, height),
        `${shot.name} ${width}x${height}`,
      );
    }
  }
});

test("upright phones, and they alone, take each shot's own phone framing over the before", () => {
  const shots = [...DIRECTED_SHOTS.watch, ...COAST_SHOTS];
  assert.deepEqual(
    phones.shots.map((shot) => shot.name),
    shots.map((shot) => shot.name),
  );
  for (const [index, shot] of shots.entries()) {
    const { measure, fit, ...phone } = framingOnly(shot.phone),
      { name, ...own } = phones.shots[index];
    assert.deepEqual(phone, own, `${name}: its phone framing`);
    // The watch is set down directly; every other shot is fitted as its kind is.
    const direct = name === "The watch";
    assert.equal(measure, direct ? DIRECT_VIEW.measure : undefined, name);
    assert.equal(fit, direct ? DIRECT_VIEW.fit : undefined, name);
    for (const [width, height] of [...PHONES, [599, 839], [480, 672], [320, 454]]) {
      assert.equal(isUprightPhone(width, height), true);
      const view = resolveDirectedShot(framingOnly(shot), width, height);
      assert.equal(view.measure, measure);
      assert.equal(view.fit, fit);
      for (const key of ["measure", "fit"]) delete view[key];
      assert.deepEqual(
        beforePhones(view),
        { ...approved.shots[index], ...approved.shots[index].portrait, ...own },
        `${name} ${width}x${height}`,
      );
    }
    // The evening is what upright frames had: a phone's look may only add how its water is drawn.
    const { foam, face, pool, ...look } = shot.phone.look ?? {};
    if (shot.phone.look)
      assert.deepEqual(look, shot.portrait?.look ?? shot.look, `${name}: its light`);
    for (const key of ["light", "ground", "lens", "growth", "fill", "shade", "hold"])
      assert.equal(shot.phone[key], undefined, `${name}: ${key} is the shot's own`);
    // Over the fault alone leaves the sun's path off the sea, which lies behind its words there.
    const { road, ...sun } = shot.sun ?? {};
    assert.deepEqual(
      shot.phone.sun,
      name === "Over the fault" ? sun : undefined,
      `${name}: its sun`,
    );
  }
  // The foam's drifts on the two coast shots; neither sees the falls from before.
  assert.deepEqual(
    COAST_SHOTS.map(({ look, phone }) => [look.foam, look.face, phone.look.foam, phone.look.face]),
    [
      [undefined, undefined, 1, undefined],
      [undefined, undefined, 1, undefined],
    ],
  );
});

test("The watch takes its own view on sideways phones, squarish windows and low ones, and nowhere else", () => {
  const watch = DIRECTED_SHOTS.watch[0];
  for (const [key, own] of Object.entries(phones.watch)) {
    const { measure, fit, ...view } = watch[key];
    assert.deepEqual(view, own, key);
    assert.equal(measure, key === "low" ? undefined : DIRECT_VIEW.measure, key);
    assert.equal(fit, key === "low" ? undefined : DIRECT_VIEW.fit, key);
  }
  for (const [key, sizes] of Object.entries({
    landscape: "667x375 740x360 844x390 932x430 1200x480 1440x500",
    compact: "568x320 599x360",
    squat: "700x500 599x499 440x300 640x520 760x501 760x750",
    square: "500x500 599x501 500x680 590x800 600x779 1000x1000 1024x1300",
    low: "761x640 900x600 999x990 1024x600 1280x720 1366x768 1536x730 1600x900 1920x950 1700x1000",
    // What the owner picked stays: desktops, tablets held either way and portrait monitors.
    portrait: "1080x1920 1200x1600",
    tablet: "600x780 768x1024 820x1180 834x1194 1024x1366",
    phone: "390x844 390x664 320x454",
    base: "1440x900 1280x800 1680x1050 1920x1080 1920x1200 2560x1080 2560x1440 3440x1440 1024x768 1180x820 1366x1024",
  }))
    for (const size of sizes.split(" ")) {
      const [width, height] = size.split("x").map(Number),
        over = ["tablet", "phone"].includes(key) ? watch.portrait : {};
      assert.deepEqual(
        { ...resolveDirectedShot(watch, width, height) },
        { ...watch, ...over, ...watch[key] },
        `${size} takes ${key}`,
      );
    }
});
