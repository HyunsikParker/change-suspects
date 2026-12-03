// Keeps the incident's marks (the app's issue property) and the Jira links between incident and change in step.
// A mark is the team's statement that a change is a suspected cause; the link makes it visible in Jira.

// Keys of the work items linked to the incident with the given link type, in either direction.
export function linkedKeys(issuelinks, typeName) {
  const keys = new Set();
  for (const l of issuelinks || []) {
    if (l.type?.name !== typeName) continue;
    const other = l.inwardIssue?.key || l.outwardIssue?.key;
    if (other) keys.add(other);
  }
  return keys;
}

// Marks without a link, and (for a "causes" link type only) cause links without a mark. A plain "Relates" link
// says nothing about cause, so related work items are not reported as unmarked causes.
export function markMismatch(marked, issuelinks, type) {
  const linked = linkedKeys(issuelinks, type.name);
  return {
    markedWithoutLink: marked.filter((k) => !linked.has(k)),
    linkedWithoutMark: type.causes ? [...linked].filter((k) => !marked.includes(k)).sort() : [],
  };
}

// What marking a change needs now: a link only when none exists, the mark only when it is missing.
export function markPlan(marked, issuelinks, type, changeKey) {
  const hasLink = linkedKeys(issuelinks, type.name).has(changeKey);
  const hasMark = marked.includes(changeKey);
  return { link: !hasLink, mark: !hasMark, already: hasLink && hasMark };
}
