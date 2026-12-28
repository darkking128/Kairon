import './i18n.js';
import { host, win } from './host.js';
import * as G from './google.js';
import { startDemo } from './demo.js';
import { ymd, hm, addDays, midnight, monthGrid, startOf, endOf, eventsOn, groupTodos, dueReminders, toGoogleTimes, relDay, duration, agenda, weekRows, parseQuick, isTag, URGENT, pickSlot, pickDay, around, joinRanges, mergeEvents, nearby } from './logic.js';

const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const { style, data, ...rest } = props;
  const el = Object.assign(document.createElement(tag), tag === 'button' ? { type: 'button' } : {}, rest);
  if (style) el.style.cssText = style;
  Object.assign(el.dataset, data);
  el.append(...kids.filter(Boolean));
  return el;
}
const color = c => `--c:${/^#[\da-f]{3,8}$/i.test(c) ? c : '#2f8f74'}`;
// 標籤和日曆的儲存值不變，只換顯示
const tagLabel = x => (x === URGENT ? L('急件') : x);
const fullDate = day => midnight(day).toLocaleDateString(LOCALE, { month: 'long', day: 'numeric', weekday: 'long' });

let data = JSON.parse(localStorage.getItem('snapshot') || '{"todos":[],"events":[],"cals":[]}');
data.todos.forEach(t => { t.tags ||= []; }); // 舊版存下的畫面沒有標籤
let selected = ymd(new Date());
let tagFilter = '', openDay = ''; // openDay：手機一週頁展開的那一天，空的就是今天
let lastDay = selected;
// 手機的月曆只放四週，下面才看得到那天的詳情；這是第一列的星期日
const sunday = day => addDays(day, -midnight(day).getDay());
let weekStart = sunday(selected);
let busy = false;          // AI 執行中
let latest = 0;            // 只採用最後一次同步的結果
let chat = JSON.parse(sessionStorage.getItem('chat') || '{"log":[],"messages":[]}');

// ---- 畫面 ----
const VIEWS = ['today', 'todos', 'calendar', 'butler', 'settings', ...(win ? ['mail'] : [])];
const scroller = win ? document.body : document.scrollingElement; // 電腦版上面有視窗列，由 body 捲動
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wide = matchMedia(win ? 'all' : '(min-width: 60rem)');
// 電腦版不管視窗多窄都用電腦版面，手機版面只給手機：把樣式表的分界改成一定成立／一定不成立
if (win) for (const sheet of document.styleSheets) for (const r of sheet.cssRules) {
  if (r.media) r.media.mediaText = r.media.mediaText.replace('(min-width: 60rem)', '(min-width: 0px)').replace('(max-width: 59.99rem)', '(max-width: 0px)');
}
// 電腦上的選單位置和明暗。明暗在電腦版由主程式記住，信件頁也用同一個
const root = document.documentElement;
root.dataset.nav = localStorage.getItem('nav') || 'top';
const setTheme = t => { root.style.colorScheme = t === 'auto' ? '' : t; };
if (!win) setTheme(localStorage.getItem('theme') || 'auto');
// iPhone 的鍵盤蓋在網頁上面，而且鍵盤高度要等動畫跑完才量得到。所以一點到打字的欄位就把表單靠上放，不靠量鍵盤
if (!win && window.visualViewport) {
  const vv = window.visualViewport, touch = matchMedia('(pointer: coarse)');
  const fit = () => {
    root.style.setProperty('--vvt', vv.offsetTop + 'px');
    root.style.setProperty('--vvh', vv.height + 'px');
  };
  vv.onresize = vv.onscroll = fit;
  fit();
  const typing = () => {
    const el = document.activeElement, text = !!el?.matches('dialog[open] :is(input:not([type]), input[type=text], input[type=password], textarea)');
    // 焦點移到表單裡的按鈕、選項時不動：點下去的當下移動表單，那一下會落空
    if (!text && el?.closest('dialog[open]')) return;
    root.classList.toggle('kb', text && touch.matches);
    fit();
  };
  addEventListener('focusin', typing);
  addEventListener('focusout', () => setTimeout(typing, 300)); // 收起鍵盤或換欄位：等點擊處理完再判斷
  addEventListener('close', () => root.classList.remove('kb'), true); // 表單關掉
  // 表單開著時把後面的頁面釘住，不然手指一滑畫面就跟著跳
  let heldAt = null;
  new MutationObserver(() => {
    const open = !!document.querySelector('dialog[open]');
    if (open === (heldAt !== null)) return;
    if (open) heldAt = scrollY;
    Object.assign(document.body.style, open ? { position: 'fixed', left: '0', right: '0', top: -heldAt + 'px' } : { position: '', left: '', right: '', top: '' });
    if (!open) { scrollTo(0, heldAt); heldAt = null; }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  // 鍵盤打開、表單本身不用捲的時候，上下滑什麼都不動（標籤那排仍可左右滑）
  addEventListener('touchmove', e => {
    if (heldAt === null || !root.classList.contains('kb') || e.target.closest('.chips, textarea, .wheel')) return;
    const box = e.target.closest('dialog');
    if (!box || box.scrollHeight <= box.clientHeight + 1) e.preventDefault();
  }, { passive: false });
}
// 從哪個方向來就往哪個方向滑進去
const slide = (el, way, axis) => { if (way && !calm.matches) el.animate([{ opacity: 0, translate: axis === 'y' ? `0 ${way * 28}px` : `${way * 28}px 0` }, { opacity: 1, translate: '0 0' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' }); };
function route() {
  if (location.hash === '#new') { history.replaceState(null, '', '#today'); openSheet(); }
  const view = VIEWS.find(v => '#' + v === location.hash && (v !== 'butler' || wide.matches)) || 'today'; // 手機先不放「交代」
  const links = [...document.querySelectorAll('nav a')], at = v => links.findIndex(a => a.hash === '#' + v);
  const old = document.body.dataset.view, section = $('v-' + view);
  document.body.dataset.view = view;
  if (old && old !== view) {
    if (!wide.matches) unfold('');
    slide(section, Math.sign(at(view) - at(old)), wide.matches && root.dataset.nav === 'side' ? 'y' : 'x');
    section.classList.add('enter'); // 清單一列一列出現；用完就拿掉，免得每次重畫都再播一次
    setTimeout(() => section.classList.remove('enter'), 700);
  }
  links.forEach(a => {
    if (a.hash === '#' + view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (view === 'settings') showSettings();
  scroller.scrollTo(0, view === 'butler' ? scroller.scrollHeight : 0);
}

// ---- 標籤 ----
// shortcut: 顏色只存在這台裝置，要跨裝置同步時再找地方放
const PALETTE = ['#4285f4', '#e8710a', '#2f8f74', '#8e63ce', '#c2417c', '#b58900', '#00838f', '#7a5c48'];
const tagColors = () => JSON.parse(localStorage.getItem('tagColors') || '{}');
const saveColors = c => localStorage.setItem('tagColors', JSON.stringify(c));
const tagColor = t => (t === URGENT ? '#d93025' : tagColors()[t] || PALETTE[[...t].reduce((n, c) => n + c.codePointAt(0), 0) % PALETTE.length]);
const tagNames = () => [...new Set([URGENT, ...Object.keys(tagColors()), ...data.todos.flatMap(t => t.tags)])];
const chip = (text, c, on, onclick) => h('button', { className: 'chip' + (c ? ' dot' : ''), style: c && color(c), ariaPressed: String(on), onclick }, text);

function todoRow(t, shown) { // shown：這一列已經寫明的日期
  const today = ymd(new Date());
  const li = h('li', { className: 'todo' + (t.tags.includes(URGENT) && !t.done ? ' urgent' : '') });
  li.append(h('div', { className: 'slide' },
    h('button', { className: 'done', role: 'checkbox', ariaChecked: String(t.done), ariaLabel: L`完成「${t.title}」`, onclick: () => finish(t, li) }),
    h('button', { className: 'item', onclick: () => openSheet({ kind: 'todo', item: t }) },
      h('span', {}, t.title, t.notes && h('small', {}, t.notes), t.tags.length && h('span', { className: 'tags' }, ...t.tags.map(x => h('i', { style: color(tagColor(x)) }, tagLabel(x))))),
      t.due && t.due !== today && t.due !== shown && !t.done && h('time', { dateTime: t.due, className: t.due < today ? 'late' : '' }, relDay(t.due, today)))));
  if (!t.done) swipe(li, li.firstChild, () => finish(t, li), () => postpone(t));
  return li;
}
function todoGroups(names, empty, list = data.todos) {
  const all = groupTodos(list, ymd(new Date()));
  const groups = names.filter(n => all[n].length);
  if (!groups.length) return [empty];
  return groups.flatMap(name => [
    h('h3', { className: 'group' + (name === '逾期' ? ' late' : '') }, L(name), name === '逾期' && h('button', { className: 'link', onclick: e => moveLate(all.逾期, e.target) }, L('全部改到今天'))),
    h('ul', {}, ...all[name].map(t => todoRow(t))),
  ]);
}
const empty = (title, text) => h('div', { className: 'empty' }, h('b', {}, title), text);
// 手機的待辦頁：今天（含逾期）放在大卡，中間點標籤篩選，下面是之後的事
const TAG_ICONS = [[/作業|功課|報告|考試|課|homework|study/i, 'book'], [/買|購|shop|buy/i, 'bag']];
function bigToday(g) {
  const open = Object.values(g).slice(0, 5).flat(), tagged = t => open.filter(x => x.tags.includes(t)).length;
  if (!tagged(tagFilter)) tagFilter = ''; // 這個標籤的事都辦完了
  const rows = (...names) => names.flatMap(n => g[n]).filter(t => !tagFilter || t.tags.includes(tagFilter)).map(t => todoRow(t));
  const today = rows('逾期', '今天'), later = rows('一週內', '之後', '沒有日期');
  const tile = (tag, name, count) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const icon = !tag ? 'tray' : tag === URGENT ? 'bang' : TAG_ICONS.find(([re]) => re.test(tag))?.[1];
    if (icon) svg.innerHTML = `<use href="#i-${icon}"/>`;
    return h('button', { className: 'tile', style: tag ? color(tagColor(tag)) : '', ariaPressed: String(tag === tagFilter), ariaLabel: `${name} ${count}`, onclick: () => {
      tagFilter = tag === tagFilter ? '' : tag;
      render();
      $('todos').querySelector('.tile[aria-pressed=true]').focus({ preventScroll: true });
      $('todos').querySelectorAll('ul').forEach(x => slide(x, .4, 'y'));
    } }, h('span', {}, icon ? svg : [...tag][0]), name, h('em', {}, String(count)));
  };
  const tags = tagNames().filter(tagged);
  return [
    h('section', { className: 'bigToday' },
      h('h2', {}, L('今天'), today.length && h('span', {}, L`剩 ${today.length} 件`)),
      today.length ? h('ul', {}, ...today) : h('p', {}, L('今天沒有要辦的事')),
      g.逾期.length && !tagFilter && h('button', { className: 'link', onclick: e => moveLate(g.逾期, e.target) }, L('逾期的全部改到今天'))),
    tags.length && h('div', { className: 'tiles', role: 'group', ariaLabel: L('只看這個標籤') }, ...tags.map(t => tile(t, tagLabel(t), tagged(t))), tile('', L('全部'), open.length)),
    later.length && h('h2', {}, L('之後')),
    later.length && h('ul', {}, ...later),
    !open.length && empty(L('沒有待辦'), L('按「新增」，輸入「週五交作業 #作業」試試看。')),
    ...(g.今天完成.length ? todoGroups(['今天完成']) : []),
  ].filter(Boolean);
}

function eventCard(e, day, past, note) {
  const s = startOf(e), t = endOf(e);
  const when = e.allDay ? L('整天') : `${ymd(s) < day ? L('前一天') : hm(s)}–${ymd(t) > day ? L('隔天') : hm(t)}`;
  return h('button', {
    className: 'event' + (past ? ' past' : ''),
    style: `${color(e.color)};--h:${e.allDay ? 0 : Math.min(140, (t - s) / 60000 * .75)}px`,
    onclick: () => (e.editable ? openSheet({ kind: 'event', item: e }) : window.open(e.link, '_blank', 'noopener')),
  }, h('b', {}, e.title), h('small', {}, [when, e.location, e.repeats && L('重複'), !e.editable && L('在 Google 日曆開啟')].filter(Boolean).join(L('，'))), note && h('em', {}, note));
}
function agendaNodes(day, now) {
  const slot = (label, e, past) => h('div', { className: 'slot' }, h('time', {}, label), eventCard(e, day, past));
  return [
    ...eventsOn(data.events, day).filter(e => e.allDay).map(e => slot(L('整天'), e)),
    ...agenda(data.events, day, now).map(i =>
      i.type === 'gap' ? h('p', { className: 'gap' }, L`空檔 ${duration(i.minutes)}`)
        : i.type === 'now' ? h('div', { className: 'now' }, h('time', {}, hm(now)), i.free >= 30 ? L`現在起有 ${duration(i.free)}空檔` : L('現在'))
          : slot(ymd(startOf(i.event)) < day ? '00:00' : hm(startOf(i.event)), i.event, i.past)),
  ];
}

// 手機的一週頁：一天一張卡疊起來，沒事的日子沒有卡。一次展開一張
function dayStack(today, now, g, dueOn, weekCard) {
  const label = (name, c) => name && h('i', { className: 'label', style: color(c) }, name);
  const calLabel = e => { const c = data.cals.find(x => x.id === e.cal); return c && !c.primary && label(calName(c), e.color); };
  const startText = (e, day) => (e.allDay ? L('整天') : ymd(startOf(e)) < day ? '00:00' : hm(startOf(e)));
  const row = (e, day) => {
    const card = weekCard(e, day);
    card.prepend(h('time', {}, startText(e, day)));
    card.querySelector('b').append(calLabel(e) || '');
    return card;
  };
  return Array.from({ length: 7 }, (_, n) => addDays(today, n)).map(day => {
    const isToday = day === today, events = eventsOn(data.events, day), over = events.filter(e => isToday && endOf(e) <= now), left = events.filter(e => !over.includes(e));
    return { day, isToday, over, left, todos: [...(isToday ? g.逾期 : []), ...dueOn(day)] };
  }).filter(d => d.isToday || d.left.length || d.todos.length).map(({ day, isToday, over, left, todos }, n) => {
    const [e] = left, [t] = todos, count = left.length + todos.length;
    return h('section', { className: 'day' + (isToday ? ' today' : ''), style: `--n:${n}`, data: { day } },
      h('h2', {}, h('button', { className: 'head', onclick: ev => unfold(ev.currentTarget.ariaExpanded === 'true' ? '' : day) },
        h('b', {}, String(+day.slice(8))), h('small', {}, relDay(day, today)), isToday && h('span', { className: 'date' }, `${+day.slice(5, 7)}/${+day.slice(8)}`),
        h('span', { className: 'sum' }, ...(e ? [h('span', {}, e.title), calLabel(e)] : t ? [h('span', {}, t.title), t.tags.length && label(tagLabel(t.tags[0]), tagColor(t.tags[0]))] : [L('今天沒有安排')]).filter(Boolean)),
        h('span', { className: 'more' }, count > 1 ? L`還有 ${count - 1} 件` : e ? startText(e, day) : ''))),
      h('div', { className: 'fold' }, h('div', {},
        over.length && h('details', {}, h('summary', {}, L`已結束 ${over.length} 個行程`), ...over.map(x => row(x, day))),
        ...left.map(x => row(x, day)),
        left.length && todos.length && h('hr'),
        todos.length && h('ul', {}, ...todos.map(x => todoRow(x, day))),
        isToday && g.逾期.length && h('button', { className: 'link', onclick: ev => moveLate(g.逾期, ev.target) }, L('逾期的全部改到今天')),
        !count && h('p', { className: 'quiet' }, L('今天沒有安排')))));
  });
}
// 只換樣式、不重畫，展開和收起才有動畫
function unfold(day) {
  const cards = [...$('agenda').querySelectorAll('[data-day]')], on = cards.find(c => c.dataset.day === day) || cards[0];
  openDay = day;
  cards.forEach(c => {
    c.classList.toggle('open', c === on);
    c.querySelector('.fold').inert = c !== on;
    c.querySelector('.head').ariaExpanded = String(c === on);
  });
}

function render() {
  const now = new Date(), today = ymd(now);

  // 一週
  const g = groupTodos(data.todos, today);
  const open = Object.values(g).slice(0, 5).flat(), dueOn = day => open.filter(t => t.due === day); // 用分好組的順序，急件在前
  const next = eventsOn(data.events, today).find(e => !e.allDay && startOf(e) > now);
  const phone = !wide.matches;
  const weekCard = (e, day) => eventCard(e, day, day === today && endOf(e) <= now,
    e === next ? L`${duration(Math.ceil((startOf(e) - now) / 60000))}後` : day === today && !e.allDay && startOf(e) <= now && endOf(e) > now && L('進行中'));
  if (phone) {
    $('agenda').replaceChildren(...dayStack(today, now, g, dueOn, weekCard));
    unfold(openDay);
  } else $('agenda').replaceChildren(...weekRows(today, day => eventsOn(data.events, day).length || dueOn(day).length).map(days => {
    const [day] = days, events = eventsOn(data.events, day), todos = dueOn(day), names = days.map(d => relDay(d, today));
    if (day !== today && !events.length && !todos.length) return h('p', { className: 'quiet' }, (days.length > 2 ? L`${names[0]}到${names.at(-1)}` : names.join(L('、'))) + L('，沒有行程'));
    return h('section', { className: 'day' },
      h('h2', {}, h('b', {}, String(+day.slice(8))), names[0]),
      h('div', {},
        ...events.map(e => weekCard(e, day)),
        !events.length && !todos.length && h('p', { className: 'quiet' }, L('沒有行程')),
        ...(day === today && g.逾期.length ? todoGroups(['逾期']) : []),
        todos.length && h('ul', {}, ...todos.map(t => todoRow(t, day)))));
  }));
  const week = [0, 1, 2, 3, 4, 5, 6].map(n => addDays(today, n)), cells = monthGrid(today);
  while (!cells.slice(-7).some(d => d.slice(0, 7) === today.slice(0, 7) || week.includes(d))) cells.length -= 7;
  $('mini').replaceChildren(h('h2', {}, midnight(today).toLocaleDateString(LOCALE, { month: 'long' })), h('div', {},
    ...WEEK.map(d => h('span', {}, d)),
    ...cells.map(day => {
      const n = eventsOn(data.events, day).length;
      const b = h('button', {
        className: [day.slice(0, 7) !== today.slice(0, 7) && !week.includes(day) && 'other', week.includes(day) && 'week', n && 'has'].filter(Boolean).join(' '),
        ariaLabel: L`${fullDate(day)}，${n} 個行程`, onclick: () => { go(day); location.hash = '#calendar'; },
      }, h('b', {}, String(+day.slice(8))));
      if (day === today) b.ariaCurrent = 'date';
      return b;
    })));
  $('otherTodos').replaceChildren(...todoGroups(['沒有日期', '之後', '今天完成'], h('p', { className: 'hint' }, open.length ? L('有日期的待辦列在那一天。') : L('沒有要辦的事。'))));

  // 待辦
  const names = tagNames(), tagged = t => data.todos.filter(x => !x.done && x.tags.includes(t)).length;
  if (!names.includes(tagFilter)) tagFilter = '';
  const pick = t => () => { tagFilter = t; render(); [...$('tagBar').children].find(b => b.ariaPressed === 'true').focus(); };
  $('tagBar').replaceChildren(chip(L('全部'), '', !tagFilter, pick('')), ...names.map(t => chip(`${tagLabel(t)} ${tagged(t) || ''}`.trim(), tagColor(t), t === tagFilter, pick(t))),
    h('button', { className: 'link', onclick: openTags }, L('管理標籤')));
  if (phone) {
    const x = $('todos').querySelector('.tiles')?.scrollLeft || 0;
    $('todos').replaceChildren(...bigToday(g));
    $('todos').querySelector('.tiles')?.scrollTo(x, 0);
  }
  else { // 電腦分三欄：逾期和今天、接下來、沒有日期
    const list = tagFilter ? data.todos.filter(t => t.tags.includes(tagFilter)) : data.todos;
    const column = (names, title) => h('div', { className: 'col' }, ...todoGroups(names, h('div', {}, h('h3', { className: 'group' }, title), h('p', { className: 'hint' }, L('沒有待辦'))), list));
    $('todos').replaceChildren(column(['逾期', '今天', '今天完成'], L('今天')), column(['一週內', '之後'], L('一週內')), column(['沒有日期'], L('沒有日期')));
  }
  // 交代頁右邊的「今天」，手機不顯示
  const todays = eventsOn(data.events, today);
  $('butlerToday').replaceChildren(h('h3', { className: 'group' }, L('今天')),
    ...(todays.length ? todays.map(e => eventCard(e, today, endOf(e) <= now)) : [h('p', { className: 'hint' }, L('今天沒有安排'))]),
    ...todoGroups(['逾期', '今天'], ''));

  // 行事曆
  $('month').textContent = midnight(selected).toLocaleDateString(LOCALE, { year: 'numeric', month: 'long' });
  const due = day => data.todos.filter(t => !t.done && t.due === day);
  if (selected < weekStart || selected > addDays(weekStart, 27)) weekStart = sunday(selected);
  const cells4 = () => Array.from({ length: 28 }, (_, i) => addDays(weekStart, i));
  $('prev').ariaLabel = wide.matches ? L('上個月') : L('前四週');
  $('nextMonth').ariaLabel = wide.matches ? L('下個月') : L('後四週');
  $('grid').replaceChildren(...WEEK.map(d => h('span', {}, d)), ...(wide.matches ? monthGrid(selected) : cells4()).map(day => {
    const list = eventsOn(data.events, day), tasks = due(day);
    // 格子放得下三件，其餘寫「+N」
    const marks = [
      ...list.map(e => h('i', { style: color(e.color) }, h('span', {}, e.title), !e.allDay && ymd(startOf(e)) === day && h('small', {}, hm(startOf(e))))),
      ...tasks.map(t => h('i', { className: 'task', style: color(t.tags.length ? tagColor(t.tags[0]) : '#8a8a8a') }, h('span', {}, '○ ' + t.title))),
    ];
    const b = h('button', {
      className: day.slice(0, 7) === selected.slice(0, 7) ? '' : 'other',
      ariaLabel: L`${fullDate(day)}，${list.length} 個行程，${tasks.length} 件待辦`, ariaPressed: String(day === selected),
      onclick: () => go(day), data: { day },
    }, h('b', {}, String(+day.slice(8))), h('span', { className: 'marks' }, ...marks.slice(0, 3), marks.length > 3 && h('em', {}, `+${marks.length - 3}`)));
    if (day === today) b.ariaCurrent = 'date';
    return b;
  }));
  $('dayHead').textContent = (selected === today ? L('今天，') : '') + fullDate(selected);
  const tasks = due(selected);
  $('day').replaceChildren(...(eventsOn(data.events, selected).length ? agendaNodes(selected, now) : tasks.length ? [] : [empty(L('這天沒有行程'), '')]),
    ...(tasks.length ? [h('h3', { className: 'group' }, L('待辦')), h('ul', {}, ...tasks.map(t => todoRow(t, selected)))] : []));
}

function go(day, start = weekStart) {
  const before = weekStart;
  weekStart = start;
  const sameMonth = day.slice(0, 7) === selected.slice(0, 7);
  const inGrid = $('grid').contains(document.activeElement);
  const way = Math.sign(midnight(day) - midnight(selected));
  selected = day;
  render();
  const turned = !sameMonth || !wide.matches && weekStart !== before;
  if (turned) slide($('grid'), way);
  if (inGrid) $('grid').querySelector(`[data-day="${day}"]`)?.focus();
  if (turned) refresh();
}
// 上一頁／下一頁：電腦翻一個月，手機翻四週
const page = n => (wide.matches ? month(n) : go(addDays(selected, 28 * n), addDays(weekStart, 28 * n)));
function month(n) {
  const d = midnight(selected.slice(0, 8) + '01');
  d.setMonth(d.getMonth() + n);
  go(ymd(d).slice(0, 7) === lastDay.slice(0, 7) ? lastDay : ymd(d));
}

// 左右滑。滑動有對應的按鈕可用，所以只處理觸控。
function swipe(area, moving, right, left) {
  let x, y, dx = 0, on;
  const reset = () => { dx = 0; on = false; if (moving) { moving.style.translate = ''; delete area.dataset.swipe; } };
  area.ontouchstart = e => { [{ clientX: x, clientY: y }] = e.touches; reset(); };
  area.ontouchmove = e => {
    const mx = e.touches[0].clientX - x, my = e.touches[0].clientY - y;
    if (!on && Math.abs(mx) < 12 || !on && Math.abs(my) > Math.abs(mx)) return;
    on = true; dx = mx;
    if (moving) { moving.style.translate = dx + 'px'; area.dataset.swipe = dx > 0 ? 'done' : 'later'; }
  };
  area.ontouchend = async () => {
    const act = Math.abs(dx) > 80 && (dx > 0 ? right : left);
    if (!act || !moving) { reset(); if (act) act(); return; }
    area.classList.add('flung'); // 滑出去；沒成功就滑回來
    moving.style.translate = dx > 0 ? '100%' : '-100%';
    try { await act(); } finally { area.classList.remove('flung'); reset(); }
  };
  area.ontouchcancel = reset;
}

let toastTimer;
function toast(text, label, action) {
  const [span, button] = $('toast').children;
  span.textContent = text;
  button.hidden = !label;
  button.textContent = label || '';
  button.onclick = () => { $('toast').hidden = true; action(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
function notice(text, label, action) {
  const [span, button] = $('notice').children;
  $('notice').hidden = !text;
  span.textContent = text || '';
  button.hidden = !label;
  button.textContent = label || '';
  button.onclick = action;
}
const askLogin = text => notice(text, L('登入'), () => signIn());
let signedOut = false; // 授權已失效，別再自動換新
async function signIn(silent) {
  if (win && !silent) { notice(L('請在瀏覽器完成 Google 登入。'), L('重新開啟'), () => signIn()); $('welcomeNote').textContent = L('請在瀏覽器完成 Google 登入。'); }
  try {
    const ok = await G.login(silent);
    if (ok === undefined) return; // 網頁版正在跳轉
    signedOut = !ok;
    if (!ok) { askLogin(L('請重新登入 Google。')); return false; }
    if (G.isDemo()) { clearDemo(); location.reload(); return; }
    if ($('app').hidden) { start(); return; }
    notice('');
    return refresh();
  } catch (err) {
    $('welcomeNote').textContent = err.message;
    askLogin(err.message);
  }
}
function clearDemo() {
  ['demo', 'snapshot', 'tagColors'].forEach(k => localStorage.removeItem(k));
  sessionStorage.removeItem('chat');
}
function fail(err) {
  if (err.message === 'LOGIN') askLogin(L('Google 登入已過期。'));
  else toast(err.message);
}

// ---- 同步 ----
async function refresh() {
  const mine = ++latest;
  try {
    const today = ymd(new Date());
    // 目前看的和今天所在的月份，各連前後一個月一起抓，翻頁時資料已經在手上。看過的月份留在 data 裡
    const ranges = joinRanges([around(selected), around(today),
      ...(wide.matches ? [] : [[addDays(weekStart, -28), addDays(weekStart, 56)]])]);
    const [todos, [cals, events]] = await Promise.all([G.getTodos(), G.getCalendars().then(async cals =>
      [cals, (await Promise.all(ranges.map(r => G.getEvents(cals, ...r)))).flat()])]);
    if (mine !== latest) return;
    if (G.isDemo()) notice(L('試用中，資料只存在這台裝置。'), L('同步設定'), openSettings); else notice('');
    // 換了帳號就整份丟掉，不能看到上一個人的行程
    const who = list => list.find(c => c.primary)?.id;
    const old = who(data.cals) === who(cals) ? data.events : [];
    const fresh = { todos, cals, events: mergeEvents(old, events, ranges, cals.map(c => c.id)) };
    if (JSON.stringify(fresh) === JSON.stringify(data)) return; // 沒變就不重畫，免得打斷正在操作的焦點
    data = fresh;
    try { localStorage.setItem('snapshot', JSON.stringify({ ...data, events: nearby(data.events, today) })); }
    catch { localStorage.removeItem('snapshot'); /* 空間滿了只是少了離線畫面，留著舊的反而會顯示過期內容 */ }
    render();
  } catch (err) {
    if (mine === latest) fail(err);
    return false;
  }
}

// 手動重新整理：待辦、行程和信件一起。失敗的說明由各自的同步顯示，這裡只在全部成功時報好
async function syncAll() {
  const b = $('sync');
  if (b.ariaBusy === 'true') return;
  b.ariaBusy = 'true';
  lastSync = Date.now();
  const google = G.minutesLeft() > 0 ? refresh() : !localStorage.getItem('account') ? null // 只用信件
    : G.canRenew() && (win || idle()) ? signIn(true) : refresh();
  try {
    const [g, m] = await Promise.all([google, win ? $('mail').contentWindow.refresh?.() : null]);
    if (g !== false && m !== false) toast(L('已更新'));
    else if (g !== false) toast(L('信件連線失敗，請檢查網路後再試。'));
  } finally { b.ariaBusy = 'false'; }
}

// 寫入後重新同步；失敗時丟出錯誤，讓呼叫的人決定怎麼顯示
async function save(action) {
  await action();
  latest++; // 作廢寫入前就開始的同步，免得舊資料蓋回來
  return refresh();
}

async function finish(t, li) {
  const done = !t.done;
  li.classList.add('leaving');
  li.inert = true;
  navigator.vibrate?.(12);
  try {
    await Promise.all([G.setDone(t, done), new Promise(r => setTimeout(r, calm.matches ? 0 : 400))]);
    data.todos = data.todos.map(x => (x.id === t.id ? { ...x, done } : x));
    render();
    if (done) toast(L`辦完「${t.title}」`, L('復原'), () => save(() => G.setDone(t, false)).catch(fail));
    latest++;
    refresh();
  } catch (err) {
    li.classList.remove('leaving');
    li.inert = false;
    fail(err);
  }
}
function moveTo(list, due, text) {
  const back = () => save(() => Promise.all(list.map(t => G.updateTodo(t, { due: t.due })))).catch(fail);
  return save(() => Promise.all(list.map(t => G.updateTodo(t, { due }))))
    .then(() => toast(text, L('復原'), back), err => { fail(err); refresh(); });
}
const postpone = t => moveTo([t], addDays(ymd(new Date()), 1), L`「${t.title}」延到明天`);
const moveLate = (list, button) => { button.disabled = true; moveTo(list, ymd(new Date()), L`${list.length} 件逾期的待辦改到今天`); };

// ---- 新增與修改 ----
const sheet = $('sheet'), form = sheet.querySelector('form'), f = form.elements;
let editing, heard, raw, manual, kindPicked, base;
let chosen = new Set(), typed = [], cal = ''; // 選了的標籤、其中從標題打字來的、選了的日曆
const writable = () => data.cals.filter(G.canWrite);
const calName = c => (c.primary ? L('其他') : c.summary);
function showChips() {
  $('tagChips').replaceChildren(...[...new Set([...tagNames(), ...chosen])].map(t => chip(tagLabel(t), tagColor(t), chosen.has(t), e => {
    if (!chosen.delete(t)) chosen.add(t);
    e.currentTarget.ariaPressed = String(chosen.has(t));
  })), h('button', { className: 'link', onclick: openTags }, L('管理標籤')));
  const cals = writable();
  $('calField').hidden = cals.length < 2 || !!editing?.repeats; // Google 不能只搬重複行程的其中一次
  $('calChips').replaceChildren(...cals.map(c => chip(calName(c), c.backgroundColor, c.id === cal, () => { cal = c.id; showChips(); [...$('calChips').children].find(b => b.ariaPressed === 'true').focus(); })));
}
// 行程沒有標籤：和日曆同名的當成分類，其餘留在標題，不要弄丟
const leftover = () => heard.tags.filter(t => !writable().some(c => calName(c) === t)).map(t => ' #' + t).join('');

// 電腦版的月曆＋時間表。值仍然放在原本的日期、時間欄位裡，這裡只是另一種填法（手機用原生選擇器）
let pickedMonth = '', paintedFor = '', choosingEnd = false;
function paintWhen() {
  if (!wide.matches || f.kind.value !== 'event') return;
  const start = f.startDate.value || ymd(new Date()), end = f.endDate.value || start, from = f.startTime.value;
  const until = f.endTime.value || (from && hm(new Date(+new Date(`${start}T${from}`) + 3600000)));
  const fresh = paintedFor !== start + from;
  if (paintedFor.slice(0, 10) !== start) pickedMonth = start;
  paintedFor = start + from;
  const focused = document.activeElement?.dataset.k;
  $('pickMonth').textContent = midnight(pickedMonth).toLocaleDateString(LOCALE, { year: 'numeric', month: 'long' });
  $('pickDays').replaceChildren(...WEEK.map(d => h('span', {}, d)), ...monthGrid(pickedMonth).map(day => h('button', {
    className: [day.slice(0, 7) !== pickedMonth.slice(0, 7) && 'other', day === ymd(new Date()) && 'today', day > start && day <= end && 'range'].filter(Boolean).join(' '),
    ariaPressed: String(day === start || day === end), ariaLabel: fullDate(day), data: { k: day },
    onclick: () => { const v = pickDay(start, f.endDate.value, day, choosingEnd); choosingEnd = false; setWhen(v); },
  }, String(+day.slice(8)))));
  const times = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
  for (const t of [from, f.endTime.value]) if (t && !times.includes(t)) times.push(t); // 不是整點半點的也要看得到
  $('slots').replaceChildren(...times.sort().map(t => h('button', {
    className: from && end === start && t > from && t < until ? 'mid' : '',
    ariaPressed: String(t === from || t === f.endTime.value), data: { k: t },
    onclick: () => setWhen(pickSlot(from, f.endTime.value, t, end !== start)),
  }, t, t === from ? h('small', {}, L('開始')) : t === f.endTime.value && h('small', {}, L('結束')))));
  if (fresh) { // 開表單或時間從別處改了才捲，自己點的時候清單不亂跳
    const at = $('slots').querySelector(`[data-k="${from || '09:00'}"]`), list = $('slots');
    if (at && (at.offsetTop < list.scrollTop || at.offsetTop > list.scrollTop + list.clientHeight - at.offsetHeight)) list.scrollTop = at.offsetTop - at.offsetHeight * 2;
  }
  $('allDay').ariaPressed = String(!from && !f.endTime.value);
  $('multiDay').ariaPressed = String(choosingEnd || end !== start);
  $('picked').textContent = `${fullDate(start)}${end !== start ? ` – ${fullDate(end)}` : ''}${L('，')}${choosingEnd ? L('請點結束的那一天') : from ? `${from} – ${until}` : L('整天')}`;
  if (focused) $('when').querySelector(`[data-k="${focused}"]`)?.focus({ preventScroll: true });
}
function setWhen(values) {
  for (const k in values) f[k].value = values[k];
  manual = true;
  showKind();
}
$('allDay').onclick = () => setWhen(f.startTime.value || f.endTime.value ? { startTime: '', endTime: '' } : { startTime: '09:00' });
$('multiDay').onclick = () => {
  const multi = f.endDate.value && f.endDate.value !== f.startDate.value;
  choosingEnd = !multi && !choosingEnd;
  setWhen(multi ? { endDate: editing ? f.startDate.value : '' } : {});
};
for (const [id, n] of [['pickPrev', -1], ['pickNext', 1]]) $(id).onclick = () => {
  const d = midnight(pickedMonth.slice(0, 8) + '01');
  d.setMonth(d.getMonth() + n);
  pickedMonth = ymd(d);
  paintWhen();
};

// 手機的時間用滾輪選（仿 iPhone）。值一樣放在原本的時間欄位裡
const WHEEL_ROW = 40; // 要和 style.css 的 .wheel button 高度一樣
let wheelFor = '', wheelTimer = 0;
const wheels = [$('wheelHour'), $('wheelMinute')];
wheels.forEach((col, i) => {
  col.append(...Array.from({ length: i ? 60 : 24 }, (_, n) => h('button', { onclick: () => col.scrollTo({ top: n * WHEEL_ROW, behavior: calm.matches ? 'auto' : 'smooth' }) }, String(n).padStart(2, '0'))));
  col.onscroll = () => { clearTimeout(wheelTimer); wheelTimer = setTimeout(readWheel, 120); };
});
const spun = col => Math.max(0, Math.min(col.children.length - 1, Math.round(col.scrollTop / WHEEL_ROW)));
function readWheel() {
  if (!wheelFor) return;
  const value = wheels.map(c => String(spun(c)).padStart(2, '0')).join(':');
  if (value !== f[wheelFor].value) setWhen({ [wheelFor]: value });
}
function openWheel(name) {
  if (wheelFor === name) return closeWheel();
  closeWheel();
  document.activeElement?.blur(); // 收起鍵盤
  root.classList.remove('kb'); // 表單先回到原位，下面才量得準要捲多少
  const start = f.startTime.value, value = f[name].value
    || (name === 'endTime' && start ? hm(new Date(+new Date(`2000-01-01T${start}`) + 3600000)) : `${String((new Date().getHours() + 1) % 24).padStart(2, '0')}:00`);
  wheelFor = name;
  $('wheel').hidden = false;
  $('wheelName').textContent = L(name === 'startTime' ? '開始時間' : '結束時間');
  value.split(':').forEach((n, i) => { wheels[i].scrollTop = n * WHEEL_ROW; });
  setWhen({ [name]: value });
  $('wheel').scrollIntoView({ block: 'center' });
}
function closeWheel() {
  clearTimeout(wheelTimer);
  readWheel(); // 還在滑就按完成，也要記到
  wheelFor = '';
  $('wheel').hidden = true;
}
for (const name of ['startTime', 'endTime']) {
  const button = h('button', { className: 'timeButton', id: name + 'Button', ariaLabel: L(name === 'startTime' ? '開始時間' : '結束時間'), onclick: () => openWheel(name) });
  f[name].after(button);
}
$('wheelDone').onclick = closeWheel;
$('wheelClear').onclick = () => {
  const name = wheelFor;
  clearTimeout(wheelTimer); wheelFor = ''; $('wheel').hidden = true;
  setWhen(name === 'startTime' ? { startTime: '', endTime: '' } : { endTime: '' });
};

function showKind() {
  const event = f.kind.value === 'event';
  $('todoFields').hidden = $('todoFields').disabled = event;
  $('eventFields').hidden = $('eventFields').disabled = !event;
  // 待辦存不了時間，就把原文留在標題裡
  const lost = !event && heard?.time;
  $('heard').lastElementChild.hidden = !heard || lost;
  $('heard').firstElementChild.textContent = !heard ? '' : lost ? L('待辦只記日期。要準時提醒，請選行程。')
    : L`會記成「${heard.title}${event ? leftover() : ''}」` + (heard.date ? `${L('，')}${relDay(heard.date, ymd(new Date()))}` : '') + (heard.time ? ` ${heard.time}` : '');
  for (const name of ['startTime', 'endTime']) if ($(name + 'Button')) {
    $(name + 'Button').textContent = f[name].value || '--:--';
    $(name + 'Button').ariaLabel = `${L(name === 'startTime' ? '開始時間' : '結束時間')} ${f[name].value}`;
  }
  paintWhen();
}
function listen() {
  if (editing) return;
  const p = parseQuick(f.title.value, new Date());
  heard = !raw && p.title && (p.date || p.remind || p.tags.length) ? p : null;
  typed.forEach(t => chosen.delete(t));
  typed = (heard?.tags || []).filter(t => !chosen.has(t));
  typed.forEach(t => chosen.add(t));
  if (heard) cal = writable().find(c => heard.tags.includes(calName(c)))?.id || cal;
  showChips();
  if (!manual) {
    const v = heard || {};
    if (!kindPicked) f.kind.value = v.time || v.repeat ? 'event' : base.kind;
    f.due.value = v.date || (base.kind === 'todo' ? base.day : '');
    f.startDate.value = v.date || base.day || ymd(new Date());
    f.startTime.value = v.time || '';
    f.endDate.value = v.endDate || '';
    f.endTime.value = v.endTime || '';
    f.repeat.value = v.repeat || '';
    f.reminder.value = v.remind && v.time ? '0' : 'keep';
  }
  showKind();
}

function openSheet({ kind = 'todo', item, day = '', title = '', notes = '' } = {}) {
  form.reset();
  editing = item; heard = null; chosen = new Set(kind === 'todo' ? item?.tags : []); typed = [];
  cal = (kind === 'event' && item?.cal) || writable().find(c => c.primary)?.id || ''; raw = manual = kindPicked = false; base = { kind, day, notes };
  const event = item && kind === 'event';
  const before = event && {
    startDate: ymd(startOf(item)), startTime: item.allDay ? '' : hm(startOf(item)),
    endDate: item.allDay ? addDays(item.end, -1) : ymd(endOf(item)), endTime: item.allDay ? '' : hm(endOf(item)),
  };
  f.kind.value = kind;
  f.title.value = item?.title || title;
  f.notes.value = notes;
  f.title.placeholder = item ? '' : L('例如：明天下午三點開會');
  form.querySelector('.segments').hidden = !!item;
  $('heard').hidden = !!item;
  f.repeat.parentElement.hidden = !!item;
  f.reminder.options[0].textContent = item ? L('維持原設定') : L('日曆預設');
  $('sheetTitle').textContent = item ? (event ? L('修改行程') : L('修改待辦')) : L('要記下什麼？');
  if (event) for (const k in before) f[k].value = before[k];
  else if (item) { f.due.value = item.due; f.notes.value = item.notes; }
  paintedFor = ''; choosingEnd = false; wheelFor = ''; $('wheel').hidden = true;
  if (item) { showKind(); showChips(); } else listen();

  const error = form.querySelector('.error'), del = form.querySelector('.delete');
  const buttons = [...form.querySelectorAll('.buttons button')];
  error.textContent = '';
  del.hidden = !item;
  del.textContent = item?.repeats ? L('刪除這一次') : L('刪除');
  const run = async (action, text) => {
    buttons.forEach(b => { b.disabled = true; });
    error.textContent = '';
    try {
      await action();
      sheet.close();
      latest++;
      refresh();
      toast(text);
    } catch (err) {
      error.textContent = err.message === 'LOGIN' ? L('Google 登入已過期。請先複製內容，關閉視窗後重新登入。') : err.message;
      if (err.message === 'LOGIN') fail(err);
    }
    buttons.forEach(b => { b.disabled = false; });
  };
  form.onsubmit = e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const title = (!heard ? v.title : v.kind === 'event' ? heard.title + leftover() : heard.time ? v.title.replace(/(^|\s)[#＃](\S+)/g, (all, gap, t) => (heard.tags.includes(t) ? gap : all)) : heard.title).trim();
    if (!title) { error.textContent = L('請填名稱'); return; }
    run(async () => {
      if (v.kind === 'todo') { const t = { title, due: v.due, notes: v.notes, tags: [...chosen] }; return item ? G.updateTodo(item, t) : G.addTodo(t); }
      const change = { title };
      // 沒動到時間就不送，免得改掉其他時區或秒數
      if (!item || Object.keys(before).some(k => v[k] !== before[k])) Object.assign(change, toGoogleTimes(v));
      if (v.reminder !== 'keep') change.reminder = v.reminder === 'none' ? null : +v.reminder;
      if (!item) return G.addEvent({ ...change, cal, repeat: v.repeat, notes: base.notes });
      await G.updateEvent(item, change);
      if (cal === item.cal || item.repeats) return;
      try { await G.moveEvent(item, cal); }
      catch (err) { if (err.message === 'LOGIN') throw err; refresh(); throw new Error(L('其他修改已儲存，但分類沒有換成功。') + err.message); }
    }, item ? L('已儲存') : L`已記下「${title}」`);
  };
  del.onclick = () => {
    if (confirm(item.repeats ? L('只會刪除這一次。要刪除整個系列，請到 Google 日曆。確定嗎？') : L('確定要刪除嗎？'))) run(() => (event ? G.deleteEvent(item) : G.deleteTodo(item)), L('已刪除'));
  };
  sheet.showModal();
  (item ? $('sheetTitle') : f.title).focus(); // 修改時不要一打開就彈出手機鍵盤
}
form.oninput = e => {
  if (e.target === f.title) return listen();
  if (e.target.name === 'kind') kindPicked = true; else manual = true;
  showKind();
};
$('heard').lastElementChild.onclick = () => {
  raw = true;
  manual = false;
  listen();
  f.title.focus();
};
for (const [label, pick] of [[L('今天'), t => t], [L('明天'), t => addDays(t, 1)], [L('下週一'), t => addDays(t, 7 - (midnight(t).getDay() + 6) % 7)], [L('沒有日期'), () => '']]) {
  $('dueChips').append(h('button', { onclick: () => { f.due.value = pick(ymd(new Date())); manual = true; } }, label));
}

// ---- 管理標籤 ----
const tagsBox = $('tags'), tagsError = tagsBox.querySelector('.error');
function openTags() { tagsError.textContent = ''; showTags(); tagsBox.showModal(); $('tagsTitle').focus(); }
function showTags() {
  const colors = tagColors();
  $('tagRows').replaceChildren(...tagNames().filter(t => t !== URGENT).map(t => h('div', { className: 'tagRow' },
    h('input', { type: 'color', value: tagColor(t), ariaLabel: L`「${t}」的顏色`, onchange: e => { saveColors({ ...colors, [t]: e.target.value }); render(); showChips(); showTags(); } }),
    h('input', { value: t, maxLength: 30, ariaLabel: L`「${t}」的名稱`, onchange: e => retag(t, e.target.value.trim().replace(/^[#＃]/, '')),
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } } }),
    h('button', { className: 'delete', ariaLabel: L`刪除標籤「${t}」`, onclick: () => retag(t, null) }, L('刪除')))));
}
const badName = name => (isTag(name) ? '' : L('標籤名稱不能空白、不能全是數字，也不能有空格或 #。'));
// 改名（to 是新名稱）或刪除（to 是 null）。標籤寫在每一筆待辦裡，所以要一筆一筆改
async function retag(from, to) {
  if (to === from) return;
  tagsError.textContent = to === null ? '' : badName(to);
  if (tagsError.textContent) { showTags(); return; }
  tagsBox.inert = true;
  try {
    const hits = (await G.getTodos()).filter(t => t.tags.includes(from)); // 重新讀，免得用舊備註蓋掉別台剛改的內容
    const what = to === null ? L`刪除標籤「${from}」？` : tagNames().includes(to) ? L`已經有「${to}」了，要把「${from}」併進去嗎？` : L`把「${from}」改名成「${to}」？`;
    if (confirm(what + (hits.length ? L`會改到 ${hits.length} 件待辦的標籤，待辦本身不會刪除。` : L('目前沒有待辦用到它。')))) {
      const left = [];
      let why = '';
      for (const t of hits) {
        try { await G.updateTodo(t, { tags: [...new Set(t.tags.flatMap(x => (x !== from ? [x] : to === null ? [] : [to])))] }); }
        catch (err) { left.push(t.title); why = err.message; }
      }
      const colors = tagColors(), old = tagColor(from);
      if (to !== null && to !== URGENT && !tagNames().includes(to)) colors[to] = old;
      if (!left.length) delete colors[from];
      saveColors(colors);
      if (left.length) tagsError.textContent = L`有 ${left.length} 件沒改到：${left.join(L('、'))}。${why === 'LOGIN' ? L('Google 登入已過期，請重新登入後再試一次。') : why + L(' 可以再試一次。')}`;
      else {
        if (chosen.delete(from) && to) chosen.add(to);
        if (tagFilter === from) tagFilter = to || '';
      }
      latest++;
      await refresh();
      render();
      showChips();
    }
  } catch (err) { tagsError.textContent = err.message === 'LOGIN' ? L('Google 登入已過期，請重新登入後再試一次。') : err.message; }
  tagsBox.inert = false;
  showTags();
}
$('addTag').onclick = () => {
  const box = tagsBox.querySelector('[name=add]'), name = box.value.trim().replace(/^[#＃]/, '');
  tagsError.textContent = badName(name) || (tagNames().includes(name) ? L`已經有「${name}」了。` : '');
  if (tagsError.textContent) return;
  saveColors({ ...tagColors(), [name]: tagColor(name) });
  if (sheet.open) chosen.add(name);
  box.value = '';
  showTags(); showChips(); render();
};
tagsBox.querySelector('form').onsubmit = e => { e.preventDefault(); $('addTag').click(); };

// ---- 設定 ----
let installer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; });
const openSettings = () => { location.hash = '#settings'; };
const choose = (name, value) => { document.querySelector(`#v-settings [name=${name}][value=${value}]`).checked = true; };
function showSettings() {
  choose('nav', root.dataset.nav);
  choose('theme', root.style.colorScheme || 'auto');
  if (win) host('state').then(s => { $('tray').checked = s.closeToTray; }, fail);
  $('aiKeyRow').elements.aiKey.value = localStorage.getItem('aiKey') || '';
  $('notify').closest('.row').hidden = host && !win; // iPhone 由 Google 日曆 App 提醒
  const state = win ? 'granted' : 'Notification' in window ? Notification.permission : 'denied';
  $('notify').disabled = state !== 'default';
  $('notify').textContent = { granted: L('已開啟'), denied: L('瀏覽器已封鎖'), default: EN ? L('開啟通知') : '開啟' }[state];
  $('installRow').hidden = !installer;
  const demo = G.isDemo(), none = !demo && !localStorage.getItem('account');
  $('who').textContent = none ? L('還沒登入 Google，待辦和行事曆需要登入。') : !demo ? localStorage.getItem('account') || L('Google 帳號') : G.canLogin ? L('試用中。登入後，試用的內容不會帶過去。') : L('試用中。要同步到其他裝置，請先照 README 申請 Google 用戶端 ID。');
  $('account').textContent = none ? L('登入 Google') : demo ? (G.canLogin ? L('登入 Google') : L('結束試用')) : L('登出');
  $('account').onclick = async () => {
    if (none || demo && G.canLogin) { location.hash = '#today'; signIn(); return; }
    if (confirm(demo ? L('試用的內容會被清除，確定嗎？') : L('確定要登出嗎？這台裝置的資料會清除，Google 上的不受影響。') + (win ? L('信件帳號也會保留。') : ''))) { await G.logout(); location.replace(location.pathname); }
  };
}
$('mailRow').hidden = $('trayRow').hidden = !win;
document.querySelectorAll('#v-settings [name=nav]').forEach(r => { r.onchange = () => { localStorage.setItem('nav', root.dataset.nav = r.value); }; });
async function savePrefs() {
  const theme = document.querySelector('#v-settings [name=theme]:checked').value;
  setTheme(theme);
  if (!win) { localStorage.setItem('theme', theme); return; }
  try { $('mail').contentWindow.applyState?.(await host('prefs', { theme, closeToTray: $('tray').checked })); } catch (err) { fail(err); }
}
document.querySelectorAll('#v-settings [name=theme]').forEach(r => { r.onchange = savePrefs; });
$('tray').onchange = savePrefs;
$('editTags').onclick = () => openTags();
$('mailPrefs').onclick = () => { location.hash = '#mail'; $('mail').contentDocument.getElementById('settings').click(); };
$('aiKeyRow').onsubmit = e => {
  e.preventDefault();
  const key = e.target.elements.aiKey.value.trim();
  if (key) localStorage.setItem('aiKey', key); else localStorage.removeItem('aiKey');
  renderChat();
  toast(key ? L('金鑰已儲存') : L('金鑰已移除'));
};
$('notify').onclick = async () => { await Notification.requestPermission(); showSettings(); };
$('install').onclick = () => { installer.prompt(); installer = null; showSettings(); };
document.querySelectorAll('dialog').forEach(d => {
  d.querySelector('.cancel').onclick = () => d.close();
});

// ---- 跟 Kairon 對話 ----
// 電腦版用 Claude Code，手機版用自己的 API 金鑰
const IDEAS = win ? [L('今天有什麼行程？'), L('還有哪些待辦？'), L('下週三下午三點英文小考')] : [L('今天還有什麼事？'), L('明天下午有空嗎？'), L('把逾期的待辦排到這週')];
$('aiKeyRow').hidden = win;
function renderChat(waiting) {
  $('clearChat').hidden = !chat.log.length;
  $('clearChat').disabled = $('ask').querySelector('button').disabled = !!waiting;
  const key = win || localStorage.getItem('aiKey');
  $('log').replaceChildren(...(chat.log.length ? chat.log.map(([who, text]) => h('p', { className: who }, text)) : [h('div', { className: 'intro' },
    h('h2', {}, L('有什麼要我安排的？')),
    h('p', {}, win ? L('用說的就好，我會查行程、新增、把待辦打勾，也能陪您聊天。改時間和刪除請點那個項目。') : key ? L('用說的就好，我會查行程、新增、改時間。刪除要您自己來。') : L('跟我對話需要 Claude API 金鑰。沒有金鑰也沒關係，按「新增」一樣聽得懂「明天下午三點開會」。')),
    ...(key ? IDEAS.map(t => h('button', { onclick: () => { $('askText').value = t; $('ask').requestSubmit(); } }, t)) : [h('button', { onclick: openSettings }, L('填入金鑰'))]))]),
  waiting ? h('p', { className: 'waiting' }, L('這就去辦')) : '',
  chat.offer && !waiting ? h('button', { className: 'offer', onclick: addOffer }, L`把「${chat.offer.summary}」記進行事曆`) : '');
  if (document.body.dataset.view === 'butler') scroller.scrollTo(0, scroller.scrollHeight);
}
$('clearChat').onclick = () => { chat = { log: [], messages: [] }; sessionStorage.removeItem('chat'); renderChat(); };
async function addOffer(e) {
  e.target.disabled = true;
  try {
    await G.addEvent((await import('./claude.js')).toEvent(chat.offer));
    chat.log.push(['butler', L`已加入行事曆：${chat.offer.summary}`]);
    chat.offer = null;
    refresh();
  } catch (err) { fail(err); }
  renderChat();
}
$('ask').onsubmit = async e => {
  e.preventDefault();
  const text = $('askText').value.trim();
  if (!text || busy) return;
  if (!win && !localStorage.getItem('aiKey')) { openSettings(); return; }
  if (G.minutesLeft() <= 0) { fail(new Error('LOGIN')); return; }
  busy = true;
  $('askText').value = '';
  const before = [...chat.log];
  chat.offer = null;
  chat.log.push(['me', text]);
  renderChat(true);
  const ai = import(win ? './claude.js' : './ai.js'); // SDK 較大，用到才載入
  try {
    const r = await (await ai).ask(text, win ? before : chat.messages, data.cals);
    if (!win) chat.messages = r.messages;
    chat.offer = r.offer;
    chat.log.push(['butler', r.reply]);
    if (r.open) openSheet({ kind: 'event', item: r.open });
  } catch (err) {
    const why = await ai.then(m => m.explain(err), () => L('載入 AI 功能失敗，請檢查網路。'));
    chat.log.push(['error', win ? why : why + L(' 部分動作可能已經完成，請看一下清單。')]);
    if (err.message === 'LOGIN') fail(err);
    $('askText').value ||= text;
  }
  busy = false;
  try { sessionStorage.setItem('chat', JSON.stringify(chat)); } catch { /* 太長就不保留 */ }
  renderChat();
  latest++;
  refresh();
};

// ---- 定時：提醒、換日、同步、換新登入 ----
let lastCheck = Date.now(), lastSync = Date.now();
const desktop = matchMedia('(pointer: fine)').matches; // 手機由 Google 日曆 App 提醒，避免重複
const idle = () => !busy && !$('askText').value && !$('quick').elements.text.value && !$('quickTodo').elements.text.value && !document.querySelector('dialog[open]');
function tick() {
  const now = Date.now(), today = ymd(new Date());
  const text = e => (e.allDay ? fullDate(e.start) : `${relDay(ymd(startOf(e)), today)} ${hm(startOf(e))}`);
  if (win) {
    for (const e of dueReminders(data.events, lastCheck, now)) host('notify', { title: e.title, body: text(e) });
  } else if (desktop && 'Notification' in window && Notification.permission === 'granted') {
    for (const e of dueReminders(data.events, lastCheck, now)) {
      new Notification(e.title, { body: text(e), icon: 'icon-192.png', tag: e.key + e.start });
    }
  }
  lastCheck = now;
  if (today !== lastDay) {
    if (selected === lastDay) selected = today;
    lastDay = today;
  }
  // 電腦版換新不會離開這一頁，隨時可以做；網頁版要等使用者沒在操作
  if (G.minutesLeft() < 5 && G.canRenew() && (host ? !signedOut : idle() && G.minutesLeft() > 0)) { signIn(true); return; }
  if (now - lastSync >= (document.hidden ? 300000 : 60000) && G.minutesLeft() > 0) { lastSync = now; refresh(); }
  // 更新「現在」的位置，但不打斷鍵盤操作或滑動
  if (idle() && !document.querySelector('main :focus, [data-swipe], .leaving')) render();
}

$('sync').onclick = syncAll;
$('add').onclick = () => openSheet(document.body.dataset.view === 'calendar' ? { kind: 'event', day: selected } : document.body.dataset.view === 'today' ? { day: ymd(new Date()) } : {});
$('quick').onsubmit = $('quickTodo').onsubmit = async e => {
  e.preventDefault();
  const box = e.target.elements.text, text = box.value.trim(), p = parseQuick(text, new Date());
  if (!text || box.readOnly) return;
  if (p.time || p.repeat) { box.value = ''; openSheet({ title: text }); return; } // 有時間的是行程，讓使用者先確認
  const heard = p.title && (p.date || p.tags.length), title = heard ? p.title : text;
  box.readOnly = true;
  try {
    await save(() => G.addTodo({ title, due: p.date, notes: '', tags: heard ? p.tags : [] }));
    box.value = '';
    toast(L`已記下「${title}」` + (p.date ? `${L('，')}${relDay(p.date, ymd(new Date()))}` : ''));
  } catch (err) { fail(err); }
  box.readOnly = false;
};
document.querySelector('#v-today .gear').onclick = openSettings;
$('addOnDay').onclick = () => openSheet({ kind: 'event', day: selected });
$('prev').onclick = () => page(-1);
$('nextMonth').onclick = () => page(1);
$('goToday').onclick = () => go(ymd(new Date()), sunday(ymd(new Date())));
swipe($('grid'), null, () => page(-1), () => page(1));
// 滾輪換月。頁面還能捲就先捲，捲到底才換
let wheeled = 0;
$('grid').addEventListener('wheel', e => {
  const page = scroller, down = e.deltaY > 0;
  if (e.ctrlKey || !e.deltaY || (down ? page.scrollTop + page.clientHeight < page.scrollHeight - 1 : page.scrollTop > 0)) return;
  e.preventDefault();
  if (e.timeStamp - wheeled < 250) return; // 觸控板一次會送很多個事件
  wheeled = e.timeStamp;
  month(down ? 1 : -1);
}, { passive: false });
document.addEventListener('keydown', e => {
  if (win && (e.key === 'F5' || e.ctrlKey && e.key === 'r')) { e.preventDefault(); if (!$('app').hidden) syncAll(); return; } // 電腦版不要整頁重載
  if (e.key === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !$('app').hidden && !e.target.closest('input, textarea, select, dialog')) { e.preventDefault(); $('add').click(); }
});

// ---- 啟動 ----
function start() {
  $('welcome').hidden = true;
  $('app').hidden = false;
  addEventListener('hashchange', route);
  render();
  renderChat();
  route();
  if (win) { $('mail').src = 'mail/index.html'; host('version').then(v => { $('version').textContent = 'Kairon ' + v; }); }
  else $('version').textContent = 'Kairon v0.3.25i'; // 網頁版（iPhone）的版號，改 web\ 時最後一碼加一
  if (G.minutesLeft() > 0) refresh();
  else if (host && G.canRenew()) signIn(true);
  else if (result === null && G.canRenew()) requestAnimationFrame(() => setTimeout(() => signIn(true))); // 先畫出上次的內容，再去 Google 換登入
  else if (host && !localStorage.getItem('account')) askLogin(L('登入 Google 後，這裡會有待辦和行事曆。'));
  else askLogin(result || (navigator.onLine ? L('請重新登入 Google。') : L('目前離線，顯示的是上次同步的內容。')));
  setInterval(tick, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (G.minutesLeft() > 0) { lastSync = Date.now(); refresh(); } else if (idle() && $('notice').hidden && G.canRenew()) signIn(true);
  });
}

// ---- 電腦版自己畫的視窗列 ----
if (win) {
  const bar = $('winbar');
  root.classList.add('win');
  bar.hidden = false;
  bar.onclick = e => { const b = e.target.closest('button'); if (b) host('window', { action: b.dataset.w }); };
  // 表單開著時外面的按鈕按不到，所以點在按鈕的位置就當成按了它
  addEventListener('click', e => {
    if (e.target.tagName !== 'DIALOG') return;
    [...bar.children].find(b => { const r = b.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom; })?.click();
  });
  chrome.webview.addEventListener('message', ({ data: m }) => {
    if (m.event !== 'win') return;
    const b = bar.querySelector('[data-w=max]');
    b.ariaLabel = m.max ? L('還原視窗') : L('最大化');
    b.querySelector('use').setAttribute('href', m.max ? '#i-restore' : '#i-max');
  });
  // 視窗最上緣有一條細邊不屬於網頁，顏色要跟著主題
  const tint = () => host('window', { action: 'color', color: getComputedStyle(bar).backgroundColor });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', tint);
  new MutationObserver(tint).observe(root, { attributeFilter: ['style'] });
  tint();
}

if (win) {
  document.querySelector('[href="#mail"]').hidden = false;
  addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== $('mail').contentWindow) return;
    if (e.data.capture) openSheet(e.data.capture);
    else if ('unread' in e.data) $('unread').textContent = e.data.unread || '';
  });
} else if (!host && navigator.serviceWorker) {
  navigator.serviceWorker.onmessage = e => { if (e.data === 'updated') toast(L('有新版本。'), L('馬上更新'), () => location.reload()); };
  navigator.serviceWorker.register('sw.js');
  // 換登入會離開這一頁：剛打開就按了 ＋ 的話，回來時把表單再打開
  addEventListener('pagehide', () => { if (sessionStorage.getItem('state') && sheet.open && !editing) sessionStorage.setItem('view', '#new'); });
}
const result = G.finishLogin();
if (result === 'ok' && G.isDemo()) {
  clearDemo();
  location.reload();
} else if (G.minutesLeft() > 0 || localStorage.getItem('account') || win && localStorage.getItem('mailOnly')) {
  start();
} else {
  $('welcome').hidden = false;
  $('welcomeNote').textContent = result || (G.canLogin ? '' : L('登入功能要先照 README 設定。現在可以先試用。'));
  $('loginFirst').hidden = !G.canLogin;
  $('mailOnly').hidden = !win;
  $('mailOnly').onclick = () => { localStorage.setItem('mailOnly', '1'); location.hash = '#mail'; start(); };
  $('tryIt').className = G.canLogin ? '' : 'primary';
  $('loginFirst').onclick = () => signIn();
  $('tryIt').onclick = () => { startDemo(); start(); };
}
