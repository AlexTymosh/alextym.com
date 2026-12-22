/** Presentation-only tokens for the room chrome. No arbitrary CSS, new I/O or authority.
 * Use the displayed scene/module, never a pending invitation or the room's default
 * interior when a different location has a published scene. */
export type SiteTheme = "warm" | "cool" | "dark" | "neutral" | "green" | "blue" | "turquoise" | "lime";
export type RoomPresentation = "lounge" | "table" | "gossip" | "activity" | "unknown";
export type RoomThemeTokens = Readonly<{
  surface: string; glass: string; accent: string; ink: string; muted: string;
  border: string; glow: string; danger: string; blur: string;
}>;
export type RoomTheme = Readonly<{id:string; source:"site"|"interior"; reduced:boolean; tokens:RoomThemeTokens}>;
type Material = Readonly<{surface:string; accent:string; ink:string; muted:string; border:string; glow:string}>;
const material=(surface:string,accent:string,border:string,ink="#fff8ed",muted="#e7e0d5"):Material => Object.freeze({surface,accent,ink,muted,border,glow:"#ffffff24"});
const materials = Object.freeze({
  amber:material("#34251a","#f4ce91","#c5a16e"),
  felt:material("#192b27","#e8d3a0","#b79c72"),
  timber:material("#342820","#f7d4a4","#c2a080"),
  slate:material("#242b30","#d0e2e9","#9eafb8","#f6f8fb","#e0e8eb"),
  river:material("#1b303b","#bce6f0","#95bacb","#f6fbfd","#dcecf0"),
  paper:material("#303638","#f0e0bd","#b9b7ad","#fffdf6","#ece8df"),
  matrix:material("#0d1914","#b9efc6","#82bc92","#edf9ef","#d5e9da"),
});
// Fixed semantic materials from the existing scene artwork, not raw scene colour
// strings. Deliberate groupings keep the chrome coherent and easy to extend.
const sceneMaterials = Object.freeze({
  apartment:"timber", garage:"slate", beach:"river", kindergarten_boat:"river",
  card_club:"felt", window_house:"slate", memory_wall:"paper", memory_wall_v11:"paper",
  gazebo_v19:"timber", art_gallery:"paper", bar_counter:"timber", matrix:"matrix",
  cars:"slate", umbrellas:"river", gaming_club:"matrix", film_strip:"slate",
} satisfies Record<string,keyof typeof materials>);
const activityMaterials = Object.freeze({domino:"amber",preferans:"felt"} satisfies Record<string,keyof typeof materials>);
const siteSurfaces = Object.freeze({warm:"#263128",cool:"#1d2b3c",dark:"#192b24",neutral:"#27282b",green:"#1b3027",blue:"#1b2b40",turquoise:"#163333",lime:"#2b3420"} satisfies Record<SiteTheme,string>);
export const ROOM_THEME_SCENES = Object.freeze(Object.keys(sceneMaterials));
/** Shared overlay material; header has a stronger contrast requirement. */
export const ROOM_GLASS=Object.freeze({opacity:"47%",blur:"12px"});
function own<T extends object>(record:T,key:unknown):T[keyof T]|undefined {
  return typeof key==="string"&&Object.prototype.hasOwnProperty.call(record,key)?record[key as keyof T]:undefined;
}
function object(value:unknown):Record<string,unknown>|null {return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}
function theme(id:string,source:RoomTheme["source"],m:Material,reduced:boolean):RoomTheme {
  return Object.freeze({id,source,reduced,tokens:Object.freeze({...m,glass:reduced?"100%":"77%",danger:"#ffc4c4",blur:reduced?"0px":"22px"})});
}
export type RoomThemeInput = {site:unknown; roomId:string; decor?:unknown; presentation:RoomPresentation; moduleId?:unknown; reduced?:boolean};
export function resolveRoomTheme(input:RoomThemeInput):RoomTheme {
  const reduced=input.reduced===true;
  const site=own(siteSurfaces,input.site)??siteSurfaces.warm;
  const fallback=()=>theme(`site:${own(siteSurfaces,input.site)?input.site:"warm"}`,"site",material(site,"#dce8e3","#ffffff2e","#f6f8fb","#c5d0db"),reduced);
  if(input.presentation==="activity") {
    const key=own(activityMaterials,input.moduleId);
    return key?theme(`activity:${input.moduleId}`,"interior",materials[key],reduced):fallback();
  }
  if(input.presentation!=="lounge"&&input.presentation!=="table"&&input.presentation!=="gossip")return fallback();
  const decor=object(input.decor);
  if(!decor||decor.id!==input.roomId)return fallback();
  const scenes=object(decor.scenes),entry=object(scenes?.[input.presentation]),scene=object(entry?.scene);
  const key=scene?.schema_version===1?own(sceneMaterials,scene.background):undefined;
  return key?theme(`scene:${scene?.background}`,"interior",materials[key],reduced):fallback();
}
/** Same visible presentation decisions as MeetingPanel; invitations never select a game theme. */
export function roomPresentation(input:{blocked:boolean;dominoRecovery:boolean;workspace:boolean;waiting:boolean;inLounge:boolean;locationId?:string}):RoomPresentation {
  if(input.blocked)return "unknown";
  if(input.dominoRecovery||input.workspace||input.waiting)return "activity";
  if(input.inLounge&&input.locationId)return "lounge";
  return input.locationId==="lounge"||input.locationId==="table"||input.locationId==="gossip"?input.locationId:"unknown";
}
/** Only validated fixed tokens cross the CSS boundary; no user-provided style. */
export function roomThemeStyle(value:RoomTheme):Record<`--room-theme-${keyof RoomThemeTokens}`|"--room-glass-opacity"|"--room-glass-blur",string> {
  const t=value.tokens;
  return {"--room-theme-surface":t.surface,"--room-theme-glass":t.glass,"--room-theme-accent":t.accent,"--room-theme-ink":t.ink,"--room-theme-muted":t.muted,"--room-theme-border":t.border,"--room-theme-glow":t.glow,"--room-theme-danger":t.danger,"--room-theme-blur":t.blur,"--room-glass-opacity":value.reduced?"100%":ROOM_GLASS.opacity,"--room-glass-blur":value.reduced?"0px":ROOM_GLASS.blur};
}
