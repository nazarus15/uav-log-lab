import type { StepResponse } from '../../dsp/step.ts';
import type { Line } from './types.ts';

export function stepLines(id: string, label: string, color: number, s: StepResponse): Line[] {
  return [
    { id: `${id}-band`, label, color, x: s.t, y: s.y.map((v, i) => v - s.spread[i]!), y2: s.y.map((v, i) => v + s.spread[i]!), soft: true },
    { id, label, color, x: s.t, y: s.y },
  ];
}
