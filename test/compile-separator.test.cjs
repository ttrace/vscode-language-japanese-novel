const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// Exercise the actual compiler with in-memory I/O, without starting VS Code.
function compile(files, texts, enableSeparator) {
  let output = '';
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/compile.ts'), 'utf8');
  const code = ts.transpileModule(source + `
    fileList = () => ({ files: testFiles });
    draftRoot = () => '/project/原稿';
  `, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, {
    exports, testFiles: files, console: { log() {} },
    require(name) {
      if (name === 'vscode') return {
        workspace: { workspaceFolders: [{ name: '作品', uri: { fsPath: '/project' } }] },
      };
      if (name === 'fs') return {
        existsSync: () => true,
        writeFileSync: () => { output = ''; },
        readFileSync: (file) => { assert.ok(file in texts); return texts[file]; },
        appendFileSync: (_file, text) => { output += text; },
      };
      if (name === './config') return { getConfig: () => ({ enableSeparator, separator: '＊', draftFileType: '.txt' }) };
      if (name === './extension') return { deadLineFolderPath: () => '' };
      if (name === './pathComparison') return {};
      if (name === './withProject') return { loadWithProjectConfig: () => null };
      return require(name);
    },
  });
  exports.default();
  return output;
}

for (const enableSeparator of [false, true]) {
  for (const trailingNewline of ['', '\n']) {
    test(`nested directories: separator=${enableSeparator}, trailing newline=${!!trailingNewline}`, () => {
      const files = [
        { directoryName: '第1章' }, { dir: 'a.txt' },
        { directoryName: '空の章' }, { directoryName: '第2章' }, { dir: 'b.txt' },
        { directoryName: '末尾の空フォルダー' },
      ];
      const texts = { 'a.txt': '前の原稿' + trailingNewline, 'b.txt': '次の原稿' };
      const separator = enableSeparator ? '\n　　　＊\n\n' : '';
      assert.equal(compile(files, texts, enableSeparator), '前の原稿\n' + separator + '次の原稿');
    });
  }
}

test('empty manuscript list produces no separators', () => {
  assert.equal(compile([{ directoryName: '空の章' }], {}, true), '');
});

for (const enableSeparator of [false, true]) {
  test(`UTF-8 BOM is stripped only from each file start: separator=${enableSeparator}`, () => {
    const texts = { 'a.txt': '\uFEFF第二章\n\n', 'b.txt': '\uFEFF第三章\n本文\uFEFF中の文字' };
    const separator = enableSeparator ? '\n　　　＊\n\n' : '';
    assert.equal(compile([{ dir: 'a.txt' }, { dir: 'b.txt' }], texts, enableSeparator),
      '第二章\n\n' + separator + '第三章\n本文\uFEFF中の文字');
  });
}
