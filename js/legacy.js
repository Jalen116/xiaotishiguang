/* 肖题拾光 - 旧版 Office 兼容解析（.doc / .rtf / Word HTML / OLE 容器）
 * 目标：不依赖上传、不依赖外部服务，在浏览器里直接读取 Word 97-2003 .doc、
 * RTF、以及 Word 导出的 HTML；同时提供 OLE(CFB) 容器读取，供 .xls 判定使用。
 */
(function (global) {
  'use strict';

  const XS = global.XS = global.XS || {};
  const te = {
    utf16: new TextDecoder('utf-16le'),
    cp1252: new TextDecoder('windows-1252'),
    gbk: null,
    utf8: new TextDecoder('utf-8')
  };

  function decoderFor(codepage) {
    if (codepage === 65001) return te.utf8;
    if (codepage === 936 || codepage === 54936) {
      if (!te.gbk) { try { te.gbk = new TextDecoder('gbk'); } catch (e) { te.gbk = te.cp1252; } }
      return te.gbk;
    }
    return te.cp1252;
  }

  function concatBytes(list) {
    let total = 0;
    list.forEach(function (b) { total += b.length; });
    const out = new Uint8Array(total);
    let pos = 0;
    list.forEach(function (b) { out.set(b, pos); pos += b.length; });
    return out;
  }

  function u32at(arr, off) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength).getUint32(off, true);
  }

  function u16at(arr, off) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength).getUint16(off, true);
  }

  function bytesOf(buffer) {
    return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  }

  /* ========================= OLE / CFB 容器 ========================= */

  function readCfb(buffer) {
    const bytes = bytesOf(buffer);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const SIG = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('不是有效的 Office 旧版文件');
    if (bytes.length < 512) throw new Error('Office 旧版文件内容不完整');

    const secShift = dv.getUint16(0x1E, true);
    const secSize = 1 << secShift;
    const miniShift = dv.getUint16(0x20, true);
    const miniSize = 1 << miniShift;
    const numFat = dv.getUint32(0x2C, true);
    const firstDir = dv.getUint32(0x30, true);
    const miniCutoff = dv.getUint32(0x38, true);
    const firstMiniFat = dv.getUint32(0x3C, true);
    const numMiniFat = dv.getUint32(0x40, true);
    const firstDifat = dv.getUint32(0x44, true);
    const numDifat = dv.getUint32(0x48, true);

    function sectorOffset(sec) { return (sec + 1) * secSize; }
    function sector(sec) {
      const off = sectorOffset(sec);
      return bytes.subarray(off, off + secSize);
    }

    // DIFAT → FAT 扇区列表
    const fatSectors = [];
    for (let i = 0; i < 109 && i < numFat; i++) {
      const v = dv.getUint32(0x4C + i * 4, true);
      if (v < 0xFFFFFFFA) fatSectors.push(v);
    }
    let difatSec = firstDifat;
    let guard = 0;
    const perSector = secSize / 4;
    while (difatSec < 0xFFFFFFFA && guard++ < numDifat + 8 && fatSectors.length < numFat) {
      const d = sector(difatSec);
      const ddv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      for (let i = 0; i < perSector - 1 && fatSectors.length < numFat; i++) {
        const v = ddv.getUint32(i * 4, true);
        if (v < 0xFFFFFFFA) fatSectors.push(v);
      }
      difatSec = ddv.getUint32((perSector - 1) * 4, true);
    }

    const fat = [];
    fatSectors.forEach(function (sec) {
      const d = sector(sec);
      const ddv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      for (let i = 0; i < perSector; i++) fat.push(ddv.getUint32(i * 4, true));
    });

    function chain(start, table) {
      const out = [];
      let sec = start;
      let n = 0;
      while (sec < 0xFFFFFFFA && sec < table.length && n++ < 200000) {
        out.push(sec);
        sec = table[sec];
      }
      return out;
    }

    function readNormal(start, size) {
      const list = chain(start, fat).map(sector);
      const all = concatBytes(list);
      return size >= 0 && size < all.length ? all.subarray(0, size) : all;
    }

    // 目录
    const dirData = concatBytes(chain(firstDir, fat).map(sector));
    const entries = [];
    const ddv = new DataView(dirData.buffer, dirData.byteOffset, dirData.byteLength);
    for (let off = 0; off + 128 <= dirData.length; off += 128) {
      const type = ddv.getUint8(off + 66);
      const nameLen = ddv.getUint16(off + 64, true);
      let name = '';
      if (nameLen >= 2 && nameLen <= 64) {
        name = te.utf16.decode(dirData.subarray(off, off + nameLen - 2)).replace(/\u0000+$/g, '');
      }
      entries.push({
        name: name,
        type: type,
        start: ddv.getUint32(off + 116, true),
        size: ddv.getUint32(off + 120, true)
      });
    }

    const root = entries.find(function (e) { return e.type === 5; }) || entries[0];
    let miniStream = new Uint8Array(0);
    let miniFat = [];
    if (root && firstMiniFat < 0xFFFFFFFA && numMiniFat > 0) {
      miniStream = readNormal(root.start, root.size);
      const mf = concatBytes(chain(firstMiniFat, fat).map(sector));
      const mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
      for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mdv.getUint32(i, true));
    }

    function readMini(start, size) {
      const list = [];
      let sec = start;
      let n = 0;
      while (sec < 0xFFFFFFFA && sec < miniFat.length && n++ < 200000) {
        list.push(sec);
        sec = miniFat[sec];
      }
      const all = concatBytes(list.map(function (s) {
        const off = s * miniSize;
        return miniStream.subarray(off, off + miniSize);
      }));
      return size >= 0 && size < all.length ? all.subarray(0, size) : all;
    }

    const streams = {};
    function walk(list) {
      list.forEach(function (e) {
        if (e.type !== 2 || !e.name) return;
        let data;
        if (e.size < miniCutoff && miniStream.length) data = readMini(e.start, e.size);
        else data = readNormal(e.start, e.size);
        streams[e.name] = data;
      });
    }
    walk(entries);

    return {
      entries: entries,
      streams: streams,
      has: function (name) {
        return Object.keys(streams).some(function (k) { return k.toLowerCase() === String(name).toLowerCase(); });
      },
      get: function (name) {
        const key = Object.keys(streams).find(function (k) { return k.toLowerCase() === String(name).toLowerCase(); });
        return key ? streams[key] : null;
      }
    };
  }

  /* ========================= Word 97-2003 .doc ========================= */

  function cleanWordText(raw) {
    let out = '';
    let fieldMode = 0; // 0=普通 1=域说明文字 2=域结果
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      if (code === 0x13) { fieldMode = 1; continue; }
      if (code === 0x14) { fieldMode = 2; continue; }
      if (code === 0x15) { fieldMode = 0; continue; }
      if (fieldMode === 1) continue; // 跳过域指令，保留域结果
      if (code === 0x0D || code === 0x0A || code === 0x0B || code === 0x0C) {
        out += '\n';
      } else if (code === 0x07) {
        // Word 表格的单元格结束符；先转成制表符，之后可尝试按表格解析
        out += '\t';
      } else if (code === 0x09) {
        out += '\t';
      } else if (code === 0x1E) {
        out += '-';
      } else if (code === 0xA0) {
        out += ' ';
      } else if (code < 0x20) {
        // 图片、脚注引用等控制字符直接丢弃
      } else if (code !== 0xFFFD) {
        out += raw[i];
      }
    }
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  function docToText(buffer) {
    const cfb = readCfb(buffer);
    const wd = cfb.get('WordDocument');
    if (!wd) throw new Error('这个文件不是 Word .doc 格式，或不是标准的 Office 文档');
    const wdv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    const flags = wdv.getUint16(0x0A, true);
    if (flags & 0x0100) throw new Error('这个 Word 文档已加密，请先在 Word 中取消密码后再导入');
    const tableName = (flags & 0x0200) ? '1Table' : '0Table';
    const table = cfb.get(tableName) || cfb.get('0Table') || cfb.get('1Table');
    if (!table) throw new Error('Word 文档缺少内部数据表，暂无法读取');

    // FibRgFcLcb97：fcClx 是第 34 对（从 0 开始编号为 33）
    const fcClx = wdv.getUint32(154 + 33 * 8, true);
    const lcbClx = wdv.getUint32(154 + 33 * 8 + 4, true);
    if (!lcbClx || fcClx + lcbClx > table.length) {
      throw new Error('这个 Word 文档的结构较旧或已损坏，无法提取文字');
    }

    const clx = table.subarray(fcClx, fcClx + lcbClx);
    let pos = 0;
    let pcdt = null;
    while (pos < clx.length) {
      if (clx[pos] === 0x01) {
        if (pos + 3 > clx.length) break;
        const cb = clx[pos + 1] | (clx[pos + 2] << 8);
        pos += 3 + cb;
      } else if (clx[pos] === 0x02) {
        if (pos + 5 > clx.length) break;
        const lcb = clx[pos + 1] | (clx[pos + 2] << 8) | (clx[pos + 3] << 16) | (clx[pos + 4] << 24);
        pcdt = clx.subarray(pos + 5, pos + 5 + (lcb >>> 0));
        break;
      } else {
        break;
      }
    }
    if (!pcdt || pcdt.length < 12) throw new Error('Word 文档中没有找到文字内容');

    const count = Math.floor((pcdt.length - 4) / 12);
    const pdv = new DataView(pcdt.buffer, pcdt.byteOffset, pcdt.byteLength);
    let text = '';
    for (let i = 0; i < count; i++) {
      const cpStart = pdv.getUint32(i * 4, true);
      const cpEnd = pdv.getUint32((i + 1) * 4, true);
      const chars = cpEnd - cpStart;
      if (chars <= 0) continue;
      const pcdOff = (count + 1) * 4 + i * 8;
      if (pcdOff + 8 > pcdt.length) break;
      const fcRaw = pdv.getUint32(pcdOff + 2, true);
      const compressed = (fcRaw & 0x40000000) !== 0;
      let fc = fcRaw & 0x3FFFFFFF;
      if (compressed) {
        fc = Math.floor(fc / 2);
        const end = Math.min(wd.length, fc + chars);
        if (fc < end) text += te.cp1252.decode(wd.subarray(fc, end));
      } else {
        const end = Math.min(wd.length, fc + chars * 2);
        if (fc < end) text += te.utf16.decode(wd.subarray(fc, end));
      }
    }

    text = cleanWordText(text);
    if (!text.trim()) throw new Error('Word 文档中没有可读取的文字');
    return text;
  }

  /* ========================= RTF ========================= */

  function cleanRtfText(s) {
    return s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
  }

  function rtfToText(buffer) {
    const bytes = bytesOf(buffer);
    let src = '';
    for (let i = 0; i < bytes.length; i++) src += String.fromCharCode(bytes[i]);

    const skipWords = {
      fonttbl: 1, colortbl: 1, stylesheet: 1, info: 1, pict: 1, object: 1,
      header: 1, headerl: 1, headerr: 1, headerf: 1,
      footer: 1, footerl: 1, footerr: 1, footerf: 1,
      footnote: 1, annotation: 1, atnid: 1, atnauthor: 1, fldinst: 1,
      listtable: 1, listoverridetable: 1, revtbl: 1, rsidtbl: 1,
      generator: 1, themedata: 1, colorschememapping: 1, latentstyles: 1,
      xmlnstbl: 1, datastore: 1, template: 1, filetbl: 1, olddoc: 1,
      pntext: 1, pn: 1, pntxta: 1, pntxtb: 1, bkmkstart: 1, bkmkend: 1,
      shpinst: 1, shprslt: 1, sp: 1, sn: 1, sv: 1, picture: 1
    };

    let codepage = 1252;
    let ucSkip = 1;
    let out = '';
    let i = 0;
    let skip = false;
    let skipDepth = 0;

    while (i < src.length) {
      const ch = src[i];
      if (ch === '{') {
        if (skip) skipDepth++;
        i++;
        continue;
      }
      if (ch === '}') {
        if (skip) {
          if (skipDepth > 0) skipDepth--;
          else skip = false;
        }
        i++;
        continue;
      }
      if (ch === '\\') {
        const next = src[i + 1];
        if (next === '\\' || next === '{' || next === '}') {
          if (!skip) out += next;
          i += 2;
          continue;
        }
        if (next === "'") {
          const codes = [];
          while (src[i] === '\\' && src[i + 1] === "'") {
            codes.push(parseInt(src.substr(i + 2, 2), 16) || 0);
            i += 4;
          }
          if (!skip && codes.length) out += decoderFor(codepage).decode(new Uint8Array(codes));
          continue;
        }
        if (next === '*') {
          if (!skip) { skip = true; skipDepth = 0; }
          i += 2;
          continue;
        }
        if (next === '~' || next === '_' || next === '-' || next === '|' || next === ':') {
          if (!skip) {
            if (next === '~') out += ' ';
            else if (next === '_') out += '-';
            else if (next === '-') out += '-';
          }
          i += 2;
          continue;
        }
        if (!/[a-zA-Z]/.test(next || '')) {
          i += 2;
          continue;
        }

        let j = i + 1;
        let word = '';
        while (j < src.length && /[a-zA-Z]/.test(src[j])) { word += src[j]; j++; }
        let sign = 1;
        if (src[j] === '-') { sign = -1; j++; }
        let numStr = '';
        while (j < src.length && /[0-9]/.test(src[j])) { numStr += src[j]; j++; }
        const num = numStr ? sign * parseInt(numStr, 10) : null;
        if (src[j] === ' ') j++;

        if (word === 'bin' && num !== null) {
          j += Math.max(0, num);
          i = j;
          continue;
        }
        if (word === 'uc' && num !== null) {
          ucSkip = num;
          i = j;
          continue;
        }
        if (word === 'u' && num !== null) {
          if (!skip) out += String.fromCharCode(num < 0 ? num + 65536 : num);
          // 跳过 Unicode 替代字符（通常是 \'hh 或一个普通字符）
          let k = 0;
          while (k < ucSkip && j < src.length) {
            if (src[j] === '\\' && src[j + 1] === "'") j += 4;
            else if (src[j] === '\\') j += 2;
            else if (src[j] === '{' || src[j] === '}') break;
            else j++;
            k++;
          }
          i = j;
          continue;
        }
        if (skip) { i = j; continue; }
        if (skipWords[word]) {
          skip = true;
          skipDepth = 0;
          i = j;
          continue;
        }
        if (word === 'ansicpg' && num !== null) codepage = num;
        else if (word === 'par' || word === 'line' || word === 'row' ||
                 word === 'sect' || word === 'page' || word === 'pard') out += '\n';
        else if (word === 'tab' || word === 'cell') out += '\t';
        else if (word === 'emdash') out += '—';
        else if (word === 'endash') out += '–';
        else if (word === 'lquote') out += '‘';
        else if (word === 'rquote') out += '’';
        else if (word === 'ldblquote') out += '“';
        else if (word === 'rdblquote') out += '”';
        else if (word === 'bullet') out += '·';
        i = j;
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      if (!skip) out += ch;
      i++;
    }

    const text = cleanRtfText(out);
    if (!text) throw new Error('RTF 文档中没有可读取的文字');
    return text;
  }

  /* ========================= Word 导出的 HTML ========================= */

  function decodeEntities(s) {
    return s
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&ldquo;/gi, '“')
      .replace(/&rdquo;/gi, '”')
      .replace(/&mdash;/gi, '—')
      .replace(/&ndash;/gi, '–')
      .replace(/&hellip;/gi, '…')
      .replace(/&amp;/gi, '&');
  }

  function htmlToText(html) {
    let s = String(html || '');
    s = s.replace(/<!--[\s\S]*?-->/g, ' ');
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
    s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
    s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
    s = s.replace(/<\s*\/\s*(p|div|tr|li|h[1-6]|table|section|article|blockquote)\s*>/gi, '\n');
    s = s.replace(/<\s*\/\s*(td|th)\s*>/gi, '\t');
    s = s.replace(/<[^>]+>/g, '');
    s = decodeEntities(s);
    s = s.replace(/\u00a0/g, ' ');
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  function htmlToRows(html) {
    try {
      const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      const tables = Array.prototype.slice.call(doc.querySelectorAll('table'));
      if (!tables.length) return [];
      const rows = [];
      tables.forEach(function (table) {
        Array.prototype.slice.call(table.querySelectorAll('tr')).forEach(function (tr) {
          const cells = Array.prototype.slice.call(tr.querySelectorAll('th,td')).map(function (td) {
            return String(td.textContent || '').replace(/\u00a0/g, ' ').trim();
          });
          if (cells.some(function (c) { return c !== ''; })) rows.push(cells);
        });
      });
      return rows;
    } catch (e) {
      return [];
    }
  }

  XS.legacy = {
    readCfb: readCfb,
    docToText: docToText,
    rtfToText: rtfToText,
    htmlToText: htmlToText,
    htmlToRows: htmlToRows,
    cleanWordText: cleanWordText
  };
})(window);
