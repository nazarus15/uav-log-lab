import { useEffect, useMemo, useRef, useState } from 'react';
import { I18nContext, fill, makeI18n, useI18n, type Dict } from '../i18n/index.ts';
import { uk } from '../i18n/uk.ts';
import { Empty } from './bits.tsx';
import { LOG_TABS, useRoute, type LogTab } from './router.ts';
import { Compare } from './screens/Compare.tsx';
import { Crafts } from './screens/Crafts.tsx';
import { Findings } from './screens/Findings.tsx';
import { Home, openAndShow } from './screens/Home.tsx';
import { Journal } from './screens/Journal.tsx';
import { Learn } from './screens/Learn.tsx';
import { Nav } from './screens/Nav.tsx';
import { Overview } from './screens/Overview.tsx';
import { Params } from './screens/Params.tsx';
import { Pid } from './screens/Pid.tsx';
import { Power } from './screens/Power.tsx';
import { ReportScreen } from './screens/ReportScreen.tsx';
import { Timeline } from './screens/Timeline.tsx';
import { Vibration } from './screens/Vibration.tsx';
import { Strip } from './Strip.tsx';
import { activate, cancelLoading, closeLog, closePick, dismissFailure, loadProfiles, openSession, renameDemos, setLang, setTheme, useActive, useStore, type Theme } from './store.ts';
import { go } from './router.ts';

export function App() {
  const lang = useStore((s) => s.lang);
  const theme = useStore((s) => s.theme);
  const [en, setEn] = useState<Dict | null>(null);
  useEffect(() => {
    if (lang === 'en' && !en) void import('../i18n/en.ts').then((m) => setEn(m.en));
  }, [lang, en]);
  useEffect(() => { void loadProfiles(); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const i18n = useMemo(() => makeI18n(lang === 'en' && en ? 'en' : 'uk', lang === 'en' && en ? en : uk), [lang, en]);
  useEffect(() => { document.documentElement.lang = i18n.lang; }, [i18n.lang]);
  return <I18nContext.Provider value={i18n}><Shell /></I18nContext.Provider>;
}

function Shell() {
  const { d, lang } = useI18n();
  const route = useRoute();
  const log = useActive();
  const theme = useStore((s) => s.theme);
  const logs = useStore((s) => s.logs);
  const main = useRef<HTMLElement>(null);
  const [over, setOver] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
    if (!route.focus) window.scrollTo(0, 0);
  }, [route.page, route.sub, route.focus]);
  useEffect(() => {
    const files = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const on = (e: DragEvent): void => { if (files(e)) { e.preventDefault(); setOver(true); } };
    const off = (e: DragEvent): void => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent): void => {
      if (!files(e)) return;
      e.preventDefault();
      setOver(false);
      void openAndShow([...(e.dataTransfer?.files ?? [])]);
    };
    addEventListener('dragover', on);
    addEventListener('dragleave', off);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragover', on);
      removeEventListener('dragleave', off);
      removeEventListener('drop', drop);
    };
  }, []);
  // На вузькому екрані вкладки гортаються: активна завжди має бути видна
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = tabs.current?.querySelector<HTMLElement>('[aria-current]'), box = tabs.current;
    if (el && box) box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
  }, [route.sub, log?.id]);
  // Назви демо — частина інтерфейсу: перемикаються разом із мовою
  useEffect(() => renameDemos((id) => (id === 'before' ? d.cmp.demoA : id === 'after' ? d.cmp.demoB : (d.home.demos as Record<string, { title: string }>)[id]?.title)), [d]);
  const pages = [['log', d.app.log], ['compare', d.app.compare], ['journal', d.app.journal], ['crafts', d.app.crafts], ['learn', d.app.learn]] as const;
  useEffect(() => { document.title = `${route.page === 'log' && log ? `${d.tabs[route.sub as LogTab]} · ${log.name}` : route.page === 'home' ? d.home.title : d.app[route.page]} · ${d.app.name}`; }, [route, log, d]);
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>{d.app.skip}</a>
      <header className="top no-print">
        <a className="brand" href="#/">{d.app.name}</a>
        <nav aria-label={d.app.menu}>{pages.map(([k, label]) => <a key={k} href={`#/${k}`} aria-current={route.page === k ? 'page' : undefined}>{label}</a>)}</nav>
        <div className="prefs">
          <select aria-label={d.app.theme} value={theme} onChange={(e) => setTheme(e.target.value as Theme)}><option value="system">{d.app.system}</option><option value="light">{d.app.light}</option><option value="dark">{d.app.dark}</option></select>
          <button type="button" className="small" lang={lang === 'uk' ? 'en' : 'uk'} onClick={() => setLang(lang === 'uk' ? 'en' : 'uk')}>{lang === 'uk' ? 'English' : 'Українська'}</button>
        </div>
      </header>
      <Notices />
      {route.page === 'log' && log ? (
        <section className={`log-head no-print${route.sub === 'overview' ? ' at-overview' : ''}`} aria-label={log.name}>
          {logs.length > 1 ? <label className="log-pick"><span className="visually-hidden">{d.home.opened}</span><select value={log.id} onChange={(e) => activate(e.target.value)}>{logs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label> : <strong className="log-name">{log.name}</strong>}
          <span className="muted log-fw">{log.meta.firmware}</span>
          <button type="button" className="small" onClick={() => { closeLog(log.id); if (logs.length < 2) go(); }}>{d.app.close}</button>
          <Strip key={log.id} log={log} />
        </section>
      ) : null}
      <div className={route.page === 'log' && log ? 'with-tabs' : 'plain'}>
        {route.page === 'log' && log ? <nav ref={tabs} className="tabs no-print" aria-label={d.app.log}>{LOG_TABS.map((t) => <a key={t} href={`#/log/${t}`} aria-current={route.sub === t ? 'page' : undefined}>{d.tabs[t]}{t === 'findings' && log.report ? <span className="count">{log.report.findings.filter((f) => f.outcome.status === 'fired').length}</span> : null}</a>)}</nav> : null}
        <main id="main" ref={main} tabIndex={-1}>
          {route.page === 'home' ? <Home /> : route.page === 'compare' ? <Compare /> : route.page === 'journal' ? <Journal /> : route.page === 'crafts' ? <Crafts /> : route.page === 'learn' ? <Learn key={route.sub} sub={route.sub} />
            : log ? <LogScreen key={log.id} tab={route.sub as LogTab} focus={route.focus} /> : <Empty title={d.app.noLog} text={d.app.noLogText}><a className="button primary" href="#/">{d.app.openLog}</a></Empty>}
        </main>
      </div>
      {over ? <div className="over" aria-hidden="true">{d.home.dropNow}</div> : null}
    </>
  );
}

function LogScreen({ tab, focus }: { tab: LogTab; focus: string }) {
  const log = useActive();
  if (!log) return null;
  switch (tab) {
    case 'timeline': return <Timeline key={focus} log={log} focus={focus} />;
    case 'vibration': return <Vibration log={log} />;
    case 'pid': return <Pid log={log} />;
    case 'power': return <Power log={log} />;
    case 'nav': return <Nav log={log} />;
    case 'findings': return <Findings key={focus} log={log} focus={focus} />;
    case 'params': return <Params key={focus} log={log} focus={focus} />;
    case 'report': return <ReportScreen log={log} />;
    default: return <Overview log={log} />;
  }
}

function Notices() {
  const { d, num } = useI18n();
  const loading = useStore((s) => s.loading), picks = useStore((s) => s.picks), failures = useStore((s) => s.failures);
  if (!loading.length && !picks.length && !failures.length) return null;
  return (
    <div className="notices">
      {loading.map((l) => <div key={l.key} className="notice" role="status"><span>{fill(d.load.reading, { name: l.name })}</span><progress max={1} value={l.progress} aria-label={l.name} /><button type="button" className="small" onClick={() => cancelLoading(l)}>{d.load.cancel}</button></div>)}
      {picks.map((p) => {
        const big = Math.max(...p.sessions.map((s) => s.bytes));
        return (
          <section key={p.key} className="notice pick">
            <h2>{p.name}: {fill(d.load.sessions, { n: p.sessions.length })}</h2><p>{d.load.sessionsText}</p>
            <ul>{p.sessions.map((s) => <li key={s.index}><button type="button" className={s.bytes === big ? 'primary' : ''} onClick={() => void openSession(p, s.index).then((id) => id && go('log', 'overview'))}>{fill(d.load.session, { n: s.index + 1 })}</button><span>{fill(d.load.size, { mb: num(s.bytes / 1e6, 2) })}{s.bytes === big ? `, ${d.load.longest}` : ''}{s.craft ? ` · ${s.craft}` : ''}</span></li>)}</ul>
            <button type="button" className="small" onClick={() => closePick(p)}>{d.app.cancel}</button>
          </section>
        );
      })}
      {failures.map((f) => <div key={f.key} className="notice bad" role="alert"><div><b>{fill(d.load.errorTitle, { name: f.name })}</b><p>{(d.load.errors as Record<string, string>)[f.code] ?? d.load.errors.internal}</p>{f.code === 'internal' ? <code>{f.detail}</code> : null}</div><button type="button" className="small" onClick={() => dismissFailure(f.key)}>{d.app.dismiss}</button></div>)}
    </div>
  );
}
