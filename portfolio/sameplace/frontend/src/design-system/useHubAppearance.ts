"use client";
import { useEffect, useRef, useState } from "react";
import { roomRequest } from "../rooms/client";
import { acceptAppearance, defaultHubAppearance, normalizeAppearanceRecord, type AppearanceRecord, type HubAppearance } from "./hub-theme";
const prefix = "sameplace:hub-appearance:v2:";
const fallback: AppearanceRecord = { ...defaultHubAppearance, revision: 0 };
type State = { legacy?: HubAppearance; uid: string; record: AppearanceRecord; ready: boolean; pending: boolean; failed: boolean };
function readCache(uid: string): AppearanceRecord {
  try { return normalizeAppearanceRecord(JSON.parse(localStorage.getItem(prefix + encodeURIComponent(uid)) ?? "null")); }
  catch { return fallback; }
}
function readLegacy(): HubAppearance | undefined {
  try {
    const raw = localStorage.getItem("sameplace:hub-appearance:v1");
    return raw ? normalizeAppearanceRecord(JSON.parse(raw)) : undefined;
  } catch { return undefined; }
}
function cache(uid: string, record: AppearanceRecord) {
  try { localStorage.setItem(prefix + encodeURIComponent(uid), JSON.stringify(record)); } catch { /* optional cache */ }
}
/** Account snapshot is reused; no additional reads, polling or room-theme mutation. */
export function useHubAppearance(uid: string | undefined, remote: AppearanceRecord | undefined, loaded: boolean) {
  const [state, setState] = useState<State | null>(null);
  const requests = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      if (!uid) { setState(null); return; }
      const initial = loaded ? normalizeAppearanceRecord(remote) : readCache(uid);
      const legacy = readLegacy();
      const pending = requests.current.has(uid);
      setState(old => {
        if (old?.uid !== uid) return { uid, legacy, record: initial, ready: loaded, pending, failed: false };
        if (!loaded || old.pending) return old;
        return { ...old, record: old.ready ? acceptAppearance(old.record, initial) : initial, ready: true };
      });
    });
    return () => { live = false; };
  }, [uid, remote, loaded]);
  useEffect(() => {
    if (state?.uid === uid && state?.ready) cache(state.uid, state.record);
  }, [state, uid]);
  const current = state?.uid === uid ? state : null;
  async function chooseAppearance(value: HubAppearance) {
    if (!uid || !loaded || !current?.ready || requests.current.has(uid)) return;
    requests.current.add(uid);
    setState(old => old?.uid === uid ? { ...old, pending: true, failed: false } : old);
    try {
      const result = await roomRequest<{ appearance: AppearanceRecord; conflict: boolean }>("social/appearance", { ...value, revision: current.record.revision, account_uid: uid });
      const confirmed = normalizeAppearanceRecord(result.appearance);
      setState(old => old?.uid === uid ? { ...old, record: acceptAppearance(old.record, confirmed), pending: false, failed: result.conflict } : old);
    } catch {
      setState(old => old?.uid === uid ? { ...old, pending: false, failed: true } : old);
    } finally { requests.current.delete(uid); }
  }
  return { appearance: current?.record ?? fallback, chooseAppearance, appearanceDisabled: !loaded || !current?.ready || current.pending, appearanceFailed: current?.failed ?? false, legacyAppearance: current?.record.revision === 0 ? current.legacy : undefined };
}
