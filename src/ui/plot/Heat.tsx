import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/index.ts';
import { db } from '../../dsp/spectrum.ts';
import type { AxisSpectrum } from '../../dsp/analyze.ts';
import { useThemeKey, useWidth } from './Plot.tsx';
import { PAD, ticks } from './types.ts';

const STEPS = 8;

/** Густина шуму за газом і частотою: один тон від слабкого до сильного. */
export function Heat({ s, title, note }: { s: AxisSpectrum; title: string; note: string }) {
  const { d, num, unit } = useI18n();
  const [box, width] = useWidth();
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useThemeKey();
  const [hover, setHover] = useState<{ hz: number; thr: number; v: number; x: number } | null>(null);
  const height = 230;
  const heat = s.heat;
  const fmax = Math.min(1000, s.rate / 2);
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || !heat || width < 50) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    const st = getComputedStyle(c);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = width - PAD.l - PAD.r, h = height - PAD.t - PAD.b;
    const bins = heat.rows.length, cols = Math.min(Math.floor(w / 2), Math.floor(fmax / heat.df));
    const values: number[] = [];
    const cells = heat.rows.map((row) => row && Array.from({ length: cols }, (_, k) => {
      const a = Math.max(1, Math.floor((k / cols) * (fmax / heat.df))), b = Math.max(a + 1, Math.floor(((k + 1) / cols) * (fmax / heat.df)));
      let m = 0;
      for (let i = a; i < b && i < row.length; i++) m = Math.max(m, row[i]!);
      const v = db(m);
      if (k / cols > 0.03) values.push(v);
      return v;
    }));
    values.sort((a, b) => a - b);
    const lo = values[Math.floor(values.length * 0.3)] ?? -60, hi = values[Math.floor(values.length * 0.995)] ?? 0;
    const ramp = Array.from({ length: STEPS }, (_, i) => st.getPropertyValue(`--q${i + 1}`).trim());
    g.fillStyle = st.getPropertyValue('--heat-none');
    g.fillRect(PAD.l, PAD.t, w, h);
    cells.forEach((row, b) => row?.forEach((v, k) => {
      g.fillStyle = ramp[Math.max(0, Math.min(STEPS - 1, Math.floor(((v - lo) / (hi - lo || 1)) * STEPS)))]!;
      g.fillRect(PAD.l + (k / cols) * w, PAD.t + h - ((b + 1) / bins) * h, w / cols + 0.6, h / bins + 0.6);
    }));
    g.fillStyle = st.getPropertyValue('--ink-3');
    g.font = `12px ${st.getPropertyValue('--font-narrow')}`;
    g.textBaseline = 'top';
    for (const f of ticks(0, fmax, w / 80)) {
      g.textAlign = f > fmax * 0.97 ? 'right' : 'center';
      g.fillText(num(f), PAD.l + (f / fmax) * w, PAD.t + h + 6);
    }
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (const p of [0, 25, 50, 75, 100]) g.fillText(`${p}%`, PAD.l - 6, PAD.t + h - (p / 100) * h);
  }, [heat, width, theme, fmax, num]);
  if (!heat) return null;
  const move = (e: PointerEvent): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const hz = ((e.clientX - r.left - PAD.l) / (width - PAD.l - PAD.r)) * fmax;
    const thr = 1 - (e.clientY - r.top - PAD.t) / (height - PAD.t - PAD.b);
    const row = heat.rows[Math.floor(thr * heat.rows.length)];
    const v = row?.[Math.round(hz / heat.df)];
    setHover(v !== undefined && hz >= 0 && hz <= fmax ? { hz, thr, v: db(v), x: e.clientX - r.left } : null);
  };
  return (
    <figure className="plot">
      <figcaption><span className="plot-title">{title}, {unit('Hz')}</span><span className="ramp"><b>{d.vib.weak}</b>{Array.from({ length: STEPS }, (_, i) => <i key={i} style={{ background: `var(--q${i + 1})` }} />)}<b>{d.vib.strong}</b></span></figcaption>
      <p className="plot-note">{note}</p>
      <div className="plot-host" style={{ height }}>
        <div className="plot-box" ref={box} role="img" aria-label={`${title}. ${note}`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <canvas ref={canvas} />
          {hover ? <div className="tip" style={{ transform: `translate(${hover.x > width / 2 ? hover.x - 170 : hover.x + 12}px, ${PAD.t}px)` }}><div className="tip-x">{num(hover.hz)} {unit('Hz')}</div><div><b>{num(hover.v, 0)} {unit('dB')}</b><span>{d.strip.throttle} {num(hover.thr * 100)}%</span></div></div> : null}
        </div>
      </div>
    </figure>
  );
}
