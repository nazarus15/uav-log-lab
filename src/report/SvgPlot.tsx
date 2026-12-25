import { fill, useI18n } from '../i18n/index.ts';
import { tickDigits, ticks, timeTicks, yRange, type PlotSpec } from '../ui/plot/types.ts';

const W = 720, L = 46, R = 8, T = 8, B = 20;

/** Графік для звіту: чистий SVG, який живе без скриптів і друкується. */
export function SvgPlot(p: PlotSpec & { time?: boolean; xUnit?: string; height?: number }) {
  const { num, unit, d } = useI18n();
  const H = p.height ?? 170;
  const [x0, x1] = p.x;
  const [y0, y1] = yRange(p);
  const X = (x: number): number => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const Y = (y: number): number => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
  const f = (v: number): string => v.toFixed(1);
  const inside = (y: number): number => Math.max(T, Math.min(H - B, Y(y)));
  const yt = ticks(y0, y1, 4), xt = (p.time ? timeTicks : ticks)(x0, x1, 7);
  const yd = tickDigits(yt), xd = tickDigits(xt);
  const named = p.lines.filter((l) => !l.soft);
  const segments = (l: PlotSpec['lines'][number]): number[][] => {
    const out: number[][] = [[]];
    for (let i = 0; i < l.x.length; i++) {
      if (l.x[i]! < x0 || l.x[i]! > x1) continue;
      const last = out[out.length - 1]!;
      if (l.gap && last.length && l.x[i]! - l.x[last[last.length - 1]!]! > l.gap) out.push([i]);
      else last.push(i);
    }
    return out.filter((s) => s.length);
  };
  return (
    <figure className="svg-plot">
      <figcaption><b>{p.title}{p.unit ? `, ${unit(p.unit)}` : ''}</b>{named.length > 1 ? <span className="legend">{named.map((l) => <span key={l.id}><i className={`key k${l.color}${l.dash ? ' dash' : ''}`} />{l.label}</span>)}</span> : null}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={fill(d.chart.aria, { title: p.title })}>
        {yt.map((y) => <g key={y}><line className="grid" x1={L} x2={W - R} y1={f(Y(y))} y2={f(Y(y))} /><text x={L - 5} y={f(Y(y) + 4)} textAnchor="end">{num(y, yd)}</text></g>)}
        {xt.map((x, i) => <text key={x} x={f(X(x))} y={H - 5} textAnchor={i === xt.length - 1 && X(x) > W - R - 25 ? 'end' : 'middle'}>{p.time ? `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, '0')}` : num(x, xd) + (p.xUnit && i === xt.length - 1 ? ` ${unit(p.xUnit)}` : '')}</text>)}
        {(p.limits ?? []).filter((l) => l.y >= y0 && l.y <= y1).map((l) => <g key={l.y}><line className="limit" x1={L} x2={W - R} y1={f(Y(l.y))} y2={f(Y(l.y))} /><text x={W - R - 3} y={f(Y(l.y) - 3)} textAnchor="end">{l.label}</text></g>)}
        {p.lines.flatMap((l) => segments(l).map((s, k) => {
          if (l.y2) {
            const path = `M${s.map((i) => `${f(X(l.x[i]!))} ${f(inside(l.y2![i]!) - (l.soft ? 0 : 0.6))}`).join('L')}L${[...s].reverse().map((i) => `${f(X(l.x[i]!))} ${f(inside(l.y[i]!) + (l.soft ? 0 : 0.6))}`).join('L')}Z`;
            return <path key={`${l.id}${k}`} className={`f${l.color}${l.soft ? ' soft' : ''}`} d={path} />;
          }
          const path = s.map((i, n) => (l.step && n ? `H${f(X(l.x[i]!))}V${f(inside(l.y[i]!))}` : `${n ? 'L' : 'M'}${f(X(l.x[i]!))} ${f(inside(l.y[i]!))}`)).join('');
          return <path key={`${l.id}${k}`} className={`s${l.color}${l.dash ? ' dash' : ''}`} d={path} />;
        }))}
        {(p.marks ?? []).filter((m) => m.x >= x0 && m.x <= x1).map((m, i) => <line key={i} className={`mark ${m.tone}`} x1={f(X(m.x))} x2={f(X(m.x))} y1={T} y2={H - B} />)}
      </svg>
    </figure>
  );
}
