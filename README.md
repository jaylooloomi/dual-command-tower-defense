# 雙路指揮 · 極地中繼站

[本機遊戲入口](http://127.0.0.1:5186/) · 單人加岔口班長 · 建議 Node 24.13、Edge。只監聽本機，請使用 127.0.0.1，不可直接開 index.html。

![雙路指揮桌面實際遊戲畫面](evidence/station-1440.png)

## 啟動

首次下載請依下方指令安裝套件。服務未啟動時雙擊 Play.cmd，保留視窗，出現網址後開啟上方入口。Ctrl+C 結束。若已在執行，直接開網址即可。從乾淨副本執行時在本目錄開 PowerShell，第一次先安裝。

```powershell
$env:Path="C:\Program Files\nodejs;"+$env:Path
npm.cmd ci
npm.cmd run dev
```

dev 會以 Vite 建置再由 Node 提供靜態檔及 /play。已有 dist 可用 npm.cmd start。修改程式後重新建置。Phaser 造成約 1.5 MB 的單一 JS，建置有大小警告。

## 第一局

按開始防守，點下路亮點或按 1 放單體塔。班長等你建好才放第一批，略過可直接倒數。按「少放」或輸入「上路少放」試改下一批。看琥珀虛線、放行實線與紀錄的 tick。前 30 秒有提示，首波可重試。選塔再點空位，點已有塔升級。數字 1–3 是下路、4–8 是上路，各自由左至右。塔只能由玩家花費資源，最高三級。下路三格可試單體、範圍、減速依序升級，上路留意第五波。選路後可調電或脈衝。接管後選路與批量放行，逾時保底下路兩隻。重整同分頁可恢復，離線 60 秒後房間回收。

## 模型與權限

預設規則備援，全程可玩。要使用既有 ChatGPT 登入及額度，先關閉原服務，在本目錄 PowerShell 設定 $env:GAME_AGENT='Codex' 再執行 npm.cmd run dev。此模式會自動發起多次模型請求，僅在確認有可用額度時使用。移除該環境變數或使用 Play.cmd 回到規則。模型會收到精簡局面及近期遊戲文字，請勿輸入機密。未設定其他供應商或自動付費切換。

伺服器 20 Hz。玩家 WebSocket 與房內 Agent 綁不同座位，命令 schema 在 room.ts。Router 使用官方 SDK 的獨立 thread 和串流 turn，經記憶體 MCP 取得狀態與送出 plan_release。工具清單另有 say、cast_skill、route_power、set_priority。即時規則處理救場與調電。首批 Codex 窗口 30 秒，之後 9 秒，超時保留規則計畫。每房同時一個 turn，依 revision 合併事件。Claude、Gemini、Antigravity 僅預留 Adapter 註冊位置，未實接。未提供外部 MCP 監聽埠。

## 驗證

- node --test room.test.ts router.test.ts 通過 7 項，包括五波、權限、過期、重複、MCP、慢回覆和離線。型別檢查用 .\node_modules\.bin\tsc.cmd。
- [Edge E2E](evidence/e2e.json) 使用加速時鐘，桌面 317 遊戲秒，擊破 154、剩 6、重玩通過。觸控模擬驗證略過、改路、少放、接管、重連、拒絕、調電與語音開關。資源操作至畫面下一幀的桌面 p95 30 ms，9 筆，手機 40 ms 僅 1 筆。非模型延遲保證。重跑請另開 PowerShell，在本目錄設定 $env:PORT=5189 及 $env:TEST_SPEED=6 後 npm.cmd run dev，再從另一視窗 node e2e.mjs。測試須安裝 Edge。
- 正常速度重拍 [1440×900](evidence/station-1440.png) 與 [390×844](evidence/station-390.png)，執行 node capture.mjs evidence/station-。手機可下捲看完整紀錄。初次截圖後加深地形、調整橋墩及塔身、放大路標，第二輪收斂桌面紀錄高度、手機頂欄和選塔提示。
- [真 Codex 事件](evidence/codex.json) 使用 node proof.mjs 直接跑 Room + Router，首波一次成功，12269 ms，4 改 2，tick 600 放行。[先前 9 秒超時](evidence/timeout.json) 規則照常放行。proof 會呼叫真模型。實測後調整後續批次提示詞。未驗完整五波真模型、其他供應商、實體手機、TTS 聽感或真人救場體驗。五波瀏覽器驗收為規則模式，末次視覺調整後另測正常速度首波。
- 此版本為本機可玩原型；尚未公開部署成網頁服務。GitHub 提供原始碼、啟動腳本與驗收紀錄。

