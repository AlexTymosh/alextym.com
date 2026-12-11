import assert from "node:assert/strict";
import {test} from "node:test";
import {commonPackets,exactMediaGroup} from "./music-game-cycle.mjs";
const packet=(revision=2,activity_id="a",lifecycle="running")=>({activity_id,view:{revision,lifecycle}});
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
