// What a candidate search covered, so a capped or partial search is shown instead of silently dropping changes.
// The fetchers are injected, so this runs without Forge.

// Reads pages until there are no more or `max` issues are in. `more` says whether Jira had further matches.
export async function collectPages(fetchPage, max) {
  const issues = [];
  let nextPageToken;
  do {
    const page = await fetchPage({ maxResults: Math.min(100, max - issues.length), ...(nextPageToken ? { nextPageToken } : {}) });
    issues.push(...(page?.issues || []));
    nextPageToken = page?.nextPageToken;
  } while (nextPageToken && issues.length < max);
  return { issues: issues.slice(0, max), more: !!nextPageToken };
}

// Changes resolved in the window, or recorded as deployed in it. When Jira cannot search the deploy-time property
// (for example while it is still indexing), the search falls back to resolution times and says so.
export async function findCandidates(searchWithMore, { resolved, deployed, limit }) {
  try {
    const r = await searchWithMore(`${resolved} OR ${deployed} ORDER BY updated DESC`);
    return { issues: r.issues, scope: { limit, capped: r.more, deployTimes: 'searched' } };
  } catch (e) {
    const r = await searchWithMore(`${resolved} ORDER BY updated DESC`);
    return { issues: r.issues, scope: { limit, capped: r.more, deployTimes: 'unavailable', deployTimeError: String(e?.message || e).slice(0, 200) } };
  }
}

// Plain sentences for the panel, the project page and the Rovo tools. Empty when the search was complete.
export function coverageNotes(scope) {
  if (!scope) return [];
  const notes = [];
  if (scope.capped) notes.push(`Jira had more matching changes than the ${scope.limit} read here (the most recently updated ones), so some changes in this window are not ranked. Try a shorter window.`);
  if (scope.deployTimes === 'unavailable') notes.push('Recorded deploy times could not be searched, so only changes resolved in this window are listed. Changes with a deploy time but no resolution in the window are missing.');
  return notes;
}

// How many suspects count from a recorded deploy time and how many from their resolution time.
export function timeSources(changes) {
  const deployed = changes.filter((c) => c.timeSource === 'deployed').length;
  return { deployed, resolved: changes.length - deployed };
}
