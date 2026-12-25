import { beyond, nodata, type Outcome, type Ctx, type Finding, type Rule } from './types.ts';
import { rule as apVibration } from './ap-vibration.ts';
import { rule as apClipping } from './ap-clipping.ts';
import { rule as apVibeFailsafe } from './ap-vibe-failsafe.ts';
import { rule as apEkfVariance } from './ap-ekf-variance.ts';
import { rule as apEkfFailsafe } from './ap-ekf-failsafe.ts';
import { rule as apLaneSwitch } from './ap-lane-switch.ts';
import { rule as apEstimatorSplit } from './ap-estimator-split.ts';
import { rule as apMagInterference } from './ap-mag-interference.ts';
import { rule as apCompassHealth } from './ap-compass-health.ts';
import { rule as apBoardVoltage } from './ap-board-voltage.ts';
import { rule as apAttitudeDivergence } from './ap-attitude-divergence.ts';
import { rule as apThrustLoss } from './ap-thrust-loss.ts';
import { rule as apCrash } from './ap-crash.ts';
import { rule as apCpuLoad } from './ap-cpu-load.ts';
import { rule as apPowerCut } from './ap-power-cut.ts';
import { rule as apNotchMissing } from './ap-notch-missing.ts';
import { rule as apNotchTracking } from './ap-notch-tracking.ts';
import { rule as logLoss } from './log-loss.ts';
import { rule as bfGyroNoise } from './bf-gyro-noise.ts';
import { rule as bfDtermNoise } from './bf-dterm-noise.ts';
import { rule as bfRpmFilter } from './bf-rpm-filter.ts';
import { rule as bfDisarm } from './bf-disarm.ts';
import { rule as bfGyroSaturation } from './bf-gyro-saturation.ts';
import { rule as frameResonance } from './frame-resonance.ts';
import { rule as motorNoise } from './motor-noise.ts';
import { rule as pidOscillation } from './pid-oscillation.ts';
import { rule as stepOvershoot } from './step-overshoot.ts';
import { rule as stepSluggish } from './step-sluggish.ts';
import { rule as motorSaturation } from './motor-saturation.ts';
import { rule as motorImbalance } from './motor-imbalance.ts';
import { rule as escDesync } from './esc-desync.ts';
import { rule as batteryLow } from './battery-low.ts';
import { rule as batteryResistance } from './battery-resistance.ts';
import { rule as batteryCapacity } from './battery-capacity.ts';
import { rule as batteryCells } from './battery-cells.ts';
import { rule as gpsLost } from './gps-lost.ts';
import { rule as gpsQuality } from './gps-quality.ts';
import { rule as gpsJump } from './gps-jump.ts';
import { rule as radioLink } from './radio-link.ts';
import { rule as radioFailsafe } from './radio-failsafe.ts';
import { rule as batteryFailsafe } from './battery-failsafe.ts';
import { rule as hoverThrottle } from './hover-throttle.ts';

export const RULES: Rule[] = [
  apVibration,
  apClipping,
  apVibeFailsafe,
  apEkfVariance,
  apEkfFailsafe,
  apLaneSwitch,
  apEstimatorSplit,
  apMagInterference,
  apCompassHealth,
  apBoardVoltage,
  apAttitudeDivergence,
  apThrustLoss,
  apCrash,
  apCpuLoad,
  apPowerCut,
  apNotchMissing,
  apNotchTracking,
  logLoss,
  bfGyroNoise,
  bfDtermNoise,
  bfRpmFilter,
  bfDisarm,
  bfGyroSaturation,
  frameResonance,
  motorNoise,
  pidOscillation,
  stepOvershoot,
  stepSluggish,
  motorSaturation,
  motorImbalance,
  escDesync,
  batteryLow,
  batteryResistance,
  batteryCapacity,
  batteryCells,
  gpsLost,
  gpsQuality,
  gpsJump,
  radioLink,
  radioFailsafe,
  batteryFailsafe,
  hoverThrottle,
];

const RANK = { critical: 0, warning: 1, notice: 2 } as const;
const SURE = { high: 0, medium: 1, low: 2 } as const;

/** Норма з числом за межею без пояснення виглядала б помилкою: тоді кажемо, що не виконалася друга умова правила. */
const explained = (o: Outcome): Outcome => (o.status === 'ok' && !o.note && o.evidence?.some(beyond) ? { ...o, note: 'conditions' } : o);

export function runRules(c: Ctx): Finding[] {
  const list = RULES.filter((r) => r.stacks.includes(c.m.stack)).map((r): Finding => ({ rule: r.id, group: r.group, outcome: r.multirotor && c.m.vehicle !== 'copter' ? nodata('multirotor') : explained(r.run(c)) }));
  const weight = (f: Finding): number => (f.outcome.status === 'fired' ? RANK[f.outcome.severity] * 3 + SURE[f.outcome.confidence] : f.outcome.status === 'nodata' ? 20 : 30);
  return list.sort((a, b) => weight(a) - weight(b));
}

export const ruleById = (id: string): Rule | undefined => RULES.find((r) => r.id === id);
