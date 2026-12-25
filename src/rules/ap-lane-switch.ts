import { ch } from '../model/series.ts';
import { apCode, nodata, ok, type Evidence, type Rule } from './types.ts';

/** Зміна основного ядра EKF: прошивка перестала довіряти попередньому IMU. */
export const rule: Rule = {
  id: 'ap-lane-switch', stacks: ['ardupilot'], group: 'navigation',
  sources: [apCode('libraries/AP_NavEKF3/LogStructure.h')],
  run: ({ m, a }) => {
    const c = ch(m, 'ekf.primary', a.range);
    if (!c) return nodata('ekf');
    const e: Evidence[] = [];
    for (let i = 1; i < c.v.length; i++) if (c.v[i] !== c.v[i - 1]) e.push({ label: 'laneChange', value: `${c.v[i - 1]} → ${c.v[i]}`, unit: '', t0: c.t[i]!, view: 'nav', channel: 'ekf.primary' });
    if (!e.length) return ok({ label: 'laneCount', value: 0, unit: '', digits: 0, view: 'nav', channel: 'ekf.primary' });
    return { status: 'fired', severity: e.length > 2 ? 'critical' : 'warning', confidence: 'high', why: 'direct', vars: { count: e.length }, evidence: e.slice(0, 4) };
  },
};
