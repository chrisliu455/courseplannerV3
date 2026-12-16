/**
 * ui/views/ge-recommend.js — 空堂推薦通識課
 *
 * 列出「每一節都落在這學期空堂」的通識課，還缺的向度／一般通識排前面，按「加入」就排進這個學期。
 * 哪些課符合、怎麼排序由 engine/schedule.js 的 freeGeSections()、geNeeds() 決定，這裡只管畫面。
 * 加入時直接選好那一班並設好通識標籤，之後跟一般課程一樣可以換班、換標籤、移走。
 */

import { store } from '../store.js';
import { $, esc, num, toast } from '../dom.js';
import { SEMESTERS } from '../../rulesets/index.js';
import { OFFERINGS } from '../../offerings/index.js';
import { freeGeSections, geNeeds, slotsOf, sortSlots } from '../../engine/index.js';

/** 哪些學期有推薦按鈕。目前開課資料只到 115-2，先開大二下；要開放其他學期在這裡加 id */
export const GE_SEMESTERS = new Set(['y2s2']);

const KINDS = [1, 2, 3, 4, 'general'];
const KIND_LABEL = { 1: '向度一', 2: '向度二', 3: '向度三', 4: '向度四', general: '一般通識' };
const tagOf = (kind) => (kind === 'general' ? 'tag.ge-general' : `tag.ge-core-${kind}`);

export function openGeRecommend(semId) {
  const sem = SEMESTERS.find((s) => s.id === semId);
  const term = store.termKeyOf(semId);
  const locked = store.isSemesterLocked(semId);
  const { plan, ruleset } = store;

  const busy = [];
  const untimed = []; // 這學期還不知道上課時間的課：它們佔的節次沒辦法算進去
  for (const c of plan.courses.filter((x) => x.semester === semId)) {
    const section = store.sectionOf(c);
    const slots = slotsOf(section);
    if (slots.length) busy.push(...slots);
    else if (!section) untimed.push(c.name);
  }
  const needs = geNeeds(plan.courses, ruleset);
  const list = freeGeSections(OFFERINGS, term, { busy, exclude: plan.courses.map((c) => c.name), needs });
  let filter = 'all';

  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal ge-modal" role="dialog" aria-modal="true" aria-label="空堂推薦通識課">
      <h3>空堂推薦通識課</h3>
      <p class="sub">${esc(sem ? sem.year + sem.term : '')} · ${esc(term || '—')} · 不會衝堂的通識課 ${list.length} 班${
    needs.length ? `<br>還缺：${esc(needs.map((k) => KIND_LABEL[k]).join('、'))}（排在前面）` : ''
  }</p>
      ${locked ? '<div class="notice">這個學期已鎖定，只能查看，不能加入課程。</div>' : ''}
      ${untimed.length ? `<div class="notice">${esc(untimed.join('、'))} 還沒選班，時間沒有算進去，推薦的課可能會跟它們衝堂。</div>` : ''}
      <div class="ge-filter" id="geFilter" role="group" aria-label="篩選類別">
        ${['all', ...KINDS]
          .map((k) => {
            const n = k === 'all' ? list.length : list.filter((s) => s.kind === k).length;
            return `<button type="button" data-kind="${k}" aria-pressed="${k === filter}">${k === 'all' ? '全部' : KIND_LABEL[k]} ${n}</button>`;
          })
          .join('')}
      </div>
      <div id="geList"></div>
      <p class="sub ge-foot">修課對象（例：*1、*7）與備註照校務系統原樣列出，能不能選以選課系統為準。</p>
      <div class="modal-actions">
        <span class="spacer"></span>
        <button class="btn-ghost btn-small" id="geClose" type="button">關閉</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  function rowHTML(s) {
    const rooms = [...new Set(s.meetings.map((m) => m.room).filter(Boolean))].join('、');
    const facts = [sortSlots(slotsOf(s)).join(' '), `${num(s.credit)} 學分`, rooms, `人限 ${s.sizeLimit ?? '—'}`, s.object ? `對象 ${s.object}` : ''];
    const blocked = store.prereqHintOf({ name: s.name, semester: semId, section: s.no });
    return `
      <div class="sec-row ge-row">
        <span class="sec-main">
          <span class="sec-title"><span class="mono">${esc(s.no)}</span>　${esc(s.name)}　${esc(s.teachers.join('、'))}</span>
          <span class="sec-facts">${esc(facts.filter(Boolean).join(' · '))}</span>
          ${s.remarks ? `<span class="sec-limit">${esc(s.remarks)}</span>` : ''}
        </span>
        <span class="sec-flags">
          <span class="sec-tag${s.needed ? ' need' : ''}">${s.needed ? '還缺・' : ''}${KIND_LABEL[s.kind]}</span>
          ${s.offeredInEnglish ? '<span class="sec-tag">英語授課</span>' : ''}
          ${s.reference ? `<span class="sec-tag ref">參考 ${esc(s.sourceTerm)}</span>` : ''}
          ${blocked ? `<span class="sec-tag bad" title="${esc(blocked.text)}">擋修條件不符</span>` : ''}
          ${locked ? '' : `<button class="ge-add" data-add="${esc(s.no)}" type="button" aria-label="加入 ${esc(s.name)}">加入</button>`}
        </span>
      </div>`;
  }

  function renderList() {
    const shown = filter === 'all' ? list : list.filter((s) => String(s.kind) === filter);
    $('#geList', overlay).innerHTML = shown.length
      ? shown.map(rowHTML).join('')
      : `<p class="empty-note">${list.length ? '這一類沒有符合空堂的課。' : '找不到符合空堂的通識課。'}</p>`;
    overlay.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === filter)));
  }
  renderList();

  /* ── 事件 ── */
  const onKey = (e) => e.key === 'Escape' && close();
  function close() {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) return close(); // 點視窗外面的灰色區域
    const kind = e.target.closest('[data-kind]');
    if (kind) {
      filter = kind.dataset.kind;
      return renderList();
    }
    const add = e.target.closest('[data-add]');
    if (!add) return;
    const s = list.find((x) => x.no === add.dataset.add);
    const tag = store.ruleset.tags.some((t) => t.id === tagOf(s.kind)) ? tagOf(s.kind) : null;
    store.addCourses([{ name: s.name, credit: s.credit, tag, semester: semId, section: s.no }]);
    toast(`已加入 ${s.name}（${sortSlots(slotsOf(s)).join(' ')}）`);
    close();
  });
  $('#geClose', overlay).addEventListener('click', close);
}
