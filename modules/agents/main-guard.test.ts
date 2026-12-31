// The guard of a main session (main-guard.ts): what it is refused, what stays free,
// and which sessions it does not touch. The repositories of these tests are in the
// temporary folder of the machine, which is free, so the guard gets another one here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { toJavaScript } from '../../src/contract/pattern.ts';
import { dispatch } from '../../src/core/dispatcher.ts';
import { memoryHome } from '../../src/core/memory/homes.ts';
import type { HandlerContext } from '../../src/core/modules.ts';
import { ROLES } from '../../src/core/session-env.ts';
import { ownModule, withModules } from '../../test/fakes.ts';
import { gitRepo, tempDir } from '../../test/helpers.ts';
import { fakeHost, handlerContext, inSession, machine } from '../../test/request-fixtures.ts';
import { guardCommand, guardFile, temporaryFolders } from './main-guard.ts';
import { shellWork } from './shell-work.ts';

const { base, infra, app } = machine();
const { host } = fakeHost();
const scratch = tempDir();
const own = tempDir();
const as = (role: string | undefined, env = inSession(base, 's1')): HandlerContext => ({ ...handlerContext(infra, { ...env, KALFA_AGENT: 'infra', KALFA_AGENT_ROLE: role }), ownFolders: [own] });

interface Asked {
	context?: HandlerContext;
	subagent?: boolean;
	hosted?: boolean;
	cwd?: string;
}
const said = ({ subagent, cwd = infra }: Asked) => ({ harness: 'fake', cwd, sessionId: 's', ...(subagent && { subagent }) });
const change = (path: string, asked: Asked = {}) => guardFile(() => (asked.hosted === false ? undefined : host), () => [scratch])({ ...said(asked), name: 'file.before', path, tool: 'Edit' }, asked.context ?? as('main'));
const run = (command: string, asked: Asked = {}) => guardCommand(() => (asked.hosted === false ? undefined : host), () => [scratch])({ ...said(asked), name: 'command.before', command }, asked.context ?? as('main'));
const isRefused = (command: string, asked?: Asked) => run(command, asked)?.block !== undefined;

const WORK = ['git commit -m "x"', 'gh pr merge 5 --merge'];

test('a main session is refused an edit in a repository, a commit and the merge of a pull request, and so is its subagent; the refusal names the way', () => {
	for (const subagent of [false, true]) {
		for (const result of [change(join(infra, 'src/a.ts'), { subagent }), ...WORK.map((command) => run(command, { subagent }))]) {
			assert.match(result?.block ?? '', /^kalfa agents refused: this is a main session.* in the user's words: kalfa agents worker --branch .* kalfa agents request new --to <agent>/);
		}
	}
	assert.match(change(join(app, 'a.ts'))?.block ?? '', /\(Edit of .*a\.ts\)/, 'a repository of another Agent, too');
	assert.match(run('git commit -m x')?.block ?? '', /\(git commit\)/);
});

test('a worker, an orchestrator, a request session, a conversation and a session with no role do all of it, and so does a main session where no host starts workers', () => {
	const others = [...ROLES.filter((role) => role !== 'main'), undefined];
	for (const asked of [...others.map((role) => ({ context: as(role) })), { hosted: false }, { context: as('main', base) }]) {
		assert.equal(change(join(infra, 'a.ts'), asked), undefined);
		for (const command of WORK) assert.equal(run(command, asked), undefined);
	}
});

test('a Memory home, the private folder of a checkout, a temporary folder, the own folder of the harness and what is in no repository stay free, also in git', () => {
	const home = memoryHome(base);
	for (const dir of [home, scratch, own]) execFileSync('git', ['init', '-q', dir]);
	const outside = tempDir();
	const free = [join(home, 'personal/x.md'), join(scratch, 'new/folder/a.ts'), join(own, 'plans/draft.md'), join(outside, 'a.md'), join(infra, '.kalfa/tasks/t.md')];
	assert.deepEqual(free.filter((path) => change(path)), []);

	symlinkSync(infra, join(outside, 'link'));
	symlinkSync(scratch, join(infra, 'out'));
	assert.ok(change(join(outside, 'link/a.ts'))?.block, 'the file is where the disk has it');
	assert.equal(change(join(infra, 'out/a.ts')), undefined);
	assert.ok(change(join(infra, 'not/yet/there.ts'))?.block);
	assert.deepEqual(temporaryFolders({ TMPDIR: '/x' }), ['/x', '/tmp', '/var/tmp']);
});

test('git is free in a Memory home and in a scratch repository, where the line says the folder for certain', () => {
	const repo = join(scratch, 'try');
	mkdirSync(repo, { recursive: true });
	execFileSync('git', ['init', '-q', repo]);
	const home = memoryHome(base);
	const free = [
		`git -C ${repo} commit -m x`,
		`git -C ${scratch} -C try push`,
		`cd ${repo} && git add a && git commit -m x`,
		`cd ${repo}\ngit commit -m x`,
		`mkdir -p ${scratch}/new && cd ${scratch}/new && git init && git commit -m x`,
		`(cd ${repo} && git commit -m x)`,
		`git -C '${home}' commit -m x`,
		`git -C ~/${home.slice(base.HOME!.length + 1)} commit -m x`,
	];
	assert.deepEqual(free.filter((command) => isRefused(command)), []);
	assert.equal(isRefused('git commit -m x', { cwd: repo }), false);
	const unsure = [
		`git -C "$DIR" commit -m x`,
		`cd "$DIR" && git commit -m x`,
		`(cd ${repo}); git commit -m x`,
		`cd ${repo} | cat; git commit -m x`,
		`cd ${scratch}/gone; git commit -m x`,
		`false && cd ${repo}; git commit -m x`,
		`if false; then cd ${repo}; fi; git commit -m x`,
		`GIT_DIR=${infra}/.git git -C ${repo} commit -m x`,
		`git -C ${repo} --git-dir=${infra}/.git commit -m x`,
		`cd ${repo} && git -C ${infra} commit -m x`,
		`cd ${repo} && gh pr merge 5`,
	];
	assert.deepEqual(unsure.filter((command) => !isRefused(command)), []);
});

test('a worktree in a temporary folder is no scratch repository: its commits are those of its repository', () => {
	execFileSync('git', ['-C', infra, 'worktree', 'add', '-q', '--orphan', '-b', 'try', join(scratch, 'tree')], { stdio: 'ignore' });
	assert.ok(isRefused(`git -C ${scratch}/tree commit -m x`));
});

const REFUSED = [
	'git commit',
	'git merge origin/develop',
	'git rebase develop',
	'git cherry-pick a1',
	'git revert a1',
	'git am x.patch',
	'git push origin HEAD',
	'gh pr create --fill',
	'gh pr new --fill',
	'gh pr merge 5 --admin',
	'gh pr -R o/r merge 5',
	`git commit -m "$(cat <<'EOF'\nfix: a thing\n\nIt's done\nEOF\n)"`,
	`git commit -F - <<'EOF'\nfix\nEOF`,
	'git add a.ts && git commit -m "x"',
	'npm test; git push',
	'npm test || git push',
	'git fetch\ngit merge --ff-only origin/develop',
	'git status\\\n  && git \\\n  commit',
	'/usr/bin/git commit',
	'git --no-pager -c user.name=x commit -m y',
	'A=1 B="2 3" git commit',
	'env A=1 git commit',
	'timeout 60 git push',
	'sudo git push',
	'if true; then git push; fi',
	'for b in a b; do git push origin $b; done',
	'{ git push; }',
	'! git push',
	'(git push)',
	'echo "$(git push 2>&1)"',
	'echo `git push`',
	'x=$(git push)',
	'git push 2>&1 | tail -3',
	'git push > /dev/null 2>&1 &',
	'"git" \'push\'',
	'cat <<EOF > a.txt\nhello\nEOF\ngit push',
	'case $x in a) git push;; esac',
	'echo $((1 + 2)) ${x:-"}"} && git push',
	"echo it\\'s && git push",
	'a=(1 2) && git push',
	'cat <(git push)',
	'git push # now',
];

const FREE = [
	'git status',
	'git merge-base --is-ancestor a b',
	'git fetch --all',
	'git pull --ff-only',
	'git commit-tree a1',
	'git log --grep merge',
	'git log --oneline -- commit',
	'git show push',
	'git diff commit',
	'git commit --help',
	'git commit --dry-run',
	'git push -n',
	'gh pr merge --help',
	'gh pr view 5',
	'gh pr list --search merge',
	'gh issue create',
	'gh run list',
	'echo git commit',
	'echo "git commit"',
	'grep -rn "git push" src',
	'# git push',
	'ls # && git push',
	'kalfa agents worker --branch fix/x "Fix it; then git commit && git push" --done-when "gh pr merge ran"',
	'kalfa planner note add --title "Read this\ngit commit -m x\ngit push\nthe end"',
	"kalfa agents worker --name x 'It\\'",
	"kalfa planner section close a <<'EOF'\n**Done:** it's in\ngit commit -m x\n**Next:** git push\nEOF",
	'kalfa agents request new --to infra --summary x <<EOF\ngit push\nEOF',
	'kalfa memory add --id x <<-EOF\n\tgit push\n\tEOF',
	`kalfa agents worker --branch a/b "$(cat <<'EOF'\nDo (this\ngit push\nEOF\n)" --done-when x`,
	"cat <<'A' <<'B'\ngit push\nA\ngit commit\nB",
	'git $COMMAND',
	'$GIT commit',
	'git "$(echo commit)"',
	'publish() { git push; }',
	'function publish { git push; }',
	"echo 'open\ngit push",
	'bash -c "git push"',
	'env -i git push',
	'',
];

test('a command is read as the shell reads it: one that runs is found, and a text that only names it is not', () => {
	assert.deepEqual(REFUSED.filter((command) => shellWork(command, infra).length === 0), []);
	assert.deepEqual(FREE.filter((command) => shellWork(command, infra).length > 0), []);
	assert.deepEqual(REFUSED.filter((command) => !isRefused(command)), []);
});

test('the shim starts Node for each command that is refused', () => {
	const words = new RegExp(toJavaScript(ownModule('agents').roleFilters!['command.before']!.main!), 'u');
	assert.deepEqual(REFUSED.filter((command) => !words.test(JSON.stringify({ tool_input: { command } }))), []);
	assert.doesNotMatch(JSON.stringify({ tool_input: { command: 'ls -la && kalfa planner task list' } }), words);
});

test('a fault of the guard is a notice and lets the action through, and the release of a request is still stopped', async () => {
	const broken = () => {
		throw new Error('boom');
	};
	const event = { ...said({}), name: 'command.before', command: 'git push' } as const;
	assert.deepEqual(guardCommand(broken)(event, as('main')), { notice: 'kalfa agents: the guard of a main session did not run, so nothing was refused: boom' });
	assert.match(guardFile(broken)({ ...said({}), name: 'file.before', path: join(infra, 'a'), tool: 'Edit' }, as('main'))?.notice ?? '', /boom/);
	const { block } = await dispatch({ ...event, command: 'kalfa agents request release x' }, withModules('planner', 'agents'), as('worker'));
	assert.match(block.join(), /request release is the user's/);
	assert.deepEqual(ownModule('agents').failClosed, ['command.before']);
});

test('through the Dispatcher a main session of the host is refused both, and the commands for a card and a Memory record pass', async () => {
	const bin = tempDir();
	writeFileSync(join(bin, 'booster'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
	const context = as('main', { ...inSession(base, 's1'), PATH: `${bin}:${process.env.PATH}` });
	const modules = withModules('planner', 'agents');
	const cwd = process.cwd();
	const blocks = async (event: object) => (await dispatch({ ...said({ cwd }), ...event } as never, modules, context)).block.length;
	assert.equal(await blocks({ name: 'file.before', path: join(cwd, 'modules/agents/module.ts'), tool: 'Write' }), 1);
	assert.equal(await blocks({ name: 'command.before', command: 'git commit -m x' }), 1);
	assert.equal(await blocks({ name: 'command.before', command: 'kalfa planner note add --title "git commit it"' }), 0);
	assert.equal(await blocks({ name: 'command.before', command: "kalfa memory add --id x <<'EOF'\ngit push\nEOF" }), 0);
});

test('a folder that is no repository of git is free, also one with Tasks', () => {
	const folder = tempDir();
	mkdirSync(join(folder, '.kalfa'));
	writeFileSync(join(folder, '.kalfa/folder'), '');
	assert.equal(change(join(folder, 'a.md')), undefined);
	assert.equal(isRefused('git commit -m x', { cwd: folder }), false);
	assert.ok(isRefused('git commit -m x', { cwd: gitRepo() }));
});
