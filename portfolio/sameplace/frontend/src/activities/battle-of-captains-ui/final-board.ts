import {readCaptainsResult} from "./result-model";
import {parseCaptainsProjection} from "./projection";
import type {BoardFrame} from "./board-model";

/** Only an authorised result can supply a chart. Never resurrect a cached live frame. */
export function finalBoard(raw:unknown,activity:string):BoardFrame|null{
  const result=readCaptainsResult(raw);
  if(!result||!raw||typeof raw!=="object"||!("chart" in raw)||!raw.chart||typeof raw.chart!=="object")return null;
  const chart=raw.chart as Record<string,unknown>,poses=chart.poses;
  if(!Array.isArray(poses)||poses.length!==result.players.length||
    poses.some(pose=>pose!==null&&(!Array.isArray(pose)||pose.length!==3)))return null;
  const boats=result.players.map(({seat,bot,status,area,kills,deaths})=>{
    const pose=poses[seat];
    return {seat,bot,status,area,kills,deaths,position:Array.isArray(pose)?pose.slice(0,2):null,
      heading:pose===null?0:pose?.[2],path:[],anchor:null,suspended:false,remaining_lives:null,
      protected_ticks:0,respawn_ticks:0,boost_ticks:0,cooldown_ticks:0};
  });
  const projection=parseCaptainsProjection({width:chart.width,height:chart.height,owners:chart.owners,
    protected:chart.protected,boats,tick:result.ticks,remaining_ticks:0,paused:false,finished:true,map_revision:result.ticks});
  if(projection?.kind!=="board"||projection.board.owners.filter(v=>v!==-2).length!==result.water)return null;
  return {projection,epoch:`final:${activity}`,tick:result.ticks,phase:"paused",seat:null,generation:null};
}
