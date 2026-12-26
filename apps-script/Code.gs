/**
 * 保齡球比賽 — Google 試算表 JSON API（Apps Script）
 *
 * 用途：讓 GitHub Pages 上的 RWD 網頁讀取試算表資料，
 *       同時只回傳白名單欄位，試算表本身不需要公開分享，
 *       「生日」「年齡」等個資欄位永遠不會被送到公開網頁。
 *
 * 部署方式（由試算表擁有者 300A2.office@gmail.com 操作一次）：
 *   1. 打開試算表 → 擴充功能 → Apps Script
 *   2. 把本檔內容貼上，儲存
 *   3. 部署 → 新增部署作業 → 類型選「網頁應用程式」
 *      - 執行身分：我（試算表擁有者）
 *      - 誰可以存取：所有人
 *   4. 複製部署網址（.../exec），填入前端 assets/config.js 的 API_URL
 *
 * 呼叫方式：
 *   GET {部署網址}?sheet=球道編排
 *   回傳 JSON：{ ok:true, sheet:"球道編排", updatedAt:"...", rows:[ {...}, ... ] }
 *   也支援 JSONP：加 &callback=函式名
 */

// 若 Apps Script 不是從試算表開啟（獨立專案），把試算表 ID 填在這裡；
// 從試算表「擴充功能 → Apps Script」建立時留空即可。
var SPREADSHEET_ID = '';

// 每個分頁允許公開的欄位（白名單）。不在清單內的欄位一律不回傳。
var PUBLIC_FIELDS = {
  '球道編排': ['球道', '專區', '分會', '姓名', '男', '女', '性別', '備註', '組別', '衣服尺寸', '桌號'],
  '贊助名單': ['贊助單位', '贊助項目', '備註', 'Logo網址'],
  '摸彩兌獎': ['獎項', '獎品', '中獎姓名', '中獎編號', '兌獎狀態', '備註'],
  '得獎名單': ['選手編號', '專區', '分會', '姓名', '獎項'],
  '工作人員': ['姓名', '職務', '分會', '備註'],
  '節目表': ['時間', '節目', '負責', '備註'],
  '注意事項': ['項目', '內容'],
  '設定': ['項目', '值']
};

var CACHE_SEC = 60;

function doGet(e) {
  var params = (e && e.parameter) || {};
  var sheetName = params.sheet || '球道編排';
  var callback = params.callback || '';
  try {
    var rows = readSheetRows_(sheetName);
    return output_({ ok: true, sheet: sheetName, updatedAt: new Date().toISOString(), rows: rows }, callback);
  } catch (err) {
    return output_({ ok: false, sheet: sheetName, error: String(err && err.message || err) }, callback);
  }
}

function readSheetRows_(sheetName) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'sheet_' + sheetName;
  var cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  var ss = SPREADSHEET_ID
    ? SpreadsheetApp.openById(SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('找不到分頁：' + sheetName);

  var values = sheet.getDataRange().getValues();
  if (values.length < 1) return [];

  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  var allowed = PUBLIC_FIELDS[sheetName] || null;

  // 欄位索引：重複欄名（例如兩個「球道」）只取第一欄；非白名單欄位略過
  var colIndex = [];
  var seen = {};
  headers.forEach(function (h, i) {
    if (!h || seen[h]) return;
    if (allowed && allowed.indexOf(h) < 0) return;
    seen[h] = true;
    colIndex.push({ name: h, index: i });
  });

  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var hasValue = row.some(function (v) { return String(v == null ? '' : v).trim() !== ''; });
    if (!hasValue) continue;
    var obj = {};
    colIndex.forEach(function (c) {
      var v = row[c.index];
      obj[c.name] = (v instanceof Date)
        ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm')
        : String(v == null ? '' : v).trim();
    });
    rows.push(obj);
  }

  cache.put(cacheKey, JSON.stringify(rows), CACHE_SEC);
  return rows;
}

function output_(obj, callback) {
  var json = JSON.stringify(obj);
  if (callback) {
    // JSONP：前端 fetch 失敗時的備援
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}
