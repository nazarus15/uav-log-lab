import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const git = (...a: string[]): string[] => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64e6 }).split('\n').filter(Boolean);
const files = git('ls-files', '--cached', '--others', '--exclude-standard').filter((f) => existsSync(f) && f !== 'package-lock.json');
const text = files.filter((f) => /\.(tsx?|mjs|js|json|jsonl|md|py|css|html|yml|svg|webmanifest)$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')] as const);
const hits = (re: RegExp, skip = /^$/): string[] => text.flatMap(([f, s]) => (skip.test(f) ? [] : [...s.matchAll(re)].map((m) => `${f}: ${m[0]}`)));

describe('приватність репозиторію', () => {
  it('немає логів: ні за назвою, ні за вмістом, ні в історії', () => {
    const log = /\.(bin|bbl|bfl|tlog|log)$/i;
    expect(files.filter((f) => log.test(f))).toEqual([]);
    expect(files.filter((f) => {
      const b = readFileSync(f).subarray(0, 64);
      return (b[0] === 0xa3 && b[1] === 0x95) || b.toString('latin1').startsWith('H Product:Blackbox');
    })).toEqual([]);
    expect(git('log', '--all', '--name-only', '--format=').filter((f) => log.test(f) || f.startsWith('private-logs/'))).toEqual([]);
    expect(files.filter((f) => statSync(f).size > 1e6)).toEqual([]);
  });
  it('немає серійних номерів процесора', () => {
    // 0BADC0DE — вигаданий номер у генераторі: ним перевірено, що сайт такі номери відкидає
    expect(hits(/\b[0-9a-f]{8}[ -]?[0-9a-f]{8}[ -]?[0-9a-f]{8}\b/gi).filter((x) => !/0BADC0DE/.test(x))).toEqual([]);
    expect(hits(/(DeviceUID|mcu_id)["'\s:=]+[0-9a-f]{12,}/gi)).toEqual([]);
  });
  it('немає пар координат', () => {
    // Числа, менші за одиницю, — коефіцієнти PID, а не місце
    expect(hits(/-?\b[1-9]\d?\.\d{4,}\s*,\s*-?[1-9]\d{0,2}\.\d{4,}\b/g).filter((x) => !/12\.34567/.test(x))).toEqual([]);
  });
  it('немає особистих шляхів і поштових адрес', () => {
    expect(hits(/[A-Z]:\\(UAV|Users)\\[^\s"'`]*/g)).toEqual([]);
    expect(hits(/[\w.+-]+@(?!noreply)[a-z0-9-]+\.(com|ua|net|org)\b/gi)).toEqual([]);
  });
});
