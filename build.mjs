import { build, transform } from "esbuild";
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { publishBuild } from "./tools/build-output.mjs";
import { compactShaderSource } from "./tools/shader-compact.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

// The UI entry stays small for first paint. The scene entry carries Three.js
// and the scene's runtime, then main.js loads it after the hero has rendered.
// The scene is an ES module split by esbuild: every dynamically imported
// module becomes a lazy chunk named after its file, and code it shares with
// the entry (Three.js) becomes one static chunk that the entry imports. Every
// chunk keeps the scene.*.js prefix and a content hash.
// The scene builds first, then the capability worker and the doors: the UI
// names the scene's static chunks so main.js can preload them beside the
// entry, and the worker's and the doors' URLs (see buildScripts).
const APP_ENTRY = "src/app.js";
const SCENE_ENTRY = "src/scene-entry.js";
const WEBGL_PROBE_ENTRY = "src/webgl-probe-worker.js";
// The opening's doors drawn as paper: the UI loads it on the live path only.
const DOORS_ENTRY = "src/doors-entry.js";
// Decodes the scene's pictures off the page's thread on WebKit (src/scene/pictures.js); built first,
// for the scene names it.
const PICTURE_WORKER_ENTRY = "src/picture-worker.js";
const SCRIPT_ENTRIES = [
  { basename: "picture-worker", entry: PICTURE_WORKER_ENTRY },
  { basename: "scene", entry: SCENE_ENTRY, split: true },
  { basename: "webgl-probe", entry: WEBGL_PROBE_ENTRY },
  { basename: "doors", entry: DOORS_ENTRY },
  { basename: "app", entry: APP_ENTRY },
];
// esbuild names split output here only to resolve import paths; with
// write: false nothing is written, and fingerprintChunks renames everything.
const SPLIT_OUTDIR = join(__dirname, ".cache", "split-scripts");

// Files copied verbatim (no URL rewriting) to the same path in dist: the
// hosting, icon and discovery files kept in public/. The internal agent
// guide's public counterpart, public/site-agents.md, is published as /AGENTS.md.
const PUBLIC_DIR = "public";
const PUBLIC_FILES = [
  "favicon.svg",
  "favicon.ico",
  "icon.svg",
  "icon-maskable.svg",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "manifest.webmanifest",
  "og.png",
  "robots.txt",
  "llms.txt",
  "sitemap.md",
  "index.md",
  "_headers",
  "_redirects",
  ".well-known/security.txt",
];
const STATIC_FILES = [
  ...PUBLIC_FILES.map((file) => ({ source: `${PUBLIC_DIR}/${file}`, destination: file })),
  { source: `${PUBLIC_DIR}/site-agents.md`, destination: "AGENTS.md" },
];
// Watched as a whole. Every file in images/ is fingerprinted, so fonts/ alone
// publishes a plain copy (its licence).
const STATIC_DIRS = ["fonts", "images"];
// Sources the build publishes only as hashed copies, or not at all (the slate's maps): never under
// their plain names (path relative to the project root, any separator).
export function isFingerprintedSource(file) {
  const path = file.split(sep).join("/");
  return (
    /^fonts\/[^/]+\.woff2$/.test(path) ||
    /^images\/architecture\/[^/]+\.glb$/.test(path) ||
    /^images\/materials\/(?:slate-[^/]+|plain-(?:broad|near|tile|light-broad|light-near|mirror)(?:-balanced)?|coast-detail-256|coast-albedo-512|moon|ranges(?:-balanced)?|cloud-[\w-]+|coast-(?:rock|water)-[\w-]+)\.(?:webp|bin)$/.test(
      path,
    ) ||
    /^images\/materials\/plain-(?:lift|props(?:-balanced)?)\.bin$/.test(path) ||
    /^images\/paper\/paper-(?:detail|height)\.webp$/.test(path) ||
    /^images\/film\/[^/]+\.(?:bin|webp)$/.test(path)
  );
}
export const BUILD_INPUT_FILES = [
  "index.html",
  "404.html",
  "styles.css",
  "build.mjs",
  "package.json",
  "package-lock.json",
];
// The watcher follows root files without recursion; directories, public/
// included, are watched as a whole.
export const BUILD_INPUT_DIRS = ["src", ...STATIC_DIRS, PUBLIC_DIR, "tools"];

// esbuild keeps template literal text verbatim: the scene's GLSL loses its
// indentation, comments and spaces beside punctuation here instead
// (tools/shader-compact.mjs). Three.js's own shaders are left as published.
const SCENE_SOURCE = /[\\/]src[\\/](?:scene|doors)[\\/][^\\/]+\.js$/;
const compactShaders = {
  name: "compact-shaders",
  setup(bundler) {
    bundler.onLoad({ filter: SCENE_SOURCE }, async ({ path }) => ({
      contents: compactShaderSource(await readFile(path, "utf8")),
      loader: "js",
    }));
  },
};

const scriptBuildOptions = (entry, split = false) => ({
  entryPoints: [join(__dirname, entry)],
  bundle: true,
  minify: true,
  target: "es2022",
  format: split ? "esm" : "iife",
  // Third-party license notices (Three.js's @license header) move to the end
  // of the file or chunk that carries the code.
  legalComments: "eof",
  write: false,
  plugins: [compactShaders],
  ...(split && {
    splitting: true,
    metafile: true,
    absWorkingDir: __dirname,
    outdir: SPLIT_OUTDIR,
    entryNames: "[name]",
    chunkNames: "[name]-[hash]",
  }),
});

function sha8(buf) {
  return createHash("sha256").update(buf).digest("hex").slice(0, 8);
}

// { urls, sizes, files }: each tier's hashed model URLs and byte sizes by role.
async function architectureAssetManifest() {
  const urls = {};
  const sizes = {};
  const files = [];
  for (const tier of ["high", "balanced"]) {
    urls[tier] = {};
    sizes[tier] = {};
    for (const role of ["tree", "lantern", "lichen-rock", "weathered-stone"]) {
      const name = role + "-" + tier + ".glb";
      const bytes = await readFile(join(__dirname, "images", "architecture", name));
      const hashedName = name.replace(".glb", "." + sha8(bytes) + ".glb");
      urls[tier][role] = "/images/architecture/" + hashedName;
      sizes[tier][role] = bytes.length;
      files.push({ hashedName, bytes });
    }
  }
  return { urls, sizes, files };
}

// Every fonts/*.woff2 publishes as fonts/NAME.HASH.woff2: { urls, files },
// where urls maps each source URL to its hashed URL for the stylesheet's
// url()s and the pages' preloads.
async function fontAssetManifest() {
  const urls = {};
  const files = [];
  const names = (await readdir(join(__dirname, "fonts"))).filter((name) => name.endsWith(".woff2"));
  for (const name of names.sort()) {
    const bytes = await readFile(join(__dirname, "fonts", name));
    const hashedName = name.replace(/\.woff2$/, `.${sha8(bytes)}.woff2`);
    urls[`/fonts/${name}`] = `/fonts/${hashedName}`;
    files.push({ hashedName, bytes });
  }
  return { urls, files };
}

// The film's own models and maps (images/film/*), asked for after the opening where the film may
// load (film-switch.js): each part's lazy chunk alone names its files (film-rock.js the rock-*,
// film-water.js the water-*, tall-falls-stage.js the falls-*, film-tree.js the rest).
async function filmAssetManifest() {
  const rock = {},
    water = {},
    falls = {},
    tree = {},
    files = [];
  for (const name of (await readdir(join(__dirname, "images", "film")).catch(() => [])).sort()) {
    const bytes = await readFile(join(__dirname, "images", "film", name)),
      hashedName = name.replace(/\.(\w+)$/, `.${sha8(bytes)}.$1`);
    const part = { rock, water, falls }[name.split("-")[0]] ?? tree;
    part[name] = `/images/film/${hashedName}`;
    files.push({ hashedName, bytes });
  }
  return { rock, water, falls, tree, files };
}

// The sky's plates, by key (src/scene/cloud-plate.js CLOUD_PLATES restates them).
const CLOUD_PLATE_KEYS = ["watch", "moon", "broken-coast", "close-up", "root-and-lantern"];
// The old slate's maps (images/materials/slate-*.webp) are not published at all: no page asks
// for them (isFingerprintedSource() keeps their plain names out as well).
async function materialAssetManifest() {
  const files = [];
  // The wet plain's pictures, its lift, stones and grass (src/scene/plain-ground.js, plain-shape.js).
  const plainUrls = {},
    plainShapeUrls = {},
    plainNames = ["plain-lift.bin", "plain-props.bin", "plain-props-balanced.bin"];
  for (const map of ["broad", "near", "tile", "light-broad", "light-near", "mirror"])
    for (const tier of ["", "-balanced"]) plainNames.push(`plain-${map}${tier}.webp`);
  for (const name of plainNames) {
    const bytes = await readFile(join(__dirname, "images", "materials", name)),
      hashedName = name.replace(/\.(\w+)$/, `.${sha8(bytes)}.$1`);
    files.push({ hashedName, bytes });
    (name.endsWith(".bin") ? plainShapeUrls : plainUrls)[name] = `/images/materials/${hashedName}`;
  }
  // The coast's optional maps belong only to their lazy owner, not
  // the entry's slate manifest; revising it never grows that manifest.
  const coast = {};
  for (const [key, name] of [
    ["coastUrl", "coast-detail-256.webp"],
    ["coastAlbedoUrl", "coast-albedo-512.webp"],
  ]) {
    const bytes = await readFile(join(__dirname, "images", "materials", name)),
      hashedName = name.replace(".webp", `.${sha8(bytes)}.webp`);
    files.push({ hashedName, bytes });
    coast[key] = `/images/materials/${hashedName}`;
  }
  // The sky's plates and the mountain ranges' strip (src/scene/hill-silhouette.js), by tier.
  const cloudPlateUrls = {},
    rangeUrls = {};
  for (const tier of ["high", "balanced"]) {
    cloudPlateUrls[tier] = {};
    for (const key of [...CLOUD_PLATE_KEYS, "ranges"]) {
      const name = `${key === "ranges" ? key : `cloud-${key}`}${tier === "balanced" ? "-balanced" : ""}.webp`,
        bytes = await readFile(join(__dirname, "images", "materials", name)),
        hashedName = name.replace(".webp", `.${sha8(bytes)}.webp`),
        url = `/images/materials/${hashedName}`;
      files.push({ hashedName, bytes });
      if (key === "ranges") rangeUrls[tier] = url;
      else cloudPlateUrls[tier][key] = url;
    }
  }
  // The moon (src/scene/solar-body.js), one picture for every tier: the stylesheet's title card
  // shows it too, as the loading line's star.
  const moonBytes = await readFile(join(__dirname, "images", "materials", "moon.webp")),
    moonName = `moon.${sha8(moonBytes)}.webp`,
    moonUrl = `/images/materials/${moonName}`;
  files.push({ hashedName: moonName, bytes: moonBytes });
  // The coast's stone (src/scene/coast-rock.js): each tier's mesh and its two lights.
  const coastRockUrls = {};
  for (const tier of ["high", "balanced"]) {
    coastRockUrls[tier] = {};
    for (const [key, name] of [
      ["mesh", `coast-rock-${tier}.bin`],
      ["coast", `coast-rock-${tier}-coast.webp`],
      ["coastHue", `coast-rock-${tier}-coast-hue.webp`],
      ["day", `coast-rock-${tier}-day.webp`],
      ["dayHue", `coast-rock-${tier}-day-hue.webp`],
    ]) {
      const bytes = await readFile(join(__dirname, "images", "materials", name)),
        hashedName = name.replace(/\.(?=\w+$)/, `.${sha8(bytes)}.`);
      files.push({ hashedName, bytes });
      coastRockUrls[tier][key] = `/images/materials/${hashedName}`;
    }
  }
  // The coast's water and beach (src/scene/coast-water.js): one set for both tiers but the falls' picture.
  const coastWaterUrls = { high: {}, balanced: {} };
  for (const [key, name, tiers] of [
    ["flow", "coast-water-flow.webp", ["high"]],
    ["flow", "coast-water-flow-balanced.webp", ["balanced"]],
    ...["foot", "foam", "sand", "ground", "lay", "grit"].map((part) => [
      part,
      `coast-water-${part}.webp`,
      ["high", "balanced"],
    ]),
    ["burst", "coast-water-burst.webp", ["high"]],
    ["burst", "coast-water-burst-balanced.webp", ["balanced"]],
    ["river", "coast-water-river.webp", ["high"]],
    ["river", "coast-water-river-balanced.webp", ["balanced"]],
    ["slabs", "coast-water-slabs.webp", ["high"]],
    ["slabs", "coast-water-slabs-balanced.webp", ["balanced"]],
    ["beach", "coast-water-beach.bin", ["high", "balanced"]],
  ]) {
    const bytes = await readFile(join(__dirname, "images", "materials", name)),
      hashedName = name.replace(/\.(?=\w+$)/, `.${sha8(bytes)}.`);
    files.push({ hashedName, bytes });
    for (const tier of tiers) coastWaterUrls[tier][key] = `/images/materials/${hashedName}`;
  }
  return {
    files,
    moonUrl,
    plainUrls,
    plainShapeUrls,
    ...coast,
    cloudPlateUrls,
    cloudPlateUrls,
    rangeUrls,
    coastRockUrls,
    coastWaterUrls,
  };
}

// The opening's paper (images/paper/paper-*.webp, a CC0 scan's detail and height) is
// hashed too: { urls: source URL -> hashed URL, files }. The stylesheet's url() and the
// page's preload name the detail; the doors' script (src/doors-entry.js) reads both.
const PAPER_MAPS = ["detail", "height"];
async function paperAssetManifest() {
  const urls = {};
  const files = [];
  for (const map of PAPER_MAPS) {
    const name = `paper-${map}.webp`;
    const bytes = await readFile(join(__dirname, "images", "paper", name));
    const hashedName = name.replace(".webp", `.${sha8(bytes)}.webp`);
    urls[`/images/paper/${name}`] = `/images/paper/${hashedName}`;
    files.push({ hashedName, bytes });
  }
  return { urls, files };
}

// Split output refers to its chunks by esbuild's temporary names. Rename each
// chunk after the sha256 of its final bytes, dependencies first, so an
// importer's hash covers the fingerprinted names it loads: any chunk change
// yields a new entry URL. The entry is BASENAME.HASH.js; chunks are
// BASENAME.LABEL.HASH.js, where LABEL is the dynamically imported module's
// file name, or "shared" for code that more than one output uses.
function fingerprintChunks({ basename, entry: source }, { metafile, outputFiles }) {
  const outputKey = (file) => relative(__dirname, file).split(sep).join("/");
  const texts = new Map(outputFiles.map((file) => [outputKey(file.path), file.text]));
  const named = new Map();
  const visiting = new Set();
  function visit(key) {
    if (named.has(key)) return named.get(key);
    if (visiting.has(key)) throw new Error(`Script chunks import each other cyclically: ${key}`);
    visiting.add(key);
    const meta = metafile.outputs[key];
    let text = texts.get(key);
    if (!meta || text === undefined) throw new Error(`esbuild produced no output named ${key}`);
    // A chunk that is no entry point holds code several outputs share, and the
    // entry's static import makes it evaluate before any entry module. The
    // first-party scene modules register on BabelSite in the order
    // scene-entry.js lists, so none of them may move there.
    const firstParty = Object.keys(meta.inputs).filter((input) => input.startsWith("src/"));
    if (!meta.entryPoint && firstParty.length) {
      throw new Error(
        `Shared ${basename} chunk would reorder side-effect modules: ${firstParty.join(", ")}`,
      );
    }
    const imports = [];
    for (const { path: dependency, kind, external } of meta.imports) {
      if (external) throw new Error(`${key} imports external ${dependency}`);
      const chunk = visit(dependency);
      // esbuild lists a chunk once for each module that imports it; one pass renames them all.
      const known = imports.find((other) => other.chunk === chunk);
      if (known) {
        known.lazy &&= kind === "dynamic-import";
        continue;
      }
      const from = dependency.split("/").pop();
      let replaced = 0;
      for (const quote of ['"', "'", "`"]) {
        const specifier = `${quote}./${from}${quote}`;
        replaced += text.split(specifier).length - 1;
        text = text.replaceAll(specifier, `${quote}./${chunk.name}${quote}`);
      }
      if (!replaced) throw new Error(`${key} does not name its chunk ${from}`);
      imports.push({ chunk, lazy: kind === "dynamic-import" });
    }
    // esbuild records each dynamic import() target as an entry point too.
    const dynamicName = meta.entryPoint?.replace(/^.*\/|\.[cm]?js$/g, "");
    const label = meta.entryPoint === source ? "" : `${dynamicName ?? "shared"}.`;
    const chunk = { name: `${basename}.${label}${sha8(text)}.js`, text, imports };
    visiting.delete(key);
    named.set(key, chunk);
    return chunk;
  }
  const entries = Object.keys(metafile.outputs).filter(
    (key) => metafile.outputs[key].entryPoint === source,
  );
  if (entries.length !== 1) throw new Error(`Expected one output for ${source}`);
  const entry = visit(entries[0]);
  for (const key of Object.keys(metafile.outputs)) visit(key);
  // Everything the entry imports statically downloads with it; a dynamic
  // import() target, and whatever only it reaches, downloads on demand.
  const loaded = new Set([entry]);
  for (const chunk of loaded) {
    for (const { chunk: dependency, lazy } of chunk.imports) if (!lazy) loaded.add(dependency);
  }
  return [entry, ...[...named.values()].filter((chunk) => chunk !== entry)].map((chunk) => ({
    name: chunk.name,
    text: chunk.text,
    lazy: !loaded.has(chunk),
  }));
}

// The lazy chunks every opening imports before it can show (atmosphere.js, index.js).
const OPENING_CHUNKS = ["cloud-plate", "preparation-tasks"];

// The scene loads every role. The UI can request the startup tree and lantern
// beside the scene bundle, so it names only those, with the trees' sizes: the
// other roles' hashes (the rocks among them) then never change the UI bundle.
// Returns the published scripts, entry first, as [{ name, text, lazy }].
async function buildScriptBundle(
  { basename, entry, split },
  { architecture, materials, paper, film },
  { modulePreloads = [], openingPreloads = [] },
  { webglProbeUrl, doorsUrl, pictureWorkerUrl },
) {
  const options = scriptBuildOptions(entry, split);
  const { urls, sizes } = architecture;
  const openingModels = (manifest, roles) =>
    Object.fromEntries(
      Object.entries(manifest).map(([tier, files]) => [
        tier,
        Object.fromEntries(roles.map((role) => [role, files[role]])),
      ]),
    );
  // The scene manifests are string literals that the scene parses: an
  // object-valued define becomes a virtual module that splitting places in the
  // shared Three.js chunk, so each model or map revision would change its URL.
  options.define =
    entry === SCENE_ENTRY
      ? {
          __BABEL_ARCHITECTURE_URLS__: JSON.stringify(JSON.stringify(urls)),
          __BABEL_PLAIN_URLS__: JSON.stringify(JSON.stringify(materials.plainUrls)),
          __BABEL_PLAIN_SHAPE_URLS__: JSON.stringify(JSON.stringify(materials.plainShapeUrls)),
          __BABEL_COAST_MATERIAL_URL__: JSON.stringify(materials.coastUrl),
          __BABEL_COAST_ROCK_URLS__: JSON.stringify(JSON.stringify(materials.coastRockUrls)),
          __BABEL_COAST_WATER_URLS__: JSON.stringify(JSON.stringify(materials.coastWaterUrls)),
          __BABEL_COAST_ALBEDO_URL__: JSON.stringify(materials.coastAlbedoUrl),
          __BABEL_FILM_ROCK_URLS__: JSON.stringify(JSON.stringify(film.rock)),
          __BABEL_FILM_WATER_URLS__: JSON.stringify(JSON.stringify(film.water)),
          __BABEL_TALL_FALLS_URLS__: JSON.stringify(JSON.stringify(film.falls)),
          __BABEL_FILM_TREE_URLS__: JSON.stringify(JSON.stringify(film.tree)),
          __BABEL_CLOUD_PLATE_URLS__: JSON.stringify(JSON.stringify(materials.cloudPlateUrls)),
          __BABEL_MOON_URL__: JSON.stringify(materials.moonUrl),
          __BABEL_RANGE_URLS__: JSON.stringify(JSON.stringify(materials.rangeUrls)),
          __BABEL_PICTURE_WORKER_URL__: JSON.stringify(pictureWorkerUrl ?? ""),
        }
      : {
          __BABEL_ARCHITECTURE_PREFETCH_URLS__: JSON.stringify(
            openingModels(urls, ["tree", "lantern"]),
          ),
          // The trees' sizes, which the title card's loading line
          // (src/ui/scene-loader.js) counts their downloads against.
          __BABEL_ARCHITECTURE_PREFETCH_BYTES__: JSON.stringify(openingModels(sizes, ["tree"])),
          __BABEL_SCENE_MODULE_PRELOADS__: JSON.stringify(modulePreloads),
          __BABEL_SCENE_OPENING_PRELOADS__: JSON.stringify(openingPreloads),
          // The sky plate each tier opens under (src/scene/cloud-plate.js).
          __BABEL_SKY_PREFETCH_URLS__: JSON.stringify(
            Object.fromEntries(
              Object.entries(materials.cloudPlateUrls).map(([tier, plates]) => [
                tier,
                plates.watch,
              ]),
            ),
          ),
          __BABEL_MOON_PREFETCH_URL__: JSON.stringify(materials.moonUrl),
          __BABEL_WEBGL_PROBE_URL__: JSON.stringify(webglProbeUrl ?? ""),
          __BABEL_DOORS_URL__: JSON.stringify(doorsUrl ?? ""),
        };
  // The capability worker posts getWebGLCapabilities() alone: shared/webgl-probe.js
  // leaves the boot's worker spawner out of its bundle.
  if (entry === WEBGL_PROBE_ENTRY) options.define.__BABEL_WEBGL_PROBE_WORKER__ = "true";
  if (entry === DOORS_ENTRY) {
    options.define.__BABEL_PAPER_URLS__ = JSON.stringify({
      detail: paper.urls["/images/paper/paper-detail.webp"],
      height: paper.urls["/images/paper/paper-height.webp"],
    });
  }
  const result = await build(options);
  if (split) return fingerprintChunks({ basename, entry }, result);
  const out = result.outputFiles?.[0];
  if (!out) throw new Error(`esbuild produced no output for ${entry}`);
  return [{ name: `${basename}.${sha8(out.text)}.js`, text: out.text, lazy: false }];
}

// Builds every script entry, scene first. The browser finds the scene entry's
// static import (the shared Three.js chunk) only after downloading and parsing
// the whole entry, one round trip later; the UI bundle therefore names those
// chunks, and main.js adds a modulepreload for each ahead of the entry script. Of the
// lazily imported chunks it names only those every opening needs (OPENING_CHUNKS).
// `assets` holds the architecture, material and paper manifests. Returns [{ script, chunks }].
async function buildScripts(assets) {
  const built = [];
  const scenePreloads = {};
  let webglProbeUrl;
  let doorsUrl;
  let pictureWorkerUrl;
  for (const script of SCRIPT_ENTRIES) {
    const chunks = await buildScriptBundle(script, assets, scenePreloads, {
      webglProbeUrl,
      doorsUrl,
      pictureWorkerUrl,
    });
    if (script.entry === PICTURE_WORKER_ENTRY) pictureWorkerUrl = `/scripts/${chunks[0].name}`;
    if (script.entry === SCENE_ENTRY) {
      scenePreloads.modulePreloads = chunks
        .slice(1)
        .filter((chunk) => !chunk.lazy)
        .map(({ name }) => `/scripts/${name}`);
      scenePreloads.openingPreloads = chunks
        .filter(({ name, lazy }) => lazy && OPENING_CHUNKS.includes(name.split(".")[1]))
        .map(({ name }) => `/scripts/${name}`);
    }
    if (script.entry === WEBGL_PROBE_ENTRY) webglProbeUrl = `/scripts/${chunks[0].name}`;
    if (script.entry === DOORS_ENTRY) doorsUrl = `/scripts/${chunks[0].name}`;
    built.push({ script, chunks });
  }
  return built;
}

// Reads the YYYY-MM-DD dateModified from index.md front matter, if present.
export function contentDateModified(markdown) {
  const frontMatter = markdown.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  return frontMatter.match(/^dateModified:\s*["']?(\d{4}-\d{2}-\d{2})["']?\s*$/m)?.[1];
}

// A font or paper URL without a content hash: the build publishes none.
const UNHASHED_FONT = /\/fonts\/[\w-]+\.woff2/;
const UNHASHED_PAPER = /\/images\/paper\/[\w-]+\.webp/;

// Points a page at the published, content-hashed assets. The sources name
// the plain paths; an un-hashed stylesheet, script or font path, or a ?v=
// query, left after the rewrite would request a file the build never publishes.
function rewriteHtml(name, src, { appPath, cssPath, scenePath, fontPaths, paperPaths = {} }) {
  let html = src
    .replaceAll("/styles.css", cssPath)
    .replaceAll("/scripts/app.js", appPath)
    .replaceAll("/scripts/scene.js", scenePath);
  for (const [sourcePath, hashedPath] of Object.entries({ ...fontPaths, ...paperPaths })) {
    html = html.replaceAll(sourcePath, hashedPath);
  }
  const stale =
    html.match(/\/styles\.css|\/scripts\/[\w-]+\.js|\?v=/) ??
    html.match(UNHASHED_FONT) ??
    html.match(UNHASHED_PAPER);
  if (stale) throw new Error(`${name} names an un-hashed asset after the rewrite: ${stale[0]}`);
  return html;
}

async function writePayload(DIST_DIR) {
  const DIST_SCRIPTS_DIR = join(DIST_DIR, "scripts");
  const DIST_CSS_DIR = join(DIST_DIR, "css");
  await mkdir(DIST_SCRIPTS_DIR, { recursive: true });
  await mkdir(DIST_CSS_DIR, { recursive: true });
  const architecture = await architectureAssetManifest();
  const materials = await materialAssetManifest();
  const fonts = await fontAssetManifest();
  const paper = await paperAssetManifest();
  const film = await filmAssetManifest();

  const scriptPaths = {};
  for (const { script, chunks } of await buildScripts({ architecture, materials, paper, film })) {
    for (const { name, text } of chunks) await writeFile(join(DIST_SCRIPTS_DIR, name), text);
    scriptPaths[script.basename] = `/scripts/${chunks[0].name}`;

    const describe = (list) => {
      const bytes = list.reduce((sum, { text }) => sum + Buffer.byteLength(text), 0);
      const names = list.map(({ name }) => `scripts/${name}`).join(" + ");
      return `${names} (${(bytes / 1024).toFixed(1)} kB)`;
    };
    const lazy = chunks.filter((chunk) => chunk.lazy);
    console.log(`bundled ${script.entry} -> ${describe(chunks.filter((chunk) => !chunk.lazy))}`);
    if (lazy.length) console.log(`  loaded on demand: ${describe(lazy)}`);
  }

  // Git checkouts can use CRLF on Windows; hash and publish the same LF bytes
  // everywhere so a release has one asset URL independent of the build host.
  let cssSrc = (await readFile(join(__dirname, "styles.css"), "utf8")).replace(/\r\n?/g, "\n");
  for (const [sourcePath, hashedPath] of Object.entries({
    ...fonts.urls,
    ...paper.urls,
    "/images/materials/moon.webp": materials.moonUrl,
  })) {
    cssSrc = cssSrc.replaceAll(sourcePath, hashedPath);
  }
  const staleFont = cssSrc.match(UNHASHED_FONT) ?? cssSrc.match(UNHASHED_PAPER);
  if (staleFont) throw new Error(`styles.css names an un-hashed asset: ${staleFont[0]}`);
  // Minify after rewriting, then hash the published bytes. Without a browser
  // target esbuild lowers no syntax, and url() paths pass through unresolved.
  const { code: css } = await transform(cssSrc, {
    loader: "css",
    minify: true,
    logLevel: "warning",
  });
  const cssHash = sha8(css);
  const cssHashedName = `styles.${cssHash}.css`;
  const cssHashedUrl = `/css/${cssHashedName}`;
  await writeFile(join(DIST_CSS_DIR, cssHashedName), css);

  // copyFile creates no directories; .well-known/security.txt needs its own.
  await Promise.all(
    STATIC_FILES.map(async ({ source, destination }) => {
      await mkdir(dirname(join(DIST_DIR, destination)), { recursive: true });
      await copyFile(join(__dirname, source), join(DIST_DIR, destination));
    }),
  );
  // Fingerprinted sources publish only under their hashed names: the fonts,
  // every model, the slate, coast and sky maps and the opening's paper.
  // Nothing the build writes names their source paths, so no plain copy is
  // kept; images/ holds nothing else, and fonts/ keeps its licence.
  await cp(join(__dirname, "fonts"), join(DIST_DIR, "fonts"), {
    recursive: true,
    filter: (source) => !isFingerprintedSource(relative(__dirname, source)),
  });

  // A font, model or map revision receives a new URL.
  await mkdir(join(DIST_DIR, "fonts"), { recursive: true });
  for (const { hashedName, bytes } of fonts.files) {
    await writeFile(join(DIST_DIR, "fonts", hashedName), bytes);
  }
  await mkdir(join(DIST_DIR, "images", "architecture"), { recursive: true });
  for (const { hashedName, bytes } of architecture.files) {
    await writeFile(join(DIST_DIR, "images", "architecture", hashedName), bytes);
  }
  await mkdir(join(DIST_DIR, "images", "materials"), { recursive: true });
  for (const { hashedName, bytes } of materials.files) {
    await writeFile(join(DIST_DIR, "images", "materials", hashedName), bytes);
  }
  await mkdir(join(DIST_DIR, "images", "film"), { recursive: true });
  for (const { hashedName, bytes } of film.files) {
    await writeFile(join(DIST_DIR, "images", "film", hashedName), bytes);
  }
  await mkdir(join(DIST_DIR, "images", "paper"), { recursive: true });
  for (const { hashedName, bytes } of paper.files) {
    await writeFile(join(DIST_DIR, "images", "paper", hashedName), bytes);
  }

  for (const name of ["index.html", "404.html"]) {
    const htmlSrc = await readFile(join(__dirname, name), "utf8");
    const rewritten = rewriteHtml(name, htmlSrc, {
      appPath: scriptPaths.app,
      cssPath: cssHashedUrl,
      scenePath: scriptPaths.scene,
      fontPaths: fonts.urls,
      paperPaths: paper.urls,
    });
    await writeFile(join(DIST_DIR, name), rewritten);
  }

  // lastmod reports when the content changed, matching the JSON-LD dateModified,
  // so an unrelated rebuild does not advertise a fresh page.
  const lastmod =
    contentDateModified(await readFile(join(__dirname, PUBLIC_DIR, "index.md"), "utf8")) ??
    new Date().toISOString().slice(0, 10);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://alexnava.me/</loc>
    <lastmod>${lastmod}</lastmod>
  </url>
</urlset>
`;
  await writeFile(join(DIST_DIR, "sitemap.xml"), sitemap);

  console.log(`hashed assets: css/${cssHashedName}`);
}

async function buildDist(outputDirectory = join(__dirname, "dist"), { retainAssets = false } = {}) {
  await publishBuild({
    projectRoot: __dirname,
    outputDirectory,
    retainAssets,
    prepare: writePayload,
  });
}

async function main() {
  const args = process.argv.slice(2);
  let mode = "--dist";
  let modeChosen = false;
  let outputDirectory = join(__dirname, "dist");
  let retainAssets = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (["--watch", "--check", "--dist"].includes(arg)) {
      if (modeChosen) throw new Error("Use only one of --watch, --check, or --dist.");
      mode = arg;
      modeChosen = true;
    } else if (arg === "--outdir") {
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Error("--outdir requires a directory.");
      outputDirectory = resolve(__dirname, value);
    } else if (arg === "--retain-assets") retainAssets = true;
    else throw new Error(`Unknown build option: ${arg}`);
  }
  if (mode === "--watch") {
    const { runWatch } = await import("./tools/watch.mjs");
    await runWatch({
      projectRoot: __dirname,
      outputDirectory,
      files: BUILD_INPUT_FILES,
      directories: BUILD_INPUT_DIRS,
    });
  } else if (mode === "--check") {
    await buildScripts({
      architecture: await architectureAssetManifest(),
      materials: await materialAssetManifest(),
      paper: await paperAssetManifest(),
      film: await filmAssetManifest(),
    });
    console.log(`verified ${SCRIPT_ENTRIES.map(({ entry }) => entry).join(", ")}`);
  } else {
    await buildDist(outputDirectory, { retainAssets });
    console.log(`built deployable ${outputDirectory}`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await main();
