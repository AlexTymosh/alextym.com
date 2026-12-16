/** Convert visible viewport edges to the panel host's CSS coordinate space. */
export type PanelBounds = Readonly<{left:number;top:number;right:number;bottom:number}>;
export function panelGeometry(host:PanelBounds,viewport:PanelBounds,headerBottom:number|undefined,scale:number){
  const zoom=Number.isFinite(scale)&&scale>0?scale:1;
  const top=Math.min(host.bottom,Math.max(host.top,viewport.top,headerBottom??host.top));
  const bottom=Math.max(top,Math.min(host.bottom,viewport.bottom));
  const right=Math.max(host.left,Math.min(host.right,viewport.right));
  const left=Math.min(right,Math.max(host.left,viewport.left));
  return {top:(top-host.top)/zoom,height:(bottom-top)/zoom,right:(host.right-right)/zoom,width:(right-left)/zoom};
}
