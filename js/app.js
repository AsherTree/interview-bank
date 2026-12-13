/* 面试刷题 SPA - 纯前端实现，localStorage 持久化 */
(function () {
  'use strict';

  // ============ 配置 ============
  var ADMIN = { username: 'lava', password: '711704' };
  var BANKS = {
    java: { name: 'Java 热门面试题库', icon: '☕', desc: 'Java基础、集合、并发、JVM、Spring全家桶、MySQL、Redis、消息队列、分布式、网络与操作系统、场景设计' },
    ai: { name: 'AI Agent 面试题库', icon: '🤖', desc: 'LLM基础、Prompt工程、RAG与向量检索、Function Calling、Agent架构、MCP、记忆与上下文、Spring AI、AI工程化' }
  };
  var CATEGORY_ORDER = {
    java: ['Java基础', 'Java集合', 'Java并发', 'JVM', 'Spring', 'MySQL', 'Redis', '消息队列', '分布式', '网络与操作系统', '场景设计'],
    ai: ['LLM基础', 'Prompt工程', 'RAG与向量检索', 'Function Calling', 'Agent架构', 'MCP', '记忆与上下文', 'AI框架', 'AI工程化', 'AI场景与项目']
  };
  var DATA_FILES = [
    'data/java-core.json', 'data/java-concurrent.json', 'data/java-jvm.json',
    'data/java-spring.json', 'data/java-db.json', 'data/java-dist.json',
    'data/ai-base.json', 'data/ai-agent.json', 'data/ai-eng.json'
  ];
  var DIFFS = ['简单', '中等', '困难'];
  var PAGE_SIZE = 15;

  // ============ 状态 ============
  var QUESTIONS = [];          // {id, bank, category, title, difficulty, tags[], answer}
  var QMAP = {};
  var CATS = {};               // bank -> [{name, count}]
  var TAGS = {};               // bank -> [tag]
  var mock = null;             // 模拟面试进行中的状态
  var mockTimer = null;

  // ============ 存储 ============
  function store(key, val) {
    if (val === undefined) {
      try { return JSON.parse(localStorage.getItem(key)) || {}; }
      catch (e) { return {}; }
    }
    localStorage.setItem(key, JSON.stringify(val));
  }
  function isLoggedIn() { return localStorage.getItem('ib_session') === '1'; }
  function marks() { return store('ib_marks'); }
  function mastery() { return store('ib_mastery'); }
  function readSet() { return store('ib_read'); }
  function mockHistory() { var h = store('ib_mock_history'); return Array.isArray(h) ? h : []; }

  function toggleMark(id) { var m = marks(); if (m[id]) delete m[id]; else m[id] = true; store('ib_marks', m); }
  function setMastery(id, v) { var m = mastery(); if (m[id] === v) delete m[id]; else m[id] = v; store('ib_mastery', m); }
  function markRead(id) { var r = readSet(); r[id] = Date.now(); store('ib_read', r); }

  // ============ 工具 ============
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function diffBadge(d) {
    var cls = d === '简单' ? 'easy' : d === '困难' ? 'hard' : 'mid';
    return '<span class="badge ' + cls + '">' + d + '</span>';
  }
  function tagsHtml(tags) {
    return (tags || []).map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('');
  }
  function masteryDot(id) {
    var v = mastery()[id];
    return v ? '<span class="mastery-dot ' + v + '" title="' + masteryText(v) + '"></span>' : '';
  }
  function masteryText(v) { return v === 'known' ? '已掌握' : v === 'fuzzy' ? '模糊' : v === 'unknown' ? '不会' : '未评估'; }
  function starIcon(id) { return marks()[id] ? '<span class="mark-star">★</span>' : ''; }
  function fmtTime(s) {
    var m = Math.floor(s / 60), sec = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  // 修复答案中不规范的表格（缺分隔行 / 表格前缺空行）
  function fixMd(text) {
    var lines = String(text || '').split('\n'), out = [];
    function isRow(l) { var t = l.trim(); return t.length > 2 && t.charAt(0) === '|' && t.lastIndexOf('|') > 0; }
    function isSep(l) { return /^\s*\|[\s:|-]+\|\s*$/.test(l.trim()) && l.indexOf('-') > -1; }
    function cols(l) { return Math.max(1, l.trim().split('|').length - 2); }
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i], prev = out.length ? out[out.length - 1] : '';
      if (isRow(l) && !isRow(prev) && prev.trim() !== '') out.push('');
      out.push(l);
      if (isRow(l) && !isRow(prev) && i + 1 < lines.length && isRow(lines[i + 1]) && !isSep(lines[i + 1])) {
        out.push('|' + ' --- |'.repeat(cols(l)));
      }
    }
    return out.join('\n');
  }
  function renderMd(text) {
    var html = window.marked ? marked.parse(fixMd(text)) : '<pre>' + esc(text || '') + '</pre>';
    var div = document.createElement('div');
    div.innerHTML = html;
    if (window.hljs) div.querySelectorAll('pre code').forEach(function (b) { hljs.highlightElement(b); });
    return div.innerHTML;
  }
  function download(name, content) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ============ 数据加载 ============
  function loadData() {
    return Promise.all(DATA_FILES.map(function (f) {
      return fetch(f).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; });
    })).then(function (all) {
      all.forEach(function (sections) {
        (sections || []).forEach(function (sec) {
          (sec.questions || []).forEach(function (q) {
            q.bank = sec.bank; q.category = sec.category;
            QUESTIONS.push(q); QMAP[q.id] = q;
          });
        });
      });
      Object.keys(BANKS).forEach(function (bank) {
        var catCount = {}, tagSet = {};
        QUESTIONS.forEach(function (q) {
          if (q.bank !== bank) return;
          catCount[q.category] = (catCount[q.category] || 0) + 1;
          (q.tags || []).forEach(function (t) { tagSet[t] = true; });
        });
        var order = CATEGORY_ORDER[bank] || [];
        CATS[bank] = Object.keys(catCount).sort(function (a, b) {
          var ia = order.indexOf(a), ib = order.indexOf(b);
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        }).map(function (name) { return { name: name, count: catCount[name] }; });
        TAGS[bank] = Object.keys(tagSet).sort();
      });
      // 同 bank+category 内按 id 稳定排序
      QUESTIONS.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    });
  }

  // ============ 路由 ============
  function nav(hash) { location.hash = hash; }
  function route() {
    if (mockTimer) { clearInterval(mockTimer); mockTimer = null; }
    var h = location.hash.slice(2) || '';
    var parts = h.split('/');
    if (!isLoggedIn() && parts[0] !== 'login') { renderLogin(); return; }
    window.scrollTo(0, 0);
    switch (parts[0]) {
      case 'login': renderLogin(); break;
      case '': renderHome(); break;
      case 'bank': renderBank(parts[1]); break;
      case 'q': renderQuestion(parts[1]); break;
      case 'marked': renderMarked(); break;
      case 'mock': renderMock(parts[1]); break;
      default: renderHome();
    }
  }

  function shell(content, active) {
    var links = [
      ['#/', '首页'], ['#/bank/java', 'Java 题库'], ['#/bank/ai', 'AI Agent 题库'],
      ['#/marked', '标记题'], ['#/mock', '模拟面试']
    ];
    return '<div class="navbar">' +
      '<div class="logo">面试<em>刷题</em></div>' +
      '<div class="nav-links">' + links.map(function (l) {
        return '<a href="' + l[0] + '"' + (active === l[0] ? ' class="active"' : '') + '>' + l[1] + '</a>';
      }).join('') + '</div>' +
      '<div class="user"><span class="avatar">L</span><span>lava · 管理员</span>' +
      '<button class="link-btn" onclick="logout()">退出</button></div>' +
      '</div><div class="container">' + content + '</div>';
  }
  window.logout = function () { localStorage.removeItem('ib_session'); nav('#/login'); };

  // ============ 登录 ============
  function renderLogin() {
    document.getElementById('app').innerHTML =
      '<div class="login-wrap"><div class="card login-card">' +
      '<h1>面试<em>刷题</em></h1><div class="sub">Java · AI Agent 面试题库（无会员限制）</div>' +
      '<div class="login-error" id="loginErr"></div>' +
      '<div class="form-item"><label>用户名</label><input id="loginUser" type="text" autocomplete="username" placeholder="请输入用户名"></div>' +
      '<div class="form-item"><label>密码</label><input id="loginPass" type="password" autocomplete="current-password" placeholder="请输入密码"></div>' +
      '<button class="btn primary block" id="loginBtn">登 录</button>' +
      '</div></div>';
    function doLogin() {
      var u = document.getElementById('loginUser').value.trim();
      var p = document.getElementById('loginPass').value;
      if (u === ADMIN.username && p === ADMIN.password) {
        localStorage.setItem('ib_session', '1'); nav('#/');
      } else {
        document.getElementById('loginErr').textContent = '用户名或密码错误';
      }
    }
    document.getElementById('loginBtn').onclick = doLogin;
    document.getElementById('loginPass').onkeydown = function (e) { if (e.key === 'Enter') doLogin(); };
    document.getElementById('loginUser').onkeydown = function (e) { if (e.key === 'Enter') doLogin(); };
    document.getElementById('loginUser').focus();
  }

  // ============ 首页 ============
  function bankStats(bank) {
    var qs = QUESTIONS.filter(function (q) { return q.bank === bank; });
    var rd = readSet(), mk = marks(), ms = mastery();
    return {
      total: qs.length,
      read: qs.filter(function (q) { return rd[q.id]; }).length,
      marked: qs.filter(function (q) { return mk[q.id]; }).length,
      known: qs.filter(function (q) { return ms[q.id] === 'known'; }).length
    };
  }
  function renderHome() {
    var cards = Object.keys(BANKS).map(function (k) {
      var b = BANKS[k], s = bankStats(k);
      var pct = s.total ? Math.round(s.known * 100 / s.total) : 0;
      return '<div class="card bank-card" data-bank="' + k + '">' +
        '<div class="bank-head"><span class="bank-icon">' + b.icon + '</span><h3>' + b.name + '</h3></div>' +
        '<div class="bank-desc">' + b.desc + '</div>' +
        '<div class="stat-row"><span>共 <b>' + s.total + '</b> 题</span><span>已刷 <b>' + s.read + '</b></span>' +
        '<span>已掌握 <b>' + s.known + '</b></span><span>标记 <b>' + s.marked + '</b></span></div>' +
        '<div class="progress"><div class="bar" style="width:' + pct + '%"></div></div>' +
        '<button class="btn primary sm">进入题库 →</button></div>';
    }).join('');

    var hist = mockHistory().slice(-3).reverse();
    var histHtml = hist.length ? '<div class="section-title">最近模拟面试</div><div class="card">' +
      hist.map(function (r) {
        return '<div class="mock-result-row"><span style="color:var(--text-3);font-size:13px">' + r.date + '</span>' +
          '<span class="tag">' + BANKS[r.bank].name + '</span><span>' + r.count + ' 题</span>' +
          '<span style="color:var(--green)">会 ' + r.known + '</span><span style="color:var(--orange)">模糊 ' + r.fuzzy + '</span>' +
          '<span style="color:var(--red)">不会 ' + r.unknown + '</span>' +
          '<span style="margin-left:auto;color:var(--text-3);font-size:13px">用时 ' + fmtTime(r.duration) + '</span></div>';
      }).join('') + '</div>' : '';

    document.getElementById('app').innerHTML = shell(
      '<div class="hero"><h2>你好，lava 👋</h2><p>Java 后端 + AI Agent 面试题库，全部题目免费开放，随时开刷。</p></div>' +
      '<div class="bank-grid">' + cards + '</div>' + histHtml, '#/');
    document.querySelectorAll('.bank-card').forEach(function (c) {
      c.onclick = function () { nav('#/bank/' + c.dataset.bank); };
    });
  }

  // ============ 题库列表 ============
  var bankFilter = {}; // bank -> {kw, diff, cat, tags[], status}
  function getFilter(bank) {
    if (!bankFilter[bank]) bankFilter[bank] = { kw: '', diff: '', cat: '', tags: [], status: '', page: 1 };
    return bankFilter[bank];
  }
  function filteredQuestions(bank) {
    var f = getFilter(bank);
    return QUESTIONS.filter(function (q) {
      if (q.bank !== bank) return false;
      if (f.cat && q.category !== f.cat) return false;
      if (f.diff && q.difficulty !== f.diff) return false;
      if (f.tags.length && !f.tags.every(function (t) { return q.tags.indexOf(t) >= 0; })) return false;
      if (f.kw) {
        var kw = f.kw.toLowerCase();
        if (q.title.toLowerCase().indexOf(kw) < 0 &&
            !(q.tags || []).join(' ').toLowerCase().includes(kw)) return false;
      }
      var mk = marks()[q.id], ms = mastery()[q.id];
      if (f.status === 'marked' && !mk) return false;
      if (f.status === 'unread' && readSet()[q.id]) return false;
      if (f.status === 'unknown' && ms === 'known') return false;
      return true;
    });
  }

  function renderBank(bank) {
    if (!BANKS[bank]) return renderHome();
    var f = getFilter(bank);
    var b = BANKS[bank];
    var list = filteredQuestions(bank);
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (f.page > pages) f.page = pages;
    var start = (f.page - 1) * PAGE_SIZE;
    var pageItems = list.slice(start, start + PAGE_SIZE);
    var rd = readSet();

    var side = '<div class="card cat-side">' +
      '<div class="cat-item' + (!f.cat ? ' on' : '') + '" data-cat="">全部 <span class="cnt">' +
      QUESTIONS.filter(function (q) { return q.bank === bank; }).length + '</span></div>' +
      CATS[bank].map(function (c) {
        return '<div class="cat-item' + (f.cat === c.name ? ' on' : '') + '" data-cat="' + esc(c.name) + '">' +
          esc(c.name) + ' <span class="cnt">' + c.count + '</span></div>';
      }).join('') + '</div>';

    var chips = TAGS[bank].map(function (t) {
      return '<span class="chip' + (f.tags.indexOf(t) >= 0 ? ' on' : '') + '" data-tag="' + esc(t) + '">' + esc(t) + '</span>';
    }).join('');

    var rows = pageItems.map(function (q, i) {
      return '<tr><td class="idx">' + (start + i + 1) + '</td>' +
        '<td><a class="qtitle" href="#/q/' + q.id + '">' + starIcon(q.id) + esc(q.title) + '</a>' + masteryDot(q.id) +
        (rd[q.id] ? ' <span class="read-flag">· 已刷</span>' : '') + '</td>' +
        '<td>' + diffBadge(q.difficulty) + '</td><td>' + tagsHtml(q.tags) + '</td></tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="4"><div class="empty">没有符合条件的题目</div></td></tr>';

    var pager = '';
    if (pages > 1) {
      var btns = '';
      for (var p = 1; p <= pages; p++) btns += '<button data-page="' + p + '"' + (p === f.page ? ' class="on"' : '') + '>' + p + '</button>';
      pager = '<div class="pager"><button data-page="' + (f.page - 1) + '"' + (f.page <= 1 ? ' disabled' : '') + '>‹</button>' +
        btns + '<button data-page="' + (f.page + 1) + '"' + (f.page >= pages ? ' disabled' : '') + '>›</button>' +
        '<span class="info">共 ' + list.length + ' 题</span></div>';
    }

    document.getElementById('app').innerHTML = shell(
      '<div class="bank-header"><div><h2>' + b.icon + ' ' + b.name + '</h2><div class="desc">' + b.desc + '</div></div>' +
      '<div class="actions"><button class="btn primary" id="btnPractice">▶ 开始刷题</button>' +
      '<button class="btn" id="btnMock">🎯 模拟面试</button>' +
      '<button class="btn" id="btnExport">⬇ 导出标记题</button></div></div>' +
      '<div class="bank-layout">' + side +
      '<div><div class="filters">' +
      '<input type="text" id="fKw" placeholder="搜索题目 / 标签…" value="' + esc(f.kw) + '">' +
      '<select id="fDiff"><option value="">全部难度</option>' + DIFFS.map(function (d) {
        return '<option' + (f.diff === d ? ' selected' : '') + '>' + d + '</option>'; }).join('') + '</select>' +
      '<select id="fStatus"><option value="">全部状态</option>' +
      '<option value="marked"' + (f.status === 'marked' ? ' selected' : '') + '>只看已标记</option>' +
      '<option value="unread"' + (f.status === 'unread' ? ' selected' : '') + '>只看未刷</option>' +
      '<option value="unknown"' + (f.status === 'unknown' ? ' selected' : '') + '>只看未掌握</option></select>' +
      '</div><div class="tag-chips">' + chips + '</div>' +
      '<div class="card" style="padding:8px 14px"><table class="qtable"><thead><tr><th>#</th><th>题目</th><th>难度</th><th>标签</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' + pager + '</div></div></div>',
      '#/bank/' + bank);

    // 事件
    document.getElementById('fKw').oninput = function (e) { f.kw = e.target.value; f.page = 1; renderBank(bank); var el = document.getElementById('fKw'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); };
    document.getElementById('fDiff').onchange = function (e) { f.diff = e.target.value; f.page = 1; renderBank(bank); };
    document.getElementById('fStatus').onchange = function (e) { f.status = e.target.value; f.page = 1; renderBank(bank); };
    document.querySelectorAll('.cat-item').forEach(function (el) {
      el.onclick = function () { f.cat = el.dataset.cat; f.page = 1; renderBank(bank); };
    });
    document.querySelectorAll('.chip').forEach(function (el) {
      el.onclick = function () {
        var t = el.dataset.tag, i = f.tags.indexOf(t);
        if (i >= 0) f.tags.splice(i, 1); else f.tags.push(t);
        f.page = 1; renderBank(bank);
      };
    });
    document.querySelectorAll('.pager button').forEach(function (el) {
      el.onclick = function () { f.page = parseInt(el.dataset.page, 10); renderBank(bank); window.scrollTo(0, 0); };
    });
    document.getElementById('btnPractice').onclick = function () {
      var l = filteredQuestions(bank);
      if (l.length) { sessionStorage.setItem('ib_ctx', JSON.stringify(l.map(function (q) { return q.id; }))); nav('#/q/' + l[0].id); }
    };
    document.getElementById('btnMock').onclick = function () { nav('#/mock'); };
    document.getElementById('btnExport').onclick = function () { exportMarked(bank); };
  }

  function exportMarked(bank) {
    var mk = marks();
    var qs = QUESTIONS.filter(function (q) { return mk[q.id] && (!bank || q.bank === bank); });
    if (!qs.length) { alert('还没有标记题目，先在题目页点 ★ 标记'); return; }
    var md = '# 标记题目（' + qs.length + ' 题）\n\n';
    qs.forEach(function (q, i) {
      md += '## ' + (i + 1) + '. ' + q.title + '\n\n难度：' + q.difficulty + ' ｜ 分类：' + q.category +
        ' ｜ 标签：' + (q.tags || []).join('、') + '\n\n' + q.answer + '\n\n---\n\n';
    });
    download('标记题目-' + (bank || 'all') + '.md', md);
  }

  // ============ 题目详情 ============
  function renderQuestion(id) {
    var q = QMAP[id];
    if (!q) return renderHome();
    markRead(id);
    var ctx = [];
    try { ctx = JSON.parse(sessionStorage.getItem('ib_ctx')) || []; } catch (e) {}
    var siblings = ctx.indexOf(id) >= 0 ? ctx : filteredQuestions(q.bank).map(function (x) { return x.id; });
    if (ctx.indexOf(id) < 0) sessionStorage.setItem('ib_ctx', JSON.stringify(siblings));
    var idx = siblings.indexOf(id);
    var prev = siblings[idx - 1], next = siblings[idx + 1];
    var mk = marks()[id], ms = mastery()[id];

    document.getElementById('app').innerHTML = shell(
      '<div class="card"><div class="q-detail-head">' +
      '<div class="crumb"><a href="#/bank/' + q.bank + '">← ' + BANKS[q.bank].name + '</a> ／ ' + esc(q.category) +
      '　<span style="float:right">第 ' + (idx + 1) + ' / ' + siblings.length + ' 题</span></div>' +
      '<h2>' + esc(q.title) + '</h2>' +
      '<div class="q-meta">' + diffBadge(q.difficulty) + tagsHtml(q.tags) +
      '<span class="tag" style="background:var(--primary-light);color:var(--primary)">' + esc(q.category) + '</span></div></div>' +
      '<div class="q-actions">' +
      '<button class="btn sm mark-btn' + (mk ? ' marked' : '') + '" id="btnMark">' + (mk ? '★ 已标记' : '☆ 标记本题') + '</button>' +
      '<div class="group"><span class="lbl">掌握度：</span>' +
      '<button class="mbtn known' + (ms === 'known' ? ' on' : '') + '" data-m="known">✓ 会了</button>' +
      '<button class="mbtn fuzzy' + (ms === 'fuzzy' ? ' on' : '') + '" data-m="fuzzy">～ 模糊</button>' +
      '<button class="mbtn unknown' + (ms === 'unknown' ? ' on' : '') + '" data-m="unknown">✗ 不会</button></div>' +
      '<button class="btn sm ghost" id="btnToggle">隐藏答案</button>' +
      '</div>' +
      '<div class="answer-body" id="answerBody">' + renderMd(q.answer) + '</div>' +
      '<div class="q-nav">' +
      (prev ? '<button class="btn" id="btnPrev">← 上一题</button>' : '<button class="btn" disabled>已是第一题</button>') +
      (next ? '<button class="btn" id="btnNext">下一题 →</button>' : '<button class="btn" disabled>已是最后一题</button>') +
      '</div></div>',
      '#/bank/' + q.bank);

    document.getElementById('btnMark').onclick = function () { toggleMark(id); renderQuestion(id); };
    document.querySelectorAll('.mbtn').forEach(function (el) {
      el.onclick = function () { setMastery(id, el.dataset.m); renderQuestion(id); };
    });
    var hidden = false;
    document.getElementById('btnToggle').onclick = function () {
      hidden = !hidden;
      document.getElementById('answerBody').style.display = hidden ? 'none' : '';
      document.getElementById('btnToggle').textContent = hidden ? '显示答案' : '隐藏答案';
    };
    if (prev) document.getElementById('btnPrev').onclick = function () { nav('#/q/' + prev); };
    if (next) document.getElementById('btnNext').onclick = function () { nav('#/q/' + next); };
  }

  // ============ 标记题 ============
  function renderMarked() {
    var mk = marks();
    var qs = QUESTIONS.filter(function (q) { return mk[q.id]; });
    var rows = qs.map(function (q, i) {
      return '<tr><td class="idx">' + (i + 1) + '</td>' +
        '<td><a class="qtitle" href="#/q/' + q.id + '">★ ' + esc(q.title) + '</a>' + masteryDot(q.id) + '</td>' +
        '<td><span class="tag">' + BANKS[q.bank].name + '</span></td>' +
        '<td>' + diffBadge(q.difficulty) + '</td><td>' + tagsHtml(q.tags) + '</td>' +
        '<td><button class="btn danger-ghost sm" data-id="' + q.id + '">取消</button></td></tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="6"><div class="empty">还没有标记题目 —— 在题目页点 ★ 即可加入标记列表</div></td></tr>';

    document.getElementById('app').innerHTML = shell(
      '<div class="bank-header"><div><h2>★ 标记题目</h2><div class="desc">重点题、易错题集中复习，支持导出 Markdown 文档</div></div>' +
      '<div class="actions"><button class="btn" id="btnExportAll">⬇ 导出全部标记题</button></div></div>' +
      '<div class="card" style="padding:8px 14px"><table class="qtable"><thead><tr><th>#</th><th>题目</th><th>题库</th><th>难度</th><th>标签</th><th></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>', '#/marked');

    document.getElementById('btnExportAll').onclick = function () { exportMarked(null); };
    document.querySelectorAll('[data-id]').forEach(function (el) {
      el.onclick = function () { toggleMark(el.dataset.id); renderMarked(); };
    });
  }

  // ============ 模拟面试 ============
  var mockCfg = { bank: 'java', count: 10, diff: '' };

  function renderMock(sub) {
    if (sub === 'run' && mock) return renderMockRun();
    if (sub === 'result' && mock && mock.done) return renderMockResult();
    // 设置页
    var bankOpts = Object.keys(BANKS).map(function (k) {
      return '<option value="' + k + '"' + (mockCfg.bank === k ? ' selected' : '') + '>' + BANKS[k].name + '</option>';
    }).join('');
    document.getElementById('app').innerHTML = shell(
      '<div class="card mock-setup"><h2 style="margin-bottom:6px">🎯 模拟面试</h2>' +
      '<div class="desc" style="color:var(--text-2);font-size:13px;margin-bottom:20px">随机抽题，先口述作答再对答案自评，最后出面试报告</div>' +
      '<div class="form-item"><label>选择题库</label><select id="mBank">' + bankOpts + '</select></div>' +
      '<div class="form-item"><label>抽题数量</label><select id="mCount">' +
      [5, 10, 15, 20].map(function (n) { return '<option' + (mockCfg.count === n ? ' selected' : '') + '>' + n + ' 题</option>'; }).join('') + '</select></div>' +
      '<div class="form-item"><label>难度范围</label><select id="mDiff"><option value="">不限</option>' +
      DIFFS.map(function (d) { return '<option' + (mockCfg.diff === d ? ' selected' : '') + '>' + d + '</option>'; }).join('') + '</select></div>' +
      '<button class="btn primary" id="btnStart" style="margin-top:8px">开始面试 →</button></div>', '#/mock');

    document.getElementById('btnStart').onclick = function () {
      mockCfg.bank = document.getElementById('mBank').value;
      mockCfg.count = parseInt(document.getElementById('mCount').value, 10);
      mockCfg.diff = document.getElementById('mDiff').value;
      var pool = QUESTIONS.filter(function (q) {
        return q.bank === mockCfg.bank && (!mockCfg.diff || q.difficulty === mockCfg.diff);
      });
      if (!pool.length) { alert('该条件下没有题目'); return; }
      mock = {
        bank: mockCfg.bank,
        ids: shuffle(pool).slice(0, Math.min(mockCfg.count, pool.length)).map(function (q) { return q.id; }),
        idx: 0, grades: {}, elapsed: 0, qStart: 0, done: false
      };
      nav('#/mock/run');
    };
  }

  function renderMockRun() {
    var id = mock.ids[mock.idx], q = QMAP[id];
    var revealed = mock.revealed === id;
    document.getElementById('app').innerHTML = shell(
      '<div class="card">' +
      '<div class="mock-progress-line"><span>第 <b>' + (mock.idx + 1) + '</b> / ' + mock.ids.length + ' 题 · ' + BANKS[mock.bank].name + '</span>' +
      '<span class="mock-timer" id="mTimer">总用时 ' + fmtTime(mock.elapsed) + '</span></div>' +
      '<div class="progress" style="margin-bottom:20px"><div class="bar" style="width:' + Math.round(mock.idx * 100 / mock.ids.length) + '%"></div></div>' +
      '<h2 style="font-size:19px;margin-bottom:10px">' + esc(q.title) + '</h2>' +
      '<div class="q-meta">' + diffBadge(q.difficulty) + tagsHtml(q.tags) + '<span class="tag">' + esc(q.category) + '</span></div>' +
      '<p style="color:var(--text-2);font-size:13px;margin:14px 0">💡 先自己口述作答，想好再点开参考答案对照</p>' +
      (revealed
        ? '<div class="answer-body" style="border-top:1px dashed var(--border);padding-top:14px">' + renderMd(q.answer) + '</div>' +
          '<div style="display:flex;gap:10px;justify-content:center;margin-top:22px;flex-wrap:wrap">' +
          '<button class="btn" data-g="unknown" style="border-color:var(--red);color:var(--red)">✗ 不会</button>' +
          '<button class="btn" data-g="fuzzy" style="border-color:var(--orange);color:var(--orange)">～ 模糊</button>' +
          '<button class="btn" data-g="known" style="border-color:var(--green);color:var(--green)">✓ 会了</button></div>'
        : '<div class="answer-hidden"><button class="btn primary" id="btnReveal">查看参考答案</button></div>') +
      '<div style="display:flex;justify-content:space-between;margin-top:26px;border-top:1px solid var(--border);padding-top:16px">' +
      '<button class="btn ghost" id="btnQuit">退出面试</button>' +
      (revealed ? '' : '<button class="btn ghost" id="btnSkip">跳过本题 →</button>') + '</div></div>',
      '#/mock');

    var base = Date.now();
    mockTimer = setInterval(function () {
      var el = document.getElementById('mTimer');
      if (el) el.textContent = '总用时 ' + fmtTime(mock.elapsed + Math.floor((Date.now() - base) / 1000));
    }, 1000);
    mock.pendingBase = base;

    document.getElementById('btnQuit').onclick = function () {
      mock.elapsed += Math.floor((Date.now() - mock.pendingBase) / 1000);
      if (confirm('确定退出本次模拟面试吗？进度不会保存')) { mock = null; nav('#/mock'); }
      else renderMockRun();
    };
    var skip = document.getElementById('btnSkip');
    if (skip) skip.onclick = function () { grade('none'); };
    var rev = document.getElementById('btnReveal');
    if (rev) rev.onclick = function () { mock.revealed = id; renderMockRun(); };
    document.querySelectorAll('[data-g]').forEach(function (el) {
      el.onclick = function () { grade(el.dataset.g); };
    });

    function grade(g) {
      mock.elapsed += Math.floor((Date.now() - mock.pendingBase) / 1000);
      if (g !== 'none') { mock.grades[id] = g; setMastery(id, g); }
      mock.revealed = null;
      mock.idx++;
      if (mock.idx >= mock.ids.length) { mock.done = true; saveMockResult(); nav('#/mock/result'); }
      else renderMockRun();
    }
  }

  function saveMockResult() {
    var g = mock.grades;
    var r = {
      date: new Date().toLocaleString('zh-CN', { hour12: false }),
      bank: mock.bank, count: mock.ids.length, duration: mock.elapsed,
      known: 0, fuzzy: 0, unknown: 0
    };
    Object.keys(g).forEach(function (k) { r[g[k]]++; });
    var h = mockHistory(); h.push(r); store('ib_mock_history', h);
  }

  function renderMockResult() {
    var g = mock.grades, cnt = { known: 0, fuzzy: 0, unknown: 0, none: 0 };
    mock.ids.forEach(function (id) { cnt[g[id] || 'none']++; });
    var score = Math.round((cnt.known * 100 + cnt.fuzzy * 50) / mock.ids.length);
    var rows = mock.ids.map(function (id, i) {
      var q = QMAP[id], gr = g[id] || 'none';
      var gt = gr === 'known' ? '会了' : gr === 'fuzzy' ? '模糊' : gr === 'unknown' ? '不会' : '跳过';
      return '<div class="mock-result-row"><span class="grade-pill ' + gr + '">' + gt + '</span>' +
        '<a href="#/q/' + id + '">' + esc(q.title) + '</a></div>';
    }).join('');
    document.getElementById('app').innerHTML = shell(
      '<div class="card"><h2 style="text-align:center;margin-bottom:4px">📋 面试报告</h2>' +
      '<div style="text-align:center;color:var(--text-2);font-size:13px">' + BANKS[mock.bank].name + ' · ' + mock.ids.length + ' 题 · 用时 ' + fmtTime(mock.elapsed) + '</div>' +
      '<div class="mock-summary"><div class="ms"><div class="n">' + score + '</div><div class="t">综合得分</div></div>' +
      '<div class="ms"><div class="n known">' + cnt.known + '</div><div class="t">会了</div></div>' +
      '<div class="ms"><div class="n fuzzy">' + cnt.fuzzy + '</div><div class="t">模糊</div></div>' +
      '<div class="ms"><div class="n unknown">' + cnt.unknown + '</div><div class="t">不会</div></div>' +
      '<div class="ms"><div class="n">' + cnt.none + '</div><div class="t">跳过</div></div></div>' +
      '<div style="display:flex;gap:10px;justify-content:center;margin-bottom:20px;flex-wrap:wrap">' +
      '<button class="btn primary" id="btnAgain">再来一轮</button>' +
      '<button class="btn" id="btnRetryWeak">只面模糊 + 不会的题</button>' +
      '<button class="btn ghost" onclick="location.hash=\'#/\'">回首页</button></div>' +
      '<div class="section-title">题目回顾</div>' + rows + '</div>', '#/mock');

    document.getElementById('btnAgain').onclick = function () { mock = null; nav('#/mock'); };
    document.getElementById('btnRetryWeak').onclick = function () {
      var weak = mock.ids.filter(function (id) { var gr = g[id]; return gr === 'fuzzy' || gr === 'unknown'; });
      if (!weak.length) { alert('没有模糊或不会的题，全部拿下 🎉'); return; }
      mock = { bank: mock.bank, ids: weak, idx: 0, grades: {}, elapsed: 0, done: false };
      nav('#/mock/run');
    };
  }

  // ============ 启动 ============
  loadData().then(function () {
    window.addEventListener('hashchange', route);
    route();
  });
})();
