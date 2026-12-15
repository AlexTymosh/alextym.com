import assert from "node:assert/strict";
import {test} from "node:test";
import {commonPackets,exactMediaGroup} from "./music-game-cycle.mjs";
import {freshLocation,personalSelection,radioSelection} from "./music-handoff-acceptance.mjs";
import {activityTransition,publicationCounts} from "./music-activity-handoff.mjs";
const packet=(revision=2,activity_id="a",lifecycle="running")=>({activity_id,view:{revision,lifecycle}});
test("activity handoff proof is the exact current child scope",()=>{
 const s={meeting_id:"m",local_chat:{connection_id:"c",membership_id:"n",location_id:"child"},media_scope:{location_id:"child"}};
 assert.deepEqual(activityTransition(s,"r"),{request_id:"r",meeting_id:"m",connection_id:"c",membership_id:"n",location_id:"child"});
 assert.throws(()=>activityTransition({...s,media_scope:{location_id:"lounge"}},"r"));assert.throws(()=>activityTransition({...s,local_chat:null},"r"));
});
test("activity cutover request counts exclude earlier operations",()=>{
 const reqs=[{op:"consent"},{op:"commit"},{op:"consent"},{op:"begin"},{op:"append"},{op:"commit"},{op:"view"},{op:"event"}];
 assert.deepEqual(publicationCounts(2,reqs),{consent:1,begin:1,append:1,commit:1,view:1,event:1,restore:0});assert.throws(()=>publicationCounts(9,reqs));
});
test("handoff evidence requires fresh membership, same meeting/connection and media location",()=>{
 const old={meeting_id:"m",local_chat:{connection_id:"c",membership_id:"old",location_id:"lounge"},media_scope:{location_id:"lounge"}};
 const next={...old,local_chat:{...old.local_chat,membership_id:"new",location_id:"table"},media_scope:{location_id:"table"}};
 assert.equal(freshLocation(next,old,"table"),true);
 for(const bad of [old,{...next,meeting_id:"other"},{...next,media_scope:old.media_scope},{...next,local_chat:{...next.local_chat,connection_id:"other"}},{...next,local_chat:{...next.local_chat,membership_id:"old"}}])assert.equal(freshLocation(bad,old,"table"),false);
});
test("handoff evidence requires fresh publication, exact track and desired readiness",()=>{
 const p={state:{source:{kind:"personal",publisher_id:"owner",track_id:"track",generation:"new"},desired:"playing",readiness:"ready"},publishers:[{publisher_id:"owner",generation:"new"}]};
 assert.equal(personalSelection(p,"owner","track","playing","old"),true);
 assert.equal(personalSelection(p,"owner","track","playing","new"),false);
 assert.equal(personalSelection(p,"other","track","playing"),false);
 assert.equal(personalSelection(p,"owner","other","playing"),false);
 assert.equal(personalSelection({...p,publishers:[]},"owner","track","playing"),false);
 const paused={...p,state:{...p.state,desired:"paused",readiness:"idle"}};
 assert.equal(personalSelection(paused,"owner","track","paused"),true);
 assert.equal(personalSelection(paused,"owner","track","playing"),false);
 assert.equal(radioSelection({state:{source:{kind:"radio",source_id:"station"},desired:"stopped"}},"station","stopped"),true);
 assert.equal(radioSelection(p,"station","playing"),false);
});
test("game cycle waits for five common fresh activity projections",()=>{
 const p=Array.from({length:5},()=>packet());assert.equal(commonPackets(p,"a",2,"running"),p);assert.equal(commonPackets(p,"a",3),false);assert.equal(commonPackets(p.slice(1),"a"),false);
 for(const x of [null,packet(1),packet(2,"b"),packet(2,"a","completed")])assert.equal(commonPackets([...p.slice(0,4),x],"a",2,"running"),false);
});
const link=peer=>({peer,closed:false,layout:2,connection:"connected"});
const fixture=ids=>ids.map(id=>({socket:1,joined:true,links:ids.filter(x=>x!==id).map(link)}));
test("game scope requires exactly the authorized connected peer set",()=>{
 const ids=["a","b","c","d","e"],s=fixture(ids);assert.equal(exactMediaGroup(s,ids),true);assert.equal(exactMediaGroup(fixture(["f"]),["f"]),true);
 for(const change of [x=>x[0].links[0].peer="f",x=>x[0].links.push(link("f")),x=>x[0].links[0].closed=true,x=>x[0].links[0].layout=1,x=>x[0].links[0].connection="connecting",x=>x[0].socket=3,x=>x[0].joined=false]){const copy=structuredClone(s);change(copy);assert.equal(exactMediaGroup(copy,ids),false);}
});
