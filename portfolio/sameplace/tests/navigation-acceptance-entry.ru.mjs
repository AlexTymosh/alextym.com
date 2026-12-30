// Real SDK controls and actual room palette resolution in a synthetic host.
// Never connects to a meeting, starts a game, publishes music or requests devices.
import {createElement as h,useState} from "react";
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import {RoomHeader,RoomScaleControls} from "@fixture-source/design-system/NavigationChrome.ru";
import {resolveRoomTheme,roomThemeStyle,roomPresentation,ROOM_THEME_SCENES} from "@fixture-source/design-system/room-theme";
import {GameMenu,GameButton} from "@fixture-source/activities/GameChrome.ru";
import {MusicToolbar} from "@fixture-source/music/MusicToolbar.ru";
import {DEFAULT_AUDIO} from "@fixture-source/media/preferences";
import {RoomIcon} from "@fixture-source/social/RoomIcon";
const root=createRoot(document.getElementById("root"));
const scene=background=>({revision:1,scene:{schema_version:1,background}});
const roomId="acceptance-room";
let config={layout:"lounge",scene:"gazebo_v19",site:"blue",reduced:false,width:null,zoom:100,overlay:false,backing:"#ffffff"};
const actions=[];
const action=name=>actions.push(name);
const hosts={lounge:"loungeFixture",domino:"fixtureHost_scene dominoTheme",preferans:"fixtureHost_tableRoot fixtureHost_tableArea fixtureHost_preferansRoom",oligarch:"fixtureHost_surface"};
function Fixture(){
 const [audio,setAudio]=useState(DEFAULT_AUDIO),[scale,setScale]=useState(100),[playing,setPlaying]=useState(true),[musicOpen,setMusicOpen]=useState(false);
 const {layout,scene:background,site,reduced,width,zoom,overlay,backing,presentation:override}=config;
 const gaming=layout!=="lounge";
 const presentation=roomPresentation({blocked:override==="blocked",dominoRecovery:override==="recovery",workspace:gaming&&override!=="waiting",waiting:override==="waiting",inLounge:false,locationId:"lounge"});
 const theme=resolveRoomTheme({site,roomId,decor:{id:roomId,scenes:{lounge:scene(background)}},presentation,moduleId:override==="recovery"?"domino":layout,reduced});
 window.fixtureTheme=theme;
 const items=[{id:"manage",label:"Управление партией",icon:"manage",content:h(GameButton,{onClick:()=>action("manage")},"Управление")},{id:"settings",label:"Настройки игровой области",icon:"interior",content:h(GameButton,{onClick:()=>action("settings")},"Настройки")},{id:"rules",label:"Правила, история и рейтинг",icon:"diagnostics",content:h(GameButton,{onClick:()=>action("rules")},"История")}];
 // GameMenu actions are direct children in production: exercise two long actions.
 const gameContext=gaming?h(GameMenu,{items,actions:[h(GameButton,{key:"next",onClick:()=>action("next")},"Следующая активность: сыграть ещё одну партию"),h(GameButton,{key:"leave",onClick:()=>action("leave")},h(RoomIcon,{name:"door"}),"Вернуться в гостиную")]}):h("button",{"data-nav-context-button":"true",onClick:()=>action("friends"),"aria-label":"Доступ в комнату"},h(RoomIcon,{name:"friends"}));
 return h("div",{id:"fixture-shell","data-room-theme":theme.id,"data-room-theme-source":theme.source,"data-room-reduced":reduced,style:{...roomThemeStyle(theme),width:width===null?"100%":`${width}px`,zoom:zoom/100,background:backing,position:"relative",minWidth:0}},
  h("section",{id:"fixture-host",className:hosts[layout],"data-unified-room-chrome":"true","data-seating":layout==="domino"?"around":undefined,style:{position:"relative"}},
   h(RoomHeader,{theme:site,reduced,social:!gaming,title:"Очень длинное название игровой локации SamePlace — Испания 2023",overlay,context:gameContext,
    locations:h("button",{"data-nav-context-button":"true",onClick:()=>action("locations"),"aria-label":"Локации"},h(RoomIcon,{name:"locations"})),activities:{run:()=>action("activities"),count:1},assistant:{run:()=>action("assistant")},chat:{run:()=>action("chat"),count:2},
    preferences:h(RoomScaleControls,{scale,onScale:setScale,onFullscreen:()=>{action("fullscreen");const target=document.getElementById("fixture-shell");if(!document.fullscreenElement)void target.requestFullscreen().catch(e=>actions.push(`fullscreen-error:${e.name}`));else void document.exitFullscreen();}}),
    music:h(MusicToolbar,{open:musicOpen,toggle:()=>{action("music");setMusicOpen(v=>!v);},preferences:audio,update:change=>setAudio(v=>({...v,...change})),playing}),exit:()=>action("exit")}),
   h("div",{id:"fixture-stage",style:{height:"240px",background:backing}},h("button",{type:"button",onClick:()=>setPlaying(v=>!v)},"Toggle fixture music"))));
}
function render(){flushSync(()=>root.render(h(Fixture)));}
window.roomAcceptance={configure:change=>{config={...config,...change};render();},scenes:ROOM_THEME_SCENES,actions};
render();
