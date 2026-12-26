// `pnpm balance:parts [-- <n>]`: the branch gates (`balance -- --branches`) as n processes side by side. Each part runs its
// own targets over the base table, both uniform vectors and every mix each target can see. Exit 1 when any part fails.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const n = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? Math.min(4, availableParallelism()));
const cli = fileURLToPath(new URL('./cli.ts', import.meta.url));
const t0 = Date.now();
const codes = await Promise.all(
  Array.from({ length: n }, (_, k) => {
    const child = spawn(process.execPath, ['--import', 'tsx', cli, '--branches', `--part=${k + 1}/${n}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => out.push(d));
    return new Promise<number>((done) =>
      child.on('close', (code) => {
        console.log(`\n===== part ${k + 1}/${n}: exit ${code} =====\n${Buffer.concat(out).toString()}`);
        done(code ?? 1);
      })
    );
  })
);
console.log(`${n} parts, ${codes.filter((c) => c !== 0).length} failed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
process.exit(codes.every((c) => c === 0) ? 0 : 1);
