"use client";

import { useRef, useState } from "react";
import { syntheticSmokeBytes } from "../lib/portfolio-lab/storage-smoke";
import { retrievePortrait, storageOriginForSite } from "../lib/portfolio-lab/storage-direct-delivery";

import { useStorageLocale } from "./storage-locale";
import { storageAssetState, type StorageMessage } from "../lib/portfolio-lab/storage-language";

type Notice = { message: StorageMessage } | { state: unknown; diagnosticStopped: boolean };
type Usage = { usage: Record<string, number>; stop: Record<string, number>; stopped: boolean; expires_ms: number };
const metrics = [
  ["r2_bytes", "Reserved bytes"], ["r2_a", "Reserved Class A"], ["r2_b", "Reserved Class B"], ["calls", "Admitted requests"],
] as const;

export default function StorageOwnerPilot({ storageOrigin, admin, smoke = false }: { storageOrigin: string; admin: boolean; smoke?: boolean }) {
  const { locale, t } = useStorageLocale();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [asset, setAsset] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [attempted, setAttempted] = useState<ReadonlySet<string>>(new Set());
  const running = useRef(false);
  const unavailable = (op: string) => busy || (stopped && !(smoke && op === "usage")) || (smoke && attempted.has(op));

  async function operation(op: string) {
    if (running.current || unavailable(op)) return;
    if (!storageOriginForSite(window.location.origin, storageOrigin)) {
      setStatus({ message: "Storage is not available on this site origin." }); return;
    }
    if ((op === "delete" || op === "stop") && !window.confirm(t(op === "stop" ? "Stop storage for this release? Restart requires review." : "Revoke and delete this asset?"))) return;
    if (op === "upload" && !smoke && (!file || file.size > 4 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setStatus({ message: "Choose a JPEG, PNG or WebP file of at most 4 MiB." }); return;
    }
    running.current = true;
    if (smoke) setAttempted(old => new Set(Array.from(old).concat(op)));
    setBusy(true);
    setStatus(null);
    const params = new URLSearchParams({ op, asset });
    if (op === "read") params.set("variant", "portrait");
    const requestId = op === "upload" ? crypto.randomUUID() : "";
    if (requestId) setAsset(requestId);
    try {
      const upload = smoke ? new Blob([syntheticSmokeBytes()], { type: "image/png" }) : file;
      const response = await fetch("/settings/storage/operation?" + params, {
        method: "POST", cache: "no-store",
        ...(op === "upload" && upload ? { body: upload, headers: { "Content-Type": upload.type, "Idempotency-Key": requestId } } : {}),
      });
      if (!response.ok) throw new Error(String(response.status));
      if (op === "read") {
        const url = URL.createObjectURL(await retrievePortrait(storageOrigin, window.location.origin, await response.json()));
        const link = document.createElement("a");
        link.href = url; link.download = "storage-portrait.webp"; link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus({ message: "Image retrieved." });
      } else {
        const data = await response.json();
        if (op === "usage") {
          setUsage(data as Usage); setStopped(data.stopped === true);
          setStatus({ message: "Internal reservations refreshed; not provider billing." });
        } else if (op === "stop") {
          setStopped(data.stopped === true); setStatus({ message: "Stop acknowledged." });
        } else {
          if (typeof data.asset_id === "string") setAsset(data.asset_id);
          if (smoke && op === "delete" && data.state === "deleted") setStopped(true);
          setStatus({ state: data.state, diagnosticStopped: smoke && data.state === "deleted" });
        }
      }
    } catch {
      setStatus({ message: "Request failed or outcome unknown. Do not repeat automatically. For an upload, retain the asset ID and check its state." });
    } finally {
      running.current = false; setBusy(false);
    }
  }

  const statusText = status ? ("message" in status ? t(status.message) :
    t(status.diagnosticStopped ? "Asset state: {0} — diagnostic stopped." : "Asset state: {0}", storageAssetState(locale, status.state))) :
    t(stopped ? "Stopped" : "No live request sent.");

  return <section aria-label={t("Managed account storage pilot")}>
    <h3>{t(smoke ? "One synthetic storage test" : "Private account files")}</h3>
    <p>{t(smoke ? "One synthetic image only. Upload, retrieve the portrait, delete, then check internal reservations. No personal files, no retries. Successful deletion stops the diagnostic permanently." : "Finite reviewed release. Each operation spends a reserved ticket. No automatic refresh, retry or avatar replacement. Uploads are checked and re-encoded on the server; portraits are retrieved directly using a temporary permission. No additional sign-in.")}</p>
    {admin && <><button type="button" disabled={unavailable("usage")} onClick={() => void operation("usage")}>{t("Refresh internal usage")}</button>{" "}
    <button type="button" disabled={unavailable("stop")} onClick={() => void operation("stop")}>{t("Emergency stop")}</button></>}
    {usage && <dl>{metrics.map(([key, label]) => <div key={key}>
      <dt>{t(label)}</dt><dd>{usage.usage[key] ?? t("Unknown")} / {usage.stop[key] ?? t("Unknown")}</dd>
    </div>)}<div><dt>{t("Lease expires")}</dt><dd>{new Date(usage.expires_ms).toLocaleString(locale === "ru" ? "ru-RU" : "en-GB")}</dd></div></dl>}
    {!smoke && <><label>{t("Image")} <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || stopped} onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>{" "}</>}
    <button type="button" disabled={unavailable("upload") || (!smoke && !file)} onClick={() => void operation("upload")}>{t(smoke ? "Upload synthetic test image" : "Upload private image")}</button>
    <p><label>{t("Asset ID")} <input value={asset} onChange={event => setAsset(event.target.value)} disabled={busy || stopped}/></label></p>
    <button type="button" disabled={unavailable("status") || !asset} onClick={() => void operation("status")}>{t("Check state")}</button>{" "}
    <button type="button" disabled={unavailable("read") || !asset} onClick={() => void operation("read")}>{t("Retrieve portrait")}</button>{" "}
    <button type="button" disabled={unavailable("delete") || !asset} onClick={() => void operation("delete")}>{t("Delete")}</button>
    <p role="status">{statusText}</p>
  </section>;
}
