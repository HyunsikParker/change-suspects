import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDeployTime, withDeployTime, withFreshProperty } from '../src/core/deploytime.js';
import { PROPERTY, toChange } from '../src/core/adapt.js';
import { rankChanges, reasons } from '../src/core/rank.js';
import { timeSources } from '../src/core/coverage.js';

const NOW = Date.parse('2026-12-04T10:00:00Z');

test('a deploy time is checked before it is written', () => {
  assert.deepEqual(checkDeployTime({ changeKey: ' shop-14 ', incidentKey: 'SHOP-21', deployedAt: '2026-12-04T09:13:07.950Z' }, NOW), { changeKey: 'SHOP-14', deployedAt: '2026-12-04T09:13:07Z' });
  assert.deepEqual(checkDeployTime({ changeKey: 'SHOP-14', incidentKey: 'SHOP-21', deployedAt: null }, NOW), { changeKey: 'SHOP-14', deployedAt: null });
  assert.equal(checkDeployTime({ changeKey: 'SHOP-14', deployedAt: '2026-12-04T10:00:30Z' }, NOW).problem, undefined);
  assert.equal(checkDeployTime({ changeKey: 'SHOP-14', deployedAt: '2026-12-04T10:02:00Z' }, NOW).problem, 'The deploy time cannot be in the future.');
  assert.equal(checkDeployTime({ changeKey: 'SHOP-14', deployedAt: 'yesterday' }, NOW).problem, 'Pick a date and a time.');
  assert.equal(checkDeployTime({ changeKey: 'project = SHOP', deployedAt: '2026-12-04T09:00:00Z' }, NOW).problem, 'Choose a change from the list.');
  assert.equal(checkDeployTime({ changeKey: 'SHOP-21', incidentKey: 'SHOP-21', deployedAt: '2026-12-04T09:00:00Z' }, NOW).problem, 'This work item is the incident, not a change.');
});

test('the rest of the property is kept when a deploy time is set, changed or removed', () => {
  assert.deepEqual(withDeployTime({ risk: 'High' }, '2026-12-04T09:13:00Z'), { next: { risk: 'High', deployedAt: '2026-12-04T09:13:00Z' }, previous: null, remove: false });
  assert.deepEqual(withDeployTime({ risk: 'High', deployedAt: '2026-12-03T08:00:00Z' }, '2026-12-04T09:13:00Z'), { next: { risk: 'High', deployedAt: '2026-12-04T09:13:00Z' }, previous: '2026-12-03T08:00:00Z', remove: false });
  assert.deepEqual(withDeployTime({ risk: 'High', deployedAt: '2026-12-03T08:00:00Z' }, null), { next: { risk: 'High' }, previous: '2026-12-03T08:00:00Z', remove: false });
  assert.deepEqual(withDeployTime(undefined, '2026-12-04T09:13:00Z'), { next: { deployedAt: '2026-12-04T09:13:00Z' }, previous: null, remove: false });
  assert.deepEqual(withDeployTime(null, null), { next: {}, previous: null, remove: true });
  // Clearing the only stored value leaves nothing, so the property is deleted rather than written as {}.
  assert.deepEqual(withDeployTime({ deployedAt: '2026-12-03T08:00:00Z' }, null), { next: {}, previous: '2026-12-03T08:00:00Z', remove: true });
});

const issue = (key, resolved, prop) => ({ key, fields: { summary: `checkout change ${key}`, components: [{ name: 'checkout' }], resolutiondate: resolved, project: { key: 'SHOP' } }, ...(prop ? { properties: { [PROPERTY]: prop } } : {}) });
const incident = { key: 'SHOP-21', text: 'checkout errors', components: ['checkout'], labels: [], startedAt: '2026-12-04T09:30:00Z', project: 'SHOP' };

test('a recorded deploy time changes the tag, the reason and the rank', () => {
  // Both were resolved at the same minute; SHOP-14 was really deployed 15 minutes before the start.
  const found = [issue('SHOP-13', '2026-12-03T15:30:00.000+0000'), issue('SHOP-14', '2026-12-03T15:30:00.000+0000')];
  const before = rankChanges(incident, found.map((i) => toChange(i)), { now: '2026-12-04T10:00:00Z' }).before;
  assert.deepEqual(before.map((c) => [c.key, c.timeSource]), [['SHOP-13', 'resolved'], ['SHOP-14', 'resolved']]);
  assert.deepEqual(timeSources(before), { deployed: 0, resolved: 2 });

  const { next } = withDeployTime(found[1].properties?.[PROPERTY], '2026-12-04T09:15:00Z');
  const fresh = withFreshProperty(found, 'SHOP-14', PROPERTY, next);
  assert.equal(found[1].properties, undefined, 'the search result itself is not modified');
  const after = rankChanges(incident, fresh.map((i) => toChange(i)), { now: '2026-12-04T10:00:00Z' }).before;
  assert.deepEqual(after.map((c) => [c.key, c.timeSource]), [['SHOP-14', 'deployed'], ['SHOP-13', 'resolved']]);
  assert.equal(reasons(after[0])[0], 'Deployed 15 min before the start');
  assert.ok(after[0].score > before[1].score);
  assert.deepEqual(timeSources(after), { deployed: 1, resolved: 1 });
});

test('removing the deploy time goes back to the resolution time, and a time after the start leaves the suspects', () => {
  const found = [issue('SHOP-14', '2026-12-03T15:30:00.000+0000', { risk: 'High', deployedAt: '2026-12-04T09:15:00Z' })];
  const cleared = withFreshProperty(found, 'SHOP-14', PROPERTY, withDeployTime(found[0].properties[PROPERTY], null).next);
  const c = toChange(cleared[0]);
  assert.deepEqual([c.timeSource, c.changedAt, c.risk], ['resolved', '2026-12-03T15:30:00.000+0000', 'High']);
  const later = withFreshProperty(found, 'SHOP-14', PROPERTY, { deployedAt: '2026-12-04T09:45:00Z' });
  const r = rankChanges(incident, later.map((i) => toChange(i)), { now: '2026-12-04T10:00:00Z' });
  assert.deepEqual([r.before.length, r.after.map((x) => x.key)], [0, ['SHOP-14']]);
  assert.deepEqual(withFreshProperty(found, 'SHOP-99', PROPERTY, {}), found);
});
