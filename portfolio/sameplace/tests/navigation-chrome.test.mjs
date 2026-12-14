import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const chrome = read("../frontend/src/design-system/NavigationChrome.ru.tsx");
const css = read("../frontend/src/design-system/navigation-chrome.module.css");
const core = read("../frontend/src/rooms/RoomCore.tsx");
const hub = read("../frontend/src/rooms/catalogue/SocialHubShell.tsx");

test("one top level platform header and four primary destinations; room branch remains separate", () => {
  assert.match(core, /\{room\?\.status!=="active" && <PlatformHeader/);
  assert.doesNotMatch(core, /<AppHeader/);
  assert.match(chrome, /const destinations = \["places", "friends", "games", "calendar"\] as const/);
  assert.match(chrome, /data-navigation-header=\{mode\}/);
  assert.equal((chrome.match(/<header\b/g) ?? []).length, 1);
  assert.doesNotMatch(hub, /<nav className=\{styles\.mobileNav\}/);
  assert.match(hub, /platformOwner&&<section/);
  assert.match(core, /hubActive\?item=>hubNavigate\(item,item==="places"\?"all":undefined\)/);
});
test("site brand, account logout and palette preserve local and existing application actions", () => {
  assert.match(chrome, /sameplace:navigation:site-collapsed:v1/);
  assert.match(chrome, /localStorage\.setItem\(brandKey/);
  assert.match(chrome, /<form onSubmit=\{onLogout\}>/);
  assert.match(core, /onLogout=\{e=>void logout\(e\)\}/);
  assert.match(core, /notifications=\{hubActive\?<HubBell/);
  assert.match(chrome, /referrerPolicy="no-referrer"/);
  assert.match(core, /<div className=\{navigationStyles\.search\}><HubSearch/);
  assert.doesNotMatch(chrome, /roomRequest\(|fetch\(|new WebSocket|setInterval\(|getUserMedia|react-dom/);
});
test("room header foundation defines the mandatory common action order and does not issue commands itself", () => {
  const room = chrome.slice(chrome.indexOf("export function RoomHeader("));
  const order = ["locations.open", "activities.open", "assistant.open", "chat.open", "memories.open", "music.controls", "room.exit"];
  for (let i=0; i<order.length; i++) {
    assert.ok(room.includes(order[i]), order[i]);
    if (i) assert.ok(room.indexOf(order[i-1]) < room.indexOf(order[i]), `${order[i-1]} before ${order[i]}`);
  }
  assert.match(room, /data-room-action="memories\.open"[^>]+aria-disabled="true"/);
  assert.match(room, /data-room-action="room\.exit"[^>]+onClick=\{exit\}/);
});
test("dark navigation material for every supported theme and no global ownership", () => {
  for (const name of ["warm","cool","dark","neutral","green","blue","turquoise","lime"]) assert.ok(css.includes(`[data-nav-theme=${name}]`), name);
  assert.match(css, /backdrop-filter: blur\(18px\)/);
  assert.match(css, /data-nav-reduced=false/);
  assert.match(css, /prefers-reduced-transparency/);
  assert.doesNotMatch(css, /:global\b|@import\b|(?:^|[{}\n])\s*(?:html|body|:root)\b/m);
  assert.equal(JSON.parse(read("./design-css-inventory.json"))["design-system/navigation-chrome.module.css"], "room");
});

 test("one room chrome with existing media and game owners",()=>{
   const meeting=read("../frontend/src/social/MeetingPanel.tsx");
   assert.match(meeting,/!workspaceHeader&&renderHeader/);
   assert.match(meeting,/<ActivityWorkspace renderHeader=\{renderHeader\}/);
   assert.doesNotMatch(meeting,/chatStyles\.toolbar|experienceStyles\.objects|styles\.recoveryExit/);
   assert.equal((meeting.match(/<RoomRadio\b/g)??[]).length,1);
   assert.equal((meeting.match(/<RoomChats\b/g)??[]).length,1);
   assert.match(meeting,/onOpenObject=\{toggle\}/);
   for(const path of ["PreferansSurface.ru.tsx","domino-ui/DominoSurface.ru.tsx","oligarch-ui/OligarchSurface.ru.tsx"]){
     assert.match(read("../frontend/src/activities/"+path),/workspace\??\.renderHeader/,path);
   }
   const spaces=read("../frontend/src/activities/ActivitySpaces.tsx");
   assert.match(spaces,/renderHeader:activityHeader,headerFallback/);
   assert.match(spaces,/departureConnection\?\(\)=>depart\(true\)/);
   assert.match(read("../frontend/src/activities/ActivitySurface.tsx"),/workspace\?\.headerFallback/);
 });
 test("music and local chat retain their controllers; photo is inert",()=>{
   const music=read("../frontend/src/music/MusicToolbar.ru.tsx");
   assert.ok(music.indexOf('<input type="range"')<music.indexOf('aria-label={preferences.musicMute'));
   assert.ok(music.indexOf('aria-label={preferences.musicMute')<music.indexOf('aria-label="\u041c\u0443\u0437\u044b\u043a\u0430"') || music.includes('data-music-playing'));
   assert.match(music,/data-music-playing/);
   assert.match(read("../frontend/src/decor/RoomRadio.ru.tsx"),/onPlayingState=\{onPlayingState\}/);
   assert.match(css,/data-compact-group=tools/);
   assert.match(chrome,/data-room-action="memories.open" type="button" disabled/);
 });
