// Suggested limits for whole zones: the weather each one gets, and the sizes the law allows.
import { day, html, metres } from '/shared/app.js';
import { FRAMES } from '/shared/structure.js';

const WAYS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const kmh = (n) => html`<span class="num">${Math.round(n)} km/h</span>`;

export function areas(data, waiting) {
  const zones = [...data.zones].sort((a, b) => b.yearly_peak - a.yearly_peak);
  const asking = (z) => waiting.filter((r) => r.zone_name === z.name).length;
  const some = waiting.length > 0;
  return html`<div class="stack areas" style="--gap:28px">
    <section class="stack" style="--gap:12px"><h2>Wind and rain to test for</h2>
      <p class="soft">Windiest zone first. Use the test gust from the worst side when you simulate a new board.</p>
      <table class="in-areas"><thead><tr><th scope="col">Zone</th><th scope="col" class="right">Test gust</th><th scope="col" class="right c-year">Usual yearly peak</th>
        <th scope="col" class="c-top">Strongest since 2017</th><th scope="col" class="right c-rain">Heaviest rain in an hour</th>${some && html`<th scope="col" class="right c-asks">New requests</th>`}</tr></thead>
      <tbody>${zones.map((z) => html`<tr><td class="strong">${z.name}</td><td class="right strong">${kmh(z.test_gust)}</td><td class="right c-year">${kmh(z.yearly_peak)}</td>
        <td class="c-top">${kmh(z.strongest.gust)}<span class="sub">${day(z.strongest.on)}, from the ${WAYS[Math.round(z.strongest.from / 45) % 8]}</span></td>
        <td class="right c-rain"><span class="num">${Math.round(z.rain_hour.mm)} mm</span></td>${some && html`<td class="right c-asks"><span class="num">${asking(z)}</span></td>`}</tr>`)}</tbody></table></section>
    <section class="stack" style="--gap:12px"><h2>Board limits everywhere in Chennai</h2>
      <p class="soft">The road decides the size. The top may be at most ${data.top_m} m above the ground, and the structure should be designed for ${data.design_wind_kmh} km/h.</p>
      <table class="in-areas"><thead><tr><th scope="col">Road width</th><th scope="col">Largest board</th><th scope="col" class="right">Most gap below</th><th scope="col" class="c-year">Suggested supports</th><th scope="col" class="right c-rain">Likely mass</th></tr></thead>
      <tbody>${data.sizes.map((s) => html`<tr><td class="strong">${s.upto ? `Over ${s.over} and up to ${s.upto} m` : `Over ${s.over} m`}</td><td><span class="num">${s.width_m} × ${s.height_m} m</span></td>
        <td class="right"><span class="num">${metres(s.most_gap_m)}</span></td><td class="c-year">${FRAMES[s.frame]}</td><td class="right c-rain"><span class="num">${s.mass_kg.toLocaleString('en-IN')} kg</span></td></tr>`)}</tbody></table></section>
    <section class="stack small soft" style="--gap:8px"><h3 style="color:var(--ink)">Where these come from</h3>
      <p>Sizes and height are from the Tamil Nadu Urban Local Bodies Rules, 2023. The design wind is the basic wind speed for Chennai in IS 875 Part 3.</p>
      <p>${data.source} It is worked out on a grid, so it smooths out the sharpest gusts. That is why the test gust starts from the 125 km/h recorded in Cyclone Vardah and goes up for windier zones.</p>
      <p>Supports and mass are our own starting points. The structural engineer decides them.</p></section></div>`;
}
