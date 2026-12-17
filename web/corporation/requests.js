// Requests for a new board: what the officer sees in the list and the panel, and the three answers.
import { $, ANSWERS, APPLICANTS, api, busy, html, icon, metres, raw, rupees, size, stateIcon, stateTag, when } from '/shared/app.js';
import { drawing } from '/shared/drawing.js';
import { FRAMES } from '/shared/structure.js';

export const isRequest = (id) => /^N[A-Z0-9]{6}$/.test(id ?? '');
export const tag = (r) => stateTag(...ANSWERS[r.state]);
/** A waiting request in the shape the map draws. */
export const pin = (r) => ({ ...r, id: r.code, state: 'request', planned: true, certificate: { width_m: r.width_m, height_m: r.height_m, clear_m: r.clear_m } });

const ago = (iso) => { const t = when(iso); return t === 'Just now' ? 'just now' : /ago$/.test(t) ? t : `on ${t}`; };
const simulate = (r) => `/simulation/?request=${encodeURIComponent(r.code)}`;
const compass = (d) => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(d / 45) % 8];

export const COLUMNS = {
  street: { name: 'Street and zone', cell: (r) => html`${r.street ?? r.zone_name}<span class="sub">${r.zone_name}</span>` },
  applicant: { name: 'Applicant', cell: (r) => html`${r.name}<span class="sub">${APPLICANTS[r.applicant]}</span>` },
  size: { name: 'Planned size', cell: (r) => html`<span class="num">${size(r.width_m, r.height_m)}</span>` },
  state: { name: 'State', cell: (r) => html`${tag(r)}<span class="sub tuck">${r.name}</span>` },
  tests: { name: 'Simulations', right: true, cell: (r) => html`<span class="num${r.reports ? '' : ' soft'}">${r.reports || 'None yet'}</span>` },
  sent: { name: 'Sent', cell: (r) => html`<span class="num">${when(r.at)}</span>` },
};

/* The panel */

const CHECK = { ok: 'ok', warn: 'needs_technician', bad: 'breaks_rule' };
const line = (c) => html`<li class="rule">${raw(stateIcon(CHECK[c.state], 20))}<span class="strong">${c.title}</span>${c.detail && html`<span class="soft small">${c.detail}</span>`}</li>`;

export const summary = (r) => html`${tag(r)}
  <p class="why">${r.name} asks to put up a ${size(r.data.width_m, r.data.height_m)} board</p>
  ${Boolean(r.sample) && html`<p class="note">Sample request, made up to show how this works.</p>`}
  <p class="soft">${r.street ? `${r.street}, ` : ''}${r.zone_name}, ward ${r.ward}</p>
  ${r.note && html`<p class="quote">${r.note}</p>`}
  ${r.state === 'new' ? r.reports.some((s) => s.fits) && html`<a class="btn small" href="${simulate(r)}" data-key="simulate">${raw(icon('wind', 20))}Simulate again</a>`
    : r.board_id && html`<a class="btn small" href="#map/board-${encodeURIComponent(r.board_id)}" data-key="board">Open board ${r.board_id}</a>`}`;

export function plan(r) {
  const d = r.data, l = r.advice.limits;
  const shape = (x) => ({ w: x.width_m, h: x.height_m, gap: x.clear_m });
  const over = l && (d.width_m > l.width_m + 0.01 || d.height_m > l.height_m + 0.01);
  const row = (name, value) => html`<dt>${name}</dt><dd>${value}</dd>`;
  return html`<h3>The plan</h3>${drawing(shape(d), l && { w: l.width_m, h: l.height_m, gap: d.clear_m }, over, ['Planned', 'Most allowed'], d.frame)}
    <dl class="licence">${row('Gap below', metres(d.clear_m))}${row('Top above ground', metres(d.clear_m + d.height_m))}
    ${row('Supports', FRAMES[d.frame])}${row('Faces', `${d.facing}° ${compass(d.facing)}`)}${row('Total mass', `${d.mass_kg.toLocaleString('en-IN')} kg`)}
    ${row('Designed for', `${d.design_wind_kmh} km/h`)}${row('Road width', metres(d.road_width_m))}</dl>`;
}

export function checks(r) {
  const order = ['bad', 'warn', 'ok'];
  const list = [...r.advice.checks].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const near = r.advice.near;
  return html`<h3>Rules and first checks</h3><ul class="list">${list.map(line)}</ul>
    ${!r.advice.street_known && html`<p class="note small">The map of this street could not be fetched, so roads and buildings were not checked.</p>`}
    <p class="soft small">${near.length ? `Other boards within 150 m: ${near.map((n) => `${n.id} at ${n.distance_m} m`).join(', ')}.` : 'No other board within 150 m.'}</p>`;
}

export function tests(r) {
  if (r.state !== 'new') return '';
  const z = r.advice.climate;
  return html`<h3>Suggested tests for ${r.zone_name}</h3>
    <table class="sizes"><thead><tr><td></td><th scope="col">Gust</th><th scope="col">Wind from</th><th scope="col">Rain</th></tr></thead>
    <tbody>${r.advice.tests.map((t) => html`<tr><th scope="row">${t.name}</th><td><span class="num">${Math.round(t.gust)} km/h</span></td>
      <td>${t.from === null ? 'Worst side' : `${t.from}° ${compass(t.from)}`}</td><td><span class="num">${Math.round(t.rain)} mm</span></td></tr>`)}</tbody></table>
    <p class="soft small">${r.advice.tests[0].why} This zone's strongest gust since 2017 was ${Math.round(z.strongest.gust)} km/h, in the Open Meteo weather record. The simulation opens with these ready to pick.</p>`;
}

export function reports(r) {
  if (!r.reports.length) return html`<h3>Simulation reports</h3><p class="soft">None yet. Run a simulation, then choose "Attach to request".</p>`;
  return html`<h3>Simulation reports</h3><ul class="list">${r.reports.map((s, i) => html`<li class="rule">${raw(stateIcon(s.data.stands ? 'ok' : 'wind_risk', 20))}
    <span class="strong">${s.data.stands ? 'It stood' : 'It fell'} at ${Math.round(s.data.gust)} km/h</span>
    <span class="soft small">${s.data.headline}. ${Math.round(s.data.load * 100)}% of its limit. ${s.fits ? '' : `Tested at ${size(s.data.width_m, s.data.height_m)}, not the current plan. `}Attached ${ago(s.at)}.</span>
    <span><button class="btn plain" style="margin-left:-12px" type="button" data-sheet="${i}" data-key="sheet ${s.id}">Read report</button></span></li>`)}</ul>`;
}

export const applicant = (r) => html`<h3>Applicant</h3><dl class="licence">
  <dt>${APPLICANTS[r.data.applicant]}</dt><dd>${r.name}</dd><dt>Contact</dt><dd>${r.contact}</dd>
  <dt>Yearly fee</dt><dd>${rupees(r.advice.fee_rs)}</dd><dt>Site</dt><dd>${{ private_land: 'Private land', public_land: 'Public land', footpath: 'Footpath', median: 'Median or island' }[r.data.site]}</dd></dl>
  ${r.data.purpose && html`<p class="quote">${r.data.purpose}</p>`}`;

export const past = (r) => html`<h3>History</h3><ol class="list past end">${r.log.map((l, i) => html`<li class="${i === 0 ? 'new' : ''}">${l.text}<span class="sub soft small" style="display:block">${ago(l.at)}</span></li>`)}</ol>`;

export const acts = (r) => r.state !== 'new' ? '' : r.reports.some((s) => s.fits)
  ? html`<button class="btn main" type="button" data-answer="grant" data-key="grant">Grant permission</button>
    <div class="row"><button class="btn small" type="button" data-answer="ask_changes" data-key="change">Ask for changes</button>
      <button class="btn small" type="button" data-answer="refuse" data-key="refuse">Refuse</button></div>`
  : html`<a class="btn main" href="${simulate(r)}" data-key="simulate first">${raw(icon('wind', 20))}Simulate before granting</a>
    <div class="row"><button class="btn small" type="button" data-answer="ask_changes" data-key="change">Ask for changes</button>
      <button class="btn small" type="button" data-answer="refuse" data-key="refuse">Refuse</button></div>`;

const WORDS = {
  grant: ['Grant permission', 'Granting', 'The board goes into the register as licensed, and the applicant gets this answer with the simulation reports.'],
  ask_changes: ['Ask for changes', 'Sending', 'The applicant can change the plan and send it again with the same code.'],
  refuse: ['Refuse permission', 'Sending', 'The request closes. The applicant can read your reason and the simulation reports.'],
};

/** A plain starting point for the note, taken from what the checks and the simulation found. */
function draft(r, action) {
  if (action === 'grant') return '';
  const bad = r.advice.checks.filter((c) => c.state === 'bad').map((c) => (/cyclone gust/.test(c.title) ? `${c.title}.` : `${c.title}. ${c.detail}`.replace(/([^.])$/, '$1.')));
  if (r.reports.some((s) => s.fits && !s.data.stands)) {
    const s = r.reports.find((x) => x.fits && !x.data.stands).data;
    bad.push(`The board fell in a simulated ${Math.round(s.gust)} km/h gust.`);
  }
  return bad.join('\n');
}

export function ask(box, r, action, done) {
  const [title, doing, says] = WORDS[action];
  const must = action !== 'grant' || r.objections.length > 0;
  box.innerHTML = html`<form>
    <h2 id="ask-title">${title}</h2><p>${says}</p>
    ${action === 'grant' && r.objections.length > 0 && html`<div class="note"><p class="strong">Think twice before granting this</p><ul style="margin:6px 0 0;padding-left:20px">${r.objections.map((o) => html`<li>${o}</li>`)}</ul></div>`}
    ${action === 'grant' && html`<label class="choice"><input type="checkbox" id="papers" required><span>I have checked the stability certificate and the land owner's letter</span></label>`}
    <div class="field"><label for="note">${action === 'grant' ? (must ? 'Why do you allow this?' : 'Conditions') : 'What should they know?'} ${!must && html`<span class="soft" style="font-weight:400">(optional)</span>`}</label>
      <p class="hint" id="note-hint">The applicant can read this.</p>
      <textarea id="note" maxlength="1000" aria-describedby="note-hint" ${must && 'required'}>${draft(r, action)}</textarea></div>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn main" type="submit">${title}</button><button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
  box.showModal();
  $('textarea', box).focus();
  $('form', box).onsubmit = async (event) => {
    event.preventDefault();
    const wrong = $('.error', box);
    wrong.textContent = '';
    await busy($('[type=submit]', box), doing, async () => {
      try {
        const after = await api(`/permits/${r.code}/answer`, { body: { action, note: $('#note').value.trim(), papers_checked: Boolean($('#papers')?.checked) } });
        box.close();
        done(after);
      } catch (e) { wrong.textContent = e.message; }
    });
  };
}
