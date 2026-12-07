export type PreparationGuest = {
  id: string;
  name: string;
  intent: "play" | "watch" | "company" | "undecided";
  selected: boolean;
};
export type PreparationConfig = {player_count: number; game_master?: string | null};
export type PreparationBlock = "configure" | "editing" | "syncing" | "busy" | "slot" | "master" | "organizer" | "not_enough" | "selection" | "ready";

/** Presentation-only guard. The host remains responsible for all authorization and validation. */
export function preparationState(config: PreparationConfig | null | undefined, people: readonly PreparationGuest[], options: {editing: boolean; fresh: boolean; busy: boolean; slotOccupied: boolean; organizerId?: string; organizerMustPlay?: boolean}) {
  const eligible = people.filter(p => p.id !== config?.game_master);
  const willing = eligible.filter(p => p.intent === "play");
  const selected = eligible.filter(p => p.selected && p.intent === "play").map(p => p.id);
  const target = config?.player_count ?? 0;
  const masterReady = !config?.game_master || people.some(p => p.id === config.game_master && p.intent === "play");
  const organizerReady = !options.organizerMustPlay || !options.organizerId || (config?.game_master === options.organizerId ? masterReady : selected.includes(options.organizerId));
  let reason: PreparationBlock = "ready";
  if (!options.fresh) reason = "syncing";
  else if (options.busy) reason = "busy";
  else if (!config) reason = "configure";
  else if (options.editing) reason = "editing";
  else if (options.slotOccupied) reason = "slot";
  else if (!masterReady) reason = "master";
  else if (willing.length < target) reason = "not_enough";
  else if (selected.length !== target) reason = "selection";
  else if (!organizerReady) reason = "organizer";
  return {target, willing: willing.length, selected, missing: Math.max(0, target - willing.length), masterReady, reason, canPromote: reason === "ready"};
}
