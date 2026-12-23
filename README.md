# 雙路指揮 · 極地中繼站（STATION 07）

[本機遊戲入口](http://127.0.0.1:5186/) · Three.js 3D PBR 戰術塔防 × AI 岔口班長即時協同 · 建議 Node 22+ 與現代瀏覽器。僅監聽本機，請透過 `127.0.0.1:5186`（或 `localhost:5186`）開啟，不可直接雙擊 `index.html`。

![雙路指揮 3D 實機戰鬥預覽動圖](evidence/gameplay-preview.gif)

---

## 介紹影片與 3D 實機畫面

### 🎬 3D 重製介紹影片（含配樂與功能導覽）

> **[▶ 點此觀看／下載完整介紹影片 `evidence/intro-trailer.mp4`（1280×800 · H.264 + AAC · 20 秒）](evidence/intro-trailer.mp4)**

<video src="evidence/intro-trailer.mp4" controls muted playsinline width="100%"></video>

### 📸 一致化 3D 實機截圖一覽

| 戰術主視角 · 桌面 1440×900 | 電影低角運鏡 · EMP 脈衝與射程預覽 |
| :---: | :---: |
| ![雙路指揮桌面 1440x900 實機戰鬥畫面](evidence/station-1440.png) | ![電影視角與 EMP 冰封脈衝畫面](evidence/station-cinematic.png) |
| **三種 3D 砲塔齊射、調電過載與極地核心反應爐** | **低角電影鏡頭、連鎖 EMP 脈衝波與全息射程掃描圈** |

| 任務簡報 · 3D 即時背景 | 行動裝置 · 390×844 響應式介面 |
| :---: | :---: |
| ![任務簡報與 3D 即時極地基地畫面](evidence/station-briefing.png) | <img src="evidence/station-390.png" alt="手機 390x844 實機戰鬥畫面" width="240" /> |
| **開戰前即時運鏡雪景與快捷操作說明** | **零水平溢位、單手直覺建造與班長指揮面板** |

---

## 3D 引擎與視覺特色

- **Three.js 3D PBR 渲染管線**：以 Three.js WebGL 取代舊版 2D Canvas（生產封包縮減至約 **181 kB gzip**），具備 `ACESFilmicToneMapping`、`PCFSoftShadowMap` 動態軟陰影、程式化極地暮光 HDR 環境反射（`PMREMGenerator`）與選擇性 HDR 光暈（`UnrealBloomPass`）。
- **極地峽谷與建築地標**：立體雕刻雪嶺與深玄武岩峭壁、橋下冰裂深谷、高空 GLSL 極光光幕、1,750 顆 GPU 驅動斜向暴風雪粒子、旋轉雷達機庫、可轉向岔口分流閘門，以及隨耐久度變色反應的極地核心反應爐。
- **多段進化 3D 砲塔與敵軍載具**：
  - **單體塔（雙軌磁軌砲）**、**減速塔（極寒水晶共振塔）**、**範圍塔（電漿重迫擊砲）** 皆隨 Lv.1 → Lv.3 升級改變 3D 裝甲外型與武裝結構，支援懸停 3D 全息建塔預覽與射程圈。
  - 敵軍區分為突擊懸浮機與重甲攻城巨像，60fps 平滑補間過彎、冰封晶殼、擊破碎片與 `+5 ⬡` 浮動跳字。
- **程序化 Web Audio 戰術音效**：內建零依賴合成音效引擎，涵蓋磁軌砲、極寒光束、電漿轟炸、爆破、建造／升級和弦、調電、EMP 脈衝與極地風聲底噪。

---

## 啟動方式

首次下載請依下方指令安裝套件。服務未啟動時可雙擊 `Play.cmd`（保留視窗），待顯示網址後再開啟入口；`Ctrl+C` 結束。

```bash
npm ci
npm run dev
```

Windows PowerShell：

```powershell
$env:Path="C:\Program Files\nodejs;"+$env:Path
npm.cmd ci
npm.cmd run dev
```

`dev` 會以 Vite 建置前端並由 Node 啟動靜態資源與 `/play` WebSocket 服務。已有 `dist` 時可直接執行 `npm start`；修改程式後請重新建置。

---

## 第一局與快捷操作

按 **啟動防衛協定／開始防守**，點選下路發光基座或按 `1` 建造單體塔。教學期班長會等你建好第一座塔才放行，按「略過」可直接開始倒數。按「少放」或輸入「上路少放」可即時修改班長下一批放行計畫，橋面會以琥珀虛線（預計）、高能光流（已放行）與青藍電弧（調電過載 +30% 傷害）即時呈現。

- **塔位與升級**：數字 `1–3` 為下路、`4–8` 為上路（由左至右）。點選空位建塔，點選已有塔可開啟數值檢視器與升級（最高 Lv.3）。
- **快捷鍵**：
  - `Q` / `W` / `E`：快速切換 單體塔 / 減速塔 / 範圍塔
  - `1`–`8`：快捷部署或選取對應塔位；`U`：升級選中砲塔
  - `P`：調電過載（+30% 傷害）；`F`：釋放 EMP 冰封脈衝
  - `C`：切換鏡頭視角（戰術／俯視／電影）；`R`：重設鏡頭；`M`：音效開關
  - **滑鼠右鍵拖曳**：自由旋轉與俯仰 3D 戰場；**滾輪**：平滑縮放
- **接管與斷線恢復**：按「接管閘門」可手動控制放行路線與批量（逾時保底下路 2 隻）；同分頁重整可自動恢復戰局，離線 60 秒後房間回收。

---

## 模型與權限

預設採規則備援模式，無需任何 API 金鑰即可全程遊玩。若要啟用既有 ChatGPT 登入額度呼叫 Codex 班長，請先關閉原服務並設定環境變數：

```powershell
$env:GAME_AGENT='Codex'
npm.cmd run dev
```

伺服器以 20 Hz 推進模擬。玩家 WebSocket 與房內 Agent 綁定不同座位，命令 schema 定義於 [room.ts](room.ts)。Router 經記憶體 MCP 提供 `get_state`、`plan_release`、`say`、`cast_skill`、`route_power`、`set_priority`，每房同時僅允許一個 turn 並依 revision 嚴格驗證，超時即保留規則備援計畫。

---

## 驗證紀錄

- **單元與型別檢查**：`./node_modules/.bin/tsc` 通過；`node --test room.test.ts router.test.ts` 通過 7 項（五波平衡、權限隔離、過期與重複拒絕、MCP 正常／超時／離線／手動接管）。
- **3D 視覺與多裝置實機驗證**：
  - 重拍並統一所有展示素材：[桌面 1440×900](evidence/station-1440.png)、[電影視角 + EMP](evidence/station-cinematic.png)、[任務簡報](evidence/station-briefing.png)、[手機 390×844](evidence/station-390.png)、[循環戰鬥 GIF](evidence/gameplay-preview.gif) 與 [介紹影片 MP4](evidence/intro-trailer.mp4)。
  - 確認 1440×900 桌面滿版零捲軸、390×844 手機零水平溢位且主控台 **0 錯誤**。
- **既有測試紀錄**：[Edge E2E](evidence/e2e.json)、[真 Codex 事件](evidence/codex.json) 與 [超時備援紀錄](evidence/timeout.json) 均保留於 `evidence/` 目錄。
