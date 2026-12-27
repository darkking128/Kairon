import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from './logic.js';

const ev = (start, end, x = {}) => ({ title: 'x', allDay: start.length === 10, start, end, minutes: [], ...x });

test('月曆 42 格、跨年', () => {
  const g = L.monthGrid('2027-01-15');
  assert.equal(g.length, 42);
  assert.equal(g[0], '2026-12-27');
  assert.ok(g.includes('2027-01-31'));
  assert.equal(L.addDays('2026-12-31', 1), '2027-01-01');
});

test('行程落在哪一天：整天結束日不含、跨日、零長度', () => {
  const on = (e, d) => L.eventsOn([e], d).length === 1;
  const trip = ev('2026-12-23', '2026-12-25');
  assert.ok(on(trip, '2026-12-24'));
  assert.ok(!on(trip, '2026-12-25'));
  const late = ev('2026-12-23T23:00', '2026-12-24T01:00');
  assert.ok(on(late, '2026-12-23') && on(late, '2026-12-24'));
  assert.ok(!on(ev('2026-12-23T23:00', '2026-12-24T00:00'), '2026-12-24'));
  assert.ok(on(ev('2026-12-23T00:00', '2026-12-23T00:00'), '2026-12-23'));
});

test('待辦分組', () => {
  const g = L.groupTodos([{ due: '2026-12-22' }, { due: '2026-12-23' }, { due: '2026-12-24' }, { due: '2026-12-29' }, { due: '2026-12-30' }, { due: '' }, { due: '2026-12-22', done: true }], '2026-12-23');
  assert.deepEqual(Object.values(g).map(x => x.length), [1, 1, 2, 1, 1, 1]);
});

test('提醒只在時間區間內響一次', () => {
  const e = ev('2026-12-23T15:00', '2026-12-23T16:00', { minutes: [10] });
  const at = s => +new Date(`2026-12-23T${s}`);
  assert.equal(L.dueReminders([e], at('14:49'), at('14:50')).length, 1);
  assert.equal(L.dueReminders([e], at('14:50'), at('14:51')).length, 0);
});

test('表單轉 Google 時間', () => {
  const f = (startDate, startTime, endDate, endTime) => L.toGoogleTimes({ startDate, startTime, endDate, endTime });
  assert.deepEqual(f('2026-12-23', '', '', ''), { start: { date: '2026-12-23' }, end: { date: '2026-12-24' } });
  const t = f('2026-12-23', '23:30', '', '');
  assert.equal(new Date(t.end.dateTime) - new Date(t.start.dateTime), 3600000);
  assert.throws(() => f('2026-12-23', '10:00', '2026-12-23', '09:00'));
  assert.throws(() => f('2026-12-23', '', '2026-12-23', '09:00'));
  assert.throws(() => f('', '', '', ''));
});

test('AI 給的日期', () => {
  assert.deepEqual(L.splitWhen('2026-12-24T15:00'), { date: '2026-12-24', time: '15:00' });
  for (const bad of ['2026-02-30', '明天', '2026-12-24T25:00', '2026-12-24T15:00Z']) assert.throws(() => L.splitWhen(bad));
});

test('問候語', () => {
  const now = new Date('2026-12-23T09:00');
  const say = (...x) => L.greeting(now, ...x);
  const dentist = ev('2026-12-23T14:00', '2026-12-23T15:00'), late = [{ due: '2026-12-22' }];
  assert.equal(say([], []), '早安。今天沒有安排。');
  assert.equal(say([dentist], []), '早安。今天下午有 1 個行程，其他時間都空著。');
  assert.equal(say([dentist], late), '早安。今天下午有 1 個行程，還有 1 件待辦要處理。');
  assert.equal(say([dentist, dentist], late), '早安。今天有 2 個行程，1 件待辦要處理，其中 1 件已逾期。');
  assert.equal(say([ev('2026-12-23', '2026-12-24')], []), '早安。今天有 1 個行程。');
  assert.equal(say([ev('2026-12-23T00:30', '2026-12-23T12:00')], []), '早安。今天凌晨有 1 個行程，其他時間都空著。');
});

test('一週：空的日子併成一組，今天自成一列', () => {
  const rows = busy => L.weekRows('2026-12-28', d => busy.includes(d)).map(r => r.map(d => +d.slice(8)).join());
  assert.deepEqual(rows(['2026-12-28', '2027-01-01']), ['28', '29,30,31', '1', '2,3']);
  assert.deepEqual(rows([]), ['28', '29,30,31,1,2,3']);
  assert.deepEqual(rows(['2026-12-29', '2026-12-30']), ['28', '29', '30', '31,1,2,3']);
});

test('標籤：只認備註最後一行，原本的文字和 # 不動', () => {
  const back = raw => { const t = L.splitTags(raw); return [t.notes, t.tags.join()]; };
  assert.deepEqual(back('附圖表\n#急件 #作業'), ['附圖表', '急件,作業']);
  assert.deepEqual(back('#急件'), ['', '急件']);
  for (const raw of ['', '看 #3 和 #作業', '第一行\n#作業 要交', '#12', '# 標題', '#作業\n之後的字']) assert.deepEqual(back(raw), [raw, '']);
  for (const raw of ['附圖表\n#急件 #作業', '兩行\n\n#a', '#急件', '沒有標籤']) { const t = L.splitTags(raw); assert.equal(L.joinTags(t.notes, t.tags), raw); }
  const p = s => { const r = L.parseQuick(s, new Date('2026-12-23T10:00')); return [r.title, r.date, r.tags.join()]; };
  assert.deepEqual(p('明天交報告 #作業 #急件'), ['交報告', '2026-12-24', '作業,急件']);
  assert.deepEqual(p('＃採買 買牛奶'), ['買牛奶', '', '採買']);
  assert.deepEqual(p('寫 C# 作業 #3'), ['寫 C# 作業 #3', '', '']);
  const g = L.groupTodos([{ due: '2026-12-24', tags: [] }, { due: '2026-12-26', tags: ['急件'] }], '2026-12-23');
  assert.deepEqual(g.一週內.map(t => t.due), ['2026-12-26', '2026-12-24']);
});

test('口語輸入', () => {
  const now = new Date('2026-12-23T10:00'); // 週三
  const p = (s, at = now) => { const r = L.parseQuick(s, at); return [r.title, r.date, r.time, r.endTime, r.repeat].join('|'); };
  for (const [say, want] of [
    ['明天下午三點開會', '開會|2026-12-24|15:00||'],
    ['明天三點提醒我交報告', '交報告|2026-12-24|15:00||'],
    ['下週五晚上7點半跟家人吃飯', '跟家人吃飯|2027-01-01|19:30||'],
    ['週三交作業', '交作業|2026-12-23|||'],
    ['這週日大掃除', '大掃除|2026-12-27|||'],
    ['12/30 看牙醫 14:30', '看牙醫|2026-12-30|14:30||'],
    ['1月5日繳學費', '繳學費|2027-01-05|||'],
    ['後天早上九點到十一點實驗課', '實驗課|2026-12-25|09:00|11:00|'],
    ['明天下午2點到4點讀書', '讀書|2026-12-24|14:00|16:00|'],
    ['明天11點到1點午餐', '午餐|2026-12-24|11:00|13:00|'],
    ['每週一早上八點升旗', '升旗|2026-12-28|08:00||WEEKLY'],
    ['每天晚上十點吃藥', '吃藥|2026-12-23|22:00||DAILY'],
    ['每月31號對帳', '對帳|2026-12-31|||MONTHLY'],
    ['今晚八點看球', '看球|2026-12-23|20:00||'],
    ['三天後還書', '還書|2026-12-26|||'],
    ['30分鐘後關火', '關火|2026-12-23|10:30||'],
    ['半小時後關火', '關火|2026-12-23|10:30||'],
    ['中午十二點半吃飯', '吃飯|2026-12-23|12:30||'],
    ['晚上十二點跨年', '跨年|2026-12-24|00:00||'],
    ['買牛奶', '買牛奶||||'],
    ['整理三點建議', '整理三點建議||||'],
    ['2月30日不存在', '2月30日不存在||||'],
    ['讀第 3 章 25:70', '讀第 3 章 25:70||||'],
  ]) assert.equal(p(say), want, say);
  assert.equal(p('八點倒垃圾', new Date('2026-12-23T18:00')), '倒垃圾|2026-12-23|20:00||');
  assert.equal(p('九點開會', new Date('2026-12-23T22:00')), '開會|2026-12-24|09:00||');
  assert.equal(L.parseQuick('明天晚上十一點到一點打球', now).endDate, '2026-12-25');
});

test('時間軸：空檔與現在', () => {
  const list = [ev('2026-12-23T10:00', '2026-12-23T11:00'), ev('2026-12-23T10:30', '2026-12-23T10:45'), ev('2026-12-23T14:00', '2026-12-23T15:00'), ev('2026-12-23T15:10', '2026-12-23T16:00')];
  const at = (t, d = '2026-12-23') => L.agenda(list, '2026-12-23', new Date(`${d}T${t}`)).map(i => i.type === 'gap' ? 'gap' + i.minutes : i.type === 'now' ? 'now' + i.free : i.past ? 'past' : 'event');
  assert.deepEqual(at('09:00', '2026-12-22'), ['event', 'event', 'gap180', 'event', 'event']);
  assert.deepEqual(at('12:00'), ['past', 'past', 'now120', 'event', 'event']);
  assert.deepEqual(at('10:50'), ['event', 'past', 'now0', 'event', 'event']);
  assert.deepEqual(at('20:00').at(-1), 'now0');
  assert.deepEqual(L.agenda([], '2026-12-23', new Date('2026-12-23T09:00')), [{ type: 'now', free: 0 }]);
});

test('日期說法與時長', () => {
  assert.deepEqual(['2026-12-22', '2026-12-24', '2026-12-27'].map(d => L.relDay(d, '2026-12-23')), ['昨天', '明天', '星期日']);
  assert.equal(L.duration(90), '1 小時 30 分鐘');
});

test('試用模式：重複行程只改或刪一次', async () => {
  const box = {};
  globalThis.localStorage = { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = v; } };
  const { startDemo, demoApi } = await import('./demo.js');
  startDemo();
  const base = 'https://www.googleapis.com/calendar/v3/calendars/課程/events', today = L.ymd(new Date());
  const query = { timeMin: L.midnight(today).toISOString(), timeMax: L.midnight(L.addDays(today, 28)).toISOString() };
  const lessons = () => demoApi(base, { query }).items.filter(e => /英文課/.test(e.summary));
  assert.equal(lessons().length, 4);
  demoApi(`${base}/${lessons()[1].id}`, { method: 'DELETE' });
  assert.equal(lessons().length, 3);
  demoApi(`${base}/${lessons()[0].id}`, { method: 'PATCH', body: { summary: '英文課停課' } });
  assert.deepEqual(lessons().map(e => e.summary).sort(), ['英文課', '英文課', '英文課停課']);
  const one = lessons().find(e => e.summary === '英文課停課');
  demoApi(`${base}/${one.id}/move`, { method: 'POST', query: { destination: '作業' } });
  assert.equal(lessons().length, 2);
  assert.ok(demoApi(base.replace('課程', '作業'), { query }).items.some(e => e.id === one.id));
});

test('從 Claude 的回覆找出 JSON', async () => {
  const { parseReply, toEvent } = await import('./claude.js');
  assert.deepEqual(parseReply('好 {的}：\n{"items":[{"type":"todos"}]}\n完成'), [{ type: 'todos' }]);
  assert.throws(() => parseReply('不知道'), /沒有聽懂/);
  const e = toEvent({ summary: '續約', allDay: true, startTime: '2026-12-30T00:00:00', endTime: '2026-12-31T00:00:00', location: '' });
  assert.deepEqual([e.start.date, e.end.date], ['2026-12-30', '2026-12-31']);
});

test('每一句 L(…) 在英文表裡都有，佔位數字也對得上', () => {
  const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
  const i18n = read('./i18n.js'), DICT = new Function(`return ${i18n.slice(i18n.indexOf('const DICT = ') + 13, i18n.indexOf('\n  };') + 4)}`)();
  const missing = [];
  for (const f of ['./app.js', './logic.js', './google.js', './demo.js', './ai.js', './claude.js', '../mail/app.js']) {
    const code = read(f);
    for (const [, s] of code.matchAll(/\bL\('((?:\\.|[^'\\])*)'\)/g)) if (!(s.replace(/\\n/g, '\n') in DICT)) missing.push(`${f}: ${s}`);
    for (let at = code.indexOf('L`'); at >= 0; at = code.indexOf('L`', at + 2)) { // 樣板字串：${…} 可以再包樣板
      let key = '', n = 0, i = at + 2;
      while (code[i] !== '`') {
        if (code.startsWith('${', i)) { for (let d = 1, j = (i += 2); d; j = ++i) d += { '{': 1, '}': -1 }[code[j]] || 0; key += `{${n++}}`; } else key += code[i++];
      }
      if (!(key.replace(/\\n/g, '\n') in DICT)) missing.push(`${f}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('時間表和月曆的點選', () => {
  assert.deepEqual(L.pickSlot('', '', '18:30'), { startTime: '18:30', endTime: '' });
  assert.deepEqual(L.pickSlot('18:30', '', '20:00'), { startTime: '18:30', endTime: '20:00' });
  assert.deepEqual(L.pickSlot('18:30', '', '17:00'), { startTime: '17:00', endTime: '' });
  assert.deepEqual(L.pickSlot('18:30', '20:00', '21:00'), { startTime: '21:00', endTime: '' });
  assert.deepEqual(L.pickSlot('18:30', '', '09:00', true), { startTime: '18:30', endTime: '09:00' });
  assert.deepEqual(L.pickDay('2026-12-30', '2027-01-01', '2027-01-10'), { startDate: '2027-01-10', endDate: '2027-01-12' });
  assert.deepEqual(L.pickDay('2026-12-30', '', '2027-01-02', true), { startDate: '2026-12-30', endDate: '2027-01-02' });
  assert.deepEqual(L.pickDay('2026-12-30', '', '2026-12-01', true), { startDate: '2026-12-01', endDate: '' });
});

test('看過的月份：抓到的範圍整段換新，別的月份留著', () => {
  const e = (key, start, cal = 'a') => ({ ...ev(start, start.length === 10 ? L.addDays(start, 1) : start), key, cal });
  const old = [e('gone', '2026-12-10'), e('far', '2026-07-01'), e('unchecked', '2026-07-02', 'b'), e('moved', '2026-07-03')];
  const got = L.mergeEvents(old, [e('new', '2026-12-11'), e('moved', '2026-12-12')], [['2026-11-29', '2027-02-07']], ['a']);
  assert.deepEqual(got.map(x => x.key), ['far', 'moved', 'new']);
  assert.equal(got[1].start, '2026-12-12');
  assert.deepEqual(L.nearby([e('old', '2025-11-30'), e('ok', '2026-01-05'), e('late', '2028-02-01')], '2026-12-28').map(x => x.key), ['ok']);
  assert.deepEqual(L.joinRanges([['2027-03-01', '2027-04-01'], ['2026-11-01', '2027-01-10'], ['2027-01-01', '2027-02-01']]), [['2026-11-01', '2027-02-01'], ['2027-03-01', '2027-04-01']]);
  assert.equal(L.addMonths('2027-01-31', -1), '2026-12-01');
});
