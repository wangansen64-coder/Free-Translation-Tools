(() => {
  const SKIP = 'script,style,noscript,iframe,svg,math,pre,code,textarea,input,[contenteditable],#ptbar';

  let translated = false;
  let originals = new Map(); // textNode -> original nodeValue
  let bar = null;

  chrome.runtime.onMessage.addListener((msg, _, respond) => {
    if (msg.type === 'TRANSLATE_PAGE') {
      translated ? restorePage() : startTranslation();
    } else if (msg.type === 'GET_TRANSLATE_STATE') {
      respond({ translated });
      return true;
    }
  });

  // ── 采集所有可见文本节点 ────────────────────────────────────────────────────
  function gatherTextNodes() {
    const result = [];
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.parentElement?.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        const t = n.nodeValue.trim();
        // 跳过纯数字/符号/空白/过短文本
        if (!t || t.length < 2 || /^[\d\s\W]+$/.test(t)) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = tw.nextNode())) result.push(n);
    return result;
  }

  // ── 开始翻译 ─────────────────────────────────────────────────────────────
  async function startTranslation() {
    const nodes = gatherTextNodes();
    if (!nodes.length) return;

    createBar();

    // 去重：相同文本只翻译一次
    const uniqueTexts = [...new Set(nodes.map(n => n.nodeValue.trim()))];
    const translationMap = new Map(); // 原文 -> 译文

    // LLM 每次最多 120 条（避免超出 token 限制），Google 全部并行
    const CHUNK = 120;
    for (let i = 0; i < uniqueTexts.length; i += CHUNK) {
      const chunk = uniqueTexts.slice(i, i + CHUNK);
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'PAGE_TRANSLATE_REQUEST',
          texts: chunk
        });
        if (res?.translations) {
          chunk.forEach((t, j) => {
            if (res.translations[j]) translationMap.set(t, res.translations[j]);
          });
        }
      } catch (_) {}
      setProgress((i + CHUNK) / uniqueTexts.length);
    }

    // 将翻译结果应用到所有节点
    nodes.forEach(node => {
      const trimmed = node.nodeValue.trim();
      const xlat = translationMap.get(trimmed);
      if (xlat && xlat !== trimmed) {
        originals.set(node, node.nodeValue);
        const lead = node.nodeValue.match(/^\s*/)[0];
        const trail = node.nodeValue.match(/\s*$/)[0];
        node.nodeValue = lead + xlat + trail;
      }
    });

    translated = true;
    setBarDone();
  }

  // ── 恢复原文 ─────────────────────────────────────────────────────────────
  function restorePage() {
    originals.forEach((orig, node) => {
      if (node.isConnected) node.nodeValue = orig;
    });
    originals.clear();
    translated = false;
    setBarRestored();
  }

  // ── 浮动工具栏 ────────────────────────────────────────────────────────────
  function createBar() {
    if (bar) return;

    // 注入工具栏样式
    const style = document.createElement('style');
    style.id = 'ptbar-style';
    style.textContent = `
      #ptbar {
        position: fixed;
        top: 0; left: 0; right: 0;
        z-index: 2147483647;
        background: #1a1a1a;
        color: #fff;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 14px;
        font: 13px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', sans-serif;
        box-shadow: 0 2px 10px rgba(0,0,0,0.4);
        box-sizing: border-box;
      }
      #ptbar-icon { font-size: 15px; flex-shrink: 0; }
      #ptbar-label { font-weight: 600; font-size: 12px; color: #aaa; flex-shrink: 0; }
      #ptbar-text { font-size: 13px; flex-shrink: 0; }
      #ptbar-prog {
        flex: 1;
        height: 3px;
        background: #444;
        border-radius: 2px;
        overflow: hidden;
        min-width: 40px;
      }
      #ptbar-fill {
        height: 100%;
        background: #4ade80;
        border-radius: 2px;
        transition: width 0.25s ease;
        width: 0%;
      }
      .ptbar-btn {
        background: rgba(255,255,255,0.12);
        border: 1px solid rgba(255,255,255,0.15);
        color: #fff;
        padding: 4px 10px;
        border-radius: 5px;
        cursor: pointer;
        font-size: 12px;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background 0.15s;
      }
      .ptbar-btn:hover { background: rgba(255,255,255,0.22); }
      #ptbar-close {
        background: transparent;
        border: none;
        color: #888;
        font-size: 16px;
        cursor: pointer;
        padding: 0 2px;
        flex-shrink: 0;
        line-height: 1;
      }
      #ptbar-close:hover { color: #fff; }
    `;
    document.head.appendChild(style);

    bar = document.createElement('div');
    bar.id = 'ptbar';
    bar.innerHTML = `
      <span id="ptbar-icon">🌐</span>
      <span id="ptbar-label">整页翻译</span>
      <span id="ptbar-text">正在翻译...</span>
      <div id="ptbar-prog"><div id="ptbar-fill"></div></div>
      <button class="ptbar-btn" id="ptbar-toggle" style="display:none"></button>
      <button id="ptbar-close" title="关闭">✕</button>
    `;
    document.body.prepend(bar);

    document.getElementById('ptbar-toggle').addEventListener('click', () => {
      translated ? restorePage() : startTranslation();
    });

    document.getElementById('ptbar-close').addEventListener('click', () => {
      if (translated) restorePage();
      bar.remove();
      document.getElementById('ptbar-style')?.remove();
      bar = null;
    });
  }

  function setProgress(ratio) {
    const fill = document.getElementById('ptbar-fill');
    const text = document.getElementById('ptbar-text');
    const pct = Math.min(Math.round(ratio * 100), 99);
    if (fill) fill.style.width = pct + '%';
    if (text) text.textContent = `正在翻译... ${pct}%`;
  }

  function setBarDone() {
    document.getElementById('ptbar-fill').style.width = '100%';
    document.getElementById('ptbar-text').textContent = '已翻译为中文';
    setTimeout(() => {
      const prog = document.getElementById('ptbar-prog');
      if (prog) prog.style.display = 'none';
    }, 600);
    const toggle = document.getElementById('ptbar-toggle');
    if (toggle) { toggle.textContent = '显示原文'; toggle.style.display = ''; }
  }

  function setBarRestored() {
    const prog = document.getElementById('ptbar-prog');
    if (prog) prog.style.display = 'none';
    const text = document.getElementById('ptbar-text');
    if (text) text.textContent = '已显示原文';
    const toggle = document.getElementById('ptbar-toggle');
    if (toggle) { toggle.textContent = '恢复翻译'; toggle.style.display = ''; }
  }
})();
