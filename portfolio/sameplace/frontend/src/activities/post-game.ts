import type { AuthorizedView } from "./wire.generated";
import type { HostNavigation } from "./presentation";

export const POST_GAME_ACTIONS = ["new_party", "lounge", "exit_sameplace"] as const;
export type PostGamePorts = {
  openNextParty(): void;
  returnToLounge(): void;
  leaveSamePlace(): void;
};

export function postGameAction(view: AuthorizedView, action: HostNavigation, ports: PostGamePorts): boolean {
  if (!["completed", "abandoned", "archived"].includes(view.lifecycle)) return false;
  if (action === "new_party") ports.openNextParty();
  else if (action === "lounge") ports.returnToLounge();
  else if (action === "exit_sameplace") ports.leaveSamePlace();
  else return false;
  return true;
}
