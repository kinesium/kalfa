// A release on a machine without kalfa (install.sh): it installs, changes no
// settings by itself, works with no Node on PATH, and the next release takes its
// place in the settings that the first one wrote. Of the built kalfa, as it is
// packed for a release.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const work = realpathSync(mkdtempSync(join(tmpdir(), 'kalfa-release-')));
const HOME = join(work, 'home');
const bin = join(HOME, '.local/bin');
const node = dirname(process.execPath);

function sh(command: string, env: NodeJS.ProcessEnv = {}): string {
	const { status, stdout, stderr } = spawnSync('sh', ['-c', command], { cwd: process.cwd(), env: { HOME, PATH: `${node}:/usr/bin:/bin`, ...env }, encoding: 'utf8' });
	assert.equal(status, 0, `${command}: ${stdout}${stderr}`);
	return stdout;
}

/** The package of this kalfa, as the version `version`. */
function pack(version: string): string {
	const file = sh(`node scripts/pack.ts '${join(work, 'out')}'`).trim();
	const [stage, next] = [join(work, `stage-${version}`), join(work, `kalfa-${version}.tar.gz`)];
	mkdirSync(stage);
	sh(`tar -xzf '${file}' -C '${stage}'`);
	const path = join(stage, 'package.json');
	writeFileSync(path, readFileSync(path, 'utf8').replace(/"version": "[^"]*"/, `"version": "${version}"`));
	sh(`tar -czf '${next}' -C '${stage}' .`);
	return next;
}

test('a release installs, and the next one takes its place', () => {
	mkdirSync(join(HOME, '.claude'), { recursive: true });
	const settings = join(HOME, '.claude/settings.json');
	writeFileSync(settings, '{"model":"opus"}\n');
	const first = sh('sh install.sh', { KALFA_PACKAGE: pack('1.0.0') });
	assert.match(first, /kalfa 1\.0\.0 is in .*\/app\/current\n[^]*setup install\n.*\.local\/bin is not on PATH/);
	assert.equal(readFileSync(settings, 'utf8'), '{"model":"opus"}\n', 'an install of kalfa is no install into a harness');
	const inUse = () => JSON.parse(readFileSync(join(HOME, '.local/share/kalfa/app/current/package.json'), 'utf8')).version;
	const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
	assert.equal(sh('kalfa version', { PATH: `${bin}:${node}:/usr/bin:/bin` }).trim(), version);
	assert.equal(inUse(), '1.0.0');
	assert.equal(existsSync(join(HOME, '.local/share/kalfa/app/1.0.0/modules/planner/module.ts')), false);

	sh(`'${bin}/kalfa' setup install`);
	assert.match(readFileSync(settings, 'utf8'), /share\/kalfa\/app\/current\/dist\/kalfa-hook claude session\.start/);
	assert.match(readlinkSync(join(HOME, '.claude/skills/recall')), /app\/current\/modules\/memory\/skills\/recall$/);
	assert.equal(sh(`'${bin}/kalfa' version`, { PATH: '/usr/bin:/bin' }).trim(), version, 'with no Node on PATH it finds the recorded one');

	const before = readFileSync(settings, 'utf8');
	for (const version of ['1.1.0', '1.2.0']) sh('sh install.sh', { KALFA_PACKAGE: pack(version) });
	assert.equal(inUse(), '1.2.0');
	assert.equal(readFileSync(settings, 'utf8'), before, 'the settings name no version');
	assert.deepEqual(readdirSync(join(HOME, '.local/share/kalfa/app')).sort(), ['1.1.0', '1.2.0', 'current'], 'the one before stays for the sessions on it');
	sh(`'${bin}/kalfa' setup uninstall`);
	assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { model: 'opus' });
});
