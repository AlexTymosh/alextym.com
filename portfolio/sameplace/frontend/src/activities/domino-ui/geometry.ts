/** Local-only domino geometry. The authoritative board is a tree of logical ports. */
export type Tile = string;
export type BoardRow = {tile:Tile;parent:string|null;closed:boolean};
export type Point = {x:number;y:number};
export type Direction = 0|1|2|3;
export type Bend = 0|1|-1;
export type Placed = {row:BoardRow;near:Point;far:Point;direction:Direction;flow?:Direction;values:[number,number]};
export type Port = {anchor:Point;direction:Direction;value:number;centeredSide?:boolean;bendOffset?:boolean};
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
  const make=(i:number,anchor:Point,d:Direction,centeredSide=false,bendOffset=false):[string,Port]=>[`${p.row.tile}/${i}`,{anchor,direction:d,value:v,centeredSide,bendOffset}];
  if(root){const center={x:(p.near.x+p.far.x)/2,y:(p.near.y+p.far.y)/2};const all=[make(0,p.near,2),make(1,p.far,0)];if(topology!=="two")all.push(make(2,center,3,true),make(3,center,1,true));return all;}
  const flow=p.flow??p.direction;
  const center={x:(p.near.x+p.far.x)/2,y:(p.near.y+p.far.y)/2};
  const all=[make(0,p.flow===undefined?p.far:center,flow,p.flow!==undefined,p.flow!==undefined)];
  if(topology==="all_doubles"&&p.values[0]===v)all.push(make(1,p.near,turn(flow,-1)),make(2,p.far,turn(flow,1)));
  return all;
}
export function candidate(port:Port,row:BoardRow,bend:Bend):Placed|null{
  const [a,b]=values(row.tile);if(a!==port.value&&b!==port.value)return null;
  // A central side connects at its midpoint, never at an offset half.
  if(port.centeredSide&&bend!==0&&!port.bendOffset)return null;
  const d=turn(port.direction,bend),v=vector[d];
  const anchor=port.bendOffset&&bend!==0?{x:port.anchor.x+v.x/2,y:port.anchor.y+v.y/2}:port.anchor;
  const center=add(anchor,d);
  // A double on a straight end is transverse (T); on a side bend it is longitudinal (L).
  if(a===b&&bend===0&&!port.centeredSide){
    const axis=turn(d,1),v=vector[axis];
    const near={x:center.x-v.x/2,y:center.y-v.y/2},far=add(near,axis);
    return {row,near,far,direction:axis,flow:d,values:[a,b]};
  }
  return {row,near:center,far:add(center,d),direction:d,values:a===port.value?[a,b]:[b,a]};
}
export function free(layout:Layout,p:Placed):boolean{
  // The centre of a transverse double sits on a half-cell. Test actual
  // square interiors, not merely equality of grid keys.
  return !layout.tiles.some(t=>[t.near,t.far].some(a=>[p.near,p.far].some(b=>Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1)));
}
/** Backtracking is bounded. Prefer local orientation hints; never change the server tree.
 * An expanded viewBox is a fallback, rather than overwriting or stacking tiles. */
export function layoutBoard(board:BoardRow[],topology:string,hints:Readonly<Record<string,Bend>>={},strict=false):Layout|null{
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
    const bends=strict?[preferred]:[preferred,...([0,-1,1] as Bend[]).filter(b=>b!==preferred)];
    // Fit new, unhinted branches to a wide tabletop. Existing explicit bends
    // and strict local subtree rotations always retain their original priority.
    if(!strict&&!Object.prototype.hasOwnProperty.call(hints,row.tile)){
      const points=layout.tiles.flatMap(p=>[p.near,p.far]);
      const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
      const minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
      const cost=(bend:Bend)=>{const p=candidate(port,row,bend);if(!p||!free(layout,p))return Infinity;
        const width=Math.max(maxX,p.near.x,p.far.x)-Math.min(minX,p.near.x,p.far.x)+1;
        const height=Math.max(maxY,p.near.y,p.far.y)-Math.min(minY,p.near.y,p.far.y)+1;
        return Math.max((width+2)/2.5,height+2)+width*height*.012+(bend===0?0:.12);};
      bends.sort((a,b)=>cost(a)-cost(b));
    }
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
    const row:BoardRow={tile,parent:entry.end,closed:false};
    const direct:Snap[]=[];
    for(const bend of [0,-1,1] as Bend[]){const p=candidate(port,row,bend);if(p&&free(layout,p))direct.push({tile,end:entry.end,bend,placed:p,reflow:false});}
    if(direct.length){result.push(...direct);continue;}
    // Compute a single bounded fallback only if the port has no direct geometric snap.
    const reflow=layoutBoard([...board,row],topology);const next=reflow?.tiles[reflow.tiles.length-1];
    if(reflow&&next)result.push({tile,end:entry.end,bend:actualBends(reflow,topology)[tile]??0,placed:next,reflow:true});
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

/** Derive the actual current bends, including orientations chosen by backtracking. */
export function actualBends(layout:Layout,topology:string):Record<string,Bend>{
  const result:Record<string,Bend>={},ports=new Map<string,Port>();
  for(let i=0;i<layout.tiles.length;i++){const p=layout.tiles[i];
    if(p.row.parent!==null){const port=ports.get(p.row.parent);if(!port)throw Error("INVALID_LAYOUT");
      const d=((p.flow??p.direction)-port.direction+4)%4;if(d===2)throw Error("INVALID_LAYOUT");
      result[p.row.tile]=d===3?-1:d as Bend;ports.delete(p.row.parent);}
    for(const [id,port] of newPorts(p,i===0,topology))ports.set(id,port);
  }return result;
}
export type BranchTarget={bend:Bend;layout:Layout;hints:Record<string,Bend>;placed:Placed};
/** Strict rotation of the connected subtree. All unrelated tiles stay put.
 * Collision candidates are omitted, never repaired by moving unrelated branches. */
export function branchTargets(layout:Layout,board:BoardRow[],tile:Tile,topology:string):BranchTarget[]{
  if(!board.some(r=>r.tile===tile&&r.parent!==null))return [];
  const current=actualBends(layout,topology),result:BranchTarget[]=[];
  for(const bend of [0,-1,1] as Bend[]){
    const hints={...current,[tile]:bend},next=layoutBoard(board,topology,hints,true);
    const placed=next?.tiles.find(p=>p.row.tile===tile);
    if(next&&placed)result.push({bend,layout:next,hints,placed});
  }return result;
}
export function magnetic<T extends {placed:Placed;bend:Bend}>(choices:readonly T[],point:Point,previous:T|null,enter=1.1,leave=1.55):T|null{
  const distance=(v:T)=>Math.hypot(point.x-(v.placed.near.x+v.placed.far.x)/2,point.y-(v.placed.near.y+v.placed.far.y)/2);
  if(previous&&choices.includes(previous)&&distance(previous)<=leave)return previous;
  let result:T|null=null,best=enter;for(const item of choices){const d=distance(item);if(d<best){result=item;best=d;}}return result;
}
