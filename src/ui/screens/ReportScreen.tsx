import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.ts';
import { REPORT_CHANNELS, ReportDoc, type ReportInput } from '../../report/ReportDoc.tsx';
import { get, put, type Draft } from '../../storage/db.ts';
import type { Envelope } from '../../workers/protocol.ts';
import { download } from '../bits.tsx';
import { useStore, type OpenLog } from '../store.ts';

const EMPTY: Draft['fields'] = { conclusion: '', done: '', next: '' };

export function ReportScreen({ log }: { log: OpenLog }) {
  const i18n = useI18n();
  const { d, lang } = i18n;
  const profile = useStore((s) => s.profiles.find((p) => p.id === log.profileId) ?? null);
  const key = `${log.name}-${log.meta.integrity.bytes}`;
  const [title, setTitle] = useState('');
  const [fields, setFields] = useState(EMPTY);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [series, setSeries] = useState<Envelope[] | null>(null);
  const touched = useRef(false);
  const heading = title || `${d.report.title}: ${log.meta.craft || log.name}`;
  const range = log.report?.analysis.range;

  useEffect(() => {
    let live = true;
    get('drafts', key).then((x) => {
      if (live && x && !touched.current) {
        setTitle(x.title);
        setFields(x.fields);
      }
    }, () => undefined);
    return () => { live = false; };
  }, [key]);
  useEffect(() => {
    if (!touched.current) return undefined;
    setState('saving');
    const t = setTimeout(() => {
      put('drafts', { id: key, title, fields, range: null, updated: new Date().toISOString() }).then(() => setState('saved'), () => setState('error'));
    }, 400);
    return () => clearTimeout(t);
  }, [key, title, fields]);
  useEffect(() => {
    if (!range) return undefined;
    let live = true;
    const ids = [...REPORT_CHANNELS, ...log.meta.channels.filter((c) => c.id.startsWith('motor.')).map((c) => c.id)];
    log.client.call('series', { ids, t0: range.t0, t1: range.t1, bins: 420 }).then((s) => live && setSeries(s), () => undefined);
    return () => { live = false; };
  }, [log.client, log.meta, range]);

  const input = useMemo((): ReportInput | null => log.report && series ? {
    title: heading, fields, meta: log.meta, report: log.report, profile, series, synthetic: log.synthetic, date: new Date().toLocaleDateString(lang === 'uk' ? 'uk-UA' : 'en-GB'),
  } : null, [heading, fields, log.meta, log.report, log.synthetic, profile, series, lang]);

  const save = async (): Promise<void> => {
    if (!input) return;
    const { exportHtml } = await import('../../report/exportHtml.tsx');
    download(`${heading.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80)}.html`, exportHtml(input, i18n), 'text/html');
  };
  const edit = (k: keyof Draft['fields'], v: string): void => {
    touched.current = true;
    setFields({ ...fields, [k]: v });
  };
  const areas = [['conclusion', d.report.conclusionHint], ['done', d.report.doneHint], ['next', d.report.nextHint]] as const;
  return (
    <div className="report-screen">
      <h1 className="no-print">{d.tabs.report}</h1>
      <section className="report-form no-print">
        <h2>{d.report.fields}</h2>
        <label>{d.report.heading}<input value={title} placeholder={heading} onChange={(e) => { touched.current = true; setTitle(e.target.value); }} /></label>
        {areas.map(([k, hint]) => <label key={k}>{d.report[k]}<textarea rows={2} value={fields[k]} placeholder={hint} onChange={(e) => edit(k, e.target.value)} /></label>)}
        <div className="actions">
          <button type="button" className="primary" disabled={!input} onClick={() => void save()}>{d.report.export}</button>
          <button type="button" disabled={!input} onClick={() => window.print()}>{d.report.print}</button>
          <span role="status" className="muted">{state === 'saved' ? d.report.saved : state === 'saving' ? d.report.saving : state === 'error' ? d.report.notSaved : ''}</span>
        </div>
      </section>
      <h2 className="no-print">{d.report.preview}</h2>
      <div className="paper">{input ? <ReportDoc {...input} /> : <p role="status">{d.report.loading}</p>}</div>
    </div>
  );
}
