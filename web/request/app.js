// Ask for a new billboard: choose the place, plan a board that fits it, send it, and follow the answer.
import {
  $, $$, ANSWERS, APPLICANTS, api, busy, html, icon, metres, raw, rupees, size, stateIcon, toast, when, whereAmI,
} from '/shared/app.js';
import { drawing } from '/shared/drawing.js';
import { showReport } from '/shared/report.js';
import { FRAMES } from '/shared/structure.js';

const app = $('#app');
const KEY = 'board-request';
const SITES = { private_land: 'Private land', public_land: 'Public land', footpath: 'Footpath', median: 'Median or island' };
const CHECK = { ok: 'ok', warn: 'needs_technician', bad: 'breaks_rule' };
const PLAN = ['width_m', 'height_m', 'clear_m', 'frame', 'facing', 'mass_kg', 'design_wind_kmh'];
const compass = (d) => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(d / 45) % 8];

// Kept for this tab only, so a reload does not lose the answers.
const blank = () => ({ at: { lat: 13.0604, lon: 80.2496, zoom: 12 }, plan: {}, who: { applicant: 'person' } });
const read = () => { try { return { ...blank(), ...JSON.parse(sessionStorage.getItem(KEY)) }; } catch { return blank(); } };
let s = read();
const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window */ } };
const go = (screen) => { location.hash = screen; };
let checking = 0;

function render({ title, step, body, actions = '', bare = false, wide = false }) {
  app.className = `phone${wide ? ' wide' : ''}`;
  app.innerHTML = String(html`
    ${!bare && html`<header class="top"><button class="icon-btn" data-back aria-label="Back">${raw(icon('back'))}</button><span class="title">${title}</span></header>`}
    ${step && html`<div class="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="3" aria-valuenow="${step}"><i style="width:${step / 3 * 100}%"></i></div>`}
    ${body}${actions && html`<div class="actions">${actions}</div>`}`);
  $('[data-back]')?.addEventListener('click', () => (history.length > 1 ? history.back() : go('')));
  const heading = $('h1');
  if (heading) { heading.tabIndex = -1; heading.style.outline = 'none'; heading.focus({ preventScroll: true }); }
  scrollTo(0, 0);
}
const problemLine = html`<p class="error" role="alert" data-error></p>`;
const complain = (text) => { const line = $('[data-error]'); if (line) { line.textContent = text; if (text) line.scrollIntoView({ block: 'nearest' }); } };

const proposal = () => ({ lat: s.at.lat, lon: s.at.lon, road_width_m: s.road || null, site: s.site ?? 'private_land', ...s.plan });

/* The plan screen */

function suggestion(t) {
  const b = t.suggested;
  const row = (name, value) => value && html`<dt>${name}</dt><dd>${value}</dd>`;
  const top = t.climate.strongest;
  return html`<div class="card stack" style="--gap:14px"><h2>Suggested for this spot</h2>
    ${t.problem && html`<p class="error">${t.problem}. Go back and move the pin.</p>`}
    ${b ? html`<dl class="tips">${row('Largest board allowed', size(b.width_m, t.limits.height_m))}${row('Top of the board', `At most ${t.limits.top_m} m up`)}
        ${row('Supports', FRAMES[b.frame])}${row('Face it towards', b.facing !== null && upper(compass(b.facing)))}${row('Design it for', `${b.design_wind_kmh} km/h wind`)}</dl>
      <div class="row" style="flex-wrap:wrap"><button class="btn small" type="button" data-use="suggested">Use these</button>
        ${t.safer && t.safer.height_m < b.height_m && html`<button class="btn small" type="button" data-use="safer">Use ${size(t.safer.width_m, t.safer.height_m)}</button>`}</div>
      ${t.room && html`<p class="soft small">${t.safer ? `${upper(t.room.what)} is ${metres(t.room.room_m)} away. A board up to ${metres(t.room.room_m)} tall in total would not reach it if it fell.`
    : `${upper(t.room.what)} is only ${metres(t.room.room_m)} away, so any large board here could reach it in a fall. Further back is safer.`}</p>`}`
    : html`<p>${t.road_width_m ? `The rules list no large board for a ${t.road_width_m} m road. You need a road over 9 m wide.` : 'Enter the road width and we will show the largest board allowed.'}</p>`}
    <p class="soft small">In ${t.place.zone_name} we test new boards at ${Math.round(t.tests[0].gust)} km/h. The strongest gust in the weather record since 2017 is ${Math.round(top.gust)} km/h.</p></div>`;
}
const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function live(t) {
  const p = s.plan;
  if (!t.checks.length) return html`<p class="soft">Enter a size to see how it compares with the rules.</p>`;
  const l = t.limits;
  const over = l && (p.width_m > l.width_m || p.height_m > l.height_m);
  const order = ['bad', 'warn', 'ok'];
  return html`${drawing({ w: p.width_m, h: p.height_m, gap: p.clear_m }, l && { w: l.width_m, h: l.height_m, gap: p.clear_m }, over, ['Your plan', 'Most allowed'], p.frame)}
    <ul class="checks">${[...t.checks].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).map((c) => html`<li>${raw(stateIcon(CHECK[c.state], 20))}<span class="strong">${c.title}</span><span class="soft small">${c.detail}</span></li>`)}</ul>
    <p><span class="soft">Yearly fee at Chennai base rates</span> <b class="num">${rupees(t.fee_rs)}</b></p>`;
}

/** The worst finding, next to the button, because the full list is below the fold on a phone. */
function brief(t) {
  const worst = t.checks.find((c) => c.state === 'bad') ?? t.checks.find((c) => c.state === 'warn');
  if (!t.checks.length) return '';
  const more = t.checks.filter((c) => c.state !== 'ok').length - 1;
  return html`<span class="state" style="--c:var(--${CHECK[worst?.state ?? 'ok']})">${raw(stateIcon(CHECK[worst?.state ?? 'ok'], 20))}<span>${worst ? `${worst.title}${more ? `, and ${more} more` : ''}` : 'This plan fits the rules'}</span></span>`;
}

/** Ask the server what it makes of this spot and plan. Old replies are ignored. */
async function check() {
  const mine = ++checking;
  const t = await api('/requests/check', { body: proposal() });
  if (mine !== checking) return null;
  s.tips = t;
  save();
  return t;
}

function fill(values) {
  for (const key of PLAN) if (values[key] !== null && values[key] !== undefined) s.plan[key] = values[key];
  save();
}

const number = (key, label, unit, [min, max, step], hint = '') => html`<div class="field"><label for="${key}">${label}</label>
  <div class="unit"><input id="${key}" data-plan="${key}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${s.plan[key] ?? ''}" required${raw(hint ? ` aria-describedby="${key}-hint"` : '')}><span>${unit}</span></div>
  ${hint && html`<p class="hint" id="${key}-hint">${hint}</p>`}</div>`;

const answerBox = (state) => `--c:var(--${state})`;

const screens = {
  '': () => {
    render({ bare: true,
      body: html`<div class="body home"><div class="stack" style="--gap:14px"><h1>Request a new billboard</h1>
          <p class="lead soft">Pick a place and we show what is allowed there. The corporation tests your plan in a storm and sends you its answer.</p></div>
        <ol class="how"><li>Choose the place on the map</li><li>Plan a board that fits the rules</li><li>Send it and keep your code</li><li>Read the answer and the test report</li></ol>
        <p class="note">You will need a stability certificate from a structural engineer and a letter from the land owner.</p>
        <p><a href="#track">Follow a request you sent</a></p></div>`,
      actions: html`<a class="btn main" href="#place">${raw(icon('pin'))}Choose a place</a><a class="btn plain" href="/citizen/">Check a billboard instead</a>` });
  },

  place: async () => {
    render({ title: 'The place', step: 1,
      body: html`<div class="place"><h1>Move the map to put the pin on the place</h1>
        <div class="jump"><div class="field"><label for="area">Go to an area</label><select id="area"><option value="">Choose an area</option></select></div>
          <button class="btn small" type="button" data-here>${raw(icon('route', 20))}Near me</button></div>
        <div class="spot" data-spot><div class="bone" style="--h:100%"></div></div>${problemLine}</div>`,
      actions: html`<button class="btn main" data-next>Use this place</button>` });
    let map = null;
    $('[data-next]').onclick = (e) => busy(e.currentTarget, 'Looking at this place', async () => {
      complain('');
      try {
        s.road = null;
        const before = s.plannedAt;
        const here = `${s.at.lat},${s.at.lon}`;
        if (before !== here) s.plan = {};
        const t = await check();
        s.road = t.road_width_m;
        if (before !== here && t.suggested) { fill(t.suggested); await check(); }
        s.plannedAt = here;
        save();
        go('plan');
      } catch (error) { complain(error.message); }
    });
    $('[data-here]').onclick = (e) => busy(e.currentTarget, 'Finding you', async () => {
      complain('');
      try { const at = await whereAmI(); s.at = { lat: Number(at.lat.toFixed(5)), lon: Number(at.lon.toFixed(5)), zoom: 17 }; save(); map?.goTo(s.at, 17); } catch (error) { complain(error.message); }
    });
    const [guide, boards] = await Promise.all([api('/areas').catch(() => null), api('/streets').catch(() => [])]);
    if (location.hash !== '#place') return;
    $('#area').innerHTML += String(html`${guide?.zones.map((z) => html`<option value="${z.lat},${z.lon}">${z.name}</option>`)}`);
    $('#area').onchange = (e) => { const [lat, lon] = e.target.value.split(',').map(Number); if (lat) { s.at = { lat, lon, zoom: 14 }; save(); map?.goTo(s.at, 14); } };
    try {
      const { makeSpotMap } = await import('./spot.js');
      map = await makeSpotMap($('[data-spot]'), s.at, boards, (at) => { s.at = at; save(); });
      window.spotMap = map.map; // for tests
    } catch (error) {
      console.error(error);
      $('[data-spot]').innerHTML = '<div class="empty"><h2>The map cannot be shown here</h2><p>Stand at the place and choose "Near me", then go on.</p></div>';
    }
  },

  plan: () => {
    const t = s.tips;
    if (!t) { go('place'); return; }
    render({ title: 'The board', step: 2, wide: true,
      body: html`<div class="plan">
        <section><div><h1 style="font-size:26px">Plan your board</h1><p class="soft">${t.road?.name ? `${t.road.name}, ` : ''}${t.place.zone_name}, ward ${t.place.ward}</p></div>
          <div data-tips>${suggestion(t)}</div>
          <form class="stack" data-form novalidate>
            <div class="fields">${number('width_m', 'Width', 'm', [1, 30, 'any'])}${number('height_m', 'Height', 'm', [0.5, 15, 'any'])}
              ${number('clear_m', 'Gap below', 'm', [0, 20, 'any'], 'From the ground to the bottom edge.')}
              <div class="field"><label for="road">Road width</label><div class="unit"><input id="road" type="number" inputmode="decimal" min="1" max="120" step="any" value="${s.road ?? ''}" required aria-describedby="road-hint"><span>m</span></div>
                <p class="hint" id="road-hint">${t.road ? 'From the map. Correct it if you measured.' : 'Both directions together.'}</p></div>
              <div class="field all"><label for="site">What does it stand on?</label><select id="site">${Object.entries(SITES).map(([id, words]) => html`<option value="${id}" ${(s.site ?? 'private_land') === id && 'selected'}>${words}</option>`)}</select></div></div>
            <h2>Structure</h2>
            <div class="fields"><div class="field all"><label for="frame">Supports</label><select id="frame" data-plan="frame">${Object.entries(FRAMES).map(([id, words]) => html`<option value="${id}" ${s.plan.frame === id && 'selected'}>${words}</option>`)}</select></div>
              ${number('design_wind_kmh', 'Designed for wind of', 'km/h', [50, 350, 1], 'From the stability certificate.')}${number('mass_kg', 'Total mass', 'kg', [10, 100000, 1], 'Face and frame together.')}
              ${number('facing', 'Faces', '°', [0, 359, 1], 'Clockwise from north.')}</div>${problemLine}</form></section>
        <section class="live" aria-live="polite"><h2>How it compares</h2><div class="stack" data-live>${live(t)}</div></section></div>`,
      actions: html`<a class="brief" href="#plan" data-brief>${brief(t)}</a><button class="btn main" data-next>Next</button>` });
    $('[data-brief]').onclick = (e) => { e.preventDefault(); $('.live').scrollIntoView({ behavior: 'smooth' }); };
    const form = $('[data-form]');
    const values = () => {
      for (const input of $$('[data-plan]')) s.plan[input.dataset.plan] = input.tagName === 'SELECT' ? input.value : input.value === '' ? null : input.valueAsNumber;
      s.road = $('#road').value === '' ? null : $('#road').valueAsNumber;
      s.site = $('#site').value;
      save();
    };
    const redraw = (next) => { if (next && $('[data-live]')) { $('[data-live]').innerHTML = String(live(next)); $('[data-tips]').innerHTML = String(suggestion(next)); $('[data-brief]').innerHTML = String(brief(next)); } };
    let wait;
    form.oninput = () => {
      values(); complain(''); clearTimeout(wait);
      wait = setTimeout(() => { if (form.isConnected && [...form.elements].every((x) => x.value === '' || x.checkValidity())) check().then(redraw, (e) => complain(e.message)); }, 350);
    };
    form.onsubmit = (e) => { e.preventDefault(); $('[data-next]').click(); };
    app.onclick = (e) => {
      const use = e.target.closest('[data-use]')?.dataset.use;
      if (!use) return;
      fill(s.tips[use]);
      for (const input of $$('[data-plan]')) input.value = s.plan[input.dataset.plan] ?? '';
      check().then(redraw, (error) => complain(error.message));
    };
    $('[data-next]').onclick = (e) => {
      values();
      const wrong = [...form.elements].find((x) => !x.checkValidity());
      if (wrong) {
        const name = $(`label[for="${wrong.id}"]`).textContent.toLowerCase();
        complain(wrong.value === '' ? `Enter the ${name}.` : `Check the ${name}. It can be from ${wrong.min} to ${wrong.max}.`);
        wrong.focus();
        return;
      }
      busy(e.currentTarget, 'Checking', async () => { try { redraw(await check()); go('you'); } catch (error) { complain(error.message); } });
    };
  },

  you: () => {
    if (!s.tips?.checks.length) { go('place'); return; }
    const bad = s.tips.checks.filter((c) => c.state === 'bad');
    const w = s.who;
    render({ title: s.changing ? 'Send the changed plan' : 'About you', step: 3,
      body: html`<form class="body" data-form novalidate><h1>${s.changing ? 'Check your details' : 'Who is asking?'}</h1>
        ${bad.length > 0 && html`<div class="note"><p class="strong">This plan will probably be refused</p><p class="small">${bad.map((c) => c.title).join('. ')}. <a href="#plan">Change the plan</a></p></div>`}
        <fieldset class="field kinds"><legend>I am applying as</legend>${[['person', 'An individual'], ['agency', 'An advertising agency'], ['organisation', 'Another organisation']].map(([id, words]) => html`<label class="choice"><input type="radio" name="applicant" value="${id}" ${w.applicant === id && 'checked'}><span>${words}</span></label>`)}</fieldset>
        <div class="field"><label for="name">Name of the person or organisation</label><input id="name" type="text" maxlength="100" autocomplete="name" value="${w.name ?? ''}"></div>
        <div class="field"><label for="contact">Phone or email</label><input id="contact" type="text" maxlength="100" autocomplete="email" value="${w.contact ?? ''}" aria-describedby="contact-hint">
          <p class="hint" id="contact-hint">${s.changing ? 'Leave it empty to keep the one you gave before. ' : ''}Only the corporation sees it.</p></div>
        <div class="field"><label for="purpose">What is the board for? <span class="soft" style="font-weight:400">(optional)</span></label><textarea id="purpose" maxlength="500">${w.purpose ?? ''}</textarea></div>
        <fieldset class="field kinds"><legend>Papers you have ready</legend>
          <label class="choice"><input type="checkbox" id="has_certificate" ${w.has_certificate && 'checked'}><span>Stability certificate from a structural engineer</span></label>
          <label class="choice"><input type="checkbox" id="has_consent" ${w.has_consent && 'checked'}><span>Letter from the land owner</span></label></fieldset>${problemLine}</form>`,
      actions: html`<button class="btn main" data-send>${raw(icon('send', 22))}${s.changing ? 'Send again' : 'Send request'}</button>` });
    const keep = () => {
      s.who = { applicant: $('[name=applicant]:checked')?.value ?? 'person', name: $('#name').value.trim(), contact: $('#contact').value.trim(), purpose: $('#purpose').value.trim(),
        has_certificate: $('#has_certificate').checked, has_consent: $('#has_consent').checked };
      save();
    };
    $('[data-form]').oninput = () => { keep(); complain(''); };
    $('[data-form]').onsubmit = (e) => { e.preventDefault(); $('[data-send]').click(); };
    $('[data-send]').onclick = (e) => {
      keep();
      if (s.who.name.length < 2) { complain('Enter the name of the person or organisation applying.'); $('#name').focus(); return; }
      if (!s.changing && s.who.contact.length < 5) { complain('Enter a phone number or email so the corporation can reach you.'); $('#contact').focus(); return; }
      const body = { ...proposal(), ...s.who };
      busy(e.currentTarget, 'Sending', async () => {
        try {
          const { code } = await api(s.changing ? `/requests/${s.changing}` : '/requests', { body, method: s.changing ? 'PUT' : 'POST' });
          try { localStorage.setItem('request-code', code); } catch { /* private window */ }
          s = { ...blank(), sent: code };
          save();
          history.replaceState(null, '', '#sent');
          draw();
        } catch (error) { complain(error.message); }
      });
    };
  },

  sent: () => {
    if (!s.sent) { go(''); return; }
    render({ bare: true,
      body: html`<div class="body home"><div style="color:var(--ok)">${raw(stateIcon('ok', 48))}</div><h1>Request sent</h1><p>It is on the corporation's map now.</p>
        <div class="card stack" style="--gap:6px"><p class="label">Your code</p><p class="code">${s.sent}</p><p class="soft">Keep it. You need it to read the answer, because we do not send messages.</p></div>
        <div><button class="btn small" data-copy>Copy code</button></div></div>`,
      actions: html`<a class="btn main" href="#track-${s.sent}">Follow this request</a><a class="btn plain" href="#">Back to the start</a>` });
    $('[data-copy]').onclick = () => navigator.clipboard.writeText(s.sent).then(() => toast('Code copied'), () => toast('Select the code and copy it by hand'));
  },

  track: () => {
    let last = '';
    try { last = localStorage.getItem('request-code') ?? ''; } catch { /* private window */ }
    render({ title: 'Follow a request',
      body: html`<form class="body" data-form><h1>Enter your code</h1><div class="field"><label for="code">Request code</label>
        <input id="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="10" value="${last}"></div>${problemLine}</form>`,
      actions: html`<button class="btn main" data-find>Find my request</button>` });
    $('[data-find]').onclick = () => $('[data-form]').requestSubmit();
    $('[data-form]').onsubmit = (e) => { e.preventDefault(); const code = $('#code').value.trim().toUpperCase(); if (code) go(`track-${encodeURIComponent(code)}`); else complain('Enter the code you were given.'); };
  },
};

async function follow(code) {
  render({ title: 'Your request', body: html`<div class="body"><div class="bone" style="--h:120px"></div><div class="bone" style="--h:220px"></div></div>` });
  let r;
  try { r = await api(`/requests/${encodeURIComponent(code)}`); } catch (error) {
    render({ title: 'Your request', body: html`<div class="body"><h1>We could not find it</h1><p>${error.message}</p></div>`, actions: html`<a class="btn main" href="#track">Try another code</a>` });
    return;
  }
  const [state, words] = ANSWERS[r.state];
  const says = { new: 'The corporation will simulate your plan and answer here. Come back with your code.', changes: 'Change the plan and send it again with the same code.',
    granted: `Your board is in the register as ${r.board_id}. Build it exactly as planned.`, refused: 'You can send a new request with a different plan.' };
  render({ title: `Request ${r.code}`,
    body: html`<div class="body"><div class="answer" style="${answerBox(state)}"><h1>${words}</h1><p>${says[r.state]}</p></div>
      ${r.note && html`<div class="stack" style="--gap:8px"><h2>From the corporation</h2><p class="quote">${r.note}</p></div>`}
      ${r.reports.length > 0 && html`<div class="stack" style="--gap:10px"><h2>Simulation reports</h2>${r.reports.map((x, i) => html`<button class="card" type="button" data-sheet="${i}">
        <span class="strong">${x.data.stands ? 'It stood' : 'It fell'} at ${Math.round(x.data.gust)} km/h</span><span class="soft small" style="display:block">${x.data.headline}. Read or download the report.</span></button>`)}</div>`}
      <div class="stack" style="--gap:10px"><h2>Your plan</h2><dl class="tips"><dt>Board</dt><dd>${size(r.data.width_m, r.data.height_m)}</dd><dt>Gap below</dt><dd>${metres(r.data.clear_m)}</dd>
        <dt>Supports</dt><dd>${FRAMES[r.data.frame]}</dd><dt>Place</dt><dd>${r.street ? `${r.street}, ` : ''}${r.zone_name}</dd><dt>${APPLICANTS[r.data.applicant]}</dt><dd>${r.name}</dd></dl></div>
      <div class="stack" style="--gap:14px"><h2>What happened</h2><ol class="steps">${r.log.map((l) => html`<li>${l.text}<span class="soft small" style="display:block">${when(l.at)}</span></li>`)}</ol></div></div>`,
    actions: r.state === 'changes' ? html`<button class="btn main" data-change>Change the plan</button>`
      : r.state === 'new' ? html`<button class="btn" data-again>${raw(icon('refresh', 20))}Look again</button>` : '' });
  for (const b of $$('[data-sheet]')) b.onclick = () => showReport({ ...r.reports[b.dataset.sheet].data, planned: true }, r.code);
  if ($('[data-again]')) $('[data-again]').onclick = () => follow(code);
  if ($('[data-change]')) $('[data-change]').onclick = (e) => busy(e.currentTarget, 'Opening your plan', async () => {
    const d = r.data;
    s = { ...blank(), changing: r.code, at: { lat: r.lat, lon: r.lon, zoom: 17 }, plannedAt: `${r.lat},${r.lon}`, road: d.road_width_m, site: d.site,
      plan: Object.fromEntries(PLAN.map((k) => [k, d[k]])),
      who: { applicant: d.applicant, name: r.name, contact: '', purpose: d.purpose, has_certificate: d.has_certificate, has_consent: d.has_consent } };
    try { await check(); go('plan'); } catch (error) { toast(error.message); }
  });
}

function draw() {
  app.onclick = null;
  const at = location.hash.slice(1);
  if (at.startsWith('track-')) { follow(decodeURIComponent(at.slice(6))); return; }
  (screens[at] ?? screens[''])();
}
addEventListener('hashchange', draw);
draw();
