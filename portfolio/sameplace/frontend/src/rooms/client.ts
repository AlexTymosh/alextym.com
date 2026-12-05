import { ROOM_ROOT } from "../room-transport";
import type {RoomActivities} from "../activities/Catalogue";
export class RoomRequestError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfterSeconds = 0, public readonly requestId = "") { super(code); Object.setPrototypeOf(this, RoomRequestError.prototype); }
}
export async function roomRequest<T>(path: string, payload?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${ROOM_ROOT}/api/${path}`, {
    method: payload === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal,
    ...(payload === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
  });
  const data = await response.json().catch(() => null);
  const retry = Number(response.headers.get("Retry-After"));
  const requestId = response.headers.get("X-Request-ID") ?? "";
  if (!response.ok || !data) throw new RoomRequestError(response.status, typeof data?.detail === "string" ? data.detail : response.status === 422 ? "INVALID_REQUEST" : "UNAVAILABLE", Number.isFinite(retry) ? Math.max(0, Math.min(600, retry)) : 0, /^[A-Za-z0-9_-]{1,80}$/.test(requestId) ? requestId : "");
  return data as T;
}
export type Role = "designer" | "moderator" | "dj" | "organizer" | "inviter";
export const ROLES: Role[] = ["designer", "moderator", "dj", "organizer", "inviter"];
export type Interior = "apartment" | "garage" | "beach" | "kindergarten_boat" | "card_club" | "window_house" | "memory_wall" | "memory_wall_v11" | "gazebo_v19" | "art_gallery" | "bar_counter" | "matrix" | "cars" | "umbrellas" | "gaming_club" | "film_strip";
export const INTERIORS: Interior[] = ["window_house", "gazebo_v19", "memory_wall_v11", "memory_wall", "art_gallery", "bar_counter", "matrix", "cars", "umbrellas", "gaming_club", "film_strip"];
export type RoomPerson = { public_id: string; display_name: string; photo_url?: string | null; uid?: string };
export type RoomSummary = { place_id?:string|null; can_design?: boolean; can_accept_transfer?:boolean; architects?: string[]; interior?: Interior; people?: { public_id: string; nickname: string; avatar: string }[]; id: string; slug: string; name: string; capacity: number; status: "active" | "archived"; version: number; is_owner: boolean };
export type Room = RoomSummary & { video_preferences?:import("../media/video-policy").RoomVideoPreference; activities?:RoomActivities; interior: Interior; roles: Role[]; can_invite: boolean; can_moderate: boolean; members?: { uid: string; roles: Role[]; status: string; owner: boolean }[]; invites?: { id: string; expires_at_ms: number; status: string }[]; transfer?: { id: string; target: string; expires_at_ms: number }; invitation_token?: string };
export type Limits = { storage_rooms: number; active_rooms: number; active_participants: number; capacity_ceiling: number };
export type Identity = { uid: string; can_create: boolean; platform_owner: boolean; limits: Limits };
export type Catalogue = { rooms: RoomSummary[]; uid: string; can_create: boolean; platform_owner: boolean };
