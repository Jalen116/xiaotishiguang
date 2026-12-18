/* 肖题拾光 - 应用核心 */
(function () {
  'use strict';

  const DB = window.XSDB;
  const P = window.XS.parser;
  const App = window.XS.App = {};
  const S = App.state = {
    ready: false,
    settings: null,
    bankList: [],
    folders: [],
    bankFilter: '',
    bank: null,
    qmap: {},
    progress: null,
    currentBankId: null,
    route: 'home',
    session: null,
    exam: null,
    papers: null,
    examViewSet: null
  };

  const DEFAULT_SETTINGS = {
    theme: 'auto',
    fontScale: 'm',
    autoExplain: true,
    wrongAutoAdd: true,
    removeWrongOnCorrect: false,
    showType: true,
    memorizeOrder: 'seq',
    memorizeAsk: true,
    currentBank: null,
    explanationsPatch: 0
  };

  const AppViews = App.views = {};
  const Actions = App.actions = {};

  /* ========================= 工具 ========================= */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  const JUDGE_YES_RE = /^(正确|对|是|√|✓|✔|T|TRUE|YES)$/i;
  const JUDGE_NO_RE = /^(错误|错|否|×|✗|✘|F|FALSE|NO)$/i;

  // 判断题统一按“正确 / 错误”两种选择展示，底层仍使用题库原来的选项 key
  function judgeMeta(q) {
    const opts = (q && q.options) || [];
    let yes = null;
    let no = null;
    opts.forEach(function (o) {
      const t = String(o.text || '').trim().replace(/[。．.、]$/, '');
      if (!yes && JUDGE_YES_RE.test(t)) yes = o;
      if (!no && JUDGE_NO_RE.test(t)) no = o;
    });
    if (!yes && !no && opts.length) {
      yes = opts[0] || null;
      no = opts[1] || null;
    } else if (!yes) {
      yes = opts.find(function (o) { return o !== no; }) || null;
    } else if (!no) {
      no = opts.find(function (o) { return o !== yes; }) || null;
    }
    return {
      yes: yes,
      no: no,
      yesKey: yes ? yes.key : '',
      noKey: no ? no.key : '',
      yesText: '正确',
      noText: '错误'
    };
  }

  function judgeLabel(q, key) {
    const m = judgeMeta(q);
    if (key === m.yesKey) return '正确';
    if (key === m.noKey) return '错误';
    return key;
  }

  function dayKey(d) {
    d = d || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  }

  function fmtDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function pct(a, b) {
    if (!b) return 0;
    return Math.round((a / b) * 100);
  }

  const BANK_TYPE_ORDER = ['single', 'multiple', 'judge', 'fill', 'short'];
  const BANK_TYPE_SHORT = { single: '单选', multiple: '多选', judge: '判断', fill: '填空', short: '简答' };

  function countTypes(questions) {
    const types = {};
    (questions || []).forEach(function (q) { types[q.type] = (types[q.type] || 0) + 1; });
    return types;
  }

  function sameTypeCounts(a, b) {
    a = a || {};
    b = b || {};
    for (let i = 0; i < BANK_TYPE_ORDER.length; i++) {
      const t = BANK_TYPE_ORDER[i];
      if ((a[t] || 0) !== (b[t] || 0)) return false;
    }
    return true;
  }

  function bankTypeChips(types) {
    if (!types) return '';
    return BANK_TYPE_ORDER.filter(function (t) { return types[t]; }).map(function (t) {
      return '<span class="bank-type t-' + t + '">' + BANK_TYPE_SHORT[t] + ' ' + types[t] + '</span>';
    }).join('');
  }

  function bankIsMixed(types) {
    return ['single', 'multiple', 'judge'].filter(function (t) { return types && types[t]; }).length >= 2;
  }

  function getFolder(id) {
    if (!id) return null;
    return (S.folders || []).find(function (f) { return f.id === id; }) || null;
  }

  function folderName(id) {
    const f = getFolder(id);
    return f ? f.name : '';
  }

  function folderSelectOptions(selected, unfiledText) {
    let html = '<option value=""' + (!selected ? ' selected' : '') + '>' + (unfiledText || '未分类') + '</option>';
    (S.folders || []).forEach(function (f) {
      html += '<option value="' + f.id + '"' + (selected === f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>';
    });
    return html;
  }

  function sumDays(days, field) {
    let n = 0;
    Object.keys(days || {}).forEach(function (k) {
      n += Number((days[k] && days[k][field]) || 0);
    });
    return n;
  }

  function streak(days) {
    let n = 0;
    const d = new Date();
    if (!days[dayKey(d)]) d.setDate(d.getDate() - 1);
    while (days[dayKey(d)]) {
      n++;
      d.setDate(d.getDate() - 1);
      if (n > 3650) break;
    }
    return n;
  }

  function download(filename, text, type) {
    const blob = new Blob([text], { type: type || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  let toastTimer = null;
  function toast(msg, ms) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2400);
  }

  let loadingEl = null;
  function showLoading(text, withBar, opts) {
    opts = opts || {};
    const el = document.getElementById('loading');
    if (!el) return;
    loadingEl = el;
    el.classList.remove('hidden');
    el.querySelector('.loading-text').textContent = text || '正在处理…';
    const bar = el.querySelector('.loading-bar');
    bar.classList.toggle('hidden', !withBar);
    bar.querySelector('i').style.width = '0%';
    const detail = el.querySelector('.loading-detail');
    if (detail) {
      detail.textContent = opts.detail || '';
      detail.classList.toggle('hidden', !opts.detail);
    }
    const cancelBtn = el.querySelector('.loading-cancel');
    if (cancelBtn) {
      if (typeof opts.onCancel === 'function') {
        cancelBtn.textContent = opts.cancelText || '取消';
        cancelBtn.classList.remove('hidden');
        cancelBtn.onclick = function () { opts.onCancel(); };
      } else {
        cancelBtn.classList.add('hidden');
        cancelBtn.onclick = null;
      }
    }
  }
  function setLoading(text, percent, detail) {
    if (!loadingEl) return;
    if (text != null) loadingEl.querySelector('.loading-text').textContent = text;
    if (percent != null) {
      const bar = loadingEl.querySelector('.loading-bar');
      bar.classList.remove('hidden');
      bar.querySelector('i').style.width = Math.max(2, Math.min(100, percent)) + '%';
    }
    if (detail != null) {
      const el = loadingEl.querySelector('.loading-detail');
      if (el) {
        el.textContent = detail;
        el.classList.toggle('hidden', !detail);
      }
    }
  }
  function hideLoading() {
    if (loadingEl) {
      loadingEl.classList.add('hidden');
      const cancelBtn = loadingEl.querySelector('.loading-cancel');
      if (cancelBtn) cancelBtn.onclick = null;
    }
    loadingEl = null;
  }

  function openModal(html, opts) {
    opts = opts || {};
    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-mask" data-mask="1"><div class="modal" role="dialog" aria-modal="true">' +
      '<div class="sheet-grab"></div>' + html + '</div></div>';
    if (opts.className) {
      const modal = root.querySelector('.modal');
      if (modal) modal.className += ' ' + opts.className;
    }
    root.dataset.locked = opts.dismissible === false ? '1' : '';
    document.body.style.overflow = 'hidden';
    const mask = root.querySelector('.modal-mask');
    mask.addEventListener('click', function (e) {
      if (e.target === mask && opts.dismissible !== false) closeModal();
    });
    root.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', closeModal);
    });
    return root.querySelector('.modal');
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.innerHTML = '';
    root.dataset.locked = '';
    document.body.style.overflow = '';
  }
  App.openModal = openModal;
  App.closeModal = closeModal;
  App.confirmModal = confirmModal;

  function confirmModal(opts, onConfirm) {
    const danger = opts.danger;
    openModal(
      '<h3>' + esc(opts.title) + '</h3>' +
      '<p class="modal-sub">' + (opts.html || esc(opts.message || '')) + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn ghost" data-close>取消</button>' +
      '<button class="btn ' + (danger ? 'danger' : 'primary') + '" id="modal-confirm">' + esc(opts.confirmText || '确定') + '</button>' +
      '</div>',
      { dismissible: true }
    );
    document.getElementById('modal-confirm').addEventListener('click', function () {
      closeModal();
      onConfirm();
    });
  }

  /* ========================= 设置 / 外观 ========================= */

  function applyAppearance() {
    const st = S.settings || DEFAULT_SETTINGS;
    const dark = st.theme === 'dark' || (st.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const fs = st.fontScale === 's' ? '16px' : st.fontScale === 'l' ? '21px' : '18px';
    document.documentElement.style.setProperty('--q-font', fs);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0d1220' : '#245ee8');
  }

  let settingsTimer = null;
  function saveSettings() {
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(function () {
      DB.set('settings', S.settings).catch(function () {});
    }, 120);
  }

  async function saveSettingsNow() {
    clearTimeout(settingsTimer);
    await DB.set('settings', S.settings);
  }

  /* ========================= 数据 ========================= */

  function emptyProgress(bankId) {
    return {
      bankId: bankId,
      answered: {},
      attempts: {},
      notes: {},
      wrong: {},
      favs: {},
      lastIndex: 0,
      memorizeIndex: 0,
      memorizeGroupIndex: 0,
      days: {}
    };
  }

  // 兼容旧数据：补齐新增字段；旧答题记录视为至少做过 1 次
  function normalizeProgress(p, bankId) {
    if (!p || typeof p !== 'object') p = emptyProgress(bankId);
    if (!p.bankId) p.bankId = bankId;
    if (!p.answered) p.answered = {};
    if (!p.wrong) p.wrong = {};
    if (!p.favs) p.favs = {};
    if (!p.days) p.days = {};
    if (!p.notes) p.notes = {};
    if (!p.attempts) p.attempts = {};
    if (typeof p.memorizeIndex !== 'number') p.memorizeIndex = 0;
    if (typeof p.memorizeGroupIndex !== 'number') p.memorizeGroupIndex = 0;
    Object.keys(p.answered).forEach(function (id) {
      if (p.attempts[id]) return;
      const a = p.answered[id] || {};
      p.attempts[id] = { n: 1, ok: a.ok ? 1 : 0, lastAt: a.at || 0 };
    });
    return p;
  }

  let progressTimer = null;
  function saveProgress(now) {
    if (!S.bank || !S.progress) return Promise.resolve();
    const data = S.progress;
    clearTimeout(progressTimer);
    if (now) return DB.set('progress:' + data.bankId, data).catch(function () {});
    progressTimer = setTimeout(function () {
      DB.set('progress:' + data.bankId, data).catch(function () {});
    }, 260);
  }

  async function loadBank(id) {
    if (!id) {
      S.bank = null;
      S.qmap = {};
      S.progress = null;
      S.currentBankId = null;
      S.exam = null;
      S.papers = null;
      S.examViewSet = null;
      return;
    }
    const bank = await DB.get('bank:' + id);
    if (!bank || !bank.questions || !bank.questions.length) {
      S.bankList = S.bankList.filter(function (b) { return b.id !== id; });
      await DB.set('bankList', S.bankList);
      S.bank = null;
      S.qmap = {};
      S.progress = null;
      S.currentBankId = null;
      S.exam = null;
      S.papers = null;
      S.examViewSet = null;
      return;
    }
    // 旧题库修复：答案只有“正确 / 错误”的填空题，改为判断题；顺便同步题型统计
    const judgeFixed = window.XS.parser ? window.XS.parser.repairJudgeQuestions(bank.questions) : 0;
    const types = countTypes(bank.questions);
    const typesChanged = !sameTypeCounts(bank.types, types);
    const listItem = S.bankList.find(function (b) { return b.id === id; });
    if (judgeFixed || typesChanged || (listItem && !sameTypeCounts(listItem.types, types))) {
      bank.types = types;
      if (listItem) listItem.types = types;
      try {
        if (judgeFixed || typesChanged) await DB.set('bank:' + id, bank);
        await DB.set('bankList', S.bankList);
      } catch (e) {}
    }
    S.bank = bank;
    S.currentBankId = bank.id;
    S.qmap = {};
    bank.questions.forEach(function (q) { S.qmap[q.id] = q; });
    S.progress = normalizeProgress(await DB.get('progress:' + bank.id), bank.id);
    const exam = await DB.get('exam:' + bank.id);
    S.exam = exam && exam.bankId === bank.id ? exam : null;
    const papers = await DB.get('papers:' + bank.id);
    S.papers = papers && papers.bankId === bank.id ? papers : null;
    S.examViewSet = null;
    /* 旧版本生成的试卷可能在不同套之间重复了较多题，载入时自动整理一遍 */
    if (S.papers && typeof App.repairPapers === 'function') {
      try { await App.repairPapers(); } catch (e) { /* ignore */ }
    }
  }

  async function setCurrentBank(id) {
    S.settings.currentBank = id;
    await saveSettingsNow();
    await loadBank(id);
    S.session = null;
    render();
  }

  async function saveBank() {
    if (!S.bank) return;
    await DB.set('bank:' + S.bank.id, S.bank);
  }

  async function addBank(name, questions, extra, opts) {
    const now = Date.now();
    const id = 'b_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
    if (window.XS.parser) window.XS.parser.repairJudgeQuestions(questions);
    const baseName = name || '导入题库';
    let finalName = baseName;
    let suffix = 1;
    while (S.bankList.some(function (b) { return b.name === finalName; })) {
      suffix++;
      finalName = baseName + ' (' + suffix + ')';
    }
    const bank = Object.assign({
      id: id,
      name: finalName,
      createdAt: now,
      count: questions.length,
      questions: questions.map(function (q, i) {
        return Object.assign({}, q, { id: 'q' + (i + 1) });
      })
    }, extra || {});
    bank.types = countTypes(bank.questions);
    await DB.set('bank:' + id, bank);
    const item = {
      id: id, name: bank.name, count: bank.count, createdAt: now,
      source: bank.source || '',
      fileName: bank.fileName || '',
      folder: bank.folder || '',
      types: bank.types
    };
    S.bankList.unshift(item);
    await DB.set('bankList', S.bankList);
    if (!opts || opts.noSwitch !== true) {
      S.settings.currentBank = id;
      await saveSettingsNow();
      await loadBank(id);
    }
    return bank;
  }

  // 把多个题库合并成一个综合题库；题目、做题记录、错题、收藏和笔记一起迁移
  async function mergeBanks(ids, name) {
    const now = Date.now();
    const newId = 'b_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
    const questions = [];
    const progress = emptyProgress(newId);
    const usedIds = {};
    const mergedNames = [];

    function copyVal(v) {
      return (v && typeof v === 'object') ? Object.assign({}, v) : v;
    }

    for (let i = 0; i < ids.length; i++) {
      const oldId = ids[i];
      const bank = await DB.get('bank:' + oldId);
      if (!bank || !bank.questions || !bank.questions.length) continue;
      mergedNames.push(bank.name || '未命名题库');
      const src = normalizeProgress(await DB.get('progress:' + oldId), oldId);

      bank.questions.forEach(function (q, j) {
        const oldQid = q.id || ('q' + (j + 1));
        let newQid = oldId + '__' + oldQid;
        let n = 1;
        while (usedIds[newQid]) newQid = oldId + '__' + oldQid + '_' + (++n);
        usedIds[newQid] = true;

        questions.push(Object.assign({}, q, { id: newQid }));
        ['answered', 'attempts', 'notes', 'wrong', 'favs'].forEach(function (field) {
          if (src[field] && src[field][oldQid] != null) {
            progress[field][newQid] = copyVal(src[field][oldQid]);
          }
        });
      });

      Object.keys(src.days || {}).forEach(function (day) {
        const d = src.days[day] || {};
        if (!progress.days[day]) progress.days[day] = { n: 0, ok: 0 };
        progress.days[day].n += Number(d.n) || 0;
        progress.days[day].ok += Number(d.ok) || 0;
      });
    }

    if (!questions.length) throw new Error('选中的题库没有题目');
    if (mergedNames.length < 2) throw new Error('至少需要 2 个有效题库');

    const types = {};
    questions.forEach(function (q) { types[q.type] = (types[q.type] || 0) + 1; });
    const firstItem = S.bankList.find(function (b) { return b.id === ids[0]; });
    const mergedFolder = firstItem ? (firstItem.folder || '') : '';
    const bank = {
      id: newId,
      name: name || '综合题库',
      createdAt: now,
      count: questions.length,
      questions: questions,
      source: '由 ' + mergedNames.length + ' 个题库合并',
      folder: mergedFolder,
      types: types
    };
    await DB.set('bank:' + newId, bank);
    await DB.set('progress:' + newId, progress);

    S.bankList.unshift({
      id: newId, name: bank.name, count: bank.count, createdAt: now,
      source: bank.source, folder: mergedFolder, types: types
    });
    await DB.set('bankList', S.bankList);
    S.settings.currentBank = newId;
    await saveSettingsNow();
    await loadBank(newId);
    S.session = null;
    if (location.hash === '#/practice' || location.hash === '#/memorize') location.hash = '#/home';
    render();
    return bank;
  }

  /* ========================= 路由 / 渲染 ========================= */

  function currentRoute() {
    const h = (location.hash || '').replace(/^#\/?/, '');
    const name = h.split('?')[0];
    return name || 'home';
  }

  function routeQuery() {
    const h = (location.hash || '').replace(/^#\/?/, '');
    return h.indexOf('?') >= 0 ? h.split('?').slice(1).join('?') : '';
  }

  let lastRoute = '';
  function route() {
    // 路由切换时先关闭弹窗，避免弹窗停留在新页面上无法关闭
    closeModal();
    let name = currentRoute();
    if (!AppViews[name]) name = 'home';
    if (name === 'exam-result') {
      const m = /(?:^|&)set=(\d+)/.exec(routeQuery());
      if (m) S.examViewSet = parseInt(m[1], 10);
    }
    if ((name === 'practice' || name === 'memorize') && !S.session) {
      name = 'home';
      if (location.hash !== '#/home') history.replaceState(null, '', '#/home');
    }
    // 考试进行中：禁止离开考试页面（浏览器后退、手输地址都会拉回）
    if (S.exam && S.exam.status === 'running' && name !== 'exam-run') {
      name = 'exam-run';
      if (location.hash !== '#/exam-run') history.replaceState(null, '', '#/exam-run');
    }
    if (name === 'exam-run' && (!S.exam || S.exam.status !== 'running')) {
      name = (S.exam && S.exam.status === 'submitted') ? 'exam-result' : 'exam';
      if (location.hash !== '#/' + name) history.replaceState(null, '', '#/' + name);
    }
    if (name === 'exam-result' && !S.exam) {
      const hasSet = !!(S.papers && S.examViewSet && S.papers.sets.some(function (s) {
        return s.no === S.examViewSet && s.exam && s.exam.result;
      }));
      if (!hasSet) {
        name = 'exam';
        if (location.hash !== '#/exam') history.replaceState(null, '', '#/exam');
      }
    }
    S.route = name;
    render();
    if (name !== lastRoute) {
      window.scrollTo(0, 0);
      lastRoute = name;
    }
    updateTabbar();
    document.body.classList.toggle('in-practice', name === 'practice' || name === 'memorize' || name === 'exam-run');
  }

  function render() {
    const app = document.getElementById('app');
    const view = AppViews[S.route] || AppViews.home;
    app.innerHTML = view();
    const top = app.querySelector('.topbar');
    if (top) top.classList.toggle('scrolled', window.scrollY > 6);
    if (S.route === 'practice' || S.route === 'memorize' || S.route === 'exam-run') {
      document.body.classList.add('in-practice');
    } else {
      document.body.classList.remove('in-practice');
    }
    if (typeof App.afterRender === 'function') App.afterRender();
  }

  function updateTabbar() {
    const map = { home: 'home', banks: 'banks', stats: 'stats', settings: 'settings', wrong: 'home', fav: 'home', notes: 'home', guess: 'home', import: 'banks', exam: 'home', 'exam-run': 'home', 'exam-result': 'home' };
    const active = map[S.route] || '';
    document.querySelectorAll('#tabbar a').forEach(function (a) {
      a.classList.toggle('active', a.dataset.tab === active);
    });
  }

  function go(hash) { location.hash = hash; }

  function topbar(rightHtml) {
    const nav = [
      ['home', '首页', '#/home'],
      ['banks', '题库', '#/banks'],
      ['stats', '统计', '#/stats'],
      ['settings', '我的', '#/settings']
    ];
    const navHtml = nav.map(function (n) {
      const active = S.route === n[0] || (n[0] === 'home' && (S.route === 'wrong' || S.route === 'fav' || S.route === 'notes' || S.route === 'guess' || S.route === 'exam' || S.route === 'exam-run' || S.route === 'exam-result'));
      return '<a href="' + n[2] + '" class="' + (active ? 'active' : '') + '">' + n[1] + '</a>';
    }).join('');
    return '<header class="topbar">' +
      '<a class="brand" href="#/home"><img class="brand-mark" src="icons/brand-mark.png?v=65" alt=""><span>肖题拾光<small>XIAO TI SHI GUANG</small></span></a>' +
      '<nav class="desk-nav">' + navHtml + '</nav>' +
      '<span class="spacer"></span>' + (rightHtml || '') +
      '</header>';
  }

  // 二级页面顶栏：左上角默认返回首页，可指定返回目标
  function subhead(title, subtitle, backHref) {
    const href = backHref || '#/home';
    return '<div class="p-head subhead">' +
      '<button class="icon-btn" data-act="go" data-href="' + href + '" aria-label="返回"><svg class="ico"><use href="#i-back"></use></svg></button>' +
      '<div class="grow"><div class="title">' + title + '</div>' +
      (subtitle ? '<div class="sub">' + subtitle + '</div>' : '') +
      '</div></div>';
  }

  /* ========================= 首页 ========================= */

  AppViews.home = function () {
    const bank = S.bank;
    const progress = S.progress || emptyProgress('');
    const total = bank ? bank.questions.length : 0;
    const answered = Object.keys(progress.answered).length;
    const wrong = Object.keys(progress.wrong).length;
    const favs = Object.keys(progress.favs).length;
    const noteCount = Object.keys(progress.notes || {}).length;
    const attempts = sumDays(progress.days, 'n');
    const ok = sumDays(progress.days, 'ok');
    const today = progress.days[dayKey()] || { n: 0, ok: 0 };
    const acc = pct(ok, attempts);
    const coverage = pct(answered, total);
    const last = progress.lastIndex || 0;
    const hasBank = !!bank;
    const switched = hasBank && Math.min(last, Math.max(total - 1, 0)) > 0;

    const hero = hasBank ? (
      '<section class="hero">' +
      '<div class="hero-label">当前题库</div>' +
      '<h1>' + esc(bank.name) + '</h1>' +
      '<div class="hero-meta"><span>' + total + ' 道题</span><span>已练 ' + answered + ' 道</span><span>正确率 ' + acc + '%</span></div>' +
      '<div class="hero-progress"><div class="hero-bar"><i style="width:' + coverage + '%"></i></div></div>' +
      '<div class="hero-foot"><span>' + (coverage === 0 ? '从第一题开始吧' : '题库覆盖 ' + coverage + '%') + '</span>' +
      '<button class="hero-btn" data-act="start" data-mode="seq">' + (switched ? '继续刷题' : '开始刷题') + '</button></div>' +
      '</section>'
    ) : (
      '<section class="hero"><div class="hero-empty">' +
      '<div class="hero-label">肖题拾光</div>' +
      '<h1>导入题库，开始高效刷题</h1>' +
      '<p>支持 Excel / Word / PDF / TXT / JSON，自动整理题目与详细解析</p>' +
      '<div class="row" style="flex-wrap:wrap">' +
      '<button class="hero-btn" data-act="goImport">导入题库</button>' +
      '<button class="hero-btn ghost" data-act="loadSample">先体验示例</button>' +
      '</div></div></section>'
    );

    const actions = [
      ['start', 'seq', 'book', '', '顺序练习', '答题模式 · 按题号攻克'],
      ['start', 'random', 'shuffle', 'violet', '随机练习', '次数少的优先 · 同次数随机'],
      ['start', 'memorize', 'eye', 'green', '背题模式', '顺序背题 / 同答案分组'],
      ['go', '', 'target', 'blue', '模拟考试', !hasBank ? '限时全真模拟' : (S.exam && S.exam.result ? '上次 ' + (Math.round(S.exam.result.score * 10) / 10) + ' 分' : '限时全真模拟 · 按题型计分'), '#/exam', 0],
      ['go', '', 'x-circle', 'red', '错题本', hasBank ? (wrong ? wrong + ' 道待复习' : '暂无错题') : '自动收集错题', '#/wrong', wrong],
      ['go', '', 'star', 'yellow', '我的收藏', hasBank ? (favs ? favs + ' 道已收藏' : '收藏重点题目') : '收藏重点题目', '#/fav', 0],
      ['go', '', 'edit', 'violet', '我的笔记', hasBank ? (noteCount ? '已记 ' + noteCount + ' 条' : '记录思路与感想') : '记录思路与感想', '#/notes', 0],
      ['go', '', 'dice', 'orange', '蒙题分析', '选项频次与蒙题规律', '#/guess']
    ];

    const actionHtml = actions.map(function (a) {
      const actAttr = (a[0] === 'start' && a[1] === 'memorize')
        ? 'data-act="memorizeOptions"'
        : a[0] === 'start'
        ? 'data-act="start" data-mode="' + a[1] + '"'
        : 'data-act="go" data-href="' + a[6] + '"';
      return '<button class="action ' + a[3] + '" ' + actAttr + '>' +
        (a[8] ? '<span class="badge">' + (a[8] > 999 ? '999+' : a[8]) + '</span>' : '') +
        '<span class="action-ico"><svg class="ico"><use href="#i-' + a[2] + '"></use></svg></span>' +
        '<b>' + a[4] + '</b><small>' + a[5] + '</small></button>';
    }).join('');

    const continueHtml = hasBank && switched ? (
      '<div class="continue-card" data-act="start" data-mode="seq">' +
      '<span class="continue-ico"><svg class="ico"><use href="#i-play"></use></svg></span>' +
      '<div class="grow"><b>继续上次练习</b><small>上次做到第 ' + Math.min(last + 1, total) + ' 题，共 ' + total + ' 题</small></div>' +
      '<svg class="ico arrow"><use href="#i-right"></use></svg></div>'
    ) : '';

    const mini = '<div class="mini-stats">' +
      '<div class="mini-stat"><small>累计做题</small><b>' + fmtNum(attempts) + '<em>次</em></b></div>' +
      '<div class="mini-stat"><small>今日做题</small><b>' + fmtNum(today.n) + '<em>次</em></b></div>' +
      '<div class="mini-stat"><small>正确率</small><b>' + acc + '<em>%</em></b></div>' +
      '<div class="mini-stat"><small>连续学习</small><b>' + streak(progress.days) + '<em>天</em></b></div>' +
      '</div>';

    const headerRight = hasBank
      ? '<button class="icon-btn" data-act="switchBank" aria-label="切换题库"><svg class="ico"><use href="#i-layers"></use></svg></button>'
      : '<button class="icon-btn" data-act="goImport" aria-label="导入题库"><svg class="ico"><use href="#i-plus"></use></svg></button>';

    return '<div class="page">' + topbar(headerRight) + hero + mini +
      '<div class="actions">' + actionHtml + '</div>' +
      continueHtml +
      '<p class="center muted" style="font-size:11.5px;margin-top:22px">题库与学习记录仅保存在本机 · 可导出备份</p>' +
      '</div>';
  };

  /* ========================= 题库管理 ========================= */

  AppViews.banks = function () {
    const list = S.bankList;
    const hasFolders = (S.folders || []).length > 0;
    let filter = S.bankFilter || '';
    if (filter && filter !== '__none__' && !getFolder(filter)) filter = '';
    S.bankFilter = filter;

    function folderCount(id) {
      return list.filter(function (b) { return (b.folder || '') === id; }).length;
    }

    function bankItemHtml(b) {
      const active = b.id === S.currentBankId;
      const mixed = bankIsMixed(b.types);
      const chips = bankTypeChips(b.types);
      return '<div class="bank-item ' + (active ? 'active' : '') + '">' +
        '<div class="bank-badge">' + esc((b.name || '题').slice(0, 1)) + '</div>' +
        '<div class="bank-info" data-act="useBank" data-id="' + b.id + '" style="cursor:pointer">' +
        '<b>' + esc(b.name) + (active ? ' <span class="chip" style="font-size:10px;padding:1px 7px;vertical-align:2px">当前</span>' : '') +
        (mixed ? ' <span class="bank-kind">综合</span>' : '') + '</b>' +
        '<small><span>' + (b.count || 0) + ' 道题</span><span>' + fmtDate(b.createdAt) + ' 导入</span>' + (b.source ? '<span>' + esc(b.source) + '</span>' : '') + '</small>' +
        (chips ? '<div class="bank-types">' + chips + '</div>' : '') +
        '</div>' +
        '<div class="bank-menu">' +
        '<button class="icon-btn plain" data-act="bankMenu" data-id="' + b.id + '" aria-label="题库操作"><svg class="ico"><use href="#i-more"></use></svg></button>' +
        '</div></div>';
    }

    function groupHtml(id, name, banks, canManage) {
      const isUnfiled = id === '__none__';
      const head = '<div class="folder-head">' +
        '<svg class="ico"><use href="#' + (isUnfiled ? 'i-list' : 'i-folder') + '"></use></svg>' +
        '<b>' + esc(name) + '</b><span class="folder-count">' + banks.length + '</span>' +
        (canManage ? '<span class="folder-actions">' +
          '<button class="icon-btn plain" data-act="renameFolder" data-id="' + id + '" aria-label="重命名文件夹"><svg class="ico"><use href="#i-edit"></use></svg></button>' +
          '<button class="icon-btn plain" data-act="deleteFolder" data-id="' + id + '" aria-label="删除文件夹"><svg class="ico"><use href="#i-trash"></use></svg></button>' +
          '</span>' : '') +
        '</div>';
      return '<div class="folder-group">' + head +
        (banks.length ? '<div class="bank-list">' + banks.map(bankItemHtml).join('') + '</div>'
          : '<div class="empty-folder">这个文件夹还是空的，在题库右侧「⋯」里选择「移动到文件夹」。</div>') +
        '</div>';
    }

    let body = '';
    if (list.length && filter === '__none__') {
      body = groupHtml('__none__', '未分类', list.filter(function (b) { return !b.folder; }), false);
    } else if (list.length && filter) {
      const f = getFolder(filter);
      body = groupHtml(filter, f ? f.name : '文件夹', list.filter(function (b) { return b.folder === filter; }), true);
    } else if (list.length && hasFolders) {
      body = S.folders.map(function (f) {
        return groupHtml(f.id, f.name, list.filter(function (b) { return b.folder === f.id; }), true);
      }).join('');
      const unfiled = list.filter(function (b) { return !b.folder; });
      if (unfiled.length) body += groupHtml('__none__', '未分类', unfiled, false);
    } else if (list.length) {
      body = '<div class="bank-list">' + list.map(bankItemHtml).join('') + '</div>';
    }

    let folderBar = '';
    if (list.length) {
      folderBar = '<div class="folder-bar">' +
        '<button class="folder-chip' + (!filter ? ' active' : '') + '" data-act="setBankFilter" data-id="">全部<span class="folder-count">' + list.length + '</span></button>' +
        (hasFolders ? '<button class="folder-chip' + (filter === '__none__' ? ' active' : '') + '" data-act="setBankFilter" data-id="__none__"><svg class="ico"><use href="#i-list"></use></svg>未分类<span class="folder-count">' + folderCount('') + '</span></button>' : '') +
        S.folders.map(function (f) {
          return '<button class="folder-chip' + (filter === f.id ? ' active' : '') + '" data-act="setBankFilter" data-id="' + f.id + '"><svg class="ico"><use href="#i-folder"></use></svg>' + esc(f.name) + '<span class="folder-count">' + folderCount(f.id) + '</span></button>';
        }).join('') +
        '<button class="folder-chip add" data-act="createFolder"><svg class="ico"><use href="#i-plus"></use></svg>新建文件夹</button>' +
        '</div>';
    }

    return '<div class="page">' + topbar('<button class="icon-btn" data-act="goImport" aria-label="导入题库"><svg class="ico"><use href="#i-plus"></use></svg></button>') +
      '<div class="sec-title" style="margin-top:6px"><span>我的题库</span><span class="muted" style="font-size:12px;font-weight:400">共 ' + list.length + ' 个' + (S.folders.length ? ' · ' + S.folders.length + ' 个文件夹' : '') + '</span></div>' +
      folderBar +
      body +
      (list.length >= 2 ? '<button class="btn soft block" data-act="mergeBanks" style="margin-top:12px"><svg class="ico"><use href="#i-layers"></use></svg>合并题库 · 综合考试</button>' : '') +
      '<div class="import-entry-grid">' +
      '<button class="card import-entry" data-act="goImport">' +
      '<span class="action-ico" style="width:40px;height:40px;border-radius:12px;background:var(--primary-soft);color:var(--primary);display:grid;place-items:center"><svg class="ico"><use href="#i-upload"></use></svg></span>' +
      '<span style="text-align:left"><b style="display:block;font-size:14px">导入新题库</b><small class="muted" style="font-size:12px">Excel、Word、PDF、TXT、JSON</small></span>' +
      '<svg class="ico" style="margin-left:auto;color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '<button class="card import-entry" data-act="batchImport">' +
      '<span class="action-ico" style="width:40px;height:40px;border-radius:12px;background:var(--green-soft);color:var(--green);display:grid;place-items:center"><svg class="ico"><use href="#i-layers"></use></svg></span>' +
      '<span style="text-align:left"><b style="display:block;font-size:14px">批量导入题库</b><small class="muted" style="font-size:12px">一次选择多个文件，每个文件生成一个题库</small></span>' +
      '<svg class="ico" style="margin-left:auto;color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '</div>' +
      '<p class="muted" style="font-size:11.5px;line-height:1.8;margin:16px 4px">提示：删除题库会同时清除该题库的答题记录、错题和收藏，操作不可恢复。</p>' +
      '</div>';
  };

  /* ========================= 统计 ========================= */

  AppViews.stats = function () {
    const bank = S.bank;
    if (!bank) {
      return '<div class="page">' + topbar() +
        '<div class="sec-title" style="margin-top:6px"><span>学习统计</span></div>' +
        '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-chart"></use></svg></div><h3>还没有学习数据</h3><p>导入题库并开始刷题后，这里会显示你的正确率、学习趋势和掌握情况。</p><button class="btn primary" data-act="goImport">导入题库</button></div></div>';
    }
    const p = S.progress || emptyProgress('');
    const total = bank.questions.length;
    const answered = Object.keys(p.answered).length;
    const wrong = Object.keys(p.wrong).length;
    const favs = Object.keys(p.favs).length;
    const attempts = sumDays(p.days, 'n');
    const ok = sumDays(p.days, 'ok');
    const today = p.days[dayKey()] || { n: 0, ok: 0 };
    const acc = pct(ok, attempts);
    const coverage = pct(answered, total);
    const st = streak(p.days);

    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const k = dayKey(d);
      days.push({ key: k, label: (d.getMonth() + 1) + '/' + d.getDate(), today: i === 0, n: (p.days[k] && p.days[k].n) || 0, ok: (p.days[k] && p.days[k].ok) || 0 });
    }
    const maxN = Math.max.apply(null, days.map(function (d) { return d.n; }).concat([1]));
    const chart = days.map(function (d) {
      const h = d.n ? Math.max(4, Math.round((d.n / maxN) * 100)) : 2;
      return '<div class="chart-col' + (d.today ? ' today' : '') + '">' +
        '<span class="chart-count">' + (d.n || '') + '</span>' +
        '<div class="chart-bar-wrap"><div class="chart-bar" style="height:' + h + '%"></div></div>' +
        '<span class="chart-label">' + (d.today ? '今天' : d.label) + '</span></div>';
    }).join('');

    const typeNames = { single: '单选', multiple: '多选', judge: '判断', fill: '填空', short: '简答' };
    const ts = {};
    Object.keys(p.answered).forEach(function (id) {
      const q = S.qmap[id];
      if (!q) return;
      const t = q.type || 'single';
      if (!ts[t]) ts[t] = { n: 0, ok: 0 };
      ts[t].n++;
      if (p.answered[id].ok) ts[t].ok++;
    });
    const typeRows = Object.keys(ts).map(function (t) {
      const r = ts[t];
      const a = pct(r.ok, r.n);
      return '<div class="progress-item"><div class="row"><span>' + (typeNames[t] || t) + '题</span><b>' + r.ok + '/' + r.n + ' · ' + a + '%</b></div>' +
        '<div class="bar"><i style="width:' + a + '%"></i></div></div>';
    }).join('');

    return '<div class="page">' + topbar() +
      '<div class="sec-title" style="margin-top:6px"><span>学习统计</span><span class="muted" style="font-size:12px;font-weight:400">' + esc(bank.name) + '</span></div>' +
      '<div class="stat-hero">' +
      '<div class="ring" style="--p:' + coverage + '"><span>' + coverage + '%</span></div>' +
      '<div class="stat-hero-info"><b>' + (coverage >= 90 ? '快刷完了，继续保持' : coverage >= 50 ? '已过半，加把劲' : '稳步推进中') + '</b>' +
      '<small>已练 ' + answered + ' / ' + total + ' 题，累计答题 ' + attempts + ' 次</small></div></div>' +
      '<div class="stats-grid" style="margin-top:12px">' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-list"></use></svg>累计做题</small><b>' + fmtNum(attempts) + '<em>次</em></b><div class="delta">答对 ' + fmtNum(ok) + ' 次</div></div>' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-clock"></use></svg>今日做题</small><b>' + fmtNum(today.n) + '<em>次</em></b><div class="delta">今日正确率 ' + pct(today.ok, today.n) + '%</div></div>' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-target"></use></svg>正确率</small><b>' + acc + '<em>%</em></b><div class="delta">共答对 ' + ok + ' 次</div></div>' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-fire"></use></svg>连续学习</small><b>' + st + '<em>天</em></b><div class="delta">' + (st > 0 ? '保持住' : '今天开个头') + '</div></div>' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-x-circle"></use></svg>错题</small><b>' + wrong + '<em>道</em></b><div class="delta">答对可自动移出</div></div>' +
      '<div class="stat-card"><small><svg class="ico"><use href="#i-star"></use></svg>收藏</small><b>' + favs + '<em>道</em></b><div class="delta">重点题目</div></div>' +
      '</div>' +
      '<div class="chart-card"><div class="chart-head"><b>最近 7 天</b><span>答题 ' + days.reduce(function (a, d) { return a + d.n; }, 0) + ' 次</span></div><div class="chart">' + chart + '</div></div>' +
      (typeRows ? '<div class="sec-title"><span>分类正确率</span></div><div class="card" style="padding:16px"><div class="progress-list">' + typeRows + '</div></div>' : '') +
      '<div class="sec-title"><span>题库进度</span><span class="link" data-act="go" data-href="#/banks">题库管理</span></div>' +
      '<div class="card" style="padding:16px"><div class="progress-item"><div class="row"><span>' + esc(bank.name) + '</span><b>' + answered + '/' + total + ' · ' + coverage + '%</b></div>' +
      '<div class="bar"><i style="width:' + coverage + '%"></i></div></div></div>' +
      '<div class="row" style="margin-top:14px;gap:10px"><button class="btn soft grow" data-act="start" data-mode="wrong"><svg class="ico"><use href="#i-x-circle"></use></svg>错题练习</button>' +
      '<button class="btn soft grow" data-act="start" data-mode="fav"><svg class="ico"><use href="#i-star"></use></svg>收藏练习</button></div>' +
      '</div>';
  };

  /* ========================= 笔记 ========================= */

  function fmtNoteTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function filterNotes(q) {
    q = String(q || '').trim().toLowerCase();
    let visible = 0;
    document.querySelectorAll('[data-note-item]').forEach(function (el) {
      const hit = !q || (el.dataset.search || '').indexOf(q) >= 0;
      el.classList.toggle('hidden', !hit);
      if (hit) visible++;
    });
    const empty = document.getElementById('note-empty');
    if (empty) empty.classList.toggle('hidden', visible > 0 || !q);
  }

  AppViews.notes = function () {
    const bank = S.bank;
    const p = S.progress || emptyProgress('');
    const all = Object.keys(p.notes || {}).map(function (id) {
      const q = S.qmap[id];
      const n = p.notes[id];
      if (!q || !n || !n.text) return null;
      return { q: q, n: n };
    }).filter(Boolean).sort(function (a, b) {
      return (b.n.updatedAt || 0) - (a.n.updatedAt || 0);
    });

    const items = all.map(function (it) {
      const q = it.q;
      const n = it.n;
      const search = (q.stem + ' ' + n.text).toLowerCase();
      return '<div class="note-item" data-note-item data-search="' + esc(search) + '">' +
        '<div class="note-item-top"><span class="chip ' + (q.type === 'multiple' ? 'violet' : q.type === 'judge' ? 'orange' : q.type === 'fill' ? 'green' : '') + '">' + (P.TYPE_NAMES[q.type] || '题目') + '</span>' +
        '<span class="note-time">' + fmtNoteTime(n.updatedAt) + '</span></div>' +
        '<div class="note-stem" data-act="openQuestion" data-id="' + q.id + '">' + esc(q.stem) + '</div>' +
        '<div class="note-text">' + esc(n.text) + '</div>' +
        '<div class="note-item-foot">' +
        '<button class="btn sm soft" data-act="openQuestion" data-id="' + q.id + '"><svg class="ico"><use href="#i-play"></use></svg>练习</button>' +
        '<button class="btn sm ghost" data-act="editNote" data-id="' + q.id + '"><svg class="ico"><use href="#i-edit"></use></svg>编辑</button>' +
        '<button class="icon-btn plain" data-act="deleteNote" data-id="' + q.id + '" aria-label="删除笔记"><svg class="ico"><use href="#i-trash"></use></svg></button>' +
        '</div></div>';
    }).join('');

    const body = all.length
      ? '<div class="note-search-wrap"><svg class="ico"><use href="#i-search"></use></svg><input id="note-search" class="note-search" type="search" placeholder="搜索题干或笔记内容…" autocomplete="off"></div>' +
        '<div class="note-list">' + items + '</div>' +
        '<div id="note-empty" class="empty hidden"><div class="empty-ico"><svg class="ico"><use href="#i-search"></use></svg></div><h3>没有匹配的笔记</h3><p>换个关键词试试。</p></div>'
      : '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-edit"></use></svg></div><h3>还没有笔记</h3><p>答题或背题时点击右上角的笔记按钮，记录思路、易错点和感想。笔记会随备份一起保存。</p>' +
        (bank ? '<button class="btn primary" data-act="start" data-mode="seq"><svg class="ico"><use href="#i-play"></use></svg>开始刷题</button>' : '<button class="btn primary" data-act="goImport">导入题库</button>') +
        '</div>';

    return '<div class="page">' + subhead('我的笔记', all.length + ' 条' + (bank ? ' · ' + esc(bank.name) : '')) +
      body + '</div>';
  };

  /* ========================= 设置 ========================= */

  AppViews.settings = function () {
    const st = S.settings || DEFAULT_SETTINGS;
    const themeOpts = [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']];
    const fontOpts = [['s', '小'], ['m', '中'], ['l', '大']];
    const seg = function (name, opts, cur) {
      return '<div class="segment">' + opts.map(function (o) {
        return '<button class="' + (cur === o[0] ? 'active' : '') + '" data-act="setOpt" data-key="' + name + '" data-value="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>';
    };
    const sw = function (key, label, desc, val) {
      return '<label class="settings-row" style="cursor:pointer"><span class="s-ico"><svg class="ico"><use href="#i-' + (key === 'autoExplain' || key === 'memorizeAsk' ? 'eye' : key === 'wrongAutoAdd' ? 'x-circle' : 'refresh') + '"></use></svg></span>' +
        '<span class="s-main"><b>' + label + '</b><small>' + desc + '</small></span>' +
        '<span class="switch"><input type="checkbox" data-act="toggleOpt" data-key="' + key + '" ' + (val ? 'checked' : '') + '><i></i></span></label>';
    };

    return '<div class="page">' + topbar() +
      '<div class="sec-title" style="margin-top:6px"><span>我的</span></div>' +
      '<div class="settings-group">' +
      '<div class="settings-row"><span class="s-ico"><svg class="ico"><use href="#i-moon"></use></svg></span><span class="s-main"><b>外观主题</b><small>深色模式更适合夜间刷题</small></span>' + seg('theme', themeOpts, st.theme) + '</div>' +
      '<div class="settings-row"><span class="s-ico"><svg class="ico"><use href="#i-file"></use></svg></span><span class="s-main"><b>题目字号</b><small>调整题干与选项的显示大小</small></span>' + seg('fontScale', fontOpts, st.fontScale) + '</div>' +
      '<div class="settings-row"><span class="s-ico"><svg class="ico"><use href="#i-list"></use></svg></span><span class="s-main"><b>背题顺序</b><small>顺序按题号；分组把相同正确答案放在一起</small></span>' + seg('memorizeOrder', [['seq', '题库顺序'], ['group', '同答案分组']], st.memorizeOrder || 'seq') + '</div>' +
      '</div>' +
      '<div class="settings-group">' +
      sw('memorizeAsk', '开始背题前询问顺序', '关闭后直接按上面的背题顺序开始', st.memorizeAsk !== false) +
      sw('autoExplain', '答完自动显示解析', '答对答错都立即展开详细解析', st.autoExplain) +
      sw('wrongAutoAdd', '答错自动加入错题本', '方便之后集中复习薄弱题目', st.wrongAutoAdd) +
      sw('removeWrongOnCorrect', '答对后移出错题本', '错题重做正确后自动移除', st.removeWrongOnCorrect) +
      '</div>' +
      (App.aiSettingsRow ? '<div class="settings-group">' + App.aiSettingsRow() + '</div>' : '') +
      '<div class="settings-group">' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;background:transparent" data-act="exportBackup">' +
      '<span class="s-ico"><svg class="ico"><use href="#i-download"></use></svg></span><span class="s-main"><b>导出备份</b><small>导出全部题库与学习记录（JSON）</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;border-top:1px solid var(--line);background:transparent" data-act="importBackup">' +
      '<span class="s-ico"><svg class="ico"><use href="#i-upload"></use></svg></span><span class="s-main"><b>恢复备份</b><small>从备份文件导入题库与记录</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;border-top:1px solid var(--line);background:transparent" data-act="importExplanations">' +
      '<span class="s-ico"><svg class="ico"><use href="#i-book"></use></svg></span><span class="s-main"><b>导入解析文件</b><small>按题干匹配，为现有题库补充答案解析（JSON）</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;border-top:1px solid var(--line);background:transparent" data-act="clearData">' +
      '<span class="s-ico" style="background:var(--red-soft);color:var(--red)"><svg class="ico"><use href="#i-trash"></use></svg></span><span class="s-main"><b style="color:var(--red)">清空全部数据</b><small>删除所有题库、错题与学习记录</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '</div>' +
      '<div class="settings-group">' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;background:transparent" data-act="forceUpdate">' +
      '<span class="s-ico"><svg class="ico"><use href="#i-refresh"></use></svg></span><span class="s-main"><b>检查更新 / 修复页面</b><small>没看到新功能或页面异常时，点这里强制刷新</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;border-top:1px solid var(--line);background:transparent" data-act="clearOcrCache">' +
      '<span class="s-ico"><svg class="ico"><use href="#i-trash"></use></svg></span><span class="s-main"><b>清理 OCR 缓存</b><small>删除扫描 PDF 的识别结果缓存，释放存储空间</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>' +
      '</div>' +
      '<div class="about-card"><img class="brand-mark" src="icons/brand-mark.png?v=65" alt="肖题拾光"><h3>肖题拾光</h3><p>答题 · 背题 · 错题 · 统计<br>数据仅保存在本机，导入题库即可离线使用</p>' +
      '<p style="margin-top:8px;font-size:11px">版本 1.8.7 · 2026-12-18</p></div>' +
      '<p class="center muted" style="font-size:11px;margin-top:14px">题库解析支持 Excel（xlsx / xls / xlsm / xlsb / ods）、Word（docx / doc / docm / dotx / rtf / wps / odt）、PDF、CSV、TXT、JSON，题干后直接写答案也能识别</p>' +
      '</div>';
  };

  /* ========================= 动作 ========================= */

  Actions.go = function (el) {
    closeModal();
    if (!el.dataset.href) return;
    if (location.hash === el.dataset.href) route();
    else location.hash = el.dataset.href;
  };
  Actions.goImport = function () {
    closeModal();
    location.hash = '#/import';
  };
  Actions.switchBank = function () {
    if (!S.bankList.length) { location.hash = '#/import'; return; }
    const items = S.bankList.map(function (b) {
      const active = b.id === S.currentBankId;
      const mixed = bankIsMixed(b.types);
      const chips = bankTypeChips(b.types);
      const fname = b.folder ? folderName(b.folder) : '';
      return '<button class="bank-item ' + (active ? 'active' : '') + '" style="width:100%;text-align:left;cursor:pointer;margin-bottom:8px" data-bank="' + b.id + '">' +
        '<span class="bank-badge">' + esc((b.name || '题').slice(0, 1)) + '</span>' +
        '<span class="bank-info"><b>' + esc(b.name) + (mixed ? ' <span class="bank-kind">综合</span>' : '') + '</b><small><span>' + (b.count || 0) + ' 道题</span>' + (fname ? '<span>' + esc(fname) + '</span>' : '') + (active ? '<span style="color:var(--primary)">当前使用</span>' : '') + '</small>' +
        (chips ? '<span class="bank-types">' + chips + '</span>' : '') + '</span>' +
        (active ? '<svg class="ico" style="color:var(--primary)"><use href="#i-check"></use></svg>' : '') + '</button>';
    }).join('');
    openModal('<h3>切换题库</h3><p class="modal-sub">选择要练习的题库</p>' + items +
      '<button class="btn primary block mt8" data-act="goImport">导入新题库</button>');
    document.querySelectorAll('#modal-root [data-bank]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal();
        setCurrentBank(btn.dataset.bank);
      });
    });
  };

  Actions.setOpt = function (el) {
    const key = el.dataset.key;
    const val = el.dataset.value;
    S.settings[key] = val;
    saveSettings();
    applyAppearance();
    render();
  };

  Actions.toggleOpt = function (el) {
    const key = el.dataset.key;
    S.settings[key] = !!el.checked;
    saveSettings();
    render();
  };

  Actions.useBank = function (el) {
    setCurrentBank(el.dataset.id).then(function () {
      location.hash = '#/home';
      toast('已切换题库');
    });
  };

  Actions.setBankFilter = function (el) {
    S.bankFilter = el.dataset.id || '';
    render();
  };

  Actions.createFolder = function () {
    openModal(
      '<h3>新建文件夹</h3>' +
      '<p class="modal-sub">把题库按科目、章节或来源分类，题库多时更好找。</p>' +
      '<label class="import-name-label">文件夹名称</label>' +
      '<input id="folder-name" class="import-name" type="text" maxlength="30" placeholder="例如：近现代史、英语词汇、期末冲刺">' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="folder-create">创建</button></div>'
    );
    const input = document.getElementById('folder-name');
    const save = async function () {
      const name = (input.value || '').trim();
      if (!name) { toast('请输入文件夹名称'); input.focus(); return; }
      if (S.folders.some(function (f) { return f.name === name; })) {
        toast('已有同名文件夹'); input.focus(); return;
      }
      const id = 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      S.folders.push({ id: id, name: name, createdAt: Date.now() });
      try {
        await DB.set('folders', S.folders);
        closeModal();
        render();
        toast('已创建文件夹「' + name + '」');
      } catch (e) {
        toast('创建失败：' + e.message, 3500);
      }
    };
    document.getElementById('folder-create').addEventListener('click', save);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); });
    setTimeout(function () { input.focus(); }, 30);
  };

  Actions.renameFolder = function (el) {
    const id = el.dataset.id;
    const folder = getFolder(id);
    if (!folder) { toast('文件夹不存在'); return; }
    openModal(
      '<h3>重命名文件夹</h3>' +
      '<p class="modal-sub">已有 ' + S.bankList.filter(function (b) { return b.folder === id; }).length + ' 个题库在这个文件夹里。</p>' +
      '<label class="import-name-label">文件夹名称</label>' +
      '<input id="folder-name" class="import-name" type="text" maxlength="30" value="' + esc(folder.name) + '">' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="folder-save">保存</button></div>'
    );
    const input = document.getElementById('folder-name');
    const save = async function () {
      const name = (input.value || '').trim();
      if (!name) { toast('请输入文件夹名称'); input.focus(); return; }
      if (S.folders.some(function (f) { return f.id !== id && f.name === name; })) {
        toast('已有同名文件夹'); input.focus(); return;
      }
      folder.name = name;
      try {
        await DB.set('folders', S.folders);
        closeModal();
        render();
        toast('已重命名');
      } catch (e) {
        toast('重命名失败：' + e.message, 3500);
      }
    };
    document.getElementById('folder-save').addEventListener('click', save);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); });
    setTimeout(function () { input.focus(); input.select(); }, 30);
  };

  Actions.deleteFolder = function (el) {
    const id = el.dataset.id;
    const folder = getFolder(id);
    if (!folder) { toast('文件夹不存在'); return; }
    const count = S.bankList.filter(function (b) { return b.folder === id; }).length;
    confirmModal({
      title: '删除文件夹',
      message: '确定删除文件夹「' + folder.name + '」吗？' + (count ? '里面的 ' + count + ' 个题库不会被删除，会移回「未分类」。' : '文件夹里没有题库。'),
      confirmText: '删除文件夹',
      danger: true
    }, async function () {
      S.bankList.forEach(function (b) { if (b.folder === id) b.folder = ''; });
      S.folders = S.folders.filter(function (f) { return f.id !== id; });
      if (S.bankFilter === id) S.bankFilter = '';
      try {
        await DB.set('bankList', S.bankList);
        await DB.set('folders', S.folders);
        render();
        toast('文件夹已删除，题库已移回未分类');
      } catch (e) {
        toast('删除失败：' + e.message, 3500);
      }
    });
  };

  function openMoveBank(id) {
    const item = S.bankList.find(function (b) { return b.id === id; });
    if (!item) { toast('题库不存在'); return; }
    if (!S.folders.length) {
      toast('还没有文件夹，先新建一个');
      Actions.createFolder();
      return;
    }
    const current = item.folder || '';
    const items = '<label class="merge-item">' +
      '<input type="radio" name="move-folder" value=""' + (!current ? ' checked' : '') + '>' +
      '<span class="merge-info"><b>未分类</b><small>不放进任何文件夹</small></span></label>' +
      S.folders.map(function (f) {
        return '<label class="merge-item">' +
          '<input type="radio" name="move-folder" value="' + f.id + '"' + (current === f.id ? ' checked' : '') + '>' +
          '<span class="merge-info"><b>' + esc(f.name) + '</b><small>已有 ' + S.bankList.filter(function (b) { return b.folder === f.id; }).length + ' 个题库</small></span></label>';
      }).join('');
    openModal(
      '<h3>移动到文件夹</h3>' +
      '<p class="modal-sub">把「' + esc(item.name) + '」放进哪个文件夹？</p>' +
      '<div class="merge-list">' + items + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="move-folder-confirm">移动</button></div>'
    );
    document.getElementById('move-folder-confirm').addEventListener('click', async function () {
      const picked = document.querySelector('input[name="move-folder"]:checked');
      const folderId = picked ? picked.value : '';
      closeModal();
      item.folder = folderId;
      if (S.bank && S.bank.id === id) S.bank.folder = folderId;
      try {
        const bank = await DB.get('bank:' + id);
        if (bank) { bank.folder = folderId; await DB.set('bank:' + id, bank); }
        await DB.set('bankList', S.bankList);
        render();
        toast(folderId ? '已移动到「' + folderName(folderId) + '」' : '已移回未分类');
      } catch (e) {
        toast('移动失败：' + e.message, 3500);
      }
    });
  }

  Actions.bankMenu = function (el) {
    const id = el.dataset.id;
    const item = S.bankList.find(function (b) { return b.id === id; });
    if (!item) { toast('题库不存在'); return; }
    const fname = item.folder ? folderName(item.folder) : '未分类';
    openModal(
      '<h3>' + esc(item.name) + '</h3>' +
      '<p class="modal-sub">' + (item.count || 0) + ' 道题 · ' + esc(fname) + '</p>' +
      '<div class="sheet-list">' +
      '<button class="sheet-item" data-act="bankMenuAction" data-id="' + id + '" data-op="use"><svg class="ico"><use href="#i-check"></use></svg><span>设为当前题库</span></button>' +
      '<button class="sheet-item" data-act="bankMenuAction" data-id="' + id + '" data-op="move"><svg class="ico"><use href="#i-folder"></use></svg><span>移动到文件夹</span></button>' +
      '<button class="sheet-item" data-act="bankMenuAction" data-id="' + id + '" data-op="rename"><svg class="ico"><use href="#i-edit"></use></svg><span>重命名</span></button>' +
      '<button class="sheet-item" data-act="bankMenuAction" data-id="' + id + '" data-op="export"><svg class="ico"><use href="#i-download"></use></svg><span>导出题库</span></button>' +
      '<button class="sheet-item danger" data-act="bankMenuAction" data-id="' + id + '" data-op="delete"><svg class="ico"><use href="#i-trash"></use></svg><span>删除题库</span></button>' +
      '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button></div>'
    );
  };

  Actions.bankMenuAction = function (el) {
    const id = el.dataset.id;
    const op = el.dataset.op;
    closeModal();
    if (op === 'use') {
      setCurrentBank(id).then(function () {
        location.hash = '#/home';
        toast('已切换题库');
      });
    } else if (op === 'move') {
      openMoveBank(id);
    } else if (op === 'rename') {
      Actions.renameBank({ dataset: { id: id } });
    } else if (op === 'export') {
      Actions.exportBank({ dataset: { id: id } });
    } else if (op === 'delete') {
      Actions.deleteBank({ dataset: { id: id } });
    }
  };

  Actions.renameBank = function (el) {
    const id = el.dataset.id;
    const item = S.bankList.find(function (b) { return b.id === id; });
    if (!item) { toast('题库不存在'); return; }
    openModal(
      '<h3>重命名题库</h3>' +
      '<p class="modal-sub">起一个容易区分的名字，比如「近现代史 · 综合」。</p>' +
      '<label class="import-name-label">题库名称</label>' +
      '<input id="rename-bank-name" class="import-name" type="text" maxlength="40" value="' + esc(item.name || '') + '">' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="rename-bank-save">保存</button></div>'
    );
    const input = document.getElementById('rename-bank-name');
    const save = async function () {
      const name = (input.value || '').trim();
      if (!name) { toast('请输入题库名称'); input.focus(); return; }
      closeModal();
      try {
        const bank = await DB.get('bank:' + id);
        if (bank) {
          bank.name = name;
          await DB.set('bank:' + id, bank);
        }
        item.name = name;
        if (S.bank && S.bank.id === id) S.bank.name = name;
        if (S.exam && S.exam.bankId === id) {
          S.exam.bankName = name;
          await DB.set('exam:' + id, S.exam).catch(function () {});
        }
        if (S.papers && S.papers.bankId === id) {
          S.papers.bankName = name;
          S.papers.sets.forEach(function (s) {
            if (s.exam) s.exam.bankName = name;
          });
          await DB.set('papers:' + id, S.papers).catch(function () {});
        }
        await DB.set('bankList', S.bankList);
        render();
        toast('已重命名');
      } catch (e) {
        toast('重命名失败：' + e.message, 4000);
      }
    };
    document.getElementById('rename-bank-save').addEventListener('click', save);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); });
  };

  Actions.mergeBanks = function () {
    if (S.bankList.length < 2) {
      toast('至少需要 2 个题库才能合并');
      return;
    }
    const items = S.bankList.map(function (b) {
      const mixed = bankIsMixed(b.types);
      const chips = bankTypeChips(b.types);
      return '<label class="merge-item">' +
        '<input type="checkbox" class="merge-pick" value="' + b.id + '" checked>' +
        '<span class="merge-info"><b>' + esc(b.name || '未命名题库') + (mixed ? ' <span class="bank-kind">综合</span>' : '') + '</b>' +
        '<small>' + (b.count || 0) + ' 道题</small>' +
        (chips ? '<span class="bank-types">' + chips + '</span>' : '') + '</span>' +
        '</label>';
    }).join('');
    openModal(
      '<h3>合并题库</h3>' +
      '<p class="modal-sub">勾选要整合的题库，生成一个综合题库；模拟考试就能同时抽取单选、多选和判断题。原题库会保留。</p>' +
      '<label class="import-name-label">新题库名称</label>' +
      '<input id="merge-name" class="import-name" type="text" maxlength="40" value="综合题库">' +
      '<div class="merge-list">' + items + '</div>' +
      '<p class="muted" style="font-size:11.5px;line-height:1.7;margin:0 2px">合并会复制当前题目和学习记录，是一次性快照；之后在原题库里的新练习不会自动同步到综合题库，建议合并后直接在综合题库里练习。</p>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="merge-confirm">开始合并</button></div>'
    );
    const btn = document.getElementById('merge-confirm');
    btn.addEventListener('click', async function () {
      const ids = Array.from(document.querySelectorAll('.merge-pick'))
        .filter(function (x) { return x.checked; })
        .map(function (x) { return x.value; });
      if (ids.length < 2) { toast('请至少选择 2 个题库'); return; }
      const name = (document.getElementById('merge-name').value || '').trim() || '综合题库';
      closeModal();
      showLoading('正在合并题库…');
      try {
        const bank = await mergeBanks(ids, name);
        hideLoading();
        toast('已合并为「' + bank.name + '」，之后在这个综合题库里练习即可');
        location.hash = '#/exam';
      } catch (e) {
        hideLoading();
        toast('合并失败：' + e.message, 4000);
      }
    });
  };

  Actions.exportBank = async function (el) {
    const id = el.dataset.id;
    const bank = await DB.get('bank:' + id);
    if (!bank) return toast('题库不存在');
    download((bank.name || '题库') + '-肖题拾光.json', JSON.stringify({
      app: '肖题拾光', version: 1, exportedAt: new Date().toISOString(),
      bank: { name: bank.name, questions: bank.questions }
    }, null, 2));
    toast('已导出题库');
  };

  Actions.deleteBank = function (el) {
    const id = el.dataset.id;
    const bank = S.bankList.find(function (b) { return b.id === id; });
    confirmModal({
      title: '删除题库',
      message: '确定删除「' + (bank ? bank.name : '该题库') + '」吗？该题库的答题记录、错题和收藏也会一并删除，且无法恢复。',
      confirmText: '删除',
      danger: true
    }, async function () {
      await DB.del('bank:' + id);
      await DB.del('progress:' + id);
      await DB.del('exam:' + id);
      await DB.del('papers:' + id);
      S.bankList = S.bankList.filter(function (b) { return b.id !== id; });
      await DB.set('bankList', S.bankList);
      if (S.currentBankId === id) {
        const next = S.bankList[0] ? S.bankList[0].id : null;
        S.settings.currentBank = next;
        await saveSettingsNow();
        await loadBank(next);
        S.session = null;
      }
      if (location.hash === '#/practice' || location.hash === '#/memorize') location.hash = '#/home';
      render();
      toast('已删除题库');
    });
  };

  Actions.loadSample = async function () {
    const sample = window.XS.SAMPLE_BANK;
    if (!sample) return toast('示例题库不可用');
    showLoading('正在创建示例题库…');
    try {
      const questions = sample.questions.map(function (q) {
        return {
          stem: q.stem, type: q.type, options: q.options, answer: q.answer,
          answerText: q.answerText || '', explanation: q.explanation || ''
        };
      });
      await addBank(sample.name, questions, { source: '内置示例' });
      hideLoading();
      render();
      toast('示例题库已导入，开始刷题吧');
    } catch (e) {
      hideLoading();
      toast('创建失败：' + e.message);
    }
  };

  Actions.exportBackup = async function () {
    showLoading('正在打包备份…');
    try {
      const keys = await DB.keys();
      const bankKeys = keys.filter(function (k) { return String(k).indexOf('bank:') === 0; });
      const progressKeys = keys.filter(function (k) { return String(k).indexOf('progress:') === 0; });
      const paperKeys = keys.filter(function (k) { return String(k).indexOf('papers:') === 0; });
      const banks = [];
      for (let i = 0; i < bankKeys.length; i++) banks.push(await DB.get(bankKeys[i]));
      const progresses = {};
      for (let i = 0; i < progressKeys.length; i++) {
        const p = await DB.get(progressKeys[i]);
        if (p) progresses[progressKeys[i].replace('progress:', '')] = p;
      }
      const papers = {};
      for (let i = 0; i < paperKeys.length; i++) {
        const p = await DB.get(paperKeys[i]);
        if (p) papers[paperKeys[i].replace('papers:', '')] = p;
      }
      download('肖题拾光-备份-' + dayKey() + '.json', JSON.stringify({
        app: '肖题拾光', version: 1, exportedAt: new Date().toISOString(),
        settings: S.settings, bankList: S.bankList, folders: S.folders,
        banks: banks, progresses: progresses, papers: papers
      }, null, 2));
      hideLoading();
      toast('备份已导出');
    } catch (e) {
      hideLoading();
      toast('导出失败：' + e.message);
    }
  };

  Actions.importBackup = function () {
    const input = document.getElementById('backup-input');
    input.value = '';
    input.onchange = async function () {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || !Array.isArray(data.banks)) throw new Error('不是有效的备份文件');
        confirmModal({
          title: '恢复备份',
          message: '备份中包含 ' + data.banks.length + ' 个题库。恢复后会追加到现有题库，学习记录将合并，是否继续？',
          confirmText: '开始恢复'
        }, async function () {
          showLoading('正在恢复备份…');
          try {
            let added = 0;
            const idMap = {};
            for (let i = 0; i < data.banks.length; i++) {
              const b = data.banks[i];
              if (!b || !Array.isArray(b.questions) || !b.questions.length) continue;
              const oldId = b.id || ('b_' + Date.now().toString(36) + i);
              let id = oldId;
              if (S.bankList.some(function (x) { return x.id === id; })) id = id + '_r' + i;
              idMap[oldId] = id;
              const bank = Object.assign({}, b, {
                id: id,
                createdAt: b.createdAt || Date.now(),
                count: b.questions.length,
                questions: b.questions.map(function (q, j) { return Object.assign({}, q, { id: q.id || ('q' + (j + 1)) }); })
              });
              await DB.set('bank:' + id, bank);
              const meta = {
                id: id, name: bank.name || '恢复题库', count: bank.count, createdAt: bank.createdAt,
                source: bank.source || '', fileName: bank.fileName || '', folder: bank.folder || '',
                types: countTypes(bank.questions)
              };
              S.bankList.push(meta);
              const p = data.progresses && data.progresses[b.id];
              if (p) {
                p.bankId = id;
                normalizeProgress(p, id);
                await DB.set('progress:' + id, p);
              }
              const papers = data.papers && data.papers[b.id];
              if (papers && Array.isArray(papers.sets)) {
                papers.bankId = id;
                papers.bankName = bank.name || papers.bankName || '';
                papers.sets.forEach(function (s) {
                  if (s.exam) s.exam.bankId = id;
                });
                await DB.set('papers:' + id, papers);
              }
              added++;
            }
            // 恢复文件夹，以及题库在文件夹中的位置
            if (Array.isArray(data.folders)) {
              data.folders.forEach(function (f) {
                if (!f || !f.id) return;
                if (!S.folders.some(function (x) { return x.id === f.id; })) {
                  S.folders.push({ id: f.id, name: f.name || '文件夹', createdAt: f.createdAt || Date.now() });
                }
              });
            }
            if (Array.isArray(data.bankList)) {
              const metaMap = {};
              S.bankList.forEach(function (m) { metaMap[m.id] = m; });
              data.bankList.forEach(function (src) {
                const m = metaMap[idMap[src.id] || src.id];
                if (!m) return;
                m.folder = src.folder || m.folder || '';
                if (src.source && !m.source) m.source = src.source;
                if (src.fileName && !m.fileName) m.fileName = src.fileName;
              });
            }
            S.bankList.forEach(function (m) {
              if (m.folder && !S.folders.some(function (f) { return f.id === m.folder; })) m.folder = '';
            });
            await DB.set('bankList', S.bankList);
            await DB.set('folders', S.folders);
            S.settings.currentBank = S.bankList.length ? S.bankList[0].id : null;
            await saveSettingsNow();
            await loadBank(S.settings.currentBank);
            hideLoading();
            render();
            toast('已恢复 ' + added + ' 个题库');
          } catch (e) {
            hideLoading();
            toast('恢复失败：' + e.message);
          }
        });
      } catch (e) {
        toast('读取失败：' + e.message);
      }
    };
    input.click();
  };

  /* 解析补丁导入：按题干匹配现有题库，只补充空解析，不改动答题记录 */
  function normStem(s) {
    return String(s || '')
      .replace(/^\s*\d+\s*[.、．]\s*/, '')
      .replace(/\s+/g, '')
      .replace(/[（(]\s*[)）]/g, '')
      .replace(/[，,。.．；;：:、！!？?"'“”‘’《》<>【】\[\]]/g, '')
      .trim();
  }

  function parseExplanationPayload(data) {
    const items = [];
    const push = function (stem, explanation) {
      if (stem && typeof explanation === 'string' && explanation.trim()) {
        items.push({ stem: stem, explanation: explanation.trim() });
      }
    };
    if (data && Array.isArray(data.items)) {
      data.items.forEach(function (it) { if (it) push(it.stem, it.explanation); });
    } else if (Array.isArray(data)) {
      data.forEach(function (it) { if (it) push(it.stem, it.explanation); });
    } else if (data && Array.isArray(data.banks)) {
      data.banks.forEach(function (b) {
        (b.questions || []).forEach(function (q) { if (q) push(q.stem, q.explanation); });
      });
    }
    const map = {};
    items.forEach(function (it) {
      const k = normStem(it.stem);
      if (k && !map[k]) map[k] = it.explanation;
    });
    return map;
  }

  function isPlaceholderExplanation(s) {
    return /^【(自动导入测试|测试解析|测试)】/.test(String(s || '').trim());
  }

  async function applyExplanationMap(map, onProgress, opts) {
    const replaceAi = !!(opts && opts.replaceAi);
    const keys = (await DB.keys()).filter(function (k) { return String(k).indexOf('bank:') === 0; });
    let filled = 0;
    let replaced = 0;
    let matched = 0;
    let existing = 0;
    for (let i = 0; i < keys.length; i++) {
      const bank = await DB.get(keys[i]);
      if (!bank || !Array.isArray(bank.questions)) continue;
      let changed = false;
      bank.questions.forEach(function (q) {
        const k = normStem(q.stem);
        if (!k || !map[k]) return;
        matched++;
        const cur = String(q.explanation || '').trim();
        if (cur && !isPlaceholderExplanation(cur)) {
          if (!(replaceAi && q.explanationSource === 'ai')) { existing++; return; }
          replaced++;
        } else if (cur) {
          replaced++;
        } else {
          filled++;
        }
        q.explanation = map[k];
        q.explanationSource = 'ai';
        changed = true;
      });
      if (changed) await DB.set(keys[i], bank);
      if (onProgress) onProgress(i + 1, keys.length);
    }
    if (S.currentBankId) await loadBank(S.currentBankId);
    return { filled: filled, replaced: replaced, matched: matched, existing: existing, banks: keys.length };
  }

  Actions.importExplanations = function () {
    const input = document.getElementById('explain-input');
    if (!input) return;
    closeModal();
    input.value = '';
    input.onchange = async function () {
      const file = input.files && input.files[0];
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch (e) {
        toast('不是有效的 JSON 文件');
        return;
      }
      const map = parseExplanationPayload(data);
      const total = Object.keys(map).length;
      if (!total) { toast('文件里没有可导入的解析'); return; }

      confirmModal({
        title: '导入解析文件',
        message: '文件包含 ' + total + ' 条解析。将按题干匹配现有题库，只补充还没有解析的题目，不覆盖已有解析，也不改动答题记录。是否继续？',
        confirmText: '开始导入'
      }, async function () {
        showLoading('正在导入解析…');
        try {
          const r = await applyExplanationMap(map, function (done, all) {
            if ((done % 3) === 0) setLoading('正在导入解析…（' + done + ' / ' + all + ' 个题库）', (done / all) * 100);
          });
          hideLoading();
          render();
          const parts = [];
          if (r.filled) parts.push('已补充 ' + r.filled + ' 道题的解析');
          if (r.replaced) parts.push('已替换 ' + r.replaced + ' 道占位解析');
          if (r.existing) parts.push(r.existing + ' 道已有解析已跳过');
          if (!r.matched) parts.push('没有匹配到题目，请确认题库来源');
          toast(parts.join('，') || '没有需要补充的解析', 5200);
        } catch (e) {
          hideLoading();
          toast('导入失败：' + e.message, 4000);
        }
      });
    };
    input.click();
  };

  /* 启动时自动补齐内置解析补丁（首次或补丁版本升级时执行，会更新旧版补丁写入的解析） */
  const PATCH_FILE = '解析补丁-马原与近代史.json';
  const PATCH_VERSION = '5';
  async function autoApplyPatch() {
    if (!S.settings || String(S.settings.explanationsPatch || '') === PATCH_VERSION) return;
    if (!S.bankList.length) return;
    let data;
    try {
      const res = await fetch(encodeURI(PATCH_FILE), { cache: 'no-store' });
      if (!res || !res.ok) return;
      data = await res.json();
    } catch (e) { return; }
    const map = parseExplanationPayload(data);
    if (!Object.keys(map).length) return;
    try {
      const r = await applyExplanationMap(map, null, { replaceAi: true });
      if (r.matched > 0) {
        S.settings.explanationsPatch = PATCH_VERSION;
        await saveSettingsNow();
      }
      const parts = [];
      if (r.filled) parts.push('补齐 ' + r.filled + ' 道题的解析');
      if (r.replaced) parts.push('更新 ' + r.replaced + ' 道题的解析');
      if (parts.length) {
        render();
        toast('解析已更新：' + parts.join('，') + '。', 5200);
      }
    } catch (e) { /* 静默失败，不打断启动 */ }
  }

  Actions.forceUpdate = async function () {
    // 先确认本地服务还在。否则清掉离线缓存再刷新，会直接变成空白页且无法自行恢复。
    if (location.protocol !== 'file:') {
      toast('正在检查本地服务…', 2000);
      let reachable = false;
      try {
        // 随便请求一个不存在的路径：只要拿到 HTTP 响应就说明服务在运行
        const res = await fetch('./__xiaoshi_ping__?t=' + Date.now(), { cache: 'no-store' });
        reachable = !!res;
      } catch (e) {
        reachable = false;
      }
      if (!reachable) {
        toast('本地服务未运行，请先双击「启动.bat」，再点这里', 5000);
        return;
      }
    }
    toast('正在清理旧缓存…', 2000);
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(function (r) { return r.unregister(); }));
      }
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      }
    } catch (e) { /* 即使清理失败也尝试刷新 */ }
    const url = location.pathname + '?v=' + Date.now() + (location.hash || '');
    location.replace(url);
  };

  function openNoteEditor(qid) {
    const q = S.qmap[qid];
    if (!q || !S.progress) return;
    const note = S.progress.notes[qid] || null;
    const updated = note && note.updatedAt ? fmtNoteTime(note.updatedAt) : '';
    App.openModal(
      '<h3>题目笔记</h3>' +
      '<p class="modal-sub note-q">' + esc(q.stem) + '</p>' +
      '<textarea id="note-text" class="note-editor" maxlength="1000" placeholder="记录这道题的思路、易错点或感想…">' + esc(note ? note.text : '') + '</textarea>' +
      '<div class="note-meta"><span id="note-count">0 / 1000</span><span>' + (updated ? '上次编辑 ' + updated : '仅保存在本机') + '</span></div>' +
      '<div class="modal-actions">' +
      (note && note.text ? '<button class="btn ghost" data-act="deleteNote" data-id="' + qid + '">删除</button>' : '') +
      '<button class="btn ghost" data-close>取消</button>' +
      '<button class="btn primary" id="note-save">保存</button>' +
      '</div>'
    );

    const ta = document.getElementById('note-text');
    const count = document.getElementById('note-count');
    const saveBtn = document.getElementById('note-save');
    const updateCount = function () {
      if (count) count.textContent = ta.value.length + ' / 1000';
    };
    const save = function () {
      const text = ta.value.trim();
      if (text) S.progress.notes[qid] = { text: text, updatedAt: Date.now() };
      else delete S.progress.notes[qid];
      App.saveProgress(true);
      App.closeModal();
      App.render();
      App.toast(text ? '笔记已保存' : '笔记已删除');
    };
    updateCount();
    ta.addEventListener('input', updateCount);
    ta.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        save();
      }
    });
    saveBtn.addEventListener('click', save);
    setTimeout(function () { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 30);
  }

  Actions.editNote = function (el) {
    openNoteEditor(el.dataset.id);
  };

  Actions.deleteNote = function (el) {
    const qid = el.dataset.id;
    const note = S.progress && S.progress.notes[qid];
    if (!note) return;
    confirmModal({
      title: '删除笔记',
      message: '确定删除这道题的笔记吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true
    }, function () {
      delete S.progress.notes[qid];
      App.saveProgress(true);
      closeModal();
      render();
      toast('笔记已删除');
    });
  };

  Actions.openQuestion = function (el) {
    const id = el.dataset.id;
    const q = S.qmap[id];
    if (!q) { toast('题目不存在'); return; }
    S.session = {
      mode: 'single', ids: [id], idx: 0, selected: [], revealed: false, correct: null, judged: false,
      showExp: !!S.settings.autoExplain, hidden: false, stats: { done: 0, ok: 0 }, results: {}, failedIds: [], title: '单题练习'
    };
    location.hash = '#/practice';
    render();
  };

  Actions.clearOcrCache = async function () {
    let keys = [];
    try { keys = (await DB.keys()).filter(function (k) { return String(k).indexOf('ocr:') === 0; }); } catch (e) { /* ignore */ }
    if (!keys.length) { toast('没有需要清理的 OCR 缓存'); return; }
    confirmModal({
      title: '清理 OCR 缓存',
      message: '将删除 ' + keys.length + ' 份扫描 PDF 的识别结果缓存。题库和学习记录不受影响，下次识别同一 PDF 时会重新 OCR。',
      confirmText: '清理缓存'
    }, async function () {
      try {
        await Promise.all(keys.map(function (k) { return DB.del(k); }));
        toast('已清理 ' + keys.length + ' 份 OCR 缓存');
      } catch (e) {
        toast('清理失败，请稍后重试');
      }
    });
  };

  Actions.clearData = function () {
    confirmModal({
      title: '清空全部数据',
      message: '将删除本设备上的所有题库、错题、收藏和学习记录，且无法恢复。建议先导出备份。',
      confirmText: '全部清空',
      danger: true
    }, function () {
      confirmModal({
        title: '再次确认',
        message: '此操作不可撤销，确定要清空吗？',
        confirmText: '确定清空',
        danger: true
      }, async function () {
        await DB.clearAll();
        S.bankList = [];
        S.folders = [];
        S.bankFilter = '';
        S.bank = null;
        S.qmap = {};
        S.progress = null;
        S.currentBankId = null;
        S.session = null;
        S.exam = null;
        S.papers = null;
        S.examViewSet = null;
        S.settings = Object.assign({}, DEFAULT_SETTINGS);
        await DB.set('settings', S.settings);
        applyAppearance();
        location.hash = '#/home';
        render();
        toast('已清空全部数据');
      });
    });
  };

  /* ========================= 事件绑定 / 启动 ========================= */

  function bindEvents() {
    document.addEventListener('click', function (e) {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const act = el.dataset.act;
      if (act === 'toggleOpt') return; // checkbox 自身
      if (Actions[act]) {
        e.preventDefault();
        Actions[act](el, e);
      }
    });

    document.addEventListener('change', function (e) {
      const el = e.target.closest('[data-act="toggleOpt"]');
      if (el) Actions.toggleOpt(el);
    });

    document.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'note-search') filterNotes(e.target.value);
    });

    window.addEventListener('hashchange', route);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.getElementById('modal-root').dataset.locked !== '1') closeModal();
    });

    let ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        const top = document.querySelector('.topbar');
        if (top) top.classList.toggle('scrolled', window.scrollY > 6);
        ticking = false;
      });
    }, { passive: true });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveProgress(true);
    });
    window.addEventListener('pagehide', function () { saveProgress(true); });

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = function () { if (S.settings && S.settings.theme === 'auto') applyAppearance(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    document.getElementById('backup-input').addEventListener('click', function () { this.value = ''; });
    const explainInput = document.getElementById('explain-input');
    if (explainInput) explainInput.addEventListener('click', function () { this.value = ''; });
  }

  function registerSW() {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      const doReg = function () {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
          // 主动检查更新：避免长期打开的页面一直停留在旧版本
          reg.update().catch(function () {});
          document.addEventListener('visibilitychange', function () {
            if (!document.hidden) reg.update().catch(function () {});
          });
          window.addEventListener('focus', function () { reg.update().catch(function () {}); });
        }).catch(function () {});
      };
      if (document.readyState === 'complete') doReg();
      else window.addEventListener('load', doReg);
    }
  }

  async function boot() {
    try {
      const saved = await DB.get('settings');
      S.settings = Object.assign({}, DEFAULT_SETTINGS, saved || {});
      const savedBanks = await DB.get('bankList');
      const savedFolders = await DB.get('folders');
      S.bankList = Array.isArray(savedBanks) ? savedBanks : [];
      S.folders = Array.isArray(savedFolders) ? savedFolders : [];
      const folderIds = {};
      S.folders.forEach(function (f) { folderIds[f.id] = true; });
      let folderFixed = false;
      S.bankList.forEach(function (b) {
        if (b.folder && !folderIds[b.folder]) { b.folder = ''; folderFixed = true; }
      });
      if (folderFixed) await DB.set('bankList', S.bankList);
      const savedId = S.settings.currentBank;
      const id = S.bankList.some(function (b) { return b.id === savedId; }) ? savedId : (S.bankList[0] ? S.bankList[0].id : null);
      await loadBank(id);
      if (id && S.settings.currentBank !== id) {
        S.settings.currentBank = id;
        await saveSettingsNow();
      }
    } catch (e) {
      S.settings = Object.assign({}, DEFAULT_SETTINGS);
      S.bankList = [];
      toast('本地存储初始化失败：' + e.message, 4000);
    }
    if (typeof App.initExam === 'function') {
      try { await App.initExam(); } catch (e) { /* ignore */ }
    }
    applyAppearance();
    bindEvents();
    S.ready = true;
    if (!location.hash) history.replaceState(null, '', '#/home');
    route();
    window.__xsBooted = true;
    autoApplyPatch();
    registerSW();
  }

  App.boot = boot;
  App.toast = toast;
  App.showLoading = showLoading;
  App.setLoading = setLoading;
  App.hideLoading = hideLoading;
  App.addBank = addBank;
  App.loadBank = loadBank;
  App.setCurrentBank = setCurrentBank;
  App.saveProgress = saveProgress;
  App.saveBank = saveBank;
  App.saveSettings = saveSettings;
  App.saveSettingsNow = saveSettingsNow;
  App.render = render;
  App.route = route;
  App.go = go;
  App.esc = esc;
  App.shuffle = shuffle;
  App.judgeMeta = judgeMeta;
  App.judgeLabel = judgeLabel;
  App.dayKey = dayKey;
  App.pct = pct;
  App.fmtDate = fmtDate;
  App.emptyProgress = emptyProgress;
  App.download = download;
  App.topbar = topbar;
  App.subhead = subhead;
  App.DEFAULT_SETTINGS = DEFAULT_SETTINGS;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
