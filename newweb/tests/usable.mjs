// Usability fixes and edge cases from the 2026-12-02 live audit (handbook/AUDIT.md, F-n and C-n ids).
// Run after `npm --prefix newweb run build`. Serves docs/ on USABLE_PORT (default 4311); HASHWING_CONSOLE_URL targets a deployment.
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { serve } from '../../tests/web/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const remote = process.env.HASHWING_CONSOLE_URL;
const { server, url: rootUrl } = remote ? { server: null } : await serve(Number(process.env.USABLE_PORT || 4311), '/flightseal');
const url = remote || `${rootUrl}console/`;

const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push(true); console.log(`ok ${name}`); }
  catch (error) { checks.push(false); console.error(`FAIL ${name}: ${(error.message || String(error)).split('\n')[0]}`); }
}
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
async function fresh(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}
const settle = (page) => page.waitForFunction(() => document.querySelector('h1') && !document.querySelector('.busy-card'), null, { timeout: 30000 }).then(() => page.waitForTimeout(400));
const open = async (page, hash) => { await page.goto(`${url}${hash}`); await settle(page); };
const text = (page) => page.evaluate(() => document.querySelector('main')?.innerText || document.body.innerText);
const file = (name, size, fill = 'a') => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(size, fill) });

// C-1 / F-03: the mode is chosen before the action, in both modes.
await check('Seal: "What are you sealing?" comes before the Seal button, in DOM and Tab order', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/protect');
  for (const [mode, button] of [['manifest', '#manifest-seal'], ['embedded', '#protect-seal']]) {
    await page.check(`input[name="protect-mode"][value="${mode}"]`);
    const before = await page.evaluate((sel) => {
      const choice = document.querySelector('fieldset.mode-choice'); const seal = document.querySelector(sel);
      return !!choice && !!seal && Boolean(choice.compareDocumentPosition(seal) & Node.DOCUMENT_POSITION_FOLLOWING);
    }, button);
    assert.equal(before, true, `${mode}: the mode choice precedes ${button}`);
  }
  await context.close();
});
await check('Seal: arrow keys change "What are you sealing?" and focus stays on the chosen radio', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/protect');
  const focused = () => page.evaluate(() => { const e = document.activeElement; return `${e.tagName}${e.name ? `[${e.name}=${e.value}]` : ''}${e.checked ? ' checked' : ''}`; });
  await page.focus('input[name="protect-mode"][value="manifest"]');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'INPUT[protect-mode=embedded] checked', 'ArrowDown');
  assert.equal(await page.locator('fieldset.mode-choice').count(), 1, 'one mode choice on the page');
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(), 'INPUT[protect-mode=manifest] checked', 'ArrowUp');
  assert.equal(await page.locator('fieldset.mode-choice').count(), 1, 'one mode choice on the page');
  await context.close();
});

// C-4 / F-07: readiness is shown where people work.
await check('Seal and Verify say "Not ready offline yet" when no service worker can run, linked to Help', async () => {
  const { context, page } = await fresh();
  for (const hash of ['#/app/protect', '#/app/verify']) {
    await open(page, hash);
    const state = page.locator('.offline-state');
    assert.equal((await state.innerText()).trim(), 'Not ready offline yet', hash);
    assert.equal(await state.locator('a').getAttribute('href'), '#/app/guide', hash);
  }
  await context.close();
});
if (!remote) await check('Seal and Verify say "Ready offline" once the service worker has the offline copy', async () => {
  const { context, page } = await fresh({ serviceWorkers: 'allow' });
  await open(page, '#/app/verify');
  await page.waitForFunction(() => document.querySelector('.offline-state')?.innerText.trim() === 'Ready offline', null, { timeout: 30000 });
  await page.locator('#primary-nav').getByRole('link', { name: 'Seal', exact: true }).click(); await settle(page);
  assert.equal((await page.locator('.offline-state').innerText()).trim(), 'Ready offline');
  await context.close();
});

// C-5 / C-7: links go where their words say; no stray parameters or requests.
await check('Local profile: the limits link opens Help, and the page has no tagline heading or "stay free" line', async () => {
  const { context, page } = await fresh();
  for (const hash of ['#/login', '#/signup']) {
    await open(page, hash);
    const body = await page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(body, /Return to your saved view|Keep your workspace context|stay free/, hash);
    await page.getByRole('link', { name: /local handling and trust limits/ }).click(); await settle(page);
    assert.equal(await page.evaluate(() => location.hash), '#/app/guide', hash);
  }
  await context.close();
});
await check('Page not found offers Home, and its action opens Home', async () => {
  const { context, page } = await fresh();
  for (const hash of ['#/nope', '#/app/nope']) {
    await open(page, hash);
    await page.getByRole('button', { name: 'Go to Home' }).click(); await settle(page);
    assert.equal(await page.evaluate(() => document.querySelector('h1')?.innerText.trim()), 'HashWing', hash);
  }
  await context.close();
});
await check('Sidebar links carry no record parameter, and Home\'s title is not repeated', async () => {
  const { context, page } = await fresh();
  await open(page, '');
  assert.equal(await page.title(), 'HashWing');
  await open(page, '#/app/protect');
  const hrefs = await page.evaluate(() => [...document.querySelectorAll('#primary-nav a[href]')].map((a) => a.getAttribute('href')));
  assert.deepEqual(hrefs.filter((h) => /record=/.test(h)), []);
  // Clicking (not just the href) leaves no record=0 behind. (A sample load keeps ?record=0: it selects the first
  // record, where no record means the problem or last one.)
  await page.locator('#primary-nav').getByRole('link', { name: 'Verify', exact: true }).click(); await settle(page);
  assert.equal(await page.evaluate(() => location.hash), '#/app/verify');
  await page.locator('#primary-nav').getByRole('link', { name: 'Seal', exact: true }).click(); await settle(page);
  assert.equal(await page.evaluate(() => location.hash), '#/app/protect');
  await context.close();
});
await check('An old #/app/system link redirects to Verify without calling health endpoints', async () => {
  const { context, page } = await fresh();
  const calls = [];
  page.on('request', (r) => { if (/\/(healthz|readyz|metrics|api\/system)\b/.test(r.url())) calls.push(r.url()); });
  await open(page, '#/app/system');
  assert.equal(await page.evaluate(() => location.hash), '#/app/verify');
  assert.deepEqual(calls, []);
  await context.close();
});

// C-6 / F-06: the sample result.
await check('Try a sample: the header names the proof ZIP, and no second "Try a sample" link sits under the sample', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/verify?sample=support-case');
  await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
  assert.equal((await page.locator('#session-file-name').innerText()).trim(), 'Selected: HW-TRIAL-001.hashwing.zip');
  assert.equal(await page.getByRole('link', { name: 'Try a sample' }).count(), 0);
  await context.close();
});

// C-8 / F-12, F-14, F-16: words and limits.
await check('Small file: an over-limit file is refused when chosen, before Seal', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/protect');
  await page.check('input[name="protect-mode"][value="embedded"]');
  await page.setInputFiles('#protect-file', file('big.bin', 45 * 1024 * 1024 + 1));
  assert.match(await page.locator('#protect-file-error').innerText(), /larger than 45 MiB/);
  assert.equal(await page.locator('#protect-seal').isDisabled(), true);
  // Shown on choice, not on Seal, so focus does not move: this one message announces itself.
  assert.equal(await page.locator('#protect-file-error').getAttribute('role'), 'alert');
  // Choosing a smaller file clears the message and enables Seal again.
  await page.setInputFiles('#protect-file', file('small.bin', 1024));
  assert.equal(await page.locator('#protect-file-error').count(), 0);
  assert.equal(await page.locator('#protect-seal').isDisabled(), false);
  await context.close();
});
await check('Seal: an empty file is named as empty before sealing', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/protect');
  await page.setInputFiles('#manifest-files', [file('empty.txt', 0), file('notes.txt', 5)]);
  assert.match(await text(page), /empty\.txt is empty \(0 bytes\)/);
  await context.close();
});
await check('Unsupported flight-log source: the error names Seal, not the old "Seal & send"', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/sandbox');
  await page.setInputFiles('#workbench-file', file('notes.docx', 10));
  await page.waitForFunction(() => /Unsupported source format/.test(document.body.innerText), null, { timeout: 15000 });
  const body = await page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(body, /Seal & send/);
  assert.match(body, /use Seal\./);
  await context.close();
});

// Edge cases already handled live (AUDIT.md "Edge cases the fix phase must test"): keep them that way.
await check('Edge: a non-ZIP named .zip and 101 files get specific messages', async () => {
  const { context, page } = await fresh();
  await open(page, '#/app/verify');
  await page.setInputFiles('#check-file', { name: 'fake.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await page.waitForFunction(() => /archive is incomplete or has unexpected contents/.test(document.body.innerText), null, { timeout: 15000 });
  assert.equal(await page.getByRole('button', { name: 'Check files' }).isDisabled(), true);
  await open(page, '#/app/protect');
  await page.setInputFiles('#manifest-files', Array.from({ length: 101 }, (_, i) => file(`f${i}.txt`, 1)));
  assert.match(await text(page), /You picked 101 files\. Choose up to 100 at a time/);
  assert.equal(await page.locator('#manifest-seal').isDisabled(), true);
  await context.close();
});
await check('Edge: unknown and moved addresses land on a real page', async () => {
  const { context, page } = await fresh();
  for (const [hash, h1] of [['#/nope', 'Page not found'], ['#%%%', 'Page not found'], ['#/app/jobs', 'Seal'], ['#/app/records', 'Verify'], ['#/app/receipts', 'Verify'], ['#/app/help', 'Trust'], ['#/app/verify?sample=bogus', 'Verify'], ['#/app/verify?record=abc', 'Verify']]) {
    await open(page, hash);
    assert.equal(await page.evaluate(() => document.querySelector('h1')?.innerText.trim()), h1, hash);
  }
  await context.close();
});
await check('Edge: reload and Back/Forward on the sample keep the result', async () => {
  const { context, page } = await fresh();
  await open(page, '');
  await page.getByRole('link', { name: 'Try a sample' }).click();
  await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
  await page.reload(); await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
  await page.goBack(); await settle(page);
  assert.equal(await page.evaluate(() => document.querySelector('h1')?.innerText.trim()), 'HashWing');
  await page.goForward(); await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
  await context.close();
});
await check('Edge: 320 px, reduced motion, keyboard only: no overflow and the skip link reaches the content', async () => {
  const { context } = await fresh({ viewport: { width: 320, height: 800 }, reducedMotion: 'reduce' });
  for (const hash of ['', '#/app/protect', '#/app/verify', '#/app/trust']) {
    const page = await context.newPage(); // a fresh document each time, so Tab starts from the top
    await open(page, hash);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${hash || 'home'} overflow`);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.innerText.trim()), 'Skip to content', hash);
    await page.keyboard.press('Enter');
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', hash);
  }
  await context.close();
});

await browser.close();
server?.close();
const failed = checks.filter((c) => !c).length;
console.log(`${checks.length - failed}/${checks.length} usability checks passed`);
process.exit(failed ? 1 : 0);
