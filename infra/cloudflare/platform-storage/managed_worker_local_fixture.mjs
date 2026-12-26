// Only imported by the local native acceptance test, never by the deploy entrypoint.
// Workerd cannot emulate jurisdiction. Keep the shared protocol and controller,
// substituting only namespace selection and object identity for the synthetic host.
import { DurableObject } from "cloudflare:workers";
import { createManagedWorker, ManagedObjectAdapter } from "./managed_worker.mjs";
import { NAME } from "./managed_protocol.mjs";
const namespace = env => {
  if (env.PFS_MANAGED_HOST !== "platform-storage-managed.synthetic.workers.dev" ||
      env.PFS_MANAGED_KEY !== "ab".repeat(32)) throw Error("Synthetic fixture only");
  return env.PFS_MANAGED_DO;
};
const matches = (ctx, env) => ctx.id.equals(namespace(env).idFromName(NAME));
export default createManagedWorker(namespace);
export class ManagedStorageObject extends DurableObject {
  #adapter;
  constructor(ctx, env) {
    super(ctx, env);
    this.#adapter = new ManagedObjectAdapter(ctx, env, matches);
  }
  fetch(request) { return this.#adapter.fetch(request); }
}
