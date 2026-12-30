"use client";
import { useState } from "react";
import { hubSchemes, hubModes, type HubScheme, type HubMode } from "./hub-theme";
import { PlatformAvatar, PlatformBadge, PlatformButton, PlatformCheckbox, PlatformDialog, PlatformField, PlatformIconButton, PlatformInput, PlatformPageHeader, PlatformPageLayout, PlatformPanel, PlatformSelect, PlatformState, PlatformSwitch, PlatformTable, PlatformTabs, PlatformTextarea } from "./PlatformPrimitives";
import { t } from "../social/helpers";
import { HubIcon } from "../rooms/catalogue/HubIcon";
import hub from "./hub.module.css";
import styles from "./platform.module.css";
function Sample({ scheme, mode, reduced }: { scheme: HubScheme; mode: HubMode; reduced: boolean }) {
  const [active, setActive] = useState(false);
  const [tab, setTab] = useState("controls");
  const [modal, setModal] = useState<"dialog" | "drawer" | null>(null);
  const controls = <PlatformPanel material="glass">
    <PlatformButton variant="primary" aria-pressed={active} onClick={() => setActive(v => !v)}>{t("design.gallery_sample")}</PlatformButton>
    <PlatformButton disabled>{t("room.create")}</PlatformButton>
    <PlatformIconButton label={t("room.refresh")} onClick={() => setActive(false)}><HubIcon name="retry"/></PlatformIconButton>
    <PlatformSwitch label={t("design.gallery_sample")} checked={active} onChange={setActive}/>
    <PlatformField label={t("design.gallery_input")}><PlatformInput placeholder={t("design.gallery_sample")}/></PlatformField>
    <PlatformField label={t("hub.mode")}><PlatformSelect defaultValue={mode}>{hubModes.map(value => <option key={value} value={value}>{t(`hub.mode_${value}`)}</option>)}</PlatformSelect></PlatformField>
    <PlatformField label={t("design.gallery_note")}><PlatformTextarea rows={2}/></PlatformField>
    <PlatformCheckbox label={t("design.gallery_sample")} checked={active} onChange={e => setActive(e.target.checked)}/>
    <PlatformAvatar label={t("design.gallery_sample")}>AB</PlatformAvatar><PlatformBadge tone="success">{t("design.gallery_success")}</PlatformBadge>
    <PlatformButton onClick={() => setModal("dialog")}>{t("design.gallery_dialog")}</PlatformButton><PlatformButton onClick={() => setModal("drawer")}>{t("design.gallery_drawer")}</PlatformButton>
  </PlatformPanel>;
  const states = <PlatformPanel material="elevated"><PlatformState kind="loading">{t("room.loading")}</PlatformState><PlatformState kind="empty">{t("design.gallery_empty")}</PlatformState><PlatformState kind="pending">{t("design.gallery_pending")}</PlatformState><PlatformState kind="success">{t("design.gallery_success")}</PlatformState><PlatformState kind="error" action={<PlatformButton onClick={() => setTab("controls")}>{t("room.refresh")}</PlatformButton>}>{t("error.UNAVAILABLE")}</PlatformState><PlatformTable label={t("design.gallery_table")} columns={[t("design.gallery_input"), t("hub.mode")]} rows={[{id:"sample", cells:[t("design.gallery_sample"), t(`hub.mode_${mode}`)]}]}/></PlatformPanel>;
  return <section className={`${hub.hub} ${styles.sample}`} data-social-hub="true" data-hub-scheme={scheme} data-hub-mode={mode} data-reduced-effects={reduced ? "true" : undefined}>
    <PlatformPageLayout><PlatformPageHeader title={`${t(`hub.scheme_${scheme}`)} / ${t(`hub.mode_${mode}`)}`}/><PlatformTabs label={t("design.gallery")} value={tab} onChange={setTab} tabs={[{id:"controls",label:t("design.gallery_controls"),content:controls},{id:"states",label:t("design.gallery_states"),content:states}]}/></PlatformPageLayout>
    {modal && <PlatformDialog title={t(modal === "drawer" ? "design.gallery_drawer" : "design.gallery_dialog")} drawer={modal === "drawer"} onDismiss={() => setModal(null)}><p>{t("design.gallery_sample")}</p><PlatformButton onClick={() => setModal(null)}>{t("company.close")}</PlatformButton></PlatformDialog>}
  </section>;
}
/** Mounted only in the already permission-checked platform administration page. */
export function DesignGallery() {
  const [reduced, setReduced] = useState(false);
  return <details className={styles.gallery}>
    <summary>{t("design.gallery")}</summary>
    <PlatformSwitch label={t("design.reduced_effects")} checked={reduced} onChange={setReduced}/>
    <div className={styles.galleryGrid}>{hubSchemes.flatMap(scheme => hubModes.map(mode => <Sample key={`${scheme}:${mode}`} scheme={scheme} mode={mode} reduced={reduced}/>))}</div>
  </details>;
}
