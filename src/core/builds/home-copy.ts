import { constants, cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { KalfaError } from '../errors.ts';
import { STOPPED_MARKS } from '../memory/home-conflict.ts';
import { run } from './program.ts';

const LOCAL_MS = 30_000;
const NO_UPKEEP = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
const OF_THE_WORK = ['index', ...STOPPED_MARKS];

const copyAsItIs = (from: string, to: string, filter?: (path: string) => boolean): void =>
	cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE, filter });

export function copyHome(from: string, to: string, env: NodeJS.ProcessEnv): void {
	const [history, copied] = [join(from, '.git'), join(to, '.git')];
	copyAsItIs(from, to, (path) => path !== history);
	if (!existsSync(history)) return;
	const git = (...args: string[]) => {
		const out = run('git', args, { cwd: to, env: { ...env, GIT_ALLOW_PROTOCOL: 'file' }, limitMs: LOCAL_MS });
		if (!out.ok) throw new KalfaError(`the Memory home ${from} could not be copied for the trial: ${out.why}`);
	};
	git('clone', '--quiet', '--mirror', '--shared', ...NO_UPKEEP, from, copied);
	git('--git-dir', copied, 'config', 'core.bare', 'false');
	git('--git-dir', copied, 'config', '--remove-section', 'remote.origin');
	for (const name of OF_THE_WORK) if (existsSync(join(history, name))) copyAsItIs(join(history, name), join(copied, name));
}
