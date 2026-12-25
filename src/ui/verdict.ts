import type { Finding } from '../rules/types.ts';

export type VerdictId = 'critical' | 'warning' | 'clear' | 'blind';
export interface VerdictInfo { id: VerdictId; c: number; w: number; n: number; ok: number; no: number }

export function verdictOf(findings: Finding[]): VerdictInfo {
  const count = (p: (f: Finding) => boolean): number => findings.filter(p).length;
  const sev = (s: string) => (f: Finding): boolean => f.outcome.status === 'fired' && f.outcome.severity === s;
  const c = count(sev('critical')), w = count(sev('warning')), n = count(sev('notice'));
  const ok = count((f) => f.outcome.status === 'ok'), no = count((f) => f.outcome.status === 'nodata');
  return { id: c ? 'critical' : w ? 'warning' : no > ok ? 'blind' : 'clear', c, w, n, ok, no };
}
