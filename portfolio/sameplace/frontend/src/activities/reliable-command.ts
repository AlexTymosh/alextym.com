import type { ActivityCommand, AuthorizedView, CommandReceipt } from "./wire.generated";

export type CommandFence = { key: string; revision: number; ready: boolean; activityId: string; generation: number; moduleKey: string };
export type CommandTransport = (command: ActivityCommand, signal: AbortSignal) => Promise<CommandReceipt>;

/** No persistent command queue, no retries across a changed controller/connection. */
export function commandFence(slug: string, connection: string, view: AuthorizedView, ready: boolean): CommandFence | null {
  if (!connection || (view.role !== "player" && view.role !== "game_master") ||
      !Number.isSafeInteger(view.controller_generation) || (view.controller_generation ?? 0) < 1) return null;
  const m = view.module;
  return { key: JSON.stringify([slug, connection, view.activity_id, view.role, view.viewer_seat_id ?? null,
    view.controller_generation, m.module_id, m.module_version, m.contract_version, m.state_schema_version, m.rules_schema_version]),
    revision: view.revision, ready, activityId: view.activity_id, generation: view.controller_generation ?? 0, moduleKey: canonical(m) };
}

export class CommandOutcomeUnknown extends Error {
  constructor() { super("COMMAND_OUTCOME_UNKNOWN"); this.name = "CommandOutcomeUnknown"; Object.setPrototypeOf(this, new.target.prototype); }
}
function cancelled() { return new DOMException("Aborted", "AbortError"); }
function status(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}
function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}
function retryAfterMs(error: unknown): number {
  if (!error || typeof error !== "object" || !("retryAfterSeconds" in error)) return 0;
  const seconds = error.retryAfterSeconds;
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(0, Math.min(600, seconds)) * 1000 : 0;
}
function ambiguous(error: unknown): boolean {
  // No blind retries of stale revisions, permission failures, or rate limits.
  const code = status(error) ?? -1;
  return error instanceof TypeError || (code >= 200 && code < 300) || [0, 408, 500, 502, 503, 504].includes(code);
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function sameIntent(a: ActivityCommand, b: ActivityCommand): boolean {
  return a.activity_id === b.activity_id && a.expected_revision === b.expected_revision &&
    a.controller_generation === b.controller_generation && a.action === b.action &&
    canonical(a.module) === canonical(b.module) && canonical(a.payload) === canonical(b.payload);
}
function validReceipt(receipt: CommandReceipt, command: ActivityCommand): boolean {
  return !!receipt && receipt.status === "committed" && receipt.activity_id === command.activity_id &&
    receipt.request_id === command.request_id && receipt.revision === command.expected_revision + 1;
}
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return; }
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(cancelled()); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** One bounded operation per renderer. The server remains the authority for receipts and revisions. */
export class ReliableCommandDispatcher {
  private active = false;
  private pending: { key: string; command: ActivityCommand; notBefore: number } | null = null;
  private observedKey: string | null = null;
  private authorityEpoch = 0;
  private confirmed: { key: string; revision: number } | null = null;
  constructor(private readonly retryDelayMs = 350, private readonly attemptTimeoutMs = 26000) {}

  observe(value: CommandFence | null) {
    const key = value?.key ?? null;
    if (key !== this.observedKey) { this.observedKey = key; this.authorityEpoch++; }
    if (this.pending && (!value || value.key !== this.pending.key ||
      value.revision > this.pending.command.expected_revision)) this.pending = null;
    if (this.confirmed && (!value || value.key !== this.confirmed.key ||
      value.revision > this.confirmed.revision)) this.confirmed = null;
  }

  async dispatch(input: ActivityCommand, fence: () => CommandFence | null, transport: CommandTransport,
    signal: AbortSignal): Promise<CommandReceipt> {
    const start = fence();
    if (this.active || signal.aborted || !start?.ready || start.revision !== input.expected_revision ||
      start.activityId !== input.activity_id || start.generation !== input.controller_generation ||
      start.moduleKey !== canonical(input.module)) throw cancelled();
    this.observe(start);
    if (this.confirmed && this.confirmed.key === start.key && this.confirmed.revision === start.revision) throw cancelled();
    if (this.pending && (!sameIntent(this.pending.command, input) || Date.now() < this.pending.notBefore)) throw new CommandOutcomeUnknown();
    // Freeze the exact JSON envelope by copying it once; never regenerate request_id on replay.
    const command: ActivityCommand = this.pending?.command ?? JSON.parse(JSON.stringify(input));
    let uncertain = this.pending !== null;
    const epoch = this.authorityEpoch;
    this.active = true;
    const current = () => {
      const value = fence();
      return !signal.aborted && this.authorityEpoch === epoch && value?.key === start.key && value.revision >= command.expected_revision ? value : null;
    };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!current()?.ready) {
          if (uncertain) throw new CommandOutcomeUnknown();
          throw cancelled();
        }
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) controller.abort();
        let delay = this.retryDelayMs;
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.attemptTimeoutMs);
        try {
          const receipt = await transport(command, controller.signal);
          if (!current()) throw cancelled();
          if (!validReceipt(receipt, command)) throw new CommandOutcomeUnknown();
          this.pending = null;
          this.confirmed = { key: start.key, revision: command.expected_revision };
          return receipt;
        } catch (error) {
          if (!current()) throw cancelled();
          const unknown = timedOut || ambiguous(error) || error instanceof CommandOutcomeUnknown;
          if (!unknown) {
            // The BFF can report RETRY_REALTIME after commit; never assume it is
            // a definitive rejection and never auto-replay that scope error.
            if (errorCode(error) === "RETRY_REALTIME" || (uncertain && status(error) === 429)) {
              this.pending = { key: start.key, command, notBefore: Date.now() + retryAfterMs(error) };
              throw new CommandOutcomeUnknown();
            }
            this.pending = null;
            throw error;
          }
          uncertain = true;
          const retryAfter = retryAfterMs(error);
          this.pending = { key: start.key, command, notBefore: Date.now() + retryAfter };
          if (attempt === 1 || retryAfter > 2000) throw new CommandOutcomeUnknown();
          delay = Math.max(delay, retryAfter);
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
        }
        await wait(delay, signal);
        // The committed snapshot may briefly precede its private projection. Wait
        // at most another 1.5 seconds, only within the original authority fence.
        for (let i = 0; i < 6 && current() && !current()?.ready; i++) await wait(250, signal);
      }
      throw new CommandOutcomeUnknown();
    } finally {
      if (!current()) { this.pending = null; this.confirmed = null; }
      this.active = false;
    }
  }
}
