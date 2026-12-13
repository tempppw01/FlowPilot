(function attachBackgroundTokenHarborRegisterRunner(root, factory) {
  root.MultiPageBackgroundTokenHarborRegisterRunner = factory();
})(typeof self !== 'undefined' ? self : globalThis, function createBackgroundTokenHarborRegisterRunnerModule() {
  const SOURCE_ID = 'tokenharbor-register-page';
  const SIGNUP_URL = 'https://tokenharbor.ai/login?mode=signup';
  const DASHBOARD_URL = 'https://tokenharbor.ai/dashboard';
  const API_KEYS_URL = 'https://tokenharbor.ai/dashboard/api-keys';
  const API_KEYS_FILE_NAME = 'FlowPilot/tokenharbor-api-keys.txt';
  const INJECT_FILES = ['flows/openai/index.js', 'flows/kiro/index.js', 'flows/grok/index.js', 'flows/claude/index.js', 'flows/devin/index.js', 'flows/tokenharbor/index.js', 'flows/index.js', 'core/flow-kernel/flow-registry.js', 'core/flow-kernel/source-registry.js', 'flows/tokenharbor/content/register-page.js'];
  const LINK_MAX_ATTEMPTS = 30;
  const LINK_INTERVAL_MS = 5000;
  const TOKENHARBOR_COOKIE_DOMAIN = 'tokenharbor.ai';
  const TOKENHARBOR_COOKIE_URLS = Object.freeze(['https://tokenharbor.ai/']);
  function clean(value) { return String(value ?? '').trim(); }
  function errorText(error) { return error instanceof Error ? error.message : clean(error) || 'Unknown error'; }
  function createTokenHarborRegisterRunner(deps = {}) {
    const {
      addLog = async () => {},
      chrome = globalThis.chrome,
      completeNodeFromBackground,
      ensureContentScriptReadyOnTab = null,
      fetchGeneratedEmail = null,
      generatePassword = null,
      getState = async () => ({}),
      getTabId = async () => null,
      isTabAlive = async () => false,
      markCurrentRegistrationAccountUsed = null,
      pollFlowVerificationCode = null,
      pollSmsBowerMailLink = null,
      pollCustomMailLink = null,
      queryTabsInAutomationWindow = null,
      registerTab = async () => {},
      resolveSignupEmailForFlow = null,
      reuseOrCreateTab = async () => null,
      sendToContentScriptResilient = null,
      setState = async () => {},
      setPasswordState = async () => {},
      sleepWithStop = async (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      throwIfStopped = () => {},
      waitForTabStableComplete = null,
      SMSBOWER_MAIL_PROVIDER = 'smsbower-mail',
      SMSBOWER_MAIL_SERVICE_CODE = 'acz',
      TOKENHARBOR_REGISTER_INJECT_FILES = INJECT_FILES,
    } = deps;
    async function log(message, level = 'info', nodeId = '') { await addLog(message, level, nodeId ? { nodeId } : {}); }
    async function complete(nodeId, patch = {}) { await setState(patch); await completeNodeFromBackground(nodeId, patch); }
    async function getTab(state = {}, openIfMissing = false) {
      let tabId = Number(state.tokenHarborRegisterTabId || state.tabRegistry?.[SOURCE_ID]?.tabId || 0);
      if (tabId > 0 && chrome?.tabs?.get && (await chrome.tabs.get(tabId).catch(() => null))?.id !== tabId) tabId = 0;
      if (!tabId) tabId = Number(await getTabId(SOURCE_ID) || 0);
      if (!tabId && typeof queryTabsInAutomationWindow === 'function') {
        const tabs = await queryTabsInAutomationWindow({});
        const matchingTab = tabs.find((tab) => {
          if (!Number.isInteger(tab?.id)) return false;
          try {
            const url = new URL(tab.url || '');
            return url.protocol === 'https:'
              && ['tokenharbor.ai', 'www.tokenharbor.ai'].includes(url.hostname.toLowerCase());
          } catch { return false; }
        });
        if (matchingTab) {
          tabId = matchingTab.id;
          await registerTab(SOURCE_ID, tabId);
          await setState({ tokenHarborRegisterTabId: tabId });
          await log('已识别当前自动化窗口中手动打开的 Token Harbor 标签页。', 'info');
        }
      }
      if (tabId > 0) return tabId;
      if (!openIfMissing) throw new Error('找不到 Token Harbor 注册标签页，请重新执行步骤 1。');
      tabId = await reuseOrCreateTab(SOURCE_ID, SIGNUP_URL, { inject: TOKENHARBOR_REGISTER_INJECT_FILES, injectSource: SOURCE_ID });
      if (!Number.isInteger(tabId)) throw new Error('无法打开 Token Harbor 注册页。');
      await registerTab(SOURCE_ID, tabId); return tabId;
    }
    async function ready(tabId) {
      if (typeof waitForTabStableComplete === 'function') await waitForTabStableComplete(tabId, { timeoutMs: 90000, retryDelayMs: 350, stableMs: 800 });
      if (typeof ensureContentScriptReadyOnTab === 'function') await ensureContentScriptReadyOnTab(SOURCE_ID, tabId, { inject: INJECT_FILES, injectSource: SOURCE_ID, timeoutMs: 30000, retryDelayMs: 500 });
    }
    async function command(nodeId, action, payload = {}) {
      if (typeof sendToContentScriptResilient !== 'function') throw new Error('Token Harbor 页面通信能力不可用。');
      const result = await sendToContentScriptResilient(SOURCE_ID, { type: 'TOKENHARBOR_EXECUTE_NODE', nodeId, action, payload, source: 'background' }, { timeoutMs: 45000, retryDelayMs: 700 });
      if (result?.error) throw new Error(result.error);
      if (result?.needsHuman) {
        const error = new Error('TOKENHARBOR_HUMAN_VERIFICATION_REQUIRED::请在 Token Harbor 注册页完成可见的人机验证，然后点击“继续”。');
        error.code = 'TOKENHARBOR_HUMAN_VERIFICATION_REQUIRED';
        error.needsHuman = true;
        error.reason = result.reason || 'captcha_or_human_check';
        error.url = result.url || '';
        throw error;
      }
      return result || {};
    }
    async function confirmHumanVerification(nodeId, current = {}) {
      const result = await command(nodeId, 'confirm-human-verification');
      if (nodeId === 'tokenharbor-submit-signup' && !result.signupSubmitted) {
        throw new Error('人机验证已完成，但注册页仍停留在提交表单；请在注册页确认页面状态后再继续。');
      }
      const patch = nodeId === 'tokenharbor-submit-signup'
        ? {
          tokenHarborRegistrationStatus: 'verification_pending',
          tokenHarborPageUrl: result.url || '',
        }
        : { tokenHarborPageUrl: result.url || '' };
      await log(`Token Harbor 人机验证已确认，继续节点 ${nodeId}。`, 'ok', nodeId);
      await complete(nodeId, patch);
      return { ...result, resumed: true, ...current };
    }
    async function saveApiKeysFile(keys = []) {
      if (typeof chrome?.downloads?.download !== 'function') return '';
      const downloadId = await downloadTextContent(keys.join('\n'), API_KEYS_FILE_NAME);
      let filePath = API_KEYS_FILE_NAME;
      try {
        if (typeof chrome.downloads.search === 'function' && downloadId !== undefined) {
          const items = await chrome.downloads.search({ id: downloadId });
          if (items?.[0]?.filename) filePath = items[0].filename;
        }
      } catch {
        // 查询真实路径失败时保留相对文件名，不影响文件写入结果。
      }
      return filePath;
    }
    // Firefox rejects data: URLs in downloads.download, while Chrome MV3 service
    // workers have no URL.createObjectURL. Try the scheme that fits the current
    // context first, then fall back to the other one.
    async function downloadTextContent(content, filename) {
      const options = { filename, conflictAction: 'overwrite', saveAs: false };
      const buildDataUrl = () => ({
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(content)}`,
        revoke: null,
      });
      const buildBlobUrl = () => {
        if (typeof Blob !== 'function') return null;
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
        try {
          const objectUrl = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
          return {
            url: objectUrl,
            revoke: () => { try { URL.revokeObjectURL(objectUrl); } catch (_) { /* ignore */ } },
          };
        } catch (_) {
          return null;
        }
      };
      const preferBlob = typeof self !== 'undefined' && Boolean(self.MultiPageBrowserCompat?.isFirefox);
      const builders = preferBlob ? [buildBlobUrl, buildDataUrl] : [buildDataUrl, buildBlobUrl];
      let lastError = null;
      for (const build of builders) {
        const target = typeof build === 'function' ? build() : null;
        if (!target?.url) continue;
        try {
          const downloadId = await chrome.downloads.download({ ...options, url: target.url });
          if (target.revoke) {
            const timer = setTimeout(target.revoke, 30000);
            if (timer && typeof timer.unref === 'function') timer.unref();
          }
          return downloadId;
        } catch (error) {
          lastError = error;
          if (target.revoke) target.revoke();
        }
      }
      throw lastError || new Error('无法写入本地 key 文件。');
    }
    async function loadPersistedApiKeys() {
      if (typeof chrome?.storage?.local?.get !== 'function') return [];
      try {
        const stored = await chrome.storage.local.get('tokenHarborApiKeys');
        return Array.isArray(stored?.tokenHarborApiKeys) ? stored.tokenHarborApiKeys.map(clean).filter(Boolean) : [];
      } catch {
        return [];
      }
    }
    async function persistApiKeysList(keys = []) {
      if (typeof chrome?.storage?.local?.set !== 'function') return;
      try { await chrome.storage.local.set({ tokenHarborApiKeys: keys }); } catch {}
    }
    async function clearTokenHarborCookies(nodeId, options = {}) {
      const cookies = chrome?.cookies;
      if (cookies?.getAll && cookies?.remove) {
        const tab = Number.isInteger(options.tabId) && chrome?.tabs?.get
          ? await chrome.tabs.get(options.tabId).catch(() => null)
          : null;
        const storeId = clean(tab?.cookieStoreId);
        if (!storeId) {
          await log('步骤 1：未能确定当前自动化标签页的浏览器容器，跳过 cookies 清理以保护其他容器。', 'warn', nodeId);
          return;
        }
        const storeIds = [storeId];
        const queries = storeIds.flatMap((storeId) => TOKENHARBOR_COOKIE_URLS.map((url) => ({ ...(storeId ? { storeId } : {}), url })));
        const lists = await Promise.all(queries.map((query) => cookies.getAll(query).catch(() => [])));
        const unique = new Map();
        for (const cookie of lists.flat()) {
          const domain = clean(cookie.domain).replace(/^\.+/, '').toLowerCase();
          if (domain !== TOKENHARBOR_COOKIE_DOMAIN && !domain.endsWith(`.${TOKENHARBOR_COOKIE_DOMAIN}`)) continue;
          const key = `${cookie.storeId || ''}|${domain}|${cookie.path}|${cookie.name}|${JSON.stringify(cookie.partitionKey || {})}`;
          if (!unique.has(key)) unique.set(key, { ...cookie, normalizedDomain: domain });
        }
        const targets = [...unique.values()];
        await log(`步骤 1：找到 ${targets.length} 个 Token Harbor cookies，正在清理...`, 'info', nodeId);
        const results = await Promise.allSettled(targets.map((cookie) => {
          const details = { url: `https://${cookie.normalizedDomain}${cookie.path || '/'}`, name: cookie.name };
          details.storeId = storeId;
          if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
          return cookies.remove(details);
        }));
        const rejected = results.filter((result) => result.status === 'rejected').length;
        const remainingLists = await Promise.all(queries.map((query) => cookies.getAll(query).catch(() => [])));
        const remaining = remainingLists.flat().filter((cookie) => {
          const domain = clean(cookie.domain).replace(/^\.+/, '').toLowerCase();
          return domain === TOKENHARBOR_COOKIE_DOMAIN || domain.endsWith(`.${TOKENHARBOR_COOKIE_DOMAIN}`);
        });
        if (remaining.length) throw new Error(`仍有 ${remaining.length} 个 Token Harbor cookies 未能删除${rejected ? `（${rejected} 个删除请求失败）` : ''}，已停止打开注册页面。`);
        await log(`步骤 1：当前自动化容器中的 Token Harbor cookies 清理完成（共处理 ${targets.length} 个）。`, 'info', nodeId);
        return;
      }
      await log('步骤 1：当前浏览器不支持按容器清理 Token Harbor cookies，已保留现有会话。', 'warn', nodeId);
    }
    async function execute(state = {}) {
      const nodeId = clean(state.nodeId); throwIfStopped();
      const current = { ...(await getState()), ...state };
      try {
        if (current.humanVerificationResume) {
          return confirmHumanVerification(nodeId, current);
        }
        if (nodeId === 'tokenharbor-open-signup') {
          if (!clean(current.mailProvider)) current.mailProvider = SMSBOWER_MAIL_PROVIDER;
          if (clean(current.mailProvider).toLowerCase() === SMSBOWER_MAIL_PROVIDER) current.smsbowerMailServiceCode = SMSBOWER_MAIL_SERVICE_CODE;
          const tabId = await reuseOrCreateTab(SOURCE_ID, SIGNUP_URL, { inject: TOKENHARBOR_REGISTER_INJECT_FILES, injectSource: SOURCE_ID });
          if (!Number.isInteger(tabId)) throw new Error('无法打开 Token Harbor 注册页。');
          await clearTokenHarborCookies(nodeId, { tabId });
          if (chrome?.tabs?.reload) await chrome.tabs.reload(tabId).catch(() => {});
          await registerTab(SOURCE_ID, tabId);
          const patch = { tokenHarborRegisterTabId: tabId, tokenHarborEmail: null, tokenHarborVerificationLink: null, tokenHarborRegistrationStatus: 'started' };
          await log('步骤 1：已打开 Token Harbor 注册页。', 'ok', nodeId); await complete(nodeId, patch); return;
        }
        if (nodeId === 'tokenharbor-submit-signup') {
          const tabId = await getTab(current); if (chrome?.tabs?.update) await chrome.tabs.update(tabId, { active: true }).catch(() => {}); await ready(tabId);
          const mailProvider = clean(current.mailProvider).toLowerCase() || SMSBOWER_MAIL_PROVIDER;
          const useSmsBower = mailProvider === SMSBOWER_MAIL_PROVIDER;
          const useIcloud = mailProvider === 'icloud';
          const configuredEmail = clean(current.email).toLowerCase();
          const providerExtras = useSmsBower ? { smsbowerMailServiceCode: SMSBOWER_MAIL_SERVICE_CODE } : {};
          const emailState = { ...current, mailProvider, ...providerExtras };
          const configuredGenerator = clean(current.emailGenerator).toLowerCase();
          const emailGenerator = useSmsBower
            ? SMSBOWER_MAIL_PROVIDER
            : (useIcloud ? 'icloud' : configuredGenerator);
          const emailOptions = {
            generateNew: !configuredEmail,
            preserveAccountIdentity: true,
            mailProvider,
            generator: emailGenerator,
            ...providerExtras,
          };
          let email = configuredEmail;
          if (!email) {
            // IMAP 只负责收信（域名地址转发到该邮箱），注册邮箱必须来自用户配置的生成器。
            if (!emailGenerator || emailGenerator === 'manual' || emailGenerator === 'custom') {
              throw new Error('Token Harbor 注册需要先设置邮箱生成方式（例如 Cloudflare 自定义域名），用转发到邮箱服务的域名地址注册。');
            }
            if (typeof fetchGeneratedEmail !== 'function') throw new Error('Token Harbor 注册缺少共享邮箱生成能力。');
            email = clean(await fetchGeneratedEmail(emailState, emailOptions)).toLowerCase();
          }
          if (!email) throw new Error('未能从邮箱配置获取 Token Harbor 注册邮箱。');
          let password = clean(current.password || current.customPassword);
          if (password.length < 12 || new TextEncoder().encode(password).length > 72) password = clean(typeof generatePassword === 'function' ? generatePassword() : '');
          if (!password || password.length < 12 || new TextEncoder().encode(password).length > 72) throw new Error('无法生成符合 Token Harbor 要求的密码（至少 12 个字符且不超过 72 字节）。');
          const providerState = { mailProvider, ...providerExtras };
          await setState({ ...providerState, email, emailGenerator, accountIdentifierType: 'email', accountIdentifier: email });
          const result = await command(nodeId, 'submit-signup', { email, password }); const requestedAt = Date.now(); await setPasswordState(password);
          await setState({ ...providerState, email, emailGenerator, accountIdentifierType: 'email', accountIdentifier: email });
          const patch = { email, tokenHarborEmail: email, ...providerState, emailGenerator, accountIdentifierType: 'email', accountIdentifier: email, tokenHarborVerificationRequestedAt: requestedAt, tokenHarborRegistrationStatus: 'verification_pending', tokenHarborPageUrl: result.url || '' };
          await log(`步骤 2：已提交 Token Harbor 注册信息（${email}），邀请码留空。`, 'ok', nodeId); await complete(nodeId, patch); return;
        }
        if (nodeId === 'tokenharbor-enable-free-models') {
          const isDashboardUrl = (url) => /^https:\/\/(?:www\.)?tokenharbor\.ai\/(?:dashboard|account)(?:[/?#]|$)/i.test(clean(url));
          let tabId = await getTab(current, true);
          let openedTab = chrome?.tabs?.get ? await chrome.tabs.get(tabId).catch(() => null) : null;
          // 注册点击后若仍停在注册页，先等页面自行跳转，避免主动导航打断仍在提交中的注册请求。
          if (/\/login(?:[/?#]|$)/i.test(clean(openedTab?.url))) {
            const settleStartedAt = Date.now();
            while (!isDashboardUrl(openedTab?.url) && chrome?.tabs?.get && Date.now() - settleStartedAt < 20000) {
              await sleepWithStop(500);
              openedTab = await chrome.tabs.get(tabId).catch(() => null);
            }
          }
          const onDashboard = isDashboardUrl(openedTab?.url);
          if (!onDashboard && chrome?.tabs?.update) await chrome.tabs.update(tabId, { url: DASHBOARD_URL, active: true }).catch(() => {});
          else if (!onDashboard) tabId = Number(await reuseOrCreateTab(SOURCE_ID, DASHBOARD_URL, { inject: TOKENHARBOR_REGISTER_INJECT_FILES, injectSource: SOURCE_ID })) || tabId;
          await registerTab(SOURCE_ID, tabId);
          await ready(tabId);
          let result = null;
          try { result = await command(nodeId, 'enable-free-models'); }
          catch (error) {
            if (error?.code === 'TOKENHARBOR_HUMAN_VERIFICATION_REQUIRED' || error?.needsHuman) throw error;
            await log(`步骤 3：处理“Enable free models”弹窗失败：${errorText(error)}`, 'warn', nodeId);
          }
          const freeModelsEnabled = Boolean(result?.freeModelsEnabled);
          if (freeModelsEnabled) await log('步骤 3：已点击 “Enable free models”。', 'ok', nodeId);
          else await log('步骤 3：未检测到 “Enable free models” 弹窗（可能已启用或稍后可手动启用），继续后续步骤。', 'warn', nodeId);
          await complete(nodeId, { tokenHarborFreeModelsEnabled: freeModelsEnabled, tokenHarborRegistrationStatus: 'free_models_ready' }); return;
        }
        if (nodeId === 'tokenharbor-fetch-verification-link') {
          const email = clean(current.tokenHarborEmail || current.email).toLowerCase(); if (!email) throw new Error('缺少 Token Harbor 注册邮箱，请先执行步骤 2。');
          await log('步骤 4：正在等待邮箱收到验证链接（通常需要 3-60 秒）...', 'info', nodeId);
          let polled;
          const provider = clean(current.mailProvider).toLowerCase() || SMSBOWER_MAIL_PROVIDER;
          const pollState = { ...current, mailProvider: provider, activeFlowId: 'tokenharbor', flowId: 'tokenharbor', email, tokenHarborEmail: email };
          if (clean(current.emailGenerator).toLowerCase() === 'icloud' || provider === 'icloud') {
            if (typeof pollFlowVerificationCode !== 'function') throw new Error('Token Harbor iCloud 邮箱链接轮询能力不可用。');
            polled = await pollFlowVerificationCode({ actionLabel: 'Token Harbor 邮箱验证链接', flowId: 'tokenharbor', nodeId, state: { ...pollState, mailProvider: 'icloud' }, step: 3 });
          } else if (provider === 'imap' || provider === 'custom') {
            if (typeof pollCustomMailLink !== 'function') throw new Error('Token Harbor IMAP/自定义邮箱链接轮询能力不可用。');
            polled = await pollCustomMailLink(3, pollState, {
              actionLabel: 'Token Harbor 邮箱验证链接',
              hostFilters: ['tokenharbor.ai', 'www.tokenharbor.ai'],
              linkPathPattern: '^/verify-email/?$',
              targetEmail: email,
              intervalMs: LINK_INTERVAL_MS,
              maxAttempts: LINK_MAX_ATTEMPTS,
            });
          } else if (provider === SMSBOWER_MAIL_PROVIDER) {
            if (typeof pollSmsBowerMailLink !== 'function') throw new Error('Token Harbor 邮箱链接验证需要 SMSBower TempMail 能力。');
            if (!current.currentSmsBowerMailActivation?.id) throw new Error('未找到 SMSBower TempMail 邮箱激活记录；请重新执行步骤 2。');
            polled = await pollSmsBowerMailLink(3, pollState, { actionLabel: 'Token Harbor 邮箱验证链接', hostFilters: ['tokenharbor.ai'], targetEmail: email, intervalMs: LINK_INTERVAL_MS, maxAttempts: LINK_MAX_ATTEMPTS });
          } else {
            if (typeof pollFlowVerificationCode !== 'function') throw new Error('Token Harbor 邮箱链接轮询能力不可用。');
            polled = await pollFlowVerificationCode({ actionLabel: 'Token Harbor 邮箱验证链接', flowId: 'tokenharbor', nodeId, state: pollState, step: 3 });
          }
          const link = clean(polled?.link || polled?.url); if (!link) throw new Error('未能从邮件中获取 Token Harbor 验证链接。');
          const parsed = new URL(link); if (parsed.protocol !== 'https:' || !['tokenharbor.ai', 'www.tokenharbor.ai'].includes(parsed.hostname) || !/^\/verify-email\/?$/.test(parsed.pathname)) throw new Error('邮件中的链接不是受信任的 Token Harbor 邮箱验证链接。');
          const patch = { tokenHarborVerificationLink: link, tokenHarborVerificationMessageId: clean(polled?.messageId || polled?.mailId), tokenHarborRegistrationStatus: 'verification_link_received' };
          await log('步骤 4：已获取 Token Harbor 邮箱验证链接。', 'ok', nodeId); await complete(nodeId, patch); return;
        }
        if (nodeId === 'tokenharbor-open-verification-link') {
          const link = clean(current.tokenHarborVerificationLink); if (!link) throw new Error('缺少 Token Harbor 验证链接，请先执行步骤 4。');
          const parsed = new URL(link); if (parsed.protocol !== 'https:' || !['tokenharbor.ai', 'www.tokenharbor.ai'].includes(parsed.hostname) || !/^\/verify-email\/?$/.test(parsed.pathname)) throw new Error('Token Harbor 验证链接无效或不受信任。');
          const tabId = await getTab(current, true); await registerTab(SOURCE_ID, tabId);
          if (chrome?.tabs?.update) await chrome.tabs.update(tabId, { url: link, active: true }); else await reuseOrCreateTab(SOURCE_ID, link, { inject: TOKENHARBOR_REGISTER_INJECT_FILES, injectSource: SOURCE_ID });
          if (typeof waitForTabStableComplete === 'function') await waitForTabStableComplete(tabId, { timeoutMs: 90000, retryDelayMs: 350, stableMs: 800 }); await sleepWithStop(1500);
          const verifiedTab = chrome?.tabs?.get ? await chrome.tabs.get(tabId).catch(() => null) : null;
          const resultUrl = clean(verifiedTab?.url);
          let verificationSucceeded = false;
          try {
            const result = new URL(resultUrl);
            verificationSucceeded = ['tokenharbor.ai', 'www.tokenharbor.ai'].includes(result.hostname)
              && result.pathname.replace(/\/$/, '') === '/dashboard'
              && result.searchParams.get('verify') === 'success';
          } catch {}
          if (!verificationSucceeded) throw new Error(`尚未确认邮箱验证成功（当前页面：${resultUrl || '未知'}）；请检查验证结果后重试。`);
          const patch = { tokenHarborRegistrationStatus: 'verified', tokenHarborVerifiedAt: Date.now() };
          if (typeof markCurrentRegistrationAccountUsed === 'function') await markCurrentRegistrationAccountUsed({ ...current, ...patch }, { logPrefix: 'Token Harbor 注册成功', level: 'ok' });
          await log('步骤 5：已打开 Token Harbor 验证链接。', 'ok', nodeId); await complete(nodeId, patch); return;
        }
        if (nodeId === 'tokenharbor-create-api-key') {
          let tabId = await getTab(current, true);
          if (chrome?.tabs?.update) await chrome.tabs.update(tabId, { url: API_KEYS_URL, active: true }).catch(() => {});
          else tabId = Number(await reuseOrCreateTab(SOURCE_ID, API_KEYS_URL, { inject: TOKENHARBOR_REGISTER_INJECT_FILES, injectSource: SOURCE_ID })) || tabId;
          await registerTab(SOURCE_ID, tabId);
          await ready(tabId);
          const emailLocal = clean(current.tokenHarborEmail || current.email).split('@')[0];
          const apiKeyLabel = clean(current.tokenHarborApiKeyLabel) || emailLocal;
          const result = await command(nodeId, 'create-api-key', { label: apiKeyLabel });
          const apiKey = clean(result?.apiKey);
          if (!apiKey) throw new Error('已打开 API keys 页面并填写 key 名称，但未能创建或读取 Token Harbor API key。');
          const stateKeys = Array.isArray(current.tokenHarborApiKeys) ? current.tokenHarborApiKeys.map(clean).filter(Boolean) : [];
          const persistedKeys = await loadPersistedApiKeys();
          const keys = [...new Set([...persistedKeys, ...stateKeys, apiKey])];
          await persistApiKeysList(keys);
          let savedFilePath = '';
          try { savedFilePath = await saveApiKeysFile(keys); }
          catch (error) { await log(`步骤 6：写入本地 key 文件失败：${errorText(error)}`, 'warn', nodeId); }
          const patch = { tokenHarborApiKey: apiKey, tokenHarborApiKeys: keys, tokenHarborApiKeyLabel: clean(result?.label) || apiKeyLabel, tokenHarborApiKeyCreatedAt: Date.now(), tokenHarborApiKeyFile: savedFilePath, tokenHarborRegistrationStatus: 'api_key_created' };
          await log(`步骤 6：已创建 Token Harbor API key：${apiKey}`, 'ok', nodeId);
          if (savedFilePath) await log(`步骤 6：API key 已写入本地文件 ${savedFilePath}，每个 key 一行。`, 'ok', nodeId);
          else await log('步骤 6：未写入本地 key 文件（下载被浏览器拒绝或权限不足），key 已保存在扩展状态中。', 'warn', nodeId);
          await complete(nodeId, patch); return;
        }
        throw new Error(`未知 Token Harbor 注册节点：${nodeId || '(empty)'}`);
      } catch (error) { await log(`Token Harbor 注册步骤失败：${errorText(error)}`, 'error', nodeId); throw error; }
    }
    return { execute };
  }
  return { createTokenHarborRegisterRunner, SIGNUP_URL };
});
