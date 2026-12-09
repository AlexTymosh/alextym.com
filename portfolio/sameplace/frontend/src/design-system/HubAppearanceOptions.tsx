import { t } from "../social/helpers";
import { hubSchemes, hubModes, type HubAppearance } from "./hub-theme";
import { PlatformSwitch } from "./PlatformPrimitives";
import styles from "./hub.module.css";
export function HubAppearanceOptions({ value, onChange, disabled = false, failed = false, legacy }: { value: HubAppearance; onChange: (value: HubAppearance) => void; disabled?: boolean; failed?: boolean; legacy?: HubAppearance }) {
  return <div className={styles.appearanceOptions} aria-busy={disabled}>
    <strong>{t("hub.catalogue_palette")}</strong>
    <div className={styles.appearanceChoices} data-choices="schemes" aria-label={t("hub.colour_scheme")} role="group">{hubSchemes.map(scheme => <button type="button" key={scheme} disabled={disabled} aria-pressed={value.scheme === scheme} onClick={() => onChange({ ...value, scheme })}><span className={styles.schemeSwatch} data-scheme={scheme}/>{t(`hub.scheme_${scheme}`)}</button>)}</div>
    <div className={styles.appearanceChoices} aria-label={t("hub.mode")} role="group">{hubModes.map(mode => <button type="button" key={mode} disabled={disabled} aria-pressed={value.mode === mode} onClick={() => onChange({ ...value, mode })}>{t(`hub.mode_${mode}`)}</button>)}</div>
    <PlatformSwitch label={t("design.reduced_effects")} checked={value.reduced_effects} disabled={disabled} onChange={reduced_effects => onChange({ ...value, reduced_effects })}/>
    {legacy && <button type="button" disabled={disabled} onClick={() => onChange(legacy)}>{t("design.import_legacy")}</button>}
    {disabled && <small role="status">{t("design.appearance_wait")}</small>}
    {failed && <small role="alert">{t("design.appearance_failed")}</small>}
  </div>;
}
