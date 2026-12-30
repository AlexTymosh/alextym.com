import {localChatScope,localChatProof} from "./local-chat";

export type TransitionProof={request_id:string;meeting_id:string;connection_id:string;membership_id:string;location_id:string};
export function transitionProof(snapshot:Parameters<typeof localChatScope>[0],requestId:string):TransitionProof|null{
  const scope=localChatScope(snapshot);
  if(!scope||!/^[A-Za-z0-9_-]{16,64}$/.test(requestId))return null;
  return {...localChatProof(scope),location_id:scope.locationId,request_id:requestId};
}
export function isTransitionAction(action:unknown):boolean{
  return typeof action==="string"&&["invite","join","answer","leave","close","retire_drafts","finish_leave","finish_exit","propose","cancel","move"].includes(action);
}
