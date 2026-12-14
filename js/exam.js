/* 肖题拾光 - 模拟考试（抽题 / 计时 / 防作弊 / 判分 / 复卷） */
(function () {
  'use strict';

  const App = window.XS.App;
  const S = App.state;
  const A = App.actions;
  const AppViews = App.views;
  const esc = App.esc;
  const P = window.XS.parser;
  const DB = window.XSDB;
  const TYPE_NAMES = P.TYPE_NAMES;
  const EXAM_TYPES = ['single', 'multiple', 'judge'];
  const DEFAULT_COUNT = { single: 10, multiple: 5, judge: 10 };
  const DEFAULT_SCORE = { single: 4, multiple: 6, judge: 3 };
  const DEFAULT_DURATION = 60;
  const DEFAULT_PASS = 60;
  const VIOLATION_GAP = 4000;

  let timerId = null;
  let keyWarnAt = 0;
  let exitByUs = false;

  /* ========================= 工具 ========================= */

  function clampInt(v, min, max) {
    v = parseInt(v, 10);
    if (!isFinite(v)) v = min;
    return Math.max(min, Math.min(max, v));
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtScore(n) {
    n = Math.round((Number(n) || 0) * 10) / 10;
    return String(n);
  }

  function fmtClock(ms) {
    let sec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h ? (h + ':' + pad2(m) + ':' + pad2(s)) : (pad2(m) + ':' + pad2(s));
  }

  function fmtDuration(ms) {
    return fmtClock(ms);
  }

  function fmtDateTime(ts) {
    const d = new Date(ts || Date.now());
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function chipCls(type) {
    return type === 'multiple' ? 'violet' : type === 'judge' ? 'orange' : '';
  }

  function isRunning() {
    return !!(S.exam && S.exam.status === 'running');
  }

  function onExamPage() {
    return isRunning() && S.route === 'exam-run';
  }

  function availableOf(type) {
    if (!S.bank || !S.bank.questions) return 0;
    let n = 0;
    for (let i = 0; i < S.bank.questions.length; i++) {
      if (S.bank.questions[i].type === type) n++;
    }
    return n;
  }

  function currentQ() {
    const e = S.exam;
    if (!e) return null;
    return S.qmap[e.ids[e.idx || 0]] || null;
  }

  function answeredCount(e) {
    if (!e) return 0;
    let n = 0;
    e.ids.forEach(function (id) {
      const a = e.answers[id];
      if (a && a.length) n++;
    });
    return n;
  }

  function isCorrect(q, ans) {
    if (!q || !ans || !ans.length) return false;
    const right = (q.answer || []).slice().sort();
    const got = ans.slice().sort();
    if (right.length !== got.length) return false;
    for (let i = 0; i < right.length; i++) {
      if (right[i] !== got[i]) return false;
    }
    return true;
  }

  function ansText(q, keys) {
    if (!keys || !keys.length) return '未作答';
    if (q.type === 'judge') {
      return keys.map(function (k) { return App.judgeLabel(q, k); }).join('、');
    }
    return keys.map(function (k) {
      const o = (q.options || []).find(function (x) { return x.key === k; });
      return k + (o ? '. ' + o.text : '');
    }).join('；');
  }

  function saveExam() {
    if (!S.exam) return Promise.resolve();
    return DB.set('exam:' + S.exam.bankId, S.exam).catch(function () {});
  }

  /* ========================= 全屏 ========================= */

  function fullscreenSupported() {
    const el = document.documentElement;
    return !!(document.fullscreenEnabled || el.webkitRequestFullscreen);
  }

  function enterFullscreen() {
    const el = document.documentElement;
    try {
      if (el.requestFullscreen) {
        const p = el.requestFullscreen();
        if (p && p.catch) p.catch(function () {});
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      }
    } catch (e) { /* ignore */ }
  }

  function exitFullscreen() {
    exitByUs = true;
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        const p = document.exitFullscreen();
        if (p && p.catch) p.catch(function () {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (e) { /* ignore */ }
    setTimeout(function () { exitByUs = false; }, 700);
  }

  /* ========================= 计时 ========================= */

  function updateClock() {
    const e = S.exam;
    const el = document.getElementById('exam-clock');
    if (!e || !el) return;
    const left = e.endsAt - Date.now();
    const val = el.querySelector('span') || el;
    val.textContent = fmtClock(left);
    el.classList.toggle('low', left <= 300000);
  }

  function ensureTimer() {
    if (timerId) return;
    timerId = setInterval(tick, 1000);
    updateClock();
  }

  function clearTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function tick() {
    if (!onExamPage()) {
      clearTimer();
      return;
    }
    const e = S.exam;
    if (!e) { clearTimer(); return; }
    const left = e.endsAt - Date.now();
    if (left <= 0) {
      finishExam('timeout');
      return;
    }
    updateClock();
  }

  /* ========================= 防作弊 ========================= */

  function warnBlocked() {
    const now = Date.now();
    if (now - keyWarnAt < 1500) return;
    keyWarnAt = now;
    App.toast('考试中已禁用复制、右键和常用快捷键');
  }

  function violation(reason) {
    const e = S.exam;
    if (!isRunning()) return;
    const now = Date.now();
    if (now - (e.lastViolationAt || 0) < VIOLATION_GAP) return;
    e.lastViolationAt = now;
    e.violations = (e.violations || 0) + 1;
    saveExam();
    if (e.violations >= 2) {
      App.closeModal();
      finishExam('violation');
      return;
    }
    const why = reason === 'fullscreen' ? '退出了全屏' : '切换了页面或应用';
    App.openModal(
      '<h3><svg class="ico" style="width:20px;height:20px;vertical-align:-3px;color:var(--red)"><use href="#i-alert"></use></svg> 考试提醒（第 1 次）</h3>' +
      '<p class="modal-sub">检测到你' + why + '。考试期间请保持全屏，并留在考试页面。<br><br><b>这是第 1 次提醒，再次切换或退出全屏将自动交卷。</b></p>' +
      '<div class="modal-actions"><button class="btn primary" data-act="resumeExam">继续考试</button></div>',
      { dismissible: false }
    );
  }

  document.addEventListener('contextmenu', function (e) {
    if (!onExamPage()) return;
    e.preventDefault();
    warnBlocked();
  }, true);

  document.addEventListener('copy', function (e) {
    if (!onExamPage()) return;
    e.preventDefault();
    warnBlocked();
  }, true);

  document.addEventListener('cut', function (e) {
    if (!onExamPage()) return;
    e.preventDefault();
    warnBlocked();
  }, true);

  document.addEventListener('selectstart', function (e) {
    if (onExamPage()) e.preventDefault();
  }, true);

  document.addEventListener('keydown', function (e) {
    if (!onExamPage()) return;
    const k = String(e.key || '').toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const blocked =
      e.key === 'F12' ||
      (ctrl && ['c', 'x', 'a', 's', 'p', 'u'].indexOf(k) >= 0) ||
      (ctrl && e.shiftKey && ['i', 'j', 'c'].indexOf(k) >= 0);
    if (blocked) {
      e.preventDefault();
      e.stopPropagation();
      warnBlocked();
    }
  }, true);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (onExamPage()) violation('switch');
    } else if (isRunning() && S.exam && Date.now() >= S.exam.endsAt) {
      finishExam('timeout');
    }
  });

  function onFullscreenChange() {
    if (!onExamPage()) return;
    if (!document.fullscreenElement && !document.webkitFullscreenElement && !exitByUs) {
      violation('fullscreen');
    }
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  window.addEventListener('beforeunload', function (e) {
    if (!isRunning() || S.route !== 'exam-run') return;
    e.preventDefault();
    e.returnValue = '考试进行中，确定离开吗？';
    return e.returnValue;
  });

  window.addEventListener('pagehide', function () {
    if (isRunning()) saveExam();
  });

  /* ========================= 交卷 ========================= */

  async function finishExam(reason, silent) {
    const e = S.exam;
    if (!e || e.status !== 'running') return;
    e.status = 'submitting';
    clearTimer();

    const byType = {};
    let score = 0, correct = 0, totalScore = 0;
    e.ids.forEach(function (id) {
      const q = S.qmap[id];
      if (!q) return;
      const pts = Number(e.points[id]) || 0;
      totalScore += pts;
      const ans = (e.answers[id] || []).slice();
      const ok = isCorrect(q, ans);
      if (!byType[q.type]) byType[q.type] = { n: 0, correct: 0, got: 0, total: 0 };
      byType[q.type].n++;
      byType[q.type].total += pts;
      if (ok) {
        correct++;
        score += pts;
        byType[q.type].correct++;
        byType[q.type].got += pts;
      }
      if (ans.length && App.recordAnswer) {
        App.recordAnswer(q, ans, ok);
        // 模拟考试的错题一律加入错题本，不受“答错自动加入”设置影响
        if (!ok && S.progress && S.progress.wrong && !S.progress.wrong[q.id]) {
          S.progress.wrong[q.id] = { count: 1, lastAt: Date.now() };
        }
      }
    });

    e.status = 'submitted';
    e.result = {
      reason: reason || 'manual',
      submittedAt: Date.now(),
      score: score,
      totalScore: totalScore,
      correct: correct,
      total: e.ids.length,
      byType: byType,
      passPct: e.passPct,
      passed: totalScore > 0 && score >= totalScore * e.passPct / 100 - 1e-9,
      durationMs: Math.max(0, Date.now() - e.startedAt),
      violations: e.violations || 0
    };
    await DB.set('exam:' + e.bankId, e).catch(function () {});
    App.saveProgress(true);

    if (silent) return;
    exitFullscreen();
    App.closeModal();
    const msg = reason === 'timeout' ? '时间到，已自动交卷'
      : reason === 'violation' ? '切屏次数超限，已自动交卷'
        : reason === 'exit' ? '已交卷，本次考试结束'
          : '已交卷';
    App.toast(msg, 3000);
    if (location.hash !== '#/exam-result') location.hash = '#/exam-result';
    App.route();
  }

  /* ========================= 抽题 ========================= */

  function lastConfig(type) {
    const avail = availableOf(type);
    if (S.exam && Array.isArray(S.exam.config)) {
      const c = S.exam.config.find(function (x) { return x.type === type; });
      if (c && c.count != null) {
        return {
          count: Math.max(0, Math.min(Number(c.count) || 0, avail)),
          score: Number(c.score) > 0 ? Number(c.score) : DEFAULT_SCORE[type]
        };
      }
    }
    return { count: Math.min(DEFAULT_COUNT[type], avail), score: DEFAULT_SCORE[type] };
  }

  function lastDuration() {
    const v = S.exam && Number(S.exam.durationMin);
    return v > 0 ? Math.round(v) : DEFAULT_DURATION;
  }

  function lastPass() {
    const v = S.exam && Number(S.exam.passPct);
    return v > 0 ? Math.round(v) : DEFAULT_PASS;
  }

  function startExamFromForm() {
    if (!S.bank) { App.toast('请先导入题库'); return; }
    const rows = EXAM_TYPES.filter(function (t) { return availableOf(t) > 0; });
    const config = [];
    let totalCount = 0;
    for (let i = 0; i < rows.length; i++) {
      const type = rows[i];
      const countEl = document.getElementById('exam-count-' + type);
      const scoreEl = document.getElementById('exam-score-' + type);
      if (!countEl || !scoreEl) continue;
      const avail = availableOf(type);
      const rawCount = countEl.value;
      const count = parseInt(rawCount, 10);
      if (!isFinite(count) || count < 0) {
        App.toast('请输入有效的' + TYPE_NAMES[type] + '数量');
        countEl.focus();
        return;
      }
      if (count > avail) {
        App.toast(TYPE_NAMES[type] + '数量不能超过题库的 ' + avail + ' 道');
        countEl.focus();
        return;
      }
      const score = parseFloat(scoreEl.value);
      if (count > 0) {
        if (!(score > 0)) {
          App.toast('请输入有效的' + TYPE_NAMES[type] + '每题分值');
          scoreEl.focus();
          return;
        }
        totalCount += count;
      }
      // 数量为 0 的题型也保存下来，下次打开时能恢复上次的完整设置
      config.push({
        type: type,
        count: count,
        score: score > 0 ? Math.round(score * 10) / 10 : DEFAULT_SCORE[type]
      });
    }
    if (!totalCount) {
      App.toast('请至少设置一种题型的抽题数量');
      return;
    }
    const durationEl = document.getElementById('exam-duration');
    const passEl = document.getElementById('exam-pass');
    const duration = clampInt(durationEl ? durationEl.value : DEFAULT_DURATION, 1, 300);
    const passPct = clampInt(passEl ? passEl.value : DEFAULT_PASS, 1, 100);

    const picked = [];
    config.forEach(function (c) {
      const pool = S.bank.questions.filter(function (q) { return q.type === c.type; });
      App.shuffle(pool).slice(0, c.count).forEach(function (q) {
        picked.push({ q: q, score: c.score });
      });
    });
    if (!picked.length) { App.toast('抽题失败，请检查题库'); return; }

    const now = Date.now();
    S.exam = {
      id: 'e_' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      bankId: S.bank.id,
      bankName: S.bank.name,
      status: 'running',
      createdAt: now,
      startedAt: now,
      endsAt: now + duration * 60000,
      durationMin: duration,
      passPct: passPct,
      config: config,
      ids: picked.map(function (x) { return x.q.id; }),
      points: picked.reduce(function (m, x) { m[x.q.id] = x.score; return m; }, {}),
      answers: {},
      idx: 0,
      violations: 0,
      lastViolationAt: 0,
      reviewFilter: 'all'
    };
    saveExam();
    enterFullscreen();
    if (location.hash !== '#/exam-run') location.hash = '#/exam-run';
    App.route();
  }

  /* ========================= 抽题设置视图 ========================= */

  function setupRow(type) {
    const avail = availableOf(type);
    const cfg = lastConfig(type);
    return '<div class="exam-setup-row">' +
      '<div class="exam-setup-name"><span class="chip ' + chipCls(type) + '">' + TYPE_NAMES[type] + '</span><small>题库 ' + avail + ' 道</small></div>' +
      '<label class="exam-field">数量 <input class="exam-input" id="exam-count-' + type + '" type="number" inputmode="numeric" min="0" max="' + avail + '" value="' + cfg.count + '"></label>' +
      '<label class="exam-field">每题 <input class="exam-input" id="exam-score-' + type + '" type="number" inputmode="decimal" min="0.5" step="0.5" value="' + cfg.score + '"> 分</label>' +
      '</div>';
  }

  function readFormConfig() {
    return EXAM_TYPES.map(function (type) {
      const countEl = document.getElementById('exam-count-' + type);
      const scoreEl = document.getElementById('exam-score-' + type);
      if (!countEl || !scoreEl) return null;
      const count = Math.max(0, parseInt(countEl.value, 10) || 0);
      const score = Math.max(0, parseFloat(scoreEl.value) || 0);
      return { type: type, count: count, score: score };
    }).filter(Boolean);
  }

  function updateExamSummary() {
    const el = document.getElementById('exam-summary');
    if (!el) return;
    const cfg = readFormConfig();
    let n = 0, total = 0;
    cfg.forEach(function (c) { n += c.count; total += c.count * c.score; });
    const durationEl = document.getElementById('exam-duration');
    const passEl = document.getElementById('exam-pass');
    const duration = durationEl ? parseInt(durationEl.value, 10) : DEFAULT_DURATION;
    const pass = passEl ? parseFloat(passEl.value) : DEFAULT_PASS;
    let html = '共 <b>' + n + '</b> 题 · 满分 <b>' + fmtScore(total) + '</b> 分';
    if (duration > 0) html += ' · <b>' + duration + '</b> 分钟';
    if (pass > 0 && total > 0) html += ' · 及格 <b>' + Math.ceil(total * pass / 100) + '</b> 分';
    el.innerHTML = html;
  }

  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.classList) return;
    if (e.target.classList.contains('exam-input') && S.route === 'exam') {
      updateExamSummary();
    }
  });

  AppViews.exam = function () {
    const bank = S.bank;
    if (!bank) {
      return '<div class="page">' + App.subhead('模拟考试') +
        '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-target"></use></svg></div><h3>还没有题库</h3><p>导入题库后，就可以按题型抽题进行模拟考试。</p><button class="btn primary" data-act="goImport">导入题库</button></div></div>';
    }

    const availTypes = EXAM_TYPES.filter(function (t) { return availableOf(t) > 0; });
    const last = S.exam && S.exam.result ? S.exam : null;

    let lastCard = '';
    if (last) {
      lastCard = '<div class="card exam-last">' +
        '<div class="grow"><b>上次模拟考试</b><small>' + esc(last.bankName || bank.name) + ' · ' + fmtDateTime(last.result.submittedAt) + '</small></div>' +
        '<div class="exam-last-score">' + fmtScore(last.result.score) + '<small>/' + fmtScore(last.result.totalScore) + '</small></div>' +
        '<button class="btn sm soft" data-act="go" data-href="#/exam-result">查看结果</button>' +
        '</div>';
    }

    if (!availTypes.length) {
      return '<div class="page">' + App.subhead('模拟考试', esc(bank.name)) +
        lastCard +
        '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-target"></use></svg></div><h3>没有可用于考试的题型</h3><p>模拟考试只支持单选题、多选题和判断题。当前题库里没有这些题型，请先导入含选择题的题库。</p><button class="btn ghost" data-act="go" data-href="#/banks">返回题库</button></div></div>';
    }

    const rows = availTypes.map(setupRow).join('');
    const missing = EXAM_TYPES.filter(function (t) { return availableOf(t) === 0; });
    const mergeHint = (missing.length && S.bankList.length >= 2)
      ? '<div class="exam-merge-hint"><svg class="ico"><use href="#i-layers"></use></svg><div class="grow"><b>想考综合卷？</b><small>当前题库缺少' + missing.map(function (t) { return TYPE_NAMES[t]; }).join('、') + '。如果它们在其他题库里，可以先合并成一个综合题库，再一起抽题。</small></div><button class="btn sm soft" data-act="mergeBanks">合并题库</button></div>'
      : '';
    return '<div class="page exam-setup">' + App.subhead('模拟考试', esc(bank.name)) +
      lastCard +
      '<p class="muted" style="font-size:12.5px;line-height:1.8;margin:4px 2px 10px">系统已识别题库中的单选、多选、判断题。请为每种题型填写抽题数量和每题分值，开考后自动随机抽题生成试卷。</p>' +
      mergeHint +
      '<div class="card" style="padding:4px 18px">' + rows + '</div>' +
      '<div class="exam-total" id="exam-summary"></div>' +
      '<div class="card exam-settings">' +
      '<div class="exam-setup-row">' +
      '<div class="exam-setup-name"><span class="chip gray">考试时长</span><small>限时闭卷</small></div>' +
      '<label class="exam-field"><input class="exam-input" id="exam-duration" type="number" inputmode="numeric" min="1" max="300" value="' + lastDuration() + '"> 分钟</label>' +
      '<label class="exam-field">及格线 <input class="exam-input" id="exam-pass" type="number" inputmode="numeric" min="1" max="100" value="' + lastPass() + '"> %</label>' +
      '</div></div>' +
      '<div class="card exam-rules">' +
      '<b><svg class="ico" style="width:16px;height:16px;vertical-align:-3px"><use href="#i-info"></use></svg> 考试规则</b>' +
      '<p>· 开考后进入全屏，右上角显示倒计时和交卷按钮；</p>' +
      '<p>· 切换页面、应用或退出全屏：第 1 次提醒，第 2 次自动交卷；</p>' +
      '<p>· 考试中会拦截复制、右键和常用快捷键；</p>' +
      '<p>· 答案实时保存，刷新后可继续；时间到自动交卷；</p>' +
      '<p>· 多选题须选全才得分；答错题自动加入错题本，作答计入做题次数；</p>' +
      '<p>· iPhone Safari 不支持网页强制全屏，仍可考试，但无法锁定全屏。</p>' +
      '</div>' +
      '<button class="btn primary block lg" data-act="startExam" style="margin-top:14px"><svg class="ico"><use href="#i-play"></use></svg>开始考试</button>' +
      '</div>';
  };

  /* ========================= 考试中视图 ========================= */

  function examOptionHtml(q, chosen) {
    const judge = q.type === 'judge';
    const jm = judge ? App.judgeMeta(q) : null;
    const opts = judge ? [jm.yes, jm.no].filter(Boolean) : (q.options || []);
    return '<div class="options' + (judge ? ' judge-options' : '') + '">' + opts.map(function (o) {
      const sel = chosen.indexOf(o.key) >= 0;
      const isYes = judge && o.key === jm.yesKey;
      const label = judge ? (isYes ? '正确' : '错误') : o.text;
      const keyHtml = judge
        ? '<span class="opt-key judge-key"><svg class="ico"><use href="#i-' + (isYes ? 'check' : 'close') + '"></use></svg></span>'
        : '<span class="opt-key">' + esc(o.key) + '</span>';
      return '<button type="button" class="opt' + (sel ? ' selected' : '') + '" data-act="pickExam" data-key="' + esc(o.key) + '">' +
        keyHtml +
        '<span class="opt-text">' + esc(label) + '</span>' +
        (sel ? '<svg class="ico opt-mark" style="opacity:1;color:var(--primary)"><use href="#i-check"></use></svg>' : '') +
        '</button>';
    }).join('') + '</div>';
  }

  AppViews['exam-run'] = function () {
    const e = S.exam;
    if (!e || e.status !== 'running') {
      return '<div class="page">' + App.subhead('模拟考试') +
        '<div class="empty" style="margin-top:30px"><h3>没有进行中的考试</h3><button class="btn primary" data-act="go" data-href="#/exam">去设置考试</button></div></div>';
    }
    const q = currentQ();
    if (!q) {
      return '<div class="practice-page"><div class="empty" style="margin-top:40px"><h3>题目不存在</h3><button class="btn primary" data-act="go" data-href="#/home">返回首页</button></div></div>';
    }
    const total = e.ids.length;
    const pos = (e.idx || 0) + 1;
    const chosen = e.answers[q.id] || [];
    const done = answeredCount(e);
    const totalScore = e.ids.reduce(function (s, id) { return s + (Number(e.points[id]) || 0); }, 0);

    return '<div class="practice-page exam-page">' +
      '<div class="p-head exam-head">' +
      '<button class="icon-btn" data-act="exitExam" aria-label="退出考试"><svg class="ico"><use href="#i-back"></use></svg></button>' +
      '<div class="grow"><div class="title">模拟考试</div><div class="sub">' + total + ' 题 · 满分 ' + fmtScore(totalScore) + ' 分</div></div>' +
      '<div class="exam-clock" id="exam-clock"><svg class="ico"><use href="#i-clock"></use></svg><span>--:--</span></div>' +
      '<button class="btn primary sm exam-submit" data-act="submitExam">交卷</button>' +
      '</div>' +
      '<div class="p-progress"><div class="row"><span>第 <b>' + pos + '</b> / ' + total + ' 题</span><span>已答 ' + done + ' / ' + total + '</span></div>' +
      '<div class="bar"><i style="width:' + Math.round((done / total) * 100) + '%"></i></div></div>' +
      ((fullscreenSupported() && !document.fullscreenElement) ? '<div class="exam-fs-tip"><button class="btn sm soft" data-act="examFullscreen"><svg class="ico"><use href="#i-eye"></use></svg>进入全屏</button><span>全屏考试可减少干扰</span></div>' : '') +
      '<div class="card qcard">' +
      '<div class="q-top"><span class="chip ' + chipCls(q.type) + '">' + TYPE_NAMES[q.type] + '</span><span class="q-index">NO.' + pos + '</span></div>' +
      '<div class="stem">' + esc(q.stem) + '</div>' +
      examOptionHtml(q, chosen) +
      (q.type === 'multiple' ? '<p class="muted" style="font-size:12px;margin:10px 2px 0">多选题：选全所有正确选项才得分</p>' : '') +
      '</div>' +
      '<div class="pfoot"><div class="pfoot-inner">' +
      '<button class="btn ghost mid" data-act="prevExam"' + (e.idx === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn ghost mid" data-act="examCard"><svg class="ico"><use href="#i-list"></use></svg>答题卡</button>' +
      '<button class="btn primary" data-act="nextExam"' + (e.idx >= total - 1 ? ' disabled' : '') + '>下一题</button>' +
      '</div></div></div>';
  };

  /* ========================= 判分结果视图 ========================= */

  function noteBlock(q) {
    const n = S.progress && S.progress.notes && S.progress.notes[q.id];
    if (n && n.text) {
      return '<div class="note-card review-note"><div class="note-head"><b><svg class="ico" style="width:16px;height:16px"><use href="#i-edit"></use></svg>我的笔记</b>' +
        '<button class="note-edit" data-act="editNote" data-id="' + q.id + '">编辑</button></div><p>' + esc(n.text) + '</p></div>';
    }
    return '<button class="btn sm ghost review-add-note" data-act="editNote" data-id="' + q.id + '"><svg class="ico"><use href="#i-edit"></use></svg>添加笔记</button>';
  }

  function reasonText(reason) {
    if (reason === 'timeout') return '考试时间到，系统已自动交卷。';
    if (reason === 'violation') return '检测到再次切屏或退出全屏，系统已自动交卷。';
    if (reason === 'exit') return '你主动结束了本次考试。';
    return '';
  }

  AppViews['exam-result'] = function () {
    const e = S.exam;
    if (!e || !e.result) {
      return '<div class="page">' + App.subhead('考试结果') +
        '<div class="empty" style="margin-top:30px"><div class="empty-ico"><svg class="ico"><use href="#i-target"></use></svg></div><h3>还没有考试结果</h3><p>完成一次模拟考试后，这里会显示成绩和逐题解析。</p><button class="btn primary" data-act="go" data-href="#/exam">去设置考试</button></div></div>';
    }
    const r = e.result;
    const filter = e.reviewFilter || 'all';
    const wrongCount = e.ids.filter(function (id) {
      const q = S.qmap[id];
      const a = e.answers[id] || [];
      return q && a.length && !isCorrect(q, a);
    }).length;
    const blankCount = e.ids.filter(function (id) {
      const a = e.answers[id];
      return !a || !a.length;
    }).length;

    const typeRows = Object.keys(r.byType).map(function (t) {
      const b = r.byType[t];
      const p = b.total > 0 ? Math.round((b.got / b.total) * 100) : 0;
      return '<div class="progress-item"><div class="row"><span>' + (TYPE_NAMES[t] || t) + '</span><b>' + b.correct + '/' + b.n + ' 题 · ' + fmtScore(b.got) + '/' + fmtScore(b.total) + ' 分</b></div>' +
        '<div class="bar"><i style="width:' + p + '%"></i></div></div>';
    }).join('');

    const reason = reasonText(r.reason);
    const reviewItems = e.ids.map(function (id, i) {
      const q = S.qmap[id];
      if (!q) return '';
      const userAns = e.answers[id] || [];
      const ok = isCorrect(q, userAns);
      const blank = !userAns.length;
      const show = filter === 'all' || (filter === 'wrong' && !ok && !blank) || (filter === 'blank' && blank);
      const aiHtml = App.AI && App.AI.feedbackButtons
        ? App.AI.feedbackButtons(q, { ok: blank ? null : ok, userAnswer: userAns })
        : '';
      return '<div class="review-card' + (show ? '' : ' hidden') + '" data-review data-ok="' + (ok ? 1 : 0) + '" data-blank="' + (blank ? 1 : 0) + '">' +
        '<div class="review-head"><span class="chip ' + chipCls(q.type) + '">' + TYPE_NAMES[q.type] + '</span>' +
        '<span class="review-no">NO.' + (i + 1) + '</span>' +
        '<span class="review-tag ' + (ok ? 'ok' : blank ? 'none' : 'bad') + '">' + (ok ? '答对' : blank ? '未作答' : '答错') + '</span></div>' +
        '<div class="review-stem">' + esc(q.stem) + '</div>' +
        '<div class="review-ans"><span>你的答案：<b class="' + (ok ? 'ok' : 'bad') + '">' + esc(ansText(q, userAns)) + '</b></span>' +
        '<span>正确答案：<b class="ok">' + esc(ansText(q, q.answer || [])) + '</b></span></div>' +
        (q.explanation ? '<div class="review-exp"><b>解析</b>' + esc(q.explanation) + '</div>' : '') +
        (q.explanationSource === 'ai' ? '<div class="ai-made">AI 生成，仅供参考</div>' : '') +
        aiHtml +
        noteBlock(q) +
        '</div>';
    }).join('');

    return '<div class="page exam-result-page">' + App.subhead('考试结果', esc(e.bankName || '')) +
      '<div class="card exam-score-card">' +
      '<div class="exam-score-top"><div class="grow">' +
      '<div class="exam-score-num">' + fmtScore(r.score) + '<span> / ' + fmtScore(r.totalScore) + '</span></div>' +
      '<small>' + (r.passed ? '达到及格线' : '未达到及格线') + ' · 及格线 ' + r.passPct + '%</small></div>' +
      '<span class="pass-badge ' + (r.passed ? 'ok' : 'bad') + '">' + (r.passed ? '及格' : '未及格') + '</span></div>' +
      '<div class="exam-meta-row"><span>答对 ' + r.correct + ' / ' + r.total + ' 题</span><span>用时 ' + fmtDuration(r.durationMs) + '</span>' +
      (r.violations ? '<span>切屏 ' + r.violations + ' 次</span>' : '') + '</div>' +
      (reason ? '<div class="exam-banner ' + (r.reason === 'manual' ? 'soft' : 'warn') + '">' + esc(reason) + '</div>' : '') +
      '</div>' +
      '<div class="sec-title"><span>分题型得分</span></div>' +
      '<div class="card" style="padding:16px"><div class="progress-list">' + typeRows + '</div></div>' +
      '<div class="row" style="margin-top:14px;gap:10px">' +
      '<button class="btn soft grow" data-act="go" data-href="#/exam">再考一次</button>' +
      '<button class="btn primary grow" data-act="go" data-href="#/home">返回首页</button></div>' +
      '<div class="sec-title" style="margin-top:20px"><span>逐题解析</span><span class="muted" style="font-size:12px;font-weight:400">答错题目已自动加入错题本</span></div>' +
      '<div class="exam-filter">' +
      '<button class="btn sm ' + (filter === 'all' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="all">全部 ' + e.ids.length + '</button>' +
      '<button class="btn sm ' + (filter === 'wrong' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="wrong">错题 ' + wrongCount + '</button>' +
      '<button class="btn sm ' + (filter === 'blank' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="blank">未答 ' + blankCount + '</button>' +
      '</div>' +
      '<div class="review-list">' + reviewItems + '</div>' +
      '</div>';
  };

  /* ========================= 操作 ========================= */

  A.startExam = function () {
    startExamFromForm();
  };

  A.pickExam = function (el) {
    const e = S.exam;
    const q = currentQ();
    if (!e || !q || !isRunning()) return;
    const key = el.dataset.key;
    const cur = (e.answers[q.id] || []).slice();
    if (q.type === 'multiple') {
      const i = cur.indexOf(key);
      if (i >= 0) cur.splice(i, 1);
      else cur.push(key);
      if (cur.length) e.answers[q.id] = cur;
      else delete e.answers[q.id];
    } else {
      e.answers[q.id] = [key];
    }
    saveExam();
    App.render();
  };

  A.prevExam = function () {
    const e = S.exam;
    if (!e || e.idx <= 0) return;
    e.idx--;
    saveExam();
    App.render();
    window.scrollTo(0, 0);
  };

  A.nextExam = function () {
    const e = S.exam;
    if (!e || e.idx >= e.ids.length - 1) return;
    e.idx++;
    saveExam();
    App.render();
    window.scrollTo(0, 0);
  };

  A.jumpExam = function (el) {
    const e = S.exam;
    if (!e) return;
    const i = parseInt(el.dataset.i, 10);
    if (!isFinite(i) || i < 0 || i >= e.ids.length) return;
    e.idx = i;
    saveExam();
    App.closeModal();
    App.render();
    window.scrollTo(0, 0);
  };

  A.examCard = function () {
    const e = S.exam;
    if (!e) return;
    const cells = e.ids.map(function (id, i) {
      const a = e.answers[id];
      let cls = 'ans-cell';
      if (a && a.length) cls += ' done';
      if (i === e.idx) cls += ' current';
      return '<button class="' + cls + '" data-act="jumpExam" data-i="' + i + '">' + (i + 1) + '</button>';
    }).join('');
    App.openModal(
      '<div class="sheet-grab"></div><h3>答题卡</h3>' +
      '<p class="modal-sub">已作答 ' + answeredCount(e) + ' / ' + e.ids.length + ' 题</p>' +
      '<div class="answer-legend"><span><i class="lg-do"></i>已答</span><span><i class="lg-none"></i>未答</span><span><i class="lg-cur"></i>当前</span></div>' +
      '<div class="answer-grid">' + cells + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>继续答题</button><button class="btn primary" data-act="submitExam">交卷</button></div>'
    );
  };

  A.submitExam = function () {
    const e = S.exam;
    if (!e || !isRunning()) return;
    const un = e.ids.length - answeredCount(e);
    App.openModal(
      '<h3>确认交卷</h3>' +
      '<p class="modal-sub">' + (un ? '还有 <b>' + un + '</b> 题未作答，未作答按 0 分计。' : '所有题目都已作答。') + '<br>交卷后不能再修改答案，确定现在交卷吗？</p>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>继续答题</button><button class="btn primary" data-act="confirmSubmitExam">确认交卷</button></div>'
    );
  };

  A.confirmSubmitExam = function () {
    App.closeModal();
    finishExam('manual');
  };

  A.exitExam = function () {
    const e = S.exam;
    if (!e || !isRunning()) return;
    App.openModal(
      '<h3>退出考试</h3>' +
      '<p class="modal-sub">退出会立即交卷，并按当前答案计算成绩。确定要退出并交卷吗？</p>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>继续考试</button><button class="btn danger" data-act="confirmExitExam">退出并交卷</button></div>'
    );
  };

  A.confirmExitExam = function () {
    App.closeModal();
    finishExam('exit');
  };

  A.resumeExam = function () {
    App.closeModal();
    enterFullscreen();
    App.render();
  };

  A.examFullscreen = function () {
    enterFullscreen();
    setTimeout(function () {
      if (S.route === 'exam-run') App.render();
    }, 200);
  };

  A.examFilter = function (el) {
    if (!S.exam) return;
    S.exam.reviewFilter = el.dataset.f || 'all';
    saveExam();
    App.render();
  };

  /* ========================= 启动恢复 ========================= */

  App.initExam = async function () {
    const e = S.exam;
    if (!e || e.status !== 'running') return;
    if (!S.bank || e.bankId !== S.bank.id) { S.exam = null; return; }
    if (Date.now() >= e.endsAt) {
      await finishExam('timeout', true);
      if (location.hash !== '#/exam-result') location.hash = '#/exam-result';
      return;
    }
    if (e.idx == null) e.idx = 0;
    if (location.hash !== '#/exam-run') location.hash = '#/exam-run';
  };

  App.afterRender = function () {
    if (S.route === 'exam') updateExamSummary();
    if (S.route === 'exam-run' && isRunning()) {
      ensureTimer();
      updateClock();
    } else {
      clearTimer();
    }
  };
})();
