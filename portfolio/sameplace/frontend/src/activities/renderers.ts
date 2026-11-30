import type { Loaders, Presentation, PresentationContext } from "./presentation";

/** Static reviewed entrypoints. New games add their own loader here, not a URL from the server. */
export function roomLoaders(root: HTMLElement, unavailable: string, actionLabel: (name: string)=>string = name=>name, label: (key:string)=>string = key=>key): Loaders {
  // This renderer is appropriate only for modules explicitly registering generic_2d:
  // their actions must accept an empty payload. Real games own their input surfaces.
  return {generic_2d: async () => context => generic2D(root, context, unavailable, actionLabel),
    preferans_classic: async () => { const {preferans2D}=await import("./preferans-renderer"); return context=>preferans2D(root,context,unavailable,label); }};
}

export function generic2D(root: HTMLElement, initial: PresentationContext, unavailable: string, actionLabel: (name: string)=>string = name=>name): Presentation {
  const doc = root.ownerDocument;
  const shell = doc.createElement("section");
  const output = doc.createElement("pre");
  const controls = doc.createElement("div");
  const error = doc.createElement("p");
  error.setAttribute("role", "alert");
  shell.append(output, controls, error);
  root.append(shell);
  let disposed = false, suspended = false, busy = false;
  let context = initial;
  function draw() {
    if (disposed) return;
    // Text-only projection; no markup interpretation, dynamic scripts or raw durable state.
    output.textContent = JSON.stringify(context.view.view, null, 2);
    controls.replaceChildren();
    for (const action of context.view.actions) {
      const button = doc.createElement("button");
      button.type = "button";
      button.textContent = actionLabel(action.action);
      button.disabled = suspended || busy;
      const current = context;
      button.addEventListener("click", () => {
        if (disposed || suspended || busy || context !== current) return;
        busy = true; error.textContent = ""; draw();
        void current.submit({action: action.action, payload: {}}).catch(() => {
          if (!disposed) error.textContent = unavailable;
        }).finally(() => {busy = false; draw();});
      });
      controls.append(button);
    }
  }
  draw();
  return {
    update(next) { context = next; error.textContent = ""; draw(); },
    suspend() { suspended = true; shell.hidden = true; draw(); },
    resume() { suspended = false; shell.hidden = false; draw(); },
    dispose() { if (!disposed) { disposed = true; controls.replaceChildren(); output.textContent = ""; error.textContent = ""; shell.remove(); } },
  };
}
