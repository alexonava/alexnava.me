// The hosting contract: headers, redirects, discovery files, icons and robots.

import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isFingerprintedSource } from "../build.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));

const projectRoot = path.resolve(testDir, "..");

async function readProjectFile(relativePath) {
  return readFile(path.join(projectRoot, relativePath), "utf8");
}

test("the page names its committed share image for social previews, versioned by its bytes", async () => {
  const indexHtml = await readProjectFile("index.html");
  const png = await readFile(path.join(projectRoot, "public", "og.png"));
  // Link previews keep an image by its URL, so the card's own hash rides in the query: a new
  // card is a new URL, which LinkedIn and the rest fetch afresh.
  const version = createHash("sha256").update(png).digest("hex").slice(0, 8);
  const url = `https://alexnava\\.me/og\\.png\\?card=${version}`;
  assert.match(indexHtml, new RegExp(`property="og:image"\\s+content="${url}"`));
  assert.match(indexHtml, new RegExp(`name="twitter:image"\\s+content="${url}"`));
  assert.match(indexHtml, /name="twitter:card"\s+content="summary_large_image"/);
});

test("the share image is an opaque 1200x630 PNG of at most 300 KB, as its tags say", async () => {
  const png = await readFile(path.join(projectRoot, "public", "og.png"));
  assert.ok(png.length <= 300_000, `og.png is ${png.length} bytes`);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // Walk the chunks: IHDR first, then no transparency anywhere.
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at),
      type = png.toString("latin1", at + 4, at + 8);
    chunks.push({ type, data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  assert.equal(chunks[0].type, "IHDR");
  assert.equal(chunks.at(-1).type, "IEND");
  const ihdr = chunks[0].data;
  const [width, height, depth, colorType] = [
    ihdr.readUInt32BE(0),
    ihdr.readUInt32BE(4),
    ihdr[8],
    ihdr[9],
  ];
  assert.deepEqual([width, height], [1200, 630]);
  assert.equal(depth, 8);
  // Truecolour or palette, never with an alpha channel or a tRNS chunk.
  assert.ok([2, 3].includes(colorType), `colour type ${colorType}`);
  assert.ok(!chunks.some(({ type }) => type === "tRNS"), "no transparency chunk");
  const indexHtml = await readProjectFile("index.html");
  assert.match(indexHtml, /property="og:image:width"\s+content="1200"/);
  assert.match(indexHtml, /property="og:image:height"\s+content="630"/);
});

test("public agent-discovery files keep their own headers and the page links its Markdown", async () => {
  const headers = await readProjectFile("public/_headers");
  const indexHtml = await readProjectFile("index.html");
  for (const pathName of ["/llms.txt", "/AGENTS.md", "/index.md", "/sitemap.md"]) {
    assert.match(headers, new RegExp(`${pathName.replace(".", "\\.")}\\r?\\n\\s+Cache-Control`));
  }
  assert.match(
    headers,
    /\/llms\.txt\r?\n\s+Cache-Control[\s\S]*?Content-Type: text\/plain; charset=utf-8/,
  );
  assert.match(indexHtml, /rel="alternate" type="text\/markdown" href="\/index\.md"/);
  assert.match(indexHtml, /application\/ld\+json/);
});

// RFC 9309 groups: consecutive user-agent lines share the rules that follow them.
function parseRobotsGroups(text) {
  const groups = [];
  const directives = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    assert.ok(separator > 0, `robots.txt line has no directive: ${rawLine}`);
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    directives.push(field);
    if (field === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if (field === "allow" || field === "disallow") {
      assert.ok(current, `robots.txt rule appears before any user-agent: ${rawLine}`);
      current.rules.push(`${field}: ${value}`);
    }
  }
  return { groups, directives };
}

test("robots.txt declines AI training but keeps search and citation crawlers welcome", async () => {
  const robots = await readProjectFile("public/robots.txt");
  const { groups, directives } = parseRobotsGroups(robots);

  // Lighthouse's robots-txt audit (SEO must stay at 1) fails on unknown directives.
  for (const field of directives) {
    assert.ok(
      ["user-agent", "allow", "disallow", "sitemap"].includes(field),
      `robots.txt uses a directive Lighthouse rejects: ${field}`,
    );
  }
  assert.match(robots, /^Sitemap: https:\/\/alexnava\.me\/sitemap\.xml$/m);

  const rulesFor = (token) =>
    groups.filter((group) => group.agents.includes(token.toLowerCase())).flatMap((g) => g.rules);
  assert.deepEqual(rulesFor("*"), ["allow: /"]);

  // Exactly the training crawlers blocked in AI Crawl Control, plus Apple's opt-out token.
  const trainingCrawlers = [
    "Amazonbot",
    "Applebot-Extended",
    "Bytespider",
    "CCBot",
    "ClaudeBot",
    "FacebookBot",
    "GPTBot",
    "meta-externalagent",
  ];
  const named = [...new Set(groups.flatMap((group) => group.agents))].filter((a) => a !== "*");
  assert.deepEqual(
    named.sort(),
    trainingCrawlers.map((token) => token.toLowerCase()).sort(),
    "robots.txt names exactly the training crawlers recorded in OPERATIONS item 6",
  );
  for (const token of trainingCrawlers) {
    assert.deepEqual(rulesFor(token), ["disallow: /"], `${token} must be fully disallowed`);
  }

  // Search engines, AI search, archives, link previews, and assistants fetching a page for a
  // person fall through to *, including the siblings of each blocked training crawler.
  for (const token of [
    "Googlebot",
    "Google-Extended", // also governs Gemini grounding and citations
    "Bingbot",
    "Applebot",
    "DuckDuckBot",
    "YandexBot",
    "Baiduspider",
    "PetalBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "Claude-SearchBot",
    "Claude-User",
    "PerplexityBot",
    "Perplexity-User",
    "DuckAssistBot",
    "MistralAI-User",
    "Amzn-SearchBot",
    "Amzn-User",
    "meta-webindexer",
    "meta-externalfetcher",
    "facebookexternalhit",
    "archive.org_bot",
    "Arquivo-web-crawler",
  ]) {
    assert.deepEqual(rulesFor(token), [], `${token} must not be named in robots.txt`);
  }

  // The decision is recorded next to the Cloudflare setting that enforces it.
});

test("the share card's backdrop stays in tools/, outside the published images", async () => {
  const card = await readProjectFile("tools/og-card.html");
  await access(path.join(projectRoot, "tools", "og-card-backdrop.webp"));
  assert.match(card, /url\("og-card-backdrop\.webp"\)/);
  assert.doesNotMatch(card, /\.\.\/images\//);
});

test("Cloudflare Pages headers preserve the static security contract", async () => {
  const headers = await readProjectFile("public/_headers");
  const indexHtml = await readProjectFile("index.html");

  assert.match(headers, /^\/\*\r?\n/m);
  assert.match(headers, /!\s*Access-Control-Allow-Origin/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /Cross-Origin-Opener-Policy:\s*same-origin/);
  assert.match(headers, /Cross-Origin-Resource-Policy:\s*same-origin/);
  assert.match(
    headers,
    /Permissions-Policy:\s*camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\), usb=\(\)/,
  );
  assert.match(
    headers,
    /Content-Security-Policy:\s*default-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; frame-src 'none'; object-src 'none'; worker-src 'self'; img-src 'self' data: blob:; font-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' blob:/,
  );

  const hsts = headers.match(/Strict-Transport-Security:\s*max-age=(\d+); includeSubDomains\r?$/m);
  assert.ok(hsts, "HSTS must include subdomains");
  assert.ok(Number(hsts[1]) >= 31_536_000, "HSTS max-age must be at least 12 months");
  // Sending preload counts as a request to join the browser preload list (declined in OPERATIONS).
  assert.doesNotMatch(headers, /Strict-Transport-Security:[^\r\n]*preload/i);
  assert.doesNotMatch(headers, /Access-Control-Allow-Origin:\s*\*/);
  assert.doesNotMatch(headers, /static\.cloudflareinsights\.com/);
  assert.doesNotMatch(indexHtml, /static\.cloudflareinsights\.com/);
});

test("redirect contract stays limited to known legacy paths", async () => {
  const redirects = await readProjectFile("public/_redirects");
  const redirectLines = redirects
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

  assert.deepEqual(redirectLines, [
    "/explore / 301",
    "/tower-world / 301",
    "/tower-world.html / 301",
    "/babel_explorable_world.html / 301",
    "/explore/* / 301",
    "/prototype/* / 301",
  ]);
});

test("static headers separate immutable fingerprints from revalidated stable assets", async () => {
  const headers = await readProjectFile("public/_headers");

  assert.match(headers, /Strict-Transport-Security:\s*max-age=31536000; includeSubDomains\r?$/m);
  // The cold WebGL probe is a dedicated hashed same-origin worker. Keep blob,
  // data and remote workers disallowed while permitting that internal entry.
  for (const directive of ["form-action 'none'", "frame-src 'none'", "worker-src 'self'"]) {
    assert.match(headers, new RegExp(directive.replace(" ", "\\s+")));
  }
  assert.doesNotMatch(
    headers,
    /X-Robots-Tag/i,
    "static Pages headers cannot safely scope X-Robots-Tag by hostname",
  );
  assert.doesNotMatch(
    headers,
    /^https?:\/\//m,
    "absolute URL patterns are not supported in the Pages _headers file",
  );
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const stablePath of [
    "/favicon.svg",
    "/favicon.ico",
    "/icon.svg",
    "/icon-maskable.svg",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
    "/manifest.webmanifest",
    "/og.png",
    "/robots.txt",
    "/sitemap.xml",
    "/.well-known/security.txt",
    "/fonts/*",
  ]) {
    assert.match(
      headers,
      new RegExp(
        `^${escape(stablePath)}\\r?\\n\\s+Cache-Control: public, max-age=604800, must-revalidate`,
        "m",
      ),
    );
  }
  assert.match(
    headers,
    /^\/\.well-known\/security\.txt\r?\n\s+Cache-Control[^\r\n]*\r?\n\s+Content-Type: text\/plain; charset=utf-8/m,
  );
  assert.doesNotMatch(headers, /^\/LICENSE/m, "the site publishes no LICENSE");
  for (const fingerprintedPath of [
    "/css/styles.*.css",
    "/scripts/app.*.js",
    "/scripts/webgl-probe.*.js",
    "/scripts/picture-worker.*.js",
    "/scripts/scene.*.js",
  ]) {
    assert.match(
      headers,
      new RegExp(
        `${escape(fingerprintedPath)}\\r?\\n\\s+Cache-Control: public, max-age=31536000, immutable`,
      ),
    );
  }
  // Fingerprinted fonts, models and maps also match /fonts/* or /images/*, so
  // these rules detach that rule's Cache-Control.
  for (const fingerprintedPath of [
    "/fonts/:name.:hash.woff2",
    "/images/architecture/:name.:hash.glb",
    "/images/materials/coast-detail-256.:hash.webp",
    "/images/materials/coast-albedo-512.:hash.webp",
    "/images/materials/coast-rock-:part.:hash.webp",
    "/images/materials/coast-rock-:tier.:hash.bin",
    "/images/materials/coast-water-:part.:hash.webp",
    "/images/materials/coast-water-:shape.:hash.bin",
    "/images/materials/cloud-:plate.:hash.webp",
    "/images/materials/moon.:hash.webp",
    "/images/film/:name.:hash.bin",
    "/images/film/:name.:hash.webp",
  ]) {
    assert.match(
      headers,
      new RegExp(
        `^${escape(fingerprintedPath)}\\r?\\n\\s+! Cache-Control\\r?\\n\\s+Cache-Control: public, max-age=31536000, immutable`,
        "m",
      ),
    );
  }
});

// Cloudflare Pages applies every matching _headers rule in file order: "! Name"
// deletes the value so far and a repeated header joins with ", ". A splat
// matches any characters; a :placeholder matches any except "/".
function parsePagesHeaders(text) {
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("/")) {
      const pattern = line
        .split("*")
        .map((part) => part.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"))
        .join(".*")
        .replace(/:[A-Za-z]\w*/g, "[^/]+");
      rules.push({ pattern: new RegExp(`^${pattern}$`), set: [], unset: [] });
    } else if (line.startsWith("! ")) {
      rules.at(-1).unset.push(line.slice(2).trim().toLowerCase());
    } else {
      const colon = line.indexOf(":");
      const name = line.slice(0, colon).trim().toLowerCase();
      rules.at(-1).set.push([name, line.slice(colon + 1).trim()]);
    }
  }
  return (pathname) => {
    const headers = new Map();
    const declared = new Set();
    for (const rule of rules.filter(({ pattern }) => pattern.test(pathname))) {
      for (const name of rule.unset) headers.delete(name);
      for (const [name, value] of rule.set) {
        const joined = declared.has(name) && headers.has(name);
        headers.set(name, joined ? `${headers.get(name)}, ${value}` : value);
        declared.add(name);
      }
    }
    return headers;
  };
}

test("Pages header rules resolve one cache policy for stable and fingerprinted paths", async () => {
  const headersFor = parsePagesHeaders(await readProjectFile("public/_headers"));
  const cacheControl = (pathname) => headersFor(pathname).get("cache-control");
  const immutable = "public, max-age=31536000, immutable";
  const revalidated = "public, max-age=604800, must-revalidate";
  const hash = "0123abcd";

  for (const pathname of ["/index.html", "/404.html"]) {
    assert.equal(cacheControl(pathname), "public, max-age=0, must-revalidate", pathname);
  }
  for (const pathname of [
    `/css/styles.${hash}.css`,
    `/scripts/app.${hash}.js`,
    `/scripts/webgl-probe.${hash}.js`,
    `/scripts/picture-worker.${hash}.js`,
    `/scripts/scene.${hash}.js`,
    `/scripts/scene.shared.${hash}.js`,
    `/scripts/scene.rock-build.${hash}.js`,
    `/scripts/doors.${hash}.js`,
  ]) {
    assert.equal(cacheControl(pathname), immutable, pathname);
  }
  for (const pathname of [
    "/favicon.ico",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
    "/.well-known/security.txt",
    "/fonts/OFL.txt",
  ]) {
    assert.equal(cacheControl(pathname), revalidated, pathname);
  }
  // The build publishes each font only as name.HASH.woff2.
  const fonts = (await readdir(path.join(projectRoot, "fonts"))).filter((name) =>
    name.endsWith(".woff2"),
  );
  assert.ok(fonts.length >= 2);
  for (const name of fonts) {
    const hashed = `/fonts/${name.replace(/\.woff2$/, `.${hash}.woff2`)}`;
    assert.equal(cacheControl(hashed), immutable, hashed);
  }
  for (const pathname of ["/.well-known/security.txt", "/llms.txt"]) {
    assert.equal(headersFor(pathname).get("content-type"), "text/plain; charset=utf-8", pathname);
  }

  // The build publishes the architecture models, the wet plain's and the coast's maps, the sky's
  // plates, the ranges' strips, the film's files and the opening's paper only as name.HASH.ext (isFingerprintedSource),
  // which are immutable; any other image would keep a revalidated plain URL. The old slate's maps it
  // publishes under no name at all, so no rule is kept for them.
  let fingerprintable = 0;
  const images = path.join(projectRoot, "images");
  for (const entry of await readdir(images, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const relative = path
      .relative(images, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join("/");
    const stable = `/images/${relative}`;
    const hashed = stable.replace(/\.(\w+)$/, `.${hash}.$1`);
    const hashedByBuild = isFingerprintedSource(`images/${relative}`);
    fingerprintable += hashedByBuild;
    assert.equal(cacheControl(stable), revalidated, stable);
    const published = hashedByBuild && !relative.startsWith("materials/slate-");
    assert.equal(cacheControl(hashed), published ? immutable : revalidated, hashed);
    assert.equal(headersFor(hashed).get("x-content-type-options"), "nosniff", hashed);
  }
  // The film's own files change with its parts (film-rock and film-tree tests).
  const film = (await readdir(path.join(images, "film"))).length;
  assert.equal(
    fingerprintable - film,
    73,
    "8 models, 7 slate maps, optional soil roughness, the plain's 12 pictures and 3 shape files, 2 optional coast maps, 10 files of the coast's stone, 15 of its water, 10 sky plates, the moon, 2 range strips and 2 paper maps beside the film's files",
  );
});

test("hosting files publish security.txt, raster icons and a stable manifest id", async () => {
  const indexHtml = await readProjectFile("index.html");
  const manifest = JSON.parse(await readProjectFile("public/manifest.webmanifest"));
  const securityTxt = await readProjectFile("public/.well-known/security.txt");

  // RFC 9116 requires Contact and Expires, recommended under a year out. The
  // check fails a month early so the renewal ships while the live file is valid.
  assert.match(securityTxt, /^Contact: mailto:alexonava@gmail\.com$/m);
  assert.match(securityTxt, /^Preferred-Languages: en$/m);
  assert.match(securityTxt, /^Canonical: https:\/\/alexnava\.me\/\.well-known\/security\.txt$/m);
  const expires = securityTxt.match(/^Expires: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)$/m);
  assert.ok(expires, "security.txt needs an RFC 3339 UTC Expires field");
  const day = 24 * 60 * 60 * 1000;
  const remaining = Date.parse(expires[1]) - Date.now();
  assert.ok(
    remaining > 30 * day,
    `security.txt expires ${expires[1]}: move Expires in public/.well-known/security.txt up to a year ahead`,
  );
  assert.ok(remaining <= 366 * day, "security.txt Expires should stay under a year ahead");

  for (const [file, size, opaque] of [
    ["apple-touch-icon.png", 180, true],
    ["icon-192.png", 192, false],
    ["icon-512.png", 512, false],
    ["icon-maskable-512.png", 512, true],
  ]) {
    const png = await readFile(path.join(projectRoot, "public", file));
    assert.equal(png.toString("latin1", 1, 4), "PNG", file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], file);
    // Full-bleed icons carry no alpha: iOS and maskable launchers crop them.
    if (opaque) {
      assert.ok([2, 3].includes(png[25]) && !png.includes("tRNS"), `${file} must be opaque`);
    }
  }
  const ico = await readFile(path.join(projectRoot, "public", "favicon.ico"));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], "favicon.ico is an icon");
  const icoEntries = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => 6 + i * 16);
  assert.deepEqual(
    icoEntries.map((at) => ico[at]).sort((a, b) => a - b),
    [16, 32],
  );
  for (const at of icoEntries) {
    assert.ok(
      ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8) <= ico.length,
      "favicon.ico images lie inside the file",
    );
    // PNG-compressed images, a fraction of the BMPs' size.
    assert.equal(
      ico.toString("latin1", ico.readUInt32LE(at + 12) + 1, ico.readUInt32LE(at + 12) + 4),
      "PNG",
    );
  }

  assert.equal(manifest.id, "/");
  assert.deepEqual(
    manifest.icons.map(({ src, type, sizes, purpose }) => [src, type, sizes, purpose]),
    [
      ["/icon.svg", "image/svg+xml", "any", "any"],
      ["/icon-maskable.svg", "image/svg+xml", "any", "maskable"],
      ["/icon-192.png", "image/png", "192x192", "any"],
      ["/icon-512.png", "image/png", "512x512", "any"],
      ["/icon-maskable-512.png", "image/png", "512x512", "maskable"],
    ],
  );
  // The ICO fallback precedes the SVG, which browsers then prefer.
  assert.match(
    indexHtml,
    /<link rel="icon" href="\/favicon\.ico" sizes="32x32" \/>\s*<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml" \/>/,
  );
  assert.match(indexHtml, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" \/>/);
});
