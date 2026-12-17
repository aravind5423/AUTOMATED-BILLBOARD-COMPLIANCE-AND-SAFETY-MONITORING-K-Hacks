import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { life, toLine, within } from '../simulation/life.js';
import { kindOfPlace, placeName, placesOf } from '../simulation/places.js';
import { heading } from '../simulation/physics.js';

const folder = new URL('../../backend/hoarding/data/streets/', import.meta.url);
const streets = readdirSync(folder).map((name) => JSON.parse(readFileSync(new URL(name, folder))));

test('invented trees keep off roads, buildings and the board on every stored street', () => {
  for (const street of streets) {
    const trees = life(street);
    assert.ok(trees.length > 10, `${street.lat} looks empty`);
    assert.ok(trees.length < 700, `${street.lat} has ${trees.length} trees`);
    const [fx, fy] = heading(street.facing);
    for (const { x, y } of trees) {
      const out = Math.hypot(x, y);
      assert.ok(out >= 22, 'too close to the board');
      assert.ok(out > 58 || (x * fx + y * fy) / out < 0.79, 'hides the face of the board');
      assert.ok(!street.buildings.some((b) => within(x, y, b.p)), 'inside a building');
      assert.ok(!street.roads.some((r) => !r.tunnel && toLine(x, y, r.p) < r.width / 2), 'on a road');
    }
  }
});

test('a street looks the same every time it is opened', () => {
  assert.deepEqual(life(streets[0]), life(streets[0]));
});

test('place names are tidy, useful and not repeated', () => {
  assert.equal(placeName('Saravana Stores - The Legend (T Nagar)'), 'Saravana Stores The Legend');
  assert.equal(placeName('icici bank'), 'Icici Bank');
  for (const name of ['A Block', '', undefined, 'பாரதி']) assert.equal(placeName(name), null);
  assert.equal(kindOfPlace('MGM Healthcare'), 'health');
  assert.equal(kindOfPlace('Vadapalani Green Line station'), 'train');
  for (const street of streets) {
    const places = placesOf(street);
    assert.ok(places.length <= 18);
    for (const { name } of places) assert.doesNotMatch(name, / - |  /);
  }
});
