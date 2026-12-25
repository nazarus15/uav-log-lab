import { useMemo, useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import type { StepResult } from '../../dsp/step.ts';
import { Facts, Term } from '../bits.tsx';
import { Plot } from '../plot/Plot.tsx';
import { TimePlot } from '../plot/TimePlot.tsx';
import { stepLines } from '../plot/stepLines.ts';
import type { OpenLog } from '../store.ts';

export function StepBlock({ r, axis }: { r: StepResult | null; axis: string }) {
  const { d, val, num } = useI18n();
  const lines = useMemo(() => (r?.ok ? stepLines(axis, axis, 1, r.step) : []), [r, axis]);
  if (!r) return <p className="empty-note">{axis}: {d.pid.noData}</p>;
  if (!r.ok) return <p className="empty-note"><b>{axis}.</b> {fill(d.pid.noStep[r.reason], { v: num(r.maxInput), r: num(r.rate) })}</p>;
  const s = r.step;
  return (
    <div className="step">
      <Plot title={`${d.pid.step}, ${axis}`} unit="" lines={lines} x={[0, s.t[s.t.length - 1]!]} y={[0, Math.max(1.4, 1.1 + s.overshoot)]} limits={[{ y: 1, label: d.pid.ideal }]} digits={2} xUnit="ms" height={210} legend={false} />
      <Facts rows={[
        [d.pid.overshoot, val(s.overshoot * 100, '%')], [d.pid.rise, val(s.riseMs, 'ms')], [d.pid.delay, val(s.delayMs, 'ms')],
        [d.pid.coherence, num(s.coherence, 2), `${d.pid.quality[s.quality]}, ${d.pid.windows}: ${s.windows}`],
      ]} />
    </div>
  );
}

export function Pid({ log }: { log: OpenLog }) {
  const { d, val, num } = useI18n();
  const [axis, setAxis] = useState<'roll' | 'pitch' | 'yaw'>('roll');
  const a = log.report?.analysis;
  if (!a) return <p className="wait" role="status">{d.strip.busy}</p>;
  const has = (id: string): boolean => log.meta.channels.some((c) => c.id === id);
  const parts = ['pidP', 'pidI', 'pidD', 'pidF'].map((k) => `${k}.${axis}`).filter(has);
  const motors = log.meta.channels.filter((c) => c.id.startsWith('motor.')).map((c) => c.id);
  const t = a.tracking[axis];
  return (
    <div className={log.busy ? 'stale' : ''}>
      <h1>{d.pid.title}</h1>
      <div className="toolbar"><Term id="step" /><Term id="overshoot" /><Term id="coherence" /><Term id="setpoint" /></div>
      <p>{d.pid.stepText}</p>
      <div className="split">{(['roll', 'pitch'] as const).map((k) => <StepBlock key={k} r={a.steps[k]} axis={k} />)}</div>
      <div className="toolbar"><div className="segmented" role="group" aria-label={d.pid.axis}>{(['roll', 'pitch', 'yaw'] as const).map((k) => <button key={k} type="button" aria-pressed={axis === k} onClick={() => setAxis(k)}>{k}</button>)}</div></div>
      {has(`gyro.${axis}`) ? <TimePlot log={log} ids={[`gyro.${axis}`, `setpoint.${axis}`].filter(has)} title={`${d.pid.tracking}, ${axis}`} unit="°/s" digits={0} height={220} {...(t ? { note: `${d.pid.error}: ${val(t.err.rms, '°/s', 1)}` } : {})} /> : null}
      {parts.length ? <TimePlot log={log} ids={parts} title={`${d.pid.parts}, ${axis}`} unit="%" digits={1} names={Object.fromEntries(parts.map((p) => [p, { pidP: 'P', pidI: 'I', pidD: 'D', pidF: 'FF' }[p.split('.')[0]!] ?? p]))} /> : null}
      {motors.length ? <TimePlot log={log} ids={motors} title={d.pid.motors} unit="%" digits={0} {...(a.motors ? { note: fill(d.pid.saturationText, { p: num(a.motors.saturated * 100, 1) }) } : {})} /> : null}
    </div>
  );
}
