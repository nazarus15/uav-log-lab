import { analyze } from '../src/dsp/analyze.ts';
import { BUILTIN_PROFILES } from '../src/model/profiles.ts';
import type { CraftProfile, FlightModel } from '../src/model/types.ts';
import { runRules } from '../src/rules/index.ts';
import type { Outcome } from '../src/rules/types.ts';
import { makeArduPilot, type ApScenario } from '../src/synth/ardupilot.ts';
import { makeBetaflight, type BfScenario } from '../src/synth/betaflight.ts';
import { openModel } from '../src/workers/open.ts';

export const mark4 = BUILTIN_PROFILES.find((p) => p.id === 'mark4')!;
const cache = new Map<string, FlightModel>();
const memo = (key: string, make: () => FlightModel): FlightModel => {
  let m = cache.get(key);
  if (!m) cache.set(key, (m = make()));
  return { ...m, channels: new Map(m.channels), params: new Map(m.params), events: [...m.events], highRate: [...m.highRate], integrity: { ...m.integrity } };
};
export const bf = (s: Partial<BfScenario> = {}): FlightModel => memo('bf' + JSON.stringify(s), () => openModel(makeBetaflight(s).buffer, 'synthetic.bbl'));
export const ap = (s: Partial<ApScenario> = {}): FlightModel => memo('ap' + JSON.stringify(s), () => openModel(makeArduPilot(s).buffer, 'synthetic.bin'));

export function without(m: FlightModel, ...prefixes: string[]): FlightModel {
  for (const id of [...m.channels.keys()]) if (prefixes.some((p) => id.startsWith(p))) m.channels.delete(id);
  return m;
}

export function outcomes(m: FlightModel, profile: CraftProfile | null = null): Record<string, Outcome> {
  const a = analyze(m, null, profile);
  return Object.fromEntries(runRules({ m, a, profile }).map((f) => [f.rule, f.outcome]));
}
