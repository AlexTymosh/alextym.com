// Real SDK controls in an isolated presentation fixture. No meeting or media authority.
import {createElement as h,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import {RoomHeader,RoomScaleControls} from "@fixture-source/design-system/NavigationChrome.ru";
import {RoomPanelScope,RoomSidePanel,useRoomPanelGeometry} from "@fixture-source/design-system/RoomSidePanel.ru";
import {MusicDrawer} from "@fixture-source/decor/MusicDrawer.ru";
import {MusicToolbar} from "@fixture-source/music/MusicToolbar.ru";
import {DEFAULT_AUDIO} from "@fixture-source/media/preferences";
import {resolveRoomTheme,roomThemeStyle} from "@fixture-source/design-system/room-theme";

const root=createRoot(document.getElementById("root"));
const kinds=["activities","locations","friends","chat","assistant","music"];
const sharedKinds=["activities","friends","assistant"];
let config={account:"account-1",room:"room-1",meeting:"meeting-1",location:"lounge",blocked:false,width:null,zoom:1};
const actions=[];
function Fixture(){
 const [tool,setTool]=useState(""),[locationKey,setLocationKey]=useState(""),[audio,setAudio]=useState(DEFAULT_AUDIO),[scale,setScale]=useState(100);
 const shell=useRef(null),stage=useRef(null),dialog=useRef(null);
 useRoomPanelGeometry(shell,stage);
 const scope=JSON.stringify([config.account,config.room,config.meeting,config.location]);
 const locationsOpen=tool==="locations"&&locationKey===scope;
 function toggle(kind){
  actions.push(kind);
  if(kind==="locations"){setLocationKey(scope);setTool(locationsOpen?"":"locations");return;}
  setTool(old=>old===kind?"":kind);
 }
 const close=kind=>()=>setTool(old=>old===kind?"":old);
 const shared=sharedKinds.includes(tool)?tool:"activities";
 const theme=resolveRoomTheme({site:"blue",roomId:config.room,decor:{id:config.room,scenes:{lounge:{revision:1,scene:{schema_version:1,background:"gazebo_v19"}}}},presentation:"lounge"});
 const content=kind=>h("div",{"data-fixture-content":kind},h("button",{type:"button",onClick:()=>dialog.current.showModal()},"Open critical dialog"),h("textarea",{"aria-label":`${kind} draft`,defaultValue:""}),h("div",{style:{height:900}},"Scrollable content"));
 return h("div",{id:"fixture-shell",ref:shell,"data-room-theme-source":theme.source,"data-room-theme":theme.id,style:{...roomThemeStyle(theme),width:config.width===null?"100%":`${config.width}px`,zoom:config.zoom}},
  h(RoomHeader,{theme:"blue",social:true,title:"SamePlace panel acceptance",context:h("button",{type:"button","data-nav-context-button":"true","aria-label":"Access fixture",onClick:()=>toggle("friends")},"Access"),
   locations:h("button",{type:"button","data-nav-context-button":"true","aria-label":"Локации","aria-expanded":locationsOpen,onClick:()=>toggle("locations")},"Локации"),
   activities:{open:tool==="activities",run:()=>toggle("activities")},assistant:{open:tool==="assistant",run:()=>toggle("assistant")},chat:{open:tool==="chat",run:()=>toggle("chat")},
   preferences:h(RoomScaleControls,{scale,onScale:setScale,onFullscreen:()=>{if(!document.fullscreenElement)void shell.current.requestFullscreen();else void document.exitFullscreen();}}),
   music:h(MusicToolbar,{open:tool==="music",toggle:()=>toggle("music"),preferences:audio,update:change=>setAudio(old=>({...old,...change})),playing:true}),exit:()=>setTool("")}),
  h("main",{id:"fixture-stage",ref:stage,"data-room-panel-host":"true"},
   h("button",{id:"outside",type:"button"},"Game fixture"),
   h(RoomPanelScope.Provider,{value:scope},
    h(RoomSidePanel,{kind:shared,title:shared,open:sharedKinds.includes(tool),onClose:close(shared),conversation:shared==="assistant"},h("div",{key:shared},content(shared))),
    h(RoomSidePanel,{kind:"chat",title:"chat",open:tool==="chat",onClose:close("chat"),conversation:true},content("chat")),
    h(RoomSidePanel,{kind:"locations",title:"locations",open:locationsOpen,onClose:close("locations"),blocked:config.blocked},content("locations")),
    h(MusicDrawer,{open:tool==="music",onClose:close("music"),title:"Музыка",scopeKey:scope,winamp:true,settings:h("input",{"aria-label":"Library fixture"}),skinProfile:{account:config.account,template:"fixture"}},content("music"))),
   h("dialog",{ref:dialog,"aria-label":"Critical fixture"},h("p",null,"Critical dialog"),h("button",{type:"button",onClick:()=>dialog.current.close()},"Dismiss critical dialog"))));
}
function render(){flushSync(()=>root.render(h(Fixture)));}
window.panelAcceptance={kinds,actions,configure:change=>{config={...config,...change};render();}};
render();
