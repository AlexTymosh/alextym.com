import type {ReactNode} from "react";
import styles from "./game-ui.module.css";

/** Horizontal, scrollable fallback for compact game views. Native buttons keep their keyboard semantics. */
export function HandActionBar({children,label}:{children:ReactNode;label:string}){
  return <div className={styles.actionBar} data-hand-action-bar="true" data-hand-actions="true" role="group" aria-label={label}>{children}</div>;
}
