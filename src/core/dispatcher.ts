// The Dispatcher runs the handlers of the Core and of the Modules that are on
// for one Core event, in that order, and merges their results. A session start
// begins with the session report, which the Modules make together (report.ts).
// It owns the wakes (core/wake.ts): it takes the session's wake for the event
// before the handlers run, gives each Module its own data, and writes the wakes
// the handlers ask for. Their context is fitted under the harness's cap
// (context-fit.ts). Background context comes last, into the room the others
// leave of it, and not with an event that a handler blocks or stops, since no
// turn reads it then.
import { fitContext, type ModuleContext } from './context-fit.ts';
import type { Background, CoreEvent, DispatchResult, HandlerResult } from './events.ts';
import { BLOCKING_EVENTS, contextText, STOPPING_EVENTS } from './events.ts';
import { activeModules, listNotice, machineList, projectList } from './listed-modules.ts';
import { CORE_MODULE, type DispatchContext, type HandlerContext, handlesEvent, type ModuleDefinition, moduleSettings } from './modules.ts';
import { isPrivateDirIgnored } from './private-dir.ts';
import type { Registry } from './registry.ts';
import { arrive, composeReport, type FillingPart, ownParts, type ReportPart, type SessionStart } from './report.ts';
import { setWake, takeWake, type Wakes } from './wake.ts';

/** What the run of one event collects. */
interface Collected {
	result: DispatchResult;
	contexts: ModuleContext[];
	backgrounds: { module: string; background: NonNullable<HandlerResult['background']> }[];
	last: { module: ModuleDefinition; ask: NonNullable<HandlerResult['lastly']> }[];
}

/** The Core and the Modules that are on here; what is wrong with one of them is a notice, and a guard that cannot be read stops what it guards. */
function modulesHere(event: CoreEvent, registry: Registry, context: DispatchContext, notice: string[]): ModuleDefinition[] {
	const { modules, unknown, problems, guards } = activeModules(registry, context);
	if (unknown.length) notice.push(`kalfa: kalfa.yaml or the machine settings name unknown Module(s): ${unknown.join(', ')}; check \`kalfa setup doctor\``);
	notice.push(...problems.map((problem) => `kalfa: ${problem}`));
	// At each session start, not with every event: the list is the user's to change when it suits them.
	const changed = event.name === 'session.start' && !event.subagent ? listNotice([machineList(context.machine), projectList(context.project)]) : undefined;
	if (changed) notice.push(`kalfa: ${changed}`);
	const core = registry.get(CORE_MODULE);
	return [...(core ? [core] : []), ...modules, ...guards];
}

/** What the handlers of the Module get besides the event. */
const contextOf = (module: ModuleDefinition, context: DispatchContext, wakes?: Wakes): HandlerContext => {
	const wake = wakes?.[module.name];
	return { ...context, settings: moduleSettings(module, context), ...(wake && { wake }) };
};

const failure = (module: string, event: CoreEvent, error: unknown): string => `kalfa: Module ${module} failed on ${event.name}: ${(error as Error).message}`;

/** The session report; a Module whose part fails is a notice, and the others still give theirs. */
async function report(event: SessionStart, modules: readonly ModuleDefinition[], context: DispatchContext, { result, contexts }: Collected): Promise<void> {
	const reporting = modules.filter((module) => module.report && handlesEvent(module, event.name, context));
	if (!reporting.length) return;
	const arrived = await arrive(event, context);
	const parts: (ReportPart | FillingPart)[] = ownParts(modules, context);
	for (const module of reporting) {
		try {
			parts.push(...(await module.report!(event, { ...contextOf(module, context), ...(arrived && { arrived }) })));
		} catch (error) {
			result.notice.push(failure(module.name, event, error));
		}
	}
	const composed = composeReport(parts, context.contextCap);
	if (composed?.context) contexts.push({ module: CORE_MODULE, context: composed.context, gives: composed.gives });
	if (composed?.summary) result.summary = composed.summary;
	if (composed?.notice) result.notice.push(composed.notice);
}

/** Adds the failure of a Module; that of a guard stops the action. */
function fail(event: CoreEvent, module: ModuleDefinition, error: unknown, result: DispatchResult): void {
	const message = failure(module.name, event, error);
	if (module.failClosed?.includes(event.name) && BLOCKING_EVENTS.has(event.name)) {
		result.block.push(`${message} (the action is stopped because this guard could not run)`);
		result.quiet = false;
	} else result.notice.push(message);
}

/** Runs one handler and adds what it gives back. */
async function handle(event: CoreEvent, module: ModuleDefinition, context: DispatchContext, wakes: Wakes | undefined, { result, contexts, backgrounds, last }: Collected): Promise<HandlerResult['wake']> {
	try {
		const out = await module.handlers[event.name]!(event, contextOf(module, context, wakes));
		if (out?.context) contexts.push({ module: module.name, context: out.context, gives: out.gives });
		if (out?.notice) result.notice.push(out.notice);
		if (out?.block && BLOCKING_EVENTS.has(event.name)) {
			result.block.push(out.block);
			result.quiet &&= out.quiet === true;
		}
		if (out?.stop && STOPPING_EVENTS.has(event.name)) result.stop.push(out.stop);
		if (out?.background) backgrounds.push({ module: module.name, background: out.background });
		if (out?.lastly) last.push({ module, ask: out.lastly });
		return out?.wake;
	} catch (error) {
		fail(event, module, error, result);
		return undefined;
	}
}

/** Asks what is asked last, as long as nothing stops the action. */
function askLast(event: CoreEvent, { result, last }: Collected): void {
	for (const { module, ask } of last) {
		if (result.block.length) return;
		try {
			const block = ask();
			if (block && BLOCKING_EVENTS.has(event.name)) {
				result.block.push(block);
				result.quiet = false;
			}
		} catch (error) {
			fail(event, module, error, result);
		}
	}
}

export async function dispatch(event: CoreEvent, registry: Registry, context: DispatchContext): Promise<DispatchResult> {
	const collected: Collected = { result: { context: [], block: [], quiet: true, stop: [], notice: [], given: [] }, contexts: [], backgrounds: [], last: [] };
	const { result } = collected;
	const modules = modulesHere(event, registry, context, result.notice);
	// A subagent shares the session id but not the conversation: it neither takes nor sets a wake.
	const root = event.subagent ? undefined : context.project?.root;
	const wakes = root ? takeWake(root, event.name, event.sessionId) : undefined;

	if (event.name === 'session.start') await report(event, modules, context, collected);
	for (const module of modules) {
		if (!module.handlers[event.name] || !handlesEvent(module, event.name, context)) continue;
		const wake = await handle(event, module, context, wakes, collected);
		if (wake && root) writeWake(root, event, module.name, wake);
	}
	askLast(event, collected);
	if (!result.block.length) result.quiet = false;
	const { texts, cut } = fitContext(collected.contexts, context.contextCap);
	result.context = texts;
	if (cut) result.cut = cut;
	const reads = !result.block.length && !result.stop.length;
	for (const { module, background } of reads ? collected.backgrounds : []) addBackground(result, event, module, background, context.contextCap);
	return result;
}

/** Adds a Module's background context to `result`; a failure is a notice, as a handler's is. */
function addBackground(result: DispatchResult, event: CoreEvent, module: string, background: (room: number) => Background | undefined, cap = Number.POSITIVE_INFINITY): void {
	try {
		const part = background(cap - contextText([...result.context, '']).length);
		if (part?.context) result.context.push(part.context);
		if (part?.notice) result.notice.push(part.notice);
		if (part?.given) result.given.push(part.given);
	} catch (error) {
		result.notice.push(failure(module, event, error));
	}
}

/** Writes a wake a handler asked for; in a checkout that does not ignore `.kalfa/` there is no kalfa state to wake for, so none. */
function writeWake(root: string, event: CoreEvent, module: string, wake: NonNullable<HandlerResult['wake']>): void {
	if (isPrivateDirIgnored(root)) setWake(root, wake.event, event.sessionId, module, wake.data ?? {});
}
