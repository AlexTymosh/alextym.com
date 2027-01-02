"use client";
import {readCaptainsResult,resultRows,resultDuration,type CaptainsResultPlayer} from "./result-model";
import {MARITIME_COLORS} from "./maritime-art";
import styles from "./captains-result.module.css";
const categories={training:"Одиночная тренировка",mixed:"Партия с ботами",human_only:"Партия людей"} as const;
const reasons={time:"Время истекло",threshold:"Достигнут порог территории",no_survivors:"Не осталось участников, имеющих право на победу"} as const;
const statuses={alive:"В игре",respawning:"Ожидал возрождения",eliminated:"Выбыл",dnf:"Не завершил (DNF)"} as const;
const levels={Easy:"лёгкий",Normal:"средний",Hard:"сложный"} as const;
const percent=new Intl.NumberFormat("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1});
const share=(n:number)=>`${percent.format(n)}%`;
function name(row:CaptainsResultPlayer){return row.bot?`Бот ${row.seat+1} (${levels[row.bot]})`:`Капитан ${row.seat+1}`;}
/** A presentation of the already authorized and saved result, not a new fetch. */
export function CaptainsResult({result}:{result:unknown}){
  const value=readCaptainsResult(result);
  if(!value)return <p role="alert">Не удалось прочитать сохранённый результат партии.</p>;
  const winners=value.winners.map(seat=>name(value.players[seat]));
  return <section className={styles.result} aria-label="Итоги Битвы капитанов" data-captains-result="true">
    <header className={styles.heading}><span>{categories[value.category]}</span><strong>{resultDuration(value.ticks)}</strong><span>{reasons[value.reason]}</span></header>
    <div className={styles.outcome}><strong>{winners.length===0?"Нет победителя":winners.length===1?`Победитель: ${winners[0]}`:`Ничья: ${winners.join(", ")}`}</strong><small>По подтверждённому результату сервера. Рейтинг не начисляется.</small></div>
    <div className={styles.scroll}><table className={styles.table}><caption>Доля акватории без суши. При равной доле учитываются разрывы сетей.</caption><thead><tr><th scope="col">Место</th><th scope="col">Участник</th><th scope="col">Итог</th><th scope="col">Пик</th><th scope="col">Макс. захват</th><th scope="col">Разрывы</th><th scope="col">Потери</th><th scope="col">Статус</th></tr></thead><tbody>{resultRows(value).sort((a,b)=>(a.place??9)-(b.place??9)).map(row=><tr key={row.seat} data-captains-result-seat={row.seat} data-winner={row.winner||undefined}><td>{row.place??"—"}</td><th scope="row"><span className={styles.dot} style={{backgroundColor:MARITIME_COLORS[row.seat]}} aria-hidden="true"/>{name(row)}{row.winner&&<small className={styles.winner}>{winners.length===1?"Победитель":"Ничья"}</small>}</th><td><strong>{share(row.share)}</strong><span className={styles.track} aria-hidden="true"><span style={{width:`${row.share}%`,backgroundColor:MARITIME_COLORS[row.seat]}}/></span></td><td>{share(row.peakShare)}</td><td>{share(row.largestShare)}</td><td>{row.kills}</td><td>{row.deaths}</td><td>{statuses[row.status]}</td></tr>)}</tbody></table></div>
    <small>Номера соответствуют местам завершённой партии, а не текущему составу комнаты.</small>
  </section>;
}
