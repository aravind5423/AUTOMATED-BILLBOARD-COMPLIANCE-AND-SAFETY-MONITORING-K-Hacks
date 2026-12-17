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
