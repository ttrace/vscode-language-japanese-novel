const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { loadChromePrint } = require('./load-chrome-print.cjs');
const { printContent } = require('./print-content.cjs');

const { createChromePrintServer } = loadChromePrint();

test('Chrome uses bundled Core to paginate and invoke printing, including reprinting', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-chrome-browser-'));
  try {
    await fs.writeFile(path.join(dir, '画 像.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64'));
    const title = '作品 </title><script>window.__titleInjected=1</script> & PDF';
    const pageHtml = await fs.readFile(path.join(__dirname, '../../dist/chromePrint/index.html'), 'utf8');
    const bundle = await fs.readFile(path.join(__dirname, '../../dist/chromePrint/print.js'));
    for (const writingDirection of ['vertical-rl', 'horizontal-tb']) {
      const html = (await printContent({ writingDirection }))
        .replace('<p>日本語の本文</p>', '<p><ruby>本文<rt>ほんぶん</rt></ruby>の確認です。<img src="画 像.png" width="10" height="10"></p>' + ('<p>' + '日本語の本文です。'.repeat(60) + '</p>').repeat(4));
      const session = await createChromePrintServer(html, title, dir, pageHtml, bundle);
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
      page.on('console', (message) => { if (message.type() === 'error') { errors.push(message.text()); console.error(message.text()); } });
      let printCount = 0;
      let printedFrame;
      let notifyPrint;
      let printed = new Promise((resolve) => { notifyPrint = resolve; });
      await page.exposeBinding('__testPrint', ({ frame }) => { printCount++; printedFrame = frame; notifyPrint(); });
      await page.addInitScript(() => { window.print = () => window.__testPrint(); });
      try {
        await page.goto(session.url);
        await page.waitForFunction(() => !document.querySelector('#print').disabled, undefined, { timeout: 60000 });
        await printed;
        assert.equal(printCount, 1);
        assert.equal(await page.title(), `${title} · novel-writer`);
        assert.equal(await page.locator('#document-title').textContent(), title);
        const thumbnail = page.frameLocator('#page-preview-frame');
        assert.equal(await thumbnail.locator('[data-vivliostyle-page-container]').count(), 1);
        assert.ok((await thumbnail.locator('body').textContent()).includes('本文'));
        assert.equal(await page.locator('#page-preview-frame').getAttribute('sandbox'), 'allow-same-origin');
        const previewBox = await page.locator('#preview').boundingBox();
        assert.ok(previewBox.width <= 222 && previewBox.height > 200 && previewBox.height < 500);
        const documentInfo = await printedFrame.evaluate(() => ({
          title: document.title,
          pages: document.querySelectorAll('[data-vivliostyle-page-container]').length,
          text: document.body.textContent,
          ruby: document.querySelectorAll('ruby').length,
          images: [...document.images].map((img) => img.naturalWidth),
          injected: window.__titleInjected || null,
        }));
        assert.equal(documentInfo.title, title);
        assert.ok(documentInfo.pages > 1, `pagination: ${writingDirection}`);
        assert.ok(documentInfo.text.includes('本文'));
        assert.ok(documentInfo.ruby > 0);
        assert.ok(documentInfo.images.includes(1), 'workspace image is loaded via the injected base URL');
        assert.equal(documentInfo.injected, null);
        assert.equal(await page.evaluate(() => window.__titleInjected || null), null);
        printed = new Promise((resolve) => { notifyPrint = resolve; });
        await page.click('#print');
        await printed;
        assert.equal(printCount, 2);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
        session.close();
      }
    }
  } finally {
    await browser.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
