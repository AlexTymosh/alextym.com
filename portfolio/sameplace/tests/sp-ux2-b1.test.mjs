import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../frontend/src/"+p,import.meta.url),"utf8");
test("shared overlay material has one source and reduced fallback",()=>{
  const theme=read("design-system/room-theme.ts");
  assert.match(theme,/ROOM_GLASS=Object.freeze\(\{opacity:"47%",blur:"12px"\}\)/);
  assert.match(theme,/"--room-glass-opacity":value.reduced\?"100%":ROOM_GLASS.opacity/);
  for(const path of ["design-system/navigation-chrome.module.css","design-system/room-dialog.module.css","activities/domino-ui/domino.module.css","music/music-skin.module.css"]){const css=read(path);assert.ok(css.includes("--room-glass-opacity"),path);assert.ok(css.includes("--room-glass-blur"),path);assert.ok(css.includes("prefers-reduced-transparency"),path);}
});
test("controlled switch has no independent state or network behavior",()=>{
 const sw=read("design-system/RoomSwitch.tsx");assert.match(sw,/role="switch" aria-checked=\{checked\}/);assert.match(sw,/disabled=\{disabled\}/);assert.match(sw,/onClick=\{\(\)=>onChange\(!checked\)\}/);assert.doesNotMatch(sw,/useState|fetch\(|roomRequest|localStorage/);
 const domino=read("activities/domino-ui/DominoSurface.ru.tsx"),picker=read("activities/ActivitySpaces.tsx");assert.equal((domino.match(/<RoomSwitch\b/g)??[]).length,4);assert.match(picker,/<details key=\{choice\} open>/);assert.match(picker,/<RoomSwitch key=\{p.id\}/);
});
test("playback halo follows room accent and confirmed playing state",()=>{
 const css=read("music/winamp.module.css");assert.match(css,/button\[data-music-playing=true\]\{[^}]*animation:roomPlaybackHalo 2.2s/);assert.match(css,/@keyframes roomPlaybackHalo/);assert.match(css,/prefers-reduced-motion:reduce[^\n]*roomPlaybackHalo|prefers-reduced-motion:reduce[^\n]*button\[data-music-playing=true\][^\n]*animation:none/);
});
