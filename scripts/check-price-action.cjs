const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
    let workers = 0; page.on('worker', () => workers++); page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:4233/pricesketch/tests/worker-smoke/index.html?price-action=1');
    await page.waitForFunction(() => !!window.paTest); assert.equal(workers, 0);
    const verification = await page.evaluate(() => window.paTest.verify()), results = [];
    for (const kind of ['pin', 'inside', 'outside', 'railroad', 'reversal', 'engulfing', 'false-breakout']) {
      await page.evaluate(k => window.paTest.use(k), kind);
      await page.locator(`[data-price-action="${kind}"] >button`).click();
      const dialog = page.locator('#pa-settings-' + kind);
      await dialog.locator('[name=left]').fill('1'); await dialog.locator('[name=right]').fill('1');
      if (kind === 'pin') { await dialog.locator('[name=minTailBody]').fill('2'); await dialog.locator('[name=maxNoseFraction]').fill('0.1'); await dialog.locator('[name=bodyZoneFraction]').fill('0.25'); }
      if (kind === 'railroad') { await dialog.locator('[name=minBodyFraction]').fill('0.7'); await dialog.locator('[name=endpointTicks]').fill('0'); }
      await dialog.locator('.method-open').click();
      await page.locator(`[data-price-action="${kind}"] >label input`).check();
      await page.waitForFunction(k => document.querySelector(`[data-price-action="${k}"] output`).textContent.includes('форм'), kind);
      const status = await page.locator(`[data-price-action="${kind}"] >output`).textContent();
      assert(status.startsWith(kind === 'false-breakout' ? '2 форм' : '1 форм'), kind + ' ' + status);
      results.push({ kind, status }); await page.locator(`[data-price-action="${kind}"] >label input`).uncheck();
    }
    await page.locator('[data-price-action=inside] >label input').check();
    await page.evaluate(() => window.paTest.rapid());
    await page.waitForFunction(() => document.querySelector('[data-price-action=inside] >output').textContent.startsWith('1 форм'));
    await page.locator('[data-price-action=inside] >label input').uncheck();
    await page.evaluate(() => window.paTest.large()); const before = workers;
    await page.locator('[data-price-action=inside] >label input').check();
    assert((await page.locator('[data-price-action=inside] >output').textContent()).startsWith('Отказ:')); assert.equal(workers, before);
    await page.locator('[data-price-action=inside] >label input').uncheck();
    assert.deepEqual(errors, []);
    const ui = await browser.newPage();
    await ui.route('**/*', r => new URL(r.request().url()).origin === 'http://127.0.0.1:4232' ? r.continue() : r.abort());
    await ui.goto('http://127.0.0.1:4232/pricesketch/'); await ui.waitForSelector('[data-price-action=pin]', { state: 'attached' });
    let mobileChecks = 0;
    for (const width of [320, 360, 375, 390, 414, 430]) for (const landscape of [false, true]) {
      const viewport = landscape ? { width: Math.round(width * 1.9), height: width } : { width, height: Math.round(width * 1.9) };
      await ui.setViewportSize(viewport); await ui.locator('#indicators-toggle').click();
      for (const kind of ['pin', 'inside', 'outside', 'railroad', 'reversal', 'engulfing', 'false-breakout']) {
        const gear = ui.locator(`[data-price-action="${kind}"] >button`); await gear.click();
        if (width === 320 && !landscape && kind === 'pin') await ui.screenshot({ path: '/tmp/price-action-mobile.png' });
        const bounds = await ui.locator('#pa-settings-' + kind).evaluate(e => {
          const box = e.getBoundingClientRect(), header = e.querySelector('.debug-heading').getBoundingClientRect(), fields = e.querySelector('.settings-fields').getBoundingClientRect(), close = e.querySelector('.debug-close').getBoundingClientRect();
          return { overflow: e.scrollWidth > e.clientWidth + 1, height: box.height, footer: header.top >= fields.bottom - 1, close: close.width >= 44 && close.height >= 44, touch: [...e.querySelectorAll('.pa-fields >label')].every(l => l.getBoundingClientRect().height >= 44) };
        });
        assert(!bounds.overflow); assert(bounds.height < viewport.height); assert(bounds.footer); assert(bounds.close); assert(bounds.touch);
        await ui.locator('#pa-settings-' + kind + ' .debug-close').click(); mobileChecks++;
      }
      await ui.locator('#indicators >.debug-heading .debug-close').click();
    }
    await ui.locator('#indicators-toggle').click(); await ui.locator('[data-price-action=inside] >button').click();
    await ui.locator('#pa-settings-inside [name=bullish]').fill('#123456');
    await ui.locator('#pa-settings-inside .method-open').click();
    const key = 'pricesketch.price-action.v1.inside';
    assert.equal(await ui.evaluate(k => JSON.parse(localStorage.getItem(k)).bullish, key), '#123456');
    await ui.reload(); await ui.waitForSelector('[data-price-action=inside]', { state: 'attached' });
    assert.equal(await ui.evaluate(k => JSON.parse(localStorage.getItem(k)).bullish, key), '#123456');
    console.log(JSON.stringify({ verification, results, mobileChecks, lazyWorkers: true, staleSwitch: true, limitBeforeWorker: true, persistence: true, errors }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
