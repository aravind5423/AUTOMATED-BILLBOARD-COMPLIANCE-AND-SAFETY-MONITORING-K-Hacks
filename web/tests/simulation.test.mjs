// Run with: node --test web/tests/*.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { atBoard, openWind, solve, windAt } from '../simulation/flow.js';
import { failureWind, fallsTowards, load, plan, push, underneath } from '../simulation/physics.js';

const BLOCK = [{ p: [[-10, -10], [10, -10], [10, 10], [-10, 10]], h: 20 }];
const along = (f, x, y, z) => windAt(f, x, y, z)[0] / openWind(z);
const streets = new URL('../../backend/hoarding/data/streets/', import.meta.url);
const street = (name) => JSON.parse(readFileSync(new URL(name, streets)));
const CERT = { width: 12, height: 6, gap: 3, wind: 180 };

test('open ground leaves the wind alone', () => {
  assert.ok(Math.abs(atBoard(solve([], 90), { facing: 0, width: 12, height: 6, gap: 3 }) - 1) < 0.01);
});

test('a block stops, reverses and speeds up wind where it should', () => {
  const f = solve(BLOCK, 270); // blows towards the east
  assert.ok(along(f, -16, 0, 6) < 0.3, 'slow in front');
  assert.ok(along(f, 16, 0, 6) < 0, 'reversed close behind');
  assert.ok(along(f, 0, 16, 8) > 1.02, 'faster around the side');
  assert.ok(along(f, 0, 0, 24) > 1.02, 'faster over the roof');
  assert.ok(along(f, -120, 0, 6) > 0.95, 'untouched far upwind');
});

test('air is never made or lost on any sample street', () => {
  for (const name of readdirSync(streets)) assert.ok(solve(street(name).buildings, 45).leak < 0.01, name);
});

test('failure speed matches the server', () => {
  // The same numbers as backend/tests/test_physics.py
  assert.equal(failureWind(CERT, CERT), 180);
  assert.ok(Math.abs(failureWind({ width: 15, height: 9, gap: 3 }, CERT) - 117.6) < 0.1);
});

test('wind along the board barely pushes it', () => {
  assert.equal(push(0, 30), 1);
  assert.ok(push(0, 90) < 0.11);
  assert.ok(load(180, 180, 0, 0) === 1);
});

test('it falls away from the wind', () => {
  assert.equal(fallsTowards(0, 10), 180);
  assert.equal(fallsTowards(0, 190), 0);
});

test('a local gust at exactly the failure speed releases the base and records energy before contact', () => {
  const inputs = { peak: 120, boost: 1.5, fails: 180, facing: 0, from: 0, mass: 2500, size: CERT };
  const calm = plan({ ...inputs, peak: 119.9 });
  assert.equal(calm.impact, null);
  const fall = plan(inputs);
  assert.ok(fall.at(fall.brokeAt).load >= 1);
  assert.ok(fall.landedAt > fall.brokeAt);
  assert.equal(fall.impact.type, 'ground');
  assert.ok(fall.impact.energy > 0);
  assert.equal(fall.impact.energy, fall.rigid.inertia * fall.impact.spin ** 2 / 2000);
  assert.ok(fall.impact.tipSpeed > 0);
  assert.equal(fall.at(fall.landedAt).angle, Math.PI / 2);
  assert.deepEqual(plan(inputs).impact, fall.impact);
  assert.notEqual(plan({ ...inputs, frame: 'truss' }).impact.energy, fall.impact.energy);
});

test('quadratic drag remains stable for a very light oversized panel in a severe gust', () => {
  const inputs = { size: { width: 20, height: 14, gap: 9 }, frame: 'pole', peak: 220,
    mass: 10, fails: 180, facing: 0, from: 180 };
  const run = plan(inputs);
  assert.ok(run.landedAt > run.brokeAt + 0.1);
  assert.ok(run.impact.tipSpeed > 0);
  // Gravity plus a pivot speed matching the fastest normal wind bounds the energy.
  const maxSpin = inputs.peak / 3.6 / run.rigid.centre;
  const maxEnergy = 0.5 * run.rigid.inertia * maxSpin ** 2 + inputs.mass * 9.81 * run.rigid.balance;
  assert.ok(run.impact.energy * 1000 < maxEnergy);
  assert.ok(run.angle.every(a => Number.isFinite(a) && a >= 0 && a <= Math.PI / 2));
});

test('a low wall under the sign misses a centre pole but catches a twin post', () => {
  const low = { h: 1, p: [[3, 1], [4, 1], [4, 2], [3, 2]] };
  const street = { roads: [], stops: [], buildings: [low] };
  assert.equal(underneath(CERT, 0, street, 'pole').contact.type, 'ground');
  assert.equal(underneath(CERT, 0, street, 'twin').contact.type, 'building');
});

test('an early wall contact limits reach and excludes distant roads and stops', () => {
  const wall = { p: [[-3, 3], [3, 3], [3, 4], [-3, 4]], h: 20 };
  const street = { buildings: [wall], roads: [{ p: [[-5, 8], [5, 8]], width: 2 }], stops: [[0, 8]] };
  const under = underneath(CERT, 0, street);
  assert.equal(under.contact.building, wall);
  assert.ok(Math.abs(under.reach - 3) < 0.01);
  assert.equal(under.roads.length + under.stops.length, 0);
  const run = plan({ size: CERT, facing: 0, from: 180, peak: 200, fails: 180, ...under });
  assert.equal(run.impact.type, 'building');
  assert.equal(run.impact.tilt, under.stopAt);
});

test('a run ends standing or down, never in between', () => {
  const calm = plan({ peak: 100, fails: 118, facing: 0, from: 0, length: 12 });
  assert.equal(calm.brokeAt, null);
  assert.ok(Math.max(...calm.angle) < 0.03);
  const storm = plan({ peak: 125, fails: 118, facing: 0, from: 0, length: 12 });
  assert.ok(storm.wind[Math.round(storm.brokeAt * 60)] >= 117.9);
  assert.equal(storm.angle.at(-1), Math.PI / 2);
  assert.ok(Math.max(...storm.wind) <= 125);
});

test('knows what lies under the fall on Anna Salai', () => {
  const size = { width: 15, height: 9, gap: 3 }, s = street('13.04037_80.24735.json');
  assert.ok(underneath(size, 341, s).roads.some(({ road }) => road.name.startsWith('Anna Salai')));
  const back = underneath(size, 161, s);
  assert.equal(back.buildings.length, 1);
  assert.ok(back.stopAt < Math.PI / 2, 'comes to rest on the building');
});
