import { ch, slice, valueAt } from '../model/series.ts';
import { param, type Channel } from '../model/types.ts';
import { heuristic, nodata, ok, type Evidence, type Rule } from './types.ts';

const peak = (c: Channel, t0: number, t1: number): number => slice(c, { t0, t1 }).v.reduce((x, y) => Math.max(x, y), 0);
const quantile = (v: Float32Array, q: number): number => Float32Array.from(v).sort()[Math.floor(q * (v.length - 1))] ?? 0;

/** Супутники зникають миттєво: справжнє небо так не робить, а живлення чи завада — так. */
export const rule: Rule = {
  id: 'gps-lost', stacks: ['ardupilot', 'betaflight'], group: 'navigation', params: ['gps_provider', 'GPS1_TYPE'],
  sources: [heuristic],
  run: ({ m, a }) => {
    const c = ch(m, 'gps.sats', a.range);
    if (!c) return nodata('gps');
    const vbat = ch(m, 'vbat', a.range);
    const amps = ch(m, 'current', a.range);
    const state = (t: number): Evidence[] => [
      ...(vbat ? [{ label: 'vbatThen', value: valueAt(vbat, t), unit: 'V', digits: 1, t0: t, view: 'nav' as const, channel: 'vbat' }] : []),
      ...(amps ? [{ label: 'ampsThen', value: valueAt(amps, t), unit: 'A', digits: 0, t0: t, view: 'nav' as const, channel: 'current' }] : []),
    ];
    const top = c.v.reduce((x, y) => Math.max(x, y), 0);
    const before = m.channels.get('gps.sats')!.v.reduce((x, y, i) => (m.channels.get('gps.sats')!.t[i]! < c.t[0]! ? Math.max(x, y) : x), 0);
    if (top < 4 && before >= 6) return { status: 'fired', severity: 'critical', confidence: 'high', why: 'gone', vars: { from: before, to: top }, times: [{ t0: c.t[0]!, t1: c.t[c.t.length - 1]! }], evidence: [{ label: 'satsMax', value: top, unit: '', digits: 0, threshold: { cmp: '<', value: 4 }, view: 'nav', channel: 'gps.sats' }, ...state(c.t[0]!)] };
    if (top < 4) return { status: 'fired', severity: 'warning', confidence: 'medium', why: 'never', evidence: [{ label: 'satsMax', value: top, unit: '', digits: 0, threshold: { cmp: '<', value: 4 }, view: 'nav', channel: 'gps.sats' }, ...state(c.t[0]!)], vars: { mode: param(m, 'gps_provider') ?? '' } };
    const drops: { i: number; j: number }[] = [];
    const times: { t0: number; t1: number }[] = [];
    for (let i = 0, j = 0; i < c.v.length; i++) {
      while (c.t[i]! - c.t[j]! > 1.5) j++;
      if (c.v[j]! >= 6 && c.v[i]! <= 3 && c.v[i]! < c.v[j]! - 5) {
        drops.push({ i, j });
        const t0 = c.t[i]!;
        while (i < c.v.length && c.v[i]! < 6) i++;
        times.push({ t0, t1: c.t[Math.min(i, c.t.length - 1)]! });
        j = i;
      }
    }
    if (drops.length) {
      const { i, j } = drops[0]!;
      const back = c.v.subarray(i).findIndex((x) => x >= 6);
      const t1 = back >= 0 ? c.t[i + back]! : c.t[c.t.length - 1]!;
      const e: Evidence[] = [{ label: 'satsDrop', value: `${c.v[j]} → ${c.v[i]}`, unit: '', t0: c.t[i]!, t1, view: 'nav', channel: 'gps.sats' }, ...state(c.t[i]!)];
      // Одна втрата ні про що не свідчить; три й більше саме на високому струмі — вже закономірність, але не доказ причини
      let why = 'sudden';
      if (amps && drops.length > 1) {
        const high = quantile(amps.v, 0.85);
        const hot = drops.filter((d) => peak(amps, c.t[d.i]! - 1.5, c.t[d.i]!) >= high).length;
        e.push({ label: 'dropsHot', value: `${hot} / ${drops.length}`, unit: '', view: 'nav', channel: 'current' }, { label: 'ampsHot', value: high, unit: 'A', digits: 0, view: 'nav', channel: 'current' });
        if (drops.length >= 3 && hot === drops.length) why = 'current';
      }
      return { status: 'fired', severity: 'critical', confidence: 'high', why, vars: { from: c.v[j]!, to: c.v[i]!, n: drops.length }, times, evidence: e };
    }
    return ok({ label: 'satsMax', value: top, unit: '', digits: 0, view: 'nav', channel: 'gps.sats' });
  },
};
