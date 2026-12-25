import { useMemo, useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import type { AxisSpectrum } from '../../dsp/analyze.ts';
import { applyToPsd, delayMs, type FilterSpec } from '../../dsp/filters.ts';
import { bandRms } from '../../dsp/spectrum.ts';
import { Heat } from '../plot/Heat.tsx';
import { Plot } from '../plot/Plot.tsx';
import { TimePlot } from '../plot/TimePlot.tsx';
import { dbRange, spectrumLine } from '../plot/spectrumLines.ts';
import type { Mark } from '../plot/types.ts';
import { Term } from '../bits.tsx';
import type { OpenLog } from '../store.ts';

export function Vibration({ log }: { log: OpenLog }) {
  const { d, num, val, unit } = useI18n();
  const a = log.report?.analysis;
  const [axis, setAxis] = useState<'roll' | 'pitch' | 'yaw'>('roll');
  const s = a?.spectra.find((x) => x.axis === axis);
  const fmax = s ? Math.min(1000, s.rate / 2) : 500;
  const dterm = axis !== 'yaw' ? a?.dterm[axis] : null;
  const lines = useMemo(() => {
    if (!s) return [];
    return [...(s.pre ? [spectrumLine('pre', d.vib.pre, 0, s.pre, fmax)] : []), ...(s.post ? [spectrumLine('post', d.vib.post, 1, s.post, fmax)] : [])];
  }, [s, fmax, d]);
  const marks = useMemo((): Mark[] => (s?.noise?.sources ?? []).slice(0, 4).map((x) => ({
    x: x.hz, label: x.origin === 'motor' ? `×${x.order}` : x.origin === 'fixed' ? d.vib.origin.fixed : '', tone: x.origin === 'fixed' ? 'critical' : 'neutral',
  })), [s, d]);
  if (!a) return <p className="wait" role="status">{d.strip.busy}</p>;
  const has = (id: string): boolean => log.meta.channels.some((c) => c.id === id);
  const clips = log.meta.channels.filter((c) => c.id.startsWith('clip.')).map((c) => c.id);
  const usable = !!s && (s.pre !== null || s.post !== null);
  // Резонанс поруч із гармонікою мотора: пояснюємо, як їх розрізнено
  const near = s?.heat ? s.noise?.sources.filter((x) => x.origin === 'fixed').flatMap((x) => s.noise!.sources.filter((y) => y.origin === 'motor' && Math.abs(y.hz - x.hz) < 0.1 * x.hz).map((y) => [x, y] as const))[0] : undefined;
  return (
    <div className={log.busy ? 'stale' : ''}>
      <h1>{d.vib.title}</h1>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label={d.pid.axis}>{(['roll', 'pitch', 'yaw'] as const).map((k) => <button key={k} type="button" aria-pressed={axis === k} onClick={() => setAxis(k)}>{k}</button>)}</div>
        <Term id="psd" /><Term id="harmonic" /><Term id="resonance" /><Term id="nyquist" />
      </div>
      {usable ? (
        <>
          <Plot title={`${d.vib.spectrum}, ${axis}`} unit="dB" lines={lines} x={[0, fmax]} y={dbRange(lines)} marks={marks} height={260} digits={0} xUnit="Hz" note={fill(d.vib.nyquist, { rate: num(s.rate), n: num(s.rate / 2) })} />
          <section>
            <h2>{d.vib.sources}</h2>
            {s.noise ? <p>{d.vib.basis[s.noise.basis]}</p> : null}
            {near ? <p>{fill(d.vib.near, { a: num(near[0].hz), b: num(near[1].hz) })}</p> : null}
            {s.noise?.sources.length ? (
              <div className="scroll"><table><thead><tr><th scope="col">{d.vib.kind}</th><th scope="col">{d.vib.hz}</th><th scope="col">{d.vib.amplitude}</th><th scope="col">{d.vib.presence}</th></tr></thead>
                <tbody>{s.noise.sources.map((x, i) => <tr key={i}><th scope="row">{fill(d.vib.origin[x.origin], { n: x.order ?? '' })}</th><td>{val(x.hz, 'Hz')}</td><td>{val(x.amplitude, '°/s', 1)}</td><td>{val(x.presence * 100, '%')}</td></tr>)}</tbody></table></div>
            ) : <p>{d.vib.noSources}</p>}
          </section>
          {s.heat ? <Heat s={s} title={`${d.vib.heat} (${d.vib[s.heat.stage]})`} note={d.vib.heatText} /> : null}
          {dterm ? <Plot title={`${d.vib.dterm}, ${axis}`} unit="dB" lines={[spectrumLine('d', d.vib.dterm, 3, dterm, Math.min(1000, a.dterm.rate / 2))]} x={[0, Math.min(1000, a.dterm.rate / 2)]} digits={0} xUnit="Hz" /> : null}
          <Simulator key={`${log.id}-${JSON.stringify(a.filters)}`} s={s} board={a.filters} rate={a.filterRate} measured={a.measuredDelayMs} fmax={fmax} dynNotch={log.meta.params.some(([n, v]) => n === 'dyn_notch_count' && Number(v.value) > 0)} />
        </>
      ) : <p className="empty-note">{d.vib.noFast}</p>}
      {has('vibe.x') ? <TimePlot log={log} ids={['vibe.x', 'vibe.y', 'vibe.z']} title={d.vib.vibe} unit="m/s²" digits={0} names={{ 'vibe.x': 'X', 'vibe.y': 'Y', 'vibe.z': 'Z' }} limits={[{ y: 30, label: `${d.vib.limitOk} ${unit('m/s²')}` }, { y: 60, label: `${d.vib.limitBad} ${unit('m/s²')}` }]} /> : null}
      {clips.length ? <TimePlot log={log} ids={clips} title={d.vib.clip} unit="" digits={0} height={130} /> : null}
    </div>
  );
}

/** Число в межах. Поза ними значення не діє, і це видно: симулятор не рахує фільтр, якого не буває. */
function Num({ value, min, max, step, onChange }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const good = (x: string): boolean => x !== '' && Number(x) >= min && Number(x) <= max;
  const bad = text !== null && !good(text);
  return <><input type="number" min={min} max={max} step={step} value={text ?? value} aria-invalid={bad} onChange={(e) => { const x = e.target.value; setText(good(x) ? null : x); if (good(x)) onChange(Number(x)); }} onBlur={() => setText(null)} />{bad ? <small className="bad-text">{min}–{max}</small> : null}</>;
}

const KINDS = ['pt1', 'pt2', 'pt3', 'biquad', 'notch'] as const;

function Simulator({ s, board, rate, measured, fmax, dynNotch }: { dynNotch: boolean; s: AxisSpectrum; board: FilterSpec[]; rate: number; measured: number | null; fmax: number }) {
  const { d, val, num, unit } = useI18n();
  const [list, setList] = useState<FilterSpec[]>(board);
  const pre = s.pre;
  const calc = useMemo(() => {
    if (!pre) return null;
    const run = (f: FilterSpec[]): { psd: { df: number; p: Float64Array; windows: number }; delay: number; noise: number } => {
      const psd = { df: pre.df, p: applyToPsd(pre.p, pre.df, f, rate, s.moments), windows: pre.windows };
      return { psd, delay: delayMs(f, rate, 15, s.moments, pre.df), noise: bandRms(psd, 60, s.rate / 2) };
    };
    return { now: run(board), next: run(list) };
  }, [pre, board, list, rate, s.rate, s.moments]);
  const lines = useMemo(() => (pre && calc ? [spectrumLine('pre', d.vib.pre, 0, pre, fmax), spectrumLine('now', d.vib.now, 1, calc.now.psd, fmax), spectrumLine('next', d.vib.predicted, 2, calc.next.psd, fmax, 700, true)] : []), [pre, calc, d, fmax]);
  const set = (i: number, f: FilterSpec): void => setList(list.map((x, k) => (k === i ? f : x)));
  const pristine = list === board;
  /** Фільтр, що ходить за обертами або газом: його частота — не число, а правило. */
  const live = (f: FilterSpec): string => (f.kind === 'dynnotch' ? `${d.vib.seeks} ${num(f.min)}–${num(f.max)} ${unit('Hz')}` : 'track' in f && f.track ? fill(f.track.by === 'throttle' ? d.vib.byThrottle : d.vib.byRpm, { n: f.track.order }) : 'dyn' in f && f.dyn ? `${num(f.dyn.min)}–${num(f.dyn.max)} ${unit('Hz')}` : '');
  return (
    <section className="sim">
      <h2>{d.vib.sim}</h2>
      <p>{d.vib.simText}</p>
      {!calc ? <p className="empty-note">{d.vib.needRaw}</p> : (
        <>
          <div className="sim-grid">
            <div className="filters">
              {list.map((f, i) => {
                const upd = (n: FilterSpec): void => set(i, n);
                return (
                  <div key={i} className="filter">
                    <label>{d.vib.type}<select value={f.kind} disabled={f.kind === 'apnotch' || f.kind === 'dynnotch'} onChange={(e) => {
                      const kind = e.target.value as (typeof KINDS)[number];
                      upd(kind === 'notch' ? { kind, hz: Math.round(f.hz), q: 5 } : { kind, hz: Math.round(f.hz) });
                    }}>{f.kind === 'apnotch' ? <option value="apnotch">notch</option> : f.kind === 'dynnotch' ? <option value="dynnotch">dynamic notch</option> : KINDS.map((k) => <option key={k} value={k}>{k === 'biquad' ? 'BIQUAD' : k === 'notch' ? 'notch' : k.toUpperCase()}</option>)}</select></label>
                    <label>{d.vib.cutoff}{live(f) ? '' : ', '}{live(f) ? <output>{live(f)}</output> : <>{unit('Hz')}<Num value={Math.round(f.hz)} min={5} max={Math.floor(rate / 2) - 1} step={5} onChange={(hz) => upd({ ...f, hz })} /></>}</label>
                    {f.kind === 'notch' || f.kind === 'dynnotch' ? <label>{d.vib.q}<Num value={Math.round(f.q * 100) / 100} min={0.5} max={20} step={0.5} onChange={(q) => upd({ ...f, q })} /></label> : null}
                    {f.kind === 'dynnotch' ? <label>{d.vib.count}<Num value={f.count} min={1} max={5} step={1} onChange={(count) => upd({ ...f, count: Math.round(count) })} /></label> : null}
                    {f.kind === 'apnotch' ? <label>{d.vib.bw}, {unit('Hz')}<Num value={Math.round(f.bw)} min={5} max={250} step={5} onChange={(bw) => upd({ ...f, bw })} /></label> : null}
                    {live(f) && f.kind !== 'dynnotch' ? <button type="button" className="small" onClick={() => upd('track' in f && f.track ? ({ ...f, hz: Math.round(f.hz), track: undefined } as FilterSpec) : ({ kind: f.kind, hz: Math.round(f.hz) } as FilterSpec))}>{d.vib.freeze}</button> : null}
                    <button type="button" className="small" onClick={() => setList(list.filter((_, k) => k !== i))}>{d.vib.removeFilter}</button>
                  </div>
                );
              })}
              <div className="actions"><button type="button" className="small" onClick={() => setList([...list, { kind: 'notch', hz: 150, q: 5 }])}>{d.vib.add}</button><button type="button" className="small" disabled={pristine} onClick={() => setList(board)}>{d.vib.resetFilters}</button></div>
            </div>
            <dl className="facts sim-out">
              <div><dt>{d.vib.simDelay}</dt><dd aria-live="polite">{val(calc.next.delay, 'ms', 2)}<small>{fill(d.vib.was, { v: val(calc.now.delay, 'ms', 2) })}</small></dd></div>
              <div><dt>{d.vib.simNoise}</dt><dd>{val(calc.next.noise, '°/s', 2)}<small>{fill(d.vib.was, { v: val(calc.now.noise, '°/s', 2) })}</small></dd></div>
            </dl>
          </div>
          <Plot title={d.vib.spectrum} unit="dB" lines={lines} x={[0, fmax]} y={dbRange(lines.slice(0, 2))} height={230} digits={0} xUnit="Hz" />
          <p className="muted">{measured !== null ? `${fill(d.vib.measured, { v: num(measured, 2) })}. ` : ''}{d.vib.simDyn} {dynNotch ? d.vib.simDynNotch : ''} {d.vib.simWarn}</p>
        </>
      )}
    </section>
  );
}
