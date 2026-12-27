// Google 登入、Tasks（待辦）、Calendar（行程）
import { CLIENT_ID } from './config.js';
import { ymd, midnight, splitTags, joinTags } from './logic.js';
import { demoApi } from './demo.js';
import { host } from './host.js';

const SCOPES = ['tasks', 'calendar.events', 'calendar.calendarlist.readonly'].map(s => 'https://www.googleapis.com/auth/' + s);
const TASKS = 'https://tasks.googleapis.com/tasks/v1/';
const CAL = 'https://www.googleapis.com/calendar/v3/';
const enc = encodeURIComponent;

// ---- 登入 ----
// 用整頁跳轉而不是彈出視窗：裝到 iPhone 主畫面後彈出視窗不可靠。
// 權杖約一小時到期；沒有伺服器就拿不到長期權杖，所以到期前用 prompt=none 無畫面換新。
export const canLogin = !!(host || CLIENT_ID);
let token = JSON.parse(localStorage.getItem('token') || 'null');
export const isDemo = () => !!localStorage.getItem('demo');
export const minutesLeft = () => (isDemo() ? Infinity : token ? (token.exp - Date.now()) / 60000 : 0);
export const canRenew = () => navigator.onLine && !!localStorage.getItem('account');

// 電腦版由主程式開瀏覽器登入，回傳是否成功；網頁版會離開這一頁，不回傳
export async function login(silent) {
  if (host) {
    const t = await host(silent ? 'googleRenew' : 'googleLogin', { hint: localStorage.getItem('account') || '' });
    token = t && { value: t.value, exp: Date.now() + t.expiresIn * 1000 };
    if (token) localStorage.setItem('token', JSON.stringify(token)); else localStorage.removeItem('token');
    return !!token;
  }
  const state = crypto.randomUUID();
  sessionStorage.setItem('state', state);
  sessionStorage.setItem('view', location.hash); // 回來時留在同一頁
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''),
    response_type: 'token',
    scope: SCOPES.join(' '),
    state,
  });
  if (silent) q.set('prompt', 'none');
  const account = localStorage.getItem('account');
  if (account) q.set('login_hint', account);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
}

// 從 Google 跳回來時呼叫。回傳 null（不是跳回來的）、'ok' 或錯誤訊息。
export function finishLogin() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.has('state')) return null;
  history.replaceState(null, '', location.pathname + (sessionStorage.getItem('view') || ''));
  const expected = sessionStorage.getItem('state');
  sessionStorage.removeItem('state');
  if (q.get('state') !== expected) return L('登入驗證不符，請再登入一次。');
  if (q.has('error')) return q.get('error') === 'access_denied' ? L('你取消了授權。') : L('請重新登入 Google。');
  const granted = (q.get('scope') || '').split(' ');
  if (!SCOPES.every(s => granted.includes(s))) return L('授權不完整。登入時請把待辦和日曆的權限都勾選。');
  token = { value: q.get('access_token'), exp: Date.now() + q.get('expires_in') * 1000 };
  localStorage.setItem('token', JSON.stringify(token));
  return 'ok';
}

export async function logout() {
  if (host) await host('googleLogout');
  token = null;
  ['token', 'account', 'snapshot', 'aiKey', 'demo', 'tagColors'].forEach(k => localStorage.removeItem(k));
  sessionStorage.clear();
}

async function api(url, { method = 'GET', body, query } = {}) {
  if (isDemo()) return demoApi(url, { method, body, query });
  if (minutesLeft() <= 0) throw new Error('LOGIN');
  let res;
  try {
    res = await fetch(url + (query ? '?' + new URLSearchParams(query) : ''), {
      method,
      headers: { Authorization: 'Bearer ' + token.value, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error(L('連不上 Google，請檢查網路後再試。'));
  }
  if (res.status === 401) {
    token = null;
    localStorage.removeItem('token');
    throw new Error('LOGIN');
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.error?.message;
    throw new Error(L`Google 沒有接受這個操作（${res.status}）${detail ? '：' + detail : ''}`);
  }
  return res.status === 204 ? null : res.json();
}

async function all(url, query = {}) {
  const items = [];
  let page;
  do {
    const r = await api(url, { query: { ...query, ...(page && { pageToken: page }) } });
    items.push(...(r.items || []));
    page = r.nextPageToken;
  } while (page);
  return items;
}

// ---- 待辦 ----
const todoUrl = t => `${TASKS}lists/${enc(t.list)}/tasks/${enc(t.id)}`;
const due = day => (day ? day + 'T00:00:00.000Z' : null);

export async function getTodos() {
  const lists = await all(TASKS + 'users/@me/lists', { maxResults: 100 });
  const completedMin = midnight(ymd(new Date())).toISOString();
  const found = await Promise.all(lists.flatMap(l => [{ showCompleted: false }, { showCompleted: true, showHidden: true, completedMin }].map(async q =>
    (await all(`${TASKS}lists/${enc(l.id)}/tasks`, { ...q, maxResults: 100 }))
      .filter(t => (t.status === 'completed') === q.showCompleted)
      .map(t => ({ id: t.id, list: l.id, title: t.title || L('（沒有標題）'), due: (t.due || '').slice(0, 10), ...splitTags(t.notes || ''), done: q.showCompleted })))));
  return found.flat();
}
export const addTodo = t => api(TASKS + 'lists/@default/tasks', { method: 'POST', body: { title: t.title, notes: joinTags(t.notes || '', t.tags || []), due: due(t.due) } });
export const updateTodo = (t, { tags, ...c }) => api(todoUrl(t), { method: 'PATCH', body: {
  ...c, ...('due' in c && { due: due(c.due) }), ...((tags || 'notes' in c) && { notes: joinTags(c.notes ?? t.notes, tags || t.tags) }) } });
export const setDone = (t, done) => api(todoUrl(t), { method: 'PATCH', body: done ? { status: 'completed' } : { status: 'needsAction', completed: null } });
export const deleteTodo = t => api(todoUrl(t), { method: 'DELETE' });

// ---- 行程 ----
export async function getCalendars() {
  const cals = await all(CAL + 'users/me/calendarList');
  const main = cals.find(c => c.primary);
  if (main) localStorage.setItem('account', main.id);
  return cals.filter(c => c.primary || c.selected);
}

// from、to 是日期，to 當天不包含
export async function getEvents(cals, from, to) {
  const found = await Promise.all(cals.map(async c =>
    (await all(`${CAL}calendars/${enc(c.id)}/events`, {
      singleEvents: true, orderBy: 'startTime', maxResults: 2500,
      timeMin: midnight(from).toISOString(), timeMax: midnight(to).toISOString(),
    })).map(e => ({
      id: e.id, cal: c.id, key: c.id + '|' + e.id,
      title: e.summary || L('（沒有標題）'),
      allDay: !!e.start.date,
      start: e.start.date || e.start.dateTime,
      end: e.end.date || e.end.dateTime,
      location: e.location || '',
      repeats: !!e.recurringEventId,
      link: e.htmlLink,
      color: c.backgroundColor || '#1f5a4c',
      // 有邀請別人的行程到 Google 日曆改，避免對方沒收到異動通知
      editable: canWrite(c) && !e.attendees && (e.eventType || 'default') === 'default',
      minutes: (e.reminders?.useDefault ? c.defaultReminders || [] : e.reminders?.overrides || [])
        .filter(r => r.method === 'popup').map(r => r.minutes),
    }))));
  return found.flat();
}

const reminders = minutes => ({ useDefault: false, overrides: minutes === null ? [] : [{ method: 'popup', minutes }] });
const eventBody = e => ({
  ...(e.title && { summary: e.title }),
  ...(e.notes && { description: e.notes }),
  ...(e.location && { location: e.location }),
  ...(e.start && { start: e.start, end: e.end }),
  ...(e.repeat && { recurrence: ['RRULE:FREQ=' + e.repeat] }),
  ...(e.reminder !== undefined && { reminders: reminders(e.reminder) }),
});
export function addEvent(e) {
  const body = eventBody(e);
  // Google 規定重複行程要附時區
  if (e.repeat && e.start.dateTime) body.start.timeZone = body.end.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return api(`${CAL}calendars/${enc(e.cal || 'primary')}/events`, { method: 'POST', body });
}
export function updateEvent(old, c) {
  const body = eventBody(c);
  // 整天與有時間互換時，要把另一種欄位清掉
  if (body.start) for (const k of ['start', 'end']) body[k] = { date: null, dateTime: null, ...body[k] };
  return api(`${CAL}calendars/${enc(old.cal)}/events/${enc(old.id)}`, { method: 'PATCH', body });
}
// 換分類就是搬到另一個日曆。用 Google 的搬移，不是刪掉重建，所以連結和提醒都還在
export const canWrite = c => ['owner', 'writer'].includes(c.accessRole);
export const moveEvent = (e, cal) => api(`${CAL}calendars/${enc(e.cal)}/events/${enc(e.id)}/move`, { method: 'POST', query: { destination: cal } });
export const deleteEvent = e => api(`${CAL}calendars/${enc(e.cal)}/events/${enc(e.id)}`, { method: 'DELETE' });
