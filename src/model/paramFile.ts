import { isPrivateParam } from './private.ts';
import type { ParamValue, Stack } from './types.ts';

export interface ParamFile {
  stack: Stack;
  values: Map<string, ParamValue>;
}

/** Поля CLI, які Blackbox записує під спільною назвою списком через кому. */
const BF_LISTS: Record<string, string[]> = {
  rollPID: ['p_roll', 'i_roll', 'd_roll'],
  pitchPID: ['p_pitch', 'i_pitch', 'd_pitch'],
  yawPID: ['p_yaw', 'i_yaw', 'd_yaw'],
  ff_weight: ['f_roll', 'f_pitch', 'f_yaw'],
  d_max: ['d_max_roll', 'd_max_pitch', 'd_max_yaw'],
  gyro_lpf1_dyn_hz: ['gyro_lpf1_dyn_min_hz', 'gyro_lpf1_dyn_max_hz'],
  dterm_lpf1_dyn_hz: ['dterm_lpf1_dyn_min_hz', 'dterm_lpf1_dyn_max_hz'],
  rates: ['roll_srate', 'pitch_srate', 'yaw_srate'],
};
const ON_OFF: Record<string, number> = { ON: 1, OFF: 0 };

/** Розгортає списки журналу Betaflight у назви CLI, щоб порівнювати лог із `diff all`. */
export function expandBetaflight(src: Map<string, ParamValue>): Map<string, ParamValue> {
  const out = new Map<string, ParamValue>();
  for (const [k, v] of src) {
    const names = BF_LISTS[k];
    if (!names) out.set(k, v);
    else String(v.value).split(',').forEach((x, i) => names[i] && out.set(names[i], { value: Number.isFinite(Number(x)) ? Number(x) : x }));
  }
  return out;
}

/** `.param` / `.parm` (Mission Planner, MAVProxy, QGC) або вивід `diff all` чи `dump`. */
export function parseParamText(text: string): ParamFile | null {
  const values = new Map<string, ParamValue>();
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  if (lines.some((l) => /^set\s+[a-z0-9_]+\s*=/i.test(l))) {
    // Активний профіль: останній `profile N` у файлі повертає вибраний; беремо перше значення кожної назви
    for (const l of lines) {
      const m = /^set\s+([a-z0-9_]+)\s*=\s*(.*)$/i.exec(l);
      if (!m || isPrivateParam(m[1]!) || values.has(m[1]!.toLowerCase())) continue;
      const raw = m[2]!.trim();
      const n = raw === '' ? NaN : Number(raw);
      values.set(m[1]!.toLowerCase(), { value: Number.isFinite(n) ? n : (ON_OFF[raw] ?? raw) });
    }
    return { stack: 'betaflight', values };
  }
  for (const l of lines) {
    if (!l || l.startsWith('#')) continue;
    const parts = l.split(/[\s,=]+/);
    // QGC: vehicle component name value type
    const [name, value] = parts.length >= 5 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!) ? [parts[2]!, parts[3]!] : [parts[0]!, parts[1]];
    if (/^[A-Z][A-Z0-9_]{1,15}$/.test(name) && !isPrivateParam(name) && value !== undefined && Number.isFinite(Number(value))) values.set(name, { value: Number(value) });
  }
  return values.size ? { stack: 'ardupilot', values } : null;
}

export interface ParamDiff {
  name: string;
  a: ParamValue['value'] | null;
  b: ParamValue['value'] | null;
}

const same = (a: ParamValue['value'], b: ParamValue['value']): boolean => {
  const x = Number(a), y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y)) : String(a) === String(b);
};

/** Лічильники, калібрування й вивчені значення змінюються самі між польотами: це не налаштування. */
const SELF_CHANGING = /^(STAT_|SYS_NUM|INS_(GYR|ACC)\w*(OFFS|SCAL|_CALTEMP|_ID)|INS_GYR_ID|COMPASS_(OFS|DIA|ODI|MOT\d|DEV_ID|PRIO)|BARO\d_(GND|DEVID)|GND_|AHRS_TRIM|vbatref|Log start)/;

export function diffParams(a: Map<string, ParamValue>, b: Map<string, ParamValue>, onlyCommon = false): ParamDiff[] {
  const out: ParamDiff[] = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    if (SELF_CHANGING.test(name)) continue;
    const x = a.get(name), y = b.get(name);
    if ((!x || !y) && onlyCommon) continue;
    if (x && y && same(x.value, y.value)) continue;
    out.push({ name, a: x?.value ?? null, b: y?.value ?? null });
  }
  return out.sort((p, q) => p.name.localeCompare(q.name));
}
