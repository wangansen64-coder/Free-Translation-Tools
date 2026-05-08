(() => {
  let tooltip = null;
  let hideTimer = null;
  let settings = { mode: 'auto', autoTranslate: true };

  // 加载设置
  chrome.storage.sync.get({ mode: 'auto', autoTranslate: true }, (s) => { settings = s; });

  // 监听设置更新
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SETTINGS_UPDATED') settings = msg.settings;
    if (msg.type === 'TRANSLATE_SELECTION' && msg.text) {
      handleSelection(msg.text, window.scrollX + window.innerWidth / 2, window.scrollY + 100);
    }
  });

  // 创建翻译气泡
  function createTooltip() {
    const el = document.createElement('div');
    el.id = 'translate-tooltip';
    el.innerHTML = `
      <div class="tt-header">
        <span class="tt-lang-badge" id="tt-lang-badge">EN → ZH</span>
        <button class="tt-close" id="tt-close">×</button>
      </div>
      <div class="tt-body">
        <div class="tt-loading" id="tt-loading">
          <span class="tt-dot"></span><span class="tt-dot"></span><span class="tt-dot"></span>
        </div>
        <div class="tt-result" id="tt-result"></div>
        <div class="tt-error" id="tt-error"></div>
      </div>
    `;
    document.body.appendChild(el);

    document.getElementById('tt-close').addEventListener('click', hideTooltip);
    el.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    el.addEventListener('mouseleave', () => scheduleHide(1500));

    return el;
  }

  function getTooltip() {
    if (!tooltip || !document.getElementById('translate-tooltip')) {
      tooltip = createTooltip();
    }
    return tooltip;
  }

  function showTooltip(x, y) {
    const tt = getTooltip();
    tt.style.display = 'block';
    tt.style.opacity = '0';
    tt.style.transform = 'translateY(6px)';

    // 定位：默认显示在选区上方
    const margin = 10;
    let left = x;
    let top = y - 10;

    requestAnimationFrame(() => {
      const rect = tt.getBoundingClientRect();
      const vpW = window.innerWidth;
      const vpH = window.innerHeight;
      const scrollX = window.scrollX;
      const scrollY = window.scrollY;

      // 水平方向防溢出
      if (left + rect.width + margin > vpW + scrollX) {
        left = vpW + scrollX - rect.width - margin;
      }
      if (left < scrollX + margin) left = scrollX + margin;

      // 垂直：优先显示在上方，空间不足则显示在下方
      if (top - rect.height - margin < scrollY) {
        top = y + 28;
      } else {
        top = top - rect.height;
      }

      tt.style.left = left + 'px';
      tt.style.top = top + 'px';
      tt.style.opacity = '1';
      tt.style.transform = 'translateY(0)';
    });
  }

  function hideTooltip() {
    if (tooltip) {
      tooltip.style.opacity = '0';
      tooltip.style.transform = 'translateY(6px)';
      setTimeout(() => {
        if (tooltip) tooltip.style.display = 'none';
      }, 200);
    }
  }

  function scheduleHide(delay = 800) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideTooltip, delay);
  }

  function setLoading(loading) {
    const loadEl = document.getElementById('tt-loading');
    const resultEl = document.getElementById('tt-result');
    const errorEl = document.getElementById('tt-error');
    if (loading) {
      loadEl.style.display = 'flex';
      resultEl.style.display = 'none';
      errorEl.style.display = 'none';
    } else {
      loadEl.style.display = 'none';
    }
  }

  function showResult(text, fromLang, toLang, provider) {
    setLoading(false);
    const resultEl = document.getElementById('tt-result');
    const badgeEl = document.getElementById('tt-lang-badge');
    resultEl.textContent = text;
    resultEl.style.display = 'block';
    const providerTag = provider ? ` · ${provider}` : '';
    badgeEl.textContent = `${fromLang} → ${toLang}${providerTag}`;
  }

  function showError(msg) {
    setLoading(false);
    const errorEl = document.getElementById('tt-error');
    errorEl.textContent = msg;
    errorEl.style.display = 'block';
  }

  // 检测是否包含中文字符
  function isChinese(text) {
    return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(text);
  }

  async function handleSelection(selectedText, x, y) {
    const text = selectedText.trim();
    if (!text || text.length < 1) return;
    // 过滤纯数字/符号
    if (/^[\d\s\W]+$/.test(text)) return;

    getTooltip();
    showTooltip(x, y);
    setLoading(true);

    // 根据设置决定目标语言
    let targetLang;
    if (settings.mode === 'to-zh') targetLang = 'zh-CN';
    else if (settings.mode === 'to-en') targetLang = 'en';
    else targetLang = isChinese(text) ? 'en' : 'zh-CN';

    // 发消息给 background.js 调用 LLM API
    chrome.runtime.sendMessage(
      { type: 'TRANSLATE_REQUEST', text, targetLang },
      (response) => {
        if (chrome.runtime.lastError) {
          showError('插件通信失败，请刷新页面');
          return;
        }
        if (response.error) {
          showError(response.error);
          return;
        }
        const { translated, detectedLang, provider } = response;
        const displayFrom = detectedLang === 'zh-CN' ? 'ZH'
          : detectedLang === 'auto' ? 'AUTO'
          : detectedLang.toUpperCase();
        const displayTo = targetLang === 'zh-CN' ? 'ZH' : 'EN';
        showResult(translated, displayFrom, displayTo, provider);
      }
    );
  }

  // 监听鼠标抬起事件
  document.addEventListener('mouseup', (e) => {
    // 未开启自动翻译则不触发
    if (!settings.autoTranslate) return;
    // 点击气泡本身不触发
    if (tooltip && tooltip.contains(e.target)) return;

    setTimeout(() => {
      const selection = window.getSelection();
      const selectedText = selection ? selection.toString() : '';

      if (selectedText.trim().length > 0) {
        clearTimeout(hideTimer);
        // 获取选区末尾位置
        let x = e.pageX;
        let y = e.pageY;
        if (selection.rangeCount > 0) {
          const range = selection.getRangeAt(0);
          const rect = range.getBoundingClientRect();
          x = rect.left + rect.width / 2 + window.scrollX;
          y = rect.top + window.scrollY;
        }
        handleSelection(selectedText, x, y);
      } else {
        scheduleHide(300);
      }
    }, 10);
  });

  // 点击空白处隐藏
  document.addEventListener('mousedown', (e) => {
    if (tooltip && !tooltip.contains(e.target)) {
      scheduleHide(150);
    }
  });

  // 滚动时隐藏
  document.addEventListener('scroll', () => scheduleHide(200), { passive: true });
})();
