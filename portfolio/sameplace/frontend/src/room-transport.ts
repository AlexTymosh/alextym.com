export const ROOM_ROOT = "/portfolio/sameplace";
// Private Alpha: built-in games remain available, hosted authoring is dormant.
export const OLIGARCH_AUTHORING_ENABLED: boolean = false;
const slug = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const actions = new Set(["update", "design", "archive", "restore", "roles", "block", "remove", "unblock", "invite", "revoke_invite", "propose_transfer", "cancel_transfer", "accept_transfer"]);
export function roomOperation(method: string, parts: string[], authoringEnabled = OLIGARCH_AUTHORING_ENABLED): string | null {
  if (method === "POST" && parts.length === 2 && parts[0] === "activity" && parts[1] === "unfinished") return parts.join("/");
  if (method === "GET" && parts.length === 2 && parts[0] === "activities" && parts[1] === "catalogue") return parts.join("/");
  if (method === "GET" && parts.length === 1 && ["identity", "rooms"].includes(parts[0])) return parts[0];
  if (method === "POST" && parts.length === 1 && ["rooms", "redeem"].includes(parts[0])) return parts[0];
  if ((method === "GET" || method === "POST") && parts.length === 2 && parts[0] === "admin" && parts[1] === "radio_stations") return parts.join("/");
  if (method === "POST" && parts.length === 2 && parts[0] === "admin" && ["approval", "limits", "activity_catalogue", "activity_licence", "captains_match", "captains_stop"].includes(parts[1])) return parts.join("/");
  if (parts[0] === "places") {
    if (method === "GET" && parts.length === 1) return "places";
    if (method === "POST" && parts.length === 2 && ["create","member","links","feed","post","delete"].includes(parts[1])) return parts.join("/");
    return null;
  }
  if (parts[0] === "calendar" && parts.length === 2) {
    if (method === "GET" && parts[1] === "events") return parts.join("/");
    if (method === "POST" && ["create", "answer", "cancel"].includes(parts[1])) return parts.join("/");
    return null;
  }
  if (parts[0] === "social" && parts.length === 2) {
    if (parts[1] === "skills" && (method === "GET" || method === "POST")) return parts.join("/");
    if (method === "GET" && ["me", "catalogue", "invitations"].includes(parts[1])) return parts.join("/");
    if (method === "POST" && ["profile", "appearance", "friend", "read_notice", "search", "invite_answer", "contact", "contact_rooms", "creator_request", "room_groups"].includes(parts[1])) return parts.join("/");
    return null;
  }
  if (parts[0] !== "rooms" || !slug.test(parts[1] ?? "")) return null;
  if (method === "GET" && parts.length === 2) return parts.join("/");
  if (authoringEnabled && method === "POST" && parts.length === 4 && parts[2] === "oligarch" && ["list", "seed", "read", "validate", "save"].includes(parts[3])) return parts.join("/");
  if (method === "POST" && parts.length === 4 && parts[2] === "activity" && ["create", "intent", "command", "view", "list", "lobby", "space", "catalogue", "status", "result", "presentations", "template_list", "template_create", "template_revise", "template_read"].includes(parts[3])) return parts.join("/");
  if (method === "GET" && parts.length === 3 && ["chat", "recipients", "decor", "people_profiles"].includes(parts[2])) return parts.join("/");
  if (method === "POST" && parts.length === 3 && (actions.has(parts[2]) || ["favourite", "ping", "ticket", "invite_friend", "assistant", "assistant_consent", "book", "place", "video_preferences"].includes(parts[2]))) return parts.join("/");
  if (method === "POST" && parts.length === 4 && parts[2] === "decor" && ["publish", "save_template", "delete_template", "music", "local_music_page", "local_music", "local_music_v2_page", "local_music_v2"].includes(parts[3])) return parts.join("/");
  if (method === "POST" && parts.length === 4 && ((parts[2] === "chat" && ["page", "send", "hide", "cleanup", "local_page", "local_send", "local_hide"].includes(parts[3])) || (parts[2] === "location" && ["propose", "answer", "cancel", "move", "recover_gossip"].includes(parts[3])))) return parts.join("/");
  return null;
}
export function validRoomSlug(value: string): boolean { return slug.test(value); }
export function validInviteToken(value: string): boolean { return /^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(value); }

/** Dedicated data-only package writes; all existing API limits stay unchanged. */
export function roomJsonLimit(path: string | null, authoringEnabled = OLIGARCH_AUTHORING_ENABLED): number {
  const parts=path?.split("/")??[];
  if(parts.length===4&&parts[0]==="rooms"&&slug.test(parts[1])&&parts[2]==="decor"&&parts[3]==="local_music_v2")return 36*1024;
  return authoringEnabled&&parts.length===4&&parts[0]==="rooms"&&slug.test(parts[1])&&parts[2]==="oligarch"&&["validate","save"].includes(parts[3])?2*128*1024+4096:16384;
}
