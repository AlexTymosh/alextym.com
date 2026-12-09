"use client";
import { useState } from "react";
import { hubSchemes, hubModes } from "./hub-theme";
import { PlatformButton, PlatformIconButton, PlatformPanel, PlatformState, PlatformSwitch } from "./PlatformPrimitives";
import { t } from "../social/helpers";
import { HubIcon } from "../rooms/catalogue/HubIcon";
import hub from "./hub.module.css";
import styles from "./platform.module.css";
/** Mounted only in the already permission-checked platform administration page. */
export function DesignGallery() {
  const [reduced, setReduced] = useState(false);
  const [active, setActive] = useState(false);
  return <details className={styles.gallery}>
    <summary>{t("design.gallery")}</summary>
    <PlatformSwitch label={t("design.reduced_effects")} checked={reduced} onChange={setReduced}/>
    <div className={styles.galleryGrid}>{hubSchemes.flatMap(scheme => hubModes.map(mode => <section key={`${scheme}:${mode}`} className={`${hub.hub} ${styles.sample}`} data-social-hub="true" data-hub-scheme={scheme} data-hub-mode={mode} data-reduced-effects={reduced ? "true" : undefined}>
      <h3>{t(`hub.scheme_${scheme}`)} / {t(`hub.mode_${mode}`)}</h3>
      <PlatformPanel material="glass"><PlatformButton variant="primary" onClick={() => setActive(v => !v)} aria-pressed={active}>{t("room.save")}</PlatformButton><PlatformButton disabled>{t("room.create")}</PlatformButton><PlatformIconButton label={t("room.refresh")} onClick={() => setActive(false)}><HubIcon name="retry"/></PlatformIconButton><PlatformSwitch label={t("design.gallery_sample")} checked={active} onChange={setActive}/><PlatformState kind="loading">{t("room.loading")}</PlatformState><PlatformState kind="error">{t("error.UNAVAILABLE")}</PlatformState></PlatformPanel>
    </section>))}</div>
  </details>;
}
