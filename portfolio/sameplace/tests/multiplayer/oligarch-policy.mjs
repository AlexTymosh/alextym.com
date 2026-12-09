import assert from "node:assert/strict";

const publicFields = ["edition", "phase", "started", "snapshot_paused", "current", "turn", "active", "retired", "currency", "multiplier", "result", "players", "assets", "stock", "board_layout", "auction", "last_roll", "obligations", "counter", "express_pending"];
const privateFields = ["held", "offers", "offer_assets_format", "notebook_count", "notebook_archived_count", "notebook_page", "rules_confirmation"];
const secretFields = new Set(["piles", "seed", "random_index", "economy", "journal", "game_json", "state_json", "raw_state"]);
function noSecrets(value) {
  if (!value || typeof value !== "object") return;
  for (const [k,v] of Object.entries(value)) {
    assert.ok(!secretFields.has(k), `Internal state exposed: ${k}`);
    noSecrets(v);
  }
}
export function economicSnapshot(packet) {
  const v=packet.view.view;
  return Object.fromEntries(["edition", "phase", "current", "turn", "active", "retired", "players", "assets", "stock", "auction", "last_roll", "obligations", "counter", "express_pending", "result"].map(k=>[k,v[k]]));
}
export function assertOligarchPackets(packets, playerCount) {
  assert.ok(packets.length >= playerCount && playerCount >= 2 && playerCount <= 6);
  const first=packets[0], ids=new Set(), held=new Set(), offers=new Map();
  const expected=first.view.view;
  assert.equal(first.view.module.module_id,"oligarch");
  assert.equal(expected.players.length,playerCount);
  assert.equal(expected.board_layout.cells.length,40);
  assert.equal(new Set(expected.players.map(p=>p.seat)).size,playerCount);
  assert.equal(new Set([...expected.active,...expected.retired]).size,playerCount);
  assert.equal(expected.active.length+expected.retired.length,playerCount);
  assert.ok(expected.players.every(p=>expected.active.includes(p.seat)||expected.retired.includes(p.seat)));
  const playerSeats=new Set(expected.players.map(p=>p.seat));
  for(const p of expected.players){
    assert.ok(Number.isSafeInteger(p.cash)&&p.cash>=0);
    assert.ok(Number.isSafeInteger(p.available)&&p.available>=0&&p.available<=p.cash);
    assert.ok(Number.isSafeInteger(p.position)&&p.position>=0&&p.position<40);
    assert.equal(p.cash-p.available,expected.auction?.leader===p.seat?expected.auction.bid:0);
  }
  for(const a of expected.assets){
    assert.ok(a.owner===null||playerSeats.has(a.owner));
    assert.ok(Number.isInteger(a.level)&&a.level>=0&&a.level<=5);
  }
  assert.equal(expected.stock[0]+expected.assets.reduce((n,a)=>n+(a.level<5?a.level:0),0),32);
  assert.equal(expected.stock[1]+expected.assets.filter(a=>a.level===5).length,12);
  for(const packet of packets){
    const v=packet.view, data=v.view;
    assert.equal(packet.activity_id,first.activity_id);
    assert.equal(v.revision,first.view.revision);
    assert.equal(v.lifecycle,first.view.lifecycle);
    assert.equal(v.module.module_id,"oligarch");
    for(const key of publicFields)assert.deepEqual(data[key],expected[key],`Public projection diverged: ${key}`);
    noSecrets(data);
    if(v.lifecycle!=="running")assert.equal(v.actions.length,0);
    if(v.role==="player"){
      const seat=v.viewer_seat_id;
      assert.ok(expected.active.includes(seat)&&!ids.has(seat));ids.add(seat);
      assert.ok(Number.isInteger(v.controller_generation));
      assert.equal(data.held.length,expected.players.find(p=>p.seat===seat).held_count);
      assert.equal(data.offer_assets_format,"asset_index_v1");
      for(const card of data.held){assert.ok(!held.has(card),"Duplicate held card across viewers");held.add(card);}
      for(const offer of data.offers){
        assert.ok(offer.sender===seat||offer.recipient===seat,"Private offer leaked");
        assert.ok(expected.active.includes(offer.sender)&&expected.active.includes(offer.recipient));
        assert.notEqual(offer.sender,offer.recipient);
        const row=offers.get(offer.id)??{offer,seen:new Set()};
        assert.deepEqual(row.offer,offer);assert.ok(!row.seen.has(seat));row.seen.add(seat);offers.set(offer.id,row);
      }
    }else{
      assert.equal(v.role,"spectator");assert.equal(v.actions.length,0);
      assert.equal(v.viewer_seat_id??null,null);assert.equal(v.controller_generation??null,null);
      for(const key of privateFields)assert.ok(!(key in data),`Spectator received ${key}`);
    }
  }
  assert.deepEqual([...ids].sort(),[...expected.active].sort());
  for(const {offer,seen} of offers.values())assert.deepEqual([...seen].sort(),[offer.sender,offer.recipient].sort());
}
export const permits=(packet,action)=>packet.view.actions.some(a=>a.action===action);
export function chooseOligarchMove(packets) {
  // Only select commands advertised for this controller, with no guessed dice or cash.
  const priorities=["order_roll","jail_card","jail_roll","roll","buy","decline_purchase","debt_pay","mortgage","liquidate_group","declare_bankruptcy","end_turn"];
  for(const action of priorities){
    for(let i=0;i<packets.length;i++){
      const p=packets[i];if(p.view.lifecycle!=="running"||p.view.role!=="player"||!permits(p,action))continue;
      if(action==="jail_card"){
        if(p.view.view.held.length)return {index:i,action,payload:{card_id:p.view.view.held[0]}};
      }else if(action==="mortgage"||action==="liquidate_group"){
        const data=p.view.view;
        if(data.phase!=="debt_resolution")continue;
        const seat=p.view.viewer_seat_id,assets=data.assets,rows=data.board_layout.cells;
        for(const row of rows){
          const asset=assets[row[1]];if(!asset||asset.owner!==seat)continue;
          const group=row[2]<0?[asset]:rows.filter(x=>x[2]===row[2]&&x[1]>=0).map(x=>assets[x[1]]);
          if(action==="mortgage"&&!asset.mortgaged&&row[4]>=2&&group.every(x=>x.level===0))return {index:i,action,payload:{cell_id:asset.cell}};
          if(action==="liquidate_group"&&row[0]===1&&group.some(x=>x.level>0))return {index:i,action,payload:{cell_id:asset.cell}};
        }
      }else return {index:i,action,payload:{}};
    }
  }
  return null;
}
