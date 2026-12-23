// Runs every test file, or the ones named, and prints a short report. `node tests/run.mjs shell film`
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const dir = import.meta.dirname,
  names = process.argv.slice(2),
  all = fs.readdirSync(dir).filter((f) => f.endsWith('.test.mjs') && (names.length ? names.includes(f.split('.')[0]) : true));
const bad = [];
for (const f of all) {
  console.log('\n' + f.split('.')[0]);
  let r;
  for (let i = 0; i < 2; i++) {
    r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit', timeout: 240000 });
    if (r.status === 0) break;
    if (!i) console.log('  trying once more');
  }
  if (r.status !== 0) bad.push(f);
}
console.log(bad.length ? `\nFailed: ${bad.join(', ')}` : `\nAll ${all.length} files passed`);
process.exit(bad.length ? 1 : 0);
