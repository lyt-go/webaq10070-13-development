// 验证：送审后立即整页重载，新页面的 store 会恢复投递定时器并推进到 delivered
import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://127.0.0.1:5173';
const CHROME = '/tmp/s11-tool-cache/playwright/chromium-1148/chrome-linux/chrome';
const LIBDIRS = '/workspace/verify/deps/root/usr/lib/aarch64-linux-gnu:/workspace/verify/deps/root/lib/aarch64-linux-gnu';
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'], env: { ...process.env, LD_LIBRARY_PATH: LIBDIRS } });
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
await page.getByTestId('actor-switch').waitFor();
await page.evaluate(() => {
  const D = window.BulletinDesk;
  D.store.reset();
  D.store.createHandover({ draftHtml: '<p>Resume check 恢复投递测试</p>' }, 'editor');
});
await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
await page.getByTestId('accept-handover-ho1').click();
await page.getByTestId('open-handover-ho1').click();
await page.getByTestId('proof-draft-ho1').waitFor();
await page.getByTestId('submit-review-ho1').click();
await page.waitForSelector('[data-testid="submission-item-sub1"]');
// 立即重载：旧定时器随页面销毁，依赖构造期恢复
await page.reload({ waitUntil: 'networkidle' });
await page.getByTestId('handover-item-ho1').waitFor();
try {
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="delivered"]', { timeout: 7000 });
  console.log('PASS  重载后在途送审自动恢复投递 → delivered');
} catch {
  const st = await page.getAttribute('[data-testid="submission-status-sub1"]', 'data-status').catch(() => 'missing');
  console.log('FAIL  重载后送审未推进，status =', st);
  process.exitCode = 1;
}
console.log('pageerrors:', errors.length ? errors : 'none');
await browser.close();
