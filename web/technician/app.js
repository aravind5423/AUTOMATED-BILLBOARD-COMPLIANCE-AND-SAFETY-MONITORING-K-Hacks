// Technician app: a list of jobs, then one visit asked one screen at a time.
//
// Routes are #jobs, #name, #job-12 and #job-12-photo (any step), so the phone's back button works.
// Answers are kept on the phone as they are given, so a reload or a lost signal loses nothing.
import {
  $, $$, KINDS, PROBLEMS, api, busy, day, html, icon, metres, photoUrl, raw, size, stateIcon, stateTag,
  toast, uploadPhoto, when, whereAmI,
} from '/shared/app.js';
import { advice, canUndo, createMarker } from '/shared/outline.js';
import { STEPS as POINTS, measureRequest } from '/shared/tapper.js';
import { FRAMES } from '/shared/structure.js';
import { TREE, createTreeMarker, gained, slider, statesOf, treeAdvice, verdict } from '/shared/trees.js';

const app = $('#app');
const i = (name, px) => raw(icon(name, px));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ---------- Saved on this phone ---------- */

const memory = {}; // used when the browser blocks storage
const saved = {
  get(key, otherwise = null) {
    try { return JSON.parse(localStorage.getItem(`technician.${key}`)) ?? memory[key] ?? otherwise; } catch { return memory[key] ?? otherwise; }
  },
  set(key, value) {
    memory[key] = value;
    try { localStorage.setItem(`technician.${key}`, JSON.stringify(value)); } catch { /* memory still has it */ }
  },
  drop(key) {
    delete memory[key];
    try { localStorage.removeItem(`technician.${key}`); } catch { /* nothing to remove */ }
  },
};
const draftOf = (id) => saved.get(`draft.${id}`);
const keep = (id, changes) => saved.set(`draft.${id}`, { ...draftOf(id), ...changes });
const newDraft = (job) => saved.set(`draft.${job.id}`, {
  job, step: 'photo', photo: null, noPhoto: false, points: {}, noSize: false, distance: '', measured: null,
  facts: {}, site: null, road: job.board.road_width_m ? String(job.board.road_width_m) : '', problems: [], notes: '',
});

/* ---------- Finished visits waiting for a signal ---------- */

const unsent = () => saved.get('unsent', []);
const dropUnsent = (jobId) => saved.set('unsent', unsent().filter((v) => v.jobId !== jobId));
let sending = false;

/** True if the visit did reach the server although its reply was lost on the way back. */
async function arrived(visit) {
  const board = await api(`/boards/${encodeURIComponent(visit.boardId)}`);
  return board.visits.some((v) => v.job_id === visit.jobId && v.technician === visit.body.technician);
}

async function sendUnsent() {
  if (sending || !unsent().length) return;
  sending = true;
  let sent = 0;
  for (const visit of unsent()) {
    try {
      await api(`/jobs/${visit.jobId}/visit`, { body: visit.body });
    } catch (error) {
      if (error.offline) break;
      if (error.status >= 500) continue; // a fault on the server, so try again later
      const closed = error.status === 404;
      if (!(closed && await arrived(visit).catch(() => false))) {
        // Keep it, say why, and let the person open it and fix it.
        const problem = closed ? 'Someone else finished this job first. If you found something new, tell the office before you delete this.' : error.message;
        saved.set('unsent', unsent().map((v) => v.jobId === visit.jobId ? { ...v, problem } : v));
        continue;
      }
    }
    dropUnsent(visit.jobId);
    saved.drop(`draft.${visit.jobId}`);
    sent += 1;
  }
  sending = false;
  if (sent) toast(`${plural(sent, 'saved visit')} sent`);
  if (route().name === 'jobs') showJobs({ quiet: true });
}
window.addEventListener('online', sendUnsent);
setInterval(sendUnsent, 30000); // a phone can say it is online before the signal really works

/* ---------- Moving between screens ---------- */

function route() {
  const [, id, step] = location.hash.match(/^#job-(\d+)(?:-(\w+))?$/) ?? [];
  if (id) return { name: step ?? 'job', id: Number(id) };
  return { name: location.hash === '#name' ? 'name' : 'jobs' };
}
/** edit means we came from "Check your answers" and should return there. */
function go(hash, { replace = false, edit = false } = {}) {
  const state = { from: replace ? history.state?.from : location.hash || '#jobs', edit };
  history[replace ? 'replaceState' : 'pushState'](state, '', hash);
  show();
}
/** Same as the phone's back button when that leads to the right screen. */
function back(hash) {
  if (history.state?.from === hash) history.back();
  else go(hash, { replace: true });
}
window.addEventListener('popstate', () => show());

let screenNo = 0; // goes up on every screen, so late replies for an old one can be ignored
let leave = () => {};
let listScroll = 0;

/** Draw a whole screen and move focus to its heading. */
function screen({ title, top, progress = '', body, actions = '', scroll = 0 }) {
  app.innerHTML = html`<header>${top}${progress}</header><main class="body">${body}</main>${
    actions && html`<div class="actions">${actions}</div>`}`;
  document.title = `${title} | Technician jobs`;
  const h1 = $('h1', app);
  h1.tabIndex = -1;
  h1.focus({ preventScroll: true });
  window.scrollTo(0, scroll);
}
const backBar = (to, title, end = '') => html`<div class="top">
  <button class="icon-btn" data-back="${to}" aria-label="Back">${i('back')}</button>
  <span class="title grow">${title}</span>${end}</div>`;
app.addEventListener('click', (e) => {
  const link = e.target.closest('[data-back],[data-go]');
  if (!link) return;
  e.preventDefault();
  if (link.dataset.back) back(link.dataset.back);
  else go(link.dataset.go, { edit: 'edit' in link.dataset });
});

function show() {
  if ($('.joblist', app)) listScroll = window.scrollY;
  leave(); leave = () => {};
  screenNo += 1;
  const { name, id } = route();
  if (name === 'name' || !saved.get('name')) return showName();
  if (name === 'jobs') return showJobs();
  if (name === 'job') return showJob(id);
  if (name === 'done') return showDone(id);
  return showStep(id, name);
}

const alertBox = (id) => html`<p class="error" id="${id}" role="alert"></p>`;
function complain(selector, text) {
  const box = $(selector, app);
  if (!box) return;
  box.innerHTML = text ? html`${i('alert', 22)}<span>${text}</span>` : '';
  if (text) box.scrollIntoView({ block: 'nearest' });
}

/* ---------- Name ---------- */

function showName() {
  const name = saved.get('name', '');
  const first = !name;
  screen({
    title: 'Your name',
    top: first ? html`<div class="top"><span class="title" style="padding-left:12px">Technician jobs</span></div>` : backBar('#jobs', 'Jobs'),
    body: html`<div class="lead"><h1>What is your name?</h1>
        <p class="soft">It goes on each visit you finish, so the office knows who to ask. ${first && 'You only enter it once on this phone.'}</p></div>
      <form id="form" class="field" novalidate><label for="who">Full name</label>
        <input type="text" id="who" maxlength="80" autocomplete="name" autocapitalize="words" enterkeyhint="done" value="${name}" aria-describedby="name-error">
        ${alertBox('name-error')}</form>`,
    actions: html`<button class="btn main" form="form">${first ? 'See the jobs' : 'Save name'}</button>`,
  });
  $('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = $('#who').value.trim().replace(/\s+/g, ' ');
    if (!typed) { complain('#name-error', 'Enter your name to carry on.'); $('#who').focus(); return; }
    saved.set('name', typed);
    if (route().name === 'name') back('#jobs'); else show();
  });
}

/* ---------- Job list ---------- */

let here = null; // last known position
const street = (board) => board.street ?? 'Unregistered board';
const sub = (board) => `${board.id}, ${board.zone_name}`;

function metresAway({ lat, lon }) {
  const rad = Math.PI / 180;
  const x = (lon - here.lon) * rad * Math.cos((lat + here.lat) / 2 * rad), y = (lat - here.lat) * rad;
  return Math.hypot(x, y) * 6371000;
}
const away = (m) => m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m away` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km away`;

/** Jobs still to visit, in the order shown on the list. */
function inOrder(jobs) {
  const waiting = new Set(unsent().map((v) => v.jobId));
  const left = jobs.filter((j) => !waiting.has(j.id));
  return left.sort(here ? (a, b) => metresAway(a.board) - metresAway(b.board) : (a, b) => a.at < b.at ? -1 : 1);
}

async function findMe() {
  here = await whereAmI();
  saved.set('nearest', true);
}
/** Only look without being asked when the person already said yes once. */
async function mayLook() {
  if (saved.get('nearest')) return true;
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch { return false; }
}

const jobCard = (job) => {
  const b = job.board;
  return html`<li><a class="card job" href="#job-${job.id}" data-go="#job-${job.id}">
    <div class="row"><div class="grow"><h2>${street(b)}</h2><p class="soft">${sub(b)}</p></div><span class="go">${i('next')}</span></div>
    <ul class="why">${job.reasons.map((r) => html`<li>${raw(stateIcon(b.state))}<span>${r}</span></li>`)}</ul>
    <div class="foot"><span>${i('clock', 18)}${when(job.at)}</span>
      ${here && html`<span>${i('pin', 18)}${away(metresAway(b))}</span>`}
      ${draftOf(job.id) && html`<span class="started">${i('tool', 18)}Visit started</span>`}</div></a></li>`;
};

const unsentBox = () => {
  const list = unsent(), waiting = list.some((v) => !v.problem);
  return list.length > 0 && html`<section class="note stack" style="--gap:12px" aria-label="Visits waiting to be sent">
    <div class="row">${i('offline')}<h2 class="grow" style="font-size:18px">${plural(list.length, 'visit')} not sent yet</h2></div>
    ${waiting && html`<p>Saved on this phone. Keep this page open and it will send when there is a signal.</p>`}
    ${list.map((v) => html`<div><p class="strong">${v.label}</p>
      ${v.problem && html`<p class="error">${i('alert', 22)}<span>${v.problem}</span></p>
        <div class="row" style="--gap:0;margin-left:-12px"><button class="btn plain" data-open="${v.jobId}">Open the visit</button>
        <button class="btn plain" data-drop="${v.jobId}">Delete it</button></div>`}</div>`)}
    ${waiting && html`<button class="btn small" id="send">Send now</button>`}</section>`;
};

let drawn = ''; // the list as last shown, so a check that finds nothing new does not disturb it
function drawJobs(jobs, { from = null, looking = false, quiet = false } = {}) {
  const left = inOrder(jobs);
  const bar = html`<div class="top"><button class="who" data-go="#name" aria-label="${saved.get('name')}. Change your name">${i('person')}<span>${saved.get('name')}</span></button>
    <button class="icon-btn push" id="again" aria-label="Refresh the list">${i('refresh')}</button></div>`;
  const order = here ? 'Nearest first' : looking ? 'Finding where you are' : 'Oldest first';
  const scroll = quiet ? window.scrollY : listScroll;
  const body = html`${unsentBox()}
      <div class="lead" style="gap:2px"><h1>${left.length ? `${plural(left.length, 'job')} to visit` : 'No jobs to visit'}</h1>
      ${left.length > 0 && html`<div class="order soft"><span role="status">${order}</span>
        ${!here && !looking && html`<button class="btn plain" id="nearest">Show nearest first</button>`}</div>`}</div>
      ${from && html`<p class="note row">${i('offline')}<span>No signal. This list was saved ${savedAt(from)}.</span></p>`}
      ${alertBox('list-error')}
      ${left.length ? html`<ul class="list joblist">${left.map(jobCard)}</ul>`
        : html`<div class="card empty">${i('inbox', 40)}<h2>You are up to date</h2><p>New jobs show here when a board needs a visit.</p>
          <button class="btn small" id="check" style="margin-top:8px">Check again</button></div>`}`;
  if (quiet && $('#again') && drawn === `${bar}${body}`) return;
  drawn = `${bar}${body}`;
  screen({ title: plural(left.length, 'job'), top: bar, body, scroll });
  for (const [id, words] of [['#again', ''], ['#check', 'Checking']]) {
    $(id)?.addEventListener('click', (e) => busy(e.currentTarget, words, () => showJobs({ loud: true })));
  }
  $('#send')?.addEventListener('click', (e) => busy(e.currentTarget, 'Sending', async () => {
    await sendUnsent();
    if (unsent().some((v) => !v.problem)) toast('It did not go through. The visit is safe on this phone.');
  }));
  $('#nearest')?.addEventListener('click', (e) => busy(e.currentTarget, 'Finding you', () => findMe())
    .then(() => here && drawJobs(jobs, { from, quiet: true }), (error) => complain('#list-error', error.message)));
  for (const b of $$('[data-open]')) b.addEventListener('click', () => go(`#job-${b.dataset.open}-review`));
  for (const b of $$('[data-drop]')) b.addEventListener('click', () => askDelete(b, Number(b.dataset.drop), jobs));
}
const savedAt = (iso) => { const text = when(iso); return text === 'Just now' ? 'just now' : text; };

/** Deleting a visit cannot be undone, so the first tap only asks. */
function askDelete(button, jobId, jobs) {
  if (!button.dataset.sure) { button.dataset.sure = 'yes'; button.textContent = 'Tap again to delete for good'; return; }
  dropUnsent(jobId);
  saved.drop(`draft.${jobId}`);
  drawJobs(jobs, { quiet: true });
}

async function showJobs({ quiet = false, loud = false } = {}) {
  const me = screenNo;
  const last = saved.get('jobs');
  if (last && !loud) drawJobs(last.list, { quiet });
  else if (!last) screen({
    title: 'Jobs', top: html`<div class="top"><span class="title" style="padding-left:12px">Technician jobs</span></div>`,
    body: html`<h1>Getting your jobs</h1>${[0, 1, 2].map(() => html`<div class="bone" style="--h:168px"></div>`)}`,
  });
  if (!quiet) sendUnsent();
  const current = () => me === screenNo && route().name === 'jobs';
  let list, from = null;
  try {
    list = await api('/jobs');
    saved.set('jobs', { at: new Date().toISOString(), list });
  } catch (error) {
    if (!current()) return;
    if (last && !error.offline) { drawJobs(last.list, { quiet: true }); complain('#list-error', error.message); return; }
    if (last) ({ list, at: from } = last);
    else screen({
      title: 'Jobs', top: html`<div class="top"><span class="title" style="padding-left:12px">Technician jobs</span></div>`,
      body: html`<h1>The jobs did not load</h1><p role="alert">${error.message}</p>`,
      actions: html`<button class="btn main" id="retry">Try again</button>`,
    });
    $('#retry')?.addEventListener('click', () => showJobs());
    if (!last) return;
  }
  if (!current()) return;
  const look = list.length > 0 && await mayLook(); // every time, because they move between jobs
  if (!current()) return;
  drawJobs(list, { from, looking: look, quiet: true });
  if (loud && !from) toast('The list is up to date');
  if (look) {
    await findMe().catch(() => {});
    if (current()) drawJobs(list, { from, quiet: true });
  }
}

/* ---------- Job page ---------- */

const measuredBy = (m) => `${m.by === 'technician' ? 'By a technician' : 'From a public photo'}, ${savedAt(m.at)}`;

async function showJob(id) {
  const me = screenNo;
  const known = draftOf(id)?.job ?? saved.get('jobs')?.list.find((j) => j.id === id);
  if (known) drawJob(known);
  else screen({ title: 'Job', top: backBar('#jobs', 'Jobs'), body: html`<h1>Getting this job</h1><div class="bone" style="--h:260px"></div><div class="bone" style="--h:120px"></div>` });
  try {
    const job = await api(`/jobs/${id}`);
    if (me === screenNo && JSON.stringify(job) !== JSON.stringify(known)) drawJob(job);
  } catch (error) {
    if (me !== screenNo || (known && error.offline)) return;
    if (!error.offline && saved.get('result')?.id === id) { go('#jobs', { replace: true }); return; } // just finished here
    const other = saved.get('jobs')?.list.length;
    screen({
      title: 'Job', top: backBar('#jobs', 'Jobs'),
      body: html`<h1>This job did not open</h1><p role="alert">${error.message}</p>${
        error.offline ? '' : html`<p class="soft">Someone may have visited already.</p>`}`,
      actions: error.offline ? html`<button class="btn main" id="retry">Try again</button>`
        : html`<button class="btn main" data-back="#jobs">${other ? 'See the other jobs' : 'See the jobs'}</button>`,
    });
    $('#retry')?.addEventListener('click', () => showJob(id));
  }
}

function drawJob(job) {
  const b = job.board, cert = b.certificate, m = job.measured, draft = draftOf(job.id);
  screen({
    title: street(b), top: backBar('#jobs', 'Jobs'),
    body: html`<div class="lead"><h1>${street(b)}</h1><p class="soft">${sub(b)}${b.ward ? `, ward ${b.ward}` : ''}</p></div>
      <section class="card stack" style="--gap:12px"><h2 style="font-size:18px">Why this visit is needed</h2>
        <ul class="why">${job.reasons.map((r) => html`<li>${raw(stateIcon(b.state))}<span>${r}</span></li>`)}</ul>
        <p class="soft small">Added ${savedAt(job.at)}</p></section>
      <a class="btn" href="https://www.google.com/maps/dir/?api=1&amp;destination=${b.lat},${b.lon}" target="_blank" rel="noopener">${i('route')}Get directions</a>
      <section class="card pair" aria-label="Size">
        <div><p class="soft">Licensed size</p><p class="big num">${cert ? size(cert.width_m, cert.height_m) : 'No licence'}</p>
          <p class="soft small">${cert ? `Gap below ${metres(cert.clear_m)}` : 'No record was found'}</p></div>
        <div><p class="soft">Last measured</p><p class="big num">${m ? size(m.width_m.value, m.height_m.value) : 'Not yet'}</p>
          <p class="soft small">${m ? measuredBy(m) : 'You will measure it'}</p></div></section>
      ${job.reference && html`<figure class="stack" style="--gap:8px;margin:0"><img class="shot" style="object-fit:contain" src="${photoUrl(job.reference.photo_id)}" alt="Approved site view"><figcaption class="soft">Match this view for the tree check. Include the same buildings and trees.</figcaption></figure>`}
      ${b.photo && b.photo !== job.reference?.photo_id && html`<figure class="stack" style="--gap:8px;margin:0"><img class="shot" src="${photoUrl(b.photo)}" alt="Latest photo of the board"><figcaption class="soft small">Latest photo</figcaption></figure>`}
      <section class="card"><dl class="lines">
        <div><dt>Type</dt><dd>${KINDS[b.kind] ?? 'Board'}</dd></div>
        ${b.licensee && html`<div><dt>Owner</dt><dd>${b.licensee}</dd></div>`}
        ${b.licence_no && html`<div><dt>Licence number</dt><dd>${b.licence_no}</dd></div>`}
        ${b.licence_until && html`<div><dt>Licence ends</dt><dd>${day(b.licence_until)}</dd></div>`}
        ${b.road_width_m && html`<div><dt>Road width</dt><dd>${metres(b.road_width_m)}</dd></div>`}</dl></section>
      ${b.sample === 1 && html`<p class="soft small">This is a sample record made for the demo.</p>`}`,
    actions: draft ? html`<button class="btn main" id="start">Carry on with the visit</button><button class="btn plain" id="over">Start again</button>`
      : html`<button class="btn main" id="start">Start the visit</button>`,
  });
  for (const shot of $$('.shot')) shot.addEventListener('error', () => {
    shot.closest('figure').textContent = 'The saved photo could not load. Check your connection.';
  });
  $('#start').addEventListener('click', () => {
    if (!draft) newDraft(job);
    go(`#job-${job.id}-${draftOf(job.id).step}`);
  });
  $('#over')?.addEventListener('click', (e) => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 'yes'; e.target.textContent = 'Tap again to clear your answers'; return; }
    newDraft(job);
    go(`#job-${job.id}-photo`);
  });
}

/* ---------- The visit ---------- */

const ALL_STEPS = ['photo', 'corners', 'distance', 'trees', 'board', 'place', 'damage', 'review'];
// Trees are compared with the first record, or start one when the board is marked on the photo.
const hasTrees = (d) => Boolean(d.photo && (d.job.reference || cornersOf(d)));
const stepsFor = (d) => ALL_STEPS.filter((s) => !(d.noPhoto && (s === 'corners' || s === 'distance')) && !(d.noSize && s === 'distance') && !(s === 'trees' && (d.noPhoto || (d.noSize && !hasTrees(d)))));
/** The board as fractions of the photo, clockwise. Null until all four corners are marked. */
const cornersOf = (d) => POINTS.slice(0, 4).every(({ key }) => d.points[key])
  ? POINTS.slice(0, 4).map(({ key }) => [d.points[key][0] / d.photo.width, d.points[key][1] / d.photo.height]) : null;
const allPoints = (d) => POINTS.every(({ key }) => d.points[key]);

function showStep(id, step) {
  const d = draftOf(id);
  if (!d) return go(`#job-${id}`, { replace: true });
  // Cannot mark corners without a photo, or measure without corners.
  if (!ALL_STEPS.includes(step) || (['corners', 'distance'].includes(step) && !d.photo)) return go(`#job-${id}-photo`, { replace: true });
  if (step === 'distance' && !allPoints(d)) return go(`#job-${id}-corners`, { replace: true });
  if (step === 'trees' && !hasTrees(d)) return go(`#job-${id}-board`, { replace: true });
  const steps = stepsFor(d), at = steps.indexOf(step), edit = Boolean(history.state?.edit);
  if (!edit) keep(id, { step });
  const before = edit && history.state.from ? history.state.from : at > 0 ? `#job-${id}-${steps[at - 1]}` : `#job-${id}`;
  const place = at < 0 ? ALL_STEPS.indexOf(step) : at;
  return SCREENS[step]({
    id, d, edit,
    set: (changes) => keep(id, changes),
    /** Go on, or straight back to the summary after a change. */
    next(to) {
      const after = to ?? stepsFor(draftOf(id)).find((s) => ALL_STEPS.indexOf(s) > ALL_STEPS.indexOf(step));
      // A new photo needs new corners and a new size, even when changing just one answer.
      const on = edit && !['corners', 'distance'].includes(after) ? 'review' : after;
      go(`#job-${id}-${on}`, { edit: edit && on !== 'review' });
    },
    frame: {
      top: backBar(before, street(d.job.board), html`<span class="count">Step ${place + 1} of ${steps.length}</span>`),
      progress: html`<div class="progress" role="progressbar" aria-label="Visit progress" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${place + 1}"><i style="width:${(place + 1) / steps.length * 100}%"></i></div>`,
    },
  });
}

/** A small drawing of a board with the five points to mark. */
const SPOT = { top_left: [18, 10], top_right: [102, 10], bottom_right: [102, 52], bottom_left: [18, 52], foot: [60, 80] };
const guide = (done = {}, next = null) => html`<svg class="guide" viewBox="4 0 112 90" aria-hidden="true" fill="none">
  <path d="M8 80H112" stroke="var(--line)" stroke-width="2" stroke-linecap="round"/><path d="M60 52V80" stroke="var(--soft)" stroke-width="4"/>
  <rect x="18" y="10" width="84" height="42" fill="var(--shade)" stroke="var(--soft)" stroke-width="2"/>
  ${POINTS.map(({ key }) => {
    const [x, y] = SPOT[key];
    if (key === next) return html`<circle class="next" cx="${x}" cy="${y}" r="8" fill="var(--orange)" stroke="var(--ink)" stroke-width="1.5"/>`;
    return done[key] ? html`<circle cx="${x}" cy="${y}" r="5" fill="var(--ink)"/>`
      : html`<circle cx="${x}" cy="${y}" r="4.5" fill="var(--card)" stroke="var(--soft)" stroke-width="2"/>`;
  })}</svg>`;

function photoScreen({ id, d, set, next, frame }) {
  const me = screenNo;
  let file = null, local = null;
  leave = () => local && URL.revokeObjectURL(local);

  /** state: empty, sending, failed or ready */
  function draw(state, error) {
    const picture = local ?? (d.photo && photoUrl(d.photo.id));
    screen({
      title: 'Photo', ...frame,
      body: html`<div class="lead"><h1>${{ empty: 'Take a photo of the board', sending: 'Sending the photo', failed: 'The photo was not sent', ready: 'Is the whole board in view?' }[state]}</h1>
          ${state === 'ready' && html`<p class="soft">You need all four corners and the foot of the pole.</p>`}</div>
        ${error && html`<p class="error" role="alert">${i('alert', 22)}<span>${error}</span></p>`}
        ${state === 'empty' && d.job.reference ? html`<div class="taken"><img src="${photoUrl(d.job.reference.photo_id)}" alt="The earlier photo of this board"></div>
          <ul class="tips"><li>${i('camera')}<span>This is the earlier photo. Stand in the same spot and include the same buildings and trees.</span></li>
            <li>${i('image')}<span>Use the photo as it was taken. A cropped photo gives a wrong size.</span></li></ul>` : state === 'empty' ? html`<div class="frame">${guide(Object.fromEntries(POINTS.map(({ key }) => [key, true])))}</div>
          <ul class="tips"><li>${i('camera')}<span>Stand back so all four corners and the foot of the pole are in view.</span></li>
            <li>${i('image')}<span>Use the photo as it was taken. A cropped photo gives a wrong size.</span></li></ul>`
          : html`<div class="taken"><img src="${picture}" alt="Your photo of the board"></div>`}
        ${state !== 'sending' && html`<div class="stack" style="--gap:8px">
          ${state !== 'empty' && html`<button class="btn" id="retake">${i('camera')}Take another photo</button>`}
          <button class="btn ${state !== 'empty' && 'plain'}" id="choose">${state === 'empty' && i('image')}Choose a photo on this phone</button></div>`}
        <input type="file" id="camera" accept="image/*" capture="environment" hidden><input type="file" id="album" accept="image/*" hidden>`,
      actions: {
        empty: html`<button class="btn main" id="take">${i('camera')}Take a photo</button><button class="btn plain" id="without">I cannot take a photo</button>`,
        sending: html`<button class="btn main" aria-busy="true"><span class="wait" aria-hidden="true"></span>Sending the photo</button>`,
        failed: html`<button class="btn main" id="send">Send it again</button><button class="btn plain" id="without">Carry on without a photo</button>`,
        ready: html`<button class="btn main" id="on">Measure this photo</button>`,
      }[state],
    });
    for (const button of ['#take', '#retake']) $(button)?.addEventListener('click', () => $('#camera').click());
    $('#choose')?.addEventListener('click', () => $('#album').click());
    for (const input of ['#camera', '#album']) $(input).addEventListener('change', (e) => e.target.files[0] && send(e.target.files[0]));
    $('#send')?.addEventListener('click', () => send(file));
    $('#on')?.addEventListener('click', () => next('corners'));
    $('#without')?.addEventListener('click', () => {
      set({ noPhoto: true, photo: null, points: {}, distance: '', measured: null, noSize: false, ...NO_TREES });
      next();
    });
  }

  async function send(chosen) {
    if (chosen !== file) { if (local) URL.revokeObjectURL(local); local = URL.createObjectURL(chosen); }
    file = chosen;
    draw('sending');
    try {
      const photo = await uploadPhoto(file);
      // Corners and trees belong to the old photo, so they go with it.
      keep(id, { photo, points: {}, outlined: false, measured: null, noPhoto: false, noSize: false, ...NO_TREES });
      if (me === screenNo) next('corners'); // the board is found there, so nothing to ask first
    } catch (error) {
      if (me === screenNo) draw('failed', error.offline ? 'No signal. Move to a spot with signal and send it again, or carry on without a photo.' : error.message);
    }
  }
  draw(d.photo ? 'ready' : 'empty');
}

/** The same two checks the server makes, so a bad tap shows at once, even without a signal. */
function pointsProblem(p) {
  const ring = [p.top_left, p.top_right, p.bottom_right, p.bottom_left];
  const turns = ring.map(([ax, ay], n) => {
    const [bx, by] = ring[(n + 1) % 4], [cx, cy] = ring[(n + 2) % 4];
    return (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
  });
  if (Math.min(...turns) <= 0) return 'The four corners do not make a board shape. Drag them into place or undo and tap again.';
  if (p.foot[1] <= Math.max(p.bottom_left[1], p.bottom_right[1])) return 'The foot of the pole must be below the board. Drag it down to the ground.';
  return null;
}

function cornersScreen({ d, set, next, frame }) {
  const me = screenNo;
  let points = d.points, todo = null, marker = null, state = '';
  screen({
    title: 'Corners', ...frame,
    body: html`<div class="ask"><h1 class="grow" id="say" aria-live="polite">Loading the photo</h1><div id="guide"></div></div>
      <div class="edge"><div id="photo"><div class="bone" style="--h:280px"></div></div></div>
      ${alertBox('point-error')}
      <p class="soft" id="tip"></p>`,
    actions: html`<button class="btn main" id="on">Use these points</button>
      <div class="twin"><button class="btn plain" id="undo">${i('undo', 20)}Undo</button><button class="btn plain" id="other">Mark it by hand</button><button class="btn plain" id="skip">Skip</button></div>`,
  });
  const picture = new Image();
  const load = () => { picture.src = photoUrl(d.photo.id); };
  picture.onload = () => {
    if (me !== screenNo) return;
    marker = createMarker($('#photo'), { ...d.photo, url: picture.src }, {
      points, outlined: d.outlined,
      onChange(now) {
        const moved = JSON.stringify([now.points, now.outlined]) !== JSON.stringify([points, Boolean(draftOf(d.job.id).outlined)]);
        ({ points, next: todo, state } = now);
        if (moved) set({ points, outlined: now.outlined, measured: null, noSize: false });
        const [say, tip] = advice(now);
        $('#say').textContent = say;
        $('#guide').innerHTML = state === 'found' || state === 'hand' ? guide(points, todo?.key) : '';
        $('#tip').textContent = tip;
        $('#undo').hidden = !canUndo(now);
        $('#other').textContent = state === 'found' ? 'Wrong board' : state === 'hand' ? 'Find it for me' : 'Mark it by hand';
        const wrong = todo || !Object.keys(points).length ? null : pointsProblem(points);
        complain('#point-error', wrong);
        $('#tip').hidden = Boolean(wrong);
      },
    });
    leave = () => marker.destroy();
  };
  picture.onerror = () => {
    if (me !== screenNo) return;
    $('#say').textContent = 'The photo did not load';
    $('#photo').innerHTML = html`<div class="body"><p class="soft">Check your signal and try again.</p><button class="btn" id="reload">${i('refresh')}Load the photo</button></div>`;
    $('#reload').addEventListener('click', load);
  };
  load();
  $('#undo').addEventListener('click', () => {
    if (Object.keys(points).length) marker?.undo();
  });
  $('#other').addEventListener('click', () => (state === 'found' || state === 'hand' ? marker?.swipe() : marker?.byHand()));
  $('#skip').addEventListener('click', () => { set({ noSize: true, measured: null }); next(); });
  $('#on').addEventListener('click', () => {
    if (!marker) return complain('#point-error', 'Wait for the photo to load first.');
    if (state === 'looking') return complain('#point-error', 'Still finding the board. Wait a moment, or mark it by hand.');
    if (state === 'swipe') return complain('#point-error', 'Swipe across the board first, or mark it by hand.');
    if (todo) return complain('#point-error', `${plural(POINTS.length - Object.keys(points).length, 'point')} still to mark. ${todo.label}.`);
    const wrong = pointsProblem(points);
    if (wrong) return complain('#point-error', wrong);
    set({ noSize: false });
    return next('distance');
  });
}

/** A length people typed, such as "20", "20,5" or "20.5 m". Null if it makes no sense. */
function lengthFrom(text) {
  const clean = text.trim().replace(',', '.').replace(/\s*m(etres?)?$/i, '');
  const n = Number(clean);
  return clean && n > 0 && n <= 200 ? n : null;
}

const distanceSketch = html`<svg class="sketch" viewBox="0 0 350 150" role="img" aria-label="Measure along the ground from your feet to the foot of the pole" fill="none" stroke-linecap="round" stroke-linejoin="round">
  <path d="M8 118H342" stroke="var(--line)" stroke-width="2"/>
  <g stroke="var(--soft)" stroke-width="4"><circle cx="40" cy="56" r="8" fill="var(--soft)" stroke="none"/><path d="M40 70V94M40 94L33 117M40 94L47 117M40 76L56 68"/></g>
  <rect x="56" y="59" width="6" height="12" rx="1.5" fill="var(--ink)"/>
  <path d="M66 62L288 16M66 66L288 62" stroke="var(--line)" stroke-width="2" stroke-dasharray="2 6"/>
  <path d="M302 64V118" stroke="var(--soft)" stroke-width="6" stroke-linecap="butt"/><rect x="292" y="12" width="20" height="54" rx="2" fill="var(--shade)" stroke="var(--soft)" stroke-width="2"/>
  <path d="M46 134H296" stroke="var(--orange)" stroke-width="4"/><path d="M40 126V142M302 126V142" stroke="var(--orange)" stroke-width="4"/></svg>`;

/** Measured board in solid lines and its licence in dashes, to the same scale. */
function sizeSketch(m, cert) {
  const w = m.width_m.value, h = m.height_m.value, gap = m.clear_m.value;
  const tall = Math.max(gap + h, cert ? cert.clear_m + cert.height_m : 0), wide = Math.max(w, cert?.width_m ?? 0);
  const k = Math.min(98 / tall, 290 / wide);
  const box = (bw, bh, bg) => ({ x: 160 - bw * k / 2, y: 106 - (bg + bh) * k, w: bw * k, h: bh * k });
  const a = box(w, h, gap), b = cert && box(cert.width_m, cert.height_m, cert.clear_m);
  return html`<svg class="sketch" viewBox="0 0 320 112" fill="none" role="img" aria-label="${cert ? 'The measured board drawn over its licensed size' : 'The measured board, drawn to scale'}">
    <path d="M8 106H312" stroke="var(--line)" stroke-width="2"/><path d="M160 106V${a.y + a.h}" stroke="var(--soft)" stroke-width="5"/>
    <rect x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" fill="var(--shade)" stroke="var(--ink)" stroke-width="2"/>
    ${b && html`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" stroke="var(--soft)" stroke-width="2" stroke-dasharray="5 4"/>`}</svg>`;
}
const margin = ({ sigma }) => sigma < 0.05 ? 'give or take under 0.1 m' : `give or take ${sigma.toFixed(1)} m`;

const sizeCard = (m, cert) => html`<section class="card stack" style="--gap:14px" aria-label="Measured size">
  <table class="sizes"><thead><tr><th><span class="sr">Part</span></th><th scope="col">Measured</th>${cert && html`<th scope="col">Licence</th>`}</tr></thead><tbody>
  ${[['Width', m.width_m, cert?.width_m], ['Height', m.height_m, cert?.height_m], ['Gap below', m.clear_m, cert?.clear_m]].map(([label, got, allowed]) =>
    html`<tr><th scope="row">${label}</th><td><span class="num">${metres(got.value)}</span><small>${margin(got)}</small></td>${cert && html`<td class="num" style="font-weight:500">${metres(allowed)}</td>`}</tr>`)}
  </tbody></table>${sizeSketch(m, cert)}
  ${cert && html`<p class="soft small">The dashed line is the size on its licence.</p>`}</section>`;

function distanceScreen({ id, d, set, next, frame }) {
  const me = screenNo, cert = d.job.board.certificate;
  let timer = null, ask = 0, noSignal = false;
  leave = () => clearTimeout(timer);
  screen({
    title: 'Distance', ...frame,
    body: html`<div class="lead"><h1>How far away is the pole?</h1>
        <p class="soft" id="how">Measure along the ground with a tape or laser, from where you took the photo to the foot of the pole.</p></div>
      <div class="field"><label for="far">Distance along the ground</label>
        <div class="unit"><input type="text" id="far" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${d.distance}" aria-describedby="how far-error"><span>m</span></div>
        ${alertBox('far-error')}</div>
      <div id="answer" aria-live="polite"></div>`,
    actions: html`<button class="btn main" id="on">Work out the size</button>
      <div class="twin"><button class="btn plain" id="corners">Adjust the corners</button><button class="btn plain" id="skip">I cannot measure it</button></div>`,
  });
  const main = $('#on'), answer = $('#answer');
  const nameButton = () => { main.textContent = draftOf(id).measured ? 'Use this size' : noSignal ? 'Carry on' : 'Work out the size'; };
  const tell = () => {
    const now = draftOf(id);
    for (const part of ['#how', '#skip']) $(part).hidden = Boolean(now.measured); // make room for the size
    $('#corners').hidden = !now.measured;
    nameButton();
    answer.innerHTML = now.measured ? sizeCard(now.measured, cert)
      : noSignal ? html`<p class="note row">${i('offline')}<span>No signal, so the size cannot be shown yet. You can carry on and it will be worked out when the visit is sent.</span></p>`
        : distanceSketch;
  };

  async function work() {
    clearTimeout(timer);
    const far = lengthFrom($('#far').value), mine = ++ask;
    if (!far) return;
    answer.innerHTML = html`<div class="bone" style="--h:300px"></div><span class="sr">Working out the size</span>`;
    let problem = '', measured = null;
    try {
      const now = draftOf(id);
      measured = await api('/measure', { body: measureRequest(now.photo, now.points, 'ground_distance', far) });
    } catch (error) { noSignal = Boolean(error.offline); if (!noSignal) problem = error.message; }
    if (me !== screenNo || mine !== ask) return;
    set({ measured });
    tell();
    if (problem) $('#corners').hidden = false;
    complain('#far-error', problem);
  }

  $('#far').addEventListener('input', (e) => {
    set({ distance: e.target.value, measured: null });
    ask += 1; noSignal = false;
    complain('#far-error', ''); tell();
    clearTimeout(timer);
    timer = setTimeout(work, 500);
  });
  $('#far').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.target.blur(); main.click(); } });
  $('#corners').addEventListener('click', () => next('corners'));
  $('#skip').addEventListener('click', () => { set({ noSize: true, measured: null }); next(); });
  main.addEventListener('click', () => {
    if (!lengthFrom($('#far').value)) {
      complain('#far-error', 'Enter the distance in metres, up to 200. For example 20.5');
      return $('#far').focus();
    }
    if (draftOf(id).measured || noSignal) return next();
    return busy(main, 'Working it out', work).then(() => me === screenNo && nameButton());
  });
  tell();
  if (!d.measured) work();
}

const NO_TREES = { trees: null, look: null, treeAnswers: {} };

/** The first visit marks the trees. Later visits compare them with that record. */
function treesScreen(with_) {
  return with_.d.job.reference ? compareTrees(with_) : markTrees(with_);
}

function markTrees({ d, set, next, edit, frame }) {
  const me = screenNo;
  let state = '';
  screen({
    title: 'Trees', ...frame,
    body: html`<div class="lead" style="min-height:96px"><h1 id="say" aria-live="polite">Finding the trees</h1><p class="soft" id="tip"></p></div>
      <div id="trees"></div>
      <p class="soft small">This is the first record of the trees here. Later photos are compared with it.</p>`,
    actions: html`<button class="btn main" id="on">${edit ? 'Save the trees' : 'Continue'}</button>`,
  });
  const marker = createTreeMarker($('#trees'), d.photo.id, {
    trees: d.trees ?? null, corners: cornersOf(d),
    onChange(now) {
      if (me !== screenNo) return;
      ({ state } = now);
      set({ trees: now.trees });
      const [say, tip] = treeAdvice(now);
      $('#say').textContent = say;
      $('#tip').textContent = tip;
    },
  });
  leave = () => marker.destroy();
  $('#on').addEventListener('click', () => next());
}

const SEEN = [['there', 'Still there'], ['cut', 'Cut back'], ['gone', 'Gone']];

async function compareTrees({ id, d, set, next, edit, frame }) {
  const me = screenNo, on = html`<button class="btn main" id="on">${edit ? 'Save the trees' : 'Continue'}</button>`;
  let look = d.look, offline = false;
  if (!look) {
    screen({
      title: 'Trees', ...frame, actions: on,
      body: html`<div class="lead"><h1>Comparing the trees</h1><p class="soft">We line up your photo with the one from ${day(d.job.reference.at)}. This takes a few seconds.</p></div>
        <div class="bone" style="--h:280px"></div>`,
    });
    $('#on').addEventListener('click', () => next()); // the comparison also runs when the visit is sent
    try { look = await api(`/jobs/${id}/trees`, { body: { photo_id: d.photo.id } }); } catch (error) { offline = error.offline; look = null; }
    if (me !== screenNo) return;
    if (look) set({ look });
  }
  const g = look?.result, answers = { ...d.treeAnswers };
  const [title, words] = g ? (g.trees || ['unknown', 'none'].includes(g.status) ? verdict(g) : ['Photos compared', 'The office will see the result.'])
    : ['Not compared yet', offline ? 'No signal. Your photo will be compared when the visit is sent.' : 'Your photo will be compared when the visit is sent.'];
  const doubts = (g?.trees ?? []).filter((t) => t.state !== 'there');
  screen({
    title: 'Trees', ...frame,
    body: html`<div class="lead"><h1>${title}</h1><p>${words}</p>${g?.trees && gained(g) && html`<p>${gained(g)}</p>`}</div>
      ${g?.trees && html`${slider(d.job.board.id, look.reference, d.photo.id, statesOf(g))}
        <p class="soft small">Slide to compare. Earlier photo: ${day(look.reference.at)}.</p>`}
      ${doubts.length > 0 && html`<div class="card">${doubts.map((t) => html`<fieldset class="question"><legend>What do you see at tree ${t.id}?</legend>
        <p class="hint">The photo says: ${TREE[t.state].toLowerCase()}${t.near ? '. It stands close to the board' : ''}.</p>
        <div class="three even">${SEEN.map(([key, label]) => html`<label><input type="radio" name="tree-${t.id}" value="${key}" ${answers[t.id] === key && 'checked'}>${label}</label>`)}</div></fieldset>`)}</div>
        <p class="soft small">What you see counts more than the photo. Skip a tree if you cannot tell.</p>`}
      ${g?.status === 'unknown' && html`<button class="btn" id="again">${i('camera')}Take another photo</button>`}`,
    actions: on,
  });
  for (const input of $$('.three input')) input.addEventListener('change', () => {
    answers[input.name.slice(5)] = input.value;
    set({ treeAnswers: answers });
  });
  $('#again')?.addEventListener('click', () => go(`#job-${id}-photo`));
  $('#on').addEventListener('click', () => next());
}

const FACTS = {
  hoarding: [
    ['double_decker', 'Is another board stacked above or below it?'],
    ['unipole_overhangs_road', 'Does it stand on one pole and hang over the road or footpath?'],
    ['covers_traffic_sign', 'Does it cover a traffic sign?'],
    ['licence_displayed', 'Are the licence details shown on the board?', 'Owner, licence number, dates and contact'],
    ['has_stability_certificate', 'Is there a stability certificate from an engineer?', 'Ask the owner or the site staff'],
  ],
  banner: [
    ['licence_displayed', 'Are the permission details printed along the bottom?', 'Permission number, dates and size'],
    ['permission_in_date', 'Is the permission still in date?', 'It lasts six days at most'],
  ],
  shop_sign: [
    ['advertises_another_business', 'Does it advertise a business other than this shop?'],
    ['fixed_to_tree', 'Is it fixed to a tree?'],
  ],
};
const factsFor = (d) => FACTS[d.job.board.kind] ?? FACTS.hoarding;
const ANSWERS = [['yes', 'Yes', true], ['no', 'No', false], ['skip', 'Not checked', null]];

function boardScreen({ d, set, next, edit, frame }) {
  const facts = { ...d.facts };
  screen({
    title: 'Questions', ...frame,
    body: html`<div class="lead"><h1>Look at the board</h1><p class="soft">Leave a question on Not checked if you cannot tell.</p></div>
      <div class="card">${factsFor(d).map(([key, ask, hint]) => html`<fieldset class="question"><legend>${ask}</legend>
        ${hint && html`<p class="hint">${hint}</p>`}
        <div class="three">${ANSWERS.map(([id, label, value]) => html`<label class="${id === 'skip' && 'unsure'}"><input type="radio" name="${key}" value="${id}" ${(facts[key] ?? null) === value && 'checked'}>${label}</label>`)}</div></fieldset>`)}</div>
      <section class="card stack">
        <h2>Structure for simulation</h2>
        <p class="hint">Optional. Record a ground mounted board only if you know its supports and direction. Leave other mounting types unchecked.</p>
        <label class="field">Supports<select id="frame"><option value="">Not checked</option>
          ${Object.entries(FRAMES).map(([key, label]) => html`<option value="${key}" ${key === d.frame && 'selected'}>${label}</option>`)}</select></label>
        <div class="stack" id="survey" ${!d.frame && 'hidden'}>
          <label class="field">Direction the front faces in degrees
            <input id="facing" type="number" inputmode="numeric" min="0" max="359" required value="${d.facing}"></label>
          <p class="hint">Clockwise from true north. North is 0 and east is 90.</p>
          <label class="field">Total mass above ground in kg
            <input id="mass" type="number" inputmode="numeric" min="10" max="100000" value="${d.mass}"></label>
          <p class="hint">Include the frame. Leave blank unless the drawings specify the mass.</p>
        </div>
      </section>`,
    actions: html`<button class="btn main" id="on">${edit ? 'Save the answers' : 'Continue'}</button>`,
  });
  for (const input of $$('.three input')) input.addEventListener('change', () => {
    facts[input.name] = ANSWERS.find(([id]) => id === input.value)[2];
    set({ facts });
  });
  $('#frame').onchange = (e) => {
    $('#survey').hidden = !e.target.value;
    set({ frame: e.target.value });
  };
  for (const key of ['facing', 'mass']) $(`#${key}`).oninput = (e) => set({ [key]: e.target.value });
  $('#on').addEventListener('click', () => {
    if ($('#frame').value && (!$('#facing').reportValidity() || !$('#mass').reportValidity())) return;
    next();
  });
}

const SITES = [
  ['private_land', 'Private land'], ['footpath', 'Footpath'], ['median', 'Median'], ['traffic_island', 'Traffic island'],
  ['junction', 'Junction'], ['water_body', 'Water body'], ['place_of_worship', 'Place of worship'], ['other', 'Somewhere else'],
];
const siteName = (key) => SITES.find(([k]) => k === key)?.[1];

function placeScreen({ d, set, next, edit, frame }) {
  const onRecord = siteName(d.job.board.site), width = d.job.board.road_width_m;
  screen({
    title: 'Place', ...frame,
    body: html`<h1>Where does it stand?</h1>
      <fieldset class="field" style="gap:10px"><legend class="sr">Where the board stands</legend>
        ${onRecord && html`<p class="soft">The record says ${onRecord.toLowerCase()}. Choose what you see.</p>`}
        <div class="places">${SITES.map(([key, label]) => html`<label class="choice"><input type="radio" name="site" value="${key}" ${d.site === key && 'checked'}><span>${label}</span></label>`)}</div></fieldset>
      <div class="field"><label for="road">Road width</label>
        <p class="hint" id="road-hint">${width ? 'Filled in from the record. Change it if it looks wrong.' : 'From edge to edge. Leave it empty if you did not measure it.'}</p>
        <div class="unit"><input type="text" id="road" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${d.road}" aria-describedby="road-hint road-error"><span>m</span></div>
        ${alertBox('road-error')}</div>`,
    actions: html`<button class="btn main" id="on">${edit ? 'Save the place' : 'Continue'}</button>`,
  });
  for (const input of $$('[name=site]')) input.addEventListener('change', () => set({ site: input.value }));
  $('#road').addEventListener('input', (e) => { set({ road: e.target.value }); complain('#road-error', ''); });
  $('#on').addEventListener('click', () => {
    if ($('#road').value.trim() && !lengthFrom($('#road').value)) {
      complain('#road-error', 'Enter the width in metres, up to 200, or leave it empty.');
      return $('#road').focus();
    }
    return next();
  });
}

const permits = { yes: 'Yes', no: 'No', unknown: 'Not checked' };

function damageScreen({ d, set, next, edit, frame }) {
  screen({
    title: 'Damage', ...frame,
    body: html`<div class="lead"><h1>What damage do you see?</h1><p class="soft">Tick all that apply. Leave them empty if you see none.</p></div>
      <fieldset class="field" style="gap:10px"><legend class="sr">Damage</legend>
        ${PROBLEMS.map(([key, label]) => html`<label class="choice"><input type="checkbox" name="damage" value="${key}" ${d.problems.includes(key) && 'checked'}><span>${label}</span></label>`)}</fieldset>
      <p class="note row" id="loose" role="status" hidden></p>
      <section class="card">
        <fieldset class="question"><legend>Is there a Green Committee permit for any tree work?</legend>
          <p class="hint">Choose Not checked if you cannot verify this.</p>
          <div class="three">${Object.entries(permits).map(([value, label]) => html`<label class="${value === 'unknown' && 'unsure'}">
            <input type="radio" name="permit" value="${value}" ${(d.green_permit ?? 'unknown') === value && 'checked'}>${label}</label>`)}</div>
        </fieldset>
        <label class="choice"><input type="checkbox" id="storm-damage" ${d.storm_damage && 'checked'}>I see signs of storm damage to trees</label>
      </section>
      <div class="field"><label for="notes">Notes</label><p class="hint" id="notes-hint">Anything else the office should know. You can leave it empty.</p>
        <textarea id="notes" maxlength="2000" aria-describedby="notes-hint">${d.notes}</textarea></div>`,
    actions: html`<button class="btn main" id="on">${edit ? 'Save the damage' : 'Check your answers'}</button>`,
  });
  const boxes = $$('[name=damage]');
  for (const input of $$('[name=permit]')) input.onchange = () => set({ green_permit: input.value });
  $('#storm-damage').onchange = (e) => set({ storm_damage: e.target.checked });
  const warn = () => {
    const box = $('#loose'), loose = boxes.some((b) => b.checked && b.value === 'loose');
    box.hidden = !loose;
    box.innerHTML = loose ? html`${i('alert')}<span>Keep clear of the board. Call <a href="tel:1913" class="strong call">1913</a> if anything could fall.</span>` : '';
  };
  for (const box of boxes) box.addEventListener('change', () => {
    set({ problems: boxes.filter((b) => b.checked).map((b) => b.value) });
    warn();
  });
  $('#notes').addEventListener('input', (e) => set({ notes: e.target.value }));
  $('#on').addEventListener('click', () => next());
  warn();
}

/** What the server needs, built from the draft. */
function visitBody(d) {
  const far = lengthFrom(d.distance), sized = d.photo && !d.noSize && allPoints(d) && far;
  return {
    technician: saved.get('name'), photo_id: d.photo?.id ?? null,
    structure: d.frame ? { frame: d.frame, facing: Number(d.facing), mass_kg: d.mass ? Number(d.mass) : null } : null,
    green_permit: d.green_permit ?? 'unknown', storm_damage: Boolean(d.storm_damage),
    points: sized ? measureRequest(d.photo, d.points, 'ground_distance', far) : null,
    corners: d.photo && cornersOf(d), trees: d.photo && d.trees ? d.trees.map(({ rings }) => ({ rings })) : null, tree_answers: d.treeAnswers ?? {},
    problems: d.problems, facts: Object.fromEntries(factsFor(d).map(([key]) => [key, d.facts[key] ?? null])),
    site: d.site, road_width_m: lengthFrom(d.road), notes: d.notes.trim(),
  };
}

function treeLines(d, line) {
  if (!d.job.reference) return html`<p>${d.trees ? (d.trees.length ? `${plural(d.trees.length, 'tree')} marked for the first record` : 'No trees near the board') : html`<span class="soft">Not marked</span>`}</p>`;
  const g = d.look?.result;
  if (!g?.trees) return html`<p class="soft">${g?.reason ? `${g.reason}.` : 'Compared when the visit is sent'}</p>`;
  return html`<dl class="lines">${g.trees.map((t) => line(`Tree ${t.id}`, TREE[d.treeAnswers?.[t.id] ?? t.state]))}</dl>`;
}

function reviewScreen({ id, d, frame }) {
  const me = screenNo, body = visitBody(d), m = d.measured;
  const change = (step, what) => html`<button class="btn plain" data-go="#job-${id}-${step}" data-edit>Change<span class="sr"> ${what}</span></button>`;
  const line = (label, value) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const part = (title, step, inside) => html`<section class="card"><div class="part"><h2>${title}</h2>${change(step, title.toLowerCase())}</div>${inside}</section>`;
  screen({
    title: 'Check your answers', ...frame,
    body: html`<h1>Check your answers</h1>
      ${part('Photo', 'photo', d.photo ? html`<img class="shot" src="${photoUrl(d.photo.id)}" alt="Your photo of the board">` : html`<p class="soft">No photo taken</p>`)}
      ${d.photo && part('Size', body.points ? 'distance' : 'corners', !body.points ? html`<p class="soft">Not measured</p>` : html`<dl class="lines">
        ${m ? html`${line('Width', metres(m.width_m.value))}${line('Height', metres(m.height_m.value))}${line('Gap below', metres(m.clear_m.value))}` : line('Size', 'Worked out when sent')}
        ${line('Distance to the pole', metres(body.points.metres))}</dl>`)}
      ${part('The board', 'board', html`<dl class="lines">${factsFor(d).map(([key, ask]) => line(ask, ANSWERS.find(([, , v]) => v === body.facts[key])[1]))}
        ${body.structure && html`${line('Supports', FRAMES[d.frame])}${line('Facing', `${d.facing}°`)}${line('Mass', d.mass ? `${d.mass} kg` : 'Unknown')}`}</dl>`)}
      ${part('Place', 'place', html`<dl class="lines">${line('Stands on', siteName(d.site) ?? 'Not answered')}${line('Road width', body.road_width_m ? metres(body.road_width_m) : 'Not measured')}</dl>`)}
      ${part('Damage', 'damage', html`${d.problems.length ? html`<ul class="why">${PROBLEMS.filter(([k]) => d.problems.includes(k)).map(([, label]) => html`<li>${i('alert', 22)}<span>${label}</span></li>`)}</ul>` : html`<p>None marked</p>`}
        ${body.notes && html`<p class="soft" style="margin-top:14px">Notes</p><p class="words">${body.notes}</p>`}`)}
      ${hasTrees(d) && part('Trees', 'trees', treeLines(d, line))}
      ${part('Tree work', 'damage', html`<dl class="lines">${line('Green Committee permit', permits[body.green_permit])}
        ${line('Storm damage', body.storm_damage ? 'Seen' : 'Not marked')}</dl>`)}
      <p class="soft">This visit goes in under the name ${saved.get('name')}.</p>
      ${alertBox('finish-error')}`,
    actions: html`<button class="btn main" id="finish">Finish the visit</button>`,
  });
  $('#finish').addEventListener('click', (e) => busy(e.currentTarget, 'Sending the visit', async () => {
    const b = d.job.board;
    let result;
    try {
      result = { board: await api(`/jobs/${id}/visit`, { body }) };
      dropUnsent(id); // an earlier try may still be waiting
      saved.drop(`draft.${id}`);
    } catch (error) {
      if (!error.offline) {
        if (me === screenNo) complain('#finish-error', error.message);
        return;
      }
      // The draft stays too, so the visit can be opened again if the server turns it down.
      saved.set('unsent', [...unsent().filter((v) => v.jobId !== id), { jobId: id, boardId: b.id, label: `${street(b)}, ${b.id}`, body }]);
      result = { waiting: true, board: b };
    }
    saved.set('result', { id, ...result });
    const jobs = saved.get('jobs');
    if (jobs) saved.set('jobs', { ...jobs, list: jobs.list.filter((j) => j.id !== id || result.waiting) });
    if (me === screenNo) go(`#job-${id}-done`, { replace: true });
  }));
}

const SCREENS = {
  photo: photoScreen, corners: cornersScreen, distance: distanceScreen, trees: treesScreen, board: boardScreen,
  place: placeScreen, damage: damageScreen, review: reviewScreen,
};

/* ---------- Done ---------- */

/** One line about the trees. Empty when this visit only started the record. */
function treeNews(g) {
  if (g.trees || g.status === 'none') return verdict(g).join('. ');
  if (g.status === 'unknown') return /^No (earlier|visit) photo/.test(g.reason) ? '' : `Could not compare photos. ${g.reason}.`;
  return g.status === 'loss' ? 'A patch of green is missing from this view.' : 'No large patch of green is missing.';
}

function showDone(id) {
  const result = saved.get('result');
  if (result?.id !== id) return go('#jobs', { replace: true });
  const { board, waiting } = result;
  const following = inOrder(saved.get('jobs')?.list ?? []).filter((j) => j.id !== id)[0];
  return screen({
    title: 'Visit finished', top: backBar('#jobs', 'Jobs'),
    body: html`<div class="finish">
      <div class="mark">${waiting ? i('offline', 36) : i('check', 40)}</div>
      <div class="lead"><h1>${waiting ? 'Visit saved on this phone' : 'Visit finished'}</h1>
        <p class="soft">${street(board)}, ${board.id}</p></div>
      ${board.greenery && treeNews(board.greenery) && html`<div class="card stack" style="--gap:8px"><h2>Tree check</h2>
        <p>${treeNews(board.greenery)}</p>
        ${board.tree_review && stateTag('trees', board.tree_review.status === 'flagged' ? 'Tree review open' : 'Permit check needed')}</div>`}
      ${waiting ? html`<div class="note stack" style="--gap:6px"><p class="strong">${plural(unsent().length, 'visit')} not sent yet</p><p>There is no signal. It will be sent when this page is open and the signal is back.</p></div>`
        : html`<div class="card stack" style="--gap:8px"><p class="soft">The record now says</p><div style="font-size:20px">${stateTag(board.state)}</div><p>${board.state_why}</p></div>`}
    </div>`,
    actions: following ? html`<button class="btn main" data-go="#job-${following.id}">Next job</button><button class="btn plain" data-back="#jobs">See all jobs</button>`
      : html`<button class="btn main" data-back="#jobs">Back to all jobs</button>`,
  });
}

show();
if (route().name !== 'jobs') sendUnsent(); // the job list does this itself
