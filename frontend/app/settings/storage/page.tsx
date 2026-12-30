import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import { preparedOwner, storageOwnerReadiness, storagePilotRole } from "../../../lib/portfolio-lab/storage-owner-readiness";
import styles from "../../../components/settings.module.css";
import { storageOriginForSite } from "../../../lib/portfolio-lab/storage-direct-delivery";
import { storagePilotMode } from "../../../lib/portfolio-lab/storage-smoke";
import StoragePreparedCycle from "../../../components/storage-prepared-cycle";
import StorageOwnerPilot from "../../../components/storage-owner-pilot";
import { StorageLocalePanel, StorageText } from "../../../components/storage-locale";
import { STORAGE_LANGUAGE_COOKIE, storageLanguage } from "../../../lib/portfolio-lab/storage-language";

export const dynamic = "force-dynamic";
export const metadata = { title: "File storage", robots: { index: false, follow: false } };

export default async function StorageSettingsPage() {
  if (!isLabEnabled()) notFound();
  const session = await currentLabSession().catch(() => null);
  if (!session) redirect("/sign-in");
  const readiness = storageOwnerReadiness(session.uid, getOwnerUid());
  const language = storageLanguage((await cookies()).get(STORAGE_LANGUAGE_COOKIE)?.value);

  const storageOrigin = storageOriginForSite(process.env.PFS_SITE_ORIGIN || "", process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN || "");
  const mode = storagePilotMode(process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI, process.env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI);
  const preparing = (process.env.PFS_PREPARE_OWNER_SMOKE ?? "false") !== "false";
  const prepared = preparedOwner(process.env);
  const smoke = prepared || mode === "smoke";
  const role = storagePilotRole(session.uid, getOwnerUid(), process.env.PFS_MANAGED_ACTORS, smoke);
  const showPilot = (preparing ? prepared : mode !== null) && storageOrigin !== null && role !== null;
  if (!readiness) {
    if (smoke || !showPilot || !storageOrigin || role !== "member") notFound();
    return <StorageLocalePanel initial={language}>
      <p className={styles.description}><StorageText message="Finite private account pilot. No additional sign-in is required. Only your own uploaded images can be retrieved or deleted."/></p>
      <StorageOwnerPilot storageOrigin={storageOrigin} admin={false}/>
    </StorageLocalePanel>;
  }

  const conflictingFlags = process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI === "true" &&
    process.env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI === "true";
  const pilotConfigIssue = preparing && !showPilot ? "Owner diagnostic preparation is incomplete. No operation is available." :
    conflictingFlags ? "Conflicting storage modes; both must not be enabled." :
    mode !== null && !storageOrigin ? "Storage origin is invalid; check deployment configuration." :
    mode !== null && role !== "owner" ? "Reviewed storage identity does not match the configured Owner account." :
    null;

  // No automatic storage API calls, polling, or guessed quota values. This page reports
  // release policy only; it cannot attest to external account configuration.
  return <StorageLocalePanel initial={language}>
    <p role="status" className={styles.storageStatus}><StorageText message={showPilot ? (smoke ? "One synthetic diagnostic — remote release not verified" : "Account pilot controls enabled — remote release not verified") : "Disabled — storage gateway not mounted"}/></p>
    {pilotConfigIssue && <p role="alert" className={styles.description}><StorageText message={pilotConfigIssue}/></p>}
    <p className={styles.description}><StorageText message="Account photos continue to use the existing profile service. This build does not query the external storage account or display live billing information."/></p>
    <dl className={styles.storagePolicy}>
      <div><dt><StorageText message="Internal allocation policy"/></dt><dd><StorageText message="At most {0}% of verified free allowance" values={[readiness.policy.internalFreeSharePercent]}/></dd></div>
      <div><dt><StorageText message="Hard stop policy"/></dt><dd><StorageText message="{0}% of internal allocation" values={[readiness.policy.hardStopPercent]}/></dd></div>
      <div><dt><StorageText message="Charged usage"/></dt><dd><StorageText message="Unavailable (no verified snapshot)"/></dd></div>
      <div><dt><StorageText message="Paid usage policy"/></dt><dd><StorageText message="Target zero; intentional paid usage not permitted"/></dd></div>
      <div><dt><StorageText message="Provider billing risk"/></dt><dd><StorageText message="Separate release approval required; no provider invoice cap verified"/></dd></div>
      <div><dt><StorageText message="Provider account state"/></dt><dd><StorageText message="Not verified by this page"/></dd></div>
    </dl>
    <h3><StorageText message="Release requirements"/></h3>
    <p className={styles.description}><StorageText message={showPilot ? "Account pilot controls do not establish live account readiness." : "R2 is selected, but the pilot and production release are not approved by this build."}/>
      {" "}<StorageText message="Internal quotas and spending alerts are not a billing guarantee."/></p>
    <dl className={styles.storagePolicy}>
      {readiness.gates.map(gate => <div key={gate.id}>
        <dt><StorageText message={gate.title}/></dt><dd><StorageText message={gate.status === "legacy-only" ? "Legacy only" : "Not verified"}/></dd>
      </div>)}
    </dl>
    <h3><StorageText message="Administration"/></h3>
    {showPilot && storageOrigin ? (prepared ? <StoragePreparedCycle storageOrigin={storageOrigin}/> : <StorageOwnerPilot storageOrigin={storageOrigin} admin={true} smoke={smoke}/>) : <p className={styles.description}><StorageText message="Usage, dry-run reconciliation and emergency stop are unavailable through this page. Activation and restart remain unavailable. No quota or billing guarantee is implied by the displayed policy."/></p>}
  </StorageLocalePanel>;
}
