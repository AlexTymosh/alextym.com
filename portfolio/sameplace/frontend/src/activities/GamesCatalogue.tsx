"use client";
import {useCatalogue} from "./Catalogue";
import {t} from "../social/helpers";
import {adapterForId} from "./client-adapters";
import {catalogueReason} from "./catalogue-availability";
import styles from "../rooms/rooms.module.css";

export function GamesCatalogue(){
  const {data,error,reload}=useCatalogue();
  const games=data?.items.filter(item=>item.category==="games"&&(item.implemented||item.publication==="coming_soon"))??[];
  return <section className={styles.gamesCatalogue}><h2>{t("retro.games")}</h2>
    <p>{t("games.launch_notice")}</p>
    {error&&<p role="alert">{error} <button type="button" onClick={reload}>{t("room.refresh")}</button></p>}
    {!data&&!error&&<p role="status">{t("room.loading")}</p>}
    {games.map(game=><article key={game.id} className={styles.gameCard}>
      <div className={styles.gameArt} aria-hidden="true" data-game={game.id}>{(adapterForId(game.id)?.art??["\u265e"]).map((symbol,i)=><span key={i}>{symbol}</span>)}</div>
      <div><h3>{t(game.label)}</h3><small>{t(catalogueReason(game)??"catalogue.published")}</small><p>{t(game.description_key??adapterForId(game.id)?.description??"games.generic_description")}</p></div>
    </article>)}
  </section>;
}
