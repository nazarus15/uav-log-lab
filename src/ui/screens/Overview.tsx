import { useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import { put, type FlightRecord } from '../../storage/db.ts';
import { compareMetricsOf } from '../record.ts';
import { Facts, Sign, Status, Trust, findingTitle, gapHow, findingText, toneOf } from '../bits.tsx';
import type { OpenLog } from '../store.ts';
import { verdictOf } from '../verdict.ts';

export function Overview({ log }: { log: OpenLog }) {
  const { d, time, num } = useI18n();
  const { meta, report } = log;
  const [saved, setSaved] = useState<'no' | 'yes' | 'error'>('no');
  if (!report) return <p className="wait" role="status">{d.strip.busy}</p>;
  const v = verdictOf(report.findings);
  const fired = report.findings.filter((f) => f.outcome.status === 'fired');
  const airTotal = meta.air.reduce((s, a) => s + a.t1 - a.t0, 0);
  const i = meta.integrity;
  const save = async (): Promise<void> => {
    const rec: FlightRecord = {
      id: `${log.name}-${meta.integrity.bytes}-${Math.round(meta.duration * 10)}`, date: new Date().toISOString().slice(0, 10), file: log.name, craftId: log.profileId, craft: meta.craft || meta.board || log.name,
      stack: meta.stack, firmware: meta.firmware, duration: meta.duration, critical: v.c, warnings: v.w, rules: fired.map((f) => f.rule), metrics: compareMetricsOf(report), note: '',
    };
    try {
      await put('flights', rec);
      setSaved('yes');
    } catch {
      setSaved('error');
    }
  };
  // Короткий відрізок — інша причина браку даних, ніж невімкнений запис
  const span = log.view.t1 - log.view.t0, short = v.id === 'blind' && span < 5 && meta.duration > 5;
  const modes = [...new Set(meta.modes.map((m) => m.name))];
  return (
    <div className="overview">
      <header className={`verdict ${v.id}`}>
        <Sign tone={v.id === 'clear' ? 'ok' : v.id === 'blind' ? 'nodata' : v.id} />
        <div><h1>{short ? fill(d.overview.shortTitle, { v: num(span, 1) }) : d.overview.verdict[v.id]}</h1><p>{short ? d.overview.shortText : fill(d.overview.verdictText[v.id], { c: v.c, w: v.w, ok: v.ok })}</p></div>
      </header>
      {fired.length ? (
        <section>
          <h2>{d.overview.top}</h2>
          <ol className="top3">{fired.slice(0, 3).map((f) => {
            const o = f.outcome;
            if (o.status !== 'fired') return null;
            const x = findingText(d, f);
            return (
              <li key={f.rule}>
                <div className="top3-head"><Status tone={toneOf(o)} /><Trust level={o.confidence} /></div>
                <h3>{findingTitle(d, f)}</h3>
                <p>{fill(x.means, o.vars)}</p>
                <p className="first"><b>{d.overview.first}:</b> {x.checks[0]}</p>
                <a href={`#/log/findings/${f.rule}`}>{d.overview.details}</a>
              </li>
            );
          })}</ol>
          <p><a href="#/log/findings">{d.overview.all}: {fired.length}</a></p>
        </section>
      ) : null}
      <div className="split">
        <section>
          <h2>{d.overview.craft}</h2>
          <Facts rows={[
            [d.overview.craft, meta.craft || d.overview.unknown, /^\d+ motors$/.test(meta.frame) ? fill(d.overview.motorsN, { n: parseInt(meta.frame) }) : meta.frame || undefined],
            [d.overview.firmware, meta.firmware || d.overview.unknown],
            [d.overview.board, meta.board || d.overview.unknown],
            [d.overview.duration, time(meta.duration), fill(d.overview.inAir, { t: time(airTotal) })],
            [d.overview.modes, modes.join(', ') || d.overview.unknown],
            [d.overview.cells, meta.cells ? `${meta.cells}S` : d.overview.unknown],
            [d.overview.integrity, i.truncated ? d.overview.truncated : i.cleanEnd ? d.overview.clean : d.overview.noEnd, [i.corrupt ? fill(d.overview.corrupt, { n: i.corrupt }) : '', i.lossFraction ? fill(d.overview.lost, { p: num(i.lossFraction * 100, 2) }) : ''].filter(Boolean).join('. ') || undefined],
          ]} />
          <div className="actions">
            <button type="button" className="primary" onClick={() => void save()} disabled={saved === 'yes'}>{saved === 'yes' ? d.overview.saved : d.overview.save}</button>
            {saved === 'error' ? <span role="alert">{d.overview.saveError}</span> : null}
          </div>
        </section>
        <section>
          <h2>{d.overview.missing}</h2>
          {meta.gaps.length ? <ul className="gaps">{meta.gaps.map((g) => <li key={g}><b>{d.gaps[g].what}</b><span>{d.overview.enable}: {gapHow(d, g, meta.stack, meta.oldFirmware)}</span></li>)}</ul> : <p>{d.overview.missingNone}</p>}
          {meta.bits?.list.length ? <p className="muted">{fill(d.overview.bitmask, { value: meta.bits.value, list: meta.bits.list.join(', '), suggested: meta.bits.suggested })}</p> : null}
        </section>
      </div>
    </div>
  );
}
