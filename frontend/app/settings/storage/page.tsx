import { notFound, redirect } from "next/navigation";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import styles from "../../../components/settings.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "File storage", robots: { index: false, follow: false } };

export default async function StorageSettingsPage() {
  if (!isLabEnabled()) notFound();
  const session = await currentLabSession().catch(() => null);
  if (!session) redirect("/sign-in");
  const owner = getOwnerUid();
  if (!owner || session.uid !== owner) notFound();

  // No storage API calls, polling, or guessed quota values while the gateway
  // is deliberately unmounted. Legacy avatars continue to work as before.
  return <section className={styles.storageSection}>
    <h2>File storage</h2>
    <p role="status" className={styles.storageStatus}>Disabled — provider not activated</p>
    <p className={styles.description}>Account photos continue to use the existing profile service.
      Storage diagnostics are unavailable until the isolated provider and budget checks are accepted.</p>
    <dl className={styles.storagePolicy}>
      <div><dt>Internal allocation</dt><dd>At most 70% of the verified free allowance</dd></div>
      <div><dt>Hard stop</dt><dd>90% of the internal allocation</dd></div>
      <div><dt>Charged usage</dt><dd>Unavailable (no verified snapshot)</dd></div>
      <div><dt>Paid usage</dt><dd>Not permitted by policy</dd></div>
    </dl>
    <h3>Administration</h3>
    <p className={styles.description}>Dry-run reconciliation and emergency stop require an approved
      storage authority. Activation and restart are not available from this page.</p>
  </section>;
}
