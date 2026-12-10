// 打印结果核验：在最敏感的状态下生成真实 PDF，再用 pdftotext 抽取文本检查密句
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:4174';
const CHROME = '/tmp/s11-tool-cache/playwright/chromium-1148/chrome-linux/chrome';
const LIBDIRS = '/workspace/verify/deps/root/usr/lib/aarch64-linux-gnu:/workspace/verify/deps/root/lib/aarch64-linux-gnu';

const browser = await chromium.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  env: { ...process.env, LD_LIBRARY_PATH: LIBDIRS },
});

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  return { ctx, page };
}

// 场景 A 状态：已受理历史 + 已撤回 + 公开说明
{
  const { ctx, page } = await newPage();
  await page.goto(`${BASE}/desk.html`, { waitUntil: 'networkidle' });
  await page.getByTestId('actor-switch').waitFor();
  await page.evaluate(() => {
    const D = window.BulletinDesk;
    D.store.reset();
    D.store.saveDraft('<p>北岭步道开放</p><p>PRINT-SECRET-A 原稿校对密句</p>', 'editor');
    const h = D.store.createHandover({ draftHtml: D.store.state.draft.html }, 'editor').handover;
    D.store.acceptHandover(h.id, 'successor');
    D.store.openHandover(h.id, 'successor');
    D.store.saveProof(h.id, '<p>北岭步道开放</p><p>PRINT-SECRET-B 接班人校对密句</p>', 'successor');
    const s = D.store.submitReview(h.id, {}, 'successor').submission;
    D.store.deliverSubmission(s.id);
    D.store.acceptSubmission(s.id, 'publisher');
    D.store.withdrawHandover(h.id, { reason: 'PDF 撤回原因 PRINT-WD-9' }, 'editor');
    D.store.publishNotice('<p>PRINT-NOTICE-Z 公开说明：以已发布版本为准。</p>', 'editor');
    window.__ids = { h: h.id, s: s.id };
  });

  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await page.getByTestId('submission-verdict-sub1').waitFor();
  await page.pdf({ path: '/workspace/verify/pdf-entry-withdrawn.pdf' });
  console.log('wrote pdf-entry-withdrawn.pdf');

  await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
  await page.getByTestId('handover-withdrawn-note-ho1').waitFor();
  await page.pdf({ path: '/workspace/verify/pdf-editor-after-withdraw.pdf' });
  console.log('wrote pdf-editor-after-withdraw.pdf');
  await ctx.close();
}

// 场景 C 状态：未领取交班（含密稿），读者与接班人视角打印
{
  const { ctx, page } = await newPage();
  await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
  await page.getByTestId('actor-switch').waitFor();
  await page.evaluate(() => {
    const D = window.BulletinDesk;
    D.store.reset();
    D.store.createHandover({ draftHtml: '<p>北岭步道开放</p><p>PRINT-SECRET-C 未领取交班密稿</p>' }, 'editor');
  });

  await page.goto(`${BASE}/desk.html?actor=reader`, { waitUntil: 'networkidle' });
  await page.getByTestId('actor-switch').waitFor();
  await page.pdf({ path: '/workspace/verify/pdf-reader-unclaimed.pdf' });
  console.log('wrote pdf-reader-unclaimed.pdf');

  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await page.getByTestId('accept-handover-ho1').waitFor();
  await page.pdf({ path: '/workspace/verify/pdf-successor-pending.pdf' });
  console.log('wrote pdf-successor-pending.pdf');
  await ctx.close();
}

await browser.close();
console.log('pdf-check done');
