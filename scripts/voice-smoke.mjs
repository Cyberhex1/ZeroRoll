/* global process, console, window, localStorage, navigator */
// Read-aloud smoke test and timing: opens Settings > Voice on a running build and makes each
// engine speak. A voice passes when its first audio is scheduled (the preview button turns into
// "Stop"). Each run prints where the wait went (window.__zrVoiceTimings).
// Usage: node scripts/voice-smoke.mjs http://localhost:4173
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173';
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
// WebGPU through SwiftShader (a software GPU): checks the GPU path works; its speed says nothing.
const gpuBrowser = await chromium
  .launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'] })
  .catch(() => null);
let failed = 0;

/** One fresh browser profile: optional settings, optional warm-up wait, then presses. */
async function scenario(name, { voice, storage = {}, waitWarm = false, presses = 2, on = browser }) {
  const context = await on.newContext();
  await context.addInitScript((s) => {
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, { zeroroll_voice: voice, ...storage });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
  const panel = page.getByTestId('voice-settings');
  await panel.waitFor({ timeout: 30_000 });
  if (waitWarm) {
    const engine = voice.split(':')[0];
    await page.waitForFunction(
      (eng) => (window.__zrVoiceTimings || []).some((t) => t.engine === eng && (t.phase === 'warm' || (eng === 'phonon' && t.phase === 'load'))),
      engine,
      { timeout: 240_000 }
    );
    await page.waitForTimeout(engine === 'phonon' ? 1500 : 200);
  }
  const btn = page.getByTestId('voice-preview');
  const results = [];
  for (let i = 0; i < presses; i++) {
    const t0 = Date.now();
    await btn.click();
    const result = await Promise.race([
      btn.filter({ hasText: /^Stop$/ }).waitFor({ timeout: 240_000 }).then(() => 'spoke'),
      panel.getByRole('alert').waitFor({ timeout: 240_000 }).then(async () => `error: ${await panel.getByRole('alert').innerText()}`)
    ]).catch((e) => `timeout: ${e.message.split('\n')[0]}`);
    results.push(`${result === 'spoke' ? ((Date.now() - t0) / 1000).toFixed(1) + 's' : result}`);
    if (result !== 'spoke') {
      failed++;
      break;
    }
    await btn.click(); // stop
    await page.waitForTimeout(800);
  }
  const timings = await page.evaluate(() => window.__zrVoiceTimings || []);
  console.log(`\n### ${name}\npress to first sound: ${results.join(', ')}`);
  for (const t of timings) console.log('  ' + JSON.stringify(t));
  if (errors.length) console.log('  page errors: ' + errors.slice(0, 5).join(' | '));
  await context.close();
}

await scenario('Kokoro Heart, cold (q8/wasm)', { voice: 'kokoro:af_heart' });
await scenario('Kokoro Heart, warmed up first', { voice: 'kokoro:af_heart', storage: { zeroroll_voice_mode: 'ask' }, waitWarm: true });
if (gpuBrowser) {
  const page = await gpuBrowser.newPage();
  await page.goto(base);
  console.log('\nWebGPU adapter in the SwiftShader browser: ' + (await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()))));
  await page.close();
  // Only checks the GPU model loads: SwiftShader is far too slow to speak in time.
  const ctx = await gpuBrowser.newContext();
  const p = await ctx.newPage();
  await ctx.addInitScript(() => { localStorage.setItem('zeroroll_voice_mode', 'ask'); localStorage.setItem('zeroroll_voice', 'kokoro:af_heart'); });
  await p.goto(`${base}/settings`, { waitUntil: 'networkidle' });
  const loaded = await p
    .waitForFunction(() => (window.__zrVoiceTimings || []).find((t) => t.phase === 'load'), null, { timeout: 120_000 })
    .then((h) => h.jsonValue())
    .catch((e) => `no load: ${e.message.split('\n')[0]}`);
  console.log('Kokoro on the WebGPU browser loaded as: ' + JSON.stringify(loaded));
  await ctx.close();
}
await scenario('Kokoro George, cold', { voice: 'kokoro:bm_george', presses: 1 });
await scenario('Phonon Everly, cold', { voice: 'phonon:Everly' });
await scenario('Phonon Everly, warmed up first', { voice: 'phonon:Everly', storage: { zeroroll_voice_mode: 'ask' }, waitWarm: true });
await scenario('Phonon Master Aldric, cold', { voice: 'phonon:Master Aldric', presses: 1 });

await browser.close();
await gpuBrowser?.close();
process.exit(failed ? 1 : 0);
