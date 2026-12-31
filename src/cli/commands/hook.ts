// `kalfa setup hook <harness> <event>`: the Dispatcher's entry point. A harness hook
// (through the `kalfa-hook` shim) pipes its payload in; the Adapter translates
// both ways. It never exits 2 on its own error, because some harnesses read 2
// as "block".
import type { Adapter } from '../../adapters/adapter.ts';
import { KalfaError } from '../../core/errors.ts';
import { isCoreEventName, noticesOf } from '../../core/events.ts';
import type { HomeSyncOf } from '../../core/home-sync.ts';
import type { Registry } from '../../core/registry.ts';
import { type EventSource, runEvent } from '../../core/run-event.ts';
import { sessionEnv } from '../../core/session-env.ts';
import type { Command } from '../command.ts';
import type { Io } from '../io.ts';

const USAGE = '<harness> <event>   (the hook payload is read from stdin)';

async function runHook(args: string[], io: Io, adapters: ReadonlyMap<string, Adapter>, registry: Registry, homeSyncOf: HomeSyncOf | undefined): Promise<number> {
	const [harness, name, ...rest] = args;
	if (!harness || !name || rest.length) throw new KalfaError(`usage: kalfa setup hook ${USAGE}`);
	const adapter = adapters.get(harness);
	if (!adapter) throw new KalfaError(`no Adapter for harness '${harness}' (known: ${[...adapters.keys()].join(', ') || 'none'})`);
	if (!isCoreEventName(name)) throw new KalfaError(`'${name}' is not a Core event`);

	let payload: unknown;
	try {
		payload = JSON.parse(await io.stdin());
	} catch (error) {
		throw new KalfaError(`the hook payload is not JSON: ${(error as Error).message}`);
	}
	const event = adapter.toEvent(name, payload);
	if (!event) return 0;

	const source: EventSource = { name: adapter.name, capabilities: adapter.capabilities, usage: adapter.usage, contextCap: adapter.contextCap, rules: { user: adapter.user?.rules, project: adapter.project?.rules }, ownFolders: adapter.ownFolders?.(io.env) };
	const result = await runEvent(event, source, { env: sessionEnv(io.env, adapter.name, event.sessionId), registry, homeSyncOf, writesTables: true });

	const out = adapter.render(event, { ...result, notice: noticesOf(result) });
	if (out.stdout) io.out(out.stdout);
	if (out.stderr) io.err(out.stderr);
	for (const given of result.given) given();
	return out.exitCode;
}

export function hookCommand(adapters: ReadonlyMap<string, Adapter>, registry: Registry, homeSyncOf?: HomeSyncOf): Command {
	return {
		name: 'hook',
		audience: 'program',
		summary: 'Run the handlers of one event of a harness',
		usage: USAGE,
		old: [{ name: 'hook' }],
		async run(args, io) {
			try {
				return await runHook(args, io, adapters, registry, homeSyncOf);
			} catch (error) {
				io.err(`kalfa setup hook: ${(error as Error).message}`);
				return 1;
			}
		},
	};
}
