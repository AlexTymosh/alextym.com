"use client";

// Copied into a disposable local Next application by run.mjs. Never a site route.
import {useCallback, useEffect, useRef, useState} from "react";
import OligarchSurface from "../src/activities/oligarch-ui/OligarchSurface.ru";
import {ZAPORIZHZHIA} from "../src/activities/oligarch-ui/zaporizhzhia.generated";
import {MeshProvider} from "../src/media/mesh";
import {emptyView} from "../src/media/types";
import {RemoteAudio} from "../src/media/MediaPanel";
import {DEFAULT_AUDIO} from "../src/media/preferences";
import base from "../city.json";

const MODULE={module_id:"oligarch",module_version:"0.1.0",contract_version:1,state_schema_version:1,rules_schema_version:1};
const ACTIVITY="a".repeat(32);
const id=i=>(i+1).toString(16).padStart(32,"0");
const noop=()=>{};

function projection(count){
  const p=structuredClone(base);
  p.players=Array.from({length:count},(_,i)=>({seat:`p${i+1}`,cash:150000,available:150000,position:i*5,jailed:false,held_count:0}));
  p.active=p.players.map(x=>x.seat);p.retired=[];p.current=p.active[0];p.phase="await_roll";p.turn=1;
  p.started=true;p.snapshot_paused=false;p.result=null;p.auction=null;p.obligations=[];p.counter=null;p.remaining_ms=null;p.express_pending=false;
  p.assets=p.assets.map(a=>({...a,owner:null,level:0,mortgaged:false}));
  p.stock={houses:32,hotels:12};p.held=[];p.offers=[];p.notebook_count=0;p.notebook_archived_count=0;p.last_roll=null;
  return p;
}

export default function Fixture(){
  const [scene,setScene]=useState(null), [media,setMedia]=useState(emptyView), [fresh,setFresh]=useState(true);
  const provider=useRef(null), live=useRef(emptyView()), frame=useRef(null), retry=useRef(null), blocked=useRef(0), failures=useRef(0);
  const onBlocked=useCallback(()=>{blocked.current++;},[]);
  useEffect(()=>{
    function publish(value){live.current=value;setMedia(value);}
    const api={
      boot(count,index){
        if(provider.current||![2,6].includes(count)||index<0||index>=count)throw Error("invalid boot");
        const p=projection(count);
        frame.current={count,index,p,revision:1,events:[]};setScene(frame.current);
        const mesh=new MeshProvider(publish);provider.current=mesh;
        mesh.configureRoomVideo({mode:"original",fallback:"off",gazebo:false});
        mesh.transport(message=>{void window.oliRelay(message).catch(()=>{failures.current++;});return true;});
        mesh.applyRoomScope({protocol:2,location_id:ACTIVITY,revision:1,peers:Array.from({length:count},(_,i)=>i===index?null:id(i)).filter(Boolean)},"b".repeat(32),1);
      },
      receive(message){provider.current?.receive(message);},
      async enable(){await provider.current.toggle("audio");await provider.current.toggle("video");},
      step(){
        const old=frame.current, revision=old.revision+1, p=structuredClone(old.p), i=(revision-2)%old.count;
        const player=p.players[i], from=player.position, to=(from+3)%p.board_layout.cells.length;
        player.position=to;p.current=player.seat;p.turn++;p.last_roll=[1,2];
        const event=(kind,args,ordinal)=>({activity_id:ACTIVITY,revision,ordinal,kind,payload:{seat:player.seat,args}});
        const events=[event("rolled",[1,2],0),event("moved",[ZAPORIZHZHIA.cells[from].id,ZAPORIZHZHIA.cells[to].id,3],1)];
        frame.current={...old,p,revision,events};setScene(frame.current);return revision;
      },
      fresh(value){setFresh(value);},
      state(){
        const v=live.current;
        const track=t=>({kind:t.kind,ready:t.readyState,muted:t.muted});
        return {revision:frame.current?.revision??0, camera:v.camera,microphone:v.microphone,connections:Object.values(v.connections),
          local:v.local?.getTracks().map(track)??[],remote:Object.values(v.remote).map(s=>s.getTracks().map(track)),
          stats:{rttMs:v.stats.rttMs,loss:v.stats.loss,inboundKbps:v.stats.inboundKbps,txFps:v.stats.txFps??null,rxFps:v.stats.rxFps??null},
          error:v.status,blocked:blocked.current,relayFailures:failures.current};
      },
      dispose(){
        const v=live.current, tracks=[...(v.local?.getTracks()??[]),...Object.values(v.remote).flatMap(s=>s.getTracks())];
        provider.current?.dispose();provider.current=null;publish(emptyView());
        return {tracks:tracks.length,allEnded:tracks.every(t=>t.readyState==="ended")};
      }
    };
    window.oliFixture=api;
    return()=>{delete window.oliFixture;provider.current?.dispose();provider.current=null;};
  },[]);
  if(!scene)return <main>OLI04.2C isolated fixture</main>;
  const {count,index,p,revision,events}=scene;
  const seats=p.players.map((x,i)=>({seat_id:x.seat,order:i,participant_id:id(i),controller:"human"}));
  const view={activity_id:ACTIVITY,module:MODULE,revision,lifecycle:"running",role:"player",viewer_seat_id:p.players[index].seat,controller_generation:1,seats,actions:[],view:p};
  const session={activity_id:ACTIVITY,module:MODULE,revision,lifecycle:"running",organizer:id(0),can_organize:index===0,seats:seats.map(s=>({seat_id:s.seat_id,participant_id:s.participant_id,ready:true}))};
  const people=Array.from({length:count},(_,i)=>({id:id(i),nickname:`Fixture ${i+1}`,avatar:"",location:"table",role:"visit",self:i===index}));
  const profiles=people.map(x=>({public_id:x.id,display_name:x.nickname}));
  return <main data-fixture-revision={revision}>
    <RemoteAudio view={media} audio={DEFAULT_AUDIO} retryRef={retry} onBlocked={onBlocked}/>
    <OligarchSurface view={view} session={session} fresh={fresh} slug="isolated-fixture" connection="fixture-connection" onRefresh={noop} workspace={{people,profiles,media,showFps:false}} events={events}/>
  </main>;
}
