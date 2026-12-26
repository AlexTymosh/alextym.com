import { DurableObject } from "cloudflare:workers";
import worker, { ManagedObjectAdapter } from "./managed_worker.mjs";
export default worker;
export class ManagedStorageObject extends DurableObject {
  #adapter;
  constructor(ctx, env) {
    super(ctx, env);
    this.#adapter = new ManagedObjectAdapter(ctx, env);
  }
  fetch(request) { return this.#adapter.fetch(request); }
}
