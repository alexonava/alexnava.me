// The wet plain's shape beside its pictures (plain-ground.js): how far its ground stands over the terrain the page
// builds, the stones the water left and the grass at its edges. It travels with the terrain's own chunk.
import { BufferAttribute, BufferGeometry, Mesh } from "three";

// plain-lift.bin: one signed byte a unit over plain-ground.js PLAIN.broad, in hundredths of a unit.
export const PLAIN_LIFT = Object.freeze({ corner: [-68, -108], size: 256, side: 256, step: 0.01 });
const SHAPE_URLS =
  typeof __BABEL_PLAIN_SHAPE_URLS__ !== "undefined" ? JSON.parse(__BABEL_PLAIN_SHAPE_URLS__) : {};
const shapeUrl = (file) => SHAPE_URLS[file] ?? `/images/materials/${file}`;

// How far the new form stands over the terrain the page builds (plain-lift.bin), as a height over (x, z).
export function plainLift(bytes) {
  const {
    corner: [x0, z0],
    size,
    side,
    step,
  } = PLAIN_LIFT;
  if (bytes.byteLength !== side * side) throw new Error("plain-lift.bin: wrong length");
  const v = new Int8Array(bytes),
    k = side / size;
  return (x, z) => {
    const u = (x - x0) * k - 0.5,
      w = (z - z0) * k - 0.5,
      i = Math.floor(u),
      j = Math.floor(w);
    if (!(i >= 0 && j >= 0 && i < side - 1 && j < side - 1)) return 0;
    const f = u - i,
      g = w - j,
      o = j * side + i;
    return (
      step *
      ((v[o] * (1 - f) + v[o + 1] * f) * (1 - g) +
        (v[o + side] * (1 - f) + v[o + side + 1] * f) * g)
    );
  };
}
// The plain's shape beside its pictures: the lift, the stones and the grass. Each resolves to null if it cannot be had:
// the ground then keeps the height it was built with, and stands bare.
export function loadPlainShape(
  tier,
  { signal = AbortSignal.timeout?.(8000), get = globalThis.fetch } = {},
) {
  const bytes = async (url) => {
    const response = await get(url, { signal });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  };
  return {
    lift: bytes(shapeUrl("plain-lift.bin"))
      .then(plainLift)
      .catch(() => null),
    props: bytes(shapeUrl(tier === "balanced" ? "plain-props-balanced.bin" : "plain-props.bin"))
      .then((b) => readPlainProps(b))
      .catch(() => null),
  };
}

// The two meshes, in the grass's material (estate-ground-detail.js grassMaterial(): `aGrass` is each vertex's sway in
// units and its normal's lean to the sky, both 0 on a stone).
export function plainPropMeshes({ stones, grass }, material) {
  const sway = new Float32Array((grass.position.length / 3) * 2);
  for (let i = 0; i < sway.length; i += 2) {
    const t = grass.sway[i >> 1];
    sway[i] = 0.05 * t * t;
    sway[i + 1] = 0.45; // its normal leans this far to the sky
  }
  return [
    ["estate-plain-stones", stones, new Float32Array((stones.position.length / 3) * 2)],
    ["estate-plain-grass", grass, sway],
  ].map(([name, part, aGrass]) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(part.position, 3));
    geometry.setAttribute("color", new BufferAttribute(part.color, 3));
    geometry.setAttribute("aGrass", new BufferAttribute(aGrass, 2));
    geometry.setIndex(new BufferAttribute(part.index, 1));
    geometry.computeVertexNormals();
    const mesh = Object.assign(new Mesh(geometry, material), { name });
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    return mesh;
  });
}

// Stones and grass from plain-props.bin (its layout is written in Assets' props.py): one stone mesh and one grass mesh.
export function readPlainProps(buffer) {
  const d = new DataView(buffer);
  if (d.getUint32(0, false) !== 0x504c5031) throw new Error("plain-props.bin: not a PLP1 file");
  const [shapes, full, half, stones, blades] = [4, 6, 8, 10, 12].map((at) => d.getUint16(at, true)),
    high = full > half;
  const org = [16, 20, 24].map((at) => d.getFloat32(at, true)),
    scale = d.getFloat32(28, true),
    LEVEL = [icosphere(1), icosphere(2), icosphere(3)];
  let o = 32;
  const shape = new Float32Array(shapes * full * 3);
  for (let i = 0; i < shape.length; i++, o += 2) shape[i] = d.getInt16(o, true) / 20000;
  const P = [],
    I = [],
    C = [],
    N = [],
    lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  for (let k = 0; k < stones; k++, o += 16) {
    const at = [0, 2, 4].map((j, q) => d.getInt16(o + j, true) * scale + org[q]),
      size = d.getUint8(o + 6) * 0.004,
      id = d.getUint8(o + 7),
      q = [8, 9, 10, 11].map((j) => d.getInt8(o + j) / 127),
      col = [12, 13, 14].map((j) => lin(d.getUint8(o + j))),
      flat = 0.4 + d.getUint8(o + 15) / 425;
    const level = high ? (size > 0.075 ? 2 : 1) : size > 0.06 ? 1 : 0,
      n = [42, half, full][level],
      base = P.length / 3,
      l = Math.hypot(...q),
      [w, x, y, z] = q.map((v) => v / l);
    for (let i = 0; i < n; i++) {
      const s = (id * full + i) * 3,
        a = shape[s] * size,
        b = shape[s + 2] * flat * size,
        c = shape[s + 1] * size,
        tx = 2 * (y * c - z * b),
        ty = 2 * (z * a - x * c),
        tz = 2 * (x * b - y * a);
      P.push(
        at[0] + a + w * tx + y * tz - z * ty,
        at[1] + b + w * ty + z * tx - x * tz,
        at[2] + c + w * tz + x * ty - y * tx,
      );
      C.push(...col);
    }
    for (const [a, b, c] of LEVEL[level]) I.push(base + a, base + c, base + b);
  }
  const G = [],
    J = [],
    D = [],
    S = [],
    seg = high ? 9 : 5;
  for (let k = 0; k < blades; k++, o += 16) {
    const at = [0, 2, 4].map((j, q) => d.getInt16(o + j, true) * scale + org[q]),
      u = (j) => d.getUint8(o + 6 + j),
      L = u(0) * 0.01,
      W = u(1) * 0.0002,
      hd = (u(2) / 256) * 2 * Math.PI,
      lean = (u(3) * Math.PI) / 510,
      curl = (u(4) * Math.PI) / 255,
      twist = u(5) / 255,
      col = [6, 7, 8].map((j) => lin(u(j))),
      fold = u(9) / 255,
      base = G.length / 3;
    let x = 0,
      y = 0,
      last = 0,
      a0 = lean * 0.6;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) ** 1.05,
        a = lean * 0.6 + curl * t ** 1.6 + (t > fold ? 1.5 : 0),
        m = (a + a0) / 2;
      x += Math.sin(m) * (t - last) * L;
      y += Math.cos(m) * (t - last) * L;
      last = t;
      a0 = a;
      const w = W * Math.min(1, Math.max(0.04, 1.15 * (1 - t ** 2.2))),
        side = [
          -Math.sin(hd) * Math.cos(twist * t),
          Math.sin(twist * t) * 0.6,
          Math.cos(hd) * Math.cos(twist * t),
        ],
        shade = 0.55 + 0.45 * Math.min(t * 3, 1);
      for (const s of [-w, w]) {
        G.push(
          at[0] + Math.cos(hd) * x + side[0] * s,
          at[1] + y + side[1] * s,
          at[2] + Math.sin(hd) * x + side[2] * s,
        );
        D.push(...col.map((v) => v * shade));
        S.push(t);
      }
      if (i < seg)
        J.push(
          base + i * 2,
          base + i * 2 + 1,
          base + i * 2 + 3,
          base + i * 2,
          base + i * 2 + 3,
          base + i * 2 + 2,
        );
    }
  }
  if (o !== buffer.byteLength) throw new Error("plain-props.bin: wrong length");
  return {
    stones: {
      position: new Float32Array(P),
      color: new Float32Array(C),
      index: new Uint32Array(I),
    },
    grass: {
      position: new Float32Array(G),
      color: new Float32Array(D),
      index: new Uint32Array(J),
      sway: new Float32Array(S),
    },
  };
}
function icosphere(k) {
  let F = [
      [0, 11, 5],
      [0, 5, 1],
      [0, 1, 7],
      [0, 7, 10],
      [0, 10, 11],
      [1, 5, 9],
      [5, 11, 4],
      [11, 10, 2],
      [10, 7, 6],
      [7, 1, 8],
      [3, 9, 4],
      [3, 4, 2],
      [3, 2, 6],
      [3, 6, 8],
      [3, 8, 9],
      [4, 9, 5],
      [2, 4, 11],
      [6, 2, 10],
      [8, 6, 7],
      [9, 8, 1],
    ],
    n = 12;
  for (let i = 0; i < k; i++) {
    const mid = new Map(),
      m = (a, b) => {
        const q = a < b ? `${a},${b}` : `${b},${a}`;
        if (!mid.has(q)) mid.set(q, n++);
        return mid.get(q);
      },
      G = [];
    for (const [a, b, c] of F) {
      const x = m(a, b),
        y = m(b, c),
        z = m(c, a);
      G.push([a, x, z], [x, b, y], [z, y, c], [x, y, z]);
    }
    F = G;
  }
  return F;
}
