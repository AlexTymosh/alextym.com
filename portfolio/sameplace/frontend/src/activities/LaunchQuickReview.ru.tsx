import type {JsonValue} from "./wire.generated";
import {effective} from "./domino-ui/rules-model";
import {t} from "../social/helpers";
import {findEdition} from "./oligarch-ui/edition-catalog";
import {readConfig} from "./oligarch-ui/rules-model";

type Config=Record<string,JsonValue>;
export function DominoQuickReview({config}:{config:Config}){
  const r=effective(config);
  const ending=r.ending==="first_winner"?"До первого победителя":r.ending==="elimination"?"С выбыванием":"До первого проигравшего";
  return <p>До {String(r.target)} очков · {r.team_size===1?"Каждый сам за себя":`Команды по ${String(r.team_size)}`} · {ending}</p>;
}
export function PreferansQuickReview({config}:{config:Config}){
  const p=config.parameters;
  const pool=p&&typeof p==="object"&&!Array.isArray(p)?p.pool_target:20;
  return <p>{t("preferans.rule_pool_target")}: {typeof pool==="number"?pool:20}</p>;
}
export function OligarchQuickReview({config}:{config:Config}){
  const c=readConfig(config);if(!c)return <p>Правила требуют проверки.</p>;
  const edition=findEdition(c.edition_id,c.edition_version,c.edition_digest);
  return <p>{edition?.city.titles.ru??"Редакция"} · {c.express_ms===null?"Классическая игра":"Экспресс"}</p>;
}
