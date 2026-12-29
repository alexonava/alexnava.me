export { createOpeningPresentation } from "./opening-presentation.js";

// Where no browser says how long it is idle: a frame at 60 Hz, less what handing it over takes.
const FRAME_WORK_MS = 10;

// Lazy builders keep their exact generator order while yielding between short
// tasks. Priority work avoids nested timers' 4 ms clamp; visible refinement
// retains its idle deadlines. No task advances a hidden or cancelled build.
export function runPreparationSteps(
  steps,
  {
    priority = () => false,
    priorityMs = () => 4,
    cancelled = () => false,
    progress = null,
    idleMs = 8,
    fallbackMs = 5,
    minimumMs = 2,
  } = {},
  host = globalThis,
) {
  return new Promise((resolve, reject) => {
    const document = host.document;
    let finished = false,
      cancelPending = null,
      channel = null,
      message = null,
      ticket = 0,
      canPost = Boolean(host.scheduler?.postTask && host.AbortController);
    const clearPending = () => {
      cancelPending?.();
      cancelPending = null;
    };
    const finish = (value, error = null) => {
      finished = true;
      clearPending();
      document?.removeEventListener?.("visibilitychange", visibilityChanged);
      if (channel) {
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        channel = message = null;
      }
      if (error) reject(error);
      else resolve(value);
    };
    const timer = (delay) => {
      const id = host.setTimeout(run, delay);
      cancelPending = () => host.clearTimeout(id);
    };
    const priorityTask = () => {
      if (canPost) {
        const controller = new host.AbortController();
        let active = true;
        cancelPending = () => {
          active = false;
          controller.abort();
        };
        try {
          Promise.resolve(
            host.scheduler.postTask(
              () => {
                if (!active) return;
                active = false;
                run();
              },
              { priority: "user-visible", signal: controller.signal },
            ),
          ).catch(() => {
            if (!active || finished) return;
            active = false;
            controller.abort();
            canPost = false;
            priorityTask();
          });
          return;
        } catch {
          controller.abort();
          canPost = false;
        }
      }
      if (host.MessageChannel) {
        if (!channel) {
          channel = new host.MessageChannel();
          channel.port1.onmessage = ({ data }) => {
            if (!message || data !== message.ticket) return;
            message = null;
            run();
          };
        }
        const next = ++ticket;
        message = { ticket: next };
        channel.port2.postMessage(next);
        cancelPending = () => {
          message = null;
        };
      } else timer(0);
    };
    function enqueue(fast = false) {
      if (finished) return;
      if (document?.hidden) return timer(100);
      if (fast) return priorityTask();
      if (host.requestIdleCallback) {
        const id = host.requestIdleCallback(run, { timeout: 100 });
        cancelPending = () => host.cancelIdleCallback?.(id);
      } else if (host.requestAnimationFrame && isShown()) afterFrame();
      else timer(0);
    }
    // Before the reveal no frame shows that could come late.
    let shown = false;
    const isShown = () =>
      (shown ||= host.performance.getEntriesByName?.("babel:reveal", "mark").length > 0);
    // WebKit tells of no idle moment: one slice right after each frame, over by FRAME_WORK_MS from
    // its start. Slices as fast as the timer allows kept the next frame waiting for one, frame after frame.
    function afterFrame() {
      let frame = host.requestAnimationFrame(() => {
        const ends = host.performance.now() + FRAME_WORK_MS;
        frame = null;
        host.clearTimeout(id);
        id = host.setTimeout(() => run({ timeRemaining: () => ends - host.performance.now() }), 0);
      });
      let id = host.setTimeout(() => {
        host.cancelAnimationFrame?.(frame);
        run();
      }, 100);
      cancelPending = () => {
        if (frame !== null) host.cancelAnimationFrame?.(frame);
        host.clearTimeout(id);
      };
    }
    function visibilityChanged() {
      clearPending();
      enqueue(priority());
    }
    function run(deadline) {
      cancelPending = null;
      if (finished) return;
      try {
        if (cancelled()) {
          steps.return?.();
          return finish(null);
        }
        if (document?.hidden) return enqueue();
        const fast = priority(),
          until =
            host.performance.now() +
            (fast
              ? priorityMs()
              : !deadline
                ? fallbackMs
                : deadline.didTimeout
                  ? 2
                  : Math.max(minimumMs, Math.min(idleMs, deadline.timeRemaining())));
        do {
          const next = steps.next();
          if (fast) progress?.();
          if (next.done) return finish(next.value);
        } while (host.performance.now() < until);
        enqueue(fast);
      } catch (error) {
        try {
          steps.return?.();
        } catch {}
        finish(null, error);
      }
    }
    try {
      // A lazy import can settle after its owner has gone. Do not even enqueue
      // a stale builder into another owner's next idle window.
      if (cancelled()) {
        steps.return?.();
        return finish(null);
      }
      document?.addEventListener?.("visibilitychange", visibilityChanged);
      enqueue();
    } catch (error) {
      finish(null, error);
    }
  });
}

// A preparation job snapshots the same root and safe area the synchronous cut
// would use. Only completed measurements/fits enter the camera's existing caches.
export function createCameraPreparation(
  camera,
  roots,
  shots,
  resolveShot,
  safeArea,
  measure,
  fit,
  now = () => performance.now(),
) {
  let job = null;
  const cancel = () => {
    const previous = job;
    job = null;
    previous?.steps.return?.();
  };
  return {
    cancel,
    prepare(kind, angle, width, height) {
      const base = shots[kind]?.[angle];
      if (!base || !camera.isAvailable(kind)) {
        cancel();
        return "unavailable";
      }
      const root = roots()[kind],
        area = { ...safeArea(width, height) },
        page = area.page ?? height,
        shot = resolveShot(base, width, page);
      root.updateWorldMatrix(true, false);
      const snapshot = [
        root,
        shot,
        width,
        page,
        area.left,
        area.top,
        area.width,
        area.height,
        ...root.matrixWorld.elements,
      ];
      if (job && !snapshot.every((value, i) => value === job.snapshot[i])) cancel();
      if (!job)
        job = {
          snapshot,
          steps: (function* () {
            const measured = yield* measure(root, shot, true);
            return yield* fit(shot, measured, area, width, page);
          })(),
        };
      const until = now() + 4;
      do {
        const next = job.steps.next();
        if (next.done) {
          job = null;
          return "ready";
        }
        if (next.value === true) return "pending";
      } while (now() < until);
      return "pending";
    },
  };
}

// The upcoming shot's fit, a slice of 4 ms at a time, finished before its cut whatever the page
// is doing: worked out in the cut itself it held a slow laptop's frame for 77 ms. A slice waits
// for an idle moment, but a busy page may have none for a whole shot, and an idle request's own
// timeout then spaces the slices too far apart to finish. So a slice whose idle moment has not
// come by the second frame runs in that frame, the next ones a frame each until the page idles
// again, and two of them a frame in the last second before the cut. `frame` gives the size, the
// tour's transition and the seconds left to the cut, or null once the scene is gone.
const tourPreparations = new WeakMap();
export function queueTourShot(camera, subject, angle, frame, host = globalThis) {
  let job = tourPreparations.get(camera);
  if (job) {
    job.shot = [subject, angle];
    job.frame = frame;
    return;
  }
  job = { shot: [subject, angle], frame };
  tourPreparations.set(camera, job);
  let wait = 2;
  const soon = () => {
    if (!host.requestIdleCallback) return host.setTimeout(step, 50);
    let left = wait,
      frame;
    const idle = host.requestIdleCallback(
      () => {
        host.cancelAnimationFrame?.(frame);
        wait = 2;
        step();
      },
      { timeout: 1500 },
    );
    const tick = () => {
      if (--left > 0) return (frame = host.requestAnimationFrame(tick));
      host.cancelIdleCallback?.(idle);
      wait = 1;
      step();
    };
    frame = host.requestAnimationFrame?.(tick);
  };
  function step() {
    const current = job.frame();
    // A shot that cannot be measured leaves the queue free for the next one.
    tourPreparations.delete(camera);
    if (!current) return;
    const [width, height, transition, cutIn] = current,
      slice = () => camera.prepare(...job.shot, width, height, createCameraPreparation);
    if (
      host.document?.hidden ||
      transition.capture ||
      transition.progress < 1 ||
      (slice() === "pending" && (!(cutIn < 1) || slice() === "pending"))
    ) {
      tourPreparations.set(camera, job);
      soon();
    }
  }
  soon();
}

// A readiness timeout does not finish the driver's link. Keep an owned probe's
// material alive until that work settles, or its context disappears. Never free
// its borrowed maps or geometry. The last-resort bound handles a stalled driver.
export function retireShaderMaterial(
  renderer,
  material,
  { timeoutMs = 15000, now = Date.now, schedule = setTimeout, document = globalThis.document } = {},
) {
  const properties = renderer.properties,
    record = properties?.get?.(material),
    programs = [
      ...new Set(
        record?.programs
          ? record.programs.values()
          : record?.currentProgram
            ? [record.currentProgram]
            : [],
      ),
    ],
    started = now();
  let remaining = timeoutMs,
    previous = started,
    wasVisible = document?.hidden !== true;
  const budget = () => {
    const at = now(),
      visible = document?.hidden !== true;
    if (wasVisible) remaining -= Math.max(0, at - previous);
    previous = at;
    wasVisible = visible;
    return remaining <= 0 ? -1 : visible ? 1 : 0;
  };
  return new Promise((resolve) => {
    const finish = () => {
      material.dispose();
      resolve();
    };
    (function poll() {
      try {
        if (renderer.properties !== properties || renderer.getContext?.()?.isContextLost?.())
          return finish();
        const visible = budget();
        if (
          visible < 0 ||
          (visible && programs.every((p) => !p?.program || p.isReady?.() !== false))
        )
          return finish();
      } catch {
        return finish();
      }
      schedule(poll, 100);
    })();
  });
}
