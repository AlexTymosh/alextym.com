"use client";
// Disposable loopback-only Next app. Synthetic room/game authorization, real
// Captains components and media provider; never mounted on the public site.
import {useEffect,useRef,useState,useCallback} from "react";
import {CaptainsBoard} from "../src/activities/battle-of-captains-ui/CaptainsBoard";
import {CaptainsTutorial} from "../src/activities/battle-of-captains-ui/CaptainsTutorial.ru";
import {CaptainsResult} from "../src/activities/battle-of-captains-ui/CaptainsResult.ru";
import {RealtimeChannel} from "../src/activities/realtime-channel";
import {MeshProvider} from "../src/media/mesh";
import {emptyView} from "../src/media/types";
import {RemoteAudio} from "../src/media/MediaPanel";
import {DEFAULT_AUDIO} from "../src/media/preferences";
import {RadioOutput} from "../src/decor/location-radio";
import {demoWave} from "../src/decor/audio";
import frames from "../board.json";
const id=i=>(i+1).toString(16).padStart(32,"0");
const meeting="b".repeat(32),child="c".repeat(32);
const activity=round=>(100+round).toString(16).padStart(32,"0");
const epoch=round=>`epoch-${round}`;
function projection(count,frameIndex=1){
  const p=structuredClone(frames[frameIndex]);
  p.boats.forEach((b,i)=>{if(i<count)b.bot=null;});
  return p;
}
// Exercise compact full frames through the real RealtimeChannel and renderer.
// Keep the logical fixture for expected results and reference geometry.
function wireBoard(board){
  const digits=board.owners.map(owner=>String(owner+2)).join("");
  const runs=[];let start=0;
  for(let end=1;end<=digits.length;end++){
    if(end===digits.length||digits[end]!==digits[start]){runs.push(`${digits[start]}:${end-start}`);start=end;}
  }
  const compact=runs.join(",");
  return {...board,owners:compact.length<digits.length?`r1:${compact}`:`d1:${digits}`};
}
const capture=v=>[...(v.local?.getTracks()??[]),...Object.values(v.remote).flatMap(s=>s.getTracks())];
const describe=t=>({kind:t.kind,ready:t.readyState,muted:t.muted,id:t.id});
const photo="data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#a68159"/><circle cx="20" cy="14" r="8" fill="#f4e6ca"/><path d="M6 36Q6 22 20 22T34 36" fill="#f4e6ca"/></svg>');
export default function Fixture(){
  const [scene,setScene]=useState(null),[media,setMedia]=useState(emptyView),[kind,setKind]=useState("board"),[suspended,setSuspended]=useState(false);
  const provider=useRef(null),live=useRef(emptyView()),session=useRef(null),radio=useRef(null),radioNode=useRef(null),retry=useRef(null),blocked=useRef(0),failures=useRef(0),inputs=useRef(0),channel=useRef(null),radioBlocked=useRef(0);
  const onBlocked=useCallback(()=>{blocked.current++;},[]);
  useEffect(()=>{
    let profileTimer=null,profileCount=0;
    function stopProfile(){if(profileTimer!==null){clearInterval(profileTimer);profileTimer=null;}}
    function publish(v){live.current=v;setMedia(v);}
    function setBoard(round,index=1,role="player"){
      const s=session.current, aid=activity(round);s.round=round;s.board=projection(role==="spectator"?s.count-1:s.count,index);s.role=role;
      channel.current.setScope({room:"room",meeting,connection:id(s.index),space:child,activity:aid,roomRevision:round,activityRevision:round});
      channel.current.attach();
      const b=s.board;
      channel.current.receive({type:"activity.realtime.snapshot",activity_id:aid,epoch:epoch(round),tick:b.tick,phase:"running",projection:wireBoard(b),role,...(role==="player"?{seat:s.index,generation:1,ack:-1}:{})});
      setScene({...s});setKind("board");setSuspended(false);
    }
    function radioPage(location,source="test_disco"){
      const t=Date.now();return {membership_id:location,state:{revision:1,source_id:source,playback:"playing",position_ms:0,started_at_ms:t},sources:{[source]:{id:source,mode:"recorded",available:true,duration_ms:8000}},can_dj:true,server_now_ms:t};
    }
    const api={
      boot(count,index){
        if(provider.current||![2,6,8].includes(count)||index<0||index>=count)throw Error("invalid boot");
        session.current={count,index,round:1,location:child};
        const mesh=new MeshProvider(publish);provider.current=mesh;
        mesh.configureRoomVideo({mode:"original",fallback:"off",gazebo:false});
        mesh.transport(message=>{void window.captainsRelay(message).catch(()=>{failures.current++;});return true;});
        channel.current=new RealtimeChannel(frame=>{if(frame.type==="activity.realtime.input")inputs.current++;return true;});
        radio.current=new RadioOutput(radioNode.current,key=>URL.createObjectURL(demoWave(key)),url=>URL.revokeObjectURL(url),()=>{radioBlocked.current++;});
        radio.current.gain(.12);radio.current.set(child,radioPage(child));radio.current.enable();
        setBoard(1);
      },
      scope(location,revision,peers){
        provider.current.applyRoomScope({protocol:2,location_id:location,revision,peers},meeting,revision);
        if(session.current.location!==location){
          session.current.location=location;
          radio.current.set(location,radioPage(location,location==="lounge"?"test_retro":"test_disco"));
        }
      },
      receive(frame){provider.current?.receive(frame);},
      async enable(){await provider.current.toggle("audio");await provider.current.toggle("video");},
      async camera(){await provider.current.toggle("video");},
      step(index=2,paused=false){const s=session.current,b=projection(s.count,index);b.paused=paused;s.board=b;
        channel.current.receive({type:"activity.realtime.snapshot",activity_id:activity(s.round),epoch:epoch(s.round),tick:b.tick,phase:paused?"paused":"running",projection:wireBoard(b),role:s.role,...(s.role==="player"?{seat:s.index,generation:1,ack:-1}:{})});},
      profileStart(stableTerrain=false){
        if(profileTimer!==null||!session.current||session.current.role!=="player")throw Error("Invalid profile start");
        const s=session.current;let tick=s.board.tick,mapRevision=s.board.map_revision,lastMap=s.board.map_revision;
        const boards=(stableTerrain?[1,2]:[1,2,3]).map(index=>wireBoard(projection(s.count,index)));
        profileCount=0;
        profileTimer=setInterval(()=>{
          const b={...boards[profileCount%boards.length]};
          tick+=3;if(b.map_revision!==lastMap){lastMap=b.map_revision;mapRevision++;}
          b.tick=tick;b.remaining_ticks=Math.max(0,3600-tick);b.map_revision=mapRevision;
          channel.current.receive({type:"activity.realtime.snapshot",activity_id:activity(s.round),epoch:epoch(s.round),tick,phase:"running",projection:b,role:"player",seat:s.index,generation:1,ack:-1});
          profileCount++;
        },100);
      },
      profileStatus(){return {count:profileCount,tick:channel.current?.state.snapshot?.tick??null};},
      profileStop(){stopProfile();return api.profileStatus();},
      rematch(){setBoard(session.current.round+1);},
      observe(){setBoard(session.current.round+1,1,"spectator");},
      block(value){setSuspended(value);},
      revoke(){channel.current.setScope(null);},
      show(value){setKind(value);},
      state(){const v=live.current,r=radioNode.current;return {camera:v.camera,microphone:v.microphone,connections:Object.values(v.connections),local:(v.local?.getTracks()??[]).map(describe),remote:Object.fromEntries(Object.entries(v.remote).map(([k,s])=>[k,s.getTracks().map(describe)])),status:v.status,relayFailures:failures.current,blocked:blocked.current,radioBlocked:radioBlocked.current,radio:{source:r?.getAttribute("src"),paused:r?.paused,ready:r?.readyState,time:r?.currentTime},inputs:inputs.current,phase:channel.current?.state.phase};},
      dispose(){stopProfile();const tracks=capture(live.current);channel.current?.dispose();channel.current=null;provider.current?.dispose();provider.current=null;radio.current?.dispose();radio.current=null;publish(emptyView());setKind("none");return {tracks:tracks.length,allEnded:tracks.every(t=>t.readyState==="ended")};}
    };
    window.captainsFixture=api;return()=>{stopProfile();delete window.captainsFixture;channel.current?.dispose();provider.current?.dispose();radio.current?.dispose();};
  },[]);
  const people=scene?Array.from({length:scene.count},(_,i)=>({id:id(i),nickname:`Fixture ${i+1}`,self:i===scene.index,location:"table",role:"visit"})):[];
  const profiles=people.map(p=>({public_id:p.id,display_name:p.nickname,photo_url:photo}));
  const seats=people.slice(0,scene?.role==="spectator"?scene.count-1:scene?.count??0).map((p,i)=>({seat_id:id(i+20),participant_id:p.id,ready:true}));
  const b=scene?.board, result=b?{reason:"time",category:b.boats.every(x=>x.bot===null)?(b.boats.length===1?"training":"human_only"):"mixed",ticks:3600,water:b.owners.filter(x=>x!==-2).length,winners:[0],players:b.boats.map(x=>({seat:x.seat,bot:x.bot,status:x.status,area:x.area,peak:x.area,largest:0,kills:x.kills,deaths:x.deaths}))}:null;
  return <main style={{maxWidth:1500,margin:"auto",padding:8,minWidth:0}}>
    <audio ref={radioNode} data-test-radio="true"/>
    <div data-test-voices="true"><RemoteAudio view={media} audio={DEFAULT_AUDIO} retryRef={retry} onBlocked={onBlocked}/></div>
    {!scene?<p>Captains local acceptance fixture</p>:<>
      {kind==="board"&&<div inert={suspended}><CaptainsBoard key={scene.round} activityId={activity(scene.round)} channel={channel.current} seats={seats} self={id(scene.index)} workspace={{media,people,profiles,showFps:false,audio:DEFAULT_AUDIO}} suspended={suspended}/></div>}
      {kind==="result"&&<CaptainsResult result={result}/>}
      {kind==="tutorial"&&<CaptainsTutorial/>}
    </>}
  </main>;
}
