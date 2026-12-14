/* 肖题拾光 - PDF OCR（本地 Tesseract.js，文件不会上传） */
(function (global) {
  'use strict';

  const P = global.XS.parser;
  const DB = global.XSDB;
  const ENGINE_DIR = 'vendor/tesseract/';
  const ASSET_VER = '10';
  const LANG = 'chi_sim';

  let enginePromise = null;
  let pdfPromise = null;
  let active = null;

  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('加载失败：' + src)); };
      document.head.appendChild(s);
    });
  }

  function ensurePdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    if (pdfPromise) return pdfPromise;
    pdfPromise = loadScriptOnce('vendor/pdf.min.js?v=' + ASSET_VER).then(function () {
      if (!global.pdfjsLib) throw new Error('PDF 解析组件加载失败');
      return global.pdfjsLib;
    });
    return pdfPromise;
  }

  function ensureEngine() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (enginePromise) return enginePromise;
    enginePromise = loadScriptOnce(ENGINE_DIR + 'tesseract.min.js?v=' + ASSET_VER).then(function () {
      if (!global.Tesseract) throw new Error('OCR 组件加载失败');
      return global.Tesseract;
    });
    return enginePromise;
  }

  function cancelledError() {
    const e = new Error('已取消 OCR');
    e.code = 'OCR_CANCELLED';
    return e;
  }

  function defaultWorkers() {
    const cores = global.navigator && global.navigator.hardwareConcurrency ? global.navigator.hardwareConcurrency : 4;
    const mem = global.navigator && global.navigator.deviceMemory ? global.navigator.deviceMemory : 8;
    if (mem <= 4) return 2;
    return Math.max(1, Math.min(4, cores - 1));
  }

  async function renderPage(page) {
    const base = page.getViewport({ scale: 1 });
    // 约 1500px 宽，兼顾识别率和内存；扫描件字太小时可适当调高
    let scale = Math.min(3, Math.max(1.2, 1500 / base.width));
    const maxPixels = 12e6;
    const px = base.width * scale * base.height * scale;
    if (px > maxPixels) scale = scale * Math.sqrt(maxPixels / px);
    const vp = page.getViewport({ scale: scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas;
  }

  function isCJK(ch) {
    return /[\u3400-\u9fff\uf900-\ufaff]/.test(ch || '');
  }

  function firstChar(s) { return s ? s.charAt(0) : ''; }
  function lastChar(s) { return s ? s.charAt(s.length - 1) : ''; }

  function joinWords(words) {
    let out = '';
    let prev = null;
    words.forEach(function (w) {
      let t = String(w.text || '').replace(/^[“”"'‘’`]+|[“”"'‘’`]+$/g, '');
      if (!t) return;
      if (prev) {
        const gap = w.bbox.x0 - prev.bbox.x1;
        const cjk = isCJK(lastChar(out)) && isCJK(firstChar(t));
        if (!cjk && gap > Math.max(2, (w.bbox.y1 - w.bbox.y0) * 0.18)) out += ' ';
      }
      out += t;
      prev = w;
    });
    return out.replace(/\s+/g, ' ').trim();
  }

  function groupLines(words) {
    const lines = [];
    words.forEach(function (w) {
      const cy = (w.bbox.y0 + w.bbox.y1) / 2;
      const h = Math.max(1, w.bbox.y1 - w.bbox.y0);
      let line = null;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (Math.abs(l.cy - cy) <= Math.max(6, Math.min(l.h, h) * 0.55)) { line = l; break; }
      }
      if (!line) {
        line = { cy: cy, h: h, words: [] };
        lines.push(line);
      }
      line.words.push(w);
      line.cy = (line.cy * (line.words.length - 1) + cy) / line.words.length;
      line.h = Math.max(line.h, h);
    });
    lines.forEach(function (l) {
      l.words.sort(function (a, b) { return a.bbox.x0 - b.bbox.x0; });
    });
    lines.sort(function (a, b) { return a.cy - b.cy; });
    return lines;
  }

  function mergeHeaderCells(words) {
    const cells = [];
    words.forEach(function (w) {
      const last = cells[cells.length - 1];
      const h = Math.max(1, w.bbox.y1 - w.bbox.y0);
      if (last && w.bbox.x0 - last.x1 < Math.max(4, h * 0.9)) {
        last.text += w.text;
        last.x1 = Math.max(last.x1, w.bbox.x1);
      } else {
        cells.push({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1 });
      }
    });
    return cells;
  }

  function headerKind(t) {
    const s = String(t || '').replace(/\s/g, '').replace(/[“”"'‘’`]/g, '').replace(/[:：*（）()]/g, '');
    if (!s) return null;
    if (/^(题目|题干|问题|试题|题目内容|题干内容|试题内容|题目描述|题干描述|question|content|stem)$/i.test(s)) return 'stem';
    if (/^(答案|正确答案|参考答案|标准答案|answer|key|正确选项|标答)$/i.test(s)) return 'answer';
    if (/^(解析|答案解析|试题解析|题目解析|解释|详解|analysis|explanation|说明)$/i.test(s)) return 'explanation';
    if (/^(题型|类型|题目类型|试题类型|type)$/i.test(s)) return 'type';
    if (/^(答案及解析|答案和解析|答案与解析)$/.test(s)) return 'answerExp';
    const m = s.match(/^(?:选项|答案|option)?([A-H])(?:选项|答案)?$/i);
    if (m) return 'option:' + m[1].toUpperCase();
    return null;
  }

  // 按行内的大间距切出表格单元格
  function splitLineGroups(line) {
    const words = line.words;
    if (!words.length) return [];
    const threshold = Math.max(line.h * 0.9, 12);
    const groups = [];
    let cur = [words[0]];
    for (let i = 1; i < words.length; i++) {
      const gap = words[i].bbox.x0 - words[i - 1].bbox.x1;
      if (gap > threshold) {
        groups.push(cur);
        cur = [words[i]];
      } else {
        cur.push(words[i]);
      }
    }
    groups.push(cur);
    return groups.map(function (ws) {
      return {
        text: joinWords(ws),
        x0: ws[0].bbox.x0,
        x1: ws[ws.length - 1].bbox.x1
      };
    }).filter(function (g) { return g.text; });
  }

  function assignGroup(g, cells, lefts) {
    let best = 0;
    let bestOverlap = -Infinity;
    for (let c = 0; c < cells.length; c++) {
      const l = lefts[c];
      const r = c === cells.length - 1 ? Infinity : lefts[c + 1];
      const overlap = Math.min(g.x1, r) - Math.max(g.x0, l);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = c;
      }
    }
    return best;
  }

  // 把识别结果按表头列还原成「题目 / A / B / C / D / 答案」这样的行
  function extractTable(lines) {
    const maxScan = Math.min(lines.length, 8);
    for (let hi = 0; hi < maxScan; hi++) {
      const cells = mergeHeaderCells(lines[hi].words);
      const kinds = cells.map(function (c) { return headerKind(c.text); });
      const stemIdx = kinds.indexOf('stem');
      const answerIdx = kinds.indexOf('answer');
      const optionIdxs = [];
      kinds.forEach(function (k, idx) { if (k && k.indexOf('option:') === 0) optionIdxs.push(idx); });
      if (stemIdx < 0) continue;
      if (answerIdx < 0 && optionIdxs.length < 2) continue;

      const tol = Math.max(8, (cells[0].y1 - cells[0].y0) * 0.45);
      const lefts = cells.map(function (c, idx) {
        return idx === 0 ? -Infinity : c.x0 - tol;
      });

      const rows = [cells.map(function (c) { return c.text; })];
      let prevLine = null;
      let prevRow = null;

      for (let li = hi + 1; li < lines.length; li++) {
        const line = lines[li];
        const groups = splitLineGroups(line);
        if (!groups.length) continue;

        const texts = cells.map(function () { return ''; });
        groups.forEach(function (g) {
          const idx = assignGroup(g, cells, lefts);
          texts[idx] = (texts[idx] ? texts[idx] + ' ' : '') + g.text;
        });
        if (!texts.some(function (t) { return t; })) continue;

        // 重复表头
        const looksHeader = texts.every(function (t, idx) {
          return !t || headerKind(t) === kinds[idx];
        });
        if (looksHeader) continue;

        const nonEmpty = [];
        texts.forEach(function (t, idx) { if (t) nonEmpty.push(idx); });

        // 单元格换行：只命中一列且紧挨上一行时，拼回上一行
        if (prevRow && nonEmpty.length === 1 && cells.length > 2 && prevLine) {
          const gap = line.cy - prevLine.cy;
          if (gap > 0 && gap < Math.max(prevLine.h, line.h) * 1.45) {
            const idx = nonEmpty[0];
            prevRow[idx] = (prevRow[idx] ? prevRow[idx] + ' ' : '') + texts[idx];
            prevLine = line;
            continue;
          }
        }

        rows.push(texts);
        prevLine = line;
        prevRow = texts;
      }
      if (rows.length > 1) return rows;
    }
    return null;
  }

  function cleanOcrText(text) {
    return String(text || '')
      // OCR 常在选项字母前插入引号，例如 ”B. / “D.
      .replace(/[“”"'‘’`]\s*(?=[A-H][.．、])/g, '')
      // 答案/解析有时会粘在选项或上一行末尾
      .replace(/([^\n])\s*(?=(?:正确|参考|标准)?答案\s*[:：])/g, '$1\n')
      .replace(/([^\n])\s*(?=(?:答案)?解析\s*[:：])/g, '$1\n')
      // 下一题题号有时会粘在上一题解析末尾
      .replace(/(?<=[。！？；;.!?．])\s*(?=\d{1,4}[.．、])/g, '\n')
      .replace(/(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '')
      .replace(/(?<=\d)[ \t]+(?=[\u4e00-\u9fff])/g, '')
      .replace(/(?<=[\u4e00-\u9fff])[ \t]+(?=\d)/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  }

  function normalizeStemKey(s) {
    return String(s || '').replace(/\s/g, '').replace(/[，。、；：？！,.;:?!]/g, '').toLowerCase();
  }

  function buildPage(data, pageNo) {
    const text = cleanOcrText(String(data.text || '').replace(/\r\n?/g, '\n'));
    const words = (data.words || []).filter(function (w) {
      return w && w.text && w.text.trim() && w.bbox;
    });
    const lines = groupLines(words);
    const rows = extractTable(lines);
    return { page: pageNo, text: text, rows: rows };
  }

  function combineRows(pages) {
    let header = null;
    const rows = [];
    pages.forEach(function (p) {
      if (!p.rows || p.rows.length < 2) return;
      if (!header) {
        header = p.rows[0];
        rows.push(header);
      }
      for (let i = 1; i < p.rows.length; i++) {
        const r = p.rows[i];
        if (r.length !== header.length) continue;
        rows.push(r);
      }
    });
    return rows.length > 1 ? rows : null;
  }

  function parsePages(pages, name) {
    const text = pages.map(function (p) { return p.text || ''; }).filter(Boolean).join('\n\n');
    const questions = [];
    const seen = new Set();
    const warnings = [];
    let skipped = 0;
    let duplicates = 0;

    function addResult(r) {
      if (!r) return;
      if (r.warnings) warnings.push.apply(warnings, r.warnings);
      if (r.stats) {
        skipped = Math.max(skipped, r.stats.skipped || 0);
        duplicates = Math.max(duplicates, r.stats.duplicates || 0);
      }
      (r.questions || []).forEach(function (q) {
        const key = normalizeStemKey(q.stem);
        if (!key || seen.has(key)) return;
        seen.add(key);
        questions.push(q);
      });
    }

    // 按页解析，尽量保持阅读顺序；表格页优先走表格还原
    pages.forEach(function (p) {
      if (p.rows && p.rows.length > 1) {
        try { addResult(P.parseRows(p.rows, name)); } catch (e) { /* ignore */ }
      }
      if (p.text) {
        try { addResult(P.parseText(p.text, name)); } catch (e) { /* ignore */ }
      }
    });

    // 合并全文，补充被页边界拆开的题目
    if (text.trim()) {
      try { addResult(P.parseText(text, name)); } catch (e) { /* ignore */ }
    }

    // 合并各页表格，补充跨页表格
    const rows = combineRows(pages);
    if (rows) {
      try { addResult(P.parseRows(rows, name)); } catch (e) { /* ignore */ }
    }

    if (!questions.length) {
      const err = new Error('OCR 已完成，但没有识别出题目格式。可以导出识别文字，校对后粘贴导入。');
      err.code = 'OCR_NO_QUESTIONS';
      err.rawText = text;
      throw err;
    }

    const uniqueWarnings = [];
    warnings.forEach(function (w) {
      if (w && uniqueWarnings.indexOf(w) < 0) uniqueWarnings.push(w);
    });

    return {
      name: name || 'OCR 导入',
      questions: questions,
      warnings: uniqueWarnings.slice(0, 12),
      stats: { imported: questions.length, skipped: skipped, duplicates: duplicates, format: 'ocr' },
      mapping: null,
      ocr: true,
      rawText: text,
      ocrPages: pages.length
    };
  }

  async function recognizePdf(file, opts, onProgress) {
    opts = opts || {};
    onProgress = onProgress || function () {};
    const pdfjs = await ensurePdfJs();
    const Tesseract = await ensureEngine();

    onProgress({ phase: 'load', text: '正在打开 PDF…', percent: 2 });
    const buffer = await file.arrayBuffer();
    const base = new URL('./', global.location.href).href;
    const task = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: base + 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'vendor/standard_fonts/',
      useSystemFonts: true
    });
    const pdf = await task.promise;
    const totalPages = pdf.numPages;

    let from = Math.max(1, parseInt(opts.from, 10) || 1);
    let to = Math.min(totalPages, parseInt(opts.to, 10) || totalPages);
    if (to < from) { const t = from; from = to; to = t; }
    const count = to - from + 1;

    const cacheKey = 'ocr:v7:' + [file.name, file.size, file.lastModified || 0, from, to, LANG].join('|');
    try {
      const cached = await DB.get(cacheKey);
      if (cached && cached.pages && cached.pages.length === count) {
        onProgress({ phase: 'ocr', current: count, total: count, percent: 100, cached: true });
        await pdf.destroy();
        return cached.pages;
      }
    } catch (e) { /* 缓存不可用时忽略 */ }

    const scheduler = Tesseract.createScheduler();
    const state = { cancelled: false, scheduler: scheduler, pdf: pdf };
    active = state;
    const workers = [];
    const workerCount = Math.max(1, Math.min(opts.workers || defaultWorkers(), count));

    try {
      onProgress({ phase: 'load', text: '正在加载 OCR 引擎（首次约需几秒）…', percent: 4 });
      for (let i = 0; i < workerCount; i++) {
        const worker = await Tesseract.createWorker(LANG, 1, {
          workerPath: ENGINE_DIR + 'worker.min.js?v=' + ASSET_VER,
          corePath: ENGINE_DIR,
          langPath: ENGINE_DIR + 'lang',
          logger: function () {},
          workerBlobURL: false
        });
        workers.push(worker);
        scheduler.addWorker(worker);
        if (state.cancelled) throw cancelledError();
        onProgress({
          phase: 'load',
          text: '正在加载 OCR 引擎 ' + (i + 1) + ' / ' + workerCount + '…',
          percent: 4 + Math.round(((i + 1) / workerCount) * 6)
        });
      }

      onProgress({ phase: 'load', text: 'OCR 引擎已就绪，开始识别…', percent: 10 });
      const pages = new Array(count);
      let done = 0;
      const started = Date.now();

      for (let start = from; start <= to; start += workerCount) {
        if (state.cancelled) throw cancelledError();
        const end = Math.min(to, start + workerCount - 1);
        const jobs = [];
        for (let p = start; p <= end; p++) {
          if (state.cancelled) throw cancelledError();
          const page = await pdf.getPage(p);
          const canvas = await renderPage(page);
          page.cleanup();
          jobs.push({
            idx: p - from,
            pageNo: p,
            canvas: canvas,
            promise: scheduler.addJob('recognize', canvas)
          });
        }
        const outs = await Promise.all(jobs.map(function (j) { return j.promise; }));
        if (state.cancelled) throw cancelledError();
        outs.forEach(function (out, i) {
          const job = jobs[i];
          pages[job.idx] = buildPage(out.data, job.pageNo);
          job.canvas.width = 1;
          job.canvas.height = 1;
          done++;
          const elapsed = Date.now() - started;
          const eta = done > 0 ? Math.round((elapsed / done) * (count - done) / 1000) : 0;
          onProgress({
            phase: 'ocr',
            current: done,
            total: count,
            page: job.pageNo,
            eta: eta,
            percent: 10 + Math.round((done / count) * 90)
          });
        });
      }

      if (state.cancelled) throw cancelledError();
      try { await scheduler.terminate(); } catch (e) { /* ignore */ }
      try { await pdf.destroy(); } catch (e) { /* ignore */ }
      active = null;
      try { await DB.set(cacheKey, { pages: pages, ts: Date.now() }); } catch (e) { /* ignore */ }
      return pages;
    } catch (e) {
      active = null;
      try { await scheduler.terminate(); } catch (x) { /* ignore */ }
      try { await pdf.destroy(); } catch (x) { /* ignore */ }
      if (state.cancelled) throw cancelledError();
      throw e;
    }
  }

  function cancel() {
    if (!active) return;
    active.cancelled = true;
    try { active.scheduler.terminate(); } catch (e) { /* ignore */ }
    try { active.pdf.destroy(); } catch (e) { /* ignore */ }
  }

  global.XS = global.XS || {};
  global.XS.ocr = {
    recognizePdf: recognizePdf,
    parsePages: parsePages,
    cancel: cancel,
    isBusy: function () { return !!active; },
    _cleanOcrText: cleanOcrText
  };
})(window);
