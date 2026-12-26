import assert from "node:assert/strict";
import test, { after } from "node:test";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from "three";
import {
  ARCHITECTURE_ASSET_BUDGETS,
  ARCHITECTURE_ASSET_URLS,
  createArchitectureAssetController,
  loadArchitectureAsset,
} from "../src/scene/architecture-assets.js";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "./support/glb.mjs";

const flush = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function asset(name, events = []) {
  const counts = { geometry: 0, material: 0, color: 0, roughness: 0, bitmap: 0 };
  const bitmap = {
    close() {
      counts.bitmap += 1;
      events.push(`${name}:bitmap`);
    },
  };
  const geometry = new BoxGeometry();
  const material = new MeshStandardMaterial();
  const color = new Texture(bitmap);
  const roughness = new Texture(bitmap);
  material.map = color;
  material.roughnessMap = roughness;
  for (const [kind, resource] of Object.entries({ geometry, material, color, roughness })) {
    resource.addEventListener("dispose", () => {
      counts[kind] += 1;
      events.push(`${name}:${kind}`);
    });
  }
  const scene = new Group();
  scene.add(new Mesh(geometry, material), new Mesh(geometry, [material, material]));
  return { scene, scenes: [scene], counts, geometry, material, color, roughness, bitmap };
}

// The watch loads no model: its channel waits on the scene's stage, which each
// test settles (or fails) by hand. The tree and the optional lantern download.
function harness(options = {}) {
  const requests = [],
    stages = [],
    statuses = [],
    watchReady = [],
    treeReady = [],
    events = [];
  const controller = createArchitectureAssetController({
    ...options,
    loadAsset(url, { signal, tier, role }) {
      const { promise, resolve, reject } = deferred();
      requests.push({ url, signal, tier, role, resolve, reject });
      return promise;
    },
    stage() {
      const { promise, resolve, reject } = deferred();
      stages.push({ resolve, reject });
      return promise;
    },
    onStatus(status) {
      statuses.push(status);
    },
    onWatchReady(asset, context) {
      watchReady.push({ asset, context });
      events.push("watch:ready");
      if (options.failWatchReady) throw new Error("commit failed");
      return () => {
        events.push("watch:cleanup");
      };
    },
    onTreeReady(asset, context) {
      treeReady.push({ asset, context });
      events.push("tree:ready");
      if (options.failTreeReady) throw new Error("assembly failed");
      return () => {
        events.push("tree:cleanup");
      };
    },
    onRestoreWatch() {
      events.push("watch:restore");
    },
    onRestoreTree() {
      events.push("tree:restore");
      if (options.failTreeRestore) throw new Error("restoration failed");
    },
  });
  return { controller, requests, stages, statuses, watchReady, treeReady, events };
}

function request(h, role, tier = "high") {
  return h.requests.findLast((record) => record.role === role && record.tier === tier);
}

// The watch's stage for a run, in start order (the latest by default).
function stage(h, index = -1) {
  return h.stages.at(index);
}

function complete(h, roles = ["tree"], tier = "high") {
  return roles.map((role) => {
    const parsed = asset(`${tier}-${role}`, h.events);
    request(h, role, tier).resolve(parsed);
    return parsed;
  });
}

function lastStatus(h, kind) {
  return h.statuses.findLast((status) => status.kind === kind);
}

function assertReleased(parsed, expected = 1) {
  assert.deepEqual(Object.values(parsed.counts), Array(5).fill(expected));
}

test("architecture loads require live high/balanced quality and repeated state does not reload", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" });
  h.controller.applyQuality({ tier: "balanced" });
  assert.equal(h.requests.length + h.stages.length, 0);
  h.controller.setQuality({ tier: "low" }, true);
  h.controller.setQuality({ tier: "unknown" }, true);
  assert.equal(h.requests.length + h.stages.length, 0);
  h.controller.setQuality({ tier: "high" }, true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  h.controller.applyQuality({ tier: "high" });
  h.controller.setLive(true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  h.controller.dispose();
});

test("the live gate stages the watch and requests only the selected tree and lantern", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" });
  h.controller.setQuality({ tier: "low" }, true);
  assert.equal(h.requests.length + h.stages.length, 0);
  h.controller.setQuality({ tier: "high" }, true);
  assert.deepEqual(
    h.requests.map(({ role }) => role),
    ["tree", "lantern"],
  );
  assert.deepEqual(
    h.requests.map(({ url }) => url),
    [ARCHITECTURE_ASSET_URLS.high.tree, ARCHITECTURE_ASSET_URLS.high.lantern],
  );
  assert.equal(h.stages.length, 1);
  h.controller.applyQuality({ tier: "high" });
  h.controller.setLive(true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  const [tree] = complete(h);
  await flush();
  assert.equal(h.treeReady.length, 1);
  assert.ok(h.treeReady[0].asset === tree);
  assert.equal(h.treeReady[0].context.tier, "high");
  assert.equal(h.watchReady.length, 0, "the watch commits only once its stage settles");
  stage(h).resolve();
  await flush();
  assert.equal(h.watchReady.length, 1);
  assert.equal(h.watchReady[0].asset, undefined, "the watch borrows no model");
  assert.equal(h.watchReady[0].context.tier, "high");
  assert.deepEqual(
    h.statuses.map(({ kind, status }) => `${kind}:${status}`),
    [
      "watch:procedural",
      "tree:procedural",
      "lantern:procedural",
      "watch:loading",
      "tree:loading",
      "lantern:loading",
      "tree:ready",
      "watch:ready",
    ],
  );
  assertReleased(tree, 0);
  h.controller.applyQuality({ tier: "low" });
  for (const kind of ["watch", "tree"])
    assert.ok(h.events.indexOf(`${kind}:restore`) < h.events.indexOf(`${kind}:cleanup`), kind);
  assert.ok(h.events.indexOf("tree:cleanup") < h.events.indexOf("high-tree:geometry"));
  assertReleased(tree);
  assert.equal(h.controller.dispose(), true);
  assert.equal(h.controller.dispose(), false);
});

test("a stale stage or tree parse after a quality change is ignored and keeps current assets alive", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  const highRequests = h.requests.slice();
  h.controller.applyQuality({ tier: "balanced" });
  assert.ok(highRequests.every(({ signal }) => signal.aborted));
  assert.deepEqual(
    h.requests.map(({ tier, role }) => [tier, role]),
    [
      ["high", "tree"],
      ["high", "lantern"],
      ["balanced", "tree"],
      ["balanced", "lantern"],
    ],
  );
  assert.equal(h.stages.length, 2);
  stage(h, 1).resolve();
  const current = complete(h, ["tree"], "balanced");
  await flush();
  stage(h, 0).resolve();
  const stale = complete(h);
  await flush();
  stale.forEach((parsed) => assertReleased(parsed));
  current.forEach((parsed) => assertReleased(parsed, 0));
  assert.equal(h.watchReady.length, 1);
  assert.equal(h.watchReady[0].context.tier, "balanced");
  assert.equal(h.treeReady.length, 1);
  assert.equal(h.treeReady[0].context.tier, "balanced");
  h.controller.dispose();
  current.forEach((parsed) => assertReleased(parsed));
});

test("a rejected stage or a failed watch commit falls back without interrupting the tree", async () => {
  for (const failWatchReady of [false, true]) {
    const h = harness({ failWatchReady });
    h.controller.setQuality({ tier: "high" }, true);
    const [tree] = complete(h);
    if (failWatchReady) stage(h).resolve();
    else stage(h).reject(new Error("environment capture failed"));
    await flush();
    assert.deepEqual(
      { ...lastStatus(h, "watch") },
      { kind: "watch", status: "fallback", tier: "high", reason: "asset-unavailable" },
    );
    assert.equal(h.watchReady.length, Number(failWatchReady));
    if (failWatchReady)
      assert.ok(
        h.events.indexOf("watch:ready") < h.events.indexOf("watch:restore"),
        "a failed commit is restored",
      );
    assert.equal(h.treeReady.length, 1);
    assert.equal(lastStatus(h, "tree").status, "ready");
    assertReleased(tree, 0);
    assert.equal(request(h, "tree").signal.aborted, false);
    h.controller.applyQuality({ tier: "high" });
    h.controller.setLive(true);
    assert.equal(h.requests.length, 2, "failed loads do not retry every frame");
    assert.equal(h.stages.length, 1);
    h.controller.dispose();
    assertReleased(tree);
  }
});

test("late tree parses after low quality, gate closure, or teardown are released and never commit", async () => {
  for (const action of ["low", "gate", "dispose"]) {
    const h = harness();
    h.controller.setQuality({ tier: "high" }, true);
    stage(h).resolve();
    await flush();
    assert.equal(h.watchReady.length, 1);
    if (action === "low") h.controller.applyQuality({ tier: "low" });
    else if (action === "gate") h.controller.setLive(false);
    else h.controller.dispose();
    assert.equal(request(h, "tree").signal.aborted, true);
    assert.ok(h.events.indexOf("watch:restore") < h.events.indexOf("watch:cleanup"));
    const [lateTree] = complete(h);
    await flush();
    assertReleased(lateTree);
    assert.equal(h.treeReady.length, 0);
    h.controller.dispose();
    assertReleased(lateTree);
  }
});

test("tree failure is independent and a controlled tier change restages and retries once", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  stage(h).resolve();
  request(h, "tree").reject(new Error("image unavailable"));
  await flush();
  assert.equal(h.watchReady.length, 1);
  assert.equal(h.treeReady.length, 0);
  assert.equal(lastStatus(h, "watch").status, "ready");
  assert.equal(lastStatus(h, "tree").status, "fallback");
  for (let index = 0; index < 4; index += 1) h.controller.applyQuality({ tier: "high" });
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  h.controller.applyQuality({ tier: "balanced" });
  assert.equal(h.requests.length, 4);
  assert.equal(h.stages.length, 2);
  assert.ok(h.events.indexOf("watch:restore") < h.events.indexOf("watch:cleanup"));
  stage(h).resolve();
  const balanced = complete(h, ["tree"], "balanced");
  await flush();
  assert.equal(h.watchReady.length, 2);
  assert.equal(h.watchReady[1].context.tier, "balanced");
  assert.equal(h.treeReady.length, 1);
  h.controller.dispose();
  balanced.forEach((parsed) => assertReleased(parsed));
});

test("a pinned asset tier keeps live models through adaptive profile changes without refetching", async () => {
  const h = harness();
  // Scene order: quality is applied before the first frame opens the live gate.
  h.controller.applyQuality({ tier: "balanced" }, { pixelRatio: 1.5, assetTier: "high" });
  assert.equal(h.requests.length + h.stages.length, 0);
  h.controller.setLive(true);
  assert.deepEqual(
    h.requests.map(({ tier, role }) => [tier, role]),
    [
      ["high", "tree"],
      ["high", "lantern"],
    ],
  );
  assert.equal(h.stages.length, 1);
  stage(h).resolve();
  const parsed = complete(h);
  await flush();
  assert.equal(h.watchReady.length, 1);
  assert.equal(h.treeReady.length, 1);
  const statusCount = h.statuses.length;
  for (const tier of ["balanced", "low", "high", "balanced"]) {
    assert.equal(h.controller.applyQuality({ tier }, { pixelRatio: 1, assetTier: "high" }), false);
  }
  assert.equal(h.controller.setQuality({ tier: "low" }, true, { assetTier: "high" }), false);
  assert.equal(h.requests.length, 2, "no other tier is downloaded");
  assert.equal(h.stages.length, 1, "the watch is not staged again");
  assert.ok(h.requests.every(({ signal }) => !signal.aborted));
  assert.equal(h.statuses.length, statusCount, "no procedural or loading status is published");
  assert.ok(!h.events.some((event) => event.endsWith(":restore")), "live models are never blanked");
  assert.ok(h.statuses.every(({ tier }) => tier === "high"));
  parsed.forEach((model) => assertReleased(model, 0));
  h.controller.dispose();
  parsed.forEach((model) => assertReleased(model));
});

test("stale high-quality parses that land first cannot replace or free a newer balanced assembly", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  const oldRequests = h.requests.slice();
  h.controller.applyQuality({ tier: "balanced" });
  assert.ok(oldRequests.every(({ signal }) => signal.aborted));
  stage(h, 0).resolve();
  const stale = complete(h);
  await flush();
  stale.forEach((parsed) => assertReleased(parsed));
  assert.equal(h.watchReady.length + h.treeReady.length, 0);
  stage(h, 1).resolve();
  const current = complete(h, ["tree"], "balanced");
  await flush();
  current.forEach((parsed) => assertReleased(parsed, 0));
  assert.equal(h.watchReady.length, 1);
  assert.equal(h.watchReady[0].context.tier, "balanced");
  assert.equal(h.treeReady.length, 1);
  assert.ok(h.treeReady[0].asset === current[0]);
  h.controller.dispose();
  current.forEach((parsed) => assertReleased(parsed));
  stale.forEach((parsed) => assertReleased(parsed));
});

test("low quality or closing the live gate restores before disposal and ignores a later stage", async () => {
  for (const action of ["low", "gate", "dispose"]) {
    const h = harness();
    h.controller.setQuality({ tier: "high" }, true);
    const [tree] = complete(h);
    await flush();
    if (action === "low") h.controller.applyQuality({ tier: "low" });
    else if (action === "gate") h.controller.setLive(false);
    else h.controller.dispose();
    assertReleased(tree);
    assert.ok(h.events.indexOf("tree:restore") < h.events.indexOf("tree:cleanup"));
    assert.ok(h.events.indexOf("tree:cleanup") < h.events.indexOf("high-tree:geometry"));
    stage(h).resolve();
    await flush();
    assert.equal(h.watchReady.length, 0);
    assert.ok(!h.statuses.some(({ kind, status }) => kind === "watch" && status === "ready"));
    if (action !== "dispose") assert.equal(h.controller.dispose(), true);
    assert.equal(h.controller.dispose(), false);
    assert.equal(h.controller.setLive(true), false);
    assert.equal(h.controller.applyQuality({ tier: "high" }), false);
    assert.equal(h.stages.length, 1, "a disposed controller stages nothing");
    assertReleased(tree);
  }
});

test("shared scene resources dispose once and shared images close after all texture disposals", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  const shared = asset("shared", h.events);
  request(h, "tree").resolve(shared);
  request(h, "lantern").resolve(shared);
  await flush();
  assert.equal(h.treeReady.length, 1);
  assert.equal(lastStatus(h, "lantern").status, "ready");
  assertReleased(shared, 0);
  h.controller.dispose();
  assertReleased(shared);
  assert.ok(h.events.indexOf("tree:restore") < h.events.indexOf("shared:geometry"));
  assert.ok(h.events.indexOf("shared:color") < h.events.indexOf("shared:bitmap"));
  assert.ok(h.events.indexOf("shared:roughness") < h.events.indexOf("shared:bitmap"));
});

test("a throwing tree assembly and restore free the tree's model without breaking the watch", async () => {
  const h = harness({ failTreeReady: true, failTreeRestore: true });
  h.controller.setQuality({ tier: "high" }, true);
  stage(h).resolve();
  const [tree] = complete(h);
  await flush();
  assertReleased(tree);
  assert.ok(h.events.indexOf("tree:ready") < h.events.indexOf("tree:restore"));
  assert.ok(h.events.indexOf("tree:restore") < h.events.indexOf("high-tree:geometry"));
  assert.equal(lastStatus(h, "tree").status, "fallback");
  assert.equal(lastStatus(h, "watch").status, "ready");
  assert.equal(h.watchReady.length, 1);
  h.controller.dispose();
  assertReleased(tree);
});

test("custom hashed URLs are used and invalid parsed assets never commit", async () => {
  const urls = { high: { tree: "/models/tree.a1b2.glb" } };
  const h = harness({ urls });
  h.controller.setQuality({ tier: "high" }, true);
  assert.deepEqual(
    h.requests.map(({ url }) => url),
    [urls.high.tree],
  );
  const invalid = asset("invalid", h.events);
  invalid.scene.isObject3D = false;
  request(h, "tree").resolve(invalid);
  await flush();
  assertReleased(invalid);
  assert.equal(h.treeReady.length, 0);
  assert.equal(lastStatus(h, "tree").status, "fallback");
  h.controller.dispose();
});

test("reopening the live gate retries failed loads once without a per-frame retry loop", async () => {
  const h = harness();
  h.controller.applyQuality({ tier: "balanced" });
  h.controller.setLive(true);
  h.requests.forEach(({ reject }) => reject(new Error("offline")));
  h.stages.forEach(({ reject }) => reject(new Error("offline")));
  await flush();
  assert.equal(lastStatus(h, "watch").status, "fallback");
  assert.equal(lastStatus(h, "tree").status, "fallback");
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  h.controller.setLive(true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.stages.length, 1);
  h.controller.setLive(false);
  h.controller.setLive(true);
  assert.equal(h.requests.length, 4);
  assert.equal(h.stages.length, 2);
  h.controller.dispose();
});

test("optional lantern loads independently and its failure cannot block the tree", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  assert.deepEqual(
    h.requests.map(({ role }) => role),
    ["tree", "lantern"],
  );
  const [tree] = complete(h);
  await flush();
  assert.equal(h.treeReady.length, 1);
  assert.equal(lastStatus(h, "lantern").status, "loading");
  request(h, "lantern").reject(new Error("404 or image decode failed"));
  await flush();
  assert.equal(lastStatus(h, "lantern").status, "fallback");
  assertReleased(tree, 0);
  assert.equal(request(h, "tree").signal.aborted, false);
  h.controller.dispose();
  assertReleased(tree);
});

test("optional lantern releases staged and late parses after tier switches, gate closure and disposal", async () => {
  for (const action of ["tier", "gate", "dispose"]) {
    const ready = [],
      events = [];
    const h = harness({
      onLanternReady(parsed, { tier }) {
        ready.push(tier);
        return () => events.push("cleanup");
      },
    });
    h.controller.setQuality({ tier: "high" }, true);
    const old = request(h, "lantern");
    if (action === "tier") h.controller.applyQuality({ tier: "balanced" });
    else if (action === "gate") h.controller.setLive(false);
    else h.controller.dispose();
    assert.equal(old.signal.aborted, true);
    const stale = asset("stale");
    old.resolve(stale);
    await flush();
    assertReleased(stale);
    assert.deepEqual(ready, []);
    if (action === "tier") {
      const current = asset("balanced", events);
      request(h, "lantern", "balanced").resolve(current);
      await flush();
      assert.deepEqual(ready, ["balanced"]);
      assertReleased(current, 0);
      h.controller.applyQuality({ tier: "low" }, { assetTier: "balanced" });
      assertReleased(current, 0, "adaptive cost changes keep the startup model tier");
      h.controller.dispose();
      assertReleased(current);
      assert.ok(events.indexOf("cleanup") < events.indexOf("balanced:geometry"));
    }
    h.controller.dispose();
  }
});

test("opening deadline cancels only the optional lantern and releases its late parse", async () => {
  const h = harness();
  h.controller.setQuality({ tier: "high" }, true);
  const late = request(h, "lantern");
  assert.equal(h.controller.cancelOptional("tree"), false);
  assert.equal(h.controller.cancelOptional("lantern"), true);
  assert.equal(late.signal.aborted, true);
  assert.equal(request(h, "tree").signal.aborted, false);
  const stale = asset("late-lantern");
  late.resolve(stale);
  await flush();
  assertReleased(stale);
  assert.equal(h.statuses.at(-1).reason, "opening-deadline");
  h.controller.dispose();
});

function glb(json, binary = Buffer.alloc(0)) {
  const source = Buffer.from(JSON.stringify(json));
  const jsonLength = Math.ceil(source.length / 4) * 4;
  const binaryLength = Math.ceil(binary.length / 4) * 4;
  const buffer = Buffer.alloc(20 + jsonLength + (binary.length ? 8 + binaryLength : 0), 0x20);
  buffer.writeUInt32LE(0x46546c67, 0);
  buffer.writeUInt32LE(2, 4);
  buffer.writeUInt32LE(buffer.length, 8);
  buffer.writeUInt32LE(jsonLength, 12);
  buffer.writeUInt32LE(0x4e4f534a, 16);
  source.copy(buffer, 20);
  if (binary.length) {
    buffer.writeUInt32LE(binaryLength, 20 + jsonLength);
    buffer.writeUInt32LE(0x004e4942, 24 + jsonLength);
    binary.copy(buffer, 28 + jsonLength);
  }
  return buffer;
}

test("the real loader fetches with its abort signal and parses a self-contained static GLB", async () => {
  const previousFetch = globalThis.fetch;
  const abort = new AbortController();
  const data = glb({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [] });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, signal: options.signal });
    return new Response(data);
  };
  try {
    const parsed = await loadArchitectureAsset(ARCHITECTURE_ASSET_URLS.high.tree, {
      signal: abort.signal,
      tier: "high",
    });
    assert.ok(parsed.scene.isObject3D);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].signal, abort.signal);
    assert.equal(requests[0].url, "/images/architecture/tree-high.glb");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("the real loader rejects oversized, malformed, external, animated, and decoder-dependent assets", async () => {
  const previousFetch = globalThis.fetch;
  const context = { signal: new AbortController().signal, tier: "balanced" };
  const base = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [] };
  const cases = [
    { data: Buffer.alloc(10) },
    { data: Buffer.alloc(ARCHITECTURE_ASSET_BUDGETS.balanced + 1) },
    { data: glb({ ...base, buffers: [{ uri: "https://external.invalid/mesh.bin" }] }) },
    { data: glb({ ...base, images: [{ uri: "image.png" }] }) },
    { data: glb({ ...base, skins: [{}] }) },
    { data: glb({ ...base, animations: [{}] }) },
    { data: glb({ ...base, extensionsRequired: ["KHR_draco_mesh_compression"] }) },
    { data: glb(base), status: 404 },
    {
      data: glb(base),
      headers: { "content-length": String(ARCHITECTURE_ASSET_BUDGETS.balanced + 1) },
    },
  ];
  try {
    for (const { data, status = 200, headers } of cases) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return new Response(data, { status, headers });
      };
      await assert.rejects(loadArchitectureAsset("/test.glb", context));
      assert.equal(calls, 1, "No external dependency should be requested");
    }
    const aborted = new AbortController();
    globalThis.fetch = async () => {
      aborted.abort();
      return new Response(glb(base));
    };
    await assert.rejects(
      loadArchitectureAsset("/test.glb", { ...context, signal: aborted.signal }),
      { name: "AbortError" },
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("an embedded image failure rejects the GLB and closes other decoded images instead of committing null maps", async () => {
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  const descriptors = Object.fromEntries(
    ["self", "createImageBitmap"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const binary = Buffer.concat([
    Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
    Buffer.from([1, 0, 0, 0]),
    Buffer.from([2, 0, 0, 0]),
  ]);
  const data = glb(
    {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      buffers: [{ byteLength: binary.length }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 4 },
        { buffer: 0, byteOffset: 40, byteLength: 4 },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: "VEC3",
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      materials: [
        { pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, normalTexture: { index: 1 } },
      ],
      textures: [{ source: 0 }, { source: 1 }],
      images: [
        { bufferView: 1, mimeType: "image/png" },
        { bufferView: 2, mimeType: "image/png" },
      ],
    },
    binary,
  );
  let closed = 0,
    decoded = 0;
  const urls = [];
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async (blob) => {
    decoded += 1;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes[0] === 2) throw new Error("Invalid image pixels");
    return {
      width: 1,
      height: 1,
      close() {
        closed += 1;
      },
    };
  };
  globalThis.fetch = async (url, options) => {
    urls.push(url);
    return url === "/test.glb" ? new Response(data) : previousFetch(url, options);
  };
  console.error = () => {};
  try {
    await assert.rejects(
      loadArchitectureAsset("/test.glb", { tier: "high", signal: new AbortController().signal }),
      /Architecture image decode failed/,
    );
    assert.equal(decoded, 2);
    assert.equal(closed, 1);
    assert.equal(urls.filter((url) => !url.startsWith("blob:")).length, 1);
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousError;
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

const base = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [] };

// main.js shares early model requests on window.BabelSite.scene.prefetched.
async function withPrefetched(entries, run) {
  const previousSite = Object.getOwnPropertyDescriptor(globalThis, "BabelSite");
  const previousFetch = globalThis.fetch;
  const prefetched = new Map(entries);
  const fetches = [];
  globalThis.BabelSite = { scene: { prefetched } };
  globalThis.fetch = async (url, options) => {
    fetches.push({ url, signal: options.signal });
    if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
    return new Response(glb(base));
  };
  try {
    return await run({ prefetched, fetches });
  } finally {
    globalThis.fetch = previousFetch;
    if (previousSite) Object.defineProperty(globalThis, "BabelSite", previousSite);
    else delete globalThis.BabelSite;
  }
}

function earlyRequest(response) {
  const entry = { aborted: 0, response };
  entry.response.catch(() => {});
  entry.abort = () => {
    entry.aborted += 1;
  };
  return entry;
}

test("the real loader consumes a matching early response once, then fetches for itself", async () => {
  const url = ARCHITECTURE_ASSET_URLS.high.tree;
  const early = earlyRequest(Promise.resolve(new Response(glb(base))));
  await withPrefetched([[url, early]], async ({ prefetched, fetches }) => {
    const signal = new AbortController().signal;
    const first = await loadArchitectureAsset(url, { signal, tier: "high", role: "tree" });
    assert.ok(first.scene.isObject3D);
    assert.equal(fetches.length, 0, "the early response replaces the scene's request");
    assert.equal(prefetched.has(url), false);
    assert.equal(early.aborted, 0);

    const second = await loadArchitectureAsset(url, { signal, tier: "high", role: "tree" });
    assert.ok(second.scene.isObject3D);
    assert.deepEqual(
      fetches.map((request) => [request.url, request.signal]),
      [[url, signal]],
    );
  });
});

test("the real loader ignores an early response for another URL", async () => {
  const other = earlyRequest(Promise.resolve(new Response(glb(base))));
  await withPrefetched(
    [[ARCHITECTURE_ASSET_URLS.balanced.tree, other]],
    async ({ prefetched, fetches }) => {
      const signal = new AbortController().signal;
      await loadArchitectureAsset(ARCHITECTURE_ASSET_URLS.high.tree, { signal, tier: "high" });
      assert.deepEqual(
        fetches.map(({ url }) => url),
        [ARCHITECTURE_ASSET_URLS.high.tree],
      );
      assert.equal(prefetched.get(ARCHITECTURE_ASSET_URLS.balanced.tree), other);
    },
  );
});

test("a failed or unsuccessful early request falls back to the loader's own request", async () => {
  const url = ARCHITECTURE_ASSET_URLS.high.tree;
  for (const [response, cancelled] of [
    [Promise.reject(new TypeError("Failed to fetch")), 0],
    [Promise.resolve(new Response("unavailable", { status: 503 })), 1],
  ]) {
    const early = earlyRequest(response);
    await withPrefetched([[url, early]], async ({ fetches }) => {
      const signal = new AbortController().signal;
      const parsed = await loadArchitectureAsset(url, { signal, tier: "high", role: "tree" });
      assert.ok(parsed.scene.isObject3D);
      assert.deepEqual(
        fetches.map((request) => [request.url, request.signal]),
        [[url, signal]],
      );
      assert.equal(early.aborted, cancelled, "an unused early body is cancelled");
    });
  }
});

test("the early response keeps the loader's byte budget and validation", async () => {
  const url = ARCHITECTURE_ASSET_URLS.balanced.tree;
  for (const response of [
    new Response(Buffer.alloc(ARCHITECTURE_ASSET_BUDGETS.balanced + 1)),
    new Response(glb(base), {
      headers: { "content-length": String(ARCHITECTURE_ASSET_BUDGETS.balanced + 1) },
    }),
    new Response(glb({ ...base, animations: [{}] })),
  ]) {
    const early = earlyRequest(Promise.resolve(response));
    await withPrefetched([[url, early]], async ({ fetches }) => {
      const signal = new AbortController().signal;
      await assert.rejects(loadArchitectureAsset(url, { signal, tier: "balanced" }));
      assert.equal(fetches.length, 0, "a valid response is not requested twice");
    });
  }
});

test("aborting a load cancels the early request it took", async () => {
  const url = ARCHITECTURE_ASSET_URLS.high.tree;
  let rejectEarly;
  const early = earlyRequest(
    new Promise((_, reject) => {
      rejectEarly = reject;
    }),
  );
  early.abort = () => {
    early.aborted += 1;
    rejectEarly(new DOMException("Aborted", "AbortError"));
  };
  await withPrefetched([[url, early]], async () => {
    const abort = new AbortController();
    const pending = loadArchitectureAsset(url, { signal: abort.signal, tier: "high" });
    abort.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(early.aborted, 1);
  });
});

test("the live selection takes its early requests and releases those for another tier", async () => {
  const matching = earlyRequest(Promise.resolve(new Response(glb(base))));
  const otherTier = earlyRequest(Promise.resolve(new Response(glb(base))));
  await withPrefetched(
    [
      [ARCHITECTURE_ASSET_URLS.high.tree, matching],
      [ARCHITECTURE_ASSET_URLS.balanced.lantern, otherTier],
    ],
    async ({ prefetched, fetches }) => {
      const ready = [];
      // The default stage settles at once, so the watch commits beside the models.
      const controller = createArchitectureAssetController({
        onWatchReady() {
          ready.push("watch");
        },
        onTreeReady() {
          ready.push("tree");
        },
        onLanternReady() {
          ready.push("lantern");
        },
      });
      controller.applyQuality({ tier: "high" }, { assetTier: "high" });
      assert.equal(prefetched.size, 2, "a closed live gate keeps early requests");
      controller.setQuality({ tier: "high" }, true, { assetTier: "high" });
      assert.equal(prefetched.size, 0);
      assert.equal(matching.aborted, 0);
      assert.equal(otherTier.aborted, 1);
      for (let index = 0; index < 50 && ready.length < 3; index += 1) await flush();
      assert.deepEqual(ready.sort(), ["lantern", "tree", "watch"]);
      assert.deepEqual(
        fetches.map(({ url }) => url),
        [ARCHITECTURE_ASSET_URLS.high.lantern],
      );
      controller.dispose();
    },
  );
});

test("unused early requests are released by a live low tier or teardown", async () => {
  for (const action of ["low", "dispose"]) {
    const early = earlyRequest(new Promise(() => {}));
    await withPrefetched([[ARCHITECTURE_ASSET_URLS.high.tree, early]], async ({ prefetched }) => {
      const h = harness();
      h.controller.applyQuality({ tier: "high" }, { assetTier: "high" });
      assert.equal(early.aborted, 0);
      if (action === "low") h.controller.setQuality({ tier: "low" }, true, { assetTier: "low" });
      else h.controller.dispose();
      assert.equal(early.aborted, 1, action);
      assert.equal(prefetched.size, 0);
      assert.equal(h.requests.length, 0);
      h.controller.dispose();
    });
  }
});

test("the loading line counts the loader's own request once and never re-wraps a taken early response", async () => {
  const url = ARCHITECTURE_ASSET_URLS.high.tree;
  const early = earlyRequest(Promise.resolve(new Response(glb(base))));
  await withPrefetched([[url, early]], async ({ fetches }) => {
    const tracked = [];
    let copy = (response) =>
      new Response(response.body, { status: response.status, headers: response.headers });
    // ui/scene-loader.js returns a counted copy, which the loader then reads.
    globalThis.BabelSite.sceneLoader = {
      track(trackedUrl, response) {
        tracked.push(trackedUrl);
        return copy(response);
      },
    };
    const signal = new AbortController().signal;
    // main.js counted the early response as it arrived.
    const first = await loadArchitectureAsset(url, { signal, tier: "high", role: "tree" });
    assert.ok(first.scene.isObject3D);
    assert.deepEqual(tracked, [], "a taken early response is not wrapped twice");
    const second = await loadArchitectureAsset(url, { signal, tier: "high", role: "tree" });
    assert.ok(second.scene.isObject3D);
    assert.equal(fetches.length, 1);
    assert.deepEqual(tracked, [url], "the loader's own request is counted exactly once");
    // The loader reads the copy track() returned, not the original.
    copy = () => new Response(Buffer.alloc(10));
    await assert.rejects(
      loadArchitectureAsset(url, { signal, tier: "high", role: "tree" }),
      /payload bounds/,
    );
    assert.deepEqual(tracked, [url, url]);
  });
});

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Every model the live scene loads, and the slate maps each tier requests.
const ROLES = ["tree", "lantern", "lichen-rock", "weathered-stone"];

test("every delivered model is one self-contained, static, triangle mesh", async () => {
  const delivered = await readdir(path.join(projectRoot, "images", "architecture"));
  assert.deepEqual(
    delivered.filter((name) => name.endsWith(".glb")).sort(),
    ROLES.flatMap((role) => [`${role}-balanced.glb`, `${role}-high.glb`]).sort(),
    "the manifest's models and no others are delivered",
  );
  for (const tier of ["high", "balanced"]) {
    assert.deepEqual(Object.keys(ARCHITECTURE_ASSET_URLS[tier]), ROLES);
    for (const role of ROLES) {
      const name = `${role}-${tier}.glb`;
      const source = await readFile(path.join(projectRoot, "images", "architecture", name));
      assert.equal(source.toString("ascii", 0, 4), "glTF");
      assert.equal(source.readUInt32LE(8), source.length);
      const gltf = parseGlb(source).json;
      assert.equal(gltf.meshes.length, 1, name + " should have one shared mesh");
      assert.equal(gltf.meshes[0].primitives.length, 1, name + " should have one shared material");
      assert.ok(gltf.images.length > 0, name + " must retain source surface detail");
      for (const resource of [...gltf.images, ...gltf.buffers])
        assert.equal(resource.uri, undefined);
      assert.equal(gltf.animations?.length || 0, 0);
      const primitive = gltf.meshes[0].primitives[0];
      assert.equal(primitive.mode ?? 4, 4, "triangle topology required");
      for (const semantic of ["POSITION", "NORMAL", "TEXCOORD_0"])
        assert.ok(Number.isInteger(primitive.attributes[semantic]), `${name} ${semantic}`);
    }
  }
});

// A plain picture of what a model parses into: every own field of its objects,
// geometry arrays by type, layout and digest, decoded images by their bytes.
// Identities (uuid, id) and back references are left out.
function describeParsed(value, images) {
  if (value === null || typeof value !== "object") {
    return typeof value === "function" ? "function" : value;
  }
  if (images.has(value)) return images.get(value);
  if (ArrayBuffer.isView(value)) {
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    return {
      type: value.constructor.name,
      length: value.length,
      byteOffset: value.byteOffset,
      bufferBytes: value.buffer.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }
  if (Array.isArray(value)) return value.map((item) => describeParsed(item, images));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !["uuid", "id", "parent", "_listeners"].includes(key))
      .map(([key, item]) => [key, describeParsed(item, images)]),
  );
}

test("the reader parses every delivered model into what three's GLTFLoader builds from it", async () => {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const previous = Object.fromEntries(
    ["fetch", "self", "Image", "createImageBitmap"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const nativeFetch = globalThis.fetch,
    images = new Map();
  // Stand-in bitmaps record the encoded bytes and the decode options.
  globalThis.createImageBitmap = async (blob, options) => {
    const bytes = Buffer.from(await blob.arrayBuffer()),
      bitmap = { close() {} };
    images.set(bitmap, {
      type: blob.type,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      options: { ...options },
    });
    return bitmap;
  };
  // GLTFLoader's WebP check loads a one-pixel image; it reads `self.URL`.
  globalThis.Image = class {
    set src(_url) {
      this.height = 1;
      queueMicrotask(() => this.onload());
    }
  };
  globalThis.self = globalThis;
  try {
    for (const tier of ["high", "balanced"]) {
      for (const role of ROLES) {
        const name = `${role}-${tier}.glb`,
          source = await readFile(path.join(projectRoot, "images", "architecture", name));
        const bytes = source.buffer.slice(source.byteOffset, source.byteOffset + source.length);
        const reference = await new GLTFLoader().parseAsync(bytes, "");
        globalThis.fetch = async (url, options) =>
          url.startsWith("blob:") ? nativeFetch(url, options) : new Response(source);
        const parsed = await loadArchitectureAsset(`/${name}`, {
          signal: new AbortController().signal,
          tier,
          role,
        });
        assert.equal(parsed.scenes.length, reference.scenes.length, name);
        assert.deepEqual(
          describeParsed(parsed.scene, images),
          describeParsed(reference.scene, images),
          name,
        );
        // The parts the scene leans on, spelled out.
        const [mesh] = parsed.scene.children,
          { attributes } = reference.scene.children[0].geometry;
        for (const [key, attribute] of Object.entries(attributes)) {
          const ours = mesh.geometry.attributes[key];
          assert.equal(ours.isInterleavedBufferAttribute, attribute.isInterleavedBufferAttribute);
          assert.equal(ours.array.constructor, attribute.array.constructor, `${name} ${key}`);
          assert.equal(ours.normalized, attribute.normalized, `${name} ${key}`);
          assert.equal(ours.itemSize, attribute.itemSize, `${name} ${key}`);
          assert.equal(ours.count, attribute.count, `${name} ${key}`);
        }
        const material = reference.scene.children[0].material;
        for (const key of ["map", "normalMap", "aoMap", "emissiveMap", "roughnessMap"]) {
          assert.equal(Boolean(mesh.material[key]), Boolean(material[key]), `${name} ${key}`);
          assert.equal(mesh.material[key]?.colorSpace, material[key]?.colorSpace);
        }
        assert.deepEqual(mesh.material.normalScale, material.normalScale, name);
        assert.equal(mesh.material.side, material.side, name);
      }
    }
  } finally {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test("a model's pictures decode off the page's thread, in Safari from 17 on too, and a bitmap that fails leaves them to an element", async () => {
  const keys = ["fetch", "navigator", "Image", "createImageBitmap"],
    previous = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
    source = await readFile(
      path.join(projectRoot, "images", "architecture", "lantern-balanced.glb"),
    ),
    safari = (version) =>
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`,
    phone = (tail) =>
      `Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${tail} Mobile/15E148 Safari/604.1`,
    define = (key, value) =>
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  let bitmaps = 0,
    elements = 0,
    fail = false,
    broken = false;
  const load = async (userAgent) => {
    bitmaps = elements = 0;
    define("navigator", { userAgent });
    const { scene } = await loadArchitectureAsset("/lantern.glb", {
      tier: "balanced",
      role: "lantern",
      signal: new AbortController().signal,
    });
    return scene.children[0].material.map.image.kind;
  };
  define("fetch", async () => new Response(source));
  define("createImageBitmap", async () => {
    bitmaps++;
    if (fail) throw new Error("no bitmap");
    return { kind: "bitmap", close() {} };
  });
  define(
    "Image",
    class {
      kind = "element";
      set src(_url) {
        elements++;
        queueMicrotask(() => (broken ? this.onerror(new Error("bad")) : this.onload()));
      }
    },
  );
  try {
    const chrome = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0 Safari/537.36";
    for (const agent of [chrome, safari("17.0"), safari("26.1"), phone("Version/18.5")]) {
      assert.equal(await load(agent), "bitmap", agent);
      assert.equal(elements, 0);
    }
    assert.equal(await load(phone("CriOS/140.0")), "bitmap", "every iPhone browser is Safari's");
    for (const agent of [safari("16.6"), "Mozilla/5.0 Firefox/97.0"]) {
      assert.equal(await load(agent), "element", agent);
      assert.equal(bitmaps, 0);
    }
    fail = true;
    assert.equal(await load(safari("18.0")), "element", "the picture still shows");
    assert.equal(await load(chrome), "element");
    assert.equal(elements, bitmaps);
    broken = true;
    await assert.rejects(load(chrome), /Architecture image decode failed/);
    delete globalThis.createImageBitmap;
    broken = false;
    assert.equal(await load(chrome), "element", "without createImageBitmap");
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
