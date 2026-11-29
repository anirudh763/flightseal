// Inspection-support case (hashwing-proof-v2), end to end in Chrome with the real verifier: a sender seals in one
// fresh browser context and a recipient checks in another. Covers matching, changed and same-name originals, an
// omitted and an unavailable file, substituted reports, swapped receipts, unknown and compromised signers, hostile
// ZIPs, v1 ZIPs, stale inspection findings, offline checking, request bodies, keyboard, focus, names and layout.
// Run after `npm --prefix newweb run build`.
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { serve } from '../../tests/web/serve.mjs';
import { createProofBundle, openProofBundle } from '../src/proof-bundle.mjs';
import { createStoreZip } from '../src/zip-store.mjs';
import { addTrustedCompany, fingerprintHex, markCompromised } from '../src/trusted-keys.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = join(process.env.REACT_CONSOLE_EVIDENCE || join(ROOT, '.test-artifacts'), 'support-case');
mkdirSync(EVIDENCE, { recursive: true });
const require = createRequire(join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
// HASHWING_CONSOLE_URL runs the same checks against a deployed console (e.g. https://host/flightseal/console/).
const remote = process.env.HASHWING_CONSOLE_URL;
const { server, url: rootUrl } = remote ? { server: null } : await serve(0, '/flightseal');
const url = remote || `${rootUrl}console/`;
const dir = mkdtempSync(join(tmpdir(), 'hashwing-support-case-'));
const checks = [];
const runtimeErrors = [];
const requests = [];
async function check(name, fn) {
  try { await fn(); checks.push({ name, passed: true }); console.log(`ok ${name}`); }
  catch (error) { checks.push({ name, passed: false, error: String(error.message || error) }); console.error(`FAIL ${name}: ${error.message || error}`); }
}
async function layout(page, label) {
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const d = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    assert.ok(d.doc <= d.client + 1, `${label} ${width}px horizontal scroll: ${JSON.stringify(d)}`);
    await page.evaluate(AXE);
    const results = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
    assert.equal(results.violations.length, 0, `${label} ${width}px: ${results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`).join(' | ')}`);
    await page.screenshot({ path: join(EVIDENCE, `${label.replace(/\W+/g, '-')}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

// Synthetic originals. Each carries a random marker so a request body holding any of their bytes is caught.
const markers = [];
const original = (name, size) => { const bytes = randomBytes(size); markers.push(bytes.subarray(0, 48)); return { name, mimeType: 'application/octet-stream', buffer: bytes }; };
const flight = original('flight.tlog', 4000);
const debug = original('debug.log', 3000);
const note = original('operator-note.txt', 900);
const photoA = original('photo.jpg', 2000);
const photoB = original('photo.jpg', 2100);
const CASE_TEXT = ['HW-SUPPORT-007', 'PX4 v1.15.2 synthetic', 'Unexpected landing during a roof pass'];
const changed = (file) => ({ ...file, buffer: Buffer.concat([file.buffer.subarray(0, 10), Buffer.from('X'), file.buffer.subarray(11)]) });

let browser;
const contexts = [];
async function fresh() { // a fresh browser profile per role, so nothing is shared between sender and recipient
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  context.on('request', (request) => requests.push(request));
  return { context, page: await watched(context) };
}
async function watched(context) {
  const page = await context.newPage();
  page.on('pageerror', (error) => runtimeErrors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(message.text())) runtimeErrors.push(message.text()); });
  return page;
}
// A fresh page per seal: going to the same hash URL would keep the previous handoff screen.
async function openSeal(role) {
  await role.page?.close({ runBeforeUnload: false });
  role.page = await watched(role.context);
  await role.page.goto(`${url}#/app/protect`);
  await role.page.getByLabel('Large files: fingerprint only, files stay where they are').check();
  return role.page;
}
async function fillCase(page, { files, caseId = CASE_TEXT[0], names = true, roles, absent = {}, build = CASE_TEXT[1], observed = CASE_TEXT[2] }) {
  if (files) await page.locator('#manifest-files').setInputFiles(files);
  await page.getByLabel('Case ID').fill(caseId);
  if (names) {
    const options = page.locator('.manifest-options');
    if (!(await options.evaluate((d) => d.open))) await options.locator('summary').click();
    await page.locator('#manifest-include-names').check();
  }
  await page.locator('#support-case').check();
  await page.locator('#support-build').fill(build);
  await page.locator('#support-observed').fill(observed);
  for (const [role, label] of Object.entries(roles)) await page.locator(`#support-role-${role}`).selectOption({ label });
  for (const [role, reason] of Object.entries(absent)) {
    await page.locator(`input[name="support-absent-${role}"]`).nth(1).check();
    await page.locator(`#support-reason-${role}`).fill(reason);
  }
}
async function sealAndSave(page, name) {
  await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
  const [bundle] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download proof bundle' }).click()]);
  const path = join(dir, name);
  await bundle.saveAs(path);
  return path;
}
async function verify(page, zip, delivered) {
  if (!page.url().includes('#/app/verify')) await page.goto(`${url}#/app/verify`);
  await page.locator('#check-file').setInputFiles(zip);
  await page.locator('#check-originals').waitFor();
  await page.locator('#check-originals').setInputFiles(delivered);
  await page.getByRole('button', { name: 'Check files' }).click();
  await page.waitForSelector('.manifest-outcome');
  // A support case keeps Signature, receipt coverage, case fields, times and the file table under a closed Details; open it as a reader would.
  const details = page.locator('.manifest-outcome .case-details > summary');
  if (await details.count()) await details.click();
  return {
    text: await page.locator('.manifest-outcome').innerText(),
    statuses: await page.locator('.manifest-table .status-label').allTextContents(),
    roles: await page.locator('.support-status li').allInnerTexts(),
    headline: await page.locator('#verdict-heading').innerText(),
  };
}
const zipBytes = (path) => new Blob([readFileSync(path)]);
async function uploadBlob(page, name, blob) {
  await page.locator('#check-file').setInputFiles({ name, mimeType: 'application/zip', buffer: Buffer.from(await blob.arrayBuffer()) });
}

try {
  const chromePath = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  const sender = await fresh();
  const recipient = await fresh();
  let fullZip, partZip, sameZip;

  await check('sender: support-case fields are named, keyboard-ordered, visibly focused, and fit 320/768/1440', async () => {
    let page = await openSeal(sender);
    await page.locator('#manifest-files').setInputFiles([flight, debug, note]);
    await page.getByLabel('Case ID').fill(CASE_TEXT[0]);
    await page.locator('#support-case').check();
    for (const name of ['Software build', 'Observed behavior (one line)', 'Flight export', 'Debug log', 'Operator note']) assert.equal(await page.getByLabel(name, { exact: true }).count(), 1, name);
    await page.locator('#support-case').focus();
    const order = [];
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.name || '')); }
    assert.deepEqual(order.slice(0, 4), ['support-build', 'support-observed', 'support-role-flight-export', 'support-absent-flight-export'], order.join(','));
    await page.locator('#support-build').focus();
    const ring = await page.locator('#support-build').evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`; });
    assert.ok(!/^none 0px none$/.test(ring), `no visible focus indicator: ${ring}`);
    await layout(page, 'sender support case form');
  });

  await check('sender: a bad field fails before any hashing, read with the file field', async () => {
    const page = sender.page;
    await page.locator('#support-build').fill('');
    await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === 'manifest-files');
    assert.equal(await page.locator('#manifest-files').getAttribute('aria-describedby'), 'manifest-error');
    assert.match(await page.locator('#manifest-error').innerText(), /Software build must be/);
    await page.locator('#support-role-flight-export').selectOption({ label: '1. flight.tlog' });
    await page.locator('#support-role-debug-log').selectOption({ label: '1. flight.tlog' });
    await page.locator('#support-build').fill(CASE_TEXT[1]); await page.locator('#support-observed').fill(CASE_TEXT[2]);
    await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
    assert.match(await page.locator('#manifest-error').innerText(), /only one role/);
  });

  await check('sender: complete and incomplete cases seal; the result is announced', async () => {
    let page = await openSeal(sender);
    await fillCase(page, { files: [flight, debug, note], roles: { 'flight-export': '1. flight.tlog', 'debug-log': '2. debug.log', 'operator-note': '3. operator-note.txt' } });
    await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[role=status]')].some((n) => n.textContent === 'Sealed 3 files.'));
    assert.match(await page.locator('.handoff').innerText(), /Inspection support case, 3 of 3 expected artifacts included/);
    const [bundle] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download proof bundle' }).click()]);
    fullZip = join(dir, 'full.hashwing.zip'); await bundle.saveAs(fullZip);
    page = await openSeal(sender);
    await fillCase(page, { files: [flight, note], caseId: 'HW-SUPPORT-008', roles: { 'flight-export': '1. flight.tlog', 'operator-note': '2. operator-note.txt' }, absent: { 'debug-log': 'Overwritten on the next flight' } });
    partZip = await sealAndSave(page, 'part.hashwing.zip');
    page = await openSeal(sender);
    await fillCase(page, { files: [flight, photoA, photoB], caseId: 'HW-SUPPORT-009', roles: { 'flight-export': '1. flight.tlog', 'debug-log': '2. photo.jpg', 'operator-note': '3. photo.jpg' } });
    sameZip = await sealAndSave(page, 'same.hashwing.zip');
  });

  await check('recipient: matching originals show three separate results; an unknown signer stays unconfirmed', async () => {
    const r = await verify(recipient.page, fullZip, [flight, debug, note]);
    assert.equal(r.headline, 'Files match · signer not confirmed');
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Matches']);
    assert.match(r.text, /Case completeness\s+Complete: 3 of 3 expected artifacts delivered and matching/);
    assert.match(r.text, /File integrity\s+3 match · 0 differ · 0 missing · 0 not in the list/);
    assert.match(r.text, /Signer trust\s+Valid signature, but this key isn't in your trusted list/);
    assert.match(r.text, /Software build · operator reported\s+PX4 v1\.15\.2 synthetic/);
    assert.match(r.text, /Flight ended · operator reported/);
    assert.match(r.text, /Sealed · device clock/);
    assert.match(r.text, /Registry acceptance\s+Not registered/);
    await layout(recipient.page, 'recipient complete case');
  });

  await check('recipient: a changed copy with the same name reads Bytes differ with a recovery step', async () => {
    const r = await verify(recipient.page, fullZip, [flight, debug, changed(note)]);
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Bytes differ']);
    assert.match(r.roles[2], /Operator note: Delivered copy differs from item 3 \(operator-note\.txt\)/);
    assert.match(r.roles[2], /Request the exact sealed copy of item 3/);
  });

  await check('recipient: a file included at sealing but not delivered differs from one unavailable at sealing', async () => {
    const omitted = await verify(recipient.page, fullZip, [flight, note]);
    assert.match(omitted.roles[1], /Debug log: Included when sealed as item 2 \(debug\.log\) · not delivered/);
    assert.match(omitted.roles[1], /Request item 2/);
    assert.match(omitted.text, /Incomplete: 2 of 3/);
    const unavailable = await verify(recipient.page, partZip, [flight, note]);
    assert.match(unavailable.roles[1], /Debug log: Unavailable when sealed/);
    assert.match(unavailable.roles[1], /Operator reported: “Overwritten on the next flight”/);
    assert.doesNotMatch(unavailable.roles[1], /not delivered/);
    assert.deepEqual(unavailable.statuses, ['Matches', 'Matches']);
  });

  await check('recipient: two delivered files sharing a name each match their own item; a changed one is not guessed', async () => {
    const both = await verify(recipient.page, sameZip, [flight, photoB, photoA]);
    assert.deepEqual(both.statuses, ['Matches', 'Matches', 'Matches']);
    assert.match(both.text, /Complete: 3 of 3/);
    const one = await verify(recipient.page, sameZip, [flight, changed(photoA)]);
    assert.equal(one.headline, 'Files differ or are missing');
    assert.deepEqual(one.statuses, ['Matches', 'Missing', 'Missing', 'Not in the list']);
  });

  await check('default (names off): two same-name originals seal and verify together without empty labels', async () => {
    const page = await openSeal(sender);
    await fillCase(page, { files: [flight, photoA, photoB], caseId: 'HW-SUPPORT-012', names: false, roles: { 'flight-export': '1. flight.tlog', 'debug-log': '2. photo.jpg', 'operator-note': '3. photo.jpg' } });
    const zip = await sealAndSave(page, 'unnamed.hashwing.zip');
    const r = await verify(recipient.page, zip, [flight, photoB, photoA]);
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Matches']);
    assert.match(r.text, /Complete: 3 of 3/);
    for (const line of r.roles) assert.doesNotMatch(line, /\(\)|undefined|null/, line);
    assert.match(r.roles[1], /Debug log: Delivered · matches item 2/);
  });

  await check('recipient: substituted report, swapped receipt and hostile ZIPs are refused before any comparison', async () => {
    const page = recipient.page;
    const full = await openProofBundle(zipBytes(fullZip));
    const part = await openProofBundle(zipBytes(partZip));
    await uploadBlob(page, 'substituted.zip', await createProofBundle(full.log, full.text, part.report));
    await page.getByRole('button', { name: 'Check files' }).click();
    await page.getByText('The bundled report does not match the signed list. Request the original proof ZIP.').waitFor();
    assert.equal(await page.locator('.manifest-table').count(), 0);
    await uploadBlob(page, 'swapped.zip', await createProofBundle(full.log, part.text, full.report));
    await page.getByRole('button', { name: 'Check files' }).click();
    await page.waitForSelector('.manifest-outcome');
    assert.equal(await page.locator('#verdict-heading').innerText(), 'Not verified');
    assert.match(await page.locator('.manifest-outcome').innerText(), /receipt does not match this sealed manifest/);
    assert.equal(await page.locator('.manifest-table').count(), 0);
    const hostile = [
      ['random.zip', new Blob([randomBytes(5000)])],
      ['oversized.zip', new Blob([new Uint8Array(400_000)])],
      ['duplicate.zip', await createStoreZip(['manifest.fseal', 'receipt.txt', 'receipt.txt'].map((name) => ({ name, blob: full.log })))],
      ['extra.zip', await createStoreZip([{ name: 'manifest.fseal', blob: full.log }, { name: 'receipt.txt', blob: new Blob([full.text]) }, { name: 'report.json', blob: full.report }, { name: 'payload.bin', blob: new Blob(['x']) }])],
    ];
    for (const [name, blob] of hostile) {
      await uploadBlob(page, name, blob);
      await page.getByText('Use the original HashWing proof ZIP. The archive is incomplete or has unexpected contents.').waitFor();
    }
  });

  await check('recipient: a compromised signer is named as such; the enclosed key is never promoted', async () => {
    const full = await openProofBundle(zipBytes(fullZip));
    const fingerprint = await fingerprintHex(/Public key: ([0-9a-f]{64})/.exec(full.text)[1]);
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    await addTrustedCompany('Synthetic Ops', fingerprint, { source: 'phone', confirmed: true, storage });
    const trusted = Object.fromEntries(store);
    const { page } = await fresh();
    await page.addInitScript((items) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, trusted);
    const ok = await verify(page, fullZip, [flight, debug, note]);
    assert.equal(ok.headline, 'Verified');
    assert.match(ok.text, /Signer trust\s+Signed by a key you trust: Synthetic Ops/);
    markCompromised('Synthetic Ops', fingerprint, { storage });
    await page.evaluate((items) => { for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v); }, Object.fromEntries(store));
    await page.reload();
    const bad = await verify(page, fullZip, [flight, debug, note]);
    assert.equal(bad.headline, 'Signed by a key marked compromised');
    const unknown = await verify(recipient.page, fullZip, [flight, debug, note]);
    assert.equal(unknown.headline, 'Files match · signer not confirmed', 'a fresh recipient never trusts the enclosed key');
  });

  await check('v1 proof ZIPs (no support case) still verify as before', async () => {
    let page = await openSeal(sender);
    await page.locator('#manifest-files').setInputFiles([flight]);
    await page.getByLabel('Case ID').fill('CLAIM-V1');
    const v1 = await sealAndSave(page, 'v1.hashwing.zip');
    const report = JSON.parse(await (await openProofBundle(zipBytes(v1))).report.text());
    assert.equal(report.format, 'hashwing-proof-v1');
    const r = await verify(recipient.page, v1, [flight]);
    assert.deepEqual(r.statuses, ['Matches']);
    assert.match(r.text, /CLAIM-V1/);
    assert.doesNotMatch(r.text, /Case completeness/);
  });

  await check('inspection: findings bind to the capture; withheld when it is not delivered; cleared when it is deselected', async () => {
    let page = await openSeal(sender);
    await page.evaluate(() => { location.hash = '/app/mavlink'; }); // Inspect MAVLink moved from Seal to Flight-log tools
    await page.getByRole('button', { name: 'Inspect flight sample' }).click();
    const [capture] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download sample capture' }).click()]);
    const capturePath = join(dir, capture.suggestedFilename()); await capture.saveAs(capturePath);
    await page.getByRole('button', { name: 'Prepare evidence package' }).click();
    const captureLabel = `1. ${capture.suggestedFilename()}`;
    await fillCase(page, { caseId: 'HW-SUPPORT-010', roles: { 'flight-export': captureLabel } });
    const inspected = await sealAndSave(page, 'inspected.hashwing.zip');
    const report = JSON.parse(await (await openProofBundle(zipBytes(inspected))).report.text());
    assert.equal(report.inspection.source.item, 1);
    assert.equal(JSON.stringify(report).includes('"lat"'), false, 'no coordinates in the report');
    const delivered = await verify(recipient.page, inspected, [capturePath]);
    assert.match(delivered.text, /finding.* from item 1 \(parser result, signed\)/);
    const withheld = await verify(recipient.page, inspected, [flight]);
    assert.match(withheld.text, /Findings withheld: their source capture \(item 1\) was not delivered or differs/);
    // The operator deselects the capture: the findings are cleared, with a notice, and the seal carries none.
    page = await openSeal(sender);
    await page.evaluate(() => { location.hash = '/app/mavlink'; }); // Inspect MAVLink moved from Seal to Flight-log tools
    await page.getByRole('button', { name: 'Inspect flight sample' }).click();
    await page.getByRole('button', { name: 'Prepare evidence package' }).click();
    await fillCase(page, { files: [flight, note], caseId: 'HW-SUPPORT-011', roles: { 'flight-export': '1. flight.tlog' } });
    await page.getByText("Inspection findings aren't included: their capture isn't in this selection.").waitFor();
    const cleared = await sealAndSave(page, 'cleared.hashwing.zip');
    assert.equal(JSON.parse(await (await openProofBundle(zipBytes(cleared))).report.text()).inspection, null);
  });

  await check('walkthrough: the hw-trial-001 files give the documented three results', async () => {
    const trial = resolve(ROOT, '../docs/trial/hw-trial-001');
    const page = await openSeal(sender);
    await fillCase(page, { files: [join(trial, 'operator/flight.tlog'), join(trial, 'operator/inspection-note.txt')], caseId: 'HW-TRIAL-001',
      build: 'PX4 v1.15.2 (synthetic)', observed: 'Unexpected landing during a roof pass',
      roles: { 'flight-export': '1. flight.tlog', 'operator-note': '2. inspection-note.txt' }, absent: { 'debug-log': 'Overwritten on the next flight' } });
    const zip = await sealAndSave(page, 'HW-TRIAL-001.hashwing.zip');
    const { page: reviewer } = await fresh();
    const r = await verify(reviewer, zip, [join(trial, 'operator/flight.tlog'), join(trial, 'reviewer/inspection-note.txt')]);
    assert.match(r.text, /Case completeness\s+Incomplete: 1 of 3/);
    assert.match(r.roles[0], /Flight export: Delivered · matches item 1/);
    assert.match(r.roles[1], /Debug log: Unavailable when sealed/);
    assert.match(r.roles[2], /Operator note: Delivered copy differs from item 2/);
    assert.match(r.text, /File integrity\s+1 match · 1 differs/);
    assert.equal(r.headline, 'Files differ');
    assert.match(r.text, /Signer trust\s+Valid signature, but this key isn't in your trusted list/);
  });

  await check('offline: once assets are loaded, a recipient checks a case with the network off', async () => {
    const { context, page } = await fresh();
    await verify(page, fullZip, [flight, debug, note]); // loads the worker and Wasm
    await context.setOffline(true);
    const r = await verify(page, fullZip, [flight, debug, changed(note)]);
    assert.deepEqual(r.statuses, ['Matches', 'Matches', 'Bytes differ']);
    await context.setOffline(false);
  });

  await check('no request carries original bytes, case text or file names', async () => {
    const leaks = [...markers, ...CASE_TEXT.map((t) => Buffer.from(t)), Buffer.from('operator-note.txt')];
    for (const request of requests) {
      const body = request.postDataBuffer();
      if (body) for (const leak of leaks) assert.equal(body.includes(leak), false, `request body to ${request.url()}`);
      for (const text of CASE_TEXT) assert.equal(decodeURIComponent(request.url()).includes(text), false, `URL ${request.url()}`);
    }
    console.log(`requests recorded: ${requests.length}, with bodies: ${requests.filter((r) => r.postDataBuffer()).length}`);
  });

  await check('no runtime errors', async () => { assert.deepEqual(runtimeErrors, []); });
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser?.close();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(join(EVIDENCE, 'support-case-report.json'), JSON.stringify({ checks, total: checks.length, passed: checks.filter((x) => x.passed).length, runtimeErrors }, null, 2));
}
if (checks.some((c) => !c.passed)) process.exitCode = 1;
