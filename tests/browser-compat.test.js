const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const vm = require('vm');

const shimSource = fs.readFileSync(path.join(__dirname, '..', 'shared', 'browser-compat.js'), 'utf8');

function loadShim(sandbox = {}) {
  const context = {
    console,
    Promise,
    URL,
    Object,
    Array,
    String,
    Boolean,
    Number,
    JSON,
    setTimeout,
    ...sandbox,
  };
  vm.createContext(context);
  vm.runInContext(shimSource, context);
  return context;
}

function firefoxRuntime() {
  return { id: 'flowpilot-firefox@localhost', onMessage: { addListener() {} } };
}

test('Firefox: aliases chrome to the Promise-based browser namespace', () => {
  const browser = {
    runtime: firefoxRuntime(),
    storage: { session: { get: async () => ({}), set: async () => {}, remove: async () => {}, clear: async () => {} } },
    proxy: { settings: {}, onError: { addListener() {} } },
    browsingData: { remove: async () => {} },
  };
  const context = loadShim({ browser });

  assert.strictEqual(context.chrome, browser, 'chrome should be the browser namespace on Firefox');
  assert.strictEqual(context.MultiPageBrowserCompat.isFirefox, true);
  assert.strictEqual(context.MultiPageBrowserCompat.debuggerSupported, false);
  assert.strictEqual(context.chrome.debugger.__flowPilotUnsupported, true);
});

test('Firefox: aliases proxy.onError to onProxyError for existing call sites', () => {
  const browser = {
    runtime: firefoxRuntime(),
    storage: { session: { get: async () => ({}) } },
    proxy: { onError: { addListener() {} } },
  };
  const context = loadShim({ browser });
  assert.strictEqual(context.browser.proxy.onProxyError, context.browser.proxy.onError);
});

test('Firefox: mirrors browsingData origins into hostnames', async () => {
  let received = null;
  const browser = {
    runtime: firefoxRuntime(),
    storage: { session: { get: async () => ({}) } },
    browsingData: {
      remove: async (options, dataTypes) => { received = { options, dataTypes }; },
    },
  };
  const context = loadShim({ browser });
  await context.browser.browsingData.remove({ origins: ['https://tokenharbor.ai', 'https://www.tokenharbor.ai'] }, { cookies: true });

  assert.deepStrictEqual([...received.options.hostnames], ['tokenharbor.ai', 'www.tokenharbor.ai']);
  assert.strictEqual(received.dataTypes.cookies, true);
});

test('Firefox content script: installs a messaging-backed storage.session bridge', () => {
  const browser = {
    runtime: { ...firefoxRuntime(), sendMessage: async () => ({ ok: true, data: {} }) },
    storage: { local: {}, session: undefined },
  };
  const context = loadShim({ browser });
  assert.strictEqual(typeof context.browser.storage.session.get, 'function');
  assert.strictEqual(typeof context.browser.storage.session.set, 'function');
});

test('handleInternalMessage ignores unrelated messages and routes session reads', async () => {
  const calls = [];
  const browser = {
    runtime: firefoxRuntime(),
    storage: { session: { get: async (keys) => { calls.push(keys); return { seenCodes: [1, 2] }; } } },
  };
  const context = loadShim({ browser });
  const compat = context.MultiPageBrowserCompat;

  assert.strictEqual(compat.handleInternalMessage({ type: 'LOG_ENTRY' }, {}, () => {}), false);

  const response = await new Promise((resolve) => {
    const handled = compat.handleInternalMessage(
      { type: compat.SESSION_CHANNEL_TYPE, op: 'get', payload: 'seenCodes' },
      {},
      resolve
    );
    assert.strictEqual(handled, true);
  });
  assert.deepStrictEqual([...response.data.seenCodes], [1, 2]);
  assert.deepStrictEqual([...calls], ['seenCodes']);
});

test('Chrome: leaves the native chrome namespace untouched', () => {
  const chrome = {
    runtime: { id: 'flowpilot', onMessage: { addListener() {} } },
    storage: { session: { get: async () => ({}) } },
    debugger: { attach: async () => {}, sendCommand: async () => {}, detach: async () => {} },
  };
  const context = loadShim({ chrome });

  assert.strictEqual(context.chrome, chrome, 'chrome namespace must not be replaced on Chrome');
  assert.strictEqual(context.MultiPageBrowserCompat.isFirefox, false);
  assert.strictEqual(context.MultiPageBrowserCompat.debuggerSupported, true);
});

test('withCompatFiles prepends the shim exactly once', () => {
  const context = loadShim({ browser: { runtime: firefoxRuntime(), storage: { session: { get: async () => ({}) } } } });
  const compat = context.MultiPageBrowserCompat;
  const files = compat.withCompatFiles(['flows/tokenharbor/content/register-page.js']);
  assert.deepStrictEqual([...files], ['shared/browser-compat.js', 'flows/tokenharbor/content/register-page.js']);
  const again = compat.withCompatFiles(files);
  assert.strictEqual(again.filter((f) => f === 'shared/browser-compat.js').length, 1);
});
