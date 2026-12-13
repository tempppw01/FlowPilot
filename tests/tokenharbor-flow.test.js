const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { readStepDefinitionsBundle, readFlowRegistryBundle } = require('./helpers/script-bundles.js');

const runnerSource = fs.readFileSync('flows/tokenharbor/background/register-runner.js', 'utf8');
const registerPageSource = fs.readFileSync('flows/tokenharbor/content/register-page.js', 'utf8');
const registerPageApi = new Function('self', `${registerPageSource}; return self.MultiPageTokenHarborRegisterPage;`)({});

function fakeButton(text, extra = {}) {
  return {
    textContent: text,
    value: '',
    innerText: '',
    disabled: Boolean(extra.disabled),
    getAttribute: (name) => (extra.attrs && extra.attrs[name]) || null,
    ...extra,
  };
}

function createRunner(deps = {}, scope = {}) {
  const api = new Function('self', `${runnerSource}; return self.MultiPageBackgroundTokenHarborRegisterRunner;`)(scope);
  return api.createTokenHarborRegisterRunner(deps);
}

test('Token Harbor registers a six-step signup, free models and api key workflow', () => {
  const scope = {};
  const steps = new Function('self', `${readStepDefinitionsBundle()}; return self.MultiPageStepDefinitions;`)(scope);
  const actual = steps.getSteps({ activeFlowId: 'tokenharbor' });
  assert.deepEqual(actual.map((step) => step.key), [
    'tokenharbor-open-signup', 'tokenharbor-submit-signup', 'tokenharbor-enable-free-models',
    'tokenharbor-fetch-verification-link', 'tokenharbor-open-verification-link', 'tokenharbor-create-api-key',
  ]);
  assert.ok(actual.every((step) => step.flowId === 'tokenharbor'));
  assert.equal(actual.length, 6);
  const registryScope = {};
  const registry = new Function('self', `${readFlowRegistryBundle()}; return self.MultiPageFlowRegistry;`)(registryScope);
  assert.equal(registry.getFlowLabel('tokenharbor'), 'Token Harbor');
  assert.equal(registry.getFlowCapabilities('tokenharbor').supportsAutomaticRun, true);
});

test('Token Harbor step 1 clears only Token Harbor cookies before opening signup', async () => {
  const calls = [];
  const runner = createRunner({
    chrome: {
      tabs: {
        get: async (id) => ({ id, cookieStoreId: 'firefox-container-1' }),
        reload: async (id) => calls.push(['reload', id]),
      },
      cookies: {
        getAll: async (query) => { calls.push(['getAll', query]); return []; },
        remove: async (details) => calls.push(['removeCookie', details]),
      },
    },
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    registerTab: async (...args) => calls.push(['register', ...args]),
    reuseOrCreateTab: async (...args) => { calls.push(['open', ...args]); return 12; },
    setState: async () => {},
  });
  await runner.execute({ nodeId: 'tokenharbor-open-signup' });
  assert.deepEqual(calls.find(([kind]) => kind === 'getAll')[1], {
    storeId: 'firefox-container-1',
    url: 'https://tokenharbor.ai/',
  });
  assert.equal(calls.some(([kind]) => kind === 'remove'), false);
  assert.ok(calls.findIndex(([kind]) => kind === 'reload') < calls.findIndex(([kind]) => kind === 'complete'));
});

test('Token Harbor skips cookie cleanup when the automation tab has no container id', async () => {
  const calls = [];
  const runner = createRunner({
    chrome: {
      tabs: { get: async (id) => ({ id }), reload: async () => {} },
      browsingData: { remove: async () => calls.push('global-remove') },
      cookies: { getAll: async () => calls.push('getAll'), remove: async () => calls.push('removeCookie') },
    },
    completeNodeFromBackground: async () => {},
    reuseOrCreateTab: async () => 12,
    setState: async () => {},
  });
  await runner.execute({ nodeId: 'tokenharbor-open-signup' });
  assert.deepEqual(calls, []);
});

test('Token Harbor signup creates an SMSBower mailbox and submits a compliant password', async () => {
  const calls = [];
  let state = { tokenHarborRegisterTabId: 12, customPassword: '' };
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id }), update: async () => {} } },
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    ensureContentScriptReadyOnTab: async () => {},
    fetchGeneratedEmail: async (_state, options) => { calls.push(['email', options]); state.currentSmsBowerMailActivation = { id: 'mail-1', address: 'test@example.com' }; return 'test@example.com'; },
    generatePassword: () => 'LongEnoughPassword42!',
    getState: async () => state, getTabId: async () => 12,
    sendToContentScriptResilient: async (_source, message) => { calls.push(['page', message]); return { url: 'https://tokenharbor.ai/login?mode=signup' }; },
    setPasswordState: async (password) => { state.password = password; },
    setState: async (patch) => { state = { ...state, ...patch }; },
    waitForTabStableComplete: async () => {},
    SMSBOWER_MAIL_PROVIDER: 'smsbower-mail', SMSBOWER_MAIL_SERVICE_CODE: 'acz',
  });
  await runner.execute({ nodeId: 'tokenharbor-submit-signup' });
  assert.equal(calls.find((item) => item[0] === 'email')[1].mailProvider, 'smsbower-mail');
  assert.equal(calls.find((item) => item[0] === 'email')[1].smsbowerMailServiceCode, 'acz');
  const page = calls.find((item) => item[0] === 'page')[1];
  assert.deepEqual(page.payload, { email: 'test@example.com', password: 'LongEnoughPassword42!' });
  assert.equal(state.tokenHarborEmail, 'test@example.com');
  assert.equal(state.password, 'LongEnoughPassword42!');
  assert.equal(state.tokenHarborRegistrationStatus, 'verification_pending');
});

test('Token Harbor converts needsHuman into a typed error without swallowing it', async () => {
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id }) } },
    completeNodeFromBackground: async () => {},
    getState: async () => ({ tokenHarborRegisterTabId: 12, email: 'test@example.com' }),
    getTabId: async () => 12,
    ensureContentScriptReadyOnTab: async () => {},
    generatePassword: () => 'LongEnoughPassword42!',
    sendToContentScriptResilient: async () => ({ needsHuman: true, reason: 'captcha_or_human_check', url: 'https://tokenharbor.ai/login?mode=signup' }),
    waitForTabStableComplete: async () => {},
  });
  await assert.rejects(
    runner.execute({ nodeId: 'tokenharbor-submit-signup' }),
    (error) => error.code === 'TOKENHARBOR_HUMAN_VERIFICATION_REQUIRED' && error.needsHuman === true
  );
});

test('Token Harbor fetches the verification link only from a matching SMSBower activation', async () => {
  const calls = [];
  let state = { tokenHarborEmail: 'test@example.com', currentSmsBowerMailActivation: { id: 'mail-1' } };
  const runner = createRunner({
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    getState: async () => state,
    pollSmsBowerMailLink: async (step, pollState, options) => { calls.push(['poll', step, pollState, options]); return { link: 'https://tokenharbor.ai/verify-email?token=abc', mailId: 'mail-1' }; },
    setState: async (patch) => { state = { ...state, ...patch }; },
  });
  await runner.execute({ nodeId: 'tokenharbor-fetch-verification-link', mailProvider: 'smsbower-mail' });
  const poll = calls.find((item) => item[0] === 'poll');
  assert.equal(poll[1], 3);
  assert.deepEqual(poll[3].hostFilters, ['tokenharbor.ai']);
  assert.equal(poll[3].targetEmail, 'test@example.com');
  assert.equal(state.tokenHarborVerificationLink, 'https://tokenharbor.ai/verify-email?token=abc');
  assert.equal(state.tokenHarborVerificationMessageId, 'mail-1');
});

test('Token Harbor rejects unrelated links and opens a trusted verification link', async () => {
  const calls = [];
  let state = { tokenHarborRegisterTabId: 12, tokenHarborVerificationLink: 'https://evil.example/verify-email?token=x' };
  let tabUrl = '';
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id, url: tabUrl }), update: async (id, patch) => calls.push(['tab', id, patch]) } },
    completeNodeFromBackground: async (nodeId) => calls.push(['complete', nodeId]),
    getState: async () => state, getTabId: async () => 12,
    registerTab: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    sleepWithStop: async () => {}, waitForTabStableComplete: async () => {},
  });
  await assert.rejects(runner.execute({ nodeId: 'tokenharbor-open-verification-link' }), /无效或不受信任/);
  assert.equal(calls.some((item) => item[0] === 'tab'), false);
  state.tokenHarborVerificationLink = 'https://tokenharbor.ai/verify-email?token=abc';
  tabUrl = 'https://tokenharbor.ai/dashboard?verify=success';
  await runner.execute({ nodeId: 'tokenharbor-open-verification-link' });
  assert.deepEqual(calls.find((item) => item[0] === 'tab')[2], { url: state.tokenHarborVerificationLink, active: true });
  assert.equal(state.tokenHarborRegistrationStatus, 'verified');
});

test('Token Harbor does not mark verification successful when the success URL is absent', async () => {
  let state = { tokenHarborRegisterTabId: 12, tokenHarborVerificationLink: 'https://tokenharbor.ai/verify-email?token=abc' };
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id, url: 'https://tokenharbor.ai/login?mode=signup' }), update: async () => {} } },
    completeNodeFromBackground: async () => {}, getState: async () => state, getTabId: async () => 12,
    registerTab: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    sleepWithStop: async () => {}, waitForTabStableComplete: async () => {},
  });
  await assert.rejects(runner.execute({ nodeId: 'tokenharbor-open-verification-link' }), /尚未确认邮箱验证成功/);
  assert.notEqual(state.tokenHarborRegistrationStatus, 'verified');
});

test('Token Harbor enables free models on the dashboard and tolerates a missing prompt', async () => {
  const calls = [];
  let pageResult = { freeModelsEnabled: true };
  let state = { tokenHarborRegisterTabId: 12 };
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id, url: 'https://tokenharbor.ai/dashboard' }), update: async (...args) => calls.push(['tab', ...args]) } },
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    ensureContentScriptReadyOnTab: async () => {},
    getState: async () => state, getTabId: async () => 12,
    registerTab: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    sendToContentScriptResilient: async (_source, message) => { calls.push(['page', message]); return pageResult; },
    waitForTabStableComplete: async () => {},
  });
  await runner.execute({ nodeId: 'tokenharbor-enable-free-models' });
  assert.equal(calls.find((item) => item[0] === 'page')[1].action, 'enable-free-models');
  assert.equal(state.tokenHarborFreeModelsEnabled, true);
  assert.equal(state.tokenHarborRegistrationStatus, 'free_models_ready');
  pageResult = { freeModelsEnabled: false, reason: 'button_not_found' };
  await runner.execute({ nodeId: 'tokenharbor-enable-free-models' });
  assert.equal(state.tokenHarborFreeModelsEnabled, false);
});

test('Token Harbor creates api keys and appends them one per line to a local file', async () => {
  const calls = [];
  let state = { tokenHarborRegisterTabId: 12, tokenHarborEmail: 'q6h6t9mb9@shuaihong.fun' };
  const persisted = {};
  let pageResult = { apiKey: 'th-abcdef1234567890abcdef' };
  const runner = createRunner({
    chrome: {
      tabs: { get: async (id) => ({ id, url: 'https://tokenharbor.ai/dashboard?verify=success' }), update: async (...args) => calls.push(['tab', ...args]) },
      downloads: { download: async (options) => calls.push(['download', options]) },
      storage: {
        local: {
          get: async (key) => (persisted[key] === undefined ? {} : { [key]: persisted[key] }),
          set: async (patch) => { Object.assign(persisted, patch); },
        },
      },
    },
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    ensureContentScriptReadyOnTab: async () => {},
    getState: async () => state, getTabId: async () => 12,
    registerTab: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    sendToContentScriptResilient: async (_source, message) => { calls.push(['page', message]); return pageResult; },
    waitForTabStableComplete: async () => {},
  });
  await runner.execute({ nodeId: 'tokenharbor-create-api-key' });
  assert.deepEqual(calls.find((item) => item[0] === 'tab').slice(1), [12, { url: 'https://tokenharbor.ai/dashboard/api-keys', active: true }]);
  const pageMessage = calls.find((item) => item[0] === 'page')[1];
  assert.equal(pageMessage.action, 'create-api-key');
  assert.equal(pageMessage.payload.label, 'q6h6t9mb9');
  assert.equal(state.tokenHarborApiKey, 'th-abcdef1234567890abcdef');
  assert.equal(state.tokenHarborApiKeyLabel, 'q6h6t9mb9');
  assert.deepEqual(state.tokenHarborApiKeys, ['th-abcdef1234567890abcdef']);
  assert.equal(state.tokenHarborApiKeyFile, 'FlowPilot/tokenharbor-api-keys.txt');
  assert.equal(state.tokenHarborRegistrationStatus, 'api_key_created');
  assert.ok(state.tokenHarborApiKeyCreatedAt > 0);
  const firstDownload = calls.find((item) => item[0] === 'download')[1];
  assert.equal(firstDownload.filename, 'FlowPilot/tokenharbor-api-keys.txt');
  assert.equal(firstDownload.conflictAction, 'overwrite');
  assert.equal(decodeURIComponent(firstDownload.url.split(',')[1]), 'th-abcdef1234567890abcdef');

  pageResult = { apiKey: 'th-9876543210fedcba9876' };
  await runner.execute({ nodeId: 'tokenharbor-create-api-key' });
  const downloads = calls.filter((item) => item[0] === 'download');
  assert.equal(downloads.length, 2);
  assert.equal(
    decodeURIComponent(downloads.at(-1)[1].url.split(',')[1]),
    'th-abcdef1234567890abcdef\nth-9876543210fedcba9876'
  );

  await runner.execute({ nodeId: 'tokenharbor-create-api-key' });
  assert.deepEqual(state.tokenHarborApiKeys, ['th-abcdef1234567890abcdef', 'th-9876543210fedcba9876']);

  // 模拟浏览器重启后 session 状态被清空，持久化列表仍应保留历史 key。
  state = { tokenHarborRegisterTabId: 12 };
  pageResult = { apiKey: 'th-thirdkey1234567890abcd' };
  await runner.execute({ nodeId: 'tokenharbor-create-api-key' });
  const lastDownload = calls.filter((item) => item[0] === 'download').at(-1)[1];
  assert.equal(
    decodeURIComponent(lastDownload.url.split(',')[1]),
    'th-abcdef1234567890abcdef\nth-9876543210fedcba9876\nth-thirdkey1234567890abcd'
  );
});

test('Token Harbor falls back to a blob download when Firefox rejects data: URLs', async () => {
  const calls = [];
  let state = { tokenHarborRegisterTabId: 12, tokenHarborEmail: 'q6h6t9mb9@shuaihong.fun' };
  const runner = createRunner({
    chrome: {
      tabs: { get: async (id) => ({ id, url: 'https://tokenharbor.ai/dashboard/api-keys' }), update: async () => {} },
      downloads: {
        download: async (options) => {
          calls.push(options.url);
          if (options.url.startsWith('data:')) {
            throw new Error('Error processing url: Error: Access denied for URL: data:text/plain');
          }
          return 7;
        },
        search: async () => [{ id: 7, filename: '/tmp/FlowPilot/tokenharbor-api-keys.txt' }],
      },
      storage: { local: { get: async () => ({}), set: async () => {} } },
    },
    completeNodeFromBackground: async () => {},
    ensureContentScriptReadyOnTab: async () => {},
    getState: async () => state, getTabId: async () => 12,
    registerTab: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    sendToContentScriptResilient: async () => ({ apiKey: 'th-abcdef1234567890abcdef' }),
    waitForTabStableComplete: async () => {},
  }, { MultiPageBrowserCompat: { isFirefox: true } });

  await runner.execute({ nodeId: 'tokenharbor-create-api-key' });

  assert.equal(calls.length, 1, 'Firefox should skip the data: URL entirely');
  assert.ok(calls[0].startsWith('blob:'), `expected a blob URL, got ${calls[0]}`);
  assert.equal(state.tokenHarborApiKeyFile, '/tmp/FlowPilot/tokenharbor-api-keys.txt');
});

test('Token Harbor signup honors the configured IMAP mail service and generator', async () => {
  const calls = [];
  let state = {
    tokenHarborRegisterTabId: 12,
    mailProvider: 'imap',
    emailGenerator: 'cloudflare',
    imapUsername: 'me@163.com',
    customPassword: '',
  };
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id }), update: async () => {} } },
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    ensureContentScriptReadyOnTab: async () => {},
    fetchGeneratedEmail: async (_state, options) => { calls.push(['email', options]); return 'alias@shuaihong.fun'; },
    generatePassword: () => 'LongEnoughPassword42!',
    getState: async () => state, getTabId: async () => 12,
    sendToContentScriptResilient: async () => ({ url: 'https://tokenharbor.ai/login?mode=signup' }),
    setPasswordState: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    waitForTabStableComplete: async () => {},
    SMSBOWER_MAIL_PROVIDER: 'smsbower-mail', SMSBOWER_MAIL_SERVICE_CODE: 'acz',
  });
  await runner.execute({ nodeId: 'tokenharbor-submit-signup' });
  const emailOptions = calls.find((item) => item[0] === 'email')[1];
  assert.equal(emailOptions.mailProvider, 'imap');
  assert.equal(emailOptions.generator, 'cloudflare');
  assert.equal(state.email, 'alias@shuaihong.fun');
  assert.equal(state.mailProvider, 'imap');
  assert.equal(state.emailGenerator, 'cloudflare');
  assert.equal(state.tokenHarborVerificationRequestedAt > 0, true);
});

test('Token Harbor never registers the IMAP inbox address as the signup email', async () => {
  let state = {
    tokenHarborRegisterTabId: 12,
    mailProvider: 'imap',
    emailGenerator: '',
    imapUsername: 'me@163.com',
    customPassword: '',
  };
  const runner = createRunner({
    chrome: { tabs: { get: async (id) => ({ id }), update: async () => {} } },
    completeNodeFromBackground: async () => {},
    ensureContentScriptReadyOnTab: async () => {},
    fetchGeneratedEmail: async () => { throw new Error('IMAP 直连模式不应再生成邮箱'); },
    generatePassword: () => 'LongEnoughPassword42!',
    getState: async () => state, getTabId: async () => 12,
    sendToContentScriptResilient: async () => ({}),
    setPasswordState: async () => {}, setState: async (patch) => { state = { ...state, ...patch }; },
    waitForTabStableComplete: async () => {},
    SMSBOWER_MAIL_PROVIDER: 'smsbower-mail', SMSBOWER_MAIL_SERVICE_CODE: 'acz',
  });
  await assert.rejects(runner.execute({ nodeId: 'tokenharbor-submit-signup' }), /邮箱生成方式/);
  assert.notEqual(state.email, 'me@163.com');
});

test('Token Harbor fetches the verification link through the IMAP helper when configured', async () => {
  const calls = [];
  let state = { tokenHarborEmail: 'alias@shuaihong.fun', mailProvider: 'imap' };
  const runner = createRunner({
    completeNodeFromBackground: async (nodeId, patch) => calls.push(['complete', nodeId, patch]),
    getState: async () => state, getTabId: async () => 12,
    pollCustomMailLink: async (step, pollState, options) => {
      calls.push(['custom', step, pollState, options]);
      return { link: 'https://tokenharbor.ai/verify-email?token=abc', mailId: 'mail-9' };
    },
    pollSmsBowerMailLink: async () => { throw new Error('IMAP 模式不应走 SMSBower 轮询'); },
    setState: async (patch) => { state = { ...state, ...patch }; },
  });
  await runner.execute({ nodeId: 'tokenharbor-fetch-verification-link' });
  const custom = calls.find((item) => item[0] === 'custom');
  assert.equal(custom[1], 3);
  assert.equal(custom[2].mailProvider, 'imap');
  assert.deepEqual(custom[3].hostFilters, ['tokenharbor.ai', 'www.tokenharbor.ai']);
  assert.equal(custom[3].targetEmail, 'alias@shuaihong.fun');
  assert.equal(state.tokenHarborVerificationLink, 'https://tokenharbor.ai/verify-email?token=abc');
  assert.equal(state.tokenHarborVerificationMessageId, 'mail-9');
  assert.equal(state.tokenHarborRegistrationStatus, 'verification_link_received');
});

test('Token Harbor signup prefers the Create account button over the Sign up tab', () => {
  const signUpTab = fakeButton('Sign up');
  const createAccount = fakeButton('Create account', { attrs: { type: 'submit' } });
  const form = { contains: (el) => el === createAccount };

  assert.equal(registerPageApi.pickSignupSubmitCandidate([signUpTab, createAccount], { form }), createAccount);
  assert.equal(registerPageApi.pickSignupSubmitCandidate([signUpTab, createAccount], {}), createAccount);
});

test('Token Harbor signup does not click the Sign in or Sign up tabs as the submit action', () => {
  const signInTab = fakeButton('Sign in');
  const signUpTab = fakeButton('Sign up');
  const form = { contains: () => false };

  assert.equal(registerPageApi.pickSignupSubmitCandidate([signInTab, signUpTab], { form }), null);
});

test('Token Harbor default api key label has no FlowPilot prefix', () => {
  const label = registerPageApi.buildDefaultApiKeyLabel();
  assert.doesNotMatch(label, /FlowPilot/i);
  assert.match(label, /^\d{8}-\d{4}$/);
});
