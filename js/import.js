/* 肖题拾光 - 题库导入界面 */
(function () {
  'use strict';

  const App = window.XS.App;
  const S = App.state;
  const P = window.XS.parser;
  const A = App.actions;
  const esc = App.esc;

  let pending = null; // { result }
  let batchFolderId = '';

  const SUPPORTED_EXT = [
    'xlsx', 'xlsm', 'xlsb', 'xls', 'xlt', 'xltx', 'xltm', 'ods', 'et', 'ett',
    'docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'rtf', 'wps', 'odt',
    'pdf', 'csv', 'txt', 'text', 'json', 'md', 'htm', 'html'
  ];
  const OFFICE_MIME_RE = /(msword|ms-excel|officedocument|opendocument|rtf|pdf|text\/(plain|csv|markdown|html)|application\/json)/i;

  function isSupportedFile(file) {
    const ext = ((file && file.name || '').split('.').pop() || '').toLowerCase();
    if (SUPPORTED_EXT.indexOf(ext) >= 0) return true;
    // 没有扩展名或扩展名被改坏时，用 MIME 再判断一次
    return OFFICE_MIME_RE.test(String((file && file.type) || ''));
  }

  function typeCounts(questions) {
    const t = {};
    questions.forEach(function (q) { t[q.type] = (t[q.type] || 0) + 1; });
    return t;
  }

  function previewHtml(result) {
    const types = typeCounts(result.questions);
    const typeHtml = Object.keys(types).map(function (k) {
      return '<span class="tag">' + (P.TYPE_NAMES[k] || k) + ' ' + types[k] + '</span>';
    }).join(' ');
    const folders = S.folders || [];
    let defaultFolder = '';
    if (S.bankFilter && S.bankFilter !== '__none__' && folders.some(function (f) { return f.id === S.bankFilter; })) defaultFolder = S.bankFilter;
    const folderBlock = folders.length
      ? '<div class="import-name-label" style="margin-top:12px">放入文件夹</div>' +
        '<select id="import-bank-folder" class="import-name">' +
        '<option value=""' + (!defaultFolder ? ' selected' : '') + '>未分类</option>' +
        folders.map(function (f) {
          return '<option value="' + f.id + '"' + (defaultFolder === f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>';
        }).join('') + '</select>'
      : '';
    const samples = result.questions.slice(0, 5).map(function (q, i) {
      return '<div class="preview-q">' +
        '<div class="pq-stem">' + (i + 1) + '. ' + esc(q.stem) + '</div>' +
        (q.options && q.options.length ? '<div class="pq-opts">' + q.options.map(function (o) { return esc(o.key) + '. ' + esc(o.text); }).join('　') + '</div>' : '') +
        '<div class="pq-ans">答案：' + esc(q.type === 'fill' || q.type === 'short' ? q.answerText : q.type === 'judge' ? (q.answer || []).map(function (k) { return App.judgeLabel(q, k); }).join('、') : (q.answer || []).join('、')) + '</div>' +
        (q.explanation ? '<div class="pq-exp">解析：' + esc(q.explanation) + '</div>' : '<div class="pq-exp" style="color:var(--orange)">未提供解析</div>') +
        '</div>';
    }).join('');

    const warnHtml = (function () {
      const items = (result.warnings || []).slice();
      const noExp = result.questions.filter(function (q) { return !q.explanation; }).length;
      if (noExp) items.push('有 ' + noExp + ' 道题没有解析，答题时将只显示答案');
      if (!items.length) return '';
      return '<div class="warn-list">' + items.map(function (w) { return '<div>· ' + esc(w) + '</div>'; }).join('') + '</div>';
    })();

    return '<div class="page">' + App.topbar() +
      '<div class="p-head">' +
      '<button class="icon-btn" data-act="cancelImport" aria-label="返回"><svg class="ico"><use href="#i-back"></use></svg></button>' +
      '<div class="grow"><div class="title">确认导入</div><div class="sub">' + esc(result.fileName || result.name) + '</div></div>' +
      '</div>' +
      '<div class="card" style="padding:18px">' +
      '<div class="preview-head"><div><div class="preview-title">解析完成</div><div class="muted" style="font-size:12px;margin-top:2px">请检查题目是否正确，再确认导入</div></div>' +
      '<span class="chip green">' + result.questions.length + ' 道</span></div>' +
      '<div class="import-name-label">题库名称</div>' +
      '<input id="import-bank-name" class="import-name" type="text" maxlength="40" value="' + esc(result.name) + '">' +
      folderBlock +
      '<div class="counts">' +
      '<div class="count-box"><b>' + result.questions.length + '</b><small>有效题目</small></div>' +
      '<div class="count-box"><b style="color:' + (result.stats.skipped ? 'var(--orange)' : 'var(--text)') + '">' + (result.stats.skipped || 0) + '</b><small>跳过</small></div>' +
      '<div class="count-box"><b>' + (result.stats.duplicates || 0) + '</b><small>重复去除</small></div>' +
      '</div>' +
      '<div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px">' + typeHtml + '</div>' +
      (warnHtml ? '<div style="margin-bottom:14px">' + warnHtml + '</div>' : '') +
      (result.ocr ? '<div class="import-note" style="margin-bottom:12px"><svg class="ico"><use href="#i-alert"></use></svg><div><b>OCR 识别结果：</b>可能有错字、漏字或顺序偏差，请重点核对题干、选项和答案。识别页数：' + (result.ocrPages || '') + ' 页。</div></div>' : '') +
      '<div class="sec-title" style="margin:4px 0 2px;font-size:14px">题目预览</div>' +
      samples +
      (result.ocr ? '<button class="btn ghost block" style="margin-bottom:10px" data-act="downloadOcrText"><svg class="ico"><use href="#i-download"></use></svg>导出识别文字（校对用）</button>' : '') +
      '<div class="modal-actions"><button class="btn ghost" data-act="cancelImport">取消</button>' +
      '<button class="btn primary" data-act="confirmImport">确认导入</button></div>' +
      '</div>' +
      '<p class="muted center" style="font-size:11px;margin-top:14px">导入后仍可随时删除该题库</p>' +
      '</div>';
  }

  App.views.import = function () {
    if (pending) return previewHtml(pending.result);

    return '<div class="page">' + App.topbar() +
      '<div class="sec-title" style="margin-top:6px"><span>导入题库</span><span class="link" data-act="formatHelp">格式说明</span></div>' +
      '<div class="dropzone" id="dropzone" data-act="pickFile">' +
      '<div class="dz-ico"><svg class="ico"><use href="#i-upload"></use></svg></div>' +
      '<b>点击选择文件，或拖拽到这里</b>' +
      '<p>系统会自动识别题干、选项、答案和解析<br>一次拖入多个文件也能批量导入</p>' +
      '<div class="file-types"><span class="file-type hot">Excel .xlsx / .xls</span><span class="file-type hot">Word .docx / .doc</span><span class="file-type">PDF</span><span class="file-type">TXT</span><span class="file-type">CSV</span><span class="file-type">JSON</span></div>' +
      '</div>' +
      '<button class="btn soft block" style="margin-top:12px" data-act="batchImport"><svg class="ico"><use href="#i-layers"></use></svg>批量导入题库 · 一次选择多个文件</button>' +
      '<div class="import-note"><svg class="ico"><use href="#i-alert"></use></svg><div><b>关于 PDF：</b>文字版 PDF 直接导入；扫描件/拍照版会自动提示使用本机 OCR 识别，文件不会上传。长篇 PDF 建议先用前几页确认效果。</div></div>' +
      '<div class="row" style="gap:10px;margin-top:14px">' +
      '<button class="btn ghost grow" data-act="pasteImport"><svg class="ico"><use href="#i-edit"></use></svg>粘贴文本导入</button>' +
      '<button class="btn ghost grow" data-act="downloadTemplate"><svg class="ico"><use href="#i-download"></use></svg>CSV 模板</button>' +
      '</div>' +
      '<div class="sec-title"><span>导入建议</span></div>' +
      '<div class="card" style="padding:16px 18px;font-size:12.5px;line-height:1.9;color:var(--text-2)">' +
      '<div>· Excel 第一行建议使用表头：<b>题目 / A / B / C / D / 答案 / 解析</b></div>' +
      '<div>· Word 与 TXT 推荐格式：<b>1. 题干</b> 换行 <b>A. 选项</b> … 换行 <b>答案：A</b> 换行 <b>解析：…</b></div>' +
      '<div>· 多选题答案写成 <b>ABC</b> 或 <b>A、C</b>；判断题答案写 <b>对 / 错</b> 或 <b>A / B</b></div>' +
      '<div>· 没有解析也能导入，之后可在题目中查看答案</div>' +
      '</div>' +
      '<button class="btn soft block" style="margin-top:14px" data-act="loadSample"><svg class="ico"><use href="#i-play"></use></svg>没有题库？先导入示例体验</button>' +
      '</div>';
  };

  A.pickFile = function () {
    const input = document.getElementById('file-input');
    input.value = '';
    input.click();
  };

  A.cancelImport = function () {
    pending = null;
    App.render();
    location.hash = '#/import';
  };

  A.confirmImport = async function () {
    if (!pending) return;
    const input = document.getElementById('import-bank-name');
    const folderInput = document.getElementById('import-bank-folder');
    const name = (input && input.value.trim()) || pending.result.name || '导入题库';
    const result = pending.result;
    App.showLoading('正在保存题库…');
    try {
      const types = typeCounts(result.questions);
      await App.addBank(name, result.questions, {
        source: (result.fileName ? result.fileName.split('.').pop().toUpperCase() : '') + ' 导入',
        types: types,
        fileName: result.fileName || '',
        folder: folderInput ? folderInput.value : ''
      });
      pending = null;
      App.hideLoading();
      location.hash = '#/home';
      App.render();
      App.toast('已导入「' + name + '」，共 ' + result.questions.length + ' 道题');
    } catch (e) {
      App.hideLoading();
      App.toast('保存失败：' + e.message, 3500);
    }
  };

  function openBatchDialog(files) {
    const queued = files && files.length ? Array.from(files) : null;
    const folders = S.folders || [];
    let defaultFolder = '';
    if (S.bankFilter && S.bankFilter !== '__none__' && folders.some(function (f) { return f.id === S.bankFilter; })) {
      defaultFolder = S.bankFilter;
    }
    const folderHtml = folders.length
      ? '<label class="import-name-label">放入文件夹</label>' +
        '<select id="batch-folder" class="import-name">' +
        '<option value=""' + (!defaultFolder ? ' selected' : '') + '>未分类</option>' +
        folders.map(function (f) {
          return '<option value="' + f.id + '"' + (defaultFolder === f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>';
        }).join('') + '</select>'
      : '<p class="muted" style="font-size:12px;line-height:1.7;margin:0 0 12px">新题库会放进「未分类」。可以先去题库页「新建文件夹」，再批量导入。</p>';

    App.openModal(
      '<h3>批量导入题库</h3>' +
      '<p class="modal-sub">一次选择多个文件，系统会为每个文件生成一个独立题库，文件名作为题库名；题库多时可以直接放进文件夹。</p>' +
      folderHtml +
      (queued ? '<div class="batch-queued">已选择 ' + queued.length + ' 个文件，点击「开始导入」后直接解析，不再逐题确认。</div>' : '') +
      '<div class="import-note" style="margin-top:12px"><svg class="ico"><use href="#i-info"></use></svg><div>扫描版 PDF 无法在批量模式里逐页 OCR，会被跳过；请单独点击该 PDF 导入并使用 OCR。批量导入不经过题目预览，成功后可在题库中检查。</div></div>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="batch-start">' + (queued ? '开始导入' : '选择文件') + '</button></div>'
    );

    document.getElementById('batch-start').addEventListener('click', function () {
      const select = document.getElementById('batch-folder');
      batchFolderId = select ? select.value : '';
      App.closeModal();
      if (queued) {
        handleBatchFiles(queued, batchFolderId);
      } else {
        const input = document.getElementById('batch-file-input');
        if (!input) { App.toast('批量导入组件未加载，请刷新页面'); return; }
        input.value = '';
        input.click();
      }
    });
  }

  function openBatchSummary(report) {
    const ok = report.ok || [];
    const fail = report.fail || [];
    const okHtml = ok.map(function (x) {
      return '<div class="batch-item ok"><svg class="ico"><use href="#i-check"></use></svg><div class="grow"><b>' + esc(x.name) + '</b><small>' + x.count + ' 道题 · ' + esc(x.file) + '</small></div></div>';
    }).join('');
    const failHtml = fail.map(function (x) {
      return '<div class="batch-item bad"><svg class="ico"><use href="#i-alert"></use></svg><div class="grow"><b>' + esc(x.file) + '</b><small>' + esc(x.reason) + '</small></div></div>';
    }).join('');
    App.openModal(
      '<h3>批量导入完成</h3>' +
      '<p class="modal-sub">成功 ' + ok.length + ' 个' + (fail.length ? '，失败 ' + fail.length + ' 个' : '') + '。' + (ok.length ? '已切换到第一个导入的题库。' : '') + '</p>' +
      '<div class="batch-summary">' + (okHtml || '') + (failHtml || '') + '</div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>查看题库</button></div>'
    );
  }

  async function handleBatchFiles(files, folderId) {
    const list = Array.from(files || []);
    if (!list.length) return;
    if (folderId && !(S.folders || []).some(function (f) { return f.id === folderId; })) folderId = '';
    const report = { ok: [], fail: [] };
    let firstId = null;

    App.showLoading('正在批量导入 0 / ' + list.length + '…', true);
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!isSupportedFile(file)) {
        report.fail.push({ file: file.name, reason: '不支持的文件类型：.' + (ext || '未知') });
        continue;
      }
      App.setLoading('正在解析第 ' + (i + 1) + ' / ' + list.length + ' 个：' + file.name, Math.round((i / list.length) * 100), '成功 ' + report.ok.length + ' 个');
      try {
        const result = await P.parseFile(file);
        if (!result || !result.questions || !result.questions.length) throw new Error('没有解析出题目');
        const bank = await App.addBank(result.name || baseName(file.name), result.questions, {
          source: ext.toUpperCase() + ' 批量导入',
          fileName: file.name,
          folder: folderId
        }, { noSwitch: true });
        report.ok.push({ name: bank.name, count: bank.count, file: file.name });
        if (!firstId) firstId = bank.id;
      } catch (e) {
        const reason = e && e.code === 'PDF_NO_TEXT'
          ? '扫描版 PDF，请单独导入并使用 OCR'
          : (e && e.message) || '解析失败';
        report.fail.push({ file: file.name, reason: reason });
      }
      App.setLoading('正在解析第 ' + (i + 1) + ' / ' + list.length + ' 个：' + file.name, Math.round(((i + 1) / list.length) * 100), '成功 ' + report.ok.length + ' 个');
    }

    if (firstId) {
      try {
        S.settings.currentBank = firstId;
        await App.saveSettingsNow();
        await App.loadBank(firstId);
        S.session = null;
      } catch (e) { /* 保持现有题库 */ }
    }
    App.hideLoading();
    S.bankFilter = folderId || '';
    if (location.hash !== '#/banks') history.replaceState(null, '', '#/banks');
    App.route();
    openBatchSummary(report);
  }

  A.batchImport = function () {
    openBatchDialog(null);
  };

  A.pasteImport = function () {
    App.openModal(
      '<div class="sheet-grab"></div><h3>粘贴文本导入</h3>' +
      '<p class="modal-sub">把题目直接粘贴到下面，格式类似：<br>1. 题干<br>A. 选项一<br>B. 选项二<br>答案：A<br>解析：……<br>不要求完全按这个排版，题干后面写「正确答案是 B」「【答案】C」「【正确答案是】：B」「(B)」等也能识别。</p>' +
      '<textarea id="paste-text" style="width:100%;height:190px;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--bg);outline:none;resize:vertical;font-size:13px;line-height:1.7" placeholder="粘贴题目内容…"></textarea>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="paste-parse">解析题目</button></div>'
    );
    const btn = document.getElementById('paste-parse');
    btn.addEventListener('click', function () {
      const text = document.getElementById('paste-text').value;
      if (!text.trim()) return App.toast('请先粘贴题目内容');
      try {
        const result = P.parseText(text, '粘贴导入');
        result.fileName = '粘贴文本';
        pending = { result: result };
        App.closeModal();
        App.render();
        App.toast('解析完成，请确认');
      } catch (e) {
        App.toast(e.message, 4000);
      }
    });
  };

  A.formatHelp = function () {
    App.openModal(
      '<div class="sheet-grab"></div><h3>题库格式说明</h3>' +
      '<div style="font-size:13px;line-height:1.9;color:var(--text-2)">' +
      '<p><b style="color:var(--text)">Excel（推荐）</b><br>支持 .xlsx / .xls / .xlsm / .xlsb / .ods 等新旧格式，也支持把表格另存为 .et。第一行表头，支持列名：题目/题干、A/B/C/D 或 选项A、答案、解析、题型。没有表头时会自动猜测列。所有工作表都会读取。</p>' +
      '<p><b style="color:var(--text)">Word / TXT</b><br>支持 .docx / .doc / .docm / .dotx / .rtf / .wps / .odt；旧版 .doc 无需先转成 .docx。每道题以题号开头，选项以 A. B. C. D. 开头，答案行为「答案：A」，解析行为「解析：…」。也支持 Word 表格。答案写成「正确答案是 B」「【答案】C」「【正确答案是】：B」「【正确答案是】：是 / 否」「(B)」「√ / ×」「答：北京」等都可以；选项和答案写在同一行、答案在选项前面、选项用「A、」「(A)」「A 上海」、题目之间空一行、末尾统一写「答案：1.A 2.B」也能识别。没有题号但每题末尾都有答案时，会按答案逐题切开；「一、多项选择（8题）」这类章节标题也会识别为题型。</p>' +
      '<p><b style="color:var(--text)">PDF</b><br>文字版 PDF 直接导入；扫描件会提示用本机 OCR 识别，文件不会上传。页数多时识别会较慢，可先试前几页。</p>' +
      '<p><b style="color:var(--text)">JSON</b><br>支持题目对象数组，字段：stem、options、answer、explanation、type。</p>' +
      '<p><b style="color:var(--text)">题型</b><br>单选题、多选题、判断题、填空题、简答题。多选答案写 ABC；判断题答案写 对/错。</p>' +
      '<p style="margin-bottom:0"><b style="color:var(--text)">解析</b><br>强烈建议每道题都带解析，答题后会自动展示，这也是「肖题拾光」的核心功能。</p>' +
      '</div>' +
      '<div class="modal-actions"><button class="btn primary block" data-close>我知道了</button></div>'
    );
  };

  A.downloadTemplate = function () {
    const rows = [
      ['题目', 'A', 'B', 'C', 'D', '答案', '解析', '题型'],
      ['“温故而知新”出自哪部典籍？', '《论语》', '《孟子》', '《大学》', '《中庸》', 'A', '出自《论语·为政》。', '单选题'],
      ['下列属于高效学习策略的有（ ）。', '间隔重复', '主动回忆', '只反复阅读', '建立知识联系', 'ABD', '只反复阅读容易产生熟悉感错觉。', '多选题'],
      ['遗忘的进程是先快后慢。', '正确', '错误', '', '', 'A', '艾宾浩斯遗忘曲线表明遗忘先快后慢。', '判断题']
    ];
    const csv = '\uFEFF' + rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    App.download ? App.download('肖题拾光-题库模板.csv', csv, 'text/csv;charset=utf-8') : (function () {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = '肖题拾光-题库模板.csv'; a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    })();
    App.toast('模板已下载，可用 Excel 打开填写');
  };

  function baseName(name) {
    return String(name || 'OCR 导入').replace(/\.[^.]+$/, '');
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + ' 秒';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ' 分' + (s ? ' ' + s + ' 秒' : '');
  }

  function downloadText(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }

  function openOcrDialog(file, numPages) {
    numPages = Math.max(1, numPages || 1);
    App.openModal(
      '<h3>这个 PDF 没有文字层</h3>' +
      '<p class="modal-sub">它看起来是扫描件或图片版。可以用本机 OCR 识别文字后导入，文件不会上传到网络。</p>' +
      '<div class="ocr-range">' +
      '<div class="ocr-range-title">识别页码范围</div>' +
      '<div class="ocr-range-row">' +
      '<input id="ocr-from" class="ocr-num" type="number" min="1" max="' + numPages + '" value="1">' +
      '<span>到</span>' +
      '<input id="ocr-to" class="ocr-num" type="number" min="1" max="' + numPages + '" value="' + numPages + '">' +
      '<span>页</span>' +
      '</div>' +
      '<div class="muted" style="font-size:12px;margin-top:6px">共 ' + numPages + ' 页。页数越多耗时越长，建议先用前 3 页确认识别效果。</div>' +
      '</div>' +
      '<div class="import-note" style="margin-top:12px"><svg class="ico"><use href="#i-info"></use></svg><div><b>速度参考：</b>电脑端约 4–8 秒/页，200 页约 15–30 分钟。识别在本机后台进行，期间可以取消。</div></div>' +
      '<div class="modal-actions">' +
      '<button class="btn ghost" data-close>取消</button>' +
      '<button class="btn ghost" id="ocr-try">先试前 3 页</button>' +
      '<button class="btn primary" id="ocr-start">开始识别</button>' +
      '</div>'
    );

    function start(from, to) {
      if (!from || !to || from < 1 || to > numPages || from > to) {
        return App.toast('请输入有效的页码范围');
      }
      runOcr(file, from, to, numPages);
    }

    document.getElementById('ocr-start').addEventListener('click', function () {
      start(
        parseInt(document.getElementById('ocr-from').value, 10),
        parseInt(document.getElementById('ocr-to').value, 10)
      );
    });
    document.getElementById('ocr-try').addEventListener('click', function () {
      start(1, Math.min(3, numPages));
    });
  }

  async function runOcr(file, from, to, numPages) {
    App.closeModal();
    const OCR = window.XS.ocr;
    if (!OCR) return App.toast('OCR 组件未加载，请刷新页面后重试', 4000);

    let cancelled = false;
    App.showLoading('正在准备 OCR…', true, {
      cancelText: '取消识别',
      onCancel: function () {
        cancelled = true;
        OCR.cancel();
      }
    });

    try {
      const pages = await OCR.recognizePdf(file, { from: from, to: to, lang: 'chi_sim' }, function (p) {
        if (!p) return;
        if (p.phase === 'load') {
          App.setLoading(p.text || '正在加载 OCR 引擎…', p.percent || 4);
        } else if (p.phase === 'ocr') {
          const detail = p.cached ? '使用上次识别缓存' : (p.eta ? '约剩 ' + fmtDuration(p.eta) : '');
          App.setLoading('正在识别第 ' + p.current + ' / ' + p.total + ' 页', p.percent, detail);
        }
      });

      if (cancelled) {
        const err = new Error('已取消 OCR');
        err.code = 'OCR_CANCELLED';
        throw err;
      }

      App.setLoading('正在整理题目…', 99, '');
      const result = OCR.parsePages(pages, baseName(file.name));
      result.fileName = file.name;
      pending = { result: result };
      App.hideLoading();
      App.render();
      window.scrollTo(0, 0);
      App.toast('OCR 完成，识别出 ' + result.questions.length + ' 道题，请核对后导入');
    } catch (e) {
      App.hideLoading();
      if ((e && e.code === 'OCR_CANCELLED') || cancelled) {
        App.toast('已取消 OCR');
        return;
      }
      const noQuestions = e && e.code === 'OCR_NO_QUESTIONS';
      App.openModal(
        '<div class="sheet-grab"></div><h3>' + (noQuestions ? '没有解析出题目' : 'OCR 识别失败') + '</h3>' +
        '<p class="modal-sub">' + esc(e && e.message ? e.message : '未知错误') + '</p>' +
        '<div class="import-note" style="margin-top:0"><svg class="ico"><use href="#i-info"></use></svg><div>可以缩小页码范围重试，或导出识别文字，校对后使用「粘贴文本导入」。</div></div>' +
        '<div class="modal-actions">' +
        '<button class="btn ghost" data-close>知道了</button>' +
        (e && e.rawText ? '<button class="btn primary" id="ocr-save-text">导出识别文字</button>' : '') +
        '</div>'
      );
      const btn = document.getElementById('ocr-save-text');
      if (btn) {
        btn.addEventListener('click', function () {
          downloadText(baseName(file.name) + '-OCR识别文字.txt', e.rawText);
          App.closeModal();
        });
      }
    }
  }

  A.downloadOcrText = function () {
    if (!pending || !pending.result || !pending.result.rawText) {
      return App.toast('没有可导出的识别文字');
    }
    downloadText((pending.result.name || 'OCR') + '-识别文字.txt', pending.result.rawText);
  };

  async function handleFile(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!isSupportedFile(file)) {
      App.toast('不支持的文件类型：.' + (ext || '未知'));
      return;
    }
    App.showLoading('正在读取「' + file.name + '」…', true);
    try {
      const result = await P.parseFile(file, function (prog) {
        if (prog.phase === 'pdf') {
          const percent = prog.total ? Math.round((prog.current / prog.total) * 100) : 0;
          App.setLoading('正在读取 PDF 第 ' + prog.current + ' / ' + prog.total + ' 页…', percent);
        } else if (prog.phase === 'xlsx') {
          App.setLoading('正在读取工作表 ' + prog.current + ' / ' + prog.total + '…', 40);
        }
      });
      pending = { result: result };
      App.hideLoading();
      App.render();
      window.scrollTo(0, 0);
      App.toast('已解析 ' + result.questions.length + ' 道题，请确认');
    } catch (e) {
      App.hideLoading();
      if (e && e.code === 'PDF_NO_TEXT') {
        openOcrDialog(file, e.numPages || 1);
        return;
      }
      App.openModal(
        '<div class="sheet-grab"></div><h3>导入失败</h3>' +
        '<p class="modal-sub">' + esc(e.message || '未知错误') + '</p>' +
        '<div class="import-note" style="margin-top:0"><svg class="ico"><use href="#i-info"></use></svg><div>可以先点击「格式说明」查看推荐格式，或把题库整理成 Excel 再导入。</div></div>' +
        '<div class="modal-actions"><button class="btn ghost" data-act="formatHelp">格式说明</button><button class="btn primary" data-close>知道了</button></div>'
      );
    }
  }

  const fileInput = document.getElementById('file-input');
  fileInput.addEventListener('change', function () {
    if (this.files && this.files[0]) handleFile(this.files[0]);
  });

  const batchInput = document.getElementById('batch-file-input');
  if (batchInput) {
    batchInput.addEventListener('change', function () {
      if (this.files && this.files.length) {
        handleBatchFiles(Array.from(this.files), batchFolderId);
      }
    });
  }
  // 供批量导入流程和测试调用
  App.batchImportFiles = handleBatchFiles;

  document.addEventListener('dragover', function (e) {
    const dz = e.target.closest && e.target.closest('.dropzone');
    if (dz) { e.preventDefault(); dz.classList.add('drag'); }
  });
  document.addEventListener('dragleave', function (e) {
    const dz = e.target.closest && e.target.closest('.dropzone');
    if (dz) dz.classList.remove('drag');
  });
  document.addEventListener('drop', function (e) {
    const dz = e.target.closest && e.target.closest('.dropzone');
    if (!dz) return;
    e.preventDefault();
    dz.classList.remove('drag');
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 1) {
      openBatchDialog(files);
    } else if (files[0]) {
      handleFile(files[0]);
    }
  });

  // 阻止误拖拽导致浏览器直接打开文件
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    if (!e.target.closest || !e.target.closest('.dropzone')) e.preventDefault();
  });
})();
