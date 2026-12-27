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
    tasks: [task('繳電話費', -1), task('交專題進度報告', 0, '附上第三章的圖表'), task('回覆房東訊息', 0), task('訂回家的車票', 2), task('買媽媽的生日禮物', 5), task('整理書桌')],
    events: [
      event('專題討論', at(0, '10:00'), at(0, '11:30'), { location: '工程館 302' }),
      event('跟小安吃午餐', at(0, '12:30'), at(0, '13:30')),
      event('牙醫回診', at(0, '16:30'), at(0, '17:15'), { location: '微笑牙醫' }),
      event('健身房', at(0, '20:00'), at(0, '21:00')),
      event('打工', at(1, '14:00'), at(1, '18:00')),
      event('看電影', at(3, '19:20'), at(3, '21:40')),
      event('花蓮旅行', { date: addDays(today, 6) }, { date: addDays(today, 9) }),
      event('英文課', at(-7, '19:00'), at(-7, '20:30'), { recurrence: ['RRULE:FREQ=WEEKLY'] }),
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
  if (path.endsWith('/calendarList')) return { items: [{ id: 'demo', primary: true, accessRole: 'owner', backgroundColor: '#2f8f74', defaultReminders: [{ method: 'popup', minutes: 10 }] }] };

  const kind = path.includes('/tasks/v1/') ? 'tasks' : 'events';
  const id = path.split(`/${kind}/`).at(-1);
  if (method === 'GET') {
    if (kind === 'events') {
      const from = new Date(query.timeMin), to = new Date(query.timeMax);
      return { items: d.events.flatMap(e => instances(e, from, to)) };
    }
    return { items: d.tasks.filter(t => (query.showCompleted ? t.completed >= query.completedMin : t.status !== 'completed')) };
  }
  if (method === 'POST') {
    d[kind].push({ status: 'needsAction', ...body, id: newId() });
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
