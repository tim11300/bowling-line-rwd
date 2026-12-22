# 小瓶子 LINE Bot（Flex 圖卡輪播版）

保齡球比賽官方帳號的 Bot「小瓶子」。全部用 Flex Message 輪播圖卡顯示，
按圖文選單不跳網站，Bot 直接回圖卡。

## 架構

| 部分 | 放在哪 | 做什麼 |
|---|---|---|
| 程式 | GitHub（本 repo） | Worker 程式、RWD 網站前端、Apps Script 程式 |
| Webhook 伺服器 | Cloudflare Worker `bowling-line-bot` | 接收 LINE POST、HMAC-SHA256 驗簽章、回 Flex 圖卡 |
| 資料庫 | Google 試算表（300a2.office@gmail.com） | 球道編排、贊助、摸彩、工作人員、節目表、注意事項 |
| 資料 API | Apps Script 網頁應用程式 | 讀試算表回白名單 JSON（生日/年齡永不外送） |
| 祕密 | Worker Secrets | `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`，不進 GitHub |

GitHub Pages 是靜態託管，接不到 LINE webhook POST，所以 webhook 一定要跑在 Worker。

## 圖文選單設定（LINE Official Account Manager）

6 格動作類型選「文字」，文字分別填：

| 格位 | 動作 | 文字 |
|---|---|---|
| 球員名單 | 文字 | `球員名單` |
| 贊助名單 | 文字 | `贊助名單` |
| 摸彩兌獎 | 文字 | `摸彩兌獎` |
| 工作人員名單 | 文字 | `工作人員名單` |
| 節目表 | 文字 | `節目表` |
| 注意事項 | 文字 | `注意事項` |

點下去 Bot 回輪播圖卡：球員名單先選球道（12 張卡涵蓋 36 道），
再看該道球員卡；也可直接打球員姓名或「球道5」查詢。
圖卡超過 11 張自動分頁，最後一張是「下一頁」卡。

試算表裡含「範例／請填寫」字樣的列不會顯示，正式內容填入前
該類別顯示「尚未公布」卡；把正式內容填進試算表後圖卡自動更新，
不用改程式。

## 部署

1. Cloudflare Dashboard → Workers → `bowling-line-bot` → Edit code，
   貼上 `src/index.js` 全文 → Deploy。
   （或用 wrangler：`npx wrangler deploy`，設定見 `wrangler.jsonc`）
2. Settings → Variables and Secrets 設定：
   - Secret：`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`（帳號擁有者本人貼入）
   - Text：`SHEET_API_URL`（Apps Script /exec 網址）、`SITE_URL`
3. LINE Developers Console → 該 channel → Messaging API →
   Webhook URL 填 Worker 網址 → Verify → 開啟 Use webhook。
4. Official Account Manager → 回應設定：關閉歡迎訊息與自動回應
   （避免和 Bot 同時回覆），圖文選單依上表設定。
5. 手機實測：加好友、點 6 格、打球員姓名、打「球道5」。

## 本地測試

`node test-flex.mjs`（測試檔在本機專案，不進 repo）：
模擬簽章、Verify 空事件、壞簽章、6 格文字、postback 分頁、
查姓名，並驗證 Flex 結構（carousel ≤ 12 張、無生日/年齡、無範例字樣）。
