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
  var aiMock = null;           // AI 面试状态
  var aiTimer = null;
  var recog = null;            // 语音识别实例

  // ============ LLM 配置 ============
  var LLM_PRESETS = {
    pollinations: { name: 'Pollinations（免费，无需Key）', url: 'https://text.pollinations.ai/', model: 'openai', noKey: true, raw: true },
    dashscope: { name: '阿里百炼 DashScope（有免费额度）', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus', noKey: false },
    ollama: { name: 'Ollama 本地模型', url: 'http://localhost:11434/v1/chat/completions', model: 'qwen2.5:7b', noKey: true },
    custom: { name: '自定义 OpenAI 兼容接口', url: '', model: '', noKey: false }
  };
  function llmCfg() {
    var c = store('ib_llm');
    if (!c.provider) c = { provider: 'pollinations', url: LLM_PRESETS.pollinations.url, model: LLM_PRESETS.pollinations.model, key: '' };
    return c;
  }
  function saveLlmCfg(c) { store('ib_llm', c); }
  function callLLM(messages) {
    var c = llmCfg(), p = LLM_PRESETS[c.provider] || LLM_PRESETS.custom;
    var url = c.url || p.url;
    if (!url) return Promise.reject(new Error('请先在下方配置 AI 接口'));
    var headers = { 'Content-Type': 'application/json' };
    if (c.key) headers['Authorization'] = 'Bearer ' + c.key;
    var body = p.raw
      ? { messages: messages, model: c.model || p.model, private: true }
      : { model: c.model || p.model, messages: messages, temperature: 0.4, max_tokens: 1200 };
    return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error('接口错误 ' + r.status + '：' + t.slice(0, 120)); });
        return p.raw ? r.text() : r.json().then(function (d) {
          return d.choices && d.choices[0] && d.choices[0].message ? d.choices[0].message.content : '';
        });
      });
  }
  function parseLLMJson(text) {
    var m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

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
    if (aiTimer) { clearInterval(aiTimer); aiTimer = null; }
    if (recog) { try { recog.abort(); } catch (e) {} recog = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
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
      case 'aimock': renderAiMock(parts[1]); break;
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
      '<h1>面试<em>刷题</em></h1>' +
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
      '<div class="hero"><h2>题库</h2></div>' +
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
      '<div class="actions"><button class="btn primary" id="btnPractice">开始刷题</button>' +
      '<button class="btn" id="btnMock">模拟面试</button>' +
      '<button class="btn" id="btnExport">导出标记题</button></div></div>' +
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
    if (!qs.length) { alert('暂无标记题目'); return; }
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
    if (!rows) rows = '<tr><td colspan="6"><div class="empty">暂无标记题目，可在题目页点击 ★ 标记</div></td></tr>';

    document.getElementById('app').innerHTML = shell(
      '<div class="bank-header"><div><h2>标记题目</h2><div class="desc">重点题、易错题集中复习，支持导出 Markdown 文档</div></div>' +
      '<div class="actions"><button class="btn" id="btnExportAll">导出全部标记题</button></div></div>' +
      '<div class="card" style="padding:8px 14px"><table class="qtable"><thead><tr><th>#</th><th>题目</th><th>题库</th><th>难度</th><th>标签</th><th></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>', '#/marked');

    document.getElementById('btnExportAll').onclick = function () { exportMarked(null); };
    document.querySelectorAll('[data-id]').forEach(function (el) {
      el.onclick = function () { toggleMark(el.dataset.id); renderMarked(); };
    });
  }

  // ============ 模拟面试 ============
  var mockCfg = { mode: 'ai', bank: 'java', count: 8, diff: '', position: 'Java后端开发' };
  var POSITIONS = { 'Java后端开发': 'java', 'AI应用工程师': 'ai' };

  function renderMock(sub) {
    if (sub === 'run' && mock) return renderMockRun();
    if (sub === 'result' && mock && mock.done) return renderMockResult();
    // 设置页
    var c = llmCfg();
    var bankOpts = Object.keys(BANKS).map(function (k) {
      return '<option value="' + k + '"' + (mockCfg.bank === k ? ' selected' : '') + '>' + BANKS[k].name + '</option>';
    }).join('');
    var posOpts = Object.keys(POSITIONS).map(function (p) {
      return '<option' + (mockCfg.position === p ? ' selected' : '') + '>' + p + '</option>';
    }).join('');
    var presetOpts = Object.keys(LLM_PRESETS).map(function (k) {
      return '<option value="' + k + '"' + (c.provider === k ? ' selected' : '') + '>' + LLM_PRESETS[k].name + '</option>';
    }).join('');
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;

    document.getElementById('app').innerHTML = shell(
      '<div class="card mock-setup"><h2 style="margin-bottom:16px">模拟面试</h2>' +
      '<div class="mode-cards">' +
      '<div class="mode-card' + (mockCfg.mode === 'ai' ? ' on' : '') + '" data-mode="ai"><h4>AI 面试官</h4><p>AI 扮演面试官逐题提问，语音作答转文字，实时评分并生成面试报告</p></div>' +
      '<div class="mode-card' + (mockCfg.mode === 'self' ? ' on' : '') + '" data-mode="self"><h4>自主刷题</h4><p>随机抽题，自行作答后对照参考答案手动自评</p></div>' +
      '</div>' +
      '<div id="aiCfg"' + (mockCfg.mode === 'ai' ? '' : ' style="display:none"') + '>' +
      '<div class="form-item"><label>面试岗位</label><select id="mPos">' + posOpts + '</select></div>' +
      '<div class="form-item"><label>面试题量</label><select id="mCount">' +
      [5, 8, 10].map(function (n) { return '<option' + (mockCfg.count === n ? ' selected' : '') + '>' + n + ' 题</option>'; }).join('') + '</select></div>' +
      (SR ? '' : '<div class="llm-status err">当前浏览器不支持语音识别，请使用 Chrome/Edge 打开；也可以打字作答</div>') +
      '<div class="llm-cfg"><label style="font-size:13px;color:var(--text-2)">AI 大模型接口</label>' +
      '<div class="row" style="margin-top:8px"><div class="form-item"><label>接口</label><select id="llmProvider">' + presetOpts + '</select></div>' +
      '<div class="form-item"><label>模型</label><input id="llmModel" type="text" value="' + esc(c.model || '') + '" placeholder="模型名"></div></div>' +
      '<div class="row"><div class="form-item"><label>接口地址</label><input id="llmUrl" type="text" value="' + esc(c.url || '') + '" placeholder="https://..."></div>' +
      '<div class="form-item"><label>API Key（保存在本机）</label><input id="llmKey" type="password" value="' + esc(c.key || '') + '" placeholder="sk-..."></div></div>' +
      '<button class="btn sm" id="btnTestLlm">测试连接</button><span class="llm-status" id="llmStatus"></span></div></div>' +
      '<div id="selfCfg"' + (mockCfg.mode === 'self' ? '' : ' style="display:none"') + '>' +
      '<div class="form-item"><label>选择题库</label><select id="mBank">' + bankOpts + '</select></div>' +
      '<div class="form-item"><label>抽题数量</label><select id="mCount2">' +
      [5, 10, 15, 20].map(function (n) { return '<option' + (mockCfg.count === n ? ' selected' : '') + '>' + n + ' 题</option>'; }).join('') + '</select></div>' +
      '<div class="form-item"><label>难度范围</label><select id="mDiff"><option value="">不限</option>' +
      DIFFS.map(function (d) { return '<option' + (mockCfg.diff === d ? ' selected' : '') + '>' + d + '</option>'; }).join('') + '</select></div></div>' +
      '<button class="btn primary" id="btnStart" style="margin-top:14px">开始面试 →</button></div>', '#/mock');

    document.querySelectorAll('.mode-card').forEach(function (el) {
      el.onclick = function () {
        mockCfg.mode = el.dataset.mode;
        document.getElementById('aiCfg').style.display = mockCfg.mode === 'ai' ? '' : 'none';
        document.getElementById('selfCfg').style.display = mockCfg.mode === 'self' ? '' : 'none';
        document.querySelectorAll('.mode-card').forEach(function (x) { x.classList.toggle('on', x === el); });
      };
    });
    document.getElementById('llmProvider').onchange = function (e) {
      var p = LLM_PRESETS[e.target.value];
      document.getElementById('llmUrl').value = p.url;
      document.getElementById('llmModel').value = p.model;
    };
    document.getElementById('btnTestLlm').onclick = function () {
      saveLlmFromForm();
      var st = document.getElementById('llmStatus');
      st.className = 'llm-status'; st.textContent = ' 测试中…';
      callLLM([{ role: 'user', content: '回复ok即可' }]).then(function () {
        st.className = 'llm-status ok'; st.textContent = ' 连接成功';
      }).catch(function (e) {
        st.className = 'llm-status err'; st.textContent = ' 失败：' + e.message;
      });
    };
    document.getElementById('btnStart').onclick = function () {
      saveLlmFromForm();
      if (mockCfg.mode === 'self') {
        mockCfg.bank = document.getElementById('mBank').value;
        mockCfg.count = parseInt(document.getElementById('mCount2').value, 10);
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
      } else {
        mockCfg.position = document.getElementById('mPos').value;
        mockCfg.count = parseInt(document.getElementById('mCount').value, 10);
        startAiMock();
      }
    };
  }
  function saveLlmFromForm() {
    var p = document.getElementById('llmProvider');
    if (!p) return;
    saveLlmCfg({
      provider: p.value,
      url: document.getElementById('llmUrl').value.trim(),
      model: document.getElementById('llmModel').value.trim(),
      key: document.getElementById('llmKey').value.trim()
    });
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
      '<p style="color:var(--text-2);font-size:13px;margin:14px 0">先自行作答，再查看参考答案对照</p>' +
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
      '<div class="card"><h2 style="text-align:center;margin-bottom:4px">面试报告</h2>' +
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
      if (!weak.length) { alert('没有模糊或不会的题'); return; }
      mock = { bank: mock.bank, ids: weak, idx: 0, grades: {}, elapsed: 0, done: false };
      nav('#/mock/run');
    };
  }

  // ============ AI 面试 ============
  function startAiMock() {
    var bank = POSITIONS[mockCfg.position] || 'java';
    var techCount = Math.max(1, mockCfg.count - 2); // 前2题为自我介绍+项目经历
    var pool = shuffle(QUESTIONS.filter(function (q) { return q.bank === bank; }));
    var plan = [
      { kind: 'intro', title: '请做一个3-5分钟的自我介绍。' },
      { kind: 'project', title: '请详细介绍一个你负责过的项目：业务背景、技术架构、你解决的核心难点和最终效果。' }
    ];
    pool.slice(0, techCount).forEach(function (q) { plan.push({ kind: 'tech', qid: q.id, title: q.title }); });
    aiMock = {
      position: mockCfg.position, bank: bank, plan: plan, idx: 0,
      msgs: [], evals: {}, elapsed: 0, muted: false, busy: false, done: false
    };
    var opening = '欢迎参加' + mockCfg.position + '岗位的模拟面试。我是今天的面试官，已经仔细阅读了您的简历和岗位要求。' +
      '接下来我们将进行约' + plan.length * 4 + '分钟的面试，总共' + plan.length + '个问题，' +
      '包括自我介绍、项目经历、技术问题等环节。请放松心情，展现您最真实的一面。\n' +
      '【第1题】' + plan[0].title;
    pushMsg('ai', opening);
    nav('#/aimock');
  }
  function pushMsg(role, text) { aiMock.msgs.push({ role: role, text: text }); }
  function curQ() { return aiMock.plan[aiMock.idx]; }

  function renderAiMock(sub) {
    if (!aiMock) return nav('#/mock');
    if (sub === 'result' && aiMock.done) return renderAiReport();
    var msgsHtml = aiMock.msgs.map(function (m) {
      var evalHtml = '';
      if (m.evalFor) {
        var e = aiMock.evals[m.evalFor];
        if (e) evalHtml = '<div class="msg-eval"><span class="score">本题 ' + e.score + '/10</span>' +
          esc(e.comment || '') + (e.suggestion ? '<span class="sug">建议：' + esc(e.suggestion) + '</span>' : '') + '</div>';
      }
      return '<div class="msg ' + m.role + '">' +
        '<div><div class="msg-avatar">' + (m.role === 'ai' ? 'AI' : '我') + '</div></div>' +
        '<div><div class="msg-name">' + (m.role === 'ai' ? 'AI面试官' : '我') + '</div>' +
        '<div class="msg-body">' + esc(m.text) + '</div>' + evalHtml + '</div></div>';
    }).join('');
    var q = curQ(), qNo = aiMock.idx + 1;
    var speaking = aiMock._speaking;

    document.getElementById('app').innerHTML = shell(
      '<div class="aimock-layout"><div class="card chat-area">' +
      '<div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text-3);margin-bottom:10px">' +
      '<span>' + esc(aiMock.position) + ' · 第 ' + qNo + ' / ' + aiMock.plan.length + ' 题</span>' +
      '<span class="mock-timer" id="aiTimer">00:00</span></div>' +
      '<div class="progress" style="margin-bottom:14px"><div class="bar" style="width:' + Math.round((aiMock.idx) * 100 / aiMock.plan.length) + '%"></div></div>' +
      '<div class="chat-list" id="chatList">' + msgsHtml +
      (aiMock.busy ? '<div class="msg ai"><div><div class="msg-avatar">AI</div></div><div><div class="msg-name">AI面试官</div><div class="msg-body" style="color:var(--text-3)">正在思考…</div></div></div>' : '') +
      '</div>' +
      '<div class="chat-input"><textarea id="ansInput" placeholder="点击麦克风开始语音作答，也可以直接打字；说完点发送" rows="2"></textarea>' +
      '<button class="mic-btn" id="btnMic" title="语音输入">🎤</button>' +
      '<button class="btn primary" id="btnSend"' + (aiMock.busy ? ' disabled' : '') + '>发送</button></div>' +
      '</div>' +
      '<div class="ai-side"><div class="card ai-face">' +
      '<div class="face-avatar' + (speaking ? ' speaking' : '') + '" id="faceAvatar">AI</div>' +
      '<div class="face-name">AI面试官</div>' +
      '<div class="face-status' + (speaking ? ' on' : '') + '" id="faceStatus">' + (speaking ? '正在提问…' : '等待你的回答') + '</div></div>' +
      '<div class="card tips-card"><h4>面试提示</h4>' +
      '<p>当面试官提问完毕，即可开始回答。可以语音作答（自动转文字）或直接打字。</p>' +
      '<p>回答尽量说清楚思路和细节，面试官会按表达内容评分并给出建议。</p></div>' +
      '<div class="card mock-controls">' +
      '<button class="btn sm" id="btnMute">' + (aiMock.muted ? '🔇 已静音' : '🔊 面试官语音：开') + '</button>' +
      '<button class="btn sm danger-ghost" id="btnEndAi">结束面试</button></div>' +
      '</div></div>', '#/mock');

    var list = document.getElementById('chatList');
    list.scrollTop = list.scrollHeight;
    var input = document.getElementById('ansInput');

    aiTimer = setInterval(function () {
      var el = document.getElementById('aiTimer');
      if (el) el.textContent = fmtTime(aiMock.elapsed + Math.floor((Date.now() - aiMock._t0) / 1000));
    }, 1000);
    if (!aiMock._t0) aiMock._t0 = Date.now();

    document.getElementById('btnMute').onclick = function () {
      aiMock.muted = !aiMock.muted;
      if (aiMock.muted && window.speechSynthesis) speechSynthesis.cancel();
      renderAiMock();
    };
    document.getElementById('btnEndAi').onclick = function () {
      if (confirm('确定结束面试吗？将生成当前面试报告')) finishAiMock();
    };
    document.getElementById('btnMic').onclick = function () { toggleRec(input); };
    document.getElementById('btnSend').onclick = function () { submitAnswer(input.value.trim()); };
    input.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitAnswer(input.value.trim()); } };

    if (!aiMock._greeted) { aiMock._greeted = true; speak(aiMock.msgs[0].text); }
  }

  // ---- 语音识别 ----
  function toggleRec(input) {
    var btn = document.getElementById('btnMic');
    if (recog) { recog.stop(); return; }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert('当前浏览器不支持语音识别，请用 Chrome/Edge 打开，或直接打字'); return; }
    recog = new SR();
    recog.lang = 'zh-CN';
    recog.continuous = true;
    recog.interimResults = true;
    var base = input.value ? input.value + ' ' : '';
    recog.onresult = function (e) {
      var fin = '', inter = '';
      for (var i = 0; i < e.results.length; i++) {
        if (e.results[i].isFinal) fin += e.results[i][0].transcript;
        else inter += e.results[i][0].transcript;
      }
      input.value = base + fin + inter;
    };
    recog.onend = function () { recog = null; btn.classList.remove('rec'); };
    recog.onerror = function (e) {
      recog = null; btn.classList.remove('rec');
      if (e.error === 'not-allowed') alert('麦克风权限被拒绝，请在浏览器地址栏允许麦克风权限');
    };
    try { recog.start(); btn.classList.add('rec'); }
    catch (e) { recog = null; }
  }

  // ---- TTS ----
  function speak(text) {
    if (aiMock.muted || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text.replace(/【|】/g, ''));
    u.lang = 'zh-CN'; u.rate = 1.05;
    var v = speechSynthesis.getVoices().find(function (x) { return /zh|中文|Chinese/i.test(x.lang + x.name); });
    if (v) u.voice = v;
    aiMock._speaking = true;
    u.onend = u.onerror = function () { aiMock._speaking = false; var s = document.getElementById('faceStatus'); if (s) { s.textContent = '等待你的回答'; s.classList.remove('on'); } var a = document.getElementById('faceAvatar'); if (a) a.classList.remove('speaking'); };
    speechSynthesis.speak(u);
  }

  // ---- 作答提交 & 评分 ----
  function submitAnswer(text) {
    if (!text || aiMock.busy) return;
    if (recog) { recog.stop(); }
    var q = curQ();
    var msg = { role: 'user', text: text };
    msg.evalFor = q.kind === 'tech' ? aiMock.idx : null;
    aiMock.msgs.push(msg);
    aiMock.busy = true;
    renderAiMock();

    var ref = q.qid && QMAP[q.qid] ? QMAP[q.qid].answer.slice(0, 1500) : '';
    var next = aiMock.plan[aiMock.idx + 1];
    var sys = '你是一位' + aiMock.position + '岗位的资深技术面试官，正在进行模拟面试。' +
      '候选人刚回答了第' + (aiMock.idx + 1) + '题（共' + aiMock.plan.length + '题）。' +
      '严格输出JSON：{"score":0-10的整数,"comment":"对回答的一句话评价","suggestion":"一条具体改进建议","reply":"面试官接下来说的话"}。' +
      'reply要求：先简短承接（"好的"/"明白了"等，可带一句追问或纠正），再自然抛出下一题。' +
      (next ? '下一题是【第' + (aiMock.idx + 2) + '题】' + next.title : '这是最后一题，reply只需做结束语并告知将生成面试报告。');
    var usr = '题目：' + q.title + (ref ? '\n参考答案：' + ref : '') + '\n候选人回答：' + text;

    callLLM([{ role: 'system', content: sys }, { role: 'user', content: usr }]).then(function (raw) {
      if (aiMock.done) return;
      var d = parseLLMJson(raw) || {};
      if (q.kind === 'tech') {
        aiMock.evals[aiMock.idx] = {
          score: Math.max(0, Math.min(10, parseInt(d.score) || 0)),
          comment: d.comment || '', suggestion: d.suggestion || ''
        };
      }
      var reply = d.reply || '好的。' + (next ? '【第' + (aiMock.idx + 2) + '题】' + next.title : '本次面试到此结束，下面为你生成面试报告。');
      pushMsg('ai', reply);
      aiMock.idx++;
      aiMock.busy = false;
      if (aiMock.idx >= aiMock.plan.length) { finishAiMock(); return; }
      renderAiMock();
      speak(reply);
    }).catch(function (e) {
      if (aiMock.done) return;
      var reply = '好的。' + (next ? '【第' + (aiMock.idx + 2) + '题】' + next.title : '本次面试到此结束，下面为你生成面试报告。');
      pushMsg('ai', reply);
      aiMock.msgs.push({ role: 'ai', text: '（评分接口暂时不可用：' + e.message + '，本题未评分）' });
      aiMock.idx++;
      aiMock.busy = false;
      if (aiMock.idx >= aiMock.plan.length) { finishAiMock(); return; }
      renderAiMock();
      speak(reply);
    });
  }

  function finishAiMock() {
    aiMock.elapsed += Math.floor((Date.now() - aiMock._t0) / 1000);
    aiMock.done = true;
    if (window.speechSynthesis) speechSynthesis.cancel();
    nav('#/aimock/result');
  }

  function renderAiReport() {
    var evals = aiMock.evals;
    var techItems = aiMock.plan.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) { return x.p.kind === 'tech'; });
    var scored = techItems.filter(function (x) { return evals[x.i]; });
    var avg = scored.length ? Math.round(scored.reduce(function (s, x) { return s + evals[x.i].score; }, 0) * 10 / scored.length) : 0;
    var rows = aiMock.plan.map(function (p, i) {
      var e = evals[i];
      var userAns = '';
      for (var m = 0; m < aiMock.msgs.length; m++) { if (aiMock.msgs[m].evalFor === i) { userAns = aiMock.msgs[m].text; break; } }
      var gt = p.kind === 'intro' ? '自我介绍' : p.kind === 'project' ? '项目经历' : (e ? '评分 ' + e.score : '未评分');
      var cls = p.kind === 'tech' ? (e ? (e.score >= 7 ? 'known' : e.score >= 4 ? 'fuzzy' : 'unknown') : 'none') : 'known';
      return '<div class="mock-result-row"><span class="grade-pill ' + cls + '">' + gt + '</span>' +
        '<div style="flex:1"><a' + (p.qid ? ' href="#/q/' + p.qid + '"' : '') + '>' + esc(p.title) + '</a>' +
        (e ? '<div style="font-size:12px;color:var(--text-2);margin-top:2px">' + esc(e.comment) +
          (e.suggestion ? ' · 建议：' + esc(e.suggestion) : '') + '</div>' : '') +
        (userAns ? '<div style="font-size:12px;color:var(--text-3);margin-top:2px">你的回答：' + esc(userAns.slice(0, 80)) + (userAns.length > 80 ? '…' : '') + '</div>' : '') +
        '</div></div>';
    }).join('');

    document.getElementById('app').innerHTML = shell(
      '<div class="card"><h2 style="text-align:center;margin-bottom:4px">面试报告</h2>' +
      '<div style="text-align:center;color:var(--text-2);font-size:13px">' + esc(aiMock.position) + ' · ' + aiMock.plan.length + ' 题 · 用时 ' + fmtTime(aiMock.elapsed) + '</div>' +
      '<div class="mock-summary"><div class="ms"><div class="n">' + avg + '</div><div class="t">技术题均分(10分制)</div></div>' +
      '<div class="ms"><div class="n">' + scored.length + '</div><div class="t">已评分</div></div>' +
      '<div class="ms"><div class="n">' + (techItems.length - scored.length) + '</div><div class="t">未评分</div></div></div>' +
      '<div id="aiOverall" style="text-align:center;color:var(--text-3);font-size:13px;margin-bottom:16px">正在生成总体评价…</div>' +
      '<div style="display:flex;gap:10px;justify-content:center;margin-bottom:20px;flex-wrap:wrap">' +
      '<button class="btn primary" id="btnAgain">再来一轮</button>' +
      '<button class="btn ghost" onclick="location.hash=\'#/\'">回首页</button></div>' +
      '<div class="section-title">逐题回顾</div>' + rows + '</div>', '#/mock');

    document.getElementById('btnAgain').onclick = function () { aiMock = null; nav('#/mock'); };

    // 异步生成总评
    var transcript = aiMock.msgs.map(function (m) { return (m.role === 'ai' ? '面试官' : '候选人') + '：' + m.text; }).join('\n').slice(0, 6000);
    callLLM([
      { role: 'system', content: '你是技术面试评估专家。根据下面的面试记录，用中文输出JSON：{"overall":"2-3句总体评价","strengths":["优点1","优点2"],"improvements":["改进点1","改进点2"]}。面试岗位：' + aiMock.position },
      { role: 'user', content: transcript }
    ]).then(function (raw) {
      var d = parseLLMJson(raw);
      var el = document.getElementById('aiOverall');
      if (!el) return;
      if (d) {
        el.style.color = 'var(--text-2)';
        el.innerHTML = '<b>总评：</b>' + esc(d.overall || '') +
          (d.strengths && d.strengths.length ? '<br><b>亮点：</b>' + esc(d.strengths.join('；')) : '') +
          (d.improvements && d.improvements.length ? '<br><b>待改进：</b>' + esc(d.improvements.join('；')) : '');
        el.style.textAlign = 'left';
        el.style.maxWidth = '640px';
        el.style.margin = '0 auto 16px';
      } else el.textContent = '';
    }).catch(function () { var el = document.getElementById('aiOverall'); if (el) el.textContent = ''; });
  }

  // ============ 启动 ============
  loadData().then(function () {
    window.addEventListener('hashchange', route);
    route();
  });
})();
