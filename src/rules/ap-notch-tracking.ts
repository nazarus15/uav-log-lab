import { ch, stats, within } from '../model/series.ts';
import { param } from '../model/types.ts';
import { apCode, nodata, ok, wiki, type Evidence, type Rule } from './types.ts';

/**
 * Notch увімкнено, але він не стежить за моторами. AP_Vehicle::update_dynamic_notch():
 * REF = 0 робить його сталим за будь-якого режиму, а за газом частота = FREQ·√(газ/REF).
 */
export const rule: Rule = {
  id: 'ap-notch-tracking', stacks: ['ardupilot'], group: 'vibration', multirotor: true, params: ['INS_HNTCH_MODE', 'INS_HNTCH_REF', 'INS_HNTCH_FREQ', 'MOT_THST_HOVER'],
  sources: [apCode('libraries/AP_Vehicle/AP_Vehicle.cpp'), wiki('common-throttle-based-notch', 'Throttle Based Dynamic Notch Setup')],
  run: ({ m, a }) => {
    if (param(m, 'INS_HNTCH_ENABLE') === null) return nodata('params');
    if (param(m, 'INS_HNTCH_ENABLE') !== 1) return ok({ label: 'notchOn', value: 'INS_HNTCH_ENABLE = 0', unit: '', view: 'params' });
    const mode = param(m, 'INS_HNTCH_MODE') ?? 1, ref = param(m, 'INS_HNTCH_REF') ?? 0;
    const set: Evidence = { label: 'notchSetup', value: `MODE = ${mode}, REF = ${Number(ref.toFixed(3))}`, unit: '', view: 'params' };
    if (mode === 0) return { status: 'fired', severity: 'notice', confidence: 'medium', why: 'fixed', evidence: [set] };
    if (ref === 0) return { status: 'fired', severity: 'warning', confidence: 'high', why: 'zeroRef', evidence: [set] };
    if (mode !== 1) return ok(set);
    const thr = ch(m, 'throttle', a.range);
    if (!thr || !a.air.length) return nodata('throttle');
    const v = within(thr, a.air).v;
    // Нижче за REF·FM_RAT² notch стоїть на мінімальній частоті й слабшає
    const low = ref * (param(m, 'INS_HNTCH_FM_RAT') ?? 1) ** 2;
    const share = (v.filter((x) => x < low * 0.9).length / v.length) * 100;
    const e: Evidence = { label: 'notchIdle', value: share, unit: '%', digits: 0, threshold: { cmp: '>', value: 60 }, view: 'vibration' };
    const hover: Evidence = { label: 'hoverThr', value: stats(v).p50, unit: '', digits: 2, view: 'timeline', channel: 'throttle' };
    return share > 60 ? { status: 'fired', severity: 'warning', confidence: 'high', why: 'highRef', evidence: [e, set, hover] } : ok(e, set, hover);
  },
};
