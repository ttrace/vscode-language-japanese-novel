const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { loadChromePrint } = require('./load-chrome-print.cjs');

const { createChromePrintServer, findChromeExecutable } = loadChromePrint();

test('print server serves only the session and permitted assets inside the real workspace', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-print-'));
  const root = path.join(dir, 'project');
  await fs.mkdir(path.join(root, '.with'), { recursive: true });
  await fs.writeFile(path.join(root, '画 像.png'), 'image');
  await fs.writeFile(path.join(root, '原稿.txt'), 'private manuscript');
  await fs.writeFile(path.join(root, '.with/project-index.json'), '{}');
  await fs.writeFile(path.join(dir, 'outside.png'), 'outside');
  await fs.symlink(path.join(dir, 'outside.png'), path.join(root, 'link.png'));
  const session = await createChromePrintServer('<html><head></head><body>原稿</body></html>', '<作品>', root, '<html>print page</html>', Buffer.from('bundle'));
  try {
    assert.equal(new URL(session.url).hostname, '127.0.0.1');
    assert.equal(await (await fetch(session.url)).text(), '<html>print page</html>');
    const source = await (await fetch(session.url + 'source')).json();
    assert.equal(source.title, '<作品>');
    assert.ok(source.html.includes(`<base href="${session.url}assets/">`));
    assert.equal(await (await fetch(session.url + 'print.js')).text(), 'bundle');
    assert.equal(await (await fetch(session.url + 'assets/' + encodeURIComponent('画 像.png'))).text(), 'image');
    for (const asset of ['原稿.txt', '.with/project-index.json', 'link.png', '%2e%2e%2foutside.png', '%']) {
      assert.equal((await fetch(session.url + 'assets/' + asset)).status, 404, asset);
    }
    assert.equal((await fetch(new URL('/source', session.url))).status, 404);
    const invalidHostStatus = await new Promise((resolve, reject) => {
      const req = require('node:http').get(session.url, { headers: { Host: 'untrusted.example' } }, (response) => {
        response.resume(); resolve(response.statusCode);
      });
      req.on('error', reject);
    });
    assert.equal(invalidHostStatus, 403);
    assert.equal((await fetch(session.url + 'source', { method: 'POST' })).status, 405);
    assert.equal((await fetch(session.url + 'close', { method: 'POST' })).status, 204);
  } finally {
    session.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('configured Chrome path must identify an executable file', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-chrome-'));
  try {
    const executable = path.join(dir, 'Chrome with spaces');
    await fs.writeFile(executable, '#!/bin/sh\n');
    await fs.chmod(executable, 0o755);
    assert.equal(await findChromeExecutable(executable), executable);
    assert.equal(await findChromeExecutable(dir), undefined);
    assert.equal(await findChromeExecutable('relative/chrome'), undefined);
    assert.equal(await findChromeExecutable(path.join(dir, 'missing')), undefined);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Linux Chrome discovery uses PATH without substituting the default browser', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-chrome-path-'));
  try {
    const executable = path.join(dir, 'google-chrome-stable');
    await fs.writeFile(executable, '#!/bin/sh\n');
    await fs.chmod(executable, 0o755);
    assert.equal(await findChromeExecutable('', 'linux', { PATH: dir }), executable);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Chrome discovery uses Node platform and environment even with a browser process shim', async () => {
  const candidate = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const checked = [];
  const { findChromeExecutable } = loadChromePrint({
    globalProcess: { env: {}, browser: true },
    'node:process': { platform: 'darwin', env: {} },
    fs: {
      constants: { X_OK: 1 },
      promises: {
        stat: async (file) => ({ isFile: () => file === candidate }),
        access: async (file) => { checked.push(file); },
      },
    },
  });
  assert.equal(await findChromeExecutable(''), candidate);
  assert.deepEqual(checked, [candidate]);
});

test('Chrome launch passes the URL as an argument and disposes the server with the extension', async () => {
  const errors = [], launches = [], disposables = [];
  const fakeChrome = process.execPath;
  const { printInChrome } = loadChromePrint({
    './config': { getConfig: () => ({ chromePath: fakeChrome }) },
    vscode: {
      env: {},
      window: { showErrorMessage: (message) => errors.push(message), showInformationMessage() {} },
      workspace: { workspaceFolders: [{ uri: { fsPath: os.tmpdir() } }], fs: { readFile: async () => Buffer.from('test bundle') } },
      Uri: { joinPath: () => ({}) },
    },
    child_process: { spawn: (executable, args, options) => {
      launches.push({ executable, args, options });
      const child = new EventEmitter();
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    } },
  });
  try {
    await printInChrome({ extensionUri: {}, subscriptions: disposables }, '<head></head>', '作品');
    assert.equal(errors.length, 0);
    assert.equal(launches[0].executable, fakeChrome);
    assert.equal(launches[0].args[0], '--new-window');
    assert.equal(new URL(launches[0].args[1]).hostname, '127.0.0.1');
    assert.equal(launches[0].options.shell, undefined);
    assert.equal(disposables.length, 1);
  } finally { disposables.forEach((d) => d.dispose()); }
});

test('missing Chrome and remote workspaces produce actionable errors without launching', async () => {
  for (const remoteName of [undefined, 'ssh-remote']) {
    const errors = [];
    const { printInChrome } = loadChromePrint({
      './config': { getConfig: () => ({ chromePath: '/missing/chrome' }) },
      vscode: { env: { remoteName }, window: { showErrorMessage: (message) => errors.push(message) } },
    });
    await printInChrome({ subscriptions: [] }, '', '');
    assert.equal(errors.length, 1);
    assert.match(errors[0], remoteName ? /ローカル/ : /Chrome/);
  }
});


test('failed Chrome process startup closes its print server', async () => {
  const disposables = [];
  let url;
  const { printInChrome } = loadChromePrint({
    './config': { getConfig: () => ({ chromePath: process.execPath }) },
    vscode: {
      env: {}, window: {},
      workspace: { workspaceFolders: [{ uri: { fsPath: os.tmpdir() } }], fs: { readFile: async () => Buffer.from('bundle') } },
      Uri: { joinPath: () => ({}) },
    },
    child_process: { spawn: (_executable, args) => {
      url = args[1];
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('error', new Error('blocked executable')));
      return child;
    } },
  });
  try {
    await assert.rejects(printInChrome({ extensionUri: {}, subscriptions: disposables }, '<head></head>', '作品'), /blocked executable/);
    await assert.rejects(fetch(url));
  } finally { disposables.forEach((d) => d.dispose()); }
});
