import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  termOf,
  sourcesFor,
  findSection,
  sectionCandidates,
  searchOfferings,
  slotsOf,
  findConflicts,
  sortSlots,
  cleanSlots,
  customSection,
  termHint,
  parsePrereq,
  checkPrereq,
  prereqTextFor,
  geKindOf,
  geNeeds,
  freeGeSections,
} from '../engine/index.js';
import { OFFERINGS } from '../offerings/index.js';

/* ── 假資料：只放測試需要的欄位 ─────────────────── */
const course = (no, name, time, slots, extra = {}) => ({
  no,
  name,
  time,
  meetings: [{ slots, room: null, capacity: null }],
  placeholder: false,
  ...extra,
});
const offering = (dept, year, term, courses) => ({
  dept,
  year,
  term,
  semester: `${year}-${term}`,
  courses,
});

const FAKE = [
  offering('AAA', 114, 1, [course('AAA 100100', '舊課', 'M1', ['M1'])]),
  offering('AAA', 115, 1, [
    course('AAA 101001', '微積分Ａ一', 'M3M4', ['M3', 'M4']),
    course('AAA 101002', '微積分Ａ一', 'T3T4', ['T3', 'T4']),
    course('YZ 999999', '微積分Ａ一(去別系選)', 'R1', ['R1'], { placeholder: true }),
  ]),
  offering('AAA', 115, 2, [course('AAA 102001', '微積分Ａ二', 'M3M4', ['M3', 'M4'])]),
  offering('BBB', 113, 1, [course('BBB 200100', '只有很舊的資料', 'F1', ['F1'])]),
];

/* ── 學期對照 ─────────────────────────────── */
test('規劃學期換算成學年度學期', () => {
  assert.deepEqual(termOf('y1s1', 114), { year: 114, term: 1, key: '114-1' });
  assert.deepEqual(termOf('y1s2', 114), { year: 114, term: 2, key: '114-2' });
  assert.deepEqual(termOf('y2s1', 114), { year: 115, term: 1, key: '115-1' });
  assert.deepEqual(termOf('y4s2', 114), { year: 117, term: 2, key: '117-2' });
});

test('認不得的學期或沒有入學年時回傳 null', () => {
  assert.equal(termOf(null, 114), null);
  assert.equal(termOf('pool', 114), null);
  assert.equal(termOf('y1s1', undefined), null);
});

/* ── 用哪份開課資料 ─────────────────────────── */
test('有當學期資料就用當學期，不標參考', () => {
  const [src] = sourcesFor(FAKE, '115-1').filter((s) => s.offering.dept === 'AAA');
  assert.equal(src.offering.semester, '115-1');
  assert.equal(src.reference, false);
});

test('沒有當學期資料時用最接近的同一學期，並標成參考', () => {
  const src = sourcesFor(FAKE, '116-1');
  const aaa = src.find((s) => s.offering.dept === 'AAA');
  const bbb = src.find((s) => s.offering.dept === 'BBB');
  assert.equal(aaa.offering.semester, '115-1'); // 115 比 114 更接近 116
  assert.equal(aaa.reference, true);
  assert.equal(bbb.offering.semester, '113-1'); // BBB 只有這份，再舊也照用
});

test('一樣近時取較新的那年', () => {
  // 目標 114-1，113-1 和 115-1 都差一年 → 取 115-1
  const data = [offering('CCC', 113, 1, []), offering('CCC', 115, 1, [])];
  assert.equal(sourcesFor(data, '114-1')[0].offering.semester, '115-1');
});

test('上學期絕不拿下學期的資料來補', () => {
  const src = sourcesFor([offering('AAA', 115, 2, [])], '116-1');
  assert.deepEqual(src, []);
});

/* ── 選班 ─────────────────────────────────── */
test('依科號找班，並帶出處', () => {
  const s = findSection(FAKE, '115-1', 'AAA 101002');
  assert.equal(s.name, '微積分Ａ一');
  assert.equal(s.sourceTerm, '115-1');
  assert.equal(s.reference, false);
  assert.deepEqual(slotsOf(s), ['T3', 'T4']);
});

test('參考學期也找得到科號，但標成參考', () => {
  const s = findSection(FAKE, '116-1', 'AAA 101001');
  assert.equal(s.sourceTerm, '115-1');
  assert.equal(s.reference, true);
});

test('該學期沒有這個科號就回傳 null', () => {
  assert.equal(findSection(FAKE, '115-2', 'AAA 101001'), null);
  assert.equal(findSection(FAKE, '115-1', ''), null);
});

test('候選班：同名的課，全形半形與空白不計，佔位課不列入', () => {
  const list = sectionCandidates(FAKE, '115-1', { name: '微積分 A一' });
  assert.deepEqual(
    list.map((s) => s.no),
    ['AAA 101001', 'AAA 101002']
  );
});

test('候選班：用關鍵字找課名或科號', () => {
  assert.deepEqual(
    sectionCandidates(FAKE, '115-1', { keyword: '101002' }).map((s) => s.no),
    ['AAA 101002']
  );
  assert.equal(sectionCandidates(FAKE, '115-1', { keyword: '微積分' }).length, 2);
  assert.deepEqual(sectionCandidates(FAKE, '115-1', {}), []);
});

/* ── 新增課程的課名建議 ─────────────────────── */
const SEARCH = [
  { ...offering('AAA', 114, 2, [course('AAA 300100', '熱力學', 'M1', ['M1'], { credit: 3 })]), deptName: '甲系' },
  {
    ...offering('AAA', 115, 1, [
      course('AAA 300101', '熱力學', 'M1', ['M1'], { credit: 3 }),
      course('AAA 300102', '熱力學', 'T1', ['T1'], { credit: 3 }),
      course('AAA 300200', '工程熱力學', 'W1', ['W1'], { credit: 2 }),
      course('YZ 300300', '熱力學(去別系選)', 'R1', ['R1'], { credit: 3, placeholder: true }),
    ]),
    deptName: '甲系',
  },
  { ...offering('BBB', 115, 1, [course('BBB 300100', '熱力學', 'F1', ['F1'], { credit: 3 })]), deptName: '乙系' },
];

test('課名建議：跨學期、跨系所，同課名同學分只列一筆，佔位課不列入', () => {
  const [hit, ...rest] = searchOfferings(SEARCH, '熱力學');
  assert.deepEqual(hit, { name: '熱力學', credit: 3, depts: ['甲系', '乙系'], terms: ['114-2', '115-1'], sections: 4 });
  assert.deepEqual(rest.map((r) => r.name), ['工程熱力學']);
});

test('課名建議：課名開頭相符的排前面，可用科號找，空白與全形半形不計', () => {
  assert.deepEqual(searchOfferings(SEARCH, '熱力').map((r) => r.name), ['熱力學', '工程熱力學']);
  assert.deepEqual(searchOfferings(SEARCH, '300200').map((r) => r.name), ['工程熱力學']);
  assert.equal(searchOfferings(SEARCH, ' 熱 力 ').length, 2);
  assert.equal(searchOfferings(FAKE, '微積分a一').length, 1);
});

test('課名建議：空字串不回傳，最多回傳 limit 筆', () => {
  assert.deepEqual(searchOfferings(SEARCH, '  '), []);
  assert.equal(searchOfferings(SEARCH, '熱', { limit: 1 }).length, 1);
});

/* ── 衝堂 ─────────────────────────────────── */
test('沒有重疊就沒有衝堂', () => {
  const r = findConflicts([
    { id: 'c1', slots: ['M3', 'M4'] },
    { id: 'c2', slots: ['T3', 'T4'] },
  ]);
  assert.deepEqual(r, { bySlot: {}, pairs: [], ids: [] });
});

test('兩門課重疊：列出重疊的節次', () => {
  const r = findConflicts([
    { id: 'c1', slots: ['M3', 'M4', 'W2'] },
    { id: 'c2', slots: ['W2', 'M4'] },
  ]);
  assert.deepEqual(r.pairs, [{ a: 'c1', b: 'c2', slots: ['M4', 'W2'] }]);
  assert.deepEqual(r.bySlot, { M4: ['c1', 'c2'], W2: ['c1', 'c2'] });
  assert.deepEqual(r.ids, ['c1', 'c2']);
});

test('三門課擠在同一節：兩兩都列出來', () => {
  const r = findConflicts([
    { id: 'a', slots: ['F5'] },
    { id: 'b', slots: ['F5'] },
    { id: 'c', slots: ['F5', 'F6'] },
  ]);
  assert.equal(r.pairs.length, 3);
  assert.deepEqual(r.bySlot.F5, ['a', 'b', 'c']);
});

test('同一門課自己的節次重複不算衝堂；沒有節次的課不影響', () => {
  const r = findConflicts([
    { id: 'c1', slots: ['M3', 'M3'] },
    { id: 'c2', slots: [] },
    { id: 'c3' },
  ]);
  assert.deepEqual(r.pairs, []);
});

test('節次照星期、再照節次排序（中午 n 在 4 和 5 之間，晚上 a b c 在最後）', () => {
  assert.deepEqual(sortSlots(['W1', 'M5', 'Mn', 'M4', 'Ma']), ['M4', 'Mn', 'M5', 'Ma', 'W1']);
});

/* ── 真實開課資料 ─────────────────────────────── */
test('真實資料：114 入學的大二上對到 115-1，動機系工程數學一清華兩班同時段', () => {
  const { key } = termOf('y2s1', 114);
  assert.equal(key, '115-1');
  const list = sectionCandidates(OFFERINGS, key, { name: '工程數學一' });
  assert.deepEqual(
    list.map((s) => [s.no, s.time]),
    [
      ['PME 200101', 'M3M4W2'],
      ['PME 200102', 'M3M4W2'],
    ]
  );
});

test('真實資料：計財系統計學一和動機系工程數學一（清班）在 115-1 衝堂', () => {
  const stat = findSection(OFFERINGS, '115-1', 'QF 214401'); // M3M4W2
  const em = findSection(OFFERINGS, '115-1', 'PME 200101'); // M3M4W2
  const r = findConflicts([
    { id: 'stat', slots: slotsOf(stat) },
    { id: 'em', slots: slotsOf(em) },
  ]);
  assert.deepEqual(r.pairs, [{ a: 'stat', b: 'em', slots: ['M3', 'M4', 'W2'] }]);
});

test('真實資料：還沒公布的 116-1 用 115-1 當參考', () => {
  const s = findSection(OFFERINGS, '116-1', 'PME 343300'); // 機械設計
  assert.equal(s.sourceTerm, '115-1');
  assert.equal(s.reference, true);
});

/* ── 自訂時段 ─────────────────────────────── */
test('自訂時段：只留認得的節次，去重複、照課表順序排', () => {
  assert.deepEqual(cleanSlots(['W2', 'M3', 'M3', 'X9', 'M0', 42, 'Sa']), ['M3', 'W2', 'Sa']);
  assert.deepEqual(cleanSlots(null), []);
});

test('自訂時段包成班：週課表與衝堂判定照常可用', () => {
  const sec = customSection(['M4', 'M3']);
  assert.equal(sec.custom, true);
  assert.equal(sec.no, null);
  assert.deepEqual(slotsOf(sec), ['M3', 'M4']);
  assert.equal(customSection([]), null);
  assert.equal(customSection(['X1']), null);
  const r = findConflicts([{ id: 'a', slots: slotsOf(sec) }, { id: 'b', slots: ['M4'] }]);
  assert.deepEqual(r.ids.sort(), ['a', 'b']);
});

/* ── 排到沒開課的學期 ─────────────────────── */
test('學期提醒：只在另一種學期出現過才提醒，不比年份', () => {
  assert.deepEqual(termHint(FAKE, '微積分Ａ二', '116-1'), { term: 2, terms: ['115-2'] });
  assert.equal(termHint(FAKE, '微積分Ａ二', '116-2'), null);
  assert.deepEqual(termHint(FAKE, '微積分A一', '115-2'), { term: 1, terms: ['115-1'] }); // 全形半形不計
  assert.equal(termHint(FAKE, '微積分Ａ一', '113-1'), null);
});

test('學期提醒：開課資料裡找不到、只有佔位課或學期不明時不提醒', () => {
  assert.equal(termHint(FAKE, '自己新增的課', '115-2'), null);
  assert.equal(termHint(FAKE, '微積分Ａ一(去別系選)', '115-2'), null);
  assert.equal(termHint(FAKE, '微積分Ａ二', null), null);
});

/* ── 擋修 ─────────────────────────────────── */
const CALC2 = [
  '擋修對象 : 全校',
  '先修科目 :',
  '微積分一-成績需D以上',
  '微積分Ａ一-成績需D以上',
  '曾修微積分Ａ一(基本科目免修測試)',
  '上述條件任選一科，而且',
  '未修過微積分二(數學系)',
  '上述條件一定要有，則不擋修。',
].join('\n');
const STAT = '擋修對象 : 大學部\n先修科目 :\n統計學一-成績需C-以上\n統計學二-成績需C-以上\n上述條件一定要有，則不擋修。';

test('擋修原文拆成條件：任選一科／一定要有、成績、曾修、未修過', () => {
  const p = parsePrereq(CALC2);
  assert.equal(p.audience, '全校');
  assert.deepEqual(p.groups.map((g) => g.mode), ['any', 'all']);
  assert.deepEqual(p.groups[0].items[0], { name: '微積分一', grade: 'D', kind: 'pass' });
  assert.deepEqual(p.groups[0].items[2], { name: '微積分Ａ一(基本科目免修測試)', grade: null, kind: 'taken' });
  assert.deepEqual(p.groups[1].items[0], { name: '微積分二(數學系)', grade: null, kind: 'not' });
  assert.equal(parsePrereq(STAT).groups[0].items[1].grade, 'C-');
  assert.equal(parsePrereq(null), null);
  assert.equal(parsePrereq('擋修對象 : 全校\n先修科目 :'), null);
});

test('擋修檢查：一定要有＝全部都要，任選一科＝一門就夠，未修過的課排了反而不行', () => {
  const stat = parsePrereq(STAT);
  assert.deepEqual(checkPrereq(stat, ['統計學一'])[0].items.map((i) => i.name), ['統計學二']);
  assert.deepEqual(checkPrereq(stat, ['統計學一', '統計學二']), []);

  const calc = parsePrereq(CALC2);
  assert.deepEqual(checkPrereq(calc, ['微積分A一']), []); // 全形半形不計
  assert.equal(checkPrereq(calc, []).length, 1);
  const bad = checkPrereq(calc, ['微積分一', '微積分二(數學系)']);
  assert.deepEqual(bad.map((g) => g.items[0].kind), ['not']);
});

test('擋修原文來源：有選班用那一班的，沒選班找同名課，自訂時段不算班', () => {
  const offs = [offering('AAA', 115, 1, [course('AAA 1', '投資學', 'M1', ['M1'], { prereq: STAT })])];
  assert.equal(prereqTextFor(offs, { name: '投資學' }), STAT);
  assert.equal(prereqTextFor(offs, { section: { prereq: null }, name: '投資學' }), null);
  assert.equal(prereqTextFor(offs, { section: { custom: true }, name: '投資學' }), STAT);
  assert.equal(prereqTextFor(offs, { name: '沒有這門' }), null);
});

/* ── 空堂推薦通識課 ─────────────────────────── */
const ge = (no, name, slots, dimension = null) =>
  course(no, name, slots.join(''), slots, { geCategories: [{ area: '', group: '', dimension }] });
const GE_FAKE = [
  offering('GE', 115, 2, [
    ge('GE 100100', '一般甲', ['M3', 'M4']),
    ge('GEC 110100', '向度一甲', ['M4', 'Mn'], 1),
    ge('GEC 120100', '向度二甲', ['T3', 'T4'], 2),
    ge('GEC 120200', '向度二乙', ['W3', 'W4'], 2),
    { ...ge('GEC 130100', '沒有時段', [], 3), meetings: [] },
  ]),
  offering('AAA', 115, 2, [course('AAA 100100', '系上的課', 'F1', ['F1'])]),
];
const GE_RULES = {
  tags: [1, 2, 3, 4].map((d) => ({ id: `tag.ge-core-${d}` })).concat({ id: 'tag.ge-general' }),
  categories: [{ buckets: [{ checks: [{ type: 'minCreditsOfTag', tag: 'tag.ge-general', min: 8 }] }] }],
};

test('空堂通識：只要有一節撞到就不列，沒有固定時段的也不列，只看通識', () => {
  const nos = (opt) => freeGeSections(GE_FAKE, '115-2', opt).map((s) => s.no);
  assert.deepEqual(nos(), ['GEC 110100', 'GEC 120100', 'GEC 120200', 'GE 100100']);
  assert.deepEqual(nos({ busy: ['M4'] }), ['GEC 120100', 'GEC 120200']);
  assert.deepEqual(nos({ busy: ['Mn', 'T3'] }), ['GEC 120200', 'GE 100100']);
});

test('空堂通識：規劃裡已經有的同名課不列，還缺的類別排前面', () => {
  const list = freeGeSections(GE_FAKE, '115-2', { exclude: ['向度二 甲'], needs: [2] });
  assert.deepEqual(list.map((s) => [s.no, s.kind, s.needed]), [
    ['GEC 120200', 2, true],
    ['GEC 110100', 1, false],
    ['GE 100100', 'general', false],
  ]);
});

test('空堂通識：沒有當學期資料時標成參考，沒有通識資料時是空清單', () => {
  assert.equal(freeGeSections(GE_FAKE, '116-2')[0].reference, true);
  assert.deepEqual(freeGeSections(GE_FAKE, '115-1'), []);
  assert.deepEqual(freeGeSections(GE_FAKE, null), []);
});

test('通識還缺哪幾類：只看排進學期的課，一般通識看學分下限', () => {
  const c = (tag, credit, semester = 'y1s1') => ({ tag, credit, semester });
  assert.deepEqual(geNeeds([], GE_RULES), [1, 2, 3, 4, 'general']);
  assert.deepEqual(geNeeds([c('tag.ge-core-1', 3), c('tag.ge-core-2', 3, null), c('tag.ge-general', 6)], GE_RULES), [2, 3, 4, 'general']);
  assert.deepEqual(geNeeds([c('tag.ge-general', 8)], GE_RULES), [1, 2, 3, 4]);
  assert.deepEqual(geNeeds([], { tags: [], categories: [] }), []);
});

test('真實資料：115-2 的通識課都分得出類別，空堂清單不會撞到已佔用的節次', () => {
  const all = freeGeSections(OFFERINGS, '115-2');
  assert.equal(all.length, 220);
  assert.ok(all.every((s) => !s.reference && geKindOf(s) === s.kind));
  const busy = ['M3', 'M4', 'T7', 'T8', 'T9', 'W5', 'W6'];
  const free = freeGeSections(OFFERINGS, '115-2', { busy });
  assert.ok(free.length > 0 && free.length < all.length);
  assert.ok(free.every((s) => !slotsOf(s).some((x) => busy.includes(x))));
});
