import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedKeys, markMismatch, markPlan } from '../src/core/marks.js';

const causes = { name: 'Problem/Incident', causes: true };
const relates = { name: 'Relates', causes: false };
const link = (type, other, dir = 'inwardIssue') => ({ id: `${type}-${other}`, type: { name: type }, [dir]: { key: other } });

test('links of the cause type count in either direction; other link types do not', () => {
  const keys = linkedKeys([link('Problem/Incident', 'SHOP-3'), link('Problem/Incident', 'SHOP-4', 'outwardIssue'), link('Relates', 'SHOP-5')], 'Problem/Incident');
  assert.deepEqual([...keys].sort(), ['SHOP-3', 'SHOP-4']);
});

test('a mark whose link was removed, and a cause link that was never marked, are both reported', () => {
  const m = markMismatch(['SHOP-3', 'SHOP-9'], [link('Problem/Incident', 'SHOP-3'), link('Problem/Incident', 'SHOP-4')], causes);
  assert.deepEqual(m.markedWithoutLink, ['SHOP-9']);
  assert.deepEqual(m.linkedWithoutMark, ['SHOP-4']);
});

test('with the Relates fallback, related work items are not reported as unmarked causes', () => {
  const m = markMismatch(['SHOP-3'], [link('Relates', 'SHOP-3'), link('Relates', 'SHOP-7')], relates);
  assert.deepEqual(m, { markedWithoutLink: [], linkedWithoutMark: [] });
});

test('marking writes only what is missing', () => {
  const links = [link('Problem/Incident', 'SHOP-3')];
  assert.deepEqual(markPlan([], [], causes, 'SHOP-3'), { link: true, mark: true, already: false });
  assert.deepEqual(markPlan(['SHOP-3'], links, causes, 'SHOP-3'), { link: false, mark: false, already: true });
  assert.deepEqual(markPlan(['SHOP-3'], [], causes, 'SHOP-3'), { link: true, mark: false, already: false }, 'restores a removed link');
  assert.deepEqual(markPlan([], links, causes, 'SHOP-3'), { link: false, mark: true, already: false }, 'marks an existing link without a second link');
});
