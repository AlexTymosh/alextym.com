import type {Interior} from "../rooms/client";
import type {Scene} from "./types";
export type ThemedLayout = Exclude<NonNullable<Scene["layout"]>, "table">;
const layouts:Partial<Record<Interior,ThemedLayout>>={window_house:"windows",memory_wall:"polaroid",memory_wall_v11:"memory_wall_v11",gazebo_v19:"gazebo_v19",art_gallery:"gallery",bar_counter:"bar",matrix:"matrix",cars:"cars",umbrellas:"umbrellas",gaming_club:"gaming_club",film_strip:"film_strip"};
const surfaces:Record<Interior,string>={apartment:"table_round",garage:"table_square",beach:"mat_blue",kindergarten_boat:"boat_deck",card_club:"table_felt",window_house:"table_felt",memory_wall:"table_felt",memory_wall_v11:"table_felt",gazebo_v19:"table_felt",art_gallery:"table_felt",bar_counter:"table_felt",matrix:"table_felt",cars:"table_felt",umbrellas:"table_felt",gaming_club:"table_felt",film_strip:"table_felt"};
export function templateScene(interior:Interior):Scene {
  const layout=layouts[interior];
  return {schema_version:1,background:interior,lighting:interior==="beach"||interior==="kindergarten_boat"?"day":"evening",surface:surfaces[interior],skin:"vega_122s_two_tier",objects:[],...(layout?{layout,ambience:"original",opacity:interior==="memory_wall_v11"||interior==="gazebo_v19"?100:75,background_color:"#353d40",show_surface:false,show_stereo:false}:{})};
}
export function slotCount(capacity:number,people:number=0):number {return Math.min(10,Math.max(2,Math.round(capacity)||2,people));}
export function slotColumns(count:number):number {return count<=4?2:count<=6?3:count<=8?4:5;}
export function stableOrder<T extends {id:string}>(people:T[]):T[]{return [...people].sort((a,b)=>a.id.localeCompare(b.id));}
