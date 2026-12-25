/**
 * Читач DataFlash (.bin) ArduPilot.
 *
 * Формат за libraries/AP_Logger/LogStructure.h (Copter-4.6.3): кожне повідомлення має заголовок
 * 0xA3 0x95 <id>, а структура описана повідомленнями FMT (id 128). Читаємо в один прохід лише зміщення
 * повідомлень, значення дістаємо стовпцями на вимогу: лог на 100 МБ не розгортається в мільйони обʼєктів.
 */
import { GrowI32, ParseError, type Progress } from '../growable.ts';

const HEAD1 = 0xa3;
const HEAD2 = 0x95;
const FMT_ID = 128;
const FMT_LEN = 89;

export interface DfFormat {
  /** Час записано в мілісекундах (`TimeMS`). */
  ms?: boolean;
  id: number;
  length: number;
  name: string;
  format: string;
  columns: string[];
  units: string;
  mults: string;
  /** Зміщення кожного поля від початку повідомлення. */
  fieldOffsets: number[];
  offsets: GrowI32;
}

const SIZE: Record<string, number> = {
  a: 64, b: 1, B: 1, h: 2, H: 2, i: 4, I: 4, f: 4, d: 8, n: 4, N: 16, Z: 64,
  c: 2, C: 2, e: 4, E: 4, L: 4, M: 1, q: 8, Q: 8, g: 2,
};
/** Масштаб, закладений у сам символ формату (той самий, що застосовує pymavlink). */
const SCALE: Record<string, number> = { c: 0.01, C: 0.01, e: 0.01, E: 0.01, L: 1e-7 };

/** IEEE 754 половинної точності: формат `g` у новіших прошивках. */
function half(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * frac * 2 ** -24;
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * (1 + frac / 1024) * 2 ** (exp - 15);
}

export interface DfIntegrity {
  size: number;
  messages: number;
  skippedBytes: number;
  resyncs: number;
  /** Останнє повідомлення обірвано: файл закінчився посередині. */
  truncated: boolean;
}

export interface DataFlashOptions {
  onProgress?: Progress;
  shouldStop?: () => boolean;
}

export class DataFlashLog {
  readonly formats = new Map<string, DfFormat>();
  readonly byId: (DfFormat | undefined)[] = new Array<DfFormat | undefined>(256);
  readonly unitLabels = new Map<string, string>();
  readonly multipliers = new Map<string, number>();
  /** Лог до появи `TimeUS`: перше поле — `TimeMS`, мілісекунди від увімкнення. Читаємо його як `TimeUS`. */
  get legacyTime(): boolean {
    // Нова прошивка теж описує кілька повідомлень із TimeMS (DMS, GMB1), але не пише їх: рахуємо лише записані
    for (const [name, f] of this.formats) if (f.ms && this.count(name) > 0) return true;
    return false;
  }
  integrity: DfIntegrity;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;

  constructor(buffer: ArrayBuffer, opts: DataFlashOptions = {}) {
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
    this.integrity = { size: buffer.byteLength, messages: 0, skippedBytes: 0, resyncs: 0, truncated: false };
    if (buffer.byteLength === 0) throw new ParseError('empty');
    this.addFormat(FMT_ID, FMT_LEN, 'FMT', 'BBnNZ', 'Type,Length,Name,Format,Columns');
    this.scan(opts);
    if (this.integrity.messages === 0 || this.formats.size < 2) throw new ParseError('no-messages');
    this.readUnits();
  }

  private scan(opts: DataFlashOptions): void {
    const b = this.bytes;
    const n = b.length;
    let pos = 0;
    let synced = true;
    let nextTick = 0;
    while (pos + 3 <= n) {
      if (pos >= nextTick) {
        opts.onProgress?.(pos / n);
        if (opts.shouldStop?.()) return;
        nextTick = pos + (1 << 20);
      }
      const fmt = b[pos] === HEAD1 && b[pos + 1] === HEAD2 ? this.byId[b[pos + 2]!] : undefined;
      if (!fmt) {
        if (synced) this.integrity.resyncs++;
        synced = false;
        this.integrity.skippedBytes++;
        pos++;
        continue;
      }
      const end = pos + fmt.length;
      if (end > n) {
        this.integrity.truncated = true;
        break;
      }
      // Після втрати синхронізації віримо повідомленню лише тоді, коли за ним стоїть ще один заголовок.
      if (!synced && end + 2 <= n && !(b[end] === HEAD1 && b[end + 1] === HEAD2)) {
        this.integrity.skippedBytes++;
        pos++;
        continue;
      }
      synced = true;
      if (fmt.id === FMT_ID) this.readFormat(pos);
      fmt.offsets.push(pos);
      this.integrity.messages++;
      pos = end;
    }
    // Нулі наприкінці — звичайне доповнення блоку флешпамʼяті, а не пошкодження.
    if (!synced) {
      let tail = n;
      while (tail > 0 && (b[tail - 1] === 0 || b[tail - 1] === 0xff)) tail--;
      const padding = Math.min(n - tail, this.integrity.skippedBytes);
      this.integrity.skippedBytes -= padding;
      if (padding > 0 && this.integrity.skippedBytes <= 3) {
        this.integrity.skippedBytes = 0;
        this.integrity.resyncs = Math.max(0, this.integrity.resyncs - 1);
      }
    }
    opts.onProgress?.(1);
  }

  private readFormat(pos: number): void {
    const id = this.bytes[pos + 3]!;
    const length = this.bytes[pos + 4]!;
    const name = this.str(pos + 5, 4);
    if (!/^[A-Za-z0-9_]{1,4}$/.test(name) || length < 3) return;
    const known = this.byId[id];
    if (known && known.name === name) return;
    this.addFormat(id, length, name, this.str(pos + 9, 16), this.str(pos + 25, 64));
  }

  private addFormat(id: number, length: number, name: string, format: string, columns: string): void {
    const cols = columns.split(',').filter(Boolean);
    const fieldOffsets: number[] = [];
    let at = 3;
    for (const ch of format) {
      fieldOffsets.push(at);
      at += SIZE[ch] ?? NaN;
    }
    // Опис, що не сходиться з довжиною, небезпечний: пропускати такі повідомлення можна, читати значення — ні.
    const usable = at === length && cols.length === format.length;
    const fmt: DfFormat = {
      id, length, name, format, columns: usable ? cols : [], units: '', mults: '',
      fieldOffsets, offsets: new GrowI32(name === 'FMT' ? 256 : 64),
    };
    if (fmt.columns[0] === 'TimeMS' && format[0] === 'I') {
      fmt.columns[0] = 'TimeUS';
      fmt.ms = true;
    }
    this.byId[id] = fmt;
    this.formats.set(name, fmt);
  }

  private readUnits(): void {
    for (let i = 0; i < this.count('UNIT'); i++) {
      this.unitLabels.set(String.fromCharCode(this.num('UNIT', 'Id', i)), this.text('UNIT', 'Label', i));
    }
    for (let i = 0; i < this.count('MULT'); i++) {
      this.multipliers.set(String.fromCharCode(this.num('MULT', 'Id', i)), this.num('MULT', 'Mult', i));
    }
    for (let i = 0; i < this.count('FMTU'); i++) {
      const target = this.byId[this.num('FMTU', 'FmtType', i)];
      if (!target) continue;
      target.units = this.text('FMTU', 'UnitIds', i);
      target.mults = this.text('FMTU', 'MultIds', i);
    }
  }

  private str(pos: number, max: number): string {
    let s = '';
    for (let i = 0; i < max; i++) {
      const c = this.bytes[pos + i]!;
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  count(name: string): number {
    return this.formats.get(name)?.offsets.length ?? 0;
  }

  has(name: string, column?: string): boolean {
    const f = this.formats.get(name);
    return !!f && f.offsets.length > 0 && (column === undefined || f.columns.includes(column));
  }

  unitOf(name: string, column: string): string {
    const f = this.formats.get(name);
    const i = f ? f.columns.indexOf(column) : -1;
    return i >= 0 && f ? (this.unitLabels.get(f.units[i] ?? '') ?? '') : '';
  }

  private reader(ch: string): ((p: number) => number) | null {
    const v = this.view;
    const k = SCALE[ch] ?? 1;
    switch (ch) {
      case 'b': return (p) => v.getInt8(p);
      case 'B': case 'M': return (p) => v.getUint8(p);
      case 'h': return (p) => v.getInt16(p, true);
      case 'H': return (p) => v.getUint16(p, true);
      case 'c': return (p) => v.getInt16(p, true) * k;
      case 'C': return (p) => v.getUint16(p, true) * k;
      case 'i': return (p) => v.getInt32(p, true);
      case 'I': return (p) => v.getUint32(p, true);
      case 'e': case 'L': return (p) => v.getInt32(p, true) * k;
      case 'E': return (p) => v.getUint32(p, true) * k;
      case 'f': return (p) => v.getFloat32(p, true);
      case 'g': return (p) => half(v.getUint16(p, true));
      case 'd': return (p) => v.getFloat64(p, true);
      case 'q': return (p) => v.getInt32(p + 4, true) * 4294967296 + v.getUint32(p, true);
      case 'Q': return (p) => v.getUint32(p + 4, true) * 4294967296 + v.getUint32(p, true);
      default: return null;
    }
  }

  private locate(name: string, column: string): { f: DfFormat; at: number; ch: string; k: number } | null {
    const f = this.formats.get(name);
    if (!f) return null;
    const i = f.columns.indexOf(column);
    return i < 0 ? null : { f, at: f.fieldOffsets[i]!, ch: f.format[i]!, k: i === 0 && f.ms ? 1000 : 1 };
  }

  num(name: string, column: string, row: number): number {
    const loc = this.locate(name, column);
    const read = loc && this.reader(loc.ch);
    return loc && read && row < loc.f.offsets.length ? read(loc.f.offsets.data[row]! + loc.at) * loc.k : NaN;
  }

  text(name: string, column: string, row: number): string {
    const loc = this.locate(name, column);
    if (!loc || row >= loc.f.offsets.length) return '';
    return this.str(loc.f.offsets.data[row]! + loc.at, SIZE[loc.ch] ?? 0);
  }

  /** Стовпець значень; `rows` обмежує вибірку, наприклад одним екземпляром датчика. */
  column(name: string, column: string, rows?: Int32Array): Float64Array {
    const loc = this.locate(name, column);
    const read = loc && this.reader(loc.ch);
    if (!loc || !read) return new Float64Array(0);
    const off = loc.f.offsets.data;
    const n = rows ? rows.length : loc.f.offsets.length;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = read(off[rows ? rows[i]! : i]! + loc.at) * loc.k;
    return out;
  }

  /** Рядки, згруповані за полем екземпляра (I, IMU, Inst, C…). */
  instances(name: string, column: string): Map<number, Int32Array> {
    const ids = this.column(name, column);
    const map = new Map<number, number[]>();
    for (let i = 0; i < ids.length; i++) {
      const list = map.get(ids[i]!);
      if (list) list.push(i);
      else map.set(ids[i]!, [i]);
    }
    return new Map([...map].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, Int32Array.from(v)]));
  }

  /** Масив int16[32] (формат `a`) з пакетів ISBD. */
  int16Array(name: string, column: string, row: number, out: Float32Array, at: number, scale: number): void {
    const loc = this.locate(name, column);
    if (!loc || loc.ch !== 'a') return;
    const p = loc.f.offsets.data[row]! + loc.at;
    for (let i = 0; i < 32 && at + i < out.length; i++) out[at + i] = this.view.getInt16(p + i * 2, true) * scale;
  }
}
