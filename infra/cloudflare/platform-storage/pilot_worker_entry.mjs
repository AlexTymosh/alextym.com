// Real workerd entrypoint. Keep constants and portable adapters out of
// its export surface: workerd interprets named exports as entrypoints.
// The review-only configuration is disabled; no R2 binding lives here.
import { DurableObject } from "cloudflare:workers";
import worker, { PilotAdmissionObject as AdmissionAdapter } from "./pilot_worker.mjs";

export default worker;

export class PilotAdmissionObject extends DurableObject {
  #adapter;

  constructor(ctx, env) {
    super(ctx, env);
    this.#adapter = new AdmissionAdapter(ctx, env);
  }

  fetch(request) {
    return this.#adapter.fetch(request);
  }
}
