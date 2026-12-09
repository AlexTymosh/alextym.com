/** Room SDK: viewer-scoped media authorization, separate from the scene. */
export const MEDIA_SCOPE_PROTOCOL = 2;
export type ScopeFence = {
  meetingId: string;
  locationId: string;
  revision: number;
  peers: ReadonlySet<string>;
};
const opaque = /^[a-f0-9]{32}$/;
export function readScopeFence(value: unknown, meetingId: string, revision: number): ScopeFence | null {
  if (!value || typeof value !== "object" || !opaque.test(meetingId) || !Number.isSafeInteger(revision) || revision < 0) return null;
  const scope = value as {protocol?:unknown;location_id?:unknown;revision?:unknown;peers?:unknown};
  if (scope.protocol !== MEDIA_SCOPE_PROTOCOL || scope.revision !== revision || typeof scope.location_id !== "string" ||
      (!["lounge","table","gossip"].includes(scope.location_id) && !opaque.test(scope.location_id)) || !Array.isArray(scope.peers) ||
      scope.peers.length > 9 || !scope.peers.every(p => typeof p === "string" && opaque.test(p)) || new Set(scope.peers).size !== scope.peers.length) return null;
  return {meetingId,locationId:scope.location_id,revision,peers:new Set<string>(scope.peers)};
}
export function acceptsMediaState(fence: ScopeFence | null, state: {meeting_id:string;scope_revision?:number;mode:string;peers:readonly {id:string}[]}): boolean {
  return !!fence && state.meeting_id === fence.meetingId && state.scope_revision === fence.revision && state.mode === "location" && state.peers.every(p => fence.peers.has(p.id));
}
/** A child ID is never a legacy table marker. */
export function captureScope(fence: ScopeFence | null): string {
  if (!fence) return "";
  return opaque.test(fence.locationId) ? `activity:${fence.locationId}` : fence.locationId;
}
/** Synchronous cutover: do not wait for a React render or activity projection. */
export function prunePeers<T>(links: Map<string,T>, allowed: ReadonlySet<string>, close: (id:string,link:T)=>void): void {
  for (const [id,link] of Array.from(links.entries())) {
    if (!allowed.has(id)) {
      close(id,link);
      links.delete(id);
    }
  }
}
