# 保齡球比賽 LINE RWD 網頁

LINE 圖文選單點下去顯示球員資料的 RWD 網頁：程式放在 GitHub Pages（免費、不用伺服器），資料庫放在 Google 試算表（擁有者：300A2.office@gmail.com）。主辦單位改試算表，網頁自動更新，不用改程式。

## 架構

```
LINE 圖文選單（6 格）
   │  每格連結到網頁不同檢視 ?view=...
   ▼
GitHub Pages 靜態網頁（本專案：HTML/CSS/JS，RWD 手機優先）
   │  fetch JSON
   ▼
Google Apps Script 網頁應用程式（apps-script/Code.gs）
   │  只回傳白名單欄位（生日、年齡永遠不外送）
   ▼
Google 試算表（私人，不需公開分享）
```

6 個檢視與 LINE 圖文選單對應：

| 圖文選單格 | 網頁連結 |
|---|---|
| 球員名單 | `https://tim11300.github.io/bowling-line-rwd/?view=players` |
| 贊助名單 | `https://tim11300.github.io/bowling-line-rwd/?view=sponsors` |
| 摸彩兌獎 | `https://tim11300.github.io/bowling-line-rwd/?view=raffle` |
| 工作人員名單 | `https://tim11300.github.io/bowling-line-rwd/?view=staff` |
| 節目表 | `https://tim11300.github.io/bowling-line-rwd/?view=program` |
| 注意事項 | `https://tim11300.github.io/bowling-line-rwd/?view=notice` |

## 上線步驟

### 第 1 步：建立試算表資料庫（300A2.office@gmail.com）

1. 用 300A2.office@gmail.com 登入 Google 雲端硬碟，上傳 `保齡球比賽_資料庫試算表範本.xlsx`。
2. 點開檔案 → 用 Google 試算表開啟（或「檔案 → 另存為 Google 試算表」），確認分頁：說明、設定、球道編排、贊助名單、摸彩兌獎、工作人員、節目表、注意事項。
3. 先看「說明」分頁，補齊活動名稱／日期／地點（設定分頁），並確認待確認事項（8 筆缺生日、1 個同名）。
4. 試算表維持私人即可，不要開啟公開分享。

### 第 2 步：部署 Apps Script API

1. 在試算表上方選單：擴充功能 → Apps Script。
2. 把 `apps-script/Code.gs` 全部內容貼上，儲存（專案名稱可取「保齡球比賽 API」）。
3. 右上角「部署 → 新增部署作業」→ 類型選「網頁應用程式」：
   - 執行身分：我（300A2.office@gmail.com）
   - 誰可以存取：所有人
4. 部署後複製網址（結尾是 `/exec`）。
5. 測試：瀏覽器打開 `{部署網址}?sheet=球道編排`，應看到 JSON，且不應出現「生日」「年齡」字樣。

### 第 3 步：把程式放到 GitHub

1. 在 GitHub 建立新 repository（建議名稱：`bowling-line-rwd`；GitHub Pages 免費方案需用 Public repository）。
2. 把本專案所有檔案上傳到 repository（網頁上傳或 git push 皆可）。
3. 打開 `assets/config.js`，把第 2 步的部署網址填入 `API_URL`，儲存並提交。
4. Repository → Settings → Pages → Source 選「Deploy from a branch → main → / (root)」（本 repo 已採此方式上線：https://tim11300.github.io/bowling-line-rwd/ ）。
5. 等部署完成，開啟 Pages 網址確認 6 個檢視都能顯示、球員搜尋正常。

> 備用讀法（不建議）：也可以不部署 Apps Script，改把試算表設為「知道連結的人可檢視」，並在 `config.js` 填 `SHEET_ID`。但這種方式任何人拿到試算表連結都能看到全部欄位（含生日），因此建議用 Apps Script 白名單方式。

### 第 4 步：LINE 圖文選單連結

1. LINE 官方帳號後台 → 圖文選單 → 使用已交付的 6 格圖（2500×1686）。
2. 每格動作選「連結」，依上表填入對應 `?view=` 網址。
3. 在手機 LINE 實測 6 格都能開啟、球員搜尋與摸彩頁更新正常。

## 日常維護

- 改球員／贊助／節目／注意事項：直接改試算表對應分頁，網頁 60 秒快取後自動更新（或按網頁「重新整理資料」）。
- 活動當天摸彩：即時在「摸彩兌獎」分頁填中獎姓名、改兌獎狀態，現場手機頁面每 60 秒自動更新。
- 公告：填「設定」分頁的「公告」值，網頁上方會出現公告條；清空即消失。
- 新增分頁欄位：先改 Apps Script 的 `PUBLIC_FIELDS` 白名單，再改前端顯示欄位。

## 個資保護設計

- 試算表私人持有，不公開分享。
- Apps Script 白名單只回傳公開欄位；「球道編排」的生日、年齡不在白名單內。
- 前端再做第二層白名單（`assets/config.js` 的 `PLAYER_FIELDS`），即使 API 回傳多餘欄位也不顯示。
- 「工作人員」分頁不要填私人電話；「衣服尺寸」可在 `config.js` 用 `SHOW_CLOTHES_SIZE: false` 隱藏。
- `assets/demo-data.js` 是示範備援資料（已移除生日、年齡），正式上線後可保留作連線失敗備援，或刪除該檔並移除 index.html 對應 script 標籤。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `index.html` | 網頁主體 |
| `assets/style.css` | RWD 樣式（紅聖誕魔法風，手機卡片／桌機表格） |
| `assets/app.js` | 資料讀取、6 個檢視、球員搜尋篩選、摸彩自動更新 |
| `assets/config.js` | 上線設定（API_URL 或 SHEET_ID） |
| `assets/demo-data.js` | 示範備援資料（229 位球員公開欄位） |
| `assets/avatar.jpg` / `rich-menu.jpg` | 頭貼與圖文選單圖 |
| `apps-script/Code.gs` | 試算表 JSON API |
| `保齡球比賽_資料庫試算表範本.xlsx` | 上傳到 Google 試算表的資料庫範本（含 229 筆球員）；含生日欄位，不放進公開 repo，僅隨程式包交付 |

## 疑難排解

- 網頁顯示「示範資料預覽中」：`config.js` 的 `API_URL` 尚未填，或 API 連線失敗。先用瀏覽器直接打開 API 網址測試。
- API 回傳 `找不到分頁`：試算表分頁名稱被改掉，改回範本名稱（球道編排、贊助名單、摸彩兌獎、工作人員、節目表、注意事項、設定）。
- 改了試算表網頁沒更新：API 有 60 秒快取，稍等或按「重新整理資料」。
- Apps Script 改版後沒生效：重新「部署 → 管理部署作業 → 編輯 → 新版本」。
