/*
 * Pure deterministic Taiwan Ten and a Half (十點半) game engine (Browser + CommonJS).
 * Zero DOM dependencies, zero external libraries. MIT License (c) 2026 TaiOne.
 *
 * Exact integer half-point arithmetic: halfPoints = points * 2 (prevents float drift!).
 *   J / Q / K = 1 halfPt (0.5 pt) | A = 2 halfPts (1 pt) | 2..10 = 4..20 halfPts (2..10 pts)
 *   Target = 21 halfPts (10.5 pts) | Bust = > 21 halfPts
 *
 * Card ID: 0..51 where suit = (id / 13) | 0 (0=C,1=D,2=H,3=S)
 * and face = id % 13 (0=A, 1=2, ..., 9=10, 10=J, 11=Q, 12=K).
 * Value bucket 0..10: 0=J/Q/K (0.5 pt, 12/deck), 1=A (1 pt, 4/deck), 2..10=2..10 (2..10 pts, 4/deck).
 */
(function (root) {
  'use strict';

  const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const VALID_DECKS = [1, 2];
  const TARGET_HALF = 21; // 10.5 points

  const DEFAULT_RULES = Object.freeze({
    decks: 1,                  // 1 deck (52) default | 2 decks (104)
    tieRule: 'dealer_win',     // 'dealer_win' (台灣主流吃平) | 'push' (平點退本)
    fiveCardMult: 2,           // 過五關 multiplier: 2 | 3
    fiveCourt: true,           // 人五小 (5 J/Q/K = 2.5) x5
    kingTenHalf: true,         // 天王十點半 (5 cards = 10.5) x3
    naturalMult: 2,            // 天生十點半 (2 cards = 10.5) x2
    bankerSpecialMult: true,   // Banker also wins special multipliers
    dealerNaturalInstant: false, // Banker 2-card 10.5 instantly settles before player hits
    dealerRule: 'smart',       // 'smart' (AI EV vs visible upcards) | 'min75' (>=7.5) | 'min80' (>=8.0)
    bankerMode: 'fixed',       // 'fixed' (AI dealer) | 'rotate' (輪莊) | 'winner_takes' (贏家坐莊)
    penetration: 0.75,
    minBet: 10,
    maxBet: 500,
    startChips: 1000,
    defaultBet: 50,
    playerCount: 1,            // 1..4 seats (auto >= 2 when bankerMode !== 'fixed')
    allFaceUp: false           // Pass & Play curtain protection ON by default
  });

  const RULE_PRESETS = Object.freeze({
    tw_classic: {
      decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true,
      naturalMult: 2, bankerSpecialMult: true, dealerNaturalInstant: false,
      dealerRule: 'smart', bankerMode: 'fixed', penetration: 0.75
    },
    tw_newyear: {
      decks: 1, tieRule: 'dealer_win', fiveCardMult: 3, fiveCourt: true, kingTenHalf: true,
      naturalMult: 2, bankerSpecialMult: true, dealerNaturalInstant: false,
      dealerRule: 'smart', bankerMode: 'winner_takes', penetration: 0.75
    },
    tw_rotate: {
      decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true,
      naturalMult: 2, bankerSpecialMult: true, dealerNaturalInstant: false,
      dealerRule: 'smart', bankerMode: 'rotate', penetration: 0.75
    },
    friendly_push: {
      decks: 1, tieRule: 'push', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true,
      naturalMult: 2, bankerSpecialMult: false, dealerNaturalInstant: false,
      dealerRule: 'min75', bankerMode: 'fixed', penetration: 0.75
    },
    double_deck: {
      decks: 2, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true,
      naturalMult: 2, bankerSpecialMult: true, dealerNaturalInstant: true,
      dealerRule: 'min80', bankerMode: 'fixed', penetration: 0.75
    }
  });

  function normZero(v) {
    return (v === 0 || Object.is(v, -0)) ? 0 : v;
  }

  function roundChips(v) {
    const n = Math.round(Number(v) * 100) / 100;
    return normZero(n);
  }

  function stdCard(id) {
    const n = Number(id) | 0;
    return ((n % 52) + 52) % 52;
  }

  function rankOf(id) {
    return stdCard(id) % 13; // 0=A, 1=2..9=10, 10=J, 11=Q, 12=K
  }

  function suitOf(id) {
    return (stdCard(id) / 13) | 0;
  }

  function isCourt(id) {
    return rankOf(id) >= 10;
  }

  // Exact integer half-points: J/Q/K => 1, A => 2, 2..10 => 4..20
  function cardHalfPts(id) {
    const r = rankOf(id);
    if (r >= 10) return 1;
    return (r + 1) * 2;
  }

  // 11-bucket index: 0=J/Q/K (0.5), 1=A (1), 2..10=2..10
  function rankBucket(id) {
    const r = rankOf(id);
    return r >= 10 ? 0 : (r + 1);
  }

  function bucketHalfPts(b) {
    return b === 0 ? 1 : b * 2;
  }

  function fmtHalf(hp) {
    const n = normZero(Math.trunc(Number(hp) || 0));
    if (n % 2 === 0) return String(n / 2);
    if (n < 0) return '-' + ((Math.abs(n) - 1) / 2) + '.5';
    return ((n - 1) / 2) + '.5';
  }

  function cardText(id) {
    const c = stdCard(id);
    return SUIT_SYMBOLS[suitOf(c)] + RANK_LABELS[rankOf(c)];
  }

  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function cryptoRandomFloat() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      globalThis.crypto.getRandomValues(buf);
      return buf[0] / 4294967296;
    }
    return Math.random();
  }

  function normalizeRules(input) {
    const r = Object.assign({}, DEFAULT_RULES, input || {});
    r.decks = Number(r.decks) === 2 ? 2 : 1;
    r.tieRule = r.tieRule === 'push' ? 'push' : 'dealer_win';
    r.fiveCardMult = Number(r.fiveCardMult) === 3 ? 3 : 2;
    r.fiveCourt = Boolean(r.fiveCourt);
    r.kingTenHalf = Boolean(r.kingTenHalf);
    r.naturalMult = Number(r.naturalMult) === 3 ? 3 : 2;
    r.bankerSpecialMult = r.bankerSpecialMult !== false;
    r.dealerNaturalInstant = Boolean(r.dealerNaturalInstant);
    r.dealerRule = (r.dealerRule === 'min75' || r.dealerRule === 'min80') ? r.dealerRule : 'smart';
    r.bankerMode = (r.bankerMode === 'rotate' || r.bankerMode === 'winner_takes') ? r.bankerMode : 'fixed';
    r.penetration = Math.max(0.5, Math.min(0.85, Number(r.penetration) || 0.75));
    r.minBet = Math.max(5, Math.round(Number(r.minBet) || 10));
    r.maxBet = Math.max(r.minBet * 5, Math.round(Number(r.maxBet) || 500));
    r.startChips = Math.max(r.minBet * 10, Math.round(Number(r.startChips) || 1000));
    r.defaultBet = Math.max(r.minBet, Math.min(r.maxBet, Math.round(Number(r.defaultBet) || 50)));
    const minPlayers = r.bankerMode === 'fixed' ? 1 : 2;
    r.playerCount = Math.max(minPlayers, Math.min(4, Number(r.playerCount) || minPlayers));
    r.allFaceUp = Boolean(r.allFaceUp);
    return r;
  }

  function encodeRulesCode(rules) {
    const r = normalizeRules(rules);
    return [
      'd=' + r.decks,
      't=' + (r.tieRule === 'push' ? 'p' : 'd'),
      'fm=' + r.fiveCardMult,
      'fc=' + (r.fiveCourt ? 1 : 0),
      'kt=' + (r.kingTenHalf ? 1 : 0),
      'nm=' + r.naturalMult,
      'bs=' + (r.bankerSpecialMult ? 1 : 0),
      'di=' + (r.dealerNaturalInstant ? 1 : 0),
      'dr=' + r.dealerRule,
      'bm=' + r.bankerMode,
      'n=' + r.playerCount,
      'af=' + (r.allFaceUp ? 1 : 0)
    ].join(',');
  }

  function decodeRulesCode(code) {
    const out = {};
    if (typeof code !== 'string') return normalizeRules(out);
    for (const part of code.split(',')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === 'd') out.decks = Number(v);
      else if (k === 't') out.tieRule = v === 'p' ? 'push' : 'dealer_win';
      else if (k === 'fm') out.fiveCardMult = Number(v);
      else if (k === 'fc') out.fiveCourt = v === '1';
      else if (k === 'kt') out.kingTenHalf = v === '1';
      else if (k === 'nm') out.naturalMult = Number(v);
      else if (k === 'bs') out.bankerSpecialMult = v !== '0';
      else if (k === 'di') out.dealerNaturalInstant = v === '1';
      else if (k === 'dr') out.dealerRule = v;
      else if (k === 'bm') out.bankerMode = v;
      else if (k === 'n') out.playerCount = Number(v);
      else if (k === 'af') out.allFaceUp = v === '1';
    }
    return normalizeRules(out);
  }

  function rulesSummaryTag(rules) {
    const r = normalizeRules(rules);
    const parts = [
      r.decks + 'D',
      r.tieRule === 'push' ? 'Push' : 'Tie→Banker',
      '5C×' + r.fiveCardMult
    ];
    if (r.fiveCourt) parts.push('5Q×5');
    if (r.kingTenHalf) parts.push('5×10.5');
    if (r.dealerRule === 'min75') parts.push('D≥7.5');
    else if (r.dealerRule === 'min80') parts.push('D≥8');
    else parts.push('SmartD');
    if (r.bankerMode === 'rotate') parts.push('Rot');
    else if (r.bankerMode === 'winner_takes') parts.push('WinBank');
    return parts.join(' · ');
  }

  function buildShoe(decks, rngFn) {
    const n = Number(decks) === 2 ? 2 : 1;
    const shoe = new Array(52 * n);
    let idx = 0;
    for (let d = 0; d < n; d++) {
      for (let c = 0; c < 52; c++) shoe[idx++] = c;
    }
    const rand = rngFn || cryptoRandomFloat;
    for (let i = shoe.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = shoe[i];
      shoe[i] = shoe[j];
      shoe[j] = tmp;
    }
    return shoe;
  }

  // Evaluate a hand using exact half-point integers.
  // Tiers: 5=five_court(x5), 4=five_ten_half(x3), 3=five_card(x2/x3), 2=natural_ten_half(x2), 1=normal(x1), 0=bust
  function evalHand(cards, rules) {
    const r = rules || DEFAULT_RULES;
    const list = Array.isArray(cards) ? cards.filter(c => c !== null && c !== undefined && c >= 0) : [];
    let halfPoints = 0;
    let courtCount = 0;
    for (let i = 0; i < list.length; i++) {
      halfPoints += cardHalfPts(list[i]);
      if (isCourt(list[i])) courtCount++;
    }
    const count = list.length;
    const allCourt = count > 0 && courtCount === count;
    const isBust = halfPoints > TARGET_HALF;
    let kind = 'normal';
    let tier = 1;
    let mult = 1;

    if (isBust) {
      kind = 'bust';
      tier = 0;
      mult = 1;
    } else if (count >= 5) {
      if (allCourt && r.fiveCourt) {
        kind = 'five_court';
        tier = 5;
        mult = 5;
      } else if (halfPoints === TARGET_HALF && r.kingTenHalf) {
        kind = 'five_ten_half';
        tier = 4;
        mult = 3;
      } else {
        kind = 'five_card';
        tier = 3;
        mult = r.fiveCardMult === 3 ? 3 : 2;
      }
    } else if (count === 2 && halfPoints === TARGET_HALF) {
      kind = 'natural_ten_half';
      tier = 2;
      mult = r.naturalMult === 3 ? 3 : 2;
    }

    return {
      halfPoints,
      pointsText: fmtHalf(halfPoints),
      count,
      courtCount,
      allCourt,
      isBust,
      isTenHalf: !isBust && halfPoints === TARGET_HALF,
      kind,
      tier,
      mult
    };
  }

  // Compare player outcome vs banker outcome. Returns signed bet multiplier from PLAYER perspective.
  function compareHands(playerEval, bankerEval, rules) {
    const r = rules || DEFAULT_RULES;
    const bankerMult = r.bankerSpecialMult !== false ? bankerEval.mult : 1;
    if (playerEval.isBust) {
      return { outcome: 'bust', mult: -1 };
    }
    if (bankerEval.isBust) {
      return { outcome: playerEval.kind === 'normal' ? 'win' : playerEval.kind, mult: playerEval.mult };
    }
    if (playerEval.tier > bankerEval.tier) {
      return { outcome: playerEval.kind === 'normal' ? 'win' : playerEval.kind, mult: playerEval.mult };
    }
    if (playerEval.tier < bankerEval.tier) {
      return { outcome: 'lose', mult: -bankerMult };
    }
    // Same tier -> compare halfPoints
    if (playerEval.halfPoints > bankerEval.halfPoints) {
      return { outcome: playerEval.kind === 'normal' ? 'win' : playerEval.kind, mult: playerEval.mult };
    }
    if (playerEval.halfPoints < bankerEval.halfPoints) {
      return { outcome: 'lose', mult: -bankerMult };
    }
    // Exact tie
    if (r.tieRule === 'push') {
      return { outcome: 'push', mult: 0 };
    }
    return { outcome: 'tie_lose', mult: -bankerMult };
  }

  // Compute remaining shoe statistics & 4x13 matrix visibility counts.
  // knownCards should include public seenCards PLUS viewer's own unrevealed hole card (deduplicated per multiset).
  function computeShoeStats(knownCards, decks) {
    const totalDecks = Number(decks) === 2 ? 2 : 1;
    const totalCards = totalDecks * 52;
    const seenByCard = new Array(52).fill(0);
    const remByCard = new Array(52).fill(totalDecks);
    const remByRank = new Array(13).fill(totalDecks * 4);
    const remByBucket = new Array(11).fill(totalDecks * 4);
    remByBucket[0] = totalDecks * 12;

    let knownCount = 0;
    const list = Array.isArray(knownCards) ? knownCards : [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === null || c === undefined || c < 0) continue;
      const sc = stdCard(c);
      if (remByCard[sc] > 0) {
        remByCard[sc]--;
        seenByCard[sc]++;
        const r = rankOf(sc);
        if (remByRank[r] > 0) remByRank[r]--;
        const b = rankBucket(sc);
        if (remByBucket[b] > 0) remByBucket[b]--;
        knownCount++;
      }
    }
    const remainingCards = Math.max(0, totalCards - knownCount);
    const halfCardsRem = remByBucket[0]; // J/Q/K remaining
    const halfCardsTotal = totalDecks * 12;
    const smallCardsRem = remByBucket[1] + remByBucket[2] + remByBucket[3]; // A/2/3 remaining
    const smallCardsTotal = totalDecks * 12;
    const halfPct = remainingCards > 0 ? normZero(Math.round((halfCardsRem / remainingCards) * 1000) / 10) : 0;
    const smallPct = remainingCards > 0 ? normZero(Math.round((smallCardsRem / remainingCards) * 1000) / 10) : 0;

    return {
      totalDecks,
      totalCards,
      seenCount: knownCount,
      remainingCards,
      seenByCard,
      remByCard,
      remByRank,
      remByBucket,
      halfCardsRem,
      halfCardsTotal,
      halfPct,
      smallCardsRem,
      smallCardsTotal,
      smallPct
    };
  }

  function createSeat(index, cfg, rules) {
    const c = cfg || {};
    const startChips = roundChips(c.chips !== undefined ? c.chips : rules.startChips);
    return {
      index,
      name: c.name || ('Seat ' + (index + 1)),
      isHuman: c.isHuman !== undefined ? Boolean(c.isHuman) : (index === 0),
      aiLevel: Math.max(1, Math.min(6, Number(c.aiLevel) || 5)),
      chips: startChips,
      roundStartChips: startChips,
      pendingBet: roundChips(c.pendingBet !== undefined ? c.pendingBet : rules.defaultBet),
      bet: 0,
      cards: [],
      done: false,
      outcome: null, // 'win' | 'lose' | 'bust' | 'push' | 'tie_lose' | 'natural_ten_half' | 'five_card' | 'five_ten_half' | 'five_court' | 'banker'
      mult: 0,
      roundNet: 0,
      stats: {
        hands: 0,
        wins: 0,
        losses: 0,
        pushes: 0,
        specials: 0,
        netTotal: 0
      }
    };
  }

  function createGame(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const seed = o.seed !== undefined ? (o.seed >>> 0) : null;
    const rng = seed !== null ? mulberry32(seed) : cryptoRandomFloat;
    const shoe = Array.isArray(o.shoe) ? o.shoe.map(stdCard) : buildShoe(rules.decks, rng);
    const seatConfigs = Array.isArray(o.seats) ? o.seats : [];
    const players = [];
    for (let i = 0; i < rules.playerCount; i++) {
      players.push(createSeat(i, seatConfigs[i] || { isHuman: i === 0, aiLevel: 5 }, rules));
    }
    const bankerSeat = rules.bankerMode === 'fixed'
      ? -1
      : (Number.isInteger(o.bankerSeat) && o.bankerSeat >= 0 && o.bankerSeat < players.length ? o.bankerSeat : (players.length - 1));

    return {
      rules,
      seed,
      shoe,
      shoeIndex: 0,
      shoeCount: 1,
      reshuffledThisRound: false,
      seenCards: [],           // strictly public revealed cards only (no hole cards until revealed!)
      roundNo: 0,
      phase: 'betting',        // 'betting' | 'playing' | 'banker_turn' | 'resolved'
      players,
      bankerSeat,              // -1 = separate AI dealer; >=0 = rotating player-banker seat
      dealer: {
        cards: [],
        holeHidden: true,
        result: null,
        roundNet: 0,
        aiLevel: Math.max(1, Math.min(6, Number(o.dealerLevel) || 5))
      },
      activeSeat: 0,
      roundDealtLog: [],
      roundActions: [],
      roundBets: players.map(p => p.pendingBet),
      roundStartBankerSeat: bankerSeat,
      initialMatchScores: players.map(p => p.stats.netTotal),
      seenPrefix: [],
      log: [],
      puzzleId: o.puzzleId || null,
      cryptoVerified: null,
      nextBankerSeat: bankerSeat,
      seq: 0,
      controllerEpoch: 0,
      seenReqIds: [],
      rebuyTotal: 0,
      bankerShortfall: 0,
      dealerCumulativeNet: 0,
      history: [],
      future: []
    };
  }

  function isFiniteNum(v) {
    return typeof v !== 'boolean' && v !== null && v !== '' && Number.isFinite(Number(v));
  }

  function pushLog(state, entry) {
    if (!Array.isArray(state.log)) state.log = [];
    state.log.push(entry);
    if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
  }

  function recordReqId(state, reqId) {
    if (typeof reqId !== 'string' || !reqId) return;
    if (!Array.isArray(state.seenReqIds)) state.seenReqIds = [];
    state.seenReqIds.push(reqId);
    if (state.seenReqIds.length > 200) state.seenReqIds.splice(0, state.seenReqIds.length - 200);
  }

  function bumpControllerEpoch(state) {
    if (!state) return 0;
    state.controllerEpoch = (state.controllerEpoch || 0) + 1;
    state.seq = (state.seq || 0) + 1;
    return state.controllerEpoch;
  }

  function cloneLogEntry(l) {
    const out = Object.assign({}, l);
    if (Array.isArray(l.nets)) out.nets = l.nets.slice();
    if (Array.isArray(l.bets)) out.bets = l.bets.slice();
    return out;
  }

  function cloneSnapshot(state) {
    return {
      rules: Object.assign({}, state.rules),
      seed: state.seed,
      shoe: state.shoe.slice(),
      shoeIndex: state.shoeIndex,
      shoeCount: state.shoeCount,
      reshuffledThisRound: state.reshuffledThisRound,
      seenCards: state.seenCards.slice(),
      roundNo: state.roundNo,
      phase: state.phase,
      players: state.players.map(p => ({
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        aiLevel: p.aiLevel,
        chips: p.chips,
        roundStartChips: p.roundStartChips,
        pendingBet: p.pendingBet,
        bet: p.bet,
        cards: p.cards.slice(),
        done: p.done,
        outcome: p.outcome,
        mult: p.mult,
        roundNet: p.roundNet,
        stats: Object.assign({}, p.stats)
      })),
      bankerSeat: state.bankerSeat,
      dealer: {
        cards: state.dealer.cards.slice(),
        holeHidden: state.dealer.holeHidden,
        result: state.dealer.result ? Object.assign({}, state.dealer.result) : null,
        roundNet: state.dealer.roundNet,
        aiLevel: state.dealer.aiLevel
      },
      activeSeat: state.activeSeat,
      roundDealtLog: state.roundDealtLog.slice(),
      roundActions: state.roundActions.map(a => ({ seat: a.seat, action: a.action })),
      roundBets: state.roundBets.slice(),
      roundStartBankerSeat: state.roundStartBankerSeat,
      initialMatchScores: state.initialMatchScores.slice(),
      seenPrefix: state.seenPrefix.slice(),
      log: state.log.map(cloneLogEntry),
      puzzleId: state.puzzleId,
      cryptoVerified: state.cryptoVerified,
      nextBankerSeat: state.nextBankerSeat,
      rebuyTotal: state.rebuyTotal || 0,
      bankerShortfall: state.bankerShortfall || 0,
      dealerCumulativeNet: state.dealerCumulativeNet || 0
    };
  }

  function restoreSnapshot(state, snap) {
    state.rules = Object.assign({}, snap.rules);
    state.seed = snap.seed;
    state.shoe = snap.shoe.slice();
    state.shoeIndex = snap.shoeIndex;
    state.shoeCount = snap.shoeCount;
    state.reshuffledThisRound = snap.reshuffledThisRound;
    state.seenCards = snap.seenCards.slice();
    state.roundNo = snap.roundNo;
    state.phase = snap.phase;
    state.players = snap.players.map(p => ({
      index: p.index,
      name: p.name,
      isHuman: p.isHuman,
      aiLevel: p.aiLevel,
      chips: p.chips,
      roundStartChips: p.roundStartChips,
      pendingBet: p.pendingBet,
      bet: p.bet,
      cards: p.cards.slice(),
      done: p.done,
      outcome: p.outcome,
      mult: p.mult,
      roundNet: p.roundNet,
      stats: Object.assign({}, p.stats)
    }));
    state.bankerSeat = snap.bankerSeat;
    state.dealer = {
      cards: snap.dealer.cards.slice(),
      holeHidden: snap.dealer.holeHidden,
      result: snap.dealer.result ? Object.assign({}, snap.dealer.result) : null,
      roundNet: snap.dealer.roundNet,
      aiLevel: snap.dealer.aiLevel
    };
    state.activeSeat = snap.activeSeat;
    state.roundDealtLog = snap.roundDealtLog.slice();
    state.roundActions = snap.roundActions.map(a => ({ seat: a.seat, action: a.action }));
    state.roundBets = snap.roundBets.slice();
    state.roundStartBankerSeat = snap.roundStartBankerSeat;
    state.initialMatchScores = snap.initialMatchScores.slice();
    state.seenPrefix = snap.seenPrefix.slice();
    state.log = snap.log.map(cloneLogEntry);
    state.puzzleId = snap.puzzleId;
    state.cryptoVerified = snap.cryptoVerified;
    state.nextBankerSeat = snap.nextBankerSeat;
    state.rebuyTotal = snap.rebuyTotal || 0;
    state.bankerShortfall = snap.bankerShortfall || 0;
    state.dealerCumulativeNet = snap.dealerCumulativeNet || 0;
  }

  function pushUndo(state, skip) {
    if (skip) return;
    state.history.push(cloneSnapshot(state));
    if (state.history.length > 120) state.history.shift();
    state.future = [];
  }

  function canUndo(state) { return state.history.length > 0; }
  function canRedo(state) { return state.future.length > 0; }

  function undo(state) {
    if (!state.history.length) return false;
    state.future.push(cloneSnapshot(state));
    const snap = state.history.pop();
    restoreSnapshot(state, snap);
    // Monotonic seq/epoch on undo so clients never drop rollback snapshots as stale.
    bumpControllerEpoch(state);
    return true;
  }

  function redo(state) {
    if (!state.future.length) return false;
    state.history.push(cloneSnapshot(state));
    const snap = state.future.pop();
    restoreSnapshot(state, snap);
    bumpControllerEpoch(state);
    return true;
  }

  function drawCard(state, revealNow) {
    if (state.shoeIndex >= state.shoe.length) {
      state.shoe = buildShoe(state.rules.decks, cryptoRandomFloat);
      state.shoeIndex = 0;
      state.seenCards = [];
      state.shoeCount++;
      state.reshuffledThisRound = true;
      pushLog(state, { kind: 'shuffle', shoeCount: state.shoeCount });
    }
    const card = stdCard(state.shoe[state.shoeIndex++]);
    state.roundDealtLog.push(card);
    if (revealNow) state.seenCards.push(card);
    return card;
  }

  function maybeReshuffleBeforeRound(state, rngFn) {
    const total = state.rules.decks * 52;
    const cutPoint = Math.floor(total * state.rules.penetration);
    const minNeed = (state.players.length + 1) * 5;
    state.reshuffledThisRound = false;
    if (state.shoeIndex >= cutPoint || (total - state.shoeIndex) < minNeed || state.shoe.length !== total) {
      state.shoe = buildShoe(state.rules.decks, rngFn || cryptoRandomFloat);
      state.shoeIndex = 0;
      state.seenCards = [];
      state.shoeCount++;
      state.reshuffledThisRound = true;
      pushLog(state, { kind: 'shuffle', shoeCount: state.shoeCount });
    }
  }

  function freeRebuy(state, seatIdx, amount) {
    if (!Number.isInteger(seatIdx)) return false;
    const seat = state.players[seatIdx];
    if (!seat) return false;
    if (amount !== undefined && (!isFiniteNum(amount) || Number(amount) <= 0)) return false;
    const target = roundChips(amount !== undefined ? Number(amount) : state.rules.startChips);
    if (seat.chips >= state.rules.minBet || target < state.rules.minBet) return false;
    const delta = roundChips(target - seat.chips);
    seat.chips = target;
    seat.pendingBet = Math.min(state.rules.defaultBet, target);
    state.rebuyTotal = roundChips((state.rebuyTotal || 0) + delta);
    state.seq = (state.seq || 0) + 1;
    pushLog(state, { kind: 'rebuy', roundNo: state.roundNo, seat: seatIdx, amount: target });
    return true;
  }

  function setBet(state, seatIdx, amount) {
    if (state.phase !== 'betting' && state.phase !== 'resolved') return false;
    if (!Number.isInteger(seatIdx) || !isFiniteNum(amount)) return false;
    const seat = state.players[seatIdx];
    if (!seat) return false;
    if (seatIdx === state.bankerSeat) return false;
    if (seat.chips < state.rules.minBet) return false;
    const clamped = Math.max(state.rules.minBet, Math.min(state.rules.maxBet, Math.min(seat.chips, Math.round(Number(amount)))));
    seat.pendingBet = roundChips(clamped);
    state.seq = (state.seq || 0) + 1;
    return true;
  }

  function getActivePlayersOrder(state) {
    const order = [];
    const n = state.players.length;
    if (state.bankerSeat >= 0) {
      // Counter-clockwise starting after banker seat
      for (let k = 1; k < n; k++) order.push((state.bankerSeat + k) % n);
    } else {
      for (let i = 0; i < n; i++) order.push(i);
    }
    return order;
  }

  function isBankerHuman(state) {
    if (state.bankerSeat >= 0 && state.players[state.bankerSeat]) {
      return Boolean(state.players[state.bankerSeat].isHuman);
    }
    return false;
  }

  function dealRound(state, opts) {
    const o = opts || {};
    if (typeof o.reqId === 'string' && o.reqId && Array.isArray(state.seenReqIds) && state.seenReqIds.includes(o.reqId)) {
      return { ok: true, duplicate: true, phase: state.phase };
    }
    if (isFiniteNum(o.seq) && Number(o.seq) < (state.seq || 0)) {
      return { ok: false, stale: true, error: 'stale_seq', phase: state.phase };
    }
    if (isFiniteNum(o.controllerEpoch) && Number(o.controllerEpoch) < (state.controllerEpoch || 0)) {
      return { ok: false, stale: true, error: 'stale_epoch', phase: state.phase };
    }
    if (state.phase !== 'betting' && state.phase !== 'resolved') return { ok: false, error: 'invalid_phase' };

    // Read-only pre-check across all seats BEFORE mutating undo/banker/shoe/chips.
    let nextBanker = state.bankerSeat;
    if (o.bankerSeat !== undefined) {
      nextBanker = Number.isInteger(o.bankerSeat) ? o.bankerSeat : -1;
    } else if (state.roundNo > 0 && state.rules.bankerMode !== 'fixed') {
      nextBanker = state.nextBankerSeat;
    }
    if (state.rules.bankerMode === 'fixed' || state.players.length < 2) nextBanker = -1;
    else if (!Number.isInteger(nextBanker) || nextBanker < 0 || nextBanker >= state.players.length) nextBanker = state.players.length - 1;

    for (let i = 0; i < state.players.length; i++) {
      if (i === nextBanker) continue;
      const p = state.players[i];
      if (p.chips < state.rules.minBet && p.isHuman && !o.autoRebuy) {
        return { ok: false, error: 'insufficient_chips', seat: i };
      }
    }

    if (!o.skipUndo && state.roundNo > 0) pushUndo(state, false);

    state.bankerSeat = nextBanker;
    if (!o.keepShoe) maybeReshuffleBeforeRound(state, o.rng);

    state.roundNo++;
    state.roundStartBankerSeat = state.bankerSeat;
    state.initialMatchScores = state.players.map(p => p.stats.netTotal);
    state.roundDealtLog = [];
    state.roundActions = [];
    state.seenPrefix = state.seenCards.slice();
    state.dealer.cards = [];
    state.dealer.holeHidden = true;
    state.dealer.result = null;
    state.dealer.roundNet = 0;
    state.cryptoVerified = o.cryptoVerified !== undefined ? o.cryptoVerified : null;
    state.puzzleId = o.puzzleId || null;

    // Collect bets for non-banker seats
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      p.cards = [];
      p.done = false;
      p.outcome = null;
      p.mult = 0;
      p.roundNet = 0;
      p.roundStartChips = roundChips(p.chips);
      if (i === state.bankerSeat) {
        p.bet = 0;
        p.done = true;
        continue;
      }
      if (p.chips < state.rules.minBet) {
        const delta = roundChips(state.rules.startChips - p.chips);
        p.chips = state.rules.startChips;
        p.roundStartChips = state.rules.startChips;
        state.rebuyTotal = roundChips((state.rebuyTotal || 0) + delta);
        pushLog(state, { kind: 'rebuy', roundNo: state.roundNo, seat: i, amount: state.rules.startChips });
      }
      const rawChosen = o.bets && o.bets[i] !== undefined ? o.bets[i] : p.pendingBet;
      const chosen = isFiniteNum(rawChosen) ? Number(rawChosen) : (isFiniteNum(p.pendingBet) ? Number(p.pendingBet) : state.rules.defaultBet);
      const bet = roundChips(Math.max(state.rules.minBet, Math.min(state.rules.maxBet, Math.min(p.chips, chosen))));
      p.pendingBet = bet;
      p.bet = bet;
      p.chips = roundChips(p.chips - bet);
    }
    state.roundBets = state.players.map(p => p.bet);
    pushLog(state, { kind: 'round_start', roundNo: state.roundNo, bankerSeat: state.bankerSeat, bets: state.roundBets.slice() });

    // Classic Taiwan Ten and a Half initial deal: 1 FACE-DOWN hole card each (players then banker)
    const order = getActivePlayersOrder(state);
    for (const s of order) {
      state.players[s].cards.push(drawCard(state, false));
    }
    const bankerHole = drawCard(state, false);
    state.dealer.cards.push(bankerHole);
    if (state.bankerSeat >= 0) state.players[state.bankerSeat].cards.push(bankerHole);

    state.phase = 'playing';
    state.activeSeat = order[0] !== undefined ? order[0] : -1;
    state.seq = (state.seq || 0) + 1;
    recordReqId(state, o.reqId);
    advanceToNextPlayableSeat(state);
    return { ok: true, phase: state.phase };
  }

  function revealCardInSeen(state, card) {
    if (card === null || card === undefined || card < 0) return;
    // Note: in a 2-deck shoe, the same card ID could appear twice, so track carefully when calling once per reveal
    state.seenCards.push(stdCard(card));
  }

  function revealDealerHole(state) {
    if (!state.dealer.holeHidden) return;
    state.dealer.holeHidden = false;
    if (state.dealer.cards.length >= 1) revealCardInSeen(state, state.dealer.cards[0]);
  }

  function revealAllHoles(state) {
    for (let s = 0; s < state.players.length; s++) {
      if (s === state.bankerSeat) continue;
      if (state.players[s].cards.length >= 1) {
        revealCardInSeen(state, state.players[s].cards[0]);
      }
    }
    revealDealerHole(state);
  }

  function advanceToNextPlayableSeat(state) {
    const order = getActivePlayersOrder(state);
    let idx = order.indexOf(state.activeSeat);
    if (idx < 0) idx = 0;
    while (idx < order.length) {
      const s = order[idx];
      const p = state.players[s];
      const ev = evalHand(p.cards, state.rules);
      if (!p.done && !ev.isBust && ev.count < 5 && ev.halfPoints < TARGET_HALF) {
        state.activeSeat = s;
        return true;
      }
      p.done = true;
      idx++;
    }
    // All non-banker seats done -> transition to Banker Turn
    return startBankerTurn(state);
  }

  function startBankerTurn(state) {
    state.phase = 'banker_turn';
    state.activeSeat = state.bankerSeat; // -1 for AI fixed dealer, or rotating seat index
    revealDealerHole(state);

    const anyLive = state.players.some((p, s) => {
      if (s === state.bankerSeat) return false;
      return !evalHand(p.cards, state.rules).isBust;
    });
    if (!anyLive) {
      // Everyone busted — banker auto-stands & collects!
      settleRound(state);
      return false;
    }

    // If dealer already has 2-card natural 10.5 and dealerNaturalInstant, settle immediately
    const dEv = evalHand(state.dealer.cards, state.rules);
    if (dEv.isBust || dEv.count >= 5 || dEv.halfPoints >= TARGET_HALF) {
      settleRound(state);
      return false;
    }
    return true;
  }

  function settleRound(state) {
    revealAllHoles(state);
    const dEval = evalHand(state.dealer.cards, state.rules);
    state.dealer.result = dEval;
    const bs = state.bankerSeat;
    let bankerActualNet = 0;
    let bestChallenger = -1;
    let bestChallengerTier = 0;
    let bestChallengerHalf = 0;

    for (let s = 0; s < state.players.length; s++) {
      if (s === bs) continue;
      const p = state.players[s];
      p.done = true;
      const pEval = evalHand(p.cards, state.rules);
      const cmp = compareHands(pEval, dEval, state.rules);
      let net = 0;
      let returnAmt = 0;

      if (cmp.mult > 0) {
        net = roundChips(p.bet * cmp.mult);
        returnAmt = roundChips(p.bet + net);
        // Track highest special winner for winner_takes banker rotation
        const qualifiedSpecial = pEval.tier >= 2 || pEval.halfPoints === TARGET_HALF;
        if (qualifiedSpecial && (pEval.tier > bestChallengerTier || (pEval.tier === bestChallengerTier && pEval.halfPoints > bestChallengerHalf))) {
          bestChallenger = s;
          bestChallengerTier = pEval.tier;
          bestChallengerHalf = pEval.halfPoints;
        }
      } else if (cmp.mult === 0) {
        net = 0;
        returnAmt = p.bet;
      } else {
        // Player loses |cmp.mult| * bet; bet was already deducted at deal time.
        const totalLoss = roundChips(p.bet * Math.abs(cmp.mult));
        const extraNeed = roundChips(Math.max(0, totalLoss - p.bet));
        const extraCharged = roundChips(Math.min(p.chips, extraNeed));
        p.chips = roundChips(p.chips - extraCharged);
        net = roundChips(-(p.bet + extraCharged));
        returnAmt = 0;
      }

      if (returnAmt > 0) p.chips = roundChips(p.chips + returnAmt);
      p.outcome = cmp.outcome;
      p.mult = cmp.mult;
      p.roundNet = normZero(net);
      bankerActualNet = roundChips(bankerActualNet - net);

      p.stats.hands++;
      if (net > 0) p.stats.wins++;
      else if (net < 0) p.stats.losses++;
      else p.stats.pushes++;
      if (pEval.tier >= 2 && net > 0) p.stats.specials++;
      p.stats.netTotal = normZero(roundChips(p.stats.netTotal + p.roundNet));
    }

    bankerActualNet = normZero(bankerActualNet);
    state.dealer.roundNet = bankerActualNet;
    if (bs >= 0 && state.players[bs]) {
      const bp = state.players[bs];
      bp.done = true;
      bp.outcome = 'banker';
      bp.mult = 0;
      bp.roundNet = bankerActualNet;
      const nextBankerChips = roundChips(bp.chips + bankerActualNet);
      if (nextBankerChips < 0) {
        state.bankerShortfall = roundChips((state.bankerShortfall || 0) + (-nextBankerChips));
        bp.chips = 0;
      } else {
        bp.chips = nextBankerChips;
      }
      bp.stats.hands++;
      if (bankerActualNet > 0) bp.stats.wins++;
      else if (bankerActualNet < 0) bp.stats.losses++;
      else bp.stats.pushes++;
      if (dEval.tier >= 2 && bankerActualNet > 0) bp.stats.specials++;
      bp.stats.netTotal = normZero(roundChips(bp.stats.netTotal + bankerActualNet));
    } else {
      state.dealerCumulativeNet = normZero(roundChips((state.dealerCumulativeNet || 0) + bankerActualNet));
    }

    // Decide next banker seat for rotate / winner_takes
    if (state.rules.bankerMode === 'rotate') {
      state.nextBankerSeat = (bs + 1) % state.players.length;
    } else if (state.rules.bankerMode === 'winner_takes') {
      state.nextBankerSeat = bestChallenger >= 0 ? bestChallenger : bs;
    } else {
      state.nextBankerSeat = -1;
    }

    state.phase = 'resolved';
    state.activeSeat = -1;
    pushLog(state, {
      kind: 'settle',
      roundNo: state.roundNo,
      dealerHalf: dEval.halfPoints,
      dealerKind: dEval.kind,
      dealerBust: dEval.isBust,
      dealerNet: bankerActualNet,
      nets: state.players.map(p => p.roundNet)
    });
  }

  function getLegalActions(state) {
    if (state.phase === 'betting' || state.phase === 'resolved') {
      const checkSeat = state.players.findIndex((p, i) => i !== state.bankerSeat && p.isHuman);
      if (checkSeat >= 0 && state.players[checkSeat].chips < state.rules.minBet) return ['rebuy'];
      return ['deal'];
    }
    if (state.phase === 'playing') {
      const p = state.players[state.activeSeat];
      if (!p || p.done) return [];
      const ev = evalHand(p.cards, state.rules);
      if (ev.isBust || ev.count >= 5 || ev.halfPoints >= TARGET_HALF) return [];
      return ['hit', 'stand'];
    }
    if (state.phase === 'banker_turn') {
      const dEv = evalHand(state.dealer.cards, state.rules);
      if (dEv.isBust || dEv.count >= 5 || dEv.halfPoints >= TARGET_HALF) return [];
      return ['hit', 'stand'];
    }
    return [];
  }

  function applyAction(state, action, opts) {
    const o = opts || {};
    // Guard idempotency / packet order / controller epoch BEFORE phase checks.
    if (typeof o.reqId === 'string' && o.reqId && Array.isArray(state.seenReqIds) && state.seenReqIds.includes(o.reqId)) {
      return { ok: true, duplicate: true, phase: state.phase };
    }
    if (isFiniteNum(o.seq) && Number(o.seq) < (state.seq || 0)) {
      return { ok: false, stale: true, error: 'stale_seq', phase: state.phase };
    }
    if (isFiniteNum(o.controllerEpoch) && Number(o.controllerEpoch) < (state.controllerEpoch || 0)) {
      return { ok: false, stale: true, error: 'stale_epoch', phase: state.phase };
    }
    if (isFiniteNum(o.expectedRoundNo) && Number(o.expectedRoundNo) !== state.roundNo) {
      return { ok: false, stale: true, error: 'stale_round', phase: state.phase };
    }
    if (typeof o.expectedPhase === 'string' && o.expectedPhase !== state.phase) {
      return { ok: false, stale: true, error: 'stale_phase', phase: state.phase };
    }
    if (Number.isInteger(o.expectedSeat) && o.expectedSeat !== state.activeSeat) {
      return { ok: false, stale: true, error: 'stale_seat', phase: state.phase };
    }

    const legal = getLegalActions(state);
    if (!legal.includes(action)) return { ok: false, error: 'illegal_action', action, legal };

    if (!o.skipUndo) pushUndo(state, false);

    if (state.phase === 'playing') {
      const s = state.activeSeat;
      const p = state.players[s];
      if (action === 'hit') {
        const c = drawCard(state, true); // Hit cards are ALWAYS face-up!
        p.cards.push(c);
        const ev = evalHand(p.cards, state.rules);
        state.roundActions.push({ seat: s, action: 'H' });
        pushLog(state, { kind: 'action', roundNo: state.roundNo, seat: s, action: 'hit', card: c, halfPoints: ev.halfPoints, cardCount: ev.count });
        if (ev.isBust || ev.count >= 5 || ev.halfPoints >= TARGET_HALF) p.done = true;
      } else if (action === 'stand') {
        p.done = true;
        const ev = evalHand(p.cards, state.rules);
        state.roundActions.push({ seat: s, action: 'S' });
        pushLog(state, { kind: 'action', roundNo: state.roundNo, seat: s, action: 'stand', halfPoints: ev.halfPoints, cardCount: ev.count });
      }
      state.seq = (state.seq || 0) + 1;
      recordReqId(state, o.reqId);
      advanceToNextPlayableSeat(state);
      return { ok: true, phase: state.phase };
    }

    if (state.phase === 'banker_turn') {
      const seatMark = state.bankerSeat >= 0 ? state.bankerSeat : -1;
      if (action === 'hit') {
        const c = drawCard(state, true);
        state.dealer.cards.push(c);
        if (state.bankerSeat >= 0) state.players[state.bankerSeat].cards.push(c);
        const dEv = evalHand(state.dealer.cards, state.rules);
        state.roundActions.push({ seat: seatMark, action: 'BH' });
        pushLog(state, { kind: 'banker_hit', roundNo: state.roundNo, card: c, halfPoints: dEv.halfPoints, cardCount: dEv.count });
        if (dEv.isBust || dEv.count >= 5 || dEv.halfPoints >= TARGET_HALF) {
          settleRound(state);
        }
      } else if (action === 'stand') {
        const dEv = evalHand(state.dealer.cards, state.rules);
        state.roundActions.push({ seat: seatMark, action: 'BS' });
        pushLog(state, { kind: 'banker_stand', roundNo: state.roundNo, halfPoints: dEv.halfPoints, cardCount: dEv.count });
        settleRound(state);
      }
      state.seq = (state.seq || 0) + 1;
      recordReqId(state, o.reqId);
      return { ok: true, phase: state.phase };
    }

    return { ok: false, error: 'unsupported_phase' };
  }

  function sanitizeLogForPlayer(state, viewerSeat) {
    const raw = Array.isArray(state.log) ? state.log.slice(-80) : [];
    const isResolved = state.phase === 'resolved';
    return raw.map(entry => {
      const out = cloneLogEntry(entry);
      if (out.kind === 'action' && !isResolved) {
        const sameOrUnknownRound = out.roundNo === undefined || out.roundNo === state.roundNo;
        if (sameOrUnknownRound && out.seat !== viewerSeat) {
          out.halfPoints = null;
        }
      }
      return out;
    });
  }

  function sanitizeStateForPlayer(state, viewerSeat, opts) {
    const safeViewer = Number.isInteger(viewerSeat) ? viewerSeat : null;
    const vs = getVisibleState(state, safeViewer, opts);
    return Object.assign({}, vs, {
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      log: sanitizeLogForPlayer(state, safeViewer)
    });
  }

  // Strictly zero-peek view for AI, Eval, Spectators, and Pass & Play privacy
  function getVisibleState(state, viewerSeat, opts) {
    const o = opts || {};
    const fairStrict = Boolean(o.fairStrict);
    const isResolved = state.phase === 'resolved';
    const isBankerTurn = state.phase === 'banker_turn';
    const viewerIsBanker = isBankerTurn && (
      (state.bankerSeat >= 0 && viewerSeat === state.bankerSeat) ||
      (state.bankerSeat === -1 && (viewerSeat === -1 || viewerSeat === null || viewerSeat === undefined))
    );

    const dealerCardsMasked = state.dealer.cards.map((c, idx) => {
      if (idx === 0 && state.dealer.holeHidden && !isResolved && !viewerIsBanker) return null;
      return c;
    });
    const dealerVisible = dealerCardsMasked.filter(c => c !== null);

    // Collect viewer's known cards for exact card tracking / DP (public seenCards + viewer's own unrevealed hole card!)
    const knownForStats = state.seenCards.slice();
    if (!isResolved) {
      if (Number.isInteger(viewerSeat) && viewerSeat >= 0 && state.players[viewerSeat]) {
        const vp = state.players[viewerSeat];
        if (vp.cards.length > 0 && !(viewerSeat === state.bankerSeat && !state.dealer.holeHidden)) {
          knownForStats.push(vp.cards[0]);
        }
      } else if (viewerIsBanker && state.dealer.holeHidden && state.dealer.cards.length > 0) {
        knownForStats.push(state.dealer.cards[0]);
      }
    }
    const shoeStats = computeShoeStats(knownForStats, state.rules.decks);

    const showAllHoles = !fairStrict && state.rules.allFaceUp && state.players.length > 1;
    const playersView = state.players.map((p, idx) => {
      const isSelf = idx === viewerSeat;
      const isBanker = idx === state.bankerSeat;
      const holeVisible = isResolved || isSelf || (isBanker && !state.dealer.holeHidden) || (showAllHoles && !isBanker);
      const maskedCards = p.cards.map((c, ci) => (ci === 0 && !holeVisible ? null : c));
      const knownUpcards = p.cards.slice(1);
      return {
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        aiLevel: p.aiLevel,
        isBanker,
        chips: p.chips,
        pendingBet: p.pendingBet,
        bet: p.bet,
        cards: maskedCards,
        cardCount: p.cards.length,
        upcards: knownUpcards,
        holeRevealed: holeVisible,
        done: p.done,
        outcome: p.outcome,
        mult: p.mult,
        roundNet: p.roundNet,
        stats: Object.assign({}, p.stats),
        eval: holeVisible ? evalHand(p.cards, state.rules) : null,
        publicEval: evalHand(knownUpcards, state.rules)
      };
    });

    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      roundNo: state.roundNo,
      bankerSeat: state.bankerSeat,
      nextBankerSeat: state.nextBankerSeat,
      shoeCount: state.shoeCount,
      reshuffledThisRound: state.reshuffledThisRound,
      shoeStats,
      seenCards: state.seenCards.slice(),
      knownCards: knownForStats,
      dealer: {
        cards: dealerCardsMasked,
        visibleCards: dealerVisible,
        holeHidden: state.dealer.holeHidden && !isResolved && !viewerIsBanker,
        cardCount: state.dealer.cards.length,
        eval: (isResolved || !state.dealer.holeHidden || viewerIsBanker) ? evalHand(state.dealer.cards, state.rules) : null,
        publicEval: evalHand(state.dealer.cards.slice(1), state.rules),
        result: isResolved && state.dealer.result ? Object.assign({}, state.dealer.result) : null,
        roundNet: isResolved ? state.dealer.roundNet : 0
      },
      activeSeat: state.activeSeat,
      legalActions: getLegalActions(state),
      players: playersView,
      puzzleId: state.puzzleId,
      cryptoVerified: state.cryptoVerified
    };
  }

  // Export/Import TENHALF-RECORD v1
  function exportRecord(state) {
    const lines = [
      'TENHALF-RECORD v1',
      'RULES: ' + encodeRulesCode(state.rules),
      'ROUND: ' + state.roundNo,
      'BANKER_SEAT: ' + state.roundStartBankerSeat,
      'INITIAL_SCORES: ' + state.initialMatchScores.join(','),
      'BETS: ' + state.roundBets.join(','),
      'SEEN_PREFIX: ' + state.seenPrefix.join(','),
      'DEALT: ' + state.roundDealtLog.join(','),
      'ACTIONS: ' + state.roundActions.map(a => (a.seat >= 0 ? 'S' + a.seat : 'D') + ':' + a.action).join(',')
    ];
    if (state.puzzleId) lines.push('PUZZLE: ' + state.puzzleId);
    return lines.join('\n');
  }

  function importRecord(text) {
    if (typeof text !== 'string') return { ok: false, error: 'empty' };
    const lines = text.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('TENHALF-RECORD v1')) {
      return { ok: false, error: 'bad_header' };
    }
    let rules = normalizeRules(DEFAULT_RULES);
    let bankerSeat = -1;
    let initialScores = null;
    let bets = null;
    let seenPrefix = [];
    let dealt = [];
    let actions = [];
    let puzzleId = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('RULES:')) rules = decodeRulesCode(line.slice(6).trim());
      else if (line.startsWith('BANKER_SEAT:')) {
        const rawSeat = Number(line.slice(12).trim());
        bankerSeat = Number.isInteger(rawSeat) ? rawSeat : -1;
      }
      else if (line.startsWith('INITIAL_SCORES:')) {
        const raw = line.slice(15).trim();
        if (raw) initialScores = raw.split(',').map(Number).filter(n => Number.isFinite(n));
      } else if (line.startsWith('BETS:')) {
        const raw = line.slice(5).trim();
        if (raw) bets = raw.split(',').map(Number).filter(n => Number.isFinite(n) && n >= 0);
      } else if (line.startsWith('SEEN_PREFIX:')) {
        const raw = line.slice(12).trim();
        if (raw) seenPrefix = raw.split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 51);
      } else if (line.startsWith('DEALT:')) {
        const raw = line.slice(6).trim();
        if (raw) dealt = raw.split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 51);
      } else if (line.startsWith('ACTIONS:')) {
        const raw = line.slice(8).trim();
        if (raw) {
          actions = raw.split(',').map(tok => {
            const m = tok.match(/^(D|S\d+):(H|S|BH|BS)$/);
            if (!m) return null;
            const act = (m[2] === 'H' || m[2] === 'BH') ? 'hit' : 'stand';
            return { seat: m[1] === 'D' ? -1 : Number(m[1].slice(1)), action: act };
          }).filter(Boolean);
        }
      } else if (line.startsWith('PUZZLE:')) {
        puzzleId = line.slice(7).trim() || null;
      }
    }

    const minNeed = rules.bankerMode === 'fixed' ? rules.playerCount + 1 : rules.playerCount;
    if (dealt.length < minNeed) return { ok: false, error: 'bad_dealt' };

    const fullShoe = dealt.slice();
    const targetLen = rules.decks * 52;
    let pad = 0;
    while (fullShoe.length < targetLen) {
      fullShoe.push(pad % 52);
      pad++;
    }
    const g = createGame({ rules, shoe: fullShoe, bankerSeat, puzzleId });
    g.seenCards = seenPrefix.slice();
    if (Array.isArray(initialScores)) {
      g.players.forEach((p, idx) => {
        if (initialScores[idx] !== undefined) p.stats.netTotal = normZero(initialScores[idx]);
      });
    }
    for (const p of g.players) {
      p.chips = Math.max(rules.startChips, ((bets && bets[p.index]) || rules.defaultBet) * 10);
    }
    dealRound(g, {
      keepShoe: true,
      bankerSeat: rules.bankerMode === 'fixed' ? -1 : bankerSeat,
      bets: bets || undefined,
      skipUndo: true,
      puzzleId
    });
    for (const step of actions) {
      const res = applyAction(g, step.action, { skipUndo: true });
      if (!res.ok) return { ok: false, error: 'replay_failed:' + step.action };
    }
    return { ok: true, state: g };
  }

  // Build valid non-duplicate deck for a puzzle
  function buildPuzzleDeck(usedCards, decks, seed) {
    const d = Number(decks) === 2 ? 2 : 1;
    const counts = new Array(52).fill(d);
    for (const c of usedCards) {
      const sc = stdCard(c);
      if (counts[sc] <= 0) throw new Error('Duplicate card in puzzle: ' + sc + ' (' + cardText(sc) + ')');
      counts[sc]--;
    }
    const pool = [];
    for (let c = 0; c < 52; c++) {
      for (let k = 0; k < counts[c]; k++) pool.push(c);
    }
    const rng = mulberry32(seed || 20261226);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool;
  }

  // 10 Classic Taiwan Ten and a Half Puzzles (strictly unique card IDs!)
  // Card IDs reminder: suit 0=♣(0..12), 1=♦(13..25), 2=♥(26..38), 3=♠(39..51)
  // Face: 0=A, 1=2, 2=3, 3=4, 4=5, 5=6, 6=7, 7=8, 8=9, 9=10, 10=J, 11=Q, 12=K
  const PUZZLES = Object.freeze([
    {
      id: 'p1-four-court',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 10, preHits: [23, 36, 49], dealerHole: 18, // ♣J ♦J ♥J ♠J (2.0 pts, 4/5 court!) vs ♦6
      seenPrefix: [],
      bestAction: 'hit'
    },
    {
      id: 'p2-four-card-95-rich',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 3, preHits: [16, 39, 10], dealerHole: 17, // ♣4(3)+♦4(16)+♠A(39)+♣J(10) = 9.5 vs ♦5
      seenPrefix: [5, 6, 7, 8, 9, 18, 19, 20, 21, 22, 31, 32, 33, 34, 35],
      bestAction: 'hit'
    },
    {
      id: 'p3-four-card-95-dry',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 3, preHits: [16, 39, 10], dealerHole: 19, // ♣4+♦4+♠A+♣J = 9.5
      // 11 remaining courts seen (only 12 total in 1 deck; 1 already in hand!) + 3 Aces seen!
      seenPrefix: [11, 12, 23, 24, 25, 36, 37, 38, 49, 50, 51, 0, 13, 26],
      bestAction: 'stand'
    },
    {
      id: 'p4-three-card-6',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 1, preHits: [15, 0], dealerHole: 18, // ♣2+♦3+♣A = 6.0 (3/5 cards -> HIT chases 過五關!)
      seenPrefix: [],
      bestAction: 'hit'
    },
    {
      id: 'p5-two-card-6',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 2, preHits: [15], dealerHole: 18, // ♣3+♦3 = 6.0 (2/5 cards -> bust risk > dealer bust benefit!)
      seenPrefix: [],
      bestAction: 'stand'
    },
    {
      id: 'p6-two-card-10',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 4, preHits: [17], dealerHole: 18, // ♣5+♦5 = 10.0 (only J/Q/K safe!)
      seenPrefix: [],
      bestAction: 'stand'
    },
    {
      id: 'p7-king-ten-half-shot',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 1, preHits: [2, 16, 26], dealerHole: 18, // ♣2+♣3+♦4+♥A = 10.0 (4/5 cards!)
      seenPrefix: [4, 5, 6, 7, 8, 9, 13, 14, 15, 17, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48],
      bestAction: 'hit'
    },
    {
      id: 'p8-four-card-85-5x3',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 3, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 1, preHits: [14, 29, 10], dealerHole: 18, // ♣2+♦2+♥4+♣J = 8.5 (4/5 cards, 5-card ×3 -> HIT!)
      seenPrefix: [],
      bestAction: 'hit'
    },
    {
      id: 'p9-two-card-7-stop',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      rules: { decks: 1, tieRule: 'dealer_win', fiveCardMult: 2, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 2, preHits: [16], dealerHole: 18, // ♣3+♦4 = 7.0 (2/5 cards -> STAND beats chasing 7.5!)
      seenPrefix: [],
      bestAction: 'stand'
    },
    {
      id: 'p10-four-card-8-chase',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      rules: { decks: 1, tieRule: 'push', fiveCardMult: 3, fiveCourt: true, kingTenHalf: true, dealerRule: 'min75' },
      playerHole: 1, preHits: [14, 28, 0], dealerHole: 18, // ♣2+♦2+♥3+♣A = 8.0 (4/5 cards, 5-card ×3!)
      seenPrefix: [],
      bestAction: 'hit'
    }
  ]);

  function createPuzzleState(puzzleId, baseSeed) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    // Fix p2 exact hole/preHits (4+4+1+0.5 = 9.5) via card IDs: 3(♣4),16(♦4),39(♠A),10(♣J)
    const pHole = pz.id === 'p2-four-card-95-rich' ? 3 : pz.playerHole;
    const pHits = pz.id === 'p2-four-card-95-rich' ? [16, 39, 10] : pz.preHits.slice();
    const rules = normalizeRules(Object.assign({}, DEFAULT_RULES, pz.rules, { playerCount: 1, bankerMode: 'fixed' }));
    const prefix = Array.isArray(pz.seenPrefix) ? pz.seenPrefix.slice() : [];
    const dealt = [pHole, pz.dealerHole].concat(pHits);
    const usedAll = dealt.concat(prefix);
    const tail = buildPuzzleDeck(usedAll, rules.decks, baseSeed || 20261226);
    const shoe = dealt.concat(tail);
    const g = createGame({ rules, shoe, puzzleId: pz.id });
    g.seenCards = prefix.slice();
    dealRound(g, { keepShoe: true, bets: [rules.defaultBet], skipUndo: true, puzzleId: pz.id });
    for (let i = 0; i < pHits.length; i++) {
      applyAction(g, 'hit', { skipUndo: true });
    }
    g.history = [];
    g.future = [];
    return g;
  }

  const api = {
    RANK_LABELS,
    SUIT_SYMBOLS,
    VALID_DECKS,
    TARGET_HALF,
    DEFAULT_RULES,
    RULE_PRESETS,
    PUZZLES,
    normZero,
    roundChips,
    stdCard,
    rankOf,
    suitOf,
    isCourt,
    cardHalfPts,
    rankBucket,
    bucketHalfPts,
    fmtHalf,
    cardText,
    mulberry32,
    normalizeRules,
    encodeRulesCode,
    decodeRulesCode,
    rulesSummaryTag,
    buildShoe,
    evalHand,
    compareHands,
    computeShoeStats,
    createGame,
    createSeat,
    cloneSnapshot,
    restoreSnapshot,
    canUndo,
    canRedo,
    undo,
    redo,
    freeRebuy,
    setBet,
    getActivePlayersOrder,
    isBankerHuman,
    dealRound,
    getLegalActions,
    applyAction,
    bumpControllerEpoch,
    getVisibleState,
    sanitizeStateForPlayer,
    sanitizeLogForPlayer,
    exportRecord,
    importRecord,
    buildPuzzleDeck,
    createPuzzleState
  };

  root.TenHalfCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
