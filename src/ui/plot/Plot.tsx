import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/index.ts';
import { cursor } from './cursor.ts';
import { PAD, nearest, tickDigits, ticks, timeTicks, yRange, type PlotSpec } from './types.ts';

interface Props extends PlotSpec {
  height?: number;
  /** Вісь X — час: спільний курсор і зум. */
  time?: boolean;
  xUnit?: string;
  onZoom?: (x0: number, x1: number) => void;
  legend?: boolean;
  /** Пояснення під заголовком. */
  note?: string;
  quiet?: boolean;
  /** Точність підпису в підказці. */
  xDigits?: number;
  /** Підписи осі X лише цілими: номер польоту. */
  xWhole?: boolean;
}

const css = (el: Element, name: string): string => getComputedStyle(el).getPropertyValue(name).trim();

export function useWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    setW(el.clientWidth);
    ro.current = new ResizeObserver(() => setW(el.clientWidth));
    ro.current.observe(el);
  }, []);
  return [ref, w];
}

/** Перемальовує графіки після зміни теми. */
export function useThemeKey(): string {
  const [k, setK] = useState('');
  useEffect(() => {
    const now = (): void => setK(`${document.documentElement.dataset.theme ?? ''}${matchMedia('(prefers-color-scheme: dark)').matches}`);
    now();
    const mo = new MutationObserver(now);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', now);
    return () => {
      mo.disconnect();
      mq.removeEventListener('change', now);
    };
  }, []);
  return k;
}

export function Plot(p: Props) {
  const { d, num, unit, time: clock } = useI18n();
  const { title, lines, marks, bands, limits, height = 180, onZoom } = p;
  const [box, width] = useWidth();
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; to: number } | null>(null);
  const local = useRef<number | null>(null);
  const themeKey = useThemeKey();
  const [x0, x1] = p.x;
  const yr = useMemo(() => yRange({ title: '', lines, x: [x0, x1], unit: '', ...(p.y ? { y: p.y } : {}), ...(limits ? { limits } : {}) }), [lines, x0, x1, p.y, limits]);

  const geo = useMemo(() => {
    const w = Math.max(10, width - PAD.l - PAD.r), h = height - PAD.t - PAD.b;
    let [xa, xb] = [x0, x1];
    let [ya, yb] = yr;
    if (p.square && width > 0) {
      const k = Math.max((xb - xa) / w, (yb - ya) / h);
      const cx = (xa + xb) / 2, cy = (ya + yb) / 2;
      [xa, xb] = [cx - (k * w) / 2, cx + (k * w) / 2];
      [ya, yb] = [cy - (k * h) / 2, cy + (k * h) / 2];
    }
    return { w, h, xa, xb, ya, yb, X: (x: number) => PAD.l + ((x - xa) / (xb - xa || 1)) * w, Y: (y: number) => PAD.t + h - ((y - ya) / (yb - ya || 1)) * h, inv: (px: number) => xa + ((px - PAD.l) / w) * (xb - xa) };
  }, [width, height, x0, x1, yr, p.square]);

  const xText = useCallback((x: number, digits: number) => (p.time ? clock(x) : num(x, digits)), [p.time, clock, num]);

  useLayoutEffect(() => {
    const c = base.current;
    if (!c || width < 20) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const ink = css(c, '--ink-3'), grid = css(c, '--grid'), font = `12px ${css(c, '--font-narrow')}`;
    const { X, Y, w, h, xa, xb, ya, yb } = geo;
    const tone = (t: string): string => css(c, t === 'neutral' ? '--ink-3' : `--${t}`);
    for (const b of bands ?? []) {
      g.globalAlpha = 0.13;
      g.fillStyle = tone(b.tone);
      const a = Math.max(PAD.l, X(b.x0)), z = Math.min(PAD.l + w, Math.max(X(b.x1), X(b.x0) + 2));
      if (z > a) g.fillRect(a, PAD.t, z - a, h);
      g.globalAlpha = 1;
    }
    g.font = font;
    g.fillStyle = ink;
    g.strokeStyle = grid;
    g.lineWidth = 1;
    const yt = ticks(ya, yb, Math.max(2, Math.round(h / 44)));
    const yd = tickDigits(yt);
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.beginPath();
    for (const y of yt) {
      const py = Math.round(Y(y)) + 0.5;
      g.moveTo(PAD.l, py);
      g.lineTo(PAD.l + w, py);
      g.fillText(num(y, yd), PAD.l - 6, py);
    }
    const xt = (p.time ? timeTicks : ticks)(xa, xb, Math.max(2, Math.round(w / 90))).filter((x) => !p.xWhole || Number.isInteger(x));
    const xd = tickDigits(xt);
    g.textBaseline = 'top';
    for (const x of xt) {
      const px = Math.round(X(x)) + 0.5;
      g.moveTo(px, PAD.t + h);
      g.lineTo(px, PAD.t + h + 4);
      g.textAlign = px > PAD.l + w - 22 ? 'right' : px < PAD.l + 14 ? 'left' : 'center';
      const label = p.time ? (xb - xa < 20 ? clock(x) : `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, '0')}`) : num(x, xd) + (p.xUnit && x === xt[xt.length - 1] ? ` ${unit(p.xUnit)}` : '');
      g.fillText(label, px, PAD.t + h + 6);
    }
    g.stroke();
    g.save();
    g.beginPath();
    g.rect(PAD.l, PAD.t - 2, w, h + 4);
    g.clip();
    for (const l of limits ?? []) {
      const py = Math.round(Y(l.y)) + 0.5;
      g.strokeStyle = tone('warning');
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(PAD.l, py);
      g.lineTo(PAD.l + w, py);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = css(c, '--ink-2');
      g.textAlign = 'right';
      g.textBaseline = py < PAD.t + 16 ? 'top' : 'bottom';
      g.fillText(l.label, PAD.l + w - 4, py + (py < PAD.t + 16 ? 3 : -2));
    }
    for (const l of lines) {
      const color = l.color ? css(c, `--c${l.color}`) : ink;
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = l.dash ? 1.5 : 1.75;
      g.lineJoin = 'round';
      g.setLineDash(l.dash ? [5, 4] : []);
      const n = l.x.length;
      let a = 0;
      while (a < n) {
        let b = a + 1;
        if (l.gap) while (b < n && l.x[b]! - l.x[b - 1]! <= l.gap) b++;
        else b = n;
        if (l.y2) {
          g.globalAlpha = l.soft ? 0.18 : 0.85;
          g.beginPath();
          for (let i = a; i < b; i++) g.lineTo(X(l.x[i]!), Y(l.y2[i]!) - (l.soft ? 0 : 0.7));
          for (let i = b - 1; i >= a; i--) g.lineTo(X(l.x[i]!), Y(l.y[i]!) + (l.soft ? 0 : 0.7));
          g.fill();
          g.globalAlpha = 1;
        } else if (b - a === 1) g.fillRect(X(l.x[a]!) - 1.5, Y(l.y[a]!) - 1.5, 3, 3);
        else {
          g.beginPath();
          for (let i = a; i < b; i++) {
            const px = X(l.x[i]!), py = Y(l.y[i]!);
            if (l.step && i > a) g.lineTo(px, Y(l.y[i - 1]!));
            g.lineTo(px, py);
          }
          g.stroke();
        }
        a = b;
      }
    }
    g.setLineDash([]);
    // Підписи сусідніх позначок опускаємо рядком нижче, щоб не накладались
    const rows: number[] = [];
    for (const m of [...(marks ?? [])].sort((p1, p2) => p1.x - p2.x)) {
      if (m.x < xa || m.x > xb) continue;
      const px = Math.round(X(m.x)) + 0.5;
      g.strokeStyle = tone(m.tone);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(px, PAD.t);
      g.lineTo(px, PAD.t + h);
      g.stroke();
      if (m.label) {
        g.fillStyle = css(c, '--ink-2');
        g.textBaseline = 'top';
        const wide = g.measureText(m.label).width + 10;
        const right = px > PAD.l + w - wide;
        const left = right ? px - wide : px;
        let row = rows.findIndex((end) => end < left);
        if (row < 0) row = rows.length;
        if (row < 5) {
          rows[row] = left + wide;
          g.textAlign = right ? 'right' : 'left';
          g.fillText(m.label, px + (right ? -5 : 5), PAD.t + 1 + row * 13);
        }
      }
    }
    g.restore();
  }, [geo, lines, marks, bands, limits, width, height, p.time, p.xUnit, p.xWhole, num, unit, clock, themeKey]);

  /** Курсор, значення й вибір відрізка — на верхньому шарі. */
  const paint = useCallback((at: number | null) => {
    const c = over.current, box2 = tip.current;
    if (!c || !box2 || width < 20) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(width * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const { X, Y, h, xa, xb } = geo;
    const s = drag.current;
    if (s && Math.abs(s.to - s.from) > 3) {
      g.fillStyle = css(c, '--accent');
      g.globalAlpha = 0.16;
      g.fillRect(Math.min(s.from, s.to), PAD.t, Math.abs(s.to - s.from), h);
      g.globalAlpha = 1;
    }
    if (at === null || at < xa || at > xb) {
      box2.hidden = true;
      return;
    }
    const px = X(at);
    g.strokeStyle = css(c, '--ink-3');
    g.beginPath();
    g.moveTo(Math.round(px) + 0.5, PAD.t);
    g.lineTo(Math.round(px) + 0.5, PAD.t + h);
    g.stroke();
    const rows: string[] = [];
    for (const l of lines) {
      if (l.soft || !l.x.length) continue;
      const i = l.step ? Math.max(0, nearest(l.x, at) - (l.x[nearest(l.x, at)]! > at ? 1 : 0)) : nearest(l.x, at);
      const x = l.x[i]!;
      if (!l.step && Math.abs(x - at) > (l.gap ?? Infinity)) continue;
      const lo = l.y[i]!, hi = l.y2?.[i] ?? lo;
      const digits = p.digits ?? 1;
      const color = l.color ? css(c, `--c${l.color}`) : css(c, '--ink-3');
      for (const v of hi !== lo ? [lo, hi] : [lo]) {
        g.fillStyle = css(c, '--surface');
        g.beginPath();
        g.arc(px, Y(v), 5, 0, 7);
        g.fill();
        g.fillStyle = color;
        g.beginPath();
        g.arc(px, Y(v), 3, 0, 7);
        g.fill();
      }
      rows.push(`${l.color}\t${l.label}\t${hi - lo > 10 ** -digits ? `${num(lo, digits)} … ${num(hi, digits)}` : num((lo + hi) / 2, digits)}`);
    }
    box2.hidden = !rows.length || !!p.quiet;
    box2.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tip-x';
    head.textContent = `${xText(at, p.xDigits ?? 0)}${p.xUnit ? ` ${unit(p.xUnit)}` : ''}`;
    box2.append(head);
    for (const r of rows) {
      const [color, label, value] = r.split('\t') as [string, string, string];
      const row = document.createElement('div');
      const key = document.createElement('i');
      key.className = `key k${color}`;
      const b = document.createElement('b');
      b.textContent = `${value}${p.unit ? ` ${unit(p.unit)}` : ''}`;
      const span = document.createElement('span');
      span.textContent = label;
      row.append(key, b, span);
      box2.append(row);
    }
    const tw = box2.offsetWidth;
    box2.style.transform = `translate(${Math.round(px + 12 + tw > width ? Math.max(0, px - 12 - tw) : px + 12)}px, ${PAD.t}px)`;
  }, [geo, lines, width, height, num, unit, xText, p.unit, p.digits, p.xUnit, p.quiet, p.xDigits]);

  useEffect(() => {
    if (!p.time) {
      paint(local.current);
      return undefined;
    }
    paint(cursor.get());
    return cursor.subscribe(paint);
  }, [p.time, paint]);

  const setCursor = (x: number | null): void => {
    if (p.time) cursor.set(x);
    else {
      local.current = x;
      paint(x);
    }
  };
  const px = (e: PointerEvent): number => e.clientX - e.currentTarget.getBoundingClientRect().left;
  const inside = (v: number): number => Math.max(PAD.l, Math.min(PAD.l + geo.w, v));

  const move = (e: PointerEvent): void => {
    const v = inside(px(e));
    if (drag.current) drag.current.to = v;
    setCursor(geo.inv(v));
    if (drag.current) paint(geo.inv(v));
  };
  const up = (e: PointerEvent): void => {
    const s = drag.current;
    drag.current = null;
    if (s && onZoom && Math.abs(s.to - s.from) > 8) onZoom(geo.inv(Math.min(s.from, s.to)), geo.inv(Math.max(s.from, s.to)));
    paint(geo.inv(inside(px(e))));
  };

  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || !onZoom) return undefined;
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const at = geo.inv(Math.max(PAD.l, Math.min(PAD.l + geo.w, e.clientX - el.getBoundingClientRect().left)));
      const k = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.006);
      onZoom(at - (at - x0) * k, at + (x1 - at) * k);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [geo, onZoom, x0, x1]);

  const key = (e: KeyboardEvent): void => {
    const span = geo.xb - geo.xa;
    const now = (p.time ? cursor.get() : local.current) ?? (geo.xa + geo.xb) / 2;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey && onZoom) onZoom(x0 + dir * span * 0.2, x1 + dir * span * 0.2);
      else setCursor(Math.max(geo.xa, Math.min(geo.xb, now + dir * span * 0.01)));
    } else if ((e.key === '+' || e.key === '=') && onZoom) onZoom(now - (now - x0) / 1.5, now + (x1 - now) / 1.5);
    else if (e.key === '-' && onZoom) onZoom(now - (now - x0) * 1.5, now + (x1 - now) * 1.5);
    else if (e.key === 'Escape') setCursor(null);
    else return;
    e.preventDefault();
  };

  const named = lines.filter((l) => !l.soft);
  return (
    <figure className="plot">
      <figcaption>
        <span className="plot-title">{title}{p.unit ? <span className="plot-unit">, {unit(p.unit)}</span> : null}</span>
        {p.legend !== false && named.length > 1 ? (
          <span className="legend">{named.map((l) => <span key={l.id}><i className={`key k${l.color}${l.dash ? ' dash' : ''}`} />{l.label}</span>)}</span>
        ) : null}
      </figcaption>
      {p.note ? <p className="plot-note">{p.note}</p> : null}
      <div ref={host} className="plot-host" style={{ height }}>
        <div
          ref={box} className={`plot-box${onZoom ? ' zoomable' : ''}`} tabIndex={0} role="img" aria-label={fillTitle(d.chart.aria, title)} onKeyDown={key}
          onPointerMove={move} onPointerLeave={() => !drag.current && setCursor(null)}
          onPointerDown={(e) => {
            if (!onZoom || e.button !== 0) return;
            if (e.pointerType === 'mouse') {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { from: inside(px(e)), to: inside(px(e)) };
            }
          }}
          onPointerUp={up} onPointerCancel={() => { drag.current = null; }}
        >
          <canvas ref={base} /><canvas ref={over} />
          <div ref={tip} className="tip" hidden />
        </div>
        {named.every((l) => l.x.length === 0) ? <p className="plot-empty">{d.chart.noData}</p> : null}
      </div>
      <TableView {...p} />
    </figure>
  );
}

const fillTitle = (s: string, title: string): string => s.replace('{title}', title);

/** Ті самі дані таблицею: для читача з екрана і для тих, хто не розрізняє кольори. */
function TableView({ lines, unit: u, digits = 1, time, xUnit, x, xDigits = 0 }: Props) {
  const { d, num, unit, time: clock } = useI18n();
  const [open, setOpen] = useState(false);
  const named = lines.filter((l) => !l.soft && l.x.length);
  if (!named.length) return null;
  const rows = 24;
  return (
    <details className="table-view" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{d.chart.table}</summary>
      {open ? (
        <div className="scroll">
          <table>
            <thead><tr><th scope="col">{time ? d.chart.time : unit(xUnit ?? '')}</th>{named.map((l) => <th key={l.id} scope="col">{l.label}{u ? `, ${unit(u)}` : ''}</th>)}</tr></thead>
            <tbody>
              {Array.from({ length: rows }, (_, k) => x[0] + ((k + 0.5) / rows) * (x[1] - x[0])).map((at) => (
                <tr key={at}><th scope="row">{time ? clock(at) : num(at, xDigits)}</th>{named.map((l) => {
                  const i = nearest(l.x, at);
                  const lo = l.y[i]!, hi = l.y2?.[i] ?? lo;
                  return <td key={l.id}>{Math.abs(l.x[i]! - at) > (x[1] - x[0]) / 10 ? '—' : hi !== lo ? `${num(lo, digits)} … ${num(hi, digits)}` : num(lo, digits)}</td>;
                })}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  );
}
