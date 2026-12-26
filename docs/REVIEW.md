# 產品評審團審查意見：`ten-and-half`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**74 / 100**（🔴 <75 需重構或大修）｜美學 78 · 介面合理性 65 · 極簡 68 · 傳播 75 · 護城河 86
> 一句總評：核心數學引擎是精算師級的藝術品，但外殼在手機操作動線、P2P 連線實作與選項克制上明顯還沒接好地氣，現在端上桌像「把試算表塞進除夕牌桌」。

---

## 1. 一句總評與五維短評

**一句總評：** 核心數學引擎是精算師級的藝術品，但外殼在手機操作動線、P2P 連線實作與選項克制上明顯還沒接好地氣，現在端上桌像「把試算表塞進除夕牌桌」。

| 評審維度 | 分數 | 一句短評 |
| --- | ---: | --- |
| 🎨 美學（Aesthetics） | **78** | 無印米白、四款護眼桌布與純 SVG 幾何 J/Q/K 牌面質感在線，但桌頂整排工程膠囊與席位雙進度條顯得碎雜。 |
| 🖐️ 介面合理性（UX / Ergonomics） | **65** | 手機版把 `.side-toolbar` 藏進 `#paneSide` 導致牌桌頁完全沒有模式／悔棋／評估鈕，且 P2P 房客當莊、多人改注與結算換注都有實質斷鏈。 |
| ✂️ 極簡（KISS） | **68** | 64 顆按鈕＋10 input＋12 select 明顯過載；`#modeDialog` 塞進連線大廳、重複外觀選單與一個完全無效的假開關。 |
| 🚀 傳播（Virality） | **75** | 有獨立分享鍵、QR `<svg>` 與 10 題可分享深層連結，但解題完沒順勢引導下一題或曬成績卡，群組傳播鉤子偏冷。 |
| 🎯 差異化護城河（Moat） | **86** | 真正用有限牌靴 1-ply DP 算穿台灣十點半「7.5 才停是迷思」的數學真相，並做成 L1–L6 棋力階梯與對照題庫，同行幾乎無對手。 |

---

## 2. 七問直擊

### 賣點是什麼？
- **核心賣點**：為台灣過年玩十點半的 casual 玩家與算牌／機率好奇者，提供「1–4 席自由輪莊＋真實 11 桶有限牌靴 DP 精算（含 4×13 半點記牌與 10 題反直覺算術題庫）」的無廣告單檔桌牌工具。
- **點評**：**單機練功與過年同機輪莊的賣點非常明確，但介面卻把它包裝成複雜的 P2P 密碼學實驗室。** 一般人過年開十點半只想 3 秒選好人數、輪莊規則就開摸；目前首屏預設「1 席 vs AI」且把輪莊／同機傳玩入口（`#modeBtn`）埋在手機不可見的側欄裡，讓最有感的使用情境反而最難觸達。

### 功能有達到宣稱嗎？（功能核實）
逐條比對 `README.md`、`docs/HANDOFF.md`、`index.html` 與實際 JS 實作後，**核心數學引擎完全達標，但多處聯機與輔助控制存在「半成品／假控件／漏接」**：

1. **【P0 宣稱落差】Mental Poker SRA 並未真正參與 P2P 發牌（`app.js` `runP2pCryptoSealAndSync`）**：
   - `README.md` 與 `#p2pLobbyBox` 宣稱「Zero-trust Mental Poker (SRA): commutative shoe encryption with single-player hole card decryption」，但實作上 `appState.game.shoe` 仍是 Host 單機用 `cryptoRandomFloat` 洗出；`runP2pCryptoSealAndSync()` 只是 Host 在本機記憶體跑一次 `MentalPoker.runFullProtocol()` 自產自驗 `proofBundle`，再把 `g.cryptoVerified` 設為 `true` 亮出綠徽章 (`#cryptoBadge`)。遠端 Peer 從未交換外層／單張解密金鑰，連 `MentalPoker.exportRemainingKeys` 也未接上 `leaveToAi()`。這屬於「安全劇院（Security Theater）」，不能以現狀對外宣稱零信任發牌。
2. **【P0 P2P 邏輯漏洞】房客當莊操作被靜默丟棄（`app.js` `startP2P` `onMessage`）**：
   - Host 處理 `tnh_action` 時寫死 `if (appState.game && appState.game.phase === 'playing')`。當選擇「每局輪莊 (`rotate`)」或「贏家搶莊 (`winner_takes`)」、輪到 Seat 1–3 的遠端房客坐莊（`phase === 'banker_turn'`）時，房客按下要牌／停牌會被 Host 靜默忽略；且 Host 也未檢查 `msg.seat === appState.game.activeSeat`，亦未在房客結算那手呼叫 `recordSettlementToPersistentScores()` 更新對戰戰績。
   - 此外，房客與觀戰者的 `appState.game` 只是空殼，`renderActionLog()` 與 `openIoDialog()` 卻讀本地 `appState.game` 而非 `remoteState`，導致房客端「出牌紀錄」永遠空白。
3. **【P0 孤兒假控件】`#rDealerInstant`（莊家天生十點半立即結算）永遠不會觸發**：
   - `tenhalf-core.js` 的 `dealRound()` 依台灣正宗規則每人初始只發 **1 張暗牌**（單張最大 10 點，不可能 2 張 10.5）。`dealerNaturalInstant` 雖被列進 `#modeDialog` 勾選框、規則編碼（`di=`）與 `double_deck` 預設組合，但在 `tenhalf-core.js` 與 `tenhalf-ai.js` 的任何勝敗／流程判斷裡 **從未被讀取過**，是一個 100% 無效的假開關。
4. **【P1 流程死路】`#modeDialog` 選 Online P2P 後按「套用並開始 (`#applyModeBtn`)」空轉**：
   - `applyModeDialog()` 在 `mode === 'p2p'` 時直接 `close()` 並 `return`，既不開房也不啟動新局；而直接按 `#createRoomBtn` 又未先讀取表單裡的席數／輪莊／牌副數欄位，導致使用者在同一個彈窗改完規則再點建房，規則根本沒套用進去。
5. **【P1 殘留碼與多席下注缺口】**：
   - `app.js` 繪製 `#selfSummary` 時出現 `t('casualNotice').replace(...).slice(0, 0) + 'pts'` 的無意義殘留碼與未翻譯的硬編碼 `'pts'`。
   - `#betControls`（`#betInput`、籌碼鈕）與 `#rebuyBtn` 全數硬綁 `vs.players[0]`，在同機傳玩（Pass & Play）多人或 P2P 房客端時，Seat 1–3 無法個別調整下注金額，也無法單獨按免費補碼。
   - `appState.assistPolicy`（「電腦輔助評估」權限）在 `persistPrefs()` 中漏存，重整網頁即重置。
6. **【已核實達標】**：`tenhalf-core.js` 的半點整數運算、五小／天王／過五關／天生十點半倍率、吃平與退本、`extraCharged` 零和截斷、輪莊／搶莊切換、`TENHALF-RECORD v1` 匯入匯出、10 題無重複牌題庫，以及 `tenhalf-ai.js` 的 210 狀態有限牌靴 1-ply DP 與嚴格零偷窺視角皆紮實可信。

### 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **手機端致命遮蔽（`style.css` `@media (max-width: 959px)`）**：
  - 手機版把 `.workspace[data-tab="table"] .pane-side` 設為 `display: none`，偏偏 `.side-toolbar`（`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新局`、`☰ 模式`）與 `.panel-score` 全放在 `#paneSide` 內！
  - 結果手機用戶一打開 App 停在「牌桌」分頁，**畫面上完全沒有切換模式、悔棋、開評估、開新局的入口**，必須先切去「記牌／紀錄／評估」任一分頁才能按 `☰ 模式` 或 `↶ 悔棋`，按完再切回「牌桌」，動線嚴重斷鏈。
- **「開局 → 下注 → 打牌 → 結算 → 改注下一局」流程卡頓**：
  - 遊戲開局預設直接發進 `playing` 階段（預設下注 50），想先調注碼只能按 `↺ 新局` 或打完第一局；到了 `resolved` 結算時，`#roundResult` 半透明遮罩蓋住整個 `#tableFelt`（包含底部的 `#betControls`），主按鈕「下一局 (`#resultNextBtn`)」直接沿用舊注碼發牌，玩家如果想改注碼，必須點旁邊文意不清的「檢視 (`#resultReplayBtn`)」先關掉遮罩，才能點到被蓋住的籌碼鈕。
- **多席手機版擁擠溢位**：
  - 4 席同場時 `.seats-arc` 採用不換行橫向排列，390px 手機上每席 `.seat-box` 只分到約 80px 寬度，但 5 張微縮牌（`38px` 寬、`margin-left: -16px`）總寬度達 `126px`，容易產生視覺壓迫與橫向捲動撕裂。
- **拇指熱區與觸控尺寸**：
  - 底部 `Hit`／`Stand` 雙大按鈕（`44–46px`）落在拇指黃金區、回饋清楚；但 `.chip-btn`（`36px`）、`.bet-num-input`（`34px`）、`.mobile-tabs .tab-btn`（`40px`）與頂部 `.icon-btn`（`34–36px`）均未達 44×44px 規範。
- **桌面鍵盤流缺席**：
  - `keydown` 只綁了 `?` 與 `Escape`，沒有 `H`（要牌）、`S`（停牌）、`Enter`/`Space`（發牌／下一局）、`Z`（悔棋），桌面玩家只能來回拖滑鼠跨欄點擊。

### KISS 了嗎？最簡了嗎？
- **未達最簡，明顯工程 dashboard 化**：
  - **頂部資訊條過密**：`.table-meta-bar` 在牌桌上方硬塞 5 顆膠囊，其中 `#ruleTag` 寫著 `1D · Tie→Banker · 5C×2 · 5Q×5 · SmartD` 這種給開發者看的縮寫暗號，一般玩家 5 秒內完全看不懂。
  - **單席雙重進度條冗餘**：每個 `.seat-box` 已經有 `total-pill`（點數）與 `count-pill`（張數 `2/5`），卻又多畫一條 `.progress-meter`（含 7.5 刻度線）＋ 一排 5 格 `.card-pips`，視覺雜訊過高。
  - **彈窗分工不清與重複**：`#modeDialog` 同時管理「遊玩模式、席位配置、P2P 連線、5 組快速預設、9 項細部規則（含假開關）、桌布與四色牌外觀」，其中外觀設定還跟 `#helpDialog` 內的 `#helpFeltSelect`／`#helpFourColor` 雙頭重複。
  - **右側分頁與評估鈕狀態打架**：桌面版把 `◎ 評估` 放在工具列，下面 `.side-tabs` 又有一個 `Eval` 分頁；若直接點 `Eval` 分頁卻沒開 `◎ 評估`，只會看到一頁空白提示「請先開啟 ◎ 評估」。

### 有更好的做法嗎？
1. **將核心工具條常駐於牌桌區上方或行動區上緣**：手機端把 `☰ 模式`、`↶ 悔棋`、`◎ 評估`、`↺ 新局` 收成一排極簡 icon/短字列留在 `#paneTable` 內，4 個底部分頁只負責切換「牌桌 / 記牌 / 紀錄 / 評估」內容本體，徹底消滅跨分頁找按鈕的斷鏈。
2. **將「模式／規則」拆成 80/20 兩層**：主切換只留「單人練功 / 同機輪莊 / 線上開房」與「經典 / 過年搶莊 / 友善退本」三顆大選項；其餘 7 項細部參數收進 `<details>` 折疊區並移除無效的 `#rDealerInstant`；外觀切換統一收進 `？` 說明對話框。
3. **結算不鎖死下注區**：結算時改為把結果卡片浮在中央牌區（不遮住底部 `.action-deck`），讓玩家看完輸贏就能直接點籌碼改注＋按「發牌」開下一局，省掉「先按檢視關遮罩才能改注」的繞路。
4. **真正的 P2P SRA 或誠實標示**：若暫不做多端輪流加減鎖的 Wire Protocol，應先改標「房主發牌 + 本地公平性驗證」並把房客當莊、房客紀錄與下注同步修通；若要保留 Zero-Trust 宣稱，就必須把 `MentalPoker` 的 Phase 1/2 交換與單張解密訊息真正接上 `p2p-net.js`。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：純 SVG 牌面與四款無印桌布克制耐看，但牌桌頂部一串 `1D · Tie→Banker · 5Q×5` 像伺服器狀態列，席位上的點數膠囊＋7.5 進度條＋5 顆小圓點更是「畫三次同一件事」，拿掉兩層立刻高級一半。
- **🖐️ 互動／流程與介面合理性審查員**：把 `#modeBtn` 和 `#undoBtn` 放進手機會被 `display: none` 藏起來的 `#paneSide`，等於讓手機玩家在牌桌上失明；再加上結算遮罩擋住籌碼、P2P 房客坐莊按鍵無效，這三個動線必須優先動刀。
- **✂️ 80/20 減法極簡師**：64 顆按鈕、12 個下拉選單太貪心了！一個過年玩的十點半，`#modeDialog` 裡卻有重複的外觀選單、沒寫邏輯的 `#rDealerInstant`，連 `Eval` 都要一個開關按鈕配一個同名分頁，至少能砍掉三成介面零件。
- **🚀 病毒傳播與分享顧問**：10 題反直覺「7.5 停牌迷思」題庫其實超有社群話題性（「你以為 6 點不補很穩？DP 算給你看！」），可惜現在答對答錯只閃一下 1.9 秒 Toast，沒給「分享這題考朋友」或「過年戰績戰報」卡片，白白浪費了好題材。
- **😈 魔鬼代言人**：這案最危險的雷是「誠信落差」——`README` 與 P2P 介面上大書 Zero-trust Mental Poker SRA 與莊家天生十點半，打開 `app.js` 卻發現 SRA 只是 Host 自己跟自己跑模擬、莊家天生十點半根本沒接進核心邏輯，被行家翻原始碼會直接扣爆信任分。
- **🎯 領域／目標族群專家**：把台灣十點半最反直覺的數學（2 張 5.0 就該停、4 張 8.5 照補拚過五關）用 `halfPoints` 整數引擎與 L1–L6 實做出來，內功是真的深；只要把「過年同機輪莊」與「10 題破迷思」打通到一鍵直達，它就是台灣牌類網頁的天花板。

> **評審衝突點標註**：**🎨 美學／✂️ 極簡派**主張大幅精簡 `#ruleTag` 縮寫與席位上的 5 點槽／進度條以減少視覺噪音；但 **🎯 領域專家** 提醒「過五關進度（幾張牌）」與「當前規則（吃平 vs 退本、幾倍過五關）」對十點半決策至關重要，折衷解法是保留簡潔的 `2/5` 張數與中文短標籤（如 `1副・吃平・五關×2`），拿掉冗餘的 `.progress-meter` 長條與英文暗號。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **釋放手機牌桌工具列＋修補結算改注動線（投入小 × 爽度極高）**
   - **哪裡改**：`index.html` 的 `.side-toolbar`、`style.css` 的 `@media (max-width: 959px)`，以及 `#roundResult` 結算遮罩結構。
   - **怎麼改**：把 `☰ 模式`、`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新局` 移出 `#paneSide`（改放 `#paneTable` 頂端或 `.action-deck` 上方），並將 `.chip-btn` / `.icon-btn` / `.tab-btn` 拉高到 `44px`；讓 `#roundResult` 僅覆蓋 `.tnh-arena` 中央區、不蓋住底部 `#betControls`，把「下一局」改為先能直接調籌碼再發牌。
2. **清理「假控件／空轉流程／P2P 斷鏈」三顆地雷（投入中 × 信任度爆表）**
   - **哪裡改**：`index.html` (`#rDealerInstant`)、`tenhalf-core.js`、`app.js` (`applyModeDialog`、`startP2P`、`renderActionLog`、`selfSummary`)。
   - **怎麼改**：(a) 移除無實作邏輯的 `#rDealerInstant`（或補齊發牌／莊家流程）；(b) 修好 `startP2P` `onMessage` 允許 `phase === 'banker_turn'` 且校驗 `msg.seat === activeSeat`、同步 `log` 至房客與觀戰端、補上結算計分，並把 `applyModeDialog` 的 `p2p` 空轉與表單讀值整合；(c) 刪掉 `app.js` `selfSummary` 的 `.slice(0, 0) + 'pts'` 殘留碼並支援多席個別下注；(d) `MentalPoker` 若暫未走多端金鑰交換，先誠實改為不誤導的狀態文案，或接通真正的雙向解密。
3. **重做 `#modeDialog` 80/20 分層＋強化 10 題挑戰閉環（投入小 × 傳播力倍增）**
   - **哪裡改**：`index.html` (`#modeDialog`、`#puzzleBanner`、`.table-meta-bar`) 與 `app.js`。
   - **怎麼改**：`#modeDialog` 只保留「模式＋人數＋3 大預設＋開房入口」為主層，9 項細部變體收進折疊 `<details>`，外觀設定統一只留 `#helpDialog`；把 `.table-meta-bar` 的英文縮寫換成可讀短標籤（並拿掉多餘的 `.progress-meter` 刻度條）；在 `#puzzleBanner` 答題後加入「下一題」與「分享這題考朋友」按鈕，把最强的 DP 護城河直接轉成社群擴散引擎。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

- **精確整數半點引擎 (`tenhalf-core.js`)**：`halfPoints = points * 2` 徹底杜絕浮點漂移，搭配輪莊／贏家搶莊、`extraCharged` 零和截斷與 `TENHALF-RECORD v1` 完整重播，底盤極穩。
- **有限牌靴 1-ply DP 引擎與 L1–L6 嚴格校準 (`tenhalf-ai.js`)**：嚴守零偷窺 `fairStrict`、貝氏條件推論莊家補牌、L6 `EV-Loss = 0.00000` 與 P95 `3.29ms` 效能，是整個作品最不可動搖的技術靈魂。
- **純 SVG 無印撲克牌面與 4×13 半點記牌矩陣 (`poker-cards.js` + `renderTracker`)**：幾何 J/Q/K 圖徽、四色花色切換、金色標出決定五關命脈的 `J/Q/K` 與綠色 `A/2/3`，且同機傳玩切換玩家時會連帶遮蔽記牌矩陣防反推暗牌，細節極為講究。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 我們剛完成 `ten-and-half`（v001）的多觀點深度審查：**核心 `tenhalf-core.js` 半點引擎與 `tenhalf-ai.js` 有限牌靴 DP（L1–L6）水準極高（護城河 86 分），但介面動線、P2P 連線實作與假控件造成較大扣分，暫不建議直接同步至 `webApps`**。請先針對以下 4 項與人類確認排程與取捨後再動手修：
> 1. **手機與桌面操作斷鏈**：把 `.side-toolbar`（`☰ 模式`、`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新局`）移出手機會隱藏的 `#paneSide`，讓「牌桌」分頁也能一鍵切換輪莊與悔棋；同時讓 `#roundResult` 結算卡不蓋住底部 `#betControls`，並把籌碼／圖示／分頁按鈕補齊至 `≥44px`、補上桌面鍵盤快捷鍵（H/S/Enter/Z）。
> 2. **清除假控件與邏輯漏洞**：刪除或實作 `#rDealerInstant`（目前規則邏輯完全未讀取）；修正 `app.js` `selfSummary` 的 `.slice(0, 0) + 'pts'` 殘留碼；支援 Pass & Play 與 P2P 多席個別下注與 `assistPolicy` 持久化。
> 3. **P2P 實作對齊（請確認優先級）**：修正 `startP2P` 在 `banker_turn` 拒收房客操作、房客紀錄空白、`#applyModeBtn` 空轉與 `multiScores` 漏記；並決定是否要將 `MentalPoker` SRA 真正接上 `p2p-net.js` 多端金鑰交換，或先調整前端文案避免與現況不符。
> 4. **80/20 減法與題庫閉環**：簡化 `#modeDialog`（折疊進階規則、移除與 `#helpDialog` 重複的外觀選單）、將 `.table-meta-bar` 工程縮寫改為精簡可讀標籤、拿掉席位重複的 `.progress-meter`，並在 `#puzzleBanner` 加上「下一題」與「分享考朋友」直達鈕。
