"use client";
import {useCatalogue} from "./Catalogue";
import {t} from "../social/helpers";
import type {MessageKey} from "../i18n/messages";
import styles from "../rooms/rooms.module.css";

export function GamesCatalogue(){
  const {data,error,reload}=useCatalogue();
  const games=data?.items.filter(item=>item.category==="games"&&(item.implemented||item.publication==="coming_soon"))??[];
  return <section className={styles.gamesCatalogue}><h2>{t("retro.games")}</h2>
    <p>{t("games.launch_notice")}</p>
    {error&&<p role="alert">{error} <button type="button" onClick={reload}>{t("room.refresh")}</button></p>}
    {!data&&!error&&<p role="status">{t("room.loading")}</p>}
    {games.map(game=><article key={game.id} className={styles.gameCard}>
      <div className={styles.gameArt} aria-hidden="true" data-game={game.id}>{game.id==="preferans"?<><span>{"\u2660"}</span><span>{"\u2665"}</span><span>{"\u2663"}</span></>:game.id==="domino"?<><span>{"\u2683"}</span><span>{"\u2685"}</span></>:<span>{"\u265e"}</span>}</div>
      <div><h3>{t(game.label)}</h3><small>{t(game.publication==="published"?"catalogue.published":`catalogue.${game.publication}`)}</small><p>{t((game.id==="preferans"?"games.preferans_description":game.id==="domino"?"games.domino_description":game.id==="chess"?"games.chess_description":"games.generic_description") as MessageKey)}</p></div>
    </article>)}
  </section>;
}
