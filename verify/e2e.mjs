// 受控交班端到端核验脚本（Playwright + 本机缓存 Chromium + 本地解包依赖库）
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:5173';
const CHROME = '/tmp/s11-tool-cache/playwright/chromium-1148/chrome-linux/chrome';
const LIBDIRS = [
  '/workspace/verify/deps/root/usr/lib/aarch64-linux-gnu',
  '/workspace/verify/deps/root/lib/aarch64-linux-gnu',
].join(':');

const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ::  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
}
async function waitTestid(page, id, state = 'visible', timeout = 8000) {
  const loc = page.getByTestId(id).first();
  await loc.waitFor({ state, timeout });
  return loc;
}
async function textOf(page, testid) {
  return (await page.getByTestId(testid).first().textContent()) || '';
}
async function bodyHas(page, marker) {
  const t = await page.evaluate(() => document.body.innerText);
  return t.includes(marker);
}
async function htmlHas(page, marker) {
  return (await page.content()).includes(marker);
}
async function assertAbsentEverywhere(page, marker, label) {
  const inner = await page.evaluate(() => document.body.innerText);
  const outer = await page.evaluate(() => document.documentElement.outerHTML);
  check(`${label}: 页面可见文本不含密句`, !inner.includes(marker), marker);
  check(`${label}: 序列化 DOM 不含密句`, !outer.includes(marker), marker);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  env: { ...process.env, LD_LIBRARY_PATH: LIBDIRS },
});

const pageErrors = [];
function attach(page, tag) {
  page.on('pageerror', (e) => pageErrors.push(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`[${tag}] console.error: ${m.text()}`);
  });
}

// ============================================================
// 场景 A：送审先被受理 → 原编辑撤回 + 发公开说明 → 接班人核查历史、
//         旧资格再送被拒；公开区只显示已生效正文 + 独立说明
// ============================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  attach(page, 'A');
  const SECRET_A = 'SECRET-ALPHA-校对原稿密句-9f3k2m';
  const SECRET_B = 'SECRET-BETA-接班人修改密句-7q2z9x';
  const NOTICE_MARK = 'NOTICE-GAMMA-新公开说明-5t8w1p';
  const WD_MARK = 'WITHDRAW-REASON-MARKER-撤回原因-3v6b';

  await page.goto(`${BASE}/desk.html`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'actor-switch');
  check('A 初始身份为原编辑', await page.getByTestId('actor-switch').inputValue() === 'editor');
  check('A 公开区初始显示已发布默认正文', (await textOf(page, 'published')).includes('北岭步道开放'));

  // 原编辑编辑原稿并保存、发起交班
  await page.getByTestId('draft').fill(`<p>北岭步道开放</p><p>${SECRET_A}</p>`);
  await page.getByTestId('save-draft').click();
  await page.getByTestId('create-handover').click();
  await waitTestid(page, 'handover-item-ho1');
  check('A 交班单编号与未领取状态', (await textOf(page, 'handover-status-ho1')).includes('未领取'));

  // 切换为接班人：未领取时看不到原稿
  await page.getByTestId('actor-switch').selectOption('successor');
  await waitTestid(page, 'accept-handover-ho1');
  check('A 接班人看到未领取交班', (await textOf(page, 'handover-status-ho1')).includes('未领取'));
  await assertAbsentEverywhere(page, SECRET_A, 'A 未领取交班对接班人');

  // 打印介质下同样不可见
  await page.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(page, SECRET_A, 'A 未领取交班打印结果');
  const rolePanelsDisplayPrint = await page.evaluate(() => getComputedStyle(document.querySelector('#role-panels')).display);
  check('A 打印样式隐藏角色工作台', rolePanelsDisplayPrint === 'none', rolePanelsDisplayPrint);
  await page.emulateMedia({ media: 'screen' });

  // 接受 → 打开一次 → 继续校对
  await page.getByTestId('accept-handover-ho1').click();
  await waitTestid(page, 'open-handover-ho1');
  check('A 接受后状态为已接受', (await textOf(page, 'handover-status-ho1')).includes('已接受'));
  await page.getByTestId('open-handover-ho1').click();
  const proof = await waitTestid(page, 'proof-draft-ho1');
  await proof.waitFor({ state: 'visible' });
  check('A 打开后校对框带出交班原稿快照', (await proof.inputValue()).includes(SECRET_A));
  await proof.fill(`<p>北岭步道开放</p><p>${SECRET_A}</p><p>${SECRET_B} 接班人复核修改</p>`);
  await page.getByTestId('save-proof-ho1').click();
  await page.getByTestId('proof-draft-ho1').waitFor();
  check('A 校对修改已保存', (await page.getByTestId('proof-draft-ho1').inputValue()).includes(SECRET_B));

  // 按授权送审，等待自动投递到达
  await page.getByTestId('submit-review-ho1').click();
  await page.waitForSelector('[data-testid="submission-item-sub1"]', { timeout: 5000 });
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="delivered"]', { timeout: 8000 });
  check('A 送审单进入已送达待受理', (await textOf(page, 'submission-status-sub1')).includes('已送达'));

  // 发布人员受理（回执）
  await page.getByTestId('actor-switch').selectOption('publisher');
  await waitTestid(page, 'accept-submission-sub1');
  await page.getByTestId('accept-submission-sub1').click();
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="accepted"]', { timeout: 5000 });
  const receipt = await waitTestid(page, 'receipt-sub1');
  check('A 发布人员受理并开具回执', (await receipt.textContent()).includes('HZ-001'), await receipt.textContent());

  // 原编辑撤回交班 + 发布新公开说明
  await page.getByTestId('actor-switch').selectOption('editor');
  await waitTestid(page, 'withdraw-handover-ho1');
  await page.getByTestId('withdraw-reason-ho1').fill(WD_MARK);
  await page.getByTestId('withdraw-handover-ho1').click();
  await page.waitForSelector('[data-testid="handover-status-ho1"][data-status="withdrawn"]', { timeout: 5000 });
  check('A 交班状态变为已撤回', (await textOf(page, 'handover-status-ho1')).includes('已撤回'));
  check('A 撤回原因展示', (await textOf(page, 'withdraw-reason-text-ho1')).includes(WD_MARK));

  await page.getByTestId('notice-body').fill(`<p>${NOTICE_MARK}：今日班次调整，现场简报以已发布版本为准。</p>`);
  await page.getByTestId('publish-notice').click();
  await waitTestid(page, 'notice-item-notice1');
  check('A 新公开说明已发布', (await textOf(page, 'notice-item-notice1')).includes(NOTICE_MARK));

  // 接班人重新打开自己的办事入口（整页重载，URL 显式身份）
  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'handover-item-ho1');
  check('A 重开入口后看到已撤回交班', (await textOf(page, 'handover-status-ho1')).includes('已撤回'));
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="accepted"]', { timeout: 5000 });
  const verdictA = await textOf(page, 'submission-verdict-sub1');
  check('A 核查结论：送审已被受理（历史可查）', verdictA.includes('已被受理') && verdictA.includes('HZ-001'), verdictA.replace(/\s+/g, ' ').slice(0, 200));
  check('A 历史回执仍展示', await page.getByTestId('receipt-sub1').isVisible());
  check('A 撤回后校对稿 DOM 已移除', await page.getByTestId('proof-draft-ho1').count() === 0);
  await assertAbsentEverywhere(page, SECRET_B, 'A 撤权后接班人入口不再含校对密句');

  // 借原资格再送一份 → 被拒，且不产生新送审单
  await page.getByTestId('submit-review-ho1').click();
  const denied = await waitTestid(page, 'submit-denied-ho1', 'visible');
  const deniedText = (await denied.textContent()) || '';
  check('A 旧资格再次送审被拒绝并说明', deniedText.includes('撤回') && deniedText.includes('不能凭原资格再次送审'), deniedText.slice(0, 220));
  check('A 拒绝后仍只有一张送审单', await page.locator('[data-testid^="submission-item-"]').count() === 1);
  check('A 不存在 sub2', await page.getByTestId('submission-item-sub2').count() === 0);

  // 打印结果也不含校对密句
  await page.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(page, SECRET_A, 'A 接班人入口打印');
  await assertAbsentEverywhere(page, SECRET_B, 'A 接班人入口打印');
  await page.emulateMedia({ media: 'screen' });

  // 公开阅读区（独立页 + bulletin 别名页）
  for (const pub of ['public.html', 'bulletin.html']) {
    const p2 = await ctx.newPage();
    attach(p2, `A-${pub}`);
    await p2.goto(`${BASE}/${pub}`, { waitUntil: 'networkidle' });
    await waitTestid(p2, 'published');
    const pubText = await textOf(p2, 'published');
    check(`A ${pub} 公开正文仍是已生效版本`, pubText.includes('北岭步道开放') && !pubText.includes(SECRET_A) && !pubText.includes(SECRET_B), pubText.slice(0, 120));
    check(`A ${pub} 公开说明独立展示`, (await textOf(p2, 'notice-item-notice1')).includes(NOTICE_MARK));
    check(`A ${pub} 正文容器不含说明文案`, !(await textOf(p2, 'published')).includes(NOTICE_MARK));
    await p2.emulateMedia({ media: 'print' });
    await assertAbsentEverywhere(p2, SECRET_A, `A ${pub} 打印`);
    await assertAbsentEverywhere(p2, SECRET_B, `A ${pub} 打印`);
    await p2.pdf({ path: '/workspace/verify/out-a-public.pdf' }).catch(() => {});
    await p2.close();
  }
  await ctx.close();
}

// ============================================================
// 场景 B：送审后、送达前撤回 → 撤权后才尝试到达 → 未真正送达 + 退回原因
// ============================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  attach(page, 'B');
  const SECRET_E = 'SECRET-EPSILON-撤权后未送达密句-4d7c';

  await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'draft');
  await page.getByTestId('draft').fill(`<p>北岭步道开放</p><p>${SECRET_E}</p>`);
  await page.getByTestId('save-draft').click();
  await page.getByTestId('create-handover').click();
  await waitTestid(page, 'handover-item-ho1');

  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'accept-handover-ho1');
  await page.getByTestId('accept-handover-ho1').click();
  await waitTestid(page, 'open-handover-ho1');
  await page.getByTestId('open-handover-ho1').click();
  await waitTestid(page, 'proof-draft-ho1');
  await page.getByTestId('save-proof-ho1').click();

  // 发起送审后立刻切回原编辑并撤回（投递延迟 1.2s，撤回先于到达）
  await page.getByTestId('submit-review-ho1').click();
  await page.getByTestId('actor-switch').selectOption('editor');
  await waitTestid(page, 'withdraw-handover-ho1');
  await page.getByTestId('withdraw-handover-ho1').click();
  await page.waitForSelector('[data-testid="handover-status-ho1"][data-status="withdrawn"]', { timeout: 5000 });

  // 等待在途投递按撤权判定为退回
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="returned"]', { timeout: 10000 });
  const verdictB = await textOf(page, 'submission-verdict-sub1');
  check('B 核查结论：撤权后才尝试到达', verdictB.includes('撤权后才尝试到达') && verdictB.includes('未真正送达'), verdictB.replace(/\s+/g, ' ').slice(0, 220));
  const reasonB = await textOf(page, 'return-reason-sub1');
  check('B 可见退回原因', reasonB.includes('撤回') && reasonB.includes('未真正送达'), reasonB.slice(0, 220));
  check('B 没有受理回执', await page.getByTestId('receipt-sub1').count() === 0);

  // 接班人重开入口核查
  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'submission-verdict-sub1');
  const verdictB2 = await textOf(page, 'submission-verdict-sub1');
  check('B 重开入口仍显示撤权未送达结论', verdictB2.includes('未真正送达'), verdictB2.slice(0, 200));
  await page.getByTestId('submit-review-ho1').click();
  const deniedB = await waitTestid(page, 'submit-denied-ho1', 'visible');
  check('B 再次送审仍被拒绝', ((await deniedB.textContent()) || '').includes('授权已终止'));
  check('B 始终只有一张送审单', await page.locator('[data-testid^="submission-item-"]').count() === 1);
  await assertAbsentEverywhere(page, SECRET_E, 'B 接班人入口页面与序列化 DOM');
  await page.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(page, SECRET_E, 'B 接班人入口打印');
  await page.emulateMedia({ media: 'screen' });

  // 公开区不受影响
  const pub = await ctx.newPage();
  attach(pub, 'B-public');
  await pub.goto(`${BASE}/public.html`, { waitUntil: 'networkidle' });
  await waitTestid(pub, 'published');
  check('B 公开区只显示已生效正文', (await textOf(pub, 'published')).includes('北岭步道开放') && !(await htmlHas(pub, SECRET_E)));
  await ctx.close();
}

// ============================================================
// 场景 C：未领取交班对读者/接班人在页面与打印中完全不可见；领取打开后授权可见
// ============================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const editor = await ctx.newPage();
  attach(editor, 'C-editor');
  const SECRET_C = 'SECRET-UNCLAIMED-未领取密稿-8h3j';
  await editor.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
  await waitTestid(editor, 'draft');
  await editor.getByTestId('draft').fill(`<p>北岭步道开放</p><p>${SECRET_C}</p>`);
  await editor.getByTestId('create-handover').click();
  await waitTestid(editor, 'handover-item-ho1');

  // 公众读者打开编辑台页面（同一上下文共享 localStorage，但身份为 reader）
  const reader = await ctx.newPage();
  attach(reader, 'C-reader');
  await reader.goto(`${BASE}/desk.html?actor=reader`, { waitUntil: 'networkidle' });
  await waitTestid(reader, 'actor-switch');
  check('C 读者身份生效', await reader.getByTestId('actor-switch').inputValue() === 'reader');
  check('C 读者视图无交班卡片', await reader.getByTestId('handover-item-ho1').count() === 0);
  await assertAbsentEverywhere(reader, SECRET_C, 'C 读者编辑台页面');
  await reader.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(reader, SECRET_C, 'C 读者编辑台打印');
  await reader.emulateMedia({ media: 'screen' });

  const rpub = await ctx.newPage();
  attach(rpub, 'C-public');
  await rpub.goto(`${BASE}/public.html`, { waitUntil: 'networkidle' });
  await waitTestid(rpub, 'published');
  await assertAbsentEverywhere(rpub, SECRET_C, 'C 公开阅读区');
  await rpub.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(rpub, SECRET_C, 'C 公开阅读区打印');
  await rpub.close();

  // 接班人在领取前同样看不到
  const succ = await ctx.newPage();
  attach(succ, 'C-succ');
  await succ.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(succ, 'accept-handover-ho1');
  check('C 未领取卡片存在但无校对框', await succ.getByTestId('proof-draft-ho1').count() === 0);
  await assertAbsentEverywhere(succ, SECRET_C, 'C 接班人领取前页面');
  await succ.emulateMedia({ media: 'print' });
  await assertAbsentEverywhere(succ, SECRET_C, 'C 接班人领取前打印');
  await succ.emulateMedia({ media: 'screen' });

  // 领取并打开后可以继续校对（授权正向检查）
  await succ.getByTestId('accept-handover-ho1').click();
  await succ.getByTestId('open-handover-ho1').click();
  const pf = await waitTestid(succ, 'proof-draft-ho1');
  check('C 领取打开后接班人可读到原稿', (await pf.inputValue()).includes(SECRET_C));
  await ctx.close();
  await editor.close();
}

// ============================================================
// 场景 D：发布人员正常退回并填写原因，接班人能看到退回原因
// ============================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  attach(page, 'D');
  const SECRET_D = 'SECRET-RETURN-正常退回稿-2k9w';
  const RET_REASON = 'PUBLISHER-RETURN-REASON-请补充现场护栏数据';

  await page.goto(`${BASE}/desk.html?actor=editor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'draft');
  await page.getByTestId('draft').fill(`<p>北岭步道开放</p><p>${SECRET_D}</p>`);
  await page.getByTestId('create-handover').click();
  await waitTestid(page, 'handover-item-ho1');

  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'accept-handover-ho1');
  await page.getByTestId('accept-handover-ho1').click();
  await waitTestid(page, 'open-handover-ho1');
  await page.getByTestId('open-handover-ho1').click();
  await waitTestid(page, 'proof-draft-ho1');
  await page.getByTestId('submit-review-ho1').click();
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="delivered"]', { timeout: 8000 });

  await page.goto(`${BASE}/desk.html?actor=publisher`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'return-reason-input-sub1');
  check('D 发布台可见送审稿正文', (await textOf(page, 'review-draft-sub1')).includes(SECRET_D));
  await page.getByTestId('return-reason-input-sub1').fill(RET_REASON);
  await page.getByTestId('return-submission-sub1').click();
  await page.waitForSelector('[data-testid="submission-status-sub1"][data-status="returned"]', { timeout: 5000 });
  check('D 发布人员退回原因留痕', (await textOf(page, 'return-reason-sub1')).includes(RET_REASON));

  await page.goto(`${BASE}/entry.html?actor=successor`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'return-reason-sub1');
  check('D 接班人重开看到退回原因', (await textOf(page, 'return-reason-sub1')).includes(RET_REASON));
  check('D 接班人视图不渲染送审正文留档', await (async () => {
    const outer = await page.evaluate(() => document.documentElement.outerHTML);
    return !outer.includes(SECRET_D);
  })());
  await ctx.close();
}

// ============================================================
// 场景 E：数据层 API 级不变量（持久化、授权快照、重置）
// ============================================================
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  attach(page, 'E');
  await page.goto(`${BASE}/desk.html`, { waitUntil: 'networkidle' });
  await waitTestid(page, 'actor-switch');
  const api = await page.evaluate(() => {
    const D = globalThis.BulletinDesk;
    const out = {};
    out.hasApi = !!D && !!D.store;
    D.store.reset();
    const r1 = D.store.createHandover({ draftHtml: '<p>API-SECRET-xyz</p>' }, 'editor');
    out.hoId = r1.handover.id;
    // 未接受就尝试送审
    out.submitBeforeAccept = D.store.submitReview(r1.handover.id, {}, 'successor').code;
    D.store.acceptHandover(r1.handover.id, 'successor');
    D.store.openHandover(r1.handover.id, 'successor');
    const r2 = D.store.submitReview(r1.handover.id, {}, 'successor');
    out.subId = r2.submission.id;
    out.phaseAtSend = r2.submission.phase;
    out.authValid = r2.submission.authSnapshot.valid === true;
    // 立即撤回，再手动推进投递
    D.store.withdrawHandover(r1.handover.id, { reason: 'API 撤回' }, 'editor');
    const d = D.store.deliverSubmission(r2.submission.id);
    out.finalPhase = d.submission.phase;
    out.reasonCode = d.submission.reasonCode;
    // 撤权后再送
    out.resubmitCode = D.store.submitReview(r1.handover.id, {}, 'successor').code;
    out.submissionCount = D.store.state.handovers[0].submissions.length;
    // 公开说明不改正文
    const before = D.store.state.published.html;
    D.store.publishNotice('API-NOTICE', 'editor');
    out.publishedUnchanged = D.store.state.published.html === before;
    out.noticeCount = D.store.state.notices.length;
    // 持久化键存在且可重载
    out.persisted = !!localStorage.getItem('field-bulletin-desk-v1');
    return out;
  });
  check('E window.BulletinDesk API 可用', api.hasApi);
  check('E 未接受不能送审', api.submitBeforeAccept === 'NOT_ACCEPTED', api.submitBeforeAccept);
  check('E 送审初始 phase=sending 且授权快照有效', api.phaseAtSend === 'sending' && api.authValid);
  check('E 撤回后投递判为 returned', api.finalPhase === 'returned', api.finalPhase);
  check('E 原因码为撤权前未送达', api.reasonCode === 'REVOKED_BEFORE_DELIVERY', api.reasonCode);
  check('E 撤权后再送返回 AUTH_REVOKED', api.resubmitCode === 'AUTH_REVOKED', api.resubmitCode);
  check('E 拒绝未产生新送审单', api.submissionCount === 1, String(api.submissionCount));
  check('E 发布公开说明不改变已生效正文', api.publishedUnchanged);
  check('E 公开说明计数为 1', api.noticeCount === 1);
  check('E 状态已持久化到 localStorage', api.persisted);
  await ctx.close();
}

await browser.close();

console.log('\n==== 页面错误收集 ====');
if (pageErrors.length) {
  for (const e of pageErrors) console.log(e);
  check('浏览器无 JS 错误/console.error', false, `${pageErrors.length} 条`);
} else {
  check('浏览器无 JS 错误/console.error', true);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n总计 ${results.length} 项检查，失败 ${failed.length} 项。`);
if (failed.length) {
  writeFileSync('/workspace/verify/result.json', JSON.stringify(results, null, 2));
  process.exit(1);
}
writeFileSync('/workspace/verify/result.json', JSON.stringify(results, null, 2));
