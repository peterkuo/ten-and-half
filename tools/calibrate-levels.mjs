// Gate 3: Zero-Variance Duplicate Same-Shoe L1-L6 Monotonic Calibration + 10/10 Puzzles + Latency P95
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../tenhalf-core.js');
const AI = require('../tenhalf-ai.js');

const dealsArg = process.argv.indexOf('--deals');
const NUM_SHOES = dealsArg !== -1 ? Math.max(20, Number(process.argv[dealsArg + 1]) || 60) : 60;
const HANDS_PER_SHOE = 10;
const RULES = Core.normalizeRules({
  decks: 1, tieRule: 'dealer_win', fiveCardMult: 2,
  fiveCourt: true, kingTenHalf: true, dealerRule: 'min75',
  bankerMode: 'fixed', playerCount: 1
});

const shoes = [];
for (let i = 0; i < NUM_SHOES; i++) {
  shoes.push(Core.buildShoe(RULES.decks, Core.mulberry32(202600 + i * 31)));
}

const results = [];
for (let lv = 1; lv <= 6; lv++) {
  let evLossSum = 0;
  let decisions = 0;
  let illegalCount = 0;
  const latencies = [];

  for (let s = 0; s < NUM_SHOES; s++) {
    const g = Core.createGame({ rules: RULES, shoe: shoes[s].slice(), seed: 100 + s });
    for (let h = 0; h < HANDS_PER_SHOE; h++) {
      if (g.players[0].chips < RULES.maxBet * 4) g.players[0].chips = 10000;
      Core.dealRound(g, { bets: [RULES.defaultBet], autoRebuy: true, skipUndo: true });

      while (g.phase === 'playing') {
        const vs = Core.getVisibleState(g, 0, { fairStrict: true });
        const legal = vs.legalActions;
        const evalInfo = AI.evaluateState(vs);
        const t0 = performance.now();
        const act = AI.chooseAction(vs, lv);
        latencies.push(performance.now() - t0);

        if (!legal.includes(act)) { illegalCount++; break; }
        const chosenRow = evalInfo.actions.find(a => a.action === act);
        if (chosenRow) {
          evLossSum += (evalInfo.bestEv - chosenRow.ev);
          decisions++;
        }
        const res = Core.applyAction(g, act, { skipUndo: true });
        if (!res.ok) { illegalCount++; break; }
      }
      while (g.phase === 'banker_turn') {
        const vs = Core.getVisibleState(g, -1, { fairStrict: true });
        Core.applyAction(g, AI.chooseAction(vs, 5), { skipUndo: true });
      }
    }
  }

  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const avgEvLoss = decisions > 0 ? evLossSum / decisions : 0;
  const evScore = -avgEvLoss;
  results.push({ lv, decisions, illegalCount, avgEvLoss, evScore, p95 });
}

console.log('--- Ten and a Half Duplicate Same-Shoe L1-L6 Calibration ---');
for (const r of results) {
  console.log(`L${r.lv}: decisions=${r.decisions} avgEvLoss=${r.avgEvLoss.toFixed(5)} evScore=${r.evScore.toFixed(5)} illegal=${r.illegalCount} p95=${r.p95.toFixed(2)}ms`);
  assert.equal(r.illegalCount, 0, `L${r.lv} produced illegal action!`);
  const limit = r.lv <= 5 ? 400 : 1000;
  assert.ok(r.p95 <= limit, `L${r.lv} P95 ${r.p95.toFixed(2)}ms > ${limit}ms`);
}

for (let i = 1; i < results.length; i++) {
  assert.ok(results[i].evScore > results[i - 1].evScore,
    `Non-monotonic EV: L${i + 1} (${results[i].evScore.toFixed(5)}) <= L${i} (${results[i - 1].evScore.toFixed(5)})`);
}
assert.equal(results[5].avgEvLoss, 0, 'L6 must achieve exact 0.00000 EV loss!');

for (const pz of Core.PUZZLES) {
  const g = Core.createPuzzleState(pz.id);
  const vs = Core.getVisibleState(g, 0, { fairStrict: true });
  const best = AI.chooseAction(vs, 6);
  assert.equal(best, pz.bestAction, `Puzzle ${pz.id}: expected ${pz.bestAction}, got ${best}`);
}

console.log(`PASS calibrate-levels: ${NUM_SHOES} duplicate shoes x ${HANDS_PER_SHOE} hands, strict monotonic L1<L2<L3<L4<L5<L6 (L6 evLoss=0.00000), 10/10 puzzles OK, 0 illegal`);
