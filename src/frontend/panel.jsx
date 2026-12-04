import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DatePicker, DynamicTable, EmptyState, Inline, Link, Lozenge, SectionMessage, Select, Spinner, Stack, Strong, Text, TimePicker,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Band, span, when } from './common.jsx';
import { zonedParts, zonedToIso } from '../core/time.js';
import { orderKey } from '../core/deploytime.js';

const WINDOWS = [{ label: '24 hours', value: 24 }, { label: '3 days', value: 72 }, { label: '7 days', value: 168 }];
// Incidents start at any hour, so the time list covers the whole day and typed times are accepted.
const pad = (n) => String(n).padStart(2, '0');
const TIMES = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`);
function StartEditor({ startedAt, timeZone, onSaved, onCancel }) {
  const initial = zonedParts(startedAt, timeZone);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [state, setState] = useState(null);
  const save = async () => {
    setState({ busy: true });
    const r = await invoke('setStart', { startedAt: zonedToIso(date, time, timeZone) }).catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) onSaved(); else setState(r);
  };
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="end">
        <DatePicker value={date} onChange={setDate} label="Date" />
        <TimePicker value={time} onChange={setTime} label="Time" times={TIMES} timeIsEditable timeFormat="HH:mm" />
        <Button appearance="primary" isDisabled={state?.busy || !date || !time} onClick={save}>Save start</Button>
        <Button appearance="subtle" onClick={onCancel}>Cancel</Button>
      </Inline>
      <Text size="small">{`Time zone: ${timeZone}, as in your Jira profile.`}</Text>
      {state?.error && <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>}
    </Stack>
  );
}

// Records when a change was really deployed, for changes whose pipeline does not write a deploy time.
function DeployEditor({ change, timeZone, onSaved, onCancel }) {
  const initial = zonedParts(change.changedAt, timeZone);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [state, setState] = useState(null);
  const write = async (deployedAt) => {
    setState({ busy: true });
    const r = await invoke('setDeployTime', { changeKey: change.key, deployedAt }).catch((e) => ({ ok: false, error: String(e) }));
    if (r.ok) onSaved(r); else setState(r);
  };
  const save = () => write(zonedToIso(date, time, timeZone));
  const recorded = change.timeSource === 'deployed';
  return (
    <SectionMessage appearance="information" title={`Deploy time for ${change.key}`}>
      <Stack space="space.100">
        <Text>{`${change.summary}. It now counts from ${recorded ? 'a recorded deploy time' : 'when it was resolved'} (${when(change.changedAt, timeZone)}). Enter when it was deployed; the time is saved on ${change.key} and everyone who opens this panel sees it.`}</Text>
        <Inline space="space.100" alignBlock="end">
          <DatePicker value={date} onChange={setDate} label="Date" />
          <TimePicker value={time} onChange={setTime} label="Time" times={TIMES} timeIsEditable timeFormat="HH:mm" />
          <Button appearance="primary" isDisabled={state?.busy || !date || !time} onClick={save}>Save deploy time</Button>
          <Button appearance="subtle" onClick={onCancel}>Cancel</Button>
        </Inline>
        <Text size="small">{`Time zone: ${timeZone}, as in your Jira profile.`}</Text>
        {recorded && <Inline><Button appearance="link" isDisabled={state?.busy} onClick={() => write(null)}>Clear deploy time (use the resolution time)</Button></Inline>}
        {state?.error && <Text>{state.error}</Text>}
      </Stack>
    </SectionMessage>
  );
}

// What the last deploy-time edit did, with a way back.
function DeployNote({ note, listed, timeZone, busy, onUndo, onClose }) {
  const where = listed === 'before' ? '' : listed === 'after' ? ' That is after the start, so it is listed under After the start.' : ' It is not in the window shown, so it is not listed.';
  return (
    <SectionMessage appearance="success">
      <Text>{note.deployedAt ? `${note.changeKey} now counts from its deploy time, ${when(note.deployedAt, timeZone)}.${where}` : `The deploy time of ${note.changeKey} is cleared. It now counts from when it was resolved.${where}`}</Text>
      <Inline space="space.100">
        <Button appearance="link" isDisabled={busy} onClick={onUndo}>{note.previous ? `Undo (back to ${when(note.previous, timeZone)})` : 'Undo (use the resolution time)'}</Button>
        <Button appearance="link" onClick={onClose}>Dismiss</Button>
      </Inline>
    </SectionMessage>
  );
}

function Suspects({ rows, marked, busyKey, onMark, onDeploy, timeZone }) {
  return (
    <DynamicTable
      key={orderKey(rows)}
      head={{ cells: [{ key: 'c', content: 'Change' }, { key: 'y', content: 'Why it is here' }, { key: 'a', content: '' }] }}
      rows={rows.map((c) => ({
        key: c.key,
        cells: [
          { key: 'c', content: (
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center"><Band band={c.band} /><Link href={c.url}>{c.key}</Link><Lozenge>{c.timeSource === 'deployed' ? 'Deploy time' : 'Resolution time'}</Lozenge></Inline>
              <Text>{c.summary}</Text>
              <Text size="small">{`${c.timeSource === 'deployed' ? 'Deployed' : 'Resolved'} ${span(c.minutesBefore)} before the start (${when(c.changedAt, timeZone)})`}</Text>
            </Stack>
          ) },
          { key: 'y', content: <Stack space="space.0">{c.why.slice(1).map((w) => <Text key={w}>{w}</Text>)}{c.why.length === 1 && <Text>Only the timing</Text>}</Stack> },
          { key: 'a', content: (
            <Stack space="space.050" alignInline="start">
              {marked.includes(c.key) ? <Lozenge appearance="removed" isBold>Suspected cause</Lozenge> : <Button appearance="subtle" isDisabled={!!busyKey} onClick={() => onMark(c.key)}>{busyKey === c.key ? 'Linking…' : 'Mark as suspected cause'}</Button>}
              <Button appearance="subtle" isDisabled={!!busyKey} onClick={() => onDeploy(c)}>{c.timeSource === 'deployed' ? 'Change deploy time' : 'Set deploy time'}</Button>
            </Stack>
          ) },
        ],
      }))}
    />
  );
}

function Timeline({ windowHours }) {
  const [state, setState] = useState(null);
  const post = async () => {
    setState({ busy: true });
    setState(await invoke('postTimeline', { windowHours }).catch((e) => ({ ok: false, error: String(e) })));
  };
  return (
    <Inline space="space.100" alignBlock="center">
      <Button isDisabled={state?.busy || state?.ok} onClick={post}>Post timeline as a comment</Button>
      {state?.ok && <Text>{`Posted ${state.events} entries, times in ${state.timeZone}.`}</Text>}
      {state && state.ok === false && <Text>{state.error}</Text>}
    </Inline>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [windowOpt, setWindowOpt] = useState(WINDOWS[1]);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [showWeak, setShowWeak] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [deployFor, setDeployFor] = useState(null);
  const [deployNote, setDeployNote] = useState(null);
  useEffect(() => {
    // After a deploy-time edit the server reads that change's property from the issue itself, since search can lag.
    invoke('getPanel', { windowHours: windowOpt.value, refreshKey: deployNote?.changeKey }).then(setData).catch((e) => setError(String(e)));
  }, [version, windowOpt]);
  const reload = () => setVersion((v) => v + 1);
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Looking for changes before the start" />;
  const { incident, suspects, after, marked } = data;
  const markOne = async (changeKey, verb) => {
    setBusyKey(changeKey);
    const r = await invoke(verb, { changeKey }).catch((e) => ({ ok: false, error: String(e) }));
    setBusyKey(null);
    if (r.ok) reload(); else setError(r.error);
  };
  const deploySaved = (r) => { setDeployFor(null); setDeployNote({ ...r, undone: false }); reload(); };
  const undoDeploy = async () => {
    setBusyKey(deployNote.changeKey);
    const r = await invoke('setDeployTime', { changeKey: deployNote.changeKey, deployedAt: deployNote.previous }).catch((e) => ({ ok: false, error: String(e) }));
    setBusyKey(null);
    if (r.ok) { setDeployNote({ ...r, previous: null, undone: true }); reload(); } else setError(r.error);
  };
  const listedAs = (key) => (suspects.some((c) => c.key === key) ? 'before' : after.some((c) => c.key === key) ? 'after' : null);
  const strongOrPossible = suspects.filter((c) => c.band !== 'weak');
  const weak = suspects.filter((c) => c.band === 'weak');
  const shown = showWeak ? suspects : strongOrPossible;
  const markedRows = suspects.filter((c) => marked.includes(c.key));
  const { markedWithoutLink = [], linkedWithoutMark = [] } = data.mismatch || {};
  const counts = data.timeSources || { deployed: 0, resolved: 0 };
  return (
    <Stack space="space.200">
      {!incident.isIncident && (
        <SectionMessage appearance="information"><Text>This work item has no Incident type or incident label. The changes below are ranked against it anyway.</Text></SectionMessage>
      )}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text><Strong>{`Started ${when(incident.startedAt, data.timeZone)}`}</Strong></Text>
        <Text>{incident.startSource === 'set' ? '(set by the team)' : '(when it was created; set the real start if it began earlier)'}</Text>
        {!editing && <Button appearance="link" onClick={() => setEditing(true)}>Change start</Button>}
      </Inline>
      {editing && <StartEditor startedAt={incident.startedAt} timeZone={data.timeZone} onSaved={() => { setEditing(false); reload(); }} onCancel={() => setEditing(false)} />}
      <React.Fragment key={`marked ${orderKey(markedRows)}`}>
        {markedRows.map((c) => (
          <SectionMessage key={c.key} appearance="warning" title={`Suspected cause: ${c.key}`}>
            <Text>{markedWithoutLink.includes(c.key) ? `${c.summary}. The Jira link to this work item is missing.` : `${c.summary}. Linked to this work item with "${data.linkType.name}".`}</Text>
            <Button appearance="link" isDisabled={!!busyKey} onClick={() => markOne(c.key, 'unmark')}>Remove the mark</Button>
          </SectionMessage>
        ))}
      </React.Fragment>
      {markedWithoutLink.length > 0 && (
        <SectionMessage key={`unlinked ${orderKey(markedWithoutLink)}`} appearance="warning" title="Marked here, but not linked in Jira">
          <Text>{`The mark is saved but the "${data.linkType.name}" link is gone, so Jira no longer shows it. Restore the link or remove the mark.`}</Text>
          {markedWithoutLink.map((k) => (
            <Inline key={k} space="space.100" alignBlock="center">
              <Text>{k}</Text>
              <Button isDisabled={!!busyKey} onClick={() => markOne(k, 'mark')}>{busyKey === k ? 'Linking…' : 'Restore the link'}</Button>
              <Button appearance="subtle" isDisabled={!!busyKey} onClick={() => markOne(k, 'unmark')}>Remove the mark</Button>
            </Inline>
          ))}
        </SectionMessage>
      )}
      {linkedWithoutMark.length > 0 && (
        <SectionMessage key={`unmarked ${orderKey(linkedWithoutMark)}`} appearance="information" title={`Linked with "${data.linkType.name}" in Jira, not marked here`}>
          {linkedWithoutMark.map((k) => (
            <Inline key={k} space="space.100" alignBlock="center">
              <Text>{k}</Text>
              <Button isDisabled={!!busyKey} onClick={() => markOne(k, 'mark')}>Mark as suspected cause</Button>
            </Inline>
          ))}
        </SectionMessage>
      )}
      {deployFor && <DeployEditor key={deployFor.key} change={deployFor} timeZone={data.timeZone} onSaved={deploySaved} onCancel={() => setDeployFor(null)} />}
      {deployNote && !deployFor && (deployNote.undone
        ? <SectionMessage appearance="success"><Text>{deployNote.deployedAt ? `${deployNote.changeKey} counts from its earlier deploy time again, ${when(deployNote.deployedAt, data.timeZone)}.` : `${deployNote.changeKey} counts from when it was resolved again.`}</Text></SectionMessage>
        : <DeployNote note={deployNote} listed={listedAs(deployNote.changeKey)} timeZone={data.timeZone} busy={!!busyKey} onUndo={undoDeploy} onClose={() => setDeployNote(null)} />)}
      {(data.coverage || []).length > 0 && (
        <SectionMessage appearance="warning" title="Some changes may be missing">
          {data.coverage.map((n) => <Text key={n}>{n}</Text>)}
        </SectionMessage>
      )}
      <Inline space="space.100" alignBlock="center">
        <Text>{`Changes in the`}</Text>
        <Select options={WINDOWS} value={windowOpt} onChange={(o) => { setData(null); setWindowOpt(o); }} />
        <Text>{`before the start: ${suspects.length}, ${strongOrPossible.length} worth a look. ${counts.deployed} count from a recorded deploy time, ${counts.resolved} from when they were resolved.`}</Text>
      </Inline>
      {suspects.length === 0 ? (
        <EmptyState header={`No changes in the ${data.windowText} before the start`} description="Changes count from their recorded deploy time, or from when they were resolved. Try a longer window or check the start time." />
      ) : (
        <Stack space="space.100">
          {shown.length > 0 ? <Suspects rows={shown} marked={marked} busyKey={busyKey} timeZone={data.timeZone} onMark={(k) => markOne(k, 'mark')} onDeploy={setDeployFor} /> : <Text>No change shares a component, label or wording with this work item.</Text>}
          {weak.length > 0 && <Inline><Button appearance="subtle" onClick={() => setShowWeak(!showWeak)}>{showWeak ? 'Hide weak matches' : `Show ${weak.length} weak match${weak.length === 1 ? '' : 'es'}`}</Button></Inline>}
        </Stack>
      )}
      {after.length > 0 && (
        <Stack key={`after ${orderKey(after)}`} space="space.050">
          <Text><Strong>{`After the start (${after.length})`}</Strong></Text>
          {after.map((c) => (
            <Inline key={c.key} space="space.100" alignBlock="center" shouldWrap>
              <Text><Link href={c.url}>{c.key}</Link>{` ${c.summary}, ${c.timeSource} ${span(c.minutesAfter)} after the start`}</Text>
              <Button appearance="link" isDisabled={!!busyKey} onClick={() => setDeployFor(c)}>{c.timeSource === 'deployed' ? 'Change deploy time' : 'Set deploy time'}</Button>
            </Inline>
          ))}
        </Stack>
      )}
      <Timeline windowHours={windowOpt.value} />
      <Text size="small">Ranked by how close to the start each change went in, a shared component or label, shared words in the two descriptions, and change risk when one is recorded. A change counts from its recorded deploy time, otherwise from when it was resolved. Set deploy time records one for a change whose pipeline does not; Change deploy time can clear it again.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
