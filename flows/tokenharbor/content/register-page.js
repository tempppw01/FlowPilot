(function attachTokenHarborRegisterPage(root) {
  const COMMAND = 'TOKENHARBOR_EXECUTE_NODE';
  const SOURCE_ID = 'tokenharbor-register-page';
  const LISTENER_SENTINEL = '__multipageTokenHarborRegisterPageListener__';
  const CAPTCHA_PATTERN = /captcha|recaptcha|hcaptcha|turnstile|verify you are human|security challenge|人机验证|安全验证/i;
  const HUMAN_CHECK_WAIT_TIMEOUT_MS = 10000;
  const HUMAN_CHECK_POLL_INTERVAL_MS = 500;
  const SUBMIT_STRONG_PATTERN = /^(create account|create|创建账号|创建帐户|注册)$/i;
  const SUBMIT_LOOSE_PATTERN = /^(create account|create|sign up|continue|创建账号|创建帐户|注册|继续)$/i;
  function textOf(el) { return String(el?.innerText || el?.textContent || el?.getAttribute?.('aria-label') || el?.value || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!(el instanceof HTMLElement)) return false;
    const style = getComputedStyle(el); const rect = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
  }
  function needsHuman() {
    if (document.querySelector('iframe[src*="captcha" i], iframe[src*="turnstile" i], iframe[src*="challenges.cloudflare.com" i], [class*="captcha" i], [id*="captcha" i], [class*="turnstile" i], [id*="cf-chl" i], [class*="cf-challenge" i]')) return true;
    const bodyText = String(document.body?.innerText || '');
    return /(?:complete|solve|pass|finish|请完成|请通过|需要完成).{0,40}(?:captcha|recaptcha|hcaptcha|turnstile|human verification|security challenge|人机验证|安全验证)|(?:captcha|recaptcha|hcaptcha|turnstile|human verification|security challenge|人机验证|安全验证).{0,40}(?:required|is required|to continue|请完成|请通过)|quick human check|keep sign-ups fair|正在验证/i.test(bodyText);
  }
  async function waitForHumanCheckToClear(timeoutMs = HUMAN_CHECK_WAIT_TIMEOUT_MS) {
    if (!needsHuman()) return true;
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    while (Date.now() < deadline) {
      await sleep(HUMAN_CHECK_POLL_INTERVAL_MS);
      if (!needsHuman()) return true;
    }
    return !needsHuman();
  }
  function setValue(el, value) {
    const proto = typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function response(extra = {}) { return { ok: true, url: location.href, ...extra }; }
  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
  function click(el) { if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); el.click(); return true; }
  function isDisabled(el) { return Boolean(el?.disabled) || String(el?.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true'; }
  function findActionByText(pattern) {
    return [...document.querySelectorAll('button, a, [role="button"], [role="link"], input[type="button"], input[type="submit"]')]
      .find((el) => visible(el) && !isDisabled(el) && pattern.test(textOf(el))) || null;
  }
  async function waitFor(predicate, timeoutMs = 20000, intervalMs = 300) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      let value = null;
      try { value = predicate(); } catch { value = null; }
      if (value) return value;
      await sleep(intervalMs);
    }
    return null;
  }
  function isChecked(el) { return el?.checked === true || el?.getAttribute?.('aria-checked') === 'true'; }
  function findAgeCheckbox() {
    const candidates = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')].filter(visible);
    if (!candidates.length) return null;
    const agePattern = /at least 18|18 years|18\s*岁|已满\s*18/i;
    return candidates.find((el) => {
      const label = el.labels?.[0];
      const container = el.closest?.('label, [role="group"], form') || el.parentElement;
      return agePattern.test([textOf(el), textOf(label), textOf(container)].join(' '));
    }) || candidates[0];
  }
  function ensureAgeConfirmed() {
    const box = findAgeCheckbox();
    if (!box) throw new Error('未找到 “I confirm that I am at least 18 years old.” 复选框。');
    if (!isChecked(box)) {
      click(box);
      if (!isChecked(box)) {
        const label = box.labels?.[0] || box.closest?.('label');
        if (label) click(label);
      }
    }
    if (!isChecked(box)) throw new Error('无法勾选 18 岁年龄确认复选框，请手动勾选后重试。');
    return true;
  }
  function extractApiKey() {
    const tokenPattern = /\b(?:sk|th|tk|key|api)[-_][A-Za-z0-9_-]{16,}\b/i;
    const genericPattern = /\b(?=[A-Za-z0-9_-]{24,}\b)(?=[^\s]*[A-Za-z])(?=[^\s]*\d)[A-Za-z0-9_-]{24,}\b/;
    const pick = (raw) => {
      const value = String(raw || '').trim();
      if (!value) return '';
      const match = value.match(tokenPattern) || value.match(genericPattern);
      return match ? match[0] : '';
    };
    for (const el of document.querySelectorAll('input, textarea')) {
      if (!visible(el)) continue;
      const found = pick(el.value);
      if (found) return found;
    }
    for (const el of document.querySelectorAll('code, pre, [class*="key" i], [class*="token" i], [data-testid*="key" i]')) {
      if (!visible(el)) continue;
      const found = pick(el.textContent);
      if (found) return found;
    }
    return '';
  }
  function buildDefaultApiKeyLabel() {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  }
  function findApiKeyLabelInput() {
    const inputs = [...document.querySelectorAll('input:not([type="hidden"]), textarea')].filter(visible);
    if (!inputs.length) return null;
    const byPlaceholder = inputs.find((el) => /label|e\.g\.|cursor|production|side\s*project|名称|名字/i.test(String(el.getAttribute?.('placeholder') || '')));
    if (byPlaceholder) return byPlaceholder;
    const labelHeading = [...document.querySelectorAll('label, div, span, p')]
      .find((el) => visible(el) && /^label$/i.test(textOf(el)));
    if (labelHeading) {
      const container = labelHeading.closest?.('form, section, [role="dialog"]') || labelHeading.parentElement;
      const scoped = container ? [...container.querySelectorAll('input:not([type="hidden"]), textarea')].find(visible) : null;
      if (scoped) return scoped;
    }
    const dialog = [...document.querySelectorAll('[role="dialog"], dialog, [aria-modal="true"]')].find(visible);
    if (dialog) {
      const scoped = [...dialog.querySelectorAll('input:not([type="hidden"]), textarea')].find(visible);
      if (scoped) return scoped;
    }
    return inputs.find((el) => String(el.getAttribute?.('type') || 'text').toLowerCase() === 'text') || null;
  }
  function findApiKeyCreateButton() {
    return [...document.querySelectorAll('button, [role="button"], input[type="submit"]')]
      .find((el) => visible(el) && !isDisabled(el) && /^(create key|create|generate|save|创建|生成|保存)$/i.test(textOf(el))) || null;
  }
  function pickSignupSubmitCandidate(candidates = [], context = {}) {
    const { form = null, dialog = null } = context;
    const inForm = (el) => Boolean(form) && (el.form === form || (typeof form.contains === 'function' && form.contains(el)));
    const inDialog = (el) => Boolean(dialog) && (typeof dialog.contains === 'function' && dialog.contains(el));
    // “Sign up / Sign in” 是页签按钮，必须优先点表单内真正的提交按钮。
    return candidates.find((el) => SUBMIT_STRONG_PATTERN.test(textOf(el)) && (inForm(el) || inDialog(el)))
      || candidates.find((el) => SUBMIT_STRONG_PATTERN.test(textOf(el)))
      || candidates.find((el) => inForm(el) && (String(el.getAttribute?.('type') || '').toLowerCase() === 'submit' || SUBMIT_LOOSE_PATTERN.test(textOf(el))))
      || candidates.find((el) => inDialog(el) && SUBMIT_LOOSE_PATTERN.test(textOf(el)))
      || null;
  }
  function findSignupSubmitButton(form, emailInput, passwordInput) {
    const candidates = [...document.querySelectorAll('button, [role="button"], input[type="submit"]')]
      .filter((el) => visible(el) && !isDisabled(el));
    const dialog = emailInput?.closest?.('[role="dialog"], dialog, [aria-modal="true"]')
      || passwordInput?.closest?.('[role="dialog"], dialog, [aria-modal="true"]')
      || null;
    return pickSignupSubmitCandidate(candidates, { form, dialog });
  }
  function isStillOnSignupForm(startUrl) {
    if (location.href !== startUrl) return false;
    const emailInput = [...document.querySelectorAll('input[type="email"], input[autocomplete="email"], input[name*="email" i]')].find(visible);
    const passwordInput = [...document.querySelectorAll('input[type="password"], input[autocomplete="new-password"]')].find(visible);
    return Boolean(emailInput && passwordInput);
  }
  async function clickSignupSubmit(button, form, startUrl) {
    if (button) click(button);
    else if (typeof form?.requestSubmit === 'function') form.requestSubmit();
    else return false;

    const progress = await waitForSignupSubmitProgress(button, startUrl, 4000);
    if (progress === 'human') {
      return { needsHuman: true, reason: 'captcha_or_human_check', url: location.href };
    }
    if (progress === true) return true;

    // 只有确认没有人机校验时才允许使用一次表单提交兜底，避免挑战期间重复提交。
    if (needsHuman()) {
      return { needsHuman: true, reason: 'captcha_or_human_check', url: location.href };
    }
    if (typeof form?.requestSubmit === 'function') {
      form.requestSubmit();
      await sleep(1500);
      return !isStillOnSignupForm(startUrl);
    }
    if (button) {
      click(button);
      await sleep(1500);
      return !isStillOnSignupForm(startUrl);
    }
    return false;
  }
  async function waitForSignupSubmitProgress(button, startUrl, timeoutMs) {
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    while (Date.now() < deadline) {
      await sleep(300);
      if (!isStillOnSignupForm(startUrl)) return true;
      if (needsHuman()) return 'human';
      if (button && button.isConnected === false) return true;
      if (button && (
        button.disabled
        || String(button.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true'
        || String(button.getAttribute?.('aria-busy') || '').toLowerCase() === 'true'
      )) return true;
    }
    return false;
  }
  async function submitSignup(payload = {}) {
    const email = String(payload.email || '').trim();
    const password = String(payload.password || '');
    if (!email) throw new Error('缺少 Token Harbor 注册邮箱。');
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) throw new Error('Token Harbor 密码需要至少 12 个字符且不能超过 72 字节。');
    const emailInput = [...document.querySelectorAll('input[type="email"], input[autocomplete="email"], input[name*="email" i]')].find(visible);
    const passwordInput = [...document.querySelectorAll('input[type="password"], input[autocomplete="new-password"]')].find(visible);
    if (!emailInput || !passwordInput) throw new Error('当前页面未找到 Token Harbor 邮箱或密码输入框。');
    emailInput.focus(); setValue(emailInput, email); passwordInput.focus(); setValue(passwordInput, password);
    const ageConfirmed = ensureAgeConfirmed();
    const form = emailInput.form || passwordInput.form || emailInput.closest?.('form') || null;
    const startUrl = location.href;
    const button = findSignupSubmitButton(form, emailInput, passwordInput);
    if (!button && typeof form?.requestSubmit !== 'function') throw new Error('当前页面未找到 Create account 按钮。');
    const submitted = await clickSignupSubmit(button, form, startUrl);
    if (submitted?.needsHuman) return submitted;
    if (!submitted) throw new Error('已点击 Create account，但页面未进入下一步；请确认注册信息或稍后重试。');
    return response({ signupSubmitted: true, email, ageConfirmed });
  }
  async function confirmHumanVerification() {
    const startUrl = location.href;
    const humanCheckCleared = await waitForHumanCheckToClear(HUMAN_CHECK_WAIT_TIMEOUT_MS);
    if (!humanCheckCleared) {
      return { needsHuman: true, reason: 'captcha_or_human_check', url: location.href };
    }

    // The original signup request already ran before the pause. This check only
    // observes navigation/form progress and deliberately does not submit again.
    const pageProgressed = await waitFor(() => !isStillOnSignupForm(startUrl), 20000, 300);
    return response({
      humanVerificationCleared: true,
      pageProgressed: Boolean(pageProgressed),
      signupSubmitted: Boolean(pageProgressed),
      stillOnSignupForm: isStillOnSignupForm(startUrl),
    });
  }
  async function enableFreeModels() {
    const button = await waitFor(() => findActionByText(/^enable free models$/i), 20000);
    if (!button) return response({ freeModelsEnabled: false, reason: 'button_not_found' });
    click(button);
    await sleep(800);
    return response({ freeModelsEnabled: !findActionByText(/^enable free models$/i) });
  }
  async function createApiKey(payload = {}) {
    const newKeyButton = await waitFor(() => findActionByText(/^(?:\+\s*)?new key$/i), 20000);
    if (!newKeyButton) throw new Error('未找到 “+ New key” 按钮，请确认已打开 API keys 页面。');
    click(newKeyButton);

    // 新建 key 必须先填 LABEL，否则 “Create key” 按钮保持禁用。
    const label = String(payload?.label || '').trim() || buildDefaultApiKeyLabel();
    const labelInput = await waitFor(() => findApiKeyLabelInput(), 10000);
    if (labelInput) {
      labelInput.focus();
      setValue(labelInput, label);
      await sleep(300);
    }

    const confirmButton = findApiKeyCreateButton() || await waitFor(() => findApiKeyCreateButton(), 6000);
    if (confirmButton) {
      click(confirmButton);
    } else if (labelInput?.form && typeof labelInput.form.requestSubmit === 'function') {
      labelInput.form.requestSubmit();
    } else {
      throw new Error('已填写 key 名称，但未找到可点击的 “Create key” 按钮。');
    }

    const apiKey = await waitFor(() => extractApiKey(), 20000);
    if (!apiKey) throw new Error('已点击 Create key，但未能在页面上读取到 API key。');
    return response({ apiKey, label });
  }
  async function execute(action, payload = {}) {
    // 偶发 Cloudflare 人机校验通常 2-5 秒自动通过，先等它放行；超过 10 秒才判定需要人工处理。
    const humanCheckCleared = await waitForHumanCheckToClear(HUMAN_CHECK_WAIT_TIMEOUT_MS);
    if (!humanCheckCleared) return { needsHuman: true, reason: 'captcha_or_human_check', url: location.href };
    if (action === 'submit-signup') return submitSignup(payload);
    if (action === 'confirm-human-verification') return confirmHumanVerification();
    if (action === 'enable-free-models') return enableFreeModels();
    if (action === 'create-api-key') return createApiKey(payload);
    throw new Error('不支持的 Token Harbor 页面操作：' + action);
  }
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage && !window[LISTENER_SENTINEL]) {
    window[LISTENER_SENTINEL] = true;
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'PING') { sendResponse({ ok: true, source: SOURCE_ID }); return false; }
      if (message?.type !== COMMAND) return false;
      execute(String(message.action || ''), message.payload || {}).then(sendResponse).catch((error) => sendResponse({ error: error instanceof Error ? error.message : String(error) }));
      return true;
    });
  }
  root.MultiPageTokenHarborRegisterPage = { execute, pickSignupSubmitCandidate, buildDefaultApiKeyLabel };
})(typeof self !== 'undefined' ? self : globalThis);
