/* 肖题拾光 - 题库解析引擎（Word / Excel 全格式 / pdf / csv / txt / json） */
(function (global) {
  'use strict';

  const XS = global.XS = global.XS || {};

  const TYPE_NAMES = {
    single: '单选题',
    multiple: '多选题',
    judge: '判断题',
    fill: '填空题',
    short: '简答题'
  };

  /* ========================= 基础工具 ========================= */

  function str(v) { return v == null ? '' : String(v); }

  function cleanText(s) {
    s = str(s).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    s = s.replace(/[ \t]{2,}/g, ' ');
    s = s.replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '$1');
    s = s.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n');
    return s.trim();
  }

  function cleanStem(s) {
    s = cleanText(s);
    s = s.replace(/^\s*[.．、:：,，;；\-—]+\s*/, '');
    s = s.replace(/[（(]\s*[）)]/g, '（ ）');
    return s.trim();
  }

  function normLine(s) {
    return str(s)
      .replace(/\u00a0/g, ' ')
      .replace(/[Ａ-Ｈａ-ｈ]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/\s+$/, '');
  }

  function mapType(name) {
    const t = str(name);
    if (/多选|多项|multiple|multi/i.test(t)) return 'multiple';
    if (/判断|judge|true\s*\/?\s*false/i.test(t)) return 'judge';
    if (/填空|fill|blank/i.test(t)) return 'fill';
    if (/简答|问答|short|essay/i.test(t)) return 'short';
    return 'single';
  }

  function isJudgeOptions(options) {
    if (options.length !== 2) return false;
    return options.every(function (o) {
      return /^(正确|错误|对|错|是|否|√|×|✓|✗|T|F|TRUE|FALSE)$/i.test(str(o.text).trim());
    });
  }

  function unique(arr) { return Array.from(new Set(arr)); }

  /* ========================= ZIP 解包（Office 文件） ========================= */

  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let eocd = -1;
    const start = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= start; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('文件不是有效的 Office 文档（ZIP 结构缺失）');
    const count = dv.getUint16(eocd + 10, true);
    let offset = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(offset, true) !== 0x02014b50) break;
      const method = dv.getUint16(offset + 10, true);
      const compSize = dv.getUint32(offset + 20, true);
      const nameLen = dv.getUint16(offset + 28, true);
      const extraLen = dv.getUint16(offset + 30, true);
      const commentLen = dv.getUint16(offset + 32, true);
      const localOffset = dv.getUint32(offset + 42, true);
      const name = new TextDecoder('utf-8').decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      entries.set(name, { method: method, compSize: compSize, localOffset: localOffset });
      offset += 46 + nameLen + extraLen + commentLen;
    }

    async function read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const lh = entry.localOffset;
      const nameLen = dv.getUint16(lh + 26, true);
      const extraLen = dv.getUint16(lh + 28, true);
      const dataStart = lh + 30 + nameLen + extraLen;
      const comp = bytes.subarray(dataStart, dataStart + entry.compSize);
      if (entry.method === 0) return comp;
      if (entry.method !== 8) throw new Error('不支持的压缩方式');
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('当前浏览器不支持解压 Office 文件，请使用新版 Chrome / Edge / Safari');
      }
      const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    async function readText(name) {
      const data = await read(name);
      if (!data) return null;
      return new TextDecoder('utf-8').decode(data);
    }

    return { entries: entries, read: read, readText: readText };
  }

  /* ========================= XLSX ========================= */

  function colIndex(ref) {
    const m = str(ref).match(/^([A-Z]+)/i);
    if (!m) return 0;
    let n = 0;
    const s = m[1].toUpperCase();
    for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const list = [];
    const sis = doc.getElementsByTagName('si');
    for (let i = 0; i < sis.length; i++) {
      const si = sis[i];
      let out = '';
      for (let j = 0; j < si.childNodes.length; j++) {
        const node = si.childNodes[j];
        if (node.nodeType !== 1) continue;
        const tag = node.localName;
        if (tag === 't') out += node.textContent;
        else if (tag === 'r') {
          const ts = node.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) out += ts[k].textContent;
        }
      }
      list.push(out);
    }
    return list;
  }

  function parseSheetXml(xml, shared) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Excel 表格内容解析失败');
    const rows = [];
    const rowNodes = doc.getElementsByTagName('row');
    for (let i = 0; i < rowNodes.length; i++) {
      const rowNode = rowNodes[i];
      const row = [];
      const cells = rowNode.getElementsByTagName('c');
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const idx = colIndex(c.getAttribute('r'));
        const type = c.getAttribute('t');
        let value = '';
        if (type === 'inlineStr') {
          const ts = c.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) value += ts[k].textContent;
        } else if (type === 's') {
          const v = c.getElementsByTagName('v')[0];
          value = v ? (shared[Number(v.textContent)] || '') : '';
        } else if (type === 'b') {
          const v = c.getElementsByTagName('v')[0];
          value = v && v.textContent === '1' ? 'TRUE' : 'FALSE';
        } else {
          const v = c.getElementsByTagName('v')[0];
          if (v) value = v.textContent;
          else {
            const ts = c.getElementsByTagName('t');
            for (let k = 0; k < ts.length; k++) value += ts[k].textContent;
          }
        }
        row[idx] = str(value);
      }
      rows.push(row);
    }
    return rows;
  }

  async function readXlsx(buffer, onProgress) {
    const zip = await unzip(buffer);
    const sharedXml = await zip.readText('xl/sharedStrings.xml');
    const shared = parseSharedStrings(sharedXml);
    const wbXml = await zip.readText('xl/workbook.xml');
    const relXml = await zip.readText('xl/_rels/workbook.xml.rels');

    let sheetPaths = [];
    if (wbXml && relXml) {
      const rels = {};
      const relDoc = new DOMParser().parseFromString(relXml, 'application/xml');
      const relNodes = relDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < relNodes.length; i++) {
        rels[relNodes[i].getAttribute('Id')] = relNodes[i].getAttribute('Target');
      }
      const wbDoc = new DOMParser().parseFromString(wbXml, 'application/xml');
      const sheets = wbDoc.getElementsByTagName('sheet');
      for (let i = 0; i < sheets.length; i++) {
        const rid = sheets[i].getAttribute('r:id') || sheets[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        let target = rels[rid] || '';
        if (target) {
          target = target.replace(/^\/?xl\//, '').replace(/^\.\//, '');
          sheetPaths.push('xl/' + target);
        }
      }
    }
    if (!sheetPaths.length) {
      const names = (zip.entries && typeof zip.entries.keys === 'function')
        ? Array.from(zip.entries.keys())
        : Object.keys(zip.entries || {});
      sheetPaths = names.filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort();
    }

    const allRows = [];
    for (let i = 0; i < sheetPaths.length; i++) {
      if (onProgress) onProgress({ phase: 'xlsx', current: i + 1, total: sheetPaths.length });
      const xml = await zip.readText(sheetPaths[i]);
      if (!xml) continue;
      const rows = parseSheetXml(xml, shared);
      if (rows.length) allRows.push(rows);
    }
    // 合并所有工作表；表头在 parseRows 中识别
    let merged = [];
    allRows.forEach(function (rows) { merged = merged.concat(rows); });
    return merged;
  }

  /* ========================= DOCX ========================= */

  function paragraphText(p) {
    let out = '';
    const walk = function (node) {
      for (let i = 0; i < node.childNodes.length; i++) {
        const n = node.childNodes[i];
        if (n.nodeType === 3) { out += n.nodeValue; continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.localName;
        if (tag === 't') out += n.textContent;
        else if (tag === 'tab') out += '\t';
        else if (tag === 'br' || tag === 'cr') out += '\n';
        else if (tag === 'fldData' || tag === 'instrText' || tag === 'delText' || tag === 'drawing' || tag === 'pict' || tag === 'object') continue;
        else walk(n);
      }
    };
    walk(p);
    return out;
  }

  async function readDocx(buffer) {
    const zip = await unzip(buffer);
    const xml = await zip.readText('word/document.xml');
    if (!xml) throw new Error('Word 文档内容缺失');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Word 文档解析失败');
    const body = doc.getElementsByTagNameNS('*', 'body')[0];
    const lines = [];
    const rows = [];
    const walk = function (node) {
      for (let i = 0; i < node.childNodes.length; i++) {
        const n = node.childNodes[i];
        if (n.nodeType !== 1) continue;
        const tag = n.localName;
        if (tag === 'p') {
          const t = paragraphText(n);
          if (t.trim()) lines.push(t);
        } else if (tag === 'tbl') {
          const trs = n.getElementsByTagNameNS('*', 'tr');
          for (let r = 0; r < trs.length; r++) {
            const tcs = trs[r].getElementsByTagNameNS('*', 'tc');
            const row = [];
            for (let c = 0; c < tcs.length; c++) {
              const ps = tcs[c].getElementsByTagNameNS('*', 'p');
              const texts = [];
              for (let k = 0; k < ps.length; k++) {
                const t = paragraphText(ps[k]).trim();
                if (t) texts.push(t);
              }
              row.push(texts.join('\n'));
            }
            rows.push(row);
          }
        } else {
          walk(n);
        }
      }
    };
    if (body) walk(body);
    return { text: lines.join('\n'), rows: rows };
  }

  /* ========================= PDF ========================= */

  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[data-src="' + src + '"]');
      if (existing) { existing.addEventListener('load', resolve); existing.addEventListener('error', reject); return; }
      const s = document.createElement('script');
      s.src = src;
      s.dataset.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('PDF 解析组件加载失败')); };
      document.head.appendChild(s);
    });
  }

  function groupPdfLines(items) {
    const rows = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.str || !it.str.trim()) continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const x = tr[4];
      const y = tr[5];
      const h = Math.abs(tr[3]) || it.height || 10;
      let row = null;
      for (let r = rows.length - 1; r >= 0 && r >= rows.length - 4; r--) {
        if (Math.abs(rows[r].y - y) <= Math.max(2, h * 0.45)) { row = rows[r]; break; }
      }
      if (!row) { row = { y: y, items: [] }; rows.push(row); }
      row.items.push({ x: x, w: it.width || 0, str: it.str, h: h });
    }
    rows.sort(function (a, b) { return b.y - a.y; });
    const lines = [];
    rows.forEach(function (row) {
      row.items.sort(function (a, b) { return a.x - b.x; });
      let line = '';
      let prev = null;
      row.items.forEach(function (it) {
        if (prev) {
          const gap = it.x - (prev.x + prev.w);
          if (gap > Math.max(6, it.h * 0.55) && line && !/\s$/.test(line)) line += ' ';
        }
        line += it.str;
        prev = it;
      });
      line = line.replace(/\s+$/, '');
      if (line.trim()) lines.push(line);
    });
    return lines;
  }

  async function readPdf(file, onProgress) {
    if (!global.pdfjsLib) {
      await loadScriptOnce('vendor/pdf.min.js');
      if (!global.pdfjsLib) throw new Error('PDF 解析组件不可用');
    }
    if (!global.pdfjsWorker) {
      try { await loadScriptOnce('vendor/pdf.worker.min.js'); } catch (e) { /* 主线程模式兜底 */ }
    }
    const buffer = await file.arrayBuffer();
    const base = new URL('./', location.href).href;
    const task = global.pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: base + 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'vendor/standard_fonts/',
      useSystemFonts: true
    });
    const pdf = await task.promise;
    const numPages = pdf.numPages;
    const pages = [];
    for (let p = 1; p <= numPages; p++) {
      if (onProgress) onProgress({ phase: 'pdf', current: p, total: numPages });
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines = groupPdfLines(content.items || []);
      pages.push(lines);
      await new Promise(function (r) { setTimeout(r, 0); });
      page.cleanup();
    }
    await pdf.destroy();

    // 去掉页眉页脚（在多页顶部/底部重复出现的短行）与页码
    const freq = new Map();
    pages.forEach(function (lines) {
      const seen = new Set();
      const edge = lines.slice(0, 2).concat(lines.slice(-2));
      edge.forEach(function (l) {
        const key = l.replace(/\s/g, '');
        if (!key || key.length > 40 || seen.has(key)) return;
        // 只把“像页眉页脚”的行纳入统计，避免误删重复的答案/选项/题号
        if (/答案|解析|^[A-H][.．、]|^\d{1,4}[.．、]/.test(l)) return;
        seen.add(key);
        freq.set(key, (freq.get(key) || 0) + 1);
      });
    });
    const threshold = Math.max(3, Math.floor(pages.length * 0.6));
    const out = [];
    pages.forEach(function (lines) {
      lines.forEach(function (l, idx) {
        const key = l.replace(/\s/g, '');
        if (/^第?\s*\d+\s*页(?:\s*[\/／]\s*共?\s*\d+\s*页)?$/.test(key)) return;
        if (/^page\s*\d+(?:\s*[\/／]\s*\d+)?$/i.test(key)) return;
        const atEdge = idx < 2 || idx >= lines.length - 2;
        if (pages.length >= 4 && atEdge && (freq.get(key) || 0) >= threshold) return;
        out.push(l);
      });
      out.push('');
    });
    const text = out.join('\n');
    const chars = text.replace(/\s/g, '').length;
    return { text: text, chars: chars, numPages: numPages, hasText: chars >= 30 };
  }

  /* ========================= CSV / 文本编码 ========================= */

  function decodeBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(buffer);
    }
    // UTF-16（记事本另存为 Unicode / 部分旧版 Office 导出的 TXT）
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      return new TextDecoder('utf-16le').decode(buffer);
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      return new TextDecoder('utf-16be').decode(buffer);
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (e) {
      try { return new TextDecoder('gbk').decode(buffer); }
      catch (e2) { return new TextDecoder('utf-8').decode(buffer); }
    }
  }

  function parseDelimited(text) {
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const firstLine = text.split('\n')[0] || '';
    const seps = ['\t', ',', ';', '|'];
    let sep = ',';
    let best = 0;
    seps.forEach(function (s) {
      const n = firstLine.split(s).length - 1;
      if (n > best) { best = n; sep = s; }
    });
    const rows = [];
    let row = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; }
          else quoted = false;
        } else cur += ch;
      } else if (ch === '"' && cur === '') {
        quoted = true;
      } else if (ch === sep) {
        row.push(cur); cur = '';
      } else if (ch === '\n') {
        row.push(cur); cur = '';
        if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
        row = [];
      } else {
        cur += ch;
      }
    }
    row.push(cur);
    if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
    return rows;
  }

  /* ========================= 题目构建 ========================= */

  const EXP_RE = /^\s*(?:(?:[（(【\[]\s*(?:(?:答案)?(?:解析|详解)|试题解析|题目解析|分析)\s*[）)】\]])\s*[:：]?|(?:(?:答案)?(?:解析|详解)|试题解析|题目解析|分析)\s*[:：])\s*/;
  const ANS_RE = /^\s*(?:(?:[（(【\[]\s*(?:(?:正确|参考|标准)?答案|答|answer|ans|key)\s*(?:是|为)?\s*[）)】\]])\s*[:：=]?\s*|(?:正确|参考|标准)?答案\s*(?:是|为)?\s*[:：=]?\s*|(?:答|answer|ans|key)\s*(?:(?:is|are)\b|[:：=])\s*)/i;
  const CHOICE_RE = /^\s*(?:故|应|所以|因此|正确)?选\s*[:：]?\s*([A-Ha-h]{1,8}|对|错|正确|错误|√|✓|✔|×|✗|✘)\s*[。.；;，,]?\s*$/;
  const OPT_RE = /^\s*(?:[（(]\s*([A-Ha-h])\s*[）)]|([A-Ha-h])\s*[.．、:：)）,，]|([A-Ha-h])(?=[\u4e00-\u9fff“”"'「『《]))\s*/;

  const SEP_CLASS_RE = /^[\s，,；;。、）)】\]（(【\[]/;

  function scanOptionMarkers(text) {
    // 支持 A. / A、 / A) / (A) / 【A】，以及 “A上海 B北京” 这种没有分隔符的紧凑写法
    const re = /(?:^|[\s，,；;。、）)】\]])(?:[（(]\s*([A-Ha-h])\s*[）)]|([A-Ha-h])\s*[.．、:：)）,，]|([A-Ha-h])(?=[\u4e00-\u9fff“”"'「『《]))\s*/g;
    const marks = [];
    let m;
    while ((m = re.exec(text))) {
      const key = (m[1] || m[2] || m[3] || '').toUpperCase();
      if (!key) continue;
      const sep = SEP_CLASS_RE.test(m[0]) ? 1 : 0;
      const letterOffset = m[0].indexOf(key, sep);
      marks.push({
        key: key,
        letterPos: m.index + Math.max(sep, letterOffset),
        textStart: re.lastIndex
      });
    }
    return marks;
  }

  function isSequentialFromA(marks) {
    if (!marks.length || marks[0].key !== 'A') return false;
    for (let i = 0; i < marks.length; i++) {
      if (marks[i].key !== String.fromCharCode(65 + i)) return false;
    }
    return true;
  }

  // 从一行文本里拆出 “答案：B”“正确答案是 A”“【答案】对” 之类的片段
  function splitAnswerSegment(text) {
    const s = str(text);
    const re = /(?:^|[\s，,；;。、）)】\]（(【\[])((?:[（(【\[]\s*)?(?:(?:正确|参考|标准)?答案|answer|ans|key)\s*(?:是|为)?\s*(?:[）)】\]]\s*)?(?:[是为：:=]|is\b|are\b)?\s*)([\s\S]*)$/i;
    const m = re.exec(s);
    if (!m) return null;
    const lead = /^[\s，,；;。、）)】\]（(【\[]/.test(m[0]) ? 1 : 0;
    const markerStart = m.index + lead;
    if (markerStart < 2) return null;
    const stem = s.slice(0, markerStart).replace(/[\s（(【\[]+$/, '').trim();
    if (!stem) return null;
    let rest = (m[2] || '').replace(/^[\s）)】\]]+/, '').trim();
    let explanation = '';
    const em = rest.match(/[\s，,；;。、]*((?:答案)?(?:解析|详解|分析)\s*[:：]\s*[\s\S]*)$/);
    if (em) {
      explanation = em[1].replace(/^(?:答案)?(?:解析|详解|分析)\s*[:：]\s*/, '').trim();
      rest = rest.slice(0, em.index).trim();
    }
    rest = rest.replace(/[\s。；;，,]+$/, '').trim();
    if (!rest) return null;
    // 太像题干的内容（很长且带问号）不当作答案
    if (rest.length > 80 || (/[？?]/.test(rest) && rest.length > 12)) return null;
    return { stem: stem, answer: rest, rest: '', explanation: explanation };
  }

  // 题干末尾括号里直接写答案：题干（B）、题干【√】、题干(正确)
  function splitParenAnswer(text) {
    const t = str(text).trim();
    const m = /^([\s\S]{2,})[\s]*[（(【\[]\s*((?:正确|错误|对|错|是|否|√|✓|✔|×|✗|✘|[A-Ha-h](?:\s*[,，、/和及]?\s*[A-Ha-h]){0,7}))\s*[）)】\]]\s*$/.exec(t);
    if (!m) return null;
    const stem = m[1].trim();
    if (!stem || /[（(【\[]\s*$/.test(stem)) return null;
    if (/[（(]\s*[）)]/.test(stem)) return null;
    return { stem: stem, answer: m[2].replace(/\s/g, ''), rest: '', explanation: '' };
  }

  function marksToOptions(text) {
    const marks = scanOptionMarkers(text);
    const out = [];
    for (let i = 0; i < marks.length; i++) {
      const end = i + 1 < marks.length ? marks[i + 1].letterPos : text.length;
      let t = text.slice(marks[i].textStart, end).trim();
      t = t.replace(/[\s，,；;。]+$/, '');
      out.push({ key: marks[i].key, text: t });
    }
    return out;
  }

  function normalizeOptions(raw) {
    let list = raw;
    if (typeof list === 'string') list = marksToOptions(list);
    if (!Array.isArray(list)) list = [];
    const out = [];

    function pushOption(key, text) {
      text = cleanText(text);
      if (!text) return;
      const exist = out.find(function (o) { return o.key === key; });
      if (exist) exist.text = cleanText(exist.text + ' ' + text);
      else out.push({ key: key, text: text });
    }

    list.forEach(function (item, index) {
      let key = '';
      let text = '';
      if (Array.isArray(item)) { key = str(item[0]); text = str(item[1]); }
      else if (item && typeof item === 'object') { key = str(item.key || item.label || item.letter); text = str(item.text || item.value || item.content); }
      else { text = str(item); }

      text = text.trim();
      if (!text) return;
      if (!key) {
        const m = text.match(/^\s*([A-H])\s*[.．、:：)）]\s*/i);
        if (m) { key = m[1].toUpperCase(); text = text.slice(m[0].length); }
      }
      if (!key) key = String.fromCharCode(65 + index);

      const marks = scanOptionMarkers(text);
      if (marks.length >= 2 && marks[0].letterPos === 0) {
        marksToOptions(text).forEach(function (o) { pushOption(o.key, o.text); });
        return;
      }
      pushOption(key.toUpperCase(), text);
    });

    out.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    return out;
  }

  function parseAnswerRaw(raw, options) {
    let t = cleanText(raw);
    t = t.replace(/^[（(【\[]?\s*(?:正确|参考|标准)?答案\s*(?:是|为)?\s*[）)】\]]?\s*[:：=]?\s*/, '').trim();
    t = t.replace(/^[：:]\s*/, '');
    if (!t) return { letters: [], text: '', yesno: null };

    const compact = t.replace(/\s/g, '');
    const exact = options.find(function (o) { return o.text && o.text.replace(/\s/g, '') === compact; });
    if (exact) return { letters: [exact.key], text: t, yesno: null };

    const jt = t.replace(/[\s。．.、，,；;]+$/g, '');
    if (/^(对|正确|是|√|✓|✔|T|TRUE|YES)$/i.test(jt)) return { letters: [], text: t, yesno: 'yes' };
    if (/^(错|错误|否|×|✗|✘|F|FALSE|NO)$/i.test(jt)) return { letters: [], text: t, yesno: 'no' };

    const letters = unique((t.toUpperCase().match(/[A-H]/g) || []));
    if (letters.length) return { letters: letters, text: t, yesno: null };

    if (/^[1-8]$/.test(t)) return { letters: [String.fromCharCode(64 + Number(t))], text: t, yesno: null };

    const pref = t.match(/^([A-H])\s*[.．、:：)）]/i);
    if (pref) return { letters: [pref[1].toUpperCase()], text: t, yesno: null };

    if (options.length) {
      const hit = options.find(function (o) {
        const ot = o.text.replace(/\s/g, '');
        return ot && (ot.includes(compact) || (compact.length >= 2 && compact.includes(ot)));
      });
      if (hit) return { letters: [hit.key], text: t, yesno: null };
    }
    return { letters: [], text: t, yesno: null };
  }

  function findJudgeKey(options, yesno) {
    const yes = options.find(function (o) { return /^(正确|对|是|√|✓|✔)$/i.test(o.text.trim()); });
    const no = options.find(function (o) { return /^(错误|错|否|×|✗|✘)$/i.test(o.text.trim()); });
    if (yesno === 'yes') return yes ? yes.key : (options[0] ? options[0].key : 'A');
    return no ? no.key : (options[1] ? options[1].key : 'B');
  }

  // “答案”只有对/错含义的填空题，通常是导入时题型标记错了，统一修成判断题
  function judgeAnswerType(text) {
    const t = str(text).trim().replace(/[\s。．.、，,；;]+$/g, '');
    if (/^(对|正确|是|√|✓|✔|T|TRUE|YES)$/i.test(t)) return 'yes';
    if (/^(错|错误|否|×|✗|✘|F|FALSE|NO)$/i.test(t)) return 'no';
    return '';
  }

  function repairJudgeQuestions(questions) {
    let fixed = 0;
    (questions || []).forEach(function (q) {
      if (!q || (q.type !== 'fill' && q.type !== 'short')) return;
      if ((q.options || []).length) return;
      // 题干里有明显空格/括号填空标记的，保留填空题，避免误改
      if (/_{2,}|（\s*）|\(\s*\)|【\s*】/.test(str(q.stem || ''))) return;
      const yn = judgeAnswerType(q.answerText);
      if (!yn) return;
      q.type = 'judge';
      q.options = [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }];
      q.answer = [yn === 'yes' ? 'A' : 'B'];
      q.answerText = '';
      fixed++;
    });
    return fixed;
  }

  function splitInlineAnswer(text) {
    return splitAnswerSegment(text) || splitParenAnswer(text);
  }

  // 从题干里拆出内联选项（A.xx B.yy ...），兼容选项和答案写在同一行
  function splitStemOptions(stem) {
    const marks = scanOptionMarkers(str(stem));
    if (marks.length < 2 || marks[0].letterPos <= 0) return null;
    if (!isSequentialFromA(marks)) return null;
    const before = str(stem).slice(0, marks[0].letterPos).trim();
    if (!before) return null;
    const options = marksToOptions(str(stem).slice(marks[0].letterPos));
    if (options.length < 2) return null;
    if (options.some(function (o) { return !o.text; })) return null;
    return { stem: before, options: options };
  }

  function buildQuestion(item) {
    let stem = cleanStem(item.stem || '');
    stem = stem.replace(/^[【\[（(]\s*(?:单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*[】\]）)]\s*[:：]?\s*/, '');
    stem = stem.replace(/^(?:单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*[:：]\s*/, '');
    let explanation = cleanText(item.explanation || '');
    let answerRaw = item.answerRaw == null ? '' : item.answerRaw;

    // 题干末尾直接写了“答案：A” / “正确答案是B” / “（C）”，无论是否另有答案列都从题干中剥离
    const inline = splitInlineAnswer(stem);
    if (inline) {
      stem = inline.stem;
      if (!str(answerRaw).trim()) answerRaw = inline.answer;
      if (!explanation && inline.explanation) explanation = inline.explanation;
    }

    let options = normalizeOptions(item.optionsRaw || []);
    const stemOpts = splitStemOptions(stem);
    if (stemOpts) {
      stem = stemOpts.stem;
      stemOpts.options.forEach(function (o) {
        if (!options.some(function (x) { return x.key === o.key; })) options.push(o);
      });
      options.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    }
    let ans = parseAnswerRaw(answerRaw, options);

    // 有些 Word/PDF 题目只有个别选项带 A/B/C/D 标记，其余选项是纯文本行；
    // 答案字母能反推缺哪几个选项时，把题干末尾的短行补成选项。
    if (options.length && options.length < 4 && ans.letters.length) {
      const used = options.map(function (o) { return o.key; });
      const codes = ans.letters.concat(used).map(function (k) { return k.charCodeAt(0); });
      const maxCode = Math.max.apply(null, codes);
      const missing = [];
      for (let c = 65; c <= maxCode; c++) {
        const k = String.fromCharCode(c);
        if (used.indexOf(k) < 0) missing.push(k);
      }
      const stemLines = stem.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      if (missing.length && stemLines.length >= missing.length + 1) {
        const cand = stemLines.slice(-missing.length);
        const ok = cand.every(function (s) {
          return s.length > 0 && s.length <= 40 && !/[。？?!！；;]\s*$/.test(s);
        });
        if (ok) {
          stem = stemLines.slice(0, -missing.length).join('\n').trim();
          missing.forEach(function (k, i) { options.push({ key: k, text: cand[i] }); });
          options.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
          ans = parseAnswerRaw(answerRaw, options);
        }
      }
    }
    explanation = explanation.replace(/^(?:【?\s*(?:答案)?解析\s*】?|试题解析|题目解析|分析)\s*[:：]\s*/, '');
    let type = item.typeHint || '';

    const judgeByOptions = isJudgeOptions(options);

    // 题型列标的“填空题”，但答案只有对/错，按判断题处理
    if (!options.length && (type === 'fill' || type === 'short') && ans.yesno &&
        !/_{2,}|（\s*）|\(\s*\)|【\s*】/.test(stem)) type = 'judge';

    // 章节题型与实际内容冲突时以内容为准（常见于“判断题”标题后紧跟选择题）
    if (type === 'judge' && !judgeByOptions && !(options.length === 0 && ans.yesno)) type = '';
    if ((type === 'fill' || type === 'short') && options.length >= 2) type = '';
    if ((type === 'single' || type === 'multiple') && options.length === 0 && ans.yesno) type = 'judge';
    if (type === 'single' && ans.letters.length > 1) type = 'multiple';

    if (!type) {
      if (judgeByOptions || (options.length === 0 && ans.yesno)) type = 'judge';
      else if (ans.letters.length > 1) type = 'multiple';
      else if (options.length >= 2) type = 'single';
      else if (ans.yesno) type = 'judge';
      else type = 'fill';
    }

    if (type === 'judge') {
      if (!options.length) {
        options = [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }];
      }
      if (ans.yesno) {
        ans.letters = [findJudgeKey(options, ans.yesno)];
      } else if (!ans.letters.length && ans.text) {
        const byText = options.find(function (o) {
          return /^(正确|对|是)$/.test(o.text) && /^(对|正确|是|√)$/.test(ans.text) ||
            /^(错误|错|否)$/.test(o.text) && /^(错|错误|否|×)$/.test(ans.text);
        });
        if (byText) ans.letters = [byText.key];
      }
    }

    if (!stem) return { skip: '缺少题干' };

    if (type === 'fill' || type === 'short') {
      const answerText = ans.text || '';
      if (!answerText) return { skip: '缺少答案' };
      return {
        ok: true,
        q: {
          stem: stem,
          type: type,
          options: [],
          answer: [],
          answerText: answerText,
          explanation: explanation
        }
      };
    }

    if (options.length < 2 && type !== 'judge') return { skip: '选项不足' };
    if (!ans.letters.length) return { skip: '缺少答案' };

    const validKeys = options.map(function (o) { return o.key; });
    ans.letters = unique(ans.letters.filter(function (k) { return validKeys.indexOf(k) >= 0; }));
    if (!ans.letters.length) return { skip: '答案与选项不匹配' };

    if (type === 'judge') {
      if (options.length !== 2) return { skip: '判断题选项异常' };
      if (ans.letters.length !== 1) ans.letters = [ans.letters[0]];
    } else if (ans.letters.length > 1) {
      type = 'multiple';
    } else if (type === 'multiple') {
      // 保留多选，即使只有一个答案
    } else if (type !== 'multiple') {
      type = 'single';
    }

    ans.letters.sort();
    return {
      ok: true,
      q: {
        stem: stem,
        type: type,
        options: options,
        answer: ans.letters,
        answerText: '',
        explanation: explanation
      }
    };
  }

  /* ========================= 文本题目切分 ========================= */

  const TYPE_TOKEN_RE = /^(?:单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)/;
  const QSTART_RE = /^\s*(?:(?:第\s*(\d{1,4})\s*题\s*[.．、:：]?)|(?:(\d{1,4})\s*(?:[、)）]|[.．](?=\D))\s*)|(?:[（(]\s*(\d{1,4})\s*[）)]\s*(?=\D))|(?:Q\s*(\d{1,4})\s*[.．、:：]?\s*)|(?:(?:问|题目|问题|试题)\s*[:：]\s*))\s*/i;

  function sectionType(line) {
    const re = /^\s*(?:(?:[一二三四五六七八九十百]+\s*[、.．])|(?:第[一二三四五六七八九十]+\s*(?:部分|大题)\s*[:：]?)|(?:[（(]\s*[一二三四五六七八九十]+\s*[）)]))\s*[【\[（(]?\s*(单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)/;
    const m = line.match(re);
    if (!m) return null;
    const tail = line.slice(m[0].length).trim();
    if (tail && !/^[:：]?\s*(?:[（(【\[].{0,24}[）)】\]])?\s*$/.test(tail)) return null;
    return mapType(m[1]);
  }

  function matchQStart(line) {
    const m = line.match(QSTART_RE);
    if (!m) return null;
    let rest = line.slice(m[0].length);
    let typeHint = null;
    const tm = rest.match(/^\s*[【\[（(]\s*(单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*[】\]）)]\s*/);
    if (tm) { typeHint = mapType(tm[1]); rest = rest.slice(tm[0].length); }
    return { rest: rest, typeHint: typeHint, num: m[1] || m[2] || m[3] || m[4] || '' };
  }

  // 提取放在最后的答案表，如 “答案：1.A 2.B 3.C”“1.对 2.对”
  function extractAnswerKey(lines) {
    const map = {};
    const kept = [];
    lines.forEach(function (line) {
      const t = line.trim();
      if (!t) { kept.push(line); return; }
      const m = t.match(/^\s*(?:正确|参考|标准)?答案\s*[:：]?\s*([\s\S]+)$/);
      if (m) {
        const rre = /(\d{1,4})\s*[-—~～至]\s*(\d{1,4})\s*[:：]?\s*((?:正确|错误|[A-Ha-h对错√×]){2,})/g;
        let q;
        let ranged = false;
        while ((q = rre.exec(m[1]))) {
          const from = Number(q[1]);
          const tokens = [];
          const tokRe = /(正确|错误|[A-Ha-h对错√×])/g;
          let tk;
          while ((tk = tokRe.exec(q[3]))) tokens.push(tk[1]);
          tokens.forEach(function (ch, i) { if (!((from + i) in map)) map[from + i] = ch; });
          ranged = true;
        }
        if (ranged) return;
        const re = /(\d{1,4})\s*[.．、:：)）]?\s*([A-Ha-h]{1,8}|对|错|正确|错误|√|×)(?=[\s；;，,、]|$)/g;
        const pairs = [];
        let p;
        while ((p = re.exec(m[1]))) pairs.push({ num: Number(p[1]), ans: p[2] });
        if (pairs.length >= 2) {
          pairs.forEach(function (x) { if (!(x.num in map)) map[x.num] = x.ans; });
          return;
        }
      }
      kept.push(line);
    });
    return { lines: kept, map: map };
  }

  function parseLinesBlock(lines, hint) {
    let stemParts = [];
    let expParts = [];
    let ansParts = [];
    let options = [];
    let mode = 'stem';
    let typeHint = hint || '';

    function addOption(key, text) {
      const k = str(key).toUpperCase();
      if (!k) return;
      const exist = options.find(function (o) { return o.key === k; });
      if (exist) exist.text = cleanText(exist.text + ' ' + text);
      else options.push({ key: k, text: cleanText(text) });
    }

    function lastKey() {
      return options.length ? options[options.length - 1].key : '';
    }

    function consumeOptionText(text, modeLetter) {
      const marks = scanOptionMarkers(text);
      if (marks.length && marks[0].letterPos === 0) {
        marksToOptions(text).forEach(function (o) { addOption(o.key, o.text); });
        return true;
      }
      if (marks.length >= 1 && marks[0].letterPos > 0) {
        addOption(modeLetter, text.slice(0, marks[0].letterPos));
        marksToOptions(text.slice(marks[0].letterPos)).forEach(function (o) { addOption(o.key, o.text); });
        return true;
      }
      return false;
    }

    function pushAnswerSegment(seg) {
      if (!seg) return;
      if (seg.answer) ansParts.push(seg.answer);
      mode = 'answer';
      if (seg.explanation) { expParts.push(seg.explanation); mode = 'explain'; }
    }

    function matchSpaceOption(text) {
      const m = str(text).match(/^\s*([A-H])[ \t\u3000]+(.+)$/);
      if (!m) return null;
      return { key: m[1].toUpperCase(), rest: m[2].trim() };
    }

    function hasSpaceOptionSequence(li, key) {
      let expect = key.charCodeAt(0) + 1;
      let found = 0;
      for (let j = li + 1; j < Math.min(lines.length, li + 5); j++) {
        const t = normLine(lines[j]).trim();
        if (!t) continue;
        const mo = matchSpaceOption(t) || (function () {
          const om2 = t.match(OPT_RE);
          return om2 ? { key: (om2[1] || om2[2] || om2[3] || '').toUpperCase(), rest: t.slice(om2[0].length).trim() } : null;
        })();
        if (!mo) break;
        if (mo.key === String.fromCharCode(expect)) { found++; expect++; }
        else break;
      }
      return found >= 1;
    }

    for (let li = 0; li < lines.length; li++) {
      let line = normLine(lines[li]).trim();
      if (!line) continue;

      // 宽松切分出来的块仍可能带着题号，这里统一去掉
      if (!stemParts.length && !options.length && mode === 'stem') {
        const qm = line.match(QSTART_RE);
        if (qm) {
          line = line.slice(qm[0].length).trim();
          const tm = line.match(/^[【\[（(]\s*(单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*[】\]）)]\s*/);
          if (tm) { typeHint = mapType(tm[1]); line = line.slice(tm[0].length).trim(); }
          if (!line) continue;
        }
      }

      // 单独一行的题型标记
      const onlyType = line.match(/^[【\[（(]\s*(单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*[】\]）)]\s*$/);
      if (onlyType) { typeHint = mapType(onlyType[1]); continue; }
      const bareType = line.match(/^(单项选择题|多项选择题|单项选择|多项选择|单选题|多选题|判断题|填空题|简答题|单选|多选|判断|填空|问答)\s*(?:[（(]\s*\d+\s*道?(?:题目|题)?\s*[）)])?\s*[:：]?$/);
      if (bareType) { typeHint = mapType(bareType[1]); continue; }
      const secType = sectionType(line);
      if (secType) { typeHint = secType; continue; }

      // 解析
      if (mode !== 'explain') {
        const em = line.match(EXP_RE);
        if (em) {
          mode = 'explain';
          const rest = line.slice(em[0].length).trim();
          if (rest) expParts.push(rest);
          continue;
        }
      }

      // 答案
      const am = line.match(ANS_RE);
      if (am) {
        mode = 'answer';
        const rest = line.slice(am[0].length).trim();
        if (rest) ansParts.push(rest);
        continue;
      }

      // “故选 B”“应选：A”“所以选 C”
      const cm = line.match(CHOICE_RE);
      if (cm) {
        ansParts.push(cm[1]);
        mode = 'answer';
        continue;
      }

      // 选项后面单独一行只写字母 / （B） / 对错，也当作答案
      const bareAns = line.match(/^[（(【\[]?\s*([A-H](?:\s*[,，、/]?\s*[A-H]){0,7}|对|错|正确|错误|√|✓|✔|×|✗|✘)\s*[）)】\]]?$/);
      if (bareAns && (mode === 'options' || mode === 'answer' || options.length >= 2)) {
        ansParts.push(bareAns[1]);
        mode = 'answer';
        continue;
      }

      // 选项（答案写在选项后面、或答案在前选项在后都可以）
      const om = line.match(OPT_RE);
      if (om && mode !== 'explain') {
        mode = 'options';
        const key = (om[1] || om[2] || om[3] || '').toUpperCase();
        const rest = line.slice(om[0].length).trim();
        if (!rest) { addOption(key, ''); continue; }
        const tail = splitAnswerSegment(rest);
        if (tail) {
          if (tail.stem) { if (!consumeOptionText(tail.stem, key)) addOption(key, tail.stem); }
          else addOption(key, '');
          pushAnswerSegment(tail);
          continue;
        }
        if (!consumeOptionText(rest, key)) addOption(key, rest);
        continue;
      }

      // 没有标点分隔的选项，如 “A 上海 / B 北京”
      const so = matchSpaceOption(line);
      if (so && mode !== 'explain' && (mode === 'options' || mode === 'answer' || (mode === 'stem' && hasSpaceOptionSequence(li, so.key)))) {
        mode = 'options';
        const tail = splitAnswerSegment(so.rest);
        if (tail) {
          if (tail.stem) { if (!consumeOptionText(tail.stem, so.key)) addOption(so.key, tail.stem); }
          else addOption(so.key, '');
          pushAnswerSegment(tail);
          continue;
        }
        if (!consumeOptionText(so.rest, so.key)) addOption(so.key, so.rest);
        continue;
      }

      if (mode === 'stem') {
        // 题干末尾就跟了第一个选项（A.…），后面几行依次是 B/C/D，也要拆开
        const lone = scanOptionMarkers(line);
        if (lone.length === 1 && lone[0].letterPos > 10 && hasSpaceOptionSequence(li, lone[0].key)) {
          stemParts.push(line.slice(0, lone[0].letterPos).trim());
          addOption(lone[0].key, line.slice(lone[0].textStart).trim());
          mode = 'options';
          continue;
        }
        const inline = splitInlineAnswer(line);
        if (inline) {
          const stemOpts = splitStemOptions(inline.stem);
          if (stemOpts) {
            stemParts.push(stemOpts.stem);
            stemOpts.options.forEach(function (o) { addOption(o.key, o.text); });
            mode = 'options';
          } else if (inline.stem) {
            stemParts.push(inline.stem);
          }
          if (inline.answer) ansParts.push(inline.answer);
          if (inline.explanation) {
            expParts.push(inline.explanation);
            mode = 'explain';
          } else if (mode !== 'options') {
            mode = 'answer';
          }
          const rest = str(inline.rest || '').replace(/^[\s。；;，,）)】\]]+/, '').trim();
          if (rest) {
            const expSplit = rest.match(/(?:解析|详解)\s*[:：]?\s*/);
            if (expSplit && expSplit.index === 0) {
              expParts.push(rest.slice(expSplit[0].length));
              mode = 'explain';
            } else {
              expParts.push(rest);
            }
          }
          continue;
        }
        const marks = scanOptionMarkers(line);
        if (marks.length >= 2 && marks[0].letterPos > 0) {
          stemParts.push(line.slice(0, marks[0].letterPos).trim());
          marksToOptions(line.slice(marks[0].letterPos)).forEach(function (o) { addOption(o.key, o.text); });
          mode = 'options';
          continue;
        }
        // 整行都是紧凑选项，如 “A上海 B北京 C广州”
        if (marks.length >= 3 && marks[0].letterPos === 0 && isSequentialFromA(marks)) {
          marksToOptions(line).forEach(function (o) { addOption(o.key, o.text); });
          mode = 'options';
          continue;
        }
        stemParts.push(line);
      } else if (mode === 'options') {
        const tail = splitAnswerSegment(line);
        if (tail) {
          if (tail.stem) {
            if (lastKey()) addOption(lastKey(), tail.stem);
            else stemParts.push(tail.stem);
          }
          pushAnswerSegment(tail);
          continue;
        }
        const marks = scanOptionMarkers(line);
        if (marks.length && marks[0].letterPos === 0) {
          marksToOptions(line).forEach(function (o) { addOption(o.key, o.text); });
        } else if (lastKey()) {
          addOption(lastKey(), line);
        } else {
          stemParts.push(line);
        }
      } else if (mode === 'answer') {
        ansParts.push(line);
      } else if (mode === 'explain') {
        expParts.push(line);
      }
    }

    let ansText = ansParts.join(' ').trim();
    let explanation = expParts.join('\n').trim();

    if (!explanation) {
      const m = ansText.match(/(?:答案)?(?:解析|详解)\s*[:：]?\s*/);
      if (m && m.index > 0) {
        explanation = ansText.slice(m.index + m[0].length).trim();
        ansText = ansText.slice(0, m.index).trim();
      }
    }
    // 答案里混入多余说明，只取开头
    ansText = ansText.replace(/[\s。；;，,]+$/, '');

    const built = buildQuestion({
      stem: stemParts.join('\n'),
      optionsRaw: options,
      answerRaw: ansText,
      explanation: explanation,
      typeHint: typeHint
    });
    return built;
  }

  function looksLikeQuestionAhead(lines, i) {
    let optCount = 0;
    for (let j = i; j < Math.min(lines.length, i + 12); j++) {
      if (OPT_RE.test(normLine(lines[j]))) optCount++;
    }
    return optCount >= 2;
  }

  function splitLoose(lines) {
    const blocks = [];
    let cur = [];
    let hasAnswer = false;
    for (let i = 0; i < lines.length; i++) {
      const line = normLine(lines[i]).trim();
      if (!line) continue;
      const answerLine = ANS_RE.test(line);
      if (hasAnswer && !OPT_RE.test(line) && !answerLine && !/^(?:解析|详解|分析)/.test(line) && looksLikeQuestionAhead(lines, i)) {
        blocks.push(cur);
        cur = [];
        hasAnswer = false;
      }
      cur.push(line);
      if (answerLine) hasAnswer = true;
    }
    if (cur.length) blocks.push(cur);
    return blocks;
  }

  function isBlockHeader(line) {
    const t = str(line).trim();
    if (!t) return true;
    if (/^第[一二三四五六七八九十百]+\s*[章节]/.test(t)) return true;
    if (/^\d*\s*知识目标\s*[:：]|^目标\s*[\d一二三四五六七八九十]|总共\s*\d+\s*道/.test(t)) return true;
    if (/^\d+$/.test(t)) return true;
    return false;
  }

  // 无题号、靠“每题末尾一个答案”分隔的题库：每遇到答案行，下一行就是新题
  function splitAnswerBlocks(lines) {
    const blocks = [];
    let cur = [];
    let hasAnswer = false;
    function flush() {
      while (cur.length) {
        if (isBlockHeader(cur[0])) { cur.shift(); continue; }
        if (cur.length > 1 && isBlockHeader(cur[1]) && cur[0].length <= 40 && !/[？?：:]/.test(cur[0])) { cur.shift(); continue; }
        break;
      }
      while (cur.length && isBlockHeader(cur[0])) cur.shift();
      if (cur.length) blocks.push(cur);
      cur = [];
      hasAnswer = false;
    }
    for (let i = 0; i < lines.length; i++) {
      const t = normLine(lines[i]).trim();
      if (!t) continue;
      const answerLine = ANS_RE.test(t);
      if (hasAnswer && !OPT_RE.test(t) && !answerLine && !EXP_RE.test(t) && !/^(?:解析|详解|分析)/.test(t)) {
        flush();
      }
      cur.push(t);
      if (answerLine) hasAnswer = true;
    }
    flush();
    return blocks;
  }

  /* ========================= 行数据（Excel/表格） ========================= */

  function cellText(v) {
    if (v == null) return '';
    if (typeof v === 'object') return str(v.text || v.v || v.value || '');
    return str(v);
  }

  function headerRole(text) {
    const h = normLine(cellText(text)).replace(/[（(][^）)]*[）)]/g, '').replace(/\s/g, '').replace(/[:：*（）()]/g, '');
    if (!h) return null;
    if (/^(题目|题干|问题|试题|题目内容|题干内容|试题内容|题目描述|题干描述|题目文本|试题文本|question|content|stem)$/i.test(h)) return 'stem';
    if (/^(答案|正确答案|参考答案|标准答案|answer|key|正确选项|标答|答案内容|正确答案内容)$/i.test(h)) return 'answer';
    if (/^(解析|答案解析|试题解析|题目解析|解释|详解|analysis|explanation|说明|点评)$/i.test(h)) return 'explanation';
    if (/^(题型|类型|题目类型|试题类型|type|题目类型名称)$/i.test(h)) return 'type';
    if (/^(答案及解析|答案和解析|答案与解析)$/.test(h)) return 'answerExp';
    const k = optionKeyFromHeader(h);
    if (k) return 'option';
    return null;
  }

  function optionKeyFromHeader(h) {
    h = normLine(h).replace(/\s/g, '');
    let m = h.match(/^(?:选项|答案|option)?([A-H])(?:选项|答案)?$/i);
    if (m) return m[1].toUpperCase();
    m = h.match(/^(?:选项|第)?([1-8])(?:选项|项)?$/);
    if (m) return String.fromCharCode(64 + Number(m[1]));
    if (/^选项$/.test(h)) return 'BLOCK';
    return null;
  }

  function detectHeader(rows) {
    let best = null;
    const limit = Math.min(rows.length, 8);
    for (let r = 0; r < limit; r++) {
      const row = rows[r] || [];
      const map = { stem: -1, answer: -1, explanation: -1, type: -1, optionBlock: -1, options: [] };
      let optionCount = 0;
      for (let c = 0; c < row.length; c++) {
        const role = headerRole(row[c]);
        if (!role) continue;
        if (role === 'option') {
          const key = optionKeyFromHeader(normLine(cellText(row[c])).replace(/\s/g, ''));
          if (key === 'BLOCK') { map.optionBlock = c; optionCount++; }
          else if (key) { map.options.push([key, c]); optionCount++; }
        } else if (role === 'answerExp') {
          if (map.answer < 0) map.answer = c;
          map.answerExp = true;
        } else if (map[role] < 0) {
          map[role] = c;
        }
      }
      if (map.stem < 0) continue;
      if (map.answer < 0 && optionCount === 0) continue;
      const score = (map.stem >= 0 ? 2 : 0) + (map.answer >= 0 ? 2 : 0) + optionCount + (map.explanation >= 0 ? 1 : 0);
      map.options.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
      if (!best || score > best.score) best = { row: r, mapping: map, score: score };
      if (score >= 6 && map.answer >= 0 && optionCount >= 2) break;
    }
    return best;
  }

  function inferMapping(rows) {
    const sample = rows.slice(0, Math.min(rows.length, 200));
    let nCols = 0;
    sample.forEach(function (r) { nCols = Math.max(nCols, r.length); });
    const stats = [];
    for (let c = 0; c < nCols; c++) {
      let count = 0;
      let totalLen = 0;
      let answerLike = 0;
      sample.forEach(function (r) {
        const v = cellText(r[c]).trim();
        if (!v) return;
        count++;
        totalLen += v.length;
        if (/^(?:[A-H]{1,8})$/i.test(v) || /^(对|错|正确|错误|√|×|是|否)$/.test(v)) answerLike++;
      });
      stats.push({ c: c, count: count, avg: count ? totalLen / count : 0, answerRatio: count ? answerLike / count : 0 });
    }
    let answerCol = -1;
    let bestRatio = 0.55;
    stats.forEach(function (s) {
      if (s.count > 0 && s.answerRatio >= bestRatio && s.answerRatio > 0) {
        bestRatio = s.answerRatio;
        answerCol = s.c;
      }
    });
    let stemCol = -1;
    let stemAvg = -1;
    stats.forEach(function (s) {
      if (s.c !== answerCol && s.count > 0 && s.avg > stemAvg) { stemAvg = s.avg; stemCol = s.c; }
    });
    let expCol = -1;
    let expAvg = -1;
    stats.forEach(function (s) {
      if (s.c === answerCol || s.c === stemCol || s.count === 0) return;
      if (s.avg > Math.max(28, stemAvg * 0.5) && s.avg > expAvg) { expAvg = s.avg; expCol = s.c; }
    });
    const optionCols = [];
    stats.forEach(function (s) {
      if (s.c === answerCol || s.c === stemCol || s.c === expCol || s.count === 0) return;
      if (s.avg <= 80 && optionCols.length < 8) optionCols.push([String.fromCharCode(65 + optionCols.length), s.c]);
    });
    return {
      stem: stemCol,
      answer: answerCol,
      explanation: expCol,
      type: -1,
      optionBlock: -1,
      options: optionCols
    };
  }

  function parseRows(rows, sourceName) {
    rows = rows.map(function (row) {
      return (row || []).map(function (c) { return cellText(c); });
    }).filter(function (row) {
      return row.some(function (c) { return str(c).trim() !== ''; });
    });
    // 去掉全空列
    if (rows.length) {
      let maxCols = 0;
      rows.forEach(function (r) { maxCols = Math.max(maxCols, r.length); });
      for (let c = maxCols - 1; c >= 0; c--) {
        if (rows.every(function (r) { return !str(r[c]).trim(); })) rows.forEach(function (r) { r.splice(c, 1); });
      }
    }
    if (!rows.length) throw new Error('表格中没有可读取的内容');

    // 只有一列的表格，多半是整段题目文本，直接按文本解析
    let maxCols = 0;
    rows.forEach(function (r) { maxCols = Math.max(maxCols, r.length); });
    if (maxCols <= 1) {
      return parseText(rows.map(function (r) { return str(r[0]); }).join('\n'), sourceName);
    }

    const header = detectHeader(rows);
    let mapping;
    let startRow;
    let auto = false;
    if (header) {
      mapping = header.mapping;
      startRow = header.row + 1;
    } else {
      mapping = inferMapping(rows);
      startRow = 0;
      auto = true;
    }
    if (mapping.stem < 0) throw new Error('未识别到题干列，请确保表格包含「题目 / 题干」表头');
    if (mapping.answer < 0 && mapping.options.length === 0 && mapping.optionBlock < 0) {
      throw new Error('未识别到答案列，请确保表格包含「答案」列或 A/B/C/D 选项列');
    }

    const questions = [];
    const warnings = [];
    const skipped = [];
    let dup = 0;

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      if (!row || !row.some(function (c) { return str(c).trim(); })) continue;
      const get = function (idx) {
        if (idx < 0 || idx >= row.length) return '';
        return str(row[idx]).trim();
      };
      const stem = get(mapping.stem);
      if (!stem) continue;
      if (header && r === header.row) continue;

      const optionsRaw = [];
      mapping.options.forEach(function (pair) {
        const v = get(pair[1]);
        if (v) optionsRaw.push({ key: pair[0], text: v });
      });
      if (mapping.optionBlock >= 0) {
        const block = get(mapping.optionBlock);
        if (block) normalizeOptions(block).forEach(function (o) { optionsRaw.push(o); });
      }
      let answerRaw = get(mapping.answer);
      let explanation = mapping.explanation >= 0 ? get(mapping.explanation) : '';
      if (mapping.answerExp && answerRaw) {
        const m = answerRaw.match(/^(.*?)(?:解析|详解)\s*[:：]?\s*([\s\S]*)$/);
        if (m) { answerRaw = m[1].trim(); if (!explanation) explanation = m[2].trim(); }
      }
      const typeRaw = mapping.type >= 0 ? get(mapping.type) : '';
      const typeHint = typeRaw ? mapType(typeRaw) : '';

      // 单元格内可能内置 "A.xx B.yy"
      const built = buildQuestion({
        stem: stem,
        optionsRaw: optionsRaw,
        answerRaw: answerRaw,
        explanation: explanation,
        typeHint: typeHint
      });
      if (!built.ok) {
        skipped.push({ row: r + 1, reason: built.skip });
        if (warnings.length < 12) warnings.push('第 ' + (r + 1) + ' 行：' + built.skip + '，已跳过');
        continue;
      }
      const q = built.q;
      const key = q.stem.replace(/\s/g, '') + '|' + q.type + '|' + q.options.map(function (o) { return o.text; }).join('|') + '|' + (q.answer || []).join('') + '|' + (q.answerText || '');
      if (questions.some(function (x) { return x._key === key; })) { dup++; continue; }
      q._key = key;
      questions.push(q);
    }

    questions.forEach(function (q) { delete q._key; });
    if (!questions.length) {
      const first = skipped.length ? ('，第一个问题：' + skipped[0].reason) : '';
      throw new Error('没有解析出有效题目' + first + '。请检查表格是否包含题干、选项和答案。');
    }
    return {
      name: sourceName || '导入题库',
      questions: questions,
      warnings: warnings,
      stats: { imported: questions.length, skipped: skipped.length, duplicates: dup, format: 'table' },
      mapping: mapping,
      autoMapping: auto
    };
  }

  /* ========================= 文本解析入口 ========================= */

  // 旧版 Word 的表格在纯文字里只剩制表符/连续字段，这里按表头列数还原成行
  function docTableRowsFromText(text) {
    const raw = str(text).replace(/\r\n?/g, '\n');
    if (raw.indexOf('\t') < 0) return [];
    const fields = raw.split(/\t|\n/).map(function (s) { return s.trim(); });
    const stemHead = /^(题目|题干|试题|问题|题目内容|题干内容|试题内容|题目描述|题干描述|题目文本|试题文本|question|content|stem)$/i;
    const ansHead = /^(答案|正确答案|参考答案|标准答案|正确选项|标答|answer|key|答案内容|正确答案内容)$/i;
    const optHead = /^(?:选项|答案|option)?([A-H])(?:选项|答案)?$/i;
    const otherHead = /^(解析|答案解析|试题解析|题目解析|解释|详解|分析|analysis|explanation|说明|点评|题型|类型|题目类型|试题类型|type|难度|分类|知识点|章节|答案及解析|答案和解析|答案与解析)$/i;
    for (let start = 0; start < fields.length; start++) {
      if (!stemHead.test(fields[start])) continue;
      let cols = 1;
      let optCount = 0;
      let hasAnswer = false;
      let j = start + 1;
      for (; j < fields.length; j++) {
        const f = fields[j];
        if (!f) break;
        if (optHead.test(f)) optCount++;
        else if (ansHead.test(f)) hasAnswer = true;
        else if (!otherHead.test(f)) break;
        cols++;
      }
      if (cols < 4 || optCount < 2 || !hasAnswer) continue;
      const rows = [];
      let i = start;
      while (i < fields.length) {
        const row = fields.slice(i, i + cols);
        i += cols;
        if (i < fields.length && fields[i] === '') i++;
        if (row.some(function (c) { return c !== ''; })) rows.push(row);
      }
      if (rows.length >= 2) return rows;
    }
    return [];
  }

  function parseTextOrTable(text, name) {
    const rows = docTableRowsFromText(text);
    if (rows.length) {
      try { return parseRows(rows, name); } catch (e) { /* 继续按普通文本解析 */ }
    }
    return parseText(text, name);
  }

  function parseText(text, sourceName) {
    const raw = str(text).replace(/\r\n?/g, '\n');
    const keyInfo = extractAnswerKey(raw.split('\n').map(normLine));
    const lines = keyInfo.lines;
    let blocks = [];
    let cur = null;
    let typeHint = '';

    function push() { if (cur && cur.lines.length) blocks.push(cur); cur = null; }

    function isNoise(lines) {
      const text = lines.join('\n');
      if (/答案\s*[:：]|解析\s*[:：]|【\s*答案\s*】/i.test(text)) return false;
      if (lines.some(function (l) { return ANS_RE.test(l) || EXP_RE.test(l); })) return false;
      if (lines.some(function (l) { return OPT_RE.test(l) || scanOptionMarkers(l).length >= 2; })) return false;
      if (/[？?]\s*$/.test(text.trim())) return false;
      if (/[（(【\[]\s*(?:正确|错误|对|错|√|✓|✔|×|✗|✘|[A-Ha-h])\s*[）)】\]]/.test(text)) return false;
      return lines.length <= 3 || text.replace(/\s/g, '').length < 12;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const t = line.trim();
      if (!t) continue;
      if (/^第?\s*\d+\s*页(?:\s*[\/／]\s*共?\s*\d+\s*页)?$/.test(t)) continue;
      if (/^page\s*\d+(?:\s*[\/／]\s*\d+)?$/i.test(t)) continue;
      if (/^目标\s*[\d一二三四五六七八九十]|^第[一二三四五六七八九十百]+\s*[章节]/.test(t)) { typeHint = ''; push(); continue; }

      const st = sectionType(line);
      if (st) { typeHint = st; push(); continue; }

      const qs = matchQStart(line);
      if (qs) {
        push();
        cur = { lines: [qs.rest], typeHint: qs.typeHint || typeHint, num: qs.num };
        continue;
      }
      if (!cur) cur = { lines: [], typeHint: typeHint };
      cur.lines.push(line);
    }
    push();

    // 把末尾答案表里的答案补回到对应题号
    if (Object.keys(keyInfo.map).length) {
      blocks.forEach(function (b) {
        if (!b.num) return;
        const ans = keyInfo.map[b.num];
        if (ans == null) return;
        const hasAnswer = b.lines.some(function (l) { return ANS_RE.test(normLine(l)); });
        if (!hasAnswer) b.lines.push('答案：' + ans);
      });
    }

    let questions = [];
    let skipped = [];
    const warnings = [];

    function collect(blocks) {
      const qs = [];
      const sk = [];
      blocks.forEach(function (b) {
        if (isNoise(b.lines)) return;
        const built = parseLinesBlock(b.lines, b.typeHint);
        if (built && built.ok) qs.push(built.q);
        else if (built && built.skip) sk.push(built.skip);
      });
      return { qs: qs, sk: sk };
    }

    let result = collect(blocks);

    // 题号很少、但答案很多时，按「每题末尾一个答案」切分（常见于 Word 导出的判断题/选择题混合题库）
    const answerLineCount = lines.filter(function (l) { return ANS_RE.test(normLine(l)); }).length;
    if (answerLineCount > result.qs.length) {
      const ab = splitAnswerBlocks(lines);
      if (ab.length > 1) {
        const ra = collect(ab.map(function (ls) { return { lines: ls, typeHint: '' }; }));
        if (ra.qs.length > result.qs.length) { result = ra; blocks.length = 0; }
      }
    }

    // 没有题号时，按「A 选项 + 已出现答案」宽松切分
    if (result.qs.length < 2 || result.qs.length < 1) {
      const looseLines = lines.filter(function (l) { return l.trim(); });
      const loose = splitLoose(looseLines);
      if (loose.length > 1) {
        const r2 = collect(loose.map(function (ls) { return { lines: ls, typeHint: '' }; }));
        if (r2.qs.length > result.qs.length) { result = r2; blocks.length = 0; }
      }
    }

    // 仍然识别不足时，按空行分段（很多 Word / PDF 题库用空行分隔题目）
    if (result.qs.length < 2) {
      const paras = raw.split(/\n\s*\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
      if (paras.length > 1) {
        const qs3 = [];
        paras.forEach(function (p) {
          try {
            const rp = parseText(p, sourceName);
            if (rp && rp.questions) rp.questions.forEach(function (q) { qs3.push(q); });
          } catch (e) { /* 分段里可能只有选项或解析，忽略 */ }
        });
        if (qs3.length > result.qs.length) result = { qs: qs3, sk: [] };
      }
    }

    questions = result.qs;
    skipped = result.sk.map(function (reason) { return { reason: reason }; });

    if (!questions.length) {
      const reason = skipped.length ? skipped[0].reason : '未识别到题目格式';
      throw new Error('没有解析出有效题目（' + reason + '）。请确认题目包含「1. 题干 / A.选项 / 答案：A / 解析：…」这样的结构。');
    }

    const deduped = [];
    let dup = 0;
    questions.forEach(function (q) {
      const key = q.stem.replace(/\s/g, '') + '|' + q.type + '|' + q.options.map(function (o) { return o.text; }).join('|') + '|' + (q.answer || []).join('') + '|' + (q.answerText || '');
      if (deduped.some(function (x) { return x._key === key; })) { dup++; return; }
      q._key = key;
      deduped.push(q);
    });
    deduped.forEach(function (q) { delete q._key; });

    const missing = skipped.length;
    if (missing && warnings.length < 12) warnings.push('有 ' + missing + ' 道题因缺少题干/答案/选项被跳过');
    if (dup) warnings.push('已自动去除 ' + dup + ' 道重复题目');

    return {
      name: sourceName || '导入题库',
      questions: deduped,
      warnings: warnings,
      stats: { imported: deduped.length, skipped: missing, duplicates: dup, format: 'text' },
      mapping: null
    };
  }

  /* ========================= JSON ========================= */

  function questionsFromJson(obj) {
    let list = null;
    if (Array.isArray(obj)) list = obj;
    else if (obj && Array.isArray(obj.questions)) list = obj.questions;
    else if (obj && obj.bank && Array.isArray(obj.bank.questions)) list = obj.bank.questions;
    else if (obj && Array.isArray(obj.banks)) {
      const all = [];
      obj.banks.forEach(function (b) {
        if (b && Array.isArray(b.questions)) all.push.apply(all, b.questions);
      });
      list = all;
    }
    if (!list) throw new Error('JSON 中未找到题目数组');

    return list.map(function (raw, index) {
      if (!raw || typeof raw !== 'object') return { skip: '第 ' + (index + 1) + ' 条不是题目对象' };
      const stem = str(raw.stem || raw.question || raw.title || raw.题干 || raw.题目 || raw.content);
      const explanation = str(raw.explanation || raw.analysis || raw.解析 || raw.答案解析 || '');
      let optionsRaw = raw.options || raw.选项 || [];
      if (!optionsRaw.length) {
        ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach(function (k) {
          if (raw[k] != null) optionsRaw.push({ key: k, text: str(raw[k]) });
          else if (raw['option' + k] != null) optionsRaw.push({ key: k, text: str(raw['option' + k]) });
        });
      }
      let answerRaw = raw.answer != null ? raw.answer : (raw.正确答案 != null ? raw.正确答案 : (raw.答案 != null ? raw.答案 : ''));
      if (Array.isArray(answerRaw)) answerRaw = answerRaw.join('');
      const typeRaw = str(raw.type || raw.题型 || '');
      const built = buildQuestion({
        stem: stem,
        optionsRaw: optionsRaw,
        answerRaw: answerRaw,
        explanation: explanation,
        typeHint: typeRaw ? mapType(typeRaw) : ''
      });
      return built;
    });
  }

  function parseJson(text, name) {
    let obj;
    try { obj = JSON.parse(text); }
    catch (e) { throw new Error('JSON 格式有误：' + e.message); }
    const built = questionsFromJson(obj);
    const questions = [];
    const skipped = [];
    let dup = 0;
    built.forEach(function (b, i) {
      if (!b || !b.ok) { skipped.push({ row: i + 1, reason: (b && b.skip) || '格式不正确' }); return; }
      const q = b.q;
      const key = q.stem.replace(/\s/g, '') + '|' + q.type + '|' + q.options.map(function (o) { return o.text; }).join('|') + '|' + (q.answer || []).join('') + '|' + (q.answerText || '');
      if (questions.some(function (x) { return x._key === key; })) { dup++; return; }
      q._key = key;
      questions.push(q);
    });
    questions.forEach(function (q) { delete q._key; });
    if (!questions.length) throw new Error('JSON 中没有解析出有效题目');
    return {
      name: name || '导入题库',
      questions: questions,
      warnings: skipped.length ? ['有 ' + skipped.length + ' 条题目缺少答案或格式不完整，已跳过'] : [],
      stats: { imported: questions.length, skipped: skipped.length, duplicates: dup, format: 'json' },
      mapping: null
    };
  }

  /* ========================= 对外 API ========================= */

  function extOf(name) {
    const m = str(name).toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function baseName(name) {
    return str(name).replace(/\.[^.]+$/, '').trim() || '导入题库';
  }

  function isZipMagic(bytes) {
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
      (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
  }

  function isOleMagic(bytes) {
    return bytes.length >= 8 && bytes[0] === 0xD0 && bytes[1] === 0xCF &&
      bytes[2] === 0x11 && bytes[3] === 0xE0 && bytes[4] === 0xA1 &&
      bytes[5] === 0xB1 && bytes[6] === 0x1A && bytes[7] === 0xE1;
  }

  function isPdfMagic(bytes) {
    return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 &&
      bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2D;
  }

  function headText(bytes, limit) {
    const n = Math.min(bytes.length, limit || 4096);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[i]);
    return s.replace(/^\uFEFF/, '');
  }

  function looksBinary(bytes) {
    const n = Math.min(bytes.length, 1024);
    let zeros = 0;
    for (let i = 0; i < n; i++) if (bytes[i] === 0) zeros++;
    return n > 0 && zeros / n > 0.2;
  }

  /* ========================= XLS / XLSX / XLSM / XLSB / ODS ========================= */

  /* Excel 组件体积较大，改为真正需要导入表格时再加载，手机首屏更快 */
  let xlsxPromise = null;
  function ensureXlsx() {
    if (global.XLSX && typeof global.XLSX.read === 'function') return Promise.resolve(global.XLSX);
    if (xlsxPromise) return xlsxPromise;
    xlsxPromise = new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = 'vendor/xlsx.full.min.js';
      s.async = true;
      s.dataset.xsLazy = 'xlsx';
      s.onload = function () {
        if (global.XLSX && typeof global.XLSX.read === 'function') {
          resolve(global.XLSX);
        } else {
          xlsxPromise = null;
          reject(new Error('Excel 解析组件加载失败，请检查网络后重试'));
        }
      };
      s.onerror = function () {
        xlsxPromise = null;
        try { s.remove(); } catch (e) { /* ignore */ }
        reject(new Error('Excel 解析组件加载失败，请检查网络后重试'));
      };
      document.head.appendChild(s);
    });
    return xlsxPromise;
  }

  async function readSpreadsheet(buffer, onProgress) {
    let X = global.XLSX;
    if (!X || typeof X.read !== 'function') {
      try { X = await ensureXlsx(); } catch (e) {
        throw new Error(e.message || 'Excel 解析组件加载失败，请检查网络后重试');
      }
    }
    if (!X || typeof X.read !== 'function') {
      throw new Error('Excel 解析组件没有加载，请刷新页面后重试');
    }
    let wb;
    try {
      wb = X.read(new Uint8Array(buffer), { type: 'array' });
    } catch (e) {
      const msg = (e && e.message) || '';
      if (/password|encrypt|protect/i.test(msg)) {
        throw new Error('这个 Excel 文件已加密，请先在 Excel 中取消密码后再导入');
      }
      throw new Error('Excel 文件读取失败：' + (msg || '文件可能已损坏'));
    }
    const names = wb.SheetNames || [];
    if (!names.length) throw new Error('Excel 文件中没有工作表');
    const rows = [];
    names.forEach(function (sheetName, i) {
      if (onProgress) onProgress({ phase: 'xlsx', current: i + 1, total: names.length, sheet: sheetName });
      const ws = wb.Sheets[sheetName];
      if (!ws) return;
      let aoa = [];
      try {
        aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
      } catch (e) { aoa = []; }
      aoa.forEach(function (row) {
        if (!Array.isArray(row)) return;
        const clean = row.map(function (cell) { return cell == null ? '' : String(cell); });
        if (clean.some(function (c) { return c.trim() !== ''; })) rows.push(clean);
      });
    });
    if (!rows.length) throw new Error('Excel 表格中没有可读取的内容');
    return rows;
  }

  /* ========================= ODT（Word / LibreOffice 开放文档） ========================= */

  async function readOdt(buffer) {
    const zip = await unzip(buffer);
    const xml = await zip.readText('content.xml');
    if (!xml) throw new Error('ODT 文档内容缺失');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('ODT 文档解析失败');
    const rows = [];
    const trs = doc.getElementsByTagNameNS('*', 'table-row');
    for (let i = 0; i < trs.length; i++) {
      const cells = trs[i].getElementsByTagNameNS('*', 'table-cell');
      const row = [];
      for (let c = 0; c < cells.length; c++) row.push(String(cells[c].textContent || '').trim());
      if (row.some(function (v) { return v !== ''; })) rows.push(row);
    }
    const lines = [];
    const paras = doc.getElementsByTagNameNS('*', 'p');
    const heads = doc.getElementsByTagNameNS('*', 'h');
    function insideCell(node) {
      let p = node.parentNode;
      while (p && p.localName) {
        if (p.localName === 'table-cell') return true;
        p = p.parentNode;
      }
      return false;
    }
    function collect(list) {
      for (let i = 0; i < list.length; i++) {
        if (insideCell(list[i])) continue;
        const t = String(list[i].textContent || '').trim();
        if (t) lines.push(t);
      }
    }
    collect(paras);
    collect(heads);
    return { text: lines.join('\n'), rows: rows };
  }

  async function parseFile(file, onProgress) {
    const ext = extOf(file.name);
    const name = baseName(file.name);
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error('无法读取这个文件');
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const lowerExt = ext;
    const excelExt = /^(xlsx|xls|xlsm|xlsb|xlt|xltx|xltm|ods|fods|et|ett)$/.test(lowerExt);
    const wordExt = /^(docx|docm|dotx|dotm|doc|dot|rtf|wps|odt)$/.test(lowerExt);
    let result = null;

    if (isPdfMagic(bytes)) {
      const info = await readPdf(file, onProgress);
      if (!info.hasText) {
        const err = new Error('这个 PDF 没有可提取的文字，可能是扫描件/图片版。');
        err.code = 'PDF_NO_TEXT';
        err.numPages = info.numPages;
        throw err;
      }
      result = parseText(info.text, name);
    } else if (isOleMagic(bytes)) {
      const legacy = XS.legacy;
      if (!legacy) throw new Error('旧版 Office 解析组件没有加载，请刷新页面后重试');
      let cfb = null;
      try { cfb = legacy.readCfb(buffer); } catch (e) { cfb = null; }
      if (cfb && cfb.has('WordDocument')) {
        const text = legacy.docToText(buffer);
        result = parseTextOrTable(text, name);
      } else if (cfb && (cfb.has('Workbook') || cfb.has('Book'))) {
        const rows = await readSpreadsheet(buffer, onProgress);
        try { result = parseRows(rows, name); }
        catch (e) {
          result = parseText(rows.map(function (r) { return r.join(' '); }).join('\n'), name);
        }
      } else if (excelExt) {
        const rows = await readSpreadsheet(buffer, onProgress);
        try { result = parseRows(rows, name); }
        catch (e) {
          result = parseText(rows.map(function (r) { return r.join(' '); }).join('\n'), name);
        }
      } else {
        throw new Error('这个旧版 Office 文件没有找到可读取的 Word / Excel 内容，可能已加密或格式特殊；请先用 Office / WPS 打开后另存为 .docx 或 .xlsx');
      }
    } else if (isZipMagic(bytes)) {
      const zip = await unzip(buffer);
      const entryNames = (zip.entries && typeof zip.entries.keys === 'function')
        ? Array.from(zip.entries.keys())
        : Object.keys(zip.entries || {});
      const hasWordXml = entryNames.some(function (n) { return /^word\/document\.xml$/i.test(n); });
      const hasExcel = entryNames.some(function (n) { return /^xl\//i.test(n); });
      const hasOdt = entryNames.some(function (n) { return /^content\.xml$/i.test(n); });
      if (hasWordXml) {
        const doc = await readDocx(buffer);
        if (doc.rows.length) {
          try { result = parseRows(doc.rows, name); } catch (e) { result = null; }
        }
        if (!result || !result.questions.length) {
          if (!doc.text.trim()) throw new Error('Word 文档中没有可读取的文字');
          result = parseText(doc.text, name);
        }
      } else if (hasExcel) {
        const rows = await readSpreadsheet(buffer, onProgress);
        try { result = parseRows(rows, name); }
        catch (e) {
          result = parseText(rows.map(function (r) { return r.join(' '); }).join('\n'), name);
        }
      } else if (hasOdt) {
        const doc = await readOdt(buffer);
        if (doc.rows.length) {
          try { result = parseRows(doc.rows, name); } catch (e) { result = null; }
        }
        if (!result || !result.questions.length) {
          if (!doc.text.trim()) throw new Error('ODT 文档中没有可读取的文字');
          result = parseTextOrTable(doc.text, name);
        }
      } else if (wordExt) {
        const doc = await readDocx(buffer);
        if (!doc.text.trim() && !doc.rows.length) throw new Error('Word 文档中没有可读取的文字');
        result = doc.rows.length ? parseRows(doc.rows, name) : parseText(doc.text, name);
      } else if (excelExt) {
        const rows = await readSpreadsheet(buffer, onProgress);
        try { result = parseRows(rows, name); }
        catch (e) {
          result = parseText(rows.map(function (r) { return r.join(' '); }).join('\n'), name);
        }
      } else {
        throw new Error('压缩包中没有找到 Word / Excel 内容，不支持这个文件');
      }
    } else {
      const head = headText(bytes, 4096);
      if (/^\s*\{\\rtf/i.test(head)) {
        if (!XS.legacy) throw new Error('RTF 解析组件没有加载，请刷新页面后重试');
        result = parseTextOrTable(XS.legacy.rtfToText(buffer), name);
      } else if (/<html|<body|<table|<!doctype\s+html|<meta\s|<p[\s>]/i.test(head)) {
        if (!XS.legacy) throw new Error('网页格式解析组件没有加载，请刷新页面后重试');
        const rows = XS.legacy.htmlToRows(head.length < bytes.length ? decodeBuffer(buffer) : head);
        if (rows.length) {
          try { result = parseRows(rows, name); } catch (e) { result = null; }
        }
        if (!result || !result.questions.length) {
          const text = XS.legacy.htmlToText(decodeBuffer(buffer));
          if (!text.trim()) throw new Error('这个网页/Word 文件里没有可读取的文字');
          result = parseTextOrTable(text, name);
        }
      } else if (isPdfMagic(bytes) === false && ext === 'pdf') {
        throw new Error('这个文件不是有效的 PDF，或 PDF 已损坏');
      } else {
        if (looksBinary(bytes) && !excelExt && !wordExt) {
          throw new Error('不支持的文件类型：.' + (ext || '未知') + '，请选择 Word / Excel / PDF / TXT / CSV / JSON 文件');
        }
        if (ext === 'json') {
          result = parseJson(decodeBuffer(buffer), name);
        } else if (ext === 'csv') {
          const rows = parseDelimited(decodeBuffer(buffer));
          try { result = parseRows(rows, name); }
          catch (e) {
            result = parseText(rows.map(function (r) { return r.join(' '); }).join('\n'), name);
          }
        } else {
          result = parseTextOrTable(decodeBuffer(buffer), name);
        }
      }
    }

    if (!result) throw new Error('没有解析出题目');
    result.fileName = file.name;
    return result;
  }

  XS.parser = {
    parseFile: parseFile,
    parseText: parseText,
    parseRows: parseRows,
    parseJson: parseJson,
    buildQuestion: buildQuestion,
    repairJudgeQuestions: repairJudgeQuestions,
    TYPE_NAMES: TYPE_NAMES,
    _internals: {
      unzip: unzip,
      readXlsx: readXlsx,
      readDocx: readDocx,
      readPdf: readPdf,
      readSpreadsheet: readSpreadsheet,
      readOdt: readOdt,
      parseDelimited: parseDelimited,
      normalizeOptions: normalizeOptions
    }
  };
})(window);
