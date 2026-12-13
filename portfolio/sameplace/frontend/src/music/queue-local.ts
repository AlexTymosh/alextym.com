export type LocalQueueTrack={id:string;title:string;artist:string;durationMs:number|null;shared:boolean};
export type LocalQueueView={tracks:LocalQueueTrack[];pending:boolean;status:string;share:(ids:string[])=>void;join?:()=>void};
