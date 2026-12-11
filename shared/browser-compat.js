// shared/browser-compat.js - Cross-browser compatibility layer (Chrome + Firefox).
//
// Loaded before every background dependency and before every injected content
// script so the extension can keep using the Promise-flavoured `chrome.*` style
// on Firefox, where the `chrome` namespace is callback-based and most `await`
// results would silently become `undefined`.
//
// On Chrome this file is effectively a no-op: `browser` does not exist, every
// API probed below is already present, and the namespace alias is skipped.
(function installFlowPilotBrowserCompat(scope) {
  'use strict';

  const root = scope || (typeof globalThis !== 'undefined'
    ? globalThis
    : (typeof self !== 'undefined' ? self : this));
  if (!root || root.__FLOWPILOT_BROWSER_COMPAT__) {
    return;
  }
  root.__FLOWPILOT_BROWSER_COMPAT__ = true;

  const SESSION_CHANNEL_TYPE = 'FLOWPILOT_SESSION_STORAGE';

  // Firefox ships a Promise-returning `browser` namespace next to the
  // callback-based `chrome` namespace. Alias it so `await chrome.*` keeps
  // working; on Chrome `browser` is absent and `chrome` is left untouched.
  const nativeBrowser = root.browser;
  if (nativeBrowser && nativeBrowser.runtime) {
    try {
      root.chrome = nativeBrowser;
    } catch (_) { /* read-only namespace; keep native chrome */ }
  }

  const api = root.chrome || root.browser;
  if (!api) {
    return;
  }
  const isFirefox = Boolean(nativeBrowser && nativeBrowser.runtime);

  // proxy error event: Firefox exposes `onError`, Chrome exposes `onProxyError`.
  try {
    const proxy = api.proxy;
    if (proxy) {
      if (!proxy.onProxyError && proxy.onError) proxy.onProxyError = proxy.onError;
      if (!proxy.onError && proxy.onProxyError) proxy.onError = proxy.onProxyError;
    }
  } catch (_) { /* ignore */ }

  // browsingData: Firefox ignores `origins` in removal options and filters on
  // `hostnames` instead, so mirror any `origins` into `hostnames`.
  if (isFirefox) {
    try {
      const browsingData = api.browsingData;
      const removers = [
        'remove', 'removeCache', 'removeCookies', 'removeDownloads', 'removeFormData',
        'removeHistory', 'removeLocalStorage', 'removePasswords', 'removePluginData',
      ];
      for (const name of removers) {
        const original = browsingData && browsingData[name];
        if (typeof original !== 'function' || original.__flowPilotCompat) continue;
        const wrapped = function flowPilotBrowsingDataRemover(options, ...rest) {
          return original.call(this, mirrorOriginsToHostnames(options), ...rest);
        };
        wrapped.__flowPilotCompat = true;
        browsingData[name] = wrapped;
      }
    } catch (_) { /* ignore */ }
  }

  // sidePanel: no Firefox equivalent. The Firefox manifest uses `sidebar_action`
  // and toggles it from the toolbar, so expose a no-op so call sites stay valid.
  try {
    if (!api.sidePanel) {
      api.sidePanel = {
        setPanelBehavior: async () => {},
        getPanelBehavior: async () => ({}),
        setOptions: async () => {},
        getOptions: async () => ({}),
        open: async () => {},
        close: async () => {},
      };
    }
  } catch (_) { /* ignore */ }

  // debugger: Firefox has no CDP debugger. Fail fast so callers can fall back
  // to synthetic content-script clicks instead of throwing a TypeError.
  let debuggerSupported = Boolean(api.debugger && typeof api.debugger.attach === 'function');
  try {
    if (!api.debugger) {
      const unsupported = () => {
        throw new Error('当前浏览器不支持调试器点击（Firefox 未实现 chrome.debugger）。');
      };
      api.debugger = {
        attach: unsupported,
        detach: async () => {},
        sendCommand: unsupported,
        onDetach: { addListener() {}, removeListener() {} },
        __flowPilotUnsupported: true,
      };
      debuggerSupported = false;
    }
  } catch (_) { /* ignore */ }

  installSessionStorageBridge(api);

  const compat = {
    isFirefox,
    debuggerSupported,
    SESSION_CHANNEL_TYPE,

    // Prepend the shim to any dynamically injected file list so the namespace
    // alias is in place before the injected modules execute.
    withCompatFiles(files, selfPath) {
      const list = Array.isArray(files) ? files.slice() : [];
      const self = selfPath || 'shared/browser-compat.js';
      if (!list.includes(self)) list.unshift(self);
      return list;
    },

    // Background-side handler for the session-storage bridge channel. The
    // central message router delegates to this before its own dispatch.
    handleInternalMessage(message, sender, sendResponse) {
      if (!message || message.type !== SESSION_CHANNEL_TYPE) return false;
      const respond = (payload) => { try { sendResponse(payload); } catch (_) { /* closed */ } };
      const session = api.storage && api.storage.session;
      if (!session || typeof session.get !== 'function') {
        respond({ error: '当前上下文不支持 storage.session' });
        return true;
      }
      const op = String(message.op || '');
      let run;
      try {
        if (op === 'get') run = session.get(message.payload);
        else if (op === 'set') run = session.set(message.payload);
        else if (op === 'remove') run = session.remove(message.payload);
        else if (op === 'clear') run = session.clear();
        else throw new Error(`未知的会话存储操作：${op}`);
      } catch (error) {
        respond({ error: error && error.message ? error.message : String(error) });
        return true;
      }
      Promise.resolve(run)
        .then((data) => respond({ ok: true, data: data === undefined ? null : data }))
        .catch((error) => respond({ error: error && error.message ? error.message : String(error) }));
      return true;
    },
  };

  try {
    root.MultiPageBrowserCompat = compat;
  } catch (_) { /* ignore */ }

  function mirrorOriginsToHostnames(options) {
    if (!options || typeof options !== 'object') return options;
    if (Array.isArray(options.hostnames) && options.hostnames.length) return options;
    if (!Array.isArray(options.origins) || !options.origins.length) return options;
    const hostnames = [];
    for (const origin of options.origins) {
      try {
        const url = new URL(String(origin));
        if (url.hostname) hostnames.push(url.hostname);
      } catch (_) {
        const text = String(origin || '').trim();
        if (text) hostnames.push(text.replace(/^https?:\/\//i, '').replace(/\/.*$/, ''));
      }
    }
    return hostnames.length ? { ...options, hostnames } : options;
  }

  function installSessionStorageBridge(target) {
    const storage = target.storage;
    const runtime = target.runtime;
    if (!storage || !runtime || typeof runtime.sendMessage !== 'function') return;
    // Trusted contexts (background, extension pages) keep the native session area.
    if (typeof storage.session?.get === 'function') return;

    const request = (op, payload) => Promise.resolve()
      .then(() => runtime.sendMessage({ type: SESSION_CHANNEL_TYPE, op, payload }))
      .then((response) => {
        if (!response) return {};
        if (response.error) throw new Error(response.error);
        return response;
      });

    const bridge = {
      async get(keys) { const r = await request('get', keys); return r.data || {}; },
      async set(items) { await request('set', items); },
      async remove(keys) { await request('remove', keys); },
      async clear() { await request('clear'); },
    };

    try {
      storage.session = bridge;
    } catch (_) { /* frozen namespace */ }
    if (storage.session?.get !== bridge.get) {
      try {
        Object.defineProperty(storage, 'session', { value: bridge, configurable: true, writable: true });
      } catch (_) { /* frozen namespace; content scripts fall back to memory */ }
    }
  }
})(typeof globalThis !== 'undefined'
  ? globalThis
  : (typeof self !== 'undefined' ? self : this));
