const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const REPO_ROOT = path.join(__dirname, '..');
const COMPAT_FILE = 'shared/browser-compat.js';

function buildToTemp() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpilot-firefox-'));
  execFileSync('node', [path.join(REPO_ROOT, 'scripts', 'firefox', 'build.js'), '--out', outDir], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
  return outDir;
}

test('Firefox build produces a loadable manifest', () => {
  const outDir = buildToTemp();
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));

  assert.strictEqual(manifest.manifest_version, 3);
  assert.ok(manifest.background?.scripts, 'background.scripts is required for the Firefox event page');
  assert.strictEqual(manifest.background.service_worker, undefined, 'service_worker must be dropped');
  assert.strictEqual(manifest.background.scripts[0], COMPAT_FILE, 'compat shim must load first');
  assert.strictEqual(manifest.background.scripts.at(-1), 'background.js');

  assert.ok(manifest.permissions.includes('webRequestBlocking'));
  for (const chromeOnly of ['sidePanel', 'debugger', 'webRequestAuthProvider']) {
    assert.ok(!manifest.permissions.includes(chromeOnly), `${chromeOnly} must be dropped`);
  }

  assert.strictEqual(manifest.side_panel, undefined, 'side_panel must be replaced');
  assert.strictEqual(manifest.sidebar_action?.default_panel, 'sidepanel/sidepanel.html');
  assert.strictEqual(manifest.browser_specific_settings?.gecko?.strict_min_version, '128.0');

  for (const group of manifest.content_scripts || []) {
    assert.strictEqual(group.js[0], COMPAT_FILE, 'compat shim must lead each content script group');
  }
});

test('Firefox build strips importScripts from background.js', () => {
  const outDir = buildToTemp();
  const background = fs.readFileSync(path.join(outDir, 'background.js'), 'utf8');
  assert.ok(!/importScripts\s*\(/.test(background), 'background.js must not call importScripts');
  for (const rel of [COMPAT_FILE, 'background.js', 'sidepanel/sidepanel.html']) {
    assert.ok(fs.existsSync(path.join(outDir, rel)), `${rel} should be present in the build`);
  }
});
