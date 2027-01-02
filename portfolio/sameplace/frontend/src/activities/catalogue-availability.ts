import type {CatalogueItem,RoomActivities} from "./wire.generated";

// Mirror availability.selected for the unsaved room draft. The server checks
// publication, membership and licences separately when authorizing a launch.
export function selectedActivity(room:Required<RoomActivities>,item:CatalogueItem){
  return !room.excluded.includes(item.id)&&(
    room.included.includes(item.id)||(room.inherit_global&&item.availability==="global")
  );
}

// The server supplies the policy reason. The fallback supports independent old
// backend deployments. Missing manifest/adapter is a separate client concern.
export function catalogueReason(item:CatalogueItem){
  if(!item.implemented)return "catalogue.not_implemented" as const;
  if(item.publication==="disabled")return "catalogue.disabled" as const;
  if(item.publication!=="published")return "catalogue.not_published" as const;
  if(item.enabled===null)return undefined;
  switch(item.reason){
    case "not_implemented":return "catalogue.not_implemented" as const;
    case "not_published":return "catalogue.not_published" as const;
    case "disabled":return "catalogue.disabled" as const;
    case "not_in_room":return "catalogue.not_in_room" as const;
    case "licence_required":return "catalogue.licence_required" as const;
    case "runtime_unavailable":return "activity.runtime_missing" as const;
  }
  if(!item.enabled)return "catalogue.not_in_room" as const;
  if(!item.entitled)return "catalogue.licence_required" as const;
  if(!item.can_launch)return "activity.runtime_missing" as const;
  return undefined;
}
export function launchReason(item:CatalogueItem,hasManifest:boolean,hasAdapter:boolean){
  const policy=catalogueReason(item);
  if(policy)return policy;
  if(!hasManifest)return "activity.runtime_missing" as const;
  if(!hasAdapter)return "catalogue.client_incompatible" as const;
  return undefined;
}
