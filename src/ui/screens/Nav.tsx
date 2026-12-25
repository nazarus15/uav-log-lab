import { useMemo } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import { Term } from '../bits.tsx';
import { Plot } from '../plot/Plot.tsx';
import { TimePlot, useSeries } from '../plot/TimePlot.tsx';
import type { OpenLog } from '../store.ts';

export function Nav({ log }: { log: OpenLog }) {
  const { d, num } = useI18n();
  const has = (id: string): boolean => log.meta.channels.some((c) => c.id === id);
  const limit = Number(log.meta.params.find(([n]) => n === 'FS_EKF_THRESH')?.[1].value ?? 0.8);
  const ekf = ['vel', 'pos', 'hgt', 'mag'].map((k) => `ekf.${k}`).filter(has);
  const innov = log.meta.channels.map((c) => c.id).filter((x) => /^innov\.vel/.test(x));
  const radio = ['rssi', 'lq'].filter(has);
  const pos = useSeries(log, has('pos.n') ? ['pos.n', 'pos.e'] : [], log.view, 1200);
  const track = useMemo(() => {
    const [n, e] = pos;
    if (!n || !e) return null;
    const len = Math.min(n.t.length, e.t.length);
    const mid = (x: typeof n, i: number): number => (x.min[i]! + x.max[i]!) / 2;
    const x = Array.from({ length: len }, (_, i) => mid(e, i)), y = Array.from({ length: len }, (_, i) => mid(n, i));
    const box = (v: number[]): [number, number] => {
      const lo = v.reduce((a, b) => Math.min(a, b), Infinity), hi = v.reduce((a, b) => Math.max(a, b), -Infinity);
      const pad = Math.max(5, (hi - lo) * 0.1);
      return [lo - pad, hi + pad];
    };
    return len > 1 ? { x, y, bx: box(x), by: box(y) } : null;
  }, [pos]);
  const none = !has('gps.sats') && !has('mag.field') && !ekf.length;
  const lost = log.report?.findings.some((f) => f.rule === 'gps-lost' && f.outcome.status === 'fired');
  return (
    <div>
      <h1>{d.nav.title}</h1>
      <div className="toolbar"><Term id="hdop" /><Term id="ekf" /><Term id="variance" /><Term id="lane" /><Term id="lq" /></div>
      {none ? <p className="empty-note">{d.nav.none}</p> : null}
      {lost ? <p className="callout"><a href="#/learn/gps">{d.nav.gpsGuide}</a></p> : null}
      {has('gps.sats') ? <TimePlot log={log} ids={['gps.sats']} title={d.nav.gps} unit="" digits={0} height={130} /> : null}
      {has('gps.hdop') ? <TimePlot log={log} ids={['gps.hdop']} title={d.nav.hdop} unit="" digits={2} height={130} colors={{ 'gps.hdop': 2 }} limits={[{ y: 2, label: '2,0' }]} /> : null}
      {radio.length ? <TimePlot log={log} ids={radio} title={d.nav.radio} unit="%" digits={0} height={150} /> : null}
      {has('mag.field') ? <TimePlot log={log} ids={['mag.field']} title={d.channels['mag.field']} unit="mGauss" digits={0} height={150} colors={{ 'mag.field': 7 }} /> : null}
      {(has('mag.field') || has('gps.sats')) && has('current') ? <TimePlot log={log} ids={['current']} title={d.nav.compassCurrent} unit="A" digits={1} height={130} colors={{ current: 2 }} /> : null}
      {ekf.length ? <TimePlot log={log} ids={ekf} title={d.nav.ekf} unit="" digits={2} height={190} note={fill(d.nav.ekfText, { v: num(limit, 1) })} limits={[{ y: limit, label: 'FS_EKF_THRESH' }]} names={{ 'ekf.vel': d.nav.names.vel, 'ekf.pos': d.nav.names.pos, 'ekf.hgt': d.nav.names.hgt, 'ekf.mag': d.nav.names.mag }} /> : null}
      {innov.length ? <TimePlot log={log} ids={innov.slice(0, 3)} title={d.nav.innov} unit="m/s" digits={2} height={150} /> : null}
      {track ? <Plot title={d.nav.track} unit="m" lines={[{ id: 'track', label: d.nav.north, color: 1, x: track.x, y: track.y }]} x={track.bx} y={track.by} square height={320} note={d.nav.trackText} quiet /> : null}
    </div>
  );
}
