import assert from 'node:assert/strict';
import test from 'node:test';
import { plan, underneath } from '../simulation/physics.js';
import { offlineReport, sheet } from '../shared/report.js';
import { report } from '../simulation/report.js';

function scenario(peak, intercept) {
  const size = { width: 10, height: 7, gap: 3 };
  const state = { peak, when: '2026-12-18T06:30', rain: 25, from: 180, strength: 80, frame: 'truss' };
  const street = {
    buildings: [], stops: [[0, 10, 'Far stop']],
    roads: [{ name: 'Far road', width: 2, p: [[-5, 9], [5, 9]] }],
  };
  const under = underneath(size, 0, street, state.frame);
  const result = { size, cert: { ...size, wind: 120 }, known: true, fails: 107.33, boost: 1,
    grip: 1, share: (peak / 107.33) ** 2, towards: 0, under };
  const run = plan({ ...state, facing: 0, size, fails: result.fails, intercept });
  const board = { id: 'Sample 101', street: '<script>alert(0)</script>', sample: true, notes: 'PRIVATE' };
  return report({ board, state, result, run, source: 'Custom', facing: 0, supports: 'Assumed',
    mass: 'Example', sizeSource: 'Measured', trafficCount: 4 });
}

test('standalone report preserves failure parameters, escapes map text and omits private notes', () => {
  const page = offlineReport(sheet(scenario(160)));
  for (const term of ['2026-12-18 06:30 IST', '25 mm', '160 km/h from 180°', '80%', 'Kinetic energy',
    'Far road', 'Far stop', 'Sample board', '&lt;script&gt;', 'first contact']) assert.ok(page.includes(term), term);
  assert.doesNotMatch(page, /<script|PRIVATE/);
});

test('no accident is reported on a standing run', () => {
  const page = offlineReport(sheet(scenario(40)));
  assert.match(page, /stayed upright/);
  assert.doesNotMatch(page, /Potential damage|Far stop|Kinetic energy|Far road/);
});

test('contact with a vehicle excludes stops and routes beyond the actual reach', () => {
  const early = () => ({ type: 'vehicle', kind: 'bus', road: 'Near road' });
  const page = offlineReport(sheet(scenario(160, early)));
  assert.match(page, /simulated bus/);
  assert.match(page, /Near road/);
  assert.doesNotMatch(page, /Far stop|Far road|Ground impact/);
});

test('a report survives being kept as JSON, and a planned board is named as one', () => {
  const kept = JSON.parse(JSON.stringify(scenario(160)));
  assert.equal(String(sheet(kept)), String(sheet(scenario(160))).replace(/Generated [^<]*/, String(sheet(kept)).match(/Generated [^<]*/)[0]));
  assert.equal(kept.stands, false);
  assert.match(String(sheet({ ...kept, planned: true })), /Test report for a planned board/);
});
