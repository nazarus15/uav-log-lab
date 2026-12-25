import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'motor-imbalance', stacks: ['ardupilot', 'betaflight'], group: 'power', multirotor: true,
  sources: [heuristic],
  run: ({ a }) => {
    const r = a.motors;
    if (!r) return nodata('motors');
    if (!r.mean.length) return nodata('levelFlight');
    const e = { label: 'motorSpread', value: r.spreadPct, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 25 }, view: 'power' as const, channel: `motor.${r.highest}` };
    if (r.spreadPct <= 25) return ok(e);
    // Два сусідні мотори вгорі — зміщена вага; один окремо — скоріше мотор, проп або промінь
    const avg = r.mean.reduce((x, y) => x + y, 0) / r.mean.length;
    const above = r.mean.filter((x) => x > avg * 1.06).length;
    return { status: 'fired', severity: r.spreadPct > 45 ? 'critical' : 'warning', confidence: 'medium', why: above === 1 ? 'single' : 'pair', vars: { motor: r.highest + 1 }, evidence: [e, { label: 'motorMeans', value: r.mean.map((x) => x.toFixed(0)).join(' / '), unit: '%', view: 'power' }] };
  },
};
