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

  function plainText(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();
  }

  function cleanText(s) {
    return plainText(s).replace(/[。；;，,、：:！!？?（）()“”"'《》【】\[\]]/g, '');
  }

  function optionList(q) {
    return (q.options || []).filter(function (o) {
      return o && String(o.text || '').trim();
    });
  }

  function isAbsText(text) {
    const t = String(text || '');
    return ABS_WORDS.some(function (w) { return t.indexOf(w) >= 0; });
  }

  /* 识别“以上都对 / 以上都不对”这类选项 */
  function aboveKind(text) {
    const t = plainText(text);
    if (!/(以上|上述)/.test(t)) return '';
    if (/(都不是|均不是|全不是|都不|均不|全不|不对|不正确|错误|错的|全错|都错|均错|不符合)/.test(t)) return 'none';
    if (/(都是|均为|全是|都对|都正确|均正确|全对|均对|全部正确|都符合|都成立|均成立|全部成立)/.test(t)) return 'all';
    return '';
  }

  /* 选项文本与题干的关键词（二字片段）重合度 */
  function stemOverlap(stem, text) {
    const s = cleanText(stem);
    const t = cleanText(text);
    if (!s || t.length < 4) return 0;
    const grams = {};
    let total = 0;
    for (let i = 0; i < t.length - 1; i++) {
      const g = t.slice(i, i + 2);
      if (/^[，。；：！？、（）()《》【】]+$/.test(g)) continue;
      if (grams[g]) continue;
      grams[g] = 1;
      total++;
    }
    if (total < 2) return 0;
    let hit = 0;
    Object.keys(grams).forEach(function (g) {
      if (s.indexOf(g) >= 0) hit++;
    });
    return hit / total;
  }

  function chooseCount(n, k) {
    if (k < 0 || k > n) return 1;
    let r = 1;
    for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
    return Math.round(r);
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
      okLen: 0, okCount: 0, badLen: 0, badCount: 0,
      stemFullN: 0, stemFullOk: 0,
      overlapN: 0, overlapOk: 0,
      allN: 0, allOk: 0, noneN: 0, noneOk: 0
    };
    qs.forEach(function (q) {
      const opts = optionList(q);
      if (opts.length < 2) return;
      const answer = q.answer || [];
      const stem = plainText(q.stem);
      const lens = opts.map(function (o) { return String(o.text).trim().length; });
      const maxLen = Math.max.apply(null, lens);
      const longest = opts.filter(function (o) { return String(o.text).trim().length === maxLen; });
      const uniqueLongest = longest.length === 1 ? longest[0] : null;
      let maxOverlap = -1;
      let secondOverlap = -1;
      let overlapKey = '';

      opts.forEach(function (o) {
        const text = String(o.text || '');
        const ok = answer.indexOf(o.key) >= 0;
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

        const clean = cleanText(text);
        if (clean.length >= 3 && stem && stem.indexOf(clean) >= 0) {
          out.stemFullN++;
          if (ok) out.stemFullOk++;
        }

        const kind = aboveKind(text);
        if (kind === 'all') {
          out.allN++;
          if (ok) out.allOk++;
        } else if (kind === 'none') {
          out.noneN++;
          if (ok) out.noneOk++;
        }

        const ov = stemOverlap(q.stem, text);
        if (ov > maxOverlap) {
          secondOverlap = maxOverlap;
          maxOverlap = ov;
          overlapKey = o.key;
        } else if (ov > secondOverlap) {
          secondOverlap = ov;
        }
      });

      if (maxOverlap >= 0.3 && maxOverlap - secondOverlap >= 0.1) {
        out.overlapN++;
        if (answer.indexOf(overlapKey) >= 0) out.overlapOk++;
      }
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

    let stemValue = '—';
    let stemDesc = '本库没有出现“选项原文直接出现在题干里”的情况。';
    if (s.stemFullN) {
      const rate = pct(s.stemFullOk, s.stemFullN);
      stemValue = rate + '%';
      stemDesc = '有 ' + s.stemFullN + ' 个选项的完整文字出现在题干中，其中 ' + s.stemFullOk + ' 个是正确答案；全部选项平均蒙对率 ' + overall + '%。';
      if (s.stemFullN < 8) stemDesc += '样本较少，仅供参考。';
      else if (rate >= overall + 10) stemDesc += '题干里原样出现过的选项更可能是答案。';
      else if (rate <= overall - 10) stemDesc += '这类选项反而更常是干扰项。';
      else stemDesc += '没有明显偏向。';
    }
    cards.push(insightCard('blue', 'search', '选项原文出现在题干', stemValue, stemDesc));

    let ovValue = '—';
    let ovDesc = '本库没有明显的“选项关键词与题干高度重合”的题目。';
    if (s.overlapN) {
      const rate = pct(s.overlapOk, s.overlapN);
      ovValue = rate + '%';
      ovDesc = '在 ' + s.overlapN + ' 道题里，有一个选项与题干的关键词重合明显最多，其中 ' + s.overlapOk + ' 道它正是正确答案（' + rate + '%）；全部选项平均蒙对率 ' + overall + '%。';
      if (s.overlapN < 8) ovDesc += '样本较少，仅供参考。';
      else if (rate >= overall + 10) ovDesc += '优先选与题干关键词重合最多的选项。';
      else if (rate <= overall - 10) ovDesc += '关键词重合多不代表正确，别只看这个。';
      else ovDesc += '没有明显偏向。';
    }
    cards.push(insightCard('green', 'target', '与题干关键词最重合', ovValue, ovDesc));

    let aboveValue = '—';
    let aboveDesc = '本库没有检测到“以上都对 / 以上都不对”这类选项。';
    if (s.allN || s.noneN) {
      const allRate = s.allN ? pct(s.allOk, s.allN) : 0;
      const noneRate = s.noneN ? pct(s.noneOk, s.noneN) : 0;
      aboveValue = s.allN ? allRate + '%' : noneRate + '%';
      aboveDesc = '含“以上都对 / 以上均正确”的选项共 ' + s.allN + ' 个，正确 ' + s.allOk + ' 个（' + (s.allN ? allRate + '%' : '—') + '）；含“以上都不对 / 以上均不正确”的选项共 ' + s.noneN + ' 个，正确 ' + s.noneOk + ' 个（' + (s.noneN ? noneRate + '%' : '—') + '）。';
      if (s.allN + s.noneN < 8) aboveDesc += '样本较少，仅供参考。';
    }
    cards.push(insightCard('orange', 'layers', '「以上」选项命中率', aboveValue, aboveDesc));

    return '<div class="sec-title guess-sec"><span>选项特征与题干关系</span><span class="muted" style="font-size:12px;font-weight:400">单选 + 多选</span></div>' +
      '<p class="guess-note" style="margin-bottom:10px">以下规律只统计单选题和多选题的选项文本，样本较少时不要过度相信。</p>' +
      '<div class="guess-insights">' + cards.join('') + '</div>';
  }

  /* ========================= 按选项数量拆分 ========================= */

  function newCountGroup(n) {
    return {
      n: n, qs: 0, items: [], keys: {},
      totalOpts: 0, correctOpts: 0,
      longestN: 0, longestOk: 0,
      allN: 0, allOk: 0, noneN: 0, noneOk: 0,
      absOpts: 0, absOk: 0, nonAbsOpts: 0, nonAbsOk: 0,
      overlapN: 0, overlapOk: 0,
      lens: {}, combos: {}, valid: 0
    };
  }

  function buildCountGroups(qs) {
    const map = {};
    qs.forEach(function (q) {
      const opts = optionList(q);
      if (opts.length < 2) return;
      const n = opts.length;
      const g = map[n] || (map[n] = newCountGroup(n));
      const answer = q.answer || [];
      const lens = opts.map(function (o) { return String(o.text).trim().length; });
      const maxLen = Math.max.apply(null, lens);
      const longest = opts.filter(function (o) { return String(o.text).trim().length === maxLen; });
      const longestKey = longest.length === 1 ? longest[0].key : '';
      let allKey = '';
      let noneKey = '';
      let maxOv = -1;
      let secondOv = -1;
      let overlapKey = '';

      opts.forEach(function (o) {
        const kind = aboveKind(o.text);
        if (kind === 'all') {
          g.allN++;
          if (answer.indexOf(o.key) >= 0) g.allOk++;
          if (!allKey) allKey = o.key;
        } else if (kind === 'none') {
          g.noneN++;
          if (answer.indexOf(o.key) >= 0) g.noneOk++;
          if (!noneKey) noneKey = o.key;
        }
        const s = g.keys[o.key] || (g.keys[o.key] = { appears: 0, correct: 0 });
        s.appears++;
        if (answer.indexOf(o.key) >= 0) s.correct++;
        g.totalOpts++;
        if (answer.indexOf(o.key) >= 0) g.correctOpts++;
        if (isAbsText(o.text)) {
          g.absOpts++;
          if (answer.indexOf(o.key) >= 0) g.absOk++;
        } else {
          g.nonAbsOpts++;
          if (answer.indexOf(o.key) >= 0) g.nonAbsOk++;
        }

        const ov = stemOverlap(q.stem, o.text);
        if (ov > maxOv) {
          secondOv = maxOv;
          maxOv = ov;
          overlapKey = o.key;
        } else if (ov > secondOv) {
          secondOv = ov;
        }
      });

      if (maxOv >= 0.3 && maxOv - secondOv >= 0.1) {
        g.overlapN++;
        if (answer.indexOf(overlapKey) >= 0) g.overlapOk++;
      } else {
        overlapKey = '';
      }

      if (longestKey) {
        g.longestN++;
        if (answer.indexOf(longestKey) >= 0) g.longestOk++;
      }

      g.qs++;
      if (q.type === 'multiple') {
        g.valid++;
        g.lens[answer.length] = (g.lens[answer.length] || 0) + 1;
        const combo = answer.slice().sort().join('');
        g.combos[combo] = (g.combos[combo] || 0) + 1;
      }
      g.items.push({
        q: q, opts: opts, answer: answer,
        longestKey: longestKey, allKey: allKey, noneKey: noneKey,
        overlapKey: overlapKey
      });
    });
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; })
      .map(function (n) { return map[n]; });
  }

  function bestKeyOf(g) {
    let key = '';
    let bestC = -1;
    Object.keys(g.keys).forEach(function (k) {
      const s = g.keys[k];
      if (s.correct > bestC) {
        bestC = s.correct;
        key = k;
      }
    });
    return { key: key, rate: pct(bestC < 0 ? 0 : bestC, g.qs) };
  }

  function bestPositionKey(g, it) {
    let key = '';
    let bestC = -1;
    it.opts.forEach(function (o) {
      const s = g.keys[o.key];
      if (s && s.correct > bestC) {
        bestC = s.correct;
        key = o.key;
      }
    });
    return key;
  }

  function nonAbsKey(g, it) {
    const cands = it.opts.filter(function (o) { return !isAbsText(o.text); });
    if (!cands.length) return '';
    let key = '';
    let bestC = -1;
    cands.forEach(function (o) {
      const s = g.keys[o.key];
      if (s && s.correct > bestC) {
        bestC = s.correct;
        key = o.key;
      }
    });
    return key;
  }

  function singleSignal(it, id) {
    if (id === 'longest') return it.longestKey || '';
    if (id === 'aboveAll') return it.allKey || '';
    if (id === 'aboveNone') return it.noneKey || '';
    if (id === 'overlap') return it.overlapKey || '';
    return '';
  }

  function evalSignal(g, id) {
    let sig = 0;
    let hit = 0;
    g.items.forEach(function (it) {
      const key = id === 'nonAbs' ? nonAbsKey(g, it) : singleSignal(it, id);
      if (!key) return;
      sig++;
      if (it.answer.indexOf(key) >= 0) hit++;
    });
    return { id: id, sig: sig, hit: hit, rate: sig ? pct(hit, sig) : 0 };
  }

  function smartSingle(g) {
    const base = g.n ? 100 / g.n : 0;
    const best = bestKeyOf(g);
    const sigs = [
      { id: 'aboveAll', label: '「以上都对」' },
      { id: 'aboveNone', label: '「以上都不对」' },
      { id: 'longest', label: '唯一最长选项' },
      { id: 'overlap', label: '题干关键词重合' },
      { id: 'nonAbs', label: '排除绝对化措辞' }
    ].map(function (s) {
      const st = evalSignal(g, s.id);
      st.label = s.label;
      return st;
    });
    const valid = sigs.filter(function (s) {
      return s.sig >= Math.min(8, Math.max(3, Math.round(g.qs * 0.1)));
    }).sort(function (a, b) {
      return b.rate - a.rate || b.sig - a.sig;
    });
    const bestSig = valid.length && valid[0].rate > base ? valid[0] : null;
    const chain = sigs.filter(function (s) {
      return s.sig >= 3 && s.rate > base + 3;
    }).sort(function (a, b) { return b.rate - a.rate || b.sig - a.sig; });

    let hit = 0;
    g.items.forEach(function (it) {
      let key = '';
      for (let i = 0; i < chain.length; i++) {
        key = chain[i].id === 'nonAbs' ? nonAbsKey(g, it) : singleSignal(it, chain[i].id);
        if (key) break;
      }
      if (!key) key = bestPositionKey(g, it);
      if (key && it.answer.indexOf(key) >= 0) hit++;
    });

    return {
      n: g.qs, base: base, best: best,
      sigs: sigs, bestSig: bestSig, chain: chain,
      combined: pct(hit, g.qs), small: g.qs < 5
    };
  }

  const HEDGE_WORDS = ['可能', '也许', '或许', '通常', '一般', '往往', '部分', '某些', '有些', '之一', '有助于', '有利于', '可以', '能够', '需要', '应该', '逐步', '不断'];

  function judgeCue(q) {
    const stem = String(q.stem || '');
    const abs = ABS_WORDS.some(function (w) { return stem.indexOf(w) >= 0; });
    const hedge = HEDGE_WORDS.some(function (w) { return stem.indexOf(w) >= 0; });
    if (abs && !hedge) return 'abs';
    if (hedge && !abs) return 'hedge';
    return 'other';
  }

  function smartJudge(qs) {
    if (!qs.length) return null;
    const groups = {
      abs: { id: 'abs', label: '题干含“一定 / 都 / 所有”等绝对化词', n: 0, yes: 0 },
      hedge: { id: 'hedge', label: '题干含“可能 / 一般 / 部分”等留有余地的词', n: 0, yes: 0 },
      other: { id: 'other', label: '题干没有明显措辞线索', n: 0, yes: 0 }
    };
    let yes = 0;
    qs.forEach(function (q) {
      const m = App.judgeMeta(q);
      const isYes = (q.answer || []).indexOf(m.yesKey) >= 0;
      if (isYes) yes++;
      const g = groups[judgeCue(q)];
      g.n++;
      if (isYes) g.yes++;
    });
    const yesRate = pct(yes, qs.length);
    const noRate = 100 - yesRate;
    const globalYes = yes * 2 >= qs.length;
    const otherLabel = 'other';
    let cueHit = 0;
    const list = ['abs', 'hedge', otherLabel].map(function (id) {
      const g = groups[id];
      // 少于 5 道的措辞分组不单独下结论，退回全库多数答案，避免小样本过拟合
      const useGroup = g.n >= 5;
      const pickYes = useGroup ? g.yes * 2 >= g.n : globalYes;
      const hitInGroup = pickYes ? g.yes : g.n - g.yes;
      if (g.n) cueHit += hitInGroup;
      return {
        id: id, label: g.label, n: g.n, yes: g.yes,
        yesRate: g.n ? pct(g.yes, g.n) : 0,
        pick: pickYes ? '正确' : '错误',
        pickRate: g.n ? pct(hitInGroup, g.n) : 0,
        rel: useGroup
      };
    }).filter(function (g) { return g.n > 0; });

    return {
      n: qs.length, yesRate: yesRate, noRate: noRate,
      best: yesRate >= noRate ? '正确' : '错误',
      rate: Math.max(yesRate, noRate),
      cueRate: pct(cueHit, qs.length),
      groups: list
    };
  }

  function optionRate(g, key) {
    const s = g.keys[key];
    return s && s.appears ? s.correct / s.appears : 0;
  }

  function smartMultiple(g) {
    let k = 0;
    let kCount = -1;
    Object.keys(g.lens).forEach(function (n) {
      if (g.lens[n] > kCount) { kCount = g.lens[n]; k = Number(n); }
    });
    let comboText = '';
    let comboCount = 0;
    Object.keys(g.combos).forEach(function (key) {
      if (g.combos[key] > comboCount) { comboCount = g.combos[key]; comboText = key; }
    });

    const rateOf = function (key) { return optionRate(g, key); };
    const cands = [];
    Object.keys(g.lens).map(Number).forEach(function (kk) {
      cands.push({
        label: '选正确率最高的 ' + kk + ' 个',
        pick: function (it) {
          return it.opts.slice().sort(function (a, b) {
            return rateOf(b.key) - rateOf(a.key);
          }).slice(0, kk).map(function (o) { return o.key; }).sort();
        }
      });
    });
    for (let t = 30; t <= 70; t += 5) {
      cands.push({
        label: '选正确率 ≥ ' + t + '% 的选项',
        pick: function (it) {
          return it.opts.filter(function (o) { return rateOf(o.key) * 100 >= t; })
            .map(function (o) { return o.key; }).sort();
        }
      });
    }
    cands.forEach(function (c) {
      let hit = 0;
      let empty = 0;
      g.items.forEach(function (it) {
        const pick = c.pick(it);
        if (!pick.length) { empty++; return; }
        if (pick.join('') === it.answer.slice().sort().join('')) hit++;
      });
      c.hit = hit;
      c.rate = pct(hit, g.qs);
      c.empty = empty;
    });
    const best = cands.slice().sort(function (a, b) {
      return b.rate - a.rate || a.empty - b.empty;
    })[0];
    const ranked = Object.keys(g.keys).sort(function (a, b) {
      return (g.keys[b].correct || 0) - (g.keys[a].correct || 0);
    });

    return {
      n: g.qs, k: k,
      comboText: comboText.split('').join('、'),
      comboRate: pct(comboCount, g.qs),
      pickText: ranked.slice(0, k).sort().join('、'),
      bestRate: best ? best.rate : 0,
      bestLabel: best ? best.label : '',
      baseline: k ? 100 / chooseCount(g.n, k) : 0,
      small: g.qs < 5
    };
  }

  function countHtml(all) {
    const singles = all.filter(function (q) { return q.type === 'single'; });
    const multiples = all.filter(function (q) { return q.type === 'multiple'; });
    const sg = buildCountGroups(singles);
    const mg = buildCountGroups(multiples);
    if (!sg.length && !mg.length) return '';
    let html = '<div class="guess-section">' +
      '<div class="sec-title guess-sec"><span>三选项 vs 四选项</span><span class="muted" style="font-size:12px;font-weight:400">按选项数量拆开看</span></div>' +
      '<p class="guess-note" style="margin-bottom:10px">选项数量不同，正确位置和长度规律可能完全不一样；别把四选一的经验直接套到三选一上。</p>';

    if (sg.length) {
      const keys = optionKeys(singles);
      const rows = sg.map(function (g) {
        const best = bestKeyOf(g);
        const cells = keys.map(function (k) {
          const s = g.keys[k];
          if (!s) return '<td>—</td>';
          const rate = pct(s.correct, g.qs);
          return k === best.key
            ? '<td><b style="color:var(--primary)">' + rate + '%</b></td>'
            : '<td>' + rate + '%</td>';
        }).join('');
        const longest = g.longestN ? pct(g.longestOk, g.longestN) + '%' : '—';
        const above = g.allN ? pct(g.allOk, g.allN) + '%' : '—';
        return '<tr' + (g.n === 4 ? ' class="best"' : '') + '>' +
          '<td><span class="guess-key wide">' + g.n + ' 选 1</span></td>' +
          '<td>' + g.qs + (g.qs < 5 ? '（样本少）' : '') + '</td>' + cells +
          '<td><b>' + esc(best.key) + '</b> · ' + best.rate + '%</td>' +
          '<td>' + longest + '</td>' +
          '<td>' + above + '</td>' +
          '</tr>';
      }).join('');
      html += '<div class="guess-combos">' +
        '<div class="guess-combos-head"><b>单选题：不同选项数的正确位置</b><span>' + singles.length + ' 道</span></div>' +
        '<div class="guess-table-wrap"><table class="guess-table"><thead><tr><th>选项数</th><th>题数</th>' +
        keys.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') +
        '<th>最常见</th><th>唯一最长</th><th>以上都对</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="guess-note">表中 A/B/C… 的数字 = 该位置是正确答案的题数 ÷ 该组题数。“唯一最长 / 以上都对”= 该信号出现时，对应选项是正确答案的比例。</p>' +
        '</div>';
    }

    if (mg.length) {
      const rows = mg.map(function (g) {
        let ansN = 0;
        g.items.forEach(function (it) { ansN += it.answer.length; });
        const avg = g.qs ? (ansN / g.qs).toFixed(1) : '0.0';
        let k = 0;
        let kCount = -1;
        Object.keys(g.lens).forEach(function (n) {
          if (g.lens[n] > kCount) { kCount = g.lens[n]; k = Number(n); }
        });
        let combo = '';
        let comboN = 0;
        Object.keys(g.combos).forEach(function (key) {
          if (g.combos[key] > comboN) { comboN = g.combos[key]; combo = key; }
        });
        return '<tr>' +
          '<td><span class="guess-key wide">' + g.n + ' 选多</span></td>' +
          '<td>' + g.qs + (g.qs < 5 ? '（样本少）' : '') + '</td>' +
          '<td>' + avg + ' 个</td>' +
          '<td>' + (k || '—') + ' 个</td>' +
          '<td><b>' + (combo ? esc(combo.split('').join('、')) : '—') + '</b></td>' +
          '<td>' + pct(comboN, g.qs) + '%</td>' +
          '</tr>';
      }).join('');
      html += '<div class="guess-combos" style="margin-top:16px">' +
        '<div class="guess-combos-head"><b>多选题：答案个数与最常见组合</b><span>' + multiples.length + ' 道</span></div>' +
        '<div class="guess-table-wrap"><table class="guess-table"><thead><tr><th>选项数</th><th>题数</th><th>平均答案数</th><th>最常见答案数</th><th>最常见组合</th><th>组合占比</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="guess-note">多选题必须选全且不多选才得分，所以答案个数和组合比例只用于了解出题习惯，不能直接当作命中率。</p>' +
        '</div>';
    }

    const s3 = sg.find(function (g) { return g.n === 3; });
    const s4 = sg.find(function (g) { return g.n === 4; });
    if (s3 && s4) {
      const b3 = bestKeyOf(s3);
      const b4 = bestKeyOf(s4);
      html += '<div class="guess-reco" style="margin-top:12px"><svg class="ico"><use href="#i-info"></use></svg><span>本题库三选一最常见的是 <b>' + esc(b3.key) + '</b>（' + b3.rate + '%），四选一最常见的是 <b>' + esc(b4.key) + '</b>（' + b4.rate + '%）。选项数不同，先看的位置也要分开参考。</span></div>';
    }

    html += '</div>';
    return html;
  }

  /* ========================= 个人错选倾向 ========================= */

  function personalKey(q, key) {
    return q.type === 'judge' ? App.judgeLabel(q, key) : key;
  }

  function personalHtml() {
    const p = S.progress;
    const answered = (p && p.answered) || {};
    const ids = Object.keys(answered);
    const head = '<div class="sec-title guess-sec"><span>你的错选倾向</span><span class="muted" style="font-size:12px;font-weight:400">按每道题最近一次作答</span></div>';

    if (!ids.length) {
      return '<div class="guess-section">' + head +
        '<div class="guess-reco"><svg class="ico"><use href="#i-info"></use></svg><span>还没有作答记录。做几道题或考一次模拟考试后，这里会统计你个人最容易选错的选项位置。</span></div></div>';
    }

    let n = 0;
    let ok = 0;
    let wrongTotal = 0;
    const wrongPick = {};
    const pickTotal = {};
    const miss = {};
    const extra = {};

    ids.forEach(function (id) {
      const a = answered[id];
      const q = S.qmap[id];
      if (!a || !q || TYPES.indexOf(q.type) < 0) return;
      const choice = Array.isArray(a.choice) ? a.choice : [];
      n++;
      if (a.ok) ok++;
      choice.forEach(function (k) {
        const label = personalKey(q, k);
        pickTotal[label] = (pickTotal[label] || 0) + 1;
      });
      if (a.ok) return;
      if (q.type === 'multiple') {
        (q.answer || []).forEach(function (k) {
          if (choice.indexOf(k) < 0) miss[k] = (miss[k] || 0) + 1;
        });
        choice.forEach(function (k) {
          if ((q.answer || []).indexOf(k) < 0) extra[k] = (extra[k] || 0) + 1;
        });
      } else if (choice.length) {
        const label = personalKey(q, choice[0]);
        wrongPick[label] = (wrongPick[label] || 0) + 1;
        wrongTotal++;
      }
    });

    if (!n) return '';

    const cards = [];
    cards.push(insightCard('blue', 'check', '个人正确率', pct(ok, n) + '%', '按每道题最近一次作答统计：共 ' + n + ' 题，答对 ' + ok + ' 题，答错 ' + (n - ok) + ' 题。'));

    const topWrongKey = Object.keys(wrongPick).sort(function (a, b) {
      return wrongPick[b] - wrongPick[a] || (pickTotal[b] || 0) - (pickTotal[a] || 0);
    })[0];
    if (topWrongKey) {
      const totalPick = pickTotal[topWrongKey] || 0;
      cards.push(insightCard('orange', 'alert', '最容易选错', topWrongKey,
        '你在 <b>' + esc(topWrongKey) + '</b> 上选错 ' + wrongPick[topWrongKey] + ' 次，占全部错选的 ' + pct(wrongPick[topWrongKey], wrongTotal) + '%；选 ' + esc(topWrongKey) + ' 时错误率 ' + pct(wrongPick[topWrongKey], totalPick) + '%（' + wrongPick[topWrongKey] + '/' + totalPick + '）。'));
    } else if (n - ok > 0) {
      cards.push(insightCard('orange', 'alert', '最容易选错', '—', '目前的错题主要来自多选题的漏选或多选，暂时看不出单选 / 判断的固定错选位置。'));
    }

    const topMiss = Object.keys(miss).sort(function (a, b) { return miss[b] - miss[a]; })[0];
    if (topMiss) {
      cards.push(insightCard('green', 'target', '最容易漏选', topMiss,
        '多选题里你有 ' + miss[topMiss] + ' 次漏掉了 <b>' + esc(topMiss) + '</b>。做完多选后，回看一遍这个位置有没有漏。'));
    }
    const topExtra = Object.keys(extra).sort(function (a, b) { return extra[b] - extra[a]; })[0];
    if (topExtra) {
      cards.push(insightCard('green', 'plus', '最容易多选', topExtra,
        '多选题里你有 ' + extra[topExtra] + ' 次多选了 <b>' + esc(topExtra) + '</b>。不确定的选项宁可不选，选错整题不得分。'));
    }

    return '<div class="guess-section">' + head +
      '<div class="guess-insights">' + cards.join('') + '</div>' +
      (n < 10 ? '<p class="guess-note">目前只有 ' + n + ' 道题的作答记录，样本较少，仅供参考。</p>' : '') +
      '</div>';
  }

  /* ========================= 更精细的蒙法（回测） ========================= */

  function smartHtml(all) {
    const singles = all.filter(function (q) { return q.type === 'single'; });
    const multiples = all.filter(function (q) { return q.type === 'multiple'; });
    const judges = all.filter(function (q) { return q.type === 'judge'; });
    const sg = buildCountGroups(singles);
    const mg = buildCountGroups(multiples);
    const j = smartJudge(judges);
    if (!sg.length && !mg.length && !j) return '';

    let rows = '';
    const tips = [];
    sg.forEach(function (g) {
      const sp = smartSingle(g);
      const bestSigText = sp.small
        ? '样本太少'
        : (sp.bestSig ? esc(sp.bestSig.label) + ' · ' + sp.bestSig.rate + '%' : '—');
      rows += '<tr><td>' + g.n + ' 选 1</td><td>' + g.qs + '</td>' +
        '<td>' + Math.round(sp.base) + '%</td>' +
        '<td>' + (sp.small ? '—' : sp.best.rate + '%（' + esc(sp.best.key) + '）') + '</td>' +
        '<td>' + bestSigText + '</td>' +
        '<td><b style="color:var(--primary)">' + (sp.small ? '—' : sp.combined + '%') + '</b></td></tr>';
      if (sp.small) {
        tips.push('<div class="guess-rule"><i></i><span><b>' + g.n + ' 选 1：</b>本库只有 ' + g.qs +
          ' 道，样本太少，回测数字没有参考价值，不建议按这里的规律蒙。</span></div>');
        return;
      }
      const parts = ['先看 <b>' + esc(sp.best.key) + '</b>'];
      sp.chain.forEach(function (s) {
        if (s.id === 'aboveAll') parts.push('有「以上都对」优先选它');
        else if (s.id === 'aboveNone') parts.push('有「以上都不对」优先选它');
        else if (s.id === 'longest') parts.push('只有一个明显最长时选最长');
        else if (s.id === 'overlap') parts.push('某选项和题干关键词重合最多时选它');
        else if (s.id === 'nonAbs') parts.push('排除含“一定 / 都 / 所有”等绝对化词的选项');
      });
      tips.push('<div class="guess-rule"><i></i><span><b>' + g.n + ' 选 1：</b>' + parts.join('；') +
        '。本库回测综合命中 <b>' + sp.combined + '%</b>（随机 ' + Math.round(sp.base) + '%）。</span></div>');
    });
    if (j) {
      rows += '<tr><td>判断题</td><td>' + j.n + '</td><td>50%</td>' +
        '<td>' + j.rate + '%（' + j.best + '）</td>' +
        '<td>' + (j.cueRate > j.rate ? '按题干措辞 · ' + j.cueRate + '%' : '—') + '</td>' +
        '<td><b style="color:var(--primary)">' + Math.max(j.rate, j.cueRate) + '%</b></td></tr>';
      j.groups.forEach(function (g) {
        if (g.n < 5) return;
        tips.push('<div class="guess-rule"><i></i><span><b>判断题 · ' + esc(g.label) + '：</b>共 ' + g.n +
          ' 道，优先选 <b>' + g.pick + '</b>，本库命中 ' + g.pickRate + '%（' + Math.max(g.yes, g.n - g.yes) + '/' + g.n + '）。</span></div>');
      });
    }

    let mrows = '';
    mg.forEach(function (g) {
      const sm = smartMultiple(g);
      mrows += '<tr><td>' + g.n + ' 选多</td><td>' + g.qs + '</td>' +
        '<td>' + sm.baseline.toFixed(1) + '%</td>' +
        '<td>' + (sm.small ? '样本太少' : esc(sm.bestLabel || '—')) + '</td>' +
        '<td><b style="color:var(--primary)">' + (sm.small ? '—' : sm.bestRate + '%') + '</b></td>' +
        '<td>' + esc(sm.comboText) + ' · ' + sm.comboRate + '%</td></tr>';
      if (sm.small) {
        tips.push('<div class="guess-rule"><i></i><span><b>' + g.n + ' 选多：</b>本库只有 ' + g.qs +
          ' 道，样本太少，回测数字没有参考价值。</span></div>');
        return;
      }
      const gainText = sm.bestRate > sm.baseline + 1
        ? '略高于随机基线'
        : '和随机基线差不多，说明本库多选题靠蒙没有明显优势，优先排除明显错误项';
      tips.push('<div class="guess-rule"><i></i><span><b>' + g.n + ' 选多：</b>本库最常见 <b>' + sm.k +
        '</b> 个答案；按正确率优先选 <b>' + esc(sm.pickText) + '</b>。回测最佳策略「' + esc(sm.bestLabel) +
        '」精确命中 <b>' + sm.bestRate + '%</b>（随机基线 ' + sm.baseline.toFixed(1) + '%，' + gainText + '）；最常见组合 <b>' + esc(sm.comboText) +
        '</b> 占 ' + sm.comboRate + '%。多选必须完全一致才得分，不确定的选项宁可不选。</span></div>');
    });

    let table = '';
    if (rows) {
      table += '<div class="guess-combos">' +
        '<div class="guess-combos-head"><b>单选 / 判断：位置先验与综合蒙法</b><span>同一题库回测</span></div>' +
        '<div class="guess-table-wrap"><table class="guess-table"><thead><tr><th>题型</th><th>题数</th><th>随机基线</th><th>位置先验</th><th>最佳单一信号</th><th>综合蒙法</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '</div>';
    }
    if (mrows) {
      table += '<div class="guess-combos" style="margin-top:16px">' +
        '<div class="guess-combos-head"><b>多选题：策略回测</b><span>同一题库回测</span></div>' +
        '<div class="guess-table-wrap"><table class="guess-table"><thead><tr><th>题型</th><th>题数</th><th>随机基线</th><th>回测最佳策略</th><th>精确命中</th><th>最常见组合</th></tr></thead><tbody>' + mrows + '</tbody></table></div>' +
        '</div>';
    }

    return '<div class="guess-section">' +
      '<div class="sec-title guess-sec"><span>更精细的蒙法（本库回测）</span><span class="muted" style="font-size:12px;font-weight:400">位置、长度、「以上」、关键词、措辞线索</span></div>' +
      '<p class="guess-note" style="margin-bottom:10px">“综合蒙法”会先测出本题库每个信号单独使用时的命中率，再按命中率从高到低排成优先级链：遇到符合的信号就选它，否则退回最常出现正确的位置。单选题按选项数量分组；判断题按题干措辞分组；多选题回测“选正确率最高的 k 个 / 正确率超过阈值的选项”。所有结果都来自同一套题库，属于拟合，实际换库后可能下降。</p>' +
      table +
      '<div class="guess-rule-list">' + tips.join('') + '</div>' +
      '<p class="guess-note">随机基线：单选 = 1 ÷ 选项数；判断 = 50%；多选按“最常见答案个数”估算为 1 ÷ C(选项数, 答案个数)。样本少于 8 道的组别不要当真。</p>' +
      '</div>';
  }

  /* ========================= 速查卡 ========================= */

  function quickHtml(all) {
    const singles = all.filter(function (q) { return q.type === 'single'; });
    const multiples = all.filter(function (q) { return q.type === 'multiple'; });
    const judges = all.filter(function (q) { return q.type === 'judge'; });
    const rows = [];

    if (singles.length) {
      const g = buildCountGroups(singles).slice().sort(function (a, b) { return b.qs - a.qs; })[0];
      const sp = smartSingle(g);
      let text = '本库单选题样本太少，暂无可信规律。';
      if (!sp.small) {
        text = '优先 <b>' + esc(sp.best.key) + '</b>（本库 ' + sp.best.rate + '%）';
        if (sp.bestSig) text += '；出现' + esc(sp.bestSig.label) + '时改选它（' + sp.bestSig.rate + '%）';
        text += '。';
      }
      rows.push({ icon: 'check', label: '单选题', text: text });
    }
    if (multiples.length) {
      const g = buildCountGroups(multiples).slice().sort(function (a, b) { return b.qs - a.qs; })[0];
      const sm = smartMultiple(g);
      let text = '本库多选题样本太少，暂无可信规律。';
      if (!sm.small) {
        const gain = sm.bestRate > sm.baseline + 1
          ? '略高于随机 ' + sm.baseline.toFixed(1) + '%'
          : '与随机 ' + sm.baseline.toFixed(1) + '% 差不多，别指望靠蒙';
        text = '常见 <b>' + sm.k + ' 个答案</b>；实在要蒙，优先选正确率最高的 <b>' + esc(sm.pickText) +
          '</b>（本库回测精确命中 ' + sm.bestRate + '%，' + gain + '）。不确定的选项宁可不选，必须完全一致才得分。';
      }
      rows.push({ icon: 'list', label: '多选题', text: text });
    }
    if (judges.length) {
      const j = smartJudge(judges);
      const abs = j.groups.find(function (g) { return g.id === 'abs'; });
      const hedge = j.groups.find(function (g) { return g.id === 'hedge'; });
      const parts = [];
      if (abs && abs.rel) parts.push('题干有绝对化词（一定 / 都 / 所有等）时选 <b>' + abs.pick + '</b>（' + abs.pickRate + '%）');
      if (hedge && hedge.rel) parts.push('有“可能 / 一般 / 部分”等词时选 <b>' + hedge.pick + '</b>（' + hedge.pickRate + '%）');
      if (!parts.length) parts.push('优先选 <b>' + j.best + '</b>（' + j.rate + '%）');
      rows.push({ icon: 'info', label: '判断题', text: parts.join('；') + '。' });
    }
    if (!rows.length) return '';

    return '<div class="guess-quick">' +
      '<div class="guess-quick-head"><svg class="ico"><use href="#i-spark"></use></svg><b>完全不会时的速查</b><span>先看这里</span></div>' +
      rows.map(function (r) {
        return '<div class="guess-quick-row">' +
          '<span class="guess-quick-ico"><svg class="ico"><use href="#i-' + r.icon + '"></use></svg></span>' +
          '<b>' + r.label + '</b><span>' + r.text + '</span></div>';
      }).join('') +
      '</div>';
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
      quickHtml(all) +
      nonEmpty.map(typeHtml).join('') +
      smartHtml(all) +
      insightsHtml(all) +
      countHtml(all) +
      personalHtml() +
      '<div class="guess-disclaimer"><svg class="ico"><use href="#i-alert"></use></svg><span>这些比例只反映本题库的答案分布，不代表真实考试的出题规律；换题库或题库更新后可能完全不同。蒙题只适合完全没思路时使用，真正拿分还是靠掌握知识。</span></div>' +
      '</div>';
  };
})();
