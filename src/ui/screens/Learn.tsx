import { useEffect, useMemo, useRef, useState } from 'react';
import { fill, useI18n, type Dict } from '../../i18n/index.ts';
import { QUIZ, CATALOG, type ScenarioId } from '../../synth/catalog.ts';
import { LogClient } from '../../workers/client.ts';
import type { Envelope, Meta, Report } from '../../workers/protocol.ts';
import { valueNear } from '../plot/value.ts';
import { ruleText, faultName } from '../bits.tsx';
import { Plot } from '../plot/Plot.tsx';
import { dbRange, spectrumLine } from '../plot/spectrumLines.ts';
import { stepLines } from '../plot/stepLines.ts';
import { toLines } from '../plot/TimePlot.tsx';
import type { Line } from '../plot/types.ts';
import { go } from '../router.ts';
import { openScenario, useActive } from '../store.ts';

interface Sample { meta: Meta; report: Report; series: Envelope[] }
const cache = new Map<ScenarioId, Promise<Sample>>();

/** Синтетичний політ проходить ті самі парсер і аналіз, що й справжній лог. */
function sample(id: ScenarioId): Promise<Sample> {
  let s = cache.get(id);
  if (!s) {
    const client = new LogClient();
    s = (async () => {
      const r = await client.call('synth', { scenario: id, name: id });
      if (r.kind !== 'log') throw new Error('synthetic log');
      const t = { t0: 0, t1: r.meta.duration };
      const motors = r.meta.channels.filter((c) => /^(motor|rpm)\./.test(c.id)).map((c) => c.id);
      const [report, series] = await Promise.all([
        client.call('analyze', { range: null, profile: null }),
        client.call('series', { ids: ['throttle', 'vbat', 'current', 'mag.field', 'pos.n', 'pos.e', 'gyro.roll', 'setpoint.roll', ...motors], ...t, bins: 700 }),
      ]);
      return { meta: r.meta, report, series };
    })().finally(() => client.stop());
    cache.set(id, s);
    s.catch(() => cache.delete(id));
  }
  return s;
}

function useSample(id: ScenarioId | null): Sample | null {
  const [s, set] = useState<{ id: ScenarioId; v: Sample } | null>(null);
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    sample(id).then((v) => live && set({ id, v }), () => undefined);
    return () => { live = false; };
  }, [id]);
  return s && s.id === id ? s.v : null;
}

const specLines = (s: Sample, d: Dict, axis: 'roll' | 'pitch'): Line[] => {
  const x = s.report.analysis.spectra.find((q) => q.axis === axis);
  return x ? [...(x.pre ? [spectrumLine('pre', d.vib.pre, 0, x.pre, 600)] : []), ...(x.post ? [spectrumLine('post', d.vib.post, 1, x.post, 600)] : [])] : [];
};

const EXAMPLES = {
  resonance: { good: 'healthy', bad: 'quizResonance', rule: 'frame-resonance' },
  overshoot: { good: 'healthy', bad: 'quizOvershoot', rule: 'step-overshoot' },
  sag: { good: 'healthy', bad: 'quizBattery', rule: 'battery-resistance' },
} as const;

function Example({ id }: { id: keyof typeof EXAMPLES }) {
  const { d } = useI18n();
  const e = EXAMPLES[id];
  const good = useSample(e.good), bad = useSample(e.bad);
  if (!good || !bad) return <p role="status" className="wait">{d.learn.loading}</p>;
  const scale = id === 'resonance' ? dbRange([...specLines(good, d, 'roll'), ...specLines(bad, d, 'roll')]) : null;
  const one = (s: Sample, title: string) => {
    if (id === 'resonance') return <Plot title={title} unit="dB" lines={specLines(s, d, 'roll')} x={[0, 600]} y={scale!} digits={0} xUnit="Hz" height={230} />;
    if (id === 'overshoot') {
      const r = s.report.analysis.steps.roll;
      return r?.ok ? <Plot title={title} unit="" lines={stepLines('roll', 'roll', 1, r.step)} x={[0, 300]} y={[0, 1.6]} limits={[{ y: 1, label: d.pid.ideal }]} digits={2} xUnit="ms" height={230} /> : null;
    }
    return <Plot title={title} unit="V" lines={toLines(s.series.filter((x) => x.id === 'vbat'), () => d.power.voltage, () => 1)} x={[0, s.meta.duration]} y={[15, 25.5]} time digits={2} height={230} />;
  };
  return <div className="split"><section>{one(good, d.learn.good)}</section><section>{one(bad, d.learn.bad)}</section></div>;
}

export function Learn({ sub }: { sub: string }) {
  const { d } = useI18n();
  const [ex, setEx] = useState<keyof typeof EXAMPLES>('resonance');
  const [q, setQ] = useState('');
  if (sub === 'gps') return <GpsGuide />;
  if (sub === 'quiz') return <Quiz />;
  const terms = Object.entries(d.glossary).filter(([, t]) => `${t.term} ${t.short} ${t.more}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="learn">
      <h1>{d.learn.title}</h1>
      <p className="lead">{d.learn.lead}</p>
      <p className="learn-links"><a href="#/learn/quiz">{d.learn.quiz}</a><a href="#/learn/gps">{d.learn.gps}</a></p>
      <section>
        <h2>{d.learn.examples}</h2>
        <div className="segmented" role="group" aria-label={d.learn.examples}>{(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[]).map((k) => <button key={k} type="button" aria-pressed={k === ex} onClick={() => setEx(k)}>{d.learn.ex[k].title}</button>)}</div>
        <p>{d.learn.ex[ex].text}</p>
        <Example id={ex} />
      </section>
      <section>
        <h2>{d.learn.glossary}</h2>
        <label className="search">{d.learn.searchTerm}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <dl className="glossary">{terms.map(([k, t]) => <div key={k} id={`t-${k}`}><dt>{t.term}</dt><dd><b>{t.short}.</b> {t.more}</dd></div>)}</dl>
        {terms.length ? null : <p>{d.par.none}</p>}
      </section>
    </div>
  );
}

const shuffle = <T,>(x: T[]): T[] => x.map((v) => ({ v, k: Math.random() })).sort((a, b) => a.k - b.k).map((o) => o.v);

/** Варіант, який без цього каналу неможливо перевірити, не пропонуємо. */
const NEEDS: Record<string, string> = { 'ap-mag-interference': 'mag.field', 'gps-jump': 'pos.n' };

function Quiz() {
  const { d, channel, time } = useI18n();
  const [order, setOrder] = useState(() => shuffle(QUIZ));
  const [n, setN] = useState(0);
  const [pick, setPick] = useState<string | null>(null);
  const [score, setScore] = useState({ good: 0, all: 0 });
  const id = order[n % order.length]!;
  const e = CATALOG[id] as { answer: string };
  const s = useSample(id);
  const options = useMemo(() => {
    const others = [...new Set(QUIZ.map((k) => (CATALOG[k] as { answer: string }).answer))].filter((x) => x !== e.answer && (!NEEDS[x] || s?.series.some((c) => c.id === NEEDS[x])));
    return shuffle([e.answer, ...shuffle(others).slice(0, 3)]);
  }, [e.answer, s]);
  const title = (r: string): string => faultName(d, r);
  const choose = (o: string): void => {
    if (pick) return;
    setPick(o);
    setScore({ good: score.good + Number(o === e.answer), all: score.all + 1 });
  };
  const next = (): void => {
    setPick(null);
    if ((n + 1) % order.length === 0) setOrder(shuffle(QUIZ));
    setN(n + 1);
  };
  const o = s?.report.findings.find((f) => f.rule === e.answer)?.outcome;
  const seen = pick && o?.status === 'fired' ? o.evidence.find((x) => x.t0 !== undefined) : undefined;
  const spot = seen ? { x0: seen.t0! - 0.5, x1: (seen.t1 ?? seen.t0!) + 0.5, tone: 'critical' as const } : null;
  const plot = (ids: string[], label: string, unit: string, digits = 0, scale = 1) => {
    const data = s!.series.filter((x) => ids.includes(x.id));
    return data.length ? <Plot title={label} unit={unit} lines={toLines(data, channel, (_, i) => i + 1, scale)} x={[0, s!.meta.duration]} time digits={digits} height={150} {...(spot ? { bands: [spot] } : {})} /> : null;
  };
  const pre = (p: string): string[] => s!.series.filter((x) => x.id.startsWith(p)).map((x) => x.id);
  const st = s?.report.analysis.steps.roll;
  const spec = s ? specLines(s, d, 'roll') : [];
  return (
    <div className="quiz">
      <p><a href="#/learn">← {d.learn.title}</a></p>
      <h1>{d.learn.quiz}</h1>
      <p>{d.learn.quizText}</p>
      {!s ? <p role="status" className="wait">{d.learn.loading}</p> : (
        <div className="quiz-grid">
          <div>
            <div className="split"><section>{spec.length ? <Plot title={d.vib.spectrum} unit="dB" lines={spec} x={[0, 600]} y={dbRange(spec)} digits={0} xUnit="Hz" /> : null}</section><section>{st?.ok ? <Plot title={d.pid.step} unit="" lines={stepLines('r', 'roll', 1, st.step)} x={[0, 400]} limits={[{ y: 1, label: d.pid.ideal }]} digits={2} xUnit="ms" /> : null}</section></div>
            {plot(['gyro.roll', 'setpoint.roll'], d.pid.tracking, '°/s')}
            {plot(pre('motor.'), d.pid.motors, '%')}
            {plot(pre('rpm.'), d.timeline.groups.rpm, 'rpm')}
            {plot(['vbat'], d.power.voltage, 'V', 1)}
            {plot(['current'], d.power.current, 'A')}
            {plot(['mag.field'], d.timeline.groups.field, 'mGauss')}
            {plot(['pos.n', 'pos.e'], d.channels.pos, 'm')}
          </div>
          <aside>
            <h2>{d.learn.question}</h2>
            <div className="options">{options.map((o) => <button key={o} type="button" disabled={!!pick && o !== pick && o !== e.answer} className={pick ? (o === e.answer ? 'right' : o === pick ? 'wrong' : '') : ''} onClick={() => choose(o)}>{title(o)}</button>)}</div>
            {pick ? <div role="status"><p><b>{pick === e.answer ? d.learn.correct : fill(d.learn.wrong, { name: title(e.answer) })}</b></p><p>{fill(ruleText(d, e.answer).means, o?.status === 'fired' ? o.vars : {})}</p>{spot ? <p>{fill(d.learn.look, { t: `${time(spot.x0 + 0.5)}–${time(spot.x1 - 0.5)}` })}</p> : null}
              <div className="actions"><button type="button" className="primary" onClick={next}>{d.learn.next}</button><button type="button" onClick={() => void openScenario(id, `${d.learn.quiz} ${n + 1}`).then(() => go('log', 'findings', e.answer))}>{d.learn.openFull}</button></div></div> : null}
            {score.all ? <p className="muted">{fill(d.learn.score, { n: score.good, all: score.all })}</p> : null}
          </aside>
        </div>
      )}
    </div>
  );
}

type NodeId = keyof Dict['gps']['nodes'];
type ResultId = keyof Dict['gps']['results'];
/** Від найдешевшої перевірки до найдорожчої. `result` — ділянка, а не доведена причина. */
const TREE: Record<NodeId, { yes: NodeId | { result: ResultId }; no: NodeId | { result: ResultId } }> = {
  window: { yes: 'wiggle', no: { result: 'sky' } },
  wiggle: { yes: { result: 'contact' }, no: 'volt' },
  volt: { yes: 'camera', no: { result: 'supply' } },
  camera: { yes: { result: 'camera' }, no: 'distance' },
  distance: { yes: { result: 'emi' }, no: 'external' },
  external: { yes: { result: 'ripple' }, no: 'scope' },
  scope: { yes: { result: 'ripple' }, no: { result: 'uart' } },
};

function GpsGuide() {
  const { d, val, time } = useI18n();
  const log = useActive();
  const [path, setPath] = useState<{ node: NodeId; answer: boolean }[]>([]);
  const [at, setAt] = useState<NodeId | { result: ResultId }>('window');
  const head = useRef<HTMLHeadingElement>(null);
  const answer = (yes: boolean): void => {
    if (typeof at !== 'string') return;
    setPath([...path, { node: at, answer: yes }]);
    setAt(TREE[at][yes ? 'yes' : 'no']);
    head.current?.focus();
  };
  const back = (): void => {
    const last = path[path.length - 1];
    if (!last) return;
    setPath(path.slice(0, -1));
    setAt(last.node);
  };
  const f = log?.report?.findings.find((x) => x.rule === 'gps-lost');
  const o = f?.outcome;
  const ev = o?.status === 'fired' ? o.evidence : [];
  const value = valueNear(ev);
  return (
    <div className="gps-guide">
      <p><a href="#/learn">← {d.learn.title}</a></p>
      <h1>{d.gps.title}</h1>
      <p className="lead">{d.gps.lead}</p>
      <section className="callout"><h2>{d.gps.yourLog}</h2><p>{!log ? d.gps.logNone : o?.status === 'fired' && o.why === 'sudden' ? fill(d.gps.logSudden, { from: o.vars?.from ?? '', to: o.vars?.to ?? '', t: time(ev[0]?.t0 ?? 0), v: value('vbatThen') !== null ? val(value('vbatThen')!, 'V', 1) : '—', a: value('ampsThen') !== null ? val(value('ampsThen')!, 'A') : '—' }) : o?.status === 'fired' ? fill(d.rules['gps-lost'].why[o.why as 'never'], o.vars) : d.gps.logOk}</p></section>
      <div className="split">
        <section><h2>{d.gps.visible}</h2><ul>{d.gps.visibleItems.map((x) => <li key={x}>{x}</li>)}</ul></section>
        <section><h2>{d.gps.hidden}</h2><ul>{d.gps.hiddenItems.map((x) => <li key={x}>{x}</li>)}</ul></section>
      </div>
      <p>{d.gps.limits}</p>
      <section className="tree">
        <h2>{d.gps.tree}</h2>
        <p>{d.gps.safety}</p>
        <ol>{path.map((p) => <li key={p.node}><span>{d.gps.nodes[p.node].q}</span> <b>{p.answer ? d.gps.yes : d.gps.no}</b></li>)}</ol>
        <div className="tree-now" aria-live="polite">
          {typeof at === 'string' ? (
            <><h3 ref={head} tabIndex={-1}>{fill(d.gps.step, { n: path.length + 1 })}. {d.gps.nodes[at].q}</h3><p>{d.gps.nodes[at].how}</p><div className="actions"><button type="button" className="primary" onClick={() => answer(true)}>{d.gps.yes}</button><button type="button" className="primary" onClick={() => answer(false)}>{d.gps.no}</button></div></>
          ) : <><h3 ref={head} tabIndex={-1}>{d.gps.result}</h3><p><b>{d.gps.results[at.result]}</b></p><p>{d.gps.unproven}</p></>}
          {path.length ? <div className="actions"><button type="button" onClick={back}>{d.gps.back}</button><button type="button" onClick={() => { setPath([]); setAt('window'); }}>{d.gps.restart}</button></div> : null}
        </div>
      </section>
    </div>
  );
}
