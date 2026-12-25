import { makeArduPilot, type ApScenario } from './ardupilot.ts';
import { makeBetaflight, type BfScenario } from './betaflight.ts';

type Entry = { stack: 'betaflight'; s: Partial<BfScenario>; answer?: string } | { stack: 'ardupilot'; s: Partial<ApScenario>; answer?: string };

/** Сценарії демо, прикладів і вправ. `answer` — правило, яке має знайти учень. */
export const CATALOG = {
  mark4Gps: { stack: 'betaflight', s: { seed: 11, seconds: 60, gps: { sats: 19, dropAt: null, dropAmps: 45 }, resonance: { hz: 148, amp: 7 } } },
  apVibration: { stack: 'ardupilot', s: { seed: 12, seconds: 80, vibe: [17, 15, 42], clipPerSecond: 1.2, notch: false, motorNoise: 0.35, imbalance: { motor: 1, add: 0.14 }, params: { INS_HNTCH_REF: 1 } } },
  healthy: { stack: 'betaflight', s: { seed: 13 } },
  before: { stack: 'betaflight', s: { seed: 14, zeta: 0.42 } },
  after: { stack: 'betaflight', s: { seed: 14, zeta: 0.68, pid: { roll: [45, 80, 34], pitch: [47, 84, 38], yaw: [45, 80, 0] } } },
  apHealthy: { stack: 'ardupilot', s: { seed: 15, seconds: 60 } },
  quizResonance: { stack: 'betaflight', s: { seed: 21, resonance: { hz: 173, amp: 9 } }, answer: 'frame-resonance' },
  quizDesync: { stack: 'betaflight', s: { seed: 22, desync: { motor: 2, at: 27 } }, answer: 'esc-desync' },
  quizOvershoot: { stack: 'betaflight', s: { seed: 23, zeta: 0.33 }, answer: 'step-overshoot' },
  quizBattery: { stack: 'betaflight', s: { seed: 24, resistance: 0.13 }, answer: 'battery-resistance' },
  quizImbalance: { stack: 'betaflight', s: { seed: 25, imbalance: { motor: 0, add: 0.17 } }, answer: 'motor-imbalance' },
  quizCompass: { stack: 'ardupilot', s: { seed: 26, seconds: 60, magInterference: 0.85 }, answer: 'ap-mag-interference' },
  quizGps: { stack: 'ardupilot', s: { seed: 27, seconds: 60, gps: { sats: 17, hdop: 0.8, dropAt: null, jumpAt: 28 } }, answer: 'gps-jump' },
  quizOscillation: { stack: 'betaflight', s: { seed: 28, oscillation: { hz: 24, amp: 28 } }, answer: 'pid-oscillation' },
} satisfies Record<string, Entry>;

export type ScenarioId = keyof typeof CATALOG;
export const QUIZ = (Object.keys(CATALOG) as ScenarioId[]).filter((k) => 'answer' in CATALOG[k]);

export function generate(id: ScenarioId): { buffer: ArrayBuffer; ext: 'bbl' | 'bin' } {
  const e: Entry = CATALOG[id];
  return e.stack === 'betaflight' ? { buffer: makeBetaflight(e.s).buffer, ext: 'bbl' } : { buffer: makeArduPilot(e.s).buffer, ext: 'bin' };
}
