import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/index.ts';
import type { Group } from '../../rules/types.ts';
import { FindingView } from '../FindingView.tsx';
import type { OpenLog } from '../store.ts';

const GROUPS: Group[] = ['vibration', 'control', 'power', 'navigation', 'radio', 'system'];

export function Findings({ log, focus }: { log: OpenLog; focus: string }) {
  const { d } = useI18n();
  const [filter, setFilter] = useState<'fired' | 'ok' | 'nodata' | 'all'>(focus ? 'all' : 'fired');
  const all = log.report?.findings ?? [];
  const list = all.filter((f) => filter === 'all' || f.outcome.status === filter);
  const ready = all.length > 0;
  useEffect(() => {
    if (focus && ready) document.getElementById(`f-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [focus, ready]);
  const names = { fired: d.finding.filterFired, ok: d.finding.filterOk, nodata: d.finding.filterNodata, all: d.finding.filterAll };
  if (!ready) return <p className="wait" role="status">{d.strip.busy}</p>;
  return (
    <div className="findings">
      <h1>{d.tabs.findings}</h1>
      <p className="lead">{d.finding.lead}</p>
      <div className="segmented" role="group">{(['fired', 'ok', 'nodata', 'all'] as const).map((k) => (
        <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{names[k]} {k === 'all' ? all.length : all.filter((f) => f.outcome.status === k).length}</button>
      ))}</div>
      {list.length === 0 ? <p>{d.finding.none}</p> : null}
      {GROUPS.map((g) => {
        const part = list.filter((f) => f.group === g);
        return part.length ? <section key={g}><h2>{d.groups[g]}</h2>{part.map((f) => <FindingView key={f.rule} f={f} log={log} open={f.rule === focus} />)}</section> : null;
      })}
    </div>
  );
}
