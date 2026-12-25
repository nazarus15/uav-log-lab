// tools/gate.mjs — рахує реальний час роботи та ітерації. Не змінювати.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';

const MIN_ACTIVE = 120, MAX_ACTIVE = 300, GAP_CAP = 15; // хвилини
const MIN_ITER = 12, MIN_LENSES = 8;
const DIR = '.loglab', STATE = `${DIR}/state.json`, BEATS = `${DIR}/beats.txt`, LOG = 'docs/iterations.jsonl';
const [cmd, arg] = process.argv.slice(2);
const die = (m) => { console.error('GATE ERROR: ' + m); process.exit(2); };
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const lines = (p) => read(p).split(/\r?\n/).filter((l) => l.trim());
const beat = () => appendFileSync(BEATS, Date.now() + '\n');
const verify = () => {
  try { execSync('npm run verify', { stdio: 'pipe', maxBuffer: 1 << 28 }); return ''; }
  catch (e) { return (String(e.stdout || '') + String(e.stderr || '')).slice(-1500) || 'npm run verify: помилка'; }
};

if (cmd === 'start') {
  mkdirSync(DIR, { recursive: true }); mkdirSync('docs', { recursive: true });
  if (!existsSync(STATE)) writeFileSync(STATE, JSON.stringify({ startedAt: Date.now(), mvpAt: null }));
  beat(); console.log('GATE: STARTED'); process.exit(0);
}
if (!existsSync(STATE)) die('спершу: node tools/gate.mjs start');
const state = JSON.parse(read(STATE));
beat();

function activeMinutes() {
  let commits = [];
  try { commits = git('log', '--format=%ct').split('\n').filter(Boolean).map((s) => Number(s) * 1000); } catch { /* ще немає комітів */ }
  const t = [...lines(BEATS).map(Number), ...commits]
    .filter((x) => x >= state.startedAt && x <= Date.now()).concat(state.startedAt).sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < t.length; i++) ms += Math.min(t[i] - t[i - 1], GAP_CAP * 60000);
  return ms / 60000;
}
const iterations = () => lines(LOG).map((l) => JSON.parse(l));

if (cmd === 'beat') { console.log(`GATE: активно ${activeMinutes().toFixed(0)} хв`); process.exit(0); }

if (cmd === 'mvp') {
  if (state.mvpAt) { console.log('GATE: MVP уже зафіксовано'); process.exit(0); }
  const err = verify(); if (err) die('MVP не проходить verify:\n' + err);
  state.mvpAt = Date.now(); writeFileSync(STATE, JSON.stringify(state));
  beat(); console.log('GATE: MVP OK, ітерації відкрито'); process.exit(0);
}

if (cmd === 'iter') {
  if (!state.mvpAt) die('спершу: node tools/gate.mjs mvp');
  if (!arg || !existsSync(arg)) die('вкажи JSON-файл ітерації');
  const it = JSON.parse(read(arg));
  for (const k of ['lens', 'finding', 'before', 'after', 'proof', 'commit'])
    if (typeof it[k] !== 'string' || !it[k].trim()) die(`немає поля "${k}"`);
  if (it.before.trim() === it.after.trim()) die('before і after однакові: зміни немає');
  let sha, time, files;
  try {
    sha = git('rev-parse', '--verify', it.commit + '^{commit}');
    git('merge-base', '--is-ancestor', sha, 'HEAD');
    time = Number(git('show', '-s', '--format=%ct', sha)) * 1000;
    files = git('show', '--name-only', '--format=', sha).split('\n');
  } catch { die('коміт не знайдено в поточній гілці'); }
  if (time < state.mvpAt - 1000) die('коміт зроблено до MVP');
  if (!files.some((f) => /^(src|public|tests|e2e)\//.test(f))) die('коміт не змінює продукт (src, public, tests, e2e)');
  const all = iterations();
  if (all.some((x) => x.commit === sha)) die('цей коміт уже зараховано');
  appendFileSync(LOG, JSON.stringify({ n: all.length + 1, at: new Date().toISOString(), ...it, commit: sha }) + '\n');
  console.log(`GATE: ітерація ${all.length + 1} зарахована (${it.lens}), активно ${activeMinutes().toFixed(0)} хв`);
  process.exit(0);
}

if (cmd === 'check') {
  const min = activeMinutes(), its = iterations(), lenses = new Set(its.map((i) => i.lens.trim().toLowerCase()));
  const acc = read('docs/ACCEPTANCE.md'), back = read('docs/BACKLOG.md');
  const accDone = (acc.match(/^\s*- \[x\]/gim) || []).length, accOpen = (acc.match(/^\s*- \[ \]/gm) || []).length;
  const hot = (back.match(/^\s*- \[ \].*\[(critical|high)\]/gim) || []).length;
  let dirty = 'git недоступний'; try { dirty = git('status', '--porcelain'); } catch { /* лишаємо текст */ }
  const err = verify();
  const rows = [
    ['активний час', min >= MIN_ACTIVE, `${min.toFixed(0)} / ${MIN_ACTIVE} хв`],
    ['MVP', !!state.mvpAt, state.mvpAt ? 'є' : 'немає'],
    ['ітерації після MVP', its.length >= MIN_ITER, `${its.length} / ${MIN_ITER}`],
    ['різні лінзи', lenses.size >= MIN_LENSES, `${lenses.size} / ${MIN_LENSES}`],
    ['критерії приймання', accDone >= 20 && accOpen === 0, `виконано ${accDone}, відкрито ${accOpen}`],
    ['critical/high у беклозі', !!back && hot === 0, back ? `відкрито ${hot}` : 'немає docs/BACKLOG.md'],
    ['npm run verify', !err, err ? 'помилка' : 'exit 0'],
    ['робоче дерево чисте', dirty === '', dirty ? 'є незакомічене' : 'так'],
  ];
  for (const [n, ok, v] of rows) console.log(`${ok ? 'OK ' : 'НІ '} ${n}: ${v}`);
  if (err) console.log(err);
  const pass = rows.every((r) => r[1]);
  console.log(pass ? 'GATE: PASS' : min >= MAX_ACTIVE ? 'GATE: LIMIT' : 'GATE: NOT YET');
  process.exit(pass ? 0 : 1);
}
die('команди: start | beat | mvp | iter <файл.json> | check');
