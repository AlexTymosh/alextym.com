"use client";

import { useRef, useState } from "react";
import { retrievePortrait, storageOriginForSite } from "../lib/portfolio-lab/storage-direct-delivery";

type Usage = { usage: Record<string, number>; stop: Record<string, number>; stopped: boolean; expires_ms: number };
const metrics = [
  ["r2_bytes", "Reserved bytes"], ["r2_a", "Reserved Class A"], ["r2_b", "Reserved Class B"], ["calls", "Admitted requests"],
] as const;

export default function StorageOwnerPilot({ storageOrigin }: { storageOrigin: string }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [asset, setAsset] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const running = useRef(false);

  async function operation(op: string) {
    if (running.current || stopped) return;
    if (!storageOriginForSite(window.location.origin, storageOrigin)) {
      setStatus("Storage is not available on this site origin."); return;
    }
    if ((op === "delete" || op === "stop") && !window.confirm(op === "stop" ? "Stop storage for this release? Restart requires review." : "Revoke and delete this asset?")) return;
    if (op === "upload" && (!file || file.size > 4 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setStatus("Choose a JPEG, PNG or WebP file of at most 4 MiB."); return;
    }
    running.current = true;
    setBusy(true);
    setStatus("");
    const params = new URLSearchParams({ op, asset });
    if (op === "read") params.set("variant", "portrait");
    const requestId = op === "upload" ? crypto.randomUUID() : "";
    if (requestId) setAsset(requestId);
    try {
      const response = await fetch("/settings/storage/operation?" + params, {
        method: "POST", cache: "no-store",
        ...(op === "upload" && file ? { body: file, headers: { "Content-Type": file.type, "Idempotency-Key": requestId } } : {}),
      });
      if (!response.ok) throw new Error(String(response.status));
      if (op === "read") {
        const url = URL.createObjectURL(await retrievePortrait(storageOrigin, window.location.origin, await response.json()));
        const link = document.createElement("a");
        link.href = url; link.download = "storage-portrait.webp"; link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Image retrieved.");
      } else {
        const data = await response.json();
        if (op === "usage") {
          setUsage(data as Usage); setStopped(data.stopped === true);
          setStatus("Internal reservations refreshed; not provider billing.");
        } else if (op === "stop") {
          setStopped(data.stopped === true); setStatus("Stop acknowledged.");
        } else {
          if (typeof data.asset_id === "string") setAsset(data.asset_id);
          setStatus("Asset state: " + String(data.state));
        }
      }
    } catch {
      setStatus("Request failed or outcome unknown. Do not repeat automatically. For retrieval, verify the protected storage session. For an upload, retain the asset ID and check its state.");
    } finally {
      running.current = false; setBusy(false);
    }
  }

  return <section aria-label="Managed storage Owner pilot">
    <h3>Owner pilot</h3>
    <p>Finite reviewed release. Each operation spends a reserved ticket. No automatic refresh, retry or avatar replacement.
      Uploads are checked and re-encoded on the server; portraits are retrieved directly from protected storage.</p>
    <button type="button" disabled={busy || stopped} onClick={() => {
      const origin = storageOriginForSite(window.location.origin, storageOrigin);
      if (origin) window.open(origin + "/v2/session", "_blank", "noopener,noreferrer");
      else setStatus("Storage is not available on this site origin.");
    }}>Sign in to protected storage</button>{" "}
    <button type="button" disabled={busy || stopped} onClick={() => void operation("usage")}>Refresh internal usage</button>{" "}
    <button type="button" disabled={busy || stopped} onClick={() => void operation("stop")}>Emergency stop</button>
    {usage && <dl>{metrics.map(([key, label]) => <div key={key}>
      <dt>{label}</dt><dd>{usage.usage[key] ?? "Unknown"} / {usage.stop[key] ?? "Unknown"}</dd>
    </div>)}<div><dt>Lease expires</dt><dd>{new Date(usage.expires_ms).toLocaleString()}</dd></div></dl>}
    <label>Image <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || stopped} onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>{" "}
    <button type="button" disabled={busy || stopped || !file} onClick={() => void operation("upload")}>Upload private image</button>
    <p><label>Asset ID <input value={asset} onChange={event => setAsset(event.target.value)} disabled={busy || stopped}/></label></p>
    <button type="button" disabled={busy || stopped || !asset} onClick={() => void operation("status")}>Check state</button>{" "}
    <button type="button" disabled={busy || stopped || !asset} onClick={() => void operation("read")}>Retrieve portrait</button>{" "}
    <button type="button" disabled={busy || stopped || !asset} onClick={() => void operation("delete")}>Delete</button>
    <p role="status">{status || (stopped ? "Stopped" : "No live request sent.")}</p>
  </section>;
}
