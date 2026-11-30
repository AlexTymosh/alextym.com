import type { Input, Presentation, PresentationContext } from "./presentation";
import type { JsonValue } from "./wire.generated";

type Obj = Record<string, JsonValue>;
type Card = {suit:string;rank:number};
type Label = (key:string)=>string;
const object = (value:JsonValue|undefined):Obj => value!==null && typeof value==="object" && !Array.isArray(value) ? value : {};
const list = (value:JsonValue|undefined):JsonValue[] => Array.isArray(value)?value:[];
export function card(value:JsonValue|undefined):Card|null {
  const c=object(value);
  return typeof c.suit==="string" && /^[SCDH]$/.test(c.suit) && typeof c.rank==="number" && Number.isInteger(c.rank) && c.rank>=7 && c.rank<=14 ? {suit:c.suit,rank:c.rank}:null;
}
export function artwork(value:JsonValue|undefined):string|null {
  const c=card(value);return c?`/sameplace/cards/${c.rank}${c.suit}.png`:null;
}
const suit:Record<string,string>={S:"\u2660",C:"\u2663",D:"\u2666",H:"\u2665"};
const ranks:Record<number,string>={11:"J",12:"Q",13:"K",14:"A"};
function cardText(c:Card){return `${ranks[c.rank]??c.rank}${suit[c.suit]}`;}
function bidText(value:JsonValue|undefined,label:Label){const b=object(value);return b.kind==="misere"||b.kind==="misere_no_widow"?label(`preferans.bid_${b.kind}`):typeof b.level==="number"?`${b.level}${typeof b.suit==="string"?suit[b.suit]??"":label("preferans.no_trump")}${b.kind==="ten_no_widow"?` ${label("preferans.no_widow")}`:""}`:"";}
export function permitted(context:PresentationContext):Record<string,Obj[]> {
  const data=object(context.view.view.command_choices), result:Record<string,Obj[]>={};
  if(context.view.role!=="player"||context.view.lifecycle!=="running")return result;
  for(const action of context.view.actions){if(Object.prototype.hasOwnProperty.call(data,action.action)&&Array.isArray(data[action.action]))result[action.action]=list(data[action.action]).map(object);}
  return result;
}

/** Lazy-loaded local table, no room media ownership or extra socket. */
export function preferans2D(root:HTMLElement,initial:PresentationContext,unavailable:string,label:Label):Presentation {
  const doc=root.ownerDocument, shell=doc.createElement("section");
  const board=doc.createElement("div"), menu=doc.createElement("div"), error=doc.createElement("p");
  shell.setAttribute("aria-label",label("activities.preferans.name"));error.setAttribute("role","alert");
  shell.append(menu,board,error);root.append(shell);
  Object.assign(board.style,{background:"#204e3b",color:"#fff8e6",borderRadius:"22px",padding:"12px",border:"4px solid #755038",display:"grid",gap:"8px",minWidth:"0"});
  let context=initial, disposed=false,suspended=false,busy=false, showLast=false, notebookOpen=false, sort=false, theme="felt", selected:Card[]=[], selectionRevision=-1;
  let received=Date.now(), clockInterval:number|undefined;
  const clocks:Array<{node:HTMLElement;remaining:number;prefix:string}>=[];
  function clearClock(){if(clockInterval!==undefined){doc.defaultView?.clearInterval(clockInterval);clockInterval=undefined;}clocks.length=0;}
  function tick(){for(const item of clocks)item.node.textContent=`${item.prefix}: ${Math.ceil(Math.max(0,item.remaining-(Date.now()-received))/1000)}s`;}
  function countdown(parent:HTMLElement,prefix:string,remaining:number){const node=create("p");parent.append(node);clocks.push({node,remaining,prefix});tick();if(clockInterval===undefined)clockInterval=doc.defaultView?.setInterval(tick,250);}
  const create=(tag:string,text?:string)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const line=(parent:HTMLElement,text:string)=>{parent.append(create("p",text));};
  const flex=(parent:HTMLElement)=>{const row=create("div");Object.assign(row.style,{display:"flex",flexWrap:"wrap",gap:"6px",alignItems:"center",justifyContent:"center"});parent.append(row);return row;};
  function button(parent:HTMLElement,text:string,fn:()=>void,blocked=false){const b=doc.createElement("button");b.type="button";b.textContent=text;b.disabled=blocked||suspended||busy;b.addEventListener("click",()=>{if(!disposed&&!suspended&&!busy)fn();});parent.append(b);return b;}
  function send(input:Input,revision:number){if(disposed||suspended||busy||context.view.revision!==revision||!Object.prototype.hasOwnProperty.call(permitted(context),input.action))return;busy=true;error.textContent="";draw();const captured=context;void captured.submit(input).catch(()=>{if(!disposed)error.textContent=unavailable;}).finally(()=>{busy=false;draw();});}
  function image(parent:HTMLElement,c:Card|null,click?:()=>void,chosen=false){
    const el=create(click?"button":"span");if(el instanceof HTMLButtonElement){el.type="button";el.disabled=suspended||busy;el.addEventListener("click",()=>{if(!disposed&&!suspended&&!busy)click?.();});}
    Object.assign(el.style,{display:"inline-flex",padding:"1px",width:"clamp(28px,6vw,58px)",aspectRatio:"2/3",borderRadius:"5px",border:chosen?"3px solid #ffd859":"1px solid #bba88b",boxSizing:"border-box",overflow:"hidden",background:c?"#fff9eb":"repeating-linear-gradient(45deg,#963944,#963944 4px,#e9cfb5 5px,#963944 7px)"});
    if(c){const img=doc.createElement("img");img.src=artwork(c)!;img.alt=cardText(c);img.draggable=false;img.style.width="100%";img.style.height="100%";img.style.objectFit="contain";el.append(img);el.setAttribute("aria-label",cardText(c));}
    else el.setAttribute("aria-label",label("preferans.hidden_card"));parent.append(el);
  }
  function draw(){
    if(disposed)return;
    // Clear former private DOM on every suspend/revision. No retained detached card nodes.
    clearClock();board.replaceChildren();menu.replaceChildren();
    if(suspended){shell.hidden=true;selected=[];return;}shell.hidden=false;
    const revision=context.view.revision, data=context.view.view, allowed=permitted(context);
    if(selectionRevision!==revision){selected=[];selectionRevision=revision;}
    const mine=typeof data.my_seat==="number"?data.my_seat:null, anchor=mine??0;
    if(!data.session_phase){line(board,label("preferans.social_only"));return;}
    const toolbar=flex(menu);
    button(toolbar,label("preferans.notebook"),()=>{notebookOpen=!notebookOpen;draw();});
    button(toolbar,label("preferans.last_trick"),()=>{showLast=!showLast;draw();});
    button(toolbar,label("preferans.sort"),()=>{sort=!sort;draw();});
    button(toolbar,label("preferans.theme"),()=>{theme=theme==="felt"?"blue":theme==="blue"?"wood":"felt";draw();});
    board.style.background=theme==="felt"?"#204e3b":theme==="blue"?"#203b59":"#61452f";
    const heading=create("strong",`${label("preferans.round")} ${data.round_no??0} — ${label(`preferans.phase_${String(data.session_phase)==="playing"?String(data.phase):String(data.session_phase)}`)}`);board.append(heading);
    const counts=list(data.hand_counts), tricks=list(data.tricks_won), open=list(data.open_hands).map(object);
    const name=(i:number)=>i===mine?label("preferans.you"):`${label("preferans.seat")} ${i+1}`;
    const seat=(parent:HTMLElement,i:number)=>{
      const panel=create("div");Object.assign(panel.style,{minWidth:"0",textAlign:"center",padding:"4px",borderRadius:"8px",outline:data.controller===i?"2px solid #ffd859":"none"});parent.append(panel);
      const call=object(list(data.auction_calls)[i]);line(panel,`${name(i)}${data.dealer===i?` · ${label("preferans.dealer")}`:""} · ${label("preferans.tricks")}: ${tricks[i]??0}${call.kind?` · ${call.bid?bidText(call.bid,label):label(`preferans.action_${String(call.kind)}`)}`:""}`);
      if(i!==mine){const hand=flex(panel), visible=open.find(h=>h.seat===i);if(visible){for(const c of list(visible.cards))image(hand,card(c));}else if(typeof counts[i]==="number"){for(let j=0;j<Math.min(12,Number(counts[i]));j++)image(hand,null);}}
    };
    const opponents=flex(board);seat(opponents,(anchor+1)%3);seat(opponents,(anchor+2)%3);if(mine===null)seat(opponents,anchor);
    const center=flex(board);line(center,`${label("preferans.contract")}: ${bidText(data.contract??data.high_bid,label)||"—"}`);
    const played=list(showLast?data.last_trick:data.trick).map(object);
    for(const entry of played){const part=create("div");line(part,name(Number(entry.owner)));image(part,card(entry.card));center.append(part);}
    if(list(data.widow).length){const w=flex(board);line(w,label("preferans.widow"));for(const c of list(data.widow))image(w,card(c));}
    const ownDiscard=list(data.own_discard);if(ownDiscard.length){const d=create("details");d.append(create("summary",label("preferans.discarded")));const row=flex(d);for(const c of ownDiscard)image(row,card(c));board.append(d);}
    const claim=object(data.claim);if(claim.seat!==undefined&&list(claim.cards).length){const row=flex(board);line(row,label("preferans.claim_cards"));for(const c of list(claim.cards))image(row,card(c));}
    if(mine!==null){
      seat(board,mine);const row=flex(board);let cards=list(allowed.discard!==undefined?data.discard_options:data.hand).map(card).filter((c):c is Card=>c!==null);
      if(sort)cards=cards.slice().sort((a,b)=>"SCDH".indexOf(a.suit)-"SCDH".indexOf(b.suit)||a.rank-b.rank);
      for(const c of cards){const play=allowed.play?.find(p=>p.owner===mine&&card(p.card)?.suit===c.suit&&card(p.card)?.rank===c.rank);const same=(x:Card)=>x.rank===c.rank&&x.suit===c.suit;image(row,c,allowed.discard!==undefined?()=>{selected=selected.some(same)?selected.filter(x=>!same(x)):selected.length<2?[...selected,c]:selected;draw();}:play?()=>send({action:"play",payload:play},revision):undefined,selected.some(same));}
      if(allowed.discard!==undefined){button(row,label("preferans.action_discard"),()=>send({action:"discard",payload:{cards:selected}},revision),selected.length!==2);button(row,label("preferans.hide_discard"),()=>send({action:"discard",payload:{cards:selected,hide_under_sheet:true}},revision),selected.length!==2);}
    }
    const score=object(data.score);if(notebookOpen){const sheet=create("div");Object.assign(sheet.style,{background:"#f9efcb",color:"#302d43",padding:"12px",borderRadius:"4px",fontFamily:"cursive"});line(sheet,`${label("preferans.notebook")} · ${label("preferans.pool")} ${score.target??""}`);const table=doc.createElement("table");for(const [key,values] of [["pool",score.pool],["hill",score.hill],["vists",score.vists]] as const){const tr=doc.createElement("tr");tr.append(create("th",label(`preferans.${key}`)));for(const value of list(values)){const td=create("td",Array.isArray(value)?value.join(" / "):String(value));td.style.padding="5px";tr.append(td);}table.append(tr);}sheet.append(table);const history=object(data.notebook);if(history.exact===true){for(const key of ["pool","hill"]){line(sheet,`${label(`preferans.${key}`)}: ${list(history[key]).map(v=>list(v).join(" → ")).join(" | ")}`);}}board.append(sheet);}
    const controls=object(data.controls), counter=object(controls.counter), undo=object(controls.undo);if(typeof counter.remaining_ms==="number")countdown(board,`${label("preferans.counter")} · ${name(Number(counter.target))} · +${counter.penalty??0}`,counter.remaining_ms);if(typeof undo.remaining_ms==="number"){countdown(board,label("preferans.undo"),undo.remaining_ms);if(typeof undo.reason==="string")line(board,undo.reason);}if(typeof data.next_deal_ms==="number")countdown(board,label("preferans.next_deal"),data.next_deal_ms);
    const final=object(data.final_settlement);if(final.reason||final.net){const table=flex(board);for(const p of list(final.players).map(object))line(table,`${name(Number(p.seat))}: ${label("preferans.net")} ${p.net_vists??0} · ${label("preferans.place")} ${p.place??"—"}`);}
    const actions=flex(board);
    for(const [action,variants] of Object.entries(allowed)){
      if(["discard","undo_request","score_adjust","punch_choose"].includes(action))continue;
      for(const payload of variants){
        if(action==="play"&&payload.owner===mine)continue;
        const detail=payload.bid?bidText(payload.bid,label):payload.card&&card(payload.card)?cardText(card(payload.card)!):typeof payload.approve==="boolean"?label(payload.approve?"preferans.yes":"preferans.no"):typeof payload.defender_target==="number"?`${label("preferans.by_own")} ${payload.defender_target}`:typeof payload.route==="string"?label(`preferans.value_${payload.route}`):typeof payload.mode==="string"?label(`preferans.value_${payload.mode}`):typeof payload.decision==="string"?label(`preferans.value_${payload.decision}`):"";
        button(actions,`${label(`preferans.action_${action}`)}${detail?` · ${detail}`:""}`,()=>{if(action==="sheet_discard"&&!doc.defaultView?.confirm(label("preferans.confirm_sheet")))return;send({action,payload},revision);});
      }
    }
    if(allowed.undo_request!==undefined){const row=flex(board), reason=doc.createElement("input");reason.maxLength=180;reason.placeholder=label("preferans.reason");row.append(reason);button(row,label("preferans.action_undo_request"),()=>send({action:"undo_request",payload:{reason:reason.value}},revision));}
    if(allowed.score_adjust!==undefined){const d=doc.createElement("details");d.append(create("summary",label("preferans.action_score_adjust")));const row=flex(d);const field=doc.createElement("select");for(const value of ["pool","hill","vist"]){const op=doc.createElement("option");op.value=value;op.textContent=label(`preferans.${value==="vist"?"vists":value}`);field.append(op);}const seatInput=doc.createElement("select"), against=doc.createElement("select");for(let i=0;i<3;i++){for(const select of [seatInput,against]){const op=doc.createElement("option");op.value=String(i);op.textContent=name(i);select.append(op);}}seatInput.setAttribute("aria-label",label("preferans.seat"));against.setAttribute("aria-label",label("preferans.debtor"));const delta=doc.createElement("input");delta.type="number";delta.min="-1000";delta.max="1000";delta.placeholder=label("preferans.delta");const reason=doc.createElement("input");reason.maxLength=180;reason.placeholder=label("preferans.reason");row.append(field,seatInput,against,delta,reason);button(row,label("preferans.apply"),()=>send({action:"score_adjust",payload:{field:field.value,seat:Number(seatInput.value),against:field.value==="vist"?Number(against.value):null,delta:Number(delta.value),reason:reason.value}},revision));board.append(d);}
    if(allowed.punch_choose!==undefined){for(const p of list(final.punch_choices).map(object).filter(p=>p.to===mine&&p.replacement===null)){const row=flex(board);line(row,`${label("preferans.replace_award")} ${name(Number(p.from))}: ${p.bare}`);const count=doc.createElement("input");count.type="number";count.min="0";count.max=String(p.bare);count.value="0";row.append(count);button(row,label("preferans.apply"),()=>send({action:"punch_choose",payload:{from:p.from,replace:Number(count.value)}},revision));}}
    if(!Object.keys(allowed).length)line(board,label("preferans.waiting"));
  }
  draw();return {update(next){context=next;received=Date.now();error.textContent="";draw();},suspend(){suspended=true;draw();},resume(){suspended=false;draw();},dispose(){disposed=true;clearClock();selected=[];board.replaceChildren();menu.replaceChildren();error.textContent="";shell.remove();}};
}
