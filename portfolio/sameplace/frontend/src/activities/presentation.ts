import type { ActivityCommand, AuthorizedView, CommandReceipt, JsonValue, PresentationDescriptor } from "./wire.generated";

export type Input = { action: string; payload: Record<string, JsonValue> };
export type HostNavigation = "new_party" | "lounge" | "exit_sameplace";
export type PresentationContext = {
  view: AuthorizedView;
  locale: string;
  // Local rendering can consume layout information; the game command has no coordinates or renderer ID.
  surface: string;
  layout: string;
  submit(input: Input): Promise<CommandReceipt>;
  navigate(action: HostNavigation): void;
};
export interface Presentation {
  update(context: PresentationContext): void;
  suspend(): void;
  resume(): void;
  dispose(): void;
}
export type Loader = () => Promise<(context: PresentationContext) => Presentation>;
export type Loaders = Readonly<Record<string, Loader>>;

/** A single renderer lifetime. Owns no room media, websocket, durable state or timer. */
export class PresentationController {
  private mounted: Presentation | null = null;
  private generation = 0;
  private current: AuthorizedView | null = null;
  private activeId: string | null = null;
  private busy = false;
  private disposed = false;
  private suspended = false;
  private mode: string | null = null;

  constructor(private readonly descriptors: readonly PresentationDescriptor[],
              private readonly loaders: Loaders,
              private readonly layout: string,
              private readonly surface: string,
              private readonly send: (command: ActivityCommand) => Promise<CommandReceipt>,
              private readonly navigation: (action: HostNavigation) => void,
              private readonly requestId: () => string,
              private readonly locale = "ru",
              private readonly onMode: (mode: string | null) => void = () => {}) {}

  private compatible(descriptor: PresentationDescriptor): boolean {
    return descriptor.host_contract_version === 1 && descriptor.layout_profiles.includes(this.layout)
      && descriptor.scene_surfaces.includes(this.surface)
      && Object.prototype.hasOwnProperty.call(this.loaders, descriptor.loader_key);
  }

  available(): readonly PresentationDescriptor[] {
    return this.descriptors.filter(d => this.compatible(d));
  }

  private context(view: AuthorizedView): PresentationContext {
    const generation = this.generation;
    return { view, locale: this.locale, surface: this.surface, layout: this.layout,
      submit: input => this.submit(input, generation),
      navigate: action => {
        if (generation !== this.generation || this.disposed || !this.mounted || !this.current) return;
        if (this.current.lifecycle !== "completed" && this.current.lifecycle !== "abandoned" && this.current.lifecycle !== "archived") return;
        this.navigation(action);
      } };
  }

  private async submit(input: Input, generation: number): Promise<CommandReceipt> {
    const view = this.current;
    if (this.disposed || !this.mounted || this.busy || this.suspended || generation !== this.generation || !view ||
        (view.role !== "player" && view.role !== "game_master") || view.lifecycle !== "running" || !view.controller_generation ||
        !view.actions.some(action => action.action === input.action)) throw new Error("ACTION_UNAVAILABLE");
    this.busy = true;
    try {
      return await this.send({ request_id: this.requestId(), activity_id: view.activity_id,
        expected_revision: view.revision, controller_generation: view.controller_generation,
        module: view.module, action: input.action, payload: input.payload });
    } finally { this.busy = false; }
  }

  /** Called only with freshly authorized projections. Stale revisions are ignored. */
  accept(view: AuthorizedView): boolean {
    if (this.disposed || this.activeId !== view.activity_id || view.module.contract_version !== 1) return false;
    if (this.current && (view.revision < this.current.revision ||
        view.module.module_id !== this.current.module.module_id ||
        view.module.module_version !== this.current.module.module_version ||
        view.module.state_schema_version !== this.current.module.state_schema_version ||
        view.module.rules_schema_version !== this.current.module.rules_schema_version)) return false;
    const changedAuthority = this.current && (view.role !== this.current.role ||
      view.controller_generation !== this.current.controller_generation || view.viewer_seat_id !== this.current.viewer_seat_id);
    const priorMode = this.mode;
    this.current = view;
    if (changedAuthority && priorMode) {
      // Destroy the previous private surface before showing a changed audience.
      void this.select(priorMode);
    } else {
      try { this.mounted?.update(this.context(view)); }
      catch {
        this.detach(); this.mode = null; this.onMode(null);
        if (priorMode && priorMode !== "classic_2d") void this.select("classic_2d");
      }
    }
    return true;
  }

  /** Explicitly bind a session after a new authorization, never via an untrusted event. */
  bind(view: AuthorizedView): void {
    if (this.disposed) throw new Error("DISPOSED");
    if (view.module.contract_version !== 1) throw new Error("INCOMPATIBLE_MODULE");
    this.detach(); this.activeId = view.activity_id; this.mode = null; this.current = view; this.onMode(null);
  }

  private detach(): void {
    ++this.generation;
    const old = this.mounted; this.mounted = null;
    try { old?.dispose(); } catch { /* A failed renderer cannot retain host authority. */ }
  }

  async select(modeId: string): Promise<string | null> {
    if (this.disposed || !this.current) return null;
    const choices = this.available();
    const preferred = choices.find(item => item.mode_id === modeId);
    const fallback = choices.find(item => item.mode_id === "classic_2d");
    const candidates = Array.from(new Set([preferred, fallback].filter((v): v is PresentationDescriptor => v !== undefined)));
    this.detach(); this.mode = null; this.onMode(null);
    let generation = this.generation;
    for (const descriptor of candidates) {
      if (this.disposed || generation !== this.generation || !this.current) return null;
      let instance: Presentation | null = null;
      try {
        const factory = await this.loaders[descriptor.loader_key]();
        if (this.disposed || generation !== this.generation || !this.current) return null;
        instance = factory(this.context(this.current));
        if (this.suspended) instance.suspend();
        this.mounted = instance; this.mode = descriptor.mode_id; this.onMode(this.mode);
        return this.mode;
      } catch {
        try { instance?.dispose(); } catch { /* Local renderer cleanup only. */ }
        if (this.disposed || generation !== this.generation) return null;
        generation = ++this.generation;
      }
    }
    return null;
  }

  suspend(): void { this.suspended = true; try { this.mounted?.suspend(); } catch { this.detach(); this.mode = null; this.onMode(null); } }
  resume(): void { this.suspended = false; try { this.mounted?.resume(); } catch { this.detach(); this.mode = null; this.onMode(null); } }
  /** Disconnect/revocation clears private projections and invalidates old callbacks. */
  clear(): void { this.detach(); this.current = null; this.activeId = null; this.mode = null; this.onMode(null); }
  dispose(): void { this.clear(); this.disposed = true; }
}
