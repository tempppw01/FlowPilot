#!/usr/bin/env node
// scripts/firefox/build.js - Produce a Firefox-loadable build in dist/firefox.
//
// Chrome and Firefox both accept MV3 manifests, but they disagree on a few keys
// and on the background model (Chrome service worker vs Firefox event page).
// This script copies the runtime files unchanged, swaps in a Firefox manifest,
// and rewrites background.js so its importScripts() list becomes the manifest
// `background.scripts` array (Firefox event pages have no importScripts).
//
// Usage: node scripts/firefox/build.js [--out dist/firefox]

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const COMPAT_FILE = 'shared/browser-compat.js';
const GECKO_ID = 'flowpilot-firefox@localhost';
const GECKO_MIN_VERSION = '128.0';

const outIndex = process.argv.indexOf('--out');
const OUT_DIR = path.resolve(REPO_ROOT, outIndex >= 0 ? process.argv[outIndex + 1] : 'dist/firefox');

// Paths that never belong in a shippable extension bundle.
const SKIP_NAMES = new Set([
  '.git', '.github', '.vscode', '.omx', '.worktrees', 'node_modules', '.runtime',
  'dist', 'tests', 'docs', 'scripts', '_metadata', '__pycache__',
  'md',
  'write_mem.py', 'write_summary.py', 'package.json', 'package-lock.json',
  '.gitignore', '.npm-test.log', 'README.md', 'UPSTREAM-DIVERGENCE.md',
  'THIRD_PARTY_NOTICES.md', 'LICENSE',
]);
const SKIP_EXT = new Set(['.py', '.pyc', '.bat', '.command', '.md']);

function shouldCopy(src) {
  const base = path.basename(src);
  if (SKIP_NAMES.has(base)) return false;
  if (src === OUT_DIR || src.startsWith(OUT_DIR + path.sep)) return false;
  const ext = path.extname(base).toLowerCase();
  if (SKIP_EXT.has(ext)) return false;
  return true;
}

function readImportScripts(backgroundSource) {
  const start = backgroundSource.indexOf('importScripts(');
  if (start < 0) return [];
  const end = backgroundSource.indexOf(');', start);
  if (end < 0) return [];
  const body = backgroundSource.slice(start + 'importScripts('.length, end);
  return body
    .split(',')
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

function stripImportScripts(backgroundSource) {
  const start = backgroundSource.indexOf('importScripts(');
  if (start < 0) return backgroundSource;
  const end = backgroundSource.indexOf(');', start);
  if (end < 0) return backgroundSource;
  const notice = '// The Firefox event page loads its dependencies from manifest.json\n'
    + '// background.scripts, so the importScripts bootstrap was removed here.\n';
  return backgroundSource.slice(0, start) + notice + backgroundSource.slice(end + 2);
}

function buildFirefoxManifest(chromeManifest, backgroundScripts) {
  const manifest = JSON.parse(JSON.stringify(chromeManifest));
  delete manifest.version_name;

  const dropPermissions = new Set(['sidePanel', 'debugger', 'webRequestAuthProvider']);
  const permissions = (manifest.permissions || []).filter((permission) => !dropPermissions.has(permission));
  if (!permissions.includes('webRequestBlocking')) permissions.push('webRequestBlocking');
  manifest.permissions = permissions;

  manifest.background = { scripts: backgroundScripts };

  if (manifest.side_panel) {
    const icons = manifest.action?.default_icon || manifest.icons || {};
    manifest.sidebar_action = {
      default_panel: manifest.side_panel.default_path,
      default_icon: icons,
      default_title: manifest.name || 'FlowPilot',
    };
    delete manifest.side_panel;
  }

  manifest.content_scripts = (manifest.content_scripts || []).map((group) => {
    const js = Array.isArray(group.js) ? group.js.slice() : [];
    if (!js.includes(COMPAT_FILE)) js.unshift(COMPAT_FILE);
    return { ...group, js };
  });

  manifest.browser_specific_settings = {
    ...(manifest.browser_specific_settings || {}),
    gecko: {
      ...(manifest.browser_specific_settings?.gecko || {}),
      id: GECKO_ID,
      strict_min_version: GECKO_MIN_VERSION,
    },
  };

  return manifest;
}

function main() {
  const chromeManifestPath = path.join(REPO_ROOT, 'manifest.json');
  const backgroundPath = path.join(REPO_ROOT, 'background.js');
  if (!fs.existsSync(chromeManifestPath) || !fs.existsSync(backgroundPath)) {
    throw new Error('Run this script from the FlowPilot repository root.');
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Copy the runtime tree, skipping dev-only files.
  for (const entry of fs.readdirSync(REPO_ROOT)) {
    const src = path.join(REPO_ROOT, entry);
    if (!shouldCopy(src)) continue;
    fs.cpSync(src, path.join(OUT_DIR, entry), { recursive: true, filter: shouldCopy });
  }

  // Rewrite background.js for the event page and collect its dependency order.
  const backgroundSource = fs.readFileSync(backgroundPath, 'utf8');
  const dependencies = readImportScripts(backgroundSource);
  const backgroundScripts = [COMPAT_FILE, ...dependencies, 'background.js'];
  fs.writeFileSync(path.join(OUT_DIR, 'background.js'), stripImportScripts(backgroundSource));

  const chromeManifest = JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8'));
  const firefoxManifest = buildFirefoxManifest(chromeManifest, backgroundScripts);
  fs.writeFileSync(
    path.join(OUT_DIR, 'manifest.json'),
    `${JSON.stringify(firefoxManifest, null, 2)}\n`
  );

  console.log(`Firefox build written to ${path.relative(REPO_ROOT, OUT_DIR) || '.'}`);
  console.log(`  background.scripts: ${backgroundScripts.length} files (shim first, background.js last)`);
  console.log(`  gecko id: ${GECKO_ID} (min ${GECKO_MIN_VERSION})`);
}

main();
