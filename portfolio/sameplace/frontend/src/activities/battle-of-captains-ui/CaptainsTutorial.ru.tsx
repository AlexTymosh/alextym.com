"use client";
import {useState} from "react";
import {answerLesson,directionForKey,initialLesson,lessonCells,MOVES,moveLesson,WIDTH,HEIGHT,type Direction} from "./tutorial-model";
import styles from "./tutorial.module.css";
const directionNames:Record<Direction,string>={up:"Вверх",right:"Вправо",down:"Вниз",left:"Влево"};
const keys:readonly Direction[]=["up","left","down","right"];
function center(cell:number){return [cell%WIDTH*40+20,Math.floor(cell/WIDTH)*40+20] as const;}
/** No SDK channel, media, storage, session command or shared keyboard handler. */
export function CaptainsTutorial(){
  const [open,setOpen]=useState(false),[lesson,setLesson]=useState(initialLesson);
  const cells=lessonCells(lesson),[x,y]=center(cells.position);
  const move=(direction:Direction)=>setLesson(old=>moveLesson(old,direction));
  const answer=(correct:boolean)=>setLesson(old=>answerLesson(old,correct));
  const step=lesson.phase==="route"?1:lesson.phase==="cut"?2:lesson.phase==="guest"?3:4;
  return <section className={styles.lesson} data-captains-tutorial="true">
    <button type="button" aria-expanded={open} onClick={()=>{setOpen(value=>!value);}}>{open?"Скрыть обучение":"Обучение: как играть"}</button>
    {open&&<div className={styles.body}>
      <strong>Учебное поле · {step}/4</strong>
      <p className={styles.note}>Это локальная пошаговая демонстрация. Она не запускает партию и не влияет на результат, готовность или рейтинг.</p>
      {lesson.phase==="route"&&<>
        <p>1. Выведи лодку из своей зелёной базы, проложи сеть по точкам и вернись в свою территорию. До замыкания цвет воды не меняется.</p>
      </>}
      {(lesson.phase==="route"||lesson.phase==="cut")&&<div className={styles.field} tabIndex={lesson.phase==="route"?0:undefined} role="group" aria-label={lesson.phase==="route"?"Учебное поле. Используй стрелки или WASD":"Замкнутая территория"} onKeyDown={event=>{const direction=directionForKey(event.code);if(lesson.phase==="route"&&direction){event.preventDefault();event.stopPropagation();if(!event.repeat)move(direction);}}}>
          <svg viewBox={`0 0 ${WIDTH*40} ${HEIGHT*40}`} role="img" aria-label="Бирюзовая вода, зелёная база и пунктирный маршрут лодки">
            <rect width={WIDTH*40} height={HEIGHT*40} fill="#398e9b"/>
            {Array.from({length:WIDTH*HEIGHT},(_,i)=><rect key={i} x={i%WIDTH*40} y={Math.floor(i/WIDTH)*40} width="40" height="40" fill={cells.owned.includes(i)?"#70a86c":"none"} stroke="#f2edd9" strokeOpacity=".35"/>)}
            {cells.path.length>0&&<polyline points={[22,...cells.path].map(cell=>center(cell).join(",")).join(" ")} fill="none" stroke="#fff0bf" strokeWidth="4" strokeDasharray="6 4"/>}
            {cells.next!==null&&<circle cx={center(cells.next)[0]} cy={center(cells.next)[1]} r="11" fill="none" stroke="#fff6d4" strokeWidth="3" strokeDasharray="3 3"/>}
            <ellipse cx={x+2} cy={y+4} rx="13" ry="8" fill="#16383e" opacity=".35"/>
            <path d={`M${x-14} ${y-7} Q${x+4} ${y-12} ${x+15} ${y} Q${x+3} ${y+11} ${x-14} ${y+7}Z`} fill="#b48048" stroke="#ffe3af" strokeWidth="2"/>
            <path d={`M${x-1} ${y}V${y-15}L${x+12} ${y-11}L${x-1} ${y-6}`} fill="#70a86c" stroke="#fff0bf" strokeWidth="1.5"/>
          </svg>
        </div>}
      {lesson.phase==="route"&&<>
        <p role="status">{lesson.mistake?"Следуй отмеченной точке. ":""}Следующий ход: {directionNames[MOVES[lesson.step]]}. {lesson.step}/{MOVES.length}</p>
        <div className={styles.keys}>{keys.map(direction=><button type="button" key={direction} onClick={()=>move(direction)}>{directionNames[direction]}</button>)}</div>
      </>}
      {lesson.phase==="cut"&&<><p>2. Сеть замкнута: вода внутри контура стала твоей территорией. Что происходит, если пересечь активную сеть соперника?</p><div className={styles.keys}><button type="button" onClick={()=>answer(true)}>Соперник теряет лодку</button><button type="button" onClick={()=>answer(false)}>Я сразу получаю всю его территорию</button></div></>}
      {lesson.phase==="guest"&&<><p>3. В гостевом режиме чужую территорию нельзя захватить. Ты вошёл в неё с активной сетью. Как продолжить сеть?</p><div className={styles.keys}><button type="button" onClick={()=>answer(false)}>Выйти из чужой территории где угодно</button><button type="button" onClick={()=>answer(true)}>Вернуться к сохранённому концу сети</button></div></>}
      {lesson.mistake&&lesson.phase!=="route"&&<p role="status">Неверно. Попробуй другой ответ.</p>}
      {lesson.phase==="done"&&<><p role="status">Обучение завершено. В партии лодка движется непрерывно. Щёлкни по карте, чтобы задать курс. Удерживай A / D или ← / → для поворота и отпусти, чтобы сохранить курс. Пробел включает ускорение. Береги сеть: защищённые базы нельзя захватывать.</p><p>Проверь действующие правила партии: длительность, порог победы, режим чужой территории и число жизней. В реальной игре результат рассчитывает сервер.</p><button type="button" onClick={()=>setOpen(false)}>Закрыть обучение</button></>}
      <button type="button" onClick={()=>setLesson(initialLesson())}>Начать заново</button>
    </div>}
  </section>;
}
