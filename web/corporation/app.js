// Corporation dashboard: scan the map or the list on the left, act on the open board on the right.
import { $, $$, KINDS, PROBLEMS, STATES, api, busy, day, html, icon, metres, photoUrl, raw, rupees, size,
  stateIcon, stateTag, toast, when } from '/shared/app.js';
import * as wind from './wind.js';
import { drawing } from '/shared/drawing.js';
import { showReport } from '/shared/report.js';
import { areas } from './areas.js';
import * as asked from './requests.js';
import { editTrees, evidence, greenTag, reviewPhotos, treeDue, trees, treeTag } from './evidence.js';
import { askReason, fromSpace, patchOnMap } from './greenery.js';

const EVERY = 30000;
const DAY = 86400000;
// The first three are board states needing an officer. Wind and tree reviews can overlap them.
const RISK = ['breaks_rule', 'not_registered', 'needs_technician', 'wind_risk', 'trees', 'unknown', 'ok', 'closed', 'removed'];
const NEEDS_OFFICER = RISK.slice(0, 3);
// A board at risk in the coming wind needs an officer too, whatever its own state.
const GROUPS = [...NEEDS_OFFICER, 'wind_risk', 'trees'];

const el = Object.fromEntries(['desk', 'nav', 'main', 'title', 'fresh', 'again', 'tools', 'q', 'by-state', 'by-zone',
  'chips', 'list', 'foot', 'panel', 'ask', 'photo', 'say', 'alarm', 'banner', 'map', 'map-box', 'map-note', 'wind', 'key'].map((id) => [id, document.getElementById(id)]));

let boards = null;             // the register, null until it first loads
let requests = [];             // people asking for a new board
let guide = null;              // suggested limits for every zone, read when that page first opens
let demo = { enabled: false, deleted: [] };
let updatedAt = 0;
let problem = '';              // why the last update failed
let here = { page: 'map', id: null };
let air = null;                // what the wind is doing, null until it first loads
let airProblem = '';
let alarmed = '';              // the alert we have already spoken about
let windOpen = null;           // whether the wind card is open, null until someone chooses
let panelError = '';
let newest = 0;                // number of the latest list request, so a slow old reply is ignored
const full = new Map();        // board id to its details
const space = new Map();       // board id to what satellites show around it
const mark = new Map();        // board id to what the list said when we read those details
let look = { q: '', state: '', zone: '', only: '', sort: 'id', down: false };
try { look = { ...look, ...JSON.parse(sessionStorage.getItem('look')) }; } catch { /* start fresh */ }

/* Small helpers */

const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// The API supplies calendar dates. Use the same day in Chennai even on a laptop set to another zone.
const chennaiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
const noticeDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const noticeDay = (iso) => noticeDate.format(new Date(iso));
const daysLeft = (b) => (Date.parse(b.notice_due) - Date.parse(chennaiDate.format(new Date()))) / DAY;
const hasNotice = (b) => Boolean(b.notice_at) && b.state !== 'removed';
const gust = (b) => air?.risks[b.id];
const atRisk = (b) => gust(b)?.level === 'at_risk';
const practising = () => air?.mode === 'practice';
const windWhy = (b) => `${practising() ? 'Practice. ' : ''}${gust(b).why}`;
const stateNeeds = (b) => NEEDS_OFFICER.includes(b.state);
const needsOfficer = (b) => stateNeeds(b) || atRisk(b) || Boolean(b.tree_review) || treeDue(b);
const inGroup = (b, group) => group === 'trees' ? Boolean(b.tree_review) || treeDue(b) : group === 'wind_risk' ? atRisk(b) : b.state === group;
const why = (b) => (b.urgent ? 'Urgent. Parts hanging loose' : b.state_why);
const place = (b) => b.street ?? b.zone_name;
const natural = new Intl.Collator('en', { numeric: true }).compare;
const pages = {
  map: ['Map', 'map'],
  requests: ['Requests', 'inbox'], today: ['Today', 'home'], all: ['All boards', 'list'], technicians: ['Technicians', 'tool'], notices: ['Notices', 'notice'],
  areas: ['Area guide', 'ruler'],
};
const link = (page, id) => `#${page}${id ? `/${asked.isRequest(id) ? 'request' : 'board'}-${encodeURIComponent(id)}` : ''}`;
const small = matchMedia('(max-width:899px)');

/** Change a part of the page only if it differs, keeping focus and opened details as they were. */
const painted = new WeakMap();
function paint(box, markup) {
  const next = String(markup);
  if (painted.get(box) === next) return;
  painted.set(box, next);
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.closest('[data-key]')?.dataset.key;
  const opened = $$('details[open]', box).map((d) => d.dataset.name);
  box.innerHTML = next;
  for (const d of $$('details', box)) d.open = opened.includes(d.dataset.name);
  if (active && active !== box) {
    (key && $(`[data-key="${CSS.escape(key)}"]`, box) || box.closest('[tabindex]') || box).focus({ preventScroll: true });
  }
}

/* Where we are: #today, #all/board-KOD%200031, or #board-KOD%200031 for the map */

function readHash() {
  const [, page, id] = /^#?(map|requests|today|all|technicians|notices|areas)?\/?(?:(?:board|request)-(.+))?$/.exec(location.hash) ?? [];
  let board = null;
  try { board = id ? decodeURIComponent(id) : null; } catch { /* a broken link opens the list */ }
  return { page: page ?? 'map', id: board };
}

let listScroll = 0;
let byKeyboard = false;
function route() {
  if (location.hash === '#list') { // from the skip link. The map has no list, so open the one with every board
    if (here.page === 'map') { here = { page: 'all', id: here.id }; draw(); }
    history.replaceState(null, '', link(here.page, here.id));
    el.list.focus();
    return;
  }
  const before = here;
  here = readHash();
  const newBoard = here.id !== before.id;
  if (newBoard && !before.id) listScroll = scrollY;
  if (newBoard) { panelError = ''; el.panel.scrollTop = 0; }
  draw();
  if (here.page !== before.page) scrollTo(0, 0);
  if (newBoard && here.id) {
    if (small.matches) scrollTo(0, 0);
    if (small.matches || byKeyboard) $('#panel-title')?.focus({ preventScroll: true });
    else $('tr.on', el.list)?.scrollIntoView({ block: 'nearest' });
    el.say.textContent = `${asked.isRequest(here.id) ? 'Request' : 'Board'} ${here.id} is open`;
    readBoard(here.id);
  } else if (newBoard && here.page === before.page) {
    // Closed: go back to the row it came from.
    if (small.matches) scrollTo(0, listScroll);
    if (here.page === 'map') map?.focus();
    else $(`[data-key="${CSS.escape(before.id)}"]`, el.list)?.focus({ preventScroll: true });
  }
  byKeyboard = false;
}

/* Reading from the server */

/** Tell the officer about requests that came in while the page was open. */
function announce(fresh) {
  if (fresh.length) toast(fresh.length === 1 ? `New request from ${fresh[0].name}, ${fresh[0].street ?? fresh[0].zone_name}` : `${fresh.length} new requests`);
}

const markOf = (b) => b.code ? JSON.stringify([b.state, b.revision, b.reports]) : JSON.stringify([b.state, b.state_why, b.reports, b.notice_at, b.notice_received_on, b.photo, b.job?.id, b.job?.reasons, b.last, b.tree_review, b.tree_plan]);

async function refresh() {
  const mine = ++newest;
  readWind();
  el.again.setAttribute('aria-busy', 'true');
  try {
    const [next, session, asks] = await Promise.all([api('/boards'), api('/demo'), api('/permits')]);
    if (mine !== newest) return;
    if (boards) announce(asks.filter((r) => r.state === 'new' && !requests.some((x) => x.code === r.code && x.revision === r.revision)));
    requests = asks;
    demo = session;
    boards = next;
    for (const id of demo.deleted) { full.delete(id); mark.delete(id); }
    if (demo.deleted.includes(here.id)) {
      history.replaceState(null, '', link(here.page));
      route();
    }
    updatedAt = Date.now();
    problem = '';
  } catch (e) {
    if (mine !== newest) return;
    problem = e.message;
  } finally {
    if (mine === newest) el.again.removeAttribute('aria-busy');
  }
  draw();
  if (problem) return;
  const open = asked.isRequest(here.id) ? requests.find((r) => r.code === here.id) : boards.find((b) => b.id === here.id);
  if (here.id && (!open || mark.get(here.id) !== markOf(open))) readBoard(here.id);
}

/** The wind has its own request, so the boards still show when it fails. */
async function readWind() {
  try {
    air = await api('/wind');
    airProblem = '';
  } catch (e) { airProblem = e.message; }
  draw();
}

async function readBoard(id) {
  const listed = asked.isRequest(id) ? requests.find((r) => r.code === id) : boards?.find((b) => b.id === id);
  const seen = listed && markOf(listed);
  try {
    full.set(id, await api(`/${asked.isRequest(id) ? 'permits' : 'boards'}/${encodeURIComponent(id)}`));
    if (seen) mark.set(id, seen);
    if (id === here.id) panelError = '';
    // A hint only, so the board opens without waiting for it.
    if (!asked.isRequest(id)) api(`/boards/${encodeURIComponent(id)}/greenery`).then((g) => { space.set(id, g); draw(); }, () => {});
  } catch (e) {
    if (id === here.id) panelError = e.message;
  }
  draw();
}

/* The list */

const idCell = (b) => html`<a class="id" href="${link(here.page, b.id)}" data-key="${b.id}"${raw(b.id === here.id ? ' aria-current="true"' : '')}>${b.id}</a>
  <span class="sub tuck">${place(b)}</span>`;
const streetCell = (b) => (b.street ? html`${b.street}<span class="sub">${b.zone_name}</span>`
  : html`${b.zone_name}<span class="sub">Street not recorded</span>`);
const waits = (b) => (hasNotice(b) ? `Notice sent, ${left(b).toLowerCase()}` : b.job ? `Technician asked ${ago(b.job.at)}` : '');
const whyCell = (b) => html`${reason(b)}${atRisk(b) && stateNeeds(b) && html`<span class="sub">${why(b)}</span>`}${waits(b) && html`<span class="sub">${waits(b)}</span>`}`;
const ago = (iso) => { const t = when(iso); return t === 'Just now' ? 'just now' : /ago$/.test(t) ? t : `on ${t}`; };
const left = (b) => {
  if (!b.notice_received_on) return 'Awaiting delivery';
  if (!b.notice_due) return 'No deadline set';
  const n = daysLeft(b);
  return n > 0 ? `${many(n, 'day')} left` : n === 0 ? 'Due today' : `${many(-n, 'day')} overdue`;
};

function news(b) {
  const { last } = b;
  if (!last) return html`<span class="soft">None yet</span>`;
  const who = last.who === 'Citizen' ? 'Citizen report' : last.who === 'Citizen check' ? 'Citizen check' : last.who.split(' ')[0]; // names are in the panel
  return html`<span class="num">${when(last.at)}</span><span class="sub">${who}</span>`;
}
const stateCell = (b) => html`${atRisk(b) && stateTag('wind_risk')}${stateTag(b.state)}${treeTag(b)}${greenTag(b)}
  ${here.page === 'today' && html`<span class="sub tuck">${reason(b)}</span>${waits(b) && html`<span class="sub tuck">${waits(b)}</span>`}`}`;
/** The wind comes first when it is what puts the board on the list. */
const reason = (b) => (atRisk(b) ? windWhy(b) : why(b));

const dueCell = (b) => {
  if (!b.notice_due) return html`${left(b)}<span class="sub tuck">Sent ${noticeDay(b.notice_at)}</span>`;
  const n = daysLeft(b);
  const marks = Array.from({ length: b.notice_days }, (_, i) => html`<i class="${i < n ? 'left' : ''}"></i>`);
  return html`<div class="days${n < 0 ? ' late' : ''}">${left(b)}<span aria-hidden="true">${marks}</span></div><span class="sub tuck">Due ${noticeDay(b.notice_due)}</span>`;
};

const COLUMNS = {
  id: { name: 'Board', cell: idCell, by: (b) => b.id },
  street: { name: 'Street and zone', cell: streetCell, by: (b) => `${place(b)} ${b.zone_name}` },
  state: { name: 'State', cell: stateCell, by: (b) => RISK.indexOf(b.state) },
  why: { name: 'Why', cell: whyCell },
  company: { name: 'Licensee', cell: (b) => b.licensee ?? html`<span class="soft">None on record</span>`, by: (b) => b.licensee },
  number: { name: 'Licence number', cell: (b) => b.licence_no && html`<span class="num">${b.licence_no}</span>`, by: (b) => b.licence_no },
  ends: { name: 'Licence ends', cell: (b) => b.licence_until && html`<span class="num">${day(b.licence_until)}</span>`, by: (b) => b.licence_until },
  reports: { name: 'Reports', right: true, cell: (b) => html`<span class="num${b.reports ? '' : ' soft'}">${b.reports}</span>`, by: (b) => b.reports },
  news: { name: 'Last news', cell: news },
  job: { name: 'What to look at', cell: (b) => html`${b.job.reasons.map((r, i) => html`${i ? ', ' : ''}${i ? r.charAt(0).toLowerCase() + r.slice(1) : r}`)}<span class="sub tuck">Asked ${ago(b.job.at)}</span>` },
  asked: { name: 'Asked', cell: (b) => html`<span class="num">${when(b.job.at)}</span>` },
  sent: { name: 'Notice sent', cell: (b) => html`<span class="num">${noticeDay(b.notice_at)}</span>` },
  due: { name: 'Time to reply', cell: dueCell },
};

function deleteButton(id) {
  return html`<button type="button" class="btn demo-delete" data-delete="${id}" data-key="delete ${id}"
    aria-label="Delete ${id} from demo">Delete</button>`;
}

function table(rows, names, sorted = false) {
  const head = (key) => {
    const c = COLUMNS[key];
    const on = sorted && look.sort === key;
    return html`<th scope="col" class="c-${key}${c.right ? ' right' : ''}"${raw(on ? ` aria-sort="${look.down ? 'descending' : 'ascending'}"` : '')}>${
      sorted && c.by ? html`<button type="button" data-sort="${key}" data-key="sort ${key}">${c.name}<i aria-hidden="true"></i></button>` : c.name}</th>`;
  };
  return html`<table class="in-${here.page}"><thead><tr>${names.map(head)}${demo.enabled && html`<th scope="col" class="c-demo">Demo</th>`}</tr></thead><tbody>${rows.map((b) => html`
    <tr${raw(b.id === here.id ? ' class="on"' : '')}>${names.map((key) => html`<td class="c-${key}${COLUMNS[key].right ? ' right' : ''}">${COLUMNS[key].cell(b)}</td>`)}
      ${demo.enabled && html`<td class="c-demo">${deleteButton(b.id)}</td>`}</tr>`)}</tbody></table>`;
}

const empty = (picture, title, text, button = '') =>
  html`<div class="empty">${raw(icon(picture, 32))}<h2>${title}</h2><p>${text}</p>${button}</div>`;

/** At risk in the wind first, then loose parts, then the riskiest state, then the most reports. */
function forToday() {
  const rank = (b) => [atRisk(b) ? 0 : 1, b.urgent ? 0 : 1, RISK.indexOf(b.state) + (b.state === 'needs_technician' && b.job ? 1 : 0), -b.reports];
  return boards.filter(needsOfficer).sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3] || natural(a.id, b.id);
  });
}

/** Requests use the same table as boards, with their own columns. */
function requestTable(rows) {
  const names = Object.entries(asked.COLUMNS);
  return html`<table class="in-requests"><thead><tr><th scope="col">Request</th>${names.map(([key, c]) => html`<th scope="col" class="c-${key}${c.right ? ' right' : ''}">${c.name}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr${raw(r.code === here.id ? ' class="on"' : '')}><td>${idCell({ ...r, id: r.code })}</td>
      ${names.map(([key, c]) => html`<td class="c-${key}${c.right ? ' right' : ''}">${c.cell(r)}</td>`)}</tr>`)}</tbody></table>`;
}

const views = {
  requests() {
    const waiting = requests.filter((r) => r.state === 'new').length;
    return {
      title: waiting ? `${many(waiting, 'new request')} to answer` : 'No requests waiting',
      sub: requests.length ? 'People asking to put up a board. The longest wait comes first.' : '',
      body: requests.length ? requestTable(requests)
        : empty('inbox', 'Nobody has asked for a new board', 'Requests sent from the public page show up here and on the map.', html`<a class="btn small" href="/request/">See the public page</a>`),
    };
  },
  areas() {
    if (!guide) {
      guide = {}; // asked for once
      api('/areas').then((data) => { guide = data; }, (e) => { guide = { problem: e.message }; }).finally(draw);
    }
    return {
      title: 'Area guide', sub: 'Suggested limits and tests for new boards in each zone.',
      body: guide.zones ? areas(guide, requests.filter((r) => r.state === 'new'))
        : guide.problem ? empty('offline', 'We could not load the area guide', guide.problem) : html`<div class="bone" style="--h:320px"></div>`,
    };
  },
  today() {
    const rows = forToday();
    const noticed = rows.filter(hasNotice).length;
    const asked = rows.filter((b) => b.job && !hasNotice(b)).length;
    const ready = rows.length - noticed - asked;
    const parts = [ready && `${ready} ready for a decision`, asked && `${asked} waiting for a technician`,
      noticed && `${noticed} with an open notice`].filter(Boolean);
    const counts = GROUPS.map((s) => [s, rows.filter((b) => inGroup(b, s)).length]).filter(([s, n]) => n || s === look.only);
    const shown = look.only ? rows.filter((b) => inGroup(b, look.only)) : rows;
    return {
      title: rows.length ? `${many(rows.length, 'board needs', 'boards need')} you today` : 'Nothing needs you today',
      sub: parts.length ? `${parts.join(', ')}.` : '',
      chips: rows.length ? html`<div class="chips" role="group" aria-label="Show by state">
        <button class="chip" type="button" data-only="" data-key="only" aria-pressed="${look.only ? 'false' : 'true'}">All <b class="num">${rows.length}</b></button>
        ${counts.map(([s, n]) => html`<button class="chip" type="button" data-only="${s}" data-key="only ${s}" aria-pressed="${look.only === s ? 'true' : 'false'}">${raw(stateIcon(s, 18))}${STATES[s]} <b class="num">${n}</b></button>`)}</div>` : '',
      body: shown.length ? table(shown, ['id', 'street', 'state', 'why', 'reports', 'news'])
        : rows.length ? empty('check', 'None left in this state', 'The other boards are still waiting for you.', html`<button class="btn small" type="button" data-only="">Show all</button>`)
          : empty('check', 'You are up to date', 'New reports will show up here by themselves.', html`<a class="btn small" href="#all">See all boards</a>`),
    };
  },
  all() {
    const words = look.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = boards.filter((b) => (!look.state || inGroup(b, look.state)) && (!look.zone || b.zone_name === look.zone)
      && words.every((w) => [b.id, b.street, b.licensee, b.licence_no].some((v) => v?.toLowerCase().includes(w))
        || `${b.id} ${b.licence_no}`.toLowerCase().includes(look.q.trim().toLowerCase())));
    const by = (COLUMNS[look.sort]?.by ?? COLUMNS.id.by);
    found.sort((a, b) => {
      const [x, y] = [by(a), by(b)];
      if ((x ?? '') === '' || (y ?? '') === '') return ((x ?? '') === '') - ((y ?? '') === '') || natural(a.id, b.id); // blanks last
      return (look.down ? -1 : 1) * (typeof x === 'number' ? x - y : natural(x, y)) || natural(a.id, b.id);
    });
    const narrowed = words.length || look.state || look.zone;
    const clear = html`<button class="btn plain" type="button" data-clear data-key="clear">Clear search</button>`;
    if (!boards.length) return { title: 'All boards', body: empty('list', 'No boards yet', 'Boards show here once they are registered or reported.') };
    return {
      title: 'All boards',
      sub: `${many(boards.length, 'board')} in the register and from reports.`,
      chips: narrowed && found.length ? html`<div class="found"><span>${many(found.length, 'board')} found</span>${clear}</div>` : '',
      found: narrowed ? `${many(found.length, 'board')} found` : '',
      body: found.length ? table(found, ['id', 'street', 'state', 'company', 'number', 'ends', 'reports'], true)
        : empty('search', 'No board matches', 'Check the spelling, or search with fewer words.', html`<button class="btn small" type="button" data-clear>Clear search</button>`),
    };
  },
  technicians() {
    const rows = boards.filter((b) => b.job).sort((a, b) => natural(a.job.at, b.job.at));
    return {
      title: rows.length ? many(rows.length, 'open technician job') : 'No open technician jobs',
      sub: rows.length ? 'Longest wait first. A job closes when the technician sends in the visit.' : '',
      body: rows.length ? table(rows, ['id', 'street', 'job', 'state', 'asked'])
        : empty('tool', 'No one is being waited for', 'Open a board and choose "Send a technician" to add a job.', html`<a class="btn small" href="#all">See all boards</a>`),
    };
  },
  notices() {
    const rows = boards.filter(hasNotice).sort((a, b) => natural(a.notice_due ?? 'z', b.notice_due ?? 'z') || natural(a.notice_at, b.notice_at));
    const late = rows.filter((b) => b.notice_due && daysLeft(b) < 0).length;
    const waiting = rows.filter((b) => !b.notice_received_on).length;
    return {
      title: rows.length ? many(rows.length, 'open notice') : 'No notices waiting',
      sub: rows.length ? `${waiting} awaiting delivery. ${late} overdue. Reply periods start on receipt.` : '',
      body: rows.length ? table(rows, ['id', 'street', 'state', 'company', 'sent', 'due'])
        : empty('notice', 'No notice is running', 'Record a sent notice on a board, then add the delivery date here.'),
    };
  },
};

/* Drawing */

function draw() {
  const onMap = here.page === 'map';
  el.desk.classList.toggle('on-map', onMap);
  el.map.hidden = !onMap;
  for (const part of ['list', 'chips']) el[part].hidden = onMap;
  drawNav();
  drawBanner();
  drawFresh();
  el.tools.hidden = here.page !== 'all' || !boards;
  const name = pages[here.page][0];
  if (onMap) {
    paint(el.title, html`<h1>Map of boards</h1>`);
    el.foot.hidden = true;
  } else if (boards) {
    const view = views[here.page]();
    paint(el.title, html`<h1>${view.title}</h1>${view.sub && html`<p class="soft">${view.sub}</p>`}`);
    const deleted = here.page === 'all' && demo.deleted.length > 0;
    paint(el.chips, html`${view.chips}${deleted && html`<div class="demo-bin">
      <span>Deleted from demo</span>${demo.deleted.map(id => html`<button class="chip" type="button"
        data-restore="${id}" data-key="restore ${id}">Restore ${id}</button>`)}</div>`}`);
    el.chips.hidden = !view.chips && !deleted;
    paint(el.list, view.body);
    if (view.found !== undefined && view.found !== draw.found) { draw.found = view.found; el.say.textContent = view.found; }
    drawFilters();
    el.foot.hidden = !boards.some((b) => b.sample) || ['areas', 'requests'].includes(here.page);
    el.foot.textContent = boards.every((b) => b.sample)
      ? 'All billboard pins are simulated. Street locations are real.'
      : 'Pins marked as samples are simulated. Other reports still need site checks.';
  } else {
    paint(el.title, html`<h1>${name}</h1>`);
    paint(el.list, problem
      ? empty('offline', 'We could not load the boards', problem, html`<button class="btn small" type="button" data-again>Try again</button>`)
      : html`<p class="sr">Loading boards</p><div class="stack" style="--gap:8px" aria-hidden="true">${Array(7).fill(html`<div class="bone" style="--h:62px"></div>`)}</div>`);
  }
  drawPanel();
  if (onMap) drawMap();
  const risk = air?.at_risk ? `(${practising() ? 'Practice, ' : ''}${air.at_risk} at risk) ` : '';
  document.title = `${risk}${here.id ?? name}, Chennai billboards`;
}

/* Wind alerts */

function drawBanner() {
  const markup = wind.banner(air);
  el.banner.hidden = !markup;
  el.banner.classList.toggle('practice', practising());
  paint(el.banner, markup);
  // Speak once when an alert starts, not every time the numbers move.
  const alert = air?.at_risk ? `${air.mode} ${air.storm}` : '';
  if (alert !== alarmed) { alarmed = alert; el.alarm.textContent = alert ? wind.spoken(air) : ''; }
}

async function practise(storm) {
  air = await api('/wind/practice', { body: { storm } });
  airProblem = '';
  draw();
}

function askStorm() {
  el.ask.innerHTML = wind.storms(air);
  el.ask.showModal();
  $('input:checked', el.ask).focus();
  $('form', el.ask).addEventListener('submit', async (event) => {
    event.preventDefault();
    const wrong = $('.error', el.ask);
    wrong.textContent = '';
    await busy($('[type=submit]', el.ask), 'Starting', async () => {
      try {
        await practise($('input:checked', el.ask).value);
        el.ask.close();
      } catch (e) { wrong.textContent = e.message; }
    });
  });
}

/* The map. It is loaded the first time it is needed, and then kept while other pages are open. */

let map = null;
let mapState = '';             // '', loading, ready or failed
let wanted = null;             // boards to show as soon as the map is ready
let treesOnly = false;

function drawMap() {
  const open = windOpen ?? !(small.matches || (here.id && innerWidth < 1600));
  paint(el.wind, wind.card(air, { open, problem: airProblem }));
  el.wind.classList.toggle('shut', !open);
  const note = !boards && problem ? empty('offline', 'We could not load the boards', problem, html`<button class="btn small" type="button" data-again>Try again</button>`)
    : mapState === 'failed' ? empty('map', 'The map cannot be shown on this device', 'Everything else works. The list has every board.', html`<a class="btn small" href="#all">See all boards</a>`)
      : '';
  el['map-note'].hidden = !note;
  paint(el['map-note'], note);
  el.key.hidden = !boards || Boolean(note);
  if (!boards) return;
  if (!boards.some((b) => b.tree_review)) treesOnly = false;
  const visible = boards.filter((b) => b.id === here.id || (treesOnly ? b.tree_review : b.state !== 'removed'))
    .concat(requests.filter((r) => !treesOnly && r.state === 'new').map(asked.pin));
  drawKey(visible);
  const now = { boards: visible, risks: air?.risks, openId: here.id, patch: patchOnMap(space.get(here.id)) };
  if (map) { map.set(now); map.retry(); return; }
  if (mapState) return;
  mapState = 'loading';
  import('./map.js').then(({ makeMap }) => makeMap(el['map-box'], {
    ...now, open: openFromMap, room: roomOnMap, showAll: () => filterTrees(false),
  }))
    .then((made) => { map = made; mapState = 'ready'; if (wanted) map.show(wanted); }, () => { mapState = 'failed'; el['map-box'].replaceChildren(); })
    .then(draw);
}

function filterTrees(enabled) {
  treesOnly = enabled;
  drawMap();
  map?.show(boards.filter((b) => enabled ? b.tree_review : b.state !== 'removed').map((b) => b.id));
}

function drawKey(visible) {
  const groups = ['request', 'wind_risk', ...RISK.filter((s) => s !== 'wind_risk' && s !== 'removed')];
  const counts = groups.map((s) => [s, visible.filter((b) => (s === 'wind_risk' ? atRisk(b) : b.state === s && !atRisk(b))).length]);
  const count = boards.filter((b) => b.tree_review).length;
  paint(el.key, html`${count > 0 && html`<li><button class="tree-key" data-tree-layer data-key="layer" aria-pressed="${String(treesOnly)}">
    ${raw(stateIcon('trees', 18))}${treesOnly ? 'Clear tree filter' : `Tree reviews (${count})`}</button></li>`}
    ${counts.filter(([, n]) => n).map(([s, n]) => html`<li>${raw(stateIcon(s, 18))}${STATES[s]} <b class="num">${n}</b></li>`)}
    ${boards.some((b) => b.sample) && html`<li class="soft">Sample records</li>`}`);
}

function openFromMap(id, keyboard = false) {
  byKeyboard = keyboard;
  location.hash = link('map', id);
}

/** How much of each edge of the map is covered by what lies on it. */
function roomOnMap() {
  if (el.map.clientWidth < 700) return { left: 20, right: 64, top: el.wind.offsetHeight + 24, bottom: 84 };
  return { left: el.wind.offsetWidth + 36, right: 76, top: 20, bottom: el.key.offsetHeight + 52 };
}

function showAtRisk() {
  treesOnly = false;
  const ids = boards.filter(atRisk).map((b) => b.id);
  const go = () => { if (map) map.show(ids); else wanted = ids; };
  if (here.page === 'map' && !here.id) { go(); return; }
  location.hash = link('map');
  addEventListener('hashchange', () => requestAnimationFrame(() => { map?.resize(); go(); }), { once: true });
}

function drawNav() {
  const count = boards && {
    map: '', requests: requests.filter((r) => r.state === 'new').length, areas: '', today: boards.filter(needsOfficer).length, all: boards.length,
    technicians: boards.filter((b) => b.job).length, notices: boards.filter(hasNotice).length,
  };
  paint(el.nav, Object.entries(pages).map(([key, [name, picture]]) => html`
    <a href="${link(key)}" data-key="${key}"${raw(key === here.page ? ' aria-current="page"' : '')}>${raw(icon(picture, 20))}<span>${name}</span><span class="num">${count ? count[key] : ''}</span></a>`).join(''));
}

function drawFresh() {
  const minutes = Math.floor((Date.now() - updatedAt) / 60000);
  const age = minutes < 1 ? 'just now' : `${minutes} min ago`;
  const text = !boards ? '' : problem ? `Could not update. This list is from ${age}` : `Updated ${age}`;
  if (el.fresh.textContent !== text) el.fresh.textContent = text;
  el.fresh.parentElement.classList.toggle('bad', Boolean(boards && problem));
}

function drawFilters() {
  const option = (value, text, now) => html`<option value="${value}"${raw(value === now ? ' selected' : '')}>${text}</option>`;
  const states = RISK.filter((s) => s === look.state || boards.some((b) => inGroup(b, s)));
  const zones = [...new Set(boards.map((b) => b.zone_name))].sort(natural);
  paint(el['by-state'], [option('', 'All states', look.state), ...states.map((s) => option(s, STATES[s], look.state))].join(''));
  paint(el['by-zone'], [option('', 'All zones', look.zone), ...zones.map((z) => option(z, z, look.zone))].join(''));
  el['by-state'].value = look.state;
  el['by-zone'].value = look.zone;
}

/* The open board. Each part repaints by itself, so a refresh never disturbs the rest. */

const PARTS = ['top', 'risk', 'summary', 'trees', 'space', 'photo', 'evidence', 'size', 'fee', 'wind', 'findings', 'visit', 'reports', 'past', 'licence', 'acts'];

function drawPanel() {
  el.panel.hidden = !here.id;
  el.desk.classList.toggle('open', Boolean(here.id));
  if (!here.id) return;
  if (!el.panel.children.length) {
    el.panel.innerHTML = PARTS.map((p) => `<div data-part="${p}"></div>`).join('');
  }
  const part = (name, markup, look_ = 'part') => {
    const box = $(`[data-part=${name}]`, el.panel);
    box.className = markup ? look_ : '';
    box.hidden = !markup;
    paint(box, markup || '');
  };
  const listed = boards?.find((x) => x.id === here.id);
  const b = full.get(here.id);
  const risk = gust(here);
  const told = risk?.level === 'at_risk' ? 'at_risk' : risk?.level === 'watch' ? 'watch' : '';
  part('top', html`<a class="btn plain panel-back" href="${link(here.page)}">${raw(icon('back', 20))}Back</a>
    <h2 id="panel-title" tabindex="-1">${here.id}</h2>
    <a class="icon-btn panel-x" href="${link(here.page)}" aria-label="Close" title="Close">${raw(icon('close', 22))}</a>`, 'panel-top');
  if (asked.isRequest(here.id) && b) {
    const own = { summary: asked.summary(b), size: asked.plan(b), findings: asked.checks(b), wind: asked.tests(b), reports: asked.reports(b), licence: asked.applicant(b), past: asked.past(b) };
    for (const name of PARTS.slice(1, -1)) part(name, own[name] ?? '', name === 'summary' ? 'part first' : 'part');
    part('acts', asked.acts(b), 'acts');
    return;
  }
  part('risk', told && html`${raw(icon('wind', 24))}<div><p class="strong">${practising() ? 'Practice. ' : ''}${told === 'at_risk' ? 'At risk in this wind' : 'Watch this board'}</p>
    <p>${risk.why}. The peak is ${wind.momentOf(risk.at) === 'now' ? '' : 'at '}${wind.momentOf(risk.at)}.</p></div>`, `wind-says ${told}`);
  if (!b) {
    for (const name of PARTS.slice(3)) part(name, '');
    part('summary', panelError
      ? html`<p class="why">We could not open this ${asked.isRequest(here.id) ? 'request' : 'board'}</p><p>${panelError}</p><div class="row"><button class="btn small" type="button" data-read>Try again</button><a class="btn plain" href="${link(here.page)}">Back to the list</a></div>`
      : html`${listed && stateTag(listed.state)}<p class="sr">Loading</p><div class="bone" style="--h:28px;width:70%"></div><div class="bone" style="--h:220px"></div><div class="bone" style="--h:140px"></div>`, 'part first');
    return;
  }
  part('summary', summary(b), 'part first');
  part('trees', trees(b));
  part('space', fromSpace(b, space.get(b.id)));
  part('photo', b.photo && html`<button class="shot" type="button" data-photo="${b.photo}" data-key="photo"><img src="${photoUrl(b.photo)}" alt="Latest photo of board ${b.id}" width="640"><span>See the whole photo</span></button>`, 'part joined');
  part('evidence', evidence(b));
  part('size', sizes(b));
  part('fee', fee(b));
  part('wind', strength(b));
  part('findings', findings(b));
  part('visit', visit(b));
  part('reports', reports(b));
  part('past', past(b));
  part('licence', licence(b));
  part('acts', acts(b), 'acts');
}

function summary(b) {
  return html`${stateTag(b.state)}${why(b) !== STATES[b.state] && html`<p class="why">${why(b)}</p>`}
    ${Boolean(b.sample) && html`<p class="note">Sample billboard on a real street. Its presence here is unverified.</p>`}
    <p class="soft">${b.street ? `${b.street}, ` : ''}${b.zone_name}, ward ${b.ward}</p>
    ${b.urgent && html`<p class="note strong">Keep people away until this board has been checked.</p>`}
    <a class="btn small" href="/simulation/?board=${encodeURIComponent(b.id)}" data-key="simulate">${raw(icon('wind', 20))}Simulate this street</a>
    ${demo.enabled && html`<div class="row demo-action"><span class="soft small">Temporary demo action</span>${deleteButton(b.id)}</div>`}`;
}

function sizes(b) {
  const m = b.measured;
  const c = b.certificate;
  if (!m && !c) return html`<h3>Size</h3><p class="soft">Nobody has measured this board yet, and there is no licence to compare with.</p>`;
  const real = m && { w: m.width_m.value, h: m.height_m.value, gap: m.clear_m.value };
  const allowed = c && { w: c.width_m, h: c.height_m, gap: c.clear_m };
  // The same certainty the server asks for before it says a board is too big.
  const sure = (x, limit) => x.value - limit - 0.01 > 1.645 * x.sigma;
  const over = Boolean(m && c && (sure(m.width_m, c.width_m) || sure(m.height_m, c.height_m)));
  const who = m && (m.by === 'technician' ? `Measured by technician ${b.visits.find((v) => v.data.measured)?.technician ?? ''}` : 'Measured from a photo by a citizen');
  const line = (name, x, limit) => {
    const extra = m && c ? x.value - limit : 0;
    const gap = Math.abs(extra).toFixed(1);
    const words = gap === '0.0' || Math.abs(extra) <= 1.645 * x.sigma ? 'About the same' : extra > 0 ? `${gap} m more` : `${gap} m less`;
    return html`<tr><th scope="row">${name}</th>${m && html`<td><span class="num">${x.value.toFixed(1)} ± ${Math.max(x.sigma - 1e-9, 0.1).toFixed(1)} m</span></td>`}
      ${c && html`<td><span class="num">${metres(limit)}</span></td>`}
      ${m && c && html`<td class="${name !== 'Gap below' && sure(x, limit) ? 'more' : ''}"><span class="num">${words}</span></td>`}</tr>`;
  };
  return html`<h3>${m && c ? 'Measured against licensed size' : m ? 'Measured size' : 'Licensed size'}</h3>
    ${drawing(real, allowed, over)}
    <table class="sizes"><thead><tr><td></td>${m && html`<th scope="col">Measured</th>`}${c && html`<th scope="col">Licensed</th>`}${m && c && html`<th scope="col">Difference</th>`}</tr></thead>
    <tbody>${line('Width', m?.width_m, c?.width_m)}${line('Height', m?.height_m, c?.height_m)}${line('Gap below', m?.clear_m, c?.clear_m)}</tbody></table>
    <p class="soft small">${m ? `${who}, ${ago(m.at)}.` : 'Nobody has measured this board yet.'}${m && !c ? ' There is no licence to compare with.' : ''}</p>`;
}

function strength(b) {
  const c = b.certificate;
  if (!c || !b.failure_wind_kmh) return '';
  return html`<h3>Wind</h3>
    <div class="facts">
      <div><span class="big-num num">${b.failure_wind_kmh} <small>km/h</small></span><span class="label">Expected failure wind</span></div>
      <div><span class="big-num num">${c.design_wind_kmh} <small>km/h</small></span><span class="label">On its stability certificate</span></div></div>
    <p class="soft small">An estimate from the ${b.measured ? 'measured' : 'licensed'} size, to help decide what to inspect first. It does not replace an engineer.${b.fall_depth_m ? ` If the board fell forward it could reach about ${Math.ceil(b.fall_depth_m)} m.` : ''}</p>`;
}

const fee = (b) => b.fee_lost_rs > 0 && html`<h3>Licence fee lost</h3>
  <div><span class="big-num num">${rupees(b.fee_lost_rs)} <small>a year</small></span><p class="soft small" style="margin-top:4px">For the size above its licence, at Chennai base rates.</p></div>`;

const RULE_LOOK = { violation: ['breaks_rule', 'Broken'], review: ['needs_technician', 'Needs a closer look'], unknown: ['unknown', 'Not checked'], pass: ['ok', 'Met'] };
const rule = (f) => html`<li class="rule">${raw(stateIcon(RULE_LOOK[f.status][0], 20))}<span class="strong">${f.summary}</span>
  <span class="soft small">${RULE_LOOK[f.status][1]}. ${f.clause}</span>
  ${f.status !== 'unknown' && html`<span class="small">${f.detail.split('; ').map((d) => html`<span style="display:block">${upper(d)}</span>`)}</span>`}</li>`;

function findings(b) {
  const bad = b.findings.filter((f) => f.status === 'violation' || f.status === 'review');
  const rest = b.findings.filter((f) => !bad.includes(f));
  if (!b.findings.length) return html`<h3>Rules</h3><p class="soft">Rules are checked once someone measures the board.</p>`;
  const met = rest.filter((f) => f.status === 'pass').length;
  const words = [met && `${met} met`, rest.length - met && `${rest.length - met} not checked`].filter(Boolean).join(', ');
  return html`<h3>Rules</h3>
    ${bad.length ? html`<ul class="list">${bad.map(rule)}</ul>` : html`<p>No broken rule was found.</p>`}
    ${rest.length > 0 && fold('rules', `Other rules: ${words}`, html`<ul class="list">${rest.map(rule)}</ul>`)}
    <p class="soft small">Read the clause in the <a href="${b.findings[0].source}" target="_blank" rel="noopener">official rules (opens a new tab)</a> before you quote it.</p>`;
}
const fold = (name, words, inside) => html`<details data-name="${name}"><summary data-key="fold ${name}">${words}${raw(icon('next', 18))}</summary>${inside}</details>`;

function visit(b) {
  const v = b.visits[0];
  if (!v) return '';
  return html`<h3>Last visit</h3><div class="stack" style="--gap:6px">
    <p class="soft small">Technician ${v.technician}, ${ago(v.at)}</p>
    <p><span class="strong">${v.data.health.title}.</span> ${v.data.health.state !== 'ok' && `${v.data.health.detail}.`}</p>
    ${v.data.notes && html`<p class="quote">${v.data.notes}</p>`}</div>`;
}

function reports(b) {
  if (!b.reports.length) return html`<h3>Reports</h3><p class="soft">No one has reported this board.</p>`;
  const names = Object.fromEntries(PROBLEMS);
  const one = (r) => html`<li class="stack" style="--gap:4px"><p class="strong">${r.headline}</p>
    <p class="soft small">${upper(ago(r.at))}, code <span class="num">${r.code}</span></p>
    ${r.problems.length > 0 && html`<p class="small">Marked: ${r.problems.map((p) => (names[p] ?? p).toLowerCase()).join(', ')}</p>`}
    ${r.note && html`<p class="quote">${r.note}</p>`}
    ${r.photo && r.photo !== b.photo && html`<div><button class="btn plain" style="margin-left:-12px" type="button" data-photo="${r.photo}" data-key="photo ${r.code}">${raw(icon('image', 20))}See photo</button></div>`}</li>`;
  return html`<h3>${many(b.reports.length, 'report')}</h3><ul class="list">${b.reports.slice(0, 3).map(one)}</ul>
    ${b.reports.length > 3 && fold('reports', `${b.reports.length - 3} older`, html`<ul class="list">${b.reports.slice(3).map(one)}</ul>`)}`;
}

function past(b) {
  const one = (l, i) => html`<li class="${i === 0 ? 'new' : ''}">${l.text}<span class="sub soft small" style="display:block">${l.who}, ${ago(l.at)}</span></li>`;
  const [first, older] = [b.log.slice(0, 5), b.log.slice(5)];
  return html`<h3>History</h3><ol class="list past${older.length ? '' : ' end'}">${first.map(one)}</ol>
    ${older.length > 0 && fold('past', `${older.length} older`, html`<ol class="list past end">${older.map((l) => one(l, 1))}</ol>`)}`;
}

function licence(b) {
  const row = (name, value) => value && html`<dt>${name}</dt><dd>${value}</dd>`;
  const ends = b.licence_until && Math.ceil((new Date(b.licence_until) - Date.now()) / DAY);
  return html`<h3>${b.registered ? 'Licence' : 'Record'}</h3>
    ${!b.registered && html`<p class="soft">The register has no licence for this spot.</p>`}
    <dl class="licence">${row('Licensee', b.licensee)}${row('Licence number', b.licence_no)}
    ${row('Ends', ends !== null && html`${day(b.licence_until)}${ends < 0 ? html`<span class="more">, ended</span>` : ends <= 60 ? html`, in ${many(ends, 'day')}` : ''}`)}
    ${row('Kind', KINDS[b.kind])}${row('Site', b.site && upper(b.site.replaceAll('_', ' ')))}${row('Road width', b.road_width_m && metres(b.road_width_m))}</dl>`;
}

/* Decisions */

const ACTIONS = {
  resolve_trees: {
    button: 'Complete tree review', go: 'Complete tree review', doing: 'Saving', note: 'What did you verify?',
    says: (b) => [`Record what explains the tree change at ${b.id}. Other findings and notices stay open.`,
      'A job only about this tree check will close too.'],
    done: (b) => `Tree review completed for ${b.id}.`,
  },
  notice_sent: {
    button: 'Record a notice as sent', go: 'Record notice as sent', doing: 'Recording',
    says: (b) => [`This only records that ${b.licensee ?? 'the owner'} was sent a notice. It does not send one, so send it first.`,
      'Record the delivery date once you have proof of receipt.'],
    done: (b) => `Notice recorded for ${b.id}. Waiting for delivery.`,
  },
  notice_received: {
    button: 'Record delivery', go: 'Record delivery', doing: 'Saving',
    says: (b) => [`Use the date on the proof of delivery for ${b.id}. The notice was sent on ${noticeDay(b.notice_at)}.`,
      b.notice_days && `The licensee has ${b.notice_days} days from receipt to reply.`],
    done: (b) => b.notice_due ? `Reply due by ${noticeDay(b.notice_due)}.` : 'Delivery recorded.',
  },
  send_technician: {
    button: 'Send a technician', go: 'Send a technician', doing: 'Sending', note: 'What should they look at?',
    says: (b) => [`This adds ${b.id} to the technician job list. The job stays open until a visit is sent in.`],
    done: (b) => `${b.id} is on the technician job list.`,
  },
  removed: { button: 'Verify removal' },
  no_action: {
    button: 'Close with no action', go: 'Close with no action', doing: 'Closing',
    says: (b) => [`This takes ${b.id} off your list and sets its state to "${b.registered ? STATES.ok : STATES.closed}".`,
      b.job && 'Its open technician job will close too.', b.notice_at && 'The running notice will be cleared.'],
    done: (b) => `${b.id} is closed with no action.`,
  },
};

/** The one thing to do next, then the real alternatives. */
function choices(b) {
  const open = stateNeeds(b);
  if (hasNotice(b) && !b.notice_received_on) {
    return { main: 'notice_received', others: [!b.job && 'send_technician', open && 'removed', 'no_action'] };
  }
  if (atRisk(b) && !practising() && !b.job && !open) return { main: 'send_technician', others: [] }; // before the wind arrives
  if (b.state === 'removed' || b.state === 'closed') return { others: ['send_technician'] };
  if (b.job) return { others: [open && !b.notice_at && b.state !== 'needs_technician' && 'notice_sent', b.notice_at && 'removed', 'no_action'] };
  if (b.notice_at) return { main: open ? 'removed' : 'no_action', others: ['send_technician', open && 'no_action'] };
  if (b.state === 'needs_technician') return { main: 'send_technician', others: ['notice_sent', 'no_action'] };
  if (open) return { main: 'notice_sent', others: ['send_technician', 'no_action'] };
  return { others: ['send_technician'] };
}

function acts(b) {
  const { main, others } = choices(b);
  const rest = others.filter(Boolean);
  const look_ = (a) => (a === 'no_action' ? 'btn plain' : 'btn small');
  return html`${b.job && html`<div class="wait-for">${raw(icon('clock', 20))}<p><span class="strong">Waiting for a technician.</span> Asked ${ago(b.job.at)}.<span class="soft small" style="display:block">${b.job.reasons.join('. ')}</span></p></div>`}
    ${hasNotice(b) && html`<div class="wait-for">${raw(icon('notice', 20))}<p><span class="strong">${b.notice_received_on
      ? `Received on ${noticeDay(b.notice_received_on)}.` : `Notice sent on ${noticeDay(b.notice_at)}.`}</span>
      ${!b.notice_due ? `${left(b)}.` : daysLeft(b) < 0 ? html`<span class="more">Reply is ${left(b)}.</span>` : `Reply due by ${noticeDay(b.notice_due)}.`}</p></div>`}
    ${b.can_draft_notice && html`<button class="btn main" type="button" data-draft="${b.id}" data-key="draft">${raw(icon('notice', 20))}Download draft notice (PDF)</button>
      <p class="error" data-draft-error role="alert"></p>`}
    ${main && html`<button class="btn ${b.can_draft_notice ? 'small' : 'main'}" type="button" data-act="${main}" data-key="act ${main}">${ACTIONS[main].button}</button>`}
    ${rest.length > 0 && html`<div class="row">${rest.map((a) => html`<button class="${look_(a)}" type="button" data-act="${a}" data-key="act ${a}">${ACTIONS[a].button}</button>`)}</div>`}`;
}

async function downloadDraft(button) {
  const id = button.dataset.draft;
  const error = $('[data-draft-error]', el.panel);
  error.textContent = '';
  await busy(button, 'Preparing draft', async () => {
    try {
      const response = await fetch(`/api/boards/${encodeURIComponent(id)}/notice.pdf`);
      if (!response.ok || response.headers.get('content-type') !== 'application/pdf') {
        error.textContent = (await response.json().catch(() => null))?.detail ?? 'Could not prepare this draft. Refresh the board and try again.';
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = `draft-${id.replaceAll(' ', '-')}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      error.textContent = 'Could not download the draft. Check your connection and try again.';
    }
  });
}

async function changeDemoBoard(id, deleted) {
  await api(`/demo/boards/${encodeURIComponent(id)}`, { method: deleted ? 'DELETE' : 'PUT' });
  await refresh();
  toast(deleted ? `${id} deleted from demo. Restore it in All boards.` : `${id} restored.`);
}

function askDelete(id) {
  el.ask.innerHTML = html`<form>
    <h2 id="ask-title">Delete ${id} from this demo?</h2>
    <p>This hides the board and its jobs until you restore it in All boards or restart the demo. Photos, reports and compliance history stay saved.</p>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn demo-delete" type="submit">Delete from demo</button>
      <button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
  el.ask.showModal();
  $('[data-close]', el.ask).focus();
  $('form', el.ask).onsubmit = event => {
    event.preventDefault();
    const form = event.currentTarget;
    busy($('[type=submit]', form), 'Deleting', async () => {
      try {
        await changeDemoBoard(id, true);
        if (form.isConnected) el.ask.close();
      } catch (e) { $('.error', form).textContent = e.message; }
    });
  };
}

function ask(action) {
  const b = full.get(here.id);
  if (action === 'removed' || action === 'reference') {
    return reviewPhotos(el.ask, b, action === 'removed', async (message) => {
      toast(message);
      await readBoard(b.id);
      await refresh();
    });
  }
  const a = ACTIONS[action];
  const delivery = action === 'notice_received';
  el.ask.innerHTML = html`<form>
    <h2 id="ask-title">${a.button}</h2>
    <div class="stack" style="--gap:8px">${a.says(b).filter(Boolean).map((line) => html`<p>${line}</p>`)}</div>
    ${delivery && html`<div class="field"><label for="received">Date received</label>
      <input id="received" type="date" required min="${chennaiDate.format(new Date(b.notice_at))}" max="${chennaiDate.format(new Date())}"></div>`}
    <div class="field"><label for="note">${a.note ?? 'Note'} ${action !== 'resolve_trees' && html`<span class="soft" style="font-weight:400">(optional)</span>`}</label>
      ${b.reports.length > 0 && html`<p class="hint" id="note-hint">Only staff can read this. People who reported the board see the decision, not your note.</p>`}
      <textarea id="note" maxlength="1000" ${action === 'resolve_trees' && 'required'}${raw(b.reports.length ? ' aria-describedby="note-hint"' : '')}></textarea></div>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn main" type="submit">${a.go}</button><button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
  el.ask.showModal();
  $(delivery ? '#received' : '#note').focus();
  $('form', el.ask).addEventListener('submit', async (event) => {
    event.preventDefault();
    const wrong = $('.error', el.ask);
    wrong.textContent = '';
    await busy($('[type=submit]', el.ask), a.doing, async () => {
      try {
        const body = { action, note: $('#note').value.trim() };
        if (delivery) body.received_on = $('#received').value;
        const after = await api(`/boards/${encodeURIComponent(b.id)}/decisions`, { body });
        full.set(b.id, after);
        el.ask.close();
        toast(a.done(after));
        await refresh();
        // The button that opened this may be gone, so keep the keyboard in the panel.
        if (document.activeElement === document.body && here.id === b.id) $('#panel-title')?.focus({ preventScroll: true });
      } catch (e) { wrong.textContent = e.message; }
    });
  });
}

function enlarge(id) {
  el.photo.innerHTML = html`<div class="row"><strong>${here.id}</strong><button class="icon-btn" type="button" data-close aria-label="Close the photo">${raw(icon('close', 22))}</button></div><img src="${photoUrl(id)}" alt="Photo of board ${here.id}">`;
  el.photo.showModal();
}

/* What people do */

function keep() {
  try { sessionStorage.setItem('look', JSON.stringify(look)); } catch { /* private window */ }
  draw();
}

document.addEventListener('click', (event) => {
  const hit = (name) => event.target.closest(`[data-${name}]`);
  let on;
  if ((on = hit('delete'))) askDelete(on.dataset.delete);
  else if ((on = hit('restore'))) busy(on, 'Restoring', () => changeDemoBoard(on.dataset.restore, false)).catch(e => toast(e.message));
  else if ((on = hit('act'))) { ask(on.dataset.act); if (on.dataset.note) $('#note').value = on.dataset.note; }
  else if (hit('green-reason')) {
    const b = full.get(here.id);
    askReason(el.ask, b, (after) => { space.set(b.id, after); toast('Reason saved.'); readBoard(b.id); refresh(); });
  }
  else if ((on = hit('answer'))) {
    asked.ask(el.ask, full.get(here.id), on.dataset.answer, (after) => {
      full.set(after.code, after);
      toast({ granted: `Permission granted. It is now board ${after.board_id}.`, refused: 'Permission refused.', changes: 'Sent back for changes.' }[after.state]);
      refresh();
    });
  } else if ((on = hit('sheet'))) {
    const r = full.get(here.id);
    showReport({ ...r.reports[on.dataset.sheet].data, planned: true }, r.code);
  }
  else if (hit('reference')) ask('reference');
  else if (hit('trees')) {
    const b = full.get(here.id);
    editTrees(el.ask, b, async () => { toast('Trees saved'); await readBoard(b.id); await refresh(); });
  }
  else if (hit('tree-layer')) filterTrees(!treesOnly);
  else if ((on = hit('draft'))) downloadDraft(on);
  else if ((on = hit('photo'))) enlarge(on.dataset.photo);
  else if ((on = hit('close'))) on.closest('dialog').close();
  else if ((on = hit('only'))) { look.only = on.dataset.only; keep(); }
  else if ((on = hit('sort'))) {
    const key = on.dataset.sort;
    // Reports start from the most, everything else from A or the riskiest.
    look.down = look.sort === key ? !look.down : key === 'reports';
    look.sort = key;
    keep();
  } else if (hit('clear')) {
    Object.assign(look, { q: '', state: '', zone: '' });
    el.q.value = '';
    keep();
    el.q.focus();
  } else if (hit('again')) busy(hit('again'), 'Trying', refresh);
  else if (hit('show')) showAtRisk();
  else if ((on = hit('end'))) busy(on, 'Ending', () => practise(null)).catch((e) => toast(e.message));
  else if (hit('practise')) askStorm();
  else if (hit('wind')) { windOpen = hit('wind').getAttribute('aria-expanded') !== 'true'; draw(); }
  else if (hit('read')) busy(hit('read'), 'Trying', () => readBoard(here.id));
  else if (event.target.closest('.id')) byKeyboard = event.detail === 0;
  else if ((on = event.target.closest('#list tbody tr')) && !String(getSelection())) $('.id', on).click();
});
for (const box of [el.ask, el.photo]) box.addEventListener('click', (event) => { if (event.target === box && box === el.photo) box.close(); });

el.list.addEventListener('keydown', (event) => {
  const links = $$('.id', el.list);
  const at = links.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: links.length - 1 }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  links[Math.max(0, Math.min(to, links.length - 1))].focus();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && here.id && !$('dialog[open]') && event.target !== el.q) location.hash = link(here.page);
});

el.q.value = look.q;
el.q.addEventListener('input', () => { look.q = el.q.value; keep(); });
el['by-state'].addEventListener('change', (e) => { look.state = e.target.value; keep(); });
el['by-zone'].addEventListener('change', (e) => { look.zone = e.target.value; keep(); });

$('#q-icon').innerHTML = icon('search', 20);
el.again.innerHTML = icon('refresh', 18);
el.again.addEventListener('click', refresh);
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - updatedAt > EVERY) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, EVERY);
setInterval(drawFresh, 5000);

here = readHash();
draw();
refresh();
