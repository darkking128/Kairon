'use strict';
const $ = s => document.querySelector(s);
const PRESETS = {
  gmail: ['imap.gmail.com', 993, 'smtp.gmail.com', 465, L('到 Google 帳戶開啟兩步驟驗證後，在「應用程式密碼」產生 16 碼貼上。')],
  icloud: ['imap.mail.me.com', 993, 'smtp.mail.me.com', 587, L('到 appleid.apple.com 產生「App 專用密碼」。')],
  yahoo: ['imap.mail.yahoo.com', 993, 'smtp.mail.yahoo.com', 465, L('到 Yahoo 帳戶安全性產生「應用程式密碼」。')],
  other: ['', 993, '', 465, L('Outlook.com / Microsoft 365 不再接受密碼登入，這版連不上。')],
};
let state, account = null, folders = [], folder = 'INBOX', listing = { rows: [], total: 0, validity: 0 };
let limit = 200, query = '', current = null, loadSeq = 0, viewSeq = 0, category = '', snoozeView = false;
const checked = new Set();

// ---- 和主程式溝通 ----
// 這頁是 Kairon 主畫面裡的一格，主程式只聽最外層的訊息
const webview = parent.chrome.webview;
const pending = new Map();
let nextId = 0;
function call(cmd, args = {}) {
  return new Promise((ok, fail) => {
    pending.set(++nextId, { ok, fail });
    webview.postMessage({ id: nextId, cmd, args });
  });
}
webview.addEventListener('message', e => {
  const m = e.data;
  if (m.event === 'new') { if (m.account === account && !query) refresh(); return; }
  if (m.event === 'snooze') { state.snoozes = m.snoozes; renderFolders(); renderList(); return; }
  const p = pending.get(m.id);
  pending.delete(m.id);
  if (p) m.ok ? p.ok(m.data) : p.fail(new Error(m.error));
});

// ---- 小工具 ----
function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter(c => c != null));
  return n;
}
let toastTimer;
function toast(text, label, action, ms = 5000) {
  const t = $('#toast');
  t.replaceChildren(el('span', { textContent: text }));
  if (label) t.append(el('button', { textContent: label, onclick: () => { t.hidden = true; action(); } }));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, ms);
}
const fail = e => toast(e.message, null, null, 8000);
const when = ms => {
  const d = new Date(ms), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })
    : d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}/${d.getDate()}` : d.toLocaleDateString(LOCALE);
};
const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB';
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const role = () => folders.find(f => f.path === folder)?.role || '';

// ---- 圖示、顏色 ----
const ICONS = {
  inbox: 'M4 4h16v16H4z M4 13h4l1 3h6l1-3h4', star: 'M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.8 6.4 20l1.3-6.2L3 9.5l6.3-.7z',
  send: 'M21 3L3 10l7 4 4 7z M10 14l11-11', file: 'M6 3h8l5 5v13H6z M14 3v5h5', archive: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6', junk: 'M8 3h8l5 5v8l-5 5H8l-5-5V8z M12 8v5 M12 16v.5',
  folder: 'M3 6h6l2 2h10v11H3z', tag: 'M3 3h8l10 10-8 8L3 11z M7.5 7.5v.1', clock: 'M12 3a9 9 0 1 0 .1 0z M12 7v5l3 2',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4', search: 'M11 4a7 7 0 1 0 .1 0z M16 16l5 5', plus: 'M12 5v14 M5 12h14', chevron: 'M9 5l7 7-7 7', todo: 'M4 6.5l2 2 3.5-4 M4 16.5l2 2 3.5-4 M13 7h8 M13 17h8',
  reply: 'M9 7l-5 5 5 5 M4 12h10a6 6 0 0 1 6 6v1', replyall: 'M12 7l-5 5 5 5 M7 7l-5 5 5 5 M7 12h8a6 6 0 0 1 6 6v1',
  forward: 'M15 7l5 5-5 5 M20 12H10a6 6 0 0 0-6 6v1', mail: 'M3 5h18v14H3z M3 6l9 7 9-7', clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.5 7',
  gear: 'M12 9a3 3 0 1 0 .1 0z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2',
  dots: 'M5 12h.1 M12 12h.1 M19 12h.1', download: 'M12 4v11 M7 11l5 5 5-5 M5 20h14',
};
function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'i ' + cls);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
const hue = text => [...text].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 7);
function avatar(name, cls = '') {
  const a = el('span', { className: 'avatar ' + cls, textContent: [...name.replace(/^["'\s]+/, '')][0]?.toUpperCase() || '?' });
  a.style.setProperty('--h', hue(name));
  return a;
}
const COLORS = ['#d85a30', '#1d9e75', '#7f77dd', '#d4537e', '#378add', '#ba7517', '#639922', '#878787'];
const colorOf = label => state.labelColors[label] || COLORS[hue(label) % COLORS.length];
function chip(label, onRemove) {
  const c = el('span', { className: 'chip', textContent: label });
  c.style.setProperty('--c', colorOf(label));
  if (onRemove) c.append(el('button', { textContent: '×', ariaLabel: L('移除標籤 ') + label, onclick: onRemove }));
  return c;
}
const iconButton = (name, title, onclick, cls = '') => el('button', { className: 'icon', title, ariaLabel: title, onclick: e => { e.stopPropagation(); onclick(e); } }, icon(name, cls));

// ---- 帳號與資料夾 ----
function applyState(s) {
  state = s;
  document.documentElement.dataset.theme = s.theme;
  parent.document.documentElement.style.colorScheme = s.theme === 'auto' ? '' : s.theme;
  document.querySelectorAll('iframe').forEach(paint);
  const sel = $('#account');
  sel.replaceChildren(...s.accounts.map(a => el('option', { value: a.id, textContent: a.email })));
  if (!s.accounts.some(a => a.id === account)) account = s.accounts[0]?.id ?? null;
  sel.value = account ?? '';
  const me = s.accounts.find(a => a.id === account);
  $('#myavatar').replaceWith(Object.assign(avatar(me?.name || me?.email || '?', 'small'), { id: 'myavatar' }));
}

const gmail = () => !!state.accounts.find(a => a.id === account)?.gmail;
const userFolders = () => folders.filter(f => f.role === '');
const inbox = () => role() === 'inbox' || folder === 'INBOX';

async function selectAccount(id) {
  account = id; folder = 'INBOX'; query = ''; $('#search').value = '';
  folders = []; listing = { rows: [], total: 0, validity: 0 }; limit = 200;
  applyState(state);
  clearView(); renderFolders(); renderList();
  if (id) await openFolder('INBOX');
}

async function openFolder(path, tab) {
  folder = path; limit = 200; query = ''; $('#search').value = ''; snoozeView = false;
  category = tab ?? (path === 'INBOX' && gmail() ? 'primary' : '');
  checked.clear(); clearView();
  listing = { rows: [], total: 0, validity: 0 };
  renderFolders(); renderTabs(); renderList();
  const acc = account, seq = ++loadSeq;
  const cache = await call('cached', { account: acc, folder: path, category });
  if (seq !== loadSeq) return;
  if (!folders.length) folders = cache.folders;
  if (cache.list) listing = cache.list;
  renderFolders(); renderList();
  await refresh();
}

async function refresh() {
  if (!account || snoozeView) return;
  const acc = account, path = folder, seq = ++loadSeq, q = query;
  $('#status').textContent = q ? L('搜尋中…') : L('收信中…');
  try {
    const list = q ? await call('search', { account: acc, folder: path, query: q })
                   : await call('list', { account: acc, folder: path, limit, category });
    if (seq !== loadSeq) return;
    listing = list;
    renderList();
    prefetch(seq);
    const f = await call('folders', { account: acc });
    if (seq !== loadSeq) return;
    folders = f;
    renderFolders(); renderList();
    $('#status').textContent = q ? L`找到 ${list.rows.length} 封` : L`共 ${list.total} 封`;
  } catch (e) {
    if (seq === loadSeq) $('#status').textContent = L('連線失敗（顯示的是上次的內容）：') + e.message;
    return false;
  }
}

// 先在背景下載最上面幾封，點開就不用等。有附件的可能很大，不預先抓
async function prefetch(seq) {
  const ref = { account, folder, validity: listing.validity };
  try {
    for (const { rows: [r] } of visibleThreads().slice(0, 15)) {
      if (seq !== loadSeq) return;
      if (!r.attach) await call('prefetch', { ...ref, uid: r.uid });
    }
  } catch { /* 點開時會再下載一次並顯示錯誤 */ }
}

const ROLE_NAMES = { inbox: L('收件匣'), starred: L('已加星號'), important: L('重要郵件'), sent: L('寄件備份'), drafts: L('草稿'), archive: L('封存'), all: L('所有郵件'), junk: L('垃圾郵件'), trash: L('垃圾桶') };
const ROLE_ICONS = { inbox: 'inbox', starred: 'star', important: 'tag', sent: 'send', drafts: 'file', archive: 'archive', all: 'archive', junk: 'junk', trash: 'trash' };
const folderName = f => ROLE_NAMES[f.role] || f.name;

function navItem(mark, name, count, on, onclick) {
  return el('button', { className: 'navitem' + (on ? ' on' : ''), onclick }, mark, el('span', { className: 'name', textContent: name }),
    count > 0 ? el('span', { className: 'n', textContent: count }) : null);
}

// 上層標籤的路徑：去掉自己的名稱和前面的分隔符號。上層不在清單裡就當成最外層
const parentOf = f => userFolders().find(p => p.path === f.path.slice(0, -f.name.length - 1));

// 展開了哪些標籤，記在這台電腦；'' 代表整個標籤區，預設展開，其他預設收合
const foldKey = () => 'folds-' + account;
const folds = () => JSON.parse(localStorage.getItem(foldKey()) || '{"":true}');
function toggleFold(path) {
  const now = folds();
  localStorage.setItem(foldKey(), JSON.stringify({ ...now, [path]: !now[path] }));
  renderFolders();
  $(`[data-fold="${CSS.escape(path)}"]`).focus();
}
function foldButton(path, name, open, ...content) {
  const b = el('button', { className: path ? 'fold' : 'heading', ariaExpanded: open, onclick: () => toggleFold(path) }, icon('chevron'), ...content);
  if (path) b.ariaLabel = (open ? L('收合') : L('展開')) + name;
  b.dataset.fold = path;
  return b;
}
function branches(item) {
  const open = folds(), children = new Map();
  for (const f of userFolders()) {
    const p = parentOf(f)?.path ?? '';
    children.set(p, [...(children.get(p) || []), f]);
  }
  const unread = f => f.unread > 0 || (children.get(f.path) || []).some(unread);
  const walk = (path, depth) => (children.get(path) || []).flatMap(f => {
    const n = item(f), box = el('div', { className: 'branch' },
      children.has(f.path) ? foldButton(f.path, folderName(f), !!open[f.path]) : el('span', { className: 'fold' }), n,
      iconButton('dots', L`「${folderName(f)}」的選項`, e => { const r = e.currentTarget.getBoundingClientRect(); folderMenu({ clientX: r.left, clientY: r.bottom }, f); }));
    n.classList.toggle('unread', unread(f)); // 收合時，底下有未讀也看得出來
    box.style.setProperty('--depth', depth);
    return [box, ...(open[f.path] ? walk(f.path, depth + 1) : [])];
  });
  return open[''] ? walk('', 0) : [];
}

function renderFolders() {
  parent.postMessage({ unread: folders.find(f => f.role === 'inbox')?.unread || 0 }, location.origin);
  const item = f => {
    let mark = icon(ROLE_ICONS[f.role] || 'folder');
    if (!f.role && gmail()) { mark = el('span', { className: 'label' }); mark.style.background = colorOf(f.path); }
    const n = navItem(mark, folderName(f), f.role === 'sent' || f.role === 'trash' || f.role === 'all' ? 0 : f.unread,
      !snoozeView && f.path === folder, () => openFolder(f.path).catch(fail));
    n.dataset.path = f.path;
    if (f.role === '') n.oncontextmenu = e => { e.preventDefault(); folderMenu(e, f); };
    dropTarget(n, keys => dropOn(f, keys));
    return n;
  };
  const snoozed = state.snoozes.filter(x => x.account === account);
  const system = folders.filter(f => f.role !== '').map(item);
  if (account) {
    const snooze = navItem(icon('clock'), L('稍後提醒'), snoozed.length, snoozeView, () => { snoozeView = true; checked.clear(); clearView(); renderFolders(); renderTabs(); renderList(); });
    dropTarget(snooze, keys => snoozeMenu(lastDrop, keys));
    system.splice(1, 0, snooze);
  }
  const kind = gmail() ? L('標籤') : L('資料夾');
  $('#folders').replaceChildren(...system,
    ...(folders.length ? [el('div', { className: 'section' }, foldButton('', kind, folds()[''], kind),
      iconButton('plus', L`新增${kind}`, () => newFolder()))] : []),
    ...branches(item));
}

const TABS = [['primary', L('主要')], ['promotions', L('促銷')], ['social', L('社群')], ['updates', L('更新')], ['', L('全部')]];
function renderTabs() {
  const show = gmail() && folder === 'INBOX' && !query && !snoozeView;
  $('#tabs').hidden = !show;
  $('#tabs').replaceChildren(...TABS.map(([key, name]) => el('button', { textContent: name, role: 'tab', className: category === key ? 'on' : '', ariaSelected: category === key, onclick: () => openFolder('INBOX', key).catch(fail) })));
}

// ---- 清單（同一串合成一列） ----
function threads() {
  const map = new Map();
  for (const r of listing.rows) {
    if (!map.has(r.thread)) map.set(r.thread, []);
    map.get(r.thread).push(r); // rows 已是新到舊
  }
  return [...map.entries()].map(([key, rows]) => ({ key, rows }));
}

function visibleThreads() {
  const all = threads();
  if (folder !== 'INBOX' || query) return all;
  const hidden = new Set(state.snoozes.filter(x => x.account === account).map(x => x.thread));
  return all.filter(t => !hidden.has(t.key));
}

// Gmail 在標籤資料夾裡不會回報「目前這個標籤」，自己補上
const labelsOf = t => {
  const set = new Set(t.rows.flatMap(r => r.labels || []));
  if (gmail() && userFolders().some(f => f.path === folder)) set.add(folder);
  return [...set].filter(l => !folders.some(f => f.path === l && f.role));
};

function renderList() {
  if (snoozeView) return renderSnoozed();
  const box = $('#list'), top = box.scrollTop;
  const all = visibleThreads();
  for (const k of checked) if (!all.some(t => t.key === k)) checked.delete(k);
  box.replaceChildren(...all.map(t => {
    const r = t.rows[0];
    const outgoing = role() === 'sent' || role() === 'drafts';
    const names = outgoing ? L('給 ') + r.to : [...new Set(t.rows.map(x => x.from).reverse())].join(L('、'));
    const star = t.rows.some(x => x.star);
    const face = avatar(outgoing ? r.to : r.from);
    face.title = L('勾選');
    face.onclick = e => { e.stopPropagation(); toggle(t.key); };
    if (checked.has(t.key)) face.textContent = '✓';
    const row = el('div', { className: 'row' + (current === t.key ? ' on' : '') + (checked.has(t.key) ? ' checked' : '') + (t.rows.some(x => x.unread) ? ' unread' : ''), role: 'option', tabIndex: 0, ariaSelected: current === t.key, draggable: true },
      face,
      el('div', { className: 'text' },
        el('div', { className: 'top' }, el('div', { className: 'who', textContent: names + (t.rows.length > 1 ? ` (${t.rows.length})` : '') }), el('div', { className: 'when', textContent: when(r.date) })),
        el('div', { className: 'subject', textContent: r.subject || L('（無主旨）') }),
        el('div', { className: 'tags' }, ...labelsOf(t).map(l => chip(l)), t.rows.some(x => x.attach) ? icon('clip') : null, star ? icon('star', 'on') : null)),
      el('div', { className: 'hoverbar' },
        iconButton('archive', L('封存'), () => act('archive', [t.key])), iconButton('trash', L('刪除'), () => act('trash', [t.key])),
        iconButton('clock', L('稍後提醒'), e => snoozeMenu(e, [t.key])), iconButton('star', L('星號'), () => act('star', [t.key]), star ? 'on' : '')));
    row.onclick = e => e.ctrlKey ? toggle(t.key) : openThread(t.key).catch(fail);
    row.oncontextmenu = e => { e.preventDefault(); rowMenu(e, checked.has(t.key) ? [...checked] : [t.key]); };
    row.ondragstart = e => {
      dragKeys = checked.has(t.key) ? [...checked] : [t.key];
      e.dataTransfer.setData('text/plain', r.subject);
      e.dataTransfer.effectAllowed = 'copyMove';
      row.classList.add('dragging');
    };
    row.ondragend = () => { dragKeys = null; row.classList.remove('dragging'); };
    row.dataset.key = t.key;
    return row;
  }));
  if (!all.length) box.append(el('p', { className: 'empty' }, icon('inbox'), account ? L('這裡沒有信') : L('還沒有帳號')));
  if (!query && listing.rows.length < listing.total)
    box.append(el('button', { className: 'more', textContent: L('載入更多'), onclick: () => { limit += 200; refresh(); } }));
  box.scrollTop = top;
  const bulk = $('#bulk');
  bulk.hidden = !checked.size;
  const sel = () => [...checked];
  bulk.replaceChildren(el('span', { textContent: L`已選 ${checked.size}` }),
    iconButton('archive', L('封存'), () => act('archive', sel())), iconButton('trash', L('刪除'), () => act('trash', sel())),
    iconButton('mail', L('標為已讀'), () => act('read', sel())), iconButton('tag', gmail() ? L('標籤') : L('移到'), e => labelMenu(e, sel())),
    iconButton('dots', L('更多'), e => rowMenu(e, sel())));
}

function renderSnoozed() {
  $('#bulk').hidden = true;
  const items = state.snoozes.filter(x => x.account === account).sort((a, b) => a.until - b.until);
  $('#list').replaceChildren(...items.map(x => el('div', { className: 'row' }, avatar(x.from),
    el('div', { className: 'text' },
      el('div', { className: 'who', textContent: x.from }),
      el('div', { className: 'subject', textContent: x.subject }),
      el('div', { className: 'when', textContent: L('提醒時間 ') + new Date(x.until).toLocaleString(LOCALE) })),
    el('button', { textContent: L('取消'), onclick: async () => { applyState(await call('snooze', { account, thread: x.thread, until: 0 })); renderFolders(); renderList(); } }))));
  if (!items.length) $('#list').append(el('p', { className: 'empty' }, icon('clock'), L('沒有等著提醒的信')));
  $('#status').textContent = L('稍後提醒只記在這台電腦');
}

// ---- 拖曳、右鍵選單、標籤 ----
let dragKeys = null, lastDrop = { clientX: 200, clientY: 200 };
function dropTarget(node, onDrop) {
  node.ondragover = e => { if (!dragKeys) return; e.preventDefault(); node.classList.add('drop'); };
  node.ondragleave = () => node.classList.remove('drop');
  node.ondrop = e => {
    e.preventDefault();
    node.classList.remove('drop');
    lastDrop = { clientX: e.clientX, clientY: e.clientY };
    if (dragKeys) onDrop(dragKeys);
    dragKeys = null;
  };
}

// 拖到資料夾：Gmail 的自訂資料夾就是標籤（加上去），其他都是移動
function dropOn(f, keys) {
  if (f.path === folder) return;
  if (gmail() && !f.role) return setLabel(keys, f.path, true);
  if (f.role === 'starred') return act('star', keys, true);
  if (f.role === 'trash') return act('trash', keys);
  if (f.role === 'junk') return act('junk', keys);
  if (f.role === 'sent' || f.role === 'drafts') return toast(L('不能移到') + folderName(f));
  return act('move', keys, f.path);
}

async function setLabel(keys, label, on) {
  const picked = keys.map(thread).filter(Boolean);
  const rows = picked.flatMap(t => t.rows);
  if (!rows.length) return;
  // 正在看這個標籤時，拿掉它等於移回所有郵件
  if (!on && label === folder) {
    const all = folders.find(f => f.role === 'all');
    return all && act('move', keys, all.path);
  }
  try {
    await call('label', { account, folder, uids: rows.map(r => r.uid), label, on });
    rows.forEach(r => r.labels = on ? [...new Set([...(r.labels || []), label])] : (r.labels || []).filter(l => l !== label));
    checked.clear(); renderList();
    if (keys.includes(current)) openThread(current).catch(fail);
    toast(on ? L`已加上「${label}」` : L`已移除「${label}」`, on ? L('復原') : null, on ? () => setLabel(keys, label, false) : null);
  } catch (e) { fail(e); }
}

function menu(e, ...items) {
  const m = $('#menu');
  m.replaceChildren(...items.filter(Boolean));
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(e.clientX, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(4, Math.min(e.clientY, innerHeight - r.height - 8)) + 'px';
  m.querySelector('button')?.focus();
}
const closeMenu = () => $('#menu').hidden = true;
const entry = (name, text, onclick, mark) => el('button', { role: 'menuitem', onclick: e => { e.stopPropagation(); closeMenu(); onclick(e); } },
  name ? icon(name) : null, el('span', { textContent: text }), mark ? el('span', { className: 'check', textContent: mark }) : null);
document.addEventListener('mousedown', e => { if (!e.target.closest('#menu')) closeMenu(); });

function labelMenu(e, keys) {
  const at = { clientX: e.clientX, clientY: e.clientY };
  if (!gmail())
    return menu(at, el('div', { className: 'section', textContent: L('移到') }),
      ...folders.filter(f => f.path !== folder && !['sent', 'drafts'].includes(f.role)).map(f => entry(ROLE_ICONS[f.role] || 'folder', folderName(f), () => act('move', keys, f.path))),
      entry('plus', L('新增資料夾'), () => newFolder(path => act('move', keys, path))));
  const picked = keys.map(thread).filter(Boolean);
  menu(at, el('div', { className: 'section', textContent: L('標籤') }),
    ...userFolders().map(f => {
      const has = picked.every(t => labelsOf(t).includes(f.path));
      return entry('tag', f.name, () => setLabel(keys, f.path, !has), has ? '✓' : '');
    }),
    entry('plus', L('新增標籤'), () => newFolder(path => setLabel(keys, path, true))));
}

function rowMenu(e, keys) {
  const at = { clientX: e.clientX, clientY: e.clientY };
  menu(at,
    entry('archive', L('封存'), () => act('archive', keys)),
    entry('trash', L('刪除'), () => act('trash', keys)),
    entry('junk', L('標為垃圾郵件'), () => act('junk', keys)),
    entry('mail', L('標為已讀'), () => act('read', keys)),
    entry('mail', L('標為未讀'), () => act('unread', keys)),
    entry('star', L('加上／取消星號'), () => act('star', keys)),
    keys.length === 1 && entry('todo', L('記成待辦或行程'), () => toButler(keys[0])),
    entry('clock', L('稍後提醒…'), () => snoozeMenu(at, keys)),
    entry('tag', gmail() ? L('標籤…') : L('移到…'), () => labelMenu(at, keys)));
}

function snoozeMenu(e, keys) {
  if (folder !== 'INBOX') return toast(L('稍後提醒只能用在收件匣'));
  const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const monday = (8 - new Date().getDay()) % 7 || 7;
  const choices = [[L('3 小時後'), Date.now() + 3 * 3600000], [L('今天晚上 8 點'), at(0, 20)], [L('明天早上 8 點'), at(1, 8)], [L('下週一早上 8 點'), at(monday, 8)]];
  menu(e, el('div', { className: 'section', textContent: L('稍後提醒') }),
    ...choices.filter(c => c[1] > Date.now()).map(([text, until]) => entry('clock', text, async () => {
      for (const key of keys) {
        const t = thread(key);
        if (t) applyState(await call('snooze', { account, thread: key, until, from: t.rows[0].from, subject: t.rows[0].subject }));
      }
      checked.clear();
      if (keys.includes(current)) clearView();
      renderFolders(); renderList();
      toast(L('到時候會提醒你'));
    })));
}

function ask(label, value = '') {
  const d = $('#ask'), input = $('#askinput');
  $('#asklabel').firstChild.textContent = label;
  input.value = value;
  d.returnValue = '';
  d.showModal();
  input.select();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'ok' ? input.value.trim() : ''), { once: true }));
}

async function reloadFolders() { folders = await call('folders', { account }); renderFolders(); }

async function newFolder(then) {
  const name = await ask(gmail() ? L('標籤名稱') : L('資料夾名稱'));
  if (!name) return;
  try {
    await call('createFolder', { account, name });
    await reloadFolders();
    then?.(folders.find(f => f.role === '' && (f.path === name || f.name === name))?.path ?? name);
  } catch (e) { fail(e); }
}

function folderMenu(e, f) {
  const kind = gmail() ? L('標籤') : L('資料夾');
  const swatches = gmail() ? el('div', { className: 'swatches' }, ...COLORS.map(color => {
    const b = el('button', { ariaLabel: L('顏色 ') + color, onclick: async () => { closeMenu(); applyState(await call('labelColor', { label: f.path, color })); renderFolders(); renderList(); } });
    b.style.background = color;
    return b;
  })) : null;
  menu(e, swatches,
    entry('edit', L('重新命名'), async () => {
      const name = await ask(L('新名稱'), f.name);
      if (!name || name === f.name) return;
      try { await call('renameFolder', { account, path: f.path, name }); await reloadFolders(); await openFolder('INBOX'); } catch (err) { fail(err); }
    }),
    entry('trash', L`刪除${kind}`, async () => {
      if (!confirm(gmail() ? L`刪除標籤「${f.name}」？信件不會刪掉。` : L`刪除資料夾「${f.name}」？`)) return;
      try { await call('deleteFolder', { account, path: f.path }); await openFolder('INBOX'); await reloadFolders(); } catch (err) { fail(err); }
    }));
}

function toggle(key) { checked.has(key) ? checked.delete(key) : checked.add(key); renderList(); }

// ---- 交給 Kairon：打開新增視窗，標題裡的日期時間由 Kairon 辨識 ----
function toButler(key) {
  const r = thread(key)?.rows[0];
  if (r) parent.postMessage({ capture: { title: r.subject || L`回覆 ${r.from}`, notes: L`${r.from} <${r.fromAddr}> 的信，${new Date(r.date).toLocaleDateString(LOCALE)}` } }, location.origin);
}

// ---- 讀信 ----
function clearView() { current = null; viewSeq++; $('#view').replaceChildren(el('p', { className: 'empty' }, icon('mail'), L('選一封信來讀'))); }
const thread = key => threads().find(t => t.key === key);

async function openThread(key) {
  const t = thread(key);
  if (!t) return clearView();
  current = key;
  const seq = ++viewSeq, acc = account, path = folder, validity = listing.validity;
  renderList();
  $('#list .row.on')?.scrollIntoView({ block: 'nearest' });
  const view = $('#view');
  const rows = [...t.rows].reverse();
  const latest = rows.at(-1);
  const star = t.rows.some(r => r.star);
  const actions = el('div', { className: 'toolbar' },
    iconButton('archive', L('封存 (e)'), () => act('archive', [key])), iconButton('trash', L('刪除 (#)'), () => act('trash', [key])),
    iconButton('junk', L('垃圾郵件'), () => act('junk', [key])), iconButton('mail', L('標為未讀 (u)'), () => act('unread', [key])),
    iconButton('clock', L('稍後提醒 (b)'), e => snoozeMenu(e, [key])), iconButton('tag', gmail() ? L('標籤 (l)') : L('移到 (l)'), e => labelMenu(e, [key])),
    iconButton('todo', L('記成待辦或行程 (t)'), () => toButler(key)),
    el('span', { className: 'gap' }),
    iconButton('star', L('星號 (s)'), e => { const b = e.currentTarget; act('star', [key]).then(() => b.classList.toggle('on', !!thread(key)?.rows.some(r => r.star))); b.classList.toggle('on'); }, star ? 'on' : ''),
    iconButton('reply', L('回覆 (r)'), () => reply('reply')), iconButton('replyall', L('全部回覆 (a)'), () => reply('all')), iconButton('forward', L('轉寄 (f)'), () => reply('forward')));
  const cards = rows.map((r, i) => {
    const content = el('div');
    const card = el('div', { className: 'msg' },
      el('button', { className: 'head' }, avatar(r.from), el('b', { className: 'who', textContent: r.from }), el('span', { className: 'when', textContent: new Date(r.date).toLocaleString(LOCALE) })),
      content);
    const load = async () => {
      if (content.childElementCount) return;
      content.append(el('div', { className: 'meta', textContent: L('讀取中…') }));
      try {
        const b = await call('read', { account: acc, folder: path, validity, uid: r.uid });
        content.replaceChildren(...renderBody(b, { account: acc, folder: path, validity, uid: r.uid }));
      } catch (e) { content.replaceChildren(el('div', { className: 'meta error', textContent: e.message })); }
    };
    card.firstChild.onclick = () => content.childElementCount ? content.replaceChildren() : load();
    if (i === rows.length - 1 || r.unread) load();
    return card;
  });
  view.replaceChildren(actions, el('h1', { textContent: latest.subject || L('（無主旨）') }),
    el('div', { className: 'tags' }, ...labelsOf(t).map(l => chip(l, () => setLabel([key], l, false)))), ...cards,
    el('button', { className: 'quick', onclick: () => reply('reply') }, icon('reply'), L`回覆 ${latest.from}…`));
  view.scrollTop = 0;
  const unread = t.rows.filter(r => r.unread);
  if (unread.length && seq === viewSeq) {
    unread.forEach(r => r.unread = false);
    renderList();
    await call('flag', { account: acc, folder: path, uids: unread.map(r => r.uid), flag: 'read', on: true });
    const f = folders.find(x => x.path === path);
    if (f && acc === account) { f.unread = Math.max(0, f.unread - unread.length); renderFolders(); }
  }
}

// 深色時把整封信反相，圖片再反回來維持原色
// shortcut: 本來就設計成深底的信會變亮，常遇到時再依背景亮度判斷
function paint(frame) {
  const dark = getComputedStyle(document.documentElement).colorScheme === 'dark';
  frame.classList.toggle('dark', dark);
  frame.contentDocument?.documentElement?.classList.toggle('butler-dark', dark);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => document.querySelectorAll('iframe').forEach(paint));

function mailDocument(b, images) {
  const body = b.html || `<pre style="white-space:pre-wrap;font:inherit">${esc(b.text)}</pre>`;
  // 預設擋遠端圖片（追蹤像素）；腳本因 sandbox 一律不執行
  // 被擋的遠端圖片換成淡灰色空框，不要看起來像壞掉
  const blank = images ? '' : `img[src^="http" i],img[src^="//"]{content:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><rect width='100%' height='100%' fill='%23eeeeee'/></svg>")}`;
  // break-word 和固定的圖片上限：不讓表格欄位被壓到一個字母寬。最後一條讓設了 height:100% 的信也量得到高度
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https: http:' : ''}">
<style>body{margin:12px;font:14px/1.5 "Segoe UI","Microsoft JhengHei",sans-serif;color:#111;overflow-wrap:break-word}img{max-width:calc(100vw - 24px);height:auto}html:root,html:root>body{height:auto!important;min-height:0!important;overflow:visible!important}${blank}.butler-dark :is(img,video){filter:invert(1) hue-rotate(180deg)}</style>${body}`;
}

function renderBody(b, ref) {
  b.ref = ref;
  const sender = b.fromAddr.toLowerCase();
  let images = state.imageSenders.includes(sender);
  const frame = el('iframe', { title: L('信件內容'), sandbox: 'allow-same-origin' });
  frame.style.height = '40px';
  paint(frame);
  let fit = () => {};
  const setup = d => {
    if (d.ready) return;
    d.ready = true;
    paint(frame);
    // 信件自己的深色樣式會跟反相打架，一律用淺色版
    for (const sheet of d.styleSheets) {
      try {
        for (let i = sheet.cssRules.length; i--;)
          if (/prefers-color-scheme:\s*dark/.test(sheet.cssRules[i].media?.mediaText)) sheet.deleteRule(i);
      } catch { /* 被安全政策擋下的外部樣式表（Google 信常連字型）讀不到，跳過就好 */ }
    }
    fit = () => {
      const page = d.documentElement;
      frame.style.height = '0';
      frame.style.height = page.scrollHeight + 1 + (page.scrollWidth > page.clientWidth ? 17 : 0) + 'px'; // 1 是小數進位，17 是橫向捲軸
    };
    fit();
    d.addEventListener('load', fit, true); // 圖片一張張到了就再量
    d.addEventListener('error', fit, true);
    d.addEventListener('keydown', onKey);
    d.addEventListener('click', e => {
      const a = e.target.closest?.('a[href]');
      if (!a) return;
      e.preventDefault();
      if (a.protocol === 'mailto:') compose({ to: decodeURIComponent(a.pathname) });
      else if (a.protocol === 'http:' || a.protocol === 'https:')
        toast(L('開啟 ') + a.hostname + L(' ？'), L('開啟'), () => window.open(a.href), 10000);
    }, true);
  };
  // onload 要等所有圖片（有的永遠不回應），所以內容一解析好就先接手
  const show = withImages => {
    const before = frame.contentDocument;
    frame.srcdoc = mailDocument(b, withImages);
    let tries = 0;
    const wait = () => {
      const d = frame.contentDocument;
      if (d && d !== before && d.URL === 'about:srcdoc' && d.body && d.readyState !== 'loading') setup(d);
      else if (++tries < 100) setTimeout(wait, 50);
    };
    wait();
  };
  frame.onload = () => { setup(frame.contentDocument); paint(frame); fit(); };
  show(images);
  const bar = !images && /<img[^>]+src\s*=\s*["']?https?:|url\(\s*["']?https?:/i.test(b.html)
    ? el('div', { className: 'bar' }, el('span', { textContent: L('已擋下遠端圖片') }),
        el('button', { textContent: L('這次顯示'), onclick: () => { show(true); bar.hidden = true; } }),
        el('button', { textContent: L('一律顯示這位寄件者'), onclick: async () => { applyState(await call('allowImages', { sender })); show(true); bar.hidden = true; } }))
    : null;
  const atts = b.attachments.length ? el('div', { className: 'atts' }, ...b.attachments.map(a =>
    el('button', { title: L('另存新檔'), onclick: () => call('saveAttachment', { ...ref, index: a.index }).then(ok => ok && toast(L('已儲存'))).catch(fail) },
      icon('file'), el('span', {}, a.name, el('small', { textContent: size(a.size) })), icon('download')))) : null;
  return [el('div', { className: 'meta', textContent: `${b.fromAddr} → ${b.to}${b.cc ? L('　副本：') + b.cc : ''}` }), bar, atts, frame].filter(Boolean);
}

// ---- 信件操作 ----
async function act(what, keys, target) {
  const rows = keys.flatMap(k => thread(k)?.rows ?? []);
  if (!rows.length) return;
  const uids = rows.map(r => r.uid), ref = { account, folder };
  try {
    if (what === 'star' || what === 'read' || what === 'unread') {
      const flag = what === 'star' ? 'star' : 'read';
      const on = what === 'star' ? target === true || !rows.some(r => r.star) : what === 'read';
      // 先改畫面再送出，失敗就改回來
      const field = what === 'star' ? 'star' : 'unread', before = rows.map(r => r[field]);
      rows.forEach(r => r[field] = what === 'star' ? on : !on);
      if (what === 'unread') clearView();
      checked.clear(); renderList();
      try { await call('flag', { ...ref, uids, flag, on }); }
      catch (e) { rows.forEach((r, i) => r[field] = before[i]); renderList(); throw e; }
      return;
    }
    if (what === 'trash' && role() === 'trash' && !confirm(L`永久刪除 ${uids.length} 封信？無法復原。`)) return;
    const order = visibleThreads().map(t => t.key);
    const next = order.slice(order.indexOf(keys[0]) + 1).find(k => !keys.includes(k));
    const here = () => ref.account === account && ref.folder === folder;
    const drop = () => {
      const rows = listing.rows.filter(r => !uids.includes(r.uid));
      listing = { ...listing, rows, total: listing.total - (listing.rows.length - rows.length) };
      renderList();
    };
    const before = listing;
    drop(); // 先從畫面拿掉再送出，失敗就放回來
    checked.clear();
    if (keys.includes(current)) next ? openThread(next).catch(fail) : clearView();
    renderList();
    try { await call('move', { ...ref, uids, action: what, target: target ?? '' }); }
    catch (e) { if (here()) { listing = before; renderList(); } throw e; }
    if (!here()) return;
    drop(); // 等待時清單可能剛好更新，把信又帶回來
    toast({ archive: L('已封存'), trash: L('已刪除'), junk: L('已移到垃圾郵件'), move: L('已移動') }[what]);
  } catch (e) { fail(e); }
}

// ---- 寫信 ----
let draft = null, opened = ''; // opened：剛打開時的內容，沒改過就不用存也不用問
const form = $('#composer form');
const draftKey = () => 'draft-' + account;

function compose(init) {
  if (!account) return;
  const saved = localStorage.getItem(draftKey());
  const resume = saved && (!init || !confirm(L('有一封沒寄的草稿，要用新信蓋掉嗎？')));
  if (resume) init = JSON.parse(saved);
  const sig = state.accounts.find(a => a.id === account).signature;
  draft = { account, files: [], forward: null, inReplyTo: '', references: [], html: sig ? `<p><br></p><p>-- <br>${esc(sig).replace(/\n/g, '<br>')}</p>` : '', ...init };
  for (const n of ['to', 'cc', 'bcc', 'subject']) form.elements[n].value = draft[n] ?? '';
  $('#editor').innerHTML = draft.html;
  opened = resume ? '' : JSON.stringify(snapshot());
  renderFiles();
  const addrs = new Set(listing.rows.map(r => r.fromAddr).filter(Boolean));
  $('#contacts').replaceChildren(...[...addrs].map(a => el('option', { value: a })));
  $('#composer').showModal();
  (form.elements.to.value ? $('#editor') : form.elements.to).focus();
}

function renderFiles() {
  $('#files').replaceChildren(
    ...draft.files.map((f, i) => el('button', { type: 'button', textContent: `${f.name} ✕`, onclick: () => { draft.files.splice(i, 1); renderFiles(); } })),
    ...(draft.forward ? draft.forward.names.map((name, i) => el('button', { type: 'button', textContent: `${name} ✕`, onclick: () => {
      draft.forward.names.splice(i, 1); draft.forward.indexes.splice(i, 1); renderFiles();
    } })) : []));
}

function snapshot() {
  for (const n of ['to', 'cc', 'bcc', 'subject']) draft[n] = form.elements[n].value;
  draft.html = $('#editor').innerHTML;
  return draft;
}
function saveDraft() {
  if (!draft || !$('#composer').open) return false;
  const key = 'draft-' + draft.account, now = JSON.stringify(snapshot());
  if (now === opened) { localStorage.removeItem(key); return false; }
  localStorage.setItem(key, now);
  return true;
}

async function reply(kind) {
  const t = thread(current);
  if (!t) return;
  const uid = t.rows[0].uid, ref = { account, folder, validity: listing.validity, uid };
  let b;
  try { b = await call('read', ref); } catch (e) { return fail(e); }
  const me = state.accounts.find(a => a.id === account).email.toLowerCase();
  // 引用的原文只留文字結構，不帶樣式、圖片、表單
  const source = new DOMParser().parseFromString(b.html || `<pre>${esc(b.text)}</pre>`, 'text/html');
  source.querySelectorAll('style,script,img,form,input,button,iframe,object,embed,link,meta,svg,video,audio,base').forEach(n => n.remove());
  source.body.querySelectorAll('*').forEach(n => [...n.attributes].forEach(a => { if (!(a.name === 'href' && /^(https?|mailto):/i.test(a.value))) n.removeAttribute(a.name); }));
  const quote = `<p><br></p><p>${L`${new Date(b.date).toLocaleString(LOCALE)}，${esc(b.from)} &lt;${esc(b.fromAddr)}&gt; 寫道：`}</p><blockquote>${source.body.innerHTML}</blockquote>`;
  const prefix = (p, s) => s.toLowerCase().startsWith(p.toLowerCase()) ? s : p + ' ' + s;
  const sig = state.accounts.find(a => a.id === account).signature;
  const html = (sig ? `<p><br></p><p>-- <br>${esc(sig).replace(/\n/g, '<br>')}</p>` : '') + quote;
  if (kind === 'forward')
    return compose({ subject: prefix('Fwd:', b.subject), html, forward: { folder: ref.folder, validity: ref.validity, uid, indexes: b.attachments.map(a => a.index), names: b.attachments.map(a => a.name) } });
  const mine = b.fromAddr.toLowerCase() === me;
  const to = mine ? b.to : b.replyTo || `"${b.from.replace(/["\\]/g, '')}" <${b.fromAddr}>`;
  const others = kind === 'all' ? splitAddresses([mine ? '' : b.to, b.cc].filter(Boolean).join(', ')).filter(a => !a.toLowerCase().includes(me) && !to.includes(a)) : [];
  compose({ to, cc: others.join(', '), subject: prefix('Re:', b.subject), html, inReplyTo: b.messageId, references: b.references });
}
// 名字裡的逗號在引號內，不能直接 split
const splitAddresses = s => (s.match(/(?:"(?:\\.|[^"\\])*"|[^,"])+/g) || []).map(x => x.trim()).filter(Boolean);

function send() {
  const d = snapshot();
  if (![d.to, d.cc, d.bcc].some(x => x.trim())) return toast(L('還沒填收件人'));
  if (!d.subject.trim() && !confirm(L('沒有主旨，仍要寄出？'))) return;
  const message = {
    account: d.account, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject,
    html: d.html, text: $('#editor').innerText, files: d.files.map(f => f.path),
    inReplyTo: d.inReplyTo, references: d.references, forward: d.forward,
  };
  const key = 'draft-' + d.account;
  const backup = JSON.stringify(d);
  localStorage.setItem(key, backup);
  draft = null;
  $('#composer').close();
  // 5 秒內可以收回
  const timer = setTimeout(async () => {
    toast(L('寄送中…'), null, null, 60000);
    try {
      await call('send', message);
      if (localStorage.getItem(key) === backup) localStorage.removeItem(key);
      toast(L('已寄出'));
    } catch (e) { toast(L('寄不出去，草稿還在：') + e.message, L('打開草稿'), () => compose(), 15000); }
  }, 5000);
  toast(L('5 秒後寄出'), L('收回'), () => { clearTimeout(timer); localStorage.removeItem(key); compose(JSON.parse(backup)); opened = ''; saveDraft(); }, 5000);
}

$('#send').onclick = send;
$('#close').onclick = () => { const kept = saveDraft(); $('#composer').close(); if (kept) toast(L('草稿存在本機，按「寫信」繼續')); };
$('#discard').onclick = () => { if (JSON.stringify(snapshot()) === opened || confirm(L('捨棄這封信？'))) { localStorage.removeItem('draft-' + draft.account); draft = null; $('#composer').close(); } };
$('#composer').addEventListener('cancel', saveDraft);
$('#composer').addEventListener('input', saveDraft);
$('#composer').addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'Enter') send(); });
$('#attach').onclick = async () => { draft.files.push(...await call('pickFiles')); renderFiles(); };
document.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => { $('#editor').focus(); document.execCommand(b.dataset.cmd); });
// 貼上只收純文字，避免把網頁樣式和追蹤圖帶進信裡
$('#editor').addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });

// ---- 帳號設定 ----
const addform = $('#addform');
function preset() {
  const [ih, ip, sh, sp, hint] = PRESETS[addform.elements.preset.value];
  Object.entries({ imapHost: ih, imapPort: ip, smtpHost: sh, smtpPort: sp }).forEach(([k, v]) => addform.elements[k].value = v);
  $('#servers').hidden = addform.elements.preset.value !== 'other';
  $('#hint').textContent = hint;
}
function showSetup() { addform.reset(); preset(); $('#adderror').textContent = ''; $('#addcancel').hidden = !state.accounts.length; $('#setup').showModal(); }
addform.elements.preset.onchange = preset;
$('#addcancel').onclick = () => $('#setup').close();
addform.onsubmit = async e => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(addform));
  delete v.preset;
  v.imapPort = +v.imapPort || 993; v.smtpPort = +v.smtpPort || 465;
  $('#addbtn').disabled = true; $('#addbtn').textContent = L('登入中…'); $('#adderror').textContent = '';
  try {
    const s = await call('addAccount', v);
    applyState(s);
    addform.reset();
    $('#setup').close();
    await selectAccount(s.accounts.at(-1).id);
    $('#account').value = account;
  } catch (err) { $('#adderror').textContent = L('登入失敗：') + err.message; }
  finally { $('#addbtn').disabled = false; $('#addbtn').textContent = L('登入'); }
};

$('#settings').onclick = () => {
  if (!account) return showSetup();
  $('#signature').value = state.accounts.find(a => a.id === account).signature;
  $('#prefs').showModal();
};
$('#saveprefs').onclick = async () => {
  applyState(await call('signature', { account, signature: $('#signature').value }));
};
$('#addmore').onclick = () => { $('#prefs').close(); showSetup(); };
$('#remove').onclick = async () => {
  if (!confirm(L('從這台電腦移除這個帳號？伺服器上的信不會動。'))) return;
  localStorage.removeItem(draftKey());
  $('#prefs').close();
  applyState(await call('removeAccount', { account }));
  await selectAccount(account);
  if (!account) showSetup();
};

// ---- 其他事件 ----
$('#compose').onclick = () => account ? compose() : showSetup();
$('#account').onchange = e => selectAccount(e.target.value).catch(fail);
$('#search').onkeydown = e => {
  if (e.key === 'Enter') { query = e.target.value.trim(); snoozeView = false; checked.clear(); clearView(); renderTabs(); refresh(); }
  if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); if (query) { query = ''; renderTabs(); refresh(); } }
};

function onKey(e) {
  if (e.key === 'F5' || e.ctrlKey && e.key === 'r') { e.preventDefault(); parent.document.getElementById('sync').click(); return; }
  if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select')
    || e.key === 'Enter' && e.target.closest?.('button')) return; // Enter 要能按按鈕
  const order = visibleThreads().map(t => t.key), i = order.indexOf(current);
  const step = d => { const k = order[i < 0 ? 0 : Math.min(order.length - 1, Math.max(0, i + d))]; if (k) openThread(k).catch(fail); };
  const sel = checked.size ? [...checked] : current ? [current] : [];
  const keys = {
    j: () => step(1), k: () => step(-1), c: () => compose(), '/': () => $('#search').focus(),
    r: () => reply('reply'), a: () => reply('all'), f: () => reply('forward'),
    e: () => act('archive', sel), '#': () => act('trash', sel), s: () => act('star', sel), u: () => act('unread', sel),
    x: () => current && toggle(current), t: () => current && toButler(current),
    l: () => sel.length && labelMenu({ clientX: innerWidth / 2, clientY: 120 }, sel),
    b: () => sel.length && snoozeMenu({ clientX: innerWidth / 2, clientY: 120 }, sel),
    Escape: () => closeMenu(),
    Enter: () => e.target.dataset?.key ? openThread(e.target.dataset.key).catch(fail) : null,
  };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
}
document.addEventListener('keydown', onKey);

$('#compose').append(icon('edit'), L('寫信'));
$('#settings').append(icon('gear'), el('span', { textContent: L('信件設定') }));
$('#attach').append(icon('clip'), L('附件'));
document.querySelector('[data-icon=search]').append(icon('search'));
(async () => {
  applyState(await call('state'));
  if (account) await selectAccount(account);
  else { renderList(); clearView(); showSetup(); }
})().catch(fail);
