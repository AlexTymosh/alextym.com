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
 "vesna-212s4":{asset:"/sameplace-assets/music/vesna-212s4.webp",width:1140,height:510,hotspots:[key("previous",209,12,91,77),key("next",304,12,91,77),key("play",400,12,127,76),key("pause",531,12,94,76)],volume:area(680,342,89,89),meters:[area(513,178,117,64),area(661,178,116,64)],reels:[area(165,266,68,68),area(316,266,68,68)]},
 "vega-122s":{asset:"/sameplace-assets/music/vega-122s.webp",width:1376,height:479,hotspots:[key("previous",269,186,61,36),key("play",332,186,61,36),key("next",394,186,61,36),key("stop",456,186,77,36),key("pause",665,186,73,36),key("previous",1039,186,63,36),key("play",1102,186,61,36),key("next",1165,186,63,36)],volume:area(1135,303,110,110),meters:[area(734,78,169,10),area(734,98,169,10)],reels:[area(286,92,54,54),area(401,92,54,54),area(1050,92,54,54),area(1166,92,54,54)],counter:area(573,67,68,34)}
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
