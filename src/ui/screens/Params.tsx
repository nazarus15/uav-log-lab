import { useMemo, useRef, useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import { EQUIVALENTS, PARAMS, isKnown } from '../../knowledge/params.ts';
import { diffParams, expandBetaflight, parseParamText, type ParamFile } from '../../model/paramFile.ts';
import type { ParamValue } from '../../model/types.ts';
import { RULES } from '../../rules/index.ts';
import { findingTitle } from '../bits.tsx';
import type { OpenLog } from '../store.ts';

const VIEW: [RegExp, 'vibration' | 'pid' | 'power' | 'nav'][] = [
  [/lpf|notch|HNTCH|HNTC2|GYRO_FILTER|rpm_filter|dshot|LOG_BAT|poles/i, 'vibration'],
  [/PID|d_max|ff_|iterm|tpa|anti_gravity|ATC_|rates|idle|MOT_SPIN/i, 'pid'],
  [/BATT|vbat|MOT_THST|MOT_BAT/i, 'power'],
  [/EK3|EKF|COMPASS|GPS/i, 'nav'],
];

const equal = (a: ParamValue['value'], b: ParamValue['value']): boolean => String(a) === String(b) || (Number.isFinite(Number(a)) && Math.abs(Number(a) - Number(b)) < 1e-5 * Math.max(1, Math.abs(Number(b))));

export function Params({ log, focus }: { log: OpenLog; focus: string }) {
  const { d, unit } = useI18n();
  const [q, setQ] = useState(focus);
  const [changed, setChanged] = useState(false);
  const [explained, setExplained] = useState(false);
  const [limit, setLimit] = useState(60);
  const [other, setOther] = useState<{ name: string; file: ParamFile } | { name: string; error: 'badFile' | 'wrongStack' } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => log.meta.params.map(([name, v]) => {
    const meta = isKnown(name) && PARAMS[name].stack === log.meta.stack ? PARAMS[name] : null;
    const def = v.def !== undefined ? String(v.def) : (meta?.def ?? '');
    return { name, v, meta, def, differs: def !== '' && !equal(v.value, def) };
  }).sort((a, b) => Number(!!b.meta) - Number(!!a.meta) || a.name.localeCompare(b.name)), [log.meta]);
  const needle = q.trim().toLowerCase();
  const found = rows.filter((r) => (!changed || r.differs) && (!explained || r.meta) && (!needle || r.name.toLowerCase().includes(needle) || (isKnown(r.name) && d.params[r.name].what.toLowerCase().includes(needle))));
  const diff = useMemo(() => {
    if (!other || !('file' in other)) return null;
    const mine = new Map(log.meta.params);
    const bf = log.meta.stack === 'betaflight';
    return diffParams(bf ? expandBetaflight(mine) : mine, bf ? expandBetaflight(other.file.values) : other.file.values, true);
  }, [other, log.meta]);
  const load = async (f: File): Promise<void> => {
    const file = parseParamText(await f.text());
    setOther(!file ? { name: f.name, error: 'badFile' } : file.stack !== log.meta.stack ? { name: f.name, error: 'wrongStack' } : { name: f.name, file });
  };
  const fired = log.report?.findings.filter((f) => f.outcome.status === 'fired') ?? [];
  if (!rows.length) return <p className="empty-note">{d.par.noParams}</p>;
  return (
    <div>
      <h1>{d.par.title}</h1>
      <div className="toolbar">
        <label className="search">{d.par.search}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />{d.par.changed}</label>
        <label className="check"><input type="checkbox" checked={explained} onChange={(e) => setExplained(e.target.checked)} />{d.par.explained}</label>
        <input ref={input} type="file" id="param-file" accept=".param,.parm,.params,.txt,.log" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
        <button type="button" onClick={() => input.current?.click()}>{d.par.compareWith}</button><span className="muted">{d.par.compareHint}</span>
      </div>
      {other && 'error' in other ? <p role="alert" className="callout bad">{fill(d.par[other.error], { name: other.name })}</p> : null}
      {other && diff ? (
        <section>
          <h2>{fill(d.par.diffTitle, { name: other.name })}</h2>
          {diff.length ? <div className="scroll"><table><thead><tr><th scope="col">{d.par.name}</th><th scope="col">{d.par.here}</th><th scope="col">{d.par.there}</th></tr></thead><tbody>{diff.map((x) => <tr key={x.name}><th scope="row" className="code">{x.name}</th><td>{x.a}</td><td>{x.b}</td></tr>)}</tbody></table></div> : <p>{d.par.noDiff}</p>}
          <button type="button" className="small" onClick={() => setOther(null)}>{d.par.clear}</button>
        </section>
      ) : null}
      <p className="muted" role="status">{fill(d.par.count, { n: Math.min(limit, found.length), all: found.length })}</p>
      {found.length === 0 ? <p>{d.par.none}</p> : null}
      <div className="params">
        {found.slice(0, limit).map((r) => {
          const text = isKnown(r.name) && r.meta ? d.params[r.name] : null;
          const related = fired.filter((f) => RULES.find((x) => x.id === f.rule)?.params?.includes(r.name));
          const view = VIEW.find(([re]) => re.test(r.name))?.[1];
          return (
            <div key={r.name} className={`param${r.differs ? ' differs' : ''}`}>
              <div className="param-head"><b className="code">{r.name}</b><span className="param-value">{String(r.v.value)}{r.meta?.unit ? ` ${unit(r.meta.unit)}` : ''}</span>{r.def !== '' ? <span className="muted">{d.par.def}: {r.def}</span> : null}</div>
              {text ? <p>{text.what}. {text.effect}</p> : null}
              {related.length || (view && text) ? <p className="param-links">{related.map((f) => <a key={f.rule} href={`#/log/findings/${f.rule}`}>{findingTitle(d, f)}</a>)}{view && text ? <a href={`#/log/${view}`}>{d.par.charts}: {d.tabs[view]}</a> : null}</p> : null}
            </div>
          );
        })}
      </div>
      {found.length > limit ? <button type="button" onClick={() => setLimit(limit + 100)}>{d.par.more}</button> : null}
      <details className="block"><summary>{d.par.equivalents}</summary><p>{d.par.equivText}</p>
        <div className="scroll"><table><thead><tr><th /><th scope="col">Betaflight</th><th scope="col">ArduPilot</th><th scope="col">PX4</th></tr></thead><tbody>{EQUIVALENTS.map((e) => <tr key={e.id}><th scope="row">{d.par.eq[e.id]}</th><td className="code">{e.betaflight}</td><td className="code">{e.ardupilot}</td><td className="code">{e.px4}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}
