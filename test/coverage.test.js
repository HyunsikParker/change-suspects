import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPages, coverageNotes, findCandidates, timeSources } from '../src/core/coverage.js';

const pages = (sizes) => {
  let n = 0;
  const calls = [];
  const fetchPage = async (q) => {
    calls.push(q);
    const size = Math.min(sizes[n], q.maxResults);
    const issues = Array.from({ length: size }, (_, i) => ({ key: `C-${n}-${i}` }));
    n += 1;
    return { issues, nextPageToken: n < sizes.length ? `t${n}` : undefined };
  };
  return { fetchPage, calls };
};

test('a search that reaches the limit with more pages left reports that it was capped', async () => {
  const { fetchPage, calls } = pages([100, 100, 100, 100]);
  const r = await collectPages(fetchPage, 300);
  assert.equal(r.issues.length, 300);
  assert.equal(r.more, true);
  assert.deepEqual(calls.map((c) => c.nextPageToken), [undefined, 't1', 't2']);
});

test('a search that ends before the limit is complete', async () => {
  const { fetchPage } = pages([100, 40]);
  const r = await collectPages(fetchPage, 300);
  assert.equal(r.issues.length, 140);
  assert.equal(r.more, false);
});

test('deploy-time search failure falls back to resolution times and says so', async () => {
  const seen = [];
  const search = async (jql) => {
    seen.push(jql);
    if (jql.includes('issue.property')) throw new Error('Jira 400: property not indexed');
    return { issues: [{ key: 'A-1' }], more: false };
  };
  const r = await findCandidates(search, { resolved: '(resolved >= "x")', deployed: "(issue.property['change-suspects'].deployedAt >= \"x\")", limit: 300 });
  assert.equal(seen.length, 2);
  assert.ok(!seen[1].includes('issue.property'));
  assert.equal(r.scope.deployTimes, 'unavailable');
  assert.match(r.scope.deployTimeError, /not indexed/);
  assert.equal(r.issues.length, 1);
  const notes = coverageNotes(r.scope);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /deploy times could not be searched/);
});

test('a complete search has no coverage notes; a capped one names the limit', async () => {
  const ok = await findCandidates(async () => ({ issues: [], more: false }), { resolved: 'r', deployed: 'd', limit: 300 });
  assert.equal(ok.scope.deployTimes, 'searched');
  assert.deepEqual(coverageNotes(ok.scope), []);
  const capped = coverageNotes({ limit: 300, capped: true, deployTimes: 'searched' });
  assert.equal(capped.length, 1);
  assert.match(capped[0], /more matching changes than the 300/);
});

test('suspects are counted by where their time comes from', () => {
  assert.deepEqual(timeSources([{ timeSource: 'deployed' }, { timeSource: 'resolved' }, { timeSource: 'resolved' }]), { deployed: 1, resolved: 2 });
});
