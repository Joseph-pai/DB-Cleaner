# DB-Cleaner 修改任務清單 (v2.2.34)

## 1. 修復快速清理結果頁「差異內容／比對內容」彈窗空白與頁面消失問題
- [ ] 檢查 `QuickCleanView.tsx` 與 `QuickFolderDifferenceDialog.tsx` 的狀態傳遞與空資料處理。
- [ ] 在 `App.tsx` / `QuickCleanView.tsx` 加入 React `ErrorBoundary`，防止單一元件渲染錯誤導致整棵畫面樹卸載（頁面變空白但 App 未退出）。

## 2. 修正 macOS 外接／內接磁碟辨識邏輯
- [ ] 修改 `src/main/devices.ts` 的 `listMacDevices`，透過 `diskutil info` 解析 `Internal` / `Removable Media` / `Protocol`，避免將 `/Volumes` 下的內接分割區誤判為外接可移除裝置。

## 3. 強化跨磁碟搬移驗證機制
- [ ] 修改 `src/main/file-operations.ts` 的 `verifyCopy`，除檔案數量與總位元組數外，加入檔案雜湊比對，避免靜默寫入損毀後誤刪來源檔。

## 4. 補全系統關鍵路徑保護
- [ ] 修改 `src/main/path-guard.ts`，在比對保護清單前先解析 `realpath`（防止符號連結繞過）。

## 5. 優化大型掃描記憶體佔用
- [ ] 修改 `src/main/scan-engine.ts`，限制回傳給前端的 `folderSizes` 深度與數量，降低記憶體與 IPC 傳輸負擔。

## 6. 測試與發布
- [ ] 執行單元測試與型別檢查。
- [ ] 更新版本號至 `2.2.34`、提交並推送標籤觸發 GitHub Actions 建置。
