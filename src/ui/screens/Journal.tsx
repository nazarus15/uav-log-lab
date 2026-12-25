import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import { all, backup, put, readBackup, remove, restore, type FlightRecord } from '../../storage/db.ts';
import { download, faultName } from '../bits.tsx';
import { Plot } from '../plot/Plot.tsx';
import { loadProfiles, useStore } from '../store.ts';

const METRICS: { id: keyof FlightRecord['metrics']; unit: string; digits: number }[] = [
  { id: 'noise', unit: '°/s', digits: 2 }, { id: 'vibe', unit: 'm/s²', digits: 0 }, { id: 'resistance', unit: 'mΩ', digits: 0 }, { id: 'minCell', unit: 'V', digits: 2 },
  { id: 'hoverAmps', unit: 'A', digits: 1 }, { id: 'usedMah', unit: 'mAh', digits: 0 }, { id: 'overshoot', unit: '%', digits: 0 }, { id: 'delay', unit: 'ms', digits: 2 },
];

export function Journal() {
  const { d, time, num } = useI18n();
  const profiles = useStore((s) => s.profiles);
  const [rows, setRows] = useState<FlightRecord[] | null>(null);
  const [craft, setCraft] = useState('');
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(() => all('flights').then((r) => setRows(r.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))), () => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  const crafts = useMemo(() => [...new Set((rows ?? []).map((r) => r.craft))], [rows]);
  const list = (rows ?? []).filter((r) => !craft || r.craft === craft);
  const change = async (r: FlightRecord, p: Partial<FlightRecord>): Promise<void> => {
    const next = { ...r, ...p };
    setRows((x) => (x ?? []).map((q) => (q.id === r.id ? next : q)));
    await put('flights', next);
  };
  const take = async (f: File): Promise<void> => {
    const b = readBackup(await f.text());
    if (!b) return setMsg({ bad: true, text: d.journal.badImport });
    await restore(b);
    await Promise.all([load(), loadProfiles()]);
    setMsg({ bad: false, text: fill(d.journal.imported, { f: b.flights.length, p: b.profiles.length, d: b.drafts.length }) });
  };
  return (
    <div>
      <h1>{d.journal.title}</h1>
      <p className="lead">{d.journal.lead}</p>
      <div className="toolbar">
        {crafts.length > 1 ? <label>{d.journal.craft}<select value={craft} onChange={(e) => setCraft(e.target.value)}><option value="">{d.journal.allCrafts}</option>{crafts.map((c) => <option key={c}>{c}</option>)}</select></label> : null}
        <button type="button" onClick={() => void backup().then((b) => download('uav-log-lab-backup.json', JSON.stringify(b, null, 1), 'application/json'))}>{d.journal.export}</button>
        <input ref={input} id="backup-file" type="file" hidden accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f); }} />
        <button type="button" onClick={() => input.current?.click()}>{d.journal.import}</button>
      </div>
      {msg ? <p role="status" className={`callout${msg.bad ? ' bad' : ''}`}>{msg.text}</p> : null}
      {rows && !rows.length ? <div className="empty"><h2>{d.journal.empty}</h2><p>{d.journal.emptyText}</p></div> : null}
      {list.length ? (
        <div className="scroll"><table className="journal">
          <thead><tr><th scope="col">{d.journal.date}</th><th scope="col">{d.journal.flight}</th><th scope="col">{d.journal.result}</th><th scope="col">{d.journal.note}</th><th /></tr></thead>
          <tbody>{[...list].reverse().map((r) => (
            <tr key={r.id}>
              <td><input type="date" value={r.date} aria-label={d.journal.date} onChange={(e) => e.target.value && void change(r, { date: e.target.value })} /></td>
              <th scope="row">{r.craft}<small>{r.file} · {time(r.duration)}{r.craftId ? ` · ${profiles.find((p) => p.id === r.craftId)?.name ?? ''}` : ''}</small></th>
              <td>{r.critical || r.warnings ? `${r.critical} ${d.journal.c}, ${r.warnings} ${d.journal.w}` : d.journal.clean}<small>{r.rules.slice(0, 3).filter((x) => x in d.rules).map((x) => faultName(d, x)).join('; ')}</small></td>
              <td><input value={r.note} aria-label={d.journal.note} onChange={(e) => void change(r, { note: e.target.value })} /></td>
              <td><button type="button" className="small" onClick={() => { if (confirm(d.journal.confirmDelete)) void remove('flights', r.id).then(load); }}>{d.app.delete}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : null}
      {list.length ? <h2>{d.journal.trends}</h2> : null}
      {list.length === 1 || (crafts.length > 1 && !craft) ? <p className="muted">{crafts.length > 1 && !craft ? d.journal.craft : d.journal.needMore}</p> : null}
      {list.length > 1 && (craft || crafts.length === 1) ? <div className="split">{METRICS.map((m) => {
        const pts = list.flatMap((r, i) => (r.metrics[m.id] !== undefined ? [{ i: i + 1, v: r.metrics[m.id]! }] : []));
        const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v)), c = (lo + hi) / 2;
        // Вісь не вужча за 30 % значення: інакше розкид між польотами виглядає тенденцією
        const h = Math.max((hi - lo) * 0.6, Math.abs(c) * 0.15, 10 ** -m.digits);
        return pts.length > 1 ? <Plot key={m.id} y={[c - h, c + h]} xWhole title={d.journal.metrics[m.id]} unit={m.unit} digits={m.digits} height={130} x={[0.7, list.length + 0.3]} lines={[{ id: m.id, label: d.journal.metrics[m.id], color: 1, x: pts.map((p) => p.i), y: pts.map((p) => p.v) }]} note={`${list[0]!.date} … ${list[list.length - 1]!.date}: ${num(pts[0]!.v, m.digits)} → ${num(pts[pts.length - 1]!.v, m.digits)}`} /> : null;
      })}</div> : null}
    </div>
  );
}
