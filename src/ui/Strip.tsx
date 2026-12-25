import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { fill, useI18n } from '../i18n/index.ts';
import type { Finding } from '../rules/types.ts';
import { findingTitle } from './bits.tsx';
import { cursor } from './plot/cursor.ts';
import { useThemeKey, useWidth } from './plot/Plot.tsx';
import { useSeries } from './plot/TimePlot.tsx';
import { timeTicks } from './plot/types.ts';
import { MIN_VIEW, setProfile, setView, useStore, type OpenLog } from './store.ts';

/** Смуга польоту: режими, газ, знахідки та відрізок, для якого рахується весь аналіз. */
export function Strip({ log }: { log: OpenLog }) {
  const { d, time, lang } = useI18n();
  const { meta, view } = log;
  const total = meta.duration;
  const profiles = useStore((s) => s.profiles);
  const [box, width] = useWidth();
  const canvas = useRef<HTMLCanvasElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const theme = useThemeKey();
  const whole = useRef({ t0: 0, t1: total }).current;
  const [trace] = useSeries(log, ['throttle'], whole, 500);
  const drag = useRef<{ kind: 'new' | 'a' | 'b' | 'move'; at: number; v0: number; v1: number } | null>(null);

  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || width < 10) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(40 * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!trace) return;
    g.fillStyle = getComputedStyle(c).getPropertyValue('--trace');
    g.beginPath();
    g.moveTo(0, 40);
    trace.max.forEach((v, i) => g.lineTo((trace.t[i]! / total) * width, 40 - Math.max(0, Math.min(1, v)) * 36));
    g.lineTo(width, 40);
    g.fill();
  }, [trace, width, total, theme]);

  useEffect(() => cursor.subscribe((t) => {
    const el = line.current;
    if (!el) return;
    el.hidden = t === null;
    if (t !== null) el.style.left = `${(t / total) * 100}%`;
  }), [total]);

  const at = (e: PointerEvent): number => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
  };
  const down = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = at(e);
    const role = (e.target as HTMLElement).dataset.part;
    const full = view.t0 <= 0 && view.t1 >= total;
    drag.current = { kind: role === 'a' || role === 'b' ? role : role === 'move' && !full ? 'move' : 'new', at: t, v0: view.t0, v1: view.t1 };
  };
  const move = (e: PointerEvent): void => {
    const s = drag.current;
    if (!s) return;
    const t = at(e);
    if (s.kind === 'new') {
      if (Math.abs(t - s.at) > total * 0.005) setView(log.id, { t0: Math.min(s.at, t), t1: Math.max(s.at, t) });
    } else if (s.kind === 'move') setView(log.id, { t0: s.v0 + t - s.at, t1: s.v1 + t - s.at });
    else if (s.kind === 'a') setView(log.id, { t0: Math.min(t, s.v1 - MIN_VIEW), t1: s.v1 });
    else setView(log.id, { t0: s.v0, t1: Math.max(t, s.v0 + MIN_VIEW) });
  };
  const nudge = (part: 'a' | 'b' | 'move') => (e: KeyboardEvent): void => {
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    const s = dir * total * (e.shiftKey ? 0.05 : 0.01);
    if (part === 'a') setView(log.id, { t0: Math.max(0, Math.min(view.t1 - MIN_VIEW, view.t0 + s)), t1: view.t1 });
    else if (part === 'b') setView(log.id, { t0: view.t0, t1: Math.min(total, Math.max(view.t0 + MIN_VIEW, view.t1 + s)) });
    else setView(log.id, { t0: view.t0 + s, t1: view.t1 + s });
  };
  const pct = (t: number): string => `${(t / total) * 100}%`;
  const air = meta.air;
  const fired = (log.report?.findings ?? []).filter((f): f is Finding & { outcome: { status: 'fired' } } => f.outcome.status === 'fired');
  const marks = fired.flatMap((f) => {
    if (f.outcome.times) return f.outcome.times.map((r) => ({ f, ...r }));
    const e = f.outcome.evidence.find((x) => x.t0 !== undefined);
    return e && (e.t1 === undefined || e.t1 - e.t0! < total * 0.8) ? [{ f, t0: e.t0!, t1: e.t1 ?? e.t0! }] : [];
  });

  return (
    <section className="strip" aria-label={d.strip.title} lang={lang}>
      <div className="strip-tools">
        <span className="strip-range" aria-live="polite">{fill(d.strip.range, { a: time(view.t0), b: time(view.t1) })}</span>
        <button type="button" className="small" onClick={() => setView(log.id, { t0: 0, t1: total })} disabled={view.t0 <= 0 && view.t1 >= total}>{d.strip.whole}</button>
        {air.length && (air[0]!.t0 > 1 || air[air.length - 1]!.t1 < total - 1) ? <button type="button" className="small" onClick={() => setView(log.id, { t0: air[0]!.t0, t1: air[air.length - 1]!.t1 })}>{d.strip.air}</button> : null}
        <span className={`busy${log.busy ? ' on' : ''}`} role="status">{log.busy ? d.strip.busy : ''}</span>
        <label className="strip-profile">{d.strip.profile}
          <select value={log.profileId ?? ''} onChange={(e) => setProfile(log.id, e.target.value || null)}>
            <option value="">{d.strip.noProfile}</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <div className="strip-modes" aria-hidden="true">
        {meta.modes.map((m, i) => <span key={`${m.t0}-${i}`} className={`mode m${i % 2}`} style={{ left: pct(m.t0), width: pct(m.t1 - m.t0) }} title={m.name}>{m.name}</span>)}
      </div>
      <div className="strip-box" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <canvas ref={canvas} aria-hidden="true" />
        {marks.map(({ f, t0, t1 }) => <i key={`${f.rule}${t0}`} className={`strip-mark ${f.outcome.severity}`} style={{ left: pct(t0), width: `max(3px, ${pct(t1 - t0)})` }} title={`${findingTitle(d, f)} · ${time(t0)}`} />)}
        <div className="shade" style={{ left: 0, width: pct(view.t0) }} /><div className="shade" style={{ left: pct(view.t1), right: 0 }} />
        <div className="window" style={{ left: pct(view.t0), width: pct(view.t1 - view.t0) }} data-part="move" tabIndex={0} role="slider" aria-label={d.strip.move} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(view.t0)} aria-valuetext={`${time(view.t0)}–${time(view.t1)}`} onKeyDown={nudge('move')} />
        <span className="grip a" style={{ left: pct(view.t0) }} data-part="a" tabIndex={0} role="slider" aria-label={d.strip.start} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(view.t0)} aria-valuetext={time(view.t0)} onKeyDown={nudge('a')} />
        <span className="grip b" style={{ right: pct(total - view.t1) }} data-part="b" tabIndex={0} role="slider" aria-label={d.strip.end} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(view.t1)} aria-valuetext={time(view.t1)} onKeyDown={nudge('b')} />
        <div ref={line} className="strip-cursor" hidden />
      </div>
      <div className="strip-axis" aria-hidden="true">{timeTicks(0, total, Math.max(2, width / 110)).map((t) => t < total * 0.97 ? <span key={t} style={{ left: pct(t) }}>{`${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`}</span> : null)}</div>
      <p className="strip-hint">{d.strip.hint}</p>
    </section>
  );
}
