import Resolver from '@forge/resolver';
import { addComment, candidateChanges, causeLinkType, deleteProperty, getProperty, incident as loadIncident, incidentTypeNames, linkCause, myTimeZone, request, search, searchWithMore, setProperty, siteUrl, unlinkCause } from './jira.js';
import { isIncident, toIncident } from './core/adapt.js';
import { rankChanges, reasons } from './core/rank.js';
import { timelineAdf, timelineEvents } from './core/timeline.js';
import { seedSample } from './core/seed.js';
import { coverageNotes, timeSources } from './core/coverage.js';
import { markMismatch, markPlan } from './core/marks.js';
import { checkDeployTime, withDeployTime } from './core/deploytime.js';
import { SAMPLE_LABEL } from './core/sample.js';
import { DEFAULT_WINDOW, WINDOWS, isoSeconds, spanText, toMs, windowText } from './core/time.js';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const windowOf = (h) => (WINDOWS.includes(Number(h)) ? Number(h) : DEFAULT_WINDOW);

async function analyse(issueKey, windowHours, freshKey = null) {
  const { issue, incident, siteUrl } = await loadIncident(issueKey);
  const { changes, scope } = await candidateChanges(incident.startedAt, windowHours, freshKey);
  const ranking = rankChanges(incident, changes, { windowHours });
  return { issue, incident, siteUrl, ranking, scope };
}

// What the panel and the tools show for one change; descriptions stay on the server.
const view = (c, siteUrl) => ({
  key: c.key, summary: c.summary, url: `${siteUrl}/browse/${c.key}`, project: c.project, status: c.status, issueType: c.issueType,
  changedAt: c.changedAt, timeSource: c.timeSource, risk: c.risk, band: c.band, score: c.score,
  minutesBefore: c.minutesBefore, minutesAfter: c.minutesAfter, why: c.band ? reasons(c) : undefined,
});

const panelData = async (issueKey, windowHours, freshKey = null) => {
  const { issue, incident, siteUrl, ranking, scope } = await analyse(issueKey, windowHours, freshKey);
  const [type, timeZone] = await Promise.all([causeLinkType(), myTimeZone()]);
  // One line per analysis (keys and counts only), so `forge logs` shows which version answered.
  console.log('suspects', issueKey, `window:${windowHours}h`, `before:${ranking.before.length}`, scope.capped ? 'capped' : 'complete', `deployTimes:${scope.deployTimes}`);
  return {
    timeZone,
    incident: { key: incident.key, summary: incident.summary, startedAt: incident.startedAt, startSource: incident.startSource, created: incident.created, isIncident: isIncident(issue) },
    windowHours,
    windowText: windowText(windowHours),
    suspects: ranking.before.map((c) => view(c, siteUrl)),
    after: ranking.after.map((c) => view(c, siteUrl)),
    marked: incident.marked,
    linkType: type,
    coverage: coverageNotes(scope),
    timeSources: timeSources(ranking.before),
    mismatch: markMismatch(incident.marked, issue.fields?.issuelinks, type),
  };
};

const resolver = new Resolver();

resolver.define('getPanel', async ({ payload, context }) => panelData(context.extension.issue.key, windowOf(payload.windowHours), KEY.test(payload.refreshKey) ? payload.refreshKey : null));

resolver.define('setStart', async ({ payload, context }) => {
  const key = context.extension.issue.key;
  const ms = toMs(payload.startedAt);
  if (ms === null) return { ok: false, error: 'Pick a date and a time.' };
  if (ms > Date.now() + 60000) return { ok: false, error: 'The start cannot be in the future.' };
  const { incident } = await loadIncident(key);
  await setProperty(key, { startedAt: isoSeconds(ms), marked: incident.marked });
  return { ok: true };
});

// Records when a change was deployed, in the property a pipeline would write, or removes it again (deployedAt null)
// so the change counts from its resolution time. The rest of the property is kept; when nothing is left, the
// property is deleted. Returns the earlier value so the
// panel can undo the edit.
resolver.define('setDeployTime', async ({ payload, context }) => {
  const checked = checkDeployTime({ changeKey: payload.changeKey, incidentKey: context.extension.issue.key, deployedAt: payload.deployedAt });
  if (checked.problem) return { ok: false, error: checked.problem };
  const { changeKey, deployedAt } = checked;
  try {
    const { next, previous, remove } = withDeployTime(await getProperty(changeKey), deployedAt);
    if (remove) await deleteProperty(changeKey); else await setProperty(changeKey, next);
    console.log('deploy time', changeKey, deployedAt ? 'set' : 'removed', remove ? 'property deleted' : 'property kept');
    return { ok: true, changeKey, deployedAt, previous };
  } catch (e) {
    const why = /^Jira 40[134]/.test(e.message) ? 'You may not have permission to edit that work item.' : e.message;
    return { ok: false, error: `Jira did not save the deploy time for ${changeKey}. ${why}` };
  }
});

// Marks a change as a suspected cause. Only what is missing is written: a link when none exists, the mark when it is
// not saved yet. The same call repairs a mark whose link was removed, or a cause link that was never marked.
async function mark(incidentKey, changeKey) {
  const { issue, incident } = await loadIncident(incidentKey);
  const type = await causeLinkType();
  const plan = markPlan(incident.marked, issue.fields?.issuelinks, type, changeKey);
  if (plan.already) return { ok: true, already: true };
  if (plan.link) await linkCause(changeKey, incidentKey, type);
  if (plan.mark) {
    const prop = issue.properties?.['change-suspects'] || {};
    await setProperty(incidentKey, { ...prop, marked: [...incident.marked, changeKey] });
  }
  const linked = plan.link ? `${changeKey} and ${incidentKey} are now linked with the "${type.name}" link type.` : `${changeKey} was already linked to ${incidentKey} with the "${type.name}" link type.`;
  return { ok: true, linked, restoredLink: plan.link && !plan.mark, savedMark: plan.mark };
}

resolver.define('mark', async ({ payload, context }) => mark(context.extension.issue.key, String(payload.changeKey)));

resolver.define('unmark', async ({ payload, context }) => {
  const key = context.extension.issue.key;
  const changeKey = String(payload.changeKey);
  const { issue, incident } = await loadIncident(key);
  const type = await causeLinkType();
  await unlinkCause(issue, changeKey, type.name);
  const prop = issue.properties?.['change-suspects'] || {};
  await setProperty(key, { ...prop, marked: incident.marked.filter((k) => k !== changeKey) });
  return { ok: true };
});

resolver.define('postTimeline', async ({ payload, context }) => {
  const key = context.extension.issue.key;
  const windowHours = windowOf(payload.windowHours);
  const { incident, siteUrl, ranking } = await analyse(key, windowHours);
  const timeZone = await myTimeZone();
  const body = timelineAdf(timelineEvents(incident, ranking, incident.marked), { timeZone, siteUrl, windowText: windowText(windowHours) });
  await addComment(key, body);
  return { ok: true, events: body.content[1].content.length, timeZone };
});

// Incidents created in the project in the last 30 days, each with its strongest suspect. One search covers the
// changes for all of them.
async function projectIncidents(projectKey) {
  const names = await incidentTypeNames().catch(() => []);
  const types = names.length ? `issuetype in (${names.map((n) => JSON.stringify(n)).join(', ')}) OR ` : '';
  const jql = (t) => `project = "${projectKey}" AND (${t}labels = incident) AND created >= -30d ORDER BY created DESC`;
  const found = await searchWithMore(jql(types), { max: 10 }).catch(() => searchWithMore(jql(''), { max: 10 }));
  if (found.issues.length === 0) return { incidents: [], moreIncidents: false, coverage: [] };
  const incidents = found.issues.map(toIncident);
  const earliest = incidents.reduce((a, i) => (toMs(i.startedAt) < toMs(a) ? i.startedAt : a), incidents[0].startedAt);
  const [{ changes, scope }, base] = await Promise.all([candidateChanges(earliest, DEFAULT_WINDOW), siteUrl()]);
  const rows = incidents.map((inc) => {
    const r = rankChanges(inc, changes, { windowHours: DEFAULT_WINDOW });
    return {
      key: inc.key, summary: inc.summary, url: `${base}/browse/${inc.key}`, status: inc.status, startedAt: inc.startedAt, startSource: inc.startSource,
      top: r.before[0] ? view(r.before[0], base) : null, strong: r.before.filter((c) => c.band === 'strong').length, considered: r.before.length,
      marked: inc.marked,
    };
  });
  return { incidents: rows, moreIncidents: found.more, coverage: coverageNotes(scope) };
}

resolver.define('getProject', async ({ context }) => {
  const projectKey = context.extension.project.key;
  const { incidents, moreIncidents, coverage } = await projectIncidents(projectKey);
  const sample = await search(`project = "${projectKey}" AND labels = "${SAMPLE_LABEL}"`, { max: 1, fields: ['summary'] });
  return { projectKey, incidents, moreIncidents, coverage, hasSample: sample.length > 0, windowText: windowText(DEFAULT_WINDOW), timeZone: await myTimeZone() };
});

resolver.define('loadSample', async ({ context }) => {
  const projectKey = context.extension.project.key;
  const existing = await search(`project = "${projectKey}" AND labels = "${SAMPLE_LABEL}"`, { max: 1, fields: ['summary'] });
  if (existing.length) return { ok: false, error: 'The sample is already in this project.' };
  try {
    return { ok: true, ...(await seedSample(request, projectKey)) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

export const handler = resolver.getDefinitions();

// Rovo actions and MCP tools share these handlers.
const keyFrom = (value, context) => String(value || context?.jira?.issueKey || '').trim().toUpperCase();

export async function listSuspectChanges(payload) {
  const issueKey = keyFrom(payload.issueKey, payload.context);
  if (!KEY.test(issueKey)) return { error: 'Provide the key of the incident work item, for example SHOP-21.' };
  const windowHours = windowOf(payload.windowHours);
  const d = await panelData(issueKey, windowHours);
  return {
    incident: d.incident.key,
    summary: d.incident.summary,
    startedAt: d.incident.startedAt,
    startedAtSource: d.incident.startSource === 'set' ? 'set by the team' : 'creation time of the work item',
    window: d.windowText,
    suspects: d.suspects.filter((c) => c.band !== 'weak' || d.marked.includes(c.key)).map(({ key, summary, url, band, why, changedAt, timeSource }) => ({ key, summary, url, band, changedAt, countedFrom: timeSource === 'deployed' ? 'recorded deploy time' : 'resolution time', why })),
    weakMatchesNotListed: d.suspects.filter((c) => c.band === 'weak' && !d.marked.includes(c.key)).length,
    suspectsByTimeSource: { recordedDeployTime: d.timeSources.deployed, resolutionTime: d.timeSources.resolved },
    searchCoverage: d.coverage.length ? d.coverage : ['Complete: every matching change in the window was read.'],
    changesAfterStart: d.after.map(({ key, summary, url, changedAt, minutesAfter }) => ({ key, summary, url, changedAt, after: spanText(minutesAfter) })),
    markedAsSuspectedCause: d.marked,
    markedWithoutJiraLink: d.mismatch.markedWithoutLink,
    causeLinksNotMarked: d.mismatch.linkedWithoutMark,
  };
}

export async function markSuspectChange(payload) {
  const incidentKey = keyFrom(payload.incidentKey, payload.context);
  const changeKey = String(payload.changeKey || '').trim().toUpperCase();
  if (!KEY.test(incidentKey) || !KEY.test(changeKey)) return { error: 'Provide the incident key and the change key, for example SHOP-21 and SHOP-14.' };
  if (incidentKey === changeKey) return { error: 'A work item cannot be its own cause.' };
  return mark(incidentKey, changeKey);
}

export async function listRecentIncidents(payload) {
  const projectKey = String(payload.projectKey || payload.context?.jira?.projectKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) return { error: 'Provide a Jira project key, for example SHOP.' };
  const { incidents, moreIncidents, coverage } = await projectIncidents(projectKey);
  return {
    project: projectKey,
    listed: moreIncidents ? 'The 10 most recently created incidents of the last 30 days; older ones are not listed.' : 'Every incident created in the last 30 days.',
    searchCoverage: coverage,
    incidents: incidents.map((i) => ({
      key: i.key, summary: i.summary, url: i.url, status: i.status, startedAt: i.startedAt,
      topSuspect: i.top ? { key: i.top.key, summary: i.top.summary, band: i.top.band, why: i.top.why } : null,
      strongSuspects: i.strong, markedAsSuspectedCause: i.marked,
    })),
  };
}
