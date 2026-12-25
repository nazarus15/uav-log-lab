import { ch, sampleRate, stats, within } from '../model/series.ts';
import { findPeaks, toneAmplitude, welch } from '../dsp/spectrum.ts';
import { prevPow2 } from '../dsp/fft.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Вузький пік 4–40 Гц у гіроскопі, якого немає в команді: контур коливається сам. */
export const rule: Rule = {
  id: 'pid-oscillation', stacks: ['ardupilot', 'betaflight'], group: 'control', params: ['rollPID', 'pitchPID', 'ATC_RAT_RLL_P', 'ATC_RAT_RLL_D', 'ATC_RAT_PIT_P', 'ATC_RAT_PIT_D'],
  sources: [heuristic],
  run: ({ m, a }) => {
    if (!a.air.length) return nodata('rates');
    let best: { hz: number; amp: number; axis: string; ratio: number } | null = null;
    let seen = false;
    for (const axis of ['roll', 'pitch']) {
      const g = ch(m, `gyro.${axis}`, a.range);
      const s = ch(m, `setpoint.${axis}`, a.range);
      if (!g || !s) continue;
      const rate = sampleRate(g);
      const x = within(g, a.air).v;
      const size = prevPow2(rate * 2);
      if (rate < 90 || x.length < size * 2) continue;
      seen = true;
      const pg = welch(x, rate, size);
      const ps = welch(within(s, a.air).v, sampleRate(s), size);
      for (const p of findPeaks(pg.p, pg.df, 4, Math.min(40, rate * 0.4), 12, 3)) {
        const amp = toneAmplitude(pg, p.hz);
        const cmd = toneAmplitude(ps, p.hz);
        if (!best || amp > best.amp) best = { hz: p.hz, amp, axis, ratio: amp / Math.max(0.01, cmd) };
      }
    }
    if (!seen) return nodata('rates');
    const floor = m.stack === 'betaflight' ? 8 : 3;
    if (!best || best.amp < floor || best.ratio < 3) return ok(...(best ? [{ label: 'oscAmp', value: best.amp, unit: '°/s', digits: 1, threshold: { cmp: '>' as const, value: floor }, view: 'pid' as const }] : []));
    const span = stats(ch(m, `gyro.${best.axis}`, a.range)!.v);
    return {
      status: 'fired', severity: best.amp > floor * 4 ? 'critical' : 'warning', confidence: best.ratio > 8 ? 'high' : 'medium', why: best.ratio > 8 ? 'alone' : 'mixed', vars: { hz: best.hz.toFixed(1), axis: best.axis },
      evidence: [{ label: 'oscHz', value: best.hz, unit: 'Hz', digits: 1, view: 'pid', channel: `gyro.${best.axis}` }, { label: 'oscAmp', value: best.amp, unit: '°/s', digits: 1, threshold: { cmp: '>', value: floor }, view: 'pid', channel: `gyro.${best.axis}` }, { label: 'gyroPeak', value: Math.max(span.max, -span.min), unit: '°/s', digits: 0, view: 'pid' }],
    };
  },
};
