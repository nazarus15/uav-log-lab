import { ch, stats, within } from '../model/series.ts';
import { apCode, nodata, ok, wiki, type Rule } from './types.ts';

/** BRD_VBUS_MIN: з меншою напругою ArduPilot не дозволяє арм. */
const VBUS_MIN = 4.3;

/** Коливання живлення плати: 0,10–0,15 В звичайні, більше — ознака пульсацій. */
export const rule: Rule = {
  id: 'ap-board-voltage', stacks: ['ardupilot'], group: 'power',
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: power'), apCode('libraries/AP_BoardConfig/AP_BoardConfig.cpp')],
  run: ({ m, a }) => {
    const c = ch(m, 'vcc', a.range);
    if (!c || !a.air.length) return nodata('vcc');
    const v = within(c, a.air).v;
    const s = stats(v);
    if (!(s.max > 1)) return nodata('vcc'); // плата не міряє Vcc і пише нуль або NaN
    const swing = s.max - s.min;
    const e = { label: 'vccSwing', value: swing, unit: 'V', digits: 2, threshold: { cmp: '>' as const, value: 0.15 }, view: 'power' as const, channel: 'vcc' };
    const low = { label: 'vccMin', value: s.min, unit: 'V', digits: 2, threshold: { cmp: '<' as const, value: VBUS_MIN }, view: 'power' as const, channel: 'vcc' };
    const under = s.min < VBUS_MIN, alt = under ? { alt: 'low' } : {};
    if (swing <= 0.15 && !under) return ok(e, low);
    // Просідання під навантаженням триває кілька відліків. Якщо ж значення скаче щовідліку на третину розмаху,
    // це пульсації або шум самого вимірювання: борт може літати так роками.
    let step = 0;
    for (let i = 1; i < v.length; i++) step += Math.abs(v[i]! - v[i - 1]!);
    if (step / Math.max(1, v.length - 1) > swing * 0.25) return { status: 'fired', severity: 'warning', confidence: 'medium', why: 'ripple', ...alt, evidence: [e, low] };
    return { status: 'fired', severity: swing > 0.3 || s.min < 4.6 ? 'critical' : 'warning', confidence: 'high', why: 'direct', ...alt, evidence: [e, low] };
  },
};
