export type Stack = 'ardupilot' | 'betaflight';
export type Chemistry = 'liion' | 'lipo' | 'lihv';

/** Ряд значень. Кілька каналів ділять один масив часу. Час — секунди від початку запису. */
export interface Channel {
  id: string;
  unit: string;
  t: Float64Array;
  v: Float32Array;
  /** Поле журналу, з якого взято канал: для доказів і пошуку у вихідному логу. */
  source: string;
}

export interface ModeSpan {
  t0: number;
  t1: number;
  name: string;
}

export type EventKind = 'arm' | 'disarm' | 'mode' | 'error' | 'failsafe' | 'info' | 'message' | 'gps' | 'ekf';

export interface FlightEvent {
  t: number;
  kind: EventKind;
  /** Готовий код для перекладу (`ap.err.16.2`) або дослівний текст прошивки в `text`. */
  code: string;
  text?: string;
}

/** Безперервний відрізок швидких вимірів датчика. */
export interface Burst {
  t: number;
  rate: number;
  axes: [Float32Array, Float32Array, Float32Array];
}

export interface HighRate {
  sensor: 'gyro' | 'accel';
  stage: 'pre' | 'post';
  unit: string;
  source: string;
  bursts: Burst[];
}

export interface Integrity {
  bytes: number;
  records: number;
  corrupt: number;
  /** Частка втрачених записів, 0..1; null, якщо формат цього не показує. */
  lossFraction: number | null;
  truncated: boolean;
  cleanEnd: boolean;
}

export interface ParamValue {
  value: number | string;
  /** Типове значення, записане самою прошивкою. */
  def?: number;
}

export interface FlightModel {
  stack: Stack;
  fileName: string;
  sessionIndex: number;
  firmware: string;
  version: [number, number, number] | null;
  board: string;
  craft: string;
  frame: string;
  /** Літак і ровер мають інші режими, а «мотори» в них можуть бути сервоприводами. */
  vehicle: 'copter' | 'plane' | 'other';
  duration: number;
  /** Відрізки, коли борт озброєно. */
  armed: { t0: number; t1: number }[];
  modes: ModeSpan[];
  events: FlightEvent[];
  channels: Map<string, Channel>;
  highRate: HighRate[];
  params: Map<string, ParamValue>;
  integrity: Integrity;
  /** Лог старої прошивки: час у мілісекундах, частина повідомлень мала інші назви. */
  legacy?: boolean;
  motorCount: number;
  poles: number | null;
  /** Кількість банок, визначена за напругою або прошивкою. */
  cells: number | null;
  hasPosition: boolean;
}

/** Профіль борту, який редагує користувач. */
export interface CraftProfile {
  id: string;
  name: string;
  stack: Stack;
  controller: string;
  motors: string;
  poles: number;
  props: string;
  blades: number;
  esc: string;
  chemistry: Chemistry;
  cells: number;
  capacityMah: number;
  notes: string;
}

export function param(m: FlightModel, name: string): number | null {
  const p = m.params.get(name);
  if (!p) return null;
  const n = typeof p.value === 'number' ? p.value : Number(p.value);
  return Number.isFinite(n) ? n : null;
}

/** Елемент списку «45,80,30». */
export function paramAt(m: FlightModel, name: string, index: number): number | null {
  const p = m.params.get(name);
  if (!p) return null;
  const n = Number(String(p.value).split(',')[index]);
  return Number.isFinite(n) ? n : null;
}

/** Чи прошивка старша за вказану. Невідома версія вважається сучасною. */
export const older = (m: Pick<FlightModel, 'version'>, major: number, minor: number): boolean => !!m.version && (m.version[0] < major || (m.version[0] === major && m.version[1] < minor));
