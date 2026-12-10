// desk-store.js
// 现场简报编辑台 —— 受控交班本地数据层。
// 纯浏览器 ESM：状态持久化在 localStorage，所有授权判断与状态流转都集中在这里，
// 页面渲染层只负责按当前身份取数，不自行决定能否看到原稿。
//
// 核心约束：
// 1. 公开阅读区只渲染 state.published（已生效正文），公开说明不改变它。
// 2. 未领取（pending）的交班单不含任何可渲染给接班人/读者的原稿内容。
// 3. 接班人只有在交班单 accepted 且已打开（openedAt）且未被撤回时，才能读到校对稿。
// 4. 送审记录保存发起时刻的授权快照；投递到达时按当时交班状态判定：
//    - 撤回前已受理：历史结果永久有效，可查；
//    - 撤回后才尝试到达：未真正送达，记录退回原因。
// 5. 交班撤回后，原资格立即失效，任何再次送审都被拒绝且不产生新送审单。

export const STORAGE_KEY = 'field-bulletin-desk-v1';
export const ACTOR_KEY = 'field-bulletin-actor';
export const LEGACY_DRAFT_KEY = 'field-bulletin';

export const DEFAULT_BULLETIN_HTML = '<p>北岭步道开放</p>';

export const ACTORS = Object.freeze({
  editor: { id: 'editor', name: '原编辑', role: '当班编辑 · 原稿持有人', short: '原编辑' },
  successor: { id: 'successor', name: '接班人', role: '下一班校对人', short: '接班人' },
  publisher: { id: 'publisher', name: '发布人员', role: '发布台 · 受理送审', short: '发布人员' },
  reader: { id: 'reader', name: '公众读者', role: '公开阅读区访客', short: '公众读者' },
});

export const HANDOVER_STATUS = Object.freeze({
  PENDING: 'pending', // 已发起，接班人尚未领取（未领取）
  ACCEPTED: 'accepted', // 接班人已接受/领取，授权校对中
  WITHDRAWN: 'withdrawn', // 原编辑已撤回，授权终止（终态）
});

export const SUBMISSION_PHASE = Object.freeze({
  SENDING: 'sending', // 送审已发起，投递中，受理回执未到
  DELIVERED: 'delivered', // 已真正送达发布台，等待受理
  ACCEPTED: 'accepted', // 发布人员已受理（回执已开）
  RETURNED: 'returned', // 已退回（含撤权后未送达），带退回原因
});

// 投递延迟：给“回执迟到 / 撤回抢先”的时序留出可操作窗口；
// 页面上同时提供“立即完成投递”，便于确定性演练与自动化测试。
export const DELIVERY_DELAY_MS = 1200;

export const REASON_CODE = Object.freeze({
  PUBLISHER_RETURN: 'PUBLISHER_RETURN',
  REVOKED_BEFORE_DELIVERY: 'REVOKED_BEFORE_DELIVERY',
  WITHDRAWN_BEFORE_REVIEW: 'WITHDRAWN_BEFORE_REVIEW',
});

export function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function readLegacyDraft() {
  try {
    const v = globalThis.localStorage?.getItem(LEGACY_DRAFT_KEY);
    return typeof v === 'string' && v.trim() ? v : DEFAULT_BULLETIN_HTML;
  } catch {
    return DEFAULT_BULLETIN_HTML;
  }
}

export function createInitialState(now = Date.now()) {
  const html = readLegacyDraft();
  return {
    version: 1,
    seq: { handover: 0, submission: 0, receipt: 0, notice: 0, event: 0 },
    // 已生效、可对公众展示的简报正文（唯一的公开正文来源）
    published: { html, updatedAt: now, version: 1, by: 'editor' },
    // 原编辑正在编辑的原稿
    draft: { html, updatedAt: now },
    // 公开说明（公告），与已发布正文严格分离
    notices: [],
    handovers: [],
    events: [],
  };
}

function loadState() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.handovers)) {
      return createInitialState();
    }
    // 轻量兜底，保证旧/缺字段数据也能跑
    parsed.seq = { handover: 0, submission: 0, receipt: 0, notice: 0, event: 0, ...(parsed.seq || {}) };
    parsed.published = parsed.published || { html: DEFAULT_BULLETIN_HTML, updatedAt: Date.now(), version: 1, by: 'editor' };
    parsed.draft = parsed.draft || { html: parsed.published.html, updatedAt: Date.now() };
    parsed.notices = Array.isArray(parsed.notices) ? parsed.notices : [];
    parsed.events = Array.isArray(parsed.events) ? parsed.events : [];
    return parsed;
  } catch {
    return createInitialState();
  }
}

function persistState(state) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    // 存储不可用时仍允许当前页面内流转
    console.warn('[bulletin-desk] 状态持久化失败', err);
  }
}

export function resolveInitialActor(search = globalThis.location?.search || '') {
  const params = new URLSearchParams(search);
  const fromUrl = params.get('actor');
  if (fromUrl && ACTORS[fromUrl]) return fromUrl;
  try {
    const stored = globalThis.localStorage?.getItem(ACTOR_KEY);
    if (stored && ACTORS[stored]) return stored;
  } catch {
    /* ignore */
  }
  return 'editor';
}

export class DeskStore {
  constructor() {
    this.state = loadState();
    this.listeners = new Set();
    this.deliveryTimers = new Map(); // submissionId -> timeout
    this._onStorage = (event) => {
      if (event.key !== STORAGE_KEY) return;
      this.state = loadState();
      this._emit('storage');
    };
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('storage', this._onStorage);
    }
    // 页面重载/重新打开入口后，恢复仍在投递中的送审单定时器，
    // 使“重新打开办事入口核查结果”能看到投递推进（重复定时器由状态闸门幂等处理）。
    for (const h of this.state.handovers) {
      for (const sub of h.submissions) {
        if (sub.phase === SUBMISSION_PHASE.SENDING) this._scheduleDelivery(sub.id);
      }
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(reason) {
    for (const fn of this.listeners) {
      try {
        fn(this.state, reason);
      } catch (err) {
        console.error('[bulletin-desk] 渲染订阅者异常', err);
      }
    }
  }

  // 每次动作都从 localStorage 重新取最新状态，保证多标签页/多页面交替操作时不覆盖
  _refresh() {
    this.state = loadState();
    return this.state;
  }

  _commit(reason) {
    persistState(this.state);
    this._emit(reason);
  }

  _event(state, { actor, type, message, handoverId = null, submissionId = null }) {
    state.seq.event += 1;
    state.events.unshift({
      id: `ev${state.seq.event}`,
      at: Date.now(),
      actor: actor || 'system',
      type,
      message,
      handoverId,
      submissionId,
    });
    if (state.events.length > 120) state.events.length = 120;
  }

  _fail(code, message, extra = {}) {
    return { ok: false, code, message, ...extra };
  }

  _ok(data = {}) {
    return { ok: true, ...data };
  }

  getActor() {
    return resolveInitialActor();
  }

  setActor(actorId) {
    if (!ACTORS[actorId]) return this._fail('UNKNOWN_ACTOR', `未知身份：${actorId}`);
    try {
      globalThis.localStorage?.setItem(ACTOR_KEY, actorId);
    } catch {
      /* ignore */
    }
    return this._ok({ actor: actorId });
  }

  reset() {
    for (const timer of this.deliveryTimers.values()) clearTimeout(timer);
    this.deliveryTimers.clear();
    this.state = createInitialState();
    try {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
      globalThis.localStorage?.removeItem(ACTOR_KEY);
      globalThis.localStorage?.removeItem(LEGACY_DRAFT_KEY);
    } catch {
      /* ignore */
    }
    this._commit('reset');
    return this._ok();
  }

  // ---------- 原稿 / 已发布正文 ----------

  saveDraft(html, actor = 'editor') {
    const s = this._refresh();
    s.draft.html = String(html ?? '');
    s.draft.updatedAt = Date.now();
    try {
      globalThis.localStorage?.setItem(LEGACY_DRAFT_KEY, s.draft.html);
    } catch {
      /* ignore */
    }
    this._event(s, { actor, type: 'draft_saved', message: '原编辑保存了简报原稿。' });
    this._commit('draft-saved');
    return this._ok({ draft: s.draft });
  }

  publishBody(html, actor = 'editor') {
    const s = this._refresh();
    const content = String(html ?? '');
    s.draft.html = content;
    s.draft.updatedAt = Date.now();
    s.published = { html: content, updatedAt: Date.now(), version: s.published.version + 1, by: actor };
    try {
      globalThis.localStorage?.setItem(LEGACY_DRAFT_KEY, content);
    } catch {
      /* ignore */
    }
    this._event(s, {
      actor,
      type: 'body_published',
      message: `发布了第 ${s.published.version} 版已生效简报正文。`,
    });
    this._commit('body-published');
    return this._ok({ published: s.published });
  }

  publishNotice(body, actor = 'editor') {
    const content = String(body ?? '').trim();
    if (!content) return this._fail('EMPTY_NOTICE', '公开说明内容不能为空。');
    const s = this._refresh();
    s.seq.notice += 1;
    const notice = {
      id: `notice${s.seq.notice}`,
      code: `GG-${String(s.seq.notice).padStart(3, '0')}`,
      at: Date.now(),
      by: actor,
      body: content,
    };
    s.notices.unshift(notice);
    // 关键：发布公开说明绝不触碰 s.published —— 没有新的发布决定时，公开正文保持已生效版本。
    this._event(s, { actor, type: 'notice_published', message: `发布公开说明 ${notice.code}（不改变已生效正文）。` });
    this._commit('notice-published');
    return this._ok({ notice });
  }

  // ---------- 交班单 ----------

  createHandover({ draftHtml, note = '', assigneeId = 'successor' } = {}, actor = 'editor') {
    if (actor !== 'editor') {
      return this._fail('FORBIDDEN', '只有原编辑可以发起受控交班。');
    }
    if (!ACTORS[assigneeId] || assigneeId === 'editor' || assigneeId === 'reader') {
      return this._fail('BAD_ASSIGNEE', '交班对象必须是接班人。');
    }
    const s = this._refresh();
    const html = typeof draftHtml === 'string' && draftHtml.trim() ? draftHtml : s.draft.html;
    s.draft.html = html;
    s.draft.updatedAt = Date.now();
    s.seq.handover += 1;
    const n = s.seq.handover;
    const now = Date.now();
    const handover = {
      id: `ho${n}`,
      code: `JB-${String(n).padStart(3, '0')}`,
      title: '现场简报交班核对',
      note: String(note || '').trim(),
      createdBy: 'editor',
      assigneeId,
      status: HANDOVER_STATUS.PENDING,
      createdAt: now,
      acceptedAt: null,
      openedAt: null,
      openCount: 0,
      withdrawnAt: null,
      withdrawReason: '',
      // 交班瞬间的原稿快照：未领取前不向接班人/读者渲染
      draftHtml: html,
      draftSnapshotAt: now,
      // 接班人校对稿（接受并打开后才有）
      proof: null,
      submissions: [],
      history: [{ at: now, actor, type: 'created', message: '原编辑发起受控交班，等待接班人领取。' }],
    };
    s.handovers.unshift(handover);
    this._event(s, {
      actor,
      type: 'handover_created',
      handoverId: handover.id,
      message: `发起交班单 ${handover.code}，交给${ACTORS[assigneeId].name}，状态：未领取。`,
    });
    this._commit('handover-created');
    return this._ok({ handover });
  }

  _findHandover(s, id) {
    return s.handovers.find((h) => h.id === id) || null;
  }

  acceptHandover(id, actor = 'successor') {
    const s = this._refresh();
    const h = this._findHandover(s, id);
    if (!h) return this._fail('NOT_FOUND', '交班单不存在。');
    if (actor !== h.assigneeId) return this._fail('FORBIDDEN', '这份交班没有交给当前身份。');
    if (h.status === HANDOVER_STATUS.WITHDRAWN) {
      return this._fail('WITHDRAWN', `交班单 ${h.code} 已被原编辑撤回，不能领取。`);
    }
    if (h.status === HANDOVER_STATUS.PENDING) {
      h.status = HANDOVER_STATUS.ACCEPTED;
      h.acceptedAt = Date.now();
      h.history.push({ at: h.acceptedAt, actor, type: 'accepted', message: '接班人领取并接受交班，获得该份现场简报的校对授权。' });
      this._event(s, { actor, type: 'handover_accepted', handoverId: h.id, message: `接班人接受交班单 ${h.code}。` });
      this._commit('handover-accepted');
    }
    return this._ok({ handover: h });
  }

  openHandover(id, actor = 'successor') {
    const s = this._refresh();
    const h = this._findHandover(s, id);
    if (!h) return this._fail('NOT_FOUND', '交班单不存在。');
    if (actor !== h.assigneeId) return this._fail('FORBIDDEN', '无权打开这份交班的编辑稿。');
    if (h.status === HANDOVER_STATUS.PENDING) {
      return this._fail('NOT_ACCEPTED', '请先领取/接受交班，再打开校对台。');
    }
    if (h.status === HANDOVER_STATUS.WITHDRAWN) {
      return this._fail('WITHDRAWN', `交班单 ${h.code} 已撤回，校对授权已终止。`);
    }
    const firstOpen = !h.openedAt;
    h.openedAt = Date.now();
    h.openCount += 1;
    h.history.push({
      at: h.openedAt,
      actor,
      type: 'opened',
      message: firstOpen ? '接班人首次打开交班校对台，可继续校对该份现场简报。' : `接班人第 ${h.openCount} 次打开交班校对台。`,
    });
    this._event(s, {
      actor,
      type: 'handover_opened',
      handoverId: h.id,
      message: `${firstOpen ? '首次打开' : '重新打开'}交班单 ${h.code} 的校对稿。`,
    });
    this._commit('handover-opened');
    return this._ok({ handover: h });
  }

  saveProof(id, html, actor = 'successor') {
    const s = this._refresh();
    const h = this._findHandover(s, id);
    if (!h) return this._fail('NOT_FOUND', '交班单不存在。');
    if (actor !== h.assigneeId) return this._fail('FORBIDDEN', '无权校对这份交班稿。');
    if (h.status !== HANDOVER_STATUS.ACCEPTED) {
      return this._fail('AUTH_REVOKED', `交班单 ${h.code} 已撤回，不能继续校对。`);
    }
    if (!h.openedAt) return this._fail('NOT_OPENED', '请先打开交班校对台。');
    h.proof = { html: String(html ?? ''), updatedAt: Date.now(), by: actor };
    h.history.push({ at: h.proof.updatedAt, actor, type: 'proof_saved', message: '接班人保存了校对修改。' });
    this._event(s, { actor, type: 'proof_saved', handoverId: h.id, message: `接班人保存了 ${h.code} 的校对稿。` });
    this._commit('proof-saved');
    return this._ok({ proof: h.proof });
  }

  withdrawHandover(id, { reason = '' } = {}, actor = 'editor') {
    const s = this._refresh();
    const h = this._findHandover(s, id);
    if (!h) return this._fail('NOT_FOUND', '交班单不存在。');
    if (actor !== h.createdBy) return this._fail('FORBIDDEN', '只有发起交班的原编辑可以撤回。');
    if (h.status === HANDOVER_STATUS.WITHDRAWN) return this._ok({ handover: h, alreadyWithdrawn: true });

    const now = Date.now();
    h.status = HANDOVER_STATUS.WITHDRAWN;
    h.withdrawnAt = now;
    h.withdrawReason = String(reason || '').trim() || '原编辑撤回交班，接班人的校对与送审授权自即时起终止。';
    h.history.push({ at: now, actor, type: 'withdrawn', message: `原编辑撤回交班：${h.withdrawReason}` });
    this._event(s, { actor, type: 'handover_withdrawn', handoverId: h.id, message: `原编辑撤回交班单 ${h.code}。` });

    // 撤回时刻对在途送审单做确定性处置：
    // - sending（尚未真正送达）：保留定时器，投递完成时按“撤权后到达”判退；
    // - delivered（已到发布台但尚未受理）：授权已失效，立即退回并记录原因；
    // - accepted（撤回前已受理）：历史结果不动，永久可查。
    for (const sub of h.submissions) {
      if (sub.phase === SUBMISSION_PHASE.DELIVERED) {
        sub.phase = SUBMISSION_PHASE.RETURNED;
        sub.returnedAt = now;
        sub.reasonCode = REASON_CODE.WITHDRAWN_BEFORE_REVIEW;
        sub.returnReason = `交班已于 ${fmtTime(now)} 被原编辑撤回，送审授权终止；稿件虽已到达发布台，但尚未受理，按撤权退回。`;
        h.history.push({ at: now, actor: 'system', type: 'submission_returned', submissionId: sub.id, message: `送审单 ${sub.code} 因交班撤回被退回。` });
        this._event(s, { actor: 'system', type: 'submission_returned', handoverId: h.id, submissionId: sub.id, message: `送审单 ${sub.code} 因撤权退回：${sub.returnReason}` });
      }
    }
    this._commit('handover-withdrawn');
    return this._ok({ handover: h });
  }

  // ---------- 送审 / 投递 / 受理 / 退回 ----------

  _scheduleDelivery(submissionId) {
    if (typeof setTimeout !== 'function') return;
    const existing = this.deliveryTimers.get(submissionId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.deliveryTimers.delete(submissionId);
      this.deliverSubmission(submissionId, { automatic: true });
    }, DELIVERY_DELAY_MS);
    this.deliveryTimers.set(submissionId, timer);
  }

  submitReview(id, { html = null } = {}, actor = 'successor') {
    const s = this._refresh();
    const h = this._findHandover(s, id);
    if (!h) return this._fail('NOT_FOUND', '交班单不存在。');
    if (actor !== h.assigneeId) return this._fail('FORBIDDEN', '只有被交班的接班人可以按授权送审。');

    // 授权闸门：撤回后任何送审（包括“用历史资格再送一份”）一律拒绝，且不建新单
    if (h.status === HANDOVER_STATUS.PENDING) {
      return this._fail('NOT_ACCEPTED', '交班尚未被接受，没有送审授权。');
    }
    if (h.status === HANDOVER_STATUS.WITHDRAWN) {
      const message = `交班单 ${h.code} 已于 ${fmtTime(h.withdrawnAt)} 被原编辑撤回，接班人授权已终止。可以查看此前已受理的历史结果，但不能凭原资格再次送审。`;
      this._event(s, {
        actor,
        type: 'submit_denied',
        handoverId: h.id,
        message: `接班人尝试借原资格再次送审 ${h.code}，被拒绝：授权已撤回。`,
      });
      this._commit('submit-denied');
      return this._fail('AUTH_REVOKED', message);
    }
    if (!h.openedAt) return this._fail('NOT_OPENED', '请先打开交班校对台再送审。');

    const content = typeof html === 'string' && html !== null
      ? html
      : (h.proof?.html || h.draftHtml);

    s.seq.submission += 1;
    const n = s.seq.submission;
    const now = Date.now();
    const sub = {
      id: `sub${n}`,
      code: `SL-${String(n).padStart(3, '0')}`,
      handoverId: h.id,
      handoverCode: h.code,
      submittedBy: actor,
      submittedAt: now,
      contentHtml: content,
      phase: SUBMISSION_PHASE.SENDING,
      deliveredAt: null,
      acceptedAt: null,
      receiptNo: null,
      receiptAt: null,
      returnedAt: null,
      returnReason: '',
      reasonCode: null,
      // 发起时刻的授权快照：用于事后判定“当时是否按授权送达”
      authSnapshot: {
        handoverStatusAtSend: h.status,
        withdrawnAtAtSend: h.withdrawnAt || null,
        assignee: h.assigneeId,
        valid: h.status === HANDOVER_STATUS.ACCEPTED,
      },
      attempts: [{ at: now, kind: 'submit', detail: '接班人按交班授权发起送审，稿件进入投递队列。' }],
    };
    h.submissions.push(sub);
    h.history.push({ at: now, actor, type: 'submission_submitted', submissionId: sub.id, message: `接班人将校对稿送发布人员（送审单 ${sub.code}），等待投递与回执。` });
    this._event(s, { actor, type: 'submission_submitted', handoverId: h.id, submissionId: sub.id, message: `送审单 ${sub.code} 已发起，投递中（回执未到）。` });
    this._commit('submission-submitted');
    this._scheduleDelivery(sub.id);
    return this._ok({ submission: sub });
  }

  deliverSubmission(submissionId, { automatic = false } = {}) {
    const s = this._refresh();
    let target = null;
    let targetHandover = null;
    for (const h of s.handovers) {
      const sub = h.submissions.find((x) => x.id === submissionId);
      if (sub) {
        target = sub;
        targetHandover = h;
        break;
      }
    }
    if (!target) return this._fail('NOT_FOUND', '送审单不存在。');
    if (target.phase !== SUBMISSION_PHASE.SENDING) return this._ok({ submission: target, skipped: true });

    const now = Date.now();
    if (targetHandover.status === HANDOVER_STATUS.WITHDRAWN) {
      // 关键时序分支：撤回之后才尝试到达 —— 此前没有真正送达，按撤权退回并留原因
      target.phase = SUBMISSION_PHASE.RETURNED;
      target.returnedAt = now;
      target.reasonCode = REASON_CODE.REVOKED_BEFORE_DELIVERY;
      target.returnReason = `交班单 ${targetHandover.code} 已于 ${fmtTime(targetHandover.withdrawnAt)} 被原编辑撤回，送审授权终止；本次投递在撤权之后才尝试到达，此前未真正送达发布台，故退回。`;
      target.attempts.push({ at: now, kind: 'delivery_blocked', detail: '投递到达时检测到交班已撤回，投递未被受理。' });
      targetHandover.history.push({ at: now, actor: 'system', type: 'submission_returned', submissionId: target.id, message: `送审单 ${target.code} 撤权后才到达，未送达，退回。` });
      this._event(s, { actor: 'system', type: 'submission_returned', handoverId: targetHandover.id, submissionId: target.id, message: `送审单 ${target.code} 撤权后尝试到达，未真正送达，已记录退回原因。` });
    } else {
      target.phase = SUBMISSION_PHASE.DELIVERED;
      target.deliveredAt = now;
      target.attempts.push({ at: now, kind: 'delivered', detail: automatic ? '投递完成，稿件已到达发布台。' : '手动确认送达，稿件已到达发布台。' });
      targetHandover.history.push({ at: now, actor: 'system', type: 'submission_delivered', submissionId: target.id, message: `送审单 ${target.code} 已送达发布台，等待受理。` });
      this._event(s, { actor: 'system', type: 'submission_delivered', handoverId: targetHandover.id, submissionId: target.id, message: `送审单 ${target.code} 已送达发布台。` });
    }
    const timer = this.deliveryTimers.get(submissionId);
    if (timer) {
      clearTimeout(timer);
      this.deliveryTimers.delete(submissionId);
    }
    this._commit('submission-delivered');
    return this._ok({ submission: target });
  }

  acceptSubmission(submissionId, actor = 'publisher') {
    const s = this._refresh();
    const { sub, h } = this._findSubmission(s, submissionId);
    if (!sub) return this._fail('NOT_FOUND', '送审单不存在。');
    if (sub.phase === SUBMISSION_PHASE.ACCEPTED) return this._ok({ submission: sub, alreadyAccepted: true });
    if (sub.phase === SUBMISSION_PHASE.RETURNED) {
      return this._fail('RETURNED', `送审单 ${sub.code} 已退回，不能受理。`);
    }
    if (sub.phase === SUBMISSION_PHASE.SENDING) {
      return this._fail('NOT_DELIVERED', '稿件尚在投递中，未到达发布台，不能受理。');
    }
    if (h.status === HANDOVER_STATUS.WITHDRAWN) {
      // 防御：已送达但撤回先于受理的情况已在 withdraw 中退回；这里再守一道
      sub.phase = SUBMISSION_PHASE.RETURNED;
      sub.returnedAt = Date.now();
      sub.reasonCode = REASON_CODE.WITHDRAWN_BEFORE_REVIEW;
      sub.returnReason = `受理时交班已撤回，授权失效，退回。`;
      this._commit('submission-returned');
      return this._fail('AUTH_REVOKED', '交班已撤回，发布人员不能受理该送审。');
    }

    const now = Date.now();
    s.seq.receipt += 1;
    sub.phase = SUBMISSION_PHASE.ACCEPTED;
    sub.acceptedAt = now;
    sub.receiptNo = `HZ-${String(s.seq.receipt).padStart(3, '0')}`;
    sub.receiptAt = now;
    sub.attempts.push({ at: now, kind: 'accepted', detail: `发布人员受理并开具回执 ${sub.receiptNo}。` });
    h.history.push({ at: now, actor, type: 'submission_accepted', submissionId: sub.id, message: `发布人员受理送审单 ${sub.code}，回执 ${sub.receiptNo}。` });
    this._event(s, { actor, type: 'submission_accepted', handoverId: h.id, submissionId: sub.id, message: `发布人员受理 ${sub.code}，回执 ${sub.receiptNo}。` });
    this._commit('submission-accepted');
    return this._ok({ submission: sub });
  }

  returnSubmission(submissionId, reason = '', actor = 'publisher') {
    const s = this._refresh();
    const { sub, h } = this._findSubmission(s, submissionId);
    if (!sub) return this._fail('NOT_FOUND', '送审单不存在。');
    if (sub.phase === SUBMISSION_PHASE.ACCEPTED) return this._fail('ACCEPTED', '该送审已受理并开具回执，不能退回。');
    if (sub.phase === SUBMISSION_PHASE.RETURNED) return this._ok({ submission: sub, alreadyReturned: true });
    if (sub.phase === SUBMISSION_PHASE.SENDING) {
      return this._fail('NOT_DELIVERED', '稿件尚未送达，发布台无法执行退回；投递到达后按授权状态处理。');
    }
    const now = Date.now();
    sub.phase = SUBMISSION_PHASE.RETURNED;
    sub.returnedAt = now;
    sub.reasonCode = REASON_CODE.PUBLISHER_RETURN;
    sub.returnReason = String(reason || '').trim() || '校对稿信息不完整，请补充现场核对数据后重新送审。';
    sub.attempts.push({ at: now, kind: 'returned', detail: `发布人员退回：${sub.returnReason}` });
    h.history.push({ at: now, actor, type: 'submission_returned', submissionId: sub.id, message: `发布人员退回送审单 ${sub.code}：${sub.returnReason}` });
    this._event(s, { actor, type: 'submission_returned', handoverId: h.id, submissionId: sub.id, message: `发布人员退回 ${sub.code}。` });
    this._commit('submission-returned');
    return this._ok({ submission: sub });
  }

  _findSubmission(s, submissionId) {
    for (const h of s.handovers) {
      const sub = h.submissions.find((x) => x.id === submissionId);
      if (sub) return { sub, h };
    }
    return { sub: null, h: null };
  }

  // ---------- 读模型（访问控制集中在此，UI 只渲染返回的内容） ----------

  handoversForActor(actorId) {
    const s = this.state;
    if (actorId === 'editor') return s.handovers.slice();
    if (actorId === 'successor') return s.handovers.filter((h) => h.assigneeId === 'successor');
    if (actorId === 'publisher') return s.handovers.slice();
    return []; // reader 不接触任何交班对象
  }

  inboxForPublisher() {
    const items = [];
    for (const h of this.state.handovers) {
      for (const sub of h.submissions) items.push({ h, sub });
    }
    // 最新发起的在前
    return items.sort((a, b) => b.sub.submittedAt - a.sub.submittedAt);
  }

  // 接班人在当前身份下允许看到的交班原稿/校对稿内容；不满足条件返回 null。
  readableProof(h, actorId) {
    if (actorId !== h.assigneeId) return null;
    if (h.status !== HANDOVER_STATUS.ACCEPTED) return null; // 未领取 / 已撤回都不可见
    if (!h.openedAt) return null; // 必须打开过一次
    return h.proof?.html ?? h.draftHtml;
  }

  // 给接班人的核查结论（只含状态/回执/原因，不含正文）
  verdictFor(sub, h) {
    if (sub.phase === SUBMISSION_PHASE.ACCEPTED) {
      const order = h.withdrawnAt && sub.acceptedAt && sub.acceptedAt < h.withdrawnAt
        ? `发布人员已于 ${fmtTime(sub.acceptedAt)} 受理（回执编号 ${sub.receiptNo}），受理早于原编辑 ${fmtTime(h.withdrawnAt)} 的撤回；受理结果作为历史记录仍然有效，可继续查询回执。`
        : `发布人员已于 ${fmtTime(sub.acceptedAt)} 受理，回执编号 ${sub.receiptNo}。`;
      return {
        tone: 'accepted',
        title: '核查结论：送审已被受理',
        detail: order,
      };
    }
    if (sub.phase === SUBMISSION_PHASE.RETURNED) {
      if (sub.reasonCode === REASON_CODE.REVOKED_BEFORE_DELIVERY) {
        return {
          tone: 'returned-revoked',
          title: '核查结论：撤权后才尝试到达，此前未真正送达',
          detail: `投递到达时刻 ${fmtTime(sub.returnedAt)} 晚于撤回时刻 ${fmtTime(h.withdrawnAt)}；该稿未获准进入发布台，具体退回原因见下方。`,
        };
      }
      if (sub.reasonCode === REASON_CODE.WITHDRAWN_BEFORE_REVIEW) {
        return {
          tone: 'returned-revoked',
          title: '核查结论：已送达，但撤回先于受理',
          detail: `稿件虽已到达发布台，原编辑撤回（${fmtTime(h.withdrawnAt)}）先于发布人员受理，授权失效；退回原因见下方。`,
        };
      }
      return {
        tone: 'returned',
        title: '核查结论：送审已退回',
        detail: `发布人员已于 ${fmtTime(sub.returnedAt)} 作出退回决定，退回原因见下方。`,
      };
    }
    if (sub.phase === SUBMISSION_PHASE.DELIVERED) {
      return {
        tone: 'delivered',
        title: '核查结论：已送达发布台，尚未受理',
        detail: `送达时间 ${fmtTime(sub.deliveredAt)}；受理回执尚未到达。`,
      };
    }
    return {
      tone: 'sending',
      title: '核查结论：送审投递中，回执未到',
      detail: `发起时间 ${fmtTime(sub.submittedAt)}；请稍后重新打开办事入口查看受理或退回结果。`,
    };
  }
}

export const store = new DeskStore();

// 便于自动化/控制台直接驱动与核查
if (typeof globalThis !== 'undefined') {
  globalThis.BulletinDesk = {
    store,
    ACTORS,
    HANDOVER_STATUS,
    SUBMISSION_PHASE,
    REASON_CODE,
    DELIVERY_DELAY_MS,
    fmtTime,
  };
}
