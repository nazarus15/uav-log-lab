import type { Range } from '../model/series.ts';
import type { Analysis } from '../dsp/analyze.ts';
import type { CraftProfile, FlightModel, Stack } from '../model/types.ts';

export type Severity = 'critical' | 'warning' | 'notice';
export type Confidence = 'high' | 'medium' | 'low';
export type View = 'overview' | 'timeline' | 'vibration' | 'pid' | 'power' | 'nav' | 'params';
export type Group = 'vibration' | 'control' | 'power' | 'navigation' | 'radio' | 'system';

export interface Evidence {
  /** Ключ підпису в `evidence` перекладу. */
  label: string;
  value: number | string;
  unit: string;
  digits?: number;
  threshold?: { cmp: '>' | '<'; value: number };
  t0?: number;
  t1?: number;
  view: View;
  channel?: string;
}

export type OkNote = 'brief' | 'cleanEnd' | 'calm' | 'conditions' | 'goodHdop';

export type Outcome =
  | { status: 'fired'; severity: Severity; confidence: Confidence; why: string; evidence: Evidence[]; vars?: Record<string, number | string>; /** Усі випадки проблеми: для смуги польоту й шкали. */ times?: Range[]; /** Варіант тексту (`alt`), коли звичайна порада не для цієї прошивки, апарата чи гармоніки. */ alt?: string }
  /** `note` пояснює, чому число за межею все одно не проблема. */
  | { status: 'ok'; evidence?: Evidence[]; note?: OkNote }
  | { status: 'nodata'; missing: string[] };

export type Source = { kind: 'doc' | 'code'; label: string; url: string } | { kind: 'heuristic' };

export interface Ctx {
  m: FlightModel;
  a: Analysis;
  profile: CraftProfile | null;
}

export interface Rule {
  id: string;
  stacks: Stack[];
  group: Group;
  /** Правило має зміст лише для мультикоптера. */
  multirotor?: true;
  sources: Source[];
  /** Параметри, повʼязані з діагнозом. */
  params?: string[];
  run: (c: Ctx) => Outcome;
}

export interface Finding {
  rule: string;
  group: Group;
  outcome: Outcome;
}

export const ok = (...evidence: Evidence[]): Outcome => ({ status: 'ok', evidence });
/** Чи перейшло число межу доказу. */
export const beyond = (e: Evidence): boolean => typeof e.value === 'number' && !!e.threshold && (e.threshold.cmp === '>' ? e.value > e.threshold.value : e.value < e.threshold.value);
export const okBut = (note: OkNote, ...evidence: Evidence[]): Outcome => (evidence.some(beyond) ? { status: 'ok', evidence, note } : ok(...evidence));
export const nodata = (...missing: string[]): Outcome => ({ status: 'nodata', missing });

const WIKI = 'https://ardupilot.org/copter/docs/';
export const wiki = (page: string, label: string): Source => ({ kind: 'doc', label, url: `${WIKI}${page}.html` });
export const apCode = (path: string): Source => ({ kind: 'code', label: `ArduPilot Copter-4.6.3 ${path.split('/').pop()}`, url: `https://github.com/ArduPilot/ardupilot/blob/Copter-4.6.3/${path}` });
export const bfCode = (path: string): Source => ({ kind: 'code', label: `Betaflight 2025.12.5 ${path.split('/').pop()}`, url: `https://github.com/betaflight/betaflight/blob/2025.12.5/${path}` });
export const heuristic: Source = { kind: 'heuristic' };
