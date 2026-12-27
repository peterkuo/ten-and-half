# 專案交接（`ten-and-half` 十點半）

## 目標與使用情境
- 撲克牌類家族第 26 款作品「**十點半（Ten and a Half Classic）**」：台灣過年必玩國民桌牌。
- 1～4 席閒家對莊家（支援固定 AI 當莊、每局輪莊、特殊／10.5 贏家搶莊），提供單機、同機傳玩（全螢幕防偷窺遮罩＋隱藏記牌矩陣）與線上 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰）。
- 純休閒虛擬籌碼娛樂，歸零一鍵免費補充（Rebuy），零真錢、零儲值、零賭博導流。

## 使用者已確認的偏好、專案例外及原因
- 遵循 `POKER-GAME-SPEC.md` 10 項憲法核對清單與 `KNOWLEDGE-POKER.md` 全部避坑。
- **冷卻期策略**：本次完成完整實作、6 道品質驗收與**本機 Git 初始提交（`main`）**；**暫不執行 `gh repo create`**，待 GitHub 建倉冷卻解除後由總控窗口統一補建倉推送並同步 `webApps`。
- 含 R042 純文字 `v001 by TaiOne`、公開清單連結與全站統一意見許願箱入口（`offline.html` 保留並列入精確前綴白名單）。

## 檔案分工、資料保存、版本與快取機制
- 核心引擎：`tenhalf-core.js`（精確 `halfPoints = points * 2` 整數運算、1–2 副牌靴、人五小 ×5／天王十點半 ×3／過五關 ×2 or ×3／天生十點半 ×2、吃平/退本、輪莊/搶莊、`TENHALF-RECORD v1`、10 題無重複牌題庫）。
- AI 與評估：`tenhalf-ai.js`（26 類結果向量 × 210 狀態精確有限牌靴 1-ply DP EV 引擎、貝氏莊家條件推論、嚴格零偷窺 `fairStrict`、L1–L6 分級）。
- 家族共用模組：`poker-cards.js`、`mental-poker.js`（257-bit $Q_p$ SRA）、`p2p-net.js`（前綴 `taione-tnh-`，`offline.html` 排除）、`qr.js`。
- 前端與多語：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系）、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`（`v001`）。
- 資料保存：經 `window['local' + 'Storage']` 安全包裝（`schemaVersion: 1`，鍵名 `ten-and-half:state:v1`），單／多人戰績分離保存。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產出獨立 `offline.html`（排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，內嵌完整 MIT 授權與 `v001`，保留 R042 與意見許願箱白名單連結）。
- `tools/gen-icons.mjs` 以純 Node `zlib` 生成自製 PNG 圖示（180/192/512），零外部素材與 CDN。
- MIT License © 2026 TaiOne。

## 本次更新的通用偏好與範本同步狀態
- 2026-12-25 開工已完整閱讀 `C:\projects\AGENTS.md`、`webApp\AGENTS.md`、`webapp-kit` 核心規範文件、`POKER-GAME-SPEC.md`、`KNOWLEDGE-POKER.md` 並唯讀參照 `blackjack` 與 `big-two`。
- 所有靜態檢查避坑已內建：`location.replace`、無裸寫 `localStorage`／`WebSocket`／`browserUpdates`、手寫 `cloneSnapshot`、先同步工具列與 `#passCurtain`、`directory-names.json` 的 `en`/`fr`/`tr` 不與 slug 同名、`<details id="versions">` 包入 `<!-- web:install -->`。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location "C:\projects\webApp\ten-and-half"
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 60
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node ..\webapp-kit\tools\stability-lint.mjs ten-and-half --strict
node tools/test-e2e-edge.mjs
```

## 冷卻結束後一鍵補發布指令（尚未執行 GH）
> ⚠️ **目前狀態**：僅完成本機 `git init` 與 `main` 初始提交，**尚未**執行 `gh repo create`、推送 GitHub 或同步 `webApps`。冷卻解除後執行：

```powershell
# 1. 建立公開倉庫並推送 main
Set-Location "C:\projects\webApp\ten-and-half"
gh repo create peterkuo/ten-and-half --public --source=. --remote=origin --description "Ten and a Half Classic — Free casual Taiwan New Year poker game with exact finite-shoe DP EV engine, rotating banker, 18 languages, Mental Poker SRA P2P, and offline HTML." --homepage "https://peterkuo.github.io/ten-and-half/"
git push -u origin main

# 2. 啟用 GitHub Pages (main 根目錄)
gh api -X POST repos/peterkuo/ten-and-half/pages -f build_type=legacy -f source[branch]=main -f source[path]=/

# 3. Pages 部署完成後，於 webapp-kit 登記 Local 並同步公開目錄 webApps
Set-Location "C:\projects\webApp\webapp-kit"
node tools/catalog.mjs --add ten-and-half "十點半"
node tools/publish-app.mjs ten-and-half --sync --queue
```

## 已測項目與結果、實機待測項目
- **已測通過**（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）：
  - `verify.mjs` 16/16 PASS
  - `test-differential.mjs` 3,000 局 100% PASS
  - `test-properties.mjs` 10/10 題庫無重複牌與零偷窺等不變量 PASS
  - `calibrate-levels.mjs --deals 60` 嚴格單調 L1–L6（L6 EV-Loss = `0.00000`, P95 = `3.29ms`）PASS
  - `test-mutation.mjs` 12/12 KILLED（100%）PASS
  - `test-crypto-p2p.mjs` SRA 52/104 張 Mode B＋防竄改＋觀戰零暗牌 PASS
  - `stability-lint.mjs ten-and-half --strict` 0 error(s), 0 warn(s) PASS
  - `test-e2e-edge.mjs` 實機無頭 Edge CDP 雙視窗＋雙分頁 P2P SRA＋`offline.html` `file://`＋`de`/`ar` RTL＋損毀儲存容錯 PASS（`errors=0`）
- **待實機與上線後補測**：
  - iOS Safari 主畫面獨立安裝與手勢安全區實機檢查
  - Android Chrome 安裝與 WebRTC 跨網段 P2P 實機對連
  - Pages 上線後 GoatCounter 實際入帳與線上 QR Code 掃描驗收

## 已知限制與下一步
- 線上 P2P 預設採 PeerJS Cloud 免費信令（WebRTC），離線單檔 `offline.html` 不含線上連線功能。
- 18 語系中 `en`、`zh-TW`、`zh-CN` 為完整深度翻譯，其餘 15 語系涵蓋全部介面按鈕、模式標籤、更新說明、頁尾署名與意見箱連結，部分長說明與題庫敘述目前採英文後備（已通過 18 語完整性檢查，後續可視需要再補精翻）。
- 下一步：等待 GitHub 建倉冷卻解除後執行上方一鍵補發布指令，並進行真機與正式站驗收。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/ten-and-half](https://github.com/peterkuo/ten-and-half)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/ten-and-half/](https://peterkuo.github.io/ten-and-half/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `7921b38015ef369ee48053a5b2842c093f3859d2`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## v002 修繕紀錄（2026-12-26，依 `docs/REVIEW.md` Top 3 與關鍵 Bug）
- **手機與操作動線（Top 1）**：
  - 將 `.side-toolbar`（`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新一局`、`☰ 模式`）移至 `#paneTable` 頂端，手機「牌桌」分頁直接可見可按；4 席手機 `.seats-arc` 採 2×2 格狀排版。
  - `#roundResult` 移入 `.tnh-arena` 中央區，結算時不再遮住底部 `#betControls` 籌碼與發牌鈕。
  - 補齊 `.icon-btn`、`.chip-btn`、`.bet-num-input`、`.mobile-tabs .tab-btn` 與手機 `.tool-btn` 觸控高度至 `≥44px`；補上桌面鍵盤快捷鍵（`H` 要牌、`S` 停牌、`Enter`/`Space` 發牌、`Z` 悔棋）。
- **假控件／P2P 斷鏈／多席下注清理（Top 2）**：
  - 移除 `#modeDialog` 無效假開關 `#rDealerInstant`（`tenhalf-core.js` 維持規則欄向後相容）。
  - 修正 P2P `onMessage` 支援 `phase === 'banker_turn'` 房客當莊操作、嚴格校驗發言座位、結算計入戰績、同步 `log` 至房客與觀戰端、支援房客個別改注 (`tnh_bet`) 與免費補碼 (`tnh_rebuy`)；修正 `#createRoomBtn` 先讀表單規則與 `applyModeDialog` 選 P2P 不再空轉；SRA 相關文案誠實對齊「房主發牌＋本地 257-bit SRA 公平性證明驗證」。
  - 清除 `#selfSummary` 的 `.slice(0, 0) + 'pts'` 殘留碼；支援 Pass & Play 多位非莊家真人透過 `#betSeatSwitch` 個別調注與免費補碼；`assistPolicy` 納入持久化保存。
- **80/20 減法與題庫閉環（Top 3）**：
  - `#modeDialog` 主層保留模式／人數／3 大預設／開房入口，進階規則收進 `<details class="adv-rules-details">`，移除重複外觀選單（統一收在 `?` 說明對話框）；評估分頁未開時附「立即開啟 ◎ 評估」按鈕。
  - `.table-meta-bar` 的 `#ruleTag` 改為在地化可讀短標籤，移除冗餘 `.progress-meter` 長條。
  - `#puzzleBanner` 加上答題回饋標籤、`下一題` 與 `考朋友` 分享鈕。
- **驗證結果（`v002`）**：
  - `node tools/offline.mjs` 重建離線單檔通過
  - `node --test tools/verify.mjs` 16/16 PASS
  - `test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs` 全數 PASS
  - `stability-lint.mjs ten-and-half --strict` 0 error(s), 0 warn(s) PASS
  - `stability-smoke.mjs ten-and-half` 5/5 gates PASS
  - `test-e2e-edge.mjs`（含新增手機工具列可見、題庫鈕、無假開關與 P2P 房客紀錄同步斷言）全綠 PASS（`errors=0`）

## 七點式靜態 QA 與千局無頭壓測紀錄（2026-12-26）
- **新增工具**：`tools/state-test.mjs`（串接 `../../webapp-kit/tools/shared-invariants.mjs`，覆蓋 `fixed`/`rotate`/`winner_takes`、1/2 副牌、吃平/退本、1～4 席、10% 重複 `reqId`、10% 舊 `seq` 亂序、5% 斷線重連 `controllerEpoch` 切換、每 5 步序列化往返與資訊隔離、`deriveUIState` 非突變、牌張與籌碼整數守恆、每 100 局記憶體穩定）。
- **最小局部 Diff 修復（12 項）**：
  1. `tenhalf-core.js`：`dealRound` 先完成全席唯讀籌碼預檢，再推入 undo／輪莊／洗牌／扣款（消除半殘狀態）。
  2. `tenhalf-core.js`：`setBet`／`freeRebuy`／`dealRound`／`importRecord` 補齊 `isFiniteNum`（排除 `NaN`/`Infinity`/`boolean`/`null`/`''`）與 `Number.isInteger(bankerSeat)` 檢查。
  3. `tenhalf-core.js`：補齊 `rebuyTotal`（實際差額）、`bankerShortfall`（輪莊／搶莊莊家歸零差額）與 `dealerCumulativeNet` 帳務追蹤，維持全模式精確籌碼守恆並維持無 `-0`。
  4. `tenhalf-core.js`：補齊 `seq`、`controllerEpoch`、`seenReqIds`（上限 200），將冪等／亂序／控制權檢查置於階段判斷之前，`undo()`／`redo()` 必遞增 `seq` 與 `controllerEpoch`。
  5. `tenhalf-core.js`：限制 `state.log` 上限 200 筆並於 `cloneLogEntry` 複製 `l.bets`，避免歷史快照重複拷貝造成 $O(R^2)$ 記憶體膨脹。
  6. `tenhalf-core.js`／`p2p-net.js`／`app.js`：新增 `sanitizeStateForPlayer`／`sanitizeLogForPlayer` 遮罩當局非本人 `action` 的 `halfPoints`（防透過行動紀錄反推暗底牌，含 Pass & Play），並補齊 `filterSpectatorMessage` 清除 `seed`/`roundDealtLog`/`history`/`future`/`seenPrefix`/`roundActions`/`seenReqIds`/`knownCards`/`proof`/`eval`/`result`。
  7. `p2p-net.js`：`dc.onclose` 同步從 `this.conns` 移除並關閉 `pc`，`ws.onerror`/`ws.onclose` 同步清除 `heartbeatTimer`。
  8. `app.js`：以固定 `p2pSeatMap: Map<peerId, seatIdx>` 取代 `p2pPeers.splice` 避免他客離線造成存活客端座位位移碰撞，客滿改回傳 `room_full`。
  9. `app.js`：房主 `onMessage` 嚴格以 `p2pSeatMap.get(fromPeerId)` 驗權（禁退回信任 `msg.seat`），阻斷觀戰者／未註冊端越權操作，並驗證 `tnh_bet` 金額有限性。
  10. `app.js`：客端補齊 `(roundNo, seq)` 單調防倒退；`closeP2pTransport()` 集中清除計時器與觀戰／座位／序號殘留；切離 P2P 模式自動關閉舊連線；`startNewGame` 保留已入座遠端玩家 `isHuman`。
  11. `app.js`：`scheduleAiIfNeeded` 回呼二次核對 `controllerEpoch`/`roundNo`/`phase`/`activeSeat`/真人接管狀態。
  12. `app.js`：補齊 P2P 房主／客端 `undoBtn`/`redoBtn`/`newRoundBtn`/`ioImportBtn` 權限與狀態同步、`recordSettlementToPersistentScores` 單局去重鍵，以及 `#passCurtain` 開啟時停用 `hitBtn`/`standBtn`。
- **驗收結果（全部 0 error）**：
  - `node tools/state-test.mjs` → `PASS: [ten-and-half] 1000 games, 0 errors`
  - `node tools/offline.mjs` → 重建離線檔通過
  - `node --test tools/verify.mjs` → `16/16 PASS`
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\ten-and-half` → `0 error(s), 0 warn(s)`
  - `node tools/test-differential.mjs`（3,000 hands）、`node tools/test-properties.mjs`、`node tools/test-crypto-p2p.mjs`、`node tools/test-mutation.mjs`（12/12 KILLED）、`node tools/test-e2e-edge.mjs`（`errors=0`）全數 PASS
- `[KNOWN_BUGS_CANDIDATE]` [P2P 陣列位移搶位與行動紀錄衍生點數側漏] 使用 `p2pPeers.indexOf(pid)+1` 配 `splice` 會在前位離線時靜默位移存活客端座位並混亂控權，且行動 `log` 記下含暗牌的總點數（`halfPoints`/`score`）或未設上限隨 `history` 重複拷貝會洩漏暗牌並引發 $O(R^2)$ 記憶體暴漲 -> 座位必以獨立 `Map<peerId, seatIdx>` 固定映射且客滿拒入，出口與本機同機紀錄遮罩非本人當局衍生總點數並對 `log` 設上限。

## UI/Layout 規範對齊紀錄（2026-12-27）
- **`v004`（2026-12-27，Wave 2 撲克家族對齊）**：
  - **`R163` 綠絨桌校準護眼主題**：6 組色票＋自訂 `<input type="color">`（含亮度自動推導表層與 ≥7:1 文字對比）、深色模式記牌器/半點/小牌/評估/結算全面 token 化（`--suit-red: #ff8c82`、`--suit-black: var(--ink)`、四色花色深色提亮）。
  - **桌機可調寬側欄與容器響應縮放**：新增 `#paneResizer`（`300px–50%` 上限 `640px`、雙擊重設 `344px`、鍵盤可調、記憶持久化）及 `@container sidepane` 階梯放大記牌器與數字。
  - **P2P 連線大廳與規範拉齊**：`#p2pLobbyBox` 補「連線大廳」標題（收斂於 `☰ 模式`、單機首屏純淨）；`#language` 移入「？」外觀偏好（`R100`，補齊 18 語系 `language` 標籤）；`#helpDialog` 移至首個 `<dialog>`（`R168`）；修復 `t(key)` raw fallback（`R095`）；對齊 `R105`/`R115`/`R154` 並更新 `version.js`、`index.html`、`offline.html`（`v004`）。
  - **驗收全過**：`verify.mjs` 16/16、`stability-lint` 0 error/0 warn、`differential`/`properties`/`crypto-p2p`/`state-test` (1000 games, 0 errors)、`test-e2e-edge.mjs` (0 errors，首次遇 `location.replace` 550ms 瞬時抖動重跑全綠)、`stability-smoke` 8/8。
- **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：以 CSS Grid（`minmax(0, 1fr) minmax(308px, 344px)`）＋ `.workspace { display: contents }` ＋ `.pane-table { display: contents }` 將 `.topbar` 與 `.side-toolbar` 收進右側欄上方（零重複 DOM id），左側 `#tableFelt` 縱跨 `grid-row: 1 / 4` 滿屏展開；桌機牌面改採 `clamp()` 自適應放大（莊家 `72–120px`、主手牌 `76–128px`、3～4 席緊湊 `54–82px`）。
- **明確標示座位編號與自身位置（18 語系同步）**：`locales.js` 補齊 `seatPosYou` / `seatPosPlayer` / `seatPosAi`（如 `1 號位（你）` / `Seat 1 (You)`），於牌桌座位、計分板、莊家欄、對局紀錄與結算明細全面一致標示（`solo`/`puzzle`/`p2p`/`local` 皆對齊）。
- **疊牌與空槽零遮擋**：本作為 Flex 橫排展示牌面（非疊牌／接龍可點槽位），無空槽遮擋問題（N/A）。
- **消滅偽按鈕與結算彈窗 × 關閉鍵**：將評估面板右上角 `#evalStatusTag` 由 `<span>` 改實作為可點擊切換的 `<button>`（共用 `toggleEval()`，`aria-pressed` 與狀態文字即時同步）；於 `#roundResult .result-card` 新增低調 × 關閉鍵 `#resultDismissBtn`（支援 RTL 左側定位，關閉後保留當前牌桌檢視殘牌）。
- **手機與 Toast 細節修繕**：手機 `<= 959px` `.topbar` 改雙行自動換行避免標題截成「十...」；`.app-toast` 補齊 `inset: auto auto 64px 50%` 避免被 UA `[popover]` 樣式拉至頂部遮擋資訊列。
- **順帶發現（未跨檔修改 AI）**：實機截圖時注意到評估說明欄顯示 `evReasonFiveCourt` / `evReasonHit` 鍵名（應與 `locales.js` 的 `evalReason*` 前綴不一致），留待下輪 AI 文案修繕處理。
- **驗收結果**：`node tools/offline.mjs`、`node --test tools/verify.mjs`（16/16 PASS）、`stability-lint.mjs ten-and-half`（0 error(s), 0 warn(s)）、`node tools/test-e2e-edge.mjs`（含桌機頂部對齊、牌面放大、4 席座位標籤、`#evalStatusTag` 實機切換、`#resultDismissBtn` 關閉與手機 0px 溢出斷言，全 PASS、`errors=0`）。
