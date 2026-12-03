const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadChromePrint(overrides = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../../src/chromePrint.ts'), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, Buffer, process: overrides.globalProcess ?? process, URL, setTimeout, clearTimeout, console,
    require(name) {
      if (name in overrides) return overrides[name];
      if (name === 'vscode') return {};
      if (name === './config') return { getConfig: () => ({ chromePath: '' }) };
      return require(name);
    },
  });
  return exports;
}
module.exports = { loadChromePrint };
