import { fill, useI18n } from '../i18n/index.ts';
import { ruleById } from '../rules/index.ts';
import type { Evidence, Finding } from '../rules/types.ts';
import { EvidenceRow, Status, TAB_OF, Trust, findingTitle, findingText, toneOf } from './bits.tsx';
import { go } from './router.ts';
import { setView, type OpenLog } from './store.ts';

/** Відкриває потрібну вкладку й наближає графік до моменту доказу. */
export function showEvidence(log: OpenLog, e: Evidence): void {
  if (e.t0 !== undefined) {
    const t1 = e.t1 ?? e.t0;
    const pad = Math.max(1.5, (t1 - e.t0) * 0.5);
    // Для спектра короткий відрізок непридатний: лишаємо щонайменше 6 с
    const need = e.view === 'vibration' || e.view === 'pid' ? 6 : 3;
    const extra = Math.max(pad, (need - (t1 - e.t0)) / 2);
    setView(log.id, { t0: e.t0 - extra, t1: t1 + extra });
  }
  go('log', TAB_OF[e.view], e.channel ?? '');
}

export function FindingView({ f, log, open = false }: { f: Finding; log: OpenLog; open?: boolean }) {
  const { d } = useI18n();
  const x = findingText(d, f);
  const rule = ruleById(f.rule);
  const o = f.outcome;
  const missing = d.missing as Record<string, string>;
  return (
    <details className={`finding ${toneOf(o)}`} open={open} id={`f-${f.rule}`}>
      <summary>
        <Status tone={toneOf(o)} />
        <span className="finding-title">{findingTitle(d, f)}</span>
        {o.status === 'fired' ? <Trust level={o.confidence} /> : null}
      </summary>
      <div className="finding-body">
        {o.status === 'nodata' ? <p><b>{d.finding.missing}:</b> {o.missing.map((k) => missing[k] ?? k).join(', ')}.</p> : null}
        {o.status === 'ok' && o.note ? <p>{d.finding.okNotes[o.note]}</p> : null}
        {o.status === 'fired' ? <p className="means">{fill(x.means, o.vars)}</p> : null}
        {o.status !== 'nodata' && o.evidence?.length ? (
          <div className="scroll"><table className="evidence"><caption>{d.finding.evidence}</caption><tbody>{o.evidence.map((e, i) => <EvidenceRow key={i} e={e} onShow={() => showEvidence(log, e)} />)}</tbody></table></div>
        ) : null}
        {o.status === 'fired' ? (
          <>
            <p><b>{d.finding.why}:</b> {fill((x.why as Record<string, string>)[o.why] ?? '', o.vars)}</p>
            <div className="cols">
              <div><h4>{d.finding.checks}</h4><ol>{x.checks.map((c) => <li key={c}>{fill(c, o.vars)}</li>)}</ol></div>
              <div><h4>{d.finding.causes}</h4><ul>{x.causes.map((c) => <li key={c}>{fill(c, o.vars)}</li>)}</ul></div>
            </div>
            {f.rule === 'gps-lost' ? <p><a href="#/learn/gps">{d.nav.gpsGuide}</a></p> : null}
            {'change' in x && x.change ? (
              <div className="change">
                <h4>{d.finding.change}</h4>
                <dl><dt>{d.finding.changeWhat}</dt><dd>{x.change.what}</dd><dt>{d.finding.risk}</dt><dd>{x.change.risk}</dd><dt>{d.finding.success}</dt><dd>{x.change.success}</dd><dt>{d.finding.rollback}</dt><dd>{x.change.rollback}</dd></dl>
                <p>{d.finding.changeNote}</p>
              </div>
            ) : null}
          </>
        ) : null}
        <p className="sources"><b>{d.finding.sources}:</b> {rule?.sources.map((s, i) => (s.kind === 'heuristic' ? <span key={i}>{d.finding.heuristic}. </span> : <span key={i}><a href={s.url} target="_blank" rel="noreferrer">{s.label}</a>. </span>))}</p>
        {rule?.params?.some((p) => log.meta.params.some(([n]) => n === p)) ? <p className="sources"><b>{d.finding.params}:</b> {rule.params.filter((p) => log.meta.params.some(([n]) => n === p)).map((p) => <a key={p} className="code" href={`#/log/params/${encodeURIComponent(p)}`}>{p}</a>)}</p> : null}
      </div>
    </details>
  );
}
