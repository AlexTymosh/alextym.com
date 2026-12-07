/** Local-only domino geometry. The authoritative board is a tree of logical ports. */
export type Tile = string;
export type BoardRow = {tile:Tile;parent:string|null;closed:boolean};
export type Point = {x:number;y:number};
export type Direction = 0|1|2|3;
export type Bend = 0|1|-1;
export type Placed = {row:BoardRow;near:Point;far:Point;direction:Direction;values:[number,number]};
export type Port = {anchor:Point;direction:Direction;value:number};
export type Layout = {tiles:Placed[];ports:Map<string,Port>;occupied:Set<string>};
export const validTile=(v:unknown):v is Tile=>typeof v==="string"&&/^[0-6]:[0-6]$/.test(v)&&Number(v[0])<=Number(v[2]);
export const values=(tile:Tile):[number,number]=>[Number(tile[0]),Number(tile[2])];
const vector:Point[]=[{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}];
const turn=(d:Direction,b:number)=>(d+b+4)%4 as Direction;
const add=(p:Point,d:Direction):Point=>({x:p.x+vector[d].x,y:p.y+vector[d].y});
const key=(p:Point)=>`${p.x},${p.y}`;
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
function newPorts(p:Placed,root:boolean,topology:string):[string,Port][]{
  const v=p.values[1];if(p.row.closed)return [];
  const make=(i:number,anchor:Point,d:Direction):[string,Port]=>[`${p.row.tile}/${i}`,{anchor,direction:d,value:v}];
  if(root){const all=[make(0,p.near,2),make(1,p.far,0)];if(topology!=="two")all.push(make(2,p.near,3),make(3,p.far,1));return all;}
  const all=[make(0,p.far,p.direction)];
  if(topology==="all_doubles"&&p.values[0]===v)all.push(make(1,p.far,turn(p.direction,-1)),make(2,p.far,turn(p.direction,1)));
  return all;
}
export function candidate(port:Port,row:BoardRow,bend:Bend):Placed|null{
  const [a,b]=values(row.tile);if(a!==port.value&&b!==port.value)return null;
  const d=turn(port.direction,bend),near=add(port.anchor,d),far=add(near,d);
  return {row,near,far,direction:d,values:a===port.value?[a,b]:[b,a]};
}
export function free(layout:Layout,p:Placed):boolean{return !layout.occupied.has(key(p.near))&&!layout.occupied.has(key(p.far));}
/** Backtracking is bounded. Prefer local orientation hints; never change the server tree.
 * An expanded viewBox is a fallback, rather than overwriting or stacking tiles. */
export function layoutBoard(board:BoardRow[],topology:string,hints:Readonly<Record<string,Bend>>={}):Layout|null{
  const layout:Layout={tiles:[],ports:new Map(),occupied:new Set()};
  if(!board.length)return layout;
  const root:Placed={row:board[0],near:{x:0,y:0},far:{x:1,y:0},direction:0,values:values(board[0].tile)};
  function push(p:Placed,root=false){layout.tiles.push(p);layout.occupied.add(key(p.near));layout.occupied.add(key(p.far));for(const [id,port] of newPorts(p,root,topology))layout.ports.set(id,port);}
  function pop(p:Placed){layout.tiles.pop();layout.occupied.delete(key(p.near));layout.occupied.delete(key(p.far));for(const [id] of newPorts(p,false,topology))layout.ports.delete(id);}
  push(root,true);let attempts=0;
  function visit(i:number):boolean{
    if(i===board.length)return true;if(++attempts>50000)return false;
    const row=board[i],parent=row.parent!,port=layout.ports.get(parent);if(!port)return false;
    const preferred=hints[row.tile]??0;
    const bends=[preferred,...([0,-1,1] as Bend[]).filter(b=>b!==preferred)];
    for(const bend of bends){const p=candidate(port,row,bend);if(!p||!free(layout,p))continue;
      layout.ports.delete(parent);push(p);if(visit(i+1))return true;pop(p);layout.ports.set(parent,port);
    }return false;
  }
  return visit(1)?layout:null;
}
export type Snap={tile:Tile;end:string|null;bend:Bend;placed:Placed;reflow:boolean};
export function targets(layout:Layout,board:BoardRow[],tile:Tile,legal:{tile:Tile;end:string|null}[],topology:string):Snap[]{
  if(!validTile(tile))return [];
  const result:Snap[]=[];
  for(const entry of legal){if(entry.tile!==tile)continue;
    if(entry.end===null&&!board.length){const r:BoardRow={tile,parent:null,closed:false};result.push({tile,end:null,bend:0,placed:{row:r,near:{x:0,y:0},far:{x:1,y:0},direction:0,values:values(tile)},reflow:false});continue;}
    if(entry.end===null)continue;const port=layout.ports.get(entry.end);if(!port)continue;
    for(const bend of [0,-1,1] as Bend[]){const row:BoardRow={tile,parent:entry.end,closed:false};const p=candidate(port,row,bend);if(!p)continue;
      if(free(layout,p))result.push({tile,end:entry.end,bend,placed:p,reflow:false});
      // A blocked end stays playable after a deterministic local reflow.
      else if(!result.some(r=>r.end===entry.end&&!r.reflow)){
        const reflow=layoutBoard([...board,row],topology,{[tile]:bend});const next=reflow?.tiles[reflow.tiles.length-1];
        if(next)result.push({tile,end:entry.end,bend,placed:next,reflow:true});
      }
    }
  }return result;
}
export function nearest(snaps:Snap[],point:Point,maxDistance=1.45):Snap|null{
  let selected:Snap|null=null,best=maxDistance;
  for(const snap of snaps){const {near,far}=snap.placed;const d=Math.hypot(point.x-(near.x+far.x)/2,point.y-(near.y+far.y)/2);if(d<best){selected=snap;best=d;}}
  return selected;
}
export function bounds(layout:Layout|null,snaps:Snap[]=[]):[number,number,number,number]{
  const pts=[...(layout?.tiles??[]),...snaps.map(s=>s.placed)].flatMap(p=>[p.near,p.far]);
  const x0=Math.min(-5,...pts.map(p=>p.x-3)),x1=Math.max(6,...pts.map(p=>p.x+4));
  const y0=Math.min(-3,...pts.map(p=>p.y-3)),y1=Math.max(4,...pts.map(p=>p.y+4));
  return [x0,y0,x1-x0,y1-y0];
}
