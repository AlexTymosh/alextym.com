/** Orthographic miniature harbour. All coordinates are in server cells, Y is up. */
import * as T from "three";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import type {GpuFrame,GpuSurface} from "./board-view";
import {MARITIME_COLORS,paintNet,water} from "./maritime-art";
import {paintEffectRings} from "./visual-effects";

// Batch the painted wood, brass and foliage of each rigid object into one draw.
function miniature(build:(part:(shape:T.BufferGeometry,color:string,x:number,y:number,z:number,sx?:number,sy?:number,sz?:number,angle?:number)=>void)=>void){
  const shapes:T.BufferGeometry[]=[];
  build((shape,color,x,y,z,sx=1,sy=1,sz=1,angle=0)=>{
    const g=shape.index?shape.toNonIndexed():shape;
    g.deleteAttribute("uv");
    g.scale(sx,sy,sz).rotateY(angle).translate(x,y,z);
    const rgb=new T.Color(color),colors=new Float32Array(g.getAttribute("position").count*3);
    for(let i=0;i<colors.length;i+=3)rgb.toArray(colors,i);
    g.setAttribute("color",new T.BufferAttribute(colors,3));
    shapes.push(g);
  });
  const geometry=mergeGeometries(shapes);
  for(const shape of shapes)shape.dispose();
  return new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,flatShading:true}));
}
const block=()=>new T.BoxGeometry();
const stone=()=>new T.DodecahedronGeometry(1);
const drum=(r:number,b:number,h:number)=>new T.CylinderGeometry(r,b,h,16);
function cutter(color:string){
  const hull=miniature(part=>{
    for(const [y,s,c] of [[.11,.96,"#472619"],[.24,1.06,color],[.39,1,"#ffe4a3"],[.42,.88,"#773b21"]] as const){
      const g=new T.SphereGeometry(1,16,8),p=g.getAttribute("position");
      for(let i=0;i<p.count;i++)p.setZ(i,p.getZ(i)*(1-.32*p.getX(i)));
      part(g,c,0,y,0,1.07*s,.19,.48*s);
    }
    for(let j=-2;j<=2;j++)part(block(),j%2?"#bf7748":"#de9d5b",j*.26,.60,0,.22,.06,.64-j*j*.042);
    for(const x of [-.38,.33])part(block(),"#ffda94",x,.66,0,.15,.05,.74);
    for(const side of [-1,1])part(block(),"#f2ce83",-.28,.6,side*.52,.09,.06,1.14,side*.85);
  });
  // Keep the pennant on the screen-right side of the portrait at every heading.
  const mast=miniature(part=>{
    part(drum(.04,.05,1.92),"#ffde97",.49,1.26,0);
    part(stone(),"#ffd773",.49,2.24,0,.09,.09,.09);
  });
  const flag=new T.PlaneGeometry(1.36,1.08,16,10);
  const uv=flag.getAttribute("uv"),dye=new T.Color(color),white=new T.Color("#fff6d6");
  const colours=new Float32Array(uv.count*3);
  for(let i=0;i<uv.count;i++){
    const x=uv.getX(i),y=uv.getY(i);
    const mark=Math.abs(x-.56)+Math.abs(y-.5)<.26;
    (mark?white:dye).toArray(colours,3*i);
  }
  flag.setAttribute("color",new T.BufferAttribute(colours,3));
  flag.translate(.68,0,0);
  const pennant=new T.Mesh(flag,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
  pennant.position.set(.49,1.65,0);mast.add(pennant);
  const wake=miniature(part=>{
    for(const side of [-1,1])for(let j=0;j<9;j++)
      part(stone(),j%2?"#cbffef":"#faffec",-.1-j*.2,0,side*(.46+.065*j),.19,.015,.078-j*.006);
  });
  const shadow=new T.Mesh(new T.CircleGeometry(1,24),new T.MeshBasicMaterial({color:0x073944,transparent:true,opacity:.45}));
  shadow.rotation.x=-Math.PI/2;shadow.scale.set(1.16,.57,1);shadow.position.set(.12,.02,.12);
  const boat=new T.Group();boat.add(hull,mast,wake,shadow);
  return {boat,mast,pennant,wake};
}

function harbour({width,height,owners}:GpuFrame["board"],margin:number){
  return miniature(part=>{
    function rock(x:number,z:number,r:number){
      part(stone(),"#305966",x+.24,.005,z+.32,r*1.31,.08,r*.99);
      part(stone(),"#a7e7ce",x,.01,z,r*1.27,.12,r*.94);
      part(stone(),"#eed49a",x,.12,z,r*1.15,.45,r*.84);
      part(stone(),"#809d48",x,.4,z,r*.94,.54,r*.68);
      for(let i=0;i<18;i++){
        const a=i*2.4,s=r*(.15+.13*Math.sin(i*7)**2);
        part(stone(),["#ab8872","#d9b881","#887564"][i%3],x+r*Math.cos(a),.25,z+r*.7*Math.sin(a),s,s*1.25,s);
        part(stone(),["#678c3b","#98b746","#497737"][i%3],x+r*.67*Math.cos(a),.81,z+r*.44*Math.sin(a),s,s*.9,s);
      }
    }
    function palm(x:number,z:number,h:number){
      part(drum(.085,.17,h),"#875136",x,.65+h/2,z);
      for(let i=0;i<7;i++){
        const a=i*Math.PI*2/7;
        part(stone(),["#509447","#89bb41","#357745"][i%3],x+.62*Math.cos(a),h+.64+.11*(i%2),z-.62*Math.sin(a),.99,.16,.32,a);
      }
    }
    // On polygon maps the upper corners are land. Anchor both landmarks there
    // instead of cropping them in the small strip of ocean outside the board.
    const corners=owners[0]===-2&&owners[width-1]===-2;
    const r=corners?height*.069:Math.min(margin*.34,height*.105);
    const x=corners?r*1.43:-margin*.51,z=corners?height*.14:height*.32;
    if(r>1){
      rock(x,z,r);
      const s=Math.min(1.65,r*(corners ? .36 : .46));
      for(let i=0;i<4;i++)part(drum((.84-.1*i)*s,(.94-.1*i)*s,s),i%2?"#d94a35":"#ffedc8",x,.65+(i+.5)*s,z);
      part(drum(.81*s,.78*s,.21*s),"#453942",x,.65+4*s,z);
      part(drum(.52*s,.52*s,.8*s),"#ffcb58",x,.65+4.5*s,z);
      part(drum(.08*s,.88*s,.79*s),"#bd3826",x,.65+5.3*s,z);
      for(let i=0;i<3;i++)part(block(),"#42272b",x,1.2+i*s,z+s*(.9-i*.1),.25*s,.41*s,.12*s);
      palm(x-.63*r,z+.21*r,2.4);
      const dx=corners?width-x:width+margin*.51,dz=corners?z:height*.7;
      rock(dx,dz,r);palm(dx+.54*r,dz-.32*r,3);palm(dx+.57*r,dz+.29*r,2);
      const planks=corners?Math.floor(r*1.65):15;
      for(let i=0;i<planks;i++){
        const p=corners?dz+r*.28+i*.52:dz-r*.42-i*.52;
        part(block(),i%2?"#b77b4a":"#d39a61",dx-r*.53,1.24,p,1.9,.2,.48);
        if(i%3===2)for(const side of [-1,1])part(drum(.14,.18,1.72),"#74412c",dx-r*.53+side*.89,.83,p);
      }
      part(block(),"#c38145",dx,1.83,dz,2.9,1.7,2.2);
      part(block(),"#543327",dx,1.76,dz+1.13,1,1.51,.09);
      for(let i=-3;i<=3;i++)part(block(),i%2?"#d9442e":"#ffe6b0",dx+i*.51,2.85,dz,.5,.25,3.16);
      rock(corners?width-x:width+margin*.73,corners?height-z:height*.12,r*.48);
      rock(corners?x:-margin*.73,height*.85,r*.6);
      for(const side of [-1,1])for(let i=0;i<6;i++){
        const cx=side<0?-margin:width+margin,cz=side<0?height:0;
        part(stone(),"#fff6e3",cx-side*i*r*.2,1.5,cz+side*Math.sin(i)*r*.29,r*.62,.96,r*.57);
      }
    }
    rock(Math.floor(width/2)+.5,Math.floor(height/2)+.5,1.12);
    palm(Math.floor(width/2)+.5,Math.floor(height/2)+.5,1.04);
    for(let i=0;i<3;i++)for(const side of [-1,1])
      part(stone(),"#fffbe2",width+margin*.43+i*1.15+side*.23,2+i*.3,height*.29+i,.35,.065,.11,side*.48);
  });
}

// Lift the actual territory spans and retain the UVs of their painted motifs.
function relief({width:w,height:h,owners}:GpuFrame["board"]){
  const positions:number[]=[],uv:number[]=[];
  for(let z=0;z<h;z++)for(let x=0;x<w;){
    const start=x,owner=owners[z*w+x++];
    if(owner<0)continue;
    while(x<w&&owners[z*w+x]===owner)x++;
    for(const [u,v,y] of [[start,z,.14],[start,z+1,.14],[x,z,.14],[x,z,.14],[start,z+1,.14],[x,z+1,.14],
      [start,z+1,.14],[start,z+1,0],[x,z+1,.14],[x,z+1,.14],[start,z+1,0],[x,z+1,0]]){
      positions.push(u,y,v);uv.push(u/w,1-(v===z?v+.01:v-.01)/h);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  return g;
}
function release(node:T.Object3D){
  node.traverse(child=>{
    if(child instanceof T.Mesh){child.geometry.dispose();child.material.dispose();}
  });
  node.removeFromParent();
}
function texture(canvas:HTMLCanvasElement){
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  map.generateMipmaps=false;map.minFilter=T.LinearFilter;
  return map;
}
export function createThreeSurface(input:HTMLCanvasElement):GpuSurface{
  const root=input.parentElement;
  if(!root)throw Error("Detached board");
  const canvas=document.createElement("canvas");
  canvas.dataset.captainsThree="true";
  canvas.style.cssText="position:absolute;pointer-events:none;visibility:hidden;z-index:0";
  canvas.setAttribute("aria-hidden","true");
  const overlay=document.createElement("canvas"),ctx=overlay.getContext("2d");
  if(!ctx)throw Error("Canvas unavailable");
  const renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:false});
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,500);
  const sun=new T.DirectionalLight(0xffe1a9,2.25);sun.position.set(-40,70,-27);
  scene.add(sun,new T.HemisphereLight(0xfff6e1,0x78cce4,1.87));
  const sea=texture(water()),chart=texture(overlay);
  sea.wrapS=sea.wrapT=T.RepeatWrapping;
  function sheet(map:T.Texture,level:number){
    const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({map}));
    mesh.rotation.x=-Math.PI/2;mesh.position.y=level;scene.add(mesh);return mesh;
  }
  const ocean=sheet(sea,-.06),terrain=sheet(chart,0);
  const raised=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({map:chart,side:T.DoubleSide}));
  scene.add(raised);
  const boats=MARITIME_COLORS.map(cutter);
  for(const {boat} of boats)scene.add(boat);
  const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
  let scenery:T.Mesh|undefined,layout="",version=-1,lost=false;
  let lastPose="",lastTime=0,slowFrames=0,quality=1;
  // Composite trails directly in CSS space. This avoids transferring a whole
  // transparent texture to WebGL for each tiny steering change.
  overlay.style.cssText=canvas.style.cssText;overlay.setAttribute("aria-hidden","true");
  function hide(){lastPose="";lastTime=0;overlay.style.visibility=canvas.style.visibility="hidden";if(canvas.parentElement===root)delete root!.dataset.captainsRenderer;}
  function loss(){lost=true;hide();}
  canvas.addEventListener("webglcontextlost",loss);root.append(canvas,overlay);
  return {clear:hide,dispose(){
    hide();canvas.removeEventListener("webglcontextlost",loss);canvas.remove();overlay.remove();
    release(scene);for(const map of [sea,chart])map.dispose();renderer.dispose();renderer.forceContextLoss();
  },draw(frame){
    if(lost)throw Error("WebGL context lost");
    const {board,area,w,h,css}=frame,{width,height}=board;
    const tilt=area.tilt??1,viewW=w/area.scale,viewH=h/area.scale;
    const now=performance.now();
    const pose=JSON.stringify([frame.terrainVersion,board.tick,board.finished,board.paused,frame.seat,
      frame.vessels.map(v=>[v.boat.seat,v.boat.heading,...v.position]),frame.effects,css,w,h]);
    // A paused, completed or stationary frame can stay in the compositor.
    if(lastPose===pose){lastTime=0;return;}
    lastPose=pose;
    if(lastTime&&now-lastTime>65)slowFrames++;
    else slowFrames=0;
    if(slowFrames>=5&&quality===1){quality=.65;slowFrames=0;}
    lastTime=now;
    const key=[width,height,w,h,tilt,quality,board.owners[0]===-2,board.owners[width-1]===-2].join(":");
    if(key!==layout){
      layout=key;renderer.setSize(Math.ceil(w*quality),Math.ceil(h*quality),false);
      camera.left=-viewW/2;camera.right=viewW/2;camera.top=viewH/2;camera.bottom=-viewH/2;
      camera.position.set(width/2,180*tilt,height/2+180*Math.sqrt(1-tilt*tilt));
      camera.lookAt(width/2,0,height/2);camera.updateProjectionMatrix();
      for(const sheet of [ocean,terrain]){
        sheet.position.x=width/2;sheet.position.z=height/2;
        sheet.scale.set(width,height,1);
      }
      ocean.scale.set(viewW+2,viewH/tilt+2,1);sea.repeat.set(viewW/9,viewH/tilt/9);
      if(scenery)release(scenery);
      scenery=harbour(board,(viewW-width)/2);scene.add(scenery);
      overlay.width=Math.ceil(width*area.scale);overlay.height=Math.ceil(height*area.scale*tilt);
    }
    Object.assign(canvas.style,{left:`${css.x}px`,top:`${css.y}px`,width:`${css.width}px`,height:`${css.height}px`});
    Object.assign(overlay.style,{left:`${css.x+area.x*css.width/w}px`,top:`${css.y+area.y*css.height/h}px`,width:`${width*area.scale*css.width/w}px`,height:`${height*area.scale*tilt*css.height/h}px`});
    if(version!==frame.terrainVersion){
      version=frame.terrainVersion;chart.image=frame.terrain;chart.needsUpdate=true;
      raised.geometry.dispose();raised.geometry=relief(board);
    }
    const time=motion.matches||board.paused||board.finished?0:performance.now()*.001;
    sea.offset.x=time*.009;sea.offset.y=time*.005;
    ctx.setTransform(overlay.width/width,0,0,overlay.height/height,0,0);ctx.clearRect(0,0,width,height);
    for(const b of board.boats)paintNet(ctx,b,width);
    paintEffectRings(ctx,frame.effects);
    for(const {boat} of boats)boat.visible=false;
    for(const {boat:b,position:[x,z]} of frame.vessels){
      const {boat,mast,pennant,wake}=boats[b.seat],angle=b.heading*Math.PI/8;
      boat.visible=true;boat.position.set(x,.19+.03*Math.sin(time*3+b.seat),z);
      boat.scale.setScalar(Math.max(1,Math.min(2.12,28*frame.w/css.width/area.scale)));
      boat.rotation.y=-angle;wake.visible=!board.paused&&!board.finished;
      ctx.save();ctx.translate(x,z);ctx.rotate(angle);ctx.scale(boat.scale.x,boat.scale.x);
      ctx.globalCompositeOperation="destination-out";ctx.beginPath();ctx.ellipse(0,0,1,.61,0,0,2*Math.PI);ctx.fill();ctx.restore();
      mast.rotation.y=angle;
      const p=pennant.geometry.getAttribute("position");
      for(let i=0;i<p.count;i++)p.setZ(i,.18*p.getX(i)*Math.sin(time*6-p.getX(i)*7+b.seat));
      p.needsUpdate=true;
      if(frame.seat===b.seat||b.protected_ticks>0){
        ctx.strokeStyle=b.protected_ticks?"#ffe5a1":"#ffffffcc";ctx.lineWidth=.085;
        ctx.beginPath();ctx.arc(x,z,1.24*boat.scale.x,0,2*Math.PI);ctx.stroke();
      }
    }
    renderer.render(scene,camera);
    overlay.style.visibility=canvas.style.visibility="visible";root.dataset.captainsRenderer="three-webgl";
  }};
}
