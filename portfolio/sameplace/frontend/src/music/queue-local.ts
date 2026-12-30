import {createContext} from "react";
export type LocalQueueTrack={id:string;title:string;artist:string;durationMs:number|null;shared:boolean;queued?:boolean;availability?:string};
export type LocalQueueView={tracks:LocalQueueTrack[];pending:boolean;status:string;undo?:{id:string;seconds:number};duplicate?:{ids:string[];count:number};readd?:string[]};
export type LocalQueueActions={share:(ids:string[])=>void;join?:()=>void;drop?:(data:DataTransfer)=>void;relink?:(id:string)=>void;remove?:(id:string)=>void;undoRemove?:()=>void;ackReadd?:(id:string)=>void};
export const LocalQueueActionsContext=createContext<LocalQueueActions|null>(null);
