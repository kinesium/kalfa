// A machine that follows develop (ADR 0009), with the kalfa of this commit both as
// the release that is live and as the newest develop: it is built from a source
// copy, passes its own trial beside a memory that holds something, goes live, and
// one command brings the release back.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { BuildsJson } from '../../src/cli/json.ts';

const work = realpathSync(mkdtempSync(join(tmpdir(), 'kalfa-dev-build-')));
const [HOME, origin, repo] = ['home', 'origin', 'repo'].map((name) => join(work, name)) as [string, string, string];
const AUTHOR = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

function sh(command: string, { cwd = process.cwd(), input = '' } = {}): string {
	const env = { HOME, PATH: `${join(HOME, '.local/bin')}:${dirname(process.execPath)}:/usr/bin:/bin`, KALFA_REPOSITORY: origin, ...AUTHOR };
	const { status, stdout, stderr } = spawnSync('sh', ['-c', command], { cwd, env, input, encoding: 'utf8' });
	assert.equal(status, 0, `${command}: ${stdout}${stderr}`);
	return stdout;
}
const update = (args = ''): BuildsJson => JSON.parse(sh(`kalfa setup update ${args} --json`));

test('the kalfa of this commit passes the trial of a dev build, goes live, and goes back', () => {
	for (const dir of [join(HOME, '.claude'), join(HOME, '.config/kalfa'), repo]) mkdirSync(dir, { recursive: true });
	const fromThisTree = `git --git-dir='${origin}' --work-tree=.`;
	sh(`git init -q --bare -b develop '${origin}' && ${fromThisTree} add --all && ${fromThisTree} commit -q -m develop`);
	const packed = sh(`node scripts/pack.ts '${join(work, 'out')}'`).trim();
	sh(`KALFA_PACKAGE='${packed}' sh install.sh && kalfa setup install`);
	writeFileSync(join(HOME, '.config/kalfa/builds.yaml'), 'schema: 1\nfollows: dev\n');
	sh('git init -q', { cwd: repo });
	sh('kalfa memory add --type fact --layer project --summary "The tide moves the boats"', { cwd: repo, input: 'Twice a day.\n' });
	sh('kalfa planner task start "The tide is known" --task tide --no-branch --done-when "It is written down"', { cwd: repo });

	const { state, live, before, fell } = update();
	assert.equal(fell, undefined);
	assert.deepEqual([state, live?.kind, before?.kind], ['newest', 'dev', 'release']);
	const skill = join(HOME, '.claude/skills/recall');
	assert.match(readlinkSync(skill), /app\/current\//);
	assert.equal(realpathSync(skill).startsWith(realpathSync(dirname(dirname(live!.program)))), true);
	assert.match(sh('kalfa planner task list', { cwd: repo }), /tide/);

	const back = update('back');
	assert.deepEqual([back.live?.kind, back.live?.program, back.fell?.step], ['release', before!.program, 'back']);
	assert.equal(update('state').state, 'held');
	assert.ok(existsSync(skill));
});
