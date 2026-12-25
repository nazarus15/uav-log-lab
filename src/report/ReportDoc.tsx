import { fill, useI18n } from '../i18n/index.ts';
import type { Draft } from '../storage/db.ts';
import type { CraftProfile } from '../model/types.ts';
import type { Envelope, Meta, Report } from '../workers/protocol.ts';
import { findingTitle, gapHow, findingText } from '../ui/bits.tsx';
import { spectrumLine, dbRange } from '../ui/plot/spectrumLines.ts';
import { stepLines } from '../ui/plot/stepLines.ts';
import { toLines } from '../ui/plot/TimePlot.tsx';
import { verdictOf } from '../ui/verdict.ts';
import { PARAMS, isKnown } from '../knowledge/params.ts';
import { SvgPlot } from './SvgPlot.tsx';

export interface ReportInput {
  title: string;
  fields: Draft['fields'];
  meta: Meta;
  report: Report;
  profile: CraftProfile | null;
  series: Envelope[];
  synthetic: boolean;
  date: string;
}

/** Увесь звіт: дані й докази заповнені, від людини — лише висновки. */
export function ReportDoc({ title, fields, meta, report, profile, series, synthetic, date }: ReportInput) {
  const { d, val, time, evidence, limit, channel } = useI18n();
  const { analysis: a, findings } = report;
  const v = verdictOf(findings);
  const fired = findings.filter((f) => f.outcome.status === 'fired');
  const labels = d.evidence as Record<string, string>;
  const pick = (...ids: string[]): Envelope[] => ids.flatMap((id) => series.filter((s) => s.id === id));
  const range: [number, number] = [a.range.t0, a.range.t1];
  const marks = fired.flatMap((f) => (f.outcome.status === 'fired' ? f.outcome.evidence.filter((e) => e.t0 !== undefined && (e.t1 === undefined || e.t1 - e.t0 < (range[1] - range[0]) * 0.8)).slice(0, 1).map((e) => ({ x: e.t0!, label: '', tone: f.outcome.status === 'fired' && f.outcome.severity === 'critical' ? 'critical' as const : 'warning' as const })) : []));
  const worst = [...a.spectra].filter((s) => s.pre || s.post).sort((x, y) => Math.max(0, ...(y.noise?.sources.map((q) => q.amplitude) ?? [])) - Math.max(0, ...(x.noise?.sources.map((q) => q.amplitude) ?? [])))[0];
  const spec = worst ? [...(worst.pre ? [spectrumLine('pre', d.vib.pre, 0, worst.pre, Math.min(1000, worst.rate / 2), 450)] : []), ...(worst.post ? [spectrumLine('post', d.vib.post, 1, worst.post, Math.min(1000, worst.rate / 2), 450)] : [])] : [];
  const steps = (['roll', 'pitch'] as const).flatMap((k, i) => { const s = a.steps[k]; return s?.ok ? stepLines(k, k, i + 1, s.step) : []; });
  const chart = (ids: string[], label: string, unit: string, scale = 1, names?: Record<string, string>) => {
    const data = pick(...ids);
    return data.length ? <SvgPlot title={label} unit={unit} x={range} time lines={toLines(data, (id) => names?.[id] ?? channel(id), (_, i) => i + 1, scale)} marks={marks} /> : null;
  };
  const defOf = (n: string, p: { def?: unknown }): string => String(p.def ?? (isKnown(n) && PARAMS[n].stack === meta.stack ? PARAMS[n].def : ''));
  const changed = meta.params.filter(([n, p]) => { const def = defOf(n, p); return isKnown(n) && String(def) !== '' && String(def) !== String(p.value); });
  const p = a.power;
  return (
    <article className="report">
      <h1>{title}</h1>
      <p className="note">{meta.craft || meta.board} · {meta.firmware} · {date}</p>
      {synthetic ? <p className="synthetic">{d.report.synthetic}</p> : null}
      <p className="verdict-line">{d.overview.verdict[v.id]}</p>
      <p>{fill(d.overview.verdictText[v.id], { c: v.c, w: v.w, ok: v.ok })}{v.id === 'clear' && !v.no ? '' : ` ${fill(d.report.checked, { ok: v.ok, no: v.no })}`}</p>
      {fields.conclusion ? <><h2>{d.report.conclusion}</h2><p className="human">{fields.conclusion}</p></> : null}
      <h2>{d.report.data}</h2>
      <table><tbody>
        {([
          [d.overview.duration, `${time(meta.duration)} (${fill(d.overview.inAir, { t: time(a.airSeconds) })})`], [d.report.range, `${time(range[0])}–${time(range[1])}`],
          [d.overview.board, meta.board || d.overview.unknown], [d.overview.modes, [...new Set(meta.modes.map((m) => m.name))].join(', ')],
          ...(profile ? [[d.strip.profile, `${profile.name}: ${profile.motors}, ${profile.props}, ${d.power.chemistry[profile.chemistry]} ${profile.cells}S ${val(profile.capacityMah, 'mAh')}`] as [string, string]] : []),
          ...(p ? [[d.power.minCell, p.minCell !== null ? val(p.minCell, 'V', 2) : '—'], [d.power.resistance, p.resistance ? val(p.resistance.ohm * 1000, 'mΩ') : '—'], [d.power.hover, p.hoverAmps !== null ? val(p.hoverAmps, 'A', 1) : '—'], [d.power.used, p.usedMah !== null ? val(p.usedMah, 'mAh') : '—']] as [string, string][] : []),
        ] as [string, string][]).map(([k, x]) => <tr key={k}><th scope="row">{k}</th><td>{x}</td></tr>)}
      </tbody></table>
      <h2>{d.report.findings}</h2>
      {fired.length ? fired.map((f) => {
        const o = f.outcome;
        if (o.status !== 'fired') return null;
        const x = findingText(d, f);
        return (
          <div key={f.rule} className={`item ${o.severity}`}>
            <h3>{findingTitle(d, f)}</h3>
            <p className="note">{d.severity[o.severity]} · {d.confidence.label}: {d.confidence[o.confidence]}. {fill((x.why as Record<string, string>)[o.why] ?? '', o.vars)}</p>
            <p>{fill(x.means, o.vars)}</p>
            <table><tbody>{o.evidence.map((e, i) => <tr key={i}><th scope="row">{labels[e.label] ?? e.label}</th><td>{evidence(e)}</td><td>{limit(e)}</td><td>{e.t0 !== undefined ? time(e.t0) + (e.t1 !== undefined ? `–${time(e.t1)}` : '') : ''}</td></tr>)}</tbody></table>
            <p><b>{d.overview.first}:</b> {x.checks[0]}</p>
          </div>
        );
      }) : <p>{d.report.noFindings}</p>}
      <h2>{d.report.charts}</h2>
      {chart(['throttle'], d.timeline.groups.throttle, '%', 100)}
      {chart(['vibe.x', 'vibe.y', 'vibe.z'], d.vib.vibe, 'm/s²', 1, { 'vibe.x': 'X', 'vibe.y': 'Y', 'vibe.z': 'Z' })}
      {spec.length ? <SvgPlot title={`${d.vib.spectrum}, ${worst!.axis}`} unit="dB" lines={spec} x={[0, Math.min(1000, worst!.rate / 2)]} y={dbRange(spec)} xUnit="Hz" height={200} /> : null}
      {steps.length ? <SvgPlot title={d.pid.step} unit="" lines={steps} x={[0, steps[0]!.x[steps[0]!.x.length - 1]!]} limits={[{ y: 1, label: d.pid.ideal }]} xUnit="ms" /> : null}
      {chart(['vbat'], d.power.voltage, 'V')}
      {chart(['current'], d.power.current, 'A')}
      {chart(series.filter((s) => s.id.startsWith('motor.')).map((s) => s.id), d.pid.motors, '%')}
      {chart(['gps.sats'], d.nav.gps, '')}
      {chart(['ekf.vel', 'ekf.pos', 'ekf.hgt', 'ekf.mag'], d.nav.ekf, '')}
      {fields.done ? <><h2>{d.report.done}</h2><p className="human">{fields.done}</p></> : null}
      {fields.next ? <><h2>{d.report.next}</h2><p className="human">{fields.next}</p></> : null}
      {meta.gaps.length ? <><h2>{d.report.limits}</h2><ul>{meta.gaps.map((g) => <li key={g}>{d.gaps[g].what}. {gapHow(d, g, meta.stack, meta.oldFirmware)}</li>)}</ul></> : null}
      {changed.length ? <><h2>{d.report.params}</h2><table><thead><tr><th scope="col">{d.report.nameCol}</th><th scope="col">{d.report.nowCol}</th><th scope="col">{d.report.defCol}</th></tr></thead><tbody>{changed.slice(0, 40).map(([n, x]) => <tr key={n}><th scope="row">{n}</th><td>{String(x.value)}</td><td>{defOf(n, x)}</td></tr>)}</tbody></table></> : null}
      <p className="note">{fill(d.report.generated, { date })}</p>
    </article>
  );
}

export const REPORT_CHANNELS = ['throttle', 'vibe.x', 'vibe.y', 'vibe.z', 'vbat', 'current', 'gps.sats', 'ekf.vel', 'ekf.pos', 'ekf.hgt', 'ekf.mag'];
