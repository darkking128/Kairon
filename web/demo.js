// 試用模式：在這台裝置上扮演 Google，讓其他程式碼完全不必知道自己在試用。只實作 Kairon 用得到的部分。
import { ymd, addDays, midnight } from './logic.js';

// 不用 crypto.randomUUID：iOS 版的頁面不算安全來源，沒有這個功能
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
const load = () => JSON.parse(localStorage.getItem('demo'));
const store = d => localStorage.setItem('demo', JSON.stringify(d));

export function startDemo() {
  const today = ymd(new Date());
  const due = n => addDays(today, n) + 'T00:00:00.000Z';
  const at = (n, t) => ({ dateTime: new Date(`${addDays(today, n)}T${t}`).toISOString() });
  const task = (title, n, notes) => ({ id: newId(), title, notes, status: 'needsAction', ...(n !== undefined && { due: due(n) }) });
  const event = (summary, start, end, x) => ({ id: newId(), summary, start, end, reminders: { useDefault: true }, ...x });
  store({
    tasks: [task(L('繳電話費'), -1), task(L('交專題進度報告'), 0, L('附上第三章的圖表') + `\n#急件 #${L('作業')}`), task(L('回覆房東訊息'), 0), task(L('訂回家的車票'), 2), task(L('買媽媽的生日禮物'), 5, '#' + L('採買')), task(L('整理書桌'))],
    events: [
      event(L('專題討論'), at(0, '10:00'), at(0, '11:30'), { location: L('工程館 302'), cal: L('課程') }),
      event(L('跟小安吃午餐'), at(0, '12:30'), at(0, '13:30'), { cal: L('聚餐活動') }),
      event(L('牙醫回診'), at(0, '16:30'), at(0, '17:15'), { location: L('微笑牙醫') }),
      event(L('健身房'), at(0, '20:00'), at(0, '21:00')),
      event(L('打工'), at(1, '14:00'), at(1, '18:00')),
      event(L('看電影'), at(3, '19:20'), at(3, '21:40'), { cal: L('聚餐活動') }),
      event(L('花蓮旅行'), { date: addDays(today, 6) }, { date: addDays(today, 9) }),
      event(L('英文課'), at(-7, '19:00'), at(-7, '20:30'), { recurrence: ['RRULE:FREQ=WEEKLY'], cal: L('課程') }),
    ],
  });
}

// 重複行程展開成一次一次的，跟 Google 的 singleEvents 一樣
function instances(e, from, to) {
  const span = new Date(e.end.dateTime || e.end.date) - new Date(e.start.dateTime || e.start.date);
  const first = e.start.date ? midnight(e.start.date) : new Date(e.start.dateTime);
  const freq = /FREQ=(\w+)/.exec(e.recurrence?.[0])?.[1];
  const list = [];
  for (let i = 0; i < 3700; i++) {
    const s = new Date(first);
    if (freq === 'MONTHLY') { s.setMonth(s.getMonth() + i); if (s.getDate() !== first.getDate()) continue; }
    else s.setDate(s.getDate() + i * (freq === 'WEEKLY' ? 7 : 1));
    if (s >= to) break;
    const day = ymd(s), end = new Date(+s + span);
    if (end > from || s >= from) {
      if (!freq) list.push(e);
      else if (!e.skip?.includes(day)) {
        list.push({ ...e, id: `${e.id}_${day}`, recurringEventId: e.id,
          start: e.start.date ? { date: day } : { dateTime: s.toISOString() },
          end: e.start.date ? { date: addDays(day, Math.round(span / 86400000)) } : { dateTime: end.toISOString() } });
      }
    }
    if (!freq) break;
  }
  return list;
}

export function demoApi(url, { method = 'GET', body, query = {} } = {}) {
  const path = decodeURIComponent(new URL(url).pathname), d = load();
  if (path.endsWith('/users/@me/lists')) return { items: [{ id: 'demo' }] };
  if (path.endsWith('/calendarList')) return { items: [['demo', '#8e63ce'], [L('考試'), '#d93025'], [L('作業'), '#e8710a'], [L('課程'), '#4285f4'], [L('聚餐活動'), '#2f8f74']].map(([id, backgroundColor]) => (
    { id, summary: id, primary: id === 'demo', selected: true, accessRole: 'owner', backgroundColor, defaultReminders: [{ method: 'popup', minutes: 10 }] })) };

  const kind = path.includes('/tasks/v1/') ? 'tasks' : 'events';
  const id = path.split(`/${kind}/`).at(-1).replace(/\/move$/, ''), move = path.endsWith('/move');
  const cal = /\/calendars\/(.+?)\/events/.exec(path)?.[1].replace(/^primary$/, 'demo');
  if (method === 'GET') {
    if (kind === 'events') {
      const from = new Date(query.timeMin), to = new Date(query.timeMax);
      return { items: d.events.filter(e => (e.cal || 'demo') === cal).flatMap(e => instances(e, from, to)) };
    }
    return { items: d.tasks.filter(t => (query.showCompleted ? t.completed >= query.completedMin : t.status !== 'completed')) };
  }
  if (move) d.events.find(e => e.id === id).cal = query.destination;
  else if (method === 'POST') {
    d[kind].push({ status: 'needsAction', ...body, ...(cal && { cal }), id: newId() });
  } else {
    let item = d[kind].find(x => x.id === id);
    if (!item) { // 重複行程的某一次：從系列抽出來變成單獨一筆
      const [series, day] = id.split('_'), e = d.events.find(x => x.id === series);
      if (!e) throw new Error('找不到這個項目，請重新整理。');
      item = { ...instances(e, midnight(day), midnight(addDays(day, 1))).find(x => x.id === id), id: newId() };
      delete item.recurrence; delete item.recurringEventId; delete item.skip;
      (e.skip ||= []).push(day);
      d.events.push(item);
    }
    if (method === 'DELETE') d[kind].splice(d[kind].indexOf(item), 1);
    else {
      Object.assign(item, body);
      if (body.status) item.completed = body.status === 'completed' ? new Date().toISOString() : null;
      for (const k of ['start', 'end']) if (item[k]) for (const f in item[k]) if (item[k][f] === null) delete item[k][f];
    }
  }
  store(d);
  return {};
}
