/** Reference-space geometry shared by trusted Classic 2D room presenters. */
export type SceneSize = Readonly<{width:number;height:number}>;
export type SceneMetrics = SceneSize & Readonly<{zoom:number}>;
export type SceneRect = Readonly<{x:number;y:number;w:number;h:number}>;
export const classicReference:SceneSize={width:1600,height:900};
export function sceneZoom(scale:number):number {
  return Math.max(.8,Math.min(1.4,Number.isFinite(scale)?scale/100:1));
}
/** Uniform reference units: different device resolutions at the same aspect
 * ratio produce identical relative geometry. Zoom never stretches an asset. */
export function sceneMetrics(size:SceneSize,scale=100,reference:SceneSize=classicReference):SceneMetrics {
  const width=Number.isFinite(size.width)&&size.width>0?size.width:reference.width;
  const height=Number.isFinite(size.height)&&size.height>0?size.height:reference.height;
  const unit=Math.min(width/reference.width,height/reference.height);
  return {width:width/unit,height:height/unit,zoom:sceneZoom(scale)};
}
export function sceneRectStyle(rect:SceneRect,size:SceneSize){
  return {left:`${rect.x/size.width*100}%`,top:`${rect.y/size.height*100}%`,width:`${rect.w/size.width*100}%`,height:`${rect.h/size.height*100}%`};
}
