/* global process, console */
// Read-aloud smoke test: opens Settings > Voice on a running build and makes each engine speak.
// A voice passes when its first audio is scheduled (the preview button turns into "Stop").
// Usage: node scripts/voice-smoke.mjs http://localhost:4173
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173';
const voices = process.argv.slice(3).length ? process.argv.slice(3) : ['kokoro:af_heart', 'phonon:Everly', 'phonon:Master Aldric', 'kokoro:bm_george'];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
const panel = page.getByTestId('voice-settings');
await panel.waitFor({ timeout: 30_000 });
let failed = 0;
for (const v of voices) {
  await panel.locator('#voice-pick').selectOption(v);
  const btn = page.getByTestId('voice-preview');
  const t0 = Date.now();
  await btn.click();
  const result = await Promise.race([
    btn.filter({ hasText: /^Stop$/ }).waitFor({ timeout: 240_000 }).then(() => 'spoke'),
    panel.getByRole('alert').waitFor({ timeout: 240_000 }).then(async () => `error: ${await panel.getByRole('alert').innerText()}`)
  ]).catch((e) => `timeout: ${e.message.split('\n')[0]}`);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`${result === 'spoke' ? 'PASS' : 'FAIL'} ${v}: ${result} after ${secs}s`);
  if (result !== 'spoke') failed++;
  if (result === 'spoke') await btn.click(); // stop
  await page.waitForTimeout(500);
}
if (errors.length) console.log('Page errors:\n' + errors.slice(0, 20).join('\n'));
await browser.close();
process.exit(failed ? 1 : 0);
