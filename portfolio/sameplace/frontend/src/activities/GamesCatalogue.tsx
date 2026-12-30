"use client";
import Image from "next/image";
import {useCatalogue} from "./Catalogue";
import {t} from "../social/helpers";
import {adapterForId} from "./client-adapters";
import {catalogueReason} from "./catalogue-availability";
import {PlatformBadge,PlatformButton,PlatformPageHeader,PlatformPageLayout,PlatformState} from "../design-system/PlatformPrimitives";
import styles from "../design-system/platform.module.css";
const artwork:Record<string,string>={domino:"domino.svg",preferans:"trick-taking.svg",oligarch:"oligarch.svg"};
export function GamesCatalogue(){
  const {data,error,reload}=useCatalogue();
  const games=data?.items.filter(item=>item.id!=="chess"&&item.category==="games"&&(item.implemented||item.publication==="coming_soon"))??[];
  return <PlatformPageLayout>
    <PlatformPageHeader title={t("retro.games")}/><p className={styles.experienceHint}>{t("games.launch_notice")}</p>
    {error&&<PlatformState kind="error" action={<PlatformButton onClick={reload}>{t("room.refresh")}</PlatformButton>}>{error}</PlatformState>}
    {!data&&!error&&<PlatformState kind="loading">{t("room.loading")}</PlatformState>}
    {data&&!error&&games.length===0&&<PlatformState kind="empty">{t("hub.no_results")}</PlatformState>}
    <div className={styles.gameGrid}>{games.map(game=><article key={game.id} className={styles.gameCatalogueCard}>
      <div className={styles.gameDiorama} aria-hidden="true">{artwork[game.id]&&Object.prototype.hasOwnProperty.call(artwork,game.id)?<Image src={`/sameplace-assets/game-catalogue/${artwork[game.id]}`} alt="" width={640} height={360} unoptimized loading="lazy" draggable={false}/>:<span>{(adapterForId(game.id)?.art??["\u25c7"]).join(" ")}</span>}</div>
      <div className={styles.gameCatalogueBody}><h3>{t(game.label)}</h3><PlatformBadge tone={catalogueReason(game)?"neutral":"success"}>{t(catalogueReason(game)??"catalogue.published")}</PlatformBadge><p>{game.description_text??t(game.description_key??adapterForId(game.id)?.description??"games.generic_description")}</p></div>
    </article>)}</div>
  </PlatformPageLayout>;
}
