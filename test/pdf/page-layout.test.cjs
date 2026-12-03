const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { printContent } = require('./print-content.cjs');

test('Vivliostyle: page footer stays below manuscript in both writing directions', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="viewer" style="width:900px;height:1000px"></div>');
    await page.evaluate(() => { window.module = { exports: {} }; });
    await page.addScriptTag({ path: require.resolve('@vivliostyle/core') });
    const css = fs.readFileSync(path.join(__dirname, '../../htdocs/css/print.css'), 'utf8');
    for (const customCss of [undefined, css]) {
      for (const writingDirection of ['vertical-rl', 'horizontal-tb']) {
        // The bundled example is vertical; use the same geometry to check horizontal page flow.
        const html = (await printContent({ writingDirection }, customCss?.replace('writing-mode: vertical-rl;', `writing-mode: ${writingDirection};`)))
          .replace('<h1>見出し</h1><p>日本語の本文</p>', '<h3>見出し</h3>' + ('<p>' + '日本語の本文。'.repeat(60) + '</p>').repeat(6));
        const geometry = await page.evaluate(async (html) => {
          document.querySelector('#viewer').innerHTML = '';
          const viewer = new module.exports.CoreViewer(
            { viewportElement: document.querySelector('#viewer') },
            { renderAllPages: true, fitToScreen: false, pageViewMode: 'singlePage' },
          );
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Vivliostyle timed out')), 60000);
            viewer.addListener('readystatechange', () => {
              if (viewer.readyState === 'complete') { clearTimeout(timer); resolve(); }
            });
            viewer.loadDocument({ url: URL.createObjectURL(new Blob([html], { type: 'text/html' })) });
          });
          return [...document.querySelectorAll('[data-vivliostyle-page-container]')].map((container) => {
            const paragraphs = [...container.querySelectorAll('p')];
            const footer = [...container.querySelectorAll('span')].find((el) => /^(左 |右 |p -)/.test(el.textContent));
            return {
              bodyBottom: Math.max(...paragraphs.map((el) => el.getBoundingClientRect().bottom)),
              footerTop: footer?.getBoundingClientRect().top,
            };
          });
        }, html);
        assert.ok(geometry.some((g) => Number.isFinite(g.bodyBottom)), 'body rendered');
        for (const g of geometry) {
          assert.ok(g.footerTop !== undefined, 'footer rendered');
          assert.ok(g.bodyBottom <= g.footerTop, `${customCss ? 'print.css' : 'default'} ${writingDirection}: body ${g.bodyBottom}, footer ${g.footerTop}`);
        }
      }
    }
  } finally {
    await browser.close();
  }
});
