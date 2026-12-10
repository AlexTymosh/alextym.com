import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import { listLabUsers } from "../../../lib/portfolio-lab/owner-access-server";
import { validDirectoryUid } from "../../../lib/portfolio-lab/access-directory";
import { labProjects } from "../../../lib/portfolio-lab/project-catalog";
import { AccessDirectory } from "../../../components/access-directory";
import { AccessLocalePanel, AccessLocaleUnavailable } from "../../../components/access-locale";
import { ACCESS_LANGUAGE_COOKIE, accessLanguage } from "../../../lib/portfolio-lab/access-language";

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
  const language = accessLanguage((await cookies()).get(ACCESS_LANGUAGE_COOKIE)?.value);
  return <AccessLocalePanel initial={language}>
    {result ? <AccessDirectory key={after ?? "first"} batch={result} after={after ?? null}
      projects={labProjects.map(({ id, title }) => ({ id, title }))} />
      : <AccessLocaleUnavailable />}
  </AccessLocalePanel>;
}
