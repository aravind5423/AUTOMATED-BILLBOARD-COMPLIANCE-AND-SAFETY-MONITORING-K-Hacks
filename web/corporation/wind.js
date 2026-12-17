// Wind in words and pictures: the alert banner, the wind card and the practice dialog.
import { html, icon, raw, when } from '/shared/app.js';

const IST = 'Asia/Kolkata'; // the wind blows in Chennai, wherever the screen is
const GLUE = '\u00a0'; // keeps a number and its unit on one line
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const date = (time) => new Date(time).toLocaleDateString('en-CA', { timeZone: IST });

export const hourOf = (iso) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', hour12: true }).toLowerCase().replace(/\s/, GLUE);
export function dayOf(iso) {
  const ahead = Math.round((new Date(date(iso)) - new Date(date(Date.now()))) / 86400000);
  return ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : `on ${new Date(iso).toLocaleDateString('en-IN', { timeZone: IST, weekday: 'long' })}`;
}
/** "4 pm today", or "now" in the hour it happens. */
export const momentOf = (iso) => (new Date(iso) <= Date.now() ? 'now' : `${hourOf(iso)} ${dayOf(iso)}`);

const WAYS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const from = (degrees) => (degrees === null || degrees === undefined ? '' : `from the ${WAYS[Math.round(degrees / 45) % 8]}`);

const risky = (w) => `${many(w.at_risk, 'board')} at risk`;
const gusts = (w) => {
  const moment = momentOf(w.peak.at);
  return `Gusts up to ${w.peak.gust.toFixed(0)}${GLUE}km/h ${moment === 'now' ? '' : 'at '}${moment}.`;
};

/** One sentence for people who listen to the page. */
export const spoken = (w) => `${w.mode === 'practice' ? `Practice: ${w.name}.` : 'Wind alert.'} ${gusts(w)} ${risky(w)}.`;

export function banner(w) {
  const practice = w?.mode === 'practice';
  if (!w || (!practice && !w.at_risk)) return '';
  return html`${raw(icon('wind', 26))}
    <p><strong>${practice ? `Practice: ${w.name}` : 'Wind alert'}.</strong> ${gusts(w)} <strong class="count">${w.at_risk ? `${risky(w)}.` : 'No board is expected to be at risk.'}</strong></p>
    <div class="row">${w.at_risk > 0 && html`<button class="btn small" type="button" data-show data-key="show">Show them</button>`}
    ${practice && html`<button class="btn small" type="button" data-end data-key="end">End practice</button>`}</div>`;
}

/** The coming gusts, one bar an hour, with the peak named. */
function chart(w) {
  const [W, H, TOP, FOOT] = [268, 104, 22, 22];
  const hours = w.hours;
  const tall = Math.max(w.peak.gust, 40);
  const step = W / hours.length;
  const base = H - FOOT;
  const y = (gust) => base - gust / tall * (base - TOP);
  const top = hours.findIndex((h) => h.at === w.peak.at);
  const bars = hours.map((h, i) => html`<rect x="${(i * step + step * 0.12).toFixed(2)}" y="${y(h.gust).toFixed(1)}" width="${(step * 0.76).toFixed(2)}" height="${(base - y(h.gust)).toFixed(1)}" rx="${Math.min(step * 0.25, 2).toFixed(1)}"${raw(i === top ? ' class="peak"' : '')}/>`);
  // Name each new day, or the first and last hour when it is all on one day.
  const days = hours.map((h, i) => ({ x: i * step, at: h.at })).filter((d, i) => i && date(d.at) !== date(hours[i - 1].at));
  const dayName = (iso) => new Date(iso).toLocaleDateString('en-IN', { timeZone: IST, weekday: 'short' });
  const short = hours.length < 24;
  const label = (x, words, anchor = 'start') => html`<text x="${x.toFixed(1)}" y="${H - 5}" text-anchor="${anchor}">${words}</text>`;
  const middle = (top + 0.5) * step;
  return html`<svg class="gusts${w.at_risk ? ' risk' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gusts for the next ${hours.length} hours. The strongest is ${w.peak.gust.toFixed(0)} km/h, ${momentOf(w.peak.at)}">
    ${!short && days.map((d) => html`<path d="M${d.x.toFixed(1)} ${TOP}V${H}" class="day"/>`)}${bars}<path d="M0 ${base + 0.5}H${W}" class="ground"/>
    <text class="top" x="${Math.max(14, Math.min(W - 14, middle)).toFixed(1)}" y="${(y(w.peak.gust) - 6).toFixed(1)}" text-anchor="middle">${w.peak.gust.toFixed(0)}</text>
    ${short ? [label(0, 'Now'), label(W, hourOf(hours.at(-1).at), 'end')]
    : [(days[0]?.x ?? W) > 44 && label(0, 'Today'), days.map((d) => W - d.x > 30 && label(d.x + 5, dayName(d.at)))]}
  </svg>`;
}

export function card(w, { open, problem }) {
  const practise = html`<button class="btn small" type="button" data-practise data-key="practise">${w?.mode === 'practice' ? 'Try another storm' : 'Practise a storm'}</button>`;
  if (!w) {
    return problem ? html`<div class="wind-in"><h2>Wind</h2><p>We could not read the wind. ${problem}</p></div>`
      : html`<div class="wind-in"><p class="sr">Loading the wind</p><div class="bone" style="--h:44px"></div></div>`;
  }
  if (w.mode === 'none') {
    return html`<div class="wind-in"><h2>${raw(icon('offline', 20))}No forecast</h2>
      <p>The wind forecast could not be fetched, so boards are not being checked against wind. We keep trying.</p>${practise}</div>`;
  }
  const practice = w.mode === 'practice';
  const updated = w.updated_at && when(w.updated_at);
  const watch = w.watch > 0 && `${w.watch} to watch`;
  return html`<button class="wind-head" type="button" data-wind aria-expanded="${open ? 'true' : 'false'}" data-key="wind" aria-label="${open ? 'Show less about the wind' : 'Show more about the wind'}">
      <span><span class="num">${w.now.gust.toFixed(0)}</span> km/h<small>${practice ? 'Practice wind now' : 'Gusts now'}</small></span>
      <span class="${w.at_risk ? 'high' : ''}"><span class="num">${w.peak.gust.toFixed(0)}</span> km/h<small>Peak ${momentOf(w.peak.at)}</small></span>${raw(icon('next', 20))}</button>
    ${open && html`<div class="wind-in">
      ${chart(w)}
      <p>${[w.at_risk > 0 && risky(w), watch].filter(Boolean).join(', ') || 'No board is expected to be at risk'}.${
        from(w.now.from) && ` The wind is ${from(w.now.from)}.`}</p>
      ${practise}
      <p class="soft small">${practice ? 'Made up wind, for practice only. It ends by itself after 30 minutes.'
      : html`Forecast by <a href="https://open-meteo.com" target="_blank" rel="noopener">Open Meteo</a>${updated && `, ${updated === 'Just now' ? 'just now' : updated}`}.${w.problem && ' The last update failed.'}`}</p></div>`}`;
}

export const storms = (w) => html`<form novalidate>
  <h2 id="ask-title">Practise a storm</h2>
  <p>See which boards a storm would put at risk. Everyone using this dashboard will see the practice until you end it.</p>
  <fieldset class="field"><legend class="sr">Choose a storm</legend>${w.storms.map((s, i) => html`
    <label class="choice"><input type="radio" name="storm" value="${s.id}"${raw(i === 1 ? ' checked' : '')}>
      <span class="grow"><b>${s.name}</b><span class="soft small">${s.about}</span></span><span class="num strong">${s.gust} km/h</span></label>`)}</fieldset>
  <p class="error" role="alert"></p>
  <div class="row"><button class="btn main" type="submit">Start practice</button><button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
