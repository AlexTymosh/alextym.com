/** Presentation-only registry. No network, storage of music, SDK or playback authority. */
export type SkinId="universal"|"vesna-212s4"|"vega-122s";
export type TransportAction="play"|"pause"|"stop"|"previous"|"next";
export type Area=Readonly<{x:number;y:number;w:number;h:number}>;
export type Hotspot=Area&Readonly<{action:TransportAction}>;
export type HardwareSkin=Readonly<{asset:string;width:number;height:number;hotspots:readonly Hotspot[];volume:Area;volumeAngle:number;meters:readonly Area[];reels:readonly Area[];counter?:Area}>;
const area=(x:number,y:number,w:number,h:number):Area=>({x,y,w,h});
const key=(action:TransportAction,x:number,y:number,w:number,h:number):Hotspot=>({action,x,y,w,h});
// Coordinates measured on M10B frontal artwork, in image pixels.
// Rewind/fast-forward buttons act as previous/next digital tracks. Recording
// and amplifier input buttons intentionally do not pretend to record or route audio.
export const HARDWARE:Readonly<Record<Exclude<SkinId,"universal">,HardwareSkin>>={
 "vesna-212s4":{asset:"/sameplace-assets/music/vesna-212s4-front-m10.webp",width:2144,height:686,hotspots:[key("previous",631,43,112,88),key("next",761,43,110,88),key("play",890,43,112,88),key("pause",1020,43,112,88),key("stop",1150,43,111,88)],volume:area(1458,40,97,97),volumeAngle:43,meters:[area(1150,312,176,108),area(1370,312,176,108)],reels:[area(702,398,78,78),area(895,398,78,78)]},
 "vega-122s":{asset:"/sameplace-assets/music/vega-122s-front-m10.webp",width:1794,height:660,hotspots:[key("previous",8,310,69,65),key("next",84,310,68,65),key("play",7,414,70,65),key("pause",84,414,68,65),key("stop",6,518,70,68)],volume:area(1382,91,100,100),volumeAngle:-62,meters:[area(763,321,304,18),area(763,354,304,18)],reels:[area(493,379,44,44),area(1426,356,72,72)],counter:area(711,419,129,65)}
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
/** Extract the real photographed texture of a knob or cassette hub without a second asset. */
export function textureStyle(a:Area,skin:HardwareSkin){return {backgroundImage:`url('${skin.asset}')`,backgroundSize:`${100*skin.width/a.w}% ${100*skin.height/a.h}%`,backgroundPosition:`${100*a.x/(skin.width-a.w)}% ${100*a.y/(skin.height-a.h)}%`};}
export function canTransport(action:TransportAction,state:{can_control:boolean;source:{kind:string}}|undefined,busy:boolean){return !!state?.can_control&&!busy&&state.source.kind!=="none"&&(!["previous","next"].includes(action)||state.source.kind==="personal");}
