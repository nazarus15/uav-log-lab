import { metricsOf } from '../compare/compare.ts';
import type { FlightRecord } from '../storage/db.ts';
import type { Report } from '../workers/protocol.ts';

export const vibeOf = (r: Report): number | null => {
  const v = ['vibe.x', 'vibe.y', 'vibe.z'].flatMap((k) => (r.stats[k] ? [r.stats[k].p95] : []));
  return v.length ? Math.max(...v) : null;
};

/** Числа, які зберігаються в журналі для тенденцій. */
export function compareMetricsOf(r: Report): FlightRecord['metrics'] {
  const m = metricsOf(r.analysis, vibeOf(r));
  const out: FlightRecord['metrics'] = {};
  for (const k of ['noise', 'vibe', 'resistance', 'hoverAmps', 'overshoot', 'delay'] as const) if (m[k] !== undefined) out[k] = m[k];
  const p = r.analysis.power;
  if (p?.minCell) out.minCell = p.minCell;
  if (p?.usedMah) out.usedMah = p.usedMah;
  return out;
}
