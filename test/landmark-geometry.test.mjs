// The delivered tree: both tiers as approved, inside what the page can hold, and whole.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Vector3 } from "three";
import { modelBytes, parseGlb, readAccessor } from "./support/glb.mjs";

const baseline = JSON.parse(
  readFileSync(new URL("./support/landmark-baseline.json", import.meta.url)),
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const point = (attribute, i) => new Vector3().fromBufferAttribute(attribute, i);
// A lossy WebP's size, from its VP8 frame header.
const webpSize = (bytes) => {
  assert.equal(bytes.toString("latin1", 8, 16), "WEBPVP8 ");
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
};

for (const tier of ["high", "balanced"]) {
  const name = `tree-${tier}`,
    reference = baseline[name],
    bytes = modelBytes("tree", tier),
    glb = parseGlb(bytes),
    primitive = glb.json.meshes[0].primitives[0],
    { POSITION, NORMAL, TEXCOORD_0 } = Object.fromEntries(
      Object.entries(primitive.attributes).map(([key, i]) => [key, readAccessor(glb, i)]),
    ),
    index = readAccessor(glb, primitive.indices);

  test(`${name} is the approved file, within its budget, with the tree's old bounds`, () => {
    assert.equal(sha(bytes), reference.sha256, "visually approved result");
    assert.ok(bytes.length <= reference.maxBytes, `${bytes.length} bytes`);
    assert.ok(index.count / 3 <= reference.maxTriangles);
    assert.ok(index.array instanceof Uint16Array);
    assert.deepEqual(Object.keys(primitive.attributes), ["POSITION", "NORMAL", "TEXCOORD_0"]);
    const { min, max } = glb.json.accessors[primitive.attributes.POSITION];
    assert.deepEqual([min, max], reference.bounds, "the outline and the ground contacts");
    const sizes = glb.json.images.map(({ bufferView }) => {
      const view = glb.json.bufferViews[bufferView],
        start = glb.bin + (view.byteOffset || 0);
      return webpSize(bytes.subarray(start, start + view.byteLength))[0];
    });
    assert.deepEqual(sizes, reference.maps, "colour, sky-roughness-flame and normal");
  });

  test(`${name} has no empty face, lost normal or stray map coordinate`, () => {
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => point(POSITION, index.getX(i + k)));
      assert.ok(b.sub(a).cross(c.sub(a)).lengthSq() > 0, `face ${i / 3} is empty`);
    }
    for (let i = 0; i < NORMAL.count; i++) {
      assert.ok(Math.abs(point(NORMAL, i).length() - 1) < 0.02, `${i}: normal`);
      assert.ok(TEXCOORD_0.getX(i) > 0 && TEXCOORD_0.getX(i) < 1);
      assert.ok(TEXCOORD_0.getY(i) > 0 && TEXCOORD_0.getY(i) < 1);
    }
  });

  test(`${name} is one piece: no twig or crumb floats`, () => {
    const ids = new Map(),
      id = Array.from({ length: POSITION.count }, (_, i) => {
        const key = POSITION.array.subarray(i * 3, i * 3 + 3).join();
        if (!ids.has(key)) ids.set(key, ids.size);
        return ids.get(key);
      }),
      parent = [...ids.values()],
      find = (x) => {
        while (parent[x] !== x) x = parent[x] = parent[parent[x]];
        return x;
      };
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => find(id[index.getX(i + k)]));
      parent[a] = b;
      parent[find(b)] = find(c);
    }
    const whole = find(id[index.getX(0)]);
    assert.ok(id.every((x) => find(x) === whole));
  });
}
