import { param } from '../model/types.ts';
import { bfCode, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'bf-rpm-filter', stacks: ['betaflight'], group: 'vibration', params: ['dshot_bidir', 'rpm_filter_harmonics', 'motor_poles'],
  sources: [bfCode('src/main/flight/rpm_filter.c')],
  run: ({ m }) => {
    const bidir = param(m, 'dshot_bidir');
    const harmonics = param(m, 'rpm_filter_harmonics') ?? param(m, 'gyro_rpm_notch_harmonics');
    if (bidir === null && harmonics === null) return nodata('params');
    const on = (bidir ?? 0) > 0 && (harmonics ?? 0) > 0;
    const e = [{ label: 'paramValue', value: `dshot_bidir = ${bidir ?? '—'}`, unit: '', view: 'params' as const }, { label: 'paramValue', value: `rpm_filter_harmonics = ${harmonics ?? '—'}`, unit: '', view: 'params' as const }];
    if (on) return ok(...e);
    return { status: 'fired', severity: 'notice', confidence: 'high', why: bidir ? 'harmonics' : 'telemetry', evidence: e };
  },
};
