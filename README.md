# 雙路指揮 · 極地中繼站

[本機遊戲入口](http://127.0.0.1:5186/) · 單人加岔口班長 · 建議 Node 24.13、Edge。只監聽本機，請使用 127.0.0.1，不可直接開 index.html。

![雙路指揮桌面實際遊戲畫面](evidence/release/desktop-boss.png)

## Windows x64 免安裝試玩

取得 DualCommand-Windows-x64.zip 後完整解壓縮。先雙擊包內的 Play.cmd，保留視窗，看到本機網址後開啟 START.html 選擇一般遊玩或盲測。離開時在指令視窗按 Ctrl+C。若 5186 已被占用，請先關閉先前啟動的遊戲服務。包內含 Node 執行檔及規則模式需要的套件，不需要額外安裝或登入，沒有提供模型模式。

## 從原始碼啟動

首次下載請依下方指令安裝套件。服務未啟動時雙擊 Play.cmd，保留視窗，出現網址後開啟上方入口。Ctrl+C 結束。若已在執行，直接開網址即可。從乾淨副本執行時在本目錄開 PowerShell，第一次先安裝。

```powershell
$env:Path="C:\Program Files\nodejs;"+$env:Path
npm.cmd ci
npm.cmd run dev
```

dev 會以 Vite 建置再由 Node 提供靜態檔及 /play。已有 dist 可用 npm.cmd start。修改程式後重新建置。Phaser 造成約 1.5 MB 的單一 JS，建置有大小警告。

## 戰區與控制

開戰前用左上選單切換極地中繼站和暮光裂谷。重試與重玩會沿用戰區。要換戰區可另開新分頁。若複製分頁時瀏覽器也複製了座位，新分頁會接手原局，舊分頁可按「另開新局」獨立遊玩。一般斷線仍會自動重連。

第五波最後一批包含破冰重甲。輕兵有兩側機翼，重甲有履帶，首領有雙炮和名稱。開啟減少動態可停用飄雪、閃光與後座動作。

滑鼠移到塔位或按 Shift 加 1–8 查看射程，Esc 取消。建造按 1–8 或點空位。點塔後在武器列下查看本級與下級的基礎傷害。手機的接管、調電與脈衝在地圖下方。

音效預設靜音。調高音量可試聽單體塔開火，瀏覽器會記住音量。三種塔的聲音隨命中位置左右移動，脈衝從中央傳出，核心受擊警報在右側。切到背景會停止播放，語音開關可獨立控制。

五段音效由 Sound 生成，剪輯、調整音量後合併成一個 [48 kHz WAV](public/combat.wav)，另附 [MP3 試聽](art/combat.mp3)。初次靜音遊玩不下載音檔。開啟音效並操作後才載入 576 KB 的 WAV，同一頁內重開音效會沿用已解碼的資料。

## 第一局

按開始防守，點下路亮點或按 1 放單體塔。班長等你建好才放第一批，略過可直接倒數。按「少放」或輸入「上路少放」試改下一批。看琥珀虛線、放行實線與紀錄的 tick。前 30 秒有提示，首波可重試。選塔再點空位，點已有塔升級。數字 1–3 是下路、4–8 是上路，各自由左至右。塔只能由玩家花費資源，最高三級。下路三格可試單體、範圍、減速依序升級，上路留意第五波。選路後可調電或脈衝。接管會結束教學等待，同批切換控制權保留截止時間。接管後選路與批量放行，逾時保底下路兩隻。重整同分頁可恢復，離線 60 秒後房間回收。

## 模型與權限

預設規則備援，全程可玩。要使用既有 ChatGPT 登入及額度，先關閉原服務，在本目錄 PowerShell 設定 $env:GAME_AGENT='Codex' 再執行 npm.cmd run dev。此模式會自動發起多次模型請求，僅在確認有可用額度時使用。移除該環境變數或使用 Play.cmd 回到規則。模型會收到精簡局面及近期遊戲文字，請勿輸入機密。未設定其他供應商或自動付費切換。

伺服器 20 Hz。玩家 WebSocket 與房內 Agent 綁不同座位，命令 schema 在 room.ts。Router 使用官方 SDK 的獨立 thread 和串流 turn，經記憶體 MCP 取得狀態與送出 plan_release。工具清單另有 say、cast_skill、route_power、set_priority。即時規則處理救場與調電。首批 Codex 窗口 30 秒，之後 9 秒，超時保留規則計畫。每房同時一個 turn，依 revision 合併事件。Claude、Gemini、Antigravity 僅預留 Adapter 註冊位置，未實接。未提供外部 MCP 監聽埠。

## 本版驗收

試玩準備已整合到 [現場操作說明](PLAYTEST.md)。可直接開啟 [離線驗收表](public/review.html) 或列印 [A4 手寫表](PLAYTEST.pdf)。啟動 Play.cmd 後，使用 [新玩家入口](http://127.0.0.1:5186/?playtest) 或 [手機量測入口](http://127.0.0.1:5186/?playtest=phone)。

[玩家視角測試報告](evidence/player/README.md) · [九項修正與驗證方法](ROADMAP.md#九項修正的回歸測試) · [型別、單元測試與建置紀錄](evidence/player/build.log) · [Edge 驗收紀錄](evidence/player/browser.log)

先用 Node 24 執行 npm.cmd ci，再依序執行下列指令。Windows 本機與 Windows CI 使用 Edge，Linux CI 使用 Chromium。測試輸出在 test-results，版本快照在 evidence/release，補充驗收在 evidence/audit。

|指令|涵蓋範圍|
|---|---|
|npm.cmd run check|型別、單元、雙房間連線、正式建置|
|npm.cmd run balance|兩張地圖的配置、波次、技能和漏怪統計|
|npm.cmd run test:player|以玩家可見的操作與文字驗證五種正常速度開局及四場加速對局，結果在 test-results/player|
|npm.cmd run test:e2e|暫時啟動規則伺服器，測勝敗重玩、首領、手機模擬、教學、音效、分頁移交和驗收表|
|npm.cmd run test:frames|一般速度量測首波，桌面和手機模擬各三次，每次送出一百次改路|
|npm.cmd run test:full|一般速度桌面三場五波完整對局|
|npm.cmd run test:review|測試匯出、離線表和本機表、重複對局、門檻、草稿還原與窄版排版|
|npm.cmd run package:win|用 Windows x64 官方簽章版 Node 24 執行檢查和建置，首次打包時下載相應版本的 Node 授權文件，將試玩 ZIP 放到專案根目錄|
|npm.cmd run test:package|在獨立暫存目錄解壓，用包內執行檔和本機 Edge 檢查開局、建塔、改路、紀錄與驗收表。執行前請先釋放 5186 埠|
|node proof.mjs|選用。需明確設定 GAME_AGENT=Codex，會消耗模型額度，限一次首波請求|

若 5199 埠已佔用，可設定 VERIFY_PORT。詳細狀態見 [改版計畫](ROADMAP.md) 和 [實測說明](PLAYTEST.md)。

## 歷史驗證（71104b1）

- node --test room.test.ts router.test.ts 通過 7 項，包括五波、權限、過期、重複、MCP、慢回覆和離線。型別檢查用 .\node_modules\.bin\tsc.cmd。
- [Edge E2E](evidence/e2e.json) 使用加速時鐘，桌面 317 遊戲秒，擊破 154、剩 6、重玩通過。觸控模擬驗證略過、改路、少放、接管、重連、拒絕、調電與語音開關。資源操作至畫面下一幀的桌面 p95 30 ms，9 筆，手機 40 ms 僅 1 筆。非模型延遲保證。重跑請另開 PowerShell，在本目錄設定 $env:PORT=5189 及 $env:TEST_SPEED=6 後 npm.cmd run dev，再從另一視窗 node e2e.mjs。測試須安裝 Edge。
- 正常速度重拍 [1440×900](evidence/release/desktop-boss.png) 與 [390×844](evidence/station-390.png)，執行 node capture.mjs evidence/station-。手機可下捲看完整紀錄。初次截圖後加深地形、調整橋墩及塔身、放大路標，第二輪收斂桌面紀錄高度、手機頂欄和選塔提示。
- [真 Codex 事件](evidence/codex.json) 使用 node proof.mjs 直接跑 Room + Router，首波一次成功，12269 ms，4 改 2，tick 600 放行。[先前 9 秒超時](evidence/timeout.json) 規則照常放行。proof 會呼叫真模型。實測後調整後續批次提示詞。未驗完整五波真模型、其他供應商、實體手機、TTS 聽感或真人救場體驗。五波瀏覽器驗收為規則模式，末次視覺調整後另測正常速度首波。
- 此版本為本機可玩原型；尚未公開部署成網頁服務。GitHub 提供原始碼、啟動腳本與驗收紀錄。
