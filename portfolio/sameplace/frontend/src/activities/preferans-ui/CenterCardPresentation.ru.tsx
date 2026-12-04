import type {ReactNode} from "react";
import {CardArtwork} from "./CardArtwork.ru";
import {cardId,type Card} from "./game-model.ru";
import styles from "./preferans-table.module.css";

/** The caller supplies only cards authorized for this viewer. */
export function CenterCardPresentation({title,cards,children,notice,showTitle=true}:{showTitle?:boolean;title:string;cards:readonly Card[];children?:ReactNode;notice?:ReactNode}){
  return <section className={styles.claimPanel} data-parity-claim="true" role="region" aria-label={title}>{showTitle&&<strong>{title}</strong>}{cards.length>0&&<div className={styles.claimCards}>{cards.map(c=><span key={cardId(c)}><CardArtwork card={c}/></span>)}</div>}{children&&<div className={styles.claimVotes}>{children}</div>}{notice}</section>;
}
