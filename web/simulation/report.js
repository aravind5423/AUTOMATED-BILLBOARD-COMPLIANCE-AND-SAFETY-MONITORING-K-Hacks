import { FRAMES } from '../shared/structure.js';
import { AIR_DENSITY, DRAG } from './physics.js';

const n = x => x.toFixed(1);
const pct = x => `${Math.round(x * 100)}%`;
const dimensions = a => `${a.width} × ${a.height} m, ${a.gap} m clearance`;
const stamp = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const rows = data => data.filter(Boolean).map(([name, value]) => ({ name, value: String(value) }));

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

// The result is plain data that shared/report.js lays out, so a page or the server can keep it.
// It contains only the scenario and its computed result. No photos, names of inspectors or private notes.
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
  const when = `${state.when.replace('T', ' ')} IST`;
  return {
    headline, summary, when, planned: Boolean(board.planned), sample: Boolean(board.sample),
    gust: state.peak, load: share, stands: !broke, width_m: size.width, height_m: size.height, clear_m: size.gap,
    intro: `${board.id} · ${board.street || board.zone_name} · ${board.lat}, ${board.lon}`,
    stats: rows(stats),
    story: broke ? [`At ${brokeAt.toFixed(2)} s the load reached ${pct(threshold.load)} of the base limit. The street adjusted gust was ${n(threshold.wind * boost)} km/h. The board fell towards ${towards}°.${
      hit ? ` At ${landedAt.toFixed(2)} s the tip reached ${n(hit.reach)} m horizontally at ${n(hit.tilt * 180 / Math.PI)}° from vertical. The model ends at first contact.` : ''}`]
      : ['The gust stayed below the modeled limit. No fall or impact was recorded. This result cannot certify safety.'],
    hazards,
    weather: rows([
      ['Source', source],
      ['Projected gust', `${state.peak} km/h from ${state.from}°`],
      ['Rain in one hour', state.rain == null ? 'Unknown' : `${state.rain} mm`],
      ['Street speed factor', `${boost.toFixed(3)} × at ${Math.round(state.from / 5) * 5 % 360}°`],
      ['Angle load factor', pct(grip)],
      ['Failure estimate', `${n(fails)} km/h`],
      ['Peak if upright', pct(share)],
    ]),
    board: rows([
      ['Face and gap', `${dimensions(size)} · ${sizeSource}`],
      ['Supports', `${FRAMES[state.frame]} facing ${facing}° · ${supports}`],
      ['Total mass', `${rigid.mass} kg · ${mass}`],
      ['Panel mass share', `${pct(rigid.fraction)} assumed`],
      [board.planned ? 'Designed for' : known ? 'Certificate basis' : 'Assumed rating', rating],
      ['Base strength left', `${state.strength}%`],
    ]),
    notes: [
      'Replay seconds describe a compressed gust. Base load scales with face area, centre height and wind speed squared. Shelter is ignored. Rain does not weaken the base in this model.',
      `After failure the board rotates about its base under gravity and drag (air density ${AIR_DENSITY} kg/m³, drag coefficient ${DRAG}). Energy describes motion before contact. Actual damage, injury, repair cost and subsequent motion cannot be inferred.`,
      `${trafficCount} synthetic vehicles. Sampled walls, posts and vehicle boxes omit structural deformation, flyover collisions, people and debris paths. Map © OpenStreetMap contributors. Heights include Google Open Buildings estimates.`,
      `Generated ${stamp(new Date())} IST · Street simulation`,
    ],
  };
}
