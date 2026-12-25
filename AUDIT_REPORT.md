# 十點半（`ten-and-half`）v001 品質稽核報告（6 道驗收全數通過）

- **專案路徑**：`C:\projects\webApp\ten-and-half`
- **版本**：`v001`（純休閒免費娛樂・零真錢・零儲值・零賭博導流）
- **稽核日期**：2026-12-25
- **總結論**：**6/6 道強制品質驗收＋`stability-lint --strict` 全數通過（0 Error / 0 Warn）**

## 總覽結果表

| 關卡 | 測試腳本 | 關鍵實測結果 | 狀態 |
| --- | --- | --- | --- |
| Gate 1：獨立 Reference Model 差分測試 | `node tools/test-differential.mjs` | 3,000 局 × 4 組規則矩陣（1/2 副、吃平/退本、五關 ×2/×3、人五小/天王開關、固定莊/輪莊/贏家搶莊）100% 一致；精確零和與零 `-0`（`natural=219, five=51, push=80, tieLose=110`） | **PASS** |
| Gate 2：Property-Based 不變量與視野隔離 | `node tools/test-properties.mjs` | 10/10 題庫無重複牌（52 張守恆）、1/2 副牌堆守恆、Undo/Redo 嚴格對稱、終局鎖定、AI 零暗牌外洩、11 桶半點映射（`10≠0.5`, `J/Q/K=0.5`）、`TENHALF-RECORD v1` 含 `INITIAL_SCORES` 往返與規則碼往返全數通過 | **PASS** |
| Gate 3：L1–L6 Duplicate EV-Loss 校準＋題庫＋延遲 | `node tools/calibrate-levels.mjs --deals 60` | 60 副複式牌靴 × 10 局；嚴格單調遞增 `L1 > L2 > L3 > L4 > L5 > L6 = 0.00000`；10/10 經典題庫全對；0 非法動作；L6 P95 = `3.29ms`（遠低於 `1000ms` 上限） | **PASS** |
| Gate 4：隔離環境定向 Mutation Testing | `node tools/test-mutation.mjs` | 12 個 P0/P1 突變體（半點權重、目標點數、人五小倍率、天王倍率、平點規則、爆牌勝負、莊家零和、悔棋、底牌遮罩、11 桶邊界、觀戰暗牌過濾、SRA 質數檢查）**12/12 KILLED（100%）** | **PASS** |
| Gate 5：P2P 與 Mental Poker SRA 加密對抗 | `node tools/test-crypto-p2p.mjs` | 52 張與 104 張 Mode B 逐張發牌＋單人暗底牌解密＋局後驗牌通過；偽造質數／竄改洗牌／偽造金鑰全數攔截；主動離開金鑰交棒通過；觀戰封包零暗牌與零牌庫外洩；前綴 `taione-tnh-`、上限 8 人觀戰、重連視窗 90s | **PASS** |
| Gate 6a：`webapp-kit` 驗證與靜態掃描 | `node --test tools/verify.mjs` ＋ `stability-lint.mjs --strict` | `verify.mjs` **16/16 PASS**（18 語系完整、R042 署名、意見許願箱白名單、`offline.html` 獨立單檔、`sw.js` 一致性、GoatCounter 隱私隔離、`QrEncode` 直呼）；`stability-lint --strict` **0 error(s), 0 warn(s)** | **PASS** |
| Gate 6b：實機無頭 Edge CDP 雙視窗 E2E | `node tools/test-e2e-edge.mjs` | 桌機 `1280×800` 雙欄 0px 溢出、手機 `390×844` 滿版 4 分頁 0px 溢出、`de` 最長字串 & `ar` RTL 0px 溢出、Pass & Play 防偷窺遮罩＋隱藏記牌矩陣、輪莊模式切換、QR `<svg>` `180×180` 實繪、悔棋／前進／`#ioDialog` 往返、主要按鈕互動、損毀儲存容錯重載、雙分頁 P2P SRA 驗牌通過、`file://` `offline.html` 正常啟動、**0 Console/Page Error** | **PASS** |

## Gate 3 校準明細（Zero-Variance Duplicate Same-Shoe EV-Loss）

| 難度 | 決策數 | Avg EV-Loss | EV Score | 非法動作 | 單步 P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| L1（莽撞追十點半 `<8.5`） | 1212 | `0.06274` | `-0.06274` | 0 | `0.01ms` |
| L2（過年俗規 `<7.5`） | 1166 | `0.04801` | `-0.04801` | 0 | `0.01ms` |
| L3（保守長輩 `<6.0`） | 1075 | `0.02692` | `-0.02692` | 0 | `0.01ms` |
| L4（五關獵手啟發式） | 999 | `0.00822` | `-0.00822` | 0 | `0.01ms` |
| L5（精算無限牌靴表） | 1001 | `0.00479` | `-0.00479` | 0 | `0.44ms` |
| L6（精確有限牌靴 1-ply DP） | 973 | **`0.00000`** | **`0.00000`** | 0 | **`3.29ms`** |

## 憲法 10 項核對清單

1. 靈活混搭補位（1～4 席真人＋AI 補滿，Lv.1–Lv.6）：**已完成**
2. 悔棋鐵律（電腦隨時同意／真人請求→接受或拒絕，統一 `↶ 悔棋 │ ↷ 前進`，禁用「重做」）：**已完成**
3. Mental Poker SRA 257-bit 可交換加密（逐張發牌＋單人暗底牌解密＋局後驗牌）：**已完成**
4. 人類天花板精確有限牌靴 DP AI＋零偷窺＋L1–L6 校準：**已完成**
5. 即時輔助評估（「◎ 評估」含 Hit/Stand EV、爆牌率 %、10.5/過五關機率 %，支援 `assistPolicy` 禁用「讓子」）：**已完成**
6. 變體規則選項化＋全鏈路同步（牌譜、連結、題庫、P2P、AI）：**已完成**
7. 完整牌譜（`TENHALF-RECORD v1` 含手動貼上還原）＋10 題精算題庫（可分享連結與 QR）：**已完成**
8. 桌機雙欄 ＋ 手機滿版 4 輕分頁（牌桌 / 記牌 / 紀錄 / 評估）＋同機防偷窺遮罩：**已完成**
9. 純 SVG 牌面＋四色花色＋4 款護眼桌布＋多局單／多人分離計分板：**已完成**
10. 純休閒免費虛擬籌碼定性（零真錢、歸零免費補碼）：**已完成**
