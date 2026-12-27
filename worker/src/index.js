/**
 * 保齡球比賽 LINE Bot「小瓶子」— Flex 圖卡輪播版（Cloudflare Worker Webhook）
 *
 * 顯示方式：全部用 Flex Message 輪播圖卡（carousel），不跳網站。
 *   圖文選單 6 格改為「文字」動作：球員名單／贊助名單／得獎名單／
 *   工作人員名單／節目表／注意事項，點下去 Bot 直接回輪播圖卡。
 *   另支援「晚宴活動／晚會」關鍵字：只顯示節目表晚會段圖卡。
 *
 * 架構分工（重要）：
 *   - GitHub：只放程式（本檔、網站前端、Apps Script 程式），不放祕密
 *   - 本 Worker：真正的伺服器，接收 LINE 的 HTTPS POST、驗證簽章、回 200、回覆 Flex
 *   - Google 試算表（[試算表帳號 email 已遮蔽]）：資料庫，經既有 Apps Script
 *     GET API 讀取（白名單欄位，生日/年齡永不外送）
 *   - 祕密：LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN、GEMINI_API_KEY 只存 Worker Secrets，
 *     絕對不要寫進程式、wrangler 設定或 GitHub repo（公開 repo 全世界都看得到）
 *
 * 非祕密設定（wrangler.jsonc 的 vars 或 Dashboard Variables）：
 *   SHEET_API_URL、SITE_URL
 *   GEMINI_MODEL（選填，預設見下方常數）、GEMINI_MODEL_FALLBACK（選填備援模型）
 *   FAQ_ENABLED / FAQ_SHEET_NAME（選填；現行 Apps Script 白名單尚無 FAQ 分頁，
 *     未補白名單與分頁前不要開啟，見 preview-notes.txt）
 *
 * 【預覽版 2026-12-26】群組守門 B 方案＋Gemini 兜底，未部署、待 Jimmy 預覽核准。
 *   群組只在被 @、以「小瓶子」開頭、或打明確關鍵字（含查到球員姓名）時回答；
 *   其他群聊／貼圖／照片靜默不回。1 對 1 維持現行查詢與自由問答入口。
 *   回覆順序：結構化圖卡／查詢 → 試算表 FAQ（介面已備、預設關閉）→ Gemini 兜底。
 *
 * Flex 限制（已在程式內處理）：
 *   - carousel 最多 12 張 bubble → 超過自動分頁，最後一張是「下一頁」卡
 *   - 一次回覆最多 5 則訊息 → 介紹文字 1 則 + 輪播 1 則
 *   - 試算表裡的範例列（含「範例」「請填寫」等字樣）不顯示，
 *     正式內容填入前該類別顯示「尚未公布」卡；試算表資料本身不更動
 */

const RED = '#C8102E';
const DARK_RED = '#8F0B21';
const GOLD = '#C9A227';
const INK = '#2B2B2B';
const GRAY = '#6B6B6B';
const CREAM = '#FFF8EC';
const GREEN = '#1E7D46';

const LINES = {
  hello: [
    '在下小瓶子，江湖走跳，講究一個義字。節目、球道、晚宴桌號，有事儘管問，我替你查個明白。🎳',
    '你好你好，瓶子在此！被撞了幾百次，查資料還是很穩的。想看哪一類圖卡呢？',
    '嗨！聖誕帽戴好了，隨時上工。打球員姓名或「球道5」，圖卡馬上來。'
  ],
  thanks: [
    '不客氣！被你謝謝，我站得更直了。🎳',
    '小事小事，瓶子的職業道德就是站好服務。還需要什麼嗎？',
    '謝謝你的謝謝！這比全倒還開心（對瓶子來說啦）。'
  ],
  cheer: [
    '全倒全倒！🎳✨ 深呼吸，聖誕帽戴好，你可以的！',
    '緊張很正常，我每天站在球道上都緊張。下一球就是你的！',
    '洗溝只是球在探路，下一球它就認得回家的路了。加油！'
  ],
  notFound: [
    '我翻遍了名單，沒找到這個名字耶。檢查一下錯字，或點「球員名單」選球道慢慢找？',
    '嗯……這個名字我撞破頭也找不到。試試只打姓氏，或點球員名單選球道。',
    '查無此人，瓶子很抱歉。是不是名字有同音字？點「球員名單」逐道確認最準。'
  ],
  fallback: [
    '這句我被撞暈了，沒聽懂……😵 點下面的按鈕，或打球員姓名試試？',
    '瓶子腦袋嗡嗡的，沒聽懂這句。打球員姓名、「球道5」、或點按鈕都可以喔。',
    '我只是一支瓶子，這句超出我的理解範圍了……試試下面的功能按鈕吧！'
  ],
  foundTail: [
    '比賽加油，全倒全倒！🎳',
    '聖誕帽戴好，好運黏上來！',
    '找到了就是好兆頭，今天手感一定熱！'
  ]
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const textMsg = (text) => ({ type: 'text', text });
const s = (v) => String(v == null ? '' : v).trim();

// ── Flex 基本零件 ──────────────────────────────────────────────────
function kv(label, value) {
  return {
    type: 'box', layout: 'horizontal', spacing: 'sm',
    contents: [
      { type: 'text', text: label, size: 'sm', color: GRAY, flex: 2 },
      { type: 'text', text: s(value) || '—', size: 'sm', color: INK, flex: 5, wrap: true, weight: 'bold' }
    ]
  };
}

function headerBand(title, sub) {
  const contents = [
    { type: 'text', text: title, color: '#FFFFFF', weight: 'bold', size: 'lg', wrap: true }
  ];
  if (sub) contents.push({ type: 'text', text: sub, color: '#FFE9A8', size: 'xs', wrap: true, weight: 'regular' });
  return {
    type: 'box', layout: 'vertical', backgroundColor: RED, paddingAll: '14px',
    contents
  };
}

function postBtn(label, data, displayText, primary) {
  return {
    type: 'button', style: primary ? 'primary' : 'secondary',
    color: primary ? RED : undefined, height: 'sm',
    action: { type: 'postback', label: label.slice(0, 20), data, displayText }
  };
}

function bubble(title, sub, bodyContents, footerBtns) {
  const b = {
    type: 'bubble', size: 'kilo',
    header: headerBand(title, sub),
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', backgroundColor: CREAM,
      paddingAll: '14px', contents: bodyContents
    }
  };
  if (footerBtns && footerBtns.length) {
    b.footer = {
      type: 'box', layout: 'vertical', spacing: 'sm', backgroundColor: CREAM,
      paddingAll: '12px', contents: footerBtns
    };
  }
  return b;
}

function carouselMsg(altText, bubbles) {
  return {
    type: 'flex',
    altText: altText.slice(0, 400),
    contents: { type: 'carousel', contents: bubbles.slice(0, 12) }
  };
}

// 超過 11 張時分頁：第 12 張固定為「下一頁」卡（postback 帶頁碼）
function pagedCarousel(altText, bubbles, page, nextData, nextLabel) {
  const PAGE = 11;
  const totalPages = Math.max(1, Math.ceil(bubbles.length / PAGE));
  const p = Math.min(Math.max(1, page || 1), totalPages);
  const slice = bubbles.slice((p - 1) * PAGE, p * PAGE);
  if (p < totalPages) {
    slice.push(bubble('還有更多', '第 ' + p + ' / ' + totalPages + ' 頁', [
      { type: 'text', text: '瓶子一次只能抱 11 張卡，剩下的在下一頁，點下面繼續看。', size: 'sm', color: GRAY, wrap: true }
    ], [postBtn(nextLabel || '下一頁', nextData(p + 1), nextLabel || '下一頁', true)]));
  }
  return carouselMsg(altText, slice);
}

function emptyCard(title, note) {
  return carouselMsg(title + '尚未公布', [
    bubble(title, '尚未公布', [
      { type: 'text', text: note || '主辦單位還在準備中，公布後小瓶子馬上更新圖卡。', size: 'sm', color: GRAY, wrap: true }
    ], [postBtn('回功能選單', 'a=menu', '功能選單', true)])
  ]);
}

// 範例列過濾：試算表還沒填正式內容前，不把範例字樣送到參加者手機
const PLACEHOLDER = /範例|請填寫|請改為|請依正式|請填入/;
function realRows(rows, fields) {
  return rows.filter((r) => !fields.some((f) => PLACEHOLDER.test(s(r[f]))));
}

// ── 資料讀取：既有 Apps Script GET API（白名單）──────────────────────
// Apps Script 回應約 2.5–5 秒，是回覆慢的主因。用 KV 快取（SHEET_CACHE 綁定）：
// 5 分鐘內直接回快取；過期先回舊資料、背景更新。無 KV 綁定時退回記憶體快取。
const cache = new Map();
const CACHE_TTL = 5 * 60_000;
let bgCtx = null;
const refreshing = new Set();
const inflight = new Map();

async function fetchSheetRows(env, sheet) {
  if (inflight.has(sheet)) return inflight.get(sheet);
  const job = fetchSheetRowsOnce(env, sheet).finally(() => inflight.delete(sheet));
  inflight.set(sheet, job);
  return job;
}

async function fetchSheetRowsOnce(env, sheet) {
  const url = env.SHEET_API_URL + '?sheet=' + encodeURIComponent(sheet);
  const res = await fetch(url);
  if (!res.ok) throw new Error('sheet api ' + res.status);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'sheet api error');
  const rows = data.rows || [];
  cache.set(sheet, { at: Date.now(), rows });
  if (env.SHEET_CACHE) {
    const put = env.SHEET_CACHE.put(sheet, JSON.stringify({ at: Date.now(), rows }))
      .catch(() => {});
    if (bgCtx) bgCtx.waitUntil(put);
  }
  return rows;
}

function refreshInBackground(env, sheet) {
  if (refreshing.has(sheet)) return;
  refreshing.add(sheet);
  const refresh = fetchSheetRows(env, sheet)
    .catch(() => {})
    .finally(() => refreshing.delete(sheet));
  if (bgCtx) bgCtx.waitUntil(refresh);
}

const nonEmpty = (rows) => (rows || []).filter((r) =>
  Object.values(r).some((v) => s(v) !== ''));

async function sheetRows(env, sheet) {
  return nonEmpty(await sheetRowsRaw(env, sheet));
}

async function sheetRowsRaw(env, sheet) {
  const hit = cache.get(sheet);
  if (hit) {
    if (Date.now() - hit.at >= CACHE_TTL) refreshInBackground(env, sheet);
    return hit.rows;
  }
  if (env.SHEET_CACHE) {
    try {
      const raw = await env.SHEET_CACHE.get(sheet);
      if (raw) {
        const parsed = JSON.parse(raw);
        cache.set(sheet, { at: parsed.at || 0, rows: parsed.rows || [] });
        if (Date.now() - (parsed.at || 0) >= CACHE_TTL) refreshInBackground(env, sheet);
        return parsed.rows || [];
      }
    } catch (_) { /* KV 讀取失敗就直接抓 */ }
  }
  return fetchSheetRows(env, sheet);
}

async function settings(env) {
  try {
    const rows = await sheetRows(env, '設定');
    const map = {};
    rows.forEach((r) => { map[s(r['項目'])] = s(r['值']); });
    return map;
  } catch (_) { return {}; }
}

// ── 各類圖卡 ───────────────────────────────────────────────────────
function playerBubble(r) {
  const group = s(r['組別']) || s(r['備註']);
  const rows = [
    kv('球道', '第 ' + s(r['球道']) + ' 道'),
    kv('專區', s(r['專區']) ? '第 ' + s(r['專區']) + ' 專區' : ''),
    kv('分會', r['分會']),
    kv('組別', group ? group + '組' : ''),
    kv('桌號', r['桌號']),
    kv('衣服尺寸', r['衣服尺寸'])
  ];
  const btns = [];
  if (s(r['分會'])) {
    btns.push(postBtn('同分會球員', 'a=club&v=' + encodeURIComponent(s(r['分會'])) + '&p=1',
      s(r['分會']) + '分會球員', true));
  }
  btns.push(postBtn('回專區選單', 'a=players', '球員名單', false));
  return bubble('🎳 ' + s(r['姓名']), (s(r['分會']) || '') + (group ? '・' + group + '組' : ''), rows, btns);
}


// 球員名單：GST 攤位式專區名單卡（一專區一張起，每列姓名＋分會，
// 第二行組別・球道・衣服尺寸・晚宴桌號；打名字看個人詳細圖卡）
function rosterRow(r, alt) {
  const group = s(r['組別']) || s(r['備註']);
  const parts = [];
  if (group) parts.push(group + '組');
  if (s(r['球道'])) parts.push('第 ' + s(r['球道']) + ' 道');
  if (s(r['衣服尺寸'])) parts.push('衣服 ' + s(r['衣服尺寸']));
  if (s(r['桌號'])) parts.push('晚宴桌號 ' + s(r['桌號']));
  return {
    type: 'box', layout: 'vertical', spacing: 'none',
    paddingAll: '8px', cornerRadius: '8px',
    backgroundColor: alt ? CREAM : '#FFFFFF',
    contents: [
      {
        type: 'text', size: 'sm', wrap: true,
        contents: [
          { type: 'span', text: s(r['姓名']), weight: 'bold', color: INK },
          { type: 'span', text: s(r['分會']) ? '（' + s(r['分會']) + '）' : '', color: GRAY }
        ]
      },
      { type: 'text', text: parts.join('・'), size: 'xs', color: GRAY, wrap: true }
    ]
  };
}
function zoneBubbles(rows, zone, colorStart) {
  const sorted = [...rows].sort((a, b) =>
    s(a['分會']).localeCompare(s(b['分會']), 'zh-Hant') ||
    s(a['姓名']).localeCompare(s(b['姓名']), 'zh-Hant'));
  const clubCount = new Set(sorted.map((r) => s(r['分會']))).size;
  const pages = [];
  for (let i = 0; i < sorted.length; i += 15) pages.push(sorted.slice(i, i + 15));
  return pages.map((pageRows, pi) => ({
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: (colorStart + pi) % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: '第 ' + zone + ' 專區', weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        {
          type: 'text', size: 'xs', color: '#FFE9A8', wrap: true,
          text: '共 ' + sorted.length + ' 位・' + clubCount + ' 個分會' +
            (pages.length > 1 ? '・第 ' + (pi + 1) + '/' + pages.length + ' 張' : '')
        }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: [
        ...pageRows.map((r, i) => rosterRow(r, i % 2 === 0)),
        { type: 'text', text: '想看個人詳細圖卡，直接打名字就好 🎳', size: 'xs', color: GRAY, wrap: true }
      ]
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('回功能選單', 'a=menu', '功能選單', false)]
    }
  }));
}

// Flex 一則上限 50KB、輪播上限 12 張：依實際位元組數貪婪打包成多則
function packCarousels(altText, bubbles) {
  const enc = new TextEncoder();
  const msgs = [];
  let cur = [];
  let curBytes = 0;
  for (const b of bubbles) {
    const n = enc.encode(JSON.stringify(b)).length;
    if (cur.length && (cur.length >= 12 || curBytes + n > 45000)) {
      msgs.push(carouselMsg(altText, cur));
      cur = []; curBytes = 0;
    }
    cur.push(b); curBytes += n;
  }
  if (cur.length) msgs.push(carouselMsg(altText, cur));
  return msgs;
}

async function playersMenu(env) {
  const rows = (await sheetRows(env, '球道編排')).filter((r) => s(r['姓名']));
  const zones = [...new Set(rows.map((r) => s(r['專區'])).filter(Boolean))]
    .sort((a, b) => Number(a) - Number(b));
  if (!zones.length) return [textMsg('球員名單還沒準備好，瓶子先站好等一下。'), emptyCard('球員名單')];
  const msgs = [textMsg('球員名單來了！共 ' + rows.length + ' 位，依專區分卡左右滑。想看個人詳細圖卡，直接打名字就好 🎳')];
  let colorIdx = 0;
  const bubbles = [];
  for (const zone of zones) {
    const zb = zoneBubbles(rows.filter((r) => s(r['專區']) === zone), zone, colorIdx);
    colorIdx += zb.length;
    bubbles.push(...zb);
  }
  return [...msgs, ...packCarousels('球員名單', bubbles)];
}

async function zoneCards(env, zone, page) {
  const norm = (x) => s(x).replace(/^0+/, '');
  const rows = (await sheetRows(env, '球道編排'))
    .filter((r) => s(r['姓名']) && norm(r['專區']) === norm(zone));
  if (!rows.length) {
    return [textMsg('第 ' + zone + ' 專區目前沒有編排球員耶。點「球員名單」看其他專區。')];
  }
  return [
    textMsg('第 ' + zone + ' 專區共 ' + rows.length + ' 位，名單卡左右滑。想看個人詳細圖卡，直接打名字就好 🎳')
  ,
    ...packCarousels('第 ' + zone + ' 專區球員名單', zoneBubbles(rows, zone, 0))
  ];
}

async function laneCards(env, lane) {
  const norm = (x) => s(x).replace(/^0+/, '');
  const rows = (await sheetRows(env, '球道編排')).filter((r) => norm(r['球道']) === norm(lane));
  if (!rows.length) {
    return [textMsg('第 ' + lane + ' 球道目前沒有編排球員耶（或這道今天休息）。點「球員名單」選其他球道看看。')];
  }
  return [
    textMsg('第 ' + lane + ' 球道共 ' + rows.length + ' 位，圖卡左右滑。瓶子我站這道最久，都認識他們了！\n' + pick(LINES.foundTail)),
    carouselMsg('第 ' + lane + ' 球道球員', rows.map(playerBubble))
  ];
}

async function clubCards(env, club, page) {
  const rows = (await sheetRows(env, '球道編排')).filter((r) => s(r['分會']) === club);
  if (!rows.length) return [textMsg('找不到「' + club + '」分會的球員耶，點「球員名單」選專區看看。')];
  const sorted = [...rows].sort((a, b) => s(a['姓名']).localeCompare(s(b['姓名']), 'zh-Hant'));
  const pages = [];
  for (let i = 0; i < sorted.length; i += 15) pages.push(sorted.slice(i, i + 15));
  const bubbles = pages.map((pageRows, pi) => ({
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: pi % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: club + '分會', weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        {
          type: 'text', size: 'xs', color: '#FFE9A8', wrap: true,
          text: '共 ' + sorted.length + ' 位球員' +
            (pages.length > 1 ? '・第 ' + (pi + 1) + '/' + pages.length + ' 張' : '')
        }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: [
        ...pageRows.map((r, i) => rosterRow(r, i % 2 === 0)),
        { type: 'text', text: '想看個人詳細圖卡，直接打名字就好 🎳', size: 'xs', color: GRAY, wrap: true }
      ]
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('回功能選單', 'a=menu', '功能選單', false)]
    }
  }));
  return [
    textMsg(club + '分會共 ' + sorted.length + ' 位球員，名單卡左右滑。想看個人詳細圖卡，直接打名字就好 🎳'),
    ...packCarousels(club + '分會球員', bubbles)
  ];
}

async function playerCards(env, name) {
  const rows = await sheetRows(env, '球道編排');
  let hits = rows.filter((r) => s(r['姓名']) === name);
  if (!hits.length) hits = rows.filter((r) => s(r['姓名']).includes(name));
  if (!hits.length) return null;
  return [
    textMsg('找到了！🎳 共 ' + hits.length + ' 筆，圖卡左右滑。\n' + pick(LINES.foundTail)),
    pagedCarousel('球員查詢：' + name, hits.map(playerBubble), 1,
      (p) => 'a=find&v=' + encodeURIComponent(name) + '&p=' + p, '下一頁')
  ];
}

async function findCards(env, name, page) {
  const rows = await sheetRows(env, '球道編排');
  let hits = rows.filter((r) => s(r['姓名']) === name);
  if (!hits.length) hits = rows.filter((r) => s(r['姓名']).includes(name));
  if (!hits.length) return [textMsg(pick(LINES.notFound))];
  return [
    textMsg('「' + name + '」共 ' + hits.length + ' 筆，第 ' + page + ' 頁。'),
    pagedCarousel('球員查詢：' + name, hits.map(playerBubble), page,
      (p) => 'a=find&v=' + encodeURIComponent(name) + '&p=' + p, '下一頁')
  ];
}

async function sponsorCards(env, page) {
  const rows = realRows(await sheetRows(env, '贊助名單'), ['贊助單位', '贊助項目', '備註']);
  if (!rows.length) {
    return [textMsg('贊助名單還在整理中，公布後小瓶子馬上送上圖卡。謝謝每一位支持比賽的朋友！'), emptyCard('贊助名單')];
  }
  const pages = [];
  for (let i = 0; i < rows.length; i += 15) pages.push(rows.slice(i, i + 15));
  const bubbles = pages.map((pageRows, pi) => ({
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: pi % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: '🤝 贊助名單', weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        {
          type: 'text', size: 'xs', color: '#FFE9A8', wrap: true,
          text: '共 ' + rows.length + ' 筆贊助' +
            (pages.length > 1 ? '・第 ' + (pi + 1) + '/' + pages.length + ' 張' : '')
        }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: pageRows.map((r, i) => ({
        type: 'box', layout: 'vertical', spacing: 'none',
        paddingAll: '8px', cornerRadius: '8px',
        backgroundColor: i % 2 === 0 ? CREAM : '#FFFFFF',
        contents: [
          {
            type: 'text', size: 'sm', wrap: true,
            contents: [
              { type: 'span', text: s(r['贊助單位']), weight: 'bold', color: INK },
              { type: 'span', text: s(r['贊助項目']) ? '　' + s(r['贊助項目']) : '', weight: 'bold', color: RED }
            ]
          },
          ...(s(r['備註']) ? [{ type: 'text', text: s(r['備註']), size: 'xs', color: GRAY, wrap: true }] : [])
        ]
      }))
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('回功能選單', 'a=menu', '功能選單', false)]
    }
  }));
  return [
    textMsg('感謝贊助大力支持！共 ' + rows.length + ' 筆，圖卡左右滑。沒有他們，我這支瓶子可能還在倉庫裡睡覺。🤝'),
    ...packCarousels('贊助名單', bubbles)
  ];
}

async function raffleCards(env, page) {
  const rows = realRows(await sheetRows(env, '得獎名單'), ['姓名', '獎項']);
  if (!rows.length) {
    return [textMsg('得獎名單還在準備中，先把好運存起來！公布後小瓶子馬上更新圖卡。🎁'), emptyCard('得獎名單')];
  }
  const pages = [];
  for (let i = 0; i < rows.length; i += 15) pages.push(rows.slice(i, i + 15));
  const bubbles = pages.map((pageRows, pi) => ({
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: pi % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: '🏆 得獎名單', weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        {
          type: 'text', size: 'xs', color: '#FFE9A8', wrap: true,
          text: '共 ' + rows.length + ' 位得獎者' +
            (pages.length > 1 ? '・第 ' + (pi + 1) + '/' + pages.length + ' 張' : '')
        }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: pageRows.map((r, i) => {
        const parts = [];
        if (s(r['選手編號'])) parts.push('編號 ' + s(r['選手編號']));
        if (s(r['專區'])) parts.push('第 ' + s(r['專區']).replace(/專區$/, '') + ' 專區');
        if (s(r['分會'])) parts.push(s(r['分會']) + '分會');
        return {
          type: 'box', layout: 'vertical', spacing: 'none',
          paddingAll: '8px', cornerRadius: '8px',
          backgroundColor: i % 2 === 0 ? CREAM : '#FFFFFF',
          contents: [
            {
              type: 'text', size: 'sm', wrap: true,
              contents: [
                { type: 'span', text: s(r['姓名']), weight: 'bold', color: INK },
                { type: 'span', text: s(r['獎項']) ? '　' + s(r['獎項']) : '', weight: 'bold', color: RED }
              ]
            },
            ...(parts.length ? [{ type: 'text', text: parts.join('・'), size: 'xs', color: GRAY, wrap: true }] : [])
          ]
        };
      })
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('重新整理得獎名單', 'a=raffle&p=1', '得獎名單', true)]
    }
  }));
  const intro = '🏆 得獎名單來了！共 ' + rows.length + ' 位得獎者，圖卡左右滑。恭喜各位，我這支瓶子都被喜氣撞倒了！🎳';
  return [textMsg(intro), ...packCarousels('得獎名單', bubbles)];
}

async function staffCards(env, page) {
  const rows = realRows(await sheetRows(env, '工作人員'), ['姓名', '職務', '備註']);
  if (!rows.length) {
    return [textMsg('工作人員名單還在整理中。現場有問題，找戴工作人員證的夥伴最快！'), emptyCard('工作人員名單')];
  }
  const pages = [];
  for (let i = 0; i < rows.length; i += 15) pages.push(rows.slice(i, i + 15));
  const bubbles = pages.map((pageRows, pi) => ({
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: pi % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: '🧑‍🤝‍🧑 工作人員名單', weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        {
          type: 'text', size: 'xs', color: '#FFE9A8', wrap: true,
          text: '共 ' + rows.length + ' 位' +
            (pages.length > 1 ? '・第 ' + (pi + 1) + '/' + pages.length + ' 張' : '')
        }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: pageRows.map((r, i) => ({
        type: 'box', layout: 'vertical', spacing: 'none',
        paddingAll: '8px', cornerRadius: '8px',
        backgroundColor: i % 2 === 0 ? CREAM : '#FFFFFF',
        contents: [
          {
            type: 'text', size: 'sm', wrap: true,
            contents: [
              { type: 'span', text: s(r['姓名']), weight: 'bold', color: INK },
              { type: 'span', text: s(r['職務']) ? '　' + s(r['職務']) : '', weight: 'bold', color: RED }
            ]
          },
          ...(s(r['備註']) ? [{ type: 'text', text: s(r['備註']), size: 'xs', color: GRAY, wrap: true }] : [])
        ]
      }))
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('回功能選單', 'a=menu', '功能選單', false)]
    }
  }));
  return [
    textMsg('工作人員名單來了！共 ' + rows.length + ' 位，名單卡左右滑。現場找他們最快，我只能在手機裡被撞倒啦。'),
    ...packCarousels('工作人員名單', bubbles)
  ];
}


// 節目表／晚宴活動：GST 式時段列表卡（一張卡一個時段，時間＋節目一行一列，
// 頒獎／摸彩紅字粗體標示）。資料讀試算表節目表，改時間不用改程式；
// 太長的負責名單與內部備註不顯示，短備註（獎金、兌獎規則）保留。
const SCHED_BREAK = /^(跳獎|頒獎|第一階段摸彩|第二階段摸彩|第三階段摸彩|總監獎)/;
const SCHED_HL = /頒獎|跳獎|摸彩|總監獎|頭獎/;

function schedStart(t) {
  const m = s(t).match(/^(\d{1,2}:\d{2})/);
  return m ? m[1] : s(t);
}
function schedEnd(t) {
  const m = s(t).match(/-(\d{1,2}:\d{2})$/);
  return m ? m[1] : schedStart(t);
}
function schedText(r) {
  let txt = s(r['節目']);
  if (s(r['負責']) && s(r['負責']).length <= 24) txt += '（' + s(r['負責']) + '）';
  if (s(r['備註']) && s(r['備註']).length <= 36) txt += '・' + s(r['備註']);
  return txt;
}
function schedRow(r, alt) {
  const hl = SCHED_HL.test(s(r['節目']));
  return {
    type: 'box', layout: 'horizontal', spacing: 'md',
    paddingAll: '8px', cornerRadius: '8px',
    backgroundColor: alt ? CREAM : '#FFFFFF',
    contents: [
      { type: 'text', text: schedStart(r['時間']), size: 'sm', weight: 'bold', color: DARK_RED, flex: 0 },
      { type: 'text', text: schedText(r), size: 'sm', color: hl ? RED : INK, weight: hl ? 'bold' : 'regular', wrap: true, flex: 5 }
    ]
  };
}
function schedChunks(rows) {
  const chunks = [];
  let cur = [];
  for (const r of rows) {
    if (cur.length >= 6 && SCHED_BREAK.test(s(r['節目'])) && !SCHED_BREAK.test(s(cur[cur.length - 1]['節目']))) {
      chunks.push(cur); cur = [];
    }
    if (cur.length >= 12) { chunks.push(cur); cur = []; }
    cur.push(r);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}
function schedBubble(secName, rows, colorIdx) {
  const timed = rows.filter((r) => /^\d/.test(s(r['時間'])));
  const title = timed.length
    ? schedStart(timed[0]['時間']) + '–' + schedEnd(timed[timed.length - 1]['時間']) + ' ' + secName
    : secName;
  const host = rows[0] && /主持人$/.test(s(rows[0]['節目'])) ? '主持人：' + s(rows[0]['負責']) : '保齡球聯誼賽暨聯誼晚會';
  return {
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      backgroundColor: colorIdx % 2 ? DARK_RED : RED,
      contents: [
        { type: 'text', text: title, weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true },
        { type: 'text', text: host, size: 'xs', color: '#FFE9A8', wrap: true }
      ]
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: rows.filter((r) => !/主持人$/.test(s(r['節目']))).map((r, i) => schedRow(r, i % 2 === 0))
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [postBtn('回功能選單', 'a=menu', '功能選單', false)]
    }
  };
}
async function scheduleCards(env, dinnerOnly) {
  const all = realRows(await sheetRows(env, '節目表'), ['時間', '節目', '備註']);
  const idx = all.findIndex((r) => s(r['時間']) === '晚會');
  const sections = dinnerOnly
    ? [['晚宴活動', idx >= 0 ? all.slice(idx) : all]]
    : [['開幕式', idx >= 0 ? all.slice(0, idx) : all], ['晚宴活動', idx >= 0 ? all.slice(idx) : []]];
  const bubbles = [];
  for (const [name, rows] of sections) {
    if (!rows.length) continue;
    for (const chunk of schedChunks(rows)) bubbles.push(schedBubble(name, chunk, bubbles.length));
  }
  return bubbles;
}

async function programCards(env, page) {
  const bubbles = await scheduleCards(env, false);
  if (!bubbles.length) {
    return [textMsg('節目表還在排，公布後小瓶子馬上送上圖卡。聖誕帽先戴好，節目比較不會錯過。'), emptyCard('節目表')];
  }
  return [
    textMsg('節目表圖卡來了！共 ' + bubbles.length + ' 張時段卡，左右滑照時間看。'),
    carouselMsg('節目表', bubbles)
  ];
}

// 晚宴活動：只顯示節目表晚會段（頒獎、表演、摸彩）
async function dinnerCards(env, page) {
  const bubbles = await scheduleCards(env, true);
  if (!bubbles.length) {
    return [textMsg('晚宴流程還在排，公布後小瓶子馬上送上圖卡。'), emptyCard('晚宴活動')];
  }
  return [
    textMsg('晚宴活動圖卡來了！共 ' + bubbles.length + ' 張時段卡，左右滑照時間看。頒獎和摸彩都在裡面，別走太遠喔！'),
    carouselMsg('晚宴活動', bubbles)
  ];
}

async function noticeCards(env, page) {
  const rows = realRows(await sheetRows(env, '注意事項'), ['項目', '內容']);
  if (!rows.length) {
    return [textMsg('注意事項還在整理中，出發前再點一次看看。'), emptyCard('注意事項')];
  }
  const bubbles = rows.map((r, i) => bubble('📌 ' + (s(r['項目']) || '注意事項 ' + (i + 1)), '注意事項', [
    { type: 'text', text: s(r['內容']), size: 'sm', color: INK, wrap: true }
  ], [postBtn('回功能選單', 'a=menu', '功能選單', false)]));
  return [
    textMsg('獎項與摸彩明細整理好了，共 ' + rows.length + ' 項，左右滑看一遍。瓶子小提醒：唱號三次未上台可能等同放棄，別走太遠喔！'),
    pagedCarousel('注意事項', bubbles, page, (p) => 'a=notice&p=' + p, '注意事項下一頁')
  ];
}

async function menuCards(env) {
  const cfg = await settings(env);
  const title = cfg['活動名稱'] || '保齡球比賽';
  const subParts = [cfg['活動日期'], cfg['活動地點']].filter(Boolean);
  const item = (label, data, desc) => bubble('🎳 ' + label, title, [
    { type: 'text', text: desc, size: 'sm', color: GRAY, wrap: true }
  ], [postBtn('看' + label, data, label, true)]);
  const bubbles = [
    item('球員名單', 'a=players', '先選專區看球員圖卡，或直接打姓名查詢。'),
    item('贊助名單', 'a=sponsors&p=1', '感謝支持比賽的贊助單位。'),
    item('得獎名單', 'a=raffle&p=1', '獎項、中獎者與兌獎狀態即時看。'),
    item('工作人員名單', 'a=staff&p=1', '現場需要幫忙，找他們最快。'),
    item('節目表', 'a=program&p=1', '比賽流程與時間一張卡看懂。'),
    item('晚宴活動', 'a=dinner&p=1', '頒獎、表演與摸彩，晚宴流程看這裡。'),
    item('注意事項', 'a=notice&p=1', '獎項、摸彩明細與兌獎規則看一遍。')
  ];
  return [
    textMsg('我是小瓶子！🎳 ' + title + (subParts.length ? '（' + subParts.join('・') + '）' : '') + '功能圖卡在下面，左右滑點按鈕，或直接打球員姓名給我。'),
    carouselMsg(title + '功能選單', bubbles)
  ];
}

function quickMsg() {
  return textMsg('想查資料就 @ 小瓶子打關鍵字：節目表、球員名單、得獎名單、晚宴活動、注意事項，或直接打球員姓名。');
}


// ── 群組守門 B 方案＋FAQ／Gemini 兜底（預覽版新增）──────────────────
// 模型名稱可由非祕密變數覆寫；部署前須確認該金鑰專案的可用模型與免費額度，
// 不要假設與「志明哥百寶箱」的模型／額度相同。
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const AI_STILL_LEARNING =
  '在下小瓶子還在學，這題一時答不上來，江湖路遠、學無止境。' +
  '打「節目表」「球員名單」「得獎名單」「晚宴活動」等關鍵字，我立刻查個明白。🎳';
const PRIVACY_REFUSAL =
  '這類個人資料在下不回答，江湖規矩、守口如瓶。查球道、桌號、節目表，我都可以幫忙。🎳';

const isGroupSource = (ev) => {
  const type = ev && ev.source && ev.source.type;
  return type === 'group' || type === 'room';
};

function isMentioned(message) {
  const mentionees = (message && message.mention && message.mention.mentionees) || [];
  return mentionees.some((m) => m && (m.isSelf === true || m.type === 'bot'));
}

// 移除 @提及 的文字片段，留下真正的問題（mentionees 帶 index/length）
function stripMentions(message) {
  let text = s(message && message.text);
  const mentionees = ((message && message.mention && message.mention.mentionees) || [])
    .filter((m) => m && Number.isInteger(m.index) && Number.isInteger(m.length))
    .sort((a, b) => b.index - a.index);
  for (const m of mentionees) {
    text = text.slice(0, m.index) + text.slice(m.index + m.length);
  }
  return s(text.replace(/^[\s,，、:：]+/, ''));
}


// 中文數字轉阿拉伯數字（第七專區、球道七、第十三專區、第二十三道）
const CN_DIGIT = { '零':0,'一':1,'二':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9 };
function cnToNum(str) {
  const t = s(str);
  if (/^\d+$/.test(t)) return t;
  if (t === '十') return '10';
  const m = t.match(/^([一二兩三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return String((m[1] ? CN_DIGIT[m[1]] : 1) * 10 + (m[2] ? CN_DIGIT[m[2]] : 0));
  if (t.length === 1 && t in CN_DIGIT) return String(CN_DIGIT[t]);
  return t;
}
const NUM = '(\\d{1,2}|[一二兩三四五六七八九十]{1,3})';

// 群組明確關鍵字：與現行路由對齊，但不含「幾點／幫忙／找人」等閒聊常用詞
function isExplicitGroupKeyword(text) {
  if (/^(menu|選單|功能|功能選單)$/i.test(text)) return true;
  if (new RegExp('(?:球道|lane)\\s*' + NUM, 'i').test(text)) return true;
  if (new RegExp('第\\s*' + NUM + '\\s*(?:球道|道|專區)').test(text)) return true;
  if (new RegExp('專區\\s*' + NUM).test(text)) return true;
  if (new RegExp('^' + NUM + '\\s*專區').test(text)) return true;
  if (/得獎|摸彩|中獎|兌獎|獎品|抽獎/.test(text)) return true;
  if (/晚宴|晚會/.test(text)) return true;
  if (/節目表|節目|流程|時間表/.test(text)) return true;
  if (/贊助/.test(text)) return true;
  if (/工作人員/.test(text)) return true;
  if (/注意事項|注意|規則|須知/.test(text)) return true;
  if (/球員名單|球員|名單/.test(text)) return true;
  if (/^(小瓶子|瓶子)$/.test(text)) return true;
  return false;
}

const NAME_LIKE = /^[\u4e00-\u9fa5a-zA-Z]{2,5}$/;
const isNameLike = (text) =>
  NAME_LIKE.test(text) && !/[嗎呢吧？?]/.test(text) &&
  !/天氣|如何|什麼|怎麼|哪裡|何時|今天|明天/.test(text);

const isPrivacyQuery = (text) =>
  /生日|年齡|幾歲|出生日期|出生年月/.test(text) && !/生日快樂/.test(text);

// 試算表 FAQ（可插拔介面，預設關閉）：
// 現行 Apps Script PUBLIC_FIELDS 白名單尚無 FAQ 分頁、試算表亦未建 FAQ 分頁，
// 直接讀會出錯且拖慢兜底，故以 FAQ_ENABLED=true 為開啟開關。
// 開啟前需：1) 試算表新增分頁（預設名 FAQ，欄位「關鍵字」「回覆」）
//           2) Apps Script 白名單新增 'FAQ': ['關鍵字', '回覆'] 並重新部署
// 讀不到 FAQ 時跳過往下走 Gemini，不讓機器人沒回應。
async function faqAnswer(env, text) {
  if (s(env.FAQ_ENABLED).toLowerCase() !== 'true') return null;
  try {
    const rows = realRows(await sheetRows(env, s(env.FAQ_SHEET_NAME) || 'FAQ'),
      ['關鍵字', '回覆', '問題', '答案']);
    let best = null;
    for (const r of rows) {
      const kw = s(r['關鍵字']) || s(r['問題']);
      const ans = s(r['回覆']) || s(r['答案']);
      if (!kw || !ans) continue;
      if (/生日|年齡/.test(ans)) continue; // 個資永不回答，FAQ 也不例外
      if (text.includes(kw) && (!best || kw.length > best.kw.length)) best = { kw, ans };
    }
    return best ? best.ans : null;
  } catch (err) {
    console.error('FAQ lookup skipped', (err && err.message) || err);
    return null;
  }
}

const GEMINI_SYSTEM_PROMPT = [
  '你是保齡球比賽 LINE 官方帳號的自動助理「小瓶子」，不是真人。',
  '人格用《神鵰俠侶》楊過的口吻：瀟灑不羈、重情重義、帶點俏皮江湖氣；',
  '武俠口吻只做包裝，回答要短、清楚、繁體中文，不要長篇引用原著。',
  '只回答保齡球活動相關問題（比賽、節目、晚宴、球道、桌號、獎項、摸彩、注意事項等）。',
  '與活動無關的問題不要亂答，禮貌婉拒並引導打關鍵字：節目表、球員名單、得獎名單、晚宴活動、注意事項。',
  '不知道就老實說不知道，不要編造。',
  '時間、球道、桌號、名單等關鍵資訊以試算表查詢結果為準；你手邊沒有的具體數字不要猜，',
  '請使用者打對應關鍵字或球員姓名查詢。',
  '任何人的生日、年齡等個人資料永遠不回答，也不要推測。'
].join('\n');

async function geminiAnswer(env, text) {
  if (!env.GEMINI_API_KEY) return null;
  const models = [...new Set([
    s(env.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL,
    s(env.GEMINI_MODEL_FALLBACK)
  ].filter(Boolean))];
  let context = '';
  try {
    const cfg = cache.has('設定') ? await settings(env) : {};
    const facts = [cfg['活動名稱'], cfg['活動日期'], cfg['活動地點']].filter(Boolean);
    if (facts.length) context = '\n活動基本資料（來自試算表設定）：' + facts.join('・');
  } catch (_) { /* 設定讀不到就不用，不影響兜底 */ }
  for (const model of models) {
    try {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(model) + ':generateContent',
        {
          method: 'post',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_API_KEY // 金鑰只放 header，不放 URL
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: GEMINI_SYSTEM_PROMPT + context }] },
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: { maxOutputTokens: 300 }
          }),
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
            ? AbortSignal.timeout(8000) : undefined
        }
      );
      if (!res.ok) {
        // 額度用完（429）／模型不可用／API 失敗：記錄狀態碼（不記金鑰與回應內容），試備援模型
        console.error('Gemini failed', model, res.status);
        continue;
      }
      const data = await res.json();
      const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      const answer = s(parts.map((part) => part.text || '').join(''));
      if (!answer) continue;
      if (/生日|年齡/.test(answer)) return PRIVACY_REFUSAL;
      return answer.slice(0, 1500);
    } catch (err) {
      console.error('Gemini error', model, (err && err.message) || err);
    }
  }
  return null;
}

// 結構化查詢都答不出時：FAQ → Gemini → 友善「還在學」訊息（不當機）
async function aiFallback(env, text) {
  const faq = await faqAnswer(env, text);
  if (faq) return [textMsg(faq), quickMsg()];
  const ai = await geminiAnswer(env, text);
  if (ai) return [textMsg(ai), quickMsg()];
  return [textMsg(AI_STILL_LEARNING), quickMsg()];
}

// ── 路由：postback（圖卡按鈕）與文字（圖文選單／打字）──────────────
async function routePostback(env, data) {
  const q = new URLSearchParams(data || '');
  const a = q.get('a') || '';
  const v = q.get('v') || '';
  const p = Number(q.get('p') || 1) || 1;
  switch (a) {
    case 'menu': return menuCards(env);
    case 'players': return playersMenu(env);
    case 'lane': return laneCards(env, v);
    case 'zone': return zoneCards(env, v, p);
    case 'club': return clubCards(env, v, p);
    case 'find': return findCards(env, v, p);
    case 'sponsors': return sponsorCards(env, p);
    case 'raffle': return raffleCards(env, p);
    case 'staff': return staffCards(env, p);
    case 'program': return programCards(env, p);
    case 'dinner': return dinnerCards(env, p);
    case 'notice': return noticeCards(env, p);
    default: return [textMsg(pick(LINES.fallback)), quickMsg()];
  }
}

async function route(env, raw, opts = {}) {
  const text = s(raw);
  const t = text.toLowerCase();
  // opts.allowAi：1 對 1 或群組被 @／以「小瓶子」開頭時才走 FAQ／Gemini 兜底
  // opts.silentIfNotFound：群組未被 @ 時，姓名查不到就靜默（回傳 null）
  if (isPrivacyQuery(text)) return [textMsg(PRIVACY_REFUSAL), quickMsg()];

  if (t === 'menu' || text === '選單' || text === '功能' || text === '功能選單') return menuCards(env);

  const laneMatch =
    text.match(new RegExp('(?:球道|lane)\\s*' + NUM, 'i')) ||
    text.match(new RegExp('第\\s*' + NUM + '\\s*(?:球道|道)')) ||
    text.match(new RegExp('^' + NUM + '\\s*號?球道$'));
  const zoneMatch =
    text.match(new RegExp('專區\\s*' + NUM)) ||
    text.match(new RegExp('第\\s*' + NUM + '\\s*專區')) ||
    text.match(new RegExp('^' + NUM + '\\s*專區'));
  if (zoneMatch) return zoneCards(env, cnToNum(zoneMatch[1]), 1);

  if (laneMatch) return laneCards(env, cnToNum(laneMatch[1]));

  if (/得獎|摸彩|中獎|兌獎|獎品|抽獎/.test(text)) return raffleCards(env, 1);
  if (/晚宴|晚會/.test(text)) return dinnerCards(env, 1);
  if (/節目|流程|幾點|時間表/.test(text)) return programCards(env, 1);
  if (/贊助/.test(text)) return sponsorCards(env, 1);
  if (/工作人員|找人|幫忙|聯絡/.test(text)) return staffCards(env, 1);
  if (/注意|規則|須知/.test(text)) return noticeCards(env, 1);
  if (/球員|名單|我在哪|查人/.test(text)) return playersMenu(env);

  if (/^(你好|嗨|hi|hello|哈囉|在嗎)/i.test(text)) return [textMsg(pick(LINES.hello)), ...(await menuCards(env)).slice(1)];
  if (/謝謝|感謝|thanks/i.test(text)) return [textMsg(pick(LINES.thanks))];
  if (/加油|緊張|洗溝|全倒|strike/i.test(text)) return [textMsg(pick(LINES.cheer))];
  if (/小瓶子|瓶子/.test(text)) return [textMsg(pick(LINES.hello)), ...(await menuCards(env)).slice(1)];
  if (/你是誰|真人|機器人/.test(text)) {
    return [textMsg('我是小瓶子，官方帳號的自動助理，不是真人喔。查球員、球道、摸彩我都很在行；需要真人協助請點「工作人員名單」。'), quickMsg()];
  }
  if (/聖誕|麋鹿/.test(text)) return [textMsg('被你發現了！我的聖誕帽是跟聖誕老人借的，戴了好運加倍。🎅 聽說今天全倒的人會被聖誕老人多看一眼喔（未確認，但值得一試）。')];
  if (/再見|掰掰|bye/i.test(text)) return [textMsg('掰掰，謝謝你來找小瓶子玩！🎳 比賽結束記得點「得獎名單」看結果。')];

  // 分會查詢：打分會名（可加「分會」二字）直接回該分會球員圖卡
  if (isNameLike(text) || /分會$/.test(text)) {
    const clubQuery = text.replace(/分會$/, '');
    if (clubQuery.length >= 2) {
      const all = await sheetRows(env, '球道編排');
      const clubs = [...new Set(all.map((r) => s(r['分會'])).filter(Boolean))];
      const exact = clubs.find((c) => c === clubQuery);
      const partial = exact ? [exact] : clubs.filter((c) => c.includes(clubQuery));
      if (partial.length === 1) return clubCards(env, partial[0], 1);
    }
  }

  if (isNameLike(text)) {
    const found = await playerCards(env, text);
    if (found) return found;
  // 贊助者查詢：打贊助者姓名回贊助圖卡（例如財務長徐由豈不是球員）
  if (isNameLike(text)) {
    const sponsors = realRows(await sheetRows(env, '贊助名單'), ['贊助單位']);
    const hits = sponsors.filter((r) => s(r['贊助單位']).includes(text));
    if (hits.length) {
      const bubbles = hits.map((r) => bubble('🤝 ' + s(r['贊助單位']), '贊助名單', [
        kv('贊助項目', r['贊助項目']),
        ...(s(r['備註']) ? [kv('頭銜', r['備註'])] : [])
      ], [postBtn('看全部贊助名單', 'a=sponsors&p=1', '贊助名單', true)]));
      return [textMsg('找到了！🤝 ' + text + ' 是本次比賽的贊助者，感謝大力支持！'), carouselMsg('贊助查詢：' + text, bubbles)];
    }
  }

  // 工作人員查詢：打工作人員姓名回職務圖卡
  if (isNameLike(text)) {
    const staff = realRows(await sheetRows(env, '工作人員'), ['姓名']);
    const hits = staff.filter((r) => s(r['姓名']) === text);
    if (hits.length) {
      const bubbles = hits.map((r) => bubble('🧑‍🤝‍🧑 ' + s(r['姓名']), s(r['職務']) || '工作人員', [
        kv('職務', r['職務']),
        ...(s(r['備註']) ? [kv('工作內容', r['備註'])] : [])
      ], [postBtn('看全部工作人員', 'a=staff&p=1', '工作人員名單', true)]));
      return [textMsg('找到了！🧑‍🤝‍🧑 ' + text + ' 是本次比賽的工作人員。'), carouselMsg('工作人員查詢：' + text, bubbles)];
    }
  }

  // 得獎者查詢：打得獎者姓名回得獎圖卡
  if (isNameLike(text)) {
    const winners = realRows(await sheetRows(env, '得獎名單'), ['姓名']);
    const hits = winners.filter((r) => s(r['姓名']) === text);
    if (hits.length) {
      const bubbles = hits.map((r) => bubble('🏆 ' + s(r['姓名']), s(r['獎項']) || '得獎名單', [
        kv('獎項', r['獎項']),
        ...(s(r['選手編號']) ? [kv('選手編號', r['選手編號'])] : []),
        ...(s(r['專區']) ? [kv('專區', '第 ' + s(r['專區']).replace(/專區$/, '') + ' 專區')] : []),
        ...(s(r['分會']) ? [kv('分會', r['分會'])] : [])
      ], [postBtn('看全部得獎名單', 'a=raffle&p=1', '得獎名單', true)]));
      return [textMsg('找到了！🏆 恭喜 ' + text + ' 得獎！'), carouselMsg('得獎查詢：' + text, bubbles)];
    }
  }
    if (opts.silentIfNotFound) return null; // 群組閒聊剛好 2–5 個字，不洗版
    if (opts.allowAi) return aiFallback(env, text);
    return [textMsg(pick(LINES.notFound)), quickMsg()];
  }

  if (opts.allowAi) return aiFallback(env, text);
  return [textMsg(pick(LINES.fallback)), quickMsg()];
}

// ── LINE API ───────────────────────────────────────────────────────
async function reply(env, replyToken, messages) {
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN
    },
    body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) })
  });
  if (!res.ok) console.error('LINE reply failed', res.status, await res.text());
}

async function handleEvent(env, ev) {
  if (!ev || !ev.replyToken) return;
  try {
    if (ev.type === 'follow') {
      const menu = await menuCards(env);
      await reply(env, ev.replyToken, [
        textMsg('嗨嗨，歡迎來到保齡球比賽！🎳\n我是小瓶子，戴聖誕帽的那支保齡球瓶，專門負責被撞倒，還有幫你查資料。\n\n點圖文選單或下面的圖卡，或直接打球員姓名查球道。被撞倒也要站好，這是瓶子的職業道德！'),
        menu[1]
      ]);
      return;
    }
    if (ev.type === 'postback') {
      await reply(env, ev.replyToken, await routePostback(env, (ev.postback && ev.postback.data) || ''));
      return;
    }
    if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
      const group = isGroupSource(ev);
      const mentioned = isMentioned(ev.message);
      let text = stripMentions(ev.message);
      let prefixed = false;
      if (/^[@＠]?小瓶子/.test(text)) {
        prefixed = true;
        text = s(text.replace(/^[@＠]?小瓶子[\s,，、:：]*/, ''));
      }
      if (group && !mentioned && !prefixed && isPrivacyQuery(text)) return;
      if (group && !mentioned && !prefixed &&
          !isExplicitGroupKeyword(text) && !isNameLike(text)) {
        return; // 群組守門 B 方案：@／小瓶子開頭／明確關鍵字／查得到姓名才回，閒聊靜默
      }
      if (!text) { // 只 @ 或只打「小瓶子」：招呼＋功能選單
        await reply(env, ev.replyToken,
          [textMsg(LINES.hello[0]), ...(await menuCards(env)).slice(1)]);
        return;
      }
      const messages = await route(env, text, {
        allowAi: !group || mentioned || prefixed,
        silentIfNotFound: group && !mentioned && !prefixed
      });
      if (messages) await reply(env, ev.replyToken, messages);
      return;
    }
    if (ev.type === 'message') {
      if (isGroupSource(ev)) return; // 群組貼圖／照片靜默不回
      await reply(env, ev.replyToken, [textMsg('瓶子只看得懂文字訊息喔，打字給我就可以！想查球員就打姓名，想看摸彩就打「摸彩」。'), quickMsg()]);
    }
  } catch (err) {
    console.error('handleEvent error', (err && err.stack) || err);
    try {
      await reply(env, ev.replyToken, [textMsg('瓶子剛剛被撞暈了一下，圖卡沒送成……再點一次試試，或打球員姓名給我查。'), quickMsg()]);
    } catch (_) { /* reply token 可能已失效，忽略 */ }
  }
}

// ── 簽章驗證：HMAC-SHA256(raw body, channel secret) → base64 ───────
async function verifySignature(secret, rawBody, signature) {
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

// ── 入口 ───────────────────────────────────────────────────────────
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'GET') {
      return new Response('小瓶子 webhook server OK', { status: 200 });
    }
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

    const rawBody = await request.text();
    const signature = request.headers.get('x-line-signature') || '';
    const ok = await verifySignature(env.LINE_CHANNEL_SECRET, rawBody, signature);
    if (!ok) return new Response('invalid signature', { status: 401 });

    let events = [];
    try { events = JSON.parse(rawBody).events || []; } catch (_) { events = []; }

    // 先回 200（LINE Verify 與 webhook 都要求快速 200），事件在背景處理；
    // reply token 約 1 分鐘內有效，背景處理綽綽有餘。
    bgCtx = ctx;
    ctx.waitUntil(Promise.all(events.map((ev) => handleEvent(env, ev))));
    return new Response('ok', { status: 200 });
  }
};


