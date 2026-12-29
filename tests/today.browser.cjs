// Smoke test using local synthetic data only. Requires Chrome and Playwright.
const { chromium } = require('playwright');
const { strict: assert } = require('node:assert');
const { randomUUID } = require('node:crypto');
const url = 'http://127.0.0.1:8876/';
(async () => {
  const browser = await chromium.launch({ channel:'chrome' });
  try {
    const page = await browser.newPage({ viewport: {width:1360,height:910} });
    const errors = [];
    page.on('pageerror', err => { errors.push(err.message); console.error(err); });
    page.setDefaultTimeout(8000);
    await page.route('https://**/*', r => r.abort());
    const action = key => page.locator('#todayApp [data-do="'+key+'"]').first().click();
    const save = () => page.locator('#dayDialog [type="submit"]').click();
    await page.goto(url+'auth.html');
    await page.locator('#sampleLink').click();
    await page.locator('.td-hero').waitFor();
    assert.match(await page.locator('.td-hero').innerText(),/Sketch the product roadmap/);
    for (const width of [1360,390,320]) {
      await page.setViewportSize({width,height:910});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok(await page.locator('.td-hero').evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    }
    await page.locator('[data-do="energy"][data-id="low"]').click();
    await action('pace');
    await page.locator('#dayDialog select[name="minutes"]').selectOption('30');
    await save();
    assert.match(await page.locator('.td-hero p').innerText(),/15m/);
    await action('start');
    await page.locator('#focusOvToggleBtn').click();
    await page.keyboard.press('Escape');
    await action('toggle');
    await page.locator('[data-do="filter"][data-id="Done"]').click();
    await action('toggle');
    await action('Week');
    await action('reflect');
    await page.locator('#dayDialog textarea').fill('A walk helped.');
    await save();
    await page.getByText('A walk helped.',{exact:true}).waitFor();
    await action('Journey');
    await page.locator('[data-do="sector"]').waitFor();
    await action('Tools');
    await action('classic');
    await page.locator('#backToday').click();
    await page.locator('.td-hero').waitFor();
    await page.goto(url+'auth.html');
    await page.locator('[data-mode="register"]').click();
    const form = page.locator('#registerForm');
    await form.locator('[name="displayName"]').fill('Test');
    await form.locator('[name="email"]').fill('sample@example.test');
    await form.locator('[name="password"]').fill('Test-'+randomUUID());
    await form.locator('[type="submit"]').click();
    await page.locator('.td-hero').waitFor();
    assert.doesNotMatch(await page.locator('.td-hero').innerText(),/Sketch the product/);
    await action('add');
    await page.locator('#dayDialog input[name="title"]').fill('Practice & review <code>');
    await save();
    await page.locator('.td-hero h1').getByText('Practice & review <code>').waitFor();
    await page.waitForFunction(()=>document.querySelector('#tdSync')?.textContent==='On this browser');
    await page.reload();
    await page.locator('.td-hero h1').waitFor();
    assert.equal(await page.locator('.td-hero h1').textContent(),'Practice & review <code>');
    assert.deepEqual(errors,[]);
    console.log('Adaptive dashboard smoke test passed');
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
