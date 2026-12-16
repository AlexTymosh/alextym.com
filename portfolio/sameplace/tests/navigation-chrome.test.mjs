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
test("brand, notification, account and fullscreen actions have their approved owners", () => {
  assert.doesNotMatch(chrome, /SiteBrand|site-collapsed/);
  const platform=chrome.slice(chrome.indexOf("export function PlatformHeader"),chrome.indexOf("export type RoomHeaderAction"));
  assert.ok(platform.indexOf("data-nav-notifications")<platform.indexOf("styles.account"));
  assert.match(platform,/\u0412\u0435\u0440\u043d\u0443\u0442\u044c\u0441\u044f \u043d\u0430 ALEXTYM\.COM/);
  assert.match(platform,/\u0412\u044b\u0439\u0442\u0438 \u0438\u0437 ALEXTYM\.COM/);
  assert.match(platform,/<ScaleControls scale=/);
  assert.match(chrome,/data-fullscreen-control="true"/);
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
   assert.ok(music.indexOf('aria-label={preferences.musicMute')<music.indexOf('<input type="range"'));
   assert.match(music,/<RoomIcon name="music"\/>/);
   assert.doesNotMatch(music,/musicNotesIcon|🎶/);
   assert.ok(music.indexOf('aria-label={preferences.musicMute')<music.indexOf('aria-label="\u041c\u0443\u0437\u044b\u043a\u0430"') || music.includes('data-music-playing'));
   assert.match(music,/data-music-playing/);
   const icon=read("../frontend/src/social/RoomIcon.tsx"),winamp=read("../frontend/src/music/winamp.module.css");
   assert.match(icon,/music:<path data-music-clef="true"/);
   assert.match(music,/data-music-playing=\{playing\}/);
   assert.match(music,/aria-description=\{playing\?/);
   assert.doesNotMatch(css,/data-music-playing=true[^\n]*::after/);
   assert.match(winamp,/roomClefGlow 3\.2s ease-in-out infinite/);
   assert.match(winamp,/prefers-reduced-motion:reduce[^\n]*roomMusic[^\n]*animation:none/);
   assert.match(winamp,/forced-colors:active[^\n]*roomMusic[^\n]*animation:none/);
   assert.match(read("../frontend/src/music/SharedPlayback.ru.tsx"),/confirmedPlaying=page\?\.state\.desired==="playing"&&page\.state\.readiness==="ready"&&!page\.state\.recovering/);
   assert.match(read("../frontend/src/decor/RoomRadio.ru.tsx"),/onPlayingState=\{onPlayingState\}/);
   assert.match(css,/data-compact-group=tools/);
   assert.match(chrome,/data-room-action="memories.open" type="button" disabled/);
 });

const meeting=read("../frontend/src/social/MeetingPanel.tsx");
const panel=read("../frontend/src/design-system/RoomSidePanel.ru.tsx");
const navigator=read("../frontend/src/social/LocationNavigator.ru.tsx");
const chats=read("../frontend/src/social/RoomChats.ru.tsx");
const spaces=read("../frontend/src/activities/ActivitySpaces.tsx");
const assistant=read("../frontend/src/assistant/AssistantChat.tsx");
test("UX03-B one tool owner, scope-local panel pin, unchanged audio owner",()=>{
  assert.match(meeting,/const chatOpen=tool==="chat",radioOpen=tool==="music"/);
  assert.doesNotMatch(meeting,/setChatOpen|setRadioOpen/);
  assert.match(meeting,/setTool\(old=>old===value\?"":value\)/);
  assert.match(meeting,/RoomPanelScope.Provider value=\{JSON.stringify\(\[uid,room.id,snapshot\?\.meeting_id\?\?null,locationScope\?\.key\?\?null\]\)\}/);
  assert.match(panel,/const boundary=open\?JSON.stringify\(\[scope,kind\]\):null/);
  assert.match(panel,/if\(state.boundary!==boundary\)setState\(\{boundary,pinned:false\}\)/);
  assert.match(panel,/const outside=\(e:PointerEvent\)=>\{if\(pinned\)return/);
  assert.match(panel,/aria-pressed=\{pinned\}/);
  const music=read("../frontend/src/decor/MusicDrawer.ru.tsx");
  assert.match(music,/useRoomPanelPin\("music",open\)/);
  assert.match(music,/useRoomPanelDismiss\(root,open,onClose,shown,true,pin.pinned\)/);
  assert.match(music,/<RoomPanelPinButton pinned=\{pin.pinned\}/);
});
const messages=JSON.parse(read("../frontend/src/i18n/messages.ru.json"));
test("explicit root exit and home logo share mandatory confirmation without bypassing game departure",()=>{
  assert.match(chrome,/data-room-home="true"[^>]+onClick=\{exit\}/);
  assert.match(chrome,/data-room-action="room.exit"[^>]+onClick=\{exit\}/);
  assert.match(meeting,/if\(!confirmRoomDeparture\(id,packet\?\.session\?\.lifecycle,packet\?\.view\?\.role\)\)return;/);
  assert.match(navigator,/departureNeedsConfirmation\(activityId,lifecycle,role\)\?confirmGameDeparture\(activityId,lifecycle,role\):window\.confirm\(t\("room.leave_confirm"\)\)/);
  assert.match(spaces,/exit\?confirmRoomDeparture/);
  assert.match(spaces,/departure\.send\("space",\{action:"leave"/);
});
test("NAV02 shared panel geometry, palette, width, and conversation continuity",()=>{
  assert.match(css,/--panel-width:396px/);assert.match(css,/--panel-width:640px/);
  assert.match(css,/--room-panel-top/);assert.match(css,/--room-panel-height/);
  assert.match(css,/var\(--panel-material\) 88%,transparent/);
  assert.match(css,/var\(--nav-bg\) 78%,transparent/);
  assert.match(css,/width:83px/);assert.match(css,/background:#ab5b49/);
  assert.match(panel,/new ResizeObserver/);assert.match(panel,/getBoundingClientRect/);
  assert.doesNotMatch(panel,/roomRequest\(|fetch\(|setInterval\(|new WebSocket/);
  assert.match(meeting,/data-room-panel-host="true"/);
  assert.match(meeting,/locationPanelKey===locationScope.key/);
  assert.match(chats,/openedScope===scope.key/);assert.match(chats,/if\(!active\)return;/);
  assert.match(assistant,/t\("experience.assistant_greeting"\)/);
  assert.ok(messages["experience.assistant_greeting"].length>80);
  assert.equal(messages["activity.panel"],"\u0410\u043a\u0442\u0438\u0432\u043d\u043e\u0441\u0442\u0438");
  assert.match(chrome,/context=\{!social&&context\?/);assert.match(chrome,/label="\u0410\u043a\u0442\u0438\u0432\u043d\u043e\u0441\u0442\u0438"/);
  assert.doesNotMatch(chrome,/RoomPreferences|\u041e\u0444\u043e\u0440\u043c\u043b\u0435\u043d\u0438\u0435 \u0438 \u043c\u0430\u0441\u0448\u0442\u0430\u0431/);
});

test("NAV02 geometry refs are owned by the rendering component",()=>{
  assert.match(meeting,/const roomShellRef=useRef<HTMLDivElement>\(null\),roomMainRef=useRef<HTMLDivElement>\(null\);/);
  assert.match(meeting,/useRoomPanelGeometry\(roomShellRef,roomMainRef\);/);
  assert.match(meeting,/ref=\{roomShellRef\}/);
  assert.match(meeting,/ref=\{roomMainRef\}/);
  assert.doesNotMatch(meeting,/geometry\.(?:shell|main)/);
  const geometry=panel.slice(panel.indexOf("export function useRoomPanelGeometry("));
  assert.match(geometry,/useRoomPanelGeometry\(shell:RefObject<HTMLDivElement\|null>,main:RefObject<HTMLDivElement\|null>\)/);
  assert.match(geometry,/useLayoutEffect\(\(\)=>\{const root=shell.current,stage=main.current/);
  assert.match(geometry,/\},\[shell,main\]\);/);
  assert.doesNotMatch(geometry,/return\s+\{shell,main\}/);
  const fixture=read("./navigation-chrome-browser-check.ru.mjs");
  assert.match(fixture,/useRoomPanelGeometry\(shell,main\)/);
  assert.doesNotMatch(fixture,/ref:g\.(?:shell|main)/);
});

test("UX02-B measures room header width and centers only game commands",()=>{
  assert.match(chrome,/new ResizeObserver\(\(\)=>/);
  assert.match(chrome,/const width=node.clientWidth/);
  assert.match(chrome,/data-nav-density=\{mode==="room"\?density:undefined\}/);
  assert.match(chrome,/common=\{<>{tools}/);
  assert.match(chrome,/<span className=\{styles.navLabel\}>EXIT<\/span><RoomIcon name="exit"\/>/);
  assert.match(css,/\.header\[data-navigation-header=room\]\[data-nav-density\]\{\s*display:grid;grid-template-columns:minmax\(0,1fr\) auto minmax\(0,1fr\)/);
  assert.match(css,/\[data-nav-density=narrow\]>\.context\{grid-column:1\/-1;grid-row:2\}/);
  for(const path of ["domino-ui/domino.module.css","preferans-ui/preferans-game.module.css","oligarch-ui/oligarch.module.css"]){
    const style=read("../frontend/src/activities/"+path);
    assert.match(style,/data-unified-room-chrome=true[^\n]*--room-header-gutter/);
    assert.match(style,/width:calc\(100% \+ 2 \* var\(--room-header-gutter/);
  }
});
