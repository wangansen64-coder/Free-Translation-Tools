// 整页翻译按钮
document.getElementById('translatePageBtn').addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (!tab) return;
    // 注意：不在此处 window.close()，否则弹窗关闭会导致消息未发出
    chrome.tabs.sendMessage(tab.id, { type: 'TRANSLATE_PAGE' }).catch(() => {});
  });
});

const MODEL_TIPS = {
  claude: {
    hint: '默认: claude-haiku-4-5-20251001',
    tips: '推荐模型：\n· claude-haiku-4-5-20251001（速度快，成本低）\n· claude-sonnet-4-6（质量更高）'
  },
  deepseek: {
    hint: '默认: deepseek-chat',
    tips: '推荐模型：\n· deepseek-chat（通用，性价比高）\n· deepseek-reasoner（深度推理）'
  },
  gemini: {
    hint: '默认: gemini-2.0-flash',
    tips: '推荐模型：\n· gemini-2.0-flash（速度快，免费额度高）\n· gemini-2.5-pro（质量最高）'
  }
};

const providerEl = document.getElementById('provider');
const llmConfig = document.getElementById('llm-config');
const apiKeyEl = document.getElementById('apiKey');
const modelEl = document.getElementById('model');
const modelHint = document.getElementById('model-hint');
const modelTips = document.getElementById('model-tips');
const toggleKeyBtn = document.getElementById('toggleKey');

// 显示/隐藏 LLM 配置区
function updateProviderUI() {
  const provider = providerEl.value;
  const isLLM = provider === 'claude' || provider === 'deepseek' || provider === 'gemini';
  llmConfig.style.display = isLLM ? 'flex' : 'none';
  if (isLLM && MODEL_TIPS[provider]) {
    modelHint.textContent = MODEL_TIPS[provider].hint;
    modelTips.textContent = MODEL_TIPS[provider].tips;
    modelTips.style.display = 'block';
  }
}

providerEl.addEventListener('change', updateProviderUI);

// 显示/隐藏 API Key
toggleKeyBtn.addEventListener('click', () => {
  const isPassword = apiKeyEl.type === 'password';
  apiKeyEl.type = isPassword ? 'text' : 'password';
  toggleKeyBtn.textContent = isPassword ? '🙈' : '👁';
});

// 加载已保存的设置
chrome.storage.sync.get({
  mode: 'auto',
  autoTranslate: true,
  provider: 'google',
  apiKey: '',
  model: '',
  youtubeSubtitles: false
}, (s) => {
  const radio = document.querySelector(`input[name="mode"][value="${s.mode}"]`);
  if (radio) radio.checked = true;
  document.getElementById('autoTranslate').checked = s.autoTranslate;
  document.getElementById('youtubeSubtitles').checked = s.youtubeSubtitles;
  providerEl.value = s.provider;
  apiKeyEl.value = s.apiKey;
  modelEl.value = s.model;
  updateProviderUI();
});

// 保存设置
document.getElementById('saveBtn').addEventListener('click', () => {
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const autoTranslate = document.getElementById('autoTranslate').checked;
  const youtubeSubtitles = document.getElementById('youtubeSubtitles').checked;
  const provider = providerEl.value;
  const apiKey = apiKeyEl.value.trim();
  const model = modelEl.value.trim();

  chrome.storage.sync.set({ mode, autoTranslate, youtubeSubtitles, provider, apiKey, model }, () => {
    const hint = document.getElementById('saveHint');
    hint.textContent = '已保存 ✓';
    setTimeout(() => { hint.textContent = ''; }, 2000);

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, {
          type: 'SETTINGS_UPDATED',
          settings: { mode, autoTranslate, youtubeSubtitles }
        }).catch(() => {});
      }
    });
  });
});
