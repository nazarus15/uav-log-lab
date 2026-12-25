/** Діагнози для справжніх логів у терміналі, без браузера: node tools/diagnose.ts лог [лог …]. Координати не друкуються. */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyze } from '../src/dsp/analyze.ts';
import { gapsOf } from '../src/model/gaps.ts';
import { BUILTIN_PROFILES, matchProfile } from '../src/model/profiles.ts';
import { runRules } from '../src/rules/index.ts';
import { openModel, sessionsOf, detect } from '../src/workers/open.ts';

for (const path of process.argv.slice(2)) {
  const raw = readFileSync(path);
  const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
  const n = detect(buffer) === 'blackbox' ? sessionsOf(buffer).list.length : 1;
  for (let k = 0; k < n; k++) {
    const t0 = performance.now();
    try {
      const m = openModel(buffer, basename(path), k);
      const t1 = performance.now();
      const profile = matchProfile(m, BUILTIN_PROFILES);
      const a = analyze(m, null, profile);
      const f = runRules({ m, a, profile });
      console.log(`\n# ${basename(path)}${n > 1 ? ` [${k + 1}/${n}]` : ''}: ${m.firmware}, ${m.duration.toFixed(0)} с, у повітрі ${a.airSeconds.toFixed(0)} с, банок ${m.cells ?? '?'}, читання ${(t1 - t0).toFixed(0)} мс, аналіз ${(performance.now() - t1).toFixed(0)} мс`);
      console.log(`  прогалини: ${gapsOf(m).join(', ') || 'немає'}; цілість: ${JSON.stringify(m.integrity)}`);
      const p = a.power;
      if (p) console.log(`  живлення: ${p.minCell?.toFixed(2)} В/банку, R ${p.resistance ? (p.resistance.ohm * 1000).toFixed(0) : '—'} мОм, висіння ${p.hoverAmps?.toFixed(1) ?? '—'} А`);
      for (const k2 of ['roll', 'pitch'] as const) { const s = a.steps[k2]; console.log(`  step ${k2}: ${!s ? '—' : s.ok ? `${(s.step.overshoot * 100).toFixed(0)} % перерег., ${s.step.riseMs.toFixed(0)} мс, когер. ${s.step.coherence.toFixed(2)}, ${s.step.quality}` : s.reason}`); }
      for (const x of f) if (x.outcome.status === 'fired') console.log(`  [${x.outcome.severity}/${x.outcome.confidence}] ${x.rule} (${x.outcome.why}): ${x.outcome.evidence.map((e) => `${e.label}=${typeof e.value === 'number' ? e.value.toFixed(e.digits ?? 1) : e.value}${e.t0 !== undefined ? `@${e.t0.toFixed(1)}` : ''}`).join(', ')}`);
      console.log(`  без даних: ${f.filter((x) => x.outcome.status === 'nodata').map((x) => x.rule).join(', ') || 'немає'}`);
    } catch (e) {
      console.log(`\n# ${basename(path)} [${k + 1}/${n}]: ${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`);
    }
  }
}
