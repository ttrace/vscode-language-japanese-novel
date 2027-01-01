const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const loadSource = require('../preview/load-source.cjs');

test('the PDF preview waits for the page and releases its listeners', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-writer-pdf-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, 'dist', 'vivlioViewer'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'dist', 'vivlioViewer', 'index.html'), '<script src=vivlio.js></script>');

  const posted = [];
  const fromPage = new Set();
  let editorListeners = 0;
  let closePanel;
  const listen = () => { editorListeners++; return { dispose: () => { editorListeners--; } }; };
  const panel = {
    viewType: 'pdfPreview', reveal() {},
    onDidDispose: (listener) => { closePanel = listener; },
    webview: {
      html: '', asWebviewUri: (uri) => uri.fsPath,
      postMessage: (message) => posted.push(message),
      onDidReceiveMessage: (listener) => { fromPage.add(listener); return { dispose: () => fromPage.delete(listener) }; },
    },
  };
  const uri = (fsPath) => ({ fsPath });
  const vscode = {
    window: {
      createOutputChannel: () => ({ appendLine() {} }), createWebviewPanel: () => panel,
      activeColorTheme: { kind: 1 }, onDidChangeTextEditorSelection: listen,
      // A manuscript hidden behind another tab has no visible range.
      activeTextEditor: { document: {}, visibleRanges: [], selection: { active: { line: 4 } } },
      showErrorMessage: (message) => assert.fail(message),
    },
    workspace: {
      workspaceFolders: [{ uri: uri(folder) }], onDidChangeTextDocument: listen,
      fs: { writeFile: async (file, data) => fs.writeFileSync(file.fsPath, data) },
    },
    extensions: { getExtension: () => ({ extensionPath: folder }) },
    ViewColumn: { Two: 2 }, ColorThemeKind: { Dark: 2 },
    Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
    Disposable: { from: (...items) => ({ dispose: () => items.forEach((item) => item.dispose()) }) },
  };
  const { exportpdf } = loadSource('pdf.ts', {
    vscode, './config': { getConfig: () => ({ writingDirection: 'vertical-rl' }) }, './editor': {}, './chromePrint': {},
  }, '\ngetPrintContent = async () => "<html>原稿</html>";');
  const ready = () => [...fromPage].forEach((listener) => listener({ command: 'ready' }));

  await exportpdf({ extensionPath: folder }, true);
  assert.equal(posted.length, 0, 'nothing is sent before the page can receive it');
  ready();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].content, '<html>原稿</html>');
  assert.equal(posted[0].lineNumber, 5);

  await exportpdf({ extensionPath: folder }, true);
  assert.equal(posted.length, 2, 'running the command again refreshes the open panel');
  assert.equal(editorListeners, 2, 'listeners do not pile up');
  closePanel();
  assert.equal(editorListeners, 0);
});
