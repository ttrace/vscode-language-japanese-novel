const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Run a source file outside of VS Code with the given modules replaced.
module.exports = function loadSource(file, modules, suffix = '') {
  const source = fs.readFileSync(path.join(__dirname, '../../src', file), 'utf8');
  const { outputText } = ts.transpileModule(source + suffix, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, Buffer, setTimeout, clearTimeout, console: { log() {}, error() {} },
    require: (name) => modules[name] ?? require(name),
  });
  return exports;
};
