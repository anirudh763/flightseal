// Navigation rules, checked from a fresh browser context for every sidebar item (read from the page, not hardcoded):
// 1. each item shows usable content to a first-time visitor (no "nothing here yet" page whose only action goes elsewhere);
// 2. no two items lead to the same view, and no view's primary action sends the user back to the view it came from;
// 3. the hosted console never shows host-unavailable, health-endpoint, server-storage or sign-in wording;
// 4. help, offline and install text lives on one page, linked once from the footer; "Source and report actions"
//    appears only where it acts. Run after `npm --prefix newweb run build`; HASHWING_CONSOLE_URL targets a deployment.
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { serve } from '../../tests/web/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const remote = process.env.HASHWING_CONSOLE_URL;
const { server, url: rootUrl } = remote ? { server: null } : await serve(0, '/flightseal');
const url = remote || `${rootUrl}console/`;
const EMPTY = /nothing (sealed|here)|no file checked|verify a (log|file) to|nothing to show/i;
const BANNED = /unavailable on this host|\/healthz|\/readyz|health endpoint|server workspace|server storage|server account|\bsign[ -]?in\b|\bsign out\b|\blog ?in\b|\blog out\b|create account/i;
const HELP_TEXT = /Offline and installation|Prepare offline|Install help|Install HashWing|Add to Home Screen help/;

const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push(true); console.log(`ok ${name}`); }
  catch (error) { checks.push(false); console.error(`FAIL ${name}: ${error.message || error}`); }
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const fresh = async () => { const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' }); return [context, await context.newPage()]; };
const settle = (page) => page.waitForFunction(() => document.querySelector('h1') && !document.querySelector('.busy-card'), null, { timeout: 30000 }).then(() => page.waitForTimeout(600));

// The sidebar as a first-time visitor sees it.
const [ctx0, page0] = await fresh();
await page0.goto(`${url}#/app/verify`); await settle(page0);
const items = await page0.evaluate(() => [...document.querySelectorAll('#primary-nav a[href]')].map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href'), primary: !a.closest('details') })));
await ctx0.close();
await check('the sidebar has three primary items; everything else is in one collapsed group', () => {
  assert.deepEqual(items.filter((i) => i.primary).map((i) => i.label), ['Seal', 'Verify', 'Trust']);
  assert.ok(items.length <= 6, `${items.length} items`);
});

const views = [];
for (const item of items) {
  const [context, page] = await fresh();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}${item.href}`); await settle(page);
  const view = await page.evaluate(({ EMPTY_SRC, BANNED_SRC, HELP_SRC }) => {
    const main = document.querySelector('main');
    const visible = (el) => !!el && !el.closest('[hidden]') && el.getClientRects().length > 0;
    const controls = [...main.querySelectorAll('input, select, textarea, button, a[href]')].filter(visible).filter((el) => !el.disabled);
    const navHrefs = new Set([...document.querySelectorAll('#primary-nav a[href]')].map((a) => a.getAttribute('href')));
    const primary = [...main.querySelectorAll('a.button.primary[href], a.primary[href]')].filter(visible).map((a) => a.getAttribute('href')).filter((h) => navHrefs.has(h));
    const source = document.querySelector('.source-actions');
    const body = document.body.innerText;
    return {
      hash: location.hash, title: document.querySelector('h1')?.textContent.trim(),
      mainText: main.innerText, controls: controls.length,
      outward: controls.filter((el) => el.tagName === 'A' && navHrefs.has(el.getAttribute('href'))).length,
      primary, sourceShown: visible(source),
      empty: new RegExp(EMPTY_SRC, 'i').test(main.innerText),
      banned: body.split('\n').filter((line) => new RegExp(BANNED_SRC, 'i').test(line)),
      helpText: new RegExp(HELP_SRC).test(main.innerText),
      footerHelp: [...document.querySelectorAll('footer a')].filter((a) => a.textContent.trim() === 'Help').length,
    };
  }, { EMPTY_SRC: EMPTY.source, BANNED_SRC: BANNED.source, HELP_SRC: HELP_TEXT.source });
  views.push({ ...item, ...view });
  await check(`${item.label}: usable content for a first-time visitor`, () => {
    assert.equal(view.empty, false, `empty-state wording in ${item.href}`);
    assert.ok(view.controls - view.outward >= 1, `${item.href} only links elsewhere`);
  });
  await check(`${item.label}: no host, health, server-storage or sign-in wording`, () => assert.deepEqual(view.banned, []));
  await check(`${item.label}: no offline or install text; Help is linked once from the footer`, () => {
    assert.equal(view.helpText, false);
    assert.equal(view.footerHelp, 1);
  });
  await check(`${item.label}: "Source and report actions" only where it acts`, () => assert.equal(view.sourceShown, item.href.includes('/sandbox')));
  await check(`${item.label}: no runtime errors`, () => assert.deepEqual(errors, []));
  await context.close();
}

await check('no two items lead to the same view', () => {
  const seen = views.map((v) => `${v.hash.split('?')[0]} ${v.title}`);
  assert.equal(new Set(seen).size, seen.length, seen.join(' | '));
});
await check("no view's primary action sends the user back to the view they came from", () => {
  for (const a of views) for (const target of a.primary) {
    const b = views.find((v) => v.href === target);
    assert.ok(!b || !b.primary.includes(a.href), `${a.href} ⇄ ${b?.href}`);
  }
});

// Help is one page, with the offline and install controls, reached from the footer.
const [ctx1, page1] = await fresh();
await page1.goto(`${url}#/app/verify`); await settle(page1);
await page1.locator('footer a', { hasText: /^Help$/ }).click(); await settle(page1);
await check('the footer Help link opens the one Help page with offline and install controls', async () => {
  assert.equal(await page1.evaluate(() => location.hash), '#/app/guide');
  assert.equal(await page1.locator('h1').textContent(), 'Help');
  await page1.getByRole('button', { name: 'Prepare offline' }).waitFor();
});
await ctx1.close();

// Views outside the sidebar have the same wording rules: Help, the result tabs and the local-profile pages.
for (const hash of ['#/app/guide', '#/app/verify?sample=intact&tab=records', '#/app/verify?sample=intact&tab=receipts', '#/app/verify?sample=support-case', '#/login', '#/signup']) {
  const [context, page] = await fresh();
  await page.goto(`${url}${hash}`); await settle(page);
  if (hash.includes('sample=')) await page.waitForFunction(() => document.querySelector('#result-heading, .support-status, .record-list, #receipt-heading'), null, { timeout: 60000 });
  const banned = await page.evaluate((src) => document.body.innerText.split('\n').filter((line) => new RegExp(src, 'i').test(line)), BANNED.source);
  await check(`${hash}: no host, health, server-storage or sign-in wording`, () => assert.deepEqual(banned, []));
  await context.close();
}

// Video is not in the sidebar; it opens from a record of a checked flight log.
const [ctx2, page2] = await fresh();
await page2.goto(`${url}#/app/verify?sample=intact&tab=records`); await settle(page2);
await page2.locator('.detail-actions').getByRole('button', { name: 'Video', exact: true }).click(); await settle(page2);
await check('Video opens from a record of a checked flight log', async () => assert.equal(await page2.locator('.commandbar h1').textContent(), 'Video'));
await ctx2.close();

// Moved pages redirect, so old links and saved views keep working.
for (const [from, to] of [['#/app/help', '#/app/trust'], ['#/app/jobs', '#/app/protect'], ['#/app/records', '#/app/verify'], ['#/app/receipts', '#/app/verify'], ['#/app/system', '#/app/verify']]) {
  const [context, page] = await fresh();
  await page.goto(`${url}${from}`); await settle(page);
  await check(`${from} redirects to ${to}`, async () => assert.equal(await page.evaluate(() => location.hash), to));
  await context.close();
}

await browser.close();
server?.close();
const failed = checks.filter((ok) => !ok).length;
console.log(`${checks.length - failed}/${checks.length} navigation checks passed`);
process.exit(failed ? 1 : 0);
