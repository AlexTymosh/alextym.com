"use client";

import { useRef, useState } from "react";
import { ownerCycle } from "../lib/portfolio-lab/storage-cycle";
import { useStorageLocale } from "./storage-locale";

export default function StoragePreparedCycle({ storageOrigin }: { storageOrigin: string }) {
  const { t } = useStorageLocale();
  const lock = useRef(false);
  const [asset, setAsset] = useState("");
  const [state, setState] = useState<"idle" | "waiting" | "running" | "done" | "failed">("idle");

  async function run() {
    if (lock.current) return;
    lock.current = true;
    setState("running");
    let attempted = false;
    try {
      await ownerCycle(storageOrigin, window.location.origin, id => {
        attempted = true;
        setAsset(id);
      });
      setState("done");
    } catch {
      if (!attempted) lock.current = false;
      setState(attempted ? "failed" : "waiting");
    }
  }

  return <section>
    <p>{t("One synthetic image. This checks upload, retrieval, deletion and internal usage. No personal photos.")}</p>
    <button data-testid="storage-synthetic-run" type="button" disabled={state !== "idle" && state !== "waiting"} onClick={() => void run()}>
      {t("Run one synthetic test")}
    </button>
    {asset && <p>{t("Asset ID")} <code>{asset}</code></p>}
    <p role="status" data-testid="storage-synthetic-state" data-state={state}>{state === "done" ? t("Image verified and deleted. Diagnostic stopped. Billing is checked separately.") :
      state === "failed" ? t("Outcome uncertain. Do not repeat. Keep the asset ID for inspection.") :
      state === "waiting" ? t("Window unavailable. No upload was attempted.") :
      state === "running" ? t("Checking storage…") : t("No live request sent.")}</p>
  </section>;
}
