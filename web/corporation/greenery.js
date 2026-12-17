// What satellites show around a board: before, after, and the years between.
import { $, api, busy, day, html, raw } from '/shared/app.js';

const SIDE = 61;
// From bare ground to thick leaves.
const RAMP = [[0, [236, 226, 205]], [0.15, [222, 214, 176]], [0.3, [176, 189, 120]], [0.5, [104, 138, 58]], [0.8, [48, 82, 18]]];

const month = (iso) => new Date(iso).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const area = (m2) => `${m2.toLocaleString('en-IN')} square metres`;

function color(v) {
  const i = Math.max(1, RAMP.findIndex(([at]) => v <= at));
  const [[a, from], [b, to]] = v >= 0.8 ? [RAMP.at(-2), RAMP.at(-1)] : [RAMP[i - 1], RAMP[i]];
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return from.map((c, k) => c + (to[k] - c) * t);
}

const drawn = new Map();
function picture(packed) {
  if (!drawn.has(packed)) {
    const canvas = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE });
    const ink = canvas.getContext('2d');
    const dots = ink.createImageData(SIDE, SIDE);
    [...atob(packed)].forEach((c, i) => {
      const n = c.charCodeAt(0);
      dots.data.set(n ? [...color((n - 1) / 250 - 0.1), 255] : [216, 202, 175, 255], i * 4);
    });
    ink.putImageData(dots, 0, 0);
    drawn.set(packed, canvas.toDataURL());
  }
  return drawn.get(packed);
}

/** The outer edges of the patch, as one path on the 61 by 61 grid. */
export function outline(points) {
  const has = new Set(points.map(([y, x]) => `${y},${x}`));
  return points.map(([y, x]) => [
    !has.has(`${y - 1},${x}`) && `M${x} ${y}h1`, !has.has(`${y + 1},${x}`) && `M${x} ${y + 1}h1`,
    !has.has(`${y},${x - 1}`) && `M${x} ${y}v1`, !has.has(`${y},${x + 1}`) && `M${x + 1} ${y}v1`,
  ].filter(Boolean).join('')).join('');
}

/** The patch on the ground, for the city map. */
export function patchOnMap(g) {
  if (!g?.loss) return [];
  const [w, s, e, n] = g.box;
  const at = (x, y) => [w + (e - w) * x / SIDE, n - (n - s) * y / SIDE];
  const has = new Set(g.loss.points.map(([y, x]) => `${y},${x}`));
  const shapes = g.loss.points.map(([y, x]) => [[at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x, y)]]);
  const edges = g.loss.points.flatMap(([y, x]) => [
    !has.has(`${y - 1},${x}`) && [at(x, y), at(x + 1, y)], !has.has(`${y + 1},${x}`) && [at(x, y + 1), at(x + 1, y + 1)],
    !has.has(`${y},${x - 1}`) && [at(x, y), at(x, y + 1)], !has.has(`${y},${x + 1}`) && [at(x + 1, y), at(x + 1, y + 1)],
  ].filter(Boolean));
  return [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: shapes } },
    { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: edges } }];
}

const view = (p, g, words) => html`<figure><div class="from-space">
  <img src="${picture(p.green)}" alt="${words}, ${month(p.from)} to ${month(p.to)}">
  <svg viewBox="0 0 ${SIDE} ${SIDE}" aria-hidden="true">${g.loss && raw(`<path class="halo" d="${outline(g.loss.points)}"/><path d="${outline(g.loss.points)}"/>`)}<rect x="28.9" y="28.9" width="3.2" height="3.2" rx=".7"/></svg></div>
  <figcaption>${words}<span>${month(p.from)} to ${month(p.to)}</span></figcaption></figure>`;

function chart(g) {
  const years = g.line.map((l) => +l.to.slice(0, 4));
  const all = g.line.flatMap((l) => [l.here, l.around]);
  const [low, high] = [Math.min(...all, 0) - 0.04, Math.max(...all) + 0.05];
  const X = (i) => 12 + i * (296 / Math.max(1, g.line.length - 1));
  const Y = (v) => 96 - (v - low) / (high - low) * 84;
  const path = (k) => g.line.map((l, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(l[k]).toFixed(1)}`).join('');
  const last = g.line.at(-1);
  return html`<div class="years"><svg viewBox="0 0 320 120" role="img" aria-label="${g.loss ? 'Greenery of the patch fell and stayed low, while the streets around it stayed level' : 'Greenery near the board and around it, year by year'}">
    ${raw(`<path class="around" d="${path('around')}"/><path class="here" d="${path('here')}"/>${g.line.map((l, i) => `<circle class="here" cx="${X(i).toFixed(1)}" cy="${Y(l.here).toFixed(1)}" r="3"/>`).join('')}
      ${g.line.map((l, i) => (i % 2 === 0 || g.line.length < 6 ? `<text x="${X(i).toFixed(1)}" y="116" text-anchor="${i === 0 ? 'start' : i === g.line.length - 1 ? 'end' : 'middle'}">${years[i]}</text>` : '')).join('')}`)}</svg>
    <p class="small key-line"><span class="here">${g.loss ? 'The patch' : 'Near the board'}</span><span class="around">Streets around it</span></p></div>`;
}

export function fromSpace(b, g) {
  if (!g) return '';
  const head = html`<h3>Greenery from space</h3>`;
  const about = html`<p class="soft small">Free Sentinel 2 images, checked about once a month. They show clearings of about 1,000 square metres, or ten large trees, and never one small tree.</p>`;
  if (g.state === 'waiting') return html`${head}<p class="soft">No images yet. The app collects them slowly in the background when there is internet.${g.problem && ` ${g.problem}.`}</p>`;
  if (!g.loss) {
    return html`${head}<p><span class="strong">No clearing seen</span> within 100 m since ${month(g.since)}.</p>
      <details data-name="space"><summary data-key="fold space">See the pictures</summary><div class="stack" style="--gap:12px">
      <div class="evidence">${view(g.pictures[0], g, 'Then')}${view(g.pictures[1], g, 'Now')}</div>${chart(g)}${about}</div></details>`;
  }
  const l = g.loss;
  return html`${head}
    <p class="why">${g.state === 'early' ? 'A green patch may be gone' : 'A green patch is gone'}</p>
    <p>About ${area(l.area_m2)}, ${l.away_m} m from the board. It was green on ${day(l.after)} and bare by ${day(l.before)}.
      ${g.state === 'early' ? 'This is only in the newest images, so it may still change.' : 'It has not grown back. The streets around it stayed the same.'}</p>
    <div class="evidence">${view(g.pictures[0], g, 'Before')}${view(g.pictures[1], g, 'After')}</div>
    ${chart(g)}
    ${g.reason ? html`<div class="note"><p class="strong">Explained by an officer</p><p>${g.reason.note}</p></div>`
      : html`<p>This is a hint. It does not say who cleared it, or whether they were allowed to.</p>
        <div class="row">${!b.job && html`<button class="btn small" type="button" data-act="send_technician" data-key="space photo" data-note="Photograph the trees near this board. Satellite images show a green patch disappeared ${l.away_m} m away.">Ask for a photo</button>`}
        <button class="btn small" type="button" data-green-reason data-key="space reason">Record the reason</button></div>`}
    ${about}${Boolean(b.sample) && html`<p class="soft small">The images are real. The board is a sample.</p>`}`;
}

export function askReason(dialog, b, saved) {
  dialog.innerHTML = html`<form><h2 id="ask-title">What explains the missing greenery?</h2>
    <p>For example lawful public works, a storm, or a Green Committee permit number.</p>
    <div class="field"><label for="note">Reason</label><textarea id="note" minlength="3" maxlength="500" required></textarea></div>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn main" type="submit">Save the reason</button><button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
  dialog.showModal();
  $('#note', dialog).focus();
  $('form', dialog).onsubmit = (event) => {
    event.preventDefault();
    busy($('[type=submit]', dialog), 'Saving', async () => {
      try {
        const after = await api(`/boards/${encodeURIComponent(b.id)}/greenery/reason`, { body: { note: $('#note', dialog).value.trim() } });
        dialog.close();
        saved(after);
      } catch (e) { $('.error', dialog).textContent = e.message; }
    });
  };
}
