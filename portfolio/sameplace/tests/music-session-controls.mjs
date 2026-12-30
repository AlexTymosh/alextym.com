// Test-only leaf view: expose the real SharedPlayback props for assertions.
import {createElement} from "react";
export const MusicControls=p=>createElement("div",{"data-session-page":p.page?.membership_id??"","data-session-desired":p.page?.state.desired??"","data-session-unlocked":String(!!p.unlocked),"data-session-source":p.page?.state.source.kind??""},createElement("button",{type:"button","data-testid":"session-enable",onClick:p.unlock},"Enable"));
