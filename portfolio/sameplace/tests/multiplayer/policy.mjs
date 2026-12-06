import assert from "node:assert/strict";

export const privateKeys = ["hand", "widow", "own_discard", "open_hands", "command_choices", "discard_options", "notebook", "controls", "game_json", "score_json"];
export function fencedPacket(snapshot, packet) {
  const rt = snapshot?.activity_runtime, space = rt?.space;
  if (!packet || packet.code || !packet.session || !packet.view || !rt?.live_views || space?.state !== "joined") return null;
  if (packet.room_id !== snapshot.room_id || packet.meeting_id !== snapshot.meeting_id || packet.connection_id !== rt.connection_id || packet.space_id !== space.id || packet.activity_id !== space.activity_id || packet.room_revision !== snapshot.room_revision || packet.runtime_revision !== rt.revision) return null;
  if (packet.view.activity_id !== packet.activity_id || packet.session.activity_id !== packet.activity_id || packet.session.revision !== packet.view.revision || packet.session.lifecycle !== packet.view.lifecycle) return null;
  return packet;
}
export function assertProjectionSet(packets, players = 3) {
  assert.ok(packets.length >= players);
  const first = packets[0];
  const ids = new Set(), generations = new Set(), cards = new Set();
  for (const p of packets) {
    assert.equal(p.activity_id, first.activity_id);
    assert.equal(p.view.revision, first.view.revision);
    assert.equal(p.view.lifecycle, first.view.lifecycle);
    assert.deepEqual(p.view.view.score, first.view.view.score);
    for (const field of ["round_no", "phase", "turn", "trick", "tricks_won"]) assert.deepEqual(p.view.view[field], first.view.view[field]);
    if (p.view.role === "player") {
      assert.ok(p.view.viewer_seat_id);
      assert.ok(!ids.has(p.view.viewer_seat_id), "Duplicate player seat");
      ids.add(p.view.viewer_seat_id);
      assert.ok(Number.isInteger(p.view.controller_generation));
      generations.add(`${p.view.viewer_seat_id}:${p.view.controller_generation}`);
      for (const c of p.view.view.hand ?? []) {
        const key = `${c.suit}:${c.rank}`;
        assert.ok(!cards.has(key), "A private hand contains another player's card");
        cards.add(key);
      }
    } else {
      assert.equal(p.view.role, "spectator");
      assert.equal(p.view.actions.length, 0);
      assert.equal(p.view.viewer_seat_id ?? null, null);
      assert.equal(p.view.controller_generation ?? null, null);
      for (const key of privateKeys) assert.ok(!(key in p.view.view), `Spectator received forbidden field: ${key}`);
    }
  }
  assert.equal(ids.size, players);
  assert.equal(generations.size, players);
}
export function chooseAction(packet, strategy = "passout") {
  const {view} = packet;
  if (view.role !== "player" || view.lifecycle !== "running") return null;
  const allowed = new Set(view.actions.map(a => a.action));
  const choices = view.view.command_choices ?? {};
  const priority = strategy === "contract" ? ["bid", "pass", "discard", "declare", "defense", "mode", "play", "regular_reward", "passout_reward", "next_deal"] : ["pass", "play", "discard", "declare", "defense", "mode", "regular_reward", "passout_reward", "next_deal"];
  for (const action of priority) {
    if (!allowed.has(action)) continue;
    if (action === "discard") {
      const cards = view.view.discard_options;
      if (Array.isArray(cards) && cards.length >= 2) return {action, payload:{cards:cards.slice(0, 2)}};
    } else if (Array.isArray(choices[action]) && choices[action].length) {
      let payload = choices[action][0];
      if (action === "bid") {
        if (view.view.high_bid) continue;
        payload = choices.bid.find(x => x.bid?.kind === "regular") ?? payload;
      }
      if (action === "defense") payload = choices.defense.find(x => x.decision === "pass") ?? payload;
      return {action, payload};
    }
  }
  return null;
}
