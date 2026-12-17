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

  /* ========================= 多套试卷 ========================= */

  function papersOf() {
    if (!S.papers || !S.bank || S.papers.bankId !== S.bank.id) return null;
    return S.papers;
  }

  function usedIdsOf(p) {
    const used = {};
    if (p && p.sets) {
      p.sets.forEach(function (s) {
        (s.ids || []).forEach(function (id) { used[id] = true; });
      });
    }
    return used;
  }

  function usedCountsOf(p) {
    const counts = {};
    if (p && p.sets) {
      p.sets.forEach(function (s) {
        (s.ids || []).forEach(function (id) {
          counts[id] = (Number(counts[id]) || 0) + 1;
        });
      });
    }
    return counts;
  }

  function savePapers() {
    if (!S.papers) return Promise.resolve();
    return DB.set('papers:' + S.papers.bankId, S.papers).catch(function () {});
  }

  function poolOf(type) {
    if (!S.bank || !S.bank.questions) return [];
    return S.bank.questions.filter(function (q) { return q.type === type; });
  }

  /* 错频：错题本次数优先，其次是答错次数、错误率、作答次数 */
  function wrongStat(id) {
    const p = S.progress || {};
    const w = (p.wrong && p.wrong[id]) || null;
    const a = (p.attempts && p.attempts[id]) || null;
    const wrongN = w ? (Number(w.count) || 0) : 0;
    const attN = a ? (Number(a.n) || 0) : 0;
    const okN = a ? (Number(a.ok) || 0) : 0;
    const errN = Math.max(0, attN - okN);
    const rate = attN ? errN / attN : 0;
    return { wrongN: wrongN, attN: attN, errN: errN, rate: rate };
  }

  /* 补齐用的题：先选在已有试卷里出现次数少的，再按错频从高到低。
     这样重复出题时会轮流使用不同题目，不会每套都重复同一批高错频题 */
  function fillPick(type, excludeIds, usage, need, oldUsed) {
    const ex = excludeIds || {};
    const list = poolOf(type).filter(function (q) { return !ex[q.id]; });
    App.shuffle(list);
    list.sort(function (a, b) {
      const ua = Number(usage[a.id]) || 0;
      const ub = Number(usage[b.id]) || 0;
      if (ua !== ub) return ua - ub;
      if (oldUsed) {
        const oa = oldUsed[a.id] ? 1 : 0;
        const ob = oldUsed[b.id] ? 1 : 0;
        if (oa !== ob) return oa - ob;
      }
      const sa = wrongStat(a.id);
      const sb = wrongStat(b.id);
      if (sb.wrongN !== sa.wrongN) return sb.wrongN - sa.wrongN;
      if (sb.errN !== sa.errN) return sb.errN - sa.errN;
      if (sb.rate !== sa.rate) return sb.rate - sa.rate;
      return sb.attN - sa.attN;
    });
    return list.slice(0, need);
  }

  /* 按当前设置估算：按各题型能出的最多套数生成完整卷，再统计零散余题。
     used 不为空时只统计尚未出现在已有试卷中的题（用于追加生成） */
  function planEstimate(config, used) {
    const active = config.filter(function (c) { return c.count > 0; });
    if (!active.length) return { sets: 0, leftover: 0, short: false, fresh: 0 };
    const availOf = function (type) {
      if (!used) return availableOf(type);
      let n = 0;
      const qs = (S.bank && S.bank.questions) || [];
      for (let i = 0; i < qs.length; i++) {
        if (qs[i].type === type && !used[qs[i].id]) n++;
      }
      return n;
    };
    let full = 0;
    active.forEach(function (c) {
      full = Math.max(full, Math.floor(availOf(c.type) / c.count));
    });
    let leftover = 0;
    let short = false;
    let fresh = 0;
    active.forEach(function (c) {
      const avail = availOf(c.type);
      fresh += avail;
      leftover += Math.max(0, avail - full * c.count);
      if (avail < full * c.count) short = true;
    });
    return { sets: full, leftover: leftover, short: short, fresh: fresh };
  }

  function makeSet(no, ids, points, filled, types, meta) {
    const set = {
      no: no,
      ids: ids,
      points: points,
      types: types || {},
      filled: filled || 0,
      status: 'pending',
      attempts: 0,
      wrongIds: [],
      blankIds: [],
      lastAt: 0,
      exam: null
    };
    if (meta) {
      set.config = meta.config;
      set.durationMin = meta.durationMin;
      set.passPct = meta.passPct;
    }
    return set;
  }

  /* 生成整套试卷：套数取各题型能出的最多套数；题量充足的题型各套之间不重复，
     题量不足的题型先把所有题均匀分到各套，再用出现次数少、错频高的题补齐每套题量；
     最后剩余的零散题单独凑成一套，缺的同样补齐 */
  function buildPlan(config, durationMin, passPct, options) {
    const opts = options || {};
    const usedBefore = opts.used || null;
    const oldCounts = opts.counts || null;
    const startNo = Number(opts.startNo) > 0 ? Number(opts.startNo) : 1;
    const active = config.filter(function (c) { return c.count > 0 && availableOf(c.type) > 0; });
    if (!active.length) return null;
    const pools = {};
    active.forEach(function (c) {
      const all = App.shuffle(poolOf(c.type));
      pools[c.type] = usedBefore
        ? all.filter(function (q) { return !usedBefore[q.id]; })
        : all;
    });

    /* 记录每道题在已有试卷 + 本次新卷中的出现次数。
       新题从 0 开始，旧卷里出现过的题保留原次数，补齐时优先用没出过的新题 */
    const usage = {};
    if (oldCounts) {
      Object.keys(oldCounts).forEach(function (id) {
        usage[id] = Number(oldCounts[id]) || 0;
      });
    }

    let full = 0;
    active.forEach(function (c) {
      full = Math.max(full, Math.floor(pools[c.type].length / c.count));
    });

    const meta = { config: config, durationMin: durationMin, passPct: passPct };
    let nextNo = startNo;
    const sets = [];
    for (let i = 0; i < full; i++) {
      const ids = [];
      const points = {};
      const types = {};
      let filled = 0;
      active.forEach(function (c) {
        const pool = pools[c.type];
        const avail = pool.length;
        let chosen = [];
        if (avail >= full * c.count) {
          chosen = pool.slice(i * c.count, (i + 1) * c.count);
        } else {
          /* 题量不足 full 套：均匀分配，保证每道题至少出现一次 */
          const base = Math.floor(avail / full);
          const extra = avail % full;
          let offset = 0;
          for (let j = 0; j < i; j++) offset += base + (j < extra ? 1 : 0);
          const quota = base + (i < extra ? 1 : 0);
          chosen = pool.slice(offset, offset + quota);
        }
        const used = {};
        chosen.forEach(function (q) { used[q.id] = true; });
        if (chosen.length < c.count) {
          const picks = fillPick(c.type, used, usage, c.count - chosen.length, oldCounts);
          picks.forEach(function (q) {
            chosen.push(q);
            used[q.id] = true;
            usage[q.id] = (Number(usage[q.id]) || 0) + 1;
            filled++;
          });
        }
        chosen.forEach(function (q) {
          ids.push(q.id);
          points[q.id] = c.score;
          types[q.id] = c.type;
        });
      });
      sets.push(makeSet(nextNo++, ids, points, filled, types, meta));
    }

    const leftover = {};
    let leftoverN = 0;
    active.forEach(function (c) {
      leftover[c.type] = pools[c.type].slice(full * c.count);
      leftoverN += leftover[c.type].length;
    });

    /* 还有零散题，或没有可用的新题：用出现次数少、错频高的题补齐 */
    if (leftoverN > 0 || full === 0) {
      const ids = [];
      const points = {};
      const types = {};
      let filled = 0;
      active.forEach(function (c) {
        const chosen = [];
        const used = {};
        leftover[c.type].forEach(function (q) {
          if (chosen.length >= c.count) return;
          chosen.push(q);
          used[q.id] = true;
        });
        if (chosen.length < c.count) {
          const picks = fillPick(c.type, used, usage, c.count - chosen.length, oldCounts);
          picks.forEach(function (q) {
            chosen.push(q);
            used[q.id] = true;
            usage[q.id] = (Number(usage[q.id]) || 0) + 1;
            filled++;
          });
        }
        chosen.forEach(function (q) {
          ids.push(q.id);
          points[q.id] = c.score;
          types[q.id] = c.type;
        });
      });
      if (ids.length) sets.push(makeSet(nextNo++, ids, points, filled, types, meta));
    }

    return {
      v: 1,
      bankId: S.bank.id,
      bankName: S.bank.name,
      createdAt: Date.now(),
      config: config,
      durationMin: durationMin,
      passPct: passPct,
      sets: sets
    };
  }

  /* 整理已有试卷：已完成/有考试记录的套卷保持不动，把未考试套卷的题目重新分配，
     让同一道题尽量少地在多套中出现——题库题量足够时各套完全不重复，
     题量不够时均匀分摊（每题出现次数相差最多 1 次），单套内不会重复 */
  function rebalancePapers(p) {
    if (!p || !Array.isArray(p.sets) || !p.sets.length || !S.bank || p.bankId !== S.bank.id) return false;
    const poolCache = {};
    function pool(type) {
      if (!poolCache[type]) poolCache[type] = App.shuffle(poolOf(type));
      return poolCache[type];
    }
    const runningNo = (S.exam && S.exam.status === 'running' && S.exam.bankId === p.bankId) ? S.exam.setNo : null;
    const origIds = p.sets.map(function (s) { return (s.ids || []).slice(); });
    const fixed = p.sets.map(function (s) {
      return s.status !== 'pending' || Number(s.attempts) > 0 || !!s.exam ||
        (s.wrongIds && s.wrongIds.length) || (s.blankIds && s.blankIds.length) ||
        (runningNo != null && s.no === runningNo);
    });
    const usage = {};
    p.sets.forEach(function (s, si) {
      if (!fixed[si]) return;
      (s.ids || []).forEach(function (id) {
        if (S.qmap && S.qmap[id]) usage[id] = (Number(usage[id]) || 0) + 1;
      });
    });

    p.sets.forEach(function (s, si) {
      if (fixed[si]) return;
      const ids = Array.isArray(s.ids) ? s.ids : [];
      const types = s.types || {};
      const points = s.points || {};
      const cfg = Array.isArray(s.config) ? s.config : (Array.isArray(p.config) ? p.config : []);
      const scoreOf = {};
      ids.forEach(function (id) {
        const t = types[id] || (S.qmap[id] && S.qmap[id].type);
        if (!t || (t in scoreOf)) return;
        const pt = Number(points[id]);
        if (pt > 0) scoreOf[t] = pt;
      });
      const slots = ids.map(function (id) {
        const t = types[id] || (S.qmap[id] && S.qmap[id].type) || '';
        if (!t) return null;
        if (!(t in scoreOf)) {
          const c = cfg.find(function (x) { return x.type === t; });
          scoreOf[t] = (c && Number(c.score) > 0) ? Number(c.score) : (DEFAULT_SCORE[t] || 0);
        }
        const q = S.qmap ? S.qmap[id] : null;
        return { id: id, type: t, rebal: !!(q && q.type === t) };
      });
      const orig = {};
      ids.forEach(function (id) { orig[id] = true; });
      const chosen = {};
      const assign = {};
      const byType = {};
      slots.forEach(function (sl, k) {
        if (!sl || !sl.rebal) return;
        if (!byType[sl.type]) byType[sl.type] = [];
        byType[sl.type].push(k);
      });
      Object.keys(byType).forEach(function (t) {
        const list = pool(t).filter(function (q) { return !chosen[q.id]; });
        list.sort(function (a, b) {
          const ua = Number(usage[a.id]) || 0;
          const ub = Number(usage[b.id]) || 0;
          if (ua !== ub) return ua - ub;
          /* 出现次数相同时，尽量保留本套原来的题，减少不必要的变化 */
          const oa = orig[a.id] ? 0 : 1;
          const ob = orig[b.id] ? 0 : 1;
          if (oa !== ob) return oa - ob;
          const sa = wrongStat(a.id);
          const sb = wrongStat(b.id);
          if (sb.wrongN !== sa.wrongN) return sb.wrongN - sa.wrongN;
          if (sb.errN !== sa.errN) return sb.errN - sa.errN;
          if (sb.rate !== sa.rate) return sb.rate - sa.rate;
          return sb.attN - sa.attN;
        });
        const idxs = byType[t];
        for (let j = 0; j < idxs.length; j++) {
          const q = list[j];
          if (!q) break;
          assign[idxs[j]] = q.id;
          chosen[q.id] = true;
          usage[q.id] = (Number(usage[q.id]) || 0) + 1;
        }
      });
      const newIds = [];
      const newPoints = {};
      const newTypes = {};
      slots.forEach(function (sl, k) {
        if (!sl) return;
        const id = assign[k] || sl.id;
        newIds.push(id);
        newTypes[id] = sl.type;
        newPoints[id] = (assign[k] != null) ? (scoreOf[sl.type] || 0)
          : ((Number(points[id]) > 0) ? Number(points[id]) : (scoreOf[sl.type] || 0));
      });
      /* 题目集合没变时保留原来的顺序和分值，避免每次打开都无意义地改写 */
      const sameSet = newIds.length === ids.length &&
        newIds.slice().sort().join('\u0001') === ids.slice().sort().join('\u0001');
      if (!sameSet) {
        s.ids = newIds;
        s.points = newPoints;
        s.types = newTypes;
      }
    });

    /* 重算未考试套卷的 filled（重复出现的题数），并判断是否发生变化 */
    let changed = false;
    const seen = {};
    p.sets.forEach(function (s, si) {
      const before = origIds[si];
      const after = s.ids || [];
      if (before.length !== after.length || before.some(function (id, i) { return id !== after[i]; })) changed = true;
      if (!fixed[si]) {
        let filled = 0;
        after.forEach(function (id) { if (seen[id]) filled++; });
        if (Number(s.filled) !== filled) { s.filled = filled; changed = true; }
      }
      after.forEach(function (id) { seen[id] = (Number(seen[id]) || 0) + 1; });
    });
    return changed;
  }

  App.repairPapers = async function () {
    const p = papersOf();
    if (!p) return false;
    let changed = false;
    try { changed = rebalancePapers(p); } catch (e) { changed = false; }
    if (!changed) return false;
    S.examViewSet = null;
    await savePapers();
    return true;
  };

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

    /* 把本套成绩、错题和逐题作答一起写回试卷列表，按套保留 */
    const plan = papersOf();
    if (plan && e.setNo) {
      const set = plan.sets.find(function (x) { return x.no === e.setNo; });
      if (set) {
        const wrongIds = [];
        const blankIds = [];
        e.ids.forEach(function (id) {
          const q = S.qmap[id];
          if (!q) return;
          const a = e.answers[id] || [];
          if (!a.length) { blankIds.push(id); return; }
          if (!isCorrect(q, a)) wrongIds.push(id);
        });
        set.status = 'done';
        set.attempts = (set.attempts || 0) + 1;
        set.wrongIds = wrongIds;
        set.blankIds = blankIds;
        set.lastAt = e.result.submittedAt;
        set.exam = {
          bankId: e.bankId,
          bankName: e.bankName,
          setNo: e.setNo,
          ids: e.ids.slice(),
          points: Object.assign({}, e.points),
          answers: JSON.parse(JSON.stringify(e.answers)),
          result: Object.assign({}, e.result),
          config: e.config,
          passPct: e.passPct,
          durationMin: e.durationMin,
          startedAt: e.startedAt
        };
        await savePapers();
      }
      S.examViewSet = e.setNo;
    }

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
    const p = papersOf();
    const source = (p && Array.isArray(p.config))
      ? p.config
      : (S.exam && Array.isArray(S.exam.config) ? S.exam.config : null);
    if (source) {
      const c = source.find(function (x) { return x.type === type; });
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
    const p = papersOf();
    if (p && Number(p.durationMin) > 0) return Math.round(p.durationMin);
    const v = S.exam && Number(S.exam.durationMin);
    if (v > 0) return Math.round(v);
    return DEFAULT_DURATION;
  }

  function lastPass() {
    const p = papersOf();
    if (p && Number(p.passPct) > 0) return Math.round(p.passPct);
    const v = S.exam && Number(S.exam.passPct);
    if (v > 0) return Math.round(v);
    return DEFAULT_PASS;
  }

  function readExamForm() {
    if (!S.bank) { App.toast('请先导入题库'); return null; }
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
        return null;
      }
      if (count > avail) {
        App.toast(TYPE_NAMES[type] + '数量不能超过题库的 ' + avail + ' 道');
        countEl.focus();
        return null;
      }
      const score = parseFloat(scoreEl.value);
      if (count > 0) {
        if (!(score > 0)) {
          App.toast('请输入有效的' + TYPE_NAMES[type] + '每题分值');
          scoreEl.focus();
          return null;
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
      return null;
    }
    const durationEl = document.getElementById('exam-duration');
    const passEl = document.getElementById('exam-pass');
    return {
      config: config,
      duration: clampInt(durationEl ? durationEl.value : DEFAULT_DURATION, 1, 300),
      passPct: clampInt(passEl ? passEl.value : DEFAULT_PASS, 1, 100)
    };
  }

  function startSet(no) {
    const p = papersOf();
    if (!p) { App.toast('请先生成试卷'); return; }
    if (S.exam && S.exam.status === 'running') { App.toast('已有考试正在进行中'); return; }
    const set = p.sets.find(function (x) { return x.no === Number(no); });
    if (!set) { App.toast('试卷不存在，请重新生成'); return; }
    const ids = set.ids.filter(function (id) { return !!S.qmap[id]; });
    if (!ids.length) { App.toast('题目已变化，请重新生成试卷'); return; }
    if (ids.length < set.ids.length) {
      App.toast('本套有 ' + (set.ids.length - ids.length) + ' 道题已不在题库中，将跳过', 3200);
    }
    const points = {};
    ids.forEach(function (id) { points[id] = set.points[id] || 0; });
    const now = Date.now();
    const cfg = Array.isArray(set.config) ? set.config : p.config;
    const durationMin = Number(set.durationMin) > 0 ? Number(set.durationMin) : p.durationMin;
    const passPct = Number(set.passPct) > 0 ? Number(set.passPct) : p.passPct;
    S.examViewSet = null;
    S.exam = {
      id: 'e_' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      bankId: S.bank.id,
      bankName: S.bank.name,
      setNo: set.no,
      status: 'running',
      createdAt: now,
      startedAt: now,
      endsAt: now + durationMin * 60000,
      durationMin: durationMin,
      passPct: passPct,
      config: cfg,
      ids: ids,
      points: points,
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
    let sub = '';
    if (n > 0) {
      const p = papersOf();
      const used = p ? usedIdsOf(p) : null;
      const est = planEstimate(cfg, used);
      if (est.sets > 0) {
        sub = (p ? '本次可新增 <b>' : '可生成 <b>') + est.sets + '</b> 套完整卷';
        if (est.leftover > 0) sub += '，剩余 <b>' + est.leftover + '</b> 道零散题再凑 1 套（' + (p ? '共新增 ' : '共 ') + '<b>' + (est.sets + 1) + '</b> 套）';
        if (p) sub += '，保留原有 <b>' + p.sets.length + '</b> 套';
        if (est.short) sub += '；题量不足的题型会优先用出现次数少的题、再按错频高的题补齐每套';
      } else if (p && est.fresh === 0) {
        sub = '现有试卷已覆盖全部题目，本次将用错频最高的题新增 <b>1</b> 套卷（保留原有 <b>' + p.sets.length + '</b> 套）';
      } else if (p) {
        sub = '剩余题目不足一套，本次将用错频最高的题新增 <b>1</b> 套卷（保留原有 <b>' + p.sets.length + '</b> 套）';
      } else {
        sub = '题量不足一套，将用错频最高的题凑 <b>1</b> 套卷';
      }
    }
    el.innerHTML = '<div>' + html + '</div>' + (sub ? '<div class="exam-total-sub">' + sub + '</div>' : '');
  }

  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.classList) return;
    if (e.target.classList.contains('exam-input') && S.route === 'exam') {
      updateExamSummary();
    }
  });

  function papersCard() {
    const p = papersOf();
    if (!p || !p.sets.length) return '';
    const doneN = p.sets.filter(function (s) { return s.status === 'done'; }).length;
    const rows = p.sets.map(function (s) {
      let total = 0;
      s.ids.forEach(function (id) { total += Number(s.points[id]) || 0; });
      const r = s.exam && s.exam.result;
      const wrongN = (s.wrongIds || []).length;
      const done = s.status === 'done';
      const tag = done
        ? '<span class="paper-tag done">已考' + (r ? ' ' + fmtScore(r.score) + ' 分' : '') + '</span>'
        : '<span class="paper-tag todo">未考</span>';
      const meta = s.ids.length + ' 题 · 满分 ' + fmtScore(total) +
        (s.filled ? ' · 补齐 ' + s.filled + ' 题' : '') +
        (done ? ' · 错 ' + wrongN + ' 题' : '') +
        (done && (s.blankIds || []).length ? ' · 未答 ' + s.blankIds.length : '');
      const btns = done
        ? '<button class="btn sm ghost" data-act="startExamSet" data-no="' + s.no + '">重考</button>' +
          '<button class="btn sm soft" data-act="viewExamSet" data-no="' + s.no + '">结果</button>' +
          (wrongN ? '<button class="btn sm danger" data-act="redoExamWrong" data-no="' + s.no + '">重做 ' + wrongN + '</button>' : '')
        : '<button class="btn sm primary" data-act="startExamSet" data-no="' + s.no + '">开始</button>';
      return '<div class="paper-row">' +
        '<div class="paper-no">卷 ' + s.no + '</div>' +
        '<div class="paper-main"><b>' + tag + '<span>' + meta + '</span></b>' +
        '<small>' + (done ? '上次 ' + fmtDateTime(s.lastAt) + ' · 共考 ' + (s.attempts || 1) + ' 次' : '尚未开始') + '</small></div>' +
        '<div class="paper-actions">' + btns + '</div>' +
        '</div>';
    }).join('');
    return '<div class="card papers-card">' +
      '<div class="papers-head"><div class="grow"><b>试卷列表</b><small>共 ' + p.sets.length + ' 套 · 已完成 ' + doneN + ' 套</small></div>' +
      '<button class="btn sm ghost" data-act="generatePapers">增加试卷</button></div>' +
      '<div class="papers-list">' + rows + '</div>' +
      '<p class="papers-note">套数按各题型能出的最多套数计算；题量充足的题型完整卷之间不重复出题，题量不足的题型会先均匀分配，再用出现次数少、错频高的题补齐每套，尽量让各套题目不雷同；最后的零散题单独凑成一套。再次生成会在现有试卷后追加新试卷，优先使用尚未出过的题，原有成绩和错题都会保留。</p>' +
      '</div>';
  }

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
        '<button class="btn sm soft" data-act="viewLastExam">查看结果</button>' +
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
      papersCard() +
      '<p class="muted" style="font-size:12.5px;line-height:1.8;margin:4px 2px 10px">按题型填写每套卷的题量和分值，系统会按各题型能出的最多套数自动拆成多套试卷，并显示能出几套；题量充足的题型各套之间不重复，题量不足的题型先保证每题至少出现一次，再用出现次数少、错频（错得多的）高的题补齐每套，尽量让各套题目不雷同；最后剩下的零散题会再凑成一套。再次生成会在已有试卷后追加新试卷，保留原有成绩和错题。</p>' +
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
      '<p>· 试卷按各题型能出的最多套数自动拆分，题量充足的题型不重复出题，题量不足的先用出现次数少的题、再按错频高的补齐；</p>' +
      '<p>· 再次生成会在现有试卷后追加新卷，优先使用尚未出过的题，原有成绩和错题会保留；</p>' +
      '<p>· 开考后进入全屏，右上角显示倒计时和交卷按钮；</p>' +
      '<p>· 切换页面、应用或退出全屏：第 1 次提醒，第 2 次自动交卷；</p>' +
      '<p>· 考试中会拦截复制、右键和常用快捷键；</p>' +
      '<p>· 答案实时保存，刷新后可继续；时间到自动交卷；</p>' +
      '<p>· 多选题须选全才得分；答错题自动加入错题本，作答计入做题次数；</p>' +
      '<p>· 每套卷的成绩和错题单独保存，考完可以重做本套错题；</p>' +
      '<p>· iPhone Safari 不支持网页强制全屏，仍可考试，但无法锁定全屏。</p>' +
      '</div>' +
      '<button class="btn primary block lg" data-act="generatePapers" style="margin-top:14px"><svg class="ico"><use href="#i-play"></use></svg>' + (papersOf() ? '继续生成试卷' : '生成试卷') + '</button>' +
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
      '<div class="grow"><div class="title">模拟考试</div><div class="sub">' + (e.setNo ? '第 ' + e.setNo + ' 套 · ' : '') + total + ' 题 · 满分 ' + fmtScore(totalScore) + ' 分</div></div>' +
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

  function resultSource() {
    const p = papersOf();
    if (S.examViewSet && p) {
      const st = p.sets.find(function (x) { return x.no === S.examViewSet; });
      if (st && st.exam && st.exam.result) return st.exam;
    }
    return S.exam;
  }

  AppViews['exam-result'] = function () {
    const e = resultSource();
    if (!e || !e.result) {
      return '<div class="page">' + App.subhead('考试结果', '', '#/exam') +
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

    return '<div class="page exam-result-page">' + App.subhead('考试结果', (e.setNo ? '第 ' + e.setNo + ' 套 · ' : '') + esc(e.bankName || ''), '#/exam') +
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
      (e.setNo
        ? '<button class="btn soft grow" data-act="startExamSet" data-no="' + e.setNo + '">再考本套</button>'
        : '<button class="btn soft grow" data-act="go" data-href="#/exam">再考一次</button>') +
      '<button class="btn primary grow" data-act="go" data-href="#/home">返回首页</button></div>' +
      '<div class="sec-title" style="margin-top:20px"><span>逐题解析</span><span class="muted" style="font-size:12px;font-weight:400">答错题目已自动加入错题本</span></div>' +
      '<div class="exam-filter">' +
      '<button class="btn sm ' + (filter === 'all' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="all">全部 ' + e.ids.length + '</button>' +
      '<button class="btn sm ' + (filter === 'wrong' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="wrong">错题 ' + wrongCount + '</button>' +
      '<button class="btn sm ' + (filter === 'blank' ? 'soft' : 'ghost') + '" data-act="examFilter" data-f="blank">未答 ' + blankCount + '</button>' +
      '<button class="btn sm danger" data-act="redoExamWrong" data-no="' + (e.setNo || '') + '"' + (wrongCount ? '' : ' disabled') + '><svg class="ico"><use href="#i-refresh"></use></svg>重做本套错题' + (wrongCount ? ' ' + wrongCount : '') + '</button>' +
      '</div>' +
      '<div class="review-list">' + reviewItems + '</div>' +
      '</div>';
  };

  /* ========================= 操作 ========================= */

  A.generatePapers = function () {
    const f = readExamForm();
    if (!f) return;
    const existing = papersOf();
    const hasExisting = !!(existing && existing.sets.length);
    if (!hasExisting) {
      const est = planEstimate(f.config);
      if (!est.sets && !est.leftover) { App.toast('当前题量不足，无法生成试卷'); return; }
    }
    const go = function () {
      const old = papersOf();
      if (old && old.sets.length) {
        /* 追加模式：保留原有试卷和记录，新试卷接着编号，优先用尚未出过的题 */
        const oldCount = old.sets.length;
        const prevConfig = Array.isArray(old.config) ? old.config : f.config;
        const prevDuration = Number(old.durationMin) > 0 ? Number(old.durationMin) : f.duration;
        const prevPass = Number(old.passPct) > 0 ? Number(old.passPct) : f.passPct;
        old.sets.forEach(function (s) {
          if (!Array.isArray(s.config)) s.config = prevConfig;
          if (!(Number(s.durationMin) > 0)) s.durationMin = prevDuration;
          if (!(Number(s.passPct) > 0)) s.passPct = prevPass;
        });
        const used = usedIdsOf(old);
        const counts = usedCountsOf(old);
        const startNo = old.sets.reduce(function (m, s) {
          return Math.max(m, Number(s.no) || 0);
        }, 0) + 1;
        const add = buildPlan(f.config, f.duration, f.passPct, { used: used, counts: counts, startNo: startNo });
        if (!add || !add.sets.length) { App.toast('生成失败，请检查题库'); return; }
        old.sets = old.sets.concat(add.sets);
        old.config = f.config;
        old.durationMin = f.duration;
        old.passPct = f.passPct;
        old.updatedAt = Date.now();
        S.papers = old;
        S.examViewSet = null;
        savePapers();
        App.render();
        App.toast('已保留原有 ' + oldCount + ' 套，新增 ' + add.sets.length + ' 套，共 ' + old.sets.length + ' 套', 3600);
        return;
      }
      const plan = buildPlan(f.config, f.duration, f.passPct);
      if (!plan || !plan.sets.length) { App.toast('生成失败，请检查题库'); return; }
      S.papers = plan;
      S.examViewSet = null;
      /* 旧试卷映射已失效，清掉上一场考试，避免「上次模拟考试」指向已不存在的套卷 */
      if (S.exam && S.exam.bankId === plan.bankId) {
        S.exam = null;
        DB.del('exam:' + plan.bankId).catch(function () {});
      }
      savePapers();
      App.render();
      App.toast('已生成 ' + plan.sets.length + ' 套试卷', 3200);
    };
    if (hasExisting) {
      App.confirmModal({
        title: '继续生成试卷',
        message: '将在原有 ' + existing.sets.length + ' 套试卷后追加新试卷，优先使用尚未出过的题；原有成绩、错题和重做记录都会保留。确定继续生成吗？',
        confirmText: '追加生成'
      }, go);
    } else {
      go();
    }
  };

  A.startExam = function () {
    const p = papersOf();
    if (p && p.sets.length) {
      const first = p.sets.find(function (s) { return s.status !== 'done'; }) || p.sets[0];
      startSet(first.no);
      return;
    }
    const f = readExamForm();
    if (!f) return;
    const plan = buildPlan(f.config, f.duration, f.passPct);
    if (!plan || !plan.sets.length) { App.toast('生成失败，请检查题库'); return; }
    S.papers = plan;
    S.examViewSet = null;
    savePapers();
    startSet(plan.sets[0].no);
  };

  A.startExamSet = function (el) {
    startSet(parseInt(el.dataset.no, 10));
  };

  A.viewExamSet = function (el) {
    const no = parseInt(el.dataset.no, 10);
    if (!no) return;
    S.examViewSet = no;
    const target = '#/exam-result?set=' + no;
    if (location.hash !== target) location.hash = target;
    App.route();
  };

  A.viewLastExam = function () {
    const no = (S.exam && S.exam.setNo) || 0;
    S.examViewSet = no || null;
    const target = no ? '#/exam-result?set=' + no : '#/exam-result';
    if (location.hash !== target) location.hash = target;
    App.route();
  };

  /* 只重做某一套卷里答错的题，走普通练习模式，不再计时计分 */
  A.redoExamWrong = function (el) {
    let e = null;
    const no = parseInt(el.dataset.no, 10);
    const p = papersOf();
    if (no && p) {
      const st = p.sets.find(function (x) { return x.no === no; });
      if (st && st.exam) e = st.exam;
    }
    if (!e) e = resultSource();
    if (!e || !e.result) return;
    const ids = e.ids.filter(function (id) {
      const q = S.qmap[id];
      const a = e.answers[id] || [];
      return q && a.length && !isCorrect(q, a);
    });
    if (!ids.length) { App.toast('本套没有错题'); return; }
    S.session = {
      mode: 'redo',
      ids: ids,
      idx: 0,
      selected: [],
      revealed: false,
      correct: null,
      judged: false,
      showExp: !!S.settings.autoExplain,
      hidden: false,
      stats: { done: 0, ok: 0 },
      results: {},
      failedIds: [],
      title: e.setNo ? '重做第 ' + e.setNo + ' 套错题' : '重做本套错题'
    };
    App.closeModal();
    if (location.hash !== '#/practice') location.hash = '#/practice';
    App.route();
    window.scrollTo(0, 0);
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
    const e = resultSource();
    if (!e) return;
    e.reviewFilter = el.dataset.f || 'all';
    if (e === S.exam) {
      saveExam();
    } else {
      const p = papersOf();
      const st = p && e.setNo ? p.sets.find(function (x) { return x.no === e.setNo; }) : null;
      if (st && st.exam) {
        st.exam.reviewFilter = e.reviewFilter;
        savePapers();
      }
    }
    App.render();
  };

  /* ========================= 启动恢复 ========================= */

  App.initExam = async function () {
    if (typeof App.repairPapers === 'function') {
      try { await App.repairPapers(); } catch (e) { /* ignore */ }
    }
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
