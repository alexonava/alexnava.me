// ?stats: what this phone draws and what held its frames, for a screenshot from a real device. Its own
// file, asked for only then (index.js); it writes to its panel and nowhere else, and sends nothing.
//
// A hold is a frame that came more than LATE ms after the one before. Each names its view, the seconds
// since the page began, and where the time went: `frame`, the scene's own script; `page`, other work on
// the page's thread (decoding, work staged between frames, garbage); `wait`, the rest, the card's or the
// browser's. Under it, what was asked of the card meanwhile. The first view after the opening keeps its
// own list, down to SLOW ms, and all that was done in it, so one picture taken any time later tells.
const LATE = 25,
  SLOW = 20,
  HOLDS = 4,
  BEAT = 4;

// Counts and times the calls that can hold a frame. A context's methods are its prototype's, so its own
// stand in for them until dispose().
export function watchCard(gl, now = () => performance.now()) {
  let did = {};
  const seen = new WeakSet(),
    own = [];
  let program = null;
  const add = (kind, ms = 0, pixels = 0) => {
    const entry = (did[kind] ??= { n: 0, ms: 0, pixels: 0 });
    entry.n += 1;
    entry.ms += ms;
    entry.pixels += pixels;
  };
  const wrap = (name, around) => {
    const plain = gl[name];
    if (typeof plain !== "function") return;
    own.push(name);
    gl[name] = (...args) => around((...now) => plain.apply(gl, now), args);
  };
  const timed = (kind, pixels) => (run, args) => {
    const began = now(),
      result = run(...args);
    add(typeof kind === "function" ? kind(args) : kind, now() - began, pixels?.(args) ?? 0);
    return result;
  };
  const area = (source) => (source?.width ?? 0) * (source?.height ?? 0);
  wrap(
    "texImage2D",
    timed(
      (a) => (a.length > 6 && !a[8] ? "alloc" : "upload"),
      (a) => (a.length > 6 ? a[3] * a[4] : area(a[5])),
    ),
  );
  wrap(
    "texSubImage2D",
    timed("upload", (a) => (a.length > 7 ? a[4] * a[5] : area(a[6]))),
  );
  wrap(
    "compressedTexImage2D",
    timed("upload", (a) => a[3] * a[4]),
  );
  wrap(
    "compressedTexSubImage2D",
    timed("upload", (a) => a[4] * a[5]),
  );
  for (const name of ["texImage3D", "texSubImage3D"]) wrap(name, timed("upload"));
  wrap("generateMipmap", timed("mipmap"));
  for (const name of ["texStorage2D", "renderbufferStorage", "renderbufferStorageMultisample"])
    wrap(name, timed("alloc"));
  for (const name of ["bufferData", "bufferSubData"]) wrap(name, timed("buffer"));
  wrap("linkProgram", timed("compile"));
  wrap("readPixels", timed("read back"));
  // Asked too early this waits for the compiler.
  for (const name of ["getProgramParameter", "getProgramInfoLog", "getUniformLocation"])
    wrap(name, (run, args) => {
      const began = now(),
        result = run(...args),
        ms = now() - began;
      if (ms >= 1) add("compile wait", ms);
      return result;
    });
  wrap("useProgram", (run, args) => {
    program = args[0];
    run(...args);
  });
  for (const name of [
    "drawElements",
    "drawArrays",
    "drawElementsInstanced",
    "drawArraysInstanced",
    "drawRangeElements",
  ])
    wrap(name, (run, args) => {
      if (!program || seen.has(program)) return run(...args);
      seen.add(program);
      const began = now();
      run(...args);
      add("first draw", now() - began);
    });
  return {
    // Something the card is not asked for: a cut, a new canvas size, a picture decoded.
    add,
    // What was done since the last call.
    take() {
      const was = did;
      did = {};
      return was;
    },
    dispose() {
      for (const name of own) delete gl[name];
    },
  };
}

const PLAIN = new Set(["cut", "resize"]);
export const describeWork = (did) =>
  Object.entries(did)
    .filter(([kind]) => kind !== "buffer" || did.buffer.ms >= 1)
    .sort(([, a], [, b]) => b.ms - a.ms)
    .map(([kind, { n, ms, pixels }]) =>
      PLAIN.has(kind)
        ? kind
        : [
            `${n} ${kind}`,
            pixels >= 5e4 && `${(pixels / 1e6).toFixed(1)}MP`,
            ms >= 1 && `${Math.round(ms)}ms`,
          ]
            .filter(Boolean)
            .join(" "),
    )
    .join(", ");

const EXTENSIONS = [
  ["parallel", "KHR_parallel_shader_compile"],
  ["aniso", "EXT_texture_filter_anisotropic"],
  ["half", "EXT_color_buffer_half_float"],
  ["float", "EXT_color_buffer_float"],
  ["linear", "OES_texture_float_linear"],
  ["astc", "WEBGL_compressed_texture_astc"],
  ["timer", "EXT_disjoint_timer_query_webgl2"],
];

export function createStatsReadout({
  renderer,
  // What the scene knows, asked once a second: { shot, ratio, page, short, tier, step, sharp, samples,
  // tree, pictures }.
  read,
  page = globalThis,
  now = () => performance.now(),
}) {
  const doc = page.document,
    gl = renderer.getContext(),
    canvas = renderer.domElement,
    card = watchCard(gl, now),
    panel = doc.createElement("div");
  panel.className = "scene-stats-readout";
  panel.setAttribute("aria-hidden", "true");
  const block = () => {
    const element = doc.createElement("div");
    Object.assign(element.style, {
      position: "fixed",
      right: "4px",
      zIndex: "50",
      padding: "3px 5px",
      borderRadius: "3px",
      background: "rgba(0, 0, 0, 0.62)",
      color: "#f7f1ea",
      font: "9.5px/1.3 ui-monospace, Menlo, Consolas, monospace",
      whiteSpace: "pre-wrap",
      maxWidth: "262px",
      pointerEvents: "none",
    });
    panel.appendChild(element);
    return element;
  };
  const state = block(),
    holds = block();
  doc.body.appendChild(panel);

  // The page's own decoding, where no worker does it (pictures.js).
  const decode = page.createImageBitmap,
    decoder =
      typeof decode === "function" &&
      (async (...args) => {
        const bitmap = await decode.apply(page, args);
        card.add("decoded here", 0, bitmap.width * bitmap.height);
        return bitmap;
      });
  if (decoder) page.createImageBitmap = decoder;

  const extensions = EXTENSIONS.map(([name, id]) => `${name}${gl.getExtension(id) ? "+" : "-"}`);
  let previous = null,
    script = 0,
    shot = null,
    size = "",
    second = null,
    longest = 0,
    drawn = 0,
    views = 0,
    list = [],
    tally = null,
    // The page's thread between frames: a timer that comes late says how long it was kept.
    beat = 0,
    due = 0,
    busy = 0;
  const pulse = () => {
    due = now() + BEAT;
    beat = page.setTimeout(() => {
      busy += Math.max(0, now() - due - 2);
      pulse();
    }, BEAT);
  };
  const still = () => {
    page.clearTimeout(beat);
    if (due) busy += Math.max(0, now() - due - 2);
    due = 0;
  };
  const longestFirst = (into, hold) => {
    into.push(hold);
    into.sort((a, b) => b.ms - a.ms);
    into.length = Math.min(into.length, HOLDS);
  };
  const lines = ({ ms, shot: view, at, script: own, busy: other, work }) =>
    `${Math.round(ms)} ms  ${view}  ${at.toFixed(1)} s\n` +
    ` frame ${Math.round(own)}, page ${Math.round(other)}, wait ${Math.round(Math.max(0, ms - own - other))}` +
    (work ? `\n ${work}` : "");
  function files() {
    const loaded =
      page.performance
        ?.getEntriesByType?.("resource")
        .filter(({ name }) => /\/film\//.test(name)) ?? [];
    const bytes = loaded.reduce((sum, { decodedBodySize }) => sum + (decodedBodySize || 0), 0);
    return `${loaded.length} files ${(bytes / 1e6).toFixed(1)} MB`;
  }
  function write(fps) {
    const at = read(),
      { innerWidth: width, innerHeight: height } = page,
      upright = width < 600 && 5 * at.page >= 7 * width,
      past = (at.short[0] - at.page / width) / (at.short[0] - at.short[1]);
    state.textContent = [
      `${fps} fps  longest ${Math.round(longest)} ms`,
      `${shot ?? "-"}  ${(now() / 1000).toFixed(0)} s`,
      `window ${width}x${height} @${page.devicePixelRatio}  page ${at.page}`,
      `canvas ${canvas.clientHeight}  drawn ${canvas.width}x${canvas.height} @${at.ratio.toFixed(2)}`,
      `sharper ${at.sharp}  MSAA ${at.samples}`,
      `${at.tier}, governor step ${at.step}`,
      `framing ${upright ? `phone, short ${Math.round(100 * Math.min(1, Math.max(0, past)))}%` : "wide"}`,
      `WebGL${gl.texStorage2D ? 2 : 1} ${extensions.slice(0, 4).join(" ")}`,
      extensions.slice(4).join(" "),
      `tree ${at.tree}, ${files()}`,
      `decoding ${at.pictures}`,
    ].join("\n");
    holds.textContent = [
      ...(tally
        ? [
            `First ${tally.shot}: ${tally.frames} frames, ${tally.late} late`,
            ` in all ${describeWork(tally.work) || "nothing new"}`,
            ...tally.list.map(lines),
          ]
        : []),
      "Longest at other times",
      ...(list.length ? list.map(lines) : [" none"]),
    ].join("\n");
    place(width);
  }
  // Beside the name and, under it, below the line that runs on past it.
  function place(width) {
    // (Their lines, not their boxes, which run on to the column's end.)
    const words = [...doc.querySelectorAll(".hero-word, .hero-intro")].flatMap((word) => {
      const line = doc.createRange();
      line.selectNodeContents(word);
      return [...line.getClientRects()];
    });
    let top = 4;
    for (const element of [state, holds]) {
      const { width: wide, height: tall } = element.getBoundingClientRect();
      for (const word of words)
        if (word.right > width - wide - 8 && word.top < top + tall + 4 && word.bottom + 4 > top)
          top = word.bottom + 6;
      element.style.top = `${Math.round(top)}px`;
      top += tall + 4;
    }
  }
  return {
    // As a frame begins, once the scene is shown: what the last one took, from its start to here.
    frame(visible) {
      still();
      const at = now(),
        work = card.take(),
        ms = previous === null ? 0 : at - previous;
      if (visible && ms > 0 && ms < 5000) {
        drawn += 1;
        longest = Math.max(longest, ms);
        const late = ms > LATE,
          first = tally && views === 2,
          hold = { ms, shot, at: previous / 1000, script, busy, work: describeWork(work) };
        if (first) {
          tally.frames += 1;
          if (late) tally.late += 1;
          for (const [kind, { n, ms: took, pixels }] of Object.entries(work)) {
            const sum = (tally.work[kind] ??= { n: 0, ms: 0, pixels: 0 });
            sum.n += n;
            sum.ms += took;
            sum.pixels += pixels;
          }
        }
        if (first ? ms > SLOW : late) longestFirst(first ? tally.list : list, hold);
        second ??= previous;
        if (at - second >= 1000) {
          write(Math.round((1000 * drawn) / (at - second)));
          second = at;
          drawn = longest = 0;
        }
      }
      busy = 0;
      previous = visible ? at : null;
    },
    // As its script ends: the view it drew.
    drawn(view) {
      if (previous === null) return;
      if (view !== shot) {
        if (shot !== null) card.add("cut");
        shot = view;
        views += 1;
        if (views === 2) tally = { shot, frames: 0, late: 0, list: [], work: {} };
      }
      const drew = `${canvas.width}x${canvas.height}`;
      if (size && drew !== size) card.add("resize");
      size = drew;
      script = now() - previous;
      pulse();
    },
    // Put away: the time until it is back is no hold.
    hold() {
      page.clearTimeout(beat);
      due = 0;
      previous = null;
    },
    dispose() {
      page.clearTimeout(beat);
      card.dispose();
      if (decoder && page.createImageBitmap === decoder) page.createImageBitmap = decode;
      panel.remove();
    },
  };
}
