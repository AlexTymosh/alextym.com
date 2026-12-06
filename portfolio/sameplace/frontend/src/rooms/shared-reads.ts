/** In-flight GET coalescing only. Keys are explicit caller-owned auth/revision scopes.
 * A cancelled subscriber must never abort another subscriber's request or receive data.
 * No completed response cache, persistence, cross-tab sharing, or POST coalescing.
 */
export class SharedReads {
  private readonly pending = new Map<string, {controller: AbortController; promise: Promise<unknown>; users: number}>();
  constructor(private readonly maxEntries = 32) {}

  get<T>(key: string, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    let entry = this.pending.get(key);
    if (!entry || entry.controller.signal.aborted) {
      const controller = new AbortController();
      const created = {controller, promise: Promise.resolve().then(() => load(controller.signal)) as Promise<unknown>, users: 0};
      entry = created;
      if (this.pending.size < this.maxEntries) this.pending.set(key, created);
      const remove = () => { if (this.pending.get(key) === created) this.pending.delete(key); };
      void created.promise.then(remove, remove);
    }
    const shared = entry;
    shared.users++;
    return new Promise<T>((resolve, reject) => {
      let finished = false;
      const finish = () => {
        if (finished) return false;
        finished = true;
        signal?.removeEventListener("abort", abort);
        shared.users--;
        return true;
      };
      const abort = () => {
        if (!finish()) return;
        reject(new DOMException("Aborted", "AbortError"));
        // Let a replacement effect subscribe in the same synchronous React flush.
        queueMicrotask(() => {
          if (shared.users === 0) {
            if (this.pending.get(key) === shared) this.pending.delete(key);
            shared.controller.abort();
          }
        });
      };
      signal?.addEventListener("abort", abort, {once: true});
      if (signal?.aborted) abort();
      void shared.promise.then(value => { if (finish()) resolve(value as T); }, error => { if (finish()) reject(error); });
    });
  }
}
