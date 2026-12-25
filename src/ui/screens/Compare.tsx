import { useEffect, useMemo, useRef, useState } from 'react';
import { alignManoeuvres, changeCount, compare, type Verdict, type Metric } from '../../compare/compare.ts';
import type { Analysis } from '../../dsp/analyze.ts';
import { fill, useI18n } from '../../i18n/index.ts';
import { diffParams, expandBetaflight } from '../../model/paramFile.ts';
import type { Range } from '../../model/series.ts';
import type { Envelope, Report } from '../../workers/protocol.ts';
import { Empty, Sign, type Tone } from '../bits.tsx';
import { Plot } from '../plot/Plot.tsx';
import { dbRange, spectrumLine } from '../plot/spectrumLines.ts';
import { stepLines } from '../plot/stepLines.ts';
import type { Line } from '../plot/types.ts';
import { vibeOf } from '../record.ts';
import { getState, openScenario, useStore, type OpenLog } from '../store.ts';
import { openAndShow } from './Home.tsx';

type Align = 'air' | 'range' | 'manoeuvre';
interface Result { a: Report; b: Report; ra: Range; rb: Range; info: string; volts: [Envelope[], Envelope[]] }
const TONE: Record<Verdict, Tone> = { better: 'ok', worse: 'critical', same: 'notice', mixed: 'warning', incomparable: 'nodata' };

async function analysed(log: OpenLog, r: Range): Promise<Report> {
  return log.client.call('analyze', { range: r, profile: getState().profiles.find((p) => p.id === log.profileId) ?? null });
}
const airOf = (l: OpenLog): Range => (l.meta.air.length ? { t0: l.meta.air[0]!.t0, t1: l.meta.air[l.meta.air.length - 1]!.t1 } : { t0: 0, t1: l.meta.duration });

export function Compare() {
  const { d, num, unit } = useI18n();
  const logs = useStore((s) => s.logs);
  const [ids, setIds] = useState<[string, string]>(['', '']);
  const [align, setAlign] = useState<Align>('air');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const a = logs.find((l) => l.id === ids[0]) ?? logs[logs.length - 2] ?? logs[0];
  const b = logs.find((l) => l.id === ids[1] && l.id !== a?.id) ?? logs.filter((l) => l.id !== a?.id).at(-1);
  const viewKey = align === 'range' ? `${a?.view.t0},${a?.view.t1},${b?.view.t0},${b?.view.t1}` : '';
  const pair = useRef({ a, b });
  pair.current = { a, b };

  useEffect(() => {
    const { a: x, b: y } = pair.current;
    if (!x || !y) {
      setResult(null);
      return undefined;
    }
    let live = true;
    setBusy(true);
    const work = async (): Promise<Result> => {
      let ra = align === 'range' ? x.view : airOf(x), rb = align === 'range' ? y.view : airOf(y);
      let info = '';
      if (align === 'manoeuvre') {
        const dt = 0.1;
        const [ta, tb] = await Promise.all([x, y].map((l, i) => l.client.call('resampled', { id: 'throttle', ...(i ? rb : ra), dt })));
        const m = ta && tb ? alignManoeuvres(ta, tb, dt) : null;
        if (m && m.r >= 0.6) {
          const a0 = Math.max(ra.t0, rb.t0 + (ra.t0 - rb.t0) + m.shift);
          const b0 = a0 - (ra.t0 - rb.t0) - m.shift;
          const len = Math.min(ra.t1 - a0, rb.t1 - b0);
          ra = { t0: a0, t1: a0 + len };
          rb = { t0: b0, t1: b0 + len };
          info = fill(d.cmp.alignInfo, { r: num(m.r, 2), s: num(len) });
        } else info = fill(d.cmp.alignFail, { r: num(m?.r ?? 0, 2) });
      }
      const [pa, pb, va, vb] = await Promise.all([analysed(x, ra), analysed(y, rb), x.client.call('series', { ids: ['vbat'], ...ra, bins: 500 }), y.client.call('series', { ids: ['vbat'], ...rb, bins: 500 })]);
      return { a: pa, b: pb, ra, rb, info, volts: [va, vb] };
    };
    work().then((r) => { if (live) { setResult(r); setBusy(false); } }, () => live && setBusy(false));
    return () => { live = false; };
  }, [a?.id, b?.id, a?.profileId, b?.profileId, align, viewKey, d, num]);

  const cmp = useMemo(() => {
    if (!result || !a || !b) return null;
    return compare({ stack: a.meta.stack, craft: a.meta.craft, analysis: result.a.analysis, vibe: vibeOf(result.a) }, { stack: b.meta.stack, craft: b.meta.craft, analysis: result.b.analysis, vibe: vibeOf(result.b) });
  }, [result, a, b]);
  const diff = useMemo(() => {
    if (!a || !b || a.meta.stack !== b.meta.stack) return [];
    const [x, y] = [a, b].map((l) => (l.meta.stack === 'betaflight' ? expandBetaflight(new Map(l.meta.params)) : new Map(l.meta.params)));
    return diffParams(x!, y!);
  }, [a, b]);

  // Наростання й перерегулювання змінилися в різні боки: compare() не вважає це погіршенням, тож кажемо про обмін прямо
  const trade = ((): { rise: Metric; over: Metric } | null => {
    const rise = cmp?.metrics.find((m) => m.id === 'rise'), over = cmp?.metrics.find((m) => m.id === 'overshoot');
    return rise && over && rise.verdict !== 'same' && over.verdict !== 'same' && rise.verdict !== over.verdict ? { rise, over } : null;
  })();

  if (!a || !b) {
    return (
      <Empty title={d.cmp.title} text={d.cmp.lead}>
        <p>{d.cmp.needTwo}. {fill(d.cmp.needTwoText, { n: logs.length })}</p>
        <div className="actions">
          <input ref={input} type="file" multiple hidden accept=".bin,.bbl,.bfl,.log,.txt" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; void openAndShow(list); }} />
          <button type="button" className="primary" onClick={() => input.current?.click()}>{d.home.choose}</button>
          <button type="button" onClick={() => void openScenario('before', d.cmp.a).then(() => openScenario('after', d.cmp.b))}>{d.cmp.demoPair}</button>
        </div>
      </Empty>
    );
  }
  const names: [string, string] = [a.name === d.cmp.a ? d.cmp.a : `${d.cmp.a}: ${a.name}`, b.name === d.cmp.b ? d.cmp.b : `${d.cmp.b}: ${b.name}`];
  const spectra = (axis: 'roll' | 'pitch'): { lines: Line[]; fmax: number } => {
    const [x, y] = [result?.a.analysis, result?.b.analysis].map((r) => r?.spectra.find((s) => s.axis === axis));
    const fmax = Math.min(1000, x?.rate ? x.rate / 2 : 1000, y?.rate ? y.rate / 2 : 1000);
    return { fmax, lines: [x, y].flatMap((s, i) => { const p = s?.post ?? s?.pre; return p ? [spectrumLine(String(i), names[i]!, i + 1, p, fmax)] : []; }) };
  };
  const steps = (axis: 'roll' | 'pitch'): Line[] => [result?.a.analysis, result?.b.analysis].flatMap((r: Analysis | undefined, i) => { const s = r?.steps[axis]; return s?.ok ? stepLines(String(i), names[i]!, i + 1, s.step) : []; });
  const changes = changeCount(diff);
  return (
    <div className="compare">
      <h1>{d.cmp.title}</h1>
      <div className="toolbar">
        {([0, 1] as const).map((i) => (
          <label key={i}>{i ? d.cmp.b : d.cmp.a}<select value={(i ? b : a).id} onChange={(e) => { const n: [string, string] = [a.id, b.id]; const was = n[i]; n[i] = e.target.value; if (n[0] === n[1]) n[1 - i] = was; setIds(n); }}>{logs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        ))}
        <button type="button" onClick={() => setIds([b.id, a.id])}>{d.cmp.swap}</button>
        <label>{d.cmp.align}<select value={align} onChange={(e) => setAlign(e.target.value as Align)}>{(['air', 'manoeuvre', 'range'] as const).map((k) => <option key={k} value={k}>{d.cmp.alignModes[k]}</option>)}</select></label>
        <span role="status" className={`busy${busy ? ' on' : ''}`}>{busy ? d.cmp.working : ''}</span>
      </div>
      {result && cmp ? (
        <div className={busy ? 'stale' : ''}>
          <header className={`verdict ${TONE[cmp.verdict]}`}><Sign tone={TONE[cmp.verdict]} /><div><h2>{d.cmp.verdict[cmp.verdict]}</h2>
            {cmp.reasons.length ? <ul>{cmp.reasons.map((r) => <li key={r}>{d.cmp.reasons[r]}</li>)}</ul> : null}
            {cmp.verdict !== 'incomparable' ? <p>{(['better', 'worse'] as const).flatMap((k) => { const m = cmp.metrics.filter((x) => x.verdict === k); return m.length ? [`${d.cmp[k]}: ${m.map((x) => d.cmp.metrics[x.id].toLowerCase()).join(', ')}`] : []; }).join('. ')}</p> : null}
            {trade ? <p>{fill(trade.over.verdict === 'better' ? d.cmp.tradeoff : d.cmp.tradeoffBack, { a: num(trade.rise.a), b: num(trade.rise.b), c: num(trade.over.a), e: num(trade.over.b) })}</p> : null}
            <p>{changes === 0 ? d.cmp.zero : changes === 1 ? d.cmp.one : fill(d.cmp.many, { n: changes })}</p></div></header>
          {result.info ? <p>{result.info}</p> : null}
          <div className="split">
            <section><h2>{d.cmp.metric}</h2><div className="scroll"><table><thead><tr><th scope="col">{d.cmp.metric}</th><th scope="col">{d.cmp.a}</th><th scope="col">{d.cmp.b}</th><th scope="col">{d.cmp.result}</th></tr></thead>
              <tbody>{cmp.metrics.map((m) => <tr key={m.id}><th scope="row">{d.cmp.metrics[m.id]}, {unit(m.unit)}</th><td>{num(m.a, m.digits)}</td><td>{num(m.b, m.digits)}</td><td className={`res ${m.verdict}`}>{m.verdict === 'same' ? '≈' : m.b < m.a ? '↓' : '↑'} {d.cmp[m.verdict]}</td></tr>)}</tbody></table></div><p className="muted">{d.cmp.tolerance}</p></section>
            <section><h2>{d.cmp.params}</h2>{diff.length ? <div className="scroll"><table><thead><tr><th scope="col">{d.par.name}</th><th scope="col">{d.cmp.a}</th><th scope="col">{d.cmp.b}</th></tr></thead><tbody>{diff.map((x) => <tr key={x.name}><th scope="row" className="code">{x.name}</th><td>{x.a ?? '—'}</td><td>{x.b ?? '—'}</td></tr>)}</tbody></table></div> : <p>{d.par.noDiff}</p>}</section>
          </div>
          <div className="split">{(['roll', 'pitch'] as const).map((k) => { const s = steps(k); return s.length ? <Plot key={k} title={`${d.cmp.step}, ${k}`} unit="" lines={s} x={[0, s[0]!.x[s[0]!.x.length - 1]!]} limits={[{ y: 1, label: d.pid.ideal }]} digits={2} xUnit="ms" height={220} /> : null; })}</div>
          <div className="split">{(['roll', 'pitch'] as const).map((k) => { const s = spectra(k); return s.lines.length ? <Plot key={k} title={`${d.cmp.spectra}, ${k}`} unit="dB" lines={s.lines} x={[0, s.fmax]} y={dbRange(s.lines)} digits={0} xUnit="Hz" height={220} /> : null; })}</div>
          {result.volts.every((v) => v.length) ? <Plot title={d.cmp.powerChart} unit="V" digits={2} xDigits={0} xUnit="s" x={[0, Math.max(result.ra.t1 - result.ra.t0, result.rb.t1 - result.rb.t0)]} lines={result.volts.map((v, i) => ({ id: String(i), label: names[i]!, color: i + 1, x: v[0]!.t.map((t) => t - (i ? result.rb : result.ra).t0), y: v[0]!.min, y2: v[0]!.max }))} /> : null}
        </div>
      ) : null}
    </div>
  );
}
