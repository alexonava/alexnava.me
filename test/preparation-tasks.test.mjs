import assert from "node:assert/strict";
import test from "node:test";
import {
  createCameraPreparation,
  queueTourShot,
  runPreparationSteps,
} from "../src/scene/preparation-tasks.js";

function taskHost({ postTask = true } = {}) {
  let clock = 0,
    serial = 0,
    closed = 0,
    aborted = 0;
  const queue = new Map(),
    listeners = new Set(),
    turns = [];
  const add = (kind, callback) => {
    const id = ++serial;
    queue.set(id, { kind, callback });
    return id;
  };
  const host = {
    performance: { now: () => clock },
    document: {
      hidden: false,
      addEventListener: (_, task) => listeners.add(task),
      removeEventListener: (_, task) => listeners.delete(task),
    },
    AbortController,
    setTimeout: (task, delay) => add(`timer:${delay}`, task),
    clearTimeout: (id) => queue.delete(id),
    requestIdleCallback: (task) =>
      add("idle", () => task({ didTimeout: false, timeRemaining: () => 50 })),
    cancelIdleCallback: (id) => queue.delete(id),
    MessageChannel: class {
      constructor() {
        const ids = new Set();
        this.port1 = {
          onmessage: null,
          close: () => {
            closed++;
            for (const id of ids) queue.delete(id);
          },
        };
        this.port2 = {
          postMessage: (data) => {
            const id = add("message", () => {
              ids.delete(id);
              this.port1.onmessage?.({ data });
            });
            ids.add(id);
          },
          close: () => closed++,
        };
      }
    },
  };
  if (postTask)
    host.scheduler = {
      postTask(task, { signal }) {
        return new Promise((resolve, reject) => {
          const abort = () => {
            aborted++;
            queue.delete(id);
            reject(new Error("aborted"));
          };
          const id = add("postTask", () => {
            signal.removeEventListener("abort", abort);
            task();
            resolve();
          });
          signal.addEventListener("abort", abort, { once: true });
        });
      },
    };
  return {
    host,
    turns,
    queue,
    listeners,
    get closed() {
      return closed;
    },
    get aborted() {
      return aborted;
    },
    advance() {
      clock++;
    },
    hidden(value) {
      host.document.hidden = value;
      for (const task of listeners) task();
    },
    next() {
      const [id, { kind, callback }] = queue.entries().next().value;
      queue.delete(id);
      const start = clock;
      callback();
      turns.push({ kind, ms: clock - start });
    },
    drain() {
      while (queue.size) this.next();
    },
  };
}

function* orderedSteps(environment, output, length = 19) {
  try {
    for (let i = 0; i < length; i++) {
      environment.advance();
      output.push(Math.fround(Math.sin(i) * 7));
      yield;
    }
    return new Float32Array(output);
  } finally {
    output.closed = true;
  }
}

for (const postTask of [true, false])
  test(`priority preparation keeps exact output in 4 ms ${postTask ? "postTask" : "MessageChannel"} turns and releases its queue`, async () => {
    const environment = taskHost({ postTask }),
      output = [],
      reference = [];
    for (const _ of orderedSteps({ advance() {} }, reference)) void _;
    const result = runPreparationSteps(
      orderedSteps(environment, output),
      { priority: () => true },
      environment.host,
    );
    environment.drain();
    assert.deepEqual(await result, new Float32Array(reference));
    assert.equal(output.closed, true);
    assert.equal(environment.turns[0].kind, "idle", "the first turn still waits for idle");
    assert.ok(
      environment.turns.slice(1).every(({ kind }) => kind === (postTask ? "postTask" : "message")),
    );
    assert.ok(environment.turns.every(({ ms }) => ms <= 4));
    assert.equal(environment.queue.size, 0);
    assert.equal(environment.listeners.size, 0);
    assert.equal(environment.closed, postTask ? 0 : 2);
  });

test("visible refinement retains idle slices rather than priority tasks", async () => {
  const environment = taskHost(),
    result = runPreparationSteps(orderedSteps(environment, []), {}, environment.host);
  environment.drain();
  await result;
  assert.ok(environment.turns.every(({ kind }) => kind === "idle"));
  assert.deepEqual(
    environment.turns.map(({ ms }) => ms),
    [8, 8, 3],
  );
  assert.equal(environment.listeners.size, 0);
});

test("an owner cancelled before its lazy scheduler arrives queues no stale callback", async () => {
  const environment = taskHost();
  let closed = 0;
  assert.equal(
    await runPreparationSteps(
      {
        next: () => assert.fail("cancelled work cannot start"),
        return: () => {
          closed++;
        },
      },
      { cancelled: () => true },
      environment.host,
    ),
    null,
  );
  assert.equal(closed, 1);
  assert.equal(environment.queue.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("a rejected scheduler task falls back once to message turns without leaking an aborted callback", async () => {
  const environment = taskHost();
  let attempts = 0;
  environment.host.scheduler.postTask = () => {
    attempts++;
    return Promise.reject(new Error("scheduler unavailable"));
  };
  const result = runPreparationSteps(
    orderedSteps(environment, []),
    { priority: () => true },
    environment.host,
  );
  environment.next();
  await Promise.resolve();
  environment.drain();
  assert.equal((await result).length, 19);
  assert.equal(attempts, 1);
  assert.ok(environment.turns.slice(1).every(({ kind }) => kind === "message"));
  assert.equal(environment.closed, 2);
  assert.equal(environment.queue.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("a hidden page cancels its pending priority callback, resumes once and never advances hidden work", async () => {
  const environment = taskHost(),
    output = [],
    result = runPreparationSteps(
      orderedSteps(environment, output),
      { priority: () => true },
      environment.host,
    );
  environment.next();
  assert.equal(output.length, 4);
  environment.hidden(true);
  assert.equal(environment.aborted, 1);
  environment.next();
  assert.equal(output.length, 4);
  assert.equal(environment.turns.at(-1).kind, "timer:100");
  environment.hidden(false);
  environment.drain();
  assert.equal((await result).length, 19);
  assert.equal(environment.queue.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("disposal or a stale generation closes a suspended generator and its message ports", async () => {
  const environment = taskHost({ postTask: false }),
    output = [];
  let generation = 1;
  const result = runPreparationSteps(
    orderedSteps(environment, output),
    { priority: () => true, cancelled: () => generation !== 1 },
    environment.host,
  );
  environment.next();
  environment.hidden(true);
  generation++;
  environment.drain();
  assert.equal(await result, null);
  assert.equal(output.length, 4);
  assert.equal(output.closed, true);
  assert.equal(environment.closed, 2);
  assert.equal(environment.queue.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("failed work closes generator resources and rejects without a late callback", async () => {
  const environment = taskHost({ postTask: false });
  let released = false;
  const steps = (function* () {
    try {
      for (let i = 0; i < 4; i++) {
        environment.advance();
        yield;
      }
      throw new Error("build failed");
    } finally {
      released = true;
    }
  })();
  const result = runPreparationSteps(steps, { priority: () => true }, environment.host);
  environment.drain();
  await assert.rejects(result, /build failed/);
  assert.equal(released, true);
  assert.equal(environment.closed, 2);
  assert.equal(environment.queue.size, 0);
  assert.equal(environment.listeners.size, 0);
});

test("camera preparation discards stale root and safe-area jobs before publishing a fit", () => {
  let clock = 0,
    released = 0,
    available = true;
  const area = { left: 0, top: 0, width: 800, height: 600 },
    root = { matrixWorld: { elements: new Array(16).fill(0) }, updateWorldMatrix() {} },
    published = [],
    shot = {},
    camera = { isAvailable: () => available },
    measure = function* () {
      const stamp = root.matrixWorld.elements[12];
      try {
        for (let i = 0; i < 8; i++) {
          clock++;
          yield;
        }
        return stamp;
      } finally {
        released++;
      }
    },
    fit = function* (_, measured, target) {
      for (let i = 0; i < 8; i++) {
        clock++;
        yield;
      }
      published.push([measured, target.width]);
    },
    job = createCameraPreparation(
      camera,
      () => ({ coast: root }),
      { coast: [shot] },
      (value) => value,
      () => area,
      measure,
      fit,
      () => clock,
    );
  assert.equal(job.prepare("coast", 0, 800, 600), "pending");
  root.matrixWorld.elements[12] = 3;
  assert.equal(job.prepare("coast", 0, 800, 600), "pending");
  assert.equal(released, 1, "the stale measurement generator closed");
  // Advance the new job into its fit, then invalidate the captured safe area.
  job.prepare("coast", 0, 800, 600);
  job.prepare("coast", 0, 800, 600);
  area.width = 700;
  while (job.prepare("coast", 0, 800, 600) === "pending") {}
  assert.deepEqual(published, [[3, 700]]);
  job.prepare("coast", 0, 800, 600);
  job.cancel();
  available = false;
  assert.equal(job.prepare("coast", 0, 800, 600), "unavailable");
  assert.deepEqual(published, [[3, 700]], "cancelled work cannot publish late content");
});

test("the lazy tour queue keeps the latest shot, waits for a capture/hidden page and retires on disposal", () => {
  const environment = taskHost(),
    calls = [];
  let active = true,
    capture = true;
  const camera = {
      prepare: (...args) => {
        calls.push(args.slice(0, 4));
        return calls.length === 1 ? "pending" : "ready";
      },
    },
    frame = () => (active ? [390, 844, { capture, progress: 1 }] : null);
  queueTourShot(camera, "tree", 0, frame, environment.host);
  queueTourShot(camera, "tree", 2, frame, environment.host);
  environment.next();
  assert.equal(calls.length, 0);
  capture = false;
  environment.hidden(true);
  environment.next();
  assert.equal(calls.length, 0);
  environment.hidden(false);
  environment.next();
  assert.deepEqual(calls, [["tree", 2, 390, 844]]);
  active = false;
  environment.drain();
  assert.equal(calls.length, 1);
  assert.equal(environment.queue.size, 0);
});

test("where no browser tells of idle moments, a build takes one slice after each frame and is over in time for the next", async () => {
  // Safari: it ran as fast as a timer allowed, and 164 of The watch's 615 frames came late on a phone.
  let at = 0;
  const frames = new Map(),
    timers = new Map(),
    reveals = [{ startTime: 0 }];
  let serial = 0;
  const host = {
      document: { hidden: false },
      performance: { now: () => at, getEntriesByName: () => reveals },
      requestAnimationFrame: (task) => (frames.set(++serial, task), serial),
      cancelAnimationFrame: (id) => frames.delete(id),
      setTimeout: (task, ms) => (timers.set(++serial, [task, ms]), serial),
      clearTimeout: (id) => timers.delete(id),
    },
    run = (queue, wanted = () => true) => {
      const due = [...queue].filter(([, value]) => wanted(value));
      due.forEach(([id]) => queue.delete(id));
      due.forEach(([, value]) => (value[0] ?? value)());
    },
    took = [];
  function* steps() {
    for (let i = 0; i < 30; i++) {
      at += 1;
      took.push(at);
      yield;
    }
    return "built";
  }
  const built = runPreparationSteps(steps(), {}, host),
    ends = [];
  for (let k = 0; k < 6 && took.length < 30; k++) {
    at = 100 * k;
    run(frames);
    // The frame's own script.
    at += k === 1 ? 5 : 2;
    run(timers, ([, ms]) => ms === 0);
    assert.equal([...timers.values()].filter(([, ms]) => ms === 0).length, 0, "one slice a frame");
    ends.push(at - 100 * k);
  }
  assert.ok(
    ends.every((end) => end <= 11),
    `${ends} ms from the frame's start`,
  );
  assert.equal(ends[1], 10, "a longer frame leaves it less");
  // A page that draws no frame still builds.
  while (took.length < 30) run(timers);
  run(timers);
  run(frames);
  run(timers);
  assert.equal(await built, "built");
  assert.deepEqual([frames.size, timers.size], [0, 0]);
  // Behind the title card there is no frame to keep: as fast as the timers go.
  reveals.length = took.length = 0;
  const hidden = runPreparationSteps(steps(), {}, host);
  for (let k = 0; k < 9; k++) run(timers, ([, ms]) => ms === 0);
  assert.equal(await hidden, "built");
  assert.equal(frames.size, 0);
});

// A page with frames but no idle moment: its requests wait for good, as a busy laptop's do for a
// whole shot. frame() draws one; idle() is the moment that comes after all.
function busyHost() {
  const frames = new Map(),
    idles = new Map();
  let serial = 0;
  const take = (queue) => {
    const tasks = [...queue.values()];
    queue.clear();
    for (const task of tasks) task();
  };
  return {
    frames,
    idles,
    document: { hidden: false },
    requestAnimationFrame: (task) => (frames.set(++serial, task), serial),
    cancelAnimationFrame: (id) => frames.delete(id),
    requestIdleCallback: (task) => (idles.set(++serial, task), serial),
    cancelIdleCallback: (id) => idles.delete(id),
    frame: () => take(frames),
    idle: () => take(idles),
  };
}

test("a page with no idle moment fits its next shot in its frames, and one that idles leaves them alone", () => {
  const host = busyHost();
  let slices = 0,
    left = 12,
    cutIn = 4;
  const camera = { prepare: () => (slices++, --left > 0 ? "pending" : "ready") },
    transition = { capture: false, progress: 1 },
    pending = () => [host.frames.size, host.idles.size];
  queueTourShot(camera, "tree", 1, () => [1440, 900, transition, cutIn], host);
  host.frame();
  assert.equal(slices, 0, "an idle moment has a whole frame to come first");
  host.frame();
  assert.equal(slices, 1);
  host.frame();
  host.frame();
  assert.equal(slices, 3, "then a slice a frame");
  assert.deepEqual(pending(), [1, 1], "one request of each kind stands, never more");
  // The page idles again: its frames are left alone.
  host.idle();
  assert.equal(slices, 4);
  assert.deepEqual(pending(), [1, 1]);
  host.frame();
  assert.equal(slices, 4);
  host.idle();
  assert.equal(slices, 5);
  // The last second before the cut takes two slices a frame.
  cutIn = 0.9;
  host.frame();
  host.frame();
  assert.equal(slices, 7);
  host.frame();
  assert.equal(slices, 9);
  // A capture and the dissolve after it are left alone, and it goes on past them.
  transition.capture = true;
  host.frame();
  transition.capture = false;
  transition.progress = 0.5;
  host.frame();
  assert.equal(slices, 9);
  transition.progress = 1;
  host.frame();
  host.frame();
  assert.equal(slices, 12, "and it stops at the answer");
  assert.deepEqual(pending(), [0, 0]);
});

test("a shot that cannot be measured leaves the tour's queue free for the next", () => {
  const host = busyHost(),
    asked = [],
    camera = {
      prepare(subject, angle) {
        asked.push(angle);
        if (angle === 1) throw new Error("Empty cinematic subject");
        return "ready";
      },
    },
    frame = () => [1440, 900, { capture: false, progress: 1 }, 5];
  queueTourShot(camera, "tree", 1, frame, host);
  assert.throws(() => host.idle(), /Empty/);
  queueTourShot(camera, "tree", 2, frame, host);
  host.idle();
  assert.deepEqual(asked, [1, 2]);
});
