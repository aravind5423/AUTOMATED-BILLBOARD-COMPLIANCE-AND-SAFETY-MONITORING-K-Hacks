// The words people read about a tree comparison.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// The page modules expect a browser and paths from the web root, so only this file's plain functions are loaded.
const source = (await readFile(new URL('../shared/trees.js', import.meta.url), 'utf8')).replace(/^import .*$/m, '');
globalThis.document = { addEventListener() {} };
const { gained, treeAdvice, verdict } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
const g = (status, ...trees) => ({ status, trees: trees.map(([near, state], n) => ({ id: n + 1, near, state })) });

test('a loss names the trees and what the others did', () => {
  assert.equal(verdict(g('loss', [true, 'gone'], [true, 'cut'], [false, 'there']))[1],
    'Tree 1 is gone and tree 2 is cut back. The trees further away did not change.');
  assert.equal(verdict(g('loss', [true, 'gone'], [true, 'gone']))[1],
    'Trees 1 and 2 are gone. There is no other tree in view to compare with.');
  assert.match(verdict(g('loss', [true, 'gone'], [false, 'unsure']))[1], /clearly changed/);
});

test('other results stay plain', () => {
  assert.match(verdict(g('spread', [true, 'gone'], [false, 'gone'])).join(' '), /whole street.*storm/);
  assert.equal(verdict(g('stable', [true, 'there'], [false, 'unseen']))[1], 'Tree 2 is not in this photo.');
  assert.equal(verdict(g('unsure', [true, 'unsure']))[1], 'Tree 1 needs a look on site.');
  assert.equal(verdict({ status: 'unknown', reason: 'Retake the photo in daylight' })[1], 'Retake the photo in daylight.');
  assert.equal(verdict(g('unknown', [true, 'unseen']))[1], 'No tree is in both photos.');
});

test('the view gained is said only when it matters', () => {
  assert.equal(gained({ hidden_before_pct: 60, hidden_after_pct: 5 }), 'The trees hid 60% of the board before and hide 5% now.');
  assert.equal(gained({ hidden_before_pct: 4, hidden_after_pct: 2 }), '');
});

test('every marking state has words', () => {
  for (const state of ['looking', 'adding', 'missed', 'full', 'off', 'ready']) assert.equal(treeAdvice({ trees: [], state }).length, 2);
});
