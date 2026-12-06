import {t} from "../social/helpers";
import {hubSchemes,hubModes,type HubAppearance} from "./hub-theme";
import styles from "./hub.module.css";
export function HubAppearanceOptions({value,onChange}:{value:HubAppearance;onChange:(value:HubAppearance)=>void}){
  return <div className={styles.appearanceOptions}>
    <strong>{t("hub.catalogue_palette")}</strong>
    <div className={styles.appearanceChoices} aria-label={t("hub.colour_scheme")} role="group">{hubSchemes.map(scheme=><button type="button" key={scheme} aria-pressed={value.scheme===scheme} onClick={()=>onChange({...value,scheme})}><span className={styles.schemeSwatch} data-scheme={scheme}/>{t(`hub.scheme_${scheme}`)}</button>)}</div>
    <div className={styles.appearanceChoices} aria-label={t("hub.mode")} role="group">{hubModes.map(mode=><button type="button" key={mode} aria-pressed={value.mode===mode} onClick={()=>onChange({...value,mode})}>{t(`hub.mode_${mode}`)}</button>)}</div>
    <strong>{t("hub.room_palette")}</strong>
    <small>{t("hub.room_palette_note")}</small>
  </div>;
}
