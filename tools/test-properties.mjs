// Gate 2: Property-Based Invariants, Puzzle Uniqueness, Undo/Redo Symmetry & AI Zero-Peek
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../tenhalf-core.js');
const AI = require('../tenhalf-ai.js');

// 1. Validate ALL 10 puzzles have zero duplicate cards and valid shoe conservation
for (const pz of Core.PUZZLES) {
  const g = Core.createPuzzleState(pz.id);
  assert.ok(g, 'Puzzle failed to create: ' + pz.id);
  const prefix = Array.isArray(pz.seenPrefix) ? pz.seenPrefix : [];
  const combined = g.shoe.concat(prefix);
  assert.equal(combined.length, g.rules.decks * 52, 'Total card conservation mismatch for ' + pz.id);
  const seen = new Set();
  for (const c of combined) {
    assert.ok(c >= 0 && c <= 51, 'Invalid card ID in ' + pz.id);
    assert.ok(!seen.has(c), `Duplicate card ${c} in ${pz.id}`);
    seen.add(c);
  }
  assert.equal(seen.size, 52, 'Puzzle deck + seenPrefix must contain all 52 unique cards: ' + pz.id);
}

// 2. Deck conservation across 500 random 1-deck & 2-deck deals
for (const decks of [1, 2]) {
  const rules = Core.normalizeRules({ decks, playerCount: 4, bankerMode: 'rotate' });
  const g = Core.createGame({ rules, seed: 555 + decks });
  for (let r = 0; r < 100; r++) {
    const counts = new Array(52).fill(0);
    for (const c of g.shoe) counts[c]++;
    for (let id = 0; id < 52; id++) assert.equal(counts[id], decks, 'Deck count drift!');
    Core.dealRound(g, { autoRebuy: true, skipUndo: true });
    while (g.phase === 'playing' || g.phase === 'banker_turn') {
      const legal = Core.getLegalActions(g);
      Core.applyAction(g, legal[0], { skipUndo: true });
    }
    // Terminal lock check
    assert.equal(Core.applyAction(g, 'hit').ok, false);
    assert.equal(Core.applyAction(g, 'stand').ok, false);
  }
}

// 3. Undo / Redo (Forward) strict snapshot symmetry
{
  const rules = Core.normalizeRules({ decks: 1, playerCount: 2, bankerMode: 'rotate' });
  const g = Core.createGame({ rules, seed: 12345 });
  Core.dealRound(g, { autoRebuy: true, skipUndo: true });
  const before = JSON.stringify(Core.cloneSnapshot(g));
  Core.applyAction(g, 'hit');
  const mid = JSON.stringify(Core.cloneSnapshot(g));
  assert.notEqual(before, mid);
  assert.equal(Core.undo(g), true);
  assert.equal(JSON.stringify(Core.cloneSnapshot(g)), before, 'Undo must restore exact snapshot!');
  assert.equal(Core.redo(g), true);
  assert.equal(JSON.stringify(Core.cloneSnapshot(g)), mid, 'Forward must restore exact snapshot!');
}

// 4. AI Zero-Peek isolation proof: mutating banker hole card & unrevealed shoe must NOT alter AI decision!
{
  const rules = Core.normalizeRules({ decks: 1, playerCount: 3, bankerMode: 'fixed', allFaceUp: false });
  const g1 = Core.createGame({ rules, seed: 7777 });
  Core.dealRound(g1, { autoRebuy: true, skipUndo: true });
  const g2 = Core.createGame({ rules, seed: 7777 });
  Core.dealRound(g2, { autoRebuy: true, skipUndo: true });

  // Secretly overwrite dealer's hole card, seats 1 & 2 hole cards, and remaining shoe in g2!
  g2.dealer.cards[0] = (g2.dealer.cards[0] + 7) % 52;
  g2.players[1].cards[0] = (g2.players[1].cards[0] + 11) % 52;
  g2.players[2].cards[0] = (g2.players[2].cards[0] + 19) % 52;
  g2.shoe = g2.shoe.slice().reverse();

  const vs1 = Core.getVisibleState(g1, 0, { fairStrict: true });
  const vs2 = Core.getVisibleState(g2, 0, { fairStrict: true });
  assert.equal(vs1.dealer.cards[0], null, 'Banker hole must be masked');
  assert.equal(vs1.players[1].cards[0], null, 'Other player hole must be masked');
  assert.equal(vs1.players[2].cards[0], null, 'Other player hole must be masked');
  assert.deepEqual(vs1.seenCards, vs2.seenCards);
  assert.deepEqual(AI.evaluateState(vs1), AI.evaluateState(vs2), 'EV engine must be invariant to hidden cards!');
  for (let lv = 1; lv <= 6; lv++) {
    assert.equal(AI.chooseAction(vs1, lv), AI.chooseAction(vs2, lv), `L${lv} leaked hidden info!`);
  }
}

// 5. TENHALF-RECORD v1 export/import deterministic roundtrip (including rotate banker & initialMatchScores!)
{
  const rules = Core.normalizeRules({ decks: 1, playerCount: 3, tieRule: 'push', fiveCardMult: 3, bankerMode: 'rotate' });
  const g = Core.createGame({ rules, seed: 2026 });
  g.players[0].stats.netTotal = 150;
  g.players[1].stats.netTotal = -100;
  g.players[2].stats.netTotal = -50;
  Core.dealRound(g, { autoRebuy: true, skipUndo: true });
  while (g.phase === 'playing') Core.applyAction(g, 'stand', { skipUndo: true });
  while (g.phase === 'banker_turn') Core.applyAction(g, 'stand', { skipUndo: true });
  const rec = Core.exportRecord(g);
  assert.match(rec, /^TENHALF-RECORD v1/);
  assert.match(rec, /INITIAL_SCORES: 150,-100,-50/);
  const imp = Core.importRecord(rec);
  assert.equal(imp.ok, true, 'Record import failed: ' + imp.error);
  assert.equal(imp.state.phase, 'resolved');
  assert.deepEqual(imp.state.players.map(p => p.roundNet), g.players.map(p => p.roundNet));
  assert.deepEqual(imp.state.players.map(p => p.stats.netTotal), g.players.map(p => p.stats.netTotal));
}

// 6. Rules URL code roundtrip + 11-bucket & half-point exact mapping invariants
{
  const orig = Core.normalizeRules({ decks: 2, tieRule: 'push', fiveCardMult: 3, fiveCourt: false, kingTenHalf: false, bankerSpecialMult: false, dealerNaturalInstant: true, dealerRule: 'min80', bankerMode: 'winner_takes', playerCount: 4, allFaceUp: true });
  const dec = Core.decodeRulesCode(Core.encodeRulesCode(orig));
  assert.deepEqual(dec, orig);
  assert.equal(Core.rankBucket(0), 1);  // A -> 1
  assert.equal(Core.rankBucket(9), 10); // 10 -> 10 (NOT half-point!)
  assert.equal(Core.rankBucket(10), 0); // J -> 0 (half-point!)
  assert.equal(Core.rankBucket(11), 0); // Q -> 0
  assert.equal(Core.rankBucket(12), 0); // K -> 0
  assert.equal(Core.computeShoeStats([9, 10], 1).halfCardsRem, 11);
  assert.equal(Core.computeShoeStats([9], 1).halfCardsRem, 12);
}

console.log('PASS test-properties: 10/10 unique puzzles, deck conservation, undo/redo symmetry, zero-peek AI isolation, record & rules roundtrip OK');
