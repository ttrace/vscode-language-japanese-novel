const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

async function run({ failWrite = false, failLaunch = false, preview = false } = {}) {
  const state = { writes: [], prints: [], errors: [], previews: 0 };
  const folder = { uri: { fsPath: '/project/日本語 folder' } };
  const vscode = {
    window: {
      createOutputChannel: () => ({ appendLine() {} }),
      activeTextEditor: { document: { fileName: '/project/日本語 folder/原稿 <見出し>.txt' } },
      showErrorMessage: (s) => state.errors.push(s),
    },
    workspace: { workspaceFolders: [folder], fs: {
      writeFile: async (...args) => { if (failWrite) throw Error('write failed'); state.writes.push(args); },
    } },
    Uri: { joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts) }) },
  };
  const source = fs.readFileSync(path.join(__dirname, '../../src/pdf.ts'), 'utf8');
  const code = ts.transpileModule(source + `
    getPrintContent = async () => '<html>原稿</html>';
    launchVivlioStylePreviewOnPanel = () => { testState.previews++; };
  `, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, Buffer, testState: state, console: { log() {}, error() {} }, require(name) {
    if (name === 'vscode') return vscode;
    if (name === './config' || name === './editor') return {};
    if (name === './chromePrint') return { printInChrome: async (...args) => {
      if (failLaunch) throw Error('launch failed'); state.prints.push(args);
    } };
    if (name === 'child_process') throw Error('PDF export must not invoke an external runtime');
    return require(name);
  } });
  await exports.exportpdf({ subscriptions: [] }, preview);
  return state;
}

test('PDF export hands the generated HTML and suggested filename to Chrome', async () => {
  const state = await run();
  assert.equal(state.writes.length, 1);
  assert.equal(state.prints.length, 1);
  assert.equal(state.prints[0][1], '<html>原稿</html>');
  assert.equal(state.prints[0][2], '原稿 <見出し>');
});

test('HTML save failure stops Chrome launch', async () => {
  const state = await run({ failWrite: true });
  assert.equal(state.prints.length, 0);
  assert.equal(state.errors.length, 1);
});

test('Chrome launch failure is reported', async () => {
  const state = await run({ failLaunch: true });
  assert.equal(state.errors.length, 1);
});

test('PDF preview keeps using the existing webview', async () => {
  const state = await run({ preview: true });
  assert.equal(state.previews, 1);
  assert.equal(state.prints.length, 0);
});
