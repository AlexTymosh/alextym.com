import {t} from "../social/helpers";
import styles from "./experience.module.css";
/** Self-reported, coarse network indicator, never a game permission. */
export function NetworkBadge(){return <span className={styles.networkBadge} role="img" aria-label={t("experience.network_bad")} title={t("experience.network_bad")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 8Q12 1 21 8M6 12Q12 7 18 12M9 16Q12 13 15 16M12 20h.1M3 3l18 18"/></svg></span>;}
