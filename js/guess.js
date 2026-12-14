/* 肖题拾光 - 蒙题分析：当前题库选项频次、正确率与简单规律 */
(function () {
  'use strict';

  const App = window.XS.App;
  const S = App.state;
  const P = window.XS.parser;
  const esc = App.esc;
  const TYPE_NAMES = P.TYPE_NAMES;

  const TYPES = ['single', 'multiple', 'judge'];
  const ABS_WORDS = ['一定', '必须', '所有', '全都', '完全', '绝不', '唯一', '只有', '只能', '肯定', '必然', '不可能', '无法', '一律', '任何', '总是', '永远', '从不'];

  function pct(a, b) {
    return b ? Math.round((a / b) * 100) : 0;
  }

  function hasOptions(q) {
    return !!(q && (q.options || []).length && (q.answer || []).length);
  }

  function choiceQuestions() {
    if (!S.bank) return [];
    return S.bank.questions.filter(function (q) {
      return TYPES.indexOf(q.type) >= 0 && hasOptions(q);
    });
  }

  function optionKeys(qs) {
    const seen = {};
    qs.forEach(function (q) {
      (q.options || []).forEach(function (o) { seen[o.key] = true; });
    });
    return Object.keys(seen).sort();
  }

  function buildType(type, all) {
    const qs = all.filter(function (q) { return q.type === type; });
    let rows;

    if (type === 'judge') {
      // 判断题不看底层 A/B，而是统一按“正确 / 错误”统计
      rows = [
        { id: 'yes', label: '正确' },
        { id: 'no', label: '错误' }
      ].map(function (row) {
        let appears = 0;
        let correct = 0;
        qs.forEach(function (q) {
          const m = App.judgeMeta(q);
          const key = row.id === 'yes' ? m.yesKey : m.noKey;
          if (!key) return;
          const has = (q.options || []).some(function (o) { return o.key === key; });
          if (!has) return;
          appears++;
          if ((q.answer || []).indexOf(key) >= 0) correct++;
        });
        return {
          id: row.id,
          label: row.label,
          text: '',
          appears: appears,
          correct: correct,
          hit: pct(correct, appears),
          share: pct(correct, qs.length)
        };
      });
    } else {
      const keys = optionKeys(qs);
      rows = keys.map(function (key) {
        let appears = 0;
        let correct = 0;
        qs.forEach(function (q) {
          const has = (q.options || []).some(function (o) { return o.key === key; });
          if (!has) return;
          appears++;
          if ((q.answer || []).indexOf(key) >= 0) correct++;
        });
        return {
          id: key,
          label: key,
          text: '',
          appears: appears,
          correct: correct,
          hit: pct(correct, appears),
          share: pct(correct, qs.length)
        };
      });
    }

    const best = rows.slice().sort(function (a, b) {
      return b.share - a.share || b.correct - a.correct || b.appears - a.appears;
    })[0] || null;
    return { type: type, title: TYPE_NAMES[type] || type, qs: qs, rows: rows, best: best };
  }

  function comboStats(qs) {
    const comboMap = {};
    const lenMap = {};
    let valid = 0;
    qs.forEach(function (q) {
      const ans = (q.answer || []).slice().sort();
      if (!ans.length) return;
      valid++;
      const key = ans.join('');
      comboMap[key] = (comboMap[key] || 0) + 1;
      lenMap[ans.length] = (lenMap[ans.length] || 0) + 1;
    });
    const combos = Object.keys(comboMap).map(function (key) {
      return { key: key, count: comboMap[key], pct: pct(comboMap[key], valid) };
    }).sort(function (a, b) {
      return b.count - a.count || b.key.length - a.key.length || (a.key < b.key ? -1 : 1);
    });
    const lens = Object.keys(lenMap).map(function (n) {
      return { n: Number(n), count: lenMap[n], pct: pct(lenMap[n], valid) };
    }).sort(function (a, b) { return a.n - b.n; });
    return { valid: valid, combos: combos, lens: lens };
  }

  function combosHtml(t) {
    if (t.type !== 'multiple' || !t.qs.length) return '';
    const stats = comboStats(t.qs);
    if (!stats.combos.length) return '';

    const lenRows = stats.lens.map(function (it) {
      return '<div class="guess-len-row">' +
        '<span class="guess-len-label">' + it.n + ' 个答案</span>' +
        '<span class="guess-share"><i class="guess-bar"><b style="width:' + it.pct + '%"></b></i><span class="guess-pct">' + it.pct + '%</span></span>' +
        '<span class="guess-len-count">' + it.count + ' 题</span>' +
        '</div>';
    }).join('');

    const comboItems = stats.combos.map(function (it, i) {
      return '<span class="guess-combo' + (i === 0 ? ' top' : '') + '">' +
        '<b>' + esc(it.key.split('').join('、')) + '</b>' +
        '<small>' + it.count + ' 题 · ' + it.pct + '%</small></span>';
    }).join('');

    const best = stats.combos[0];
    return '<div class="guess-combos">' +
      '<div class="guess-combos-head"><b>答案个数分布</b><span>' + stats.valid + ' 道多选题</span></div>' +
      '<div class="guess-len-list">' + lenRows + '</div>' +
      '<div class="guess-combos-head" style="margin-top:16px"><b>全部答案组合</b><span>共 ' + stats.combos.length + ' 种 · 按概率排序</span></div>' +
      '<div class="guess-combo-list">' + comboItems + '</div>' +
      '<div class="guess-reco" style="margin-top:12px"><svg class="ico"><use href="#i-dice"></use></svg><span>最常出现的组合是 <b>' + esc(best.key.split('').join('、')) + '</b>：' + best.count + ' 题，占 <b>' + best.pct + '%</b>。如果完全不会，可先按这个组合蒙。</span></div>' +
      '<p class="guess-note">多选题必须与正确答案完全一致才得分。上表列出本库出现过的每一种答案组合及其概率，不是所有理论组合；概率 = 该组合题数 ÷ 多选题总数。</p>' +
      '</div>';
  }

  function tableHtml(t) {
    const cells = t.rows.map(function (r) {
      return '<tr' + (t.best && r.id === t.best.id ? ' class="best"' : '') + '>' +
        '<td><span class="guess-key' + (t.type === 'judge' ? ' wide' : '') + '">' + esc(r.label) + '</span></td>' +
        '<td>' + r.appears + '</td>' +
        '<td>' + r.correct + '</td>' +
        '<td>' + r.hit + '%</td>' +
        '<td><div class="guess-share"><i class="guess-bar"><b style="width:' + r.share + '%"></b></i><span class="guess-pct">' + r.share + '%</span></div></td>' +
        '</tr>';
    }).join('');

    const note = t.type === 'multiple'
      ? '多选题一道可能有多个正确答案，所以各项“占该题型”相加会超过 100%。'
      : '“占该题型”= 作为正确答案的次数 ÷ 该题型题数，单选题和判断题的各项相加约为 100%（四舍五入误差）。';

    return '<div class="guess-table-wrap"><table class="guess-table">' +
      '<thead><tr><th>选项</th><th>出现</th><th>正确</th><th>蒙对率</th><th>占该题型</th></tr></thead>' +
      '<tbody>' + cells + '</tbody></table></div>' +
      '<p class="guess-note">单位：题。“蒙对率”= 该选项作为正确答案的次数 ÷ 该选项出现次数。</p>' +
      '<p class="guess-note">' + note + '</p>';
  }

  function recoHtml(t) {
    if (!t.qs.length || !t.best) return '';
    if (t.type === 'multiple') {
      const slots = t.qs.reduce(function (n, q) { return n + (q.answer || []).length; }, 0);
      const avg = (slots / t.qs.length).toFixed(1);
      const cs = comboStats(t.qs);
      const commonLen = cs.lens.slice().sort(function (a, b) { return b.count - a.count || a.n - b.n; })[0];
      const lenTip = commonLen && cs.valid
        ? '本库最常见的是 <b>' + commonLen.n + ' 个答案</b>（' + commonLen.pct + '%）。'
        : '';
      return '<div class="guess-reco"><svg class="ico"><use href="#i-info"></use></svg><span>本库多选题平均每道有 <b>' + avg + '</b> 个正确选项，' + lenTip + '单看某一个选项无法保证得分；建议先排除明显错误项，再组合答案。</span></div>';
    }
    if (t.type === 'judge') {
      return '<div class="guess-reco"><svg class="ico"><use href="#i-info"></use></svg><span>如果完全不会，判断题可以优先选 <b>「' + esc(t.best.label) + '」</b>：本库占 <b>' + t.best.share + '%</b>（' + t.best.correct + '/' + t.qs.length + ' 题）。</span></div>';
    }
    return '<div class="guess-reco"><svg class="ico"><use href="#i-info"></use></svg><span>如果完全不会，单选题可以优先蒙 <b>' + esc(t.best.label) + '</b>：本库占 <b>' + t.best.share + '%</b>（' + t.best.correct + '/' + t.qs.length + ' 题）。</span></div>';
  }

  function typeHtml(t) {
    if (!t.qs.length) return '';
    return '<div class="guess-section">' +
      '<div class="sec-title guess-sec"><span>' + t.title + '</span><span class="muted" style="font-size:12px;font-weight:400">' + t.qs.length + ' 道</span></div>' +
      recoHtml(t) + tableHtml(t) + combosHtml(t) +
      '</div>';
  }

  function collectOptionStats(qs) {
    const out = {
      total: 0, correct: 0,
      longestN: 0, longestOk: 0,
      absN: 0, absOk: 0, nonAbsN: 0, nonAbsOk: 0,
      okLen: 0, okCount: 0, badLen: 0, badCount: 0
    };
    qs.forEach(function (q) {
      const opts = (q.options || []).filter(function (o) { return o && String(o.text || '').trim(); });
      if (opts.length < 2) return;
      const lens = opts.map(function (o) { return String(o.text).trim().length; });
      const maxLen = Math.max.apply(null, lens);
      const longest = opts.filter(function (o) { return String(o.text).trim().length === maxLen; });
      const uniqueLongest = longest.length === 1 ? longest[0] : null;

      opts.forEach(function (o) {
        const text = String(o.text || '');
        const ok = (q.answer || []).indexOf(o.key) >= 0;
        const len = text.trim().length;
        out.total++;
        if (ok) out.correct++;
        if (uniqueLongest && o === uniqueLongest) {
          out.longestN++;
          if (ok) out.longestOk++;
        }
        const abs = ABS_WORDS.some(function (w) { return text.indexOf(w) >= 0; });
        if (abs) {
          out.absN++;
          if (ok) out.absOk++;
        } else {
          out.nonAbsN++;
          if (ok) out.nonAbsOk++;
        }
        if (ok) {
          out.okLen += len;
          out.okCount++;
        } else {
          out.badLen += len;
          out.badCount++;
        }
      });
    });
    return out;
  }

  function insightCard(tone, icon, title, value, desc) {
    return '<div class="guess-insight ' + tone + '">' +
      '<div class="gi-head"><span class="gi-ico"><svg class="ico"><use href="#i-' + icon + '"></use></svg></span><b>' + title + '</b></div>' +
      '<div class="gi-value">' + value + '</div>' +
      '<p>' + desc + '</p></div>';
  }

  function insightsHtml(qs) {
    qs = qs.filter(function (q) { return q.type === 'single' || q.type === 'multiple'; });
    const s = collectOptionStats(qs);
    if (!s.total) return '';
    const overall = pct(s.correct, s.total);
    const cards = [];

    let longValue = '—';
    let longDesc = '本库没有足够的“唯一最长选项”样本，暂时看不出长度规律。';
    if (s.longestN) {
      const rate = pct(s.longestOk, s.longestN);
      longValue = rate + '%';
      longDesc = '在 ' + s.longestN + ' 个“唯一最长”的选项中，有 ' + s.longestOk + ' 个是正确答案；全部选项平均蒙对率 ' + overall + '%。';
      if (s.longestN < 8) longDesc += '样本较少，仅供参考。';
      else if (rate >= overall + 10) longDesc += '最长选项更可能是正确答案。';
      else if (rate <= overall - 10) longDesc += '最长选项反而更常是干扰项。';
      else longDesc += '长度没有明显偏向。';
    }
    cards.push(insightCard('blue', 'list', '最长选项蒙对率', longValue, longDesc));

    let absValue = '—';
    let absDesc = '本库选项里没有检测到“一定 / 必须 / 所有”等绝对化措辞。';
    if (s.absN) {
      const absRate = pct(s.absOk, s.absN);
      const otherRate = pct(s.nonAbsOk, s.nonAbsN);
      absValue = absRate + '%';
      absDesc = '含“一定、必须、所有……”的选项共 ' + s.absN + ' 个，其中正确 ' + s.absOk + ' 个；不含这些词的选项蒙对率 ' + otherRate + '%。';
      if (s.absN < 8) absDesc += '样本较少，仅供参考。';
      else if (absRate <= otherRate - 10) absDesc += '绝对化选项更常是干扰项。';
      else if (absRate >= otherRate + 10) absDesc += '本库的绝对化选项反而更常正确，需谨慎参考。';
      else absDesc += '没有明显规律。';
    }
    cards.push(insightCard('orange', 'alert', '绝对化措辞蒙对率', absValue, absDesc));

    let lenValue = '—';
    let lenDesc = '本库还没有足够的选项文本可供对比。';
    if (s.okCount && s.badCount) {
      const okAvg = s.okLen / s.okCount;
      const badAvg = s.badLen / s.badCount;
      const diff = okAvg - badAvg;
      lenValue = (diff >= 0 ? '+' : '') + diff.toFixed(1) + ' 字';
      lenDesc = '正确选项平均 ' + okAvg.toFixed(1) + ' 字，错误选项平均 ' + badAvg.toFixed(1) + ' 字。';
      if (diff >= 1.5) lenDesc += '正确选项整体偏长。';
      else if (diff <= -1.5) lenDesc += '正确选项整体偏短。';
      else lenDesc += '字数差异不明显。';
    }
    cards.push(insightCard('green', 'edit', '正确 / 错误选项字数', lenValue, lenDesc));

    return '<div class="sec-title guess-sec"><span>简单通性</span><span class="muted" style="font-size:12px;font-weight:400">单选 + 多选</span></div>' +
      '<p class="guess-note" style="margin-bottom:10px">以下规律只统计单选题和多选题的选项文本，样本较少时不要过度相信。</p>' +
      '<div class="guess-insights">' + cards.join('') + '</div>';
  }

  function statCard(icon, label, value, unit, sub) {
    return '<div class="stat-card"><small><svg class="ico"><use href="#i-' + icon + '"></use></svg>' + label + '</small><b>' + value + '<em>' + unit + '</em></b><div class="delta">' + sub + '</div></div>';
  }

  App.views.guess = function () {
    const bank = S.bank;
    if (!bank) {
      return '<div class="page">' + App.subhead('蒙题分析') +
        '<div class="empty" style="margin-top:24px"><div class="empty-ico"><svg class="ico"><use href="#i-dice"></use></svg></div>' +
        '<h3>还没有题库</h3><p>导入题库后，这里会统计选项频次、正确选项占比和简单蒙题规律。</p>' +
        '<button class="btn primary" data-act="goImport">导入题库</button></div></div>';
    }

    const all = choiceQuestions();
    const types = TYPES.map(function (type) { return buildType(type, all); });
    const nonEmpty = types.filter(function (t) { return t.qs.length; });

    if (!all.length) {
      return '<div class="page">' + App.subhead('蒙题分析', esc(bank.name)) +
        '<div class="empty"><div class="empty-ico"><svg class="ico"><use href="#i-dice"></use></svg></div>' +
        '<h3>当前题库没有可分析的客观题</h3><p>蒙题分析只统计单选题、多选题和判断题；填空题、简答题没有选项，无法参与统计。</p>' +
        '<button class="btn ghost" data-act="go" data-href="#/home">返回首页</button></div></div>';
    }

    const singleCount = types[0].qs.length;
    const multipleCount = types[1].qs.length;
    const judgeCount = types[2].qs.length;

    return '<div class="page">' + App.subhead('蒙题分析', esc(bank.name)) +
      '<p class="guess-desc">只统计当前题库的答案设置习惯，数据来自题库自带的正确答案。没思路时可以看看，但别把它当成真正考试规律。</p>' +
      '<div class="stats-grid guess-summary" style="margin-top:12px">' +
      statCard('dice', '可分析题目', all.length, '道', '单选 / 多选 / 判断') +
      statCard('check', '单选题', singleCount, '道', '一个正确答案') +
      statCard('list', '多选题', multipleCount, '道', '多个正确答案') +
      statCard('info', '判断题', judgeCount, '道', '正确 / 错误') +
      '</div>' +
      nonEmpty.map(typeHtml).join('') +
      insightsHtml(all) +
      '<div class="guess-disclaimer"><svg class="ico"><use href="#i-alert"></use></svg><span>这些比例只反映本题库的答案分布，不代表真实考试的出题规律；换题库或题库更新后可能完全不同。蒙题只适合完全没思路时使用，真正拿分还是靠掌握知识。</span></div>' +
      '</div>';
  };
})();
