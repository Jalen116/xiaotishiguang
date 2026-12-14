/* 肖题拾光 - AI 学习助手（OpenAI 兼容接口） */
(function (global) {
  'use strict';

  const App = global.XS.App;
  if (!App) return;
  const DB = global.XSDB;
  const S = App.state;
  const A = App.actions;
  const esc = App.esc;
  const TYPE_NAMES = (global.XS.parser && global.XS.parser.TYPE_NAMES) || {};

  const PRESETS = {
    glmFlash: { name: '智谱 GLM-4-Flash（免费·推荐）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash-250414' },
    qwen: { name: '通义千问（新用户免费额度）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    spark: { name: '讯飞星火 Lite（永久免费）', baseUrl: 'https://spark-api-open.xf-yun.com/v1', model: 'lite' },
    qianfan: { name: '百度千帆 ERNIE-Speed（长期免费）', baseUrl: 'https://qianfan.baidubce.com/v2', model: 'ernie-speed-8k' },
    glm: { name: '智谱 GLM-4.7-Flash（免费·高峰期排队）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash' },
    ollama: { name: '本地 Ollama（完全免费）', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
    doubao: { name: '豆包 · 火山方舟（新用户额度）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-lite-260915' },
    silicon: { name: '硅基流动（部分模型免费）', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
    deepseek: { name: 'DeepSeek（API 按量付费）', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    kimi: { name: 'Kimi（API 按量付费）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
    openai: { name: 'OpenAI（付费）', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    custom: { name: '自定义（OpenAI 兼容）', baseUrl: '', model: '' }
  };

  const DEFAULT_CFG = {
    enabled: false,
    provider: 'glmFlash',
    baseUrl: PRESETS.glmFlash.baseUrl,
    model: PRESETS.glmFlash.model,
    apiKey: '',
    temperature: 0.4,
    maxTokens: 900
  };

  const SYSTEM_PROMPT = [
    '你是「肖题拾光」内置的 AI 学习助手，主要服务中国高校学生，尤其是马克思主义基本原理、思政类课程。',
    '回答要求：',
    '1. 先用一句话给出明确结论，再解释原因；',
    '2. 结合题干和选项逐项分析，指出易混点和常见错因；',
    '3. 用简体中文，语言简明，300 字以内，必要时用短段落或列表；',
    '4. 不确定的教材原文或数据要说明，不要编造；',
    '5. 不回答与题目无关的内容，不索要隐私信息。'
  ].join('\n');

  let cfg = null;
  let cfgReady = null;
  let useProxy = true;
  let chatState = null;
  const chats = {};

  /* ========================= 配置 ========================= */

  function normalizeCfg(c) {
    c = c || {};
    return {
      enabled: !!c.enabled,
      provider: c.provider && PRESETS[c.provider] ? c.provider : 'custom',
      baseUrl: String(c.baseUrl || '').trim(),
      model: String(c.model || '').trim(),
      apiKey: String(c.apiKey || '').trim(),
      temperature: typeof c.temperature === 'number' ? c.temperature : 0.4,
      maxTokens: Number(c.maxTokens) || 900
    };
  }

  function getCfg() {
    return normalizeCfg(cfg || DEFAULT_CFG);
  }

  function loadConfig() {
    if (cfgReady) return cfgReady;
    cfgReady = DB.get('aiConfig').then(function (saved) {
      cfg = normalizeCfg(saved || DEFAULT_CFG);
      return cfg;
    }).catch(function () {
      cfg = normalizeCfg(DEFAULT_CFG);
      return cfg;
    });
    return cfgReady;
  }

  async function saveConfig(next) {
    cfg = normalizeCfg(next);
    await DB.set('aiConfig', cfg);
    return cfg;
  }

  function isReady() {
    const c = getCfg();
    return !!(c.enabled && c.baseUrl && c.model);
  }

  /* ========================= 请求 ========================= */

  function aiErr(msg) {
    const e = new Error(msg);
    e.isAiError = true;
    return e;
  }

  function errMessage(data, status) {
    let m = '';
    if (data) {
      if (data.error) m = typeof data.error === 'string' ? data.error : (data.error.message || data.error.code || '');
      if (!m) m = data.message || data.msg || data.detail || '';
    }
    if (m && typeof m === 'object') {
      try { m = JSON.stringify(m); } catch (e) { m = String(m); }
    }
    if (!m) m = status ? ('AI 服务返回错误（HTTP ' + status + '）') : 'AI 服务返回错误';
    const s = String(m);
    if (/invalid api key|incorrect api key|unauthorized|401/i.test(s)) return 'API Key 无效或已过期，请检查后重试。';
    if (/访问量过大|稍后再试|当前.*(繁忙|排队)|overloaded|server.*busy|1302|1305/i.test(s)) {
      return '免费模型当前访问量过大（排队），不是配置错误。请稍等 1～2 分钟再点「重试」，或在设置里换用「智谱 GLM-4-Flash」「讯飞星火 Lite」或本地 Ollama。';
    }
    if (/insufficient|quota|balance|arrearage|allocationquota|free.?quota|余额|欠费|额度/i.test(s)) return 'AI 账户余额不足或免费额度已用完（例如通义千问返回 Arrearage 表示欠费）。请到服务商控制台查看额度，或在设置里改用「智谱 GLM-4-Flash」（免费）。';
    if (/access.?denied|model.*(not.*(open|available)|access)|403/i.test(s)) return '这个模型没有开通，或当前 Key 没有权限。请到服务商控制台开通对应模型后再试。';
    if (/model.*not.*found|does not exist|404/i.test(s)) return '模型名可能写错了：' + s;
    if (/rate limit|429|too many/i.test(s)) return '请求太频繁，稍等一会儿再试。';
    return s;
  }

  function extractText(data) {
    if (!data) throw aiErr('AI 返回了空响应');
    if (data.error) throw aiErr(errMessage(data, 0));
    const ch = data.choices && data.choices[0];
    let t = ch && ch.message && ch.message.content;
    if (Array.isArray(t)) {
      t = t.map(function (x) { return (x && (x.text || x.content)) || ''; }).join('');
    }
    if (typeof t !== 'string' || !t.trim()) {
      t = data.output_text || data.response || '';
    }
    if (!t || !String(t).trim()) throw aiErr('AI 返回了空内容，请换个模型或稍后重试');
    return String(t).trim();
  }

  async function fetchJson(url, options, timeout) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeout || 120000) : null;
    try {
      const res = await fetch(url, Object.assign({}, options, ctrl ? { signal: ctrl.signal } : {}));
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
      return { res: res, data: data, text: text };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function request(messages, opts, cfgOverride) {
    opts = opts || {};
    const c = normalizeCfg(cfgOverride || getCfg());
    if (!c.baseUrl || !c.model) {
      throw aiErr('还没有配置 AI：请在「我的 → AI 学习助手」里填写接口地址和模型');
    }
    const isLocal = /(^|\/\/)(localhost|127\.0\.0\.1|\[::1\])/i.test(c.baseUrl);
    if (!c.apiKey && !isLocal) {
      throw aiErr('还没有填写 API Key：请在「我的 → AI 学习助手」里填写');
    }

    const timeout = opts.timeout || 120000;
    const body = {
      baseUrl: c.baseUrl,
      apiKey: c.apiKey,
      model: c.model,
      messages: messages,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : c.temperature,
      maxTokens: opts.maxTokens || c.maxTokens
    };

    let lastErr = null;

    // 优先走本地服务代理（解决浏览器跨域，手机访问也能用）
    if (useProxy && /^https?:$/.test(location.protocol)) {
      try {
        const r = await fetchJson('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }, timeout);
        if (r.res.status === 404 || r.res.status === 405) {
          useProxy = false;
        } else if (r.data) {
          if (!r.res.ok) throw aiErr(errMessage(r.data, r.res.status));
          return extractText(r.data);
        } else {
          // 405/404 以外的非 JSON 响应（例如被别的静态服务器接走）
          lastErr = new Error('本地服务未提供 AI 代理');
          useProxy = false;
        }
      } catch (e) {
        if (e && e.name === 'AbortError') throw aiErr('AI 响应超时，请稍后重试');
        if (e && e.isAiError) throw e;
        lastErr = e;
        useProxy = false;
      }
    }

    // 直接请求：适用于允许跨域的接口，或本地 Ollama
    try {
      const url = c.baseUrl.replace(/\/+$/, '') + '/chat/completions';
      const headers = { 'Content-Type': 'application/json' };
      if (c.apiKey) headers['Authorization'] = 'Bearer ' + c.apiKey;
      const r = await fetchJson(url, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          model: c.model,
          messages: messages,
          temperature: typeof opts.temperature === 'number' ? opts.temperature : c.temperature,
          max_tokens: opts.maxTokens || c.maxTokens,
          stream: false
        })
      }, timeout);
      if (!r.res.ok) throw aiErr(errMessage(r.data, r.res.status));
      return extractText(r.data);
    } catch (e) {
      if (e && e.name === 'AbortError') throw aiErr('AI 响应超时，请稍后重试');
      if (e && e.isAiError) throw e;
      const detail = (lastErr && lastErr.message) ? lastErr.message : (e && e.message ? e.message : '网络错误');
      throw aiErr('无法连接 AI 服务（' + detail + '）。请确认已通过「启动.bat」打开本软件，并检查接口地址、网络与 API Key。');
    }
  }

  /* ========================= 题目上下文 ========================= */

  function answerLabel(q, keys) {
    if (!keys || !keys.length) return '未作答';
    if (q.type === 'judge') {
      return keys.map(function (k) { return App.judgeLabel(q, k); }).join('、');
    }
    return keys.map(function (k) {
      const o = (q.options || []).find(function (x) { return x.key === k; });
      return k + (o && o.text ? '. ' + o.text : '');
    }).join('；');
  }

  function questionContext(q, ctx) {
    ctx = ctx || {};
    const lines = [];
    lines.push('【题目】' + String(q.stem || '').trim());
    lines.push('【题型】' + (TYPE_NAMES[q.type] || q.type || '未知'));

    if (q.type === 'judge') {
      const ans = (q.answer || [])[0];
      lines.push('【正确答案】' + (ans ? App.judgeLabel(q, ans) : '未标注'));
      lines.push('（这是判断题，展示为「正确 / 错误」两种选择）');
    } else if ((q.options || []).length) {
      lines.push('【选项】');
      q.options.forEach(function (o) { lines.push(o.key + '. ' + o.text); });
      lines.push('【正确答案】' + answerLabel(q, q.answer || []));
    } else if (q.answerText) {
      lines.push('【参考答案】' + q.answerText);
    } else if ((q.answer || []).length) {
      lines.push('【参考答案】' + (q.answer || []).join(''));
    }

    const ua = ctx.userAnswer || [];
    if (ua.length) {
      lines.push('【我的答案】' + answerLabel(q, ua) +
        (ctx.ok === false ? '（答错）' : ctx.ok === true ? '（答对）' : ''));
    } else if (ctx.kind === 'wrong') {
      lines.push('【情况】我之前做错过这道题，但没有记录具体选了哪个选项。');
    }
    if (ctx.ok === true) lines.push('【情况】我这次答对了，但还想确认自己是否真正理解。');
    if (ctx.ok === false) lines.push('【情况】我这次答错了。');
    if (q.explanation) lines.push('【题库现有解析】' + q.explanation);
    return lines.join('\n');
  }

  function autoPromptFor(q, ctx) {
    if (ctx && ctx.kind === 'wrong') {
      const mine = (ctx.userAnswer && ctx.userAnswer.length) ? '，我的答案是 ' + answerLabel(q, ctx.userAnswer) : '';
      return '这道题我做错了' + mine + '。请帮我分析：我为什么会选错？正确思路是什么？我可能混淆了哪个知识点？';
    }
    if (ctx && ctx.ok === true) {
      return '这道题我答对了，但还不太确定。请说明为什么这个答案是对的，其他选项错在哪里。';
    }
    return '请讲讲这道题：它考的是什么知识点？怎么快速判断正确答案？';
  }

  function explainPrompt(q) {
    return '请为下面这道题写一段中文解析，用于题库的「答案解析」：\n' +
      '- 直接输出解析正文，不要重复题目和选项，不要加“解析：”前缀；\n' +
      '- 说明正确答案为什么对，其他选项为什么错（判断题说明判断依据）；\n' +
      '- 120～200 字，准确、应试导向；\n' +
      '- 不要使用 Markdown 标题、代码块或表情。\n\n' +
      questionContext(q, {});
  }

  function cleanupReply(text) {
    return String(text || '')
      .replace(/^```[a-zA-Z]*\s*/, '')
      .replace(/\s*```$/, '')
      .replace(/^\s*解析[:：]\s*/, '')
      .trim();
  }

  /* ========================= Markdown 极简渲染 ========================= */

  function md(text) {
    let t = esc(String(text || ''));
    t = t.replace(/```([\s\S]*?)```/g, function (m, code) { return '<code class="ai-code">' + code + '</code>'; });
    t = t.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    t = t.replace(/^#{1,4}\s+(.+)$/gm, '<b>$1</b>');
    t = t.replace(/^\s*[-*]\s+/gm, '• ');
    t = t.replace(/^\s*(\d+)[.、)]\s+/gm, '$1. ');
    return t.replace(/\n/g, '<br>');
  }

  /* ========================= 对话框 ========================= */

  function quickPrompts(q, ctx) {
    const arr = [];
    if (ctx && ctx.ok === false) {
      arr.push('我为什么会选错？');
      arr.push('正确思路是什么？');
      arr.push('帮我区分易混选项');
    } else if (ctx && ctx.ok === true) {
      arr.push('为什么这个答案是对的？');
      arr.push('其他选项错在哪里？');
      arr.push('帮我总结这个知识点');
    } else {
      arr.push('这道题考什么知识点？');
      arr.push('怎么快速判断答案？');
      arr.push('帮我编一个记忆口诀');
    }
    if (q.type === 'multiple') arr.push('多选题怎么避免漏选？');
    return arr;
  }

  function openNeedConfig() {
    App.openModal(
      '<h3>先配置 AI 助手</h3>' +
      '<p class="modal-sub">AI 功能需要连接一个 OpenAI 兼容的接口（例如 DeepSeek、通义千问、Kimi、智谱、本地 Ollama）。配置一次即可，密钥只保存在这台设备上。</p>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>以后再说</button><button class="btn primary" id="ai-need-config-go">去配置</button></div>'
    );
    const btn = document.getElementById('ai-need-config-go');
    if (btn) btn.addEventListener('click', function () {
      App.closeModal();
      openSettingsModal();
    });
  }

  function openChat(q, ctx, autoText) {
    if (!isReady()) { openNeedConfig(); return; }
    ctx = ctx || {};
    const key = q.id || ('q_' + String(q.stem || '').slice(0, 20));
    if (!chats[key]) chats[key] = [];
    const st = { q: q, ctx: ctx, messages: chats[key], busy: false };
    chatState = st;

    const typeName = TYPE_NAMES[q.type] || '题目';
    const okTag = ctx.ok === true ? '<span class="ai-tag ok">答对</span>' : ctx.ok === false ? '<span class="ai-tag bad">答错</span>' : '';
    const stem = String(q.stem || '').replace(/\s+/g, ' ').trim();
    const ctxHtml =
      '<div class="ai-ctx">' +
      '<div class="ai-ctx-top"><b>' + typeName + '</b>' + okTag + '</div>' +
      '<div class="ai-ctx-stem">' + esc(stem.length > 150 ? stem.slice(0, 150) + '…' : stem) + '</div>' +
      '<div class="ai-ctx-ans">正确答案：<b>' + esc(answerLabel(q, q.answer || [])) + '</b>' +
      ((ctx.userAnswer && ctx.userAnswer.length) ? ' · 我的答案：<b class="' + (ctx.ok === false ? 'bad' : '') + '">' + esc(answerLabel(q, ctx.userAnswer)) + '</b>' : '') +
      '</div></div>';

    const chips = quickPrompts(q, ctx).map(function (t) {
      return '<button class="ai-chip" type="button" data-act="aiQuick" data-text="' + esc(t) + '">' + esc(t) + '</button>';
    }).join('');

    App.openModal(
      '<div class="ai-chat">' +
      '<div class="ai-chat-head">' +
      '<span class="ai-avatar"><svg class="ico"><use href="#i-spark"></use></svg></span>' +
      '<div class="grow"><b>AI 学习助手</b><small>基于当前题目回答 · 回答可能有误，请核对教材</small></div>' +
      '<button class="icon-btn plain" data-close aria-label="关闭" style="width:32px;height:32px"><svg class="ico"><use href="#i-close"></use></svg></button>' +
      '</div>' +
      ctxHtml +
      '<div class="ai-msgs" id="ai-msgs"></div>' +
      '<div class="ai-quick" id="ai-quick">' + chips + '</div>' +
      '<form class="ai-form" id="ai-form">' +
      '<textarea id="ai-input" rows="1" placeholder="继续追问，例如：为什么 B 不对？"></textarea>' +
      '<button class="btn primary ai-send" type="submit" id="ai-send" aria-label="发送"><svg class="ico"><use href="#i-send"></use></svg></button>' +
      '</form>' +
      '</div>',
      { className: 'ai-modal' }
    );

    const form = document.getElementById('ai-form');
    const input = document.getElementById('ai-input');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const text = input.value;
        input.value = '';
        input.style.height = '';
        send(text);
      });
    }
    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const text = input.value;
          input.value = '';
          input.style.height = '';
          send(text);
        }
      });
      input.addEventListener('input', function () {
        input.style.height = 'auto';
        input.style.height = Math.min(110, input.scrollHeight) + 'px';
      });
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 60);
    }

    renderChat();
    if (autoText && !st.messages.length) send(autoText);
  }

  function renderChat() {
    const st = chatState;
    if (!st) return;
    const box = document.getElementById('ai-msgs');
    if (!box) return;
    let html = '<div class="ai-msg bot ai-welcome">我可以帮你分析错因、拆解选项、串联知识点。下面这些可以直接点：</div>';
    st.messages.forEach(function (m) {
      if (m.role === 'user') {
        html += '<div class="ai-msg user">' + esc(m.content) + '</div>';
      } else if (m.role === 'error') {
        html += '<div class="ai-msg error"><b>没能回答</b><br>' + esc(m.content) +
          '<button class="ai-retry" type="button" data-act="aiRetry">重试</button></div>';
      } else {
        html += '<div class="ai-msg bot">' + md(m.content) + '</div>';
      }
    });
    if (st.busy) {
      html += '<div class="ai-msg bot ai-typing"><i></i><i></i><i></i></div>';
    }
    box.innerHTML = html;
    box.scrollTop = box.scrollHeight;

    const quick = document.getElementById('ai-quick');
    if (quick) quick.style.display = st.messages.length ? 'none' : '';
    const sendBtn = document.getElementById('ai-send');
    if (sendBtn) sendBtn.disabled = st.busy;
    const input = document.getElementById('ai-input');
    if (input) input.disabled = st.busy;
  }

  async function send(text) {
    const st = chatState;
    if (!st || st.busy) return;
    const t = String(text || '').trim();
    if (!t) return;
    st.busy = true;
    st.messages.push({ role: 'user', content: t });
    renderChat();
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }]
      .concat([{ role: 'user', content: questionContext(st.q, st.ctx) }])
      .concat(st.messages.filter(function (m) { return m.role === 'user' || m.role === 'assistant'; })
        .slice(-12)
        .map(function (m) {
          return { role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content };
        }));
    try {
      const reply = await request(messages, { maxTokens: 900, temperature: 0.5 });
      st.messages.push({ role: 'assistant', content: cleanupReply(reply) });
    } catch (e) {
      st.messages.push({ role: 'error', content: e.message });
    }
    st.busy = false;
    if (chatState === st) renderChat();
  }

  async function retry() {
    const st = chatState;
    if (!st || st.busy) return;
    let i = st.messages.length - 1;
    while (i >= 0 && st.messages[i].role !== 'user') i--;
    if (i < 0) return;
    const text = st.messages[i].content;
    st.messages.splice(i);
    await send(text);
  }

  /* ========================= 生成解析 ========================= */

  async function generateExplanation(q) {
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: explainPrompt(q) }
    ];
    const text = await request(messages, { maxTokens: 700, temperature: 0.3 });
    return cleanupReply(text);
  }

  function explainButtons(q, ctx) {
    if (!q) return '';
    ctx = ctx || {};
    const kind = ctx.ok === false ? 'wrong' : 'ask';
    const label = ctx.ok === false ? 'AI 分析错因' : (ctx.ok === true ? '问问 AI' : 'AI 讲解');
    const ans = (ctx.userAnswer || []).join(',');
    return '<div class="ai-actions">' +
      '<button class="btn soft sm ai-btn" data-act="aiAsk" data-id="' + esc(q.id) + '" data-kind="' + kind + '" data-ans="' + esc(ans) + '" data-ok="' + (ctx.ok === true ? '1' : ctx.ok === false ? '0' : '') + '">' +
      '<svg class="ico"><use href="#i-spark"></use></svg>' + label + '</button>' +
      (String(q.explanation || '').trim() ? '' :
        '<button class="btn ghost sm ai-btn" data-act="aiExplain" data-id="' + esc(q.id) + '">' +
        '<svg class="ico"><use href="#i-book"></use></svg>AI 生成解析</button>') +
      '</div>';
  }

  /* ========================= 设置界面 ========================= */

  function statusText() {
    const c = getCfg();
    if (!c.enabled) return '未启用 · 答错问 AI 错因，答对也能追问';
    if (!c.baseUrl || !c.model) return '待配置 · 点击填写接口地址和模型';
    if (!c.apiKey && !/(^|\/\/)(localhost|127\.0\.0\.1)/i.test(c.baseUrl)) return '待配置 · 还缺 API Key';
    const p = PRESETS[c.provider] ? PRESETS[c.provider].name : '自定义';
    return '已启用 · ' + p + ' / ' + c.model;
  }

  function settingsRow() {
    return '<button class="settings-row clickable" style="width:100%;text-align:left;border:none;background:transparent" data-act="aiSettings">' +
      '<span class="s-ico ai-ico"><svg class="ico"><use href="#i-spark"></use></svg></span>' +
      '<span class="s-main"><b>AI 学习助手</b><small id="ai-status-text">' + esc(statusText()) + '</small></span>' +
      '<svg class="ico" style="color:var(--text-3)"><use href="#i-right"></use></svg></button>';
  }

  function providerOptions(selected) {
    return Object.keys(PRESETS).map(function (k) {
      return '<option value="' + k + '"' + (selected === k ? ' selected' : '') + '>' + esc(PRESETS[k].name) + '</option>';
    }).join('');
  }

  function openSettingsModal() {
    const c = getCfg();
    App.openModal(
      '<h3>AI 学习助手</h3>' +
      '<p class="modal-sub">接入一个 OpenAI 兼容接口后，答错可以问 AI 错因，答对也能继续追问，还能为题目自动生成解析。密钥只保存在本机浏览器里。</p>' +
      '<div class="ai-free-tip"><b>想不花钱？</b>推荐「智谱 GLM-4-Flash」：模型本身免费，注册后创建 API Key 即可，实测稳定可用。也可以选「讯飞星火 Lite」（永久免费，QPS 约 2）、「百度千帆 ERNIE-Speed」（长期免费）；「通义千问」新用户每个模型约 100 万 tokens。智谱 GLM-4.7-Flash 同样免费，但高峰期常排队。DeepSeek 的网页和 App 免费，但 API 按量付费。</div>' +
      '<label class="ai-field"><span>服务商</span><select id="ai-provider">' + providerOptions(c.provider) + '</select></label>' +
      '<label class="ai-field"><span>接口地址</span><input id="ai-base" type="text" spellcheck="false" placeholder="https://api.deepseek.com/v1" value="' + esc(c.baseUrl) + '"></label>' +
      '<label class="ai-field"><span>模型</span><input id="ai-model" type="text" spellcheck="false" placeholder="deepseek-chat" value="' + esc(c.model) + '"></label>' +
      '<label class="ai-field"><span>API Key</span><span class="ai-key-wrap"><input id="ai-key" type="password" spellcheck="false" placeholder="sk-..." value="' + esc(c.apiKey) + '"><button type="button" class="ai-eye" data-act="aiToggleKey">显示</button></span></label>' +
      '<div class="ai-switch-row"><span class="s-main"><b>启用 AI 助手</b><small>关闭后练习页不显示 AI 按钮，已生成解析不受影响</small></span>' +
      '<span class="switch"><input type="checkbox" id="ai-enabled"' + (c.enabled ? ' checked' : '') + '><i></i></span></div>' +
      '<div class="ai-test" id="ai-test-result"></div>' +
      '<div class="modal-actions">' +
      '<button class="btn ghost" data-act="aiTest">测试连接</button>' +
      '<button class="btn primary" data-act="aiSaveConfig">保存</button></div>' +
      '<div class="ai-settings-links">' +
      '<button type="button" class="link-btn" data-act="aiBatch">批量生成当前题库缺失解析</button>' +
      '<button type="button" class="link-btn" data-act="importExplanations">导入解析文件（按题干补充现有题库）</button>' +
      '<button type="button" class="link-btn" data-act="aiClearChats">清除 AI 对话记录</button>' +
      '</div>' +
      '<p class="ai-note">提示：提问时会把题干、选项、正确答案和你的答案发送给你配置的 AI 服务。手机通过局域网使用时，请求经电脑上的本地服务转发。AI 生成内容仅供参考，请以教材为准。</p>',
      { className: 'ai-config-modal' }
    );

    const provider = document.getElementById('ai-provider');
    if (provider) {
      provider.addEventListener('change', function () {
        const p = PRESETS[provider.value];
        if (p && provider.value !== 'custom') {
          const base = document.getElementById('ai-base');
          const model = document.getElementById('ai-model');
          if (base) base.value = p.baseUrl;
          if (model) model.value = p.model;
        }
      });
    }
  }

  function readForm() {
    const g = function (id) { const el = document.getElementById(id); return el ? el.value : ''; };
    return normalizeCfg({
      enabled: !!(document.getElementById('ai-enabled') && document.getElementById('ai-enabled').checked),
      provider: g('ai-provider') || 'custom',
      baseUrl: g('ai-base'),
      model: g('ai-model'),
      apiKey: g('ai-key'),
      temperature: 0.4,
      maxTokens: 900
    });
  }

  /* ========================= 批量生成 ========================= */

  function openBatchModal() {
    const bank = S.bank;
    if (!bank || !bank.questions || !bank.questions.length) { App.toast('请先选择题库'); return; }
    const missing = bank.questions.filter(function (q) { return !String(q.explanation || '').trim(); });
    if (!missing.length) { App.toast('当前题库所有题目都已有解析'); return; }
    const max = missing.length;
    const def = Math.min(20, max);
    App.openModal(
      '<h3>批量生成解析</h3>' +
      '<p class="modal-sub">当前题库《' + esc(bank.name) + '》还有 <b>' + missing.length + '</b> 道题没有解析。生成会逐题请求 AI，遇到免费模型排队会自动等待重试，随时可以停止，已经生成的结果会立即保存。下次再点会从剩余的题目继续。</p>' +
      '<label class="ai-field"><span>本次最多生成</span><input id="ai-batch-count" type="number" min="1" max="' + max + '" value="' + def + '"></label>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="ai-batch-start">开始生成</button></div>' +
      '<p class="ai-note">建议一次生成 20～50 道，免费模型更稳定；生成过程中请不要关闭页面。</p>',
      { className: 'ai-config-modal' }
    );
    const start = document.getElementById('ai-batch-start');
    if (start) start.addEventListener('click', function () {
      const input = document.getElementById('ai-batch-count');
      let n = parseInt(input && input.value, 10) || def;
      n = Math.max(1, Math.min(max, n));
      App.closeModal();
      runBatch(missing.slice(0, n));
    });
  }

  async function runBatch(targets) {
    let cancelled = false;
    let done = 0;
    let fails = 0;
    let consecutiveFails = 0;
    let firstError = '';
    const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    App.showLoading('AI 正在生成解析…', true, {
      onCancel: function () { cancelled = true; App.setLoading('正在停止…'); },
      cancelText: '停止'
    });

    async function explainOne(q) {
      let last = null;
      const waits = [8000, 20000, 45000, 90000];
      for (let a = 0; a <= waits.length; a++) {
        if (cancelled) throw new Error('已停止');
        try {
          return await generateExplanation(q);
        } catch (e) {
          last = e;
          if (cancelled) throw e;
          const msg = String(e.message || '');
          const retriable = /访问量过大|稍后再试|繁忙|排队|429|502|503|504|timeout|超时|network|网络|无法连接|overloaded|busy|1305|ECONNRESET|EAI_AGAIN/i.test(msg);
          if (!retriable || a >= waits.length) throw e;
          App.setLoading('免费模型排队，' + Math.round(waits[a] / 1000) + ' 秒后重试…', null,
            '第 ' + (a + 1) + ' 次重试：' + String(q.stem || '').replace(/\s+/g, ' ').slice(0, 36));
          await sleep(waits[a]);
        }
      }
      throw last || new Error('生成失败');
    }

    for (let i = 0; i < targets.length; i++) {
      if (cancelled) break;
      const q = targets[i];
      App.setLoading('AI 正在生成解析（' + (i + 1) + ' / ' + targets.length + '，成功 ' + done + '）', (i / targets.length) * 100,
        String(q.stem || '').replace(/\s+/g, ' ').slice(0, 40));
      try {
        const text = await explainOne(q);
        q.explanation = text;
        q.explanationSource = 'ai';
        done++;
        consecutiveFails = 0;
        await App.saveBank();
      } catch (e) {
        if (cancelled) break;
        fails++;
        consecutiveFails++;
        if (!firstError) firstError = e.message;
        if (consecutiveFails >= 6 && done === 0) break;
      }
      await sleep(400);
    }
    App.hideLoading();
    if (done) {
      App.toast('已生成并保存 ' + done + ' 道题的解析' + (fails ? '，' + fails + ' 道失败' : '') + (cancelled ? '（已停止）' : ''), 4400);
      App.render();
    } else if (firstError) {
      App.toast('生成失败：' + firstError, 4800);
    } else {
      App.toast('已停止，未生成新解析');
    }
  }

  /* ========================= 动作 ========================= */

  A.aiSettings = function () {
    openSettingsModal();
  };

  A.aiToggleKey = function () {
    const input = document.getElementById('ai-key');
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
  };

  A.aiSaveConfig = async function () {
    const next = readForm();
    if (next.enabled || next.baseUrl || next.model) {
      if (!/^https?:\/\//i.test(next.baseUrl)) { App.toast('接口地址要以 http:// 或 https:// 开头'); return; }
      if (!next.model) { App.toast('请填写模型名称'); return; }
      if (!next.apiKey && !/(^|\/\/)(localhost|127\.0\.0\.1)/i.test(next.baseUrl)) {
        App.toast('请填写 API Key'); return;
      }
    }
    try {
      await saveConfig(next);
      App.closeModal();
      App.render();
      App.toast(next.enabled ? 'AI 助手已启用' : 'AI 配置已保存');
    } catch (e) {
      App.toast('保存失败：' + e.message);
    }
  };

  A.aiTest = async function () {
    const box = document.getElementById('ai-test-result');
    const c = readForm();
    if (!c.baseUrl || !c.model) {
      if (box) { box.className = 'ai-test bad'; box.textContent = '请先填写接口地址和模型'; }
      return;
    }
    if (box) { box.className = 'ai-test'; box.textContent = '正在连接 ' + c.model + '…'; }
    try {
      const reply = await request([
        { role: 'system', content: '你是连接测试助手。' },
        { role: 'user', content: '请只回复四个字：连接成功' }
      ], { maxTokens: 24, temperature: 0, timeout: 45000 }, c);
      if (box) {
        box.className = 'ai-test ok';
        box.textContent = '连接成功：' + String(reply).replace(/\s+/g, ' ').slice(0, 40);
      }
    } catch (e) {
      if (box) { box.className = 'ai-test bad'; box.textContent = e.message; }
    }
  };

  A.aiAsk = function (el) {
    const q = S.qmap[el.dataset.id];
    if (!q) { App.toast('题目不存在或题库已切换'); return; }
    const ans = el.dataset.ans ? el.dataset.ans.split(',').filter(Boolean) : [];
    const ok = el.dataset.ok === '1' ? true : el.dataset.ok === '0' ? false : null;
    const kind = el.dataset.kind || 'ask';
    const ctx = { userAnswer: ans, ok: ok, kind: kind };
    const auto = (kind === 'wrong' || ok === false) ? autoPromptFor(q, ctx) : '';
    openChat(q, ctx, auto);
  };

  A.aiQuick = function (el) {
    send(el.dataset.text || el.textContent);
  };

  A.aiRetry = function () {
    retry();
  };

  A.aiExplain = async function (el) {
    const q = S.qmap[el.dataset.id];
    if (!q) { App.toast('题目不存在或题库已切换'); return; }
    if (!isReady()) { openNeedConfig(); return; }
    if (el.dataset.busy === '1') return;
    el.dataset.busy = '1';
    el.disabled = true;
    const old = el.innerHTML;
    el.innerHTML = '正在生成…';
    try {
      const text = await generateExplanation(q);
      q.explanation = text;
      q.explanationSource = 'ai';
      await App.saveBank();
      App.render();
      App.toast('解析已生成并保存到题库');
    } catch (e) {
      el.disabled = false;
      el.dataset.busy = '';
      el.innerHTML = old;
      App.toast('生成失败：' + e.message, 4200);
    }
  };

  A.aiBatch = function () {
    openBatchModal();
  };

  A.aiClearChats = function () {
    Object.keys(chats).forEach(function (k) { delete chats[k]; });
    App.toast('已清除 AI 对话记录');
  };

  /* ========================= 对外接口 ========================= */

  loadConfig();

  global.XS.AI = {
    request: request,
    isReady: isReady,
    getConfig: getCfg,
    saveConfig: saveConfig,
    openForQuestion: openChat,
    feedbackButtons: explainButtons,
    generateExplanation: generateExplanation,
    presets: PRESETS
  };
  App.AI = global.XS.AI;
  App.aiSettingsRow = settingsRow;
})(window);
