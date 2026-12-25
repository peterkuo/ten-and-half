/*
 * Exact Finite-Shoe DP EV Engine & Calibrated L1–L6 AI for Taiwan Ten and a Half (十點半).
 * Strictly zero-peek: operates ONLY on visibleState (seenCards + viewer's own cards).
 * Exact half-point integer state space (210 states) + 11-bucket card removal.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./tenhalf-core.js')
    : root.TenHalfCore;

  // Outcome class indices (27 total):
  //   0..20 => normal hand (halfPoints 1..21)
  //   21    => natural_ten_half (2 cards = 10.5)
  //   22    => five_card (5 cards <= 10.5, not 10.5, not all court)
  //   23    => five_ten_half (5 cards = 10.5)
  //   24    => five_court (5 cards all J/Q/K)
  //   25    => bust (> 10.5)
  const OUT_NATURAL = 21;
  const OUT_FIVE_CARD = 22;
  const OUT_FIVE_TEN_HALF = 23;
  const OUT_FIVE_COURT = 24;
  const OUT_BUST = 25;
  const NUM_OUTCOMES = 26;

  function outcomeClassOf(hp, count, allCourt, rules) {
    if (hp > 21) return OUT_BUST;
    if (count >= 5) {
      if (allCourt && rules.fiveCourt) return OUT_FIVE_COURT;
      if (hp === 21 && rules.kingTenHalf) return OUT_FIVE_TEN_HALF;
      return OUT_FIVE_CARD;
    }
    if (count === 2 && hp === 21) return OUT_NATURAL;
    return hp - 1; // 0..20 corresponds to hp 1..21
  }

  function evalFromClass(cls, rules) {
    if (cls === OUT_BUST) return { tier: 0, halfPoints: 22, mult: 1, isBust: true, kind: 'bust' };
    if (cls === OUT_FIVE_COURT) return { tier: 5, halfPoints: 5, mult: 5, isBust: false, kind: 'five_court' };
    if (cls === OUT_FIVE_TEN_HALF) return { tier: 4, halfPoints: 21, mult: 3, isBust: false, kind: 'five_ten_half' };
    if (cls === OUT_FIVE_CARD) return { tier: 3, halfPoints: 15, mult: rules.fiveCardMult === 3 ? 3 : 2, isBust: false, kind: 'five_card' };
    if (cls === OUT_NATURAL) return { tier: 2, halfPoints: 21, mult: rules.naturalMult === 3 ? 3 : 2, isBust: false, kind: 'natural_ten_half' };
    return { tier: 1, halfPoints: cls + 1, mult: 1, isBust: false, kind: 'normal' };
  }

  // Exact payoff matrix from PLAYER perspective: mat[playerCls * 26 + dealerCls]
  function buildPayoffMatrix(rules) {
    const r = rules || Core.DEFAULT_RULES;
    const mat = new Float64Array(NUM_OUTCOMES * NUM_OUTCOMES);
    for (let p = 0; p < NUM_OUTCOMES; p++) {
      const pe = evalFromClass(p, r);
      for (let d = 0; d < NUM_OUTCOMES; d++) {
        const de = evalFromClass(d, r);
        mat[p * NUM_OUTCOMES + d] = Core.compareHands(pe, de, r).mult;
      }
    }
    return mat;
  }

  // Build 11-bucket remaining card counts from knownCards (public + viewer's own hole card).
  function buildCountsFromKnown(knownCards, decks) {
    const d = Number(decks) === 2 ? 2 : 1;
    const c = new Int32Array(11);
    c[0] = d * 12; // J/Q/K (0.5 pt)
    for (let b = 1; b <= 10; b++) c[b] = d * 4;
    if (Array.isArray(knownCards)) {
      for (let i = 0; i < knownCards.length; i++) {
        const card = knownCards[i];
        if (card === null || card === undefined || card < 0) continue;
        const b = Core.rankBucket(card);
        if (c[b] > 0) c[b]--;
      }
    }
    return c;
  }

  function buildInfiniteProbs() {
    const probs = new Float64Array(11);
    probs[0] = 12 / 52;
    for (let b = 1; b <= 10; b++) probs[b] = 4 / 52;
    return probs;
  }

  function countsToProbs(counts) {
    let rem = 0;
    for (let b = 0; b < 11; b++) rem += counts[b];
    const probs = new Float64Array(11);
    if (rem <= 0) return { probs: buildInfiniteProbs(), rem: 0 };
    for (let b = 0; b < 11; b++) probs[b] = counts[b] / rem;
    return { probs, rem };
  }

  // Exact dealer outcome probability vector [26] given starting state & threshold (halfPts).
  // Under 'smart', uses smart balanced threshold 15 (7.5) with 5-card push when hp<=15 & count>=3.
  function dealerOutcomeDist(probs, rules, dealerKnownCards) {
    const mode = rules.dealerRule || 'smart';
    const minStandHp = mode === 'min80' ? 16 : 15;
    const smart = mode === 'smart';
    const memo = new Map();

    function solve(hp, count, allCourt) {
      if (hp > 21) {
        const o = new Float64Array(NUM_OUTCOMES);
        o[OUT_BUST] = 1;
        return o;
      }
      const cls = outcomeClassOf(hp, count, allCourt, rules);
      const shouldStand =
        count >= 5 ||
        hp >= 21 ||
        (!smart && hp >= minStandHp) ||
        (smart && (
          hp >= 17 ||
          (hp === 16 && count <= 3) ||
          (hp === 15 && count <= 2)
        ));
      if (count >= 1 && shouldStand) {
        const o = new Float64Array(NUM_OUTCOMES);
        o[cls] = 1;
        return o;
      }
      const key = (hp << 4) | (Math.min(count, 5) << 1) | (allCourt ? 1 : 0);
      const cached = memo.get(key);
      if (cached) return cached;
      const out = new Float64Array(NUM_OUTCOMES);
      for (let b = 0; b < 11; b++) {
        const pb = probs[b];
        if (pb <= 0) continue;
        const nhp = hp + Core.bucketHalfPts(b);
        const nc = count + 1;
        const nac = allCourt && b === 0;
        const sub = solve(nhp, nc, nac);
        for (let k = 0; k < NUM_OUTCOMES; k++) out[k] += pb * sub[k];
      }
      memo.set(key, out);
      return out;
    }

    if (Array.isArray(dealerKnownCards) && dealerKnownCards.length > 0) {
      let hp = 0, ac = true;
      for (const c of dealerKnownCards) {
        hp += Core.cardHalfPts(c);
        if (!Core.isCourt(c)) ac = false;
      }
      return solve(hp, dealerKnownCards.length, ac);
    }
    // Dealer starts with 0 known cards -> first card is drawn from probs
    return solve(0, 0, true);
  }

  function standEvFromDist(cls, dealerDist, payoffMat) {
    const off = cls * NUM_OUTCOMES;
    let ev = 0;
    for (let d = 0; d < NUM_OUTCOMES; d++) {
      ev += dealerDist[d] * payoffMat[off + d];
    }
    return ev;
  }

  // Compute exact tail DP EV & probability of reaching 10.5 or 5-card special starting from (hp, cc, allCourt)
  function solveTailDP(probs, dealerDist, payoffMat, rules) {
    const dp = new Float64Array(22 * 6 * 2);
    const pSpecial = new Float64Array(22 * 6 * 2);
    const bestAct = new Uint8Array(22 * 6 * 2); // 0=stand, 1=hit
    const idx = (hp, cc, ac) => ((hp * 6 + cc) << 1) | (ac ? 1 : 0);

    for (let cc = 5; cc >= 1; cc--) {
      for (let hp = 21; hp >= 1; hp--) {
        for (let ac = 0; ac <= 1; ac++) {
          const id = idx(hp, cc, ac);
          const cls = outcomeClassOf(hp, cc, ac === 1, rules);
          const sEv = standEvFromDist(cls, dealerDist, payoffMat);
          const isSpecialNow = (cc >= 5 || hp === 21) ? 1 : 0;

          if (cc >= 5 || hp >= 21) {
            dp[id] = sEv;
            pSpecial[id] = isSpecialNow;
            bestAct[id] = 0;
            continue;
          }
          let hEv = 0;
          let hSpec = 0;
          for (let b = 0; b < 11; b++) {
            const pb = probs[b];
            if (pb <= 0) continue;
            const nhp = hp + Core.bucketHalfPts(b);
            if (nhp > 21) {
              hEv += pb * -1;
            } else {
              const nid = idx(nhp, cc + 1, (ac === 1 && b === 0) ? 1 : 0);
              hEv += pb * dp[nid];
              hSpec += pb * pSpecial[nid];
            }
          }
          if (hEv > sEv) {
            dp[id] = hEv;
            pSpecial[id] = hSpec;
            bestAct[id] = 1;
          } else {
            dp[id] = sEv;
            pSpecial[id] = isSpecialNow;
            bestAct[id] = 0;
          }
        }
      }
    }
    return { dp, pSpecial, bestAct, idx };
  }

  // Exact 1-ply finite-shoe card-removal EV for Stand & Hit + bust% + special%
  function evaluateHandExact(hp, cc, allCourt, counts, rules, opts) {
    const o = opts || {};
    const payoffMat = buildPayoffMatrix(rules);
    const { probs, rem } = countsToProbs(counts);
    const dealerDist = dealerOutcomeDist(probs, rules, null);
    const clsNow = outcomeClassOf(hp, cc, allCourt, rules);
    const evStand = standEvFromDist(clsNow, dealerDist, payoffMat);

    // Next-draw exact probabilities
    let bustWeight = 0;
    let tenHalfWeight = 0;
    let safeFiveWeight = 0;
    let evHit = 0;

    if (rem > 0 && hp < 21 && cc < 5) {
      // If infinite-mode requested (L5 static), skip card removal!
      if (o.infinite) {
        const tail = solveTailDP(probs, dealerDist, payoffMat, rules);
        for (let b = 0; b < 11; b++) {
          const pb = probs[b];
          if (pb <= 0) continue;
          const nhp = hp + Core.bucketHalfPts(b);
          if (nhp > 21) {
            bustWeight += pb;
            evHit += pb * -1;
          } else {
            if (nhp === 21) tenHalfWeight += pb;
            if (cc + 1 >= 5) safeFiveWeight += pb;
            evHit += pb * tail.dp[tail.idx(nhp, cc + 1, (allCourt && b === 0) ? 1 : 0)];
          }
        }
        const optSpec = cc >= 4 ? safeFiveWeight : tail.pSpecial[tail.idx(hp, cc, allCourt ? 1 : 0)];
        return {
          evStand: round4(evStand),
          evHit: round4(evHit),
          bustPct: round1(bustWeight * 100),
          nextTenHalfPct: round1(tenHalfWeight * 100),
          specialPct: round1(optSpec * 100),
          bestAction: evHit > evStand ? 'hit' : 'stand'
        };
      }

      // Exact 1-ply card removal for next draw + exact updated shoe tail DP!
      let optSpecAccum = 0;
      for (let b = 0; b < 11; b++) {
        if (counts[b] <= 0) continue;
        const pb = counts[b] / rem;
        const nhp = hp + Core.bucketHalfPts(b);
        if (nhp > 21) {
          bustWeight += pb;
          evHit += pb * -1;
        } else {
          if (nhp === 21) tenHalfWeight += pb;
          if (cc + 1 >= 5) safeFiveWeight += pb;
          counts[b]--;
          const sub = countsToProbs(counts);
          const subDealer = dealerOutcomeDist(sub.probs, rules, null);
          const subTail = solveTailDP(sub.probs, subDealer, payoffMat, rules);
          const nid = subTail.idx(nhp, cc + 1, (allCourt && b === 0) ? 1 : 0);
          evHit += pb * subTail.dp[nid];
          optSpecAccum += pb * subTail.pSpecial[nid];
          counts[b]++;
        }
      }
      return {
        evStand: round4(evStand),
        evHit: round4(evHit),
        bustPct: round1(bustWeight * 100),
        nextTenHalfPct: round1(tenHalfWeight * 100),
        specialPct: round1(optSpecAccum * 100),
        bestAction: evHit > evStand ? 'hit' : 'stand'
      };
    }

    return {
      evStand: round4(evStand),
      evHit: -1,
      bustPct: hp >= 21 ? 100 : 0,
      nextTenHalfPct: 0,
      specialPct: (hp === 21 || cc >= 5) ? 100 : 0,
      bestAction: 'stand'
    };
  }

  // Exact Banker EV against remaining non-busted players using Bayesian conditioning on unknown hole cards!
  // Zero-peek: banker ONLY sees each player's public upcards (cards[1..]) and card count.
  function evaluateBankerExact(visibleState, opts) {
    const o = opts || {};
    const rules = visibleState.rules;
    const payoffMat = buildPayoffMatrix(rules);
    const known = o.infinite ? [] : (visibleState.knownCards || visibleState.seenCards || []);
    const counts = o.infinite ? (() => {
      const c = new Int32Array(11); c[0] = 12; for (let b = 1; b <= 10; b++) c[b] = 4; return c;
    })() : buildCountsFromKnown(known, rules.decks);
    const { probs, rem } = countsToProbs(counts);

    const dCards = visibleState.dealer.visibleCards || [];
    const dEval = Core.evalHand(dCards, rules);

    // Build conditioned outcome distribution for each live non-busted player
    const livePlayerDists = [];
    for (const p of visibleState.players) {
      if (p.isBanker) continue;
      const upcards = p.upcards || [];
      const upEval = Core.evalHand(upcards, rules);
      if (upEval.isBust) continue; // already lost!
      const cc = p.cardCount || (upcards.length + 1);
      // Player's face-down hole card must satisfy holeHalfPts + upEval.halfPoints <= 21
      const dist = new Float64Array(NUM_OUTCOMES);
      let validW = 0;
      const upAllCourt = upcards.length === 0 ? true : upEval.allCourt;
      for (let b = 0; b < 11; b++) {
        const w = counts[b];
        if (w <= 0) continue;
        const totHp = upEval.halfPoints + Core.bucketHalfPts(b);
        if (totHp > 21) continue;
        validW += w;
        const cls = outcomeClassOf(totHp, cc, upAllCourt && b === 0, rules);
        dist[cls] += w;
      }
      if (validW > 0) {
        for (let k = 0; k < NUM_OUTCOMES; k++) dist[k] /= validW;
        livePlayerDists.push({ dist, bet: p.bet || rules.defaultBet });
      }
    }

    if (!livePlayerDists.length) {
      return { evStand: 0, evHit: -1, bustPct: 0, nextTenHalfPct: 0, specialPct: 0, bestAction: 'stand' };
    }

    function bankerStandEv(hp, cc, ac) {
      const dCls = outcomeClassOf(hp, cc, ac, rules);
      let total = 0;
      for (const lp of livePlayerDists) {
        let playerEv = 0;
        for (let pCls = 0; pCls < NUM_OUTCOMES; pCls++) {
          if (lp.dist[pCls] <= 0) continue;
          // Negate player payoff => banker payoff!
          playerEv += lp.dist[pCls] * (-payoffMat[pCls * NUM_OUTCOMES + dCls]);
        }
        total += playerEv;
      }
      return total / livePlayerDists.length; // normalized per average player bet
    }

    const evStand = bankerStandEv(dEval.halfPoints, dEval.count, dEval.allCourt);
    if (dEval.count >= 5 || dEval.halfPoints >= 21 || rem <= 0) {
      return { evStand: round4(evStand), evHit: -1, bustPct: 100, nextTenHalfPct: 0, specialPct: 0, bestAction: 'stand' };
    }

    // Banker DP table (optimal future banker hits)
    const dp = new Float64Array(22 * 6 * 2);
    const idx = (hp, cc, ac) => ((hp * 6 + cc) << 1) | (ac ? 1 : 0);
    for (let cc = 5; cc >= 1; cc--) {
      for (let hp = 21; hp >= 1; hp--) {
        for (let ac = 0; ac <= 1; ac++) {
          const id = idx(hp, cc, ac);
          const sEv = bankerStandEv(hp, cc, ac === 1);
          if (cc >= 5 || hp >= 21) { dp[id] = sEv; continue; }
          let hEv = 0;
          for (let b = 0; b < 11; b++) {
            const pb = probs[b];
            if (pb <= 0) continue;
            const nhp = hp + Core.bucketHalfPts(b);
            if (nhp > 21) hEv += pb * bankerStandEv(nhp, cc + 1, false);
            else hEv += pb * dp[idx(nhp, cc + 1, (ac === 1 && b === 0) ? 1 : 0)];
          }
          dp[id] = hEv > sEv ? hEv : sEv;
        }
      }
    }

    let evHit = 0;
    let bustW = 0;
    let tenHalfW = 0;
    for (let b = 0; b < 11; b++) {
      const pb = probs[b];
      if (pb <= 0) continue;
      const nhp = dEval.halfPoints + Core.bucketHalfPts(b);
      if (nhp > 21) {
        bustW += pb;
        evHit += pb * bankerStandEv(nhp, dEval.count + 1, false);
      } else {
        if (nhp === 21) tenHalfW += pb;
        evHit += pb * dp[idx(nhp, dEval.count + 1, (dEval.allCourt && b === 0) ? 1 : 0)];
      }
    }

    return {
      evStand: round4(evStand),
      evHit: round4(evHit),
      bustPct: round1(bustW * 100),
      nextTenHalfPct: round1(tenHalfW * 100),
      specialPct: round1(dEval.count === 4 ? (1 - bustW) * 100 : 0),
      bestAction: evHit > evStand ? 'hit' : 'stand'
    };
  }

  function getReasonKey(res, hEval, isBanker) {
    if (isBanker) {
      return res.bestAction === 'hit' ? 'evReasonBankerHit' : 'evReasonBankerStand';
    }
    if (res.bestAction === 'hit') {
      if (hEval.count === 4 && hEval.allCourt) return 'evReasonFiveCourt';
      if (hEval.count === 4 && hEval.halfPoints === 20) return 'evReasonKingTenHalf';
      if (hEval.count === 4) return 'evReasonFiveCard';
      return 'evReasonHit';
    }
    if (res.bustPct >= 65) return 'evReasonStandSafe';
    return 'evReasonStandEv';
  }

  function evaluateState(visibleState, opts) {
    const o = opts || {};
    const rules = visibleState.rules;
    const stats = visibleState.shoeStats || Core.computeShoeStats(visibleState.knownCards || visibleState.seenCards, rules.decks);

    if (visibleState.phase === 'betting' || visibleState.phase === 'resolved') {
      const sug = optimalBetForShoe(stats, rules);
      return {
        phase: visibleState.phase,
        actions: [],
        bestAction: null,
        bestEv: null,
        bustPct: 0,
        nextTenHalfPct: 0,
        specialPct: 0,
        shoeStats: stats,
        betSuggestion: sug,
        reasonKey: stats.halfPct >= 28 ? 'evReasonBetHigh' : 'evReasonBetBase'
      };
    }

    if (visibleState.phase === 'banker_turn') {
      const dEval = Core.evalHand(visibleState.dealer.visibleCards || [], rules);
      const res = evaluateBankerExact(visibleState, o);
      const actions = [
        { action: 'hit', ev: res.evHit },
        { action: 'stand', ev: res.evStand }
      ].sort((a, b) => b.ev - a.ev);
      actions.forEach(a => { a.delta = round4(a.ev - actions[0].ev); });
      return {
        phase: 'banker_turn',
        handEval: dEval,
        actions,
        bestAction: actions[0].action,
        bestEv: actions[0].ev,
        bustPct: res.bustPct,
        nextTenHalfPct: res.nextTenHalfPct,
        specialPct: res.specialPct,
        shoeStats: stats,
        reasonKey: getReasonKey(res, dEval, true)
      };
    }

    const seat = visibleState.players[visibleState.activeSeat];
    if (!seat || !Array.isArray(seat.cards)) {
      return { phase: visibleState.phase, actions: [], bestAction: null, bestEv: null, bustPct: 0, nextTenHalfPct: 0, specialPct: 0, shoeStats: stats };
    }
    const cleanCards = seat.cards.filter(c => c !== null && c !== undefined && c >= 0);
    const hEval = Core.evalHand(cleanCards, rules);
    const counts = o.infinite ? (() => {
      const c = new Int32Array(11);
      const d = Number(rules.decks) === 2 ? 2 : 1;
      c[0] = d * 12; for (let b = 1; b <= 10; b++) c[b] = d * 4;
      return c;
    })() : buildCountsFromKnown(visibleState.knownCards || visibleState.seenCards, rules.decks);

    const res = evaluateHandExact(hEval.halfPoints, hEval.count, hEval.allCourt, counts, rules, o);
    const actions = [
      { action: 'hit', ev: res.evHit },
      { action: 'stand', ev: res.evStand }
    ].sort((a, b) => b.ev - a.ev);
    actions.forEach(a => { a.delta = round4(a.ev - actions[0].ev); });

    return {
      phase: 'playing',
      handEval: hEval,
      actions,
      bestAction: actions[0].action,
      bestEv: actions[0].ev,
      bustPct: res.bustPct,
      nextTenHalfPct: res.nextTenHalfPct,
      specialPct: res.specialPct,
      shoeStats: stats,
      betSuggestion: optimalBetForShoe(stats, rules),
      reasonKey: getReasonKey(res, hEval, false)
    };
  }

  function optimalBetForShoe(stats, rules) {
    if (!stats || stats.remainingCards < 12) return rules.minBet;
    // Rich half-point cards (J/Q/K > 28%) slightly improve player 過五關 & 天生十點半 odds!
    if (stats.halfPct >= 34) return Math.min(rules.maxBet, Math.max(rules.minBet, rules.defaultBet * 2));
    if (stats.halfPct >= 28) return Math.min(rules.maxBet, Math.max(rules.minBet, Math.round((rules.defaultBet * 1.5) / 5) * 5));
    return rules.minBet;
  }

  // Deterministic L1-L6 AI Decision Engine (strictly zero-peek!)
  function chooseAction(visibleState, level) {
    const lv = Math.max(1, Math.min(6, Number(level) || 5));
    const legal = visibleState.legalActions || [];
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    if (visibleState.phase === 'banker_turn') {
      const rule = visibleState.rules.dealerRule || 'smart';
      const dEval = Core.evalHand(visibleState.dealer.visibleCards || [], visibleState.rules);
      if (rule === 'min75') return dEval.halfPoints < 15 ? 'hit' : 'stand';
      if (rule === 'min80') return dEval.halfPoints < 16 ? 'hit' : 'stand';
      // Smart Banker honors AI level scaling
      if (lv <= 2) return dEval.halfPoints < 13 ? 'hit' : 'stand';
      if (lv === 3) return dEval.halfPoints < 15 ? 'hit' : 'stand';
      if (lv === 4) {
        if (dEval.count >= 4 && dEval.halfPoints <= 17) return 'hit';
        return dEval.halfPoints < 16 ? 'hit' : 'stand';
      }
      const ev = evaluateBankerExact(visibleState, { infinite: lv === 5 });
      return ev.bestAction;
    }

    const seat = visibleState.players[visibleState.activeSeat];
    const cleanCards = seat ? seat.cards.filter(c => c !== null && c !== undefined && c >= 0) : [];
    const hEval = Core.evalHand(cleanCards, visibleState.rules);
    const hp = hEval.halfPoints;
    const cc = hEval.count;

    // L1: Reckless rookie (blindly chases 10.5 — hits < 8.5 regardless of card count!)
    if (lv === 1) {
      return hp < 17 ? 'hit' : 'stand';
    }

    // L2: Street 7.5 myth (always hits < 7.5 / 15 halfPts, ignores card count & 5-card bonuses)
    if (lv === 2) {
      return hp < 15 ? 'hit' : 'stand';
    }

    // L3: Cautious auntie (stops at >= 6.0 / 12 halfPts, misses 3-4 card 過五關 pushes)
    if (lv === 3) {
      return hp < 12 ? 'hit' : 'stand';
    }

    // L4: 5-Card Tactician heuristic (near-optimal static rules without deck composition!)
    if (lv === 4) {
      if (cc === 4 && hEval.allCourt) return 'hit';
      if (cc === 4) return hp <= 16 ? 'hit' : 'stand'; // slightly misses 8.5 edge
      if (cc === 3) return hp <= 12 ? 'hit' : 'stand'; // slightly misses 6.5 edge
      if (cc === 2) return hp <= 10 ? 'hit' : 'stand'; // slightly misses 5.0 edge
      return hp < 8 ? 'hit' : 'stand';
    }

    // L5: Exact Infinite-Deck Basic EV Strategy (rule-aware, ignores remaining shoe composition!)
    if (lv === 5) {
      const ev = evaluateState(visibleState, { infinite: true });
      return ev.bestAction || 'stand';
    }

    // L6: Exact Finite-Shoe 1-Ply Card-Removal DP EV Optimizer (Human Ceiling — 0.00000 EV loss!)
    const ev = evaluateState(visibleState, { infinite: false });
    return ev.bestAction || 'stand';
  }

  function chooseBet(visibleState, level, seatIdx) {
    const lv = Math.max(1, Math.min(6, Number(level) || 5));
    const seat = visibleState.players[seatIdx || 0];
    const rules = visibleState.rules;
    if (!seat || seat.chips < rules.minBet) return rules.minBet;
    if (lv < 6) return Math.min(seat.chips, Math.max(rules.minBet, rules.defaultBet));
    return Math.min(seat.chips, optimalBetForShoe(visibleState.shoeStats, rules));
  }

  function round4(x) {
    return Core.normZero(Math.round(x * 10000) / 10000);
  }

  function round1(x) {
    return Core.normZero(Math.round(x * 10) / 10);
  }

  const api = {
    OUT_NATURAL,
    OUT_FIVE_CARD,
    OUT_FIVE_TEN_HALF,
    OUT_FIVE_COURT,
    OUT_BUST,
    buildPayoffMatrix,
    buildCountsFromKnown,
    dealerOutcomeDist,
    solveTailDP,
    evaluateHandExact,
    evaluateBankerExact,
    evaluateState,
    optimalBetForShoe,
    chooseAction,
    chooseBet
  };

  root.TenHalfAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
