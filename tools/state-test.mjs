// Headless 1,000-game state-machine, idempotency, out-of-order seq, reconnect epoch,
// conservation, serialization symmetry, info-isolation & memory stability stress test.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../tenhalf-core.js');
const AI = require('../tenhalf-ai.js');
const P2P = require('../p2p-net.js');

const ALLOWED_PHASES = ['betting', 'playing', 'banker_turn', 'resolved'];
const SECRET_KEYS = [
  'shoe', 'shoeOrder', 'deck', 'wall', 'seed', 'roundDealtLog',
  'history', 'future', 'undoStack', 'redoStack', 'seenPrefix',
  'roundActions', 'seenReqIds', 'knownCards', 'proof', 'p2pLastProof',
  'cardKeys', 'outerKey', 'shuffleTranscript', 'relockTranscript'
];

function serialize(state) {
  return JSON.stringify(state);
}

function deserialize(raw) {
  return JSON.parse(raw);
}

function getTotalResources(state) {
  const playersChips = state.players.reduce((sum, p) => sum + p.chips, 0);
  const escrowedBets = (state.phase === 'playing' || state.phase === 'banker_turn')
    ? state.players.reduce((sum, p) => sum + (p.bet || 0), 0)
    : 0;
  return (
    playersChips +
    escrowedBets +
    (state.dealerCumulativeNet || 0) -
    (state.rebuyTotal || 0) -
    (state.bankerShortfall || 0)
  );
}

function assertStrictIsolation(payload, actorId, state) {
  Invariants.checkInfoIsolation(payload, actorId, SECRET_KEYS);
  if (state.phase !== 'resolved') {
    if (payload.dealer && payload.dealer.holeHidden) {
      assert.equal(payload.dealer.cards[0], null, 'Leaked dealer hole card');
      assert.ok(payload.dealer.eval === null || payload.dealer.eval === undefined, 'Leaked dealer eval');
    }
    for (const p of payload.players || []) {
      if (p.index !== actorId && !p.holeRevealed) {
        assert.equal(p.cards[0], null, `Leaked seat ${p.index} hole card to actor ${actorId}`);
        assert.ok(p.eval === null || p.eval === undefined, `Leaked seat ${p.index} eval to actor ${actorId}`);
      }
    }
    for (const entry of payload.log || []) {
      if (entry.kind === 'action' && entry.seat !== actorId && (entry.roundNo === undefined || entry.roundNo === state.roundNo)) {
        assert.ok(entry.halfPoints === null || entry.halfPoints === undefined, `Leaked seat ${entry.seat} halfPoints in log to actor ${actorId}`);
      }
    }
  }
}

const adapter = {
  createGame(seed) {
    const rng = Core.mulberry32(seed);
    const bankerModes = ['fixed', 'rotate', 'winner_takes'];
    const bankerMode = bankerModes[seed % bankerModes.length];
    const decks = (seed % 3 === 0) ? 2 : 1;
    const tieRule = (seed % 2 === 0) ? 'dealer_win' : 'push';
    const playerCount = bankerMode === 'fixed' ? (1 + (seed % 4)) : (2 + (seed % 3));
    const fiveCardMult = (seed % 4 === 0) ? 3 : 2;
    const rules = Core.normalizeRules({
      decks,
      tieRule,
      fiveCardMult,
      fiveCourt: (seed % 5 !== 0),
      kingTenHalf: (seed % 7 !== 0),
      bankerSpecialMult: (seed % 6 !== 0),
      dealerRule: ['smart', 'min75', 'min80'][seed % 3],
      bankerMode,
      playerCount,
      allFaceUp: false,
      startChips: seed % 11 === 0 ? 100 : 1000 // exercise low-banker shortfall & rebuy paths
    });
    const seats = [];
    for (let i = 0; i < rules.playerCount; i++) {
      seats.push({ isHuman: i === 0 || (seed + i) % 2 === 0, aiLevel: 1 + ((seed + i) % 6) });
    }
    const g = Core.createGame({ rules, seats, seed, dealerLevel: 1 + (seed % 6) });
    const res = Core.dealRound(g, { autoRebuy: true, skipUndo: true, rng });
    assert.equal(res.ok, true, `Initial deal failed: ${res.error}`);
    return g;
  },

  isGameOver(state) {
    return state.phase === 'resolved';
  },

  getCurrentActor(state) {
    if (state.phase === 'banker_turn') return state.bankerSeat >= 0 ? state.bankerSeat : -1;
    return state.activeSeat;
  },

  getTotalResources,

  generateRandomAction(state, actorId, seed) {
    const legal = Core.getLegalActions(state);
    assert.ok(legal.length > 0, `No legal actions in phase ${state.phase}`);
    if (seed % 3 === 0) {
      return { type: legal[seed % legal.length], actorId };
    }
    const vs = Core.getVisibleState(state, actorId, { fairStrict: true });
    const act = AI.chooseAction(vs, 1 + (seed % 6));
    return { type: legal.includes(act) ? act : legal[0], actorId };
  },

  applyAction(state, actionObj) {
    const next = deserialize(serialize(state));
    const opts = {
      skipUndo: false,
      reqId: actionObj.reqId,
      seq: actionObj.seq,
      controllerEpoch: actionObj.controllerEpoch
    };
    const res = Core.applyAction(next, actionObj.type, opts);
    if (!res.ok && !res.stale) {
      throw new Error(`Unexpected applyAction failure: ${res.error}`);
    }
    return next;
  },

  simulateReconnectTakeover(state) {
    const next = deserialize(serialize(state));
    const oldEpoch = next.controllerEpoch || 0;
    const newEpoch = Core.bumpControllerEpoch(next);
    assert.equal(newEpoch, oldEpoch + 1);
    const legal = Core.getLegalActions(next);
    if (legal.length > 0 && next.phase !== 'resolved') {
      const staleRes = Core.applyAction(next, legal[0], { controllerEpoch: oldEpoch });
      assert.equal(staleRes.stale, true, 'Stale controllerEpoch action must be rejected!');
    }
    return next;
  },

  serialize,
  deserialize,

  sanitizeStateForPlayer(state, actorId) {
    const payload = Core.sanitizeStateForPlayer(state, actorId, { fairStrict: true });
    assertStrictIsolation(payload, actorId, state);
    // Also verify P2P spectator filter strips raw leaks even if passed an unfiltered state object!
    const rawMsg = {
      type: 'tnh_state',
      state: Object.assign(deserialize(serialize(state)), {
        proof: { secret: true },
        dealer: Object.assign({}, state.dealer, { eval: { halfPoints: 99 }, result: { halfPoints: 99 }, holeCard: state.dealer.cards[0] }),
        players: state.players.map(p => Object.assign({}, p, { eval: { halfPoints: 99 }, holeRevealed: false }))
      })
    };
    const specSafe = P2P.filterSpectatorMessage(rawMsg);
    assertStrictIsolation(specSafe.state, null, state);
    assert.equal(specSafe.state.proof, undefined, 'Spectator filter leaked proof');
    return payload;
  },

  deriveUIState(state, actorId) {
    const vs = Core.getVisibleState(state, actorId, { fairStrict: true });
    return {
      phase: vs.phase,
      activeSeat: vs.activeSeat,
      dealerCount: vs.dealer.cardCount,
      rem: vs.shoeStats.remainingCards
    };
  },

  checkCustomInvariants(state) {
    // 1. Deck conservation
    const counts = new Array(52).fill(0);
    for (const c of state.shoe) {
      assert.ok(Number.isInteger(c) && c >= 0 && c <= 51);
      counts[c]++;
    }
    for (let id = 0; id < 52; id++) {
      assert.equal(counts[id], state.rules.decks, `Deck drift for card ${id}`);
    }
    // 2. Round dealt card conservation (<= decks copies per card ID)
    const dealtCounts = new Array(52).fill(0);
    for (const c of state.roundDealtLog) {
      assert.ok(Number.isInteger(c) && c >= 0 && c <= 51);
      dealtCounts[c]++;
      assert.ok(dealtCounts[c] <= state.rules.decks, `Duplicate dealt card ${c} exceeds deck count`);
    }
    // 3. Player chips integer & non-negative, no -0
    for (const p of state.players) {
      assert.equal(Number.isInteger(p.chips), true, `Non-integer chips on seat ${p.index}: ${p.chips}`);
      assert.ok(p.chips >= 0, `Negative chips on seat ${p.index}: ${p.chips}`);
      assert.equal(Object.is(p.roundNet, -0), false, 'Found -0 roundNet');
    }
    assert.equal(Object.is(state.dealer.roundNet, -0), false, 'Found -0 dealer roundNet');
    // 4. Bounded histories/logs (prevent O(R^2) leak)
    assert.ok(state.log.length <= 200, `state.log unbounded: ${state.log.length}`);
    assert.ok((state.seenReqIds || []).length <= 200, 'seenReqIds unbounded');
    assert.ok(state.history.length <= 120, 'history unbounded');
  },

  cleanup() {
    global.gc?.();
  }
};

// Targeted regression checks for static-audit bug fixes
{
  // (a) Non-atomic dealRound pre-check: seat 1 broke must NOT deduct seat 0's chips or bump roundNo
  const g = Core.createGame({
    rules: Core.normalizeRules({ playerCount: 2, bankerMode: 'fixed', minBet: 10, defaultBet: 50 }),
    seats: [{ isHuman: true, chips: 1000 }, { isHuman: true, chips: 0 }],
    seed: 101
  });
  const before = serialize(g);
  const res = Core.dealRound(g, { autoRebuy: false });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'insufficient_chips');
  assert.equal(serialize(g), before, 'Failed dealRound must leave state completely untouched!');

  // (b) NaN / Infinity / boolean / null / '' rejection in setBet, freeRebuy, bankerSeat
  assert.equal(Core.setBet(g, 0, NaN), false);
  assert.equal(Core.setBet(g, 0, Infinity), false);
  assert.equal(Core.setBet(g, 0, false), false);
  assert.equal(Core.setBet(g, 0, null), false);
  assert.equal(Core.setBet(g, 0, ''), false);
  assert.equal(Core.setBet(g, null, 50), false);
  assert.equal(Core.freeRebuy(g, 1, NaN), false);
  assert.equal(Core.freeRebuy(g, 1, -100), false);
  assert.equal(Core.freeRebuy(g, 1, true), false);

  const gRot = Core.createGame({
    rules: Core.normalizeRules({ playerCount: 2, bankerMode: 'rotate' }),
    seed: 202
  });
  const rNanBanker = Core.dealRound(gRot, { bankerSeat: NaN, autoRebuy: true });
  assert.equal(rNanBanker.ok, true);
  assert.ok(Number.isInteger(gRot.bankerSeat) && gRot.bankerSeat >= 0 && gRot.bankerSeat < 2);

  // (c) Undo/Redo seq & controllerEpoch MUST strictly increase (never roll back!)
  const gUndo = Core.createGame({ rules: Core.normalizeRules({ playerCount: 1 }), seed: 303 });
  Core.dealRound(gUndo, { autoRebuy: true, skipUndo: true });
  Core.applyAction(gUndo, 'hit', { reqId: 'u_hit_1' });
  const seqBeforeUndo = gUndo.seq;
  const epochBeforeUndo = gUndo.controllerEpoch;
  assert.equal(Core.undo(gUndo), true);
  assert.ok(gUndo.seq > seqBeforeUndo, 'Undo must increment seq');
  assert.ok(gUndo.controllerEpoch > epochBeforeUndo, 'Undo must increment controllerEpoch');
  const seqBeforeRedo = gUndo.seq;
  assert.equal(Core.redo(gUndo), true);
  assert.ok(gUndo.seq > seqBeforeRedo, 'Redo must increment seq');

  // (d) Terminal-phase reqId idempotency runs BEFORE phase rejection
  const gEnd = Core.createGame({ rules: Core.normalizeRules({ playerCount: 1 }), seed: 404 });
  Core.dealRound(gEnd, { autoRebuy: true, skipUndo: true });
  const endRes = Core.applyAction(gEnd, 'stand', { reqId: 'end_stand_1' });
  assert.equal(endRes.ok, true);
  while (gEnd.phase === 'banker_turn') {
    Core.applyAction(gEnd, 'stand', { reqId: 'end_banker_1' });
  }
  assert.equal(gEnd.phase, 'resolved');
  const dupEnd = Core.applyAction(gEnd, 'stand', { reqId: 'end_stand_1' });
  assert.equal(dupEnd.ok, true);
  assert.equal(dupEnd.duplicate, true, 'Duplicate reqId at terminal phase must return duplicate ok, not error');
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 120,
  baseSeed: 20261226,
  allowedStates: ALLOWED_PHASES,
  allowNegativeChips: false,
  maxHeapGrowthMB: 60,
  secretKeys: SECRET_KEYS,
  label: 'ten-and-half'
});
