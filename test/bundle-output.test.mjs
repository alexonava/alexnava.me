import assert from "node:assert/strict";

import test, { after } from "node:test";

import { execFile } from "node:child_process";

import { createHash } from "node:crypto";

import { promisify } from "node:util";

import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";

import path from "node:path";

import { fileURLToPath } from "node:url";

import { ARCHITECTURE_ASSET_BUDGETS } from "../src/scene/architecture-assets.js";
import { sameValues } from "./support/same.mjs";

const execFileP = promisify(execFile);

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const scratchRoot = path.join(projectRoot, ".tmp-preview-review");

await mkdir(scratchRoot, { recursive: true });

const bundleScratch = await mkdtemp(path.join(scratchRoot, "bundle-output-"));

const distDir = path.join(bundleScratch, "dist");

const scriptsDir = path.join(distDir, "scripts");

// Every model the live scene loads, and the ground's files each tier requests.
const ROLES = ["tree", "lantern", "lichen-rock", "weathered-stone"];

// The wet plain's pictures and files each tier requests.
const plainFiles = (tier) => [
  ...["broad", "near", "tile", "light-broad", "light-near", "mirror"].map(
    (map) => `plain-${map}${tier === "high" ? "" : "-balanced"}.webp`,
  ),
  "plain-lift.bin",
  `plain-props${tier === "high" ? "" : "-balanced"}.bin`,
];

after(async () => {
  assert.equal(path.dirname(path.resolve(bundleScratch)), scratchRoot);
  await rm(bundleScratch, { recursive: true, force: true });
});

await execFileP(process.execPath, ["build.mjs", "--dist", "--outdir", distDir], {
  cwd: projectRoot,
});

// The entry itself (app.HASH.js / scene.HASH.js), not one of its chunks.
async function findHashedScript(prefix) {
  const entries = await readdir(scriptsDir);
  const pattern = new RegExp(`^${prefix}\\.[a-f0-9]{8}\\.js$`);
  const matches = entries.filter((name) => pattern.test(name));
  if (matches.length !== 1) throw new Error(`expected one ${prefix}.HASH.js in ${scriptsDir}`);
  return path.join(scriptsDir, matches[0]);
}

// Chunks a module names in static import/export-from statements (downloaded
// with it) and in dynamic import() calls (downloaded on demand).
function chunkImports(text) {
  const named = (pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
  return {
    static: named(
      /(?:\bimport\s*(?:[\w$*{][^;()"'`]*?\bfrom\s*)?|\bexport\s*\{[^}]*\}\s*from\s*)["']\.\/([^"']+)["']/g,
    ),
    dynamic: named(/\bimport\(\s*["']\.\/([^"']+)["']\s*\)/g),
  };
}

// Everything a default visitor's scene load fetches: the entry named by the
// page plus every chunk reachable through static imports. Lazily imported
// chunks (the film's optional effects) are listed separately.
async function sceneScripts() {
  const entry = path.basename(await findHashedScript("scene"));
  const loaded = new Map();
  const lazy = new Set();
  const pending = [entry];
  while (pending.length) {
    const name = pending.pop();
    if (loaded.has(name)) continue;
    const text = await readFile(path.join(scriptsDir, name), "utf8");
    loaded.set(name, text);
    const imports = chunkImports(text);
    pending.push(...imports.static);
    imports.dynamic.forEach((chunk) => lazy.add(chunk));
  }
  for (const name of loaded.keys()) lazy.delete(name);
  return { entry, loaded, lazy: [...lazy] };
}

async function readSceneStatic() {
  return [...(await sceneScripts()).loaded.values()].join("\n");
}

test("UI and capability worker together stay under the LCP budget", async () => {
  const file = await findHashedScript("app");
  const { size } = await stat(file);
  const worker = await stat(await findHashedScript("webgl-probe"));
  const kb = (size + worker.size) / 1024;
  // The owner's 36 kB: the UI with the opening's doors (scene-doors.js), its preparation
  // and choice (main.js, opening-preparation.js) and a laptop's lean path (shared/quality-tier.js),
  // plus the worker the probe runs in.
  assert.ok(kb < 36, `app and worker total ${kb.toFixed(1)} kB; budget is 36 kB`);
});

test("the cold WebGL probe is a separate same-origin worker named by the UI", async () => {
  const worker = await findHashedScript("webgl-probe");
  const workerSource = await readFile(worker, "utf8");
  const app = await readFile(await findHashedScript("app"), "utf8");
  const page = await readFile(path.join(distDir, "index.html"), "utf8");
  assert.ok(app.includes(`/scripts/${path.basename(worker)}`));
  assert.ok(
    !page.includes(path.basename(worker)),
    "static visitors do not preload or run the worker",
  );
  assert.match(workerSource, /postMessage/);
  assert.match(workerSource, /OffscreenCanvas/);
  assert.doesNotMatch(workerSource, /gl_Position/, "the capability worker contains no Three.js");
  assert.deepEqual(chunkImports(workerSource), { static: [], dynamic: [] });
  // The worker posts the probe's result alone; spawning it and supportsWebGL are the UI's.
  assert.match(app, /prepareWebGLCapabilities/);
  assert.match(app, /supportsWebGL/);
  assert.doesNotMatch(workerSource, /prepareWebGLCapabilities|supportsWebGL/);
});

test("the UI bundle and the scene each carry their own half of quality, and the probe once", async () => {
  const app = await readFile(await findHashedScript("app"), "utf8");
  const scene = await readSceneStatic();
  // The UI picks the startup tier; profiles, composition and the governor are the scene's.
  assert.match(app, /selectStartupTier/);
  assert.doesNotMatch(app, /createSceneQualityGovernor|getSceneCompositionProfile/);
  assert.match(scene, /createSceneQualityGovernor/);
  // The scene reads the UI's probe, tier choice and motion query from BabelSite.
  for (const name of [
    "selectStartupTier",
    "prefers-reduced-data",
    "swiftshader",
    "reducedMotionQuery",
  ])
    assert.doesNotMatch(scene, new RegExp(name, "i"), name);
});

test("scene bundle stays under the deferred-payload budget", async () => {
  // The budget covers every byte a default visitor's scene load downloads:
  // the entry and each chunk it imports statically. Every dynamic import
  // loads on demand only.
  const { loaded } = await sceneScripts();
  // The entry and one shared Three.js chunk.
  assert.equal(loaded.size, 2, `scene loads ${[...loaded.keys()]}`);
  let bytes = 0;
  for (const name of loaded.keys()) bytes += (await stat(path.join(scriptsDir, name))).size;
  const kb = bytes / 1024;
  // The owner's 844 kB. The watch's stored outline (opening-outline.js), which lines the
  // loading line's star up with the opening shot's, is about 10 kB of it; the fault's shots
  // keep only their hooks here, and their framing rides in the terrain's chunk.
  assert.ok(
    kb < 844,
    `scene bundle (${[...loaded.keys()].join(" + ")}) is ${kb.toFixed(3)} kB; budget is 844 kB`,
  );
});

test("model and task preparation, optional effects, the lite ground's noise, October's lightning, the walk, the film level's tree and ?stats' read-out are the only lazy chunks, and Three.js ships once", async () => {
  const { entry, loaded, lazy } = await sceneScripts();
  assert.deepEqual(lazy.map((name) => name.replace(/\.[a-f0-9]{8}\.js$/, "")).sort(), [
    "scene.architecture-prepare",
    "scene.cloud-plate",
    "scene.film-tree",
    "scene.lantern-flame",
    "scene.lightning",
    "scene.noise-map",
    "scene.preparation-tasks",
    "scene.rock-build",
    "scene.stats-readout",
    "scene.terrain-build",
    "scene.walk",
  ]);
  const statics = [...loaded.values()].join("\n");
  const threeMarker = "Multiple instances of Three.js being imported";
  assert.equal(statics.split(threeMarker).length - 1, 1, "Three.js ships exactly once");
  // A statically imported chunk evaluates before the entry's ordered imports
  // (scene-entry.js), so it must carry no first-party BabelSite registration.
  for (const [name, text] of loaded) {
    if (name !== entry) {
      assert.doesNotMatch(text, /BabelSite/, `${name} carries ordered scene side effects`);
    }
  }
});

test("preparation task scheduling stays lazy and outside the independent UI", async () => {
  const { loaded, lazy } = await sceneScripts();
  const name = lazy.find((item) => item.startsWith("scene.preparation-tasks."));
  assert.ok(name);
  const tasks = await readFile(path.join(scriptsDir, name), "utf8");
  assert.match(tasks, /MessageChannel/);
  assert.match(tasks, /postTask/);
  assert.deepEqual(chunkImports(tasks), { static: [], dynamic: [] });
  const app = await readFile(await findHashedScript("app"), "utf8");
  // The UI names the chunk to preload it, and carries none of it.
  assert.deepEqual(app.match(/[\w./-]*preparation-tasks[\w.-]*/g), [`/scripts/${name}`]);
  assert.doesNotMatch(app, /postTask/);
  assert.doesNotMatch([...loaded.values()].join("\n"), /priority:"user-visible"/);
});

test("cooperative model preparation loads on demand and reuses the scene's Three.js chunk", async () => {
  const { entry, loaded, lazy } = await sceneScripts();
  const name = lazy.find((item) => item.startsWith("scene.architecture-prepare."));
  assert.ok(name);
  const preparation = await readFile(path.join(scriptsDir, name), "utf8");
  const statics = [...loaded.values()].join("\n");
  const app = await readFile(await findHashedScript("app"), "utf8");
  assert.match(preparation, /Prepared architecture must have no morph targets/);
  assert.doesNotMatch(statics, /Prepared architecture must have no morph targets/);
  assert.doesNotMatch(app, /architecture-prepare/);
  const imports = chunkImports(preparation);
  assert.deepEqual(imports.dynamic, []);
  assert.ok(imports.static.length > 0, "preparation imports its Three.js classes");
  for (const dependency of imports.static)
    assert.ok(loaded.has(dependency), "preparation reuses the existing Three.js instance");
  assert.match(
    loaded.get(entry),
    new RegExp(`import\\(\\s*"\\./${name.replaceAll(".", "\\.")}"\\s*\\)`),
  );
});

test("the optional lantern flame shader stays in its own lazy chunk", async () => {
  const { loaded, lazy } = await sceneScripts();
  const flameName = lazy.find((name) => name.startsWith("scene.lantern-flame."));
  assert.ok(flameName);
  const flame = await readFile(path.join(scriptsDir, flameName), "utf8");
  const statics = [...loaded.values()].join("\n");
  const app = await readFile(await findHashedScript("app"), "utf8");
  assert.match(flame, /lanternFire/);
  assert.doesNotMatch(statics, /lanternFire/);
  assert.doesNotMatch(app, /lantern-flame/);
  for (const dependency of chunkImports(flame).static)
    assert.ok(loaded.has(dependency), "flame reuses the already loaded Three.js instance");
});

test("the film's rock placement is a lazy chunk that imports nothing", async () => {
  const { entry, loaded, lazy } = await sceneScripts();
  const rockName = lazy.find((name) => name.startsWith("scene.rock-build."));
  const rocks = await readFile(path.join(scriptsDir, rockName), "utf8");
  const statics = [...loaded.values()].join("\n");
  // Its Three.js classes and first-party helpers arrive as arguments, so it
  // neither splits the shared chunk nor pulls scene modules into it.
  assert.deepEqual(chunkImports(rocks), { static: [], dynamic: [] });
  assert.match(rocks, /film-rocks/);
  assert.doesNotMatch(
    statics,
    /film-rocks/,
    "rock placement leaked into the visitor scene payload",
  );
  assert.match(
    loaded.get(entry),
    new RegExp(`import\\(\\s*"\\./${rockName.replaceAll(".", "\\.")}"\\s*\\)`),
  );
});

test("the walk is a lazy chunk under 16 kB that imports nothing, fetched only on its key", async () => {
  const { entry, loaded, lazy } = await sceneScripts();
  const walkName = lazy.find((name) => name.startsWith("scene.walk."));
  assert.ok(walkName, "the walk has its own hashed lazy chunk");
  const walk = await readFile(path.join(scriptsDir, walkName), "utf8");
  const statics = [...loaded.values()].join("\n");
  const app = await readFile(await findHashedScript("app"), "utf8");
  // The camera, the ground and the page arrive as arguments (walk.js createWalk()).
  assert.deepEqual(chunkImports(walk), { static: [], dynamic: [] });
  assert.match(walk, /scene-walk-hidden/);
  assert.doesNotMatch(statics, /scene-walk-hidden/, "the walk leaked into the scene payload");
  assert.doesNotMatch(app, /scene-walk/, "the walk leaked into the UI payload");
  assert.match(
    loaded.get(entry),
    new RegExp(`import\\(\\s*"\\./${walkName.replaceAll(".", "\\.")}"\\s*\\)`),
  );
  const kb = (await stat(path.join(scriptsDir, walkName))).size / 1024;
  assert.ok(kb < 16, `the walk is ${kb.toFixed(1)} kB; budget is 16 kB`);
});

test("the film level's tree is a small lazy chunk that imports only Three.js", async () => {
  const { lazy } = await sceneScripts();
  const filmName = lazy.find((name) => name.startsWith("scene.film-tree."));
  assert.ok(filmName, "the film tree has its own hashed lazy chunk");
  const film = await readFile(path.join(scriptsDir, filmName), "utf8");
  // The breeze and the tone arrive as arguments (film-tree.js createFilmTree()).
  const { static: imports, dynamic } = chunkImports(film);
  assert.ok(imports.length <= 1 && imports.every((name) => name.includes("scene.shared.")));
  assert.deepEqual(dynamic, []);
  const kb = (await stat(path.join(scriptsDir, filmName))).size / 1024;
  assert.ok(kb < 14, `the film tree's chunk is ${kb.toFixed(1)} kB; budget is 14 kB`);
});

test("the UI names exactly the scene entry's static chunks and every opening's lazy ones for modulepreload", async () => {
  const app = await readFile(await findHashedScript("app"), "utf8");
  const { entry, loaded, lazy } = await sceneScripts();
  const named = new Set(app.match(/\/scripts\/scene\.[\w.-]+\.js/g) ?? []);
  const statics = [...loaded.keys()].filter((name) => name !== entry);
  assert.ok(statics.length >= 1, "the shared Three.js chunk is a static import");
  const opening = ["cloud-plate", "preparation-tasks"].map((label) =>
    [...lazy].find((name) => name.startsWith(`scene.${label}.`)),
  );
  assert.ok(opening.every(Boolean), "both stay lazy chunks");
  assert.deepEqual(
    [...named].sort(),
    [...statics, ...opening].map((name) => `/scripts/${name}`).sort(),
  );
  // The page names the entry; no other lazy chunk is preloaded.
  for (const name of [entry, ...lazy])
    if (!opening.includes(name)) assert.ok(!app.includes(name), `${name} is named by the UI`);
  // The plate each tier opens under is a published file.
  const plates = [...new Set(app.match(/\/images\/materials\/cloud-[\w.-]+\.webp/g) ?? [])];
  assert.deepEqual(
    plates
      .map((url) =>
        url
          .replace(/\.[a-f0-9]{8}\.webp$/, "")
          .split("/")
          .pop(),
      )
      .sort(),
    ["cloud-watch", "cloud-watch-balanced"],
  );
  for (const url of plates) await access(path.join(path.dirname(scriptsDir), url));
  assert.match(app, /modulepreload/);
});

test("every published script is named for the hash of its bytes under an immutable prefix", async () => {
  const names = await readdir(scriptsDir);
  const scene = names.filter((name) => name.startsWith("scene."));
  assert.ok(scene.length >= 2, "the scene entry and its chunks are published");
  for (const name of names) {
    // Each entry and scene chunk has an immutable rule in _headers.
    assert.match(
      name,
      /^(?:app|scene|webgl-probe|picture-worker|doors)\.(?:[a-z][a-z-]*\.)?[a-f0-9]{8}\.js$/,
    );
    const bytes = await readFile(path.join(scriptsDir, name));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
    assert.ok(name.endsWith(`.${hash}.js`), `${name} must fingerprint its emitted bytes`);
  }
  for (const name of scene) {
    const { static: statics, dynamic } = chunkImports(
      await readFile(path.join(scriptsDir, name), "utf8"),
    );
    for (const chunk of [...statics, ...dynamic]) {
      assert.ok(scene.includes(chunk), `${name} imports unpublished ${chunk}`);
    }
  }
});

test("Three.js does not leak into the UI bundle", async () => {
  const file = await findHashedScript("app");
  const text = await readFile(file, "utf8");
  // GLSL fragments are string literals in three.js shader chunks and survive
  // minification — their presence in the UI bundle means the split regressed.
  assert.doesNotMatch(text, /gl_Position/, "app bundle contains Three.js GLSL");
});

// The plain's six pictures (plain-ground.js) and its shape files (plain-shape.js).
const PLAIN_FILE =
  /^plain-(?:(?:broad|near|tile|light-broad|light-near|mirror)(?:-balanced)?\.webp|(?:lift|props(?:-balanced)?)\.bin)$/;

test("the scene requests only the plain's pictures and the optional maps in their lazy owners, and no slate map is published", async () => {
  const app = await readFile(await findHashedScript("app"), "utf8");
  const scene = await readSceneStatic();
  // The UI requests two maps early: the sky plate each tier opens under and its moon.
  const early = app.match(/images\/materials\/[\w-]+/g) ?? [];
  assert.deepEqual([...new Set(early)].sort(), [
    "images/materials/cloud-watch",
    "images/materials/cloud-watch-balanced",
    "images/materials/moon",
  ]);
  for (const map of ["broad", "near", "tile", "light-broad", "light-near", "mirror"])
    for (const tier of ["", "-balanced"])
      assert.match(scene, new RegExp(`images/materials/plain-${map}${tier}\\.[a-f0-9]{8}\\.webp`));
  const materials = await readdir(path.join(projectRoot, "images", "materials"));
  assert.ok(
    materials.every(
      (name) =>
        name.startsWith("slate-") ||
        PLAIN_FILE.test(name) ||
        /^(?:coast-(?:detail-256|albedo-512)|moon|ranges(?:-balanced)?|cloud-[\w-]+)\.webp$/.test(
          name,
        ) ||
        /^coast-rock-(?:high|balanced)(?:-(?:coast|day)(?:-hue)?)?\.(?:webp|bin)$/.test(name) ||
        /^coast-water-(?:(?:(?:flow|burst|river|slabs)(?:-balanced)?|foot|foam|sand|ground|lay|grit)\.webp|beach\.bin)$/.test(
          name,
        ),
    ),
    materials.join(", "),
  );
  const published = await readdir(path.join(distDir, "images", "materials"));
  assert.ok(
    published.every((name) =>
      /^(?:plain-[\w-]+|coast-detail-256|coast-albedo-512|moon|ranges(?:-balanced)?|cloud-[\w-]+|coast-(?:rock|water)-[\w-]+)\.[a-f0-9]{8}\.(?:webp|bin)$/.test(
        name,
      ),
    ),
    published.join(", "),
  );
});

for (const [file, budget, owner] of [
  ["coast-detail-256.webp", 48 * 1024, "scene.terrain-build."],
  ...["high", "balanced"].flatMap((tier) => [
    [`coast-rock-${tier}-coast.webp`, 256 * 1024, "scene.terrain-build."],
    [`coast-rock-${tier}-coast-hue.webp`, 48 * 1024, "scene.terrain-build."],
    [`coast-rock-${tier}-day.webp`, 256 * 1024, "scene.terrain-build."],
    [`coast-rock-${tier}-day-hue.webp`, 48 * 1024, "scene.terrain-build."],
  ]),
  ["coast-albedo-512.webp", 96 * 1024, "scene.terrain-build."],
  ["coast-water-flow.webp", 132 * 1024, "scene.terrain-build."],
  ["coast-water-flow-balanced.webp", 44 * 1024, "scene.terrain-build."],
  ["coast-water-burst.webp", 64 * 1024, "scene.terrain-build."],
  ["coast-water-burst-balanced.webp", 32 * 1024, "scene.terrain-build."],
  ["coast-water-river.webp", 78 * 1024, "scene.terrain-build."],
  ["coast-water-river-balanced.webp", 40 * 1024, "scene.terrain-build."],
  ["coast-water-slabs.webp", 44 * 1024, "scene.terrain-build."],
  ["coast-water-slabs-balanced.webp", 24 * 1024, "scene.terrain-build."],
  ["coast-water-foot.webp", 36 * 1024, "scene.terrain-build."],
  ["coast-water-foam.webp", 32 * 1024, "scene.terrain-build."],
  ["coast-water-sand.webp", 10 * 1024, "scene.terrain-build."],
  ["coast-water-ground.webp", 28 * 1024, "scene.terrain-build."],
  ["coast-water-lay.webp", 8 * 1024, "scene.terrain-build."],
  ["coast-water-grit.webp", 44 * 1024, "scene.terrain-build."],
  ...["watch", "moon", "broken-coast", "close-up", "root-and-lantern"].flatMap((key) => [
    [`cloud-${key}.webp`, 640 * 1024, "scene.cloud-plate."],
    [`cloud-${key}-balanced.webp`, 224 * 1024, "scene.cloud-plate."],
  ]),
])
  test(`${file} is fingerprinted and, in the scene, named only in its lazy owner`, async () => {
    const bytes = await readFile(path.join(projectRoot, "images", "materials", file)),
      hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8),
      published = file.replace(".webp", `.${hash}.webp`),
      url = `/images/materials/${published}`;
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    assert.ok(bytes.length <= budget, "each compact map stays within its streaming limit");
    sameValues(await readFile(path.join(distDir, "images", "materials", published)), bytes);
    const { loaded, lazy } = await sceneScripts(),
      chunk = lazy.find((name) => name.startsWith(owner));
    assert.ok(chunk);
    assert.ok((await readFile(path.join(scriptsDir, chunk), "utf8")).includes(url));
    for (const other of lazy.filter((name) => name !== chunk))
      assert.ok(
        !(await readFile(path.join(scriptsDir, other), "utf8")).includes(file.slice(0, -5)),
      );
    for (const text of loaded.values()) assert.ok(!text.includes(file.slice(0, -5)));
    // The opening's plate alone is also named by the UI, which requests it early.
    const opening = file.startsWith("cloud-watch");
    const app = await readFile(await findHashedScript("app"), "utf8");
    assert.equal(app.includes(opening ? url : file.slice(0, -5)), opening);
  });

test("the film's files are named only in their own part's lazy chunk", async () => {
  const scripts = await readdir(scriptsDir),
    published = await readdir(path.join(distDir, "images", "film")),
    owners = [];
  for (const part of ["rock", "water", "tree"]) {
    // The terrain's chunk imports the rock's and the water's, one step past what the entry itself imports.
    const owner = scripts.filter((name) => name.startsWith(`scene.film-${part}.`)),
      own = published.filter((name) => (/^(?:rock|water)(?=-)/.exec(name)?.[0] ?? "tree") === part);
    assert.equal(owner.length, 1, part);
    owners.push(...owner);
    const text = await readFile(path.join(scriptsDir, owner[0]), "utf8");
    assert.deepEqual(chunkImports(text).dynamic, []);
    assert.ok(own.length > 0, part);
    assert.deepEqual(
      [...new Set(text.match(/(?<=\/images\/film\/)[\w.-]+/g))]
        .filter((name) => /\.[a-f0-9]{8}\./.test(name))
        .sort(),
      own.sort(),
      part,
    );
  }
  for (const name of scripts.filter((name) => !owners.includes(name)))
    assert.doesNotMatch(await readFile(path.join(scriptsDir, name), "utf8"), /images\/film/, name);
});

test("dist/images publishes fingerprinted sources only under their hashed names", async () => {
  async function files(directory, prefix = "") {
    const out = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        out.push(...(await files(path.join(directory, entry.name), relative)));
      else out.push(relative);
    }
    return out;
  }
  const sources = await files(path.join(projectRoot, "images"));
  const published = new Set(await files(path.join(distDir, "images")));
  assert.ok(sources.length > 0);
  for (const source of sources) {
    assert.ok(!published.has(source), `${source} is also published under its plain name`);
    const bytes = await readFile(path.join(projectRoot, "images", source));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
    const hashed = source.replace(/\.(webp|glb|bin)$/, `.${hash}.$1`);
    // The old slate's maps stay in the project: nothing asks for them.
    assert.equal(published.has(hashed), !source.startsWith("materials/slate-"), hashed);
  }
  for (const name of published) assert.match(name, /\.[a-f0-9]{8}\.(webp|glb|bin)$/, name);
  // No page or stylesheet names a plain source path.
  const css = (await readdir(path.join(distDir, "css"))).map((name) =>
    path.join(distDir, "css", name),
  );
  for (const file of [path.join(distDir, "index.html"), path.join(distDir, "404.html"), ...css]) {
    const text = await readFile(file, "utf8");
    for (const url of text.match(/\/images\/[\w./-]+/g) ?? []) {
      assert.match(url, /\.[a-f0-9]{8}\.(webp|glb)$/, `${path.basename(file)} names ${url}`);
    }
  }
});

test("fonts publish only under hashed names, which the stylesheet and the preloads share", async () => {
  const sources = (await readdir(path.join(projectRoot, "fonts"))).filter((name) =>
    name.endsWith(".woff2"),
  );
  const published = (await readdir(path.join(distDir, "fonts"))).filter((name) =>
    name.endsWith(".woff2"),
  );
  assert.ok(sources.length >= 2);
  const hashed = [];
  for (const name of sources) {
    const bytes = await readFile(path.join(projectRoot, "fonts", name));
    const hashedName = name.replace(
      /\.woff2$/,
      `.${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.woff2`,
    );
    sameValues(await readFile(path.join(distDir, "fonts", hashedName)), bytes, hashedName);
    hashed.push(`/fonts/${hashedName}`);
  }
  assert.deepEqual(published.sort(), hashed.map((url) => url.slice("/fonts/".length)).sort());

  const cssName = (await readdir(path.join(distDir, "css"))).find((name) =>
    /^styles\.[a-f0-9]{8}\.css$/.test(name),
  );
  const css = await readFile(path.join(distDir, "css", cssName), "utf8");
  const cssFonts = [...css.matchAll(/url\("?(\/fonts\/[^")]+)"?\)/g)].map((match) => match[1]);
  assert.deepEqual([...cssFonts].sort(), [...hashed].sort());
  // Both pages preload the very files the stylesheet names.
  for (const page of ["index.html", "404.html"]) {
    const html = await readFile(path.join(distDir, page), "utf8");
    const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)]
      .map(([link]) => link.match(/href="(\/fonts\/[^"]+)"/)?.[1])
      .filter(Boolean);
    assert.deepEqual([...preloads].sort(), [...hashed].sort(), page);
  }

  // The fonts' license and copyright notices ship beside them.
  const ofl = await readFile(path.join(distDir, "fonts", "OFL.txt"), "utf8");
  assert.equal(ofl, await readFile(path.join(projectRoot, "fonts", "OFL.txt"), "utf8"));
  assert.match(ofl, /^Copyright 2015 The Cormorant Project Authors /m);
  assert.match(ofl, /^Copyright 2022 The Instrument Sans Project Authors /m);
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
});

test("the shared scene chunk keeps Three.js's license notice, and the site publishes no LICENSE", async () => {
  const { loaded } = await sceneScripts();
  const [shared] =
    [...loaded].find(([name]) => /^scene\.shared\.[a-f0-9]{8}\.js$/.test(name)) ?? [];
  assert.ok(shared, "the scene loads a shared chunk");
  const text = loaded.get(shared);
  assert.match(text, /@license/);
  assert.match(text, /Three\.js Authors/);
  await assert.rejects(readFile(path.join(distDir, "LICENSE")), { code: "ENOENT" });
});

test("the pages publish no picture, and the share card's backdrop stays unpublished", async () => {
  for (const page of ["index.html", "404.html"]) {
    const html = await readFile(path.join(distDir, page), "utf8");
    assert.doesNotMatch(html, /<picture|<img/, page);
  }
  await assert.rejects(readFile(path.join(distDir, "tools", "og-card-backdrop.webp")), {
    code: "ENOENT",
  });
});

test("the UI carries the loading line and its trees' byte sizes; the scene only reports to it", async () => {
  const app = await readFile(await findHashedScript("app"), "utf8");
  const scene = await readSceneStatic();
  assert.match(app, /scene-loader__value/);
  assert.match(app, /scene-loader__fill/);
  assert.match(app, /scene-star/);
  assert.match(app, /sceneLoader/);
  for (const tier of ["high", "balanced"]) {
    // The line counts the tree's bytes; the lantern's completion comes from preparation.
    const tree = await stat(path.join(projectRoot, "images", "architecture", `tree-${tier}.glb`));
    assert.ok(app.includes(`tree:${tree.size}`), `the UI names tree-${tier}'s ${tree.size} bytes`);
    for (const role of ["tree", "lantern"]) {
      const { size } = await stat(
        path.join(projectRoot, "images", "architecture", `${role}-${tier}.glb`),
      );
      assert.ok(!scene.includes(`${role}:${size}`), `the scene carries no ${role}-${tier} size`);
    }
  }
  for (const role of ROLES.filter((item) => item !== "tree")) {
    const { size } = await stat(
      path.join(projectRoot, "images", "architecture", `${role}-high.glb`),
    );
    assert.ok(!app.includes(String(size)), `the UI names no ${role} size`);
  }
  // The scene's model loader reports its own requests, and the scene where its star will
  // be; the copy and the star's drawing stay in the UI.
  assert.match(scene, /sceneLoader/);
  assert.doesNotMatch(scene, /scene-loader__|scene-star/);
  const html = await readFile(path.join(distDir, "index.html"), "utf8");
  assert.match(html, /<div class="scene-loader" id="scene-loader" aria-hidden="true" hidden>/);
});

test("the build refuses a shared scene chunk that would carry first-party modules", async () => {
  const fixture = await mkdtemp(path.join(scratchRoot, "shared-chunk-build-"));
  try {
    // The sanitized static payload, plus the source images (the models and
    // maps) the build hashes, which dist carries only under hashed names.
    await cp(distDir, fixture, { recursive: true });
    await cp(path.join(projectRoot, "images"), path.join(fixture, "images"), { recursive: true });
    await cp(path.join(projectRoot, "build.mjs"), path.join(fixture, "build.mjs"));
    await cp(path.join(projectRoot, "tools"), path.join(fixture, "tools"), { recursive: true });
    await mkdir(path.join(fixture, "src"));
    await writeFile(path.join(fixture, "src", "app.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "webgl-probe-worker.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "picture-worker.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "doors-entry.js"), "void 0;");
    // A lazily imported module that shares a registration with the entry moves
    // it into a chunk that would evaluate before the entry's ordered imports.
    await writeFile(
      path.join(fixture, "src", "helpers.js"),
      "globalThis.BabelSite = { scene: {} };",
    );
    await writeFile(path.join(fixture, "src", "tools.js"), 'import "./helpers.js";');
    await writeFile(
      path.join(fixture, "src", "scene-entry.js"),
      'import "./helpers.js";\nif (globalThis.debug) import("./tools.js");',
    );
    await assert.rejects(
      execFileP(process.execPath, ["build.mjs", "--check"], { cwd: fixture }),
      (error) =>
        /Shared scene chunk would reorder side-effect modules: src\/helpers\.js/.test(error.stderr),
    );
    // Without the shared registration the same layout builds.
    await writeFile(path.join(fixture, "src", "tools.js"), "export const tools = 1;");
    await execFileP(process.execPath, ["build.mjs", "--check"], { cwd: fixture });
  } finally {
    assert.equal(path.dirname(path.resolve(fixture)), scratchRoot);
    await rm(fixture, { recursive: true, force: true });
  }
});

test("early tree and lantern model revisions change only their UI manifest entries, and rebuilds are stable", async () => {
  const fixture = await mkdtemp(path.join(scratchRoot, "model-size-build-"));
  const sourcePath = path.join(projectRoot, "images", "architecture", "tree-high.glb");
  const sourceBefore = await readFile(sourcePath);
  const sha8 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  try {
    // Reuse the sanitized static payload; only the build script, its
    // unrewritten HTML/CSS inputs, the source fonts and images and the two UI
    // modules that read the model manifest are copied from source. No user data.
    await cp(distDir, fixture, { recursive: true });
    await rm(path.join(fixture, "fonts"), { recursive: true, force: true });
    await cp(path.join(projectRoot, "fonts"), path.join(fixture, "fonts"), { recursive: true });
    await cp(path.join(projectRoot, "images"), path.join(fixture, "images"), { recursive: true });
    for (const file of ["build.mjs", "index.html", "404.html", "styles.css"]) {
      await cp(path.join(projectRoot, file), path.join(fixture, file));
    }
    await cp(path.join(projectRoot, "public"), path.join(fixture, "public"), { recursive: true });
    await cp(path.join(projectRoot, "tools"), path.join(fixture, "tools"), { recursive: true });
    await mkdir(path.join(fixture, "src", "ui"), { recursive: true });
    await mkdir(path.join(fixture, "src", "scene"), { recursive: true });
    for (const file of [
      "main.js",
      "ui/scene-loader.js",
      "scene/scene-modes.js",
      "scene/opening-preparation.js",
    ]) {
      await cp(path.join(projectRoot, "src", file), path.join(fixture, "src", file));
    }
    await writeFile(
      path.join(fixture, "src", "app.js"),
      'import "./ui/scene-loader.js";\nimport "./main.js";\n',
    );
    await writeFile(path.join(fixture, "src", "scene-entry.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "webgl-probe-worker.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "picture-worker.js"), "void 0;");
    await writeFile(path.join(fixture, "src", "doors-entry.js"), "void 0;");
    async function buildApp() {
      await execFileP(
        process.execPath,
        ["build.mjs", "--dist", "--outdir", path.join(fixture, "dist")],
        { cwd: fixture },
      );
      const names = (await readdir(path.join(fixture, "dist", "scripts"))).filter((name) =>
        /^app\.[a-f0-9]{8}\.js$/.test(name),
      );
      assert.equal(names.length, 1);
      return {
        name: names[0],
        text: await readFile(path.join(fixture, "dist", "scripts", names[0]), "utf8"),
      };
    }
    // The UI's model manifest: each tier's early tree and lantern URLs, and its tree's size.
    const manifest = (text) => ({
      urls: text.match(/\/images\/architecture\/[\w-]+\.[a-f0-9]{8}\.glb/g),
      // Model payloads exceed 100 bytes; the pure selector also names tree:4.
      sizes: text.match(/\b(?:tree|lantern):\d{3,}\b/g),
    });
    const before = await buildApp();
    const was = manifest(before.text);
    const oldUrl = `/images/architecture/tree-high.${sha8(sourceBefore)}.glb`;
    const oldSize = `tree:${sourceBefore.length}`;
    assert.equal(was.urls.length, 4);
    assert.equal(was.sizes.length, 2, "the loading line counts the trees alone");
    assert.equal(
      was.urls.filter((url) => url === oldUrl).length,
      1,
      "the UI names the tree's URL once",
    );
    assert.equal(was.sizes.filter((size) => size === oldSize).length, 1, "and its size once");
    const changed = Buffer.concat([sourceBefore, Buffer.from("fixture-only-model-change")]);
    await writeFile(path.join(fixture, "images", "architecture", "tree-high.glb"), changed);
    const after = await buildApp();
    assert.notEqual(after.name, before.name);
    // Minified names may shift with the hash's characters; the manifest
    // changes in exactly the tree's URL and size.
    const newUrl = `/images/architecture/tree-high.${sha8(changed)}.glb`;
    assert.deepEqual(manifest(after.text), {
      urls: was.urls.map((url) => (url === oldUrl ? newUrl : url)),
      sizes: was.sizes.map((size) => (size === oldSize ? `tree:${changed.length}` : size)),
    });
    // An unchanged rebuild publishes the same UI. The selected opener's
    // lantern also changes precisely its own URL.
    assert.equal((await buildApp()).name, after.name);
    const lantern = path.join(fixture, "images", "architecture", "lantern-high.glb");
    const lanternBefore = await readFile(lantern);
    const lanternAfter = Buffer.concat([lanternBefore, Buffer.from("fixture")]);
    await writeFile(lantern, lanternAfter);
    const withLantern = await buildApp();
    assert.notEqual(withLantern.name, after.name);
    assert.deepEqual(manifest(withLantern.text), {
      urls: manifest(after.text).urls.map((url) =>
        url.replace(sha8(lanternBefore), sha8(lanternAfter)),
      ),
      sizes: manifest(after.text).sizes,
    });
    const rock = path.join(fixture, "images", "architecture", "lichen-rock-high.glb");
    await writeFile(rock, Buffer.concat([await readFile(rock), Buffer.from("fixture")]));
    assert.equal(
      (await buildApp()).name,
      withLantern.name,
      "later assets stay out of the UI manifest",
    );
    sameValues(await readFile(sourcePath), sourceBefore, "the tracked model must not change");
  } finally {
    assert.equal(path.dirname(path.resolve(fixture)), scratchRoot);
    await rm(fixture, { recursive: true, force: true });
  }
});

test("models and the plain's pictures are deferred: the scene entry names all copies, the UI only early tree and lantern", async () => {
  const app = await readFile(await findHashedScript("app"), "utf8");
  const scene = await readSceneStatic();
  // The hashed model manifest lives in the entry, so a model revision changes
  // only the entry's URL and never the shared Three.js chunk's.
  const { entry, loaded } = await sceneScripts();
  assert.match(loaded.get(entry), /\/images\/architecture\/tree-high\.[a-f0-9]{8}\.glb/);
  for (const [name, text] of loaded) {
    if (name !== entry) assert.doesNotMatch(text, /\/images\/architecture\//, name);
  }
  // The UI names the hashed models only to request them early; loading and
  // validation stay in the scene bundle.
  assert.doesNotMatch(app, /Invalid architecture GLB header/);
  assert.match(scene, /Invalid architecture GLB header/);
  const terrain = await readFile(await findHashedScript("scene.terrain-build"), "utf8");
  const hashed = (bytes, name) =>
    name.replace(
      /\.(glb|webp|bin)$/,
      `.${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.$1`,
    );
  for (const tier of ["high", "balanced"]) {
    for (const role of ROLES) {
      const name = `${role}-${tier}.glb`;
      const source = await readFile(path.join(projectRoot, "images", "architecture", name));
      const published = hashed(source, name);
      sameValues(await readFile(path.join(distDir, "images", "architecture", published)), source);
      assert.ok(loaded.get(entry).includes(`/images/architecture/${published}`), published);
      assert.equal(
        app.includes(`/images/architecture/${published}`),
        role === "tree" || role === "lantern",
        `the UI names ${published} only to request it early`,
      );
    }
    // The ranges' strip too: the scene asks for it after the reveal, the UI never.
    for (const file of [
      ...plainFiles(tier),
      `ranges${tier === "balanced" ? "-balanced" : ""}.webp`,
    ]) {
      const source = await readFile(path.join(projectRoot, "images", "materials", file));
      // The pictures come with the entry; the shape's gzipped files with the terrain's lazy chunk.
      const shape = file.endsWith(".bin");
      if (shape) assert.equal(source.readUInt16BE(0), 0x1f8b, file);
      else assert.equal(source.toString("ascii", 8, 12), "WEBP");
      const published = hashed(source, file);
      sameValues(await readFile(path.join(distDir, "images", "materials", published)), source);
      const owner = shape ? terrain : loaded.get(entry);
      assert.ok(owner.includes(`/images/materials/${published}`), published);
      assert.ok(!app.includes(published), published);
    }
  }
  // No shot draws the slate, so no script names a published copy of its maps.
  for (const [name, text] of loaded)
    assert.doesNotMatch(text, /slate-[\w-]+\.[a-f0-9]{8}\.webp/, name);
});

test("the page's own scene fits 7.25 MiB on high and 3.5 MiB on balanced, and each model the loader's limit", async () => {
  // A live scene downloads the tree, lantern, both rocks, the wet plain's files, both optional coastal maps, the coast's stone and water, the five sky plates, the moon and the ranges' strip.
  // Photographic materials have an explicit aggregate allowance; deferring
  // their requests never removes them from this accounting. The film's full detail, fetched
  // after the opening on high alone, is not the page's own: it has the next test's limit.
  for (const [tier, budget] of [
    ["high", 7.25 * 1024 * 1024],
    ["balanced", 3.5 * 1024 * 1024],
  ]) {
    let total = 0;
    for (const role of ROLES) {
      const { size } = await stat(
        path.join(projectRoot, "images", "architecture", `${role}-${tier}.glb`),
      );
      assert.ok(
        size <= ARCHITECTURE_ASSET_BUDGETS[tier],
        `${role}-${tier} is ${size} bytes; the loader accepts ${ARCHITECTURE_ASSET_BUDGETS[tier]}`,
      );
      total += size;
    }
    for (const file of [
      ...plainFiles(tier),
      "coast-detail-256.webp",
      `coast-rock-${tier}.bin`,
      ...["coast", "coast-hue", "day", "day-hue"].map(
        (light) => `coast-rock-${tier}-${light}.webp`,
      ),
      "coast-albedo-512.webp",
      "moon.webp",

      `coast-water-flow${tier === "balanced" ? "-balanced" : ""}.webp`,
      `coast-water-burst${tier === "balanced" ? "-balanced" : ""}.webp`,
      `coast-water-river${tier === "balanced" ? "-balanced" : ""}.webp`,
      `coast-water-slabs${tier === "balanced" ? "-balanced" : ""}.webp`,
      ...["foot", "foam", "sand", "ground", "lay", "grit"].map(
        (part) => `coast-water-${part}.webp`,
      ),
      "coast-water-beach.bin",
      ...[
        "cloud-watch",
        "cloud-moon",
        "cloud-close-up",
        "cloud-root-and-lantern",
        "cloud-broken-coast",
        "ranges",
      ].map((key) => `${key}${tier === "balanced" ? "-balanced" : ""}.webp`),
    ])
      total += (await stat(path.join(projectRoot, "images", "materials", file))).size;
    assert.ok(total <= budget, `the page's own ${tier} scene is ${total} bytes; budget ${budget}`);
  }
});

test("the film's full detail, every file and script of it together, fits 16,000,000 bytes", async () => {
  // As published: whatever stands in images/film, and the chunks only the film loads. The stacks,
  // the water and the tree hold their own limits besides (film-rock, film-water, film-tree tests).
  const film = path.join(distDir, "images", "film"),
    files = await readdir(film),
    scripts = (await readdir(scriptsDir)).filter((name) => name.startsWith("scene.film-")),
    { loaded } = await sceneScripts();
  assert.equal(files.length, (await readdir(path.join(projectRoot, "images", "film"))).length);
  assert.deepEqual(scripts.map((name) => name.split(".")[1]).sort(), [
    "film-rock",
    "film-tree",
    "film-water",
  ]);
  let total = 0;
  // A phone's own tree is no part of it: no visitor loads both (film-tree tests hold its limit).
  for (const name of files)
    if (!name.startsWith("phone-")) total += (await stat(path.join(film, name))).size;
  for (const name of scripts) {
    const text = await readFile(path.join(scriptsDir, name));
    total += text.length;
    // Nothing else comes with them: what they import the page has already.
    for (const other of chunkImports(text.toString()).static) assert.ok(loaded.has(other), other);
  }
  assert.ok(total <= 16_000_000, `the film's files and scripts are ${total} bytes`);
});

test("homepage discovers the deferred scene while its UI excludes the renderer and model loading", async () => {
  const html = await readFile(path.join(distDir, "index.html"), "utf8");
  const app = await readFile(await findHashedScript("app"), "utf8");
  const sceneName = path.basename(await findHashedScript("scene"));
  assert.ok(html.includes(`content="/scripts/${sceneName}" data-scene-script`));
  assert.doesNotMatch(html, /<script[^>]*src="[^\"]*scene[.]/);
  assert.match(app, /ensureSceneReady|initHomeScene/);
  assert.match(app, /getWebGLCapabilities/);
  assert.match(app, /initContact/);
  assert.doesNotMatch(app, /gl_Position|WebGLRenderer|GLTFLoader|Invalid architecture GLB/);
});

test("the stylesheet is named for its bytes and requests no picture", async () => {
  const cssDir = path.join(distDir, "css");
  const cssName = (await readdir(cssDir)).find((name) => /^styles\.[a-f0-9]{8}\.css$/.test(name));
  const css = await readFile(path.join(cssDir, cssName), "utf8");
  assert.equal(cssName, `styles.${createHash("sha256").update(css).digest("hex").slice(0, 8)}.css`);
  // The night, its stars, the grain and the cursor are drawn in CSS; only the fonts and the
  // opening's paper detail (a material, not a picture) load from it, and, where the title card's
  // star is the moon, the scene's own picture of it.
  const urls = [...css.matchAll(/url\("?([^")]+)"?\)/g)].map(([, url]) => url);
  for (const url of urls) {
    assert.match(
      url,
      /^(?:data:|\/fonts\/[\w-]+\.[a-f0-9]{8}\.woff2$|\/images\/paper\/paper-detail\.[a-f0-9]{8}\.webp$|\/images\/materials\/moon\.[a-f0-9]{8}\.webp$)/,
      url.slice(0, 60),
    );
  }
  const paper = urls.filter((url) => url.startsWith("/images/paper/"));
  assert.equal(new Set(paper).size, 1, "one image: the paper's detail");
  const [published] = await readdir(path.join(distDir, "images", "paper")).then((names) =>
    names.filter((name) => name.startsWith("paper-detail.")),
  );
  assert.equal(paper[0], `/images/paper/${published}`);
});

test("the stylesheet is published minified", async () => {
  const cssName = (await readdir(path.join(distDir, "css"))).find((name) =>
    /^styles\.[a-f0-9]{8}\.css$/.test(name),
  );
  const css = await readFile(path.join(distDir, "css", cssName), "utf8");
  const source = await readFile(path.join(projectRoot, "styles.css"), "utf8");
  assert.ok(
    css.length < source.length * 0.9,
    `${css.length} bytes from ${source.length} of source`,
  );
  assert.equal(css.trimEnd().split("\n").length, 1, "minified CSS keeps no line breaks");
  assert.doesNotMatch(css, /\/\*/, "minified CSS keeps no comments");
});

test("hosting icons and the nested security.txt are published intact", async () => {
  for (const file of [
    "favicon.ico",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-512.png",
    "manifest.webmanifest",
    ".well-known/security.txt",
  ]) {
    assert.deepEqual(
      await readFile(path.join(distDir, file)),
      await readFile(path.join(projectRoot, "public", file)),
      file,
    );
  }
});

test("sitemap lastmod follows the page's dateModified rather than the build date", async () => {
  const sitemap = await readFile(path.join(distDir, "sitemap.xml"), "utf8");
  const dateModified = (await readFile(path.join(projectRoot, "public", "index.md"), "utf8")).match(
    /^dateModified: (\d{4}-\d{2}-\d{2})\r?$/m,
  )[1];
  assert.match(sitemap, new RegExp(`<lastmod>${dateModified}</lastmod>`));
  assert.doesNotMatch(sitemap, /<changefreq>|<priority>/, "search engines ignore these hints");
});
