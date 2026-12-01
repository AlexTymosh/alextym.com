import { createTranslator, type MessageKey } from "../i18n/messages";
import { RoomRequestError } from "../rooms/client";
export const t = createTranslator("ru");
export function command() { return { request_id: crypto.randomUUID() }; }
export function label(id: string, name: string) { return name || t("social.person", {id: id.slice(0, 6)}); }
export function failure(cause: unknown) {
  if (cause instanceof RoomRequestError) {
    const code = cause.code;
    const keys = new Set(["AUTH_REQUIRED", "ACCESS_DENIED", "ROOM_NOT_FOUND", "WAIT_CAPACITY", "OTHER_MEETING", "TAB_LIMIT", "REALTIME_BUSY", "REALTIME_DISABLED", "JOIN_MEETING_REQUIRED", "NOTIFICATION_CONSENT", "RATE_LIMIT", "CHAT_LIMIT", "CURSOR_EXPIRED", "PROFILE_NOT_FOUND", "FRIEND_LIMIT", "FRIEND_STATE", "PROPOSAL_INVALID", "PROPOSAL_LIMIT", "INBOX_LIMIT", "DIRECTORY_LIMIT", "INVITE_INVALID", "INVITE_LIMIT", "MEMBERSHIP_LIMIT", "EVENT_TIME", "EVENT_LIMIT", "EVENT_NOT_FOUND", "EVENT_CLOSED", "PLACE_NOT_FOUND", "PLACE_LIMIT", "PLACE_FEED_LIMIT", "CAPACITY_OCCUPIED", "PLACE_CYCLE", "ASSISTANT_BUSY", "ASSISTANT_CONTEXT_LIMIT"]);
    for (const key of ["INVALID_REQUEST", "STALE_VERSION", "ACTIVITY_NOT_FOUND", "ACTIVITY_UNAVAILABLE", "ACTIVITY_SLOT_OCCUPIED", "LOBBY_NOT_CONFIGURED", "LOBBY_NOT_FOUND", "PLAYERS_NOT_READY", "RETRY_REALTIME", "INVALID_ROSTER", "LOBBY_PROMOTING", "MODULE_VERSION_UNAVAILABLE", "ACTIVITY_RUNTIME_FENCED", "REALTIME_REVOKED"]) keys.add(key);
    if (keys.has(code)) return t(`error.${code}` as MessageKey);
    if (cause.status === 422) return t("error.INVALID_REQUEST");
    if (cause.status === 409) return t("error.STALE_VERSION");
  }
  return t("error.UNAVAILABLE");
}
