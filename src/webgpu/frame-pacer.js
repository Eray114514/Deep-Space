// Bound outstanding presentations, without draining the queue between frames.
// The fence also covers uploads and auxiliary views submitted before the draw.
export class WebGPUFramePacer {
  constructor(queue) {
    this.queue = queue;
    this.pending = 0;
    this.deferred = 0;
    this.submitted = 0;
    this.completed = 0;
    this.failures = 0;
    this.completionMs = 0;
    this.freeFences = [];
    this.watchdog = null;
    this.checkTimeout = () => {
      this.watchdog = null;
      if (!this.waiting) return;
      const left = this.deadline - performance.now();
      if (left > 0) this.watchdog = setTimeout(this.checkTimeout, Math.ceil(left));
      else this.wake();
    };
    this.waiting = null;
    this.idleHandle = null;
    this.idleMs = 0;
    this.runIdle = deadline => {
      this.idleHandle = null;
      if (!this.waiting || !this.idleWork) return;
      // Leave room for an arriving fence, input and any one row that
      // finishes a little beyond its deadline. Yield between slices.
      const slice = Math.min(2.5, this.allowance, deadline.timeRemaining() - 2);
      if (slice < 0.5) return;
      const start = performance.now();
      const more = this.idleWork(slice);
      const elapsed = performance.now() - start;
      this.idleMs += elapsed;
      this.allowance -= Math.max(slice, elapsed);
      if (more && this.allowance >= 0.5) this.idleHandle = requestIdleCallback(this.runIdle);
    };
    // Require both a refresh and a free queue slot, in either order. If
    // the refresh arrives first, a second RAF would add up to a full
    // display interval after the fence. Never poll or outrun the display.
    this.reserved = false;
    this.ready = null;
    this.onRefresh = ts => {
      this.reserved = false;
      const callback = this.ready;
      this.ready = null;
      if (callback) callback(ts);
    };
    this.wake = () => {
      if (!this.waiting) return;
      const callback = this.waiting;
      this.waiting = null;
      if (this.idleHandle !== null) cancelIdleCallback(this.idleHandle);
      this.idleHandle = this.idleWork = null;
      if (this.reserved) this.ready = callback;
      else if (this.pending < 2 && !globalThis.document?.hidden) this.resume(callback);
      else requestAnimationFrame(callback);
    };
  }

  resume(callback) {
    // Let other promise continuations (especially completed readbacks)
    // run first. A late start must use its own time for the CPU budget.
    queueMicrotask(() => callback(performance.now()));
  }

  schedule(callback, idleWork = null) {
    if (this.pending < 2) {
      requestAnimationFrame(callback);
      return;
    }
    // Avoid re-running the entire simulation for every refresh while two
    // draws are in flight. Still service input, streaming, and device loss
    // during long frames, below the simulation's 100 ms delta clamp.
    this.waiting = callback;
    this.reserved = true;
    requestAnimationFrame(this.onRefresh);
    // A busy display may fill both slots on nearly every frame. Share a
    // watchdog across adjacent waits, but always check the latest deadline.
    this.deadline = performance.now() + 48;
    if (this.watchdog === null) this.watchdog = setTimeout(this.checkTimeout, 48);
    if (idleWork && this.completionMs > 24 && typeof requestIdleCallback === 'function') {
      this.allowance = Math.min(12, (this.completionMs - 20) * 0.12);
      this.idleWork = idleWork;
      this.idleHandle = requestIdleCallback(this.runIdle);
    }
  }

  canSubmit() {
    if (this.pending < 2) return true;
    this.deferred++;
    return false;
  }

  // Bind once per outstanding draw. Fences can settle out of order after a
  // device error, so a fixed slot selected by frame parity isn't safe.
  createFence() {
    const fence = { start: 0 };
    const settle = success => {
      this.pending--;
      this.freeFences.push(fence);
      if (success) {
        this.completed++;
        const dt = performance.now() - fence.start;
        this.completionMs += (dt - this.completionMs) / Math.min(20, this.completed);
      } else this.failures++;
      this.wake();
    };
    fence.done = () => settle(true);
    fence.failed = () => settle(false);
    return fence;
  }

  submittedFrame() {
    const fence = this.freeFences.pop() ?? this.createFence();
    fence.start = performance.now();
    this.pending++;
    this.submitted++;
    try {
      this.queue.onSubmittedWorkDone().then(fence.done, fence.failed);
    } catch {
      fence.failed();
    }
  }

  snapshot() {
    const { pending, deferred, submitted, completed, failures, completionMs, idleMs } = this;
    return { pending, deferred, submitted, completed, failures, completionMs, idleMs };
  }
}
