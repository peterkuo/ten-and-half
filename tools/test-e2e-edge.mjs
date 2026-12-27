// Gate 6b: Real Headless Edge CDP Dual-Viewport, Button Liveness, i18n RTL/DE, Corrupted Storage & Dual-Tab P2P E2E
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'tnh-edge-'));
const debugPort = 9450 + Math.floor(Math.random() * 380);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

const openClients = [];
async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch { /* ignore */ }
  openClients.push(c);
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane + core interaction + buttons ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`({
    lang: document.documentElement.lang,
    version: document.getElementById('version')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
    mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
    feltTop: Math.round(document.getElementById('tableFelt').getBoundingClientRect().top),
    topbarTop: Math.round(document.querySelector('.topbar').getBoundingClientRect().top),
    feltLeft: Math.round(document.getElementById('tableFelt').getBoundingClientRect().left),
    topbarLeft: Math.round(document.querySelector('.topbar').getBoundingClientRect().left),
    dealerCardW: Math.round(document.querySelector('#dealerCards svg.pcard-svg')?.getBoundingClientRect().width || 0),
    seatCardW: Math.round(document.querySelector('#seatsArc svg.pcard-svg')?.getBoundingClientRect().width || 0),
    heroSeatLabel: document.querySelector('#seatsArc .seat-name')?.textContent || '',
    dealerSvgs: document.querySelectorAll('#dealerCards svg.pcard-svg').length,
    seatSvgs: document.querySelectorAll('#seatsArc svg.pcard-svg').length,
    matrixCells: document.querySelectorAll('#cardMatrixWrap .cm-cell').length,
    evalTagTag: document.getElementById('evalStatusTag')?.tagName,
    undoText: document.getElementById('undoBtn')?.textContent,
    fwdText: document.getElementById('redoBtn')?.textContent,
    moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
    feedbackHref: document.getElementById('feedbackLink')?.getAttribute('href')
  })`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.ok(Math.abs(dInfo.feltTop - dInfo.topbarTop) <= 4, `Desktop left table top (${dInfo.feltTop}) must align with right topbar (${dInfo.topbarTop})`);
  assert.ok(dInfo.topbarLeft > dInfo.feltLeft + 600, `Topbar must sit inside right sidebar (feltLeft=${dInfo.feltLeft}, topbarLeft=${dInfo.topbarLeft})`);
  assert.ok(dInfo.dealerCardW >= 80 && dInfo.seatCardW >= 85, `Desktop cards should scale up (dealer=${dInfo.dealerCardW}, seat=${dInfo.seatCardW})`);
  assert.match(dInfo.heroSeatLabel, /1 號位（你）/, 'Hero seat must explicitly label seat position + (你)');
  assert.equal(dInfo.evalTagTag, 'BUTTON', 'Eval status pill must be a real clickable <button>');
  assert.equal(dInfo.dealerSvgs, 1, 'Banker starts with 1 hidden hole card');
  assert.equal(dInfo.seatSvgs, 1, 'Hero starts with 1 hole card');
  assert.equal(dInfo.matrixCells, 52, '4x13 matrix must show 52 cells');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  assert.match(dInfo.feedbackHref, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=ten-and-half&v=v\d{3,}&lang=zh-TW$/);

  // R163 shell themes, R168 dialog order, R100 language in Help, resizable sidebar check
  assert.equal(await desk.client.eval(`!document.querySelector('header .lang-select')`), true, 'R100: #language must not be in header');
  assert.equal(await desk.client.eval(`document.querySelector('dialog')?.id`), 'helpDialog', 'R168: helpDialog must be first <dialog>');
  const rzCheck = await desk.client.eval(`(() => {
    const rz = document.getElementById('paneResizer');
    const before = document.querySelector('.topbar').getBoundingClientRect().width;
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    const after = document.querySelector('.topbar').getBoundingClientRect().width;
    const cmH = document.querySelector('#cardMatrixWrap .cm-cell')?.getBoundingClientRect().height || 0;
    rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const reset = document.querySelector('.topbar').getBoundingClientRect().width;
    return { before, after, cmH, reset };
  })()`);
  assert.ok(rzCheck.after >= rzCheck.before + 50, 'Sidebar resizer must widen sidebar: ' + JSON.stringify(rzCheck));
  assert.ok(rzCheck.cmH >= 24, 'Tracker matrix cells must scale up when widened: ' + JSON.stringify(rzCheck));
  assert.ok(Math.abs(rzCheck.reset - 344) <= 2, 'Double-click resizer must reset to 344px: ' + JSON.stringify(rzCheck));
  const shCheck = await desk.client.eval(`(() => {
    document.getElementById('help').click();
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="stone"]').click();
    const stone = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]').click();
    const dark = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    const inp = document.getElementById('helpShellColor');
    inp.value = '#182430'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    const custom = document.documentElement.dataset.shell + ':' + document.documentElement.dataset.themeTone;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    document.getElementById('helpDialog').close();
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    const lobbyTitle = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent;
    document.getElementById('modeDialog').close();
    return { stone, dark, custom, lobbyTitle };
  })()`);
  assert.equal(shCheck.stone, 'stone:light');
  assert.equal(shCheck.dark, 'pineDark:dark');
  assert.equal(shCheck.custom, 'custom:dark');
  assert.equal(shCheck.lobbyTitle, '連線大廳', 'P2P lobby title must be localized in Mode menu');

  // Load puzzle p1-four-court, toggle ◎ Eval, confirm EV table shows Hit > Stand, and verify #evalStatusTag real toggle!
  await desk.client.eval(`window.TenHalfApp.loadPuzzle('p1-four-court')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalTxt = await desk.client.eval(`document.getElementById('evalBody').textContent`);
  assert.match(evalTxt, /1\.9439/, 'Eval must display exact EV for p1-four-court');
  assert.match(evalTxt, /爆牌/, 'Eval must display bust probability');
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true');
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'false', '#evalStatusTag must toggle eval OFF');
  assert.match(await desk.client.eval(`document.getElementById('evalStatusTag').textContent`), /關閉/);
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', '#evalStatusTag must toggle eval ON');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Stand -> AI banker settles -> × dismiss button closes overlay -> Undo -> Forward symmetry
  await desk.client.eval(`document.getElementById('standBtn').click()`);
  await wait(1200);
  assert.equal(await desk.client.eval(`window.TenHalfApp.getState().phase`), 'resolved');
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), false, 'Settlement overlay must be visible');
  await desk.client.eval(`document.getElementById('resultDismissBtn').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, 'Settlement × button must dismiss overlay');
  assert.equal(await desk.client.eval(`window.TenHalfApp.getState().phase`), 'resolved');
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.TenHalfApp.getState().phase`), 'playing');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.TenHalfApp.getState().phase`), 'resolved');

  // Button Liveness checks (Help, Puzzles, Eval off/on, Reset scores, New round)
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('helpDialog').open`), true);
  await desk.client.eval(`document.getElementById('close').click()`);
  await desk.client.eval(`document.getElementById('puzzleBtn').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#puzzleList .puzzle-item').length`), 10);
  await desk.client.eval(`document.querySelector('#puzzleDialog .dialog-close').click()`);
  await desk.client.eval(`document.getElementById('resetScoreBtn').click()`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('appToast').textContent.length > 0`), true);
  await desk.client.eval(`document.getElementById('newRoundBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.TenHalfApp.getState().phase`), 'playing');

  // Record Export -> Paste Import roundtrip (#ioDialog)
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^TENHALF-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Mode dialog open & 4-seat rotating banker switch (consistent seat position labels across table, scoreboard & log)
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(150);
  await desk.client.eval(`document.getElementById('rPlayerCount').value = '4'; document.getElementById('rPlayerCount').dispatchEvent(new Event('change')); document.getElementById('rBankerMode').value = 'rotate'; document.getElementById('rBankerMode').dispatchEvent(new Event('change')); document.getElementById('applyModeBtn').click()`);
  await wait(250);
  const fourSeatCheck = await desk.client.eval(`({
    bankerSeat: window.TenHalfApp.getState().bankerSeat,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    seatNames: [...document.querySelectorAll('#seatsArc .seat-name')].map(el => el.textContent),
    sbNames: [...document.querySelectorAll('#scoreboardGrid .sb-name')].map(el => el.textContent),
    logText: document.getElementById('actionLog').textContent
  })`);
  assert.ok(fourSeatCheck.bankerSeat >= 0, 'Rotate mode must assign a player banker seat!');
  assert.equal(fourSeatCheck.overflow, false, '4-seat desktop must have 0px horizontal overflow!');
  assert.deepEqual(fourSeatCheck.seatNames, ['1 號位（你）', '2 號位（電腦）', '3 號位（電腦）', '4 號位（電腦）']);
  assert.deepEqual(fourSeatCheck.sbNames, ['1 號位（你）', '2 號位（電腦）', '3 號位（電腦）', '4 號位（電腦）']);
  assert.match(fourSeatCheck.logText, /[1-4] 號位/);

  // Pass & Play anti-peek curtain check + tracker matrix masked!
  await desk.client.eval(`window.TenHalfApp.startPassPlay(2, false)`);
  await wait(200);
  const curtainCheck = await desk.client.eval(`({
    curtainOpen: !document.getElementById('passCurtain').hidden,
    trackerHidden: document.getElementById('cardMatrixWrap').hidden
  })`);
  assert.equal(curtainCheck.curtainOpen, true, 'Pass & Play must show anti-peek curtain');
  assert.equal(curtainCheck.trackerHidden, true, 'Tracker matrix must be hidden while curtain is active!');
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // ---- 2. Mobile 390x844 full-viewport + 4 bottom tabs + 0px horizontal overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  await mob.client.eval(`window.TenHalfApp.loadPuzzle('p7-king-ten-half-shot')`);
  await wait(200);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);
  const mobFixCheck = await mob.client.eval(`(() => {
    const modeR = document.getElementById('modeBtn').getBoundingClientRect();
    const undoR = document.getElementById('undoBtn').getBoundingClientRect();
    const pzNext = document.getElementById('puzzleNextBtn').getBoundingClientRect();
    const pzShare = document.getElementById('puzzleShareBtn').getBoundingClientRect();
    return {
      modeVisible: modeR.width > 0 && modeR.height >= 40,
      undoVisible: undoR.width > 0 && undoR.height >= 40,
      puzzleBtns: pzNext.width > 0 && pzShare.width > 0,
      noFakeInstant: !document.getElementById('rDealerInstant')
    };
  })()`);
  assert.equal(mobFixCheck.modeVisible, true, 'Mobile table must show visible #modeBtn');
  assert.equal(mobFixCheck.undoVisible, true, 'Mobile table must show visible #undoBtn');
  assert.equal(mobFixCheck.puzzleBtns, true, 'Puzzle banner must show Next and Challenge buttons');
  assert.equal(mobFixCheck.noFakeInstant, true, 'Fake #rDealerInstant switch must be removed');
  assert.equal(await mob.client.eval(`document.querySelectorAll('.mobile-tabs .tab-btn').length`), 4);
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }

  // ---- 3. Extreme locales: de longest text & ar RTL ----
  const deTab = await openTab(url + '?lang=de');
  watchErrors(deTab.client, 'de');
  await deTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);
  assert.ok(await deTab.client.eval(`document.documentElement.scrollWidth <= window.innerWidth`), 'German mobile overflow!');

  const arTab = await openTab(url + '?lang=ar');
  watchErrors(arTab.client, 'ar');
  await arTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);
  assert.equal(await arTab.client.eval(`document.documentElement.dir`), 'rtl');
  assert.ok(await arTab.client.eval(`document.documentElement.scrollWidth <= window.innerWidth`), 'Arabic RTL mobile overflow!');

  // ---- 4. Corrupted storage resilience ----
  const badStore = await openTab(url);
  watchErrors(badStore.client, 'corrupt-store');
  await badStore.client.eval(`window['local'+'Storage'].setItem('ten-and-half:state:v1', '{broken json!!!'); location.replace(location.href);`);
  await wait(550);
  assert.equal(await badStore.client.eval(`document.querySelectorAll('#seatsArc svg.pcard-svg').length`), 1);

  // ---- 5. Dual-window same-browser P2P (Host + Guest Mental Poker SRA!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`window.TenHalfApp.startLocalP2P({ isHost: true, roomCode: 'NH88', role: 'player' })`);
  await wait(650);
  await guest.client.eval(`window.TenHalfApp.startLocalP2P({ isHost: false, roomCode: 'NH88', role: 'player' })`);
  await wait(550);
  const p2pH = await host.client.eval(`window.TenHalfApp.getState()`);
  const p2pG = await guest.client.eval(`window.TenHalfApp.getState()`);
  assert.equal(p2pH.room, 'NH88');
  assert.equal(p2pG.room, 'NH88');
  assert.equal(p2pH.cryptoVerified, true, 'Host P2P round must pass SRA proof verification');
  assert.equal(p2pG.cryptoVerified, true, 'Guest P2P state must reflect SRA verified status');
  const guestLogCount = await guest.client.eval(`document.querySelectorAll('#actionLog li').length`);
  assert.ok(guestLogCount >= 1, 'Guest P2P action log must sync from host');

  // ---- 6. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#dealerCards svg.pcard-svg').length`), 1);
  assert.equal(await off.client.eval(`document.querySelectorAll('#cardMatrixWrap .cm-cell').length`), 52);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px, mobile(390x844)=${mOv0}px, 4-tabs=OK, de/ar-rtl=0px, curtain+trackerMask=OK, rotate-banker=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/fwd/io=OK, corrupt-store=OK, p2p-sra-dual-tab=OK, offline-file=OK, errors=0`);
} catch (err) {
  console.error('E2E FAILED:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) {
    try { c.close(); } catch { /* ignore */ }
  }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  try { server.closeAllConnections?.(); } catch { /* ignore */ }
  try { server.close(); } catch { /* ignore */ }
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
