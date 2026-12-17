import { html } from '../shared/app.js';
import { FRAMES } from '../shared/structure.js';
import { AIR_DENSITY, DRAG } from './physics.js';

const n = x => x.toFixed(1);
const pct = x => `${Math.round(x * 100)}%`;
const dimensions = a => `${a.width} × ${a.height} m, ${a.gap} m clearance`;
const stamp = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const rows = data => html`<dl>${data.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

function consequences(hit, under, rain) {
  const hazards = [];
  if (!hit) return hazards;
  const { roads, stops } = under.exposure(hit.reach);
  if (hit.type === 'vehicle') {
    hazards.push(`A simulated ${hit.kind} intersects the structure${hit.road ? ` on ${hit.road}` : ''}. Body or glazing damage and a secondary collision are possible.`);
  } else if (hit.type === 'building') {
    hazards.push(`Contact with ${hit.building.name || 'a mapped building'} about ${n(hit.z)} m above ground. Possible damage to the facade or roof edge and falling debris below.`);
  } else {
    hazards.push('Ground impact could damage the frame and nearby surface. Loose panels and debris could strike anyone in the path.');
  }
  if (roads.length) {
    const routes = roads.map(({ road, depth }) => `${road.name || road.kind || 'Unnamed route'} (about ${n(depth)} m)`);
    hazards.push(`Possible obstruction near ${routes.join(', ')}. Distances follow the projected fall path and do not measure lane closure.`);
  }
  if (stops.length) hazards.push(`Bus stops within 2 m of the projected path may expose waiting passengers. Check ${stops.map(s => s[2] || 'the mapped stop').join(', ')}.`);
  if (rain > 0 && roads.length) hazards.push('Rain may reduce visibility near the obstruction. The model does not calculate braking distances.');
  return hazards;
}

// The report contains only the scenario and its computed result. No photos, names of inspectors or private notes.
export function report({ board, state, result, run, source, facing, supports, mass, sizeSource, trafficCount }) {
  const { impact: hit, brokeAt, landedAt, rigid } = run;
  const { cert, known, size, fails, share, boost, grip, towards, under } = result;
  const broke = brokeAt !== null;
  const threshold = broke ? run.at(brokeAt) : null;
  const hazards = consequences(hit, under, state.rain);
  const headline = hit ? `First contact with ${hit.type === 'vehicle' ? `a simulated ${hit.kind}` : hit.type === 'ground' ? 'the ground' : 'a mapped building'}`
    : broke ? 'Base failure with no contact in the replay' : 'The board stayed upright';
  const summary = hit ? `${n(hit.energy)} kJ before contact · ${n(hit.reach)} m reach`
    : broke ? 'Contact unresolved' : `${pct(share)} of the modeled limit at peak`;
  const stats = broke ? [
    ['Base failure', `${n(threshold.wind)} km/h`],
    ['Tip speed', hit ? `${n(hit.tipSpeed)} m/s` : 'Unknown'],
    ['Kinetic energy', hit ? `${n(hit.energy)} kJ` : 'Unknown'],
  ] : [['Peak gust', `${state.peak} km/h`], ['Peak load', pct(share)], ['Failure estimate', `${n(fails)} km/h`]];
  const rating = `${cert.wind} km/h at ${dimensions(cert)}`;
  const content = html`<article class="sheet">
    <header><b>Chennai · Simulation only</b><span>${state.when.replace('T', ' ')} IST</span></header>
    <h1>Potential accident report</h1>
    <p>${board.id} · ${board.street || board.zone_name} · ${board.lat}, ${board.lon}</p>
    <p class="caution">${board.sample ? 'Sample board and records. Presence on site is unverified.' : 'Site details require verification.'} This is a hypothetical scenario for inspection planning.</p>
    <h2>${headline}</h2>
    <div class="stats">${stats.map(([k, v]) => html`<div>${k}<strong>${v}</strong></div>`)}</div>
    ${broke ? html`<p>At ${brokeAt.toFixed(2)} s the load reached ${pct(threshold.load)} of the base limit.
      The street adjusted gust was ${n(threshold.wind * boost)} km/h. The board fell towards ${towards}°.
      ${hit && html`At ${landedAt.toFixed(2)} s the tip reached ${n(hit.reach)} m horizontally at ${n(hit.tilt * 180 / Math.PI)}° from vertical. The model ends at first contact.`}</p>`
    : html`<p>The gust stayed below the modeled limit. No fall or impact was recorded. This result cannot certify safety.</p>`}
    ${hazards.length > 0 && html`<h2>Potential damage and exposure</h2><ul>${hazards.map(h => html`<li>${h}</li>`)}</ul>`}
    <div class="inputs">
      <section><h2>Weather and load</h2>${rows([
        ['Source', source],
        ['Projected gust', `${state.peak} km/h from ${state.from}°`],
        ['Rain in one hour', state.rain == null ? 'Unknown' : `${state.rain} mm`],
        ['Street speed factor', `${boost.toFixed(3)} × at ${Math.round(state.from / 5) * 5 % 360}°`],
        ['Angle load factor', pct(grip)],
        ['Failure estimate', `${n(fails)} km/h`],
        ['Peak if upright', pct(share)],
      ])}</section>
      <section><h2>Board and supports</h2>${rows([
        ['Face and gap', `${dimensions(size)} · ${sizeSource}`],
        ['Supports', `${FRAMES[state.frame]} facing ${facing}° · ${supports}`],
        ['Total mass', `${rigid.mass} kg · ${mass}`],
        ['Panel mass share', `${pct(rigid.fraction)} assumed`],
        [known ? 'Certificate basis' : 'Assumed rating', rating],
        ['Base strength left', `${state.strength}%`],
      ])}</section>
    </div>
    <footer>
      <p>Replay seconds describe a compressed gust. Base load scales with face area, centre height and wind speed squared. Shelter is ignored. Rain does not weaken the base in this model.</p>
      <p>After failure the board rotates about its base under gravity and drag (air density ${AIR_DENSITY} kg/m³, drag coefficient ${DRAG}). Energy describes motion before contact. Actual damage, injury, repair cost and subsequent motion cannot be inferred.</p>
      <p>${trafficCount} synthetic vehicles. Sampled walls, posts and vehicle boxes omit structural deformation, flyover collisions, people and debris paths. Map © OpenStreetMap contributors. Heights include Google Open Buildings estimates.</p>
      <p>Generated ${stamp(new Date())} IST · Street simulation</p>
    </footer>
  </article>`;
  return { headline, summary, content };
}

// Shared layout for the native dialog, its print view and the offline, script free download.
export const printStyle = `
.sheet{font:15px/1.4 system-ui,sans-serif;color:#262019;background:#fffdf7;padding:24px;overflow-wrap:anywhere}
.sheet header{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;border-bottom:3px solid #ee682c;padding-bottom:10px}
.sheet h1{font:bold 28px/1.2 system-ui,sans-serif;margin:14px 0 4px}
.sheet h2{font:bold 19px/1.3 system-ui,sans-serif;margin:18px 0 8px}
.sheet p,.sheet ul,.sheet dl{margin:6px 0}
.sheet .caution,.sheet .stats{padding:12px;background:#f6ead7;border-radius:10px}
.sheet .stats,.sheet .inputs{display:grid;gap:14px;grid-template-columns:repeat(3,1fr)}
.sheet .stats strong{display:block;font-size:20px}
.sheet .inputs{grid-template-columns:1fr 1fr;gap:24px}
.sheet dl div{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid #ded5c5}
.sheet dt{min-width:35%;color:#635545}
.sheet dd{margin:0;text-align:right;font-weight:600}
.sheet ul{padding-left:18px}
.sheet footer{margin-top:18px;padding-top:6px;border-top:1px solid #a58b6c;color:#514538;font-size:13px}
@media screen and (max-width:650px){.sheet{padding:14px;font-size:14px}.sheet .inputs,.sheet .stats{grid-template-columns:1fr;gap:4px}.sheet .stats strong{font-size:16px;float:right}}
@page{size:A4;margin:13mm}
@media print{
body,html{margin:0!important;overflow:visible!important;height:auto!important;background:white!important}
body:has(#report[open])>:not(#report),#report nav{display:none!important}
#report[open]{position:static;display:block;margin:0;padding:0;max-height:none;max-width:none;width:100%;overflow:visible;border:0;box-shadow:none}
#report::backdrop{background:none}
.sheet{background:white;padding:0;font-size:10pt;line-height:1.25}
.sheet h1{font-size:19pt}.sheet h2{font-size:13pt;margin-top:10px}
.sheet footer{font-size:8pt;break-inside:avoid}.sheet .stats{border:1px solid #b2ada6}
.sheet dl div{padding:4px 0;break-inside:avoid}.sheet li{break-inside:avoid}
}`;

export function offlineReport(content) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Potential accident report</title><style>body{max-width:860px;margin:auto}${printStyle}</style></head><body>${content}</body></html>`;
}
