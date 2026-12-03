const assert = require('node:assert/strict');
const { test } = require('node:test');
const { printContent } = require('./print-content.cjs');

for (const writingDirection of ['vertical-rl', 'horizontal-tb']) {
  test(`${writingDirection}: page writing mode and first page`, async () => {
    const html = await printContent({ writingDirection });
    assert.match(html, /@page\s*:first\s*\{\s*counter-reset: page 6;/);
    assert.match(html, new RegExp(`html \\{[^}]*writing-mode: ${writingDirection}`));
    assert.match(html, /size: 148mm 210mm/);
    assert.match(html, /margin-top: 10%/);
    assert.match(html, /<h1>見出し<\/h1>/);
  });
}

