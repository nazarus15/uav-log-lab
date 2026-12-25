import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/index.ts';
import { eventText } from '../bits.tsx';
import { TimePlot } from '../plot/TimePlot.tsx';
import type { Mark } from '../plot/types.ts';
import { setView, type OpenLog } from '../store.ts';

type GroupId = 'rates' | 'attitude' | 'motors' | 'rpm' | 'power' | 'current' | 'throttle' | 'altitude' | 'vibe' | 'gps' | 'ekf' | 'radio' | 'field' | 'pid';
const AXIS_GROUPS = new Set<GroupId>(['rates', 'attitude', 'pid']);

function groupsOf(ids: Set<string>, axis: string): { id: GroupId; ids: string[]; unit: string; digits: number; scale?: number }[] {
  const pre = (p: string): string[] => [...ids].filter((x) => x.startsWith(`${p}.`)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const list: { id: GroupId; ids: string[]; unit: string; digits: number; scale?: number }[] = [
    { id: 'rates', ids: [`gyro.${axis}`, `setpoint.${axis}`], unit: '°/s', digits: 0 },
    { id: 'pid', ids: ['pidP', 'pidI', 'pidD', 'pidF'].map((k) => `${k}.${axis}`), unit: '%', digits: 1 },
    { id: 'attitude', ids: [`att.${axis}`, `attDes.${axis}`], unit: '°', digits: 1 },
    { id: 'throttle', ids: ['throttle'], unit: '%', digits: 0, scale: 100 },
    { id: 'motors', ids: pre('motor'), unit: '%', digits: 0 },
    { id: 'rpm', ids: pre('rpm'), unit: 'rpm', digits: 0 },
    { id: 'power', ids: ['vbat'], unit: 'V', digits: 2 },
    { id: 'current', ids: ['current'], unit: 'A', digits: 1 },
    { id: 'altitude', ids: ['alt'], unit: 'm', digits: 1 },
    { id: 'vibe', ids: pre('vibe'), unit: 'm/s²', digits: 0 },
    { id: 'gps', ids: ['gps.sats'], unit: '', digits: 0 },
    { id: 'ekf', ids: ['ekf.vel', 'ekf.pos', 'ekf.hgt', 'ekf.mag'], unit: '', digits: 2 },
    { id: 'radio', ids: ['rssi', 'lq'], unit: '%', digits: 0 },
    { id: 'field', ids: ['mag.field'], unit: 'mGauss', digits: 0 },
  ];
  return list.map((g) => ({ ...g, ids: g.ids.filter((x) => ids.has(x)) })).filter((g) => g.ids.length);
}

export function Timeline({ log, focus }: { log: OpenLog; focus: string }) {
  const { d, time, num, unit, channel } = useI18n();
  const ids = useMemo(() => new Set(log.meta.channels.map((c) => c.id)), [log.meta]);
  const [axis, setAxis] = useState(/\.(roll|pitch|yaw)$/.exec(focus)?.[1] ?? 'roll');
  const groups = groupsOf(ids, axis);
  const wanted = groups.find((g) => g.ids.includes(focus))?.id;
  const [shown, setShown] = useState<Set<GroupId>>(() => new Set([...(['rates', 'throttle', 'motors', 'power'] as GroupId[]), ...(wanted ? [wanted] : [])]));
  const { view } = log;
  const events = log.meta.events.filter((e) => e.t >= view.t0 && e.t <= view.t1);
  const marks = useMemo((): Mark[] => log.meta.events.filter((e) => e.kind === 'error' || e.kind === 'failsafe' || e.kind === 'mode').map((e) => ({ x: e.t, label: eventText(d, e), tone: e.kind === 'mode' ? 'neutral' as const : 'critical' as const })), [log.meta, d]);
  const visible = groups.filter((g) => shown.has(g.id));
  const zoom = (k: number): void => {
    const c = (view.t0 + view.t1) / 2, h = ((view.t1 - view.t0) / 2) * k;
    setView(log.id, { t0: c - h, t1: c + h });
  };
  const pan = (k: number): void => setView(log.id, { t0: view.t0 + (view.t1 - view.t0) * k, t1: view.t1 + (view.t1 - view.t0) * k });
  const stats = log.report?.stats ?? {};
  const rows = visible.flatMap((g) => g.ids.map((id) => ({ id, g })));
  return (
    <div>
      <h1>{d.tabs.timeline}</h1>
      <div className="toolbar">
        <fieldset className="chips"><legend>{d.timeline.show}</legend>{groups.map((g) => (
          <label key={g.id}><input type="checkbox" checked={shown.has(g.id)} onChange={() => setShown((s) => { const n = new Set(s); if (!n.delete(g.id)) n.add(g.id); return n; })} /><span>{d.timeline.groups[g.id]}</span></label>
        ))}</fieldset>
        {visible.some((g) => AXIS_GROUPS.has(g.id)) ? <label>{d.timeline.axis} <select value={axis} onChange={(e) => setAxis(e.target.value)}>{['roll', 'pitch', 'yaw'].map((a) => <option key={a}>{a}</option>)}</select></label> : null}
        <span className="zoom">
          <button type="button" onClick={() => pan(-0.5)} aria-label={d.timeline.left}>←</button><button type="button" onClick={() => pan(0.5)} aria-label={d.timeline.right}>→</button>
          <button type="button" onClick={() => zoom(0.5)} aria-label={d.timeline.zoomIn}>+</button><button type="button" onClick={() => zoom(2)} aria-label={d.timeline.zoomOut}>−</button>
        </span>
      </div>
      <p className="muted">{d.timeline.hint}</p>
      {visible.map((g) => (
        <TimePlot key={g.id} log={log} ids={g.ids} title={`${d.timeline.groups[g.id]}${AXIS_GROUPS.has(g.id) ? `, ${axis}` : ''}`} unit={g.unit} digits={g.digits} height={g.id === 'rates' ? 210 : 140} marks={marks} {...(g.scale ? { scale: g.scale } : {})} />
      ))}
      <div className="split">
        <section>
          <h2>{d.timeline.stats}</h2>
          <div className={`scroll${log.busy ? ' stale' : ''}`}><table>
            <thead><tr><th scope="col">{d.timeline.channel}</th><th scope="col">{d.timeline.min}</th><th scope="col">{d.timeline.mean}</th><th scope="col">{d.timeline.max}</th><th scope="col">{d.timeline.rms}</th></tr></thead>
            <tbody>{rows.map(({ id, g }) => {
              const s = stats[id], k = g.scale ?? 1;
              return <tr key={id}><th scope="row">{channel(id)}{g.unit ? `, ${unit(g.unit)}` : ''}</th>{s ? [s.min, s.mean, s.max, s.rms].map((v, i) => <td key={i}>{num(v * k, g.digits)}</td>) : <td colSpan={4}>—</td>}</tr>;
            })}</tbody>
          </table></div>
        </section>
        <section>
          <h2>{d.timeline.events}</h2>
          {events.length ? <ol className="events">{events.slice(0, 200).map((e, i) => (
            <li key={i} className={e.kind}><button type="button" className="link" onClick={() => setView(log.id, { t0: e.t - 2, t1: e.t + 2 })}>{time(e.t)}</button><span>{eventText(d, e)}</span></li>
          ))}</ol> : <p>{d.timeline.noEvents}</p>}
        </section>
      </div>
    </div>
  );
}
