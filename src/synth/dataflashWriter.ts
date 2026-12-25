/** Запис справжнього DataFlash .bin за libraries/AP_Logger/LogStructure.h (Copter-4.6.3). */
import { ByteWriter } from './bytes.ts';

interface Def {
  id: number;
  format: string;
  columns: string;
  units: string;
  mults: string;
}

const LEN: Record<string, number> = { a: 64, b: 1, B: 1, M: 1, h: 2, H: 2, c: 2, C: 2, i: 4, I: 4, e: 4, E: 4, L: 4, f: 4, d: 8, n: 4, N: 16, Z: 64, q: 8, Q: 8 };

export class DataFlashWriter {
  readonly out = new ByteWriter();
  private readonly defs = new Map<string, Def>();
  private nextId = 129;

  constructor() {
    const base: [string, string, string, string, string, number][] = [
      ['FMT', 'BBnNZ', 'Type,Length,Name,Format,Columns', '-b---', '-----', 128],
      ['UNIT', 'QbZ', 'TimeUS,Id,Label', 's--', 'F--', 0],
      ['FMTU', 'QBNN', 'TimeUS,FmtType,UnitIds,MultIds', 's---', 'F---', 0],
      ['MULT', 'Qbd', 'TimeUS,Id,Mult', 's--', 'F--', 0],
    ];
    for (const [n, f, c, u, m, id] of base) this.define(n, f, c, u, m, id);
    const units: [string, string][] = [['-', ''], ['?', 'UNKNOWN'], ['A', 'A'], ['a', 'Ah'], ['d', 'deg'], ['k', 'deg/s'], ['D', 'deglatitude'], ['E', 'rad/s'], ['G', 'Gauss'], ['h', 'degheading'], ['m', 'm'], ['n', 'm/s'], ['o', 'm/s/s'], ['O', 'degC'], ['%', '%'], ['S', 'satellites'], ['s', 's'], ['q', 'rpm'], ['U', 'deglongitude'], ['v', 'V'], ['w', 'Ohm'], ['X', 'W.h'], ['Y', 'us'], ['z', 'Hz'], ['#', 'instance']];
    for (const [id, label] of units) this.write('UNIT', 0, id.charCodeAt(0), label);
    const mults: [string, number][] = [['-', 0], ['?', 1], ['0', 1], ['A', 0.1], ['B', 0.01], ['C', 0.001], ['F', 1e-6], ['G', 1e-7]];
    for (const [id, v] of mults) this.write('MULT', 0, id.charCodeAt(0), v);
  }

  define(name: string, format: string, columns: string, units: string, mults: string, fixedId = 0): void {
    const id = fixedId || this.nextId++;
    this.defs.set(name, { id, format, columns, units, mults });
    const len = 3 + [...format].reduce((s, ch) => s + LEN[ch]!, 0);
    this.write('FMT', id, len, name, format, columns);
    if (this.defs.has('FMTU')) this.write('FMTU', 0, id, units, mults);
  }

  write(name: string, ...values: (number | string | ArrayLike<number>)[]): void {
    const def = this.defs.get(name);
    if (!def) throw new Error(`немає опису ${name}`);
    const o = this.out;
    o.u8(0xa3);
    o.u8(0x95);
    o.u8(def.id);
    for (let i = 0; i < def.format.length; i++) {
      const v = values[i]!;
      const x = v as number;
      switch (def.format[i]) {
        case 'b': case 'B': case 'M': o.u8(x); break;
        case 'h': case 'H': o.u16(Math.round(x)); break;
        case 'c': case 'C': o.u16(Math.round(x * 100)); break;
        case 'i': case 'I': o.u32(Math.round(x)); break;
        case 'e': case 'E': o.u32(Math.round(x * 100)); break;
        case 'L': o.u32(Math.round(x * 1e7)); break;
        case 'f': o.f32(x); break;
        case 'd': o.f64(x); break;
        case 'Q': o.u64(Math.round(x)); break;
        case 'n': o.text(v as string, 4); break;
        case 'N': o.text(v as string, 16); break;
        case 'Z': o.text(v as string, 64); break;
        case 'a': for (let k = 0; k < 32; k++) o.u16(Math.round((v as ArrayLike<number>)[k]!)); break;
        default: throw new Error(`формат ${def.format[i]}`);
      }
    }
  }
}
