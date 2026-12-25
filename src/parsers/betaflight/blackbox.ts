/**
 * Читач Betaflight Blackbox (.bbl/.bfl/.txt).
 *
 * Кодування й предиктори — за src/main/blackbox/{blackbox.c,blackbox_encoding.c,blackbox_fielddefs.h}
 * Betaflight 2025.12.5; логіка відновлення після пошкодження — за blackbox-log-viewer (GPL-3.0).
 */
import { GrowF64, GrowI32, ParseError, type Progress } from '../growable.ts';

const MARKER = 'H Product:Blackbox flight data recorder by Nicholas Sherlock';

const P = {
  ZERO: 0, PREVIOUS: 1, STRAIGHT_LINE: 2, AVERAGE_2: 3, MINTHROTTLE: 4, MOTOR_0: 5, INC: 6,
  HOME_COORD: 7, C1500: 8, VBATREF: 9, LAST_MAIN_TIME: 10, MINMOTOR: 11,
} as const;
const E = {
  SIGNED_VB: 0, UNSIGNED_VB: 1, NEG_14BIT: 3, TAG8_8SVB: 6, TAG2_3S32: 7, TAG8_4S16: 8, NULL: 9, TAG2_3SVARIABLE: 10,
} as const;

const MAX_FRAME = 256;
const MAX_ITER_JUMP = 5000 * 10;
const MAX_TIME_JUMP = 10 * 1000000;

interface FrameDef {
  names: string[];
  predictor: number[];
  encoding: number[];
}

export interface BbEvent {
  type: 'syncBeep' | 'inflightAdjustment' | 'loggingResume' | 'disarm' | 'flightMode' | 'logEnd';
  time: number;
  value: number;
  value2: number;
}

export interface BbTable {
  names: string[];
  /** Час кожного рядка, мкс від увімкнення, з розгорнутим переповненням uint32. */
  time: Float64Array;
  columns: Map<string, Int32Array>;
}

export interface BbSession {
  index: number;
  headers: Map<string, string>;
  main: BbTable;
  slow: BbTable;
  gps: BbTable;
  events: BbEvent[];
  integrity: {
    bytes: number;
    frames: { I: number; P: number; S: number; G: number; H: number; E: number };
    corruptFrames: number;
    droppedIterations: number;
    /** Лог завершено подією «End of log»: інакше запис обірвався. */
    cleanEnd: boolean;
  };
}

export interface BbSessionInfo {
  index: number;
  start: number;
  end: number;
  headers: Map<string, string>;
}

function findMarkers(bytes: Uint8Array): number[] {
  const pat = new TextEncoder().encode(MARKER);
  const out: number[] = [];
  let i = bytes.indexOf(pat[0]!);
  while (i >= 0 && i <= bytes.length - pat.length) {
    let k = 1;
    while (k < pat.length && bytes[i + k] === pat[k]) k++;
    if (k === pat.length) {
      out.push(i);
      i = bytes.indexOf(pat[0]!, i + pat.length);
    } else i = bytes.indexOf(pat[0]!, i + 1);
  }
  return out;
}

function readHeaders(bytes: Uint8Array, start: number, end: number): { headers: Map<string, string>; bodyAt: number } {
  const headers = new Map<string, string>();
  let pos = start;
  while (pos + 1 < end && bytes[pos] === 0x48 && bytes[pos + 1] === 0x20) {
    let e = pos;
    while (e < end && e - pos < 2048 && bytes[e] !== 0x0a && bytes[e] !== 0) e++;
    if (bytes[e] !== 0x0a) break;
    let line = '';
    for (let i = pos + 2; i < e; i++) line += String.fromCharCode(bytes[i]!);
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon), line.slice(colon + 1).trim());
    pos = e + 1;
  }
  return { headers, bodyAt: pos };
}

export function listSessions(buffer: ArrayBuffer): BbSessionInfo[] {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) throw new ParseError('empty');
  const at = findMarkers(bytes);
  if (at.length === 0) throw new ParseError('no-session');
  return at.map((start, index) => {
    const end = at[index + 1] ?? bytes.length;
    return { index, start, end, headers: readHeaders(bytes, start, end).headers };
  });
}

function ints(s: string | undefined): number[] {
  return s ? s.split(',').map((x) => Number.parseInt(x, 10)) : [];
}

function frameDef(headers: Map<string, string>, ch: string, inherit?: FrameDef): FrameDef | null {
  const names = headers.get(`Field ${ch} name`)?.split(',') ?? inherit?.names;
  const predictor = ints(headers.get(`Field ${ch} predictor`));
  const encoding = ints(headers.get(`Field ${ch} encoding`));
  if (!names || predictor.length !== names.length || encoding.length !== names.length) return null;
  return { names, predictor, encoding };
}

class Reader {
  pos: number;
  eof = false;
  readonly end: number;
  private readonly b: Uint8Array;
  constructor(b: Uint8Array, pos: number, end: number) {
    this.b = b;
    this.pos = pos;
    this.end = end;
  }
  byte(): number {
    if (this.pos >= this.end) {
      this.eof = true;
      return 0;
    }
    return this.b[this.pos++]!;
  }
  uvb(): number {
    let result = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const c = this.byte();
      result |= (c & 0x7f) << shift;
      if (c < 128) return result >>> 0;
    }
    return 0;
  }
  svb(): number {
    const u = this.uvb();
    return (u >>> 1) ^ -(u & 1);
  }
  /** Значення з вибором ширини 8/16/24/32 біти, спільне для обох варіантів TAG2_3. */
  private wide(sel: number, v: Int32Array): void {
    for (let i = 0; i < 3; i++, sel >>= 2) {
      const a = this.byte();
      switch (sel & 3) {
        case 0: v[i] = (a << 24) >> 24; break;
        case 1: v[i] = ((a | (this.byte() << 8)) << 16) >> 16; break;
        case 2: v[i] = ((a | (this.byte() << 8) | (this.byte() << 16)) << 8) >> 8; break;
        default: v[i] = a | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24);
      }
    }
  }
  tag2_3s32(v: Int32Array): void {
    const a = this.byte();
    switch (a >> 6) {
      case 0:
        v[0] = (a << 26) >> 30; v[1] = (a << 28) >> 30; v[2] = (a << 30) >> 30;
        break;
      case 1: {
        const b = this.byte();
        v[0] = (a << 28) >> 28; v[1] = (b << 24) >> 28; v[2] = (b << 28) >> 28;
        break;
      }
      case 2:
        v[0] = (a << 26) >> 26; v[1] = (this.byte() << 26) >> 26; v[2] = (this.byte() << 26) >> 26;
        break;
      default: this.wide(a, v);
    }
  }
  tag2_3sVariable(v: Int32Array): void {
    const a = this.byte();
    switch (a >> 6) {
      case 0:
        v[0] = (a << 26) >> 30; v[1] = (a << 28) >> 30; v[2] = (a << 30) >> 30;
        break;
      case 1: {
        const w = (a << 8) | this.byte(); // ss11 1112 2222 3333
        v[0] = (w << 18) >> 27; v[1] = (w << 23) >> 27; v[2] = (w << 28) >> 28;
        break;
      }
      case 2: {
        const w = (a << 16) | (this.byte() << 8) | this.byte(); // ss11 1111 1122 2222 2333 3333
        v[0] = (w << 10) >> 24; v[1] = (w << 18) >> 25; v[2] = (w << 25) >> 25;
        break;
      }
      default: this.wide(a, v);
    }
  }
  tag8_4s16(v: Int32Array): void {
    let sel = this.byte();
    let half = false;
    let buf = 0;
    for (let i = 0; i < 4; i++, sel >>= 2) {
      switch (sel & 3) {
        case 0: v[i] = 0; break;
        case 1:
          if (!half) {
            buf = this.byte();
            v[i] = (buf << 24) >> 28;
          } else v[i] = (buf << 28) >> 28;
          half = !half;
          break;
        case 2:
          if (!half) v[i] = (this.byte() << 24) >> 24;
          else {
            const hi = buf & 15;
            buf = this.byte();
            v[i] = (((hi << 4) | (buf >> 4)) << 24) >> 24;
          }
          break;
        default:
          if (!half) {
            const hi = this.byte();
            v[i] = (((hi << 8) | this.byte()) << 16) >> 16;
          } else {
            const hi = buf & 15;
            const mid = this.byte();
            buf = this.byte();
            v[i] = (((hi << 12) | (mid << 4) | (buf >> 4)) << 16) >> 16;
          }
      }
    }
  }
}

class Table {
  readonly cols: GrowI32[];
  readonly time = new GrowF64(4096);
  readonly names: string[];
  constructor(names: string[], capacity: number) {
    this.names = names;
    this.cols = names.map(() => new GrowI32(capacity));
  }
  push(time: number, row: Float64Array): void {
    this.time.push(time);
    for (let i = 0; i < this.cols.length; i++) this.cols[i]!.push(row[i]!);
  }
  done(): BbTable {
    const columns = new Map<string, Int32Array>();
    this.names.forEach((n, i) => columns.set(n, this.cols[i]!.data.subarray(0, this.cols[i]!.length)));
    return { names: this.names, time: this.time.done(), columns };
  }
}

export interface BbOptions {
  onProgress?: Progress;
  shouldStop?: () => boolean;
}

export function parseSession(buffer: ArrayBuffer, info: BbSessionInfo, opts: BbOptions = {}): BbSession {
  const bytes = new Uint8Array(buffer);
  const { headers, bodyAt } = readHeaders(bytes, info.start, info.end);
  const defI = frameDef(headers, 'I');
  const defP = defI && frameDef(headers, 'P', defI);
  if (!defI || !defP || defI.names[0] !== 'loopIteration' || defI.names[1] !== 'time') throw new ParseError('bad-header');
  const defS = frameDef(headers, 'S');
  const defG = frameDef(headers, 'G');
  const defH = frameDef(headers, 'H');

  const num = (k: string, d: number): number => {
    const v = Number.parseInt(headers.get(k) ?? '', 10);
    return Number.isFinite(v) ? v : d;
  };
  const minthrottle = num('minthrottle', 1150);
  const minMotor = ints(headers.get('motorOutput'))[0] ?? minthrottle;
  const vbatref = num('vbatref', 0);
  const intervalI = Math.max(1, num('I interval', 32));
  // Старі логи пишуть «P interval: 1/2», нові — просте число.
  const pRaw = headers.get('P interval') ?? '1';
  let pNum = 1;
  let pDen = 1;
  if (pRaw.includes('/')) {
    pNum = Math.max(1, Number.parseInt(pRaw, 10) || 1);
    pDen = Math.max(1, Number.parseInt(pRaw.split('/')[1]!, 10) || 1);
  } else pDen = Math.max(1, Number.parseInt(pRaw, 10) || 1);

  const n = defI.names.length;
  const motor0 = defI.names.indexOf('motor[0]');
  const r = new Reader(bytes, bodyAt, info.end);
  const v = new Int32Array(8);
  const main = new Table(defI.names, Math.max(1024, Math.floor((info.end - bodyAt) / 60)));
  const slow = new Table(defS?.names ?? [], 64);
  const gps = new Table(defG?.names ?? [], 256);
  const events: BbEvent[] = [];
  const integrity: BbSession['integrity'] = {
    bytes: info.end - info.start,
    frames: { I: 0, P: 0, S: 0, G: 0, H: 0, E: 0 },
    corruptFrames: 0, droppedIterations: 0, cleanEnd: false,
  };

  let cur: Float64Array = new Float64Array(n);
  let prev: Float64Array = new Float64Array(n);
  let prev2: Float64Array = new Float64Array(n);
  let valid = false;
  let lastIter = -1;
  let lastTime = -1; // сирий uint32
  let wrap = 0;
  const rowS = new Float64Array(defS?.names.length ?? 0);
  const rowG = new Float64Array(defG?.names.length ?? 0);
  const rowH = new Float64Array(defH?.names.length ?? 0);
  let haveHome = false;
  const home = [0, 0];

  const absTime = (t: number): number => t + wrap;

  const shouldLog = (i: number): boolean => ((i % intervalI) + pNum - 1) % pDen < pNum;
  const skippedAfter = (iter: number): number => {
    let c = 0;
    for (let i = iter + 1; !shouldLog(i) && c < intervalI; i++) c++;
    return c;
  };

  const readFrame = (def: FrameDef, out: Float64Array, p1: Float64Array | null, p2: Float64Array | null, skipped: number): void => {
    const { predictor, encoding } = def;
    const count = predictor.length;
    let homeIdx = 0;
    const apply = (i: number, raw: number): void => {
      let x = raw;
      switch (predictor[i]) {
        case P.PREVIOUS: if (p1) x += p1[i]!; break;
        case P.STRAIGHT_LINE: if (p1 && p2) x += 2 * p1[i]! - p2[i]!; break;
        case P.AVERAGE_2: if (p1 && p2) x += Math.trunc((p1[i]! + p2[i]!) / 2); break;
        case P.MINTHROTTLE: x = (x | 0) + minthrottle; break;
        case P.MINMOTOR: x = (x | 0) + minMotor; break;
        case P.MOTOR_0: if (motor0 >= 0) x += out[motor0]!; break;
        case P.HOME_COORD: x += home[homeIdx++ & 1]!; break;
        case P.C1500: x += 1500; break;
        case P.VBATREF: x += vbatref; break;
        case P.LAST_MAIN_TIME: x += Math.max(0, lastTime); break;
        default:
      }
      out[i] = x;
    };
    for (let i = 0; i < count; ) {
      if (predictor[i] === P.INC) {
        out[i] = skipped + 1 + (p1 ? p1[i]! : 0);
        i++;
        continue;
      }
      switch (encoding[i]) {
        case E.SIGNED_VB: apply(i++, r.svb()); break;
        case E.UNSIGNED_VB: apply(i++, r.uvb()); break;
        case E.NEG_14BIT: apply(i++, -((r.uvb() << 18) >> 18)); break;
        case E.TAG8_4S16:
          r.tag8_4s16(v);
          for (let k = 0; k < 4 && i < count; k++) apply(i++, v[k]!);
          break;
        case E.TAG2_3S32:
          r.tag2_3s32(v);
          for (let k = 0; k < 3 && i < count; k++) apply(i++, v[k]!);
          break;
        case E.TAG2_3SVARIABLE:
          r.tag2_3sVariable(v);
          for (let k = 0; k < 3 && i < count; k++) apply(i++, v[k]!);
          break;
        case E.TAG8_8SVB: {
          let g = 1;
          while (g < 8 && i + g < count && encoding[i + g] === E.TAG8_8SVB) g++;
          if (g === 1) apply(i++, r.svb());
          else {
            const mask = r.byte();
            for (let k = 0; k < g; k++) apply(i++, mask & (1 << k) ? r.svb() : 0);
          }
          break;
        }
        case E.NULL: apply(i++, 0); break;
        default:
          throw new ParseError('bad-header', `encoding ${encoding[i]}`);
      }
    }
  };

  const isMarker = (c: number): boolean =>
    c === 0x49 || c === 0x50 || c === 0x45 || (c === 0x53 && !!defS) || (c === 0x47 && !!defG) || (c === 0x48 && !!defH);

  const timeNow = (): number => (lastTime < 0 ? 0 : absTime(lastTime));

  const readEvent = (): { ev: BbEvent | null; ok: boolean; end: boolean } => {
    const type = r.byte();
    const ev = (t: BbEvent['type'], value = 0, value2 = 0): { ev: BbEvent; ok: boolean; end: boolean } =>
      ({ ev: { type: t, time: timeNow(), value, value2 }, ok: true, end: t === 'logEnd' });
    switch (type) {
      case 0: return ev('syncBeep', r.uvb());
      case 13: {
        const fn = r.byte();
        if (fn < 128) return ev('inflightAdjustment', fn, r.svb());
        const dv = new DataView(new ArrayBuffer(4));
        for (let i = 0; i < 4; i++) dv.setUint8(i, r.byte());
        return ev('inflightAdjustment', fn & 127, dv.getFloat32(0, true));
      }
      case 14: return ev('loggingResume', r.uvb(), r.uvb());
      case 15: return ev('disarm', r.uvb());
      case 30: return ev('flightMode', r.uvb(), r.uvb());
      case 255: {
        const expect = 'End of log\0';
        for (let i = 0; i < expect.length; i++) if (r.byte() !== expect.charCodeAt(i)) return { ev: null, ok: false, end: false };
        return ev('logEnd');
      }
      default: return { ev: null, ok: false, end: false };
    }
  };

  let tick = r.pos + (1 << 19);
  let inGarbage = false;
  while (r.pos < r.end) {
    if (r.pos >= tick) {
      opts.onProgress?.((r.pos - info.start) / (info.end - info.start));
      if (opts.shouldStop?.()) break;
      tick = r.pos + (1 << 19);
    }
    const start = r.pos;
    const c = r.byte();
    if (!isMarker(c)) {
      if (!inGarbage) integrity.corruptFrames++;
      inGarbage = true;
      valid = false;
      continue;
    }
    let ok = true;
    let ended = false;
    let event: BbEvent | null = null;
    switch (c) {
      case 0x49: readFrame(defI, cur, null, null, 0); break;
      case 0x50:
        // Без опорного кадру різницю немає від чого відкладати, але довжину кадру знати треба.
        readFrame(defP, cur, prev, prev2, lastIter < 0 ? 0 : skippedAfter(prev[0]!));
        break;
      case 0x53: readFrame(defS!, rowS, null, null, 0); break;
      case 0x47: readFrame(defG!, rowG, null, null, 0); break;
      case 0x48: readFrame(defH!, rowH, null, null, 0); break;
      default: {
        const res = readEvent();
        ok = res.ok;
        ended = res.end;
        event = res.ev;
      }
    }
    // Кадр цілий, якщо за ним стоїть наступний маркер або кінець запису.
    const atEnd = r.pos >= r.end;
    if (r.eof || r.pos - start > MAX_FRAME || (!ended && !atEnd && !isMarker(bytes[r.pos]!))) ok = false;
    if (!ok) {
      if (r.eof && start > r.end - MAX_FRAME) break; // обірваний останній кадр
      if (!inGarbage) integrity.corruptFrames++;
      inGarbage = true;
      valid = false;
      r.eof = false;
      r.pos = start + 1;
      continue;
    }
    if (c === 0x49 || c === 0x50) {
      const iter = cur[0]!;
      const t = ((cur[1]! % 4294967296) + 4294967296) % 4294967296;
      cur[1] = t;
      if (c === 0x50 && !valid) {
        integrity.corruptFrames++;
        inGarbage = true;
        continue;
      }
      let dt = t - lastTime;
      const rolled = lastTime >= 0 && dt < -2147483648;
      if (rolled) dt += 4294967296;
      const jumpOk = lastIter < 0 || !valid || (iter > lastIter && iter - lastIter < MAX_ITER_JUMP && dt >= 0 && dt < MAX_TIME_JUMP);
      if (!jumpOk || (lastIter >= 0 && !valid && (dt < 0 || iter < lastIter))) {
        // Неможливий стрибок часу: значення зіпсоване, чекаємо наступного опорного кадру.
        integrity.corruptFrames++;
        inGarbage = true;
        valid = false;
        r.pos = start + 1;
        continue;
      }
      if (rolled) wrap += 4294967296;
      if (lastIter >= 0) integrity.droppedIterations += Math.max(0, iter - lastIter - 1 - skippedAfter(lastIter));
      lastIter = iter;
      lastTime = t;
      main.push(absTime(t), cur);
      integrity.frames[c === 0x49 ? 'I' : 'P']++;
      const spare = prev2;
      if (c === 0x49) {
        prev2 = Float64Array.from(cur);
        prev = cur;
        cur = spare;
      } else {
        prev2 = prev;
        prev = cur;
        cur = spare;
      }
      valid = true;
    } else if (c === 0x53) {
      integrity.frames.S++;
      slow.push(timeNow(), rowS);
    } else if (c === 0x48) {
      integrity.frames.H++;
      home[0] = rowH[0]!;
      home[1] = rowH[1]!;
      haveHome = true;
    } else if (c === 0x47) {
      integrity.frames.G++;
      if (haveHome) {
        const ti = defG!.names.indexOf('time');
        gps.push(ti >= 0 ? absTime(rowG[ti]!) : timeNow(), rowG);
      }
    } else if (event) {
      integrity.frames.E++;
      events.push(event);
      if (event.type === 'loggingResume') {
        lastIter = event.value - 1;
        if (event.value2 < lastTime) wrap += event.value2 < lastTime - 2147483648 ? 4294967296 : 0;
        lastTime = event.value2;
        valid = false;
      }
      if (ended) {
        integrity.cleanEnd = true;
        break;
      }
    }
    inGarbage = false;
  }
  opts.onProgress?.(1);
  return { index: info.index, headers, main: main.done(), slow: slow.done(), gps: gps.done(), events, integrity };
}
