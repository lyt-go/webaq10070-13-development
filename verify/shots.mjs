import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:4174';
const CHROME = '/tmp/s11-tool-cache/playwright/chromium-1148/chrome-linux/chrome';
const LIBDIRS = '/workspace/verify/deps/root/usr/lib/aarch64-linux-gnu:/workspace/verify/deps/root/lib/aarch64-linux-gnu';
const OUT = '/workspace/verify/shots';

const browser = await chromium.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  env: { ...process.env, LD_LIBRARY_PATH: LIBDIRS },
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
const page = await ctx.newPage();

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log('shot', name);
};

// 1. 编辑台（原编辑）：原稿 + 发起交班表单 + 公开区
await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
await page.getByTestId('draft').fill('<p>北岭步道开放</p><p>今日现场核对：石桥护栏已加固完成，步道东口增设临时指示牌；开放时间 08:00–18:00。</p><p>气象提示：午后有阵雨，请提醒游客注意防滑。</p>');
await page.getByTestId('handover-note').fill('请重点核对护栏与开放时间，雨后路况一并确认。');
await page.getByTestId('create-handover').click();
await page.getByTestId('handover-item-ho1').waitFor();
await page.waitForTimeout(300);
await shot('01-editor-handover-created');

// 2. 接班人视角：未领取
await page.getByTestId('actor-switch').selectOption('successor');
await page.getByTestId('accept-handover-ho1').waitFor();
await page.waitForTimeout(200);
await shot('02-successor-pending');

// 3. 接受并打开校对台
await page.getByTestId('accept-handover-ho1').click();
await page.getByTestId('open-handover-ho1').click();
await page.getByTestId('proof-draft-ho1').waitFor();
await page.getByTestId('proof-draft-ho1').fill('<p>北岭步道开放</p><p>今日现场核对：石桥护栏已加固完成，步道东口增设临时指示牌；开放时间 08:00–18:00。</p><p>气象提示：午后有阵雨，<strong>14:00 后东段湿滑</strong>，请提醒游客注意防滑。</p><p>【接班人复核】已与值守点确认指示牌到位。</p>');
await page.getByTestId('save-proof-ho1').click();
await page.waitForTimeout(200);
await shot('03-successor-proof');

// 4. 送审并等送达，发布台收件箱
await page.getByTestId('submit-review-ho1').click();
await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="delivered"]', { timeout: 8000 });
await page.getByTestId('actor-switch').selectOption('publisher');
await page.getByTestId('accept-submission-sub1').waitFor();
await page.waitForTimeout(200);
await shot('04-publisher-inbox');

// 5. 受理 → 编辑撤回 + 发公开说明
await page.getByTestId('accept-submission-sub1').click();
await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="accepted"]');
await page.getByTestId('actor-switch').selectOption('editor');
await page.getByTestId('withdraw-reason-ho1').fill('原编辑需要重核现场数据，撤回本次交班，授权终止。');
await page.getByTestId('withdraw-handover-ho1').click();
await page.waitForSelector('[data-testid="handover-status-ho1"][data-status="withdrawn"]');
await page.getByTestId('notice-body').fill('<p>关于今日北岭步道简报的公开说明：班次交接调整，<strong>今日简报以已发布版本为准</strong>；最新核对稿暂不对外发布。</p>');
await page.getByTestId('publish-notice').click();
await page.getByTestId('notice-item-notice1').waitFor();
await page.waitForTimeout(300);
await shot('05-editor-withdrawn-notice');

// 6. 接班人重开入口：已受理历史 + 再送被拒
await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
await page.getByTestId('submission-verdict-sub1').waitFor();
await page.getByTestId('submit-review-ho1').click();
await page.getByTestId('submit-denied-ho1').waitFor({ state: 'visible' });
await page.waitForTimeout(200);
await shot('06-successor-reopen-accepted');

// 7. 公开阅读区
const pub = await ctx.newPage();
await pub.goto(`${BASE}/public.html`, { waitUntil: 'networkidle' });
await pub.getByTestId('published').waitFor();
await pub.waitForTimeout(300);
await pub.screenshot({ path: `${OUT}/07-public-reading.png`, fullPage: true });
console.log('shot 07-public-reading');

// 8. 打印介质下的接班人入口（应只剩公开区可见布局）
await page.emulateMedia({ media: 'print' });
try {
  await page.screenshot({ path: `${OUT}/08-entry-print.png`, fullPage: false });
  console.log('shot 08-entry-print');
} catch (e) { console.log('shot 08 failed', e.message); }
await page.emulateMedia({ media: 'screen' });

// 9. 分支 B：撤权后未送达
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
const p2 = await ctx2.newPage();
await p2.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
await p2.getByTestId('draft').fill('<p>北岭步道开放</p><p>分支B密稿：撤权后到达测试内容。</p>');
await p2.getByTestId('create-handover').click();
await p2.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
await p2.getByTestId('accept-handover-ho1').click();
await p2.getByTestId('open-handover-ho1').click();
await p2.getByTestId('proof-draft-ho1').waitFor();
await p2.getByTestId('submit-review-ho1').click();
await p2.getByTestId('actor-switch').selectOption('editor');
await p2.getByTestId('withdraw-handover-ho1').click();
await p2.waitForSelector('[data-testid="submission-status-sub1"][data-status="returned"]', { timeout: 10000 });
await p2.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
await p2.getByTestId('submission-verdict-sub1').waitFor();
await p2.waitForTimeout(200);
await p2.screenshot({ path: `${OUT}/09-branch-revoked-undelivered.png`, fullPage: true });
console.log('shot 09-branch-revoked-undelivered');

await browser.close();
console.log('done');
