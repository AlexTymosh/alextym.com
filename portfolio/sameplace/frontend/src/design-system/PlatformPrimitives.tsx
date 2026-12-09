"use client";
import { useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes, type ReactNode } from "react";
import { RoomDialog } from "./RoomDialog";
import styles from "./platform.module.css";

export function AppHeader({ className, children }: { className: string; children: ReactNode }) {
  return <header className={className}>{children}</header>;
}
export function canManagePlatform(identity: { platform_owner: boolean } | null): boolean {
  return identity?.platform_owner === true;
}
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "outline" | "quiet" };
export function PlatformButton({ variant = "outline", className = "", type = "button", ...props }: ButtonProps) {
  return <button {...props} type={type} data-platform-control="true" data-variant={variant} className={`${styles.button} ${className}`}/>;
}
export function PlatformIconButton({ label, children, ...props }: Omit<ButtonProps, "aria-label" | "title"> & { label: string }) {
  return <PlatformButton {...props} aria-label={label} title={label}>{children}</PlatformButton>;
}
export function PlatformSwitch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" data-platform-control="true" className={styles.switch} role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span>{label}</span><span className={styles.track} aria-hidden="true"><span/></span></button>;
}
export function PlatformPanel({ children, material = "surface" }: { children: ReactNode; material?: "surface" | "elevated" | "glass" }) {
  return <section className={styles.panel} data-material={material}>{children}</section>;
}
export function PlatformState({ kind, children, action }: { kind: "loading" | "empty" | "error" | "success" | "pending"; children: ReactNode; action?: ReactNode }) {
  return <div className={styles.state} data-kind={kind}><p role={kind === "error" ? "alert" : "status"}>{children}</p>{action}</div>;
}
export function PlatformField({ label, children }: { label: string; children: ReactNode }) {
  return <label className={styles.field}><span>{label}</span>{children}</label>;
}
export function PlatformInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} data-platform-control="true" className={`${styles.control} ${className}`}/>;
}
export function PlatformSelect({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} data-platform-control="true" className={`${styles.control} ${className}`}/>;
}
export function PlatformTextarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} data-platform-control="true" className={`${styles.control} ${className}`}/>;
}
export function PlatformCheckbox({ label, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string }) {
  return <label className={styles.checkbox}><input {...props} type="checkbox"/><span>{label}</span></label>;
}
export function PlatformBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "success" | "danger" }) {
  return <span className={styles.badge} data-tone={tone}>{children}</span>;
}
export function PlatformAvatar({ label, children }: { label: string; children: ReactNode }) {
  return <span className={styles.avatar} role="img" aria-label={label}>{children}</span>;
}
export function PlatformPageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return <div className={styles.pageHeader}><h2>{title}</h2>{children}</div>;
}
export function PlatformPageLayout({ children }: { children: ReactNode }) {
  return <div className={styles.pageLayout}>{children}</div>;
}
export function PlatformTable({ label, columns, rows }: { label: string; columns: readonly string[]; rows: readonly { id: string; cells: readonly ReactNode[] }[] }) {
  return <div className={styles.tableScroll} role="region" aria-label={label} tabIndex={0}><table className={styles.table}><caption>{label}</caption><thead><tr>{columns.map((column, index) => <th scope="col" key={index}>{column}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id}>{row.cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
type Tab = { id: string; label: string; content: ReactNode };
export function PlatformTabs({ label, tabs, value, onChange }: { label: string; tabs: readonly Tab[]; value: string; onChange: (value: string) => void }) {
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = Math.max(0, tabs.findIndex(tab => tab.id === value));
  return <div className={styles.tabs}><div className={styles.tabList} role="tablist" aria-label={label}>{tabs.map((tab, index) => <button type="button" data-platform-control="true" className={styles.tab} ref={node => { buttons.current[index] = node; }} key={tab.id} id={`${id}-tab-${index}`} role="tab" aria-selected={index === selected} aria-controls={`${id}-panel-${index}`} tabIndex={index === selected ? 0 : -1} onClick={() => onChange(tab.id)} onKeyDown={event => {
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault(); onChange(tabs[next].id); buttons.current[next]?.focus();
  }}>{tab.label}</button>)}</div>{tabs.map((tab, index) => <div key={tab.id} id={`${id}-panel-${index}`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`} hidden={index !== selected} tabIndex={0}>{tab.content}</div>)}</div>;
}
/** Reuse the native room dialog implementation; only this platform class changes its material. */
export function PlatformDialog({ title, children, onDismiss, drawer = false }: { title: string; children: ReactNode; onDismiss: () => void; drawer?: boolean }) {
  return <RoomDialog title={title} onDismiss={onDismiss} className={`${styles.dialog} ${drawer ? styles.drawer : ""}`}>{children}</RoomDialog>;
}
