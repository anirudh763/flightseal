// HW-TRIAL-001, end to end with the real verifier and the published trial files (docs/trial/hw-trial-001): an operator
// seals and downloads the proof ZIP in one fresh browser context; a reviewer checks it in another. Covers matching,
// missing, changed and unexpected originals, a damaged proof ZIP and an unconfirmed signer, and asserts that case
// completeness, file integrity, signer trust and time source are four separate visible rows, without opening Details.
// Keyboard (Tab/Enter) and axe at 320/768/1440 on the result and the damaged-ZIP states.
// HW_BROWSER=webkit runs it in Playwright WebKit (a Safari proxy, not Safari). HW_TEST_PORT pins the server port.
// Run after `npm --prefix newweb run build`.
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { serve } from '../../tests/web/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TRIAL = resolve(ROOT, '../docs/trial/hw-trial-001');
const BROWSER = process.env.HW_BROWSER || 'chromium';
const EVIDENCE = join(process.env.REACT_CONSOLE_EVIDENCE || join(ROOT, '.test-artifacts'), `trial-check-${BROWSER}`);
mkdirSync(EVIDENCE, { recursive: true });
const require = createRequire(join(ROOT, 'package.json'));
const playwright = require('playwright');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const { server, url: rootUrl } = await serve(0, '/flightseal');
const url = `${rootUrl}console/`;
const dir = mkdtempSync(join(tmpdir(), 'hashwing-trial-'));
const checks = [];
const runtimeErrors = [];
async function check(name, fn) {
  try { await fn(); checks.push({ name, passed: true }); console.log(`ok ${name}`); }
  catch (error) { checks.push({ name, passed: false, error: String(error.message || error) }); console.error(`FAIL ${name}: ${error.message || error}`); }
}

const file = (role, name) => ({ name, mimeType: 'application/octet-stream', buffer: readFileSync(join(TRIAL, role, name)) });
const FLIGHT = file('operator', 'flight.tlog'), NOTE = file('operator', 'inspection-note.txt'), INDEX = file('operator', 'evidence-index.csv');
const REVIEWER_NOTE = file('reviewer', 'inspection-note.txt'); // same name, different bytes
const UNEXPECTED = { name: 'site-photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('synthetic, not part of the sealed list') };
// A support case reads "Case completeness"; a plain proof list (no case roles) reads "Completeness".
const ROWS = ['Case completeness', 'File integrity', 'Signer trust', 'Time source'];
const label = (l) => (l === 'Completeness' ? 'Case completeness' : l);

let browser;
let inAxe = false; // true during axe and the screenshot
const contexts = [];
async function fresh() { // a fresh browser profile per role: nothing (keys, trusted list, drafts) is shared
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (error) => runtimeErrors.push(String(error)));
  // WebKit reports the harness's own injected <style> (axe, Playwright's screenshot caret style) as a CSP refusal;
  // only that message, only during axe and the screenshot, is ignored.
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text()) && !(inAxe && /Refused to apply a stylesheet/.test(message.text()))) runtimeErrors.push(message.text()); });
  return page;
}
async function openSeal(page) {
  await page.goto('about:blank');
  await page.goto(`${url}#/app/protect`);
  await page.getByLabel('Large files: fingerprint only, files stay where they are').check();
}
async function moreOptions(page) {
  const options = page.locator('.manifest-options');
  if (!(await options.evaluate((d) => d.open))) await options.locator('summary').click();
}
async function sealAndSave(page, name) {
  await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
  const [bundle] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download proof bundle' }).click()]);
  const path = join(dir, name);
  await bundle.saveAs(path);
  return path;
}
// The reviewer's view as first shown: the top result rows (label, value, visible) before any disclosure is opened.
async function verify(page, zip, delivered) {
  await page.goto('about:blank');
  await page.goto(`${url}#/app/verify`);
  await page.locator('#check-file').setInputFiles(zip);
  await page.locator('#check-originals').waitFor();
  await page.locator('#check-originals').setInputFiles(delivered);
  await page.getByRole('button', { name: 'Check files' }).click();
  await page.waitForSelector('.manifest-outcome');
  return read(page);
}
async function read(page) {
  const r = await page.evaluate(() => {
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    const rows = [...document.querySelectorAll('.manifest-outcome .verdict > .verdict-lines > div')]
      .map((row) => ({ label: row.querySelector('dt').textContent.trim(), value: row.querySelector('dd').textContent.trim(), visible: visible(row) }));
    return {
      headline: document.querySelector('#verdict-heading')?.textContent,
      rows,
      statuses: [...document.querySelectorAll('.manifest-table .status-label')].map((n) => n.textContent),
      roles: [...document.querySelectorAll('.support-status li')].map((n) => n.innerText),
      detailsOpen: [...document.querySelectorAll('.manifest-outcome details')].some((d) => d.open),
    };
  });
  for (const row of r.rows) row.label = label(row.label);
  return { ...r, row: Object.fromEntries(r.rows.map((x) => [x.label, x.value])) };
}
function fourSeparateRows(r) {
  assert.equal(r.detailsOpen, false, 'read before any disclosure is opened');
  for (const label of ROWS) {
    const found = r.rows.filter((row) => row.label === label);
    assert.equal(found.length, 1, `exactly one "${label}" row: ${JSON.stringify(r.rows.map((x) => x.label))}`);
    assert.equal(found[0].visible, true, `"${label}" is visible`);
    assert.ok(found[0].value.length > 0, `"${label}" has a value`);
  }
  const values = ROWS.map((label) => r.row[label]);
  assert.equal(new Set(values).size, 4, `four distinct values: ${JSON.stringify(values)}`);
}
// Keyboard and axe at each width: Tab from the proof field to Check files, Enter, then Tab to Details and Enter.
async function keyboardAndAxe(page, zip, delivered, label) {
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('about:blank');
    await page.goto(`${url}#/app/verify`);
    await page.locator('#check-file').setInputFiles(zip); // file pickers are set programmatically; the rest is keyboard
    await page.locator('#check-originals').waitFor();
    await page.locator('#check-originals').setInputFiles(delivered);
    await page.locator('#check-originals').focus();
    const tabTo = async (test, what) => {
      for (let i = 0; i < 30; i++) {
        if (await page.evaluate(test)) return;
        await page.keyboard.press(process.platform === 'darwin' && BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab');
      }
      assert.fail(`${label} ${width}px: Tab never reached ${what}`);
    };
    await tabTo(() => document.activeElement?.textContent === 'Check files', 'Check files');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.manifest-outcome');
    fourSeparateRows(await read(page));
    await tabTo(() => !!document.activeElement?.closest('.case-details') && document.activeElement.tagName === 'SUMMARY', 'Details');
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`; });
    assert.ok(!/^none 0px none$/.test(ring), `${label} ${width}px: no visible focus on Details: ${ring}`);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.case-details').evaluate((d) => d.open), true, `${label} ${width}px: Enter opens Details`);
    await axeAndFit(page, `${label} ${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function axeAndFit(page, label) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const d = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  assert.ok(d.doc <= d.client + 1, `${label}px horizontal scroll: ${JSON.stringify(d)}`);
  inAxe = true;
  await page.evaluate(AXE);
  const results = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));

  assert.equal(results.violations.length, 0, `${label}px: ${results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`).join(' | ')}`);
  await page.screenshot({ path: join(EVIDENCE, `${label.replace(/\W+/g, '-')}.png`), fullPage: true });
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  inAxe = false;
}

try {
  if (BROWSER === 'webkit') browser = await playwright.webkit.launch({ headless: true });
  else {
    const chromePath = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
    browser = await playwright.chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  }
  const operator = await fresh();
  let caseZip, cardZip;

  await check('operator: seals the walkthrough case (docs/demo/support-case-walkthrough.md) and downloads its proof', async () => {
    await openSeal(operator);
    await operator.locator('#manifest-files').setInputFiles([FLIGHT, NOTE]);
    await operator.getByLabel('Case ID').fill('HW-TRIAL-001');
    await moreOptions(operator);
    await operator.locator('#manifest-include-names').check();
    await operator.locator('#support-case').check();
    await operator.locator('#support-build').fill('PX4 v1.15.2 (synthetic)');
    await operator.locator('#support-observed').fill('Unexpected landing during a roof pass');
    await operator.locator('#support-role-flight-export').selectOption({ label: '1. flight.tlog' });
    await operator.locator('#support-role-operator-note').selectOption({ label: '2. inspection-note.txt' });
    await operator.locator('input[name="support-absent-debug-log"]').nth(1).check();
    await operator.locator('#support-reason-debug-log').fill('Overwritten on the next flight');
    caseZip = await sealAndSave(operator, 'HW-TRIAL-001.hashwing.zip');
  });

  await check('operator: seals by the trial operator card (three files, names, flight end) and downloads its proof', async () => {
    await openSeal(operator);
    await operator.locator('#manifest-files').setInputFiles([FLIGHT, NOTE, INDEX]);
    await operator.getByLabel('Case ID').fill('HW-TRIAL-001');
    await moreOptions(operator);
    await operator.locator('#manifest-include-names').check();
    await operator.locator('#manifest-landing').fill('2026-11-21T14:10');
    cardZip = await sealAndSave(operator, 'HW-TRIAL-001-card.hashwing.zip');
  });

  let unnamedZip;
  await check('operator: seals the card files with names off (the default) and downloads its proof', async () => {
    await openSeal(operator);
    await operator.locator('#manifest-files').setInputFiles([FLIGHT, NOTE, INDEX]);
    await operator.getByLabel('Case ID').fill('HW-TRIAL-001');
    unnamedZip = await sealAndSave(operator, 'HW-TRIAL-001-unnamed.hashwing.zip');
  });

  const reviewer = await fresh(); // a fresh context: the operator's signer is unknown here

  await check('reviewer (card proof): matching originals; four separate rows; the signer stays unconfirmed', async () => {
    const r = await verify(reviewer, cardZip, [FLIGHT, NOTE, INDEX]);
    fourSeparateRows(r);
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Matches']);
    assert.equal(r.headline, 'Files match · signer not confirmed');
    assert.match(r.row['Case completeness'], /^Complete: 3 of 3/);
    assert.match(r.row['File integrity'], /^3 match · 0 differ · 0 missing · 0 not in the list$/);
    assert.match(r.row['Signer trust'], /isn't in your trusted list/);
    assert.match(r.row['Time source'], /device clock/);
    assert.match(r.row['Time source'], /operator reported/);
  });

  await check('reviewer (card proof): the uncoached discrepancy run gives one match, one changed copy, one missing file', async () => {
    const r = await verify(reviewer, cardZip, [FLIGHT, REVIEWER_NOTE]);
    fourSeparateRows(r);
    assert.deepEqual(r.statuses, ['Matches', 'Bytes differ', 'Missing']);
    assert.match(r.row['Case completeness'], /^Incomplete: 2 of 3/);
    assert.match(r.row['File integrity'], /^1 match · 1 differs · 1 missing · 0 not in the list$/);
    assert.notEqual(r.headline, 'Verified');
    for (const width of [320, 768, 1440]) { await reviewer.setViewportSize({ width, height: 900 }); await axeAndFit(reviewer, `card discrepancy ${width}`); }
    await reviewer.setViewportSize({ width: 1440, height: 900 });
  });

  await check('reviewer (card proof): an unexpected original is reported as not in the list', async () => {
    const r = await verify(reviewer, cardZip, [FLIGHT, NOTE, INDEX, UNEXPECTED]);
    fourSeparateRows(r);
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Matches', 'Not in the list']);
    assert.match(r.row['Case completeness'], /^Complete: 3 of 3/);
    assert.match(r.row['File integrity'], /· 1 not in the list$/);
  });

  await check('reviewer (names off): a changed unnamed copy is not counted as missing or as delivered', async () => {
    const r = await verify(reviewer, unnamedZip, [FLIGHT, REVIEWER_NOTE]);
    fourSeparateRows(r);
    assert.match(r.row['Case completeness'], /^Unsure: 1 of 3 sealed files identified · 2 missing or changed$/);
    assert.match(r.row['File integrity'], /2 missing or changed · 1 not in the list$/);
    assert.notEqual(r.headline, 'Verified');
  });

  await check('reviewer (case proof): the walkthrough gives its documented results in four separate rows', async () => {
    const r = await verify(reviewer, caseZip, [FLIGHT, REVIEWER_NOTE]);
    fourSeparateRows(r);
    assert.equal(r.headline, 'Files differ');
    assert.match(r.row['Case completeness'], /^Incomplete: 1 of 3/);
    assert.match(r.row['File integrity'], /^1 match · 1 differs/);
    assert.match(r.row['Signer trust'], /isn't in your trusted list/);
    assert.match(r.row['Time source'], /device clock/);
    assert.match(r.roles[0], /Flight export: Delivered · matches item 1/);
    assert.match(r.roles[1], /Debug log: Unavailable when sealed/);
    assert.match(r.roles[2], /Operator note: Delivered copy differs from item 2/);
  });

  await check('reviewer (case proof): matching, missing and unexpected originals', async () => {
    const ok = await verify(reviewer, caseZip, [FLIGHT, NOTE]);
    assert.deepEqual(ok.statuses, ['Matches', 'Matches']);
    assert.match(ok.row['File integrity'], /^2 match · 0 differ · 0 missing · 0 not in the list$/);
    assert.notEqual(ok.headline, 'Verified', 'an unconfirmed signer never reads Verified');
    const missing = await verify(reviewer, caseZip, [FLIGHT]);
    assert.deepEqual(missing.statuses, ['Matches', 'Missing']);
    assert.match(missing.roles[2], /Operator note: Included when sealed as item 2 \(inspection-note\.txt\) · not delivered/);
    const extra = await verify(reviewer, caseZip, [FLIGHT, NOTE, UNEXPECTED]);
    assert.deepEqual(extra.statuses, ['Matches', 'Matches', 'Not in the list']);
    for (const r of [ok, missing, extra]) fourSeparateRows(r);
  });

  await check('reviewer: a damaged proof ZIP is refused before any comparison', async () => {
    const bytes = readFileSync(caseZip);
    const truncated = { name: 'HW-TRIAL-001.hashwing.zip', mimeType: 'application/zip', buffer: bytes.subarray(0, bytes.length - 200) };
    const flipped = Buffer.from(bytes); flipped[Math.floor(bytes.length / 2)] ^= 0xff;
    for (const [what, file] of [['truncated', truncated], ['one byte changed', { ...truncated, buffer: flipped }]]) {
      await reviewer.goto('about:blank');
      await reviewer.goto(`${url}#/app/verify`);
      await reviewer.locator('#check-file').setInputFiles(file);
      const refusal = reviewer.getByText(/Use the original HashWing proof ZIP|Request the original proof ZIP|Not verified/).first();
      await refusal.waitFor({ timeout: 15000 }).catch(async () => {
        if (await reviewer.locator('#check-originals').count()) {
          await reviewer.locator('#check-originals').setInputFiles([FLIGHT, NOTE]);
          await reviewer.getByRole('button', { name: 'Check files' }).click();
        }
        await refusal.waitFor({ timeout: 15000 });
      });
      assert.equal(await reviewer.locator('.manifest-table').count(), 0, `${what}: no comparison table`);
      assert.notEqual(await reviewer.locator('#verdict-heading').textContent({ timeout: 1000 }).catch(() => null), 'Verified', `${what}: never Verified`);
      if (what === 'truncated') for (const width of [320, 768, 1440]) { await reviewer.setViewportSize({ width, height: 900 }); await axeAndFit(reviewer, `damaged zip ${width}`); }
      await reviewer.setViewportSize({ width: 1440, height: 900 });
    }
  });

  await check('reviewer: keyboard (Tab/Enter) and axe at 320/768/1440 on the case result', async () => {
    await keyboardAndAxe(reviewer, caseZip, [FLIGHT, REVIEWER_NOTE], 'case result');
  });

  // The "Try a sample" case is HW-TRIAL-001's discrepancy run, so the uncoached trial link hides every way to it.
  const TAB = process.platform === 'darwin' && BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab';
  const sampleReachable = async (page) => {
    const visible = await page.getByText('Try a sample', { exact: false }).filter({ visible: true }).count();
    const reached = [];
    await page.locator('body').focus().catch(() => {});
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press(TAB);
      const el = await page.evaluate(() => { const a = document.activeElement; return a ? `${a.textContent?.trim().slice(0, 40)}|${a.getAttribute('href') || ''}` : ''; });
      if (/Try a sample|sample=support-case/.test(el)) reached.push(el);
    }
    return { visible, reached };
  };
  await check('trial link: no sample control on Verify or Home is visible or reachable by keyboard, and the sample URL loads nothing', async () => {
    const page = await fresh();
    await page.goto(`${url}#/app/verify?trial=hw-trial-001`);
    await page.locator('#check-file').waitFor();
    assert.deepEqual(await sampleReachable(page), { visible: 0, reached: [] }, 'Verify via the trial link');
    await page.goto(url); // Home, same tab: the trial setting holds for the tab
    await page.waitForSelector('main');
    assert.deepEqual(await sampleReachable(page), { visible: 0, reached: [] }, 'Home in the trial tab');
    await page.goto(`${url}#/app/verify?sample=support-case`);
    await page.locator('#check-file').waitFor();
    await page.waitForTimeout(3000);
    assert.equal(await page.locator('.manifest-outcome').count(), 0, 'the sample case does not load in the trial tab');
  });
  await check('without the trial link, Try a sample still loads the sample case', async () => {
    const page = await fresh();
    await page.goto(`${url}#/app/verify`);
    await page.locator('#check-file').waitFor();
    assert.ok((await sampleReachable(page)).reached.length > 0, 'Try a sample is reachable by keyboard');
    await page.getByRole('link', { name: 'Try a sample' }).click();
    await page.waitForSelector('.manifest-outcome .support-status', { timeout: 60000 });
  });

  await check('no runtime errors', async () => { assert.deepEqual(runtimeErrors, []); });
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser?.close();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(join(EVIDENCE, 'trial-check-report.json'), JSON.stringify({ browser: BROWSER, checks, total: checks.length, passed: checks.filter((x) => x.passed).length, runtimeErrors }, null, 2));
}
if (checks.some((c) => !c.passed)) process.exitCode = 1;
