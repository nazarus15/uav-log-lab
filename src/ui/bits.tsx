import type { ReactNode } from 'react';
import { fill, useI18n } from '../i18n/index.ts';
import type { RuleText } from '../knowledge/types.ts';
import type { GapId } from '../model/gaps.ts';
import type { FlightEvent, Stack } from '../model/types.ts';
import type { Confidence, Evidence, Finding, Outcome, View } from '../rules/types.ts';
import type { Dict } from '../i18n/index.ts';

export type Tone = 'critical' | 'warning' | 'notice' | 'ok' | 'nodata';
const SHAPES: Record<Tone, ReactNode> = {
  critical: <path d="M8 1.2 14.8 8 8 14.8 1.2 8Z" />,
  warning: <path d="M8 1.6 15 14H1Z" />,
  notice: <circle cx="8" cy="8" r="5.5" />,
  ok: <path d="m2.5 8.5 3.6 3.6 7.4-8" fill="none" strokeWidth="2.4" />,
  nodata: <circle cx="8" cy="8" r="5.6" fill="none" strokeWidth="2" strokeDasharray="3 2.6" />,
};
/** Форма дублює колір: стан читається і без кольору. */
export const Sign = ({ tone }: { tone: Tone }) => <svg className={`sign ${tone}`} viewBox="0 0 16 16" aria-hidden="true">{SHAPES[tone]}</svg>;

export const toneOf = (o: Outcome): Tone => (o.status === 'fired' ? o.severity : o.status);

export function Status({ tone }: { tone: Tone }) {
  const { d } = useI18n();
  return <span className={`status ${tone}`}><Sign tone={tone} />{d.severity[tone]}</span>;
}

export function Trust({ level }: { level: Confidence }) {
  const { d } = useI18n();
  const n = { high: 3, medium: 2, low: 1 }[level];
  return <span className="trust"><span className="trust-bars" aria-hidden="true">{[1, 2, 3].map((k) => <i key={k} className={k <= n ? 'on' : ''} />)}</span>{d.confidence.label}: {d.confidence[level]}</span>;
}

export type RuleKey = keyof Dict['rules'];
export const ruleText = (d: Dict, id: string): Dict['rules'][RuleKey] => d.rules[id as RuleKey];

/** Проблема має заголовок із числами, а норма чи брак даних — нейтральну назву перевірки. */
/** Текст діагнозу з урахуванням варіанта: літак, стара прошивка, інша гармоніка. */
export const findingText = (d: Dict, f: Finding): RuleText => {
  const base: RuleText = ruleText(d, f.rule);
  const o = f.outcome;
  return o.status === 'fired' && o.alt ? { ...base, ...base.alt?.[o.alt] } : base;
};
export const findingTitle = (d: Dict, f: Finding): string => (f.outcome.status === 'fired' ? fill(ruleText(d, f.rule).title, f.outcome.vars) : checkName(d, f.rule));
/** Несправність без чисел: у вправі й журналі назва перевірки звучала б як справність. */
export const faultName = (d: Dict, rule: string): string => d.faults[rule] ?? ruleText(d, rule).title;
export const checkName = (d: Dict, rule: string): string => d.checks[rule] ?? rule;

export function eventText(d: Dict, e: FlightEvent): string {
  const x = d.events as Record<string, string>;
  const parts = e.code.split('.');
  if (e.code.startsWith('bf.disarm.')) return `${d.events.disarm}: ${d.disarm[parts[2]!] ?? parts[2]}`;
  if (e.code.startsWith('bf.failsafe.') && parts[2] !== 'end') return fill(d.events['bf.failsafe'], { code: parts[2]! });
  if (e.code.startsWith('ap.ev.')) return d.apEvents[parts[2]!] ?? fill(d.events['ap.ev'], { code: parts[2]! });
  if (e.code.startsWith('ap.err.')) return fill(parts[3] === '0' ? d.events.cleared : d.events['ap.err'], { sub: d.subsystems[parts[2]!] ?? `ERR ${parts[2]}`, code: parts[3]! });
  return fill(x[e.code] ?? e.code, { text: e.text ?? '' });
}

export const TAB_OF: Record<View, string> = { overview: 'overview', timeline: 'timeline', vibration: 'vibration', pid: 'pid', power: 'power', nav: 'nav', params: 'params' };

export function EvidenceRow({ e, onShow }: { e: Evidence; onShow?: () => void }) {
  const { d, limit, evidence, time } = useI18n();
  const labels = d.evidence as Record<string, string>;
  return (
    <tr>
      <th scope="row">{labels[e.label] ?? e.label}</th>
      <td className="value">{evidence(e)}</td>
      <td>{limit(e)}</td>
      <td>{e.t0 !== undefined ? (e.t1 !== undefined ? `${time(e.t0)}–${time(e.t1)}` : time(e.t0)) : ''}</td>
      <td>{onShow ? <button type="button" className="link" onClick={onShow}>{d.finding.showAt}</button> : null}</td>
    </tr>
  );
}

export function Term({ id, children }: { id: keyof Dict['glossary']; children?: ReactNode }) {
  const { d } = useI18n();
  const t = d.glossary[id];
  return <details className="term"><summary>{children ?? t.term}</summary><span className="term-body"><b>{t.short}.</b> {t.more}</span></details>;
}

export function download(name: string, data: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const Empty = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => (
  <div className="empty"><h1>{title}</h1>{text ? <p>{text}</p> : null}{children}</div>
);

export function Facts({ rows }: { rows: [ReactNode, ReactNode, ReactNode?][] }) {
  return <dl className="facts">{rows.map(([k, v, n], i) => <div key={i}><dt>{k}</dt><dd>{v}{n ? <small>{n}</small> : null}</dd></div>)}</dl>;
}

/** Як увімкнути відсутні дані: порада саме для цієї прошивки. */
export const gapHow = (d: Dict, g: GapId, stack: Stack, old = false): string => {
  const x: { how: string; bf?: string; old?: string } = d.gaps[g];
  if (old && x.old) return x.old;
  return stack === 'betaflight' ? (x.bf ?? x.how) : x.how;
};
