/* 肖题拾光 - 答题模式 / 背题模式 / 错题本 / 收藏 */
(function () {
  'use strict';

  const App = window.XS.App;
  const S = App.state;
  const P = window.XS.parser;
  const A = App.actions;
  const esc = App.esc;
  const TYPE_NAMES = P.TYPE_NAMES;

  function clamp(n, min, max) {
    n = Number(n) || 0;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function currentQ() {
    const s = S.session;
    if (!s) return null;
    return S.qmap[s.ids[s.idx]] || null;
  }

  function isFill(q) { return q && (q.type === 'fill' || q.type === 'short'); }

  function answerText(q) {
    if (q.type === 'fill' || q.type === 'short') return q.answerText || '（未提供）';
    if (q.type === 'judge') {
      return (q.answer || []).map(function (k) { return App.judgeLabel(q, k); }).join('、');
    }
    return (q.answer || []).join('、');
  }

  function attemptOf(q) {
    return (S.progress && S.progress.attempts && S.progress.attempts[q.id]) || null;
  }

  function attemptText(q) {
    const a = attemptOf(q);
    if (!a || !a.n) return '尚未作答';
    return '做过 ' + a.n + ' 次 · 对 ' + (a.ok || 0) + ' 次';
  }

  /* 分组背题：同一题型内，把正确答案完全相同的题目排在一起 */
  function memorizeGroupIds(questions) {
    const rank = { single: 0, multiple: 1, judge: 2, fill: 3, short: 4 };
    function sig(q) {
      if (!q || !(q.options || []).length || !(q.answer || []).length) return '\uffff';
      return (q.answer || []).slice().sort().join('');
    }
    return questions.map(function (q, i) {
      return { q: q, i: i, rank: rank[q.type] == null ? 9 : rank[q.type], sig: sig(q) };
    }).sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.sig !== b.sig) return a.sig < b.sig ? -1 : 1;
      return a.i - b.i;
    }).map(function (x) { return x.q.id; });
  }

  function attemptCount(id) {
    const a = S.progress && S.progress.attempts && S.progress.attempts[id];
    return a && a.n ? Number(a.n) || 0 : 0;
  }

  // 答错率 = 答错次数 ÷ 总作答次数；没有作答记录但已在错题本里的题按 100% 处理
  function wrongRate(id) {
    const p = S.progress || {};
    const a = p.attempts && p.attempts[id];
    const w = p.wrong && p.wrong[id];
    const n = a ? Number(a.n) || 0 : 0;
    const ok = a ? Number(a.ok) || 0 : 0;
    if (n > 0) return Math.max(0, n - ok) / n;
    return w && w.count ? 1 : 0;
  }

  // 随机练习：做题次数少的在前；次数相同的题随机打乱
  function randomIds(questions) {
    const groups = {};
    questions.forEach(function (q) {
      const n = attemptCount(q.id);
      if (!groups[n]) groups[n] = [];
      groups[n].push(q.id);
    });
    return Object.keys(groups)
      .map(function (n) { return Number(n); })
      .sort(function (a, b) { return a - b; })
      .reduce(function (ids, n) {
        return ids.concat(App.shuffle(groups[n]));
      }, []);
  }

  // 错题本：错误率高的在前；错误率相同按最近答错优先（原默认顺序）
  function wrongCompare(a, b) {
    const diff = wrongRate(b.id) - wrongRate(a.id);
    if (diff) return diff;
    const p = S.progress || {};
    const wa = (p.wrong && p.wrong[a.id] && p.wrong[a.id].lastAt) || 0;
    const wb = (p.wrong && p.wrong[b.id] && p.wrong[b.id].lastAt) || 0;
    return wb - wa;
  }

  function noteOf(q) {
    return (S.progress && S.progress.notes && S.progress.notes[q.id]) || null;
  }

  function noteBlock(q) {
    const n = noteOf(q);
    if (!n || !n.text) return '';
    return '<div class="note-card">' +
      '<div class="note-head"><b><svg class="ico" style="width:17px;height:17px"><use href="#i-edit"></use></svg>我的笔记</b>' +
      '<button class="note-edit" data-act="editNote" data-id="' + q.id + '">编辑</button></div>' +
      '<p>' + esc(n.text) + '</p></div>';
  }

  function recordAnswer(q, choice, ok) {
    const p = S.progress;
    if (!p) return;
    p.answered[q.id] = { ok: !!ok, choice: choice || [], at: Date.now() };
    if (!p.attempts) p.attempts = {};
    const a = p.attempts[q.id] || { n: 0, ok: 0, lastAt: 0 };
    a.n = (a.n || 0) + 1;
    if (ok) a.ok = (a.ok || 0) + 1;
    a.lastAt = Date.now();
    p.attempts[q.id] = a;
    if (ok) {
      if (S.settings.removeWrongOnCorrect && p.wrong[q.id]) delete p.wrong[q.id];
    } else if (S.settings.wrongAutoAdd) {
      const w = p.wrong[q.id] || { count: 0, lastAt: 0 };
      w.count = (w.count || 0) + 1;
      w.lastAt = Date.now();
      p.wrong[q.id] = w;
    }
    const k = App.dayKey();
    if (!p.days[k]) p.days[k] = { n: 0, ok: 0 };
    p.days[k].n++;
    if (ok) p.days[k].ok++;
    App.saveProgress();
  }

  function sessionStat(s, ok) {
    s.stats.done++;
    if (ok) s.stats.ok++;
  }

  // 记录本组练习中每道题的结果；failedIds 记录本组答错过的题，用于“重做本次错题”
  function markSessionResult(s, q, ok) {
    if (!s || !q) return;
    if (!s.results) s.results = {};
    s.results[q.id] = !!ok;
    if (!ok) {
      if (!s.failedIds) s.failedIds = [];
      if (s.failedIds.indexOf(q.id) < 0) s.failedIds.push(q.id);
    }
  }

  function gradeSelection() {
    const s = S.session;
    const q = currentQ();
    if (!s || !q || s.revealed) return;
    if (!s.selected.length) return;
    const ans = (q.answer || []).slice().sort();
    const sel = s.selected.slice().sort();
    const ok = ans.length === sel.length && ans.every(function (v, i) { return v === sel[i]; });
    s.revealed = true;
    s.correct = ok;
    s.judged = true;
    s.showExp = !!S.settings.autoExplain || !ok;
    s.stats.lastOk = ok;
    recordAnswer(q, sel, ok);
    sessionStat(s, ok);
    markSessionResult(s, q, ok);
    if (s.mode === 'seq') S.progress.lastIndex = s.idx;
    App.saveProgress();
    App.render();
    setTimeout(function () {
      const el = document.querySelector('.explain, .result-banner');
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.top > window.innerHeight - 140 || rect.bottom < 80) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }, 60);
  }

  function pickKey(key) {
    const s = S.session;
    const q = currentQ();
    if (!s || !q || s.revealed) return;
    if (isFill(q)) return;
    if (q.type === 'multiple') {
      const i = s.selected.indexOf(key);
      if (i >= 0) s.selected.splice(i, 1);
      else s.selected.push(key);
      App.render();
      return;
    }
    s.selected = [key];
    gradeSelection();
  }

  function canNext() {
    const s = S.session;
    if (!s) return false;
    // 背题模式只需浏览，不需要答题或自评，任何时候都可以翻页
    if (s.mode === 'memorize') return true;
    if (!s.revealed) return false;
    const q = currentQ();
    if (isFill(q) && !s.judged) return false;
    return true;
  }

  function move(delta) {
    const s = S.session;
    if (!s) return;
    const next = s.idx + delta;
    if (next < 0) return;
    if (next >= s.ids.length) {
      if (delta > 0) finishSession();
      return;
    }
    s.idx = next;
    s.selected = [];
    s.revealed = false;
    s.correct = null;
    s.judged = false;
    s.showExp = !!S.settings.autoExplain;
    s.hidden = false;
    if (s.mode === 'seq') S.progress.lastIndex = next;
    if (s.mode === 'memorize') {
      if (s.order === 'group') S.progress.memorizeGroupIndex = next;
      else S.progress.memorizeIndex = next;
    }
    App.saveProgress();
    App.render();
    window.scrollTo(0, 0);
  }

  function nextQuestion() {
    if (!canNext()) return;
    move(1);
  }

  function finishSession() {
    const s = S.session;
    if (!s) return;
    if (s.mode === 'memorize') {
      App.openModal('<button class="icon-btn modal-close" data-close aria-label="关闭"><svg class="ico"><use href="#i-close"></use></svg></button>' +
        '<div class="sheet-grab"></div><h3>已经到最后一题啦</h3><p class="modal-sub">背题模式已看到最后一题。</p>' +
        '<div class="modal-actions"><button class="btn ghost" data-close>继续看</button><button class="btn primary" data-act="exitPractice">返回首页</button></div>');
      return;
    }
    const done = s.stats.done;
    const ok = s.stats.ok;
    const rate = done ? Math.round((ok / done) * 100) : 0;
    const modeName = s.title || '练习';
    const wrongLeft = (s.failedIds || []).filter(function (id) { return s.ids.indexOf(id) >= 0; });
    const redoBtn = wrongLeft.length
      ? '<button class="btn primary" data-act="redoSessionWrong" style="flex:1 1 100%"><svg class="ico"><use href="#i-refresh"></use></svg>重做本次答错的 ' + wrongLeft.length + ' 题</button>'
      : '';
    App.openModal(
      '<button class="icon-btn modal-close" data-close aria-label="关闭"><svg class="ico"><use href="#i-close"></use></svg></button>' +
      '<div class="sheet-grab"></div>' +
      '<div class="center" style="padding:8px 0 4px">' +
      '<div class="continue-ico" style="width:62px;height:62px;margin:0 auto 12px;background:var(--green-soft);color:var(--green)"><svg class="ico" style="width:30px;height:30px"><use href="#i-check"></use></svg></div>' +
      '<h3 style="margin-bottom:4px">本组练习完成</h3>' +
      '<p class="modal-sub" style="margin-bottom:10px">' + esc(modeName) + ' · 共作答 ' + done + ' 题</p>' +
      '<div style="font-size:34px;font-weight:800;color:var(--primary);line-height:1.2">' + rate + '<span style="font-size:16px">%</span></div>' +
      '<p class="muted" style="font-size:12px;margin-top:4px">答对 ' + ok + ' 题 · 答错 ' + (done - ok) + ' 题' +
      (wrongLeft.length ? ' · 可只重做答错的题' : ' · 全部答对') + '</p>' +
      '</div>' +
      '<div class="modal-actions" style="flex-wrap:wrap">' + redoBtn +
      '<button class="btn ghost" data-act="exitPractice">返回首页</button>' +
      '<button class="btn ' + (wrongLeft.length ? 'soft' : 'primary') + '" data-act="restartSession" data-fromstart="1">再来一组</button></div>',
      { dismissible: true }
    );
  }

  function start(mode, fromStart, opts) {
    const bank = S.bank;
    if (!bank) {
      App.toast('请先导入题库');
      location.hash = '#/import';
      return;
    }
    const p = S.progress;
    const questions = bank.questions;
    let ids = [];
    let title = '';
    let idx = 0;

    if (mode === 'memorize') {
      const order = (opts && opts.order === 'group') ? 'group' : ((opts && opts.order === 'seq') ? 'seq' : (S.settings.memorizeOrder === 'group' ? 'group' : 'seq'));
      ids = order === 'group' ? memorizeGroupIds(questions) : questions.map(function (q) { return q.id; });
      title = order === 'group' ? '背题模式 · 同答案分组' : '背题模式 · 题库顺序';
      const idxKey = order === 'group' ? 'memorizeGroupIndex' : 'memorizeIndex';
      idx = fromStart ? 0 : clamp(p[idxKey] || 0, 0, ids.length - 1);
      S.session = {
        mode: mode, order: order, ids: ids, idx: idx, selected: [], revealed: true, correct: null, judged: false,
        showExp: true, hidden: false, stats: { done: 0, ok: 0 }, results: {}, failedIds: [], title: title
      };
      location.hash = '#/memorize';
      App.render();
      return;
    }

    if (mode === 'seq') {
      ids = questions.map(function (q) { return q.id; });
      title = '顺序练习';
      idx = fromStart ? 0 : clamp(p.lastIndex || 0, 0, ids.length - 1);
    } else if (mode === 'random') {
      ids = randomIds(questions);
      title = '随机练习';
      idx = 0;
    } else if (mode === 'wrong') {
      const keys = Object.keys(p.wrong);
      ids = questions.filter(function (q) { return keys.indexOf(q.id) >= 0; })
        .sort(wrongCompare)
        .map(function (q) { return q.id; });
      title = '错题练习';
      if (!ids.length) { App.toast('错题本是空的，先去练习吧'); return; }
      idx = 0;
    } else if (mode === 'fav') {
      const keys = Object.keys(p.favs);
      ids = questions.filter(function (q) { return keys.indexOf(q.id) >= 0; }).map(function (q) { return q.id; });
      title = '收藏练习';
      if (!ids.length) { App.toast('还没有收藏题目'); return; }
      idx = 0;
    } else {
      return;
    }

    S.session = {
      mode: mode, ids: ids, idx: idx, selected: [], revealed: false, correct: null, judged: false,
      showExp: !!S.settings.autoExplain, hidden: false, stats: { done: 0, ok: 0 }, results: {}, failedIds: [], title: title
    };
    if (mode === 'seq') S.progress.lastIndex = idx;
    App.saveProgress();
    location.hash = '#/practice';
    App.render();
  }

  A.start = function (el) {
    start(el.dataset.mode || 'seq', el.dataset.fromstart === '1');
  };

  /* 背题顺序选择：题库顺序 / 同答案分组 */
  A.startMemorize = function (el) {
    const order = el.dataset.order === 'group' ? 'group' : 'seq';
    S.settings.memorizeOrder = order;
    App.saveSettings();
    App.closeModal();
    start('memorize', false, { order: order });
  };

  A.memorizeOptions = function () {
    if (!S.bank) {
      App.toast('请先导入题库');
      location.hash = '#/import';
      return;
    }
    const st = S.settings || {};
    if (st.memorizeAsk === false) {
      start('memorize', false, { order: st.memorizeOrder === 'group' ? 'group' : 'seq' });
      return;
    }
    const cur = st.memorizeOrder === 'group' ? 'group' : 'seq';
    const card = function (order, icon, title, desc) {
      return '<button class="mem-order-card' + (cur === order ? ' active' : '') + '" data-act="startMemorize" data-order="' + order + '">' +
        '<span class="mem-order-ico"><svg class="ico"><use href="#i-' + icon + '"></use></svg></span>' +
        '<span class="mem-order-main"><b>' + title + '</b><small>' + desc + '</small></span>' +
        '<svg class="ico arrow"><use href="#i-right"></use></svg></button>';
    };
    App.openModal(
      '<button class="icon-btn modal-close" data-close aria-label="关闭"><svg class="ico"><use href="#i-close"></use></svg></button>' +
      '<h3 style="margin-bottom:4px">选择背题顺序</h3>' +
      '<p class="modal-sub" style="margin-bottom:14px">两种顺序都可以随时在「我的 → 设置」里更换</p>' +
      card('seq', 'list', '题库顺序', '按题库原本的题号从第一题看到最后一题') +
      card('group', 'layers', '同答案分组', '正确答案相同的题排在一起，方便记规律') +
      '<p class="guess-note" style="margin-top:12px">同答案分组会先按题型分开，再按正确答案的字母组合排列；题干和选项本身不变。</p>',
      { dismissible: true }
    );
  };

  A.restartSession = function () {
    App.closeModal();
    const s = S.session;
    if (!s) return;
    if (s.mode === 'single' || s.mode === 'redo') {
      S.session = {
        mode: s.mode, ids: s.ids.slice(), idx: 0, selected: [], revealed: false, correct: null, judged: false,
        showExp: !!S.settings.autoExplain, hidden: false, stats: { done: 0, ok: 0 }, results: {}, failedIds: [], title: s.title || '单题练习'
      };
      App.render();
      window.scrollTo(0, 0);
      return;
    }
    start(s.mode, true, s.mode === 'memorize' ? { order: s.order } : null);
  };

  // 只重做本组答错过的题；完成后如果还有错题，会再次出现这个按钮，直到全部答对
  A.redoSessionWrong = function () {
    App.closeModal();
    const s = S.session;
    if (!s) return;
    const ids = (s.failedIds || []).filter(function (id) { return s.ids.indexOf(id) >= 0; });
    if (!ids.length) return;
    const isWrongMode = s.mode === 'wrong' || s.mode === 'redo';
    S.session = {
      mode: 'redo',
      ids: ids.slice(),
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
      title: (s.mode === 'redo' && s.title) || (isWrongMode ? '错题重刷' : '重做本次错题')
    };
    if (location.hash !== '#/practice') location.hash = '#/practice';
    App.render();
    window.scrollTo(0, 0);
  };

  A.exitPractice = function () {
    App.saveProgress(true);
    S.session = null;
    App.closeModal();
    location.hash = '#/home';
    App.render();
  };

  A.pick = function (el) {
    pickKey(el.dataset.key);
  };

  A.confirmMulti = function () {
    gradeSelection();
  };

  A.revealFill = function () {
    const s = S.session;
    if (!s) return;
    s.revealed = true;
    s.correct = null;
    s.judged = false;
    s.showExp = true;
    App.render();
  };

  A.selfJudge = function (el) {
    const s = S.session;
    const q = currentQ();
    if (!s || !q || !s.revealed || s.judged) return;
    const ok = el.dataset.ok === '1';
    s.correct = ok;
    s.judged = true;
    s.showExp = true;
    recordAnswer(q, [], ok);
    sessionStat(s, ok);
    markSessionResult(s, q, ok);
    if (s.mode === 'seq') S.progress.lastIndex = s.idx;
    App.saveProgress();
    App.render();
  };

  A.prev = function () { move(-1); };
  A.next = function () { nextQuestion(); };

  A.toggleFav = function () {
    const q = currentQ();
    if (!q || !S.progress) return;
    if (S.progress.favs[q.id]) {
      delete S.progress.favs[q.id];
      App.toast('已取消收藏');
    } else {
      S.progress.favs[q.id] = true;
      App.toast('已收藏本题');
    }
    App.saveProgress();
    App.render();
  };

  A.toggleExp = function () {
    const s = S.session;
    if (!s) return;
    s.showExp = !s.showExp;
    App.render();
  };

  A.toggleMemAnswer = function () {
    const s = S.session;
    if (!s) return;
    s.hidden = !s.hidden;
    App.render();
  };

  A.answerCard = function () {
    const s = S.session;
    if (!s) return;
    const cells = s.ids.map(function (id, i) {
      const q = S.qmap[id];
      if (!q) return '';
      const r = s.results ? s.results[id] : undefined;
      let cls = 'ans-cell';
      if (r === true) cls += ' ok';
      else if (r === false) cls += ' bad';
      if (i === s.idx) cls += ' current';
      return '<button class="' + cls + '" data-jump="' + i + '">' + (i + 1) + '</button>';
    }).join('');
    const answeredCount = s.ids.filter(function (id) {
      return s.results && Object.prototype.hasOwnProperty.call(s.results, id);
    }).length;
    App.openModal(
      '<div class="sheet-grab"></div><h3>答题卡</h3>' +
      '<p class="modal-sub">已作答 ' + answeredCount + ' / ' + s.ids.length + ' 题</p>' +
      '<div class="answer-legend"><span><i class="lg-do"></i>答对</span><span><i class="lg-wrong"></i>答错</span><span><i class="lg-cur"></i>当前</span><span><i class="lg-none"></i>未答</span></div>' +
      '<div class="answer-grid">' + cells + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>继续答题</button><button class="btn soft" data-act="restartSession">重新开始</button></div>'
    );
    document.querySelectorAll('#modal-root [data-jump]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const i = Number(btn.dataset.jump);
        s.idx = i;
        s.selected = [];
        s.revealed = false;
        s.correct = null;
        s.judged = false;
        s.showExp = !!S.settings.autoExplain;
        s.hidden = false;
        if (s.mode === 'seq') S.progress.lastIndex = i;
        if (s.mode === 'memorize') {
          if (s.order === 'group') S.progress.memorizeGroupIndex = i;
          else S.progress.memorizeIndex = i;
        }
        App.saveProgress();
        App.closeModal();
        App.render();
        window.scrollTo(0, 0);
      });
    });
  };

  /* ========================= 答题模式视图 ========================= */

  App.views.practice = function () {
    const s = S.session;
    if (!s) return '';
    const q = currentQ();
    if (!q) {
      return '<div class="practice-page"><div class="empty" style="margin-top:40px"><h3>题目不存在</h3><p>该题可能已被删除。</p><button class="btn primary" data-act="go" data-href="#/home">返回首页</button></div></div>';
    }
    const total = s.ids.length;
    const pos = s.idx + 1;
    const fav = !!S.progress.favs[q.id];
    const note = noteOf(q);
    const hasNote = !!(note && note.text);
    const attText = attemptText(q);
    const fill = isFill(q);
    const multi = q.type === 'multiple';
    const inSessionAnswered = s.ids.filter(function (id) {
      return s.results && Object.prototype.hasOwnProperty.call(s.results, id);
    }).length;

    let optionsHtml = '';
    if (!fill) {
      const judge = q.type === 'judge';
      const jm = judge ? App.judgeMeta(q) : null;
      const opts = judge ? [jm.yes, jm.no].filter(Boolean) : q.options;
      optionsHtml = '<div class="options' + (judge ? ' judge-options' : '') + '">' + opts.map(function (o) {
        const isYes = judge && o.key === jm.yesKey;
        const label = judge ? (isYes ? '正确' : '错误') : o.text;
        let cls = 'opt';
        if (s.revealed) {
          if ((q.answer || []).indexOf(o.key) >= 0) cls += ' correct';
          else if (s.selected.indexOf(o.key) >= 0) cls += ' wrong';
          else cls += ' dim';
        } else if (s.selected.indexOf(o.key) >= 0) {
          cls += ' selected';
        }
        const icon = s.revealed ? ((q.answer || []).indexOf(o.key) >= 0 ? 'i-check' : (s.selected.indexOf(o.key) >= 0 ? 'i-close' : '')) : '';
        const keyHtml = judge
          ? '<span class="opt-key judge-key"><svg class="ico"><use href="#i-' + (isYes ? 'check' : 'close') + '"></use></svg></span>'
          : '<span class="opt-key">' + esc(o.key) + '</span>';
        return '<button class="' + cls + '" data-act="pick" data-key="' + o.key + '"' + (s.revealed ? ' disabled' : '') + '>' +
          keyHtml +
          '<span class="opt-text">' + esc(label) + '</span>' +
          (icon ? '<svg class="ico opt-mark"><use href="#i-' + icon + '"></use></svg>' : '') +
          '</button>';
      }).join('') + '</div>';
    }

    let resultHtml = '';
    if (s.revealed && s.judged) {
      resultHtml = s.correct
        ? '<div class="result-banner ok"><svg class="ico"><use href="#i-check"></use></svg>回答正确' + (q.type === 'multiple' ? ' · 答案 ' + answerText(q) : '') + '</div>'
        : '<div class="result-banner bad"><svg class="ico"><use href="#i-x-circle"></use></svg>回答错误 · 正确答案：' + esc(answerText(q)) + '</div>';
    } else if (s.revealed && fill && !s.judged) {
      resultHtml = '<div class="result-banner" style="background:var(--primary-soft);color:var(--primary)"><svg class="ico"><use href="#i-info"></use></svg>参考答案：' + esc(answerText(q)) + '</div>' +
        '<div class="self-judge"><button class="btn green" data-act="selfJudge" data-ok="1"><svg class="ico"><use href="#i-check"></use></svg>我答对了</button>' +
        '<button class="btn danger" data-act="selfJudge" data-ok="0"><svg class="ico"><use href="#i-close"></use></svg>我答错了</button></div>';
    }

    let explainHtml = '';
    if (s.revealed) {
      if (s.showExp) {
        explainHtml = '<div class="explain">' +
          '<div class="explain-head"><b><svg class="ico" style="width:17px;height:17px"><use href="#i-book"></use></svg>答案解析</b>' +
          '<span class="explain-answer">正确答案：<strong>' + esc(fill ? (q.answerText || '') : answerText(q)) + '</strong></span></div>' +
          (q.explanation ? '<p>' + esc(q.explanation) + '</p>' : '<p class="no-exp">本题暂无详细解析。</p>') +
          (q.explanationSource === 'ai' ? '<div class="ai-made">AI 生成，仅供参考</div>' : '') +
          '</div>';
      } else {
        explainHtml = '<button class="btn ghost block mt12" data-act="toggleExp"><svg class="ico"><use href="#i-book"></use></svg>查看本题解析</button>';
      }
    }

    let aiHtml = '';
    if (s.revealed && App.AI && App.AI.feedbackButtons) {
      aiHtml = App.AI.feedbackButtons(q, {
        ok: s.judged ? !!s.correct : null,
        userAnswer: s.selected
      });
    }

    let primary = '';
    if (!s.revealed) {
      if (multi) primary = '<button class="btn primary" data-act="confirmMulti"' + (s.selected.length ? '' : ' disabled') + '>确认答案</button>';
      else if (fill) primary = '<button class="btn primary" data-act="revealFill">查看答案</button>';
      else primary = '<button class="btn primary" disabled>请选择答案</button>';
    } else if (fill && !s.judged) {
      primary = '<button class="btn primary" disabled>请先自评</button>';
    } else {
      primary = '<button class="btn primary" data-act="next">' + (s.idx >= total - 1 ? '完成练习' : '下一题') + '</button>';
    }

    const hint = !s.revealed && multi ? '<p class="muted" style="font-size:12px;margin:10px 2px 0">多选题，选好后点击底部「确认答案」</p>'
      : (!s.revealed && fill ? '<p class="muted" style="font-size:12px;margin:10px 2px 0">先在心里作答，再查看参考答案</p>' : '');

    return '<div class="practice-page">' +
      '<div class="p-head">' +
      '<button class="icon-btn" data-act="exitPractice" aria-label="返回"><svg class="ico"><use href="#i-back"></use></svg></button>' +
      '<div class="grow"><div class="title">' + esc(s.title) + '</div><div class="sub">' + TYPE_NAMES[q.type] + ' · ' + attText + '</div></div>' +
      '<button class="icon-btn note-head-btn' + (hasNote ? ' has-note' : '') + '" data-act="editNote" data-id="' + q.id + '" aria-label="笔记"><svg class="ico"><use href="#i-edit"></use></svg></button>' +
      '<button class="icon-btn" data-act="toggleFav" aria-label="收藏" style="' + (fav ? 'color:var(--yellow);background:#fff8e1;border-color:#ffe9a8' : '') + '"><svg class="ico' + (fav ? ' fill' : '') + '"><use href="#i-star"></use></svg></button>' +
      '</div>' +
      '<div class="p-progress"><div class="row"><span>第 <b>' + pos + '</b> / ' + total + ' 题</span><span>本组已答 ' + inSessionAnswered + '</span></div><div class="bar"><i style="width:' + Math.round((pos / total) * 100) + '%"></i></div></div>' +
      '<div class="card qcard">' +
      '<div class="q-top"><span class="chip ' + (q.type === 'multiple' ? 'violet' : q.type === 'judge' ? 'orange' : q.type === 'fill' ? 'green' : '') + '">' + TYPE_NAMES[q.type] + '</span>' +
      '<span class="q-index">NO.' + pos + '</span></div>' +
      '<div class="stem">' + esc(q.stem) + '</div>' +
      optionsHtml + hint + resultHtml + explainHtml + aiHtml + (s.revealed ? noteBlock(q) : '') +
      '</div>' +
      '<div class="pfoot"><div class="pfoot-inner">' +
      '<button class="btn ghost mid" data-act="prev"' + (s.idx === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn ghost mid answer-card-btn" data-act="answerCard"><svg class="ico"><use href="#i-list"></use></svg>答题卡<span class="count">' + inSessionAnswered + '</span></button>' +
      primary +
      '</div></div></div>';
  };

  /* ========================= 背题模式视图 ========================= */

  App.views.memorize = function () {
    const s = S.session;
    if (!s) return '';
    const q = currentQ();
    if (!q) return '<div class="practice-page"><div class="empty" style="margin-top:40px"><h3>题目不存在</h3><button class="btn primary" data-act="go" data-href="#/home">返回首页</button></div></div>';
    const total = s.ids.length;
    const pos = s.idx + 1;
    const fav = !!S.progress.favs[q.id];
    const note = noteOf(q);
    const hasNote = !!(note && note.text);
    const fill = isFill(q);
    const hidden = !!s.hidden;

    let optionsHtml = '';
    if (!fill) {
      const judge = q.type === 'judge';
      const jm = judge ? App.judgeMeta(q) : null;
      const opts = judge ? [jm.yes, jm.no].filter(Boolean) : q.options;
      optionsHtml = '<div class="options' + (judge ? ' judge-options' : '') + '">' + opts.map(function (o) {
        const isYes = judge && o.key === jm.yesKey;
        const label = judge ? (isYes ? '正确' : '错误') : o.text;
        const correct = (q.answer || []).indexOf(o.key) >= 0;
        let cls = 'opt';
        if (!hidden && correct) cls += ' correct';
        else if (!hidden) cls += ' dim';
        const keyHtml = judge
          ? '<span class="opt-key judge-key"><svg class="ico"><use href="#i-' + (isYes ? 'check' : 'close') + '"></use></svg></span>'
          : '<span class="opt-key">' + esc(o.key) + '</span>';
        return '<div class="' + cls + '">' +
          keyHtml +
          '<span class="opt-text">' + esc(label) + '</span>' +
          (!hidden && correct ? '<svg class="ico opt-mark" style="opacity:1;color:var(--green)"><use href="#i-check"></use></svg>' : '') +
          '</div>';
      }).join('') + '</div>';
    }

    const memAi = (!hidden && App.AI && App.AI.feedbackButtons)
      ? App.AI.feedbackButtons(q, { ok: null, userAnswer: [] })
      : '';

    const answerBlock = hidden
      ? '<div class="mem-hidden" data-act="toggleMemAnswer"><svg class="ico" style="width:20px;height:20px;margin-bottom:4px"><use href="#i-eye"></use></svg><div>点击显示答案与解析</div></div>'
      : ('<div class="mem-answer"><svg class="ico"><use href="#i-check"></use></svg>正确答案：' + esc(fill ? (q.answerText || '') : answerText(q)) + '</div>' +
        '<div class="explain" style="margin-top:12px">' +
        '<div class="explain-head"><b><svg class="ico" style="width:17px;height:17px"><use href="#i-book"></use></svg>详细解析</b></div>' +
        (q.explanation ? '<p>' + esc(q.explanation) + '</p>' : '<p class="no-exp">本题暂无详细解析。</p>') +
        (q.explanationSource === 'ai' ? '<div class="ai-made">AI 生成，仅供参考</div>' : '') +
        '</div>' +
        memAi);

    return '<div class="practice-page mem-swipe">' +
      '<div class="p-head">' +
      '<button class="icon-btn" data-act="exitPractice" aria-label="返回"><svg class="ico"><use href="#i-back"></use></svg></button>' +
      '<div class="grow"><div class="title">背题模式</div><div class="sub">' + TYPE_NAMES[q.type] + ' · ' + (s.order === 'group' ? '同答案分组' : '题库顺序') + ' · ' + attemptText(q) + '</div></div>' +
      '<button class="icon-btn note-head-btn' + (hasNote ? ' has-note' : '') + '" data-act="editNote" data-id="' + q.id + '" aria-label="笔记"><svg class="ico"><use href="#i-edit"></use></svg></button>' +
      '<button class="icon-btn" data-act="toggleFav" aria-label="收藏" style="' + (fav ? 'color:var(--yellow);background:#fff8e1;border-color:#ffe9a8' : '') + '"><svg class="ico' + (fav ? ' fill' : '') + '"><use href="#i-star"></use></svg></button>' +
      '</div>' +
      '<div class="p-progress"><div class="row"><span>第 <b>' + pos + '</b> / ' + total + ' 题</span><span>' + (hidden ? '自测中 · 答案已隐藏' : '直接记忆答案与解析') + '</span></div><div class="bar"><i style="width:' + Math.round((pos / total) * 100) + '%"></i></div></div>' +
      '<div class="card memorize-card">' +
      '<div class="q-top"><span class="chip ' + (q.type === 'multiple' ? 'violet' : q.type === 'judge' ? 'orange' : q.type === 'fill' ? 'green' : '') + '">' + TYPE_NAMES[q.type] + '</span><span class="q-index">NO.' + pos + '</span></div>' +
      '<div class="stem">' + esc(q.stem) + '</div>' +
      optionsHtml + answerBlock + (hidden ? '' : noteBlock(q)) +
      '</div>' +
      '<p class="mem-tip">' + (hidden ? '先回忆答案，再点击卡片揭晓' : '已显示答案，可点击「隐藏答案」进行自测') + '</p>' +
      '<div class="pfoot"><div class="pfoot-inner">' +
      '<button class="btn ghost mid" data-act="prev"' + (s.idx === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn soft mid" data-act="toggleMemAnswer">' + (hidden ? '显示答案' : '隐藏答案') + '</button>' +
      '<button class="btn primary" data-act="next">' + (s.idx >= total - 1 ? '完成背题' : '下一题') + '</button>' +
      '</div></div></div>';
  };

  /* ========================= 错题本 / 收藏 ========================= */

  function renderList(mode) {
    const title = mode === 'wrong' ? '错题本' : '我的收藏';
    if (!S.bank) {
      return '<div class="page">' + App.subhead(title) +
        '<div class="empty" style="margin-top:20px"><div class="empty-ico"><svg class="ico"><use href="#i-' + (mode === 'wrong' ? 'x-circle' : 'star') + '"></use></svg></div><h3>还没有题库</h3><p>导入题库后，系统会自动记录错题和收藏。</p><button class="btn primary" data-act="goImport">导入题库</button></div></div>';
    }
    const p = S.progress;
    const isWrong = mode === 'wrong';
    const keys = Object.keys(isWrong ? p.wrong : p.favs);
    const qs = S.bank.questions.filter(function (q) { return keys.indexOf(q.id) >= 0; });
    if (isWrong) {
      qs.sort(wrongCompare);
    }

    const list = qs.map(function (q) {
      const st = p.answered[q.id];
      const att = p.attempts && p.attempts[q.id];
      const note = p.notes && p.notes[q.id];
      const bits = [];
      if (isWrong) {
        const wrongN = att && att.n ? Math.max(0, Number(att.n) - Number(att.ok || 0)) : (p.wrong[q.id].count || 1);
        bits.push('答错 ' + wrongN + ' 次');
        bits.push('错误率 ' + Math.round(wrongRate(q.id) * 100) + '%');
      }
      if (att && att.n) bits.push('做过 ' + att.n + ' 次 · 对 ' + (att.ok || 0) + ' 次');
      const extra = bits.join(' · ') || (isWrong ? '' : '已收藏');
      return '<div class="q-list-item">' +
        '<div class="ql-top"><span class="chip ' + (q.type === 'multiple' ? 'violet' : q.type === 'judge' ? 'orange' : q.type === 'fill' ? 'green' : '') + '">' + TYPE_NAMES[q.type] + '</span>' +
        '<span class="muted" style="font-size:11.5px">' + extra + '</span></div>' +
        '<div class="ql-stem" data-act="practiceOne" data-id="' + q.id + '" data-mode="' + mode + '">' + esc(q.stem) + '</div>' +
        (note && note.text ? '<div class="ql-note" data-act="editNote" data-id="' + q.id + '"><b>笔记</b>' + esc(note.text) + '</div>' : '') +
        '<div class="ql-foot"><small>' + (st ? (st.ok ? '最近答对' : '最近答错') : '尚未作答') + '</small>' +
        '<div class="ql-actions">' +
        '<button class="btn sm soft" data-act="practiceOne" data-id="' + q.id + '" data-mode="' + mode + '">练习</button>' +
        '<button class="icon-btn plain ai-mini" data-act="aiAsk" data-id="' + q.id + '" data-kind="' + (isWrong ? 'wrong' : 'ask') + '" aria-label="问 AI" title="' + (isWrong ? 'AI 分析错因' : '问 AI') + '" style="width:30px;height:30px"><svg class="ico" style="width:16px;height:16px"><use href="#i-spark"></use></svg></button>' +
        '<button class="icon-btn plain' + (note && note.text ? ' has-note' : '') + '" data-act="editNote" data-id="' + q.id + '" aria-label="笔记" style="width:30px;height:30px"><svg class="ico" style="width:16px;height:16px"><use href="#i-edit"></use></svg></button>' +
        '<button class="icon-btn plain" data-act="' + (isWrong ? 'removeWrong' : 'removeFav') + '" data-id="' + q.id + '" aria-label="移除" style="width:30px;height:30px"><svg class="ico" style="width:16px;height:16px"><use href="#i-close"></use></svg></button>' +
        '</div></div></div>';
    }).join('');

    const desc = isWrong ? '答错自动收录 · 按错误率从高到低排列' : '收藏的重点题目，随时集中复习';
    const empty = isWrong ? '错题本还是空的，继续保持' : '还没有收藏题目';

    return '<div class="page">' + App.subhead(title, qs.length + ' 道 · ' + desc) +
      (qs.length ? '<div class="row" style="margin-bottom:12px"><button class="btn primary grow" data-act="start" data-mode="' + mode + '"><svg class="ico"><use href="#i-play"></use></svg>开始' + (isWrong ? '错题' : '收藏') + '练习</button>' +
        (isWrong ? '<button class="btn ghost" data-act="clearWrong">清空</button>' : '') + '</div>' : '') +
      (qs.length ? '<div class="q-list">' + list + '</div>' : '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-' + (isWrong ? 'check' : 'star') + '"></use></svg></div><h3>' + empty + '</h3><p>' + (isWrong ? '做错的题目会自动出现在这里。' : '在答题或背题时点击右上角星标即可收藏。') + '</p><button class="btn ghost" data-act="go" data-href="#/home">返回首页</button></div>') +
      '</div>';
  }

  App.views.wrong = function () { return renderList('wrong'); };
  App.views.fav = function () { return renderList('fav'); };

  A.practiceOne = function (el) {
    const id = el.dataset.id;
    const mode = el.dataset.mode === 'fav' ? 'fav' : 'wrong';
    start(mode);
    const s = S.session;
    if (!s) return;
    const i = s.ids.indexOf(id);
    if (i >= 0) {
      s.idx = i;
      s.selected = [];
      s.revealed = false;
      s.correct = null;
      s.judged = false;
      s.showExp = !!S.settings.autoExplain;
      App.render();
      window.scrollTo(0, 0);
    }
  };

  A.removeWrong = function (el) {
    const id = el.dataset.id;
    delete S.progress.wrong[id];
    App.saveProgress();
    App.render();
    App.toast('已移出错题本');
  };

  A.removeFav = function (el) {
    const id = el.dataset.id;
    delete S.progress.favs[id];
    App.saveProgress();
    App.render();
    App.toast('已取消收藏');
  };

  A.clearWrong = function () {
    App.openModal('<div class="sheet-grab"></div><h3>清空错题本</h3><p class="modal-sub">只会清除错题记录，不会删除题库和答题统计。确定清空吗？</p>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn danger" id="clear-wrong-ok">清空</button></div>');
    document.getElementById('clear-wrong-ok').addEventListener('click', function () {
      S.progress.wrong = {};
      App.saveProgress(true);
      App.closeModal();
      App.render();
      App.toast('错题本已清空');
    });
  };

  /* ========================= 键盘 / 手势 ========================= */

  document.addEventListener('keydown', function (e) {
    if (!S.session) return;
    if (document.getElementById('modal-root').innerHTML.trim()) return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    if (S.route === 'practice') {
      const q = currentQ();
      if (!q) return;
      let key = null;
      if (/^[a-hA-H]$/.test(e.key)) key = e.key.toUpperCase();
      else if (/^[1-8]$/.test(e.key)) key = String.fromCharCode(64 + Number(e.key));
      if (key && (q.options || []).some(function (o) { return o.key === key; })) {
        e.preventDefault();
        pickKey(key);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!S.session.revealed) {
          if (q.type === 'multiple') gradeSelection();
          else if (isFill(q)) A.revealFill();
        } else if (canNext()) {
          nextQuestion();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        move(-1);
      } else if (e.key === 'ArrowRight') {
        if (S.session.revealed && canNext()) { e.preventDefault(); nextQuestion(); }
      }
    } else if (S.route === 'memorize') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (S.session.idx < S.session.ids.length - 1) move(1); }
      else if (e.key === ' ') { e.preventDefault(); A.toggleMemAnswer(); }
    }
  });

  let touchX = 0, touchY = 0, touchTime = 0;
  document.addEventListener('touchstart', function (e) {
    if (!S.session) return;
    if (!e.target.closest('.mem-swipe') && !e.target.closest('.practice-page')) return;
    if (e.target.closest('button, input, textarea')) return;
    const t = e.touches[0];
    touchX = t.clientX; touchY = t.clientY; touchTime = Date.now();
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!S.session) return;
    if (!e.target.closest('.mem-swipe') && !e.target.closest('.practice-page')) return;
    if (e.target.closest('button, input, textarea')) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchX;
    const dy = t.clientY - touchY;
    if (Date.now() - touchTime > 800) return;
    if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (S.route === 'memorize') {
      if (dx < 0) { if (S.session.idx < S.session.ids.length - 1) move(1); }
      else move(-1);
    } else if (S.route === 'practice' && S.session.revealed) {
      if (dx < 0) { if (canNext()) nextQuestion(); }
      else move(-1);
    }
  }, { passive: true });

  // 供模拟考试交卷时统一记入做题次数 / 错题本
  App.recordAnswer = recordAnswer;
})();
