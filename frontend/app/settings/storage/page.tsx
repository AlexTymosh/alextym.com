import { notFound, redirect } from "next/navigation";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import { storageOwnerReadiness, storagePilotRole } from "../../../lib/portfolio-lab/storage-owner-readiness";
import styles from "../../../components/settings.module.css";
import { storageOriginForSite } from "../../../lib/portfolio-lab/storage-direct-delivery";
import { storagePilotMode } from "../../../lib/portfolio-lab/storage-smoke";
import StorageOwnerPilot from "../../../components/storage-owner-pilot";

export const dynamic = "force-dynamic";
export const metadata = { title: "File storage", robots: { index: false, follow: false } };

export default async function StorageSettingsPage() {
  if (!isLabEnabled()) notFound();
  const session = await currentLabSession().catch(() => null);
  if (!session) redirect("/sign-in");
  const readiness = storageOwnerReadiness(session.uid, getOwnerUid());

  const storageOrigin = storageOriginForSite(process.env.PFS_SITE_ORIGIN || "", process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN || "");
  const mode = storagePilotMode(process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI, process.env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI);
  const smoke = mode === "smoke";
  const role = storagePilotRole(session.uid, getOwnerUid(), process.env.PFS_MANAGED_ACTORS, smoke);
  const showPilot = mode !== null && storageOrigin !== null && role !== null;
  if (!readiness) {
    if (smoke || !showPilot || !storageOrigin || role !== "member") notFound();
    return <section className={styles.storageSection}>
      <h2>File storage</h2>
      <p className={styles.description}>Finite private account pilot. No additional sign-in is required.
        Only your own uploaded images can be retrieved or deleted.</p>
      <StorageOwnerPilot storageOrigin={storageOrigin} admin={false}/>
    </section>;
  }

  const conflictingFlags = process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI === "true" &&
    process.env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI === "true";
  const pilotConfigIssue = conflictingFlags ? "Conflicting storage modes; both must not be enabled." :
    mode !== null && !storageOrigin ? "Storage origin is invalid; check deployment configuration." :
    mode !== null && role !== "owner" ? "Reviewed storage identity does not match the configured Owner account." :
    null;

  // No automatic storage API calls, polling, or guessed quota values. This page reports
  // release policy only; it cannot attest to external account configuration.
  return <section className={styles.storageSection}>
    <h2>File storage</h2>
    <p role="status" className={styles.storageStatus}>{showPilot ? (smoke ? "One synthetic diagnostic — remote release not verified" : "Account pilot controls enabled — remote release not verified") : "Disabled — storage gateway not mounted"}</p>
    {pilotConfigIssue && <p role="alert" className={styles.description}>{pilotConfigIssue}</p>}
    <p className={styles.description}>Account photos continue to use the existing profile service.
      This build does not query the external storage account or display live billing information.</p>
    <dl className={styles.storagePolicy}>
      <div><dt>Internal allocation policy</dt><dd>At most {readiness.policy.internalFreeSharePercent}% of verified free allowance</dd></div>
      <div><dt>Hard stop policy</dt><dd>{readiness.policy.hardStopPercent}% of internal allocation</dd></div>
      <div><dt>Charged usage</dt><dd>Unavailable (no verified snapshot)</dd></div>
      <div><dt>Paid usage policy</dt><dd>Target zero; intentional paid usage not permitted</dd></div>
      <div><dt>Provider billing risk</dt><dd>Separate release approval required; no provider invoice cap verified</dd></div>
      <div><dt>Provider account state</dt><dd>Not verified by this page</dd></div>
    </dl>
    <h3>Release requirements</h3>
    <p className={styles.description}>{showPilot ? "Account pilot controls do not establish live account readiness." : "R2 is selected, but the pilot and production release are not approved by this build."}
      {" "}Internal quotas and spending alerts are not a billing guarantee.</p>
    <dl className={styles.storagePolicy}>
      {readiness.gates.map(gate => <div key={gate.id}>
        <dt>{gate.title}</dt><dd>{gate.status === "legacy-only" ? "Legacy only" : "Not verified"}</dd>
      </div>)}
    </dl>
    <h3>Administration</h3>
    {showPilot && storageOrigin ? <StorageOwnerPilot storageOrigin={storageOrigin} admin={true} smoke={smoke}/> : <p className={styles.description}>Usage, dry-run reconciliation and emergency stop are unavailable
      through this page. Activation and restart remain unavailable. No quota or billing guarantee is
      implied by the displayed policy.</p>}
  </section>;
}
