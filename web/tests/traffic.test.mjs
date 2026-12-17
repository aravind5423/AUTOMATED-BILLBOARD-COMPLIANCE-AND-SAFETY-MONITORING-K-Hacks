import assert from 'node:assert/strict';
import test from 'node:test';
import { traffic, position, vehicleCheck } from '../simulation/traffic.js';
import { plan } from '../simulation/physics.js';

const road = { p: [[-50, 5], [50, 5]], name: 'Example', width: 8 };
const size = { width: 10, height: 6, gap: 3 };

test('traffic positions are reproducible after rewind and follow opposite lanes', () => {
  const [a, b] = traffic([road]);
  const at = position(a, 3.14);
  position(a, 10);
  assert.deepEqual(position(a, 3.14), at);
  assert.equal(at.y, 7);
  assert.equal(position(b, 0).y, 3);
  assert.equal(traffic([{ ...road, bridge: true }]).length, 0);
});

test('a vehicle under the falling face ends the replay at the roof before ground contact', () => {
  const [car] = traffic([road]);
  const centred = { ...car, start: 50, pace: 0 };
  const intercept = vehicleCheck([centred], size, 'pole', 0);
  assert.equal(intercept(0, 0.8), null);
  assert.equal(vehicleCheck([centred], size, 'pole', 180)(0, 1.55), null);
  const inputs = { peak: 150, fails: 110, from: 180, facing: 0, size, frame: 'pole' };
  const run = plan({ ...inputs, intercept });
  assert.ok(run.landedAt < plan(inputs).landedAt);
  assert.equal(run.impact.type, 'vehicle');
  assert.equal(run.impact.vehicle, car.id);
  assert.ok(run.impact.z <= car.height);
  assert.equal(plan({ ...inputs, peak: 30, intercept }).impact, null);
});

test('only a post can strike inside the clearance below the panel', () => {
  const [car] = traffic([road]);
  const near = { ...car, start: 50, pace: 0, side: -3.5 };
  assert.equal(vehicleCheck([near], size, 'pole', 0)(0, 1.55).kind, 'car');
  assert.equal(vehicleCheck([near], size, 'twin', 0)(0, 1.55), null);
});
