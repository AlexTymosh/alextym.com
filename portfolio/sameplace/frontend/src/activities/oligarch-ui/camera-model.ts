/** A local, orthographic camera. Neither camera nor decorative geometry is game state. */
export const CAMERA_MODES = ["top", "isometric"] as const;
export type CameraMode = typeof CAMERA_MODES[number];
export const ZOOM_LEVELS = [75, 100, 125, 150] as const;
export type BoardZoom = typeof ZOOM_LEVELS[number];
export type Point = {x:number;y:number};
export type Camera = {minWidth:number;widthPercent:number;aspectRatio:number;planePercent:number;matrix:string};
const A = Math.SQRT1_2, B = 1 / Math.sqrt(6);
export const ISO_MATRIX = [A,-B,A,B] as const;

export function projectPoint(point:Point,mode:CameraMode):Point {
  return mode === "isometric" ? {x:A*(point.x+point.y),y:B*(point.y-point.x)} : {...point};
}

/** Fit the transformed square, including a small margin for its board edge/shadow. */
export function boardCamera(count:number,mode:CameraMode,zoom:BoardZoom):Camera|null {
  if(!Number.isInteger(count)||count<8||count>80||!CAMERA_MODES.includes(mode)||!ZOOM_LEVELS.includes(zoom))return null;
  const scale=zoom/100,base=Math.max(720,count*23),iso=mode==="isometric";
  return {
    minWidth:Math.ceil(base*scale*(iso?Math.SQRT2/.96:1)),
    widthPercent:zoom,
    aspectRatio:iso?1/(1/Math.sqrt(3)+.055):1,
    planePercent:iso?96/Math.SQRT2:100,
    matrix:iso?`matrix(${ISO_MATRIX.join(",")},0,0)`:"matrix(1,0,0,1,0,0)",
  };
}

export type Lot = {id:string;x:number;y:number;width:number;depth:number;height:number;kind:"house"|"industry"|"civic"};
export type Faces = {roof:Point[];west:Point[];south:Point[];ground:Point[]};
/** Vertical extrusion in the board plane: under ISO_MATRIX the roof offset projects straight up. */
export function lotFaces(lot:Lot,mode:CameraMode):Faces {
  const {x,y,width,depth}=lot;
  const ground=[{x,y},{x:x+width,y},{x:x+width,y:y+depth},{x,y:y+depth}];
  const h=mode==="isometric"?lot.height:0;
  const roof=ground.map(p=>({x:p.x+h,y:p.y-h}));
  return {ground,roof,west:[ground[0],ground[3],roof[3],roof[0]],south:[ground[3],ground[2],roof[2],roof[3]]};
}
export function depthOrder(lots:readonly Lot[]):Lot[] {
  return [...lots].sort((a,b)=>(a.y+a.depth-a.x)-(b.y+b.depth-b.x)||a.id.localeCompare(b.id));
}
export function buildingUnits(level:number):{ordinary:number;final:boolean}|null {
  if(!Number.isInteger(level)||level<0||level>5)return null;
  return {ordinary:level===5?0:level,final:level===5};
}
