/**
 * FIFO concurrency limiter.
 * - run() never rejects because of queueing; it resolves/rejects with the task result.
 * - setLimit() adjusts the cap dynamically (lowering it lets running tasks finish).
 */
export class ConcurrencyLimiter {
  private limit: number;
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(limit: number) {
    this.limit = ConcurrencyLimiter.normalise(limit);
  }

  private static normalise(limit: number): number {
    const n = Number.isFinite(limit) ? Math.floor(limit) : 1;
    return Math.max(1, n);
  }

  get currentLimit(): number {
    return this.limit;
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  setLimit(limit: number): void {
    this.limit = ConcurrencyLimiter.normalise(limit);
    this.drain();
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active += 1;
        let promise: Promise<T>;
        try {
          promise = Promise.resolve(task());
        } catch (err) {
          promise = Promise.reject(err);
        }
        promise.then(resolve, reject).finally(() => {
          this.active -= 1;
          this.drain();
        });
      };
      if (this.active < this.limit) {
        start();
      } else {
        this.queue.push(start);
      }
    });
  }

  private drain(): void {
    while (this.active < this.limit && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) next();
    }
  }
}
