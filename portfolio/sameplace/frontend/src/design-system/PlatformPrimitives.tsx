"use client";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./platform.module.css";
export function AppHeader({ className, children }: { className: string; children: ReactNode }) {
  return <header className={className}>{children}</header>;
}
export function canManagePlatform(identity: { platform_owner: boolean } | null): boolean {
  return identity?.platform_owner === true;
}
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "outline" | "quiet" };
export function PlatformButton({ variant = "outline", className = "", type = "button", ...props }: ButtonProps) {
  return <button {...props} type={type} data-variant={variant} className={`${styles.button} ${className}`}/>;
}
export function PlatformIconButton({ label, children, ...props }: Omit<ButtonProps, "aria-label" | "title"> & { label: string }) {
  return <PlatformButton {...props} aria-label={label} title={label}>{children}</PlatformButton>;
}
export function PlatformSwitch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" className={styles.switch} role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span>{label}</span><span className={styles.track} aria-hidden="true"><span/></span></button>;
}
export function PlatformPanel({ children, material = "surface" }: { children: ReactNode; material?: "surface" | "elevated" | "glass" }) {
  return <section className={styles.panel} data-material={material}>{children}</section>;
}
export function PlatformState({ kind, children }: { kind: "loading" | "empty" | "error" | "success"; children: ReactNode }) {
  return <p className={styles.state} data-kind={kind} role={kind === "error" ? "alert" : "status"}>{children}</p>;
}
