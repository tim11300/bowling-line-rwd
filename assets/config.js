// ============================================================
// 保齡球比賽 RWD 設定檔
// 上線時只需要改這裡兩個值（擇一或都填，API_URL 優先）：
//   1) API_URL ：Google Apps Script 部署後的網址（建議，試算表可保持不公開）
//   2) SHEET_ID：Google 試算表 ID（試算表需開啟「知道連結的人可檢視」）
// 兩個都留空時，程式使用 demo-data.js 的示範資料預覽。
// ============================================================
window.BOWLING_CONFIG = {
  // 例：'https://script.google.com/macros/s/AKfycb.../exec'
  API_URL: 'https://script.google.com/macros/s/AKfycbylmIGWnojCpMQneDG1oFUgt7tX90H6-kIrCY72hr56wkzYGyPy4fcQud3eljGBSNZc/exec',

  // 例：'1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
  SHEET_ID: '',

  // 試算表分頁名稱（與 Google 試算表範本一致，不用改）
  SHEETS: {
    players: '球道編排',
    sponsors: '贊助名單',
    raffle: '得獎名單',
    staff: '工作人員',
    program: '節目表',
    notice: '注意事項',
    settings: '設定'
  },

  // 球員頁公開顯示欄位（生日、年齡永遠不在清單內，前端與 API 都會排除）
  PLAYER_FIELDS: ['球道', '專區', '分會', '姓名', '性別', '組別', '桌號', '衣服尺寸'],

  // 是否在球員卡片顯示衣服尺寸（false = 隱藏）
  SHOW_CLOTHES_SIZE: true,

  // 得獎名單頁自動重新整理秒數（0 = 不自動）
  RAFFLE_AUTO_REFRESH_SEC: 60,

  // 資料快取秒數（避免每次切換分頁都重抓試算表）
  CACHE_SEC: 60
};
