"use client";

type Props={label:string;checked:boolean;onChange:(checked:boolean)=>void;disabled?:boolean;className?:string};
/** Controlled presentation only: a change never grants permission or submits an invitation. */
export function RoomSwitch({label,checked,onChange,disabled=false,className}:Props){
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={className} data-room-switch="true" onClick={()=>onChange(!checked)} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,textAlign:"left",minHeight:36,width:"100%"}}><span style={{minWidth:0,overflowWrap:"anywhere"}}>{label}</span><svg aria-hidden="true" focusable="false" width="36" height="20" viewBox="0 0 36 20" style={{flex:"0 0 36px",width:36,height:20}}><rect x=".5" y=".5" width="35" height="19" rx="9.5" fill={checked?"var(--room-theme-accent,#d3a65b)":"var(--room-theme-surface,#716356)"} stroke="currentColor"/><circle cx={checked?26:10} cy="10" r="7" fill={checked?"var(--room-theme-surface,#34251a)":"var(--room-theme-ink,#fff2db)"} stroke="currentColor" strokeWidth=".75"/></svg></button>;
}
