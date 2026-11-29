// Seals the synthetic HW-TRIAL-001 support case through the real console, as docs/demo/support-case-walkthrough.md
// does by hand, and writes docs/trial/hw-trial-001/HW-TRIAL-001.hashwing.zip (the "Try a sample" bundle).
// The signing key is a one-time key made and discarded by the browser: the sample's signer is never trusted.
// Run after `npm --prefix newweb run build`: node newweb/scripts/make-support-sample.mjs
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tests/web/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TRIAL = join(ROOT, 'docs/trial/hw-trial-001');
const require = createRequire(join(ROOT, 'newweb/package.json'));
const { chromium } = require('playwright');
const { server, url } = await serve(0, '/flightseal');
const chromePath = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
try {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await page.goto(`${url}console/#/app/protect`);
  await page.getByLabel('Large files: fingerprint only, files stay where they are').check();
  await page.locator('#manifest-files').setInputFiles([join(TRIAL, 'operator/flight.tlog'), join(TRIAL, 'operator/inspection-note.txt')]);
  await page.getByLabel('Case ID').fill('HW-TRIAL-001');
  const options = page.locator('.manifest-options');
  if (!(await options.evaluate((d) => d.open))) await options.locator('summary').click();
  await page.locator('#manifest-include-names').check();
  await page.locator('#support-case').check();
  await page.locator('#support-build').fill('PX4 v1.15.2 (synthetic)');
  await page.locator('#support-observed').fill('Unexpected landing during a roof pass');
  await page.locator('#support-role-flight-export').selectOption({ label: '1. flight.tlog' });
  await page.locator('#support-role-operator-note').selectOption({ label: '2. inspection-note.txt' });
  await page.locator('input[name="support-absent-debug-log"]').nth(1).check();
  await page.locator('#support-reason-debug-log').fill('Overwritten on the next flight');
  await page.getByRole('button', { name: 'Seal the list', exact: true }).click();
  const [bundle] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download proof bundle' }).click()]);
  await bundle.saveAs(join(TRIAL, 'HW-TRIAL-001.hashwing.zip'));
  console.log('wrote docs/trial/hw-trial-001/HW-TRIAL-001.hashwing.zip');
} finally {
  await browser.close();
  server.close();
}
