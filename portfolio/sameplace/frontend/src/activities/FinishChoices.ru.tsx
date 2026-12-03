import type {FinishChoice} from "./space-model";
import styles from "./game-chrome.module.css";
export const finishLabels={again:"Согласен на ещё одну",lounge:"Вернуться в гостиную",exit:"Попрощаться и полностью выйти",applyPool:"Нажми Enter или выйди из поля, чтобы сохранить размер пули"};
const messages={again:"согласен сыграть ещё",lounge:"вышел в гостиную",exit:"ушёл"};
export function FinishChoices({choices}:{choices?:FinishChoice[]}){
  if(!choices?.length)return null;
  return <ul className={styles.finishChoices} aria-live="polite">{choices.map(choice=><li key={choice.id}>{choice.name} {messages[choice.action]}</li>)}</ul>;
}
