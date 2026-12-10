import { notFound, redirect } from "next/navigation";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import { listLabUsers } from "../../../lib/portfolio-lab/owner-access-server";
import { validDirectoryUid } from "../../../lib/portfolio-lab/access-directory";
import { labProjects } from "../../../lib/portfolio-lab/project-catalog";
import { AccessDirectory } from "../../../components/access-directory";
import styles from "../../../components/lab-auth.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Access management", robots: { index: false, follow: false } };

export default async function LabAdminPage({ searchParams }: { searchParams: Promise<{ after?: string }> }) {
  if (!isLabEnabled()) notFound();
  const claims = await currentLabSession().catch(() => null);
  if (!claims) redirect("/sign-in");
  if (claims.uid !== getOwnerUid()) notFound();
  const { after } = await searchParams;
  if (after !== undefined && !validDirectoryUid(after)) notFound();
  const result = await listLabUsers(after).catch(() => null);
  return <section className={styles.embeddedPanel}>
    <header className={styles.header}>
      <h2>Users &amp; Access</h2>
      <p>Find accounts, review linked sign-in methods and manage project permissions.</p>
    </header>
    {result ? <AccessDirectory key={after ?? "first"} batch={result} after={after ?? null}
      projects={labProjects.map(({ id, title }) => ({ id, title }))} />
      : <p className={styles.notice} role="alert">Account access is temporarily unavailable. Reload to retry.</p>}
  </section>;
}
