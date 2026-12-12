# DB-Cleaner 更新日誌

本文件記錄各版本的功能變更、修正與效能調整。版本號採用 [語意化版本](https://semver.org/lang/zh-TW/)。

---

## [2.2.4] - 2026-12-12

### 變更重點

本次更新聚焦於瀏覽頁操作邏輯、重複檔案比對的選取體驗與效能，以及保護清單的視覺回饋。

### 功能調整

- **瀏覽頁工具列啟用邏輯修正**：工具列功能（複製、移動、重新命名、刪除、加入保護清單）改為**勾選項目後才可使用**。先前點擊列即可觸發、反而打勾後失效的邏輯已顛倒過來。現在勾選主表格、左側樹或目前資料夾中的項目，都能正確套用操作。
- **重複檔案比對樹支援多選與子樹排除**：
  - 來源區與目標區皆支援勾選多個資料夾／檔案（先前各限一個）。
  - 勾選父資料夾後，點擊子資料夾的核取方塊只會**排除該子樹**，其餘項目仍維持選取；再次點擊可重新納入。
  - 被排除的子路徑會傳入比對引擎，掃描階段直接略過，不浪費運算。
- **比對效能優化：名稱＋大小＋日期優先篩選**：檔案比對第一階段改以「檔名＋大小＋修改日期（秒）」分組，僅同組 2 個以上的項目才進入 64 KB 指紋與完整 SHA-256 深度比對。大型資料夾的掃描速度顯著提升，避免對大量同大小但不同名的檔案逐一雜湊。
- **比對結果預設依修改日期遞減排序**：結果列表開啟時即以最近修改的重複項目優先顯示，仍可手動切換其他排序方式。
- **保護清單視覺提示**：受保護的資料夾或檔案在瀏覽頁（表格、縮圖、左側樹）會顯示「已保護」徽章，一目了然。
- **比對略過保護路徑回饋**：比對結果頁會顯示因保護清單而實際略過的項目數量，明確告知保護有生效。

### 技術細節

- `src/shared/compare-tree.ts`：selection 模型由 `CompareSelectionEntry[]` 改為 `{ includes, excludes }`，新增 `emptyCompareSelection`、`selectionExcludes`。
- `src/shared/types.ts`：`CompareRequest` 新增 `excludedPaths?: string[]`；`CompareResult` 新增 `protectedSkipped: number`。
- `src/main/compare-engine.ts`：
  - 檔案第一階段分組 key 改為 `name.toLowerCase()\0size\0second`。
  - 掃描路徑遇到 `excludedPaths` 範圍直接略過。
  - 受保護路徑略過時遞增 `protectedSkipped` 計數。
- `src/renderer/src/App.tsx`：新增 `entryLookup` 解析勾選路徑；表格／縮圖／左側樹的保護判定納入使用者 `protectedPaths`。
- `src/renderer/src/components/CompareView.tsx`、`CompareTree.tsx`：改用新 selection 模型、移除單選上限、結果預設排序改為 `date-desc`。
- `src/shared/i18n.ts`：新增 `compareProtectedSkipped` 三語系字串。

### 測試

- 更新 `tests/compare-tree.test.ts` 以涵蓋 includes/excludes 行為（8 項）。
- 更新 `tests/compare-engine.test.ts` 中依賴「不同檔名即視為重複」的案例，改為同名檔案驗證新分組邏輯。
- 全數 172 項測試通過；`lint`、`typecheck`、`build` 全綠。

### 行為變更提醒

- 預設比對現在要求**同檔名、同大小、同修改日期（秒）**才會進入深度比對。不同檔名或修改時間差距超過 1 秒的重複檔案，預設不會被找出（換取大型資料夾的掃描速度）。若需比對不同檔名的重複，後續可加入開關。

---

## [2.2.3] - 2026-12-12

- 修正：大型資料夾掃描中可取消（取消旗標、逾時補送 `scan:cancelled`、逐檔取消檢查點）。
- 瀏覽頁依名稱搜尋目前資料夾（即時篩選、與類型篩選並存、全選連動）。
- 瀏覽頁「包含子資料夾」遞迴名稱搜尋（300 筆上限、可取消）。
- 修正：切換「顯示隱藏檔」後遞迴搜尋自動重新執行。

## [2.2.2] - 2026-12-12

- 比對取消修正：逾時 kill 補送 `compare:cancelled`、`measureIgnored`／資料夾成員雜湊補取消檢查點。
- 比對改為來源 × 目標：只輸出來源與目標交叉的重複群組。
- 結果頁顯示來源／目標名稱，項目 badge 改用 `item.side`。
- 保護清單：`protectedPaths` 設定、比對排除、刪除／移動雙向阻擋、設定頁與工具列入口。

## [2.2.1] - 2026-12-11

- 穩定性修正與小調整（細節見各 commit）。

## [2.2.0] - 2026-12-11

- 重複檔案比對功能上線，支援檔案與資料夾比對、來源／目標雙樹選取、兩階段雜湊。
- 復原中心：操作紀錄與可復原清單、還原到新位置、CSV 匯出。
- 圖片縮圖、音訊試聽與影片播放。
- 掃描功能：非同步計算資料夾大小與檔案數、可取消。

---

[2.2.4]: https://github.com/Joseph-pai/DB-Cleaner/releases/tag/v2.2.4
[2.2.3]: https://github.com/Joseph-pai/DB-Cleaner/releases/tag/v2.2.3
[2.2.2]: https://github.com/Joseph-pai/DB-Cleaner/releases/tag/v2.2.2
