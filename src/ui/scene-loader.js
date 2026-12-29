// The title card's loading line (#scene-loader in index.html).
//
// main.js begins a run only on the live path, after every static gate has
// passed, and reports two stages: the scene bundle loaded and the scene
// initialized. The opening's build steps follow, as the scene's User Timing
// measures (perf-marks.js names) report them: the watch's commit (assembly)
// and shader warm-up. The value is that
// real progress, as the label's percentage and as the fill of a bar along the
// window's top edge, held below 100% until #home-scene gains is-ready (the
// reveal); it then reads 100% and fades out with the canvas's fade-in. A
// scene host that is hidden (a failed scene) or a run that stops progressing
// retires the line below 100%, so it is never left on screen. Static visitors
// never see it.
//
// Its star (#scene-star) is a light in the opening shot's sky, where that shot has one: the
// scene would report where (star()), and from then on it warms with the progress: an ember
// at that progress, whole at the reveal, where the canvas fades in over it. The watch's sky
// has none, so nothing reports one now and the star stays hidden.
(() => {
  const site = (window.BabelSite = window.BabelSite || {});
  // The watch's build steps, as the scene measures them.
  const STEP = /^babel:(assembly|shaders):watch$/;
  const STEPS = { assembly: 0.25, shaders: 0.4 };
  // Before the reveal: 10% bundle, 4% initialization, 82% build.
  const CAP = 0.96;
  // Longer than the line's own 120ms + 360ms fade.
  const EXIT_MS = 600;
  const WATCH_MS = 2000;
  const STALL_MS = 15000;
  // The star's parts at full warmth: its disc and its glow out to `glow` radii, as the
  // scene's star shows at the reveal (solar-body.js SOLAR_LOOK).
  const STAR = Object.freeze({ glow: 2.5 });
  const IDLE = {
    status: "idle",
    target: 0,
    tier: null,
    stages: { bundle: false, init: false },
    built: {},
    preparation: null,
  };
  let run = IDLE;

  // The line is decorative: it never throws into main.js or the scene.
  const safe =
    (method, fallback) =>
    (...args) => {
      try {
        return method(...args);
      } catch {
        return fallback?.(...args);
      }
    };
  const loading = (r) => r.status === "loading";
  function measure(r) {
    let built = 0;
    let steps = 0;
    for (const step in r.built) {
      steps += STEPS[step];
      if (r.built[step]) built += STEPS[step];
    }
    const value = 0.1 * r.stages.bundle + 0.04 * r.stages.init + (0.82 * built) / steps;
    const preparation = r.preparation;
    const prepared = preparation?.total ? preparation.completed / preparation.total : 0;
    const combined = preparation ? value * 0.8 + CAP * 0.2 * prepared : value;
    return Math.min(Math.round(combined * 1e6) / 1e6, CAP);
  }

  function paint(r) {
    const shown = r.status === "revealed" ? 1 : r.target;
    r.fill.style.transform = `scaleX(${shown})`;
    r.value.textContent =
      shown === 1 ? "100%" : `${Math.floor(Math.min(shown, 0.99) * 100 + 1e-6)}%`;
    paintStar(r, shown);
  }

  // The star warms from the progress its place became known to the reveal.
  function paintStar(r, shown) {
    const s = r.star;
    const warm = !s
      ? 0
      : shown >= 1
        ? 1
        : Math.min(1, Math.max(0, (shown - r.since) / Math.max(1e-3, 1 - r.since)));
    // The opening's doors show the same star through their paper (ui/scene-doors.js).
    site.sceneDoors?.light?.({ star: s, warm, progress: shown });
    if (!r.starEl) return;
    if (!s) {
      r.starEl.hidden = true;
      return;
    }
    const glowing = Math.sqrt(warm);
    const size = (diameter) => diameter / 100;
    const set = (el, transform, opacity) => {
      el.style.transform = transform;
      el.style.opacity = String(Math.round(opacity * 1000) / 1000);
    };
    const [glow, disc] = r.starParts;
    r.starEl.style.transform = `translate(${s.x}px, ${s.y}px)`;
    set(disc, `scale(${size(2 * s.radius) * (0.4 + 0.6 * glowing)})`, glowing);
    set(glow, `scale(${size(2 * STAR.glow * s.radius) * (0.5 + 0.5 * warm)})`, warm);
    r.starEl.hidden = false;
  }

  // The line redraws at most once a frame.
  function schedule(r) {
    if (r.frame || !loading(r) || typeof window.requestAnimationFrame !== "function") return;
    r.frame = true;
    window.requestAnimationFrame(() => {
      r.frame = false;
      if (loading(r)) paint(r);
    });
  }

  // Progress never decreases.
  function update(r) {
    if (!loading(r)) return;
    const next = measure(r);
    if (next > r.target) {
      r.target = next;
      schedule(r);
    }
  }

  // "revealed" completes the line; "static" (the scene host hidden or the
  // scene declined) and "stalled" retire it where it stands.
  const end = safe((reason) => {
    const r = run;
    if (!loading(r)) return;
    r.status = reason === "revealed" || reason === "stalled" ? reason : "static";
    r.cleanups.splice(0).forEach((cleanup) => safe(cleanup)());
    if (r.status === "revealed") {
      r.target = 1;
      paint(r);
    }
    // The opening's doors part as the line ends, whatever ends it.
    site.sceneDoors?.open?.(r.status);
    r.el.classList.add("is-done");
    r.el.classList.remove("is-loading");
    // A revealed star sits under the canvas, which fades in over it; a retired
    // one goes with the line.
    if (r.starEl && r.status !== "revealed") r.starEl.hidden = true;
    r.exit = window.setTimeout(() => {
      r.el.hidden = true;
      r.el.classList.remove("is-done");
      r.fill.style.transform = "";
      if (r.starEl) r.starEl.hidden = true;
    }, EXIT_MS);
  });

  function begin({ tier = null } = {}) {
    if (loading(run)) return;
    const el = document.getElementById("scene-loader");
    const host = document.getElementById("home-scene");
    const fill = el?.querySelector(".scene-loader__fill");
    const value = el?.querySelector(".scene-loader__value");
    if (!host || !fill || !value) return;
    const starEl = document.getElementById("scene-star");
    const starParts = starEl ? Array.from(starEl.children) : [];
    if (run.exit) window.clearTimeout(run.exit);
    const r = (run = {
      el,
      fill,
      value,
      starEl: starParts.length === 2 ? starEl : null,
      starParts,
      star: null,
      since: 0,
      tier: tier || null,
      status: "loading",
      stages: { bundle: false, init: false },
      built: { assembly: false, shaders: false },
      preparation: null,
      target: 0,
      seen: 0,
      idle: 0,
      frame: false,
      exit: 0,
      cleanups: [],
    });
    // Only the loading run is current, so a guarded end() always ends this run.
    if (typeof window.MutationObserver === "function") {
      const mutations = new window.MutationObserver(() => {
        if (!loading(r)) return;
        if (host.classList.contains("is-ready")) end("revealed");
        else if (host.hidden) end("static");
      });
      mutations.observe(host, { attributes: true, attributeFilter: ["class", "hidden"] });
      r.cleanups.push(() => mutations.disconnect());
    }
    // Without PerformanceObserver the build share waits for the reveal.
    safe(() => {
      const timing = new window.PerformanceObserver((list) => {
        for (const { name, entryType } of list.getEntries()) {
          if (!loading(r)) return;
          // The reveal's mark backs up the class change.
          if (name === "babel:reveal" && entryType === "mark") return end("revealed");
          const [, step] = (entryType === "measure" && STEP.exec(name)) || [];
          if (step) {
            r.built[step] = true;
            update(r);
          }
        }
      });
      timing.observe({ entryTypes: ["mark", "measure"] });
      r.cleanups.push(() => timing.disconnect());
    })();
    // Frames pause in a hidden tab; draw the latest value when it returns.
    const onVisibility = () => {
      if (!document.hidden) schedule(r);
    };
    document.addEventListener("visibilitychange", onVisibility);
    r.cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
    // Only visible time counts toward a stall.
    const watchdog = window.setInterval(() => {
      if (!loading(r)) return;
      if (host.classList.contains("is-ready")) return end("revealed");
      if (document.hidden) return;
      if (r.target !== r.seen) {
        r.seen = r.target;
        r.idle = 0;
      } else if ((r.idle += WATCH_MS) >= STALL_MS) end("stalled");
    }, WATCH_MS);
    r.cleanups.push(() => window.clearInterval(watchdog));
    el.classList.remove("is-done");
    el.hidden = false;
    // Flush the unhidden style so the fade-in transition runs.
    void el.offsetWidth;
    el.classList.add("is-loading");
    paint(r);
    // The live path: the opening's doors are drawn as paper while the scene loads.
    site.sceneDoors?.upgrade?.({ tier: r.tier });
  }

  function stage(name) {
    const r = run;
    if (loading(r) && (name === "bundle" || name === "init")) {
      r.stages[name] = true;
      update(r);
    }
  }

  // These are completed preparation stages, supplied by the independent scene
  // gate. No elapsed-time animation can claim that maps or programs are ready.
  function preparation(snapshot) {
    const r = run;
    if (
      !loading(r) ||
      !snapshot ||
      !["preparing", "ready", "fallback", "failed"].includes(snapshot.status)
    )
      return;
    const total = Number.isFinite(snapshot.total) && snapshot.total > 0 ? snapshot.total : 0;
    const completed = Number.isFinite(snapshot.completed)
      ? Math.max(0, Math.min(total, snapshot.completed))
      : 0;
    const next = {
      status: snapshot.status,
      completed,
      total,
      stage: typeof snapshot.stage === "string" ? snapshot.stage : "",
      reason: typeof snapshot.reason === "string" ? snapshot.reason : "",
    };
    if (JSON.stringify(next) !== JSON.stringify(r.preparation)) {
      r.preparation = next;
      r.idle = 0;
      r.seen = r.target;
    }
    update(r);
    if (next.status === "fallback" || next.status === "failed") end("static");
  }

  // The opening shot's light on screen (postprocess.js lensSource(): canvas UV, y up, and its
  // radius in frame heights), reported until the reveal once its camera is fitted.
  function star(source) {
    const r = run;
    if (!loading(r)) return;
    const valid =
      source &&
      [source.x, source.y, source.radius, source.width, source.height].every(Number.isFinite) &&
      source.radius > 0 &&
      source.x > 0 &&
      source.x < source.width &&
      source.y > 0 &&
      source.y < source.height;
    if (valid && !r.star) r.since = r.target;
    r.star = valid
      ? {
          x: source.x,
          y: source.y,
          radius: source.radius,
          width: source.width,
          height: source.height,
        }
      : null;
    schedule(r);
  }

  site.sceneLoader = {
    begin: safe(begin),
    star: safe(star),
    stage: safe(stage),
    preparation: safe(preparation),
    end,
    get state() {
      const r = run;
      return {
        status: r.status,
        progress: r.target,
        tier: r.tier,
        stages: { ...r.stages },
        built: { ...r.built },
        preparation: r.preparation ? { ...r.preparation } : null,
        star: r.star ? { ...r.star } : null,
      };
    },
  };
})();
