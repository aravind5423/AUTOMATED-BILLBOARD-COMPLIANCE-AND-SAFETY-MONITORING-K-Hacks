// Street simulation: pick a storm, choose where the wind comes from, and watch what one board does.
import { $, $$, api, busy, html, icon, metres, raw, size as bySize, stateIcon, stateTag, toast } from '/shared/app.js';
import { atBoard } from './flow.js';
import { FRAMES } from '/shared/structure.js';
import { vehicleCheck } from './traffic.js';
import { showReport } from '/shared/report.js';
import { report } from './report.js';
import { failureWind, fallsTowards, load, plan, push, tipping, underneath } from './physics.js';

const query = new URLSearchParams(location.search);
const wanted = query.get('board'), request = query.get('request');
const side = $('#side'), say = (words) => { $('#say').textContent = words; };
const MOST = 220; // km/h, the end of every wind scale
const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const compass = (d) => POINTS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
const VIEWS = [['overview', 'Overview'], ['top', 'From above'], ['street', 'From the road'], ['close', 'Close up'], ['side', 'Side on']];
const LAYERS = [['wind', 'Wind streaks', true], ['speeds', 'Wind speed map', false], ['sizes', 'Board sizes', true], ['fall', 'Where it could land', true], ['names', 'Street names', true]];

/** Street names without the extra parts maps add. Same as in scene.js, which loads later. */
const plain = (name) => name.replace(/\s*\(.*\)/, '').replace(/\s*-\s*/g, ' ');

let board, street, wind, scene, choices, sample, forecast;
let tests = []; // storms suggested for the place of a planned board
// Inputs to the current scenario. The register is never edited by this viewer.
const s = { storm: null, peak: 60, from: 0, rain: 0, when: '', strength: 100, size: 'now', custom: null, supposed: 110 };
let flow = null, effect = 1, outcome = null, run = null;
let original;
const supplied = () => board.planned ? 'Applicant' : 'Technician visit';
const supportSource = () => street.facing !== original.facing || s.frame !== original.frame ? 'Scenario' : board.structure ? supplied() : 'Assumed';
const massSource = () => s.mass !== original.mass ? 'Scenario' : board.structure?.mass_kg ? supplied() : 'Example';

/* ---------- The board as numbers ---------- */

const sizeNow = () => s.size === 'licensed' ? choices.licensed : s.size === 'custom' ? s.custom : choices.now;
function work() {
  const size = sizeNow(), known = Boolean(choices.licensed);
  const cert = known ? { ...choices.licensed, wind: board.certificate.design_wind_kmh } : { ...choices.now, wind: s.supposed };
  const square = failureWind(size, cert, s.strength / 100); // when the wind hits it square on
  const grip = push(street.facing, s.from), boost = Math.max(1, effect);
  const towards = fallsTowards(street.facing, s.from), under = underneath(size, towards, street, s.frame);
  const share = load(s.peak * boost, square, street.facing, s.from);
  outcome = {
    size, cert, known, square, grip, boost, towards, under, share, fails: square / Math.sqrt(grip) / boost,
    level: share >= 1 ? 'falls' : share >= 0.64 ? 'risk' : share >= 0.36 && !board.planned ? 'watch' : 'stands',
  };
  return outcome;
}

/* ---------- Wind around the buildings ---------- */

const worker = new Worker(new URL('flow-worker.js', import.meta.url), { type: 'module' });
const solved = new Map();
let asked = null;
const flowKey = () => Math.round(s.from / 5) * 5 % 360;
function askFlow() {
  const key = flowKey();
  if (solved.has(key)) { useFlow(solved.get(key)); return; }
  flow = null;
  effect = 1;
  scene.setFlow(null);
  update();
  if (asked !== null) return;
  asked = key;
  worker.postMessage({ buildings: street.buildings.map(({ p, h }) => ({ p, h })), from: key });
}
worker.onmessage = ({ data }) => {
  solved.set(data.from, data);
  if (solved.size > 24) solved.delete(solved.keys().next().value);
  asked = null;
  if (data.from === flowKey()) useFlow(data);
  else if (flow?.from !== flowKey()) askFlow();
};
worker.onerror = () => sorry('The street wind calculation failed. Reload to try again.');
function useFlow(f) {
  flow = f;
  effect = atBoard(f, { ...sizeNow(), facing: street.facing });
  scene.setFlow(f);
  update();
}

/* ---------- Side panel ---------- */

const WORDS = {
  falls: ['wind_risk', 'Expected to fall'], risk: ['wind_risk', 'Close to its limit'],
  watch: ['needs_technician', 'Worth watching'], stands: ['ok', 'Expected to stand'],
};
function verdict(o) {
  const [state, words] = WORDS[o.level], at = Math.min(100, s.peak / MOST * 100), end = Math.min(100, o.fails / MOST * 100);
  const first = `${s.peak} km/h puts ${Math.round(o.share * 100)}% of ${board.planned ? 'the load it is designed for' : o.known ? 'the load its base was certified for' : 'the load we suppose its base can take'} on it.`;
  return html`<p class="big" style="--c:var(--${state})">${raw(stateIcon(state, 28))}<span>${o.known ? words : `${words}, if we suppose right`}</span></p>
    <p class="soft small">${s.storm === 'forecast' ? 'Local forecast' : test() ? 'Suggested test' : s.storm ? 'Practice storm' : 'Custom projection'} · ${s.when.replace('T', ' ')} IST</p>
    <p>${first} ${o.level === 'falls' ? `It gives way at about ${Math.round(o.fails)} km/h.` : ''}</p>
    <div class="gauge" role="img" aria-label="Storm peak ${s.peak} km/h. Expected to fall at ${Math.round(o.fails)} km/h." style="--watch:${end * 0.6}%;--risk:${end * 0.8}%;--fall:${end}%">
      <div class="track"></div><i style="left:${at}%"></i><span class="a" style="left:${Math.max(13, Math.min(87, at))}%">Peak ${s.peak}</span>
      ${o.fails < MOST ? html`<span class="b" style="left:${Math.max(16, Math.min(84, end))}%">Falls at ${Math.round(o.fails)} km/h</span>` : html`<span class="b" style="left:auto;right:0;transform:none;color:var(--soft)">Beyond ${MOST} km/h</span>`}</div>
    ${!o.known && html`<p class="note small">This is a what if. The board has no stability certificate, so its strength is unknown.${choices.example ? ' Nobody has measured it either, so the size is only an example.' : ''} Set both under The board.</p>`}`;
}
function streetWords() {
  if (!flow) return 'Working out the wind between the buildings.';
  const p = Math.round(Math.abs(effect - 1) * 100);
  if (effect > 1.03) return `The buildings speed this wind up by ${p}% at the board. That is counted.`;
  if (effect < 0.9) return `The buildings shelter the board by ${p}% from this side. We do not count on that, because gusts change direction.`;
  return 'The buildings barely change the wind at the board from this side.';
}
function hits(o) {
  const list = [];
  for (const { road, depth } of o.under.roads) list.push(['route', `${road.name ? plain(road.name) : 'A mapped route'}, about ${metres(depth)} along the fall path`]);
  const n = o.under.buildings.length;
  if (n) list.push(['home', n === 1 ? `${o.under.buildings[0].name ?? 'A building'}, ${metres(o.under.buildings[0].h)} tall` : `${n} buildings`]);
  if (o.under.stops.length) list.push(['person', 'A bus stop']);
  if (!list.length) list.push(['map', 'Open ground beside the road']);
  return list;
}
const facts = (o) => [
  ['Width', metres(o.size.width)], ['Height', metres(o.size.height)], ['Gap below', metres(o.size.gap)],
  ['Top of the board', metres(o.size.gap + o.size.height)], ['Area', `${Math.round(o.size.width * o.size.height)} sq m`],
  o.known && [board.planned ? 'Planned size' : 'Licensed size', bySize(o.cert.width, o.cert.height)], o.known && [board.planned ? 'Designed for' : 'Certified for', `${o.cert.wind} km/h`],
  o.known && [board.planned ? 'Load against the plan' : 'Load against its licence', `${(tipping(o.size.width, o.size.height, o.size.gap) / tipping(o.cert.width, o.cert.height, o.cert.gap)).toFixed(1)} times`],
  ['Faces', `${street.facing}° ${compass(street.facing)}`],
  ['Support model', supportSource()], ['Mass source', massSource()],
].filter(Boolean);

const inChennai = (date) => new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 16);
const peakHour = () => forecast.hours.reduce((best, h) => !best || h.gust > best.gust ? h : best, null);
function useHour(hour) {
  s.storm = 'forecast';
  s.when = hour.at.slice(0, 16);
  s.peak = hour.gust;
  s.rain = hour.precipitation_mm;
  s.from = hour.from == null ? worstFrom() : Math.round(hour.from) % 360;
}
const test = () => tests.find(t => t.id === s.storm);
function preset(id) {
  if (id === 'forecast') return useHour(peakHour());
  const suggested = tests.find(t => t.id === id);
  if (suggested) {
    Object.assign(s, { storm: id, peak: suggested.gust, from: suggested.from ?? worstFrom(), rain: suggested.rain });
    return;
  }
  s.storm = id;
  s.peak = wind.storms.find(x => x.id === id).gust;
  s.from = worstFrom();
  s.rain = 0;
}
function manual(direction = false) {
  s.storm = null;
  if (direction) { if (run) stop(); askFlow(); }
  else changed();
}

// Weather links describe a projection only. Reject incomplete or invalid input as a unit.
function loadProjection() {
  const fields = ['gust', 'from', 'rain', 'at'];
  if (!fields.some(key => query.has(key))) return;
  const [speed, bearing, rain, at] = fields.map(key => query.get(key));
  const valid = [speed, bearing, rain].every(v => /^\d+(\.\d+)?$/.test(v)) &&
    Number(speed) <= MOST && Number.isInteger(Number(bearing)) && Number(bearing) < 360 &&
    Number(rain) <= 1000 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) &&
    Number.isFinite(Date.parse(at + 'Z')) && new Date(at + 'Z').toISOString().slice(0, 16) === at;
  if (!valid) throw new Error('Incomplete projection. Supply a gust, direction, rainfall and valid Chennai time, or reopen the board from the dashboard.');
  Object.assign(s, { storm: null, peak: Number(speed), from: Number(bearing), rain: Number(rain), when: at });
}

function drawSide(list) {
  const peak = peakHour();
  const storms = [
    ...(peak ? [{ id: 'forecast', name: 'Forecast peak', gust: peak.gust }] : []),
    ...tests, ...wind.storms.filter(x => !tests.length || x.id === 'severe'),
  ];
  side.innerHTML = String(html`
    <div class="homeward"><a href="/corporation/#${board.planned ? 'request' : 'board'}-${encodeURIComponent(board.id)}">${raw(icon('back', 20))}${board.planned ? 'Request' : 'Dashboard'}</a>
      <label class="sr" for="which">${board.planned ? 'Request' : 'Board'}</label><select id="which">${list.map((b) => html`<option value="${b.id}" ${b.id === board.id ? raw('selected') : ''}>${b.id}, ${b.street ?? b.zone_name}</option>`)}</select></div>
    <section class="stack" style="--gap:6px"><h1>${board.street ?? 'Unregistered board'}</h1>
      <p class="soft">${board.id}, ${board.zone_name}</p>${!board.planned && html`<p class="row small" style="--gap:8px"><span class="soft">On record</span>${stateTag(board.state)}</p>`}
      <p class="note small">${board.planned ? 'A planned board on a real street. Nothing stands here yet.' : sample ? 'Simulated billboard on a real street. Its location and records are examples.' : 'Check the site and drawings before relying on this model.'}</p></section>
    <section class="verdict" data-verdict aria-label="Result"></section>
    <section><h2>Storm</h2>
      <div class="storms" role="radiogroup" aria-label="Storm" style="margin-top:10px">${storms.map((x) => html`<label><input type="radio" name="storm" value="${x.id}" data-gust="${x.gust}"><span>${x.name}</span><small>${x.gust} km/h</small></label>`)}</div>
      ${tests.length > 0 && html`<p class="soft small" style="margin-top:10px" data-why></p>`}
      <div class="stack setup">
        ${peak && html`<label class="field">Local forecast hour<select id="hour"><option value="">Choose an hour</option>
          ${forecast.hours.map(h => html`<option value="${h.at.slice(0, 16)}">${h.at.slice(5, 16).replace('T', ' ')} · ${h.gust} km/h · ${h.precipitation_mm ?? '?'} mm</option>`)}</select></label>`}
        <label class="field">Scenario time in Chennai (IST)<input id="when" type="datetime-local" required></label>
        <p class="hint" data-source></p>
        <div class="pair">
          <label class="field">Rain (mm in 1 h)<input id="rain" type="number" min="0" max="1000" step="any" placeholder="Unknown"></label>
          <label class="field">Wind from (°)<input id="direction" type="number" min="0" max="359" required></label>
        </div>
        <p class="hint">Rain affects visibility in the scene. Set any loss of base strength separately.</p>
      </div>
      <div class="slide"><label for="gust">Strongest gust (km/h)</label>
        <input type="number" id="gust" min="0" max="${MOST}" step="any" required></div>
      <input type="range" aria-label="Strongest gust in km/h" id="peak" min="0" max="${MOST}" step="0.1">
      <div class="dial">${dial()}<div class="stack" style="--gap:4px"><p class="strong" data-from></p>
        <button class="btn plain" style="margin-left:-12px" data-worst>Use the worst side</button></div></div>
      <p class="soft small" style="margin-top:10px" data-street></p></section>
    <section><h2>The board</h2>
      <div class="seg" role="group" aria-label="Size to test">${[['now', board.planned ? 'Planned' : choices.measured ? 'Measured' : choices.licensed ? 'On record' : 'Example'], choices.measured && choices.licensed && ['licensed', 'Licensed'], ['custom', 'Try a size']].filter(Boolean).map(([id, words]) => html`<button type="button" data-size="${id}" aria-pressed="${s.size === id}">${words}</button>`)}</div>
      <div data-custom></div>
      <div class="stack setup">
        <label class="field">Ground supports<select id="supports">${Object.entries(FRAMES).map(([id, label]) => html`<option value="${id}" ${id === s.frame && 'selected'}>${label}</option>`)}</select></label>
        <div class="pair">
          <label class="field">Face bearing (°)<input id="bearing" type="number" min="0" max="359" required value="${street.facing}"></label>
          <label class="field">Total mass (kg)<input id="mass" type="number" min="10" max="100000" required value="${s.mass}"></label>
        </div>
        <p class="hint">Measure clockwise from true north. Include the frame in the mass. ${board.planned ? 'The applicant gave these.' : board.structure ? 'Supports recorded on a technician visit.' : 'No survey on file. These are example inputs.'} Edits apply to this simulation only.</p>
        <button class="btn small" data-reset>Restore original structure</button>
      </div>
      <dl class="facts" data-facts></dl>
      ${choices.licensed ? html`<label class="slide" for="strength"><span>Strength left in the base</span><span class="num" data-strength></span></label>
        <input type="range" id="strength" min="30" max="100" step="5" value="${s.strength}"><p class="hint">Rust and cracks lower it. Only an engineer can measure it.</p>`
      : html`<label class="slide" for="supposed"><span>Suppose it was built for</span><span class="num" data-supposed></span></label>
        <input type="range" id="supposed" min="50" max="200" step="5" value="${s.supposed}">`}</section>
    <section><h2>If it falls</h2><p class="soft" style="margin-top:4px" data-reach></p><ul class="hits" data-hits></ul></section>
    <section><details><summary>How this is worked out${raw(icon('next', 18))}</summary>
      <p>Wind pushes on a board with a force that grows with the square of its speed. The load on the base is that force times the height of the board's middle. The certificate tells us one load the base can take, so we can find the wind speed that gives the same load for the board as it is.</p>
      <p>The wind between the buildings is solved in 3 m boxes with the Röckle method, used in city wind research. It shows average wind, not single gusts.</p>
      <p>What is real and what is not:</p>
      <ul><li>Building outlines, roads and bridges are from OpenStreetMap.</li>
        <li>${heightWords()}</li>
        <li>Flyover heights are estimates. A technician can record supports and bearing on a visit. Otherwise the model uses board width and nearby roads.</li>
        <li>Frame type changes the mass distribution and where the posts can hit. It does not establish the strength of the base.</li>
        <li>Cars and buses follow synthetic routes. The replay stops traffic at first contact. Only mapped trees are shown.</li></ul>
      <p>Use this to decide what to inspect first. It does not replace a structural engineer.</p></details></section>
    <section class="run">
      <div class="outcome" hidden data-outcome><div class="small" role="status" data-result></div>
        <div class="stack" style="--gap:6px"><button class="btn small" data-report>View report</button>
        ${board.planned && board.open && html`<button class="btn small" data-attach>Attach to request</button>`}</div></div>
      <button class="btn main" data-run>${raw(icon('wind'))}<span>Run the storm</span></button></section>`);

  $('#which').onchange = (e) => { location.search = `?${board.planned ? 'request' : 'board'}=${encodeURIComponent(e.target.value)}`; };
  for (const r of $$('[name=storm]')) r.onclick = () => { stop(); preset(r.value); askFlow(); };
  $('#hour')?.addEventListener('change', e => {
    const hour = forecast.hours.find(h => h.at.slice(0, 16) === e.target.value);
    if (!hour) return manual();
    stop(); useHour(hour); askFlow();
  });
  for (const input of [$('#rain'), $('#when'), $('#direction')]) input.onchange = () => {
    if (!input.reportValidity()) { update(); return; }
    if (input.id === 'when') s.when = input.value;
    if (input.id === 'rain') s.rain = input.value === '' ? null : input.valueAsNumber;
    if (input.id === 'direction') s.from = input.valueAsNumber;
    manual(input.id === 'direction');
  };
  $('#peak').oninput = (e) => { s.peak = Number(e.target.value); manual(); };
  $('#gust').onchange = (e) => {
    if (!e.target.reportValidity()) { e.target.value = s.peak; return; }
    s.peak = e.target.valueAsNumber;
    manual();
  };
  $('#strength')?.addEventListener('input', (e) => { s.strength = Number(e.target.value); changed(); });
  $('#supposed')?.addEventListener('input', (e) => { s.supposed = Number(e.target.value); changed(); });
  $('#supports').onchange = e => { s.frame = e.target.value; resized(false); };
  for (const input of [$('#bearing'), $('#mass')]) input.onchange = () => {
    if (!input.reportValidity()) { input.value = input.id === 'bearing' ? street.facing : s.mass; return; }
    if (input.id === 'bearing') street.facing = input.valueAsNumber;
    else s.mass = input.valueAsNumber;
    resized(false);
  };
  $('[data-reset]').onclick = () => {
    $('#bearing').value = street.facing = original.facing;
    $('#mass').value = s.mass = original.mass;
    $('#supports').value = s.frame = original.frame;
    s.size = 'now';
    s.custom = null;
    resized();
  };
  for (const b of $$('[data-size]')) b.onclick = () => { s.size = b.dataset.size; s.custom ??= { ...choices.now }; resized(); };
  $('[data-worst]').onclick = () => { s.from = worstFrom(); manual(true); };
  $('[data-run]').onclick = start;
  $('[data-report]').onclick = openReport;
  $('[data-attach]')?.addEventListener('click', attach);
  turnable($('[data-dial]'));
}
const heightWords = () => {
  const n = street.buildings.length, sat = street.buildings.filter((b) => b.from === 'satellite').length, guess = street.buildings.filter((b) => b.from === 'guess').length;
  return `${sat} of ${n} building heights are measured from satellite images taken in 2023. ${guess ? `${guess} ${guess === 1 ? 'is an estimate' : 'are estimates'}.` : ''}`;
};
/** Straight at the front or the back, whichever would throw the board further onto the road. */
function worstFrom() {
  const harm = (from) => {
    const u = underneath(sizeNow(), fallsTowards(street.facing, from), street, s.frame);
    return u.roads.reduce((sum, r) => sum + r.depth * r.road.width, 0) + u.stops.length * 200;
  };
  const back = (street.facing + 180) % 360;
  return harm(back) > harm(street.facing) ? back : street.facing;
}

function drawCustom() {
  const box = $('[data-custom]');
  if (s.size !== 'custom') { box.replaceChildren(); return; }
  box.innerHTML = String([['width', 'Width', 3, 20], ['height', 'Height', 2, 14], ['gap', 'Gap below', 1, 9]].map(([key, words, least, most]) => html`
    <label class="slide" for="c-${key}"><span>${words}</span><span class="num" data-c="${key}">${metres(s.custom[key])}</span></label>
    <input type="range" id="c-${key}" min="${least}" max="${most}" step="0.1" value="${s.custom[key]}">`).join(''));
  for (const input of $$('input', box)) input.oninput = () => {
    const key = input.id.slice(2);
    s.custom = { ...s.custom, [key]: Number(input.value) };
    $(`[data-c=${key}]`).textContent = metres(s.custom[key]);
    resized(false);
  };
}

/* ---------- Wind direction dial ---------- */

function dial() {
  return html`<svg viewBox="-56 -56 112 112" data-dial role="slider" tabindex="0" aria-label="Wind comes from" aria-valuemin="0" aria-valuemax="359">
    <circle r="54" fill="var(--card)" stroke="var(--line)" stroke-width="2"/>
    ${['N', 'E', 'S', 'W'].map((l, i) => html`<text x="${[0, 43, 0, -43][i]}" y="${[-39, 5, 48, 5][i]}" text-anchor="middle" font-size="14" font-weight="600" fill="var(--soft)">${l}</text>`)}
    <g data-plate><rect x="-17" y="-2.5" width="34" height="5" rx="1.5" fill="var(--orange)" stroke="var(--ink)"/><path d="M0 -3v-5" stroke="var(--ink)" stroke-width="2"/></g>
    <g data-arrow><path d="M0 -52V-18M-8 -27L0 -16L8 -27" fill="none" stroke="var(--ink)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}
function turnable(svg) {
  const set = (d) => { s.from = (Math.round(d / 5) * 5 + 360) % 360; manual(true); };
  const follow = (e) => { const r = svg.getBoundingClientRect(); set(Math.atan2(e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)) * 180 / Math.PI); };
  svg.onpointerdown = (e) => { svg.setPointerCapture(e.pointerId); follow(e); };
  svg.onpointermove = (e) => { if (svg.hasPointerCapture(e.pointerId)) follow(e); };
  svg.onkeydown = (e) => { const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]; if (by) { e.preventDefault(); set(s.from + by); } };
}

/* ---------- Keeping everything in step ---------- */

/** Something that decides the result changed. A finished run no longer fits, so put the board back up. */
function changed() { if (run) stop(); update(); }
function resized(redraw = true) {
  if (run) stop();
  scene.setSize(sizeNow(), choices.licensed, s.frame);
  if (flow) { effect = atBoard(flow, { ...sizeNow(), facing: street.facing }); }
  scene.refreshShadows();
  for (const b of $$('[data-size]')) b.setAttribute('aria-pressed', b.dataset.size === s.size);
  if (redraw) drawCustom();
  update();
}
function update() {
  const o = work();
  scene.setRain(s.rain, s.from);
  scene.setFall(o.towards, o.under.reach); scene.setDanger(o.share); if (!run) scene.setWind(s.peak);
  $('[data-verdict]').innerHTML = flow ? String(verdict(o)) : '<p>Calculating wind on this street…</p>';
  $('[data-run]').disabled = !flow;
  $('#rain').value = s.rain ?? '';
  $('#direction').value = s.from;
  $('#when').value = s.when;
  const local = s.storm === 'forecast';
  if ($('#hour')) $('#hour').value = local ? s.when : '';
  const hour = local && forecast.hours.find(h => h.at.startsWith(s.when));
  const source = local ? `Open Meteo grid forecast. Gust and precipitation cover the preceding hour.${hour.from == null ? ' Direction assumed.' : ''}${forecast.problem ? ' Last refresh failed.' : ''}`
    : `${test() ? 'Suggested test' : s.storm ? 'Practice storm' : 'Custom projection'}. Changing the time labels the scenario.${!forecast.hours.length ? ' Local forecast unavailable.' : ''}`;
  $('[data-source]').textContent = source;
  if ($('[data-why]')) $('[data-why]').textContent = test()?.why ?? '';
  $('#peak').max = Math.max(MOST, s.peak);
  $('#gust').value = s.peak;
  $('#peak').value = s.peak;
  for (const r of $$('[name=storm]')) r.checked = r.value === s.storm && (!local || peakHour().at.startsWith(s.when));
  $('[data-from]').textContent = `From the ${compass(s.from)}`;
  const d = $('[data-dial]');
  d.setAttribute('aria-valuenow', s.from); d.setAttribute('aria-valuetext', compass(s.from));
  $('[data-arrow]').setAttribute('transform', `rotate(${s.from})`); $('[data-plate]').setAttribute('transform', `rotate(${street.facing})`);
  $('[data-street]').textContent = streetWords();
  $('[data-facts]').innerHTML = String(html`${facts(o).map(([k, v]) => html`<div><dt>${k}</dt><dd class="num">${v}</dd></div>`)}`);
  if ($('[data-strength]')) $('[data-strength]').textContent = `${s.strength}%`;
  if ($('[data-supposed]')) $('[data-supposed]').textContent = `${s.supposed} km/h`;
  $('[data-reach]').textContent = `It could reach ${metres(o.under.reach)} to the ${compass(o.towards)} before meeting ${o.under.contact.type === 'building' ? 'a building' : 'the ground'}. The projected path includes`;
  $('[data-hits]').innerHTML = String(html`${hits(o).map(([i, words]) => html`<li>${raw(icon(i, 22))}<span>${words}</span></li>`)}`);
  for (const [name, words] of Object.entries({ width: metres(o.size.width), height: metres(o.size.height), gap: `Gap ${metres(o.size.gap)}`, top: `Top ${metres(o.size.gap + o.size.height)}`, all: `${board.id}, ${choices.example && s.size === 'now' ? 'example size' : bySize(o.size.width, o.size.height)}`, licence: o.known ? `${board.planned ? 'Planned' : 'Licensed'} ${bySize(o.cert.width, o.cert.height)}` : '' })) marks[name].textContent = words;
}

/* ---------- The run ---------- */

function openReport() {
  run.playing = false;
  showReport(run.report, `${board.id}-${s.when}`);
}
/** Send this result to the request it belongs to. The applicant reads it with the answer. */
async function attach() {
  const button = $('[data-attach]');
  const { planned, sample: made, ...body } = run.report;
  try {
    await busy(button, 'Attaching', () => api(`/permits/${board.id}/reports`, { body }));
    button.disabled = true;
    button.textContent = 'Attached';
    toast(s.size === 'custom' ? 'Attached. It tests another size than the plan, so the plan itself still needs a test.' : 'Attached to the request.');
  } catch (e) { toast(e.message); }
}
function buildReport() {
  let source = (test() ?? wind.storms.find(x => x.id === s.storm))?.name ?? 'Custom projection';
  if (s.storm === 'forecast') {
    const hour = forecast.hours.find(h => h.at.startsWith(s.when));
    const fetched = new Date(forecast.updated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    source = `Open Meteo grid, preceding hour. Updated ${fetched} IST.${hour.from == null ? ' Bearing assumed.' : ''}${forecast.problem ? ' Last refresh failed.' : ''}`;
  }
  const sizeSource = s.size === 'custom' ? 'Scenario' : board.planned ? 'As requested' : s.size === 'licensed' || !choices.measured && choices.licensed
    ? 'Licence' : choices.measured ? `Measurement by ${board.measured.by}` : 'Example';
  return report({ board, state: s, run, result: outcome, facing: street.facing, source, sizeSource,
    supports: supportSource(), mass: massSource(), trafficCount: scene.vehicles.length });
}

function start() {
  if (!flow || flow.from !== flowKey()) return;
  stop();
  const o = outcome;
  run = { ...plan({ peak: s.peak, fails: o.square, boost: o.boost, facing: street.facing, from: s.from,
    size: o.size, frame: s.frame, mass: s.mass, stopAt: o.under.stopAt, contact: o.under.contact,
    intercept: vehicleCheck(scene.vehicles, o.size, s.frame, o.towards) }),
    t: 0, playing: true, pace: 1 };
  scene.replay(run);
  run.report = buildReport();
  $('[data-result]').innerHTML = String(html`<b>${run.report.headline}</b>${run.report.summary}`);
  $('[data-outcome]').hidden = false;
  if ($('[data-attach]')) Object.assign($('[data-attach]'), { disabled: false, textContent: 'Attach to request' });
  const box = $('#player');
  box.hidden = false;
  box.innerHTML = String(html`<div class="now"><b class="num" data-now></b><b class="num" data-load></b><span class="said" data-said></span></div>
    <div class="bar"><button class="icon-btn" data-play aria-label="Pause"></button>
      <label class="sr" for="time">Moment in the storm</label><input type="range" id="time" min="0" max="${run.seconds.toFixed(2)}" step="0.02" value="0">
      <button class="pace" data-pace aria-label="Speed"></button><button class="icon-btn" data-close aria-label="Close the replay">${raw(icon('close', 22))}</button></div>`);
  $('[data-play]', box).onclick = () => { if (run.t >= run.seconds) run.t = 0; run.playing = !run.playing; };
  $('#time').oninput = (e) => { run.playing = false; run.t = Number(e.target.value); };
  $('[data-pace]', box).onclick = () => { run.pace = { 1: 0.5, 0.5: 0.2, 0.2: 1 }[run.pace]; };
  $('[data-close]', box).onclick = () => { stop(); $('[data-run]').focus(); };
  $('[data-run] span').textContent = 'Run it again';
  // Move closer, unless the person has already chosen where to stand.
  if ($('[data-view=overview]').getAttribute('aria-pressed') === 'true') scene.look('fall', 1.6);
}
function stop() {
  run = null;
  $('[data-outcome]').hidden = true;
  scene.replay(null);
  $('#player').hidden = true;
  if ($('[data-run] span')) $('[data-run] span').textContent = 'Run the storm';
  scene.setTilt(0); scene.setWind(s.peak); scene.setDanger(outcome?.share ?? 0);
}
const PLAY = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const PAUSE = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
function tick(dt) {
  if (!run) return;
  if (run.playing) { run.t = Math.min(run.seconds, run.t + dt * run.pace); if (run.t >= run.seconds) run.playing = false; }
  const now = run.at(run.t), broke = run.brokeAt !== null && run.t >= run.brokeAt, down = run.landedAt !== null && run.t >= run.landedAt;
  scene.setTilt(now.angle); scene.setWind(now.wind); scene.setDanger(now.load);
  const box = $('#player');
  $('[data-now]', box).innerHTML = `${Math.round(now.wind)} <small>km/h</small>`;
  $('[data-load]', box).innerHTML = down ? `${Math.round(run.impact.energy)} <small>kJ at contact</small>`
    : broke ? `${Math.round(now.angle * 180 / Math.PI)}° <small>tilt</small>`
    : `${Math.round(now.load * 100)}% <small>of its limit</small>`;
  const where = run.impact?.type === 'vehicle' ? `Contact with a simulated ${run.impact.kind}`
    : run.impact?.type === 'building' ? 'Contact with a building' : outcome.under.roads.length ? 'Ground contact across a mapped route' : 'Ground contact beside the road';
  const words = down ? where : broke ? `The base gives way at ${Math.round(run.at(run.brokeAt).wind)} km/h` : run.t >= run.seconds ? 'The board stands through the peak' : now.load >= 0.64 ? 'Close to its limit' : 'The wind is rising';
  const said = $('[data-said]', box);
  if (said.textContent !== words) { said.textContent = words; said.classList.toggle('bad', broke || now.load >= 0.64); if (broke || run.t >= run.seconds) say(words); }
  if (document.activeElement !== $('#time') || run.playing) $('#time').value = run.t;
  const play = $('[data-play]', box), look = run.playing ? 'Pause' : run.t >= run.seconds ? 'Play again' : 'Play';
  if (play.getAttribute('aria-label') !== look) { play.setAttribute('aria-label', look); play.innerHTML = run.playing ? PAUSE : PLAY; }
  if (!play.innerHTML) play.innerHTML = PAUSE;
  $('[data-pace]', box).textContent = { 1: '1x', 0.5: '½x', 0.2: '⅕x' }[run.pace];
}

/* ---------- Labels and tools over the street ---------- */

const marks = {};
for (const name of ['width', 'height', 'gap', 'top', 'licence', 'all']) { marks[name] = Object.assign(document.createElement('span'), { className: `mark of-${name}` }); $('#marks').append(marks[name]); }
let pickedAt = null;
function follow() {
  const far = scene.boardPixels < 150;
  for (const [name, el] of Object.entries(marks)) {
    // From far away one label says it all.
    const spot = scene.sizesShown && (name === 'all') === far && scene.boardSpot(far ? 'width' : name);
    el.hidden = !spot;
    if (spot) el.style.transform = `translate(${spot[0].toFixed(1)}px,${spot[1].toFixed(1)}px) translate(${{ width: '-50%,-110%', all: '-50%,-120%', top: '-105%,-50%', licence: '-100%,-115%' }[name] ?? '6px,-50%'})`;
  }
  $('#north svg').style.transform = `rotate(${scene.bearing}deg)`;
  if (pickedAt) {
    const spot = scene.onScreen(pickedAt), tip = $('#tip');
    tip.hidden = !spot;
    if (spot) {
      const w = tip.offsetWidth, room = $('#scene').clientWidth;
      tip.style.transform = `translate(${Math.max(8, Math.min(room - w - 8, spot[0] - w / 2)).toFixed(1)}px,${Math.max(8, spot[1] - tip.offsetHeight - 10).toFixed(1)}px)`;
    }
  }
}
/** Sizes of whatever the person tapped. */
function picked(thing, where) {
  pickedAt = thing && thing.type !== 'board' ? where : null;
  $('#tip').hidden = !pickedAt;
  if (!pickedAt) return;
  const from = { satellite: 'Height from satellite images', map: 'Height from the map', floors: 'Height from its number of floors', guess: 'Height is an estimate' };
  $('#tip').innerHTML = String(thing.type === 'building'
    ? html`<p class="strong">${thing.name ?? 'Building'}</p><p>${thing.length.toFixed(0)} × ${thing.width.toFixed(0)} m, ${thing.height.toFixed(1)} m tall</p><p class="soft small">${from[thing.source]}</p>`
    : html`<p class="strong">${thing.name}${thing.built ? '' : ', being built'}</p><p>${thing.width.toFixed(1)} m wide, about ${thing.height.toFixed(1)} m up</p><p class="soft small">Height is an estimate</p>`);
}
function drawTools() {
  $('#views').innerHTML = String(html`${VIEWS.map(([id, words], i) => html`<button type="button" data-view="${id}" aria-pressed="${i === 0}">${words}</button>`)}`);
  for (const b of $$('[data-view]')) b.onclick = () => { scene.look(b.dataset.view); for (const o of $$('[data-view]')) o.setAttribute('aria-pressed', o === b); };
  $('#scene').addEventListener('pointerdown', () => { for (const o of $$('[data-view]')) o.setAttribute('aria-pressed', 'false'); }, true);
  $('#scene').addEventListener('wheel', () => { for (const o of $$('[data-view]')) o.setAttribute('aria-pressed', 'false'); }, { passive: true });
  $('#north').innerHTML = '<svg aria-hidden="true" width="30" height="30" viewBox="0 0 30 30"><path d="M15 3l5 12H10z" fill="#cf1020"/><path d="M15 27l5-12H10z" fill="#b9ab90"/></svg>';
  $('#closer').innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M11 4v14M4 11h14"/></svg>';
  $('#away').innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 11h14"/></svg>';
  $('.layers summary').innerHTML = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5"/></svg>';
  $('#north').onclick = () => scene.north(); $('#closer').onclick = () => scene.moveBy({ zoom: 0.7 }); $('#away').onclick = () => scene.moveBy({ zoom: 1.4 });
  $('#layers').innerHTML = String(html`${LAYERS.map(([id, words, on]) => html`<label><input type="checkbox" value="${id}" ${on ? raw('checked') : ''}>${words}</label>${id === 'speeds' && html`<div class="ramp"><i></i><span><span>Calm</span><span>Fast</span></span></div>`}`)}`);
  for (const c of $$('#layers input')) c.onchange = () => scene.show(c.value, c.checked);
  document.addEventListener('pointerdown', (e) => { const l = $('.layers'); if (l.open && !l.contains(e.target)) l.open = false; });
  $('#views').hidden = $('#tools').hidden = false;
}

/* ---------- Start ---------- */

function sorry(words, again = true) {
  $('#cover').innerHTML = String(html`${raw(icon('alert', 32))}<p style="max-width:34ch">${words}</p>${again && html`<button class="btn small" onclick="location.reload()">Try again</button>`}<a href="/corporation/">Back to the dashboard</a>`);
  side.replaceChildren();
}
async function begin() {
  let list;
  try {
    if (request) {
      [list, { board, street, tests, forecast }, wind] = await Promise.all([api('/permits'), api(`/permits/${encodeURIComponent(request)}/simulation`), api('/wind')]);
      list = list.filter((r) => r.state === 'new' || r.code === board.id).map((r) => ({ ...r, id: r.code }));
    } else list = await api('/boards');
    if (!list.length) { sorry('No boards are available. Open All boards to restore a deleted demo board.', false); return; }
    if (!request) {
      const id = wanted ?? (list.some(b => b.id === 'TEY 0142') ? 'TEY 0142' : list[0].id);
      [board, wind, forecast] = await Promise.all([api(`/boards/${encodeURIComponent(id)}`), api('/wind'),
        api(`/boards/${encodeURIComponent(id)}/forecast`).catch(() => ({ hours: [] }))]);
      street = await api(`/boards/${encodeURIComponent(id)}/street`);
    }
  } catch (e) { sorry(e.message); return; }
  const m = board.measured, c = board.certificate;
  const licensed = c && { width: c.width_m, height: c.height_m, gap: c.clear_m };
  const measured = m && { width: m.width_m.value, height: m.height_m.value, gap: m.clear_m.value };
  choices = { licensed, measured: Boolean(measured), example: !measured && !licensed, now: measured ?? licensed ?? { width: 6, height: 3, gap: 3 } };
  sample = Boolean(board.sample);
  original = {
    frame: board.structure?.frame ?? (choices.now.width > 9 ? 'truss' : 'twin'),
    facing: board.structure?.facing ?? street.facing,
    mass: board.structure?.mass_kg ?? 2000,
  };
  street.facing = original.facing;
  s.frame = original.frame;
  s.mass = original.mass;
  document.title = `${board.id}, street simulation`;
  await document.fonts.load('600 40px "Anek Latin"').catch(() => {}); // street names are drawn with it
  try {
    const { createScene } = await import('./scene.js');
    scene = createScene($('#scene'), { street, board, onPick: picked });
  } catch (e) {
    console.error(e);
    sorry('This browser cannot show 3D. Try a current version of Chrome, Edge, Firefox or Safari.', false);
    return;
  }
  window.sim = { scene, s, get run() { return run; }, get outcome() { return outcome; } }; // for tests
  s.when = inChennai(new Date());
  preset(tests.length ? tests.find(t => t.main).id : wind.mode === 'practice' ? wind.storm : peakHour() ? 'forecast' : 'vardah');
  try { loadProjection(); } catch (error) { sorry(error.message, false); return; }
  scene.setSize(sizeNow(), licensed, s.frame);
  drawSide(list);
  drawTools();
  update();
  askFlow();
  scene.look('overview', 0);
  scene.onFrame((dt) => { tick(dt); follow(); });
  scene.start();
  $('#cover').style.opacity = 0;
  setTimeout(() => { $('#cover').hidden = true; }, 300);
}
begin();
