// Smoke test of a deployed copy of docs/ (spine AD-9). Not a local gate: it needs a URL and network access.
//   FLIGHTSEAL_LIVE_URL=https://flightseal.vercel.app node --test tests/web/smoke_live.mjs
// The URL is the site root; the console is expected at /flightseal/console/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'tests/web/package.json'));
const { chromium } = require('playwright');
const BASE = (process.env.FLIGHTSEAL_LIVE_URL || '').replace(/\/$/, '');
const CONSOLE = `${BASE}/flightseal/console/`;
const assetNames = (html) => [...html.matchAll(/assets\/[A-Za-z0-9._-]+/g)].map((m) => m[0]).sort();

let browser;
before(async () => {
  assert.ok(/^https?:\/\//.test(BASE), 'set FLIGHTSEAL_LIVE_URL to the site root, e.g. https://flightseal.vercel.app');
  browser = await chromium.launch();
});
after(async () => browser?.close());

test('the console serves the assets of this checkout with the security headers', async () => {
  const res = await fetch(CONSOLE);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/html/);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /connect-src 'self'/, 'CSP header with connect-src \'self\'');
  assert.match(csp, /frame-ancestors 'none'/, 'CSP header with frame-ancestors \'none\'');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const local = readFileSync(join(ROOT, 'docs/console/index.html'), 'utf8');
  assert.deepEqual(assetNames(await res.text()), assetNames(local), 'deployed asset names match docs/console/index.html');
});

test('the Wasm engine is served as application/wasm and a missing asset is a 404', async () => {
  const wasm = await fetch(`${BASE}/flightseal/wasm/flightseal.wasm`, { method: 'HEAD' });
  assert.equal(wasm.status, 200);
  assert.match(wasm.headers.get('content-type') || '', /^application\/wasm/);
  assert.equal((await fetch(`${BASE}/flightseal/console/assets/does-not-exist.js`)).status, 404);
});

for (const width of [390, 1440]) {
  test(`${width} px: Try a sample shows the case result with no console errors or overflow`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(CONSOLE, { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: 'Try a sample' }).click();
    await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('once the service worker controls the page, the console and the sample work offline', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${CONSOLE}#/app/verify`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30000 });
  await context.setOffline(true);
  await page.goto(`${CONSOLE}#/app/verify?sample=support-case`);
  await page.reload({ waitUntil: 'load' });
  await page.getByText('Case completeness').first().waitFor({ timeout: 30000 });
  await context.close();
});
