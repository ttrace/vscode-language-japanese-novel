const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Run the actual HTML generator without an Extension Host or module startup side effects.
async function printContent(settings = {}, customCss) {
  const config = {
    writingDirection: 'vertical-rl', lineLength: 42, linesPerPage: 18,
    lineHeightRate: 1.75, pageStarting: '左', originPageNumber: 7,
    numberFormatL: '左 ${pageNumber}', numberFormatR: '右 ${pageNumber}',
    ...settings,
  };
  const vscode = {
    window: { createOutputChannel: () => ({}) },
    workspace: {
      workspaceFolders: [{ name: '作品', uri: '/project' }],
      fs: {
        stat: async () => { if (customCss === undefined) throw new Error('missing'); },
        readFile: async () => Buffer.from(customCss),
      },
    },
    Uri: { joinPath: (...parts) => parts.join('/') },
  };
  const source = fs.readFileSync(path.join(__dirname, '../../src/pdf.ts'), 'utf8');
  const code = ts.transpileModule(source + '\nexport { getPrintContent };', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, Buffer, console: { log() {} },
    require: (name) => {
      if (name === 'vscode') return vscode;
      if (name === './chromePrint') return {};
      if (name === './config') return { getConfig: () => config };
      if (name === './editor') return { editorText: () => '<h1>見出し</h1><p>日本語の本文</p>' };
      return require(name);
    },
  });
  return exports.getPrintContent();
}

module.exports = { printContent };
