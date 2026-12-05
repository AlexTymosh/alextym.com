import {classicReference,sceneRectStyle,type SceneMetrics,type SceneRect,type SceneSize} from "../../scene/geometry";
// Source V19 proportions at 100%; live count is independent of room capacity.
export const W=classicReference.width,H=classicReference.height;
export type Rect=SceneRect;
export type PropId="catalog"|"chat"|"ai"|"radio"|"domino"|"cards"|"controller";
export type GazeboTool="activity"|"chat"|"assistant"|"music"|"preferans";
export const props:readonly PropId[]=["catalog","chat","ai","radio","domino","cards","controller"];
export const actions:Record<PropId,GazeboTool|null>={catalog:"activity",chat:"chat",ai:"assistant",radio:"music",cards:"preferans",domino:null,controller:null};
export const ratios:Record<PropId,number>={catalog:562/535,chat:556/503,ai:889/1000,radio:971/680,domino:801/469,cards:451/512,controller:1403/1005};
export function gazeboLayout(capacity:number,occupied?:number,metrics:SceneMetrics={width:W,height:H,zoom:1}){
  const {width:w,height:h,zoom:z}=metrics;
  const n=Math.max(0,Math.min(6,Math.round(occupied??capacity)||0));
  // Scale relative to the measured viewport, then re-anchor. Bound decorative
  // sizes and the tabletop depth so the six-person row remains reachable.
  const depthZoom=z>1&&n>=3?1+(z-1)*.35:z;
  const th=Math.min(w*184/1494*depthZoom,h*.29*Math.min(depthZoom,1.17)),back=h-th;
  const lw=Math.min(w*.27*z,h*.48*z,w*.42),lh=lw*630/1448;
  const cw=Math.min(w*.15*z,h*.21*z,h*.25),cy=Math.max(h*.19,lh*.98);
  // Derive avatar scale from the original 100% composition, not the enlarged
  // lamp/table sizes; otherwise zooming in could make the video smaller.
  const baseBack=h-Math.min(w*184/1494,h*.29);
  const baseLh=Math.min(w*.27,h*.48)*630/1448;
  const baseCw=Math.min(w*.15,h*.21),baseCy=Math.max(h*.19,baseLh*.98);
  const baseGap=Math.min(12,w*.008),baseRowW=w*.82;
  const availableH=Math.max(1,baseBack-Math.max(baseCy+baseCw+Math.min(h*.035,20),baseLh));
  const widthFor=(k:number)=>Math.max(1,Math.min(w*.29,(baseRowW-baseGap*(k-1))/k,availableH*16/9));
  const ref4=widthFor(4),row4=4*ref4+3*baseGap,target=row4*(n===5?1.025:n===6?1.05:1);
  const baseAw=n<=4?widthFor(Math.max(1,n)):Math.max(1,(target-baseGap*(n-1))/n);
  const gap=baseGap*z,aw=Math.max(1,Math.min(baseAw*z,(w*.94-gap*(Math.max(1,n)-1))/Math.max(1,n)));
  const overlap=Math.min(3*z,th*.08);
  const margin=Math.min(w*.033,h*.065),topY=Math.max(3,Math.min(h*.072,w*.025)+h*.032);
  const x0=(w-n*aw-(n-1)*gap)/2;
  // Preserve the V19 wall anchors. At high zoom, prefer a safe height cap over
  // reducing a clickable wall object to a tiny sliver or covering a participant.
  const baseWallHeight=Math.max(...(["catalog","chat"] as const).map(id=>Math.min(h*.255,w*.17/ratios[id])));
  const wallSafeTop=topY+baseWallHeight*(1+Math.max(0,z-1)*.1)+8;
  const nearWall=n>0&&x0<margin+w*.17;
  const minTop=z>1&&nearWall?Math.max(12,wallSafeTop):12;
  const vh=Math.max(1,Math.min((n<=4?baseAw:ref4)*9/16*1.84*z,back+overlap-minTop));
  const top=back-vh+overlap;
  const slots=Array.from({length:n},(_,i)=>({x:x0+i*(aw+gap),y:top,w:aw,h:vh}));
  const objects={} as Record<PropId,Rect>;
  for(const id of ["catalog","chat"] as const){
    let ph=Math.min(h*.255*z,w*.17*z/ratios[id],w*.23/ratios[id]),pw=ph*ratios[id],x=id==="catalog"?margin:w-margin-pw;
    const intersect=slots.filter(a=>a.x<x+pw&&a.x+a.w>x);
    if(intersect.length){ph=Math.max(Math.min(ph,Math.min(...intersect.map(a=>a.y))-topY-8),Math.min(ph,38));pw=ph*ratios[id];x=id==="catalog"?margin:w-margin-pw;}
    objects[id]={x,y:topY,w:pw,h:ph};
  }
  for(const id of ["ai","radio"] as const){
    const r=ratios[id],ph=(id==="ai"?Math.min(th*.94,w*.18*z/(661/560),w*.24/r):Math.min(th*.94,w*.18*z/r))*(id==="ai"?1.26:.8),pw=ph*r;
    objects[id]={x:id==="ai"?Math.min(margin,w*.022):w-Math.min(margin,w*.022)-pw,y:back+th*(1-(id==="ai"?.35:.34))-ph,w:pw,h:ph};
  }
  const ids=["domino","cards","controller"] as const,midGap=Math.min(w*.034*z,th*.22,44*z),targets=[Math.min(w*.12*z,th*.86),Math.min(w*.068*z,th*.43),Math.min(w*.13*z,th*.94)];
  let widths=ids.map((id,i)=>Math.min(targets[i],th*.72*ratios[id])*.75*(i===1?.85:1));
  const shrink=Math.min(1,Math.max(.01,(w*.46-2*midGap)/widths.reduce((a,b)=>a+b,0)));widths=widths.map(v=>v*shrink);
  let x=(w-widths.reduce((a,b)=>a+b,0)-2*midGap)/2;const baseline=back+th*.64;
  ids.forEach((id,i)=>{const pw=widths[i],ph=pw/ratios[id],scale=id==="controller"?1.2:1;objects[id]={x:x-pw*(scale-1)/2,y:baseline+(id==="controller"?th*.08:0)-ph*scale,w:pw*scale,h:ph*scale};x+=pw+midGap;});
  return {slots,objects,table:{x:0,y:back,w,h:th},lamp:{x:(w-lw)/2,y:0,w:lw,h:lh},clock:{x:(w-cw)/2,y:cy,w:cw,h:cw}};
}
export const rectStyle=(r:Rect,size:SceneSize=classicReference)=>sceneRectStyle(r,size);
