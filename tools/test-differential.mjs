// Gate 1: Independent Reference Model Differential Testing (3,000 hands, zero shared logic!)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../tenhalf-core.js');
const AI = require('../tenhalf-ai.js');

// Completely independent reference model using direct decimal points (0.5, 1..10)
function refCardVal(id) {
  const r = ((id % 52) + 52) % 52 % 13;
  if (r >= 10) return 0.5;
  return r + 1;
}

function refEval(cards, rules) {
  const sum = cards.reduce((a, c) => a + refCardVal(c), 0);
  const allFace = cards.length > 0 && cards.every(c => (c % 13) >= 10);
  const n = cards.length;
  if (sum > 10.5) return { kind: 'bust', tier: 0, sum, mult: 1 };
  if (n >= 5 && allFace && rules.fiveCourt) return { kind: 'five_court', tier: 5, sum, mult: 5 };
  if (n >= 5 && sum === 10.5 && rules.kingTenHalf) return { kind: 'five_ten_half', tier: 4, sum, mult: 3 };
  if (n >= 5) return { kind: 'five_card', tier: 3, sum, mult: rules.fiveCardMult };
  if (n === 2 && sum === 10.5) return { kind: 'natural_ten_half', tier: 2, sum, mult: rules.naturalMult };
  return { kind: 'normal', tier: 1, sum, mult: 1 };
}

function refCompare(pe, de, rules) {
  const dm = rules.bankerSpecialMult ? de.mult : 1;
  if (pe.tier === 0) return -1;
  if (de.tier === 0) return pe.mult;
  if (pe.tier > de.tier) return pe.mult;
  if (pe.tier < de.tier) return -dm;
  if (pe.sum > de.sum) return pe.mult;
  if (pe.sum < de.sum) return -dm;
  return rules.tieRule === 'push' ? 0 : -dm;
}

const RULE_MATRIX = [
  { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, bankerSpecialMult: true, dealerRule: 'min75', bankerMode: 'fixed', playerCount: 1 },
  { decks: 1, tieRule: 'push', fiveCardMult: 3, fiveCourt: true, kingTenHalf: false, bankerSpecialMult: false, dealerRule: 'min80', bankerMode: 'fixed', playerCount: 4 },
  { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: false, kingTenHalf: true, bankerSpecialMult: true, dealerRule: 'smart', bankerMode: 'rotate', playerCount: 3 },
  { decks: 2, tieRule: 'dealer_win', fiveCardMult: 3, fiveCourt: true, kingTenHalf: true, bankerSpecialMult: true, dealerRule: 'smart', bankerMode: 'winner_takes', playerCount: 4 }
];

let totalHands = 0;
let specialSeen = { five_court: 0, five_ten_half: 0, five_card: 0, natural_ten_half: 0, push: 0, tie_lose: 0 };

for (const cfg of RULE_MATRIX) {
  const rules = Core.normalizeRules(cfg);
  const rng = Core.mulberry32(99001 + cfg.playerCount * 17 + cfg.decks * 101);
  const g = Core.createGame({ rules, seed: 4242 + cfg.playerCount });
  for (let i = 0; i < 750; i++) {
    for (const p of g.players) {
      if (p.chips < 1000) p.chips = 5000;
      p.pendingBet = rules.defaultBet;
    }
    const startBanker = g.nextBankerSeat;
    const preChips = g.players.map(p => p.chips);
    Core.dealRound(g, { skipUndo: true });
    assert.equal(g.bankerSeat, rules.bankerMode === 'fixed' ? -1 : startBanker);

    while (g.phase === 'playing') {
      const act = rng() < 0.45 ? 'hit' : 'stand';
      Core.applyAction(g, act, { skipUndo: true });
    }
    while (g.phase === 'banker_turn') {
      const vs = Core.getVisibleState(g, g.bankerSeat, { fairStrict: true });
      const act = AI.chooseAction(vs, 3);
      Core.applyAction(g, act, { skipUndo: true });
    }
    assert.equal(g.phase, 'resolved');

    // Differential check every seat & exact zero-sum with banker!
    const refD = refEval(g.dealer.cards, rules);
    const coreD = Core.evalHand(g.dealer.cards, rules);
    assert.equal(coreD.kind, refD.kind);
    assert.equal(coreD.halfPoints, Math.round(refD.sum * 2));
    assert.equal(coreD.mult, refD.mult);

    let sumPlayerNet = 0;
    for (let s = 0; s < g.players.length; s++) {
      const p = g.players[s];
      if (s === g.bankerSeat) continue;
      const refP = refEval(p.cards, rules);
      const coreP = Core.evalHand(p.cards, rules);
      assert.equal(coreP.kind, refP.kind);
      assert.equal(coreP.halfPoints, Math.round(refP.sum * 2));
      assert.equal(coreP.mult, refP.mult);
      const expectedMult = refCompare(refP, refD, rules);
      assert.equal(p.mult, expectedMult);
      const expectedRawNet = p.bet * expectedMult;
      const expectedActualNet = expectedMult < 0
        ? -Math.min(preChips[s], Math.abs(expectedRawNet))
        : expectedRawNet;
      assert.equal(p.roundNet, expectedActualNet);
      assert.ok(!Object.is(p.roundNet, -0), 'No -0 allowed');
      assert.ok(p.chips >= 0, 'Chips must never go negative');
      sumPlayerNet += p.roundNet;
      if (specialSeen[p.outcome] !== undefined) specialSeen[p.outcome]++;
      if (specialSeen[coreP.kind] !== undefined) specialSeen[coreP.kind]++;
    }
    assert.equal(g.dealer.roundNet, Core.normZero(-sumPlayerNet), 'Exact zero-sum violated!');
    assert.ok(!Object.is(g.dealer.roundNet, -0), 'Dealer net must not be -0');
    totalHands++;
  }
}

// Explicit deterministic edge checks for Tier 5 人五小 & Tier 4 天王十點半
const rAll = Core.normalizeRules({ fiveCourt: true, kingTenHalf: true, fiveCardMult: 2, tieRule: 'dealer_win' });
const fc = Core.evalHand([10, 11, 12, 23, 36], rAll); // ♣J ♣Q ♣K ♦J ♥J
assert.equal(fc.kind, 'five_court');
assert.equal(fc.halfPoints, 5);
assert.equal(fc.mult, 5);
const kth = Core.evalHand([0, 1, 2, 3, 10], rAll); // A+2+3+4+0.5 = 10.5 (5 cards)
assert.equal(kth.kind, 'five_ten_half');
assert.equal(kth.halfPoints, 21);
assert.equal(kth.mult, 3);
assert.equal(Core.compareHands(fc, kth, rAll).mult, 5);
assert.equal(Core.compareHands(kth, Core.evalHand([9, 10], rAll), rAll).mult, 3);
assert.equal(Core.compareHands(Core.evalHand([9, 10], rAll), fc, rAll).mult, -5);

console.log(`PASS test-differential: ${totalHands} hands across 4 rule suites matched 100% (natural=${specialSeen.natural_ten_half}, five=${specialSeen.five_card}, king105=${specialSeen.five_ten_half}, push=${specialSeen.push}, tieLose=${specialSeen.tie_lose}), zero-sum & no -0 OK`);
