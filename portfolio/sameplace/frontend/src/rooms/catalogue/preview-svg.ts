// A deterministic static image, assembled from the offline reviewed artwork.
// The server supplies only validated geometry and enum IDs; never markup or URLs.
import rawAtlas from "./preview-art.generated.json";
const atlas=rawAtlas as {
 backgrounds:Record<string,string>;surfaces:Record<string,string>;objects:Record<string,string>;
 stereo:Record<string,string>;ambience:Record<string,string>;defaults:Record<string,unknown>;
};
type RecordValue=Record<string,unknown>;
const record=(value:unknown):value is RecordValue=>!!value&&typeof value==="object"&&!Array.isArray(value);
const known=(value:unknown,map:Record<string,unknown>):value is string=>typeof value==="string"&&Object.prototype.hasOwnProperty.call(map,value);
const integer=(value:unknown,min:number,max:number):value is number=>typeof value==="number"&&Number.isInteger(value)&&value>=min&&value<=max;
const surfaces:Record<string,readonly string[]>={apartment:["table_round","table_square","table_felt"],garage:["table_round","table_square"],beach:["mat_blue","mat_striped"],kindergarten_boat:["boat_deck","boat_bench"],card_club:["table_felt","table_round","table_square"]};
const themedArt=["window_house","memory_wall","art_gallery","bar_counter","matrix","cars","umbrellas","gaming_club","film_strip"];
function build(asset:string,value:unknown):string|null{
 if(!known(asset,atlas.backgrounds)||!record(value)||value.schema_version!==1)return null;
 const {lighting,surface,skin,ambience,themed,show_surface,show_stereo,opacity,background_color,objects}=value;
 if(lighting!=="day"&&lighting!=="evening"&&lighting!=="dim")return null;
 if(!known(surface,atlas.surfaces)||!(surfaces[asset]??["table_felt"]).includes(surface)||!known(skin,atlas.stereo))return null;
 if(ambience!=="original"&&!known(ambience,atlas.ambience))return null;
 if(typeof themed!=="boolean"||typeof show_surface!=="boolean"||typeof show_stereo!=="boolean"||!integer(opacity,0,100)||typeof background_color!=="string"||!/^#[0-9a-f]{6}$/i.test(background_color))return null;
 if(!Array.isArray(objects)||objects.length>16)return null;
 const parts:{z:number;markup:string}[]=[];
 for(const o of objects){
   if(!record(o)||!known(o.asset_id,atlas.objects)||!integer(o.x,8,92)||!integer(o.y,12,88)||!integer(o.rotation,-180,180)||!integer(o.scale,50,150)||!integer(o.z,0,9))return null;
   parts.push({z:o.z,markup:`<g transform="translate(${o.x*8} ${o.y*4.5}) rotate(${o.rotation}) scale(${o.scale/100})">${atlas.objects[o.asset_id]}</g>`});
 }
 const original=ambience==="original"||themedArt.includes(asset);
 let art:string;
 if(original){
   art=atlas.backgrounds[asset]+(lighting==="day"?"":`<rect width="800" height="450" fill="#211c27" opacity="${lighting==="dim"?.48:.20}"/>`)+parts.sort((a,b)=>a.z-b.z).map(p=>p.markup).join("")+(show_surface?atlas.surfaces[surface]:"")+(show_stereo?`<g transform="translate(400 66)">${atlas.stereo[skin]}</g>`:"");
 }else{
   // Alternative ambience is a complete backdrop in the existing presenter.
   art=atlas.ambience[ambience as string];
 }
 const body=themed?`<rect width="800" height="450" fill="${background_color}"/><g opacity="${opacity/100}">${art}</g>`:art;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="640" height="360">${body}</svg>`;
 return svg.length<=64*1024?svg:null;
}
export function cataloguePreviewSvg(asset:unknown,snapshot?:unknown):string|null{
 if(!known(asset,atlas.backgrounds))return null;
 // Bad, old or absent snapshot: the original trusted template is the fallback.
 return build(asset,snapshot)??build(asset,atlas.defaults[asset]);
}
export function cataloguePreviewUrl(asset:unknown,snapshot?:unknown):string|null{
 const svg=cataloguePreviewSvg(asset,snapshot);
 return svg?`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`:null;
}
