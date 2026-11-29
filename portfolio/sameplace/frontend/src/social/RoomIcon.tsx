import type { ReactNode } from "react";
const paths:Record<string,ReactNode>={
  assistant:<><rect x="3" y="5" width="18" height="15" rx="4"/><path d="M12 2v3M7 11h2m6 0h2M8 16h8"/></>,
  calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 10h18M7 14h2m4 0h2m-8 4h2"/></>,
  games:<><rect x="2" y="6" width="20" height="12" rx="5"/><path d="M6 12h6m-3-3v6m7-3h.1m3-2h.1"/></>,
  participants:<><circle cx="9" cy="7" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M16 4a3 3 0 0 1 0 6m2 3a6 6 0 0 1 4 5v2"/></>,
  locations:<><path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
  chat:<path d="M3 4h18v13H9l-6 4Z M7 9h10m-10 4h7"/>,
  music:<path d="M9 18V5l12-2v13M9 18a3 3 0 1 1-3-3h3m12 1a3 3 0 1 1-3-3h3"/>,
  interior:<path d="M4 11V6h16v5M2 11h4v6h12v-6h4v9H2ZM5 20v2m14-2v2"/>,
  friends:<><circle cx="8" cy="7" r="3"/><circle cx="17" cy="8" r="2.5"/><path d="M2 20v-3a6 6 0 0 1 12 0v3m1-6a5 5 0 0 1 7 4v2"/></>,
  invite:<><circle cx="9" cy="7" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M19 7v8m-4-4h8"/></>,
  manage:<><path d="M10 2h4l.8 3 2 .9 2.7-1.5 2.1 3.5-2.2 2.1v2l2.2 2.1-2.1 3.5-2.7-1.5-2 .9-.8 3h-4l-.8-3-2-.9-2.7 1.5-2.1-3.5 2.2-2.1v-2L2.4 7.9l2.1-3.5L7.2 6l2-.9Z"/><circle cx="12" cy="11" r="3"/></>,
  trash:<><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></>,
  audio:<path d="M3 10h4l5-5v14l-5-5H3ZM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>,
  diagnostics:<path d="M2 20h20M4 16l5-6 4 4 7-10M17 4h3v3"/>,
  mic:<><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></>,
  camera:<><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 6-4v12l-6-4"/></>,
  join:<path d="M4 16c3-6 13-6 16 0l-3 3-3-3v-2h-4v2l-3 3Z"/>,
  room:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 20v-8h8v8"/></>,
  exit:<path d="M4 3h11v18H4Zm7 9h11m-4-4 4 4-4 4"/>,
  retry:<path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5"/>,
};
export function RoomIcon({name,off=false}:{name:string;off?:boolean}){return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]??paths.room}{off&&<path d="M2 2l20 20" strokeWidth="2.5"/>}</svg>;}
