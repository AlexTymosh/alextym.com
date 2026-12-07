export type PhotoMount = "clip" | "corners" | "tape";
export type PhotoLayout = {angle:number;scale:number;x:number;y:number;clip:number;mount:PhotoMount;frame:number};
function hash(value:string,salt:number):number {
  let h=2166136261^salt;
  for(let i=0;i<value.length;i++)h=Math.imul(h^value.charCodeAt(i),16777619);
  h=Math.imul(h^(h>>>16),0x45d9f3b);
  return (h^(h>>>16))>>>0;
}
/** Stable physical placement; no random render, persistence, or network work. */
export function photoLayout(id:string):PhotoLayout {
  const range=(salt:number,min:number,max:number)=>min+hash(id,salt)%(max-min+1);
  const mounts:PhotoMount[]=["clip","corners","tape"];
  return {angle:range(11,-8,8),scale:range(23,86,105)/100,x:range(37,-4,4),y:range(53,-3,5),clip:range(71,15,65),mount:mounts[range(89,0,2)],frame:range(107,5,9)};
}
