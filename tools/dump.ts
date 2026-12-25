/**
 * Вивантажує стовпці, прочитані нашими парсерами, у двійкові файли для порівняння зі сторонніми декодерами.
 * Запуск: node tools/dump.ts <лог> <тека>. Див. docs/VALIDATION.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DataFlashLog } from '../src/parsers/ardupilot/dataflash.ts';
import { listSessions, parseSession } from '../src/parsers/betaflight/blackbox.ts';
import { detect } from '../src/workers/open.ts';

const [, , path, out] = process.argv;
if (!path || !out) throw new Error('node tools/dump.ts <лог> <тека>');
mkdirSync(out, { recursive: true });
const raw = readFileSync(path);
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
const index: { table: string; column: string; file: string; rows: number }[] = [];
let n = 0;
const save = (table: string, column: string, v: ArrayLike<number>): void => {
  const file = `${n++}.f64`;
  writeFileSync(`${out}/${file}`, Buffer.from(Float64Array.from(v).buffer));
  index.push({ table, column, file, rows: v.length });
};
if (detect(buffer) === 'dataflash') {
  const log = new DataFlashLog(buffer);
  for (const [name, f] of log.formats) if (log.count(name)) [...f.format].forEach((t, i) => { if (!'nNZa'.includes(t)) save(name, f.columns[i]!, log.column(name, f.columns[i]!)); });
  writeFileSync(`${out}/index.json`, JSON.stringify({ kind: 'dataflash', integrity: log.integrity, counts: Object.fromEntries([...log.formats.keys()].map((k) => [k, log.count(k)])), index }));
} else {
  const sessions = listSessions(buffer).map((s) => {
    const b = parseSession(buffer, s);
    save(`${s.index}`, 'time', b.main.time);
    for (const [c, v] of b.main.columns) save(`${s.index}`, c, v);
    return { index: s.index, integrity: b.integrity, rows: b.main.time.length };
  });
  writeFileSync(`${out}/index.json`, JSON.stringify({ kind: 'blackbox', sessions, index }));
}
