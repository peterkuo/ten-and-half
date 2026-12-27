/*
 * Ten and a Half Classic (十點半) UI & Controller (Poker Family #26).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const Core = window.TenHalfCore;
  const AI = window.TenHalfAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.TenHalfP2P || null;
  const Locales = window.TenHalfLocales;
  const STORAGE_KEY = 'ten-and-half:state:v1';
  const SCHEMA_VERSION = 1;

  // Safe browser storage wrapper (prevents private-mode / quota crash)
  function getBrowserStore() {
    try { return window['local' + 'Storage'] || null; } catch { return null; }
  }

  function safeReadStorage() {
    try {
      const store = getBrowserStore();
      if (!store) return null;
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function safeWriteStorage(data) {
    try {
      const store = getBrowserStore();
      if (!store) return;
      store.setItem(STORAGE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VERSION }, data)));
    } catch { /* ignore storage failure */ }
  }

  function safeRemoveStorage() {
    try {
      const store = getBrowserStore();
      if (store) store.removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
  }

  const saved = safeReadStorage() || {};
  const appState = {
    langPref: saved.langPref || 'auto',
    lang: 'en',
    felt: saved.felt || 'pine',
    shellTheme: saved.shellTheme || 'warm',
    shellCustomColor: typeof saved.shellCustomColor === 'string' ? saved.shellCustomColor : '#e6dfd3',
    sideWidth: Math.max(300, Math.min(640, Math.round(Number(saved.sideWidth) || 344))),
    fourColor: Boolean(saved.fourColor),
    aiLevel: Math.max(1, Math.min(6, Number(saved.aiLevel) || 5)),
    mode: 'solo', // 'solo' | 'local' | 'p2p' | 'spectate' | 'puzzle'
    evalOn: false,
    assistPolicy: ['off', 'all', 'seat0'].includes(saved.assistPolicy) ? saved.assistPolicy : 'all', // 'off' | 'all' | 'seat0'
    activeTab: 'table',
    sideTab: 'tracker',
    betSeat: 0,
    rules: Core.normalizeRules(saved.rules || Core.DEFAULT_RULES),
    seatsConfig: Array.isArray(saved.seatsConfig) ? saved.seatsConfig : [
      { isHuman: true, aiLevel: 5 },
      { isHuman: false, aiLevel: 4 },
      { isHuman: false, aiLevel: 5 },
      { isHuman: false, aiLevel: 6 }
    ],
    soloScores: saved.soloScores || { hands: 0, wins: 0, losses: 0, pushes: 0, specials: 0, net: 0 },
    multiScores: saved.multiScores || { hands: 0, wins: 0, losses: 0, pushes: 0, specials: 0, net: 0 },
    game: null,
    aiTimer: null,
    curtainSeat: null,
    curtainClearedKey: '',
    resultDismissedRound: -1,
    transport: null,
    roomCode: '',
    isHost: false,
    mySeat: 0,
    p2pPeers: [],
    p2pSeatMap: new Map(),
    p2pSyncedSeq: -1,
    p2pSyncedRound: -1,
    p2pSession: null,
    p2pLastProof: null,
    toastTimer: null,
    pendingUndoReq: null,
    pendingReqSeq: 0,
    lastRecordedRoundKey: '',
    remoteState: null,
    puzzleChecked: false,
    puzzleOutcome: null,
    draftMode: 'solo'
  };

  function el(id) { return document.getElementById(id); }

  function t(key, vars) {
    const dict = Locales.messages[appState.lang] || Locales.messages.en;
    let s = dict[key] !== undefined ? dict[key] : (Locales.messages.en[key] ?? '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }

  function showToast(msg) {
    const toast = el('appToast');
    if (!toast) return;
    toast.textContent = msg;
    if (appState.toastTimer) clearTimeout(appState.toastTimer);
    try {
      if (typeof toast.showPopover === 'function') {
        if (!toast.matches(':popover-open')) toast.showPopover();
      } else {
        toast.hidden = false;
      }
    } catch {
      toast.hidden = false;
    }
    appState.toastTimer = setTimeout(() => {
      try {
        if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) toast.hidePopover();
        else toast.hidden = true;
      } catch { toast.hidden = true; }
    }, 1900);
  }

  function renderBoldText(node, text) {
    node.replaceChildren();
    const parts = String(text || '').split('**');
    parts.forEach((seg, idx) => {
      if (!seg) return;
      if (idx % 2 === 1) {
        const strong = document.createElement('strong');
        strong.textContent = seg;
        node.appendChild(strong);
      } else {
        node.appendChild(document.createTextNode(seg));
      }
    });
  }

  function persistPrefs() {
    safeWriteStorage({
      langPref: appState.langPref,
      felt: appState.felt,
      shellTheme: appState.shellTheme,
      shellCustomColor: appState.shellCustomColor,
      sideWidth: appState.sideWidth,
      fourColor: appState.fourColor,
      aiLevel: appState.aiLevel,
      assistPolicy: appState.assistPolicy,
      rules: appState.rules,
      seatsConfig: appState.seatsConfig,
      soloScores: appState.soloScores,
      multiScores: appState.multiScores
    });
  }

  function formatRuleShortTag(rules) {
    const r = Core.normalizeRules(rules);
    const parts = [
      t('ruleTagDecks', { n: r.decks }),
      r.tieRule === 'push' ? t('ruleTagTiePush') : t('ruleTagTieBanker'),
      t('ruleTagFive', { m: r.fiveCardMult })
    ];
    if (r.bankerMode === 'rotate') parts.push(t('ruleTagRotate'));
    else if (r.bankerMode === 'winner_takes') parts.push(t('ruleTagWinner'));
    return parts.join(' · ');
  }

  function getBetTargetSeat(vs) {
    if (!vs || !Array.isArray(vs.players) || !vs.players.length) return -1;
    if (appState.mode === 'spectate') return -1;
    if (appState.mode === 'p2p' && !appState.isHost) {
      const me = vs.players[appState.mySeat];
      return (me && !me.isBanker) ? me.index : -1;
    }
    const cur = vs.players[appState.betSeat];
    if (cur && cur.isHuman && !cur.isBanker) return cur.index;
    const first = vs.players.find(p => p.isHuman && !p.isBanker);
    if (first) {
      appState.betSeat = first.index;
      return first.index;
    }
    return -1;
  }

  function isMultiplayer() {
    if (appState.mode === 'p2p' || appState.mode === 'spectate') return true;
    if (!appState.game) return false;
    return appState.game.players.filter(p => p.isHuman).length >= 2;
  }

  function getActiveGame() {
    return appState.game;
  }

  function getViewerSeat() {
    const g = appState.game;
    if (!g) return 0;
    if (appState.mode === 'spectate') return null;
    if (appState.mode === 'p2p' && !appState.isHost) return appState.mySeat;
    if (appState.mode === 'local') {
      if (g.phase === 'banker_turn' && g.bankerSeat >= 0 && g.players[g.bankerSeat].isHuman) {
        return g.bankerSeat;
      }
      if (g.phase === 'playing' && g.activeSeat >= 0 && g.players[g.activeSeat] && g.players[g.activeSeat].isHuman) {
        return g.activeSeat;
      }
    }
    return 0;
  }

  function canSeatUseEval(seatIdx) {
    if (!appState.evalOn) return false;
    if (appState.mode === 'solo' || appState.mode === 'puzzle') return true;
    if (appState.assistPolicy === 'off') return false;
    if (appState.assistPolicy === 'seat0') return seatIdx === 0;
    return true;
  }

  function seatDisplayName(seat) {
    if (!seat) return '';
    const n = seat.index + 1;
    if (appState.mode === 'solo' || appState.mode === 'puzzle') {
      if (seat.index === 0 && seat.isHuman) return t('seatPosYou', { n });
      return t('seatPosAi', { n });
    }
    if (appState.mode === 'p2p' && seat.index === appState.mySeat) {
      return t('seatPosYou', { n });
    }
    return seat.isHuman ? t('seatPosPlayer', { n }) : t('seatPosAi', { n });
  }

  function fmtNet(v) {
    const n = Core.normZero(Core.roundChips(v));
    if (n > 0) return '+' + n;
    return String(n);
  }

  function outcomeLabel(outcome) {
    switch (outcome) {
      case 'win': return t('outWin');
      case 'lose': return t('outLose');
      case 'bust': return t('outBust');
      case 'push': return t('outPush');
      case 'tie_lose': return t('outTieLose');
      case 'natural_ten_half': return t('outNatural');
      case 'five_card': return t('outFiveCard');
      case 'five_ten_half': return t('outFiveTenHalf');
      case 'five_court': return t('outFiveCourt');
      case 'banker': return t('outBanker');
      default: return '';
    }
  }

  function applyLanguage() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    let chosen = 'en';
    if (urlLang && Locales.normalizeTag(urlLang)) {
      chosen = Locales.normalizeTag(urlLang);
    } else if (appState.langPref && appState.langPref !== 'auto' && Locales.messages[appState.langPref]) {
      chosen = appState.langPref;
    } else {
      chosen = Locales.detectLanguage(navigator.languages, navigator.language);
    }
    appState.lang = chosen;
    document.documentElement.lang = chosen;
    document.documentElement.dir = chosen === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (k.startsWith('help') && k !== 'help') renderBoldText(node, t(k));
      else node.textContent = t(k);
    }
    const ver = el('version');
    const rel = typeof RELEASE === 'string' ? RELEASE : 'v001';
    if (ver) ver.textContent = rel + ' by TaiOne';
    const swatchKeys = {
      warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss',
      stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    el('helpShellSwatches')?.setAttribute('aria-label', t('shellTheme'));
    el('helpShellColor')?.setAttribute('aria-label', t('shellCustom'));
    const customWrap = el('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.title = t('shellCustom');

    const fb = el('feedbackLink');
    if (fb) {
      fb.setAttribute('href',
        'https://peterkuo.github.io/webApps/feedback/?app=ten-and-half&v=' +
        encodeURIComponent(rel) + '&lang=' + encodeURIComponent(chosen));
    }

    const langSel = el('language');
    if (langSel) langSel.value = appState.langPref;
    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger', '--suit-red'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) {
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = appState.shellTheme || 'warm';
    const customHex = parseHexColor(appState.shellCustomColor) ? appState.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#284a3b');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f4ec');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      root.style.setProperty('--suit-red', tone === 'dark' ? '#ff8c82' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === (SHELL_PRESETS[theme] ? theme : (theme === 'custom' ? '' : 'warm'));
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customInp = el('helpShellColor');
    if (customInp) customInp.value = customHex;
    const customWrap = customInp?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', theme === 'custom');
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 344)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const rz = el('paneResizer');
    if (rz) {
      rz.setAttribute('aria-valuenow', String(clamped));
      rz.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.round(window.innerWidth * 0.5)))));
    }
    return clamped;
  }
  function initPaneResizer() {
    applySideWidth(appState.sideWidth || 344);
    const rz = el('paneResizer');
    if (!rz) return;
    let dragging = false, startX = 0, startW = 344;
    rz.addEventListener('pointerdown', ev => {
      if (window.innerWidth < 960) return;
      dragging = true; startX = ev.clientX; startW = clampSideWidth(appState.sideWidth || 344);
      rz.classList.add('dragging'); rz.setPointerCapture?.(ev.pointerId); ev.preventDefault();
    });
    rz.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const isRtl = document.documentElement.dir === 'rtl';
      appState.sideWidth = applySideWidth(startW + (isRtl ? (ev.clientX - startX) : (startX - ev.clientX)));
    });
    const endDrag = () => { if (!dragging) return; dragging = false; rz.classList.remove('dragging'); persistPrefs(); };
    rz.addEventListener('pointerup', endDrag);
    rz.addEventListener('pointercancel', endDrag);
    rz.addEventListener('dblclick', () => { appState.sideWidth = applySideWidth(344); persistPrefs(); });
    rz.addEventListener('keydown', ev => {
      const step = ev.shiftKey ? 32 : 16;
      const isRtl = document.documentElement.dir === 'rtl';
      let next = null;
      if (ev.key === 'ArrowLeft') next = (appState.sideWidth || 344) + (isRtl ? -step : step);
      else if (ev.key === 'ArrowRight') next = (appState.sideWidth || 344) + (isRtl ? step : -step);
      else if (ev.key === 'Home') next = 344;
      if (next != null) { ev.preventDefault(); appState.sideWidth = applySideWidth(next); persistPrefs(); }
    });
    window.addEventListener('resize', () => { if (window.innerWidth >= 960) applySideWidth(appState.sideWidth || 344); });
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = appState.felt;
    const feltNode = el('helpFeltSelect');
    if (feltNode) feltNode.value = appState.felt;
    const fourNode = el('helpFourColor');
    if (fourNode) fourNode.checked = appState.fourColor;
    applyShellTheme();
  }

  function populateSelectors() {
    const langSel = el('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = Locales.LANG_NAMES.auto;
      langSel.appendChild(autoOpt);
      for (const code of Object.keys(Locales.messages)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = Locales.LANG_NAMES[code] || code;
        langSel.appendChild(opt);
      }
      langSel.value = appState.langPref;
    }
    const lvSel = el('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = String(lv);
        opt.textContent = 'Lv.' + lv;
        lvSel.appendChild(opt);
      }
      lvSel.value = String(appState.aiLevel);
    }
  }

  function cancelAiTimer() {
    if (appState.aiTimer) {
      clearTimeout(appState.aiTimer);
      appState.aiTimer = null;
    }
  }

  function setTab(tabName) {
    appState.activeTab = tabName;
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = tabName;
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tabName);
    }
  }

  function setSideTab(tabName) {
    appState.sideTab = tabName;
    const side = el('paneSide');
    if (side) side.dataset.sideTab = tabName;
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      const act = btn.dataset.sideTarget === tabName;
      btn.classList.toggle('active', act);
      btn.setAttribute('aria-selected', act ? 'true' : 'false');
    }
  }

  function buildSeatConfigs(rules, modeOverride) {
    const mode = modeOverride || appState.mode;
    const out = [];
    for (let i = 0; i < rules.playerCount; i++) {
      const prev = appState.seatsConfig[i] || { isHuman: i === 0, aiLevel: appState.aiLevel };
      if (mode === 'solo' || mode === 'puzzle') {
        out.push({ isHuman: i === 0, aiLevel: appState.aiLevel });
      } else if (mode === 'local') {
        const makeHuman = prev.isHuman !== false || i < 2;
        out.push({ isHuman: makeHuman, aiLevel: prev.aiLevel || appState.aiLevel });
      } else {
        out.push({ isHuman: Boolean(prev.isHuman), aiLevel: prev.aiLevel || appState.aiLevel });
      }
    }
    return out;
  }

  function startNewGame(opts) {
    cancelAiTimer();
    const o = opts || {};
    const nextMode = o.mode || appState.mode;
    if (nextMode !== 'p2p' && appState.transport) {
      closeP2pTransport();
    }
    appState.mode = nextMode;
    if (appState.mode === 'puzzle') appState.mode = 'solo';
    appState.rules = Core.normalizeRules(o.rules || appState.rules);
    const seats = o.seats || buildSeatConfigs(appState.rules, appState.mode);
    appState.game = Core.createGame({
      rules: appState.rules,
      seats,
      seed: o.seed,
      dealerLevel: appState.aiLevel
    });
    appState.resultDismissedRound = -1;
    appState.curtainClearedKey = '';
    appState.curtainSeat = null;
    appState.lastRecordedRoundKey = '';
    appState.puzzleChecked = false;
    appState.puzzleOutcome = null;
    appState.remoteState = null;

    if (o.autoDeal !== false) {
      Core.dealRound(appState.game, { autoRebuy: true, skipUndo: true });
    }
    if (appState.mode === 'p2p' && appState.isHost && appState.p2pSeatMap.size > 0) {
      for (const seatIdx of appState.p2pSeatMap.values()) {
        if (appState.game.players[seatIdx]) appState.game.players[seatIdx].isHuman = true;
      }
    }
    renderAll();
    scheduleAiIfNeeded();
  }

  function dealNextRound() {
    const g = appState.game;
    if (!g) return;
    cancelAiTimer();
    if (appState.mode === 'p2p' && !appState.isHost) {
      showToast(t('statusWaitingHost'));
      return;
    }
    appState.resultDismissedRound = -1;
    appState.curtainClearedKey = '';
    appState.puzzleChecked = false;
    appState.puzzleOutcome = null;

    const res = Core.dealRound(g, { autoRebuy: false, skipUndo: false });
    if (!res.ok) {
      if (res.error === 'insufficient_chips') {
        Core.freeRebuy(g, res.seat, g.rules.startChips);
        showToast(t('toastRebuy'));
        Core.dealRound(g, { autoRebuy: true, skipUndo: true });
      }
    }
    if (appState.mode === 'p2p' && appState.isHost) {
      runP2pCryptoSealAndSync();
    }
    renderAll();
    scheduleAiIfNeeded();
  }

  function recordSettlementToPersistentScores() {
    const g = appState.game;
    if (!g || g.phase !== 'resolved' || g.puzzleId) return;
    const roundKey = g.roundNo + ':' + g.shoeCount;
    if (appState.lastRecordedRoundKey === roundKey) return;
    appState.lastRecordedRoundKey = roundKey;
    const bucket = isMultiplayer() ? appState.multiScores : appState.soloScores;
    const hero = g.players[0];
    if (!hero) return;
    bucket.hands = (bucket.hands || 0) + 1;
    bucket.net = Core.normZero(Core.roundChips((bucket.net || 0) + hero.roundNet));
    if (hero.roundNet > 0) bucket.wins = (bucket.wins || 0) + 1;
    else if (hero.roundNet < 0) bucket.losses = (bucket.losses || 0) + 1;
    else bucket.pushes = (bucket.pushes || 0) + 1;
    const ev = Core.evalHand(hero.cards, g.rules);
    if (ev.tier >= 2 && hero.roundNet > 0) bucket.specials = (bucket.specials || 0) + 1;
    persistPrefs();
  }

  function nextReqId(prefix) {
    appState.pendingReqSeq++;
    return (prefix || 'act') + ':' + appState.mySeat + ':' + appState.pendingReqSeq + ':' + Date.now().toString(36);
  }

  function handlePlayerMove(action) {
    const g = appState.game;
    if (!g) return;
    if (appState.mode === 'spectate') return;
    if (appState.mode === 'p2p' && !appState.isHost) {
      if (appState.transport) {
        appState.transport.sendTo(appState.transport.hostPeerId, {
          type: 'tnh_action',
          action,
          seat: appState.mySeat,
          reqId: nextReqId('p2p'),
          roundNo: appState.remoteState ? appState.remoteState.roundNo : g.roundNo,
          seq: appState.remoteState ? appState.remoteState.seq : undefined,
          controllerEpoch: appState.remoteState ? appState.remoteState.controllerEpoch : undefined
        });
      }
      return;
    }

    // Check puzzle feedback before applying action
    if (g.puzzleId && !appState.puzzleChecked && g.phase === 'playing') {
      const pz = Core.PUZZLES.find(p => p.id === g.puzzleId);
      if (pz) {
        appState.puzzleChecked = true;
        const ok = action === pz.bestAction;
        appState.puzzleOutcome = ok ? 'right' : 'wrong';
        showToast(ok ? t('toastPuzzleRight') : t('toastPuzzleWrong'));
      }
    }

    const prevPhase = g.phase;
    const res = Core.applyAction(g, action);
    if (!res.ok) return;

    if (prevPhase !== 'resolved' && g.phase === 'resolved') {
      recordSettlementToPersistentScores();
    }
    if (appState.mode === 'p2p' && appState.isHost) {
      broadcastP2pState();
    }
    renderAll();
    scheduleAiIfNeeded();
  }

  function scheduleAiIfNeeded() {
    cancelAiTimer();
    const g = appState.game;
    if (!g || appState.mode === 'spectate') return;
    if (appState.mode === 'p2p' && !appState.isHost) return;

    let isAiTurn = false;
    let level = appState.aiLevel;
    let viewer = -1;

    if (g.phase === 'playing') {
      const seat = g.players[g.activeSeat];
      if (seat && !seat.isHuman) {
        isAiTurn = true;
        level = seat.aiLevel;
        viewer = seat.index;
      }
    } else if (g.phase === 'banker_turn') {
      if (!Core.isBankerHuman(g)) {
        isAiTurn = true;
        level = g.bankerSeat >= 0 ? g.players[g.bankerSeat].aiLevel : g.dealer.aiLevel;
        viewer = g.bankerSeat >= 0 ? g.bankerSeat : -1;
      }
    }

    if (!isAiTurn) return;
    const snapEpoch = g.controllerEpoch || 0;
    const snapRound = g.roundNo;
    const snapPhase = g.phase;
    const snapSeat = g.activeSeat;
    appState.aiTimer = setTimeout(() => {
      appState.aiTimer = null;
      const cur = appState.game;
      if (!cur || appState.mode === 'spectate') return;
      if (appState.mode === 'p2p' && !appState.isHost) return;
      if ((cur.controllerEpoch || 0) !== snapEpoch || cur.roundNo !== snapRound || cur.phase !== snapPhase || cur.activeSeat !== snapSeat) return;
      if (cur.phase === 'playing' && (!cur.players[cur.activeSeat] || cur.players[cur.activeSeat].isHuman)) return;
      if (cur.phase === 'banker_turn' && Core.isBankerHuman(cur)) return;
      const vs = Core.getVisibleState(cur, viewer, { fairStrict: true });
      const act = AI.chooseAction(vs, level);
      if (!act) return;
      const prevPhase = cur.phase;
      const res = Core.applyAction(cur, act, {
        skipUndo: true,
        controllerEpoch: snapEpoch,
        expectedRoundNo: snapRound,
        expectedPhase: snapPhase,
        expectedSeat: snapSeat
      });
      if (!res.ok) return;
      if (prevPhase !== 'resolved' && cur.phase === 'resolved') {
        recordSettlementToPersistentScores();
      }
      if (appState.mode === 'p2p' && appState.isHost) broadcastP2pState();
      renderAll();
      scheduleAiIfNeeded();
    }, 340);
  }

  function needsPassCurtain() {
    const g = appState.game;
    if (!g || appState.mode !== 'local') return { need: false, seat: -1 };
    if (g.rules.allFaceUp) return { need: false, seat: -1 };
    const humanCount = g.players.filter(p => p.isHuman).length;
    if (humanCount < 2) return { need: false, seat: -1 };
    if (g.phase === 'playing') {
      const p = g.players[g.activeSeat];
      if (p && p.isHuman) {
        const key = g.roundNo + ':P:' + p.index;
        if (appState.curtainClearedKey !== key) return { need: true, seat: p.index, key };
      }
    }
    if (g.phase === 'banker_turn' && g.bankerSeat >= 0 && g.players[g.bankerSeat].isHuman) {
      const key = g.roundNo + ':B:' + g.bankerSeat;
      if (appState.curtainClearedKey !== key) return { need: true, seat: g.bankerSeat, key };
    }
    return { need: false, seat: -1 };
  }

  // Sync #passCurtain BEFORE any early return inside renderTable!
  function syncPassCurtain() {
    const curtain = el('passCurtain');
    if (!curtain) return false;
    const chk = needsPassCurtain();
    if (chk.need) {
      const name = t('seatPosPlayer', { n: chk.seat + 1 });
      el('curtainTitle').textContent = t('curtainTitle', { name });
      el('curtainDesc').textContent = t('curtainDesc', { name });
      appState.curtainSeat = chk.seat;
      curtain.dataset.pendingKey = chk.key;
      curtain.hidden = false;
      return true;
    }
    curtain.hidden = true;
    appState.curtainSeat = null;
    return false;
  }

  function renderActionButtons(vs) {
    // ALWAYS update shared toolbar buttons BEFORE any early return!
    const g = appState.game;
    const undoBtn = el('undoBtn');
    const redoBtn = el('redoBtn');
    const evalBtn = el('evalToggleBtn');
    const newBtn = el('newRoundBtn');
    const modeBtn = el('modeBtn');
    const isRemoteGuest = appState.mode === 'p2p' && !appState.isHost;
    if (undoBtn) undoBtn.disabled = !(g && Core.canUndo(g)) || isRemoteGuest || appState.mode === 'spectate';
    if (redoBtn) redoBtn.disabled = !(g && Core.canRedo(g)) || isRemoteGuest || appState.mode === 'spectate';
    if (evalBtn) {
      evalBtn.setAttribute('aria-pressed', appState.evalOn ? 'true' : 'false');
      evalBtn.classList.toggle('active', appState.evalOn);
    }
    if (newBtn) newBtn.disabled = appState.mode === 'spectate' || isRemoteGuest;
    if (modeBtn) modeBtn.disabled = false;

    if (!vs) return;

    const betBox = el('betControls');
    const betSeatSwitch = el('betSeatSwitch');
    const playBox = el('playControls');
    const hitBtn = el('hitBtn');
    const standBtn = el('standBtn');
    const rebuyBtn = el('rebuyBtn');
    const summary = el('selfSummary');

    const isBetPhase = vs.phase === 'betting' || vs.phase === 'resolved';
    const betSeatIdx = getBetTargetSeat(vs);
    const viewer = getViewerSeat();
    const displaySeatIdx = isBetPhase && betSeatIdx >= 0
      ? betSeatIdx
      : (viewer !== null && vs.players[viewer] ? viewer : 0);
    const hero = vs.players[displaySeatIdx] || vs.players[0];

    if (summary && hero) {
      const roleTxt = hero.isBanker ? t('bankerTag') : seatDisplayName(hero);
      const ptsTxt = hero.eval ? (hero.eval.pointsText + ' / 10.5') : '—';
      summary.textContent = roleTxt + ' · ' + ptsTxt + ' · ';
      const strong = document.createElement('strong');
      strong.textContent = hero.chips + ' ' + t('chipsUnit');
      summary.appendChild(strong);
    }

    const betSeatPlayer = betSeatIdx >= 0 ? vs.players[betSeatIdx] : null;
    const canRebuy = Boolean(betSeatPlayer && betSeatPlayer.chips < vs.rules.minBet && isBetPhase);
    if (rebuyBtn) rebuyBtn.hidden = !canRebuy;

    if (betBox) betBox.hidden = !isBetPhase;
    if (playBox) playBox.hidden = isBetPhase;

    if (isBetPhase) {
      if (betSeatSwitch) {
        const bettableHumans = (appState.mode === 'p2p' && !appState.isHost)
          ? []
          : vs.players.filter(p => p.isHuman && !p.isBanker);
        if (bettableHumans.length > 1) {
          betSeatSwitch.hidden = false;
          betSeatSwitch.replaceChildren();
          for (const p of bettableHumans) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'seat-switch-btn' + (p.index === betSeatIdx ? ' active' : '');
            btn.textContent = seatDisplayName(p) + ' (' + p.pendingBet + ')';
            btn.onclick = () => {
              appState.betSeat = p.index;
              renderActionButtons(vs);
            };
            betSeatSwitch.appendChild(btn);
          }
        } else {
          betSeatSwitch.hidden = true;
        }
      }
      const betIn = el('betInput');
      const canEditBet = Boolean(betSeatPlayer && appState.mode !== 'spectate');
      if (betIn && betSeatPlayer) {
        betIn.min = String(vs.rules.minBet);
        betIn.max = String(Math.max(vs.rules.minBet, Math.min(vs.rules.maxBet, betSeatPlayer.chips || vs.rules.maxBet)));
        betIn.value = String(betSeatPlayer.pendingBet || vs.rules.defaultBet);
        betIn.disabled = !canEditBet;
      } else if (betIn) {
        betIn.disabled = true;
      }
      for (const btn of document.querySelectorAll('#betControls .chip-btn')) {
        btn.disabled = !canEditBet;
      }
      const dealBtn = el('dealBtn');
      if (dealBtn) dealBtn.disabled = appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost);
      return;
    }

    const myTurn =
      (appState.mode === 'spectate') ? false :
      (vs.phase === 'playing' && (
        appState.mode === 'p2p'
          ? (vs.activeSeat === appState.mySeat)
          : (vs.players[vs.activeSeat] && vs.players[vs.activeSeat].isHuman)
      )) ||
      (vs.phase === 'banker_turn' && vs.bankerSeat >= 0 && vs.players[vs.bankerSeat].isHuman &&
        (appState.mode !== 'p2p' || vs.bankerSeat === appState.mySeat));

    const legal = Array.isArray(vs.legalActions) ? vs.legalActions : [];
    const curtainOpen = appState.curtainSeat !== null;
    const evalOk = !curtainOpen && canSeatUseEval(viewer === null ? 0 : viewer);
    let recAct = null;
    if (evalOk && myTurn) {
      const evInfo = AI.evaluateState(vs);
      recAct = evInfo.bestAction;
    }

    if (hitBtn) {
      hitBtn.disabled = curtainOpen || !myTurn || !legal.includes('hit');
      hitBtn.classList.toggle('eval-rec', recAct === 'hit');
    }
    if (standBtn) {
      standBtn.disabled = curtainOpen || !myTurn || !legal.includes('stand');
      standBtn.classList.toggle('eval-rec', recAct === 'stand');
    }
  }

  function renderTable() {
    const curtainActive = syncPassCurtain();
    const g = getActiveGame();
    if (!g) {
      renderActionButtons(null);
      return;
    }
    const viewer = getViewerSeat();
    const vs = appState.remoteState || Core.getVisibleState(g, viewer, { fairStrict: appState.mode === 'spectate' });

    // Mode badge
    const badge = el('modeBadge');
    if (badge) {
      badge.textContent = appState.mode === 'puzzle' ? t('modePuzzle') :
        appState.mode === 'spectate' ? t('modeSpectate') :
        appState.mode === 'p2p' ? t('modeP2P') :
        appState.mode === 'local' ? t('modeLocal') : t('modeSolo');
    }

    el('ruleTag').textContent = formatRuleShortTag(vs.rules);
    el('roundTag').textContent = '#' + vs.roundNo;
    el('shoeBadge').textContent = vs.shoeStats.remainingCards + '/' + vs.shoeStats.totalCards;
    el('halfMiniBadge').textContent = 'J/Q/K: ' + vs.shoeStats.halfCardsRem;

    const cryptoBadge = el('cryptoBadge');
    if (cryptoBadge) {
      if (vs.cryptoVerified === true) {
        cryptoBadge.hidden = false;
        cryptoBadge.textContent = t('cryptoOk');
      } else if (vs.cryptoVerified === false) {
        cryptoBadge.hidden = false;
        cryptoBadge.textContent = t('cryptoFail');
      } else {
        cryptoBadge.hidden = true;
      }
    }
    const hostAiBadge = el('hostAiBadge');
    if (hostAiBadge) {
      const hasAi = vs.players.some(p => !p.isHuman) || vs.bankerSeat === -1;
      hostAiBadge.hidden = !(appState.mode === 'p2p' && hasAi);
      hostAiBadge.textContent = t('hostAiBadge');
    }

    // Render Banker Zone
    const dTitle = el('dealerTitle');
    if (dTitle) {
      dTitle.textContent = vs.bankerSeat >= 0
        ? (t('bankerLabel') + ' · ' + seatDisplayName(vs.players[vs.bankerSeat]))
        : t('bankerLabel');
    }
    const dRule = el('dealerRulePill');
    if (dRule) {
      dRule.textContent = vs.rules.dealerRule === 'min75' ? '≥7.5' : vs.rules.dealerRule === 'min80' ? '≥8.0' : 'AI';
    }
    const dCardsEl = el('dealerCards');
    if (dCardsEl) {
      const dCards = Array.isArray(vs.dealer.cards) ? vs.dealer.cards : [];
      dCardsEl.innerHTML = dCards.map(c =>
        c === null
          ? Cards.renderCardSVG(-1, { faceDown: true, fourColor: appState.fourColor })
          : Cards.renderCardSVG(c, { fourColor: appState.fourColor })
      ).join('');
    }
    const dTotal = el('dealerTotalPill');
    const dCount = el('dealerCountPill');
    if (dTotal) {
      dTotal.className = 'total-pill';
      if (vs.dealer.eval) {
        dTotal.textContent = vs.dealer.eval.pointsText;
        if (vs.dealer.eval.isBust) dTotal.classList.add('bust');
        else if (vs.dealer.eval.tier >= 3) dTotal.classList.add('five');
        else if (vs.dealer.eval.isTenHalf) dTotal.classList.add('tenhalf');
      } else if (vs.dealer.publicEval && vs.dealer.publicEval.count > 0) {
        dTotal.textContent = '? + ' + vs.dealer.publicEval.pointsText;
      } else {
        dTotal.textContent = '?';
      }
    }
    if (dCount) {
      dCount.textContent = vs.dealer.cardCount + '/5';
      dCount.classList.toggle('five', vs.dealer.cardCount >= 5);
    }

    // Center turn banner
    const tb = el('turnBanner');
    if (tb) {
      if (vs.phase === 'betting') tb.textContent = t('statusBetting');
      else if (vs.phase === 'playing') {
        const p = vs.players[vs.activeSeat];
        const pts = p && p.eval ? p.eval.pointsText : '?';
        const cnt = p ? p.cardCount : 0;
        tb.textContent = t('statusPlaying', { name: seatDisplayName(p), pts, cnt });
      } else if (vs.phase === 'banker_turn') {
        const pts = vs.dealer.eval ? vs.dealer.eval.pointsText : '?';
        tb.textContent = t('statusBankerTurn', { pts, cnt: vs.dealer.cardCount });
      } else {
        const res = vs.dealer.result || vs.dealer.eval;
        const pts = res ? res.pointsText : '—';
        const lbl = res ? (res.isBust ? t('outBust') : outcomeLabel(res.kind) || (pts + ' / 10.5')) : '';
        tb.textContent = t('statusResolved', { pts, label: lbl });
      }
    }

    // Puzzle Banner
    const pzBanner = el('puzzleBanner');
    if (pzBanner) {
      const pz = vs.puzzleId ? Core.PUZZLES.find(p => p.id === vs.puzzleId) : null;
      if (pz) {
        pzBanner.hidden = false;
        el('puzzleTitle').textContent = t(pz.titleKey);
        el('puzzleDesc').textContent = t(pz.descKey);
        const resTag = el('puzzleResultTag');
        if (resTag) {
          if (appState.puzzleOutcome === 'right' || appState.puzzleOutcome === 'wrong') {
            resTag.hidden = false;
            resTag.className = 'puzzle-result-tag' + (appState.puzzleOutcome === 'wrong' ? ' wrong' : '');
            resTag.textContent = appState.puzzleOutcome === 'right' ? t('puzzleSolvedOk') : t('puzzleSolvedMiss');
          } else {
            resTag.hidden = true;
          }
        }
      } else {
        pzBanner.hidden = true;
      }
    }

    // Seats Arc
    const arc = el('seatsArc');
    if (arc) {
      const compact = vs.players.length >= 3;
      arc.classList.toggle('multi-seats', compact);
      arc.innerHTML = vs.players.map(p => {
        const isAct = (vs.phase === 'playing' && vs.activeSeat === p.index) ||
                      (vs.phase === 'banker_turn' && vs.bankerSeat === p.index);
        const cls = ['seat-box'];
        if (isAct) cls.push('active-seat');
        if (p.isBanker) cls.push('banker-seat');
        if (p.index === 0) cls.push('hero-seat');
        if (compact) cls.push('compact');

        const cardsArr = Array.isArray(p.cards) ? p.cards : [];
        const maskedAll = curtainActive && p.index === appState.curtainSeat;
        const cardsHtml = cardsArr.map(c =>
          (c === null || maskedAll)
            ? Cards.renderCardSVG(-1, { faceDown: true, fourColor: appState.fourColor })
            : Cards.renderCardSVG(c, { fourColor: appState.fourColor })
        ).join('');

        const ev = (!maskedAll && p.eval) ? p.eval : null;

        let pipsHtml = '';
        for (let i = 0; i < 5; i++) {
          const filled = i < p.cardCount;
          const isCourtPip = filled && !maskedAll && cardsArr[i] !== null && Core.isCourt(cardsArr[i]);
          pipsHtml += '<span class="cpip' + (isCourtPip ? ' court' : (filled ? ' filled' : '')) + '"></span>';
        }

        const roleTag = p.isBanker
          ? '<span class="seat-role-tag banker">' + t('bankerTag') + '</span>'
          : (!p.isHuman ? '<span class="seat-role-tag">Lv.' + p.aiLevel + '</span>' : '');

        const ptsBadge = ev
          ? '<span class="total-pill' + (ev.isBust ? ' bust' : ev.tier >= 3 ? ' five' : ev.isTenHalf ? ' tenhalf' : '') + '">' + ev.pointsText + '</span>'
          : '<span class="total-pill">?' + (p.publicEval && p.publicEval.count > 0 ? ' +' + p.publicEval.pointsText : '') + '</span>';

        const outBadge = p.outcome
          ? '<span class="outcome-pill ' + p.outcome + '">' + outcomeLabel(p.outcome) +
            (p.roundNet !== 0 ? ' ' + fmtNet(p.roundNet) : '') + '</span>'
          : '';

        const betBadge = !p.isBanker && p.bet > 0 ? '<span class="bet-pill">' + p.bet + '</span>' : '';

        return '<div class="' + cls.join(' ') + '">' +
          '<div class="seat-box-head">' +
          '<div class="seat-name-wrap"><span class="seat-name">' + escapeHtml(seatDisplayName(p)) + '</span>' + roleTag + '</div>' +
          '<span class="seat-chips">' + p.chips + '</span>' +
          '</div>' +
          '<div class="hand-cards">' + cardsHtml + '</div>' +
          '<div class="card-pips" aria-hidden="true">' + pipsHtml + '</div>' +
          '<div class="hand-meta">' + ptsBadge + '<span class="count-pill' + (p.cardCount >= 5 ? ' five' : '') + '">' + p.cardCount + '/5</span>' + betBadge + outBadge + '</div>' +
          '</div>';
      }).join('');
    }

    renderActionButtons(vs);
    renderRoundResult(vs);
    renderMobileEvalBar(vs, curtainActive);
    renderTracker(vs, curtainActive);
    renderEvalPanel(vs, curtainActive);
    renderScoreboard(vs);
    renderActionLog();
  }

  function renderRoundResult(vs) {
    const overlay = el('roundResult');
    if (!overlay) return;
    if (vs.phase !== 'resolved' || appState.resultDismissedRound === vs.roundNo) {
      overlay.hidden = true;
      return;
    }
    overlay.hidden = false;
    const hero = vs.players[0];
    const headline = el('resultHeadline');
    if (headline && hero) {
      if (hero.roundNet > 0) headline.textContent = t('roundHeadlineWin', { net: fmtNet(hero.roundNet) });
      else if (hero.roundNet < 0) headline.textContent = t('roundHeadlineLose', { net: fmtNet(hero.roundNet) });
      else if (hero.outcome === 'push') headline.textContent = t('roundHeadlinePush');
      else headline.textContent = t('roundHeadlineDone');
    }
    const dRes = vs.dealer.result || vs.dealer.eval;
    el('resultSub').textContent = t('bankerLabel') + ': ' + (dRes ? dRes.pointsText : '—') + ' · ' + (dRes ? outcomeLabel(dRes.kind) : '');

    const cEl = el('resultCrypto');
    if (cEl) {
      if (vs.cryptoVerified === true) {
        cEl.hidden = false;
        cEl.className = 'result-crypto';
        cEl.textContent = t('cryptoOk');
      } else if (vs.cryptoVerified === false) {
        cEl.hidden = false;
        cEl.className = 'result-crypto fail';
        cEl.textContent = t('cryptoFail');
      } else {
        cEl.hidden = true;
      }
    }

    const rowsEl = el('resultRows');
    if (rowsEl) {
      rowsEl.replaceChildren();
      for (const p of vs.players) {
        const row = document.createElement('div');
        row.className = 'res-row';
        const left = document.createElement('span');
        const pPts = p.eval ? p.eval.pointsText : '—';
        left.textContent = seatDisplayName(p) + (p.isBanker ? ' (' + t('bankerTag') + ')' : '') + ' · ' + pPts + ' (' + p.cardCount + '/5) · ' + outcomeLabel(p.outcome);
        const right = document.createElement('strong');
        right.className = p.roundNet > 0 ? 'pos' : (p.roundNet < 0 ? 'neg' : '');
        right.textContent = fmtNet(p.roundNet);
        row.append(left, right);
        rowsEl.appendChild(row);
      }
    }
  }

  function renderMobileEvalBar(vs, curtainActive) {
    const bar = el('mobileEvalBar');
    if (!bar) return;
    if (curtainActive || !appState.evalOn || (vs.phase !== 'playing' && vs.phase !== 'banker_turn')) {
      bar.hidden = true;
      return;
    }
    const viewer = getViewerSeat();
    if (!canSeatUseEval(viewer === null ? 0 : viewer)) {
      bar.hidden = true;
      return;
    }
    const ev = AI.evaluateState(vs);
    if (!ev.bestAction) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.textContent = '◎ ' + t(ev.bestAction) + ' (EV ' + fmtSigned(ev.bestEv) + ' · ' + t('evalBustProb') + ' ' + ev.bustPct + '%)';
  }

  // 4x13 Card Tracker Matrix — highlights J/Q/K half-point cards (gold) & A/2/3 small cards (green)
  function renderTracker(vs, curtainActive) {
    const sum = el('trackerSummary');
    const metrics = el('trackerMetrics');
    const fill = el('penBarFill');
    const cut = el('penCutMark');
    const note = el('matrixCurtainNote');
    const wrap = el('cardMatrixWrap');
    if (!metrics || !wrap) return;

    if (curtainActive) {
      if (note) note.hidden = false;
      wrap.hidden = true;
      if (sum) sum.textContent = '—';
      return;
    }
    if (note) note.hidden = true;
    wrap.hidden = false;

    const st = vs.shoeStats;
    if (sum) sum.textContent = st.remainingCards + ' / ' + st.totalCards;
    if (fill) fill.style.width = Math.min(100, Math.round((st.seenCount / Math.max(1, st.totalCards)) * 100)) + '%';
    if (cut) cut.style.left = Math.round(vs.rules.penetration * 100) + '%';

    metrics.innerHTML =
      '<div class="hm-box"><small>' + t('metricHalf') + '</small><strong class="half-hot">' + st.halfCardsRem + '/' + st.halfCardsTotal + ' (' + st.halfPct + '%)</strong></div>' +
      '<div class="hm-box"><small>' + t('metricSmall') + '</small><strong class="small-hot">' + st.smallCardsRem + '/' + st.smallCardsTotal + ' (' + st.smallPct + '%)</strong></div>' +
      '<div class="hm-box"><small>' + t('metricRem') + '</small><strong>' + st.remainingCards + '</strong></div>';

    // Build 4x13 grid
    const labels = Core.RANK_LABELS;
    let html = '<div class="card-matrix"><div></div>';
    for (let r = 0; r < 13; r++) {
      const hCls = r >= 10 ? 'cm-hdr half-col' : (r <= 2 ? 'cm-hdr small-col' : 'cm-hdr');
      html += '<div class="' + hCls + '">' + labels[r] + '</div>';
    }
    for (let s = 0; s < 4; s++) {
      html += '<div class="cm-suit suit-' + s + (appState.fourColor ? ' four-color' : '') + '">' + Core.SUIT_SYMBOLS[s] + '</div>';
      for (let r = 0; r < 13; r++) {
        const cid = s * 13 + r;
        const rem = st.remByCard[cid];
        const classes = ['cm-cell'];
        if (r >= 10) classes.push('half-cell');
        else if (r <= 2) classes.push('small-cell');
        if (rem === 0) classes.push('seen');
        else if (rem < st.totalDecks) classes.push('partial');
        const txt = st.totalDecks === 1 ? (rem > 0 ? labels[r] : '·') : String(rem);
        html += '<div class="' + classes.join(' ') + '" title="' + Core.cardText(cid) + ': ' + rem + '/' + st.totalDecks + '">' + txt + '</div>';
      }
    }
    html += '</div>';
    wrap.innerHTML = html;
  }

  function fmtSigned(v) {
    const n = Core.normZero(Number(v) || 0);
    return (n > 0 ? '+' : '') + n.toFixed(4);
  }

  function renderEvalPanel(vs, curtainActive) {
    const tag = el('evalStatusTag');
    const body = el('evalBody');
    if (!body || !tag) return;

    tag.textContent = appState.evalOn ? t('evalOn') : t('evalOff');
    tag.classList.toggle('on', appState.evalOn);
    tag.setAttribute('aria-pressed', appState.evalOn ? 'true' : 'false');
    tag.title = t('evalBtn');

    if (!appState.evalOn || curtainActive) {
      if (curtainActive) {
        body.innerHTML = '<p class="eval-empty">' + escapeHtml(t('trackerMasked')) + '</p>';
      } else {
        body.replaceChildren();
        const p = document.createElement('p');
        p.className = 'eval-empty';
        p.textContent = t('evalPrompt');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'act-btn primary eval-enable-btn';
        btn.textContent = t('enableEvalNow');
        btn.onclick = () => {
          appState.evalOn = true;
          renderAll();
        };
        body.append(p, btn);
      }
      return;
    }

    const viewer = getViewerSeat();
    if (!canSeatUseEval(viewer === null ? 0 : viewer)) {
      body.innerHTML = '<p class="eval-empty">' + escapeHtml(t('evalDisabledHint')) + '</p>';
      return;
    }

    const ev = AI.evaluateState(vs);
    if (!ev.actions.length) {
      body.innerHTML =
        '<div class="eval-rec-box"><strong>' + escapeHtml(t('evalBetAdvice')) + ': ' + ev.betSuggestion + '</strong><br>' +
        '<span>' + escapeHtml(t(ev.reasonKey)) + '</span></div>' +
        '<div class="eval-grid">' +
        '<div class="eval-stat"><small>' + t('metricHalf') + '</small><strong>' + ev.shoeStats.halfCardsRem + ' (' + ev.shoeStats.halfPct + '%)</strong></div>' +
        '<div class="eval-stat"><small>' + t('metricSmall') + '</small><strong>' + ev.shoeStats.smallCardsRem + ' (' + ev.shoeStats.smallPct + '%)</strong></div>' +
        '</div>';
      return;
    }

    const rowsHtml = ev.actions.map((a, idx) => {
      const cls = idx === 0 ? ' class="best-row"' : '';
      const evCls = a.ev > 0 ? 'eval-ev-pos' : (a.ev < 0 ? 'eval-ev-neg' : '');
      return '<tr' + cls + '><td>' + escapeHtml(t(a.action)) + '</td><td class="' + evCls + '">' + fmtSigned(a.ev) + '</td><td>' + fmtSigned(a.delta) + '</td></tr>';
    }).join('');

    body.innerHTML =
      '<div class="eval-rec-box"><strong>' + escapeHtml(t('evalBest')) + ': ' + escapeHtml(t(ev.bestAction)) + '</strong><br>' +
      '<span>' + escapeHtml(t(ev.reasonKey)) + '</span></div>' +
      '<table class="eval-ev-table"><thead><tr><th>' + t('evalColAction') + '</th><th>' + t('evalColEv') + '</th><th>' + t('evalColDelta') + '</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      '<div class="eval-grid">' +
      '<div class="eval-stat"><small>' + t('evalBustProb') + '</small><strong class="' + (ev.bustPct >= 50 ? 'danger' : '') + '">' + ev.bustPct + '%</strong></div>' +
      '<div class="eval-stat"><small>' + t('evalSpecialProb') + '</small><strong class="good">' + ev.specialPct + '%</strong></div>' +
      '<div class="eval-stat"><small>' + t('evalNext105') + '</small><strong>' + ev.nextTenHalfPct + '%</strong></div>' +
      '<div class="eval-stat"><small>' + t('metricHalf') + '</small><strong>' + ev.shoeStats.halfCardsRem + ' (' + ev.shoeStats.halfPct + '%)</strong></div>' +
      '</div>';
  }

  function renderScoreboard(vs) {
    const grid = el('scoreboardGrid');
    const note = el('scoreScopeNote');
    if (!grid) return;
    grid.innerHTML = vs.players.map(p => {
      const net = p.stats.netTotal;
      const cls = net > 0 ? 'pos' : (net < 0 ? 'neg' : '');
      return '<div class="sb-cell"><span class="sb-name">' + escapeHtml(seatDisplayName(p)) + '</span><span class="sb-net ' + cls + '">' + fmtNet(net) + '</span></div>';
    }).join('');
    if (note) {
      note.textContent = isMultiplayer() ? t('scoreScopeMulti') : t('scoreScopeSolo');
    }
  }

  function renderActionLog() {
    const logEl = el('actionLog');
    const g = appState.game;
    const remote = appState.remoteState;
    const logList = (remote && Array.isArray(remote.log))
      ? remote.log
      : (g && Array.isArray(g.log) ? Core.sanitizeLogForPlayer(g, getViewerSeat()) : null);
    const players = (remote && Array.isArray(remote.players)) ? remote.players : (g && Array.isArray(g.players) ? g.players : []);
    if (!logEl || !logList) return;
    const frag = document.createDocumentFragment();
    for (const entry of logList) {
      const li = document.createElement('li');
      const ptsTxt = (entry.halfPoints === null || entry.halfPoints === undefined) ? '?' : Core.fmtHalf(entry.halfPoints);
      if (entry.kind === 'round_start') {
        li.className = 'log-round';
        const bName = entry.bankerSeat >= 0 ? seatDisplayName(players[entry.bankerSeat]) : t('bankerLabel');
        li.textContent = t('logRoundStart', { n: entry.roundNo, banker: bName });
      } else if (entry.kind === 'action') {
        const name = seatDisplayName(players[entry.seat]);
        if (entry.action === 'hit') li.textContent = t('logHit', { name, card: Core.cardText(entry.card), pts: ptsTxt });
        else li.textContent = t('logStand', { name, pts: ptsTxt });
      } else if (entry.kind === 'banker_hit') {
        li.textContent = t('logHit', { name: t('bankerLabel'), card: Core.cardText(entry.card), pts: ptsTxt });
      } else if (entry.kind === 'banker_stand') {
        li.textContent = t('logStand', { name: t('bankerLabel'), pts: ptsTxt });
      } else if (entry.kind === 'settle') {
        li.textContent = t('logSettle', { pts: Core.fmtHalf(entry.dealerHalf) });
      } else if (entry.kind === 'shuffle') {
        li.textContent = t('logShuffle', { n: entry.shoeCount });
      } else if (entry.kind === 'rebuy') {
        li.textContent = t('logRebuy', { name: seatDisplayName(players[entry.seat]), amt: entry.amount });
      } else {
        continue;
      }
      frag.appendChild(li);
    }
    logEl.replaceChildren(frag);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderAll() {
    applyAppearance();
    renderTable();
  }

  function escapeHtml(s) {
    return String(s || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(okMsg || t('toastCopied'))).catch(() => fallbackCopy(text, okMsg));
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(okMsg || t('toastCopied'));
    } catch {
      showToast(t('toastCopyFail'));
    }
    ta.remove();
  }

  function buildShareUrl() {
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    if (appState.lang) url.searchParams.set('lang', appState.lang);
    if (appState.mode === 'p2p' && appState.roomCode) {
      url.searchParams.set('room', appState.roomCode);
    }
    const parts = ['rules=' + encodeURIComponent(Core.encodeRulesCode(appState.rules))];
    if (appState.game && appState.game.puzzleId) {
      parts.push('puzzle=' + encodeURIComponent(appState.game.puzzleId));
    }
    url.hash = parts.join('&');
    return url.toString();
  }

  function openShareDialog(overrideUrl) {
    const dlg = el('shareDialog');
    if (!dlg) return;
    const targetUrl = overrideUrl || buildShareUrl();
    el('shareDesc').textContent = t('shareDesc');
    el('shareUrlInput').value = targetUrl;
    const qrBox = el('shareQrBox');
    if (qrBox && typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(targetUrl, 'M').toSvg({ pixelSize: 180, margin: 2 });
      } catch {
        qrBox.textContent = targetUrl;
      }
    }
    const nativeBtn = el('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    dlg.showModal();
  }

  function openPuzzleDialog() {
    const list = el('puzzleList');
    if (!list) return;
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const row = document.createElement('div');
      row.className = 'puzzle-item';
      const info = document.createElement('div');
      info.className = 'puzzle-item-info';
      const strong = document.createElement('strong');
      strong.textContent = t(pz.titleKey);
      const span = document.createElement('span');
      span.textContent = t(pz.descKey);
      info.append(strong, span);

      const btns = document.createElement('div');
      btns.className = 'puzzle-item-btns';
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'mini-btn';
      playBtn.textContent = t('puzzlePlay');
      playBtn.onclick = () => {
        el('puzzleDialog').close();
        loadPuzzle(pz.id);
      };
      const shBtn = document.createElement('button');
      shBtn.type = 'button';
      shBtn.className = 'mini-btn';
      shBtn.textContent = t('puzzleShare');
      shBtn.onclick = () => {
        const u = new URL(location.href);
        u.search = '';
        u.searchParams.set('lang', appState.lang);
        u.hash = 'puzzle=' + encodeURIComponent(pz.id);
        openShareDialog(u.toString());
      };
      btns.append(playBtn, shBtn);
      row.append(info, btns);
      list.appendChild(row);
    }
    el('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const g = Core.createPuzzleState(puzzleId);
    if (!g) return false;
    cancelAiTimer();
    appState.mode = 'puzzle';
    appState.game = g;
    appState.rules = Object.assign({}, g.rules);
    appState.resultDismissedRound = -1;
    appState.puzzleChecked = false;
    appState.puzzleOutcome = null;
    setTab('table');
    renderAll();
    const pz = Core.PUZZLES.find(p => p.id === puzzleId);
    if (pz) showToast(t('toastPuzzleLoaded', { title: t(pz.titleKey) }));
    return true;
  }

  function openIoDialog() {
    const ta = el('ioTextarea');
    const st = el('ioStatus');
    const isRemoteOnly = !appState.isHost && (appState.mode === 'p2p' || appState.mode === 'spectate');
    if (ta) ta.value = (!isRemoteOnly && appState.game) ? Core.exportRecord(appState.game) : '';
    if (st) st.textContent = isRemoteOnly ? t('ioHostOnly') : '';
    el('ioDialog').showModal();
  }

  function requestUndo() {
    const g = appState.game;
    if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
    if (!g || !Core.canUndo(g)) {
      showToast(t('toastNoUndo'));
      return;
    }
    if (isMultiplayer()) {
      // Human-to-human consent rule!
      const reqSeat = g.phase === 'playing' && g.activeSeat >= 0 ? seatDisplayName(g.players[g.activeSeat]) : t('seatPlayer') + ' 1';
      el('undoReqDesc').textContent = t('undoRequestDesc', { name: reqSeat });
      el('undoReqDialog').showModal();
      return;
    }
    // Against AI: always instant unconditional consent!
    cancelAiTimer();
    Core.undo(g);
    appState.resultDismissedRound = -1;
    appState.curtainClearedKey = '';
    appState.lastRecordedRoundKey = '';
    renderAll();
    showToast(t('toastUndoOk'));
  }

  function handleRedo() {
    const g = appState.game;
    if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
    if (!g || !Core.canRedo(g)) {
      showToast(t('toastNoRedo'));
      return;
    }
    cancelAiTimer();
    Core.redo(g);
    appState.curtainClearedKey = '';
    appState.lastRecordedRoundKey = '';
    if (appState.mode === 'p2p' && appState.isHost) broadcastP2pState();
    renderAll();
  }

  // ---- Mode Dialog Sync & Seat Builder ----
  function syncModeDialogFromState() {
    appState.draftMode = appState.mode === 'puzzle' || appState.mode === 'spectate' ? 'solo' : appState.mode;
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === appState.draftMode);
    }
    el('p2pLobbyBox').hidden = appState.draftMode !== 'p2p';
    el('rPlayerCount').value = String(appState.rules.playerCount);
    el('rAllFaceUp').checked = Boolean(appState.rules.allFaceUp);
    el('assistPolicySelect').value = appState.assistPolicy;
    el('rDecks').value = String(appState.rules.decks);
    el('rTieRule').value = appState.rules.tieRule;
    el('rFiveCardMult').value = String(appState.rules.fiveCardMult);
    el('rDealerRule').value = appState.rules.dealerRule;
    el('rBankerMode').value = appState.rules.bankerMode;
    el('rFiveCourt').checked = appState.rules.fiveCourt;
    el('rKingTenHalf').checked = appState.rules.kingTenHalf;
    el('rBankerSpecialMult').checked = appState.rules.bankerSpecialMult;
    renderSeatConfigRows();
  }

  function renderSeatConfigRows() {
    const box = el('seatConfigBox');
    if (!box) return;
    const count = Math.max(1, Math.min(4, Number(el('rPlayerCount').value) || 1));
    box.replaceChildren();
    for (let i = 0; i < count; i++) {
      const cfg = appState.seatsConfig[i] || { isHuman: i === 0, aiLevel: appState.aiLevel };
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('seatPlayer') + ' ' + (i + 1);
      const sel = document.createElement('select');
      sel.dataset.seatIdx = String(i);
      const opts = [
        ['human', t('seatPlayer')],
        ['1', 'AI Lv.1'], ['2', 'AI Lv.2'], ['3', 'AI Lv.3'],
        ['4', 'AI Lv.4'], ['5', 'AI Lv.5'], ['6', 'AI Lv.6']
      ];
      for (const [val, txt] of opts) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        sel.appendChild(o);
      }
      sel.value = cfg.isHuman ? 'human' : String(cfg.aiLevel || 5);
      sel.onchange = () => {
        if (sel.value === 'human') appState.seatsConfig[i] = { isHuman: true, aiLevel: 5 };
        else appState.seatsConfig[i] = { isHuman: false, aiLevel: Number(sel.value) };
      };
      row.append(lbl, sel);
      box.appendChild(row);
    }
  }

  function readRulesFromModeDialog(mode) {
    const bankerMode = el('rBankerMode').value;
    let playerCount = Number(el('rPlayerCount').value) || 1;
    if (bankerMode !== 'fixed' && playerCount < 2) playerCount = 2;
    if ((mode === 'local' || mode === 'p2p') && playerCount < 2) playerCount = 2;

    const newRules = Core.normalizeRules({
      decks: Number(el('rDecks').value),
      tieRule: el('rTieRule').value,
      fiveCardMult: Number(el('rFiveCardMult').value),
      dealerRule: el('rDealerRule').value,
      bankerMode,
      fiveCourt: el('rFiveCourt').checked,
      kingTenHalf: el('rKingTenHalf').checked,
      bankerSpecialMult: el('rBankerSpecialMult').checked,
      playerCount,
      allFaceUp: mode === 'p2p' ? false : el('rAllFaceUp').checked
    });

    appState.assistPolicy = el('assistPolicySelect').value;
    appState.rules = newRules;
    // Auto-populate human seats when switching Solo -> Pass & Play!
    if (mode === 'local') {
      const humCount = appState.seatsConfig.slice(0, playerCount).filter(s => s && s.isHuman).length;
      if (humCount < 2) {
        appState.seatsConfig[0] = { isHuman: true, aiLevel: 5 };
        appState.seatsConfig[1] = { isHuman: true, aiLevel: 5 };
      }
    } else if (mode === 'solo') {
      appState.seatsConfig[0] = { isHuman: true, aiLevel: appState.aiLevel };
      for (let i = 1; i < playerCount; i++) {
        if (appState.seatsConfig[i] && appState.seatsConfig[i].isHuman) {
          appState.seatsConfig[i] = { isHuman: false, aiLevel: appState.aiLevel };
        }
      }
    }
    persistPrefs();
    return newRules;
  }

  function applyModeDialog() {
    const mode = appState.draftMode;
    const newRules = readRulesFromModeDialog(mode);
    el('modeDialog').close();
    if (mode === 'p2p') {
      const joinCode = P2P ? P2P.normalizeRoomCode(el('joinRoomInput').value) : '';
      if (!appState.transport) {
        if (joinCode.length === 4) {
          startP2P({ isHost: false, roomCode: joinCode, role: 'player' });
        } else {
          startP2P({ isHost: true, role: 'player' });
        }
      } else if (appState.isHost) {
        startNewGame({ mode: 'p2p', rules: newRules });
        runP2pCryptoSealAndSync();
      } else {
        renderAll();
      }
      return;
    }
    startNewGame({ mode, rules: newRules });
  }

  // ---- P2P & Mental Poker SRA Protocol ----
  function closeP2pTransport() {
    cancelAiTimer();
    if (appState.toastTimer) { clearTimeout(appState.toastTimer); appState.toastTimer = null; }
    if (appState.transport) {
      appState.transport.close();
      appState.transport = null;
    }
    appState.roomCode = '';
    appState.isHost = false;
    appState.mySeat = 0;
    appState.p2pPeers = [];
    appState.p2pSeatMap.clear();
    appState.p2pSyncedSeq = -1;
    appState.p2pSyncedRound = -1;
    appState.p2pSession = null;
    appState.p2pLastProof = null;
    appState.remoteState = null;
    const info = el('p2pRoomInfo');
    if (info) info.hidden = true;
    const leaveRow = el('p2pLeaveRow');
    if (leaveRow) leaveRow.hidden = true;
  }

  function runP2pCryptoSealAndSync() {
    const g = appState.game;
    if (!g || !MP) return;
    const deckSize = g.rules.decks * 52;
    const ids = ['host', ...appState.p2pPeers.map((_, i) => 'peer' + (i + 1))];
    if (ids.length < 2) ids.push('ai-co-signer');
    const session = MP.runFullProtocol(ids, { deckSize, handSize: 1 });
    appState.p2pSession = session;
    // Mode B progressive card dealing verification: deal private hole slots + verify full deck proof!
    const proof = session.buildProofBundle();
    const res = MP.verifyProofBundle(proof);
    appState.p2pLastProof = res;
    // Assign cryptoVerified AFTER dealRound()!
    g.cryptoVerified = res.ok;
    g.seq = (g.seq || 0) + 1;
    broadcastP2pState();
  }

  function sanitizeStateForWire(g, viewerSeat) {
    return Core.sanitizeStateForPlayer(g, viewerSeat, { fairStrict: true });
  }

  function broadcastP2pState() {
    if (!appState.transport || !appState.isHost || !appState.game) return;
    const g = appState.game;
    for (const [peerId, entry] of appState.transport.conns.entries()) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        const clean = sanitizeStateForWire(g, null);
        appState.transport.sendTo(peerId, { type: 'tnh_state', state: clean });
      } else {
        const seatIdx = appState.p2pSeatMap.get(peerId);
        if (!Number.isInteger(seatIdx)) {
          const clean = sanitizeStateForWire(g, null);
          appState.transport.sendTo(peerId, { type: 'tnh_state', state: clean });
          continue;
        }
        const clean = sanitizeStateForWire(g, seatIdx);
        appState.transport.sendTo(peerId, { type: 'tnh_state', state: clean, assignedSeat: seatIdx });
      }
    }
    updateRoomInfoUI();
  }

  function updateRoomInfoUI() {
    const info = el('p2pRoomInfo');
    const leaveRow = el('p2pLeaveRow');
    if (!info || !appState.transport) return;
    info.hidden = false;
    if (leaveRow) leaveRow.hidden = false;
    if (appState.isHost) {
      info.textContent = t('roomInfoHost', {
        code: appState.roomCode,
        peers: appState.p2pPeers.length,
        specs: appState.transport.spectatorIds.size
      });
    } else if (appState.mode === 'spectate') {
      info.textContent = t('roomInfoSpec', { code: appState.roomCode });
    } else {
      info.textContent = t('roomInfoGuest', { code: appState.roomCode, seat: appState.mySeat + 1 });
    }
  }

  function startP2P(opts) {
    if (!P2P) return;
    closeP2pTransport();
    const isHost = Boolean(opts.isHost);
    const role = opts.role || 'player';
    const roomCode = P2P.normalizeRoomCode(opts.roomCode) || P2P.genRoomCode();
    const transportMode = opts.transport || (el('p2pTransportSelect') ? el('p2pTransportSelect').value : 'webrtc');

    appState.roomCode = roomCode;
    appState.isHost = isHost;
    appState.mode = role === 'spectator' ? 'spectate' : 'p2p';
    appState.mySeat = isHost ? 0 : 1;

    if (isHost) {
      const rules = Core.normalizeRules(Object.assign({}, appState.rules, { playerCount: Math.max(2, appState.rules.playerCount), allFaceUp: false }));
      appState.rules = rules;
      appState.game = Core.createGame({
        rules,
        seats: buildSeatConfigs(rules, 'p2p').map((s, idx) => ({ isHuman: idx === 0, aiLevel: s.aiLevel || 5 }))
      });
      Core.dealRound(appState.game, { autoRebuy: true, skipUndo: true });
      runP2pCryptoSealAndSync();
    }

    const tp = new P2P.PeerTransport({
      mode: transportMode,
      roomCode,
      isHost,
      role,
      onStatus: (st) => {
        if (st === 'ready') {
          updateRoomInfoUI();
          if (isHost) showToast(t('toastRoomCreated', { code: roomCode }));
          else showToast(role === 'spectator' ? t('toastSpectateJoined', { code: roomCode }) : t('toastRoomJoined', { code: roomCode }));
        }
      },
      onPeerJoin: (pid, peerRole) => {
        if (!isHost || !appState.game) return;
        if (peerRole !== 'spectator' && !appState.p2pSeatMap.has(pid)) {
          const used = new Set(appState.p2pSeatMap.values());
          let freeSeat = -1;
          for (let s = 1; s < appState.game.players.length; s++) {
            if (!used.has(s)) { freeSeat = s; break; }
          }
          if (freeSeat < 0) {
            appState.transport.sendTo(pid, { type: '_rejected', reason: 'room_full' });
            return;
          }
          appState.p2pSeatMap.set(pid, freeSeat);
          appState.p2pPeers = Array.from(appState.p2pSeatMap.keys());
          appState.game.players[freeSeat].isHuman = true;
          Core.bumpControllerEpoch(appState.game);
        }
        runP2pCryptoSealAndSync();
        renderAll();
      },
      onPeerLeave: (pid) => {
        if (!isHost || !appState.game) return;
        const seatIdx = appState.p2pSeatMap.get(pid);
        if (Number.isInteger(seatIdx)) {
          if (appState.game.players[seatIdx]) appState.game.players[seatIdx].isHuman = false;
          appState.p2pSeatMap.delete(pid);
          appState.p2pPeers = Array.from(appState.p2pSeatMap.keys());
          Core.bumpControllerEpoch(appState.game);
          scheduleAiIfNeeded();
        }
        broadcastP2pState();
        renderAll();
      },
      onMessage: (msg, fromPeerId) => {
        if (!msg) return;
        if (isHost && appState.game) {
          // Strict seat lookup — reject spectators / unregistered peers (never trust msg.seat).
          const peerSeat = fromPeerId ? appState.p2pSeatMap.get(fromPeerId) : undefined;
          if (!Number.isInteger(peerSeat)) return;
          if (msg.type === 'tnh_action' && msg.action) {
            const g = appState.game;
            if (g.phase === 'playing' || g.phase === 'banker_turn') {
              const expectedSeat = g.phase === 'banker_turn' ? g.bankerSeat : g.activeSeat;
              if (peerSeat === expectedSeat) {
                const prevPhase = g.phase;
                const res = Core.applyAction(g, msg.action, {
                  skipUndo: true,
                  reqId: msg.reqId,
                  seq: msg.seq,
                  controllerEpoch: msg.controllerEpoch,
                  expectedRoundNo: msg.roundNo
                });
                if (res.ok && !res.duplicate) {
                  if (prevPhase !== 'resolved' && g.phase === 'resolved') {
                    recordSettlementToPersistentScores();
                  }
                  broadcastP2pState();
                  renderAll();
                  scheduleAiIfNeeded();
                }
              }
            }
          } else if (msg.type === 'tnh_bet' && typeof msg.amount !== 'boolean' && msg.amount !== null && msg.amount !== '' && Number.isFinite(Number(msg.amount))) {
            if (peerSeat >= 1 && Core.setBet(appState.game, peerSeat, Number(msg.amount))) {
              broadcastP2pState();
              renderAll();
            }
          } else if (msg.type === 'tnh_rebuy') {
            if (peerSeat >= 1 && Core.freeRebuy(appState.game, peerSeat, appState.game.rules.startChips)) {
              broadcastP2pState();
              renderAll();
            }
          }
        } else if (!isHost && msg.type === 'tnh_state' && msg.state) {
          const incomingRound = Number.isInteger(msg.state.roundNo) ? msg.state.roundNo : 0;
          const incomingSeq = Number.isInteger(msg.state.seq) ? msg.state.seq : 0;
          if (incomingRound < appState.p2pSyncedRound) return;
          if (incomingRound === appState.p2pSyncedRound && incomingSeq < appState.p2pSyncedSeq) return;
          appState.p2pSyncedRound = incomingRound;
          appState.p2pSyncedSeq = incomingSeq;
          if (Number.isInteger(msg.assignedSeat)) appState.mySeat = msg.assignedSeat;
          appState.remoteState = Object.assign({}, msg.state, {
            players: Array.isArray(msg.state.players) ? msg.state.players : [],
            seenCards: Array.isArray(msg.state.seenCards) ? msg.state.seenCards : [],
            legalActions: Array.isArray(msg.state.legalActions) ? msg.state.legalActions : [],
            log: Array.isArray(msg.state.log) ? msg.state.log : []
          });
          if (!appState.game) {
            appState.game = Core.createGame({ rules: msg.state.rules });
          }
          appState.game.cryptoVerified = msg.state.cryptoVerified;
          updateRoomInfoUI();
          renderAll();
        }
      }
    });
    appState.transport = tp;
    tp.start();
    renderAll();
  }

  function startPassPlay(seatCount, allFaceUp) {
    const n = Math.max(2, Math.min(4, Number(seatCount) || 2));
    appState.rules = Core.normalizeRules(Object.assign({}, appState.rules, { playerCount: n, allFaceUp: Boolean(allFaceUp) }));
    const seats = [];
    for (let i = 0; i < n; i++) seats.push({ isHuman: true, aiLevel: 5 });
    startNewGame({ mode: 'local', rules: appState.rules, seats });
  }

  function leaveToAi() {
    if (appState.transport) {
      appState.transport.leaveVoluntarily();
      closeP2pTransport();
    }
    appState.mode = 'solo';
    appState.remoteState = null;
    startNewGame({ mode: 'solo' });
    showToast(t('toastLeftAi'));
  }

  function bindEvents() {
    // Global dialog close buttons
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => {
        const d = el(btn.dataset.close);
        if (d && d.open) d.close();
      });
    }

    el('language').addEventListener('change', ev => {
      appState.langPref = ev.target.value;
      persistPrefs();
      applyLanguage();
    });
    el('levelSelect').addEventListener('change', ev => {
      appState.aiLevel = Math.max(1, Math.min(6, Number(ev.target.value) || 5));
      if (appState.game) {
        appState.game.dealer.aiLevel = appState.aiLevel;
        for (const p of appState.game.players) {
          if (!p.isHuman) p.aiLevel = appState.aiLevel;
        }
      }
      persistPrefs();
      renderAll();
    });

    // Appearance selectors (unified in Help dialog)
    const helpFelt = el('helpFeltSelect');
    if (helpFelt) helpFelt.addEventListener('change', ev => {
      appState.felt = ev.target.value;
      persistPrefs();
      applyAppearance();
    });
    const helpFour = el('helpFourColor');
    if (helpFour) helpFour.addEventListener('change', ev => {
      appState.fourColor = Boolean(ev.target.checked);
      persistPrefs();
      renderAll();
    });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        appState.shellTheme = btn.dataset.swatch || 'warm';
        persistPrefs();
        applyShellTheme();
      });
    });
    const helpShellColor = el('helpShellColor');
    if (helpShellColor) {
      helpShellColor.addEventListener('input', ev => {
        appState.shellCustomColor = ev.target.value;
        appState.shellTheme = 'custom';
        persistPrefs();
        applyShellTheme();
      });
    }

    function applySeatBet(amount) {
      const g = appState.game;
      const vs = appState.remoteState || (g ? Core.getVisibleState(g, getViewerSeat(), { fairStrict: false }) : null);
      if (!vs) return;
      const seatIdx = getBetTargetSeat(vs);
      if (seatIdx < 0) return;
      if (appState.mode === 'p2p' && !appState.isHost) {
        if (appState.transport) {
          appState.transport.sendTo(appState.transport.hostPeerId, {
            type: 'tnh_bet',
            seat: seatIdx,
            amount: Number(amount) || vs.rules.defaultBet
          });
        }
        return;
      }
      if (g && Core.setBet(g, seatIdx, Number(amount) || g.rules.defaultBet)) {
        el('betInput').value = String(g.players[seatIdx].pendingBet);
        renderActionButtons(Core.getVisibleState(g, getViewerSeat(), { fairStrict: false }));
      }
    }

    // Core table actions
    el('hitBtn').addEventListener('click', () => handlePlayerMove('hit'));
    el('standBtn').addEventListener('click', () => handlePlayerMove('stand'));
    el('betInput').addEventListener('change', () => applySeatBet(el('betInput').value));
    el('dealBtn').addEventListener('click', () => {
      const inBet = el('betInput');
      if (inBet) applySeatBet(inBet.value);
      dealNextRound();
    });
    el('rebuyBtn').addEventListener('click', () => {
      const g = appState.game;
      const vs = appState.remoteState || (g ? Core.getVisibleState(g, getViewerSeat(), { fairStrict: false }) : null);
      if (!vs) return;
      const seatIdx = getBetTargetSeat(vs);
      if (seatIdx < 0) return;
      if (appState.mode === 'p2p' && !appState.isHost) {
        if (appState.transport) {
          appState.transport.sendTo(appState.transport.hostPeerId, { type: 'tnh_rebuy', seat: seatIdx });
        }
        return;
      }
      if (!g) return;
      if (Core.freeRebuy(g, seatIdx, g.rules.startChips)) {
        persistPrefs();
        showToast(t('toastRebuy'));
        renderAll();
      }
    });

    for (const btn of document.querySelectorAll('.chip-btn[data-chip]')) {
      btn.addEventListener('click', () => {
        const add = Number(btn.dataset.chip) || 10;
        const cur = Number(el('betInput').value) || 0;
        applySeatBet(cur + add);
      });
    }
    el('chipMaxBtn').addEventListener('click', () => {
      const g = appState.game;
      const vs = appState.remoteState || (g ? Core.getVisibleState(g, getViewerSeat(), { fairStrict: false }) : null);
      if (!vs) return;
      const seatIdx = getBetTargetSeat(vs);
      const seat = seatIdx >= 0 ? vs.players[seatIdx] : null;
      if (!seat) return;
      applySeatBet(Math.min(vs.rules.maxBet, seat.chips));
    });
    el('chipClearBtn').addEventListener('click', () => {
      const g = appState.game;
      const vs = appState.remoteState || (g ? Core.getVisibleState(g, getViewerSeat(), { fairStrict: false }) : null);
      if (!vs) return;
      applySeatBet(vs.rules.minBet);
    });

    // Toolbar
    el('undoBtn').addEventListener('click', requestUndo);
    el('redoBtn').addEventListener('click', handleRedo);
    el('undoAcceptBtn').addEventListener('click', () => {
      el('undoReqDialog').close();
      if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      if (appState.game && Core.canUndo(appState.game)) {
        cancelAiTimer();
        Core.undo(appState.game);
        appState.resultDismissedRound = -1;
        appState.curtainClearedKey = '';
        appState.lastRecordedRoundKey = '';
        if (appState.mode === 'p2p' && appState.isHost) broadcastP2pState();
        renderAll();
        showToast(t('toastUndoOk'));
      }
    });
    el('undoDeclineBtn').addEventListener('click', () => {
      el('undoReqDialog').close();
      showToast(t('toastUndoDenied'));
    });
    const toggleEval = () => {
      appState.evalOn = !appState.evalOn;
      if (appState.evalOn) {
        if (window.innerWidth <= 959) setTab('eval');
        else setSideTab('eval');
      }
      renderAll();
    };
    el('evalToggleBtn').addEventListener('click', toggleEval);
    const evalTagBtn = el('evalStatusTag');
    if (evalTagBtn) evalTagBtn.addEventListener('click', toggleEval);
    el('newRoundBtn').addEventListener('click', () => {
      if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      if (appState.game && appState.game.phase !== 'resolved' && appState.mode !== 'puzzle') {
        dealNextRound();
      } else {
        startNewGame({ mode: appState.mode === 'puzzle' ? 'solo' : appState.mode });
        if (appState.mode === 'p2p' && appState.isHost) runP2pCryptoSealAndSync();
      }
    });
    el('modeBtn').addEventListener('click', () => {
      syncModeDialogFromState();
      el('modeDialog').showModal();
    });

    // Result overlay
    el('resultNextBtn').addEventListener('click', dealNextRound);
    const dismissBtn = el('resultDismissBtn');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        if (appState.game) appState.resultDismissedRound = appState.game.roundNo;
        el('roundResult').hidden = true;
      });
    }
    el('resultReplayBtn').addEventListener('click', () => {
      if (appState.game) appState.resultDismissedRound = appState.game.roundNo;
      el('roundResult').hidden = true;
      setSideTab('record');
    });
    el('resultShareBtn').addEventListener('click', () => openShareDialog());

    // Mobile & Desktop side tabs
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.addEventListener('click', () => setTab(btn.dataset.tabTarget));
    }
    for (const btn of document.querySelectorAll('.side-tab-btn')) {
      btn.addEventListener('click', () => setSideTab(btn.dataset.sideTarget));
    }

    // Score reset
    el('resetScoreBtn').addEventListener('click', () => {
      if (isMultiplayer()) appState.multiScores = { hands: 0, wins: 0, losses: 0, pushes: 0, specials: 0, net: 0 };
      else appState.soloScores = { hands: 0, wins: 0, losses: 0, pushes: 0, specials: 0, net: 0 };
      if (appState.game) {
        for (const p of appState.game.players) p.stats = { hands: 0, wins: 0, losses: 0, pushes: 0, specials: 0, netTotal: 0 };
      }
      persistPrefs();
      renderAll();
      showToast(t('toastScoresReset'));
    });

    // Pass curtain reveal
    el('curtainRevealBtn').addEventListener('click', () => {
      const curtain = el('passCurtain');
      if (curtain && curtain.dataset.pendingKey) {
        appState.curtainClearedKey = curtain.dataset.pendingKey;
      }
      renderAll();
    });

    // Mode dialog controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        appState.draftMode = btn.dataset.mode;
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        el('p2pLobbyBox').hidden = appState.draftMode !== 'p2p';
        if (appState.draftMode === 'local' && Number(el('rPlayerCount').value) < 2) {
          el('rPlayerCount').value = '2';
          renderSeatConfigRows();
        }
      });
    }
    el('rPlayerCount').addEventListener('change', renderSeatConfigRows);
    el('rBankerMode').addEventListener('change', () => {
      if (el('rBankerMode').value !== 'fixed' && Number(el('rPlayerCount').value) < 2) {
        el('rPlayerCount').value = '2';
        renderSeatConfigRows();
      }
    });
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.addEventListener('click', () => {
        const preset = Core.RULE_PRESETS[btn.dataset.preset];
        if (!preset) return;
        for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        el('rDecks').value = String(preset.decks);
        el('rTieRule').value = preset.tieRule;
        el('rFiveCardMult').value = String(preset.fiveCardMult);
        el('rDealerRule').value = preset.dealerRule;
        el('rBankerMode').value = preset.bankerMode;
        el('rFiveCourt').checked = preset.fiveCourt;
        el('rKingTenHalf').checked = preset.kingTenHalf;
        el('rBankerSpecialMult').checked = preset.bankerSpecialMult;
        if (preset.bankerMode !== 'fixed' && Number(el('rPlayerCount').value) < 2) {
          el('rPlayerCount').value = '2';
          renderSeatConfigRows();
        }
      });
    }
    el('applyModeBtn').addEventListener('click', applyModeDialog);

    // P2P Lobby buttons
    el('createRoomBtn').addEventListener('click', () => {
      readRulesFromModeDialog('p2p');
      el('modeDialog').close();
      startP2P({ isHost: true, role: 'player' });
    });
    el('joinRoomBtn').addEventListener('click', () => {
      const code = P2P ? P2P.normalizeRoomCode(el('joinRoomInput').value) : '';
      if (code.length !== 4) { showToast(t('toastInvalidRoom')); return; }
      el('modeDialog').close();
      startP2P({ isHost: false, roomCode: code, role: 'player' });
    });
    el('spectateBtn').addEventListener('click', () => {
      const code = P2P ? P2P.normalizeRoomCode(el('joinRoomInput').value) : '';
      if (code.length !== 4) { showToast(t('toastInvalidRoom')); return; }
      el('modeDialog').close();
      startP2P({ isHost: false, roomCode: code, role: 'spectator' });
    });
    el('leaveToAiBtn').addEventListener('click', leaveToAi);
    el('disconnectBtn').addEventListener('click', () => {
      closeP2pTransport();
      appState.mode = 'solo';
      startNewGame({ mode: 'solo' });
    });

    // Record IO
    el('ioBtn').addEventListener('click', openIoDialog);
    el('ioCopyBtn').addEventListener('click', () => copyText(el('ioTextarea').value));
    el('ioDownloadBtn').addEventListener('click', () => {
      const blob = new Blob([el('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', u);
      a.download = 'ten-and-half-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    });
    el('ioImportBtn').addEventListener('click', () => {
      if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      const res = Core.importRecord(el('ioTextarea').value);
      if (!res.ok) {
        el('ioStatus').textContent = t('toastImportFail', { err: res.error });
        return;
      }
      cancelAiTimer();
      appState.game = res.state;
      appState.rules = Object.assign({}, res.state.rules);
      el('ioDialog').close();
      showToast(t('toastImported'));
      renderAll();
    });

    // Puzzles
    el('puzzleBtn').addEventListener('click', openPuzzleDialog);
    el('puzzleHintBtn').addEventListener('click', () => {
      const pz = appState.game && appState.game.puzzleId
        ? Core.PUZZLES.find(p => p.id === appState.game.puzzleId) : null;
      if (pz) showToast(t(pz.hintKey));
    });
    const pzNext = el('puzzleNextBtn');
    if (pzNext) pzNext.addEventListener('click', () => {
      const curId = appState.game && appState.game.puzzleId;
      const idx = Core.PUZZLES.findIndex(p => p.id === curId);
      const nextPz = Core.PUZZLES[(idx + 1) % Core.PUZZLES.length];
      if (nextPz) loadPuzzle(nextPz.id);
    });
    const pzShare = el('puzzleShareBtn');
    if (pzShare) pzShare.addEventListener('click', () => {
      const curId = appState.game && appState.game.puzzleId;
      if (!curId) return;
      const u = new URL(location.href);
      u.search = '';
      u.searchParams.set('lang', appState.lang);
      u.hash = 'puzzle=' + encodeURIComponent(curId);
      openShareDialog(u.toString());
    });

    // Share & Help
    el('shareBtn').addEventListener('click', () => openShareDialog());
    el('shareCopyLinkBtn').addEventListener('click', () => copyText(el('shareUrlInput').value));
    el('shareCopyRecordBtn').addEventListener('click', () => {
      if (appState.game) copyText(Core.exportRecord(appState.game));
    });
    el('shareNativeBtn').addEventListener('click', () => {
      if (typeof navigator.share === 'function') {
        navigator.share({ title: t('appTitle'), url: el('shareUrlInput').value }).catch(() => {});
      }
    });
    el('help').addEventListener('click', () => el('helpDialog').showModal());

    // Keyboard shortcuts (Desktop flow: H=Hit, S=Stand, Enter/Space=Deal, Z=Undo, ?=Help, Esc=Close)
    document.addEventListener('keydown', ev => {
      if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
      if (ev.key === 'Escape') {
        for (const d of document.querySelectorAll('dialog[open]')) d.close();
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      if (el('passCurtain') && !el('passCurtain').hidden) return;
      if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey) {
        el('helpDialog').showModal();
        return;
      }
      if (ev.altKey) return;
      const k = ev.key.toLowerCase();
      if (k === 'h' && !ev.ctrlKey && !ev.metaKey) {
        const hitBtn = el('hitBtn');
        if (hitBtn && !hitBtn.disabled && !el('playControls').hidden) {
          ev.preventDefault();
          handlePlayerMove('hit');
        }
      } else if (k === 's' && !ev.ctrlKey && !ev.metaKey) {
        const standBtn = el('standBtn');
        if (standBtn && !standBtn.disabled && !el('playControls').hidden) {
          ev.preventDefault();
          handlePlayerMove('stand');
        }
      } else if (k === 'z' && (!ev.ctrlKey || ev.ctrlKey)) {
        const undoBtn = el('undoBtn');
        if (undoBtn && !undoBtn.disabled) {
          ev.preventDefault();
          requestUndo();
        }
      } else if ((ev.key === 'Enter' || ev.key === ' ') && !ev.ctrlKey && !ev.metaKey) {
        if (ev.target && ev.target.tagName === 'BUTTON') return;
        const dealBtn = el('dealBtn');
        if (dealBtn && !dealBtn.disabled && !el('betControls').hidden) {
          ev.preventDefault();
          dealBtn.click();
        }
      }
    });

    // Fatal error escape hatch
    el('fatalResetBtn').addEventListener('click', () => {
      safeRemoveStorage();
      location.replace(location.href);
    });
    el('fatalReloadBtn').addEventListener('click', () => location.replace(location.href));
    window.addEventListener('error', ev => {
      el('fatalMsg').textContent = String((ev && ev.message) || 'Unknown error');
      el('fatalOverlay').hidden = false;
    });
    window.addEventListener('unhandledrejection', ev => {
      el('fatalMsg').textContent = String((ev && ev.reason && ev.reason.message) || ev.reason || 'Unhandled rejection');
      el('fatalOverlay').hidden = false;
    });
  }

  function applyUrlDeepLink() {
    const hash = (location.hash || '').replace(/^#/, '');
    if (hash) {
      const params = new URLSearchParams(hash);
      const rCode = params.get('rules');
      if (rCode) appState.rules = Core.decodeRulesCode(rCode);
      const pzId = params.get('puzzle');
      if (pzId && Core.PUZZLES.some(p => p.id === pzId)) {
        loadPuzzle(pzId);
        return true;
      }
    }
    const room = new URLSearchParams(location.search).get('room');
    if (room && P2P) {
      const norm = P2P.normalizeRoomCode(room);
      if (norm.length === 4) {
        startP2P({ isHost: false, roomCode: norm, role: 'player' });
        return true;
      }
    }
    return false;
  }

  // Expose safe read/test hooks for E2E verification & installed-app update guard
  window.tenHalfCanReplace = () => !appState.game || appState.game.phase === 'betting' || appState.game.phase === 'resolved';
  window.TenHalfApp = {
    getState: () => {
      const g = appState.game;
      return {
        mode: appState.mode,
        room: appState.roomCode,
        phase: g ? g.phase : null,
        roundNo: g ? g.roundNo : 0,
        bankerSeat: g ? g.bankerSeat : -1,
        cryptoVerified: g ? g.cryptoVerified : null,
        rules: g ? Object.assign({}, g.rules) : null
      };
    },
    loadPuzzle,
    startPassPlay,
    startLocalP2P: opts => startP2P(Object.assign({ transport: 'local' }, opts)),
    leaveToAi,
    resetAll: () => { safeRemoveStorage(); startNewGame({ mode: 'solo' }); }
  };

  function boot() {
    populateSelectors();
    applyAppearance();
    initPaneResizer();
    bindEvents();
    applyLanguage();
    const handledDeepLink = applyUrlDeepLink();
    if (!handledDeepLink) {
      startNewGame({ mode: 'solo', rules: appState.rules });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
