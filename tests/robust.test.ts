import { describe, expect, it } from 'vitest';
import { analyze } from '../src/dsp/analyze.ts';
import { gapsOf } from '../src/model/gaps.ts';
import { ParseError } from '../src/parsers/growable.ts';
import { runRules } from '../src/rules/index.ts';
import { makeArduPilot } from '../src/synth/ardupilot.ts';
import { makeBetaflight } from '../src/synth/betaflight.ts';
import { openModel, sessionsOf } from '../src/workers/open.ts';

const files = { bin: makeArduPilot({ seconds: 22 }).buffer, bbl: makeBetaflight({ seconds: 22 }).buffer };
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

/** Відкрити й проаналізувати або отримати зрозумілу помилку; решта винятків — це дефект. */
function survive(buffer: ArrayBuffer): 'ok' | string {
  try {
    const m = openModel(buffer, 'x');
    const a = analyze(m, null, null);
    for (const f of runRules({ m, a, profile: null })) if (f.outcome.status === 'fired') for (const e of f.outcome.evidence) if (typeof e.value === 'number' && !Number.isFinite(e.value)) throw new Error(`${f.rule}: ${e.label} = ${e.value}`);
    return 'ok';
  } catch (e) {
    if (e instanceof ParseError) return e.code;
    throw e;
  }
}

describe('пошкоджені файли', () => {
  it('порожній і чужий файл дають названу помилку', () => {
    expect(survive(new ArrayBuffer(0))).toBe('empty');
    expect(survive(new TextEncoder().encode('PK\u0003\u0004 not a log').buffer as ArrayBuffer)).toBe('unknown-format');
    expect(survive(new Uint8Array(100000).buffer)).toBe('unknown-format');
  });
  it.each(['bin', 'bbl'] as const)('%s: обрізаний у будь-якому місці читається до обриву', (k) => {
    const b = files[k];
    for (const share of [0.0005, 0.01, 0.1, 0.33, 0.7, 0.999]) survive(b.slice(0, Math.floor(b.byteLength * share)));
    const half = openModel(b.slice(0, b.byteLength / 2), 'x');
    expect(half.duration).toBeGreaterThan(8);
    expect(half.integrity.truncated || half.integrity.cleanEnd === false).toBe(true);
  });
  it.each(['bin', 'bbl'] as const)('%s: випадкові псування не ламають аналіз', (k) => {
    for (let seed = 1; seed <= 12; seed++) {
      const u = new Uint8Array(files[k].slice(0));
      const r = random(seed * 7919);
      const hits = [3, 50, 800][seed % 3]!;
      for (let i = 0; i < hits; i++) u[Math.floor(r() * u.length)] = Math.floor(r() * 256);
      if (seed % 4 === 0) u.fill(0, Math.floor(u.length * 0.4), Math.floor(u.length * 0.45));
      if (seed % 4 === 1) u.fill(255, Math.floor(u.length * 0.6), Math.floor(u.length * 0.62));
      survive(u.buffer);
    }
  });
  it('дірка всередині .bin: запис після неї збережено', () => {
    const u = new Uint8Array(files.bin.slice(0));
    u.fill(0, Math.floor(u.length * 0.5), Math.floor(u.length * 0.52));
    const m = openModel(u.buffer, 'x');
    expect(m.duration).toBeGreaterThan(20);
    expect(m.integrity.corrupt).toBeGreaterThan(0);
  });
  it('старий лог із TimeMS: час, гіроскоп у °/с і чесна прогалина замість порад', () => {
    const out: number[] = [], text = (x: string, n: number): number[] => Array.from({ length: n }, (_, i) => x.charCodeAt(i) || 0);
    const fmt = (id: number, len: number, name: string, f: string, c: string): number => out.push(0xa3, 0x95, 128, id, len, ...text(name, 4), ...text(f, 16), ...text(c, 64));
    fmt(128, 89, 'FMT', 'BBnNZ', 'Type,Length,Name,Format,Columns');
    fmt(130, 31, 'IMU', 'Iffffff', 'TimeMS,GyrX,GyrY,GyrZ,AccX,AccY,AccZ');
    for (let i = 0; i < 500; i++) {
      const b = new DataView(new ArrayBuffer(28));
      b.setUint32(0, 5000 + i * 20, true);
      [Math.PI / 2, 0, 0, 0, 0, -9.8].forEach((v, k) => b.setFloat32(4 + k * 4, v, true));
      out.push(0xa3, 0x95, 130, ...new Uint8Array(b.buffer));
    }
    const m = openModel(new Uint8Array(out).buffer, 'old.bin');
    expect(m.duration).toBeCloseTo(9.98, 2);
    expect(m.channels.get('gyro.roll')!.v[7]).toBeCloseTo(90, 3);
    expect(gapsOf(m)).toEqual(['apLegacy']);
    expect(m.board).toBe('');
  });
  it('кілька записів в одному .bbl', () => {
    const a = new Uint8Array(files.bbl), b = new Uint8Array(makeBetaflight({ seconds: 5 }).buffer);
    const u = new Uint8Array(a.length + b.length);
    u.set(a);
    u.set(b, a.length);
    const { list } = sessionsOf(u.buffer);
    expect(list).toHaveLength(2);
    expect(openModel(u.buffer, 'x', 1).duration).toBeLessThan(7);
    expect(openModel(u.buffer, 'x', 0).duration).toBeGreaterThan(20);
  });
});
