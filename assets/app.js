(function () {
  'use strict';
  var CFG = window.BOWLING_CONFIG || {};
  var DEMO = window.BOWLING_DEMO_DATA || {};
  var app = document.getElementById('app');
  var cache = {}; // key -> {at, rows}
  var raffleTimer = null;
  var usingDemo = false;
  var demoReason = '';

  var VIEWS = {
    home: '首頁', players: '球員名單', sponsors: '贊助名單', raffle: '摸彩兌獎',
    staff: '工作人員名單', program: '節目表', notice: '注意事項'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function trim(v) { return v == null ? '' : String(v).trim(); }
  function num(v) { var n = parseInt(trim(v), 10); return isNaN(n) ? 9999 : n; }

  function currentView() {
    var v = new URLSearchParams(location.search).get('view') || 'home';
    return VIEWS[v] ? v : 'home';
  }

  // ---------- 資料層 ----------
  function fetchJSONP(url) {
    return new Promise(function (resolve, reject) {
      var cb = 'bowling_cb_' + Math.random().toString(36).slice(2);
      var script = document.createElement('script');
      var timer = setTimeout(function () { cleanup(); reject(new Error('JSONP timeout')); }, 15000);
      function cleanup() { clearTimeout(timer); delete window[cb]; script.remove(); }
      window[cb] = function (data) { cleanup(); resolve(data); };
      script.onerror = function () { cleanup(); reject(new Error('JSONP load failed')); };
      script.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'callback=' + cb;
      document.head.appendChild(script);
    });
  }

  function parseGviz(text) {
    var start = text.indexOf('{');
    var end = text.lastIndexOf('}');
    var json = JSON.parse(text.slice(start, end + 1));
    var table = json.table;
    var headers = table.cols.map(function (c, i) { return trim(c.label) || ('欄位' + (i + 1)); });
    var rows = (table.rows || []).map(function (r) {
      var obj = {};
      (r.c || []).forEach(function (cell, i) {
        var h = headers[i];
        if (obj[h] !== undefined) return; // 重複欄名（例如兩個「球道」）只取第一欄
        obj[h] = cell ? trim(cell.f != null ? cell.f : cell.v) : '';
      });
      return obj;
    });
    return rows;
  }

  function demoRows(key) {
    if (key === 'settings') {
      var s = DEMO.settings || {};
      return Object.keys(s).map(function (k) { return { '項目': k, '值': s[k] }; });
    }
    return (DEMO[key] || []).slice();
  }

  function loadRows(key, force) {
    var ttl = (CFG.CACHE_SEC || 60) * 1000;
    if (!force && cache[key] && (Date.now() - cache[key].at) < ttl) {
      return Promise.resolve(cache[key].rows);
    }
    var sheetName = (CFG.SHEETS || {})[key] || key;
    var promise;
    if (CFG.API_URL) {
      var url = CFG.API_URL + (CFG.API_URL.indexOf('?') >= 0 ? '&' : '?') + 'sheet=' + encodeURIComponent(sheetName);
      promise = fetch(url, { method: 'GET' }).then(function (r) {
        if (!r.ok) throw new Error('API HTTP ' + r.status);
        return r.json();
      }).catch(function () { return fetchJSONP(url); }).then(function (data) {
        if (!data || data.ok === false) throw new Error((data && data.error) || 'API 回傳錯誤');
        setUpdatedAt(data.updatedAt);
        return data.rows || [];
      });
    } else if (CFG.SHEET_ID) {
      var gurl = 'https://docs.google.com/spreadsheets/d/' + CFG.SHEET_ID +
        '/gviz/tq?tqx=out:json&sheet=' + encodeURIComponent(sheetName);
      promise = fetch(gurl).then(function (r) {
        if (!r.ok) throw new Error('Sheets HTTP ' + r.status);
        return r.text();
      }).then(function (text) { setUpdatedAt(null); return parseGviz(text); });
    } else {
      usingDemo = true; demoReason = '尚未連接 Google 試算表';
      promise = Promise.resolve(demoRows(key));
    }
    return promise.then(function (rows) {
      cache[key] = { at: Date.now(), rows: rows };
      return rows;
    }).catch(function (err) {
      usingDemo = true; demoReason = '試算表連線失敗（' + err.message + '），顯示備援示範資料';
      var rows = demoRows(key);
      cache[key] = { at: Date.now(), rows: rows };
      return rows;
    });
  }

  function setUpdatedAt(iso) {
    var el = document.getElementById('updated-at');
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    el.textContent = '最後更新：' + d.toLocaleString('zh-TW', { hour12: false });
  }

  function updateDemoBadge() {
    var badge = document.getElementById('demo-badge');
    if (usingDemo) {
      badge.hidden = false;
      badge.textContent = '示範資料預覽中：' + demoReason + '（設定方式見 README）';
    } else {
      badge.hidden = true;
    }
  }

  // ---------- 資料正規化（白名單：生日、年齡等個資欄位永遠不進畫面） ----------
  function normalizePlayers(rows) {
    return rows.map(function (r) {
      var gender = trim(r['性別']);
      if (!gender) {
        if (trim(r['男']) === '1' || trim(r['男']) === '男') gender = '男';
        else if (trim(r['女']) === '1' || trim(r['女']) === '女') gender = '女';
      }
      return {
        '球道': trim(r['球道']), '專區': trim(r['專區']), '分會': trim(r['分會']),
        '姓名': trim(r['姓名']), '性別': gender,
        '組別': trim(r['組別'] || r['備註']),
        '衣服尺寸': trim(r['衣服尺寸']), '桌號': trim(r['桌號'])
      };
    }).filter(function (p) { return p['姓名'] || p['球道']; });
  }

  function pick(rows, fields) {
    return rows.map(function (r) {
      var o = {};
      fields.forEach(function (f) { o[f] = trim(r[f]); });
      return o;
    }).filter(function (o) {
      return fields.some(function (f) { return o[f]; });
    });
  }

  function settingsMap(rows) {
    var map = {};
    rows.forEach(function (r) {
      var k = trim(r['項目'] || r['key'] || r['Key']);
      var v = trim(r['值'] || r['value'] || r['Value']);
      if (k) map[k] = v;
    });
    return map;
  }

  function applySettings(map) {
    var title = map['活動名稱'] || '保齡球比賽';
    document.title = title;
    document.getElementById('event-title').textContent = title;
    document.getElementById('event-date').textContent = map['活動日期'] ? '📅 ' + map['活動日期'] : '';
    document.getElementById('event-place').textContent = map['活動地點'] ? '📍 ' + map['活動地點'] : '';
    var ann = document.getElementById('announcement');
    if (map['公告']) { ann.hidden = false; ann.textContent = '📣 ' + map['公告']; }
    else { ann.hidden = true; }
  }

  // ---------- 畫面 ----------
  function panel(title, sub, bodyHtml) {
    return '<section class="panel"><h2>' + esc(title) + '</h2>' +
      (sub ? '<p class="sub">' + esc(sub) + '</p>' : '') + bodyHtml + '</section>';
  }

  function renderHome(players) {
    var lanes = {}, clubs = {}, male = 0, female = 0;
    players.forEach(function (p) {
      if (p['球道']) lanes[p['球道']] = 1;
      if (p['分會']) clubs[p['分會']] = 1;
      if (p['性別'] === '男') male++; else if (p['性別'] === '女') female++;
    });
    var tiles = [
      ['players', '🎳', '球員名單', '查球道、專區與桌號'],
      ['sponsors', '⭐', '贊助名單', '感謝贊助單位'],
      ['raffle', '🎁', '摸彩兌獎', '中獎名單與兌獎狀態'],
      ['staff', '🎅', '工作人員名單', '活動工作人員'],
      ['program', '🎵', '節目表', '活動流程與時間'],
      ['notice', '🔔', '注意事項', '報到與活動提醒']
    ].map(function (t) {
      return '<a class="tile" href="?view=' + t[0] + '"><span class="icon">' + t[1] +
        '</span><span class="name">' + t[2] + '</span><div class="hint">' + t[3] + '</div></a>';
    }).join('');
    app.innerHTML =
      '<img class="hero-img" src="assets/rich-menu.jpg" alt="保齡球比賽紅聖誕魔法圖文選單">' +
      '<div class="tiles">' + tiles + '</div>' +
      '<div class="stats">' +
      '<div class="stat"><b>' + players.length + '</b><span>球員人數</span></div>' +
      '<div class="stat"><b>' + Object.keys(lanes).length + '</b><span>使用球道</span></div>' +
      '<div class="stat"><b>' + Object.keys(clubs).length + '</b><span>參加分會</span></div>' +
      '<div class="stat"><b>' + male + ' / ' + female + '</b><span>男 / 女</span></div>' +
      '</div>' +
      '<div style="margin-top:14px">' + panel('快速查球員', '輸入姓名或分會，立即查詢球道與桌號',
        '<form id="home-search" class="filters"><div><label for="q">姓名或分會</label>' +
        '<input id="q" type="search" placeholder="例如：王小明 或 菁英" autocomplete="off"></div>' +
        '<div style="align-self:end"><button class="btn" type="submit">查詢</button></div></form>') + '</div>';
    document.getElementById('home-search').addEventListener('submit', function (e) {
      e.preventDefault();
      var q = document.getElementById('q').value.trim();
      navigate('players', q ? { q: q } : {});
    });
  }

  var playerState = { q: '', lane: '', zone: '', club: '', group: '', gender: '', all: [] };

  function uniqueSorted(list, numeric) {
    var seen = {}, out = [];
    list.forEach(function (v) { if (v && !seen[v]) { seen[v] = 1; out.push(v); } });
    out.sort(function (a, b) { return numeric ? num(a) - num(b) : a.localeCompare(b, 'zh-Hant'); });
    return out;
  }

  function optionsHtml(values, selected, allLabel) {
    var html = '<option value="">' + esc(allLabel) + '</option>';
    values.forEach(function (v) {
      html += '<option value="' + esc(v) + '"' + (v === selected ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    return html;
  }

  function filterPlayers() {
    var s = playerState;
    return s.all.filter(function (p) {
      if (s.q && (p['姓名'].indexOf(s.q) < 0 && p['分會'].indexOf(s.q) < 0)) return false;
      if (s.lane && p['球道'] !== s.lane) return false;
      if (s.zone && p['專區'] !== s.zone) return false;
      if (s.club && p['分會'] !== s.club) return false;
      if (s.group && p['組別'] !== s.group) return false;
      if (s.gender && p['性別'] !== s.gender) return false;
      return true;
    }).sort(function (a, b) {
      return num(a['球道']) - num(b['球道']) || a['姓名'].localeCompare(b['姓名'], 'zh-Hant');
    });
  }

  function renderPlayersList() {
    var list = filterPlayers();
    var fields = (CFG.PLAYER_FIELDS || ['球道', '專區', '分會', '姓名', '性別', '組別', '桌號'])
      .filter(function (f) { return f !== '衣服尺寸' || CFG.SHOW_CLOTHES_SIZE !== false; });
    var countEl = document.getElementById('players-count');
    if (countEl) countEl.textContent = '共 ' + list.length + ' 位（全部 ' + playerState.all.length + ' 位）';
    var wrap = document.getElementById('players-list');
    if (!list.length) { wrap.innerHTML = '<div class="empty">找不到符合條件的球員，請調整搜尋或篩選。</div>'; return; }
    var head = '<tr>' + fields.map(function (f) { return '<th>' + esc(f) + '</th>'; }).join('') + '</tr>';
    var body = '', lastLane = null;
    list.forEach(function (p) {
      if (p['球道'] !== lastLane) {
        lastLane = p['球道'];
        body += '<tr class="lane-head"><td colspan="' + fields.length + '">🎳 第 ' + esc(lastLane || '—') + ' 球道</td></tr>';
      }
      body += '<tr class="player-row">' + fields.map(function (f) {
        var val = p[f] || '';
        var cls = f === '姓名' ? ' class="name-cell"' : '';
        var display = esc(val);
        if (f === '性別' && val) display = '<span class="badge ' + (val === '女' ? 'female' : 'male') + '">' + esc(val) + '</span>';
        if (f === '組別' && val) display = '<span class="badge">' + esc(val) + '</span>';
        return '<td' + cls + ' data-label="' + esc(f) + '">' + display + '</td>';
      }).join('') + '</tr>';
    });
    wrap.innerHTML = '<div class="table-wrap"><table><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderPlayers(rows) {
    playerState.all = normalizePlayers(rows);
    var q = new URLSearchParams(location.search).get('q') || '';
    playerState.q = q;
    var lanes = uniqueSorted(playerState.all.map(function (p) { return p['球道']; }), true);
    var zones = uniqueSorted(playerState.all.map(function (p) { return p['專區']; }), true);
    var clubs = uniqueSorted(playerState.all.map(function (p) { return p['分會']; }), false);
    var groups = uniqueSorted(playerState.all.map(function (p) { return p['組別']; }), false);
    app.innerHTML = panel('球員名單', '依球道編排顯示，可搜尋姓名／分會，或用球道、專區、組別篩選',
      '<div class="filters">' +
      '<div><label for="f-q">搜尋姓名或分會</label><input id="f-q" type="search" placeholder="輸入姓名或分會" value="' + esc(q) + '" autocomplete="off"></div>' +
      '<div class="filter-row">' +
      '<div><label for="f-lane">球道</label><select id="f-lane">' + optionsHtml(lanes, '', '全部球道') + '</select></div>' +
      '<div><label for="f-zone">專區</label><select id="f-zone">' + optionsHtml(zones, '', '全部專區') + '</select></div>' +
      '<div><label for="f-club">分會</label><select id="f-club">' + optionsHtml(clubs, '', '全部分會') + '</select></div>' +
      '<div><label for="f-group">組別</label><select id="f-group">' + optionsHtml(groups, '', '全部組別') + '</select></div>' +
      '<div><label for="f-gender">性別</label><select id="f-gender">' + optionsHtml(['男', '女'], '', '全部') + '</select></div>' +
      '</div></div>' +
      '<div class="result-meta"><span id="players-count"></span>' +
      '<span><button class="btn secondary" id="f-clear" type="button">清除篩選</button> ' +
      '<button class="btn" id="f-refresh" type="button">重新整理資料</button></span></div>' +
      '<div id="players-list"></div>');
    function bind(id, key) {
      document.getElementById(id).addEventListener('input', function (e) { playerState[key] = e.target.value.trim(); renderPlayersList(); });
      document.getElementById(id).addEventListener('change', function (e) { playerState[key] = e.target.value.trim(); renderPlayersList(); });
    }
    bind('f-q', 'q'); bind('f-lane', 'lane'); bind('f-zone', 'zone');
    bind('f-club', 'club'); bind('f-group', 'group'); bind('f-gender', 'gender');
    document.getElementById('f-clear').addEventListener('click', function () { navigate('players', {}); });
    document.getElementById('f-refresh').addEventListener('click', function () { render(true); });
    renderPlayersList();
  }

  function renderSponsors(rows) {
    var list = pick(rows, ['贊助單位', '贊助項目', '備註', 'Logo網址']);
    var body = list.length ? '<div class="cards">' + list.map(function (s) {
      return '<article class="card">' +
        (s['Logo網址'] ? '<img class="logo" src="' + esc(s['Logo網址']) + '" alt="' + esc(s['贊助單位']) + '">' : '') +
        '<h3>⭐ ' + esc(s['贊助單位']) + '</h3>' +
        (s['贊助項目'] ? '<p>贊助項目：' + esc(s['贊助項目']) + '</p>' : '') +
        (s['備註'] ? '<p class="muted">' + esc(s['備註']) + '</p>' : '') + '</article>';
    }).join('') + '</div>' : '<div class="empty">贊助名單尚未公布。</div>';
    app.innerHTML = panel('贊助名單', '感謝各贊助單位支持本次保齡球比賽', body);
  }

  function statusClass(s) {
    if (s.indexOf('已兌') >= 0 || s.indexOf('兌獎完成') >= 0) return 'done';
    if (s.indexOf('已抽') >= 0 || s.indexOf('中獎') >= 0) return 'drawn';
    return 'pending';
  }

  function renderRaffle(rows) {
    var list = pick(rows, ['獎項', '獎品', '中獎姓名', '中獎編號', '兌獎狀態', '備註']);
    var body = list.length ? '<div class="cards">' + list.map(function (r) {
      var winner = r['中獎姓名'] || r['中獎編號'];
      return '<article class="card"><h3>🎁 ' + esc(r['獎項'] || '獎項') + '</h3>' +
        (r['獎品'] ? '<p>獎品：' + esc(r['獎品']) + '</p>' : '') +
        (winner ? '<p class="winner">中獎：' + esc(winner) + '</p>' : '<p class="muted">尚未抽出</p>') +
        '<p><span class="status ' + statusClass(r['兌獎狀態'] || '') + '">' + esc(r['兌獎狀態'] || '未抽出') + '</span></p>' +
        (r['備註'] ? '<p class="muted">' + esc(r['備註']) + '</p>' : '') + '</article>';
    }).join('') + '</div>' : '<div class="empty">摸彩獎項尚未公布。</div>';
    app.innerHTML = panel('摸彩兌獎', '中獎名單即時更新，兌獎請出示摸彩券正券',
      '<div class="result-meta"><span id="raffle-note"></span>' +
      '<button class="btn" id="raffle-refresh" type="button">重新整理</button></div>' + body);
    document.getElementById('raffle-refresh').addEventListener('click', function () { render(true); });
    var sec = CFG.RAFFLE_AUTO_REFRESH_SEC || 0;
    var note = document.getElementById('raffle-note');
    if (note) note.textContent = sec ? ('每 ' + sec + ' 秒自動更新') : '';
    if (sec) {
      raffleTimer = setInterval(function () { if (currentView() === 'raffle') render(true); }, sec * 1000);
    }
  }

  function renderStaff(rows) {
    var list = pick(rows, ['姓名', '職務', '分會', '備註']);
    var body = list.length ? '<div class="cards">' + list.map(function (s) {
      return '<article class="card"><h3>🎅 ' + esc(s['姓名']) + '</h3>' +
        (s['職務'] ? '<p><span class="badge">' + esc(s['職務']) + '</span></p>' : '') +
        (s['分會'] ? '<p>分會：' + esc(s['分會']) + '</p>' : '') +
        (s['備註'] ? '<p class="muted">' + esc(s['備註']) + '</p>' : '') + '</article>';
    }).join('') + '</div>' : '<div class="empty">工作人員名單尚未公布。</div>';
    app.innerHTML = panel('工作人員名單', '活動當天如需協助，請洽各組工作人員', body);
  }

  function renderProgram(rows) {
    var list = pick(rows, ['時間', '節目', '負責', '備註']);
    var body = list.length ? '<ul class="timeline">' + list.map(function (p) {
      return '<li><div class="time">' + esc(p['時間']) + '</div><div class="what"><b>' + esc(p['節目']) + '</b>' +
        (p['負責'] ? '<p>負責：' + esc(p['負責']) + '</p>' : '') +
        (p['備註'] ? '<p>' + esc(p['備註']) + '</p>' : '') + '</div></li>';
    }).join('') + '</ul>' : '<div class="empty">節目表尚未公布。</div>';
    app.innerHTML = panel('節目表', '活動流程與時間（以現場公告為準）', body);
  }

  function renderNotice(rows) {
    var list = pick(rows, ['項目', '內容']);
    var body = list.length ? list.map(function (n, i) {
      return '<div class="notice-item"><div class="no">' + (i + 1) + '</div><div><b>' +
        esc(n['項目'] || ('事項 ' + (i + 1))) + '</b><p>' + esc(n['內容']) + '</p></div></div>';
    }).join('') : '<div class="empty">注意事項尚未公布。</div>';
    app.innerHTML = panel('注意事項', '參加活動前請先閱讀', body);
  }

  // ---------- 路由 ----------
  function setActiveNav(view) {
    document.querySelectorAll('.main-nav a').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-view') === view);
    });
  }

  function navigate(view, extra) {
    var params = new URLSearchParams();
    params.set('view', view);
    Object.keys(extra || {}).forEach(function (k) { params.set(k, extra[k]); });
    history.pushState({}, '', '?' + params.toString());
    render(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function render(force) {
    if (raffleTimer) { clearInterval(raffleTimer); raffleTimer = null; }
    var view = currentView();
    setActiveNav(view);
    document.title = (document.getElementById('event-title').textContent || '保齡球比賽') +
      (view === 'home' ? '' : '｜' + VIEWS[view]);
    app.innerHTML = '<div class="loading">資料載入中…</div>';
    var jobs = [loadRows('settings', force)];
    if (view === 'home' || view === 'players') jobs.push(loadRows('players', force));
    else jobs.push(loadRows(view, force));
    Promise.all(jobs).then(function (results) {
      applySettings(settingsMap(results[0]));
      updateDemoBadge();
      if (view === 'home') renderHome(normalizePlayers(results[1]));
      else if (view === 'players') renderPlayers(results[1]);
      else if (view === 'sponsors') renderSponsors(results[1]);
      else if (view === 'raffle') renderRaffle(results[1]);
      else if (view === 'staff') renderStaff(results[1]);
      else if (view === 'program') renderProgram(results[1]);
      else if (view === 'notice') renderNotice(results[1]);
    }).catch(function (err) {
      app.innerHTML = '<div class="error-box"><p>資料載入失敗：' + esc(err.message) + '</p>' +
        '<button class="btn" onclick="location.reload()">重新載入</button></div>';
    });
  }

  document.querySelectorAll('.main-nav a').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      navigate(a.getAttribute('data-view'), {});
    });
  });
  document.addEventListener('click', function (e) {
    var tile = e.target.closest && e.target.closest('.tile');
    if (tile) {
      e.preventDefault();
      var v = new URLSearchParams(tile.getAttribute('href').split('?')[1] || '').get('view');
      if (v) navigate(v, {});
    }
  });
  window.addEventListener('popstate', function () { render(false); });
  render(false);
})();
