// A deploy time a person records for a change from the panel. It is stored in the same issue property a pipeline
// would write (`deployedAt`), so the ranking and the Deploy time tag read it without knowing where it came from.
import { isoSeconds, toMs } from './time.js';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

// Checks the request before anything is written. `deployedAt` null means "go back to the resolution time".
export function checkDeployTime({ changeKey, incidentKey, deployedAt }, nowMs = Date.now()) {
  const key = String(changeKey || '').trim().toUpperCase();
  if (!KEY.test(key)) return { problem: 'Choose a change from the list.' };
  if (key === incidentKey) return { problem: 'This work item is the incident, not a change.' };
  if (deployedAt === null || deployedAt === undefined || deployedAt === '') return { changeKey: key, deployedAt: null };
  const ms = toMs(deployedAt);
  if (ms === null) return { problem: 'Pick a date and a time.' };
  if (ms > nowMs + 60000) return { problem: 'The deploy time cannot be in the future.' };
  // Whole seconds: Jira's property index skips ISO times that carry milliseconds.
  return { changeKey: key, deployedAt: isoSeconds(ms) };
}

// The property value to write: everything already stored (such as `risk`) is kept; `deployedAt` is set or removed.
export function withDeployTime(prop, deployedAt) {
  const { deployedAt: previous = null, ...rest } = prop && typeof prop === 'object' && !Array.isArray(prop) ? prop : {};
  return { next: deployedAt ? { ...rest, deployedAt } : rest, previous: typeof previous === 'string' ? previous : null };
}

// Search results can lag a property that was just written. This puts the value read straight from the issue onto
// the matching search result, so the panel shows what was saved.
export function withFreshProperty(issues, key, propertyKey, value) {
  return issues.map((i) => (i.key === key ? { ...i, properties: { ...(i.properties || {}), [propertyKey]: value || {} } } : i));
}
