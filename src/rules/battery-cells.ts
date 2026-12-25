import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'battery-cells', stacks: ['ardupilot', 'betaflight'], group: 'power',
  sources: [heuristic],
  run: ({ m, a, profile }) => {
    if (!a.power) return nodata('battery');
    if (!profile) return nodata('profile');
    const perCell = a.power.start / profile.cells;
    const e = { label: 'cellStart', value: perCell, unit: 'V', digits: 2, view: 'power' as const, channel: 'vbat' };
    const high = profile.chemistry === 'lihv' ? 4.45 : 4.3;
    if (perCell >= 2.6 && perCell <= high) return ok(e);
    return { status: 'fired', severity: 'warning', confidence: 'medium', why: 'range', vars: { cells: profile.cells, seen: m.cells ?? '?' }, evidence: [{ ...e, threshold: perCell > high ? { cmp: '>', value: high } : { cmp: '<', value: 2.6 } }] };
  },
};
