/** Local-only domino geometry. The authoritative board is a tree of logical ports. */
export type Tile = string;
export type BoardRow = {tile:Tile;parent:string|null;closed:boolean};
export type Point = {x:number;y:number};
export type Direction = 0|1|2|3;
export type Bend = 0|1|-1;
export type Placed = {row:BoardRow;near:Point;far:Point;direction:Direction;flow?:Direction;values:[number,number];rootSide?:number;depth?:number;branch?:Direction};
export type Port = {anchor:Point;direction:Direction;value:number;centeredSide?:boolean;bendOffset?:boolean;straight?:boolean;depth?:number;branch?:Direction};
export type Layout = {tiles:Placed[];ports:Map<string,Port>;occupied:Set<string>;expanded?:boolean};
export const validTile=(v:unknown):v is Tile=>typeof v==="string"&&/^[0-6]:[0-6]$/.test(v)&&Number(v[0])<=Number(v[2]);
export const values=(tile:Tile):[number,number]=>[Number(tile[0]),Number(tile[2])];
const vector:Point[]=[{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}];
const turn=(d:Direction,b:number)=>(d+b+4)%4 as Direction;
const add=(p:Point,d:Direction):Point=>({x:p.x+vector[d].x,y:p.y+vector[d].y});
const key=(p:Point)=>`${p.x},${p.y}`;
const BENDS:readonly Bend[]=[0,-1,1];
export function readBoard(raw:unknown):BoardRow[]{
  if(!Array.isArray(raw)||raw.length>28)throw Error("INVALID_BOARD");
  const seen=new Set<string>();
  return raw.map((value,index)=>{
    if(!value||typeof value!=="object")throw Error("INVALID_BOARD");
    const r=value as BoardRow;
    if(!validTile(r.tile)||seen.has(r.tile)||typeof r.closed!=="boolean"||
       (index===0?r.parent!==null:typeof r.parent!=="string"||!/^([0-6]:[0-6])\/[0-3]$/.test(r.parent)||!seen.has(r.parent.split("/")[0])))throw Error("INVALID_BOARD");
    seen.add(r.tile);return {tile:r.tile,parent:r.parent,closed:r.closed};
  });
}
/** The root never moves or rotates. Old saves may have used either vertical port
 * for their first continuation; deterministically exchange that port with a side
 * without changing any server identity or matching value. */
function rootTile(board:BoardRow[]):Placed{
  return {row:board[0],near:{x:0,y:-.5},far:{x:0,y:.5},direction:1,values:values(board[0].tile),rootSide:Number(board[1]?.parent?.split("/")[1]??0),depth:0,branch:0};
}
export function earlyTurnAllowed(depth:number,branch:Direction):boolean{
  // First tile attached to the central double has depth 1. Transverse double
  // artwork does not change chain flow and is not a bend.
  return depth>=(branch%2===1?3:4);
}
function newPorts(p:Placed,root:boolean,topology:string,early=true):[string,Port][]{
  const v=p.values[1];if(p.row.closed)return [];
  const make=(i:number,anchor:Point,d:Direction,centeredSide=false,bendOffset=false,straight=false,depth=1,branch=d):[string,Port]=>[`${p.row.tile}/${i}`,{anchor,direction:d,value:v,centeredSide,bendOffset,straight,depth,branch}];
  const center={x:(p.near.x+p.far.x)/2,y:(p.near.y+p.far.y)/2};
  if(root){
    const order=[0,1,2,3],side=p.rootSide??0;
    if(side===2||side===3){const j=side-2;order[j]=side;order[side]=j;}
    const all=[make(order[0],center,2,true,false,true),make(order[1],center,0,true,false,true)];
    if(topology!=="two")all.push(make(order[2],p.near,3,false,false,true),make(order[3],p.far,1,false,false,true));
    return all;
  }
  const flow=p.flow??p.direction,depth=(p.depth??0)+1,branch=p.branch??flow;
  const straight=early&&!earlyTurnAllowed(depth,branch);
  const all=[make(0,p.flow===undefined?p.far:center,flow,p.flow!==undefined,p.flow!==undefined,straight,depth,branch)];
  if(topology==="all_doubles"&&p.values[0]===v)all.push(make(1,p.near,turn(flow,-1),false,false,straight,depth,branch),make(2,p.far,turn(flow,1),false,false,straight,depth,branch));
  return all;
}
export function candidate(port:Port,row:BoardRow,bend:Bend):Placed|null{
  const [a,b]=values(row.tile);if(a!==port.value&&b!==port.value)return null;
  if(bend!==0&&(row.closed||port.straight||port.centeredSide&&!port.bendOffset))return null;
  const d=turn(port.direction,bend),v=vector[d];
  const anchor=port.bendOffset&&bend!==0?{x:port.anchor.x+v.x/2,y:port.anchor.y+v.y/2}:port.anchor;
  const center=add(anchor,d),meta={depth:port.depth??1,branch:port.branch??port.direction};
  if(a===b&&bend===0&&!port.centeredSide){
    const axis=turn(d,1),v=vector[axis];
    const near={x:center.x-v.x/2,y:center.y-v.y/2},far=add(near,axis);
    return {row,near,far,direction:axis,flow:d,values:[a,b],...meta};
  }
  return {row,near:center,far:add(center,d),direction:d,values:a===port.value?[a,b]:[b,a],...meta};
}
export function free(layout:Layout,p:Placed):boolean{
  return !layout.tiles.some(t=>[t.near,t.far].some(a=>[p.near,p.far].some(b=>Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1)));
}
/** Prevent a return leg from hugging an earlier parallel leg of the same branch.
 * Coordinates are in tile-width cells. Two clear widths require a centreline gap >= 3.
 * Transverse doubles and the central junction are not parallel runs. */
export function returnClearance(layout:Layout,p:Placed):boolean{
  if(p.flow!==undefined||p.branch===undefined||p.depth===undefined)return true;
  const vertical=p.direction%2===1, along=(q:Point)=>vertical?q.y:q.x, across=(q:Point)=>vertical?q.x:q.y;
  const lo=Math.min(along(p.near),along(p.far))-.5,hi=Math.max(along(p.near),along(p.far))+.5;
  return !layout.tiles.some(t=>{
    if(t.flow!==undefined||t.branch!==p.branch||t.depth===undefined||p.depth!-t.depth<3||t.direction%2!==p.direction%2)return false;
    const gap=Math.abs(across(t.near)-across(p.near));
    const tlo=Math.min(along(t.near),along(t.far))-.5,thi=Math.max(along(t.near),along(t.far))+.5;
    return gap>0&&gap<3&&Math.min(hi,thi)-Math.max(lo,tlo)>.001;
  });
}
/** The central double is zero. Work on the unlimited logical plane, not pixels.
 * A closed branch may permit a return towards an axis; never squeeze a return
 * leg into the two-cell clearance. Side ports of all-doubles are separate
 * logical branches, not an ordinary bend of their parent's continuation. */
export function axisAllowed(layout:Layout,port:Port,row:BoardRow,bend:Bend):boolean{
  const branch=port.branch??port.direction,depth=port.depth??1;
  const origin=port.anchor,axisHorizontal=branch%2===0;
  if(bend===0){
    // Six horizontal tiles at most along the root X axis. A closing double
    // must remain transverse; the solver can turn an earlier tile instead.
    return !(axisHorizontal&&port.direction===branch&&Math.abs(origin.y)<.01&&depth>6);
  }
  if(!earlyTurnAllowed(depth,branch))return false;
  const d=turn(port.direction,bend),v=vector[d];
  const towards=v.x!==0?origin.x*v.x<0:origin.y*v.y<0;
  if(!towards)return true;
  const distance=Math.abs(v.x!==0?origin.x:origin.y);
  const side:Direction=v.x!==0?(origin.x>0?0:2):(origin.y>0?1:3);
  return distance>=3&&layout.tiles.some(t=>t.branch===side&&t.row.closed&&t.values[0]===t.values[1]&&t.row.tile!==row.tile);
}
function turnPreference(port:Port,bend:Bend,stockPresent:boolean):number{
  const branch=port.branch??port.direction;
  if(bend===0)return 0;
  if(port.direction!==branch)return 0;
  const next=turn(port.direction,bend);
  return (branch===0&&next!==3)||(stockPresent&&branch===1&&next!==2)?1:0;
}
/** Bounded backtracking. Compatibility routing is explicitly flagged; the
 * authoritative board and matching values are never changed for aesthetics. */
function solve(board:BoardRow[],topology:string,hints:Readonly<Record<string,Bend>>,strict:boolean,early:boolean,clearance=true,axes=true,stockPresent=true):Layout|null{
  const layout:Layout={tiles:[],ports:new Map(),occupied:new Set()};
  if(!board.length)return layout;
  const root=rootTile(board);
  function push(p:Placed,root=false){layout.tiles.push(p);layout.occupied.add(key(p.near));layout.occupied.add(key(p.far));for(const [id,port] of newPorts(p,root,topology,early))layout.ports.set(id,port);}
  function pop(p:Placed){layout.tiles.pop();layout.occupied.delete(key(p.near));layout.occupied.delete(key(p.far));for(const [id] of newPorts(p,false,topology,early))layout.ports.delete(id);}
  push(root,true);let attempts=0;
  function visit(i:number):boolean{
    if(i===board.length)return true;if(++attempts>100000)return false;
    const row=board[i],parent=row.parent!,port=layout.ports.get(parent);if(!port)return false;
    const preferred=hints[row.tile]??0;
    const bends:Bend[]=strict?[preferred]:[preferred,...BENDS.filter(b=>b!==preferred)];
    if(!strict&&!Object.prototype.hasOwnProperty.call(hints,row.tile)){
      const points=layout.tiles.flatMap(p=>[p.near,p.far]);
      const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
      const minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
      const cost=(bend:Bend)=>{const p=candidate(port,row,bend);if(!p||!free(layout,p)||clearance&&!returnClearance(layout,p)||axes&&!axisAllowed(layout,port,row,bend))return Infinity;
        const width=Math.max(maxX,p.near.x,p.far.x)-Math.min(minX,p.near.x,p.far.x)+1;
        const height=Math.max(maxY,p.near.y,p.far.y)-Math.min(minY,p.near.y,p.far.y)+1;
        return Math.max((width+2)/2.5,height+2)+width*height*.012+(bend===0?0:.12)+(axes?turnPreference(port,bend,stockPresent):0);};
      bends.sort((a,b)=>cost(a)-cost(b));
    }
    for(const bend of bends){const p=candidate(port,row,bend);if(!p||!free(layout,p)||clearance&&!returnClearance(layout,p)||axes&&!axisAllowed(layout,port,row,bend))continue;
      layout.ports.delete(parent);push(p);if(visit(i+1))return true;pop(p);layout.ports.set(parent,port);
    }return false;
  }
  return visit(1)?layout:null;
}
export function layoutBoard(board:BoardRow[],topology:string,hints:Readonly<Record<string,Bend>>={},strict=false,stockPresent=true):Layout|null{
  const preferred=solve(board,topology,hints,strict,true,true,true,stockPresent);
  if(preferred)return preferred;
  if(strict){
    // A manual hint cannot weaken rules on a board with a compliant layout.
    if(solve(board,topology,{},false,true,true,true,stockPresent))return null;
    const exact=solve(board,topology,hints,true,false,false,false,stockPresent);
    return exact?{...exact,expanded:true}:null;
  }
  // A complex all-doubles tree or a closed-double junction can make the
  // geometric preferences mutually impossible. Preserve legal moves and make
  // exceptional routing observable instead of silently claiming success.
  if(board.length>1&&board.slice(1).every(r=>Object.prototype.hasOwnProperty.call(hints,r.tile))){
    const exact=solve(board,topology,hints,true,false,false,false,stockPresent);if(exact)return {...exact,expanded:true};
  }
  const compatible=solve(board,topology,hints,false,true,true,false,stockPresent)??solve(board,topology,hints,false,false,true,false,stockPresent)??solve(board,topology,hints,false,false,false,false,stockPresent);
  return compatible?{...compatible,expanded:true}:null;
}
export type Snap={tile:Tile;end:string|null;bend:Bend;placed:Placed;reflow:boolean};
/** First continuation is limited to the two equivalent horizontal root ports.
 * Remaining ports stay in the authoritative logical tree. */
export function openingSide(end:string|null,board:readonly BoardRow[]):boolean{
  return board.length!==1||end===null||end===`${board[0].tile}/0`||end===`${board[0].tile}/1`;
}
export function targets(layout:Layout,board:BoardRow[],tile:Tile,legal:{tile:Tile;end:string|null}[],topology:string,stockPresent=true):Snap[]{
  if(!validTile(tile))return [];
  const result:Snap[]=[];
  for(const entry of legal){if(entry.tile!==tile||!openingSide(entry.end,board))continue;
    if(entry.end===null&&!board.length){const r:BoardRow={tile,parent:null,closed:false};result.push({tile,end:null,bend:0,placed:rootTile([r]),reflow:false});continue;}
    if(entry.end===null)continue;const port=layout.ports.get(entry.end);if(!port)continue;
    const row:BoardRow={tile,parent:entry.end,closed:false};
    const direct:Snap[]=[];
    for(const bend of BENDS){const p=candidate(port,row,bend);if(p&&free(layout,p)&&returnClearance(layout,p)&&(!layout.expanded?axisAllowed(layout,port,row,bend):true))direct.push({tile,end:entry.end,bend,placed:p,reflow:false});}
    if(direct.length){result.push(...direct);continue;}
    const reflow=layoutBoard([...board,row],topology,{},false,stockPresent);const next=reflow?.tiles[reflow.tiles.length-1];
    if(reflow&&next)result.push({tile,end:entry.end,bend:actualBends(reflow,topology)[tile]??0,placed:next,reflow:true});
  }return result;
}
export function nearest(snaps:Snap[],point:Point,maxDistance=1.45):Snap|null{
  let selected:Snap|null=null,best=maxDistance;
  for(const snap of snaps){const {near,far}=snap.placed;const d=Math.hypot(point.x-(near.x+far.x)/2,point.y-(near.y+far.y)/2);if(d<best){selected=snap;best=d;}}
  return selected;
}
/** SVG cell coordinates include .5 for the cell centre. Symmetric extents
 * guarantee that the opening double stays at the physical viewport centre. */
export function bounds(layout:Layout|null,snaps:Snap[]=[]):[number,number,number,number]{
  const pts=[...(layout?.tiles??[]),...snaps.map(s=>s.placed)].flatMap(p=>[p.near,p.far]);
  const hx=Math.max(5.5,...pts.map(p=>Math.abs(p.x)+3.5));
  const hy=Math.max(3.5,...pts.map(p=>Math.abs(p.y)+3.5));
  return [.5-hx,.5-hy,2*hx,2*hy];
}
export function actualBends(layout:Layout,topology:string):Record<string,Bend>{
  const result:Record<string,Bend>={},ports=new Map<string,Port>();
  for(let i=0;i<layout.tiles.length;i++){const p=layout.tiles[i];
    if(p.row.parent!==null){const port=ports.get(p.row.parent);if(!port)throw Error("INVALID_LAYOUT");
      const d=((p.flow??p.direction)-port.direction+4)%4;if(d===2)throw Error("INVALID_LAYOUT");
      result[p.row.tile]=d===3?-1:d as Bend;ports.delete(p.row.parent);}
    for(const [id,port] of newPorts(p,i===0,topology,false))ports.set(id,port);
  }return result;
}
export type BranchTarget={bend:Bend;layout:Layout;hints:Record<string,Bend>;placed:Placed};
export function branchTargets(layout:Layout,board:BoardRow[],tile:Tile,topology:string,stockPresent=true):BranchTarget[]{
  if(!board.some(r=>r.tile===tile&&r.parent!==null))return [];
  const current=actualBends(layout,topology),result:BranchTarget[]=[];
  for(const bend of BENDS){
    const hints={...current,[tile]:bend},next=layout.expanded?solve(board,topology,hints,true,false,false,false,stockPresent):solve(board,topology,hints,true,true,true,true,stockPresent);
    const placed=next?.tiles.find(p=>p.row.tile===tile);
    if(next&&placed)result.push({bend,layout:next,hints,placed});
  }return result;
}
export function magnetic<T extends {placed:Placed;bend:Bend}>(choices:readonly T[],point:Point,previous:T|null,enter=1.1,leave=1.55):T|null{
  const distance=(v:T)=>Math.hypot(point.x-(v.placed.near.x+v.placed.far.x)/2,point.y-(v.placed.near.y+v.placed.far.y)/2);
  if(previous&&choices.includes(previous)&&distance(previous)<=leave)return previous;
  let result:T|null=null,best=enter;for(const item of choices){const d=distance(item);if(d<best){result=item;best=d;}}return result;
}
