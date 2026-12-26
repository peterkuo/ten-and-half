# Ten and a Half Classic (十點半)

A free, zero-dependency static Web App implementing Taiwan's classic Lunar New Year poker card game **Ten and a Half (十點半)**.

- **Live site** *(pending GitHub repo creation after rate-limit cooldown)*: `https://peterkuo.github.io/ten-and-half/`
- **Public directory**: `https://peterkuo.github.io/webApps/`
- **License**: [MIT License](./LICENSE) — Copyright © 2026 TaiOne (*"I write under the pen name TaiOne, which sounds like Taiwan."*)

## Features

- **1–4 Player Seats vs Banker**: Play Solo vs AI, Pass & Play (with full-screen anti-peek curtain & hidden card tracker), or Online P2P (4-char room code, QR `<svg>`, up to 8 read-only spectators).
- **Fixed or Rotating Banker**: Choose fixed AI Banker, round-by-round rotation (`rotate`), or `winner_takes` New Year grab mode where special / 10.5 winners take the banker seat.
- **Exact Half-Point Integer Core**: `J/Q/K = 0.5`, `A = 1`, `2–10 = face value`, stored as `halfPoints = points * 2` (target `21` = `10.5`). Supports Five-Court (`×5`), King 10.5 (`×3`), 5-Card Charlie (`×2`/`×3`), Natural 10.5 (`×2`), Banker-wins-tie vs Push, Smart / `≥7.5` / `≥8.0` banker rules, and 1–2 deck shoes.
- **Human-Ceiling Finite-Shoe DP EV Engine (Lv.1–Lv.6)**: Exact 11-bucket finite-deck card-removal dynamic programming (`210` states) strictly calibrated via zero-variance Duplicate EV-Loss (`L6 = 0.00000`). Strictly zero-peek!
- **Real-Time ◎ Evaluation & 4×13 Card Tracker**: Displays exact Hit vs Stand EV, next-card bust %, 10.5 / 5-Card odds, and highlights remaining `J/Q/K` half-point cards in gold and `A/2/3` small cards in green.
- **10 Classic Strategy & Counting Puzzles**: Sharable deep links & QR codes, plus full `TENHALF-RECORD v1` export/download/paste-restore.
- **Online P2P & SRA Fairness Proof**: 4-char room code, QR `<svg>`, up to 8 read-only spectators (zero hole cards). The host deals and runs local 257-bit Mental Poker (SRA) proof verification (`mental-poker.js`, zero external CDN) each round; AI seats run transparently on the host device.
- **18 Languages, 4 Table Felts, 4-Color Suits & Standalone Offline HTML**: Works completely offline via `offline.html` (`Ctrl+S` / `⌘S`; excludes online P2P).
- **Pure Casual Entertainment**: Virtual chips only with one-click free rebuy at zero balance — zero real money, zero top-ups, zero gambling links.

## Add to Home Screen

- **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen**, enable **Open as Web App** if shown, then tap **Add**.
- **Android (Chrome)**: Open the browser menu → **Install app** or **Add to Home screen**.

## Privacy & Analytics

- Local game preferences and separate Solo / Multiplayer cumulative stats stay strictly inside your browser storage.
- Online page views on the official GitHub Pages URL only send one anonymous, parameter-free visit ping to GoatCounter (`https://taione.goatcounter.com/count`). Offline HTML, localhost, and `file://` never send analytics.
- Feedback link in **?** opens `https://peterkuo.github.io/webApps/feedback/` only when tapped by you.

## Local Development & Verification

```bash
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 60
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node ../webapp-kit/tools/stability-lint.mjs ten-and-half --strict
node tools/test-e2e-edge.mjs
```
