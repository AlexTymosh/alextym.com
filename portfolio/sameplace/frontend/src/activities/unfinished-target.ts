/** A navigation hint only: never grants access or sends a mutation by itself. */
export type UnfinishedTarget = { spaceId: string; binding: string };
const opaque = (value: string) => /^[a-f0-9]{32}$/.test(value);
export function unfinishedHash(spaceId: string, activityId: string | null): string | null {
  if (!opaque(spaceId) || (activityId !== null && !opaque(activityId))) return null;
  return `#unfinished=${spaceId}:${activityId ?? "unbound"}`;
}
export function parseUnfinishedHash(hash: string): UnfinishedTarget | null {
  const match = /^#unfinished=([a-f0-9]{32}):([a-f0-9]{32}|unbound)$/.exec(hash);
  return match ? { spaceId: match[1], binding: match[2] } : null;
}
export function matchesUnfinishedTarget(target: UnfinishedTarget, row: {id: string; activity_id: string | null}): boolean {
  return target.spaceId === row.id && target.binding === (row.activity_id ?? "unbound");
}
export function canUseUnfinishedTarget(row: {phase: string; can_enter: boolean}): boolean {
  return row.can_enter && ["configuring", "ready", "running", "paused", "final_review"].includes(row.phase);
}
