/** Display-only priority. Never derives authority from local UI state. */
export const TABLE_STATUS_PRIORITY = ["connection", "error", "counter", "vote", "notice", "game"] as const;
export type TableStatusKind = typeof TABLE_STATUS_PRIORITY[number];
export type TableStatusEntry<T> = {kind:TableStatusKind;message:T};
export function selectTableStatus<T>(candidates:Partial<Record<TableStatusKind,T|null|undefined>>):TableStatusEntry<T>|null {
  for(const kind of TABLE_STATUS_PRIORITY){
    const message=candidates[kind];
    if(message!==undefined&&message!==null&&message!==false&&message!=="")return {kind,message};
  }
  return null;
}
