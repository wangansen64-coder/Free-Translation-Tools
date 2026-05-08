(() => {
  if (!location.hostname.includes('youtube.com')) return;

  let enabled = false;
  let captionObserver = null;
  let overlay = null;
  let cache = new Map();
  let debounceTimer = null;
  let hideTimer = null;
  let initTimer = null;
  let lastText = '';      // 上一次 DOM 中读到的文字
  let prevText = '';      // 上上一次，用于判断是否是同句增词

  chrome.storage.sync.get({ youtubeSubtitles: false }, (s) => {
    enabled = s.youtubeSubtitles;
    if (enabled && isWatchPage()) scheduleInit();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type !== 'SETTINGS_UPDATED') return;
    const prev = enabled;
    if (msg.settings.youtubeSubtitles !== undefined) {
      enabled = !!msg.settings.youtubeSubtitles;
    }
    if (enabled && !prev && isWatchPage()) scheduleInit();
    else if (!enabled && prev) cleanup();
  });

  window.addEventListener('yt-navigate-finish', () => {
    cleanup();
    if (enabled && isWatchPage()) scheduleInit();
  });

  function isWatchPage() { return location.pathname === '/watch'; }

  function scheduleInit(delay = 1500) {
    clearTimeout(initTimer);
    initTimer = setTimeout(tryInit, delay);
  }

  function tryInit() {
    const player = document.querySelector('#movie_player');
    if (!player) { scheduleInit(600); return; }

    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'yt-bilingual-overlay';
      Object.assign(overlay.style, {
        position: 'absolute',
        bottom: '13%',
        left: '0',
        right: '0',
        textAlign: 'center',
        zIndex: '2147483640',
        pointerEvents: 'none',
        display: 'none'
      });
      player.appendChild(overlay);
    }

    const captionContainer = document.querySelector('.ytp-caption-window-container');
    if (captionContainer) {
      startObserving(captionContainer);
    } else {
      waitForCaptionContainer();
    }
  }

  function waitForCaptionContainer() {
    let waited = 0;
    const poll = setInterval(() => {
      waited += 500;
      const container = document.querySelector('.ytp-caption-window-container');
      if (container) {
        clearInterval(poll);
        startObserving(container);
      } else if (waited > 60000) {
        clearInterval(poll);
      }
    }, 500);
  }

  function startObserving(container) {
    if (captionObserver) captionObserver.disconnect();

    captionObserver = new MutationObserver(() => {
      const segments = container.querySelectorAll('.ytp-caption-segment');
      const text = Array.from(segments).map(s => s.textContent).join(' ').trim();

      if (!text) {
        // 字幕消失：延迟 400ms 再隐藏，防止句间短暂空白造成闪烁
        clearTimeout(debounceTimer);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (!lastText && overlay) overlay.style.display = 'none';
        }, 400);
        prevText = lastText;
        lastText = '';
        return;
      }

      clearTimeout(hideTimer); // 有新字幕，取消隐藏计划

      if (text === lastText) return;

      const wasEmpty = !lastText;
      const isGrowing = !wasEmpty && text.startsWith(lastText);

      prevText = lastText;
      lastText = text;

      // 命中缓存：立即显示，不必等 API
      if (cache.has(text)) {
        clearTimeout(debounceTimer);
        renderTranslation(cache.get(text));
        return;
      }

      clearTimeout(debounceTimer);

      if (wasEmpty || !isGrowing) {
        // 全新字幕（从空开始 或 切换到完全不同的一句）：立即翻译
        doTranslate(text);
      } else {
        // 同一句话仍在增词：等 60ms 稳定后再翻译，避免多余 API 调用
        debounceTimer = setTimeout(() => doTranslate(lastText), 60);
      }
    });

    captionObserver.observe(container, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  async function doTranslate(text) {
    if (cache.has(text)) {
      if (lastText === text) renderTranslation(cache.get(text));
      return;
    }

    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_REQUEST',
        text,
        targetLang: 'zh-CN'
      });

      if (resp && !resp.error && resp.translated) {
        cache.set(text, resp.translated);
        if (lastText === text) renderTranslation(resp.translated);
      }
    } catch (_) {}
  }

  function renderTranslation(translated) {
    if (!overlay) return;
    overlay.innerHTML = `<div style="
      display:inline-block;
      background:rgba(0,0,0,0.78);
      color:#FFD700;
      padding:4px 16px 5px;
      border-radius:3px;
      font-size:15px;
      line-height:1.55;
      font-family:Arial,'Microsoft YaHei',sans-serif;
      max-width:82%;
      text-shadow:1px 1px 2px rgba(0,0,0,0.9);
      word-break:break-word;
    ">${esc(translated)}</div>`;
    overlay.style.display = 'block';
  }

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function cleanup() {
    clearTimeout(debounceTimer);
    clearTimeout(hideTimer);
    clearTimeout(initTimer);
    if (captionObserver) { captionObserver.disconnect(); captionObserver = null; }
    if (overlay) { overlay.remove(); overlay = null; }
    lastText = '';
    prevText = '';
  }
})();
