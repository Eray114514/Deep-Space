// What the pictures do not show, in columns: the worst of every kind in each job.
//   node tools/third-person/checks/audit.mjs [flat,terrain,moves,falls,spins,aim,random,steady]
// One suite after another in one process each; a line names the job, and a
// number is explained by running that job alone: AUDIT=1 node tools/third-person-lab.mjs <suite> "" =<job>
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const KINDS = ['through cm', 'crossed cm', 'toe in deg', 'slip m/s', 'short cm', 'under cm', 'trunk jerk', 'arm jerk', 'leg jerk', 'head g'];
console.log(''.padEnd(16) + KINDS.map((k) => k.split(' ').slice(0, 2).join('').slice(0, 8).padStart(9)).join(''));
for (const suite of (process.argv[2] || 'flat,terrain,moves,falls,spins,aim').split(',')) {
  const { stdout } = spawnSync(process.execPath, [here('../../third-person-lab.mjs'), here(`./${suite}.json`), ''], { env: { ...process.env, AUDIT: '1' }, encoding: 'utf8' });
  for (const line of stdout.split('\n').filter((l) => l && !l.includes('404'))) {
    if (!/jerk/.test(line)) { if (/ERROR|GPU|too long/.test(line)) console.log(line.slice(0, 300)); continue; }
    console.log(line.slice(0, 15).padEnd(16) + KINDS.map((k) => { const m = line.match(new RegExp(`${k} ([-\\d.]+) \\(`)); return (m ? (+m[1]).toFixed(1) : '-').padStart(9); }).join(''));
  }
}
