// 純計算，不碰畫面與網路。測試：node --test

import './i18n.js';

const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const midnight = day => new Date(`${day}T00:00`);

export function addDays(day, n) {
  const d = midnight(day);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

// 月曆的 42 格，星期日開頭
export function monthGrid(day) {
  const first = day.slice(0, 8) + '01';
  const start = addDays(first, -midnight(first).getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const startOf = e => (e.allDay ? midnight(e.start) : new Date(e.start));
export const endOf = e => (e.allDay ? midnight(e.end) : new Date(e.end));

export function eventsOn(events, day) {
  const from = midnight(day), to = midnight(addDays(day, 1));
  return events
    .filter(e => startOf(e) < to && (endOf(e) > from || startOf(e) >= from))
    .sort((a, b) => b.allDay - a.allDay || startOf(a) - startOf(b));
}

// ---- 標籤 ----
// Google Tasks 沒有標籤欄位，所以寫在備註最後一行，例如「#急件 #作業」。整行都是標籤才算，內文裡的 # 不會動到。
export const URGENT = '急件';
export const isTag = s => /^[^\s#＃]+$/.test(s) && !/^\d+$/.test(s); // 「#3」是編號，不是標籤
export function splitTags(raw) {
  const at = raw.trimEnd().lastIndexOf('\n') + 1, words = raw.slice(at).trim().split(/\s+/);
  if (!words.every(w => w[0] === '#' && isTag(w.slice(1)))) return { notes: raw, tags: [] };
  return { notes: raw.slice(0, Math.max(0, at - 1)), tags: [...new Set(words.map(w => w.slice(1)))] };
}
export const joinTags = (notes, tags) => [notes, tags.map(t => '#' + t).join(' ')].filter(Boolean).join('\n');
const urgentFirst = (a, b) => (b.tags || []).includes(URGENT) - (a.tags || []).includes(URGENT);

export function groupTodos(todos, today) {
  const groups = { 逾期: [], 今天: [], 一週內: [], 之後: [], 沒有日期: [], 今天完成: [] };
  for (const t of todos) {
    groups[t.done ? '今天完成' : !t.due ? '沒有日期' : t.due < today ? '逾期' : t.due === today ? '今天' : t.due < addDays(today, 7) ? '一週內' : '之後'].push(t);
  }
  for (const g of Object.values(groups)) g.sort((a, b) => urgentFirst(a, b) || a.due.localeCompare(b.due));
  return groups;
}

// 提醒時間落在 (from, to] 的行程
export function dueReminders(events, from, to) {
  return events.filter(e => e.minutes.some(m => {
    const at = startOf(e) - m * 60000;
    return at > from && at <= to;
  }));
}

export function greeting(now, events, todos) {
  const h = now.getHours(), today = ymd(now);
  const hello = h < 5 ? L('夜深了') : h < 11 ? L('早安') : h < 14 ? L('午安') : h < 18 ? L('下午好') : L('晚上好');
  const day = eventsOn(events, today);
  const g = groupTodos(todos, today);
  const due = g.今天.length + g.逾期.length;
  const done = g.今天完成.length;
  const only = day.length === 1 && !day[0].allDay && ymd(startOf(day[0])) === today && endOf(day[0]) > now && startOf(day[0]).getHours();
  if (typeof only === 'number') {
    const part = only < 5 ? L('凌晨') : only < 11 ? L('早上') : only < 14 ? L('中午') : only < 17 ? L('下午') : only < 19 ? L('傍晚') : L('晚上');
    return L`${hello}。今天${part}有 1 個行程，${due ? L`還有 ${due} 件待辦要處理` : '其他時間都空著'}。`;
  }
  const parts = [day.length && L`今天有 ${day.length} 個行程`,
    due && L`${day.length ? '' : L('今天有 ')}${due} 件待辦要處理${g.逾期.length ? L`，其中 ${g.逾期.length} 件已逾期` : ''}`].filter(Boolean);
  return `${hello}${L('。')}${parts.length ? parts.join(L('，')) : done ? L('今天的事都辦完了') : L('今天沒有安排')}${L('。')}`;
}

// 今天起七天。今天一定自成一列，其他空的日子把連著的併成一組。
export function weekRows(today, busy) {
  const rows = [[today]];
  let open = false;
  for (let n = 1; n < 7; n++) {
    const day = addDays(today, n), free = !busy(day);
    if (free && open) rows.at(-1).push(day); else rows.push([day]);
    open = free;
  }
  return rows;
}

// 表單的四個欄位轉成 Google 日曆格式。兩個時間都空白就是整天。
export function toGoogleTimes({ startDate, startTime, endDate, endTime }) {
  if (!startDate) throw new Error(L('請選擇開始日期'));
  endDate ||= startDate;
  if (!startTime && !endTime) {
    if (endDate < startDate) throw new Error(L('結束日期不能早於開始日期'));
    return { start: { date: startDate }, end: { date: addDays(endDate, 1) } }; // Google 的整天行程，結束日不包含在內
  }
  if (!startTime) throw new Error(L('請填開始時間，或把兩個時間都清空變成整天'));
  const start = new Date(`${startDate}T${startTime}`);
  const end = endTime ? new Date(`${endDate}T${endTime}`) : new Date(+start + 3600000);
  if (!(end >= start)) throw new Error(L('結束時間不能早於開始時間'));
  return { start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } };
}

// AI 給的參數一律先檢查再用
export function checkDay(s) {
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || isNaN(midnight(s)) || ymd(midnight(s)) !== s) throw new Error(L`日期格式錯誤：${s}，要用 YYYY-MM-DD`);
  return s;
}
export function splitWhen(s) {
  const m = /^(\d{4}-\d\d-\d\d)(?:T(([01]\d|2[0-3]):[0-5]\d))?$/.exec(s);
  if (!m) throw new Error(L`時間格式錯誤：${s}，要用 YYYY-MM-DD 或 YYYY-MM-DDTHH:MM`);
  return { date: checkDay(m[1]), time: m[2] || '' };
}

// 週幾、今天、明天這種說法，比日期好讀
export function relDay(day, today) {
  const n = Math.round((midnight(day) - midnight(today)) / 86400000);
  if (n >= -1 && n <= 2) return [L('昨天'), L('今天'), L('明天'), L('後天')][n + 1];
  return midnight(day).toLocaleDateString(LOCALE, n > 2 && n < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric', weekday: 'short' });
}

export function duration(minutes) {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return [h && L`${h} 小時`, m && L`${m} 分鐘`].filter(Boolean).join(' ');
}

// 一天的時間軸：行程、中間 30 分鐘以上的空檔、現在的位置。已經過去的空檔不列。
export function agenda(events, day, now) {
  const isToday = ymd(now) === day, items = [];
  let end = null, marked = !isToday;
  const mark = next => {
    marked = true;
    const inside = end && end > now;
    items.push({ type: 'now', free: inside || !next ? 0 : Math.ceil((next - now) / 60000) });
  };
  for (const e of eventsOn(events, day).filter(x => !x.allDay)) {
    const s = startOf(e);
    if (!marked && s > now) mark(s);
    else if (end && s - end >= 1800000 && (!isToday || end >= now)) items.push({ type: 'gap', minutes: (s - end) / 60000 });
    items.push({ type: 'event', event: e, past: isToday && endOf(e) <= now });
    if (!end || endOf(e) > end) end = endOf(e);
  }
  if (!marked) mark(null);
  return items;
}

// ---- 口語輸入：「明天下午三點開會」 ----
const NUM = '(?:\\d{1,2}|[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])';
function num(s) {
  if (/^\d+$/.test(s)) return +s;
  const d = c => (c === '兩' ? 2 : '一二三四五六七八九'.indexOf(c) + 1);
  if (!s.includes('十')) return d(s);
  const [a, b] = s.split('十');
  return (a ? d(a) : 1) * 10 + (b ? d(b) : 0);
}
const PART = '(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|今晚|明晚)?';
const CLOCK = `${PART}\\s*(?:(\\d{1,2})[:：](\\d{2})|(${NUM})\\s*[點点](?:(半)|(一刻)|(${NUM})分?)?(?!\\s*(?:建議|意見|心得|重點)))`;
const WEEK = '(?:週|周|星期|禮拜)([一二三四五六日天])';

function clock(m, i, inherit) {
  const part = m[i] || inherit;
  let h = m[i + 1] ? +m[i + 1] : num(m[i + 3]);
  const min = m[i + 1] ? +m[i + 2] : m[i + 4] ? 30 : m[i + 5] ? 15 : m[i + 6] ? num(m[i + 6]) : 0;
  if (h > 24 || min > 59) return null;
  if (h < 12 && /下午|傍晚|晚/.test(part)) h += 12;
  else if (part === '中午' && h < 3) h += 12;
  else if (h === 12 && /晚|凌晨/.test(part)) h = 24;
  else if (!part && !m[i + 1] && h < 7) h += 12; // 沒說上下午時，「三點」通常是下午
  return { part, minutes: h * 60 + min };
}

// 回傳認出的 { title, date, time, endDate, endTime, repeat, remind, tags }，沒認出的欄位是空字串
export function parseQuick(text, now) {
  const today = ymd(now), wd = (now.getDay() + 6) % 7; // 週一是 0
  const out = { title: text, date: '', time: '', endDate: '', endTime: '', repeat: '', remind: false, tags: [] };
  out.title = text.replace(/(^|\s)[#＃]([^\s#＃]+)/g, (all, gap, t) => { if (!isTag(t)) return all; if (!out.tags.includes(t)) out.tags.push(t); return gap; });
  const take = (re, use) => {
    const m = re.exec(out.title);
    if (!m) return false;
    const r = use(m);
    if (r === false) return false;
    out.title = out.title.replace(m[0], ' ');
    return true;
  };
  const day = c => (c === '天' ? 6 : '一二三四五六日'.indexOf(c));
  const date = (y, mo, d) => {
    const s = `${y}-${pad(mo)}-${pad(d)}`, t = midnight(s);
    return !isNaN(t) && ymd(t) === s ? s : null;
  };
  // 沒寫年份而且已經過了，就是明年
  const yearless = (mo, d) => {
    let r = date(now.getFullYear(), mo, d);
    if (!r || r < today) r = date(now.getFullYear() + 1, mo, d);
    if (!r) return false;
    out.date = r;
  };

  take(/(?:記得)?提醒我(?:要)?/, () => { out.remind = true; });

  let later = false;
  take(new RegExp(`(\\d{1,3}|${NUM}|半)\\s*(?:個)?\\s*(分鐘|小時)(?:後|之後|以後)`), m => {
    const n = m[1] === '半' ? 0.5 : num(m[1]);
    const t = new Date(+now + n * (m[2] === '小時' ? 3600000 : 60000));
    out.date = ymd(t); out.time = hm(t); later = true;
  });

  take(/每天|每日/, () => { out.repeat = 'DAILY'; out.date ||= today; })
    || take(new RegExp('每(?:個)?' + WEEK), m => { out.repeat = 'WEEKLY'; out.date = addDays(today, (day(m[1]) - wd + 7) % 7); })
    || take(new RegExp(`每(?:個)?月\\s*(${NUM})[號日]`), m => {
      for (let i = 0; i < 12 && !out.date; i++) { // 找下一個有這一天的月份
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1), s = date(d.getFullYear(), d.getMonth() + 1, num(m[1]));
        if (s && s >= today) out.date = s;
      }
      if (!out.date) return false;
      out.repeat = 'MONTHLY';
    });

  if (!out.date) {
    take(/大後天|後天|明天|明日|今天|今日|(?=今晚|明晚)/, m => {
      const w = m[0] || out.title.substr(m.index, 2);
      out.date = addDays(today, { 大後天: 3, 後天: 2, 明天: 1, 明日: 1, 明晚: 1 }[w] || 0);
    }) || take(new RegExp(`(${NUM}|\\d{1,3})\\s*天(?:後|之後|以後)`), m => { out.date = addDays(today, num(m[1])); })
      || take(new RegExp('(下+|這|本)?(?:個)?' + WEEK), m => {
        const diff = day(m[2]) - wd;
        out.date = addDays(today, m[1]?.[0] === '下' ? diff + 7 * m[1].length : m[1] ? diff : (diff + 7) % 7);
      })
      || take(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/, m => { const d = date(m[1], m[2], m[3]); if (!d) return false; out.date = d; })
      || take(new RegExp(`(${NUM})月(${NUM})[日號]?`), m => yearless(num(m[1]), num(m[2])))
      || take(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/, m => yearless(+m[1], +m[2]));
  }

  if (!later) {
    const set = (a, b) => {
      if (!a) return false;
      const rolls = !out.date && !a.part && a.minutes < now.getHours() * 60 + now.getMinutes();
      if (rolls && a.minutes < 720 && a.minutes + 720 > now.getHours() * 60 + now.getMinutes()) a.minutes += 720; // 下午說「八點」是指晚上
      const base = out.date || (a.minutes < now.getHours() * 60 + now.getMinutes() ? addDays(today, 1) : today);
      const put = n => { const t = midnight(addDays(base, Math.floor(n / 1440))); t.setMinutes(n % 1440); return t; };
      const s = put(a.minutes);
      out.date = ymd(s); out.time = hm(s);
      if (b) {
        let n = b.minutes;
        while (n <= a.minutes) n += n + 720 > a.minutes && n < 720 ? 720 : 1440;
        const e = put(n);
        out.endDate = ymd(e); out.endTime = hm(e);
      }
    };
    take(new RegExp(`${CLOCK}\\s*(?:到|至|-|–|~|～)\\s*${CLOCK}`), m => { const a = clock(m, 1); return set(a, a && clock(m, 8, a.part)); })
      || take(new RegExp(CLOCK), m => set(clock(m, 1)))
      || take(/今晚|明晚/, () => {});
  }
  out.title = out.title.replace(/\s+/g, ' ').replace(/^[\s，,、。的要]+|[\s，,、]+$/g, '');
  return out;
}

// 時間表點一下：第一下是開始，再點晚一點的是結束；其他情況重新選開始。跨日時結束可以比開始早
export function pickSlot(startTime, endTime, t, multiDay) {
  return startTime && !endTime && (multiDay || t > startTime) ? { startTime, endTime: t } : { startTime: t, endTime: '' };
}
// 月曆點一天。choosingEnd 時選的是結束日；否則搬開始日，原本跨幾天就維持幾天
export function pickDay(startDate, endDate, day, choosingEnd) {
  if (choosingEnd && day >= startDate) return { startDate, endDate: day };
  const span = endDate && startDate ? Math.round((midnight(endDate) - midnight(startDate)) / 86400000) : 0;
  return { startDate: day, endDate: endDate && addDays(day, span) };
}

// ---- 看過的月份存下來 ----
export function addMonths(day, n) { // 只用到月份，一律回那個月的 1 號
  const d = midnight(day.slice(0, 8) + '01');
  d.setMonth(d.getMonth() + n);
  return ymd(d);
}
// 某一天所在月份的前一個月到後一個月（月曆格子的範圍，結束日不含）
export const around = day => [monthGrid(addMonths(day, -1))[0], addDays(monthGrid(addMonths(day, 1))[41], 1)];
// 重疊或相接的範圍併成一段，少發幾次請求
export function joinRanges(ranges) {
  const out = [];
  for (const [from, to] of [...ranges].sort()) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = to > last[1] ? to : last[1]; else out.push([from, to]);
  }
  return out;
}
const within = (e, [from, to]) => startOf(e) < midnight(to) && (endOf(e) > midnight(from) || startOf(e) >= midnight(from));
// 剛抓到的範圍整段用新結果取代（別處刪掉的才不會殘留），其他月份留著；取消勾選的日曆一起拿掉
export function mergeEvents(old, fresh, ranges, calIds) {
  const kept = old.filter(e => calIds.includes(e.cal) && !ranges.some(r => within(e, r)));
  return [...new Map([...kept, ...fresh].map(e => [e.key, e])).values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}
// 只存今天前後各 12 個月
export const nearby = (events, today) => events.filter(e => within(e, [addMonths(today, -12), addMonths(today, 13)]));
