// Jira REST calls, all made as the current user so every result respects that user's permissions.
import api, { route, assumeTrustedRoute } from '@forge/api';
import { PROPERTY, FIELDS, isChangeCandidate, toChange, toIncident } from './core/adapt.js';
import { jqlDates } from './core/time.js';
import { collectPages, findCandidates } from './core/coverage.js';
import { withFreshProperty } from './core/deploytime.js';

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
const MAX_CANDIDATES = 300;

async function call(path, options = {}) {
  const res = await api.asUser().requestJira(path, { headers: JSON_HEADERS, ...options });
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 300)}`);
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// For the app's own constant paths (the sample loader); never pass user input as `path`.
export const request = (method, path, body) => call(assumeTrustedRoute(path), { method, body: body ? JSON.stringify(body) : undefined });

// Issues for a JQL query, and whether Jira had more than `max` of them.
export async function searchWithMore(jql, { fields = FIELDS, max = MAX_CANDIDATES } = {}) {
  return collectPages((page) => call(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: JSON.stringify({ jql, fields, properties: [PROPERTY], ...page }),
  }), max);
}

export async function search(jql, options) {
  return (await searchWithMore(jql, options)).issues;
}

export async function getIssue(key) {
  return call(route`/rest/api/3/issue/${key}?fields=${FIELDS.join(',')},issuelinks&properties=${PROPERTY}`);
}

export async function setProperty(key, value) {
  await call(route`/rest/api/3/issue/${key}/properties/${PROPERTY}`, { method: 'PUT', body: JSON.stringify(value) });
}

// Removes the app's property from one issue; an issue that has none is left as it is.
export async function deleteProperty(key) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/${PROPERTY}`, { method: 'DELETE', headers: JSON_HEADERS });
  if (!res.ok && res.status !== 404) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

// The app's property on one issue, read straight from the issue; an issue without the property gives {}.
export async function getProperty(key) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/${PROPERTY}`, { headers: JSON_HEADERS });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).value || {};
}

// Jira Service Management names this field "Change risk"; other sites simply do not have it.
export async function riskFieldId() {
  const fields = await call(route`/rest/api/3/field`);
  return fields.find((f) => f.name === 'Change risk')?.id || null;
}

// Changes resolved, or recorded as deployed, between a few days before the start and now. The JQL window has a
// day of margin; the ranking applies the exact window. Sites where the property is not indexed yet fall back to
// resolution dates only. `scope` says whether the search hit the limit or had to fall back. `freshKey` names a change
// whose property was just written from the panel: its property is read from the issue, because search can lag.
export async function candidateChanges(startedAt, windowHours, freshKey = null) {
  const { from, to } = jqlDates(startedAt, windowHours);
  const resolved = `(resolved >= "${from}" AND resolved <= "${to}")`;
  const deployed = `(issue.property['${PROPERTY}'].deployedAt >= "${from}" AND issue.property['${PROPERTY}'].deployedAt <= "${to}")`;
  const risk = await riskFieldId();
  const fields = risk ? [...FIELDS, risk] : FIELDS;
  const found = await findCandidates((jql) => searchWithMore(jql, { fields }), { resolved, deployed, limit: MAX_CANDIDATES });
  let issues = found.issues;
  if (freshKey && issues.some((i) => i.key === freshKey)) {
    const fresh = await getProperty(freshKey).catch(() => null);
    if (fresh) issues = withFreshProperty(issues, freshKey, PROPERTY, fresh);
  }
  return { changes: issues.filter(isChangeCandidate).map((i) => toChange(i, risk)), scope: found.scope };
}

// The site's own address for browse links; `self` URLs in API responses point at api.atlassian.com.
export async function siteUrl() {
  return (await call(route`/rest/api/3/serverInfo`)).baseUrl;
}

export async function incident(key) {
  const [issue, base] = await Promise.all([getIssue(key), siteUrl()]);
  return { issue, incident: toIncident(issue), siteUrl: base };
}

// Prefers a link type that says "causes" (Jira Service Management's Problem/Incident type); otherwise Relates.
export async function causeLinkType() {
  const { issueLinkTypes = [] } = await call(route`/rest/api/3/issueLinkType`);
  const causes = issueLinkTypes.find((t) => /caus/i.test(`${t.inward} ${t.outward}`));
  if (causes) return { name: causes.name, causes: true, outward: causes.outward, inward: causes.inward };
  const relates = issueLinkTypes.find((t) => t.name === 'Relates') || issueLinkTypes[0];
  return { name: relates.name, causes: false, outward: relates.outward, inward: relates.inward };
}

// The change goes on the "causes" side and the incident on the "is caused by" side.
export async function linkCause(changeKey, incidentKey, type) {
  await call(route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: JSON.stringify({ type: { name: type.name }, outwardIssue: { key: incidentKey }, inwardIssue: { key: changeKey } }),
  });
}

export async function unlinkCause(issue, changeKey, typeName) {
  const links = (issue.fields.issuelinks || []).filter((l) => l.type?.name === typeName && (l.inwardIssue?.key === changeKey || l.outwardIssue?.key === changeKey));
  for (const l of links) await call(route`/rest/api/3/issueLink/${l.id}`, { method: 'DELETE' });
  return links.length;
}

export async function addComment(key, body) {
  return call(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: JSON.stringify({ body }) });
}

// Work type names that mark incidents on this site, such as "Incident" or Jira Service Management's "[System] Incident".
export async function incidentTypeNames() {
  const types = await call(route`/rest/api/3/issuetype`);
  return [...new Set(types.filter((t) => /incident/i.test(`${t.name} ${t.untranslatedName || ''}`)).map((t) => t.name))];
}

export async function myTimeZone() {
  return (await call(route`/rest/api/3/myself`)).timeZone || 'UTC';
}
