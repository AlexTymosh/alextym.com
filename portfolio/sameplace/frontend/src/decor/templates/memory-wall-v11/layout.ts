import {memoryWall} from "./manifest";

export type Rect = {x:number;y:number;w:number;h:number};
export type ObjectId = keyof typeof memoryWall.objects;
export type RoomTool = "activity"|"chat"|"assistant"|"music";
export type Slot = {frame:Rect;controls:Rect};
export const objects:readonly ObjectId[]=["catalog","chat","ai","music"];
export const objectTool:Record<ObjectId,RoomTool>={catalog:"activity",chat:"chat",ai:"assistant",music:"music"};
export const referenceWidth=1672,referenceHeight=941;
// Capacity is a preview constraint; live geometry follows the actual roster.
export function memoryWallLayout(capacity:number,occupied?:number):{slots:Slot[];shelf:Record<ObjectId,Rect>} {
  const count=occupied===undefined?Math.max(2,Math.min(10,Number.isFinite(capacity)?Math.round(capacity):2)):Math.max(0,Math.min(10,Number.isFinite(occupied)?Math.round(occupied):0));
  const rows=count===0?[]:count===1?[1]:memoryWall.desktop_rows[String(count) as keyof typeof memoryWall.desktop_rows];
  const zoneW=1040,zoneH=590,gap=19,ratio=283/416;
  const maxH=rows.length?(zoneH-gap*(rows.length-1))/rows.length:0;
  const widths=rows.map(k=>Math.min((zoneW-gap*(k-1))/k,maxH/ratio,count===1?540:Infinity));
  if(count===5){widths[0]=Math.min(widths[0],410);widths[1]=Math.min(widths[1],340);}
  const total=widths.reduce((sum,w)=>sum+w*ratio,0)+Math.max(0,rows.length-1)*gap;
  let y=44+(zoneH-total)/2;
  const slots:Slot[]=[];
  rows.forEach((k,r)=>{const w=widths[r],h=w*ratio,left=(referenceWidth-k*w-(k-1)*gap)/2;for(let c=0;c<k;c++){const x=left+c*(w+gap);slots.push({frame:{x,y,w,h},controls:{x:x+w*.04146,y:y+h*.85618,w:w*.90976,h:h*.125}});}y+=h+gap;});
  const bottom=rows.length?y-gap:44,baseline=881;
  const sizes=objects.map(id=>{const b=memoryWall.objects[id],h=id==="ai"?Math.min(b[3]*referenceHeight,Math.max(1,baseline-bottom-8)):b[3]*referenceHeight;return {id,h,w:h*(b[2]*referenceWidth)/(b[3]*referenceHeight)};});
  const shelfGap=26,totalW=sizes.reduce((sum,v)=>sum+v.w,0)+shelfGap*(sizes.length-1);
  let x=(referenceWidth-totalW)/2;const shelf={} as Record<ObjectId,Rect>;
  for(const item of sizes){shelf[item.id]={x,y:baseline-item.h,w:item.w,h:item.h};x+=item.w+shelfGap;}
  return {slots,shelf};
}
export function rectStyle(r:Rect){return {left:`${r.x/referenceWidth*100}%`,top:`${r.y/referenceHeight*100}%`,width:`${r.w/referenceWidth*100}%`,height:`${r.h/referenceHeight*100}%`};}
