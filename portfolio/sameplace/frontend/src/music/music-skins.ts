/** Presentation-only registry. No network, storage of music, SDK or playback authority. */
export type SkinId="universal"|"vesna-212s4"|"vega-122s";
export type TransportAction="play"|"pause"|"stop"|"previous"|"next";
export type Area=Readonly<{x:number;y:number;w:number;h:number}>;
export type Hotspot=Area&Readonly<{action:TransportAction}>;
export type HardwareSkin=Readonly<{asset:string;width:number;height:number;hotspots:readonly Hotspot[];volume:Area;meters:readonly Area[];reels:readonly Area[];counter?:Area}>;
const area=(x:number,y:number,w:number,h:number):Area=>({x,y,w,h});
const key=(action:TransportAction,x:number,y:number,w:number,h:number):Hotspot=>({action,x,y,w,h});
// Coordinates measured on the bundled original image crops, in image pixels.
// Rewind/fast-forward buttons act as previous/next digital tracks. Recording
// and amplifier input buttons intentionally do not pretend to record or route audio.
export const HARDWARE:Readonly<Record<Exclude<SkinId,"universal">,HardwareSkin>>={
 "vesna-212s4":{asset:"/sameplace-assets/music/vesna-212s4-brown-m09.webp",width:2016,height:761,hotspots:[key("previous",590,27,80,103),key("next",674,27,80,103),key("play",756,27,80,103),key("pause",839,27,78,103),key("stop",991,27,84,103)],volume:area(1139,29,64,64),meters:[area(1082,400,143,77),area(1242,400,143,77)],reels:[area(700,405,79,72),area(866,405,79,72)]},
 "vega-122s":{asset:"/sameplace-assets/music/vega-122s-stack-m09.webp",width:1530,height:622,hotspots:[key("previous",25,305,60,57),key("next",87,305,62,57),key("play",25,394,60,57),key("pause",87,394,62,57),key("stop",25,481,60,60),key("previous",1396,284,59,55),key("next",1456,284,60,55),key("play",1396,370,59,55)],volume:area(1161,79,109,111),meters:[area(663,315,252,17),area(663,339,252,17)],reels:[area(416,350,68,68),area(1198,339,68,68)],counter:area(620,388,111,58)}
};
export const SKINS:readonly SkinId[]=["universal","vesna-212s4","vega-122s"];
export function isSkin(value:unknown):value is SkinId{return typeof value==="string"&&SKINS.some(id=>id===value);}
/** A template can opt into a default here without importing the controller. */
const TEMPLATE_DEFAULTS:Readonly<Partial<Record<string,SkinId>>>={};
export function defaultSkin(template:string):SkinId{return Object.prototype.hasOwnProperty.call(TEMPLATE_DEFAULTS,template)?TEMPLATE_DEFAULTS[template]??"universal":"universal";}
export function skinPreferenceKey(account:string,template:string){return `sameplace.music.skin.v1:${JSON.stringify([account,template])}`;}
export type SkinStore=Pick<Storage,"getItem"|"setItem">;
export function readSkin(store:SkinStore|null,account:string,template:string):SkinId{try{const raw=store?.getItem(skinPreferenceKey(account,template));if(isSkin(raw))return raw;}catch{/* storage denied */}return defaultSkin(template);}
export function writeSkin(store:SkinStore|null,account:string,template:string,skin:SkinId){if(!isSkin(skin))return;try{store?.setItem(skinPreferenceKey(account,template),skin);}catch{/* local preference is optional */}}
export function areaStyle(area:Area,skin:HardwareSkin){return {left:`${100*area.x/skin.width}%`,top:`${100*area.y/skin.height}%`,width:`${100*area.w/skin.width}%`,height:`${100*area.h/skin.height}%`};}
export function canTransport(action:TransportAction,state:{can_control:boolean;source:{kind:string}}|undefined,busy:boolean){return !!state?.can_control&&!busy&&state.source.kind!=="none"&&(!["previous","next"].includes(action)||state.source.kind==="personal");}
