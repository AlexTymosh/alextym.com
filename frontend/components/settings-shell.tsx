"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AccountAvatar } from "./account-avatar";
import { SignOutButton } from "./sign-out-button";
import styles from "./settings.module.css";

export function SettingsShell({ children, name, avatarUrl, owner, storageMember = false }: {
  children: ReactNode; name: string; avatarUrl: string | null; owner: boolean; storageMember?: boolean;
}) {
  const pathname = usePathname();
  const items = [
    { href: "/settings", label: "Available projects" },
    { href: "/settings/profile", label: "Profile" },
    { href: "/settings/connections", label: "Login methods" },
    ...(storageMember && !owner ? [{ href: "/settings/storage", label: "File storage" }] : []),
  ];
  return (
    <div className={styles.settings}>
      <aside className={styles.sidebar}>
        <Link className={styles.identity} href="/settings/profile">
          <AccountAvatar name={name} url={avatarUrl} size={44} />
          <span>{name}</span>
        </Link>
        <nav className={styles.sideLinks} aria-label="Settings sections">
          <div className={styles.navGroup}>
            <span className={styles.navCaption}>Personal</span>
            {items.map(item => <Link key={item.href} href={item.href}
              aria-current={pathname === item.href ? "page" : undefined}>{item.label}</Link>)}
          </div>
          {owner && <div className={styles.navGroup}>
            <span className={styles.navCaption}>Administration</span>
            <Link href="/settings/access" aria-current={pathname === "/settings/access" ? "page" : undefined}>Access management</Link>
            <Link href="/settings/storage" aria-current={pathname === "/settings/storage" ? "page" : undefined}>File storage</Link>
          </div>}
        </nav>
        <SignOutButton className={styles.signOut} />
      </aside>
      <div className={styles.workspace}>
        <header className={styles.header}><h1>Settings</h1></header>
        <div className={styles.content}>{children}</div>
      </div>
    </div>
  );
}
