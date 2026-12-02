/** Hysteresis uses distinct two-second visible-page samples, not render counts. */
export type Quality = { mode: "normal" | "degraded"; bad: number; good: number };
export type Sample = { ui: number|null; rtt: number|null; tx: number|null; rx: number|null; lossDelta: number; connected: boolean };
export const initialQuality: Quality = {mode:"normal",bad:0,good:0};
export function nextQuality(state:Quality,s:Sample):Quality {
  if(s.ui===null)return {...state,bad:0,good:0};
  // A camera capped at 15 FPS is normal. Missing stats do not imply bad connectivity.
  const bad=s.ui<24 || (s.connected && ((s.rtt!==null&&s.rtt>450)||(s.tx!==null&&s.tx<7)||(s.rx!==null&&s.rx<7)||s.lossDelta>=30));
  if(bad){const count=Math.min(3,state.bad+1);return {mode:count>=3?"degraded":state.mode,bad:count,good:0};}
  const good=Math.min(5,state.good+1);return {mode:good>=5?"normal":state.mode,bad:0,good};
}

/** Network congestion and rendering pressure are independent. Low camera FPS
 * alone cannot identify which endpoint or link is responsible. */
export type QualityChannels={network:Quality;performance:Quality;networkDismissed:boolean;performanceDismissed:boolean};
export const initialChannels:QualityChannels={network:initialQuality,performance:initialQuality,networkDismissed:false,performanceDismissed:false};
function channel(state:Quality,bad:boolean|null):Quality {
  if(bad===null)return {...state,bad:0,good:0};
  if(bad){const count=Math.min(3,state.bad+1);return {mode:count===3?"degraded":state.mode,bad:count,good:0};}
  const good=Math.min(5,state.good+1);return {mode:good===5?"normal":state.mode,bad:0,good};
}
export function nextChannels(old:QualityChannels,s:Sample):QualityChannels {
  const performance=channel(old.performance,s.ui===null?null:s.ui<24);
  const measured=s.rtt!==null||s.lossDelta>0;
  const network=!s.connected?initialQuality:channel(old.network,!measured?null:(s.rtt!==null&&s.rtt>450)||s.lossDelta>=30);
  return {network,performance,networkDismissed:network.mode==="degraded"&&old.networkDismissed,performanceDismissed:performance.mode==="degraded"&&old.performanceDismissed};
}
export function dismissChannel(old:QualityChannels,kind:"network"|"performance"):QualityChannels {
  return kind==="network"?{...old,networkDismissed:true}:{...old,performanceDismissed:true};
}
