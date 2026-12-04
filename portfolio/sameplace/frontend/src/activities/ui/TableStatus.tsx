import type {ReactNode} from "react";
import type {TableStatusKind} from "./status-priority";
import styles from "./game-ui.module.css";

/** One stable location; the game adapter supplies its authorized display text. */
export function TableStatus({message,kind="game"}:{message:ReactNode;kind?:TableStatusKind}){
  return <div className={styles.status} data-table-status="true" data-status-kind={kind} role="status" aria-live="polite" aria-atomic="true"><div className={styles.statusContent}>{message}</div></div>;
}
