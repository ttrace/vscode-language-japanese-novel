const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// Exercise the actual compiler with in-memory I/O, without starting VS Code.
async function compile(files, texts, enableSeparator, encodings = {}) {
  let output = Buffer.alloc(0);
  const exports = {};
  const iconv = require('iconv-lite');
  const vscode = {
    Uri: { file: (fsPath) => ({ fsPath }) },
    window: { showErrorMessage: (message) => { throw new Error(message); } },
    workspace: {
      workspaceFolders: [{ name: '作品', uri: { fsPath: '/project' } }],
      openTextDocument: async (uri) => ({ encoding: encodings[uri.fsPath] ?? 'utf8' }),
      decode: async (bytes, { encoding }) => iconv.decode(Buffer.from(bytes), encoding),
      encode: async (text, { encoding }) => iconv.encode(text, encoding),
    },
  };
  const encodingExports = {};
  const encodingSource = fs.readFileSync(path.join(__dirname, '../src/manuscriptEncoding.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(encodingSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    exports: encodingExports, Buffer,
    require: (name) => name === 'vscode' ? vscode : require(name),
  });
  const source = fs.readFileSync(path.join(__dirname, '../src/compile.ts'), 'utf8');
  const code = ts.transpileModule(source + `
    fileList = () => ({ files: testFiles });
    draftRoot = () => '/project/原稿';
  `, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, {
    exports, Buffer, testFiles: files, console: { log() {} },
    require(name) {
      if (name === 'vscode') return vscode;
      if (name === './manuscriptEncoding') return encodingExports;
      if (name === 'fs') return {
        existsSync: () => true,
        mkdirSync: () => {},
        writeFileSync: (_file, bytes) => { output = Buffer.from(bytes); },
        readFileSync: (file) => { assert.ok(file in texts); return Buffer.from(texts[file]); },
      };
      if (name === './config') return { getConfig: () => ({ enableSeparator, separator: '＊', draftFileType: '.txt' }) };
      if (name === './extension') return { deadLineFolderPath: () => '' };
      if (name === './pathComparison') return {};
      if (name === './withProject') return { loadWithProjectConfig: () => null };
      return require(name);
    },
  });
  await exports.default();
  return output;
}

for (const enableSeparator of [false, true]) {
  for (const trailingNewline of ['', '\n']) {
    test(`nested directories: separator=${enableSeparator}, trailing newline=${!!trailingNewline}`, async () => {
      const files = [
        { directoryName: '第1章' }, { dir: 'a.txt' },
        { directoryName: '空の章' }, { directoryName: '第2章' }, { dir: 'b.txt' },
        { directoryName: '末尾の空フォルダー' },
      ];
      const texts = { 'a.txt': '前の原稿' + trailingNewline, 'b.txt': '次の原稿' };
      const separator = enableSeparator ? '\n　　　＊\n\n' : '';
      assert.equal((await compile(files, texts, enableSeparator)).toString(), '前の原稿\n' + separator + '次の原稿');
    });
  }
}

test('empty manuscript list produces no separators', async () => {
  assert.equal((await compile([{ directoryName: '空の章' }], {}, true)).toString(), '');
});

for (const enableSeparator of [false, true]) {
  test(`only master UTF-8 BOM is retained: separator=${enableSeparator}`, async () => {
    const texts = { 'a.txt': '\uFEFF第二章\n\n', 'b.txt': '\uFEFF第三章\n本文\uFEFF中の文字' };
    const separator = enableSeparator ? '\n　　　＊\n\n' : '';
    assert.equal((await compile([{ dir: 'a.txt' }, { dir: 'b.txt' }], texts, enableSeparator)).toString(),
      '\uFEFF第二章\n\n' + separator + '第三章\n本文\uFEFF中の文字');
  });
}

test('mixed LF, CRLF and CR follow master newline', async () => {
  const files = [{ dir: 'a.txt' }, { dir: 'b.txt' }];
  for (const eol of ['\n', '\r\n', '\r']) {
    const output = await compile(files, { 'a.txt': '一' + eol, 'b.txt': '二\r三\r\n四\n五' }, false);
    assert.equal(output.toString(), ['一', '二', '三', '四', '五'].join(eol));
  }
});

test('UTF-16BE master and UTF-8 input preserve master BOM and encoding', async () => {
  const master = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('一\r\n', 'utf16le').swap16()]);
  const output = await compile([{ dir: 'a.txt' }, { dir: 'b.txt' }], { 'a.txt': master, 'b.txt': '二\n' }, false);
  assert.deepEqual(output, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('一\r\n二\r\n', 'utf16le').swap16()]));
});

test('Shift_JIS master uses VS Code detected encoding and rejects unrepresentable text', async () => {
  const iconv = require('iconv-lite');
  const files = [{ dir: 'a.txt' }, { dir: 'b.txt' }];
  const texts = { 'a.txt': iconv.encode('一\r\n', 'shiftjis'), 'b.txt': '二' };
  const output = await compile(files, texts, false, { 'a.txt': 'shiftjis' });
  assert.deepEqual(output, iconv.encode('一\r\n二', 'shiftjis'));
  await assert.rejects(compile(files, { ...texts, 'b.txt': '😀' }, false, { 'a.txt': 'shiftjis' }), /表現できない/);
  await assert.rejects(compile(files, { ...texts, 'a.txt': Buffer.from([0x82]) }, false), /安全に判定/);
});
