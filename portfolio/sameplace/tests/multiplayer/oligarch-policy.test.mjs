import assert from "node:assert/strict";
import test from "node:test";
import {assertOligarchPackets,chooseOligarchMove,economicSnapshot} from "./oligarch-policy.mjs";
function fixture(){
 const data={edition:{id:"zaporizhzhia"},phase:"await_roll",active:["seat_1","seat_2"],retired:[],players:[{seat:"seat_1",cash:150000,available:150000,position:0,held_count:0},{seat:"seat_2",cash:150000,available:150000,position:0,held_count:0}],assets:[],stock:[32,12],board_layout:{cells:Array.from({length:40},(_,i)=>i)},auction:null};
 return ["seat_1","seat_2",null].map((seat,i)=>({activity_id:"game",view:{module:{module_id:"oligarch"},revision:3,lifecycle:"running",role:seat?"player":"spectator",viewer_seat_id:seat,controller_generation:seat?1:null,actions:i===0?[{action:"roll"}]:[],view:{...structuredClone(data),...(seat?{held:[],offers:[],offer_assets_format:"asset_index_v1",notebook_count:0}: {})}}}));
}
test("common public projection and legal advertised command",()=>{const p=fixture();assertOligarchPackets(p,2);assert.deepEqual(chooseOligarchMove(p),{index:0,action:"roll",payload:{}});assert.deepEqual(economicSnapshot(p[0]),economicSnapshot(p[1]));});
test("divergent cash rejects at same revision",()=>{const p=fixture();p[1].view.view.players[0].cash--;assert.throws(()=>assertOligarchPackets(p,2),/Public projection diverged/);});
test("spectator leak rejected",()=>{const p=fixture();p[2].view.view.offers=[];assert.throws(()=>assertOligarchPackets(p,2),/Spectator received/);});
test("bilateral offer must appear exactly on both endpoints",()=>{const p=fixture(),o={id:1,sender:"seat_1",recipient:"seat_2",give:{cash:100},receive:{cash:0}};p[0].view.view.offers=[o];assert.throws(()=>assertOligarchPackets(p,2));p[1].view.view.offers=[o];assertOligarchPackets(p,2);});
test("hidden seed and invalid cash reservation rejected",()=>{let p=fixture();p[0].view.view.seed="secret";assert.throws(()=>assertOligarchPackets(p,2),/Internal state/);p=fixture();for(const x of p)x.view.view.players[0].available=149900;assert.throws(()=>assertOligarchPackets(p,2));});
test("paused view never emits a move",()=>{const p=fixture();for(const x of p){x.view.lifecycle="paused";x.view.actions=[];}assertOligarchPackets(p,2);assert.equal(chooseOligarchMove(p),null);});
test("duplicate private held cards rejected",()=>{const p=fixture();for(const x of p){x.view.view.players[0].held_count=1;x.view.view.players[1].held_count=1;}p[0].view.view.held=["f16"];p[1].view.view.held=["f16"];assert.throws(()=>assertOligarchPackets(p,2),/Duplicate held/);});

test("debt policy chooses an owned unpledged property, not unrelated property",()=>{const p=fixture(),v=p[0].view;v.actions=[{action:"mortgage"},{action:"declare_bankruptcy"}];v.view.phase="debt_resolution";v.view.assets=[{cell:"wrong",owner:"seat_2",mortgaged:false,level:0},{cell:"own",owner:"seat_1",mortgaged:false,level:0}];v.view.board_layout.cells=[[1,0,0,-1,6000],[1,1,1,-1,6000]];assert.deepEqual(chooseOligarchMove(p),{index:0,action:"mortgage",payload:{cell_id:"own"}});});
