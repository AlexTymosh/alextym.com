// Executable M01 contract model. Not imported by the production application.
export const LEGACY_LAYOUT = 1;
export const MUSIC_LAYOUT = 2;
const layoutRoles = {1: ['voice', 'camera'], 2: ['voice', 'camera', 'music']};
const opaque = /^[a-f0-9]{32}$/;
const location = /^(lounge|table|gossip|[a-f0-9]{32})$/;
const midPattern = /^[A-Za-z0-9_-]{1,32}$/;
const int = v => Number.isSafeInteger(v) && v >= 0;
const id = v => typeof v === 'string' && opaque.test(v);
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

// Missing capability means legacy; an unsupported explicit version fails closed.
// Media scope protocol 2 remains independent from this negotiated pair layout.
export function negotiateLayout(enabled, left, right) {
  const a = left === undefined ? LEGACY_LAYOUT : left;
  const b = right === undefined ? LEGACY_LAYOUT : right;
  if (![LEGACY_LAYOUT, MUSIC_LAYOUT].includes(a) || ![LEGACY_LAYOUT, MUSIC_LAYOUT].includes(b)) return null;
  return enabled === true && a === MUSIC_LAYOUT && b === MUSIC_LAYOUT ? MUSIC_LAYOUT : LEGACY_LAYOUT;
}

// Input is the actual ordered transceiver list AFTER SDP negotiation, not a
// remote peer's arbitrary label. Missing/extra/duplicate MID is rejected.
export function roleMap(layout, transceivers) {
  if (![LEGACY_LAYOUT, MUSIC_LAYOUT].includes(layout) || !Array.isArray(transceivers)) return null;
  const roles = layoutRoles[layout];
  if (transceivers.length !== roles.length) return null;
  const mids = new Set();
  const result = new Map();
  for (let i = 0; i < roles.length; i++) {
    const t = transceivers[i];
    const expected = roles[i] === 'camera' ? 'video' : 'audio';
    if (!exact(t, ['mid', 'kind']) || typeof t.mid !== 'string' || !midPattern.test(t.mid) || mids.has(t.mid) || t.kind !== expected) return null;
    mids.add(t.mid);
    result.set(roles[i], t.mid);
  }
  return result;
}

const proofKeys = ['meeting_id', 'location_id', 'connection_id', 'membership_id', 'publisher_generation', 'playback_epoch'];
export function matchesPublisherProof(expected, supplied) {
  if (!exact(expected, proofKeys) || !exact(supplied, proofKeys)) return false;
  if (!['meeting_id', 'connection_id', 'membership_id', 'publisher_generation'].every(k => id(expected[k]))) return false;
  if (typeof expected.location_id !== 'string' || !location.test(expected.location_id) || !int(expected.playback_epoch)) return false;
  return proofKeys.every(k => expected[k] === supplied[k]);
}

export function recoveryDecision({now, deadline, current, returned, authorized, explicitLeave, superseded}) {
  if (!int(now) || !int(deadline) || superseded) return 'cancel';
  if (!authorized || explicitLeave || now >= deadline) return 'fallback';
  return matchesPublisherProof(current, returned) ? 'resume' : 'wait';
}

export const CATALOGUE_LIMITS = Object.freeze({tracks: 500, playlists: 20, page: 50, title: 256, artist: 128, bytes: 262144});
// Candidate bounded projection: opaque identifiers, escaped plain text only.
// Actual catalogue must be committed atomically with total byte accounting.
export function validTrack(value) {
  return exact(value, ['track_id', 'title', 'artist', 'duration_ms']) && id(value.track_id) &&
    typeof value.title === 'string' && value.title.trim().length > 0 && value.title.length <= CATALOGUE_LIMITS.title &&
    (value.artist === null || (typeof value.artist === 'string' && value.artist.length <= CATALOGUE_LIMITS.artist)) &&
    !/[\x00-\x1f\x7f]/.test(value.title) && (value.artist === null || !/[\x00-\x1f\x7f]/.test(value.artist)) &&
    (value.duration_ms === null || (int(value.duration_ms) && value.duration_ms > 0 && value.duration_ms <= 3600000));
}
