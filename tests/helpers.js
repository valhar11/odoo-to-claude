// Test helpers shared by the public tests and by the private profile repositories, which import
// this file through the O2C_PUBLIC_DIR environment variable.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('@playwright/test');

function publicDir() {
  return path.resolve(__dirname, '..');
}

function extensionDir() {
  return path.join(publicDir(), 'extension');
}

function libFiles() {
  return ['util.js', 'html2md.js', 'profile.js', 'folder.js', 'links.js', 'handoff.js', 'odoo-dom.js'].map(function (f) {
    return path.join(extensionDir(), 'src', 'lib', f);
  });
}

function genericProfile() {
  return JSON.parse(fs.readFileSync(path.join(extensionDir(), 'profiles', 'generic.json'), 'utf8'));
}

// A blank page with the extension libraries loaded, for logic tests.
async function libPage(page) {
  await page.route('http://lib.test/**', function (route) {
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
  });
  await page.goto('http://lib.test/');
  for (const file of libFiles()) await page.addScriptTag({ path: file });
}

// Serves a captured Odoo page at its original URL, every other request is aborted (no network),
// then loads the extension libraries into it.
async function openFixture(page, htmlPath, url, options) {
  const opts = options || {};
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (opts.transform) html = opts.transform(html);
  await page.route('**/*', function (route) {
    const requested = route.request().url();
    if (requested.split('#')[0] === url.split('#')[0] && route.request().resourceType() === 'document') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.abort();
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (const file of libFiles()) await page.addScriptTag({ path: file });
}

function fixture(dir, name) {
  const html = path.join(dir, name + '.html');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'));
  return { html: html, url: meta.url, meta: meta };
}

function hasFixture(dir, name) {
  return fs.existsSync(path.join(dir, name + '.html')) && fs.existsSync(path.join(dir, name + '.json'));
}

async function extractFrom(page, profile, options) {
  return page.evaluate(function (args) {
    return globalThis.O2C.extract(args.profile, args.options);
  }, { profile: profile, options: options || {} });
}

// Copy of the extension with host permissions on every site, so the popup can be opened as a
// normal page in tests (activeTab is only granted by a real toolbar click).
function testExtensionCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'o2c-ext-'));
  fs.cpSync(extensionDir(), dir, { recursive: true });
  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return dir;
}

async function launchWithExtension() {
  const ext = testExtensionCopy();
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const extensionId = worker.url().split('/')[2];
  return { context: context, worker: worker, extensionId: extensionId, dir: ext };
}

// Serves fixtures for any page of the context.
async function routeFixtures(context, entries) {
  await context.route(/^https?:\/\/(?!lib\.test)/, function (route) {
    const requested = route.request().url().split('#')[0];
    const hit = entries.filter(function (e) {
      return e.url.split('#')[0] === requested;
    })[0];
    if (hit && route.request().resourceType() === 'document') {
      let html = fs.readFileSync(hit.html, 'utf8');
      if (hit.transform) html = hit.transform(html);
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.abort();
  });
}

// Prepares an OPFS directory as the "base folder" (same API as a real folder picked by the user),
// with the given project sub-folders, and the settings the popup needs.
async function setupExtension(env, options) {
  const opts = options || {};
  const page = await env.context.newPage();
  await page.goto('chrome-extension://' + env.extensionId + '/src/options/options.html');
  await page.evaluate(async function (o) {
    const root = await navigator.storage.getDirectory();
    try {
      await root.removeEntry(o.baseName, { recursive: true });
    } catch (e) {
      // first run
    }
    const base = await root.getDirectoryHandle(o.baseName, { create: true });
    for (const name of o.folders) await base.getDirectoryHandle(name, { create: true });
    await globalThis.O2C.fs.saveBaseHandle(base);
    await chrome.storage.local.clear();
    await chrome.storage.local.set(Object.assign({ testMode: true, testLinks: [], basePath: o.basePath }, o.settings));
  }, {
    baseName: opts.baseName || 'Projects',
    basePath: opts.basePath === undefined ? '/Users/test/Projects' : opts.basePath,
    folders: opts.folders || [],
    settings: opts.settings || {},
  });
  return page;
}

async function tabIdFor(env, url) {
  return env.worker.evaluate(async function (u) {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.filter(function (t) {
      return (t.url || '').split('#')[0] === u.split('#')[0];
    })[0];
    return tab ? tab.id : null;
  }, url);
}

async function openPopup(env, tabId) {
  const popup = await env.context.newPage();
  await popup.goto('chrome-extension://' + env.extensionId + '/src/popup/popup.html?tabId=' + tabId);
  return popup;
}

// Lists the OPFS tree under the base folder: { "DEMO/.claude-handoff/x.md": "content", ... }
async function readBase(page, baseName) {
  return page.evaluate(async function (name) {
    const out = {};
    async function walk(dir, prefix) {
      for await (const entry of dir.values()) {
        const p = prefix ? prefix + '/' + entry.name : entry.name;
        if (entry.kind === 'directory') await walk(entry, p);
        else out[p] = await (await entry.getFile()).text();
      }
    }
    const root = await navigator.storage.getDirectory();
    await walk(await root.getDirectoryHandle(name), '');
    return out;
  }, baseName || 'Projects');
}

async function testLinks(page) {
  return page.evaluate(async function () {
    return (await chrome.storage.local.get('testLinks')).testLinks || [];
  });
}

module.exports = {
  publicDir,
  extensionDir,
  libFiles,
  genericProfile,
  libPage,
  openFixture,
  fixture,
  hasFixture,
  extractFrom,
  launchWithExtension,
  routeFixtures,
  setupExtension,
  tabIdFor,
  openPopup,
  readBase,
  testLinks,
};
