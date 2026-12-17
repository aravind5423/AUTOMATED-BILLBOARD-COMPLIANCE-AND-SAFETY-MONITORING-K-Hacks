// Citizen app: photo, size, damage, place, answer, report.
// One question per screen. Each screen is a hash route, so the phone's back button works.
import {
  html, raw, $, $$, api, busy, icon, stateIcon, stateTag, PROBLEMS, KINDS, size,
  when, toast, whereAmI, photoUrl, uploadPhoto,
} from '/shared/app.js';
import { advice, canUndo, createMarker } from '/shared/outline.js';
import { measureRequest } from '/shared/tapper.js';

const app = $('#app');
const EYE_BELOW_TOP = 0.12; // a phone at eye level is about 12 cm below the top of the head

// Kept for this tab only, so a reload or an incoming call does not lose the answers.
const KEY = 'citizen-check';
const blank = () => ({ points: {}, problems: [], kind: 'hoarding', licence: '', scale: 'phone_height' });
const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) ?? blank(); } catch { return blank(); } };
const remember = (store, key, value) => { try { store.setItem(key, value); } catch { /* private mode */ } };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
let s = load();
let finding = null; // the location request that is under way, if any
let marker = null;
const save = () => remember(sessionStorage, KEY, JSON.stringify(s));
const go = (screen) => { location.hash = screen; };
const measured = () => Object.keys(s.points).length === 5 && s.metres > 0;

/** Draw a screen. Moves focus to its heading so screen readers announce the change. */
function render({ title, progress, body, actions = '', bare = false }) {
  app.innerHTML = String(html`
    ${bare ? '' : html`<header class="top">
      <button class="icon-btn" data-back aria-label="Back">${raw(icon('back'))}</button>
      <span class="title">${title ?? ''}</span></header>`}
    ${progress ? html`<div class="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${progress}"><i style="width:${progress * 25}%"></i></div>` : ''}
    ${body}
    ${actions ? html`<div class="actions">${actions}</div>` : ''}`);
  $('[data-back]')?.addEventListener('click', () => history.length > 1 ? history.back() : go(''));
  const heading = $('h1');
  if (heading) { heading.tabIndex = -1; heading.style.outline = 'none'; heading.focus({ preventScroll: true }); }
  scrollTo(0, 0);
}

const problemLine = html`<p class="error" role="alert" data-error></p>`;
const complain = (text) => { const line = $('[data-error]'); if (line) { line.textContent = text; line.scrollIntoView({ block: 'nearest' }); } };

/** Measure straight away, so a wrong point is caught here and not at the end. */
async function measureNow(button, hint) {
  save();
  try {
    s.size = await busy(button, 'Measuring', () => api('/measure', { body: measureRequest(s.photo, s.points, s.scale, s.metres) }));
    save();
    go('damage');
  } catch (error) { complain(`${error.message} ${hint}`); }
}

/** Ask for the location while the person is busy with the photo. They are at the board now. */
function locate() {
  finding = whereAmI().then(
    (here) => { s.here = here; s.hereError = null; },
    (e) => { s.hereError = e.message; },
  ).finally(() => { finding = null; save(); if (location.hash === '#place') drawWhere(); });
}

/** Shows how to frame the photo: whole board, pole foot and all. */
const GUIDE = html`<svg class="guide" viewBox="0 0 350 168" role="img" aria-label="A photo that shows the whole board and the foot of its pole">
  <path d="M0 140h350v28H0z" fill="#d8caaf"/><path d="M18 140V92h44v48M74 140V74h34v66M268 140V84h30v56M304 140V64h34v76" fill="#e1d5bb"/>
  <path d="M171 100h8v44h-8z" fill="#5f5346"/><path d="M116 34l122 10v58l-122-2z" fill="#fffaf0" stroke="#211a14" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M136 58l62 4M136 74l44 2" stroke="#d8caaf" stroke-width="7" stroke-linecap="round"/>
  <path d="M84 34V16h18M248 16h18v18M266 138v18h-18M102 156H84v-18" fill="none" stroke="#211a14" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <g fill="#f76b2d" stroke="#fff" stroke-width="2.5"><circle cx="116" cy="34" r="6"/><circle cx="238" cy="44" r="6"/><circle cx="238" cy="102" r="6"/><circle cx="116" cy="100" r="6"/><circle cx="175" cy="144" r="6"/></g></svg>`;

const screens = {
  '': () => {
    render({
      bare: true,
      body: html`<div class="body home">
        <div class="stack" style="--gap:14px"><h1>Check a billboard</h1>
          <p class="lead soft">Take a photo. We compare its size and place with the city's records.</p></div>
        ${GUIDE}
        <ol class="how"><li>Get the whole board and its pole in the photo</li><li>Tap the foot of the pole. We find the board for you</li><li>See the answer and report it</li></ol>
        ${problemLine}
        <p><a href="#track">Track a report you sent</a></p>
        <a class="card ask" href="/request/">${raw(icon('plus', 26))}<span><b>Request a new billboard</b><span class="soft small">See what is allowed at a place and ask the corporation for permission.</span></span>${raw(icon('next', 22))}</a>
        <input class="sr" type="file" accept="image/*" capture="environment" data-camera tabindex="-1" aria-hidden="true">
        <input class="sr" type="file" accept="image/*" data-gallery tabindex="-1" aria-hidden="true">
      </div>`,
      actions: html`<button class="btn main" data-take>${raw(icon('camera'))}Take a photo</button>
        <button class="btn plain" data-choose>Choose a photo</button>`,
    });
    $('[data-take]').onclick = () => $('[data-camera]').click();
    $('[data-choose]').onclick = () => $('[data-gallery]').click();
    for (const [input, button] of [['[data-camera]', '[data-take]'], ['[data-gallery]', '[data-choose]']]) {
      $(input).onchange = async (e) => {
        const file = e.target.files[0];
        e.target.value = ''; // so the same photo can be chosen again
        if (!file) return;
        complain('');
        s = blank();
        locate();
        try {
          s.photo = await busy($(button), 'Adding your photo', () => uploadPhoto(file));
          save();
          go('corners');
        } catch (error) { complain(error.message); }
      };
    }
  },

  corners: () => {
    const tall = recall('height-cm');
    render({
      title: 'Mark the board', progress: 1,
      body: html`<div class="body" style="gap:12px">
        <div class="prompt"><h1 style="font-size:24px" aria-live="polite" data-step></h1>
          <button class="btn plain" style="flex:none" data-undo>${raw(icon('undo', 20))}Undo</button></div>
        <div data-photo></div>
        <p class="hint" data-hint></p>
        ${tall && html`<p class="hint">Your height is set to ${tall} cm. <a href="#scale">Change</a></p>`}${problemLine}</div>`,
      actions: html`<button class="btn main" data-next>Next</button>
        <div class="twin"><button class="btn plain" data-other></button><button class="btn plain" data-skip>Skip measuring</button></div>`,
    });
    let now = null;
    marker = createMarker($('[data-photo]'), { ...s.photo, url: photoUrl(s.photo.id) }, {
      points: s.points, outlined: s.outlined,
      onChange(next) {
        now = next;
        Object.assign(s, { points: now.points, outlined: now.outlined }); save(); complain('');
        [$('[data-step]').textContent, $('[data-hint]').textContent] = advice(now);
        $('[data-undo]').style.visibility = canUndo(now) ? '' : 'hidden';
        $('[data-other]').textContent = now.state === 'found' ? 'Wrong board' : now.state === 'hand' ? 'Find it for me' : 'Mark it by hand';
      },
    });
    $('[data-undo]').onclick = () => marker.undo();
    $('[data-other]').onclick = () => (now.state === 'found' || now.state === 'hand' ? marker.swipe() : marker.byHand());
    $('[data-next]').onclick = async (e) => {
      if (now.state === 'looking') return complain('Still finding the board. Wait a moment, or mark it by hand.');
      if (now.state === 'swipe') return complain('Swipe across the board first, or skip measuring.');
      if (now.next) return complain(`${now.next.label} first, or skip measuring.`);
      if (!tall) return go('scale');
      Object.assign(s, { scale: 'phone_height', tall, metres: tall / 100 - EYE_BELOW_TOP });
      return measureNow(e.currentTarget, 'Drag the points into place and try again.');
    };
    $('[data-skip]').onclick = () => { s.points = {}; s.metres = null; save(); go('damage'); };
  },

  scale: () => {
    const tall = s.tall ?? recall('height-cm') ?? '';
    render({
      title: 'Set the scale', progress: 2,
      body: html`<div class="body"><h1>How tall are you?</h1>
        <p class="soft">Your height tells us how high the phone was. That turns the photo into metres.</p>
        <div class="field" data-for="phone_height"><label for="tall">Your height</label>
          <div class="unit"><input id="tall" type="number" inputmode="numeric" min="100" max="220" value="${tall}" aria-describedby="tall-hint"><span>cm</span></div>
          <p class="hint" id="tall-hint">5 ft 6 in is 168 cm. It stays on your phone.</p></div>
        <details ${s.scale === 'ground_distance' ? raw('open') : ''}><summary class="strong" style="min-height:48px;display:list-item;padding:12px 0;cursor:pointer">I measured the distance to the pole</summary>
          <div class="field"><label for="far">Distance along the ground</label>
            <div class="unit"><input id="far" type="number" inputmode="decimal" min="1" max="200" step="0.1" value="${s.scale === 'ground_distance' ? s.metres : ''}" aria-describedby="far-hint"><span>m</span></div>
            <p class="hint" id="far-hint">From a tape or laser. This gives a more exact size.</p></div></details>
        ${problemLine}</div>`,
      actions: html`<button class="btn main" data-next>Next</button>`,
    });
    $('[data-next]').onclick = async (e) => {
      const far = Number($('#far').value), cm = Number($('#tall').value);
      if (far) {
        if (far < 1 || far > 200) return complain('The distance should be between 1 and 200 m.');
        Object.assign(s, { scale: 'ground_distance', metres: far });
      } else {
        if (cm < 100 || cm > 220) { $('#tall').focus(); return complain('Enter your height in cm, between 100 and 220.'); }
        remember(localStorage, 'height-cm', cm);
        Object.assign(s, { scale: 'phone_height', tall: cm, metres: cm / 100 - EYE_BELOW_TOP });
      }
      return measureNow(e.currentTarget, 'Go back to change the points.');
    };
  },

  damage: () => {
    render({
      title: 'Look for damage', progress: 3,
      body: html`<div class="body"><h1>Can you see any damage?</h1><p class="soft">Choose all that you can see from where you are.</p>
        <fieldset class="field" style="gap:10px"><legend class="sr">Damage</legend>
        ${PROBLEMS.map(([value, label]) => html`<label class="choice"><input type="checkbox" value="${value}" ${s.problems.includes(value) ? raw('checked') : ''}><span>${label}</span></label>`)}
        </fieldset></div>`,
      actions: html`<button class="btn main" data-next></button>`,
    });
    const update = () => {
      s.problems = $$('input:checked').map((box) => box.value); save();
      $('[data-next]').textContent = s.problems.length ? 'Next' : 'No damage that I can see';
    };
    app.onchange = update; update();
    $('[data-next]').onclick = () => go('place');
  },

  place: () => {
    render({
      title: 'About the board', progress: 4,
      body: html`<div class="body"><h1>Where and what is it?</h1>
        <div data-where></div>
        <fieldset class="field" style="gap:10px"><legend style="margin-bottom:10px">What kind of board is it?</legend>
          ${Object.entries(KINDS).map(([value, label]) => html`<label class="choice"><input type="radio" name="kind" value="${value}" ${s.kind === value ? raw('checked') : ''}>
            <span>${label}<span class="hint" style="display:block">${{ hoarding: 'A large board on poles or a roof', banner: 'Cloth or plastic, put up for a short time', shop_sign: 'On the front of a shop' }[value]}</span></span></label>`)}</fieldset>
        <div class="field"><label for="licence">Licence number, if you can read one</label>
          <input id="licence" type="text" maxlength="60" autocomplete="off" autocapitalize="characters" value="${s.licence}"><p class="hint">Most boards do not show one. That is fine.</p></div>
        ${problemLine}</div>`,
      actions: html`<button class="btn main" data-next>Check this board</button>`,
    });
    if (!s.here && !s.hereError && !finding) locate();
    drawWhere();
    app.onchange = (e) => { if (e.target.name === 'kind') { s.kind = e.target.value; save(); } };
    $('#licence').oninput = (e) => { s.licence = e.target.value; save(); };
    $('[data-next]').onclick = async (e) => {
      const button = e.currentTarget;
      if (!s.here) return complain(finding ? 'Still finding where you are. Wait a moment.' : 'Choose the street, so we know which board this is.');
      try {
        s.result = await busy(button, 'Checking the records', () => api('/checks', { body: {
          lat: s.here.lat, lon: s.here.lon, kind: s.kind, photo_id: s.photo.id, problems: s.problems, licence_no: s.licence.trim() || null,
          points: measured() ? measureRequest(s.photo, s.points, s.scale, s.metres) : null,
        } }));
        s.code = null; save();
        go('result');
      } catch (error) { complain(error.message); }
      return undefined;
    };
  },

  result: () => {
    const r = s.result, m = r.measured;
    const tone = r.danger ? 'breaks_rule' : r.state;
    const fine = r.state === 'ok';
    const outline = measured() && ['top_left', 'top_right', 'bottom_right', 'bottom_left'].map((k) => s.points[k].join(',')).join(' ');
    render({
      title: 'Result',
      body: html`<div class="shot"><div>
          <img src="${photoUrl(s.photo.id)}?checked=${r.check_id}" width="${s.photo.width}" height="${s.photo.height}" alt="Your photo of the board">
          ${outline ? html`<svg viewBox="0 0 ${s.photo.width} ${s.photo.height}" aria-hidden="true"><polygon points="${outline}" fill="none" stroke="#211a14" stroke-width="5" vector-effect="non-scaling-stroke"/><polygon points="${outline}" fill="none" stroke="#fff" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>` : ''}</div></div>
        <section class="verdict" style="--c:var(--${tone})"><div class="head"><span class="mark">${raw(stateIcon(tone, 24))}</span><div><h1>${r.headline}</h1><p>${r.summary}</p></div></div>
          ${r.danger ? html`<a class="call" href="tel:1913">${raw(icon('phone'))}Call 1913</a>` : ''}</section>
        <div class="body" style="gap:24px">
          ${m && r.licensed_width_m ? sizes(m, r, r.size.state) : ''}
          <div>${[r.size, r.place, r.health].map((row) => html`<div class="state-row">${raw(stateIcon(row.state, 26))}<div><h3>${row.title}</h3><p class="soft">${row.detail}</p></div></div>`)}</div>
          <p class="note small">${fine ? 'A phone photo gives an estimate. If something still looks wrong to you, you can report it.' : 'A phone photo gives an estimate. A technician measures the board before anyone acts on it.'}</p>
        </div>`,
      actions: fine
        ? html`<a class="btn main" href="#">Check another board</a><a class="btn plain" href="#report">Report it anyway</a>`
        : html`<a class="btn main" href="#report">Report this board</a><a class="btn plain" href="#corners">${m ? 'Measure again' : 'Measure the board'}</a>`,
    });
  },

  report: () => {
    const r = s.result;
    render({
      title: 'Send a report',
      body: html`<div class="body"><h1>Send this to the corporation</h1>
        <div class="card stack" style="--gap:8px">${stateTag(r.state, r.headline)}
          <p>${r.street ?? 'A board with no record'}, ${r.zone_name}</p>${r.measured ? html`<p class="soft">Measured ${size(r.measured.width_m.value, r.measured.height_m.value)}</p>` : ''}</div>
        <div class="field"><label for="note">Anything to add? You can leave this empty</label><textarea id="note" maxlength="1000">${s.note ?? ''}</textarea></div>
        <div class="field"><label for="contact">Phone or email, only if you want a call back</label><input id="contact" type="text" maxlength="80" autocomplete="tel" value="${s.contact ?? ''}">
          <p class="hint">Only corporation staff see this. Faces in your photo are blurred where we can find them.</p></div>
        ${problemLine}</div>`,
      actions: html`<button class="btn main" data-send>Send report</button>`,
    });
    $('#note').oninput = (e) => { s.note = e.target.value; save(); };
    $('#contact').oninput = (e) => { s.contact = e.target.value; save(); };
    $('[data-send]').onclick = async (e) => {
      try {
        const { code } = await busy(e.currentTarget, 'Sending', () => api('/reports', { body: { check_id: r.check_id, note: s.note ?? '', contact: s.contact ?? '' } }));
        s.code = code; save();
        go('sent');
      } catch (error) { complain(error.message); }
    };
  },

  sent: () => {
    render({
      title: 'Report sent',
      body: html`<div class="body" style="gap:24px"><div class="stack" style="--gap:12px">${raw(stateIcon('ok', 44))}<h1>Thank you. Your report is in.</h1></div>
        <div class="card stack" style="--gap:10px"><p class="label">Your report code</p>
          <div class="row" style="justify-content:space-between"><span class="code">${s.code}</span><button class="btn small" data-copy>Copy</button></div>
          <p class="hint">Keep it to see what happens next. We do not need your name.</p></div>
        <div class="stack" style="--gap:6px"><h2>What happens next</h2><p class="soft">${s.result.state === 'ok' ? 'The corporation can see your report beside its record of the board.'
          : 'A technician visits and measures the board. The corporation then decides what to do.'}</p></div></div>`,
      actions: html`<a class="btn main" href="#">Check another board</a><a class="btn plain" href="#track-${s.code}">See progress</a>`,
    });
    $('[data-copy]').onclick = async () => {
      try { await navigator.clipboard.writeText(s.code); toast('Code copied'); } catch { toast(`Write down the code ${s.code}`); }
    };
  },

  track: async (code = '') => {
    const mine = code || s.code || '';
    render({
      title: 'Track a report',
      body: html`<div class="body"><h1>Where is my report?</h1>
        <form class="field" data-form><label for="code">Report code</label><input id="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${mine}">${problemLine}</form>
        <div data-found aria-live="polite"></div></div>`,
      actions: html`<button class="btn main" data-look>Show progress</button>`,
    });
    const look = async () => {
      const typed = $('#code').value.trim();
      $('[data-found]').replaceChildren();
      if (!typed) { $('#code').focus(); return complain('Enter the code you were given when you sent the report.'); }
      complain('');
      try {
        const r = await busy($('[data-look]'), 'Looking', () => api(`/reports/${encodeURIComponent(typed)}`));
        $('[data-found]').innerHTML = String(html`<div class="stack" style="--gap:20px"><div class="card stack" style="--gap:8px">${stateTag(r.state)}<p class="strong">${r.street ?? 'A board with no record'}</p><p class="soft">${r.zone_name}. Board ${r.board_id}</p></div>
          <ol class="steps">${[...r.steps].reverse().map((step) => html`<li><p class="strong">${step.text}</p><p class="soft small">${when(step.at)}</p></li>`)}<li><p class="strong">You sent a report</p><p class="soft small">${when(r.at)}</p></li></ol></div>`);
      } catch (error) { complain(error.message); }
      return undefined;
    };
    $('[data-look]').onclick = look;
    $('[data-form]').onsubmit = (e) => { e.preventDefault(); look(); };
    if (code) look();
  },
};

/** Two boxes drawn to the same scale, so a board that is too big looks too big. */
function sizes(m, r, state) {
  const w = m.width_m.value, h = m.height_m.value, biggest = Math.max(w, r.licensed_width_m, 1.4 * h, 1.4 * r.licensed_height_m);
  const box = (bw, bh) => `width:${Math.round(bw / biggest * 132)}px;height:${Math.round(bh / biggest * 132)}px`;
  return html`<div class="sizes" style="--c:var(--${state})">
    <figure><i style="${box(r.licensed_width_m, r.licensed_height_m)}"></i><figcaption><span class="soft small">Licence</span><br><b class="num">${size(r.licensed_width_m, r.licensed_height_m)}</b></figcaption></figure>
    <figure><i class="real" style="${box(w, h)}"></i><figcaption><span class="soft small">Measured</span><br><b class="num">${size(w, h)}</b></figcaption></figure></div>`;
}

/** The location line on the place screen. Falls back to choosing a street by name. */
async function drawWhere() {
  const spot = $('[data-where]');
  if (!spot) return;
  if (finding) {
    spot.innerHTML = '<p class="note row"><span class="wait" aria-hidden="true"></span>Finding where you are</p>';
    return;
  }
  if (s.here && !s.here.street) {
    const rough = s.here.accuracy > 30; // boards are matched within 30 m
    spot.innerHTML = String(html`<div class="note row">${raw(icon('pin'))}<div class="grow"><p class="strong">Location found</p><p class="small soft">${rough ? 'Only roughly' : 'Good'}, within ${Math.max(1, Math.round(s.here.accuracy))} m</p></div>
      <button class="btn plain" data-again>Try again</button></div>`);
    $('[data-again]').onclick = () => { s.here = null; locate(); drawWhere(); };
    return;
  }
  const streets = await api('/streets').catch(() => []);
  if (!spot.isConnected) return;
  spot.innerHTML = String(html`<div class="stack" style="--gap:12px"><p class="note small">${s.hereError ?? ''}</p>
    <div class="field"><label for="street">Choose the street</label><select id="street"><option value="">Choose one</option>
    ${streets.map((t, i) => html`<option value="${i}" ${t.street === s.here?.street ? raw('selected') : ''}>${t.street}, ${t.zone_name}</option>`)}</select></div>
    <button class="btn plain" style="align-self:flex-start" data-again>Use my location</button></div>`);
  $('#street').onchange = (e) => { s.here = streets[e.target.value] ?? null; save(); };
  $('[data-again]').onclick = () => { s.here = null; s.hereError = null; locate(); drawWhere(); };
}

/** Screens that need earlier answers send people to the start when those are missing. */
const NEEDS = { corners: 'photo', scale: 'photo', damage: 'photo', place: 'photo', result: 'result', report: 'result', sent: 'code' };
function route() {
  const [screen, ...rest] = location.hash.slice(1).split('-');
  marker?.destroy(); marker = null; app.onchange = null;
  if (!(screen in screens) || (NEEDS[screen] && !s[NEEDS[screen]])) { history.replaceState(null, '', '#'); screens[''](); return; }
  screens[screen](rest.join('-'));
}
addEventListener('hashchange', route);
route();
