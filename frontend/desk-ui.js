// desk-ui.js
// 受控交班控制台渲染层。所有业务判断都在 desk-store.js；
// 本模块只负责按“当前身份”渲染该身份有权看到的内容。
// 关键安全性质：无权看到的原稿/校对稿根本不会创建对应 DOM 节点
// （textarea 的内容走 value 属性，不进入序列化 HTML），
// 因此页面文本、outerHTML 与打印结果都不会泄露校对内容。

import { renderBulletin } from './bulletin.js';
import {
  store,
  ACTORS,
  ACTOR_KEY,
  HANDOVER_STATUS,
  SUBMISSION_PHASE,
  fmtTime,
} from './desk-store.js';

const HO_STATUS_LABEL = {
  [HANDOVER_STATUS.PENDING]: '未领取',
  [HANDOVER_STATUS.ACCEPTED]: '已接受 · 校对中',
  [HANDOVER_STATUS.WITHDRAWN]: '已撤回',
};

const SUB_STATUS_LABEL = {
  [SUBMISSION_PHASE.SENDING]: '投递中 · 回执未到',
  [SUBMISSION_PHASE.DELIVERED]: '已送达 · 待受理',
  [SUBMISSION_PHASE.ACCEPTED]: '已受理',
  [SUBMISSION_PHASE.RETURNED]: '已退回',
};

function h(tag, options = {}, children) {
  const node = document.createElement(tag);
  const {
    class: cls,
    className,
    testid,
    id,
    for: htmlFor,
    attrs,
    dataset,
    text,
    html,
    value,
    ...rest
  } = options || {};
  if (id) node.id = id;
  if (cls || className) node.className = cls || className;
  if (testid) node.setAttribute('data-testid', testid);
  if (htmlFor) node.setAttribute('for', htmlFor);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  }
  if (dataset) {
    for (const [k, v] of Object.entries(dataset)) node.dataset[k] = v;
  }
  if (text !== undefined) node.textContent = String(text);
  if (value !== undefined) node.value = value;
  for (const [k, v] of Object.entries(rest)) {
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      try {
        node[k] = v;
      } catch {
        /* 某些只读属性忽略 */
      }
    }
  }
  if (children !== undefined && children !== null) {
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
  if (html !== undefined) renderBulletin(node, html);
  return node;
}

function showFeedback(el, message) {
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

function clearFeedback(el) {
  if (!el) return;
  el.textContent = '';
  el.hidden = true;
}

// 动作可能触发整卡重渲染，失败提示必须写回“当前文档中”的同名节点，
// 不能持有渲染前的旧节点引用。
function flashTestid(testid, message) {
  const el = document.querySelector(`[data-testid="${testid}"]`);
  if (el) {
    el.textContent = message;
    el.hidden = false;
    return true;
  }
  return false;
}

function resolveActor(defaultActor) {
  try {
    const fromUrl = new URLSearchParams(globalThis.location?.search || '').get('actor');
    if (fromUrl && ACTORS[fromUrl]) return fromUrl;
  } catch {
    /* ignore */
  }
  try {
    const stored = globalThis.localStorage?.getItem(ACTOR_KEY);
    if (stored && ACTORS[stored]) return stored;
  } catch {
    /* ignore */
  }
  return ACTORS[defaultActor] ? defaultActor : 'editor';
}

export function mountPublicReader(root) {
  if (!root) return;
  root.classList.add('public-page');

  const article = h('article', {
    id: 'published',
    testid: 'published',
    class: 'bulletin-body public-article',
    attrs: { 'aria-label': '已发布简报' },
  });
  const noticesBox = h('div', { id: 'notices', testid: 'notices', class: 'notice-list' });

  const page = h('div', { class: 'public-shell' }, [
    h('header', { class: 'public-header' }, [
      h('div', { class: 'public-brand' }, [
        h('span', { class: 'brand-mark', text: '简' }),
        h('div', {}, [
          h('h1', { text: '现场简报 · 公开阅读区' }),
          h('p', { class: 'brand-sub', text: '这里只展示已经发布生效的简报正文与公开说明' }),
        ]),
      ]),
      h('nav', { class: 'topnav', attrs: { 'aria-label': '页面导航' } }, [
        h('a', { href: '/', text: '返回工作台' }),
        h('a', { href: 'desk.html', text: '编辑台' }),
        h('a', { href: 'entry.html', text: '接班人入口' }),
      ]),
    ]),
    h('main', { class: 'public-main' }, [
      h('section', { class: 'panel public-panel', attrs: { 'aria-labelledby': 'public-title' } }, [
        h('div', { class: 'panel-head' }, [
          h('h2', { id: 'public-title', text: '已发布简报正文' }),
          h('span', { class: 'hint', testid: 'public-hint', text: '仅显示已生效版本' }),
        ]),
        article,
      ]),
      h('section', { class: 'panel notice-panel', attrs: { 'aria-label': '公开说明' } }, [
        h('h2', { text: '公开说明' }),
        noticesBox,
      ]),
    ]),
    h('footer', { class: 'public-footer', text: '现场简报编辑台 · 受控交班与发布留痕' }),
  ]);
  root.replaceChildren(page);

  function renderNotices() {
    noticesBox.replaceChildren();
    const notices = store.state.notices;
    if (!notices.length) {
      noticesBox.append(h('p', { class: 'muted', testid: 'notices-empty', text: '暂无公开说明。' }));
      return;
    }
    for (const n of notices) {
      const body = h('div', { class: 'notice-body bulletin-body', testid: `notice-body-${n.id}` });
      renderBulletin(body, n.body);
      noticesBox.append(
        h('article', { class: 'notice-item', testid: `notice-item-${n.id}`, dataset: { noticeId: n.id } }, [
          h('header', { class: 'notice-head' }, [
            h('span', { class: 'notice-code', text: `公开说明 ${n.code}` }),
            h('time', { text: fmtTime(n.at) }),
          ]),
          body,
        ]),
      );
    }
  }

  function render() {
    renderBulletin(article, store.state.published.html);
    renderNotices();
  }
  store.subscribe(render);
  render();
  return { render };
}

// ---------- 送审记录卡片（接班人/编辑/发布台共用） ----------

function renderSubmissionItem(sub, hh, viewer) {
  const verdict = store.verdictFor(sub, hh);
  const item = h('article', {
    class: `submission-item phase-${sub.phase}`,
    testid: `submission-item-${sub.id}`,
    id: `submission-item-${sub.id}`,
    dataset: { status: sub.phase, submissionId: sub.id, handoverId: hh.id },
  });

  item.append(
    h('header', { class: 'sub-head' }, [
      h('span', { class: 'sub-code', text: `${hh.code} · 送审单 ${sub.code}` }),
      h('span', {
        class: `badge badge-sub badge-sub-${sub.phase}`,
        testid: `submission-status-${sub.id}`,
        dataset: { status: sub.phase },
        text: SUB_STATUS_LABEL[sub.phase] || sub.phase,
      }),
    ]),
    h('p', { class: 'sub-time', text: `发起时间：${fmtTime(sub.submittedAt)}` }),
  );

  if (sub.deliveredAt) {
    item.append(h('p', { class: 'sub-time', testid: `delivered-at-${sub.id}`, text: `送达时间：${fmtTime(sub.deliveredAt)}` }));
  }

  item.append(
    h('div', {
      class: `verdict verdict-${verdict.tone}`,
      testid: `submission-verdict-${sub.id}`,
      attrs: { role: 'status' },
    }, [
      h('p', { class: 'verdict-title', text: verdict.title }),
      h('p', { class: 'verdict-detail', text: verdict.detail }),
    ]),
  );

  if (sub.phase === SUBMISSION_PHASE.ACCEPTED) {
    item.append(
      h('p', { class: 'receipt-line', testid: `receipt-${sub.id}` }, [
        h('strong', { text: `受理回执 ${sub.receiptNo}` }),
        h('span', { class: 'hint', text: ` · 回执时间 ${fmtTime(sub.receiptAt)}` }),
      ]),
    );
  }

  if (sub.phase === SUBMISSION_PHASE.RETURNED && sub.returnReason) {
    item.append(
      h('p', { class: 'return-reason', testid: `return-reason-${sub.id}` }, [
        h('strong', { text: '退回原因：' }),
        document.createTextNode(sub.returnReason),
      ]),
    );
  }

  if (viewer === 'successor' && sub.phase === SUBMISSION_PHASE.SENDING) {
    item.append(
      h('div', { class: 'btn-row' }, [
        h('button', {
          type: 'button',
          class: 'btn btn-small',
          testid: `advance-delivery-${sub.id}`,
          text: '立即完成投递（模拟送达）',
          onclick: () => {
            const r = store.deliverSubmission(sub.id);
            if (!r.ok) console.warn(r.message);
          },
        }),
      ]),
    );
  }

  if (viewer === 'publisher') {
    const feedback = h('p', {
      class: 'error-text',
      testid: `publisher-feedback-${sub.id}`,
      attrs: { role: 'alert' },
      hidden: true,
    });
    if (sub.phase === SUBMISSION_PHASE.SENDING) {
      item.append(
        h('div', { class: 'btn-row' }, [
          h('button', {
            type: 'button',
            class: 'btn btn-small',
            testid: `advance-delivery-${sub.id}`,
            text: '推进投递到达',
            onclick: () => store.deliverSubmission(sub.id),
          }),
        ]),
      );
    } else if (sub.phase === SUBMISSION_PHASE.DELIVERED) {
      const reasonInput = h('input', {
        class: 'text-input',
        testid: `return-reason-input-${sub.id}`,
        type: 'text',
        placeholder: '退回原因（可选，默认给出原因）',
        attrs: { 'aria-label': `退回 ${sub.code} 的原因` },
      });
      item.append(
        h('div', { class: 'review-draft-wrap' }, [
          h('p', { class: 'field-label', text: '送审校对稿（发布台可见）' }),
          h('div', {
            class: 'bulletin-body review-draft',
            testid: `review-draft-${sub.id}`,
          }),
        ]),
        h('div', { class: 'return-row' }, [
          reasonInput,
          h('button', {
            type: 'button',
            class: 'btn btn-danger',
            testid: `return-submission-${sub.id}`,
            text: '退回',
            onclick: () => {
              const r = store.returnSubmission(sub.id, reasonInput.value, 'publisher');
              if (!r.ok) flashTestid(`publisher-feedback-${sub.id}`, r.message);
            },
          }),
          h('button', {
            type: 'button',
            class: 'btn btn-primary',
            testid: `accept-submission-${sub.id}`,
            text: '受理并开具回执',
            onclick: () => {
              const r = store.acceptSubmission(sub.id, 'publisher');
              if (!r.ok) flashTestid(`publisher-feedback-${sub.id}`, r.message);
            },
          }),
        ]),
        feedback,
      );
      renderBulletin(item.querySelector(`[data-testid="review-draft-${sub.id}"]`), sub.contentHtml);
    } else if (sub.phase === SUBMISSION_PHASE.ACCEPTED) {
      const draft = h('div', { class: 'bulletin-body review-draft', testid: `review-draft-${sub.id}` });
      renderBulletin(draft, sub.contentHtml);
      item.append(h('div', { class: 'review-draft-wrap' }, [
        h('p', { class: 'field-label', text: '已受理送审稿（留档）' }),
        draft,
      ]));
    } else if (sub.phase === SUBMISSION_PHASE.RETURNED) {
      const draft = h('div', { class: 'bulletin-body review-draft', testid: `review-draft-${sub.id}` });
      renderBulletin(draft, sub.contentHtml);
      item.append(h('div', { class: 'review-draft-wrap' }, [
        h('p', { class: 'field-label', text: '退回稿（留档）' }),
        draft,
      ]), feedback);
    }
  }

  return item;
}

// ---------- 交班单卡片 ----------

function renderHandoverCard(hho, viewer, toast) {
  const card = h('article', {
    class: `handover-card status-${hho.status}`,
    testid: `handover-item-${hho.id}`,
    id: `handover-item-${hho.id}`,
    dataset: { status: hho.status, handoverId: hho.id },
  });

  card.append(
    h('header', { class: 'ho-head' }, [
      h('div', { class: 'ho-title-line' }, [
        h('span', { class: 'ho-code', testid: `handover-code-${hho.id}`, text: hho.code }),
        h('span', { class: 'ho-title', text: hho.title }),
      ]),
      h('span', {
        class: `badge badge-ho badge-ho-${hho.status}`,
        testid: `handover-status-${hho.id}`,
        dataset: { status: hho.status },
        text: HO_STATUS_LABEL[hho.status] || hho.status,
      }),
    ]),
    h('dl', { class: 'ho-meta', testid: `handover-meta-${hho.id}` }, [
      h('dt', { text: '交班对象' }), h('dd', { text: ACTORS[hho.assigneeId]?.name || hho.assigneeId }),
      h('dt', { text: '发起时间' }), h('dd', { text: fmtTime(hho.createdAt) }),
      h('dt', { text: '领取时间' }), h('dd', { text: hho.acceptedAt ? fmtTime(hho.acceptedAt) : '—' }),
      h('dt', { text: '打开校对' }), h('dd', { text: hho.openedAt ? `${fmtTime(hho.openedAt)}（第 ${hho.openCount} 次）` : '尚未打开' }),
      h('dt', { text: '撤回时间' }), h('dd', { text: hho.withdrawnAt ? fmtTime(hho.withdrawnAt) : '—' }),
    ]),
  );

  if (hho.note) card.append(h('p', { class: 'ho-note', text: `交班备注：${hho.note}` }));
  if (hho.status === HANDOVER_STATUS.WITHDRAWN && hho.withdrawReason) {
    card.append(h('p', { class: 'withdraw-reason', testid: `withdraw-reason-text-${hho.id}` }, [
      h('strong', { text: '撤回原因：' }),
      document.createTextNode(hho.withdrawReason),
    ]));
  }

  const feedback = h('p', {
    class: 'error-text',
    testid: `handover-feedback-${hho.id}`,
    attrs: { role: 'alert' },
    hidden: true,
  });

  if (viewer === 'editor') {
    if (hho.status !== HANDOVER_STATUS.WITHDRAWN) {
      const reasonInput = h('input', {
        class: 'text-input',
        testid: `withdraw-reason-${hho.id}`,
        type: 'text',
        placeholder: '撤回原因（可选；留空使用默认说明）',
        attrs: { 'aria-label': `撤回 ${hho.code} 的原因` },
      });
      card.append(
        h('div', { class: 'withdraw-row no-print' }, [
          reasonInput,
          h('button', {
            type: 'button',
            class: 'btn btn-danger',
            testid: `withdraw-handover-${hho.id}`,
            text: '撤回交班',
            onclick: () => {
              const r = store.withdrawHandover(hho.id, { reason: reasonInput.value }, 'editor');
              if (!r.ok) {
                flashTestid(`handover-feedback-${hho.id}`, r.message);
                return;
              }
              toast(`交班单 ${hho.code} 已撤回，接班人授权终止`);
            },
          }),
        ]),
        feedback,
      );
    } else {
      card.append(
        h('p', { class: 'locked-note', testid: `handover-withdrawn-note-${hho.id}`, text: '交班已撤回：接班人的校对与送审授权已终止；该单的历史流转与已受理结果仍保留可查。' }),
      );
    }
  }

  if (viewer === 'successor') {
    if (hho.status === HANDOVER_STATUS.PENDING) {
      card.append(
        h('div', { class: 'action-row' }, [
          h('button', {
            type: 'button',
            class: 'btn btn-primary',
            testid: `accept-handover-${hho.id}`,
            text: '接受交班（领取）',
            onclick: () => {
              const r = store.acceptHandover(hho.id, 'successor');
              if (!r.ok) {
                flashTestid(`handover-feedback-${hho.id}`, r.message);
                return;
              }
              toast(`已接受交班单 ${hho.code}，请打开校对台`);
            },
          }),
          h('span', { class: 'hint', text: '未领取前，交班原稿不会展示给接班人或任何读者。' }),
        ]),
        feedback,
      );
    } else if (hho.status === HANDOVER_STATUS.ACCEPTED && !hho.openedAt) {
      card.append(
        h('div', { class: 'action-row' }, [
          h('button', {
            type: 'button',
            class: 'btn btn-primary',
            testid: `open-handover-${hho.id}`,
            text: '打开交班校对台',
            onclick: () => {
              const r = store.openHandover(hho.id, 'successor');
              if (!r.ok) {
                flashTestid(`handover-feedback-${hho.id}`, r.message);
                return;
              }
              toast(`已打开 ${hho.code}，可以继续校对`);
            },
          }),
          h('span', { class: 'hint', text: '打开一次后，即可继续校对这份现场简报。' }),
        ]),
        feedback,
      );
    } else if (hho.status === HANDOVER_STATUS.ACCEPTED && hho.openedAt) {
      const proofValue = store.readableProof(hho, 'successor') ?? hho.draftHtml;
      const proofTa = h('textarea', {
        id: `proof-draft-${hho.id}`,
        testid: `proof-draft-${hho.id}`,
        class: 'draft-editor proof-editor',
        rows: 10,
        spellcheck: false,
        value: proofValue,
        attrs: { 'aria-label': `交班单 ${hho.code} 的校对稿` },
      });
      card.append(
        h('div', { class: 'proof-panel', testid: `proof-panel-${hho.id}` }, [
          h('label', { class: 'field-label', for: `proof-draft-${hho.id}`, text: `校对稿 —— 交班单 ${hho.code}（原稿快照 + 你的校对修改）` }),
          proofTa,
          h('div', { class: 'btn-row' }, [
            h('button', {
              type: 'button',
              class: 'btn',
              testid: `save-proof-${hho.id}`,
              text: '保存校对',
              onclick: () => {
                const r = store.saveProof(hho.id, proofTa.value, 'successor');
                if (!r.ok) {
                  flashTestid(`handover-feedback-${hho.id}`, r.message);
                  return;
                }
                toast('校对修改已保存');
              },
            }),
            h('button', {
              type: 'button',
              class: 'btn btn-primary',
              testid: `submit-review-${hho.id}`,
              text: '送审 · 提交发布人员',
              onclick: () => {
                const r = store.submitReview(hho.id, { html: proofTa.value }, 'successor');
                if (!r.ok) {
                  flashTestid(`handover-feedback-${hho.id}`, r.message);
                  toast('送审被拒绝', 'error');
                  return;
                }
                toast(`送审单 ${r.submission.code} 已发起，正在投递，等待回执`);
              },
            }),
          ]),
          h('p', {
            class: 'hint',
            testid: `proof-saved-at-${hho.id}`,
            text: hho.proof?.updatedAt ? `校对稿上次保存：${fmtTime(hho.proof.updatedAt)}` : '尚未保存校对修改（送审将使用当前编辑内容）',
          }),
          feedback,
        ]),
      );
    } else if (hho.status === HANDOVER_STATUS.WITHDRAWN) {
      const denied = h('p', {
        class: 'denial-box',
        testid: `submit-denied-${hho.id}`,
        attrs: { role: 'alert' },
        hidden: true,
      });
      card.append(
        h('div', { class: 'locked-panel', testid: `locked-panel-${hho.id}` }, [
          h('p', { class: 'locked-note', text: '交班已撤回，校对稿与校对入口已锁定；下方保留该单全部送审记录与核查结论。' }),
          h('div', { class: 'action-row' }, [
            h('button', {
              type: 'button',
              class: 'btn btn-warn',
              testid: `submit-review-${hho.id}`,
              text: '尝试用原交班资格再次送审',
              onclick: () => {
                const r = store.submitReview(hho.id, {}, 'successor');
                if (!r.ok) {
                  // 动作会触发重渲染，直接写回当前文档中的专用拒绝提示节点
                  flashTestid(`submit-denied-${hho.id}`, r.message);
                  toast('原资格已失效，再次送审被拒绝', 'error');
                }
              },
            }),
            h('span', { class: 'hint', text: '可查历史受理结果，不等于仍可凭原资格另送稿件。' }),
          ]),
          denied,
          feedback,
        ]),
      );
    }
  }

  // 送审记录列表（各身份都能看到与自己相关的状态；正文仅发布台渲染）
  if (hho.submissions.length) {
    const list = h('div', { class: 'submission-list', testid: `submission-list-${hho.id}`, attrs: { 'aria-label': `交班单 ${hho.code} 的送审记录` } });
    for (const sub of hho.submissions) list.append(renderSubmissionItem(sub, hho, viewer));
    card.append(list);
  } else if (viewer === 'successor') {
    card.append(h('p', { class: 'muted sub-empty', testid: `submission-empty-${hho.id}`, text: '暂无送审记录。' }));
  }

  return card;
}

// ---------- 控制台挂载 ----------

export function mountConsole(root, options = {}) {
  if (!root) return;
  root.classList.add('desk-console');
  let actor = resolveActor(options.defaultActor || 'editor');

  const toastEl = h('div', { id: 'toast', testid: 'toast', class: 'toast', attrs: { role: 'status', 'aria-live': 'polite' } });
  let toastTimer = null;
  function toast(message, kind = 'info') {
    toastEl.textContent = message;
    toastEl.className = `toast show toast-${kind}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.className = 'toast';
    }, 3200);
  }

  // 公开阅读区节点
  const publishedArticle = h('article', {
    id: 'published',
    testid: 'published',
    class: 'bulletin-body',
    attrs: { 'aria-label': '已发布简报' },
  });
  const noticesBox = h('div', { id: 'notices', testid: 'notices', class: 'notice-list' });

  // 编辑面板静态控件
  const draftEl = h('textarea', {
    id: 'draft',
    testid: 'draft',
    class: 'draft-editor',
    rows: 9,
    spellcheck: false,
    value: store.state.draft.html,
    attrs: { 'aria-label': '简报原稿' },
  });
  const draftStatus = h('span', { id: 'draft-status', testid: 'draft-status', class: 'hint', text: `原稿最近保存：${fmtTime(store.state.draft.updatedAt)}` });
  const noteEl = h('input', { id: 'handover-note', testid: 'handover-note', class: 'text-input', type: 'text', maxlength: 200, placeholder: '例如：请重点核对石桥护栏与步道开放时间' });
  const createError = h('p', { id: 'create-handover-error', testid: 'create-handover-error', class: 'error-text', attrs: { role: 'alert' }, hidden: true });
  const noticeEl = h('textarea', { id: 'notice-body', testid: 'notice-body', class: 'draft-editor', rows: 3, placeholder: '例如：因班次调整，今日现场简报以已发布版本为准。' });
  const noticeError = h('p', { id: 'notice-error', testid: 'notice-error', class: 'error-text', attrs: { role: 'alert' }, hidden: true });
  const editorHandovers = h('div', { id: 'editor-handovers', testid: 'editor-handovers', class: 'handover-list' });
  const auditBox = h('ul', { id: 'audit-events', testid: 'audit-events', class: 'event-list' });
  const successorHandovers = h('div', { id: 'successor-handovers', testid: 'successor-handovers', class: 'handover-list' });
  const publisherInbox = h('div', { id: 'publisher-inbox', testid: 'publisher-inbox', class: 'inbox-list' });

  const actorSelect = h('select', {
    id: 'actor-switch',
    testid: 'actor-switch',
    class: 'actor-select',
    attrs: { 'aria-label': '切换当前身份' },
  }, Object.values(ACTORS).map((a) => h('option', { value: a.id, text: `${a.name}（${a.role}）` })));
  actorSelect.value = actor;
  actorSelect.addEventListener('change', () => {
    actor = actorSelect.value;
    store.setActor(actor);
    try {
      globalThis.history?.replaceState(null, '', `?actor=${encodeURIComponent(actor)}`);
    } catch {
      /* ignore */
    }
    render();
    toast(`已切换身份：${ACTORS[actor].name}`);
  });

  const editorPanel = h('section', {
    id: 'panel-editor',
    class: 'panel role-panel',
    dataset: { role: 'editor' },
    attrs: { 'aria-labelledby': 'editor-title' },
  }, [
    h('h2', { id: 'editor-title', text: '原编辑工作台' }),
    h('div', { class: 'card' }, [
      h('label', { class: 'field-label', for: 'draft', text: '简报原稿（HTML 片段；仅允许 P / EM / STRONG / BR 标签，其余标签会被剥离）' }),
      draftEl,
      h('div', { class: 'btn-row' }, [
        h('button', { id: 'save', testid: 'save-draft', type: 'button', class: 'btn', text: '保存原稿', onclick: () => {
          const r = store.saveDraft(draftEl.value, 'editor');
          if (r.ok) {
            draftStatus.textContent = `原稿已保存：${fmtTime(Date.now())}`;
            toast('简报原稿已保存');
          }
        } }),
        h('button', { id: 'publish-body', testid: 'publish-body', type: 'button', class: 'btn btn-primary', text: '发布为已生效正文', onclick: () => {
          if (!draftEl.value.trim()) {
            showFeedback(createError, '简报正文不能为空，不能发布。');
            return;
          }
          clearFeedback(createError);
          const r = store.publishBody(draftEl.value, 'editor');
          if (r.ok) {
            draftStatus.textContent = `已发布第 ${r.published.version} 版：${fmtTime(r.published.updatedAt)}`;
            toast('已发布为新的已生效正文，公开阅读区已更新');
          }
        } }),
        draftStatus,
      ]),
    ]),
    h('div', { class: 'card' }, [
      h('h3', { text: '发起受控交班' }),
      h('p', { class: 'hint', text: '系统会把当前原稿快照交给接班人。交班单在接班人领取前保持“未领取”：接班人页面、公众页面与打印结果都不会出现原稿内容。' }),
      h('label', { class: 'field-label', for: 'handover-note', text: '交班备注（可选）' }),
      noteEl,
      h('div', { class: 'btn-row' }, [
        h('span', { class: 'assign-to' }, [document.createTextNode('交班对象：'), h('strong', { text: '接班人（下一班校对）' })]),
        h('button', { id: 'create-handover', testid: 'create-handover', type: 'button', class: 'btn btn-primary', text: '发起受控交班', onclick: () => {
          const r = store.createHandover({ draftHtml: draftEl.value, note: noteEl.value }, 'editor');
          if (!r.ok) {
            showFeedback(createError, r.message);
            return;
          }
          clearFeedback(createError);
          noteEl.value = '';
          toast(`交班单 ${r.handover.code} 已发起，状态：未领取`);
        } }),
      ]),
      createError,
    ]),
    h('div', { class: 'card' }, [
      h('h3', {}, [document.createTextNode('我的交班单 '), h('span', { id: 'editor-handover-count', testid: 'editor-handover-count', class: 'count' })]),
      editorHandovers,
    ]),
    h('div', { class: 'card' }, [
      h('h3', { text: '发布一条新的公开说明' }),
      h('p', { class: 'hint' }, [
        document.createTextNode('公开说明会进入公开阅读区的“公开说明”栏，但'),
        h('strong', { text: '不会' }),
        document.createTextNode('改变已生效的简报正文。若本次没有新的发布决定，公开阅读区仍只显示最近一次生效的正文。'),
      ]),
      h('label', { class: 'field-label', for: 'notice-body', text: '公开说明内容' }),
      noticeEl,
      h('div', { class: 'btn-row' }, [
        h('button', { id: 'publish-notice', testid: 'publish-notice', type: 'button', class: 'btn btn-primary', text: '发布公开说明', onclick: () => {
          const r = store.publishNotice(noticeEl.value, 'editor');
          if (!r.ok) {
            showFeedback(noticeError, r.message);
            return;
          }
          clearFeedback(noticeError);
          noticeEl.value = '';
          toast('公开说明已发布；已生效正文保持不变');
        } }),
      ]),
      noticeError,
    ]),
    h('div', { class: 'card' }, [
      h('h3', { text: '流转与审计记录' }),
      auditBox,
    ]),
  ]);

  const successorPanel = h('section', {
    id: 'panel-successor',
    class: 'panel role-panel',
    dataset: { role: 'successor' },
    attrs: { 'aria-labelledby': 'successor-title' },
  }, [
    h('h2', { id: 'successor-title', text: '接班人办事入口' }),
    h('p', { class: 'hint entry-hint', testid: 'successor-entry-hint', text: '这里是你领取交班、打开校对稿、按授权送审以及核查回执/退回原因的办事入口。重新打开本页即可看到最新流转结果。' }),
    successorHandovers,
  ]);

  const publisherPanel = h('section', {
    id: 'panel-publisher',
    class: 'panel role-panel',
    dataset: { role: 'publisher' },
    attrs: { 'aria-labelledby': 'publisher-title' },
  }, [
    h('h2', { id: 'publisher-title', text: '发布台 · 送审受理' }),
    h('p', { class: 'hint', text: '发布人员在此查看送达的送审稿：可受理并开具回执，或填写原因退回。撤回后才到达的投递会被系统按撤权退回。' }),
    publisherInbox,
  ]);

  const readerPanel = h('section', {
    id: 'panel-reader',
    class: 'panel role-panel',
    dataset: { role: 'reader' },
    attrs: { 'aria-labelledby': 'reader-title' },
  }, [
    h('h2', { id: 'reader-title', text: '公众读者' }),
    h('p', { class: 'reader-note', testid: 'reader-note', text: '你正在以公众读者身份浏览。上方公开阅读区只展示已经发布生效的简报正文与公开说明；未领取的交班、编辑稿、校对稿与送审内容都不会出现在本页面，也不会出现在打印结果中。' }),
  ]);

  const shell = h('div', { class: 'console-shell' }, [
    h('header', { class: 'topbar no-print' }, [
      h('div', { class: 'brand' }, [
        h('span', { class: 'brand-mark', text: '简' }),
        h('div', { class: 'brand-text' }, [
          h('h1', { text: options.entryMode ? '接班人办事入口 · 现场简报' : '现场简报编辑台' }),
          h('p', { class: 'brand-sub', text: '受控交班 · 继续校对 · 授权送审 · 发布留痕' }),
        ]),
      ]),
      h('nav', { class: 'topnav', attrs: { 'aria-label': '页面导航' } }, [
        h('a', { href: '/', text: '返回工作台' }),
        h('a', { href: 'desk.html', testid: 'nav-desk', text: '编辑台' }),
        h('a', { href: 'entry.html', testid: 'nav-entry', text: '接班人入口' }),
        h('a', { href: 'public.html', testid: 'nav-public', text: '公开阅读区' }),
      ]),
      h('label', { class: 'actor-switch' }, [
        h('span', { class: 'actor-switch-label', text: '当前身份' }),
        actorSelect,
      ]),
    ]),
    h('main', { class: 'layout' }, [
      h('section', {
        id: 'public-reading',
        class: 'panel public-panel',
        attrs: { 'aria-labelledby': 'public-title' },
      }, [
        h('div', { class: 'panel-head' }, [
          h('h2', { id: 'public-title', text: '公开阅读区' }),
          h('span', { class: 'hint', testid: 'public-hint', text: '仅显示已发布生效的正文；公开说明见下方' }),
        ]),
        publishedArticle,
        h('section', { class: 'notice-section', attrs: { 'aria-label': '公开说明' } }, [
          h('h3', { class: 'notices-title', text: '公开说明' }),
          noticesBox,
        ]),
      ]),
      h('div', { id: 'role-panels' }, [editorPanel, successorPanel, publisherPanel, readerPanel]),
    ]),
    toastEl,
  ]);

  root.replaceChildren(shell);

  // ---------- 渲染 ----------
  function renderPublic() {
    renderBulletin(publishedArticle, store.state.published.html);
    noticesBox.replaceChildren();
    if (!store.state.notices.length) {
      noticesBox.append(h('p', { class: 'muted', testid: 'notices-empty', text: '暂无公开说明。' }));
      return;
    }
    for (const n of store.state.notices) {
      const body = h('div', { class: 'notice-body bulletin-body', testid: `notice-body-${n.id}` });
      renderBulletin(body, n.body);
      noticesBox.append(
        h('article', { class: 'notice-item', testid: `notice-item-${n.id}`, dataset: { noticeId: n.id } }, [
          h('header', { class: 'notice-head' }, [
            h('span', { class: 'notice-code', text: `公开说明 ${n.code}` }),
            h('time', { text: fmtTime(n.at) }),
          ]),
          body,
        ]),
      );
    }
  }

  function renderAudit() {
    auditBox.replaceChildren();
    if (!store.state.events.length) {
      auditBox.append(h('p', { class: 'muted', text: '暂无流转记录。' }));
      return;
    }
    for (const ev of store.state.events.slice(0, 40)) {
      auditBox.append(h('li', { class: 'event-item', testid: `event-${ev.id}`, dataset: { type: ev.type } }, [
        h('time', { text: fmtTime(ev.at) }),
        h('span', { class: `ev-actor ev-actor-${ev.actor}`, text: ACTORS[ev.actor]?.short || (ev.actor === 'system' ? '系统' : ev.actor) }),
        h('span', { class: 'ev-msg', text: ev.message }),
      ]));
    }
    auditBox.classList.add('event-list');
  }

  function renderEditor() {
    const list = editorHandovers;
    list.replaceChildren();
    const hos = store.handoversForActor('editor');
    document.getElementById('editor-handover-count').textContent = `（${hos.length}）`;
    if (!hos.length) {
      list.append(h('p', { class: 'muted', testid: 'editor-handovers-empty', text: '还没有交班单。在上方发起第一份受控交班。' }));
    }
    for (const hho of hos) list.append(renderHandoverCard(hho, 'editor', toast));
    renderAudit();
  }

  function renderSuccessor() {
    const list = successorHandovers;
    list.replaceChildren();
    const hos = store.handoversForActor('successor');
    if (!hos.length) {
      list.append(h('p', { class: 'muted', testid: 'successor-handovers-empty', text: '目前没有交给你的交班单。' }));
      return;
    }
    for (const hho of hos) list.append(renderHandoverCard(hho, 'successor', toast));
  }

  function renderPublisher() {
    const box = publisherInbox;
    box.replaceChildren();
    const items = store.inboxForPublisher();
    if (!items.length) {
      box.append(h('p', { class: 'muted', testid: 'publisher-inbox-empty', text: '发布台收件箱为空：接班人送审后，这里会出现送审单。' }));
      return;
    }
    for (const { h: hho, sub } of items) {
      box.append(renderSubmissionItem(sub, hho, 'publisher'));
    }
  }

  function render() {
    root.dataset.actor = actor;
    if (actorSelect.value !== actor) actorSelect.value = actor;
    renderPublic();
    editorPanel.hidden = actor !== 'editor';
    successorPanel.hidden = actor !== 'successor';
    publisherPanel.hidden = actor !== 'publisher';
    readerPanel.hidden = actor !== 'reader';
    // 只保留当前身份的动态卡片在 DOM 中：切换身份后清空其它面板的列表，
    // 避免旧身份视图里的交班/送审节点残留（也保证测试选择器唯一、越权内容不落 DOM）。
    if (actor !== 'editor') {
      editorHandovers.replaceChildren();
      auditBox.replaceChildren();
    }
    if (actor !== 'successor') successorHandovers.replaceChildren();
    if (actor !== 'publisher') publisherInbox.replaceChildren();
    if (actor === 'editor') renderEditor();
    else if (actor === 'successor') renderSuccessor();
    else if (actor === 'publisher') renderPublisher();
  }

  store.subscribe(() => render());
  render();

  return { render, toast, getActor: () => actor };
}
