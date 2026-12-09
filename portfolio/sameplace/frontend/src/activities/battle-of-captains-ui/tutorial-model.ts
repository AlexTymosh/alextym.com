/** Guided local lesson, not a game simulation or an authority for captures. */
export type Direction="up"|"right"|"down"|"left";
export type LessonPhase="route"|"cut"|"guest"|"done";
export type Lesson={phase:LessonPhase;step:number;mistake:boolean};
export const WIDTH=7,HEIGHT=5;
export const BASE=[14,15,21,22] as const;
// Fixed teaching route, ends on the base. No arbitrary flood-fill or predictions.
export const ROUTE=[22,23,24,25,18,11,10,9,8,15] as const;
export const MOVES:readonly Direction[]=["right","right","right","up","up","left","left","left","down"];
export const CAPTURE=[23,24,25,18,11,10,9,8,16,17] as const;
export const initialLesson=():Lesson=>({phase:"route",step:0,mistake:false});
export function directionForKey(code:string):Direction|null{
  switch(code){case "ArrowUp":case "KeyW":return "up";case "ArrowRight":case "KeyD":return "right";case "ArrowDown":case "KeyS":return "down";case "ArrowLeft":case "KeyA":return "left";default:return null;}
}
export function moveLesson(state:Lesson,direction:Direction):Lesson{
  if(state.phase!=="route")return state;
  if(MOVES[state.step]!==direction)return {...state,mistake:true};
  const step=state.step+1;
  return {phase:step===MOVES.length?"cut":"route",step,mistake:false};
}
export function answerLesson(state:Lesson,correct:boolean):Lesson{
  if(state.phase!=="cut"&&state.phase!=="guest")return state;
  if(!correct)return {...state,mistake:true};
  return {...state,phase:state.phase==="cut"?"guest":"done",mistake:false};
}
export function lessonCells(state:Lesson){
  const owned:readonly number[]=state.phase==="route"?BASE:[...BASE,...CAPTURE];
  const path:readonly number[]=state.phase==="route"?ROUTE.slice(1,state.step+1):[];
  return {owned,path,position:ROUTE[state.step],next:state.phase==="route"?ROUTE[state.step+1]:null};
}
