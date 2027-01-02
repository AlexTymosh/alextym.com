/** BOC04 maritime paper-cut art. World units are authoritative grid cells.
 * No input, networking, timers, simulation, image downloads or state mutation.
 */
export const MOTIFS = ["anchor", "fish", "shell", "leaf", "waves", "wheel", "compass", "lifebuoy"] as const;
export const MARITIME_COLORS = ["#df645b", "#438bc8", "#e6ad35", "#70aa57", "#a176cb", "#dc8754", "#45afb6", "#696da5"] as const;
const CELL_UNIT=256;
type Grid={width:number;height:number;owners:readonly number[];protected:readonly number[]};
type Vessel={seat:number;heading:number;protected_ticks:number;anchor:number|null;path:readonly number[];position:readonly [number,number]|null;suspended:boolean};
const TAU=2*Math.PI;
/** Runtime textures are reproducible original artwork, not reference crops.
 * Source dimensions and repeat units are also recorded in the asset manifest. */
export const ART_RESOURCES={water:{pixels:256,world:8},paper:{pixels:128,world:3.3},motif:{pixels:192,world:5.4}} as const;
function noise(x:number,y:number,seed:number){
  let v=Math.imul(x+seed,374761393)+Math.imul(y,668265263);v=Math.imul(v^(v>>>13),1274126177);return ((v^(v>>>16))>>>0)/4294967296;
}
/** Periodic, deterministic waves. Opposite edges share the same continuous signal. */
export function waterTone(x:number,y:number):number {
  const a=x*TAU,b=y*TAU;
  const warp=1.9*Math.sin(a+2*b)+.9*Math.cos(3*a-b)+.35*Math.sin(7*a+4*b);
  const ripple=Math.pow(Math.max(0,Math.cos(3*a+8*b+warp)),12);
  const cross=Math.pow(Math.max(0,Math.cos(5*a-3*b-warp)),18);
  return 4*Math.sin(a+2*b+warp)+3*Math.sin(2*a-3*b)+11*ripple+5*cross;
}
function circle(c:CanvasRenderingContext2D,x:number,y:number,r:number){c.beginPath();c.arc(x,y,r,0,TAU);}
function line(c:CanvasRenderingContext2D,...points:number[]){c.beginPath();c.moveTo(points[0],points[1]);for(let i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);c.stroke();}
function polygon(c:CanvasRenderingContext2D,...points:number[]){c.beginPath();c.moveTo(points[0],points[1]);for(let i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);c.closePath();c.fill();}
function motif(c:CanvasRenderingContext2D,seat:number){
  c.lineWidth=.11;c.lineCap="round";c.lineJoin="round";
  switch(seat){
    case 0: // anchor
      circle(c,0,-.37,.12);c.stroke();line(c,0,-.24,0,.47);line(c,-.28,-.12,.28,-.12);
      c.beginPath();c.moveTo(-.51,.11);c.bezierCurveTo(-.49,.62,.49,.62,.51,.11);c.stroke();
      polygon(c,-.51,.02,-.65,.23,-.36,.19);polygon(c,.51,.02,.65,.23,.36,.19);break;
    case 1: // fish
      c.beginPath();c.moveTo(-.48,0);c.quadraticCurveTo(-.07,-.57,.39,0);c.quadraticCurveTo(-.07,.57,-.48,0);c.fill();
      polygon(c,.32,0,.63,-.33,.63,.33);break;
    case 2: // scallop shell
      c.beginPath();c.moveTo(0,.53);c.lineTo(-.59,-.12);c.quadraticCurveTo(-.71,-.34,-.48,-.36);c.quadraticCurveTo(-.43,-.57,-.23,-.48);c.quadraticCurveTo(0,-.70,.23,-.48);c.quadraticCurveTo(.43,-.57,.48,-.36);c.quadraticCurveTo(.71,-.34,.59,-.12);c.closePath();c.fill();
      c.globalCompositeOperation="destination-out";c.lineWidth=.045;for(const a of [-.38,-.19,0,.19,.38])line(c,0,.36,a,-.29);break;
    case 3: // tropical leaf
      c.rotate(-.45);c.beginPath();c.moveTo(-.05,.59);c.bezierCurveTo(-.66,.24,-.62,-.41,.09,-.64);c.bezierCurveTo(.71,-.26,.53,.35,-.05,.59);c.fill();
      c.globalCompositeOperation="destination-out";c.lineWidth=.055;line(c,-.05,.5,.03,-.39);for(const y of [-.23,-.02,.2]){line(c,0,y,-.31,y-.14);line(c,0,y,.32,y-.14);}break;
    case 4: // waves
      for(const y of [-.3,0,.3]){c.beginPath();c.moveTo(-.68,y);c.bezierCurveTo(-.45,y-.34,-.23,y+.34,0,y);c.bezierCurveTo(.23,y-.34,.45,y+.34,.68,y);c.stroke();}break;
    case 5: // ship wheel
      circle(c,0,0,.39);c.stroke();circle(c,0,0,.11);c.fill();for(let i=0;i<8;i++){const a=i*TAU/8;line(c,.13*Math.cos(a),.13*Math.sin(a),.56*Math.cos(a),.56*Math.sin(a));}break;
    case 6: // compass rose
      circle(c,0,0,.42);c.stroke();for(let i=0;i<4;i++){c.save();c.rotate(i*TAU/4);polygon(c,0,-.69,.12,-.12,0,0,-.12,-.12);c.restore();}break;
    case 7: // life ring
      circle(c,0,0,.42);c.lineWidth=.23;c.stroke();c.globalCompositeOperation="destination-out";c.lineWidth=.07;for(let i=0;i<4;i++){const a=(i+.5)*TAU/4;line(c,.27*Math.cos(a),.27*Math.sin(a),.57*Math.cos(a),.57*Math.sin(a));}break;
  }
}
let waterTile:HTMLCanvasElement|undefined,grainTile:HTMLCanvasElement|undefined;
const patternTiles:HTMLCanvasElement[]=[];
function tile(size:number){const canvas=document.createElement("canvas");canvas.width=canvas.height=size;return canvas;}
function repeating(c:CanvasRenderingContext2D,source:HTMLCanvasElement,worldSize:number){
  const pattern=c.createPattern(source,"repeat");if(!pattern)return null;
  pattern.setTransform(new DOMMatrix().scale(worldSize/source.width));return pattern;
}
export function water(){
  if(waterTile)return waterTile;
  const n=ART_RESOURCES.water.pixels,t=tile(n),c=t.getContext("2d")!,data=c.createImageData(n,n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const v=waterTone(x/n,y/n)+(noise(x,y,37)-.5)*3;
    const i=(y*n+x)*4;data.data[i]=30+v;data.data[i+1]=130+v*1.4;data.data[i+2]=154+v*1.2;data.data[i+3]=255;
  }c.putImageData(data,0,0);waterTile=t;return t;
}
function grain(){
  if(grainTile)return grainTile;const n=ART_RESOURCES.paper.pixels,t=tile(n),c=t.getContext("2d")!,data=c.createImageData(n,n);
  // Fine random fibres with a soft, periodic paper tooth, not an opaque overlay.
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const v=noise(x,y,123)-.5,fibre=Math.sin((x*3+y*17)*TAU/n)*Math.sin((x*11-y*2)*TAU/n);
    const i=(y*n+x)*4,tone=v+.18*fibre;data.data[i]=data.data[i+1]=data.data[i+2]=tone<0?23:255;data.data[i+3]=Math.min(29,Math.round(Math.abs(tone)*39));
  }
  c.putImageData(data,0,0);grainTile=t;return t;
}
function pattern(seat:number){
  if(patternTiles[seat])return patternTiles[seat];const n=ART_RESOURCES.motif.pixels,t=tile(n),c=t.getContext("2d")!;
  // Staggered two-row repeat; each stamp has independent alpha so the shell
  // and leaf cut-outs never erase the underlying territory or other motifs.
  const stamp=tile(96),sc=stamp.getContext("2d")!;sc.translate(48,48);sc.scale(56,56);
  sc.fillStyle=sc.strokeStyle="#fff4d5";motif(sc,seat);
  for(const [x,y] of [[24,48],[120,48],[72,144],[168,144]]){
    c.save();c.translate(x,y);c.rotate(seat===4?0:((y===48?1:-1)*.10));
    c.globalAlpha=.43;c.drawImage(stamp,-44,-44,88,88);c.restore();
    // Wrapped repeat at x boundaries, including the raised motif edge.
    for(const offset of [-n,n]){c.save();c.translate(x+offset,y);c.rotate(seat===4?0:((y===48?1:-1)*.10));c.globalAlpha=.43;c.drawImage(stamp,-44,-44,88,88);c.restore();}
  }
  patternTiles[seat]=t;return t;
}
/** Exposed edge segments only: never draw internal cell grid lines in territory.
 * Cell ownership remains exact; paths contain no visual smoothing that steals water. */
export function exposedEdges(grid:Grid,owner:number):number[][] {
  const {width:w,height:h,owners}=grid;const edges:number[][]=[];
  for(let i=0;i<owners.length;i++){if(owners[i]!==owner)continue;const x=i%w,y=Math.floor(i/w);
    if(y===0||owners[i-w]!==owner)edges.push([x,y,x+1,y]);
    if(x===w-1||owners[i+1]!==owner)edges.push([x+1,y,x+1,y+1]);
    if(y===h-1||owners[i+w]!==owner)edges.push([x+1,y+1,x,y+1]);
    if(x===0||owners[i-1]!==owner)edges.push([x,y+1,x,y]);
  }return edges;
}
/** Closed edge loops; rightmost turn keeps diagonally touching components
 * separate. Every exposed unit edge is consumed once, including holes. */
export function boundaryLoops(grid:Grid,owner:number):number[][][] {
  const edges=exposedEdges(grid,owner),stride=grid.width+1;
  const starts=new Map<number,number[]>(),used=new Uint8Array(edges.length);
  const key=(x:number,y:number)=>y*stride+x;
  const direction=(e:number[])=>e[2]>e[0]?0:e[3]>e[1]?1:e[2]<e[0]?2:3;
  edges.forEach((e,i)=>{const k=key(e[0],e[1]),list=starts.get(k);if(list)list.push(i);else starts.set(k,[i]);});
  const loops:number[][][]=[];
  for(let i=0;i<edges.length;i++){
    if(used[i])continue;
    const first=edges[i],loop=[[first[0],first[1]]];let next=i;
    while(!used[next]){
      const e=edges[next];used[next]=1;loop.push([e[2],e[3]]);
      if(e[2]===first[0]&&e[3]===first[1])break;
      const choices=starts.get(key(e[2],e[3]))??[],d=direction(e);
      // Prefer a right turn, straight, left, then reversal.
      const priority=[1,0,3,2];let found=-1,best=5;
      for(const candidate of choices){if(used[candidate])continue;const rank=priority.indexOf((direction(edges[candidate])-d+4)%4);if(rank<best){found=candidate;best=rank;}}
      if(found<0)break;next=found;
    }
    if(loop.length>3&&loop[0][0]===loop[loop.length-1][0]&&loop[0][1]===loop[loop.length-1][1])loops.push(loop);
  }return loops;
}
/** Round corners only within a fraction of one logical cell. Ownership fill
 * remains an exact mask; the rounded path is a decorative edge, not a hitbox. */
function roundedEdges(grid:Grid,owner:number):Path2D {
  const path=new Path2D(),radius=.42;
  for(const loop of boundaryLoops(grid,owner)){
    const count=loop.length-1;
    for(let i=0;i<count;i++){
      const a=loop[(i+count-1)%count],b=loop[i],d=loop[(i+1)%count];
      const x=b[0]+(a[0]-b[0])*radius,y=b[1]+(a[1]-b[1])*radius;
      const ex=b[0]+(d[0]-b[0])*radius,ey=b[1]+(d[1]-b[1])*radius;
      if(i===0)path.moveTo(x,y);else path.lineTo(x,y);
      path.quadraticCurveTo(b[0],b[1],ex,ey);
    }path.closePath();
  }return path;
}
function ellipse(c:CanvasRenderingContext2D,x:number,y:number,rx:number,ry:number,color:string){c.beginPath();c.ellipse(x,y,rx,ry,0,0,TAU);c.fillStyle=color;c.fill();}
function lighthouse(c:CanvasRenderingContext2D,x:number,y:number,size:number){
  c.save();c.translate(x,y);c.scale(size,size);
  ellipse(c,.12,.36,.48,.17,"#61534277");ellipse(c,0,.27,.34,.14,"#aa845a");
  const tower=new Path2D();tower.moveTo(-.24,.23);tower.lineTo(-.15,-.56);tower.lineTo(.15,-.56);tower.lineTo(.24,.23);tower.closePath();
  c.save();c.clip(tower);c.fillStyle="#f6e2ba";c.fillRect(-.25,-.57,.5,.82);c.fillStyle="#bd523c";c.fillRect(-.26,-.46,.52,.22);c.fillRect(-.26,-.04,.52,.23);
  const shade=c.createLinearGradient(-.24,0,.24,0);shade.addColorStop(0,"#fff9d333");shade.addColorStop(.6,"#0000");shade.addColorStop(1,"#39251b66");c.fillStyle=shade;c.fillRect(-.25,-.6,.5,.9);c.restore();
  ellipse(c,0,-.53,.23,.09,"#805237");c.fillStyle="#493b2a";c.fillRect(-.16,-.76,.32,.22);c.fillStyle="#ffe0a0";c.fillRect(-.115,-.73,.23,.15);c.fillStyle="#79412d";c.fillRect(-.025,-.75,.05,.19);
  c.fillStyle="#b74f35";polygon(c,-.25,-.76,0,-.99,.25,-.76);ellipse(c,0,-.76,.25,.06,"#8c402d");ellipse(c,0,-1,.035,.04,"#f6cc86");c.restore();
}
function cabin(c:CanvasRenderingContext2D,x:number,y:number,size:number){
  c.save();c.translate(x,y);c.scale(size,size);ellipse(c,.10,.28,.49,.19,"#614a3366");
  c.fillStyle="#b68453";polygon(c,-.40,-.20,.22,-.36,.42,-.16,.42,.30,-.40,.30);
  c.fillStyle="#8e5638";polygon(c,.22,-.36,.42,-.16,.42,.30,.22,.21);
  c.fillStyle="#513b28";c.fillRect(-.13,-.06,.17,.35);c.fillStyle="#f5d08a";c.fillRect(-.33,-.04,.12,.13);
  c.fillStyle="#c45d44";polygon(c,-.49,-.16,-.19,-.58,.34,-.64,.51,-.29,.20,-.12);
  c.strokeStyle="#f4d0a2";c.lineWidth=.055;for(const k of [0,.13,.26,.39])line(c,-.41+k,-.22,-.15+k,-.55);
  c.fillStyle="#e1b77b";c.fillRect(-.48,.29,.95,.12);c.strokeStyle="#a27349";c.lineWidth=.035;for(const k of [-.32,-.13,.06,.25])line(c,k,.29,k,.41);c.restore();
}
function paintLand(c:CanvasRenderingContext2D,grid:Grid){
  const {width:w,height:h,owners}=grid,seen=new Set<number>();let landmarks=0;
  // Group contiguous land cells. Art is clipped to each exact component mask.
  for(let start=0;start<owners.length;start++){
    if(owners[start]!==-2||seen.has(start))continue;
    const cells=[start],shape=new Path2D();seen.add(start);
    let left=w,right=0,top=h,bottom=0;
    for(let j=0;j<cells.length;j++){
      const i=cells[j],x=i%w,y=Math.floor(i/w);shape.rect(x,y,1,1);
      left=Math.min(left,x);right=Math.max(right,x+1);top=Math.min(top,y);bottom=Math.max(bottom,y+1);
      const adjacent=[x>0?i-1:-1,x+1<w?i+1:-1,y>0?i-w:-1,y+1<h?i+w:-1];
      for(const n of adjacent)if(n>=0&&owners[n]===-2&&!seen.has(n)){seen.add(n);cells.push(n);}
    }
    if(cells.length>12&&(left===0||right===w||top===0||bottom===h)){
      // Reefs around the polygon share a continuous sandy shelf. Avoid
      // repeating the same miniature island once per blocked cell.
      c.save();c.clip(shape);
      const cx=left===0?left:right,cy=top===0?top:bottom;
      const shore=c.createRadialGradient(cx,cy,0,cx,cy,Math.max(bottom-top,right-left));
      shore.addColorStop(0,"#446b46");shore.addColorStop(.36,"#86ac56");
      shore.addColorStop(.57,"#ffe2a4");shore.addColorStop(.88,"#d2aa72");
      c.fillStyle=shore;c.fillRect(left,top,right-left,bottom-top);
      for(const i of cells){
        const x=i%w+noise(i,4,11),y=Math.floor(i/w)+noise(i,7,42);
        const d=Math.hypot((x-cx)/(right-left),(y-cy)/(bottom-top));
        if(d>.65||noise(i,19,14)<.82)continue;
        const size=.48+noise(i,21,13)*1.65;
        ellipse(c,x+.21,y+.32,size*1.05,size*.89,"#433e2355");
        for(let k=0;k<7;k++){
          const a=k*TAU/7,px=x+Math.cos(a)*size*.56,py=y+Math.sin(a)*size*.42;
          const foliage=c.createRadialGradient(px-.16,py-.2,.04,px,py,size*.68);
          foliage.addColorStop(0,"#d5da6a");foliage.addColorStop(.48,"#7fa442");foliage.addColorStop(1,"#315f3f");
          c.fillStyle=foliage;circle(c,px,py,size*.64);c.fill();
        }
      }
      c.fillStyle=repeating(c,grain(),ART_RESOURCES.paper.world)??"transparent";
      c.fillRect(left,top,right-left,bottom-top);c.restore();continue;
    }
    c.save();c.clip(shape);const shade=c.createLinearGradient(left,top,right,bottom);shade.addColorStop(0,"#f3d4a2");shade.addColorStop(.55,"#c5a27d");shade.addColorStop(1,"#81674f");c.fillStyle=shade;c.fillRect(left,top,right-left,bottom-top);
    // A sandy perimeter remains visible as blocked land; rocky miniature
    // relief is clipped to the exact same component, with no fake water cells.
    for(const i of cells){const x=i%w,y=Math.floor(i/w),n=noise(x,y,73),cx=x+.50,cy=y+.52;
      ellipse(c,cx+.08,cy+.18,.42,.32,"#67544555");
      c.fillStyle="#8a705d";polygon(c,cx-.40,cy-.08,cx-.27,cy-.36,cx+.13,cy-.39,cx+.40,cy-.03,cx+.29,cy+.39,cx-.25,cy+.34);
      c.fillStyle=n>.5?"#bba487":"#cdb594";polygon(c,cx-.40,cy-.08,cx-.27,cy-.36,cx+.13,cy-.39,cx+.40,cy-.03,cx+.02,cy+.08);
      c.fillStyle="#e0c8a4";polygon(c,cx-.40,cy-.08,cx-.27,cy-.36,cx+.13,cy-.39,cx+.02,cy+.08);
      c.fillStyle="#a28a70";polygon(c,cx+.02,cy+.08,cx+.40,cy-.03,cx+.29,cy+.39,cx-.05,cy+.36);
    }
    // Vegetation concentrated on the raised top and away from the lower cliffs.
    for(const i of cells){const x=i%w,y=Math.floor(i/w),n=((i*47)%31)/31;
      if(y+.5>bottom-(bottom-top)*.25&&bottom-top>1)continue;
      const cx=x+.24+n*.47,cy=y+.22+n*.18,r=.31+n*.16;
      ellipse(c,cx+.08,cy+.13,r*.86,r*.55,"#45553266");
      for(let k=0;k<5;k++){const a=k*TAU/5+.3*n,xx=cx+Math.cos(a)*r*.42,yy=cy+Math.sin(a)*r*.36;
        circle(c,xx,yy,r*.64);const leaf=c.createRadialGradient(xx-r*.20,yy-r*.20,.03,xx,yy,r*.70);leaf.addColorStop(0,"#c5d379");leaf.addColorStop(.5,"#819e4b");leaf.addColorStop(1,"#486b35");c.fillStyle=leaf;c.fill();}
      circle(c,cx-.07,cy-.11,r*.33);c.fillStyle="#b2c76a";c.fill();
    }
    c.fillStyle=repeating(c,grain(),ART_RESOURCES.paper.world)??"transparent";c.fillRect(left,top,right-left,bottom-top);
    // Only place scenery on an interior 3x3 land patch. Keep it clipped to
    // server land; it cannot cover a valid boat or a network trail in water.
    if(landmarks<2){const site=cells.find(i=>{const x=i%w,y=Math.floor(i/w);if(x<1||x>=w-1||y<1||y>=h-1)return false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(owners[i+dy*w+dx]!==-2)return false;return true;});
      if(site!==undefined){const x=site%w+.5,y=Math.floor(site/w)+.65;if(landmarks===0)lighthouse(c,x,y,1.35);else cabin(c,x,y,1.45);landmarks++;}}
    c.restore();
  }
  const shore=roundedEdges(grid,-2);c.strokeStyle="rgba(124,255,233,.49)";c.lineWidth=.78;c.stroke(shore);c.strokeStyle="rgba(255,246,219,.95)";c.lineWidth=.26;c.stroke(shore);
}
export function paintCoast(c:CanvasRenderingContext2D,grid:Grid){
  const {width:w,height:h}=grid;c.save();c.clearRect(0,0,w,h);c.fillStyle=repeating(c,water(),ART_RESOURCES.water.world)??"#247b90";c.fillRect(0,0,w,h);
  const light=c.createLinearGradient(0,0,w,h);light.addColorStop(0,"rgba(133,229,207,.23)");light.addColorStop(1,"rgba(7,44,69,.21)");c.fillStyle=light;c.fillRect(0,0,w,h);
  // Short broken highlights keep the surface legible beneath the nets.
  c.lineCap="round";c.strokeStyle="#dcfffb66";c.lineWidth=.05;
  for(let i=0;i<w*h/5;i++){
    const x=w*noise(i,7,3),y=h*noise(i,3,17);
    line(c,x,y,x+.16,y-.035,x+.34,y);
  }
  paintLand(c,grid);
  c.restore();
}
export function paintTerrain(c:CanvasRenderingContext2D,grid:Grid,coast?:HTMLCanvasElement){
  const {width:w,height:h,owners}=grid;
  c.save();
  if(coast)c.drawImage(coast,0,0,w,h);else paintCoast(c,grid);
  for(let seat=0;seat<MARITIME_COLORS.length;seat++){
    const shape=new Path2D();let any=false;
    // Horizontal spans reduce path complexity and avoid fill seams.
    for(let y=0;y<h;y++)for(let x=0;x<w;){if(owners[y*w+x]!==seat){x++;continue;}const start=x;while(x<w&&owners[y*w+x]===seat)x++;shape.rect(start,y,x-start,1);any=true;}
    if(!any)continue;
    // Fill spans directly. Clipping a board-sized texture for each small patch
    // can rasterise the full chart three times per player on software Canvas.
    c.fillStyle=MARITIME_COLORS[seat];c.fill(shape);
    const paperLight=c.createLinearGradient(0,0,w,h);paperLight.addColorStop(0,"#fff0c529");paperLight.addColorStop(.48,"#ffffff00");paperLight.addColorStop(1,"#44291c24");c.fillStyle=paperLight;c.fill(shape);
    c.fillStyle=repeating(c,pattern(seat),ART_RESOURCES.motif.world)??MARITIME_COLORS[seat];c.fill(shape);
    c.fillStyle=repeating(c,grain(),ART_RESOURCES.paper.world)??"transparent";c.fill(shape);
    const edge=roundedEdges(grid,seat);
    c.lineCap="round";c.lineJoin="round";c.strokeStyle="rgba(12,44,53,.38)";c.lineWidth=.42;c.save();c.translate(.06,.16);c.stroke(edge);c.restore();
    c.strokeStyle="#d1a772";c.lineWidth=.32;c.stroke(edge);c.strokeStyle="#fff0cc";c.lineWidth=.22;c.stroke(edge);
  }
  c.save();c.strokeStyle="#ffebbead";c.lineWidth=.16;c.setLineDash([.32,.48]);c.strokeRect(.08,.08,w-.16,h-.16);c.restore();
  c.lineWidth=.10;c.strokeStyle="#f9e5af";for(const i of grid.protected)c.strokeRect(i%w+.12,Math.floor(i/w)+.12,.76,.76);
  c.restore();
}
function center(i:number,width:number):[number,number]{return [i%width+.5,Math.floor(i/width)+.5];}
export function paintNet(c:CanvasRenderingContext2D,boat:Vessel,width:number){
  if(boat.anchor===null||!boat.path.length)return;
  c.save();c.lineJoin=c.lineCap="round";c.beginPath();c.moveTo(...center(boat.anchor,width));
  for(let j=0;j<boat.path.length;j++){
    const [x,y]=center(boat.path[j],width);
    if(j===boat.path.length-1)c.lineTo(x,y);
    else{const [nx,ny]=center(boat.path[j+1],width);c.quadraticCurveTo(x,y,(x+nx)/2,(y+ny)/2);}
  }
  if(boat.position&&!boat.suspended)c.lineTo(boat.position[0]/CELL_UNIT,boat.position[1]/CELL_UNIT);
  c.lineWidth=.36;c.strokeStyle="rgba(10,52,67,.34)";c.stroke();c.lineWidth=.12;c.strokeStyle="#e7d3ab";c.stroke();
  c.setLineDash([.65,.54]);c.lineWidth=.44;c.strokeStyle=MARITIME_COLORS[boat.seat];c.stroke();
  c.setLineDash([.65,.54]);c.lineWidth=.14;c.strokeStyle="rgba(255,255,226,.76)";c.stroke();c.setLineDash([]);
  if(boat.suspended){const [x,y]=center(boat.path[boat.path.length-1],width);circle(c,x,y,.19);c.fillStyle="#fff0cc";c.fill();c.strokeStyle=MARITIME_COLORS[boat.seat];c.lineWidth=.09;c.stroke();}c.restore();
}
function hull(c:CanvasRenderingContext2D){c.beginPath();c.moveTo(.88,0);c.bezierCurveTo(.49,-.38,.03,-.46,-.58,-.36);c.quadraticCurveTo(-.87,0,-.58,.36);c.bezierCurveTo(.03,.46,.49,.38,.88,0);c.closePath();}
export function paintVessel(c:CanvasRenderingContext2D,boat:Vessel,position:readonly [number,number],mine:boolean){
  const [x,y]=position;c.save();c.translate(x,y);
  if(mine||boat.protected_ticks){circle(c,0,0,.94);c.strokeStyle=mine?"#fff1c8":"rgba(255,255,255,.7)";c.lineWidth=.09;c.stroke();}
  c.rotate(boat.heading*Math.PI/8);
  // Wake, shadow, coloured hull side, wooden rim and interior. No enlarged hitbox.
  c.strokeStyle="rgba(236,255,248,.6)";c.lineWidth=.07;c.lineCap="round";for(const sign of [-1,1]){c.beginPath();c.moveTo(-.52,sign*.29);c.quadraticCurveTo(-1.02,sign*.39,-1.38,sign*.53);c.stroke();}
  c.save();c.translate(-.03,.12);hull(c);c.fillStyle="rgba(13,39,45,.36)";c.fill();c.restore();
  c.save();c.translate(0,.19);hull(c);c.fillStyle=MARITIME_COLORS[boat.seat];c.fill();c.strokeStyle="#6d472d";c.lineWidth=.065;c.stroke();
  c.clip();const side=c.createLinearGradient(0,-.4,0,.4);side.addColorStop(0,"#ffffff45");side.addColorStop(.40,"#ffffff00");side.addColorStop(1,"#2c211c85");c.fillStyle=side;c.fillRect(-1,-.5,2,1);c.strokeStyle="#fff0c9";c.lineWidth=.06;line(c,-.8,.23,-.20,.37,.5,.20,.87,0);c.restore();
  hull(c);const wood=c.createLinearGradient(0,-.45,0,.45);wood.addColorStop(0,"#f5d39c");wood.addColorStop(.5,"#b77a43");wood.addColorStop(1,"#f0c58b");c.fillStyle=wood;c.fill();c.strokeStyle="#ffe0aa";c.lineWidth=.10;c.stroke();
  c.save();c.scale(.77,.68);hull(c);const inside=c.createLinearGradient(0,-.4,0,.4);inside.addColorStop(0,"#593b29");inside.addColorStop(.45,"#b17a47");inside.addColorStop(1,"#68432e");c.fillStyle=inside;c.fill();c.clip();c.strokeStyle="#d8a66c";c.lineWidth=.045;for(const yy of [-.28,-.12,.04,.20,.36])line(c,-.85,yy,.85,yy);c.strokeStyle="#4e3225";c.lineWidth=.025;for(const xx of [-.48,-.15,.18,.49])line(c,xx,-.42,xx,.42);c.restore();
  c.fillStyle="#51372566";c.fillRect(-.30,-.24,.20,.56);c.fillRect(.16,-.25,.17,.58);
  const bench=c.createLinearGradient(0,-.3,0,.3);bench.addColorStop(0,"#fce1ac");bench.addColorStop(.6,"#d4a16b");bench.addColorStop(1,"#ab7349");c.fillStyle=bench;c.fillRect(-.33,-.28,.17,.56);c.fillRect(.13,-.29,.14,.58);
  c.strokeStyle="#6e492f";c.lineWidth=.045;line(c,-.33,.24,-.16,.24);line(c,.13,.24,.27,.24);
  ellipse(c,.55,0,.13,.09,"#d6a56a");ellipse(c,-.51,0,.09,.09,"#f4d294");
  c.strokeStyle="rgba(231,255,248,.55)";c.lineWidth=.04;for(const sign of [-1,1]){c.beginPath();c.moveTo(-.77,sign*.19);c.quadraticCurveTo(-1.04,sign*.20,-1.28,sign*.30);c.stroke();}c.restore();
  // Upright pennant and seat number remain legible regardless of boat heading.
  c.save();c.translate(x,y);c.strokeStyle="#f5d399";c.lineWidth=.065;line(c,-.15,-.1,-.15,-.76);
  c.fillStyle=MARITIME_COLORS[boat.seat];c.beginPath();c.moveTo(-.15,-.75);c.quadraticCurveTo(.12,-.84,.43,-.66);c.lineTo(.35,-.40);c.quadraticCurveTo(.07,-.55,-.15,-.49);c.closePath();c.fill();
  c.strokeStyle="#fff3d899";c.lineWidth=.035;c.stroke();ellipse(c,-.15,-.77,.065,.065,"#f9d69a");
  c.font="bold .29px system-ui,sans-serif";c.textAlign="center";c.textBaseline="middle";c.fillStyle="#fff8e4";c.fillText(String(boat.seat+1),.12,-.63);c.restore();
}
