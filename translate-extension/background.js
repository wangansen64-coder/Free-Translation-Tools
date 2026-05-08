// background service worker — 负责调用翻译 API（避免 CORS，保护 API Key）

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'translate-selection',
    title: '翻译选中文字',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'translate-selection' && info.selectionText) {
    chrome.tabs.sendMessage(tab.id, {
      type: 'TRANSLATE_SELECTION',
      text: info.selectionText
    });
  }
});

// 监听 content.js 的翻译请求
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'TRANSLATE_REQUEST') {
    handleTranslateRequest(msg.text, msg.targetLang)
      .then(sendResponse)
      .catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (msg.type === 'PAGE_TRANSLATE_REQUEST') {
    handlePageTranslateRequest(msg.texts)
      .then(sendResponse)
      .catch(err => sendResponse({ error: err.message }));
    return true;
  }
});

async function handleTranslateRequest(text, targetLang) {
  const settings = await chrome.storage.sync.get({
    provider: 'google',
    apiKey: '',
    model: ''
  });

  if (settings.provider === 'claude') {
    return translateWithClaude(text, targetLang, settings.apiKey, settings.model);
  } else if (settings.provider === 'deepseek') {
    return translateWithDeepSeek(text, targetLang, settings.apiKey, settings.model);
  } else if (settings.provider === 'gemini') {
    return translateWithGemini(text, targetLang, settings.apiKey, settings.model);
  } else {
    return translateWithGoogle(text, targetLang);
  }
}

// ── Google Translate（无需 Key）──────────────────────────────────────────────
async function translateWithGoogle(text, targetLang) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Google Translate HTTP ${resp.status}`);
  const data = await resp.json();
  const translated = data[0].map(seg => seg[0]).join('');
  const detectedLang = data[2] || 'auto';
  return { translated, detectedLang, provider: 'Google' };
}

// ── Claude（Anthropic）──────────────────────────────────────────────────────
async function translateWithClaude(text, targetLang, apiKey, model) {
  if (!apiKey) throw new Error('请先在设置中填写 Claude API Key');
  const targetName = targetLang === 'zh-CN' ? '简体中文' : 'English';
  const usedModel = model || 'claude-haiku-4-5-20251001';

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: usedModel,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `Translate the following text to ${targetName}. Return only the translated text, no explanations, no quotes.\n\n${text}`
      }]
    })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Claude API ${resp.status}: ${err.error?.message || resp.statusText}`);
  }
  const data = await resp.json();
  const translated = data.content?.[0]?.text?.trim() || '';
  return { translated, detectedLang: 'auto', provider: 'Claude' };
}

// ── Gemini（Google）─────────────────────────────────────────────────────────
async function translateWithGemini(text, targetLang, apiKey, model) {
  if (!apiKey) throw new Error('请先在设置中填写 Gemini API Key');
  const targetName = targetLang === 'zh-CN' ? '简体中文' : 'English';
  const usedModel = model || 'gemini-2.0-flash';

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${usedModel}:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `Translate the following text to ${targetName}. Return only the translated text, no explanations, no quotes.\n\n${text}`
          }]
        }],
        generationConfig: { maxOutputTokens: 1024 }
      })
    }
  );

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Gemini API ${resp.status}: ${err.error?.message || resp.statusText}`);
  }
  const data = await resp.json();
  const translated = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  return { translated, detectedLang: 'auto', provider: 'Gemini' };
}

// ── DeepSeek（OpenAI 兼容格式）──────────────────────────────────────────────
async function translateWithDeepSeek(text, targetLang, apiKey, model) {
  if (!apiKey) throw new Error('请先在设置中填写 DeepSeek API Key');
  const targetName = targetLang === 'zh-CN' ? '简体中文' : 'English';
  const usedModel = model || 'deepseek-chat';

  const resp = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: usedModel,
      max_tokens: 1024,
      messages: [
        {
          role: 'system',
          content: `You are a professional translator. Translate text to ${targetName}. Return only the translated text, no explanations.`
        },
        {
          role: 'user',
          content: text
        }
      ]
    })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`DeepSeek API ${resp.status}: ${err.error?.message || resp.statusText}`);
  }
  const data = await resp.json();
  const translated = data.choices?.[0]?.message?.content?.trim() || '';
  return { translated, detectedLang: 'auto', provider: 'DeepSeek' };
}

// ── 整页翻译（批量，使用当前配置的引擎）────────────────────────────────────────

async function handlePageTranslateRequest(texts) {
  const settings = await chrome.storage.sync.get({
    provider: 'google', apiKey: '', model: ''
  });

  if (settings.provider === 'google') {
    // Google Translate：全部并行，速度最快
    const translations = await Promise.all(
      texts.map(t =>
        translateWithGoogle(t, 'zh-CN').then(r => r.translated).catch(() => t)
      )
    );
    return { translations };
  }

  // LLM 引擎：整批一次调用，返回 JSON 数组
  const prompt = `Translate each text in the JSON array below to 简体中文. Return ONLY a valid JSON array of translated strings in the same order, no extra text.\n\n${JSON.stringify(texts)}`;
  // max_tokens 根据文本数量动态计算（每条平均预留 80 token）
  const maxTokens = Math.min(Math.max(texts.length * 80, 1024), 8192);

  let raw = '';
  if (settings.provider === 'claude') {
    raw = await batchCallClaude(prompt, settings.apiKey, settings.model, maxTokens);
  } else if (settings.provider === 'deepseek') {
    raw = await batchCallDeepSeek(prompt, settings.apiKey, settings.model, maxTokens);
  } else if (settings.provider === 'gemini') {
    raw = await batchCallGemini(prompt, settings.apiKey, settings.model, maxTokens);
  }

  // 从回复中提取 JSON 数组（兼容模型输出 markdown 代码块的情况）
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return { translations: texts };
  try {
    const translations = JSON.parse(match[0]);
    if (!Array.isArray(translations) || translations.length !== texts.length) {
      return { translations: texts };
    }
    return { translations };
  } catch (_) {
    return { translations: texts };
  }
}

async function batchCallClaude(prompt, apiKey, model, maxTokens = 2048) {
  if (!apiKey) throw new Error('请先在设置中填写 Claude API Key');
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: model || 'claude-haiku-4-5-20251001',
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!resp.ok) throw new Error(`Claude API ${resp.status}`);
  const data = await resp.json();
  return data.content?.[0]?.text?.trim() || '';
}

async function batchCallDeepSeek(prompt, apiKey, model, maxTokens = 2048) {
  if (!apiKey) throw new Error('请先在设置中填写 DeepSeek API Key');
  const resp = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: model || 'deepseek-chat',
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: 'You are a professional translator. Follow the user instruction exactly.' },
        { role: 'user', content: prompt }
      ]
    })
  });
  if (!resp.ok) throw new Error(`DeepSeek API ${resp.status}`);
  const data = await resp.json();
  return data.choices?.[0]?.message?.content?.trim() || '';
}

async function batchCallGemini(prompt, apiKey, model, maxTokens = 2048) {
  if (!apiKey) throw new Error('请先在设置中填写 Gemini API Key');
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-2.0-flash'}:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens }
      })
    }
  );
  if (!resp.ok) throw new Error(`Gemini API ${resp.status}`);
  const data = await resp.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
}
