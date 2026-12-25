import { describe, expect, it } from 'vitest';
import { analyze, boardFilters } from '../src/dsp/analyze.ts';
import { applyToPsd, atMoment, delayMs, dynCenters, respond, transfer } from '../src/dsp/filters.ts';
import { ap, bf } from './helpers.ts';

describe('симулятор фільтрів', () => {
  const m = bf({ motorNoise: 12, rpmFilter: true });
  const a = analyze(m, null, null);
  const s = a.spectra[0]!;
  it('налаштування борту дають саме той спектр, який виміряв гіроскоп після фільтрів', () => {
    const now = applyToPsd(s.pre!.p, s.pre!.df, a.filters, a.filterRate, s.moments);
    const err: number[] = [];
    // Вище 0,4 частоти запису спектр змінює вже прорідження логу, а не фільтр
    for (let k = Math.ceil(20 / s.pre!.df); k * s.pre!.df < 0.4 * s.rate; k++) err.push(Math.abs(10 * Math.log10(now[k]! / s.post!.p[k]!)));
    err.sort((x, y) => x - y);
    expect(err[Math.floor(err.length / 2)]!).toBeLessThan(1.5);
    expect(err[Math.floor(err.length * 0.9)]!).toBeLessThan(4);
  });
  it('затримка збігається з виміряною між сигналами', () => {
    expect(Math.abs(a.filterDelayMs! - a.measuredDelayMs!)).toBeLessThan(0.3);
  });
  it('notch стежить за кожним мотором і згасає біля нижньої межі', () => {
    const f = boardFilters(m, 200, 0.3).filter((x) => x.kind === 'notch');
    const at = atMoment(f.slice(0, 1), 8000, { motors: [90, 125, 200, 300], throttle: 0.3 });
    expect(at.map((x) => x.hz)).toEqual([125, 200, 300]);
    expect(at.map((x) => ('weight' in x ? x.weight : 0))).toEqual([0.5, 1, 1]);
    // Вага 0,5 лишає половину амплітуди в центрі
    expect(respond(transfer(at[0]!, 8000), 125, 8000).mag).toBeCloseTo(0.5, 3);
    expect(respond(transfer(at[1]!, 8000), 200, 8000).mag).toBeLessThan(0.001);
  });
  it('ArduPilot: гармонічний notch і LPF збігаються з виміром вище шуму квантування', () => {
    const b = analyze(ap({ motorNoise: 0.35 }), null, null), x = b.spectra[0]!;
    const now = applyToPsd(x.pre!.p, x.pre!.df, b.filters, b.filterRate, x.moments);
    // Пакети записують int16 з кроком 1/938 рад/с: рівномірний шум q²/12 на всю смугу
    const floor = ((180 / Math.PI / 938) ** 2 / 12) / (x.rate / 2);
    const err: number[] = [];
    for (let k = 3; k < now.length; k++) if (x.post!.p[k]! > floor * 10) err.push(Math.abs(10 * Math.log10(now[k]! / x.post!.p[k]!)));
    err.sort((p, q) => p - q);
    expect(err.length).toBeGreaterThan(20);
    expect(err[Math.floor(err.length / 2)]!).toBeLessThan(1.5);
  });
  it('dynamic notch знаходить пік, стежить за ним і лишається на місці, коли піка немає', () => {
    const df = 4, p = (hz: number): Float32Array => Float32Array.from({ length: 257 }, (_, k) => 1e-3 + (hz ? 100 * Math.exp(-(((k * df - hz) / 6) ** 2)) : 0));
    const f = { kind: 'dynnotch', hz: 350, q: 3, count: 1, min: 100, max: 600 } as const;
    expect(Math.abs(dynCenters(p(180), df, f, 8000, [350])[0]! - 180)).toBeLessThan(6);
    expect(Math.abs(dynCenters(p(310), df, f, 8000, [180])[0]! - 310)).toBeLessThan(6);
    expect(dynCenters(p(0), df, f, 8000, [310])).toEqual([310]);
    const x = [{ p: p(180), motors: [], throttle: 0.4 }];
    const out = applyToPsd(x[0]!.p, df, [f], 8000, x);
    expect(10 * Math.log10(out[45]! / x[0]!.p[45]!)).toBeLessThan(-15);
    expect(delayMs([f], 8000, 15, x, df)).toBeGreaterThan(0.1);
  });
  it('без моментів сталий фільтр рахується як раніше', () => {
    const p = applyToPsd([1, 1, 1, 1], 50, [{ kind: 'pt1', hz: 100 }], 8000);
    expect(p[2]!).toBeCloseTo(respond(transfer({ kind: 'pt1', hz: 100 }, 8000), 100, 8000).mag ** 2, 6);
    expect(delayMs([{ kind: 'pt1', hz: 100 }], 8000, 5)).toBeGreaterThan(1);
  });
});
