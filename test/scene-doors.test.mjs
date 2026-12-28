import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { flat as flatCode } from "./support/code.mjs";
import { flat, mediaBlock, rule, rules } from "./support/css.mjs";
import { candle, EASE, OPENING, TEAR, layWander, wanderSize } from "../src/doors/paper-doors.js";

// The opening's doors (src/ui/scene-doors.js) run in a fake DOM with controllable time,
// timers, animation frames, visibility and the paper drawing's script.
const source = await readFile(new URL("../src/ui/scene-doors.js", import.meta.url), "utf8");
const styles = flat(await readFile(new URL("../styles.css", import.meta.url), "utf8"));
const DOORS_URL = "/scripts/doors.0123abcd.js";

class FakeClassList {
  #names = new Set();
  constructor(onChange) {
    this.onChange = onChange;
  }
  contains(name) {
    return this.#names.has(name);
  }
  add(...names) {
    names.forEach((name) => this.#names.add(name));
    this.onChange();
  }
  remove(...names) {
    names.forEach((name) => this.#names.delete(name));
    this.onChange();
  }
  toggle(name, force) {
    const on = force ?? !this.#names.has(name);
    if (on) this.#names.add(name);
    else this.#names.delete(name);
    this.onChange();
    return on;
  }
  get value() {
    return [...this.#names].sort().join(" ");
  }
}

function createHarness({
  startedAt = 120,
  display = "block",
  doorsUrl = DOORS_URL,
  withDoors = true,
  moreContrast = false,
  clock = null,
} = {}) {
  let now = startedAt;
  const timers = new Map();
  let nextTimer = 1;
  const frames = [];
  const listeners = new Map();
  const scripts = [];
  const log = [];

  const glow = () => ({ style: { transform: "", opacity: "" } });
  const glows = [glow(), glow()];
  const properties = new Map();
  // The stylesheet's own opening, as the Web Animations API shows it on a half: its
  // clock, or none where the browser cannot tell.
  let animationClock = clock;
  const leaf = {
    getAnimations: () => (animationClock === null ? [] : [{ currentTime: animationClock }]),
  };
  const doors = {
    hidden: false,
    clientWidth: 1440,
    clientHeight: 900,
    style: { setProperty: (name, value) => properties.set(name, value) },
    querySelector: (selector) => (selector === ".scene-doors__leaf" ? leaf : null),
    querySelectorAll: (selector) => (selector === ".scene-doors__glow" ? glows : []),
    addEventListener(type, handler) {
      listeners.set(`doors:${type}`, handler);
    },
    removeEventListener(type) {
      listeners.delete(`doors:${type}`);
    },
  };
  doors.classList = new FakeClassList(() => log.push(`class ${doors.classList.value}`));

  const content = [{ inert: false }, { inert: true }, { inert: false }];
  const document = {
    querySelectorAll: () => content,
    hidden: false,
    body: { tag: "body" },
    documentElement: { tag: "html" },
    getElementById: (id) => (id === "scene-doors" && withDoors ? doors : null),
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    createElement(tag) {
      const element = { tag, async: false };
      return element;
    },
    head: { appendChild: (script) => scripts.push(script) },
  };

  function schedule(callback, ms, every) {
    const id = nextTimer++;
    timers.set(id, { at: now + ms, callback, every });
    return id;
  }
  const window = {
    BabelSite: {},
    performance: { now: () => now },
    getComputedStyle: () => ({ display }),
    matchMedia: (query) => ({ matches: query === "(prefers-contrast: more)" && moreContrast }),
    location: { href: "https://alexnava.me/" },
    devicePixelRatio: 2,
    requestAnimationFrame(callback) {
      frames.push(callback);
      return frames.length;
    },
    setTimeout: (callback, ms) => schedule(callback, ms, 0),
    setInterval: (callback, ms) => schedule(callback, ms, ms),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
  };
  const context = { window, document, URL };
  if (doorsUrl !== null) context.__BABEL_DOORS_URL__ = doorsUrl;
  vm.runInNewContext(source, context, { filename: "src/ui/scene-doors.js" });

  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
      timer.callback();
    }
    now = end;
  }

  return {
    doors,
    content,
    glows,
    properties,
    scripts,
    log,
    site: window.BabelSite,
    sceneDoors: window.BabelSite.sceneDoors,
    get classes() {
      return doors.classList.value;
    },
    get timerCount() {
      return timers.size;
    },
    advance,
    // Runs the pending animation frames `count` times, `step` ms apart.
    frames(count, step = 16) {
      for (let i = 0; i < count; i++) {
        now += step;
        frames.splice(0).forEach((callback) => callback(now));
        advance(0);
      }
    },
    setHidden(hidden) {
      document.hidden = hidden;
      listeners.get("visibilitychange")?.();
    },
    setClock(ms) {
      animationClock = ms;
    },
    fire(type, event) {
      listeners.get(type)?.(event);
    },
    // A tap on the paper.
    touch() {
      listeners.get("click")?.({ type: "click", target: doors });
    },
    listening: (type) => listeners.has(type),
    body: document.body,
  };
}

// A drawing like src/doors-entry.js hands the doors: it records what it was asked.
function fakeDrawing() {
  const calls = [];
  let parted;
  return {
    calls,
    drawing: {
      light: (lit) => calls.push(["light", lit.warm]),
      open: () => {
        calls.push(["open"]);
        return new Promise((resolve) => (parted = resolve));
      },
      dispose: () => calls.push(["dispose"]),
    },
    part: () => parted?.(),
  };
}

test("the doors hold as soon as the script runs, before the stylesheet's own opening", () => {
  const h = createHarness();
  assert.equal(h.sceneDoors.state, "held");
  assert.match(h.classes, /\bis-held\b/);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
});

test("a script that runs after the stylesheet began opening leaves it to finish", () => {
  const h = createHarness({ startedAt: 3900 });
  assert.equal(h.sceneDoors.state, "failsafe");
  assert.doesNotMatch(h.classes, /\bis-held\b/);
  h.sceneDoors.open("revealed");
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.advance(2300);
  assert.equal(h.doors.hidden, true);
});

test("the script's arrival is measured on the stylesheet's clock, which starts with its styles", () => {
  // Styles applied 2 s in and the script 4 s in: the stylesheet opens them at 6 s, so they hold.
  const late = createHarness({ startedAt: 4000, clock: 2000 });
  assert.equal(late.sceneDoors.state, "held");
  assert.match(late.classes, /\bis-held\b/);
  const opening = createHarness({ startedAt: 4200, clock: 3900 });
  assert.equal(opening.sceneDoors.state, "failsafe");
  assert.doesNotMatch(opening.classes, /\bis-held\b/);
});

test("without doors (reduced motion, forced colours) nothing is held or opened", () => {
  const h = createHarness({ display: "none" });
  assert.equal(h.sceneDoors.state, "absent");
  h.sceneDoors.open("static");
  h.sceneDoors.light({ progress: 0.5 });
  assert.equal(h.classes, "");
  assert.equal(h.timerCount, 0);
});

test("a static path opens the doors at once and they leave the page", () => {
  const h = createHarness();
  h.sceneDoors.open("static");
  assert.match(h.classes, /\bis-open\b/);
  assert.equal(h.sceneDoors.state, "open");
  h.advance(2299);
  assert.equal(h.doors.hidden, false);
  h.advance(1);
  assert.equal(h.doors.hidden, true);
  assert.equal(h.sceneDoors.state, "gone");
  assert.equal(h.timerCount, 0, "the cap's interval is released");
});

test("a prepared reveal waits only for the canvas fade, and never opens while hidden", () => {
  const h = createHarness();
  h.sceneDoors.open("revealed");
  assert.equal(h.sceneDoors.closed, true);
  h.advance(479);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.setHidden(true);
  h.advance(10000);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.setHidden(false);
  assert.match(h.classes, /\bis-open\b/);
  assert.equal(h.sceneDoors.closed, false);
});

test("held doors leave the page under them to assistive tech", () => {
  const h = createHarness();
  assert.equal(h.sceneDoors.state, "held");
  assert.deepEqual(
    h.content.map((node) => node.inert),
    [false, true, false],
  );
});

test("a tap on the paper, a key or keyboard focus parts held doors at once", () => {
  for (const [what, act] of [
    ["tap", (h) => h.touch()],
    // A screen reader's activation of Contact under the paper: a click, no key or pointer.
    ["activation", (h) => h.fire("click", { type: "click", target: { tag: "button" } })],
    ["key", (h) => h.fire("keydown", { type: "keydown", key: "Tab" })],
    ["focus", (h) => h.fire("focusin", { type: "focusin", target: { tag: "a" } })],
  ]) {
    const h = createHarness();
    act(h);
    assert.match(h.classes, /\bis-open\b/, what);
    assert.equal(h.sceneDoors.state, "open", what);
    for (const type of ["click", "keydown", "focusin"]) {
      assert.equal(h.listening(type), false, `${what}: the ${type} listener is released`);
    }
    h.advance(2300);
    assert.equal(h.doors.hidden, true, what);
  }
});

test("a modifier alone, a browser shortcut or focus coming back to the page keeps them shut", () => {
  const h = createHarness();
  h.fire("keydown", { type: "keydown", key: "Shift" });
  h.fire("keydown", { type: "keydown", key: "Meta" });
  h.fire("keydown", { type: "keydown", key: "r", ctrlKey: true });
  h.fire("keydown", { type: "keydown", key: "Tab", altKey: true });
  h.fire("focusin", { type: "focusin", target: h.body });
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  assert.equal(h.sceneDoors.state, "held");
});

test("the cap opens held doors after 4s of visible time; hidden time pauses it", () => {
  const h = createHarness();
  h.advance(1500);
  h.setHidden(true);
  assert.match(h.classes, /\bis-paused\b/);
  h.advance(30000);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.setHidden(false);
  assert.doesNotMatch(h.classes, /\bis-paused\b/);
  h.advance(2250);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.advance(500);
  assert.match(h.classes, /\bis-open\b/);
});

test("the cap reads the stylesheet's own clock, so it always comes before the backstop", () => {
  const h = createHarness();
  // The page was hidden for most of the load: the script's own count would be far
  // behind, but the stylesheet's clock (paused while hidden) says 3.8s of visible time.
  h.setClock(3800);
  h.advance(250);
  assert.doesNotMatch(h.classes, /\bis-open\b/);
  h.setClock(4050);
  h.advance(250);
  assert.match(h.classes, /\bis-open\b/);
});

test("a reveal after the cap finds the doors open and starts no second opening", () => {
  const h = createHarness();
  h.sceneDoors.light({ star: { x: 1188, y: 498, radius: 26.5 }, warm: 0.4, progress: 0.6 });
  h.advance(4000);
  assert.equal(h.sceneDoors.state, "open");
  assert.equal(h.sceneDoors.closed, false, "the scene may start its tour as it fades in");
  h.advance(300);
  h.sceneDoors.open("revealed");
  h.advance(1999);
  assert.equal(h.doors.hidden, false);
  h.advance(1);
  assert.equal(h.doors.hidden, true, "they leave 2.3s after the cap, not after the reveal");
});

test("a backstop already under way finishes as it is, and the drawing gives way to it", () => {
  const h = createHarness();
  h.sceneDoors.upgrade({ tier: "high" });
  let options;
  h.site.paperDoors = { start: (doors, given) => (options = given) };
  h.scripts[0].onload();
  const fake = fakeDrawing();
  options.drawn(fake.drawing);
  h.advance(600);
  assert.match(h.classes, /\bis-drawn-only\b/);
  // The script was held up past the stylesheet's backstop (5s on its clock).
  h.setClock(35400);
  h.sceneDoors.open("static");
  assert.doesNotMatch(h.classes, /\bis-open\b/, "no second opening over the first");
  assert.doesNotMatch(h.classes, /\bis-drawn\b/, "the stylesheet's halves show");
  assert.deepEqual(fake.calls.at(-1), ["dispose"]);
  h.advance(2300);
  assert.equal(h.doors.hidden, true);
});

test("light() places the stylesheet's glow and lights the seam while the doors are held", () => {
  const h = createHarness();
  h.sceneDoors.light({ star: { x: 1188, y: 498, radius: 26.5 }, warm: 0.25, progress: 0.62 });
  assert.equal(h.properties.get("--doors-light"), "0.62");
  assert.equal(h.glows[0].style.opacity, "0.25");
  assert.match(h.glows[0].style.transform, /^translate\(1188px, 498px\) scale\([\d.]+\)$/);
  h.sceneDoors.light({ star: null, warm: 0.9, progress: 0.7 });
  assert.equal(h.glows[1].style.opacity, "0", "no star, no glow");
  h.sceneDoors.open("static");
  h.sceneDoors.light({ star: null, warm: 0, progress: 0.99 });
  assert.equal(h.properties.get("--doors-light"), "0.7", "open doors take no light");
});

test("a lantern opening's light shows through the paper as the lantern glass's amber", async () => {
  const h = createHarness();
  const flame = { x: 700, y: 520, radius: 24, kind: "lantern" };
  h.sceneDoors.light({ star: flame, warm: 0.4, progress: 0.5 });
  assert.match(h.classes, /\bis-lantern\b/);
  assert.equal(h.glows[0].style.opacity, "0.4");
  assert.match(h.glows[0].style.transform, /^translate\(700px, 520px\) scale\([\d.]+\)$/);
  // A light without a place changes nothing; the star's is the star's again.
  h.sceneDoors.light({ star: null, warm: 0, progress: 0.55 });
  assert.match(h.classes, /\bis-lantern\b/);
  h.sceneDoors.light({ star: { x: 1188, y: 498, radius: 26.5 }, warm: 0.5, progress: 0.6 });
  assert.doesNotMatch(h.classes, /\bis-lantern\b/);
  // The stylesheet's glow and the drawing's light: the lantern glass's deeper amber, with its
  // own strength (the owner's pick of 2026-10-26, "Lantern glass").
  const amber = rule(styles, ".scene-doors.is-lantern .scene-doors__glow");
  assert.match(amber, /rgba\(255, 178, 117, 0\.81\) 0%/);
  assert.match(amber, /rgba\(150, 64, 32, 0\) 100%/);
  assert.match(amber, /animation: scene-star-flicker 2\.3s linear infinite;/);
  assert.match(
    rule(styles, ".scene-doors__leaf--left .scene-doors__rim::after"),
    /rgba\(255, 211, 165, 0\.42\)/,
    "the sun keeps its warm-white seam",
  );
  assert.match(
    rule(styles, ".scene-doors.is-lantern .scene-doors__leaf--left .scene-doors__rim::after"),
    /rgba\(255, 190, 116, 0\.42\)/,
    "the lantern keeps its amber seam",
  );
  const paper = flatCode(
    await readFile(new URL("../src/doors/paper-doors.js", import.meta.url), "utf8"),
  );
  assert.match(paper, /lantern: \[1, 0\.5, 0\.2\], lanternGain: 4\.5,/);
  assert.match(paper, /star: \[1, 0\.88, 0\.66\], starGain: 7,/);
  assert.match(
    paper,
    /const lantern = star\.kind === "lantern", tint = lantern \? PAPER\.lantern : moon \? PAPER\.moonLight : PAPER\.star, heat = warm \* warm \* \(lantern \? PAPER\.lanternGain \* flame : moon \? PAPER\.moonGain : PAPER\.starGain\);/,
  );
});

test("a lantern's light flickers through the paper as a candle does, gently and smoothly", async () => {
  // About 1, within 1 ± 0.22, averaging 1 over a long while; smooth at the drawing's 15
  // redraws a second, so it breathes rather than strobes.
  let low = Infinity,
    high = -Infinity,
    sum = 0,
    count = 0,
    step = 0;
  for (let t = 0, last = candle(0); t < 600; t += 1 / 15) {
    const value = candle(t);
    low = Math.min(low, value);
    high = Math.max(high, value);
    sum += value;
    count += 1;
    step = Math.max(step, Math.abs(value - last));
    last = value;
  }
  assert.ok(low >= 0.78 && high <= 1.22, `${low} to ${high}`);
  assert.ok(high - low > 0.25, "it does flicker");
  assert.ok(Math.abs(sum / count - 1) < 0.01, `mean ${sum / count}`);
  assert.ok(step < 0.09, `largest step between redraws ${step}`);
  // The drawing redraws for it only while a lantern's light is lit behind the closed doors,
  // and the opening and disposal stop it.
  const paper = flatCode(
    await readFile(new URL("../src/doors/paper-doors.js", import.meta.url), "utf8"),
  );
  assert.match(paper, /const FLICKER_FPS = 15;/);
  assert.match(
    paper,
    /const flickers = \(\) => !opening && !lost && !disposed && star\?\.kind === "lantern" && warm > 0;/,
  );
  assert.match(
    paper,
    /if \(now - flickered >= 1000 \/ FLICKER_FPS - 1\) \{ flickered = now; draw\(\); \}/,
  );
  assert.match(paper, /if \(flickering\) cancel\(flickering\); pending = flickering = 0;/);
  assert.match(paper, /if \(flickering\) cancel\(flickering\); canvas\.removeEventListener/);
});

test("the fibres' wander is laid once a size, in maps of at most 4.5 MB that cover the sheet", async () => {
  for (const size of [
    [320, 480],
    [390, 844],
    [1440, 900],
    [2560, 1440],
    [3840, 2160],
  ]) {
    const [cols, rows, step] = wanderSize(size);
    assert.ok(cols * rows * 16 <= 4.5 * 1024 * 1024, `${size}`);
    assert.ok(step >= 4 && step < 7, `${size}: ${step} px a texel`);
    // From 80px before the window to past the sheet's 72px margin.
    assert.ok(cols * step - 80 >= size[0] + 72 && rows * step - 80 >= size[1] + 72, `${size}`);
  }
  const paper = flatCode(
    await readFile(new URL("../src/doors/paper-doors.js", import.meta.url), "utf8"),
  );
  // The page's own noise is the shader's fbm() to the letter: the same hash, lattice, turn
  // and weights, about a half and within it.
  // (Its last fract() takes a product near 20,000, so single precision shows in it.)
  const f = Math.fround,
    fract = (v) => f(v - Math.floor(v)),
    hash = (x, y) => {
      const q = [x, y, x].map((v) => fract(f(v * f(0.1031)))),
        turned = [q[1], q[2], q[0]],
        d = q.reduce((sum, v, i) => f(sum + f(v * f(turned[i] + f(33.33)))), 0);
      return fract(f(f(f(q[0] + d) + f(q[1] + d)) * f(q[2] + d)));
    },
    noise = (x, y) => {
      const [i, j] = [Math.floor(x), Math.floor(y)],
        [s, t] = [x - i, y - j].map((k) => k * k * (3 - 2 * k)),
        mix = (a, b, k) => a + (b - a) * k;
      return mix(mix(hash(i, j), hash(i + 1, j), s), mix(hash(i, j + 1), hash(i + 1, j + 1), s), t);
    },
    fbm = (x, y) => {
      let v = 0;
      for (let i = 0, a = 0.5; i < 4; i++, a /= 2) {
        v += a * noise(x, y);
        [x, y] = [1.6 * x - 1.2 * y + 17, 1.2 * x + 1.6 * y + 17];
      }
      return v / 0.9375;
    };
  const size = wanderSize([390, 844]),
    [cols, rows, step] = size,
    maps = layWander(size);
  let worst = 0;
  for (let i = 0; i < cols * rows; i += 97) {
    const p = [i % cols, Math.floor(i / cols)].map((n) => (n + 0.5) * step - 80);
    for (let part = 0; part < 8; part++) {
      const offset = (part >> 1) * (part % 2 ? 5.7 : 3.1),
        want = fbm(p[0] / 340 + offset, p[1] / 340 + offset) - 0.5;
      worst = Math.max(worst, Math.abs(maps[part >> 2][i * 4 + (part % 4)] - want));
    }
  }
  assert.ok(worst < 2e-3, `off by ${worst}`);
  assert.match(
    paper,
    /p = mat2\(1\.6, 1\.2, -1\.2, 1\.6\) \* p \+ 17\.0; a \*= 0\.5; \} return v \/ 0\.9375;/,
  );
  assert.match(paper, /vec2 pw = p \+ 70\.0 \* bent\[k\];/);
  // It is worked out beside the program's link, and again only for a new size.
  assert.match(
    paper,
    /const prog = program\(gl\), wander = wanderMaps\(gl\); (?:[^;]* )?wander\(size\); linked\(gl, prog\);/,
  );
  assert.match(paper, /if \(laid !== String\(size\)\) \{/);
  // The first map holds the first two layers, on unit 2, the second the last two, on unit 3; and
  // the shader reads them over the px they span, not over the window.
  assert.match(paper, /gl\.activeTexture\(gl\.TEXTURE2 \+ i\);/);
  assert.match(
    paper,
    /gl\.uniform1i\(uniforms\.uWanderA, 2\); gl\.uniform1i\(uniforms\.uWanderB, 3\);/,
  );
  assert.match(paper, /return \[cols \* step, rows \* step\]; \}; \}/);
  assert.match(paper, /gl\.uniform2f\(uniforms\.uWanderSpan, \.\.\.wander\(view\)\);/);
});

test("the doors are washi: no parchment's ageing, and the stylesheet's paper matched to it", async () => {
  const paper = flatCode(
    await readFile(new URL("../src/doors/paper-doors.js", import.meta.url), "utf8"),
  );
  // The owner's pick of 2026-10-26: no stains, tide lines, foxing, scorch or folds left.
  assert.match(paper, /albedo: \[0\.6, 0\.56, 0\.47\]/);
  assert.match(paper, /thin: 0\.5,/);
  assert.doesNotMatch(paper, /\b(age|wear): \[/);
  assert.doesNotMatch(paper, /tide|fox|scorch|charred|fd \*/);
  assert.match(paper, /float fibre = 0\.0;/);
  // The stylesheet's washi: pale under the lamp, no folds or stains.
  const sheet = rule(styles, ".scene-doors__paper");
  assert.match(sheet, /background-color: #b9ac96;/);
  assert.doesNotMatch(sheet, /calc\(25% - 2px\)|feTurbulence/);
});

test("the loading line's bar shows on the paper from its first word and goes as they part", () => {
  const h = createHarness();
  assert.doesNotMatch(h.classes, /\bis-loading\b/);
  h.sceneDoors.light({ star: null, warm: 0, progress: 0.3 });
  assert.match(h.classes, /\bis-loading\b/);
  assert.equal(h.properties.get("--doors-light"), "0.3");
  // The paper's bar fills to the progress, where the line's own bar is.
  assert.match(rule(styles, ".scene-doors::after"), /transform: scaleX\(var\(--doors-light\)\);/);
  const paperBar =
    rules(styles, (selector) => selector === ".scene-doors::before, .scene-doors::after")[0]
      ?.body ?? "";
  const lineBar = rule(styles, ".scene-loader__track");
  for (const property of [/top: env\(safe-area-inset-top, 0px\);/, /height: 2px;/]) {
    assert.match(paperBar, property);
    assert.match(lineBar, property);
  }
  assert.match(paperBar, /opacity: 0;/, "hidden until the line loads");
  const shown = (name) =>
    rules(styles, (selector) =>
      selector
        .split(",")
        .map((part) => part.trim())
        .includes(`.scene-doors.${name}::after`),
    )[0]?.body ?? "";
  assert.match(shown("is-loading"), /opacity: 1;/);
  assert.match(shown("is-open"), /opacity: 0;/);
});

test("the doors cover the page under the skip link, and take the pointer only while held", () => {
  const z = (selector) => Number(rule(styles, selector).match(/z-index: (-?\d+);/)?.[1]);
  const doors = z(".scene-doors");
  for (const selector of ["main", ".site-footer", ".scene-loader", ".bottom-bar"]) {
    assert.ok(doors > z(selector), `${selector} (${z(selector)}) under the doors (${doors})`);
  }
  assert.ok(doors < z(".skip-link"), "the skip link above them");
  assert.match(rule(styles, ".scene-doors"), /pointer-events: none;/);
  assert.match(rule(styles, ".scene-doors.is-held:not(.is-open)"), /pointer-events: auto;/);
});

test("the live path loads the paper doors' script and hands the doors to the drawing", async () => {
  const h = createHarness();
  h.sceneDoors.upgrade({ tier: "high" });
  assert.equal(h.scripts.length, 1);
  assert.equal(h.scripts[0].src, DOORS_URL);
  assert.equal(h.sceneDoors.drawing, "loading");
  h.sceneDoors.upgrade({ tier: "high" });
  assert.equal(h.scripts.length, 1, "one drawing per page");
  let started;
  h.site.paperDoors = { start: (doors, options) => (started = { doors, options }) };
  h.scripts[0].onload();
  assert.equal(started.doors, h.doors);
  assert.equal(started.options.tier, "high");
  const fake = fakeDrawing();
  h.sceneDoors.light({ star: { x: 10, y: 10, radius: 4 }, warm: 0.5, progress: 0.5 });
  started.options.drawn(fake.drawing);
  assert.equal(h.sceneDoors.drawing, "drawn");
  assert.match(h.classes, /\bis-drawn\b/);
  assert.deepEqual(fake.calls.at(-1), ["light", 0.5], "the drawing starts from the latest light");
  h.advance(600);
  assert.match(h.classes, /\bis-drawn-only\b/);
  h.sceneDoors.light({ star: { x: 10, y: 10, radius: 4 }, warm: 0.8, progress: 0.9 });
  assert.deepEqual(fake.calls.at(-1), ["light", 0.8]);
  h.sceneDoors.open("static");
  assert.deepEqual(fake.calls.at(-1), ["open"]);
  h.advance(2300);
  assert.equal(h.doors.hidden, true);
  assert.deepEqual(fake.calls.at(-1), ["dispose"], "the drawing goes with the doors");
});

test("a failed drawing gives the doors back to the stylesheet", () => {
  const h = createHarness();
  h.sceneDoors.upgrade({ tier: "balanced" });
  let options;
  h.site.paperDoors = { start: (doors, given) => (options = given) };
  h.scripts[0].onload();
  const fake = fakeDrawing();
  options.drawn(fake.drawing);
  h.advance(600);
  options.failed(fake.drawing, "context lost");
  assert.doesNotMatch(h.classes, /\bis-drawn\b/);
  assert.doesNotMatch(h.classes, /\bis-drawn-only\b/);
  assert.equal(h.sceneDoors.drawing, "context lost");
  assert.deepEqual(fake.calls.at(-1), ["dispose"]);
  assert.equal(h.sceneDoors.state, "held", "the stylesheet's doors stay closed until the reveal");
});

test("a drawing that arrives after the doors opened is let go at once", () => {
  const h = createHarness();
  h.sceneDoors.upgrade({ tier: "balanced" });
  let options;
  h.site.paperDoors = { start: (doors, given) => (options = given) };
  h.scripts[0].onload();
  h.sceneDoors.open("static");
  const fake = fakeDrawing();
  options.drawn(fake.drawing);
  assert.deepEqual(fake.calls, [["dispose"]]);
  assert.doesNotMatch(h.classes, /\bis-drawn\b/);
});

test("a script that fails to load or start leaves the stylesheet's doors", () => {
  const failing = createHarness();
  failing.sceneDoors.upgrade({ tier: "high" });
  failing.scripts[0].onerror();
  assert.equal(failing.sceneDoors.drawing, "the drawing's script failed");
  const broken = createHarness();
  broken.sceneDoors.upgrade({ tier: "high" });
  broken.scripts[0].onload();
  assert.equal(broken.sceneDoors.drawing, "the drawing did not start");
  assert.doesNotMatch(broken.classes, /\bis-drawn\b/);
});

test("a drawing that throws is dropped without reaching the loading line", () => {
  const h = createHarness();
  h.sceneDoors.upgrade({ tier: "high" });
  let options;
  h.site.paperDoors = { start: (doors, given) => (options = given) };
  h.scripts[0].onload();
  const calls = [];
  options.drawn({
    light: () => {
      throw new Error("lost");
    },
    open: () => Promise.resolve(),
    dispose: () => calls.push("dispose"),
  });
  assert.doesNotThrow(() => h.sceneDoors.light({ progress: 0.4 }));
  assert.deepEqual(calls, ["dispose"]);
  assert.doesNotMatch(h.classes, /\bis-drawn\b/);
});

test("increased contrast keeps the stylesheet's plain paper and loads no drawing", () => {
  const h = createHarness({ moreContrast: true });
  h.sceneDoors.upgrade({ tier: "high" });
  assert.equal(h.scripts.length, 0);
  assert.equal(h.sceneDoors.drawing, "none");
  assert.equal(h.sceneDoors.state, "held", "the doors themselves still stand and part");
});

test("without a built doors script the stylesheet's doors stand alone", () => {
  const h = createHarness({ doorsUrl: "" });
  h.sceneDoors.upgrade({ tier: "high" });
  assert.equal(h.scripts.length, 0);
  assert.equal(h.sceneDoors.drawing, "none");
});

// The tear's points in a half's clip-path: px from the window's centre and % down it.
function tearPoints(body) {
  const clip = body.match(/clip-path: polygon\((.*)\)/)?.[1] ?? "";
  return [...clip.matchAll(/(?:calc\(50% ([+-]) ([\d.]+)px\)|50%) ([\d.]+)%/g)].map(
    ([, sign, px, y]) => ({ x: sign ? (sign === "-" ? -1 : 1) * Number(px) : 0, y: Number(y) }),
  );
}

test("the stylesheet's tear is cut from the drawing's 81 points, the halves overlapping", () => {
  const left = tearPoints(rule(styles, ".scene-doors__leaf--left .scene-doors__paper"));
  const right = tearPoints(rule(styles, ".scene-doors__leaf--right .scene-doors__paper"));
  assert.equal(TEAR.length, 81);
  assert.equal(left.length, 81);
  assert.equal(right.length, 81);
  TEAR.forEach((offset, i) => {
    assert.ok(Math.abs(left[i].x - (offset + 0.3)) < 0.06, `left point ${i}: ${left[i].x}`);
    assert.ok(Math.abs(right[i].x - (offset - 0.3)) < 0.06, `right point ${i}: ${right[i].x}`);
    assert.ok(Math.abs(left[i].y - (i / 80) * 100) < 0.006, `point ${i} height`);
    assert.equal(right[i].y, left[i].y);
  });
});

test("the stylesheet's failsafe, backstop and opening agree with the script and the drawing", () => {
  const constant = (name) => Number(source.match(new RegExp(`const ${name} = (\\d+)`))?.[1]);
  // Unheld, the stylesheet opens the doors 4s in; the script holds them only before that.
  assert.match(
    rule(styles, ".scene-doors__leaf--left"),
    /animation: scene-doors-left var\(--doors-duration\) var\(--doors-ease\) 4000ms both/,
  );
  assert.match(
    rule(styles, ".scene-doors__leaf--right"),
    /animation: scene-doors-right var\(--doors-duration\) var\(--doors-ease\) 4000ms both/,
  );
  assert.match(source, /const FAILSAFE_MS = 4000 - 150;/);
  // Held, the stylesheet's backstop comes after the script's own cap, as the script knows.
  const backstop = Number(
    rule(styles, ".scene-doors.is-held .scene-doors__leaf").match(/animation-delay: (\d+)ms/)?.[1],
  );
  assert.equal(backstop, constant("BACKSTOP_MS"));
  assert.equal(constant("CAP_MS"), 4000, "a slow load shows the title card by 4s");
  assert.equal(backstop - constant("CAP_MS"), 1000, `${backstop}ms backstop`);
  // The stylesheet and the drawing open on one timing, travel and turn, and the doors
  // leave the page only after it.
  const doors = rule(styles, ".scene-doors");
  assert.match(doors, new RegExp(`--doors-duration: ${OPENING.duration}ms;`));
  assert.match(doors, new RegExp(`--doors-ease: cubic-bezier\\(${EASE.join(", ")}\\);`));
  const travel = Math.round(OPENING.travel * 100);
  for (const name of ["scene-doors-left", "scene-doors-part-left"]) {
    assert.ok(
      styles.includes(
        `@keyframes ${name} { to { transform: translateX(-${travel}%) rotate(-${OPENING.turn}deg); } }`,
      ),
      name,
    );
  }
  assert.ok(
    styles.includes(
      `@keyframes scene-doors-stay-left { to { transform: rotate(${OPENING.turn}deg) translateX(${travel}%); } }`,
    ),
  );
  assert.ok(constant("LEAVE_MS") > OPENING.duration);
  // No doors without motion or in system colours.
  assert.match(
    mediaBlock(styles, "(prefers-reduced-motion: reduce), (forced-colors: active)"),
    /\.scene-doors \{ display: none; \}/,
  );
});
