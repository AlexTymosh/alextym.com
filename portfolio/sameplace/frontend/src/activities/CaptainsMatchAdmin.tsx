"use client";

import {useState} from "react";
import {PlatformButton, PlatformField, PlatformInput, PlatformState} from "../design-system/PlatformPrimitives";
import styles from "../design-system/platform.module.css";
import {roomRequest, RoomRequestError} from "../rooms/client";
import {command, failure, t} from "../social/helpers";

type Match = {activity_id: string; epoch: string};
type Target = Match & {slug: string; request_id: string};

export function CaptainsMatchAdmin() {
  const [slug, setSlug] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);

  function reset() {
    setTarget(null);
    setError("");
    setStopped(false);
  }

  async function find() {
    if (busy || !slug.trim()) return;
    reset();
    setBusy(true);
    try {
      const room = slug.trim();
      const {activity_id, epoch} = await roomRequest<Match>("admin/captains_match", {slug: room});
      setTarget({slug: room, activity_id, epoch, ...command()});
    } catch (cause) {
      setError(cause instanceof RoomRequestError && cause.status === 404
        ? t("captains_admin.not_found") : failure(cause));
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (busy || !target || !window.confirm(t("captains_admin.confirm", {
      slug: target.slug, id: target.activity_id.slice(0, 8),
    }))) return;
    setBusy(true);
    setError("");
    try {
      const result = await roomRequest<{stopped: boolean}>("admin/captains_stop", target);
      if (result.stopped !== true) throw new Error("INVALID_RESPONSE");
      setTarget(null);
      setStopped(true);
    } catch (cause) {
      if (cause instanceof RoomRequestError && cause.status < 500 && cause.status !== 429) {
        setTarget(null);
        setError(cause.status === 409 ? t("captains_admin.changed") : failure(cause));
      } else {
        // An ambiguous response must retry the same command, even after a rematch.
        setError(t("captains_admin.retry"));
      }
    } finally {
      setBusy(false);
    }
  }

  return <section className={styles.experiencePanel}>
    <h3>{t("captains_admin.title")}</h3>
    <p>{t("captains_admin.hint")}</p>
    <PlatformField label={t("room.slug")}>
      <PlatformInput value={slug} maxLength={48} disabled={busy}
        onChange={e => {reset(); setSlug(e.target.value);}}/>
    </PlatformField>
    <div className={styles.experienceActions}>
      <PlatformButton disabled={busy || !slug.trim()} onClick={() => void find()}>
        {t("captains_admin.find")}
      </PlatformButton>
      {target && <PlatformButton disabled={busy} onClick={() => void stop()}>
        {t("captains_admin.stop", {id: target.activity_id.slice(0, 8)})}
      </PlatformButton>}
    </div>
    {busy && <PlatformState kind="loading">{t("room.loading")}</PlatformState>}
    {error && <PlatformState kind="error">{error}</PlatformState>}
    {stopped && <PlatformState kind="success">{t("captains_admin.stopped")}</PlatformState>}
  </section>;
}
