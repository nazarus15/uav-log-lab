import { fill, useI18n } from '../../i18n/index.ts';
import { RESERVE_CELL } from '../../dsp/analyze.ts';
import { Facts, Term } from '../bits.tsx';
import { TimePlot } from '../plot/TimePlot.tsx';
import { useStore, type OpenLog } from '../store.ts';

export function MotorBars({ mean }: { mean: number[] }) {
  const { d, val } = useI18n();
  const max = Math.max(...mean, 1);
  return (
    <ul className="bars">{mean.map((v, i) => (
      <li key={i}><span>{fill(d.power.motor, { n: i + 1 })}</span><i style={{ width: `${(v / max) * 100}%` }} /><b>{val(v, '%', 1)}</b></li>
    ))}</ul>
  );
}

export function Power({ log }: { log: OpenLog }) {
  const { d, val, num } = useI18n();
  const profile = useStore((s) => s.profiles.find((p) => p.id === log.profileId) ?? null);
  const a = log.report?.analysis;
  if (!a) return <p className="wait" role="status">{d.strip.busy}</p>;
  const p = a.power;
  const has = (id: string): boolean => log.meta.channels.some((c) => c.id === id);
  const uneven = log.report?.findings.find((f) => f.rule === 'motor-imbalance')?.outcome;
  const reserve = RESERVE_CELL[profile?.chemistry ?? 'lipo'];
  return (
    <div className={log.busy ? 'stale' : ''}>
      <h1>{d.power.title}</h1>
      <div className="toolbar"><Term id="sag" /><Term id="resistance" /><Term id="liion" /></div>
      {p ? (
        <>
          <p>{profile ? `${profile.name}: ${d.power.chemistry[profile.chemistry]} ${profile.cells}S, ${val(profile.capacityMah, 'mAh')}` : d.power.assume}</p>
          <Facts rows={[
            [d.power.minCell, p.minCell !== null ? val(p.minCell, 'V', 2) : '—', p.cells ? `${p.cells}S` : undefined],
            [d.power.sag, val(p.sag, 'V', 2)],
            [d.power.resistance, p.resistance ? val(p.resistance.ohm * 1000, 'mΩ') : '—', p.resistance ? fill(d.power.r2, { v: num(p.resistance.r2, 2) }) : undefined],
            [d.power.used, p.usedMah !== null ? val(p.usedMah, 'mAh') : '—'],
            [d.power.hover, p.hoverAmps !== null ? val(p.hoverAmps, 'A', 1) : '—'],
            [d.power.leftCap, p.minutesLeft !== null ? `≈ ${val(p.minutesLeft, 'min')}` : '—', p.minutesLeft !== null ? d.power.leftText : d.power.noForecast],
          ]} />
          <TimePlot log={log} ids={['vbat']} title={d.power.voltage} unit="V" digits={2} {...(p.cells ? { limits: [{ y: reserve * p.cells, label: fill(d.power.reserve, { v: num(reserve, 1) }) }] } : {})} />
          {has('current') ? <TimePlot log={log} ids={['current']} title={d.power.current} unit="A" digits={1} colors={{ current: 2 }} note={d.power.iv} /> : null}
          {has('mah') ? <TimePlot log={log} ids={['mah']} title={d.power.used} unit="mAh" digits={0} height={130} colors={{ mah: 3 }} /> : null}
        </>
      ) : <p className="empty-note">{d.power.noPower}</p>}
      {a.motors?.mean.length ? <section><h2>{d.power.balance}</h2><MotorBars mean={a.motors.mean} />{uneven?.status === 'fired' ? <p>{d.rules['motor-imbalance'].why[uneven.why as 'single' | 'pair']} <a href="#/log/findings/motor-imbalance">{d.power.balanceLink}</a></p> : <p className="muted">{fill(d.power.balanceText, { v: num(a.motors.spreadPct) })}</p>}</section> : null}
    </div>
  );
}
