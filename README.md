# DB-Cleaner

本機與外接儲存裝置的檔案整理、重複檔案比對與安全清理桌面應用程式。

## 開發與驗證

需要 Node.js 22。

```bash
npm ci
npm run dev
```

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run dist
```

安裝包輸出至 `release/`。macOS 產出 Intel 與 Apple Silicon 的 DMG；Windows 產出 x64 NSIS `.exe` 安裝程式。Windows 安裝包請在 Windows 或 GitHub Actions 的 Windows runner 建置。

## 未簽章版本安裝說明

目前版本未購買程式碼簽章憑證，也未經 Apple 公證。作業系統顯示警告不代表應用程式含有惡意程式，但仍請只使用本專案 GitHub Releases 下載的安裝包。

### macOS：Gatekeeper

1. 開啟 DMG，將 **DB-Cleaner** 拖入「應用程式」。
2. 在「應用程式」中按住 Control 點擊 **DB-Cleaner**，選擇「打開」，於確認對話框再按「打開」。
3. 若系統仍阻擋，開啟「系統設定」→「隱私權與安全性」，在安全性區段找到 DB-Cleaner，按「仍要打開」並確認。

進階使用者也可在終端機移除下載檔案的隔離屬性：

```bash
xattr -dr com.apple.quarantine /Applications/DB-Cleaner.app
```

請勿對來源不明的應用程式執行上述指令。

### Windows：SmartScreen

1. 執行下載的 `.exe` 安裝程式。
2. 若出現「Windows 已保護您的電腦」，按「其他資訊」。
3. 確認發行者顯示為未知是因目前未簽章，且安裝包來自本專案 Release，再按「仍要執行」。

## GitHub Actions 與發佈

- 推送 `main`、建立 Pull Request 或手動執行 workflow 時，會執行 lint、typecheck、測試與建置。
- 推送 `v*` 標籤後，macOS 與 Windows runner 會分別建置安裝包，並上傳至該標籤的 GitHub Release。
- 發佈範例：`git tag v0.1.0 && git push origin v0.1.0`。

第一版刻意停用憑證自動探索與簽章；若日後加入正式憑證，應使用 GitHub Actions Secrets 注入，不得將憑證提交至儲存庫。
