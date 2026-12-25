import { createContext, useContext } from 'react';
import type { Evidence } from '../rules/types.ts';
import { uk } from './uk.ts';

type Widen<T> = T extends string ? string : T extends readonly (infer U)[] ? Widen<U>[] : { [K in keyof T]: Widen<T[K]> };
export type Dict = Widen<typeof uk>;
export type Lang = 'uk' | 'en';

export function fill(s: string, vars: Record<string, string | number> = {}): string {
  return s.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));
}

export interface I18n {
  lang: Lang;
  d: Dict;
  num: (v: number, digits?: number) => string;
  /** Число з одиницею, перекладеною для мови інтерфейсу. */
  val: (v: number, unit: string, digits?: number) => string;
  unit: (u: string) => string;
  /** Час від початку запису. */
  time: (s: number) => string;
  channel: (id: string) => string;
  evidence: (e: Evidence) => string;
  limit: (e: Evidence) => string;
}

export function makeI18n(lang: Lang, d: Dict): I18n {
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB';
  const formats = new Map<number, Intl.NumberFormat>();
  const num = (v: number, digits = 0): string => {
    if (!Number.isFinite(v)) return '—';
    let f = formats.get(digits);
    if (!f) formats.set(digits, (f = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })));
    const s = f.format(v);
    return /^[-−]0([.,]0+)?$/.test(s) ? s.slice(1) : s;
  };
  const unit = (u: string): string => d.units[u] ?? u;
  const val = (v: number, u: string, digits = 0): string => (u ? `${num(v, digits)}${u === '%' || u === '°' ? '' : ' '}${unit(u)}` : num(v, digits));
  const time = (s: number): string => {
    const sign = s < 0 ? '−' : '';
    const x = Math.round(Math.abs(s) * 10) / 10;
    const m = Math.floor(x / 60);
    const r = x - m * 60;
    return `${sign}${m}:${r < 9.95 ? '0' : ''}${num(r, 1)}`;
  };
  const channel = (id: string): string => {
    const names = d.channels as Record<string, string>;
    if (names[id]) return names[id];
    const [head = '', tail = ''] = id.split(/\.(.*)/);
    const base = names[head] ?? head;
    if (!tail) return base;
    return /^\d+$/.test(tail) ? `${base} ${Number(tail) + 1}` : `${base} ${tail}`;
  };
  const evidence = (e: Evidence): string => (typeof e.value === 'number' ? val(e.value, e.unit, e.digits) : e.unit ? `${e.value} ${unit(e.unit)}` : e.value);
  /** Допустима область, а не умова тривоги: «норма ≤ 30 м/с²». */
  const limit = (e: Evidence): string => (e.threshold ? fill(d.finding.limit, { cmp: e.threshold.cmp === '>' ? '≤' : '≥', value: val(e.threshold.value, e.unit, e.threshold.value % 1 ? Math.max(1, e.digits ?? 1) : 0) }) : '');
  return { lang, d, num, val, unit, time, channel, evidence, limit };
}

export const I18nContext = createContext<I18n>(makeI18n('uk', uk));
export const useI18n = (): I18n => useContext(I18nContext);
