import { useRef, useState } from 'react';
import { fill, useI18n } from '../../i18n/index.ts';
import type { CraftProfile } from '../../model/types.ts';
import { isProfile } from '../../storage/db.ts';
import { download } from '../bits.tsx';
import { deleteProfile, saveProfile, useStore } from '../store.ts';

const TEXT = ['name', 'controller', 'motors', 'props', 'esc'] as const;
const NUMBERS = { poles: [2, 60], blades: [2, 8], cells: [1, 16], capacityMah: [50, 100000] } as const;

export function Crafts() {
  const { d } = useI18n();
  const profiles = useStore((s) => s.profiles);
  const [id, setId] = useState(profiles[0]?.id ?? '');
  const [msg, setMsg] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const p = profiles.find((x) => x.id === id) ?? profiles[0];
  const save = (x: CraftProfile): void => {
    setMsg('');
    saveProfile(x).then(() => setMsg(d.crafts.saved), () => setMsg(d.overview.saveError));
  };
  const add = (x: Omit<CraftProfile, 'id'>): void => {
    const n = { ...x, id: crypto.randomUUID() };
    setId(n.id);
    save(n);
  };
  const take = async (f: File): Promise<void> => {
    let x: unknown = null;
    try {
      x = JSON.parse(await f.text());
    } catch {
      // Обробляємо нижче як неправильний файл
    }
    if (isProfile(x)) add(x);
    else setMsg(d.crafts.bad);
  };
  return (
    <div className="crafts">
      <h1>{d.crafts.title}</h1>
      <p className="lead">{d.crafts.lead}</p>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label={d.crafts.title}>{profiles.map((x) => <button key={x.id} type="button" aria-pressed={x.id === p?.id} onClick={() => { setId(x.id); setMsg(''); }}>{x.name}</button>)}</div>
        <button type="button" className="primary" onClick={() => add({ name: d.crafts.newName, stack: 'betaflight', controller: '', motors: '', poles: 14, props: '', blades: 3, esc: '', chemistry: 'lipo', cells: 4, capacityMah: 1500, notes: '' })}>{d.crafts.add}</button>
        <input ref={input} id="profile-file" type="file" hidden accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f); }} />
        <button type="button" onClick={() => input.current?.click()}>{d.crafts.import}</button>
      </div>
      {p ? (
        <form key={p.id} className="form" onSubmit={(e) => e.preventDefault()}>
          {TEXT.map((k) => <label key={k}>{d.crafts.fields[k]}<input value={p[k]} onChange={(e) => save({ ...p, [k]: e.target.value })} /></label>)}
          <label>{d.crafts.fields.stack}<select value={p.stack} onChange={(e) => save({ ...p, stack: e.target.value as CraftProfile['stack'] })}><option value="betaflight">Betaflight</option><option value="ardupilot">ArduPilot</option></select></label>
          <label>{d.crafts.fields.chemistry}<select value={p.chemistry} onChange={(e) => save({ ...p, chemistry: e.target.value as CraftProfile['chemistry'] })}>{(['liion', 'lipo', 'lihv'] as const).map((k) => <option key={k} value={k}>{d.power.chemistry[k]}</option>)}</select></label>
          {(Object.keys(NUMBERS) as (keyof typeof NUMBERS)[]).map((k) => <NumberField key={k} label={d.crafts.fields[k]} value={p[k]} min={NUMBERS[k][0]} max={NUMBERS[k][1]} onSave={(v) => save({ ...p, [k]: v })} />)}
          <label className="wide">{d.crafts.fields.notes}<textarea rows={3} value={p.notes} onChange={(e) => save({ ...p, notes: e.target.value })} /></label>
          <div className="actions wide">
            <button type="button" onClick={() => add({ ...p, name: fill(d.crafts.copyOf, { name: p.name }) })}>{d.crafts.duplicate}</button>
            <button type="button" onClick={() => download(`${p.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, JSON.stringify(p, null, 2), 'application/json')}>{d.crafts.export}</button>
            <button type="button" onClick={() => { if (confirm(fill(d.crafts.confirmDelete, { name: p.name }))) void deleteProfile(p.id); }}>{d.app.delete}</button>
            <span role="status" className="muted">{msg}</span>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** Проміжний стан вводу («1» на шляху до «14») не зберігаємо, якщо він поза межами; після виходу з поля вертаємо чинне число й кажемо чому. */
function NumberField({ label, value, min, max, onSave }: { label: string; value: number; min: number; max: number; onSave: (v: number) => void }) {
  const { d } = useI18n();
  const [text, setText] = useState(String(value));
  const [refused, setRefused] = useState(false);
  const valid = (x: string): boolean => x !== '' && Number.isInteger(Number(x)) && Number(x) >= min && Number(x) <= max;
  const good = valid(text);
  const change = (x: string): void => {
    setText(x);
    setRefused(false);
    if (valid(x)) onSave(Number(x));
  };
  const leave = (): void => {
    if (good) return;
    setText(String(value));
    setRefused(true);
  };
  return <label>{label}<input inputMode="numeric" value={text} aria-invalid={!good} onChange={(e) => change(e.target.value)} onBlur={leave} /><small className={good && !refused ? '' : 'bad-text'} aria-live="polite">{good && !refused ? `${min}–${max}` : fill(d.crafts.range, { a: min, b: max, v: value })}</small></label>;
}
