import { useRef } from 'react';
import { useI18n } from '../../i18n/index.ts';
import { generate, type ScenarioId } from '../../synth/catalog.ts';
import { download } from '../bits.tsx';
import { go } from '../router.ts';
import { activate, closeLog, openFiles, openScenario, useStore } from '../store.ts';

export async function openAndShow(files: Iterable<File>): Promise<void> {
  const ids = await openFiles(files);
  if (ids.length > 1) go('compare');
  else if (ids.length) go('log', 'overview');
}

export function Home() {
  const { d, time } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const logs = useStore((s) => s.logs);
  const demo = async (id: ScenarioId): Promise<void> => {
    if (await openScenario(id, d.home.demos[id as 'healthy'].title)) go('log', 'overview');
  };
  const pair = async (): Promise<void> => {
    const a = await openScenario('before', d.cmp.demoA);
    const b = await openScenario('after', d.cmp.demoB);
    if (a && b) go('compare');
  };
  const demos = ['mark4Gps', 'apVibration', 'healthy'] as const;
  return (
    <div className="home">
      <h1>{d.home.title}</h1>
      <p className="lead">{d.home.lead}</p>
      <div className="drop">
        <input ref={input} id="files" type="file" multiple accept=".bin,.bbl,.bfl,.log,.txt" onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = '';
          void openAndShow(list);
        }} />
        <p className="drop-title">{d.home.drop}</p>
        <button type="button" className="primary" onClick={() => input.current?.click()}>{d.home.choose}</button>
        <p>{d.home.privacy}</p>
      </div>
      {logs.length ? (
        <section>
          <h2>{d.home.opened}</h2>
          <ul className="rows">{logs.map((l) => (
            <li key={l.id}><a href="#/log/overview" onClick={() => activate(l.id)}>{l.name}</a><span>{l.meta.firmware} · {time(l.meta.duration)}</span><button type="button" className="small" onClick={() => closeLog(l.id)}>{d.app.close}</button></li>
          ))}</ul>
        </section>
      ) : null}
      <section>
        <h2>{d.home.demo}</h2>
        <p>{d.home.demoNote}</p>
        <ul className="demos">
          {demos.map((id) => (
            <li key={id}>
              <button type="button" className="demo-open" onClick={() => void demo(id)}><b>{d.home.demos[id].title}</b><span>{d.home.demos[id].text}</span></button>
              <button type="button" className="link" onClick={() => { const f = generate(id); download(`demo-${id}.${f.ext}`, f.buffer, 'application/octet-stream'); }}>{d.home.download}</button>
            </li>
          ))}
          <li><button type="button" className="demo-open" onClick={() => void pair()}><b>{d.home.demos.pair.title}</b><span>{d.home.demos.pair.text}</span></button></li>
        </ul>
      </section>
      <p className="muted">{d.home.formats}</p>
    </div>
  );
}
