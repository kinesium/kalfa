// A session host that makes a session and then answers too late, for the tests of
// what the next call of the same start does.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentHost, HostAgentSession } from '../src/core/agent-host.ts';
import { KalfaError } from '../src/core/errors.ts';
import { machineCacheDir } from '../src/core/machine-paths.ts';

interface Setup {
	base: NodeJS.ProcessEnv;
	host: AgentHost;
	sessions: HostAgentSession[];
	calls: string[][];
}

export const TOO_LATE = new KalfaError('booster new: Post "http://core/api/sessions": context deadline exceeded (Client.Timeout exceeded while awaiting headers)');

const LONG_AGO = '2026-01-01T00:00:00.000Z';

const marksDir = ({ base }: Pick<Setup, 'base'>) => join(machineCacheDir(base), 'starts');

/** The marks of the starts that have not come to their end. */
export const marks = (setup: Pick<Setup, 'base'>) => readdirSync(marksDir(setup), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json'));

/** Has the time pass in which the host can still make a session that it was asked for. */
export const letPass = (setup: Pick<Setup, 'base'>) => {
	for (const name of marks(setup)) {
		const path = join(marksDir(setup), name);
		writeFileSync(path, readFileSync(path, 'utf8').replace(/"at":\s*"[^"]*"/, `"at": "${LONG_AGO}"`));
	}
};

export const starts = ({ calls }: Pick<Setup, 'calls'>) => calls.filter(([what]) => what === 'start').length;

/** The host, which makes the session and then fails, after `beforeFault`; the session is in its list from `show` on. */
export function lateHost({ host, sessions }: Pick<Setup, 'host' | 'sessions'>, beforeFault: () => void = () => {}): { host: AgentHost; made: HostAgentSession[]; show: () => void } {
	const made: HostAgentSession[] = [];
	const start: AgentHost['start'] = (...order) => {
		host.start(...order);
		made.push(sessions.pop()!);
		beforeFault();
		throw TOO_LATE;
	};
	return { host: { ...host, start }, made, show: () => void sessions.push(...made.splice(0, 1)) };
}

/** The host, in whose list the late session shows only some time after a run has looked there. */
export function showsAfterLook(host: AgentHost, show: () => void): AgentHost {
	let looked: NodeJS.Timeout | undefined;
	return {
		...host,
		sessions: () => {
			const now = [...host.sessions()];
			looked ??= setTimeout(show, 500);
			return now;
		},
	};
}
