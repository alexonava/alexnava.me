// ?stats: what this phone draws and what held its frames, for a screenshot from a real device. Its own
// file, asked for only then (index.js); it writes to its panel and nowhere else, and sends nothing.
//
// A visit to a view is a line: the ratio it was drawn at, its frames and how many of them came late, over
// LATE ms after the one before (the governor's slow line), the typical time between two and the time all but
// a twentieth stayed under, and when the card was done with a frame, in ms from its start (`-` where it was
// not asked: phone-sharpness.js). Under them every change of the ratio, with what asked for it, and the
// longest holds: each with its view, the seconds since the page began, and where the time went: `frame`, the
// scene's own script; `page`, other work on the page's thread (decoding, work staged between frames,
// garbage); `wait`, the rest, the card's or the browser's; then what was asked of the card meanwhile
// (`first draw`: of a program, `new target`: its first into a target with another depth, which a phone's
// driver finishes it for anew). A visit with MANY late frames has a line of its own before them, the same
// for all of those together.
const LATE = 20,
  HOLD = 25,
  HOLDS = 4,
  VISITS = 11,
  CHANGES = 6,
  MANY = 12,
  BEAT = 4;

// Counts and times the calls that can hold a frame. A context's methods are its prototype's, so its own
// stand in for them until dispose().
export function watchCard(gl, now = () => performance.now()) {
  let did = {};
  const seen = new WeakMap(),
    depths = new WeakMap(),
    own = [];
  let program = null,
    target = null;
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
  // The page stands still until the card's side has come this far.
  for (const name of [
    "fenceSync",
    "getSyncParameter",
    "clientWaitSync",
    "checkFramebufferStatus",
    "getError",
    "getParameter",
    "flush",
  ])
    wrap(name, (run, args) => {
      const began = now(),
        result = run(...args),
        ms = now() - began;
      if (ms >= 1) add("card wait", ms);
      return result;
    });
  wrap("useProgram", (run, args) => {
    program = args[0];
    run(...args);
  });
  wrap("bindFramebuffer", (run, args) => {
    // (Not the side a copy reads.)
    if (args[0] !== 0x8ca8) target = args[1];
    run(...args);
  });
  wrap("framebufferRenderbuffer", (run, args) => {
    if (target) depths.set(target, args[1]);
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
      const depth = (target && depths.get(target)) ?? null,
        drawn = program && seen.get(program);
      if (!program || drawn?.has(depth)) return run(...args);
      if (drawn) drawn.add(depth);
      else seen.set(program, new Set([depth]));
      const began = now();
      run(...args);
      add(drawn ? "new target" : "first draw", now() - began);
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

export function createStatsReadout({
  renderer,
  // What the scene knows, asked once a second: { ratio, page, tier, step, sharp, pictures }.
  read,
  // When the card is done with this visit's frames, in ms from their start, or null.
  done = () => null,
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

  const parallel = gl.getExtension("KHR_parallel_shader_compile") ? "+" : "-";
  let previous = null,
    script = 0,
    shot = null,
    size = "",
    second = null,
    longest = 0,
    drawn = 0,
    list = [],
    visit = null,
    ratio = null,
    asked = null,
    // Visits so far, the newest last, and changes of the ratio.
    visits = [],
    changes = [],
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
  const spent = ({ ms, script: own, busy: other, work }) =>
      `frame ${Math.round(own)}, page ${Math.round(other)},` +
      ` wait ${Math.round(Math.max(0, ms - own - other))}${work ? `, ${work}` : ""}`,
    lines = (hold) =>
      `${Math.round(hold.ms)} ms ${hold.shot} ${hold.at.toFixed(1)} s: ${spent(hold)}`;
  // A visit's late frames together.
  const gather = (into, ms, work) => {
    into.ms += ms;
    into.script += script;
    into.busy += busy;
    for (const [kind, one] of Object.entries(work)) {
      const all = (into.did[kind] ??= { n: 0, ms: 0, pixels: 0 });
      for (const key of Object.keys(all)) all[key] += one[key];
    }
  };
  const cell = (value, width) => String(value).padStart(width);
  const row = ({ shot: view, ratio: at, times, late, card: ms }) => {
    const order = Float32Array.from(times).sort(),
      part = (share) => (order.length ? order[Math.floor(share * (order.length - 1))] : 0);
    return [
      view.slice(0, 12).padEnd(12),
      cell(at.toFixed(2), 5),
      cell(order.length, 4),
      cell(late, 5),
      cell(part(0.5).toFixed(1), 5),
      cell(part(0.95).toFixed(1), 5),
      cell(ms === null ? "-" : Number.isFinite(ms) ? Math.round(ms) : "17+", 5),
    ].join("");
  };
  function write(fps) {
    const at = read(),
      { innerWidth: width, innerHeight: height } = page;
    state.textContent = [
      `${fps} fps  longest ${Math.round(longest)} ms`,
      `${shot ?? "-"}  ${(now() / 1000).toFixed(0)} s`,
      `page ${width}x${height} @${page.devicePixelRatio}  ${at.page}`,
      `drawn ${canvas.width}x${canvas.height} @${at.ratio.toFixed(2)}`,
      `sharper ${at.sharp}`,
      `${at.tier}, governor step ${at.step}`,
      `decoding ${at.pictures}`,
      `parallel${parallel}`,
    ].join("\n");
    holds.textContent = [
      "view        ratio  fr late  typ  p95 card",
      ...visits.map(row),
      `Ratio${changes.length ? "" : ": no change"}`,
      ...changes.map(
        ({ at: when, shot: view, from, to, why }) =>
          `${when.toFixed(1)} s ${view} ${from.toFixed(2)}>${to.toFixed(2)}${why ? ` ${why}` : ""}`,
      ),
      ...visits
        .filter(({ late }) => late >= MANY)
        .map(
          ({ shot: view, late, held }) =>
            `${late} late ${view}: ${spent({ ...held, work: describeWork(held.did) })}`,
        ),
      "Longest holds",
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
        if (visit) {
          if (visit.times.length < 4000) visit.times.push(ms);
          if (ms > LATE) {
            visit.late += 1;
            gather(visit.held, ms, work);
          }
          visit.card = done() ?? visit.card;
        }
        if (ms > HOLD)
          longestFirst(list, {
            ms,
            shot,
            at: previous / 1000,
            script,
            busy,
            work: describeWork(work),
          });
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
        visit = {
          shot,
          ratio: 0,
          times: [],
          late: 0,
          held: { ms: 0, script: 0, busy: 0, did: {} },
          card: null,
        };
        visits.push(visit);
        if (visits.length > VISITS) visits.shift();
      }
      const at = renderer.getPixelRatio();
      if (ratio !== null && at !== ratio) {
        // A step asked for in one view is taken at the next cut.
        const early = asked && now() - asked.at > 500;
        changes.push({
          at: now() / 1000,
          shot,
          from: ratio,
          to: at,
          why: early
            ? `${asked.why} in ${asked.shot} ${(asked.at / 1000).toFixed(1)} s`
            : asked?.why,
        });
        if (changes.length > CHANGES) changes.shift();
        asked = null;
      }
      ratio = at;
      // A cut's own frame still has the last view's.
      if (visit && visit.times.length <= 2) visit.ratio = at;
      const drew = `${canvas.width}x${canvas.height}`;
      if (size && drew !== size) card.add("resize");
      size = drew;
      script = now() - previous;
      pulse();
    },
    // What asked for the ratio's next change (index.js).
    note(why) {
      asked = { why, at: now(), shot };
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
