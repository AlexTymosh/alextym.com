// Pure V19 geometry; live count is independent of room capacity.
export const W=1600,H=900;
export type Rect={x:number;y:number;w:number;h:number};
export type PropId="catalog"|"chat"|"ai"|"radio"|"domino"|"cards"|"controller";
export type GazeboTool="activity"|"chat"|"assistant"|"music"|"preferans";
export const props:readonly PropId[]=["catalog","chat","ai","radio","domino","cards","controller"];
export const actions:Record<PropId,GazeboTool|null>={catalog:"activity",chat:"chat",ai:"assistant",radio:"music",cards:"preferans",domino:null,controller:null};
export const ratios:Record<PropId,number>={catalog:562/535,chat:556/503,ai:889/1000,radio:971/680,domino:801/469,cards:451/512,controller:1403/1005};
export function gazeboLayout(capacity:number,occupied?:number){
 const n=Math.max(0,Math.min(6,Math.round(occupied??capacity)||0));
 const th=Math.min(W*184/1494,H*.29),back=H-th;
 const lw=Math.min(W*.27,H*.48),lh=lw*630/1448,cw=Math.min(W*.15,H*.21),cy=Math.max(H*.19,lh*.98);
 const gap=Math.min(12,W*.008),rowW=W*.82,availableH=Math.max(1,back-Math.max(cy+cw+Math.min(H*.035,20),lh));
 const widthFor=(k:number)=>Math.max(1,Math.min(W*.29,(rowW-gap*(k-1))/k,availableH*16/9));
 const ref4=widthFor(4),row4=4*ref4+3*gap,target=row4*(n===5?1.025:n===6?1.05:1);
 const aw=n<=4?widthFor(Math.max(1,n)):Math.max(1,(target-gap*(n-1))/n);
 const vh=Math.max(1,(n<=4?aw:ref4)*9/16*1.84),top=Math.max(12,back-vh+Math.min(3,th*.08)),x0=(W-n*aw-(n-1)*gap)/2;
 const slots=Array.from({length:n},(_,i)=>({x:x0+i*(aw+gap),y:top,w:aw,h:back-top}));
 const margin=Math.min(W*.033,H*.065),topY=Math.max(3,Math.min(H*.072,W*.025)+H*.032);
 const objects={} as Record<PropId,Rect>;
 for(const id of ["catalog","chat"] as const){let ph=Math.min(H*.255,W*.17/ratios[id]),pw=ph*ratios[id],x=id==="catalog"?margin:W-margin-pw;
  const intersect=slots.filter(a=>a.x<x+pw&&a.x+a.w>x);if(intersect.length){ph=Math.max(Math.min(ph,Math.min(...intersect.map(a=>a.y))-topY-8),Math.min(ph,38));pw=ph*ratios[id];x=id==="catalog"?margin:W-margin-pw;}objects[id]={x,y:topY,w:pw,h:ph};}
 for(const id of ["ai","radio"] as const){const r=ratios[id],ph=(id==="ai"?Math.min(th*.94,W*.18/(661/560),W*.24/r):Math.min(th*.94,W*.18/r))*(id==="ai"?1.26:.8),pw=ph*r;
  objects[id]={x:id==="ai"?Math.min(margin,W*.022):W-Math.min(margin,W*.022)-pw,y:back+th*(1-(id==="ai"?.35:.34))-ph,w:pw,h:ph};}
 const ids=["domino","cards","controller"] as const,midGap=Math.min(W*.034,th*.22,44),targets=[Math.min(W*.12,th*.86),Math.min(W*.068,th*.43),Math.min(W*.13,th*.94)];
 let widths=ids.map((id,i)=>Math.min(targets[i],th*.72*ratios[id])*.75*(i===1?.85:1));const shrink=Math.min(1,Math.max(.01,(W*.46-2*midGap)/widths.reduce((a,b)=>a+b,0)));widths=widths.map(v=>v*shrink);
 let x=(W-widths.reduce((a,b)=>a+b,0)-2*midGap)/2;const baseline=back+th*.64;
 ids.forEach((id,i)=>{const pw=widths[i],ph=pw/ratios[id],scale=id==="controller"?1.2:1;objects[id]={x:x-pw*(scale-1)/2,y:baseline+(id==="controller"?th*.08:0)-ph*scale,w:pw*scale,h:ph*scale};x+=pw+midGap;});
 return {slots,objects,table:{x:0,y:back,w:W,h:th},lamp:{x:(W-lw)/2,y:0,w:lw,h:lh},clock:{x:(W-cw)/2,y:cy,w:cw,h:cw}};
}
export const rectStyle=(r:Rect)=>({left:`${r.x/W*100}%`,top:`${r.y/H*100}%`,width:`${r.w/W*100}%`,height:`${r.h/H*100}%`});
