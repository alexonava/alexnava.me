import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { BufferGeometry } from "three";
import {
  cliffGeometry,
  coastGeometrySettings,
  coastGeometrySteps,
  fallsNotch,
  riverFalls,
  stackGeometry,
} from "../src/scene/ocean.js";
import { filmHeight, RIVER_LINE } from "../src/scene/terrain-build.js";

const context = { window: { BabelSite: {} } };
vm.runInNewContext(
  readFileSync(new URL("../src/scene/helpers.js", import.meta.url), "utf8"),
  context,
);
const height = filmHeight(context.window.BabelSite.scene.groundHeight, true),
  drop = riverFalls(RIVER_LINE),
  // Captured from the synchronous constructors on 2026-10-24 for the selected
  // faulted crown. coast-geometry separately locks the original inner shelf,
  // complete waterfall collar, deep face and formations against independent
  // earlier-source evidence. Stack buffers stay fixed.
  // Include every attribute's bytes, in order, and the complete index buffer.
  baseline = {
    high: [
      "29f03a0ed08378025778250897689d5c0ac2fd99450a3775d27b00c356ac5bb0",
      "50cc3e86adeb69d114106c98a5717601d5c65d2a524d1cb842fdd3d5c02326d6",
    ],
    balanced: [
      "3f563ab716cbd38c6da033baa65babe541222380ad80a91a534107e374028b8d",
      "5409d1d0c1b9992b400f49ceb9ea26873494b31eee5e37f16b053ea79385ea69",
    ],
  };
// A stack's shape is its baseline's to the byte. Its third cliff attribute was a constant 1; it
// now carries the height up the stack itself, so its beds lean with it (checked below).
function shape(geometry) {
  const plain = geometry.clone(),
    marks = plain.attributes.aCliff;
  for (let i = 0; i < marks.count; i++) marks.setZ(i, 1);
  return plain;
}
function fingerprint(geometry) {
  const hash = createHash("sha256");
  for (const [name, attribute] of Object.entries(geometry.attributes))
    hash
      .update(name)
      .update(
        Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength),
      );
  if (geometry.index) hash.update(Buffer.from(geometry.index.array.buffer));
  return hash.digest("hex");
}
function drain(steps) {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
function watchBuffers(t) {
  const buffers = new Map(),
    setAttribute = BufferGeometry.prototype.setAttribute,
    dispose = BufferGeometry.prototype.dispose;
  t.mock.method(BufferGeometry.prototype, "setAttribute", function (...args) {
    if (!buffers.has(this)) buffers.set(this, 0);
    return setAttribute.apply(this, args);
  });
  t.mock.method(BufferGeometry.prototype, "dispose", function () {
    if (buffers.has(this)) buffers.set(this, buffers.get(this) + 1);
    return dispose.call(this);
  });
  return buffers;
}

for (const tier of ["high", "balanced"])
  test(`${tier} cooperative coast preserves every synchronous geometry byte and bounded sampling slices`, () => {
    const settings = coastGeometrySettings(tier),
      original = [
        cliffGeometry(height, settings.cliff, 190, fallsNotch(drop)),
        stackGeometry(settings.stacks),
      ];
    let calls = 0,
      previous = 0,
      slices = 0,
      prepared;
    const steps = coastGeometrySteps(
      (...args) => {
        calls++;
        return height(...args);
      },
      tier,
      drop,
    );
    try {
      for (;;) {
        const next = steps.next();
        // Eight cliff columns, each with shelfRows taps and one lip tap;
        // buttresses have only one height tap per column.
        assert.ok(calls - previous <= 8 * (settings.cliff.shelfRows + 1));
        previous = calls;
        slices++;
        if (next.done) {
          prepared = next.value;
          break;
        }
      }
      assert.ok(slices > 150, "preparation can yield throughout both expensive builders");
      for (const [i, geometry] of [prepared.cliff, prepared.stacks].entries()) {
        assert.equal(
          fingerprint(i ? shape(geometry) : geometry),
          baseline[tier][i],
          "physical bedding byte baseline",
        );
        if (i) {
          const up = geometry.attributes.aCliff.array.filter((_, at) => at % 3 === 2);
          assert.ok(up.every((n) => n >= 1));
          assert.ok(Math.max(...up) > 1 + settings.stacks.base + 15, "beds run up the stack");
        }
        assert.deepEqual(geometry.groups, original[i].groups);
        assert.deepEqual(geometry.userData, original[i].userData);
        assert.deepEqual(geometry.index?.array, original[i].index?.array);
        assert.deepEqual(Object.keys(geometry.attributes), Object.keys(original[i].attributes));
        for (const [name, attribute] of Object.entries(geometry.attributes))
          assert.deepEqual(attribute.array, original[i].attributes[name].array, name);
      }
      assert.ok(
        prepared.cliff.index.count / 3 + prepared.stacks.attributes.position.count / 3 <=
          settings.maxTriangles,
      );
    } finally {
      steps.return();
      for (const geometry of [...original, prepared?.cliff, prepared?.stacks]) geometry?.dispose();
    }
  });

for (const method of ["return", "throw"])
  for (const phase of ["early", "packing-cliff", "finished-cliff", "packing-stacks"])
    test(`${method} during ${phase} releases every constructed coast buffer exactly once`, (t) => {
      const buffers = watchBuffers(t),
        steps = coastGeometrySteps(height, "high", drop);
      let stopped = false;
      try {
        for (let i = 0; i < 1000; i++) {
          const next = steps.next(),
            first = [...buffers.keys()][0];
          assert.equal(next.done, false);
          if (
            phase === "early" ||
            (phase === "packing-cliff" && first && !first.attributes.normal) ||
            (phase === "finished-cliff" && first?.attributes.normal) ||
            (phase === "packing-stacks" && buffers.size === 2)
          ) {
            stopped = true;
            break;
          }
        }
        assert.ok(stopped, `reached ${phase}`);
        if (method === "throw") assert.throws(() => steps.throw(new Error("retired")), /retired/);
        else assert.equal(steps.return().done, true);
        assert.equal(steps.return().done, true, "repeated cancellation is inert");
        assert.equal(buffers.size, phase === "early" ? 0 : phase === "packing-stacks" ? 2 : 1);
        for (const count of buffers.values()) assert.equal(count, 1);
      } finally {
        steps.return();
      }
    });

test("successful preparation transfers ownership and closing its iterator cannot free handed-off buffers", (t) => {
  const buffers = watchBuffers(t),
    steps = coastGeometrySteps(height, "balanced", drop),
    prepared = drain(steps);
  assert.equal(buffers.size, 2);
  steps.return();
  assert.deepEqual([...buffers.values()], [0, 0]);
  prepared.cliff.dispose();
  prepared.stacks.dispose();
  assert.deepEqual([...buffers.values()], [1, 1]);
});
