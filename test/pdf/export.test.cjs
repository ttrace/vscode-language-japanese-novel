const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

async function run({ fileName = '出力 $(名前)', failWrite = false, failLaunch = false } = {}) {
  const state = { writes: [], tasks: [], errors: [], infos: [], disposed: false, legacyCalls: 0 };
  const folder = { uri: { fsPath: '/project/日本語 folder' } };
  const uri = (filePath) => ({ fsPath: filePath });
  const vscode = {
    window: {
      createOutputChannel: () => ({ appendLine() {} }),
      showInputBox: async () => fileName,
      showInformationMessage: (s) => state.infos.push(s),
      showErrorMessage: (s) => state.errors.push(s),
    },
    workspace: { workspaceFolders: [folder], fs: {
      writeFile: async (...args) => { if (failWrite) throw Error('write failed'); state.writes.push(args); },
    } },
    Uri: { joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
    ShellQuoting: { Strong: 1 },
    ShellExecution: class { constructor(command, args, options) { Object.assign(this, { command, args, options }); } },
    Task: class { constructor(definition, scope, name, source, execution) { Object.assign(this, { definition, scope, name, source, execution }); } },
    tasks: {
      onDidEndTaskProcess: (listener) => { state.listener = listener; return { dispose() { state.disposed = true; } }; },
      executeTask: async (task) => { if (failLaunch) throw Error('launch failed'); state.tasks.push(task); state.execution = { task }; return state.execution; },
    },
  };
  const source = fs.readFileSync(path.join(__dirname, '../../src/pdf.ts'), 'utf8');
  const code = ts.transpileModule(source + '\ngetPrintContent = async () => "<html>原稿</html>";', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, Buffer, console: { log() {}, error() {} }, require(name) {
    if (name === 'vscode') return vscode;
    if (name === './config' || name === './editor') return {};
    if (name === 'child_process') return { exec() { state.legacyCalls++; } };
    return require(name);
  } });
  await exports.exportpdf({ subscriptions: [] }, false);
  return state;
}

test('PDF task uses workspace cwd and strongly quoted paths', async () => {
  const state = await run();
  assert.equal(state.tasks.length, 1);
  assert.equal(state.writes.length, 1);
  const execution = state.tasks[0].execution;
  assert.equal(execution.options.cwd, '/project/日本語 folder');
  assert.equal(execution.command, 'npx');
  assert.deepEqual(Array.from(execution.args, (a) => typeof a === 'string' ? a : a.value),
    ['--yes', '@vivliostyle/cli@11.6.0', 'build', '/project/日本語 folder/publish.html', '-f', 'pdf', '-o', '/project/日本語 folder/出力 $(名前).pdf']);
  for (const index of [3, 7]) assert.equal(execution.args[index].quoting, 1);
  state.listener({ execution: state.execution, exitCode: 1 });
  assert.equal(state.errors.length, 1);
  assert.equal(state.disposed, true);
});

test('cancelled PDF name performs no writes or launches', async () => {
  const state = await run({ fileName: '' });
  assert.equal(state.writes.length, 0);
  assert.equal(state.tasks.length + state.legacyCalls, 0);
});

test('HTML save failure stops PDF launch and shows an error', async () => {
  const state = await run({ failWrite: true });
  assert.equal(state.tasks.length + state.legacyCalls, 0);
  assert.equal(state.errors.length, 1);
});

test('task launch failure is reported and listener disposed', async () => {
  const state = await run({ failLaunch: true });
  assert.equal(state.errors.length, 1);
  assert.equal(state.disposed, true);
});

test('only successful PDF task reports completion', async () => {
  const state = await run();
  state.listener({ execution: { task: {} }, exitCode: 0 });
  assert.equal(state.disposed, false);
  state.listener({ execution: state.execution, exitCode: 0 });
  assert.ok(state.infos.some((s) => s.includes('保存が終わりました')));
  assert.equal(state.errors.length, 0);
});
