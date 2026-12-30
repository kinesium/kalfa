// The standing memory in the session report: the Personal layer in every
// session, and the project's layer inside a repository, each as the Loaded tier
// under its budget and a line for the Stored tier (ADR 0002). It takes the room
// that the other parts of the report leave. A layer with a Root Hub loads no
// index lines, and the report keeps room for the Hub (ADR 0003).
import { homeProblems, type Layer, type LayerScan, scanLayer } from '../../src/core/memory/home.ts';
import { holdsHere, recordsHere } from '../../src/core/memory/on-machine.ts';
import { rootHubOf } from '../../src/core/memory/root-hub.ts';
import { sessionContext } from '../../src/core/memory/session-layers.ts';
import { budgetOf, type LayerView, layerView, overBudgetNotice, renderLayer } from '../../src/core/memory/standing.ts';
import { readUsage } from '../../src/core/memory/usage.ts';
import { type FillingPart, givingEnd, plural, type ReportContext, type ReportPart } from '../../src/core/report.ts';
import { isConversation } from '../../src/core/session-env.ts';
import { type MemoryBudgets, memoryBudgets } from '../../src/core/settings.ts';

const MEMORY_COMMANDS = 'Standing memory (kalfa memory). Write a rule only through `kalfa rules add|change|remove`, a record only through `kalfa memory add|supersede|confirm`';
const MEMORY_HEADER = `${MEMORY_COMMANDS}; what you find yourself goes in the **Remember:** part of a Section first.`;
const CONVERSATION_MEMORY_HEADER = `${MEMORY_COMMANDS}, at once.`;
const memoryHeader = (env: NodeJS.ProcessEnv): string => (isConversation(env) ? CONVERSATION_MEMORY_HEADER : MEMORY_HEADER);
/** What a layer's index heading costs, with the blank line before it. */
const INDEX_HEADING = 'Index (the body: kalfa memory show <id>):'.length + 3;

/**
 * The layers' views. Within `room` characters the rules and the Stored line
 * always load, and the index lines fill what is left, in layer order, each
 * layer still under its own budget.
 */
function fitViews(scans: readonly LayerRead[], budgets: MemoryBudgets, env: NodeJS.ProcessEnv, room: number | undefined): LayerView[] {
	const viewOf = (layer: Layer, records: LayerScan['records'], indexBytes?: number) => {
		const budget = budgetOf(layer, budgets);
		return layerView(layer, records, indexBytes === undefined ? budget : { ...budget, 'index-bytes': Math.max(0, Math.min(budget['index-bytes'], indexBytes)) }, readUsage(layer, env));
	};
	if (room === undefined) return scans.map(({ layer, scan }) => viewOf(layer, scan.records));
	const fixed = scans.reduce((sum, { layer, scan }) => {
		const view = viewOf(layer, scan.records, 0);
		return sum + renderLayer(view).length + 2 + (view.rootHub ? 0 : INDEX_HEADING);
	}, 0);
	let left = room - memoryHeader(env).length - fixed;
	return scans.map(({ layer, scan }) => {
		const view = viewOf(layer, scan.records, left);
		left -= view.indexBytes;
		return view;
	});
}

/** What a layer of the session holds: the records that hold on this machine, and the files that are none. */
interface LayerRead {
	layer: Layer;
	scan: LayerScan;
}

function readLayers(layers: readonly Layer[], env: NodeJS.ProcessEnv): LayerRead[] {
	const here = holdsHere(env);
	return layers.map((layer) => {
		const { records, problems } = scanLayer(layer);
		return { layer, scan: { records: recordsHere(records, here), problems } };
	});
}

/** The standing memory in at most `room` characters. */
function standingMemory({ project, machine, env }: ReportContext, room: number | undefined): ReportPart {
	const budgets = memoryBudgets(machine);
	const { place, layers } = sessionContext(env, project);
	const all = readLayers(layers, env);
	// A Root Hub comes with the handler of the session start (handlers.ts), the Personal one too, each at most its limit.
	const rootHubs = all.filter(({ scan }) => rootHubOf(scan.records)).length;
	const views = fitViews(all, budgets, env, room === undefined ? undefined : room - rootHubs * budgets.rootHubChars);
	const blocks = views.map(renderLayer).filter(Boolean);
	// A broken file is left out and named; the other records still load.
	const unreadable = all.flatMap(({ scan }) => scan.problems.map((p) => `kalfa: memory: left out: ${p}`));
	const home = place.reads.flatMap((dir) => homeProblems(dir).map((p) => `kalfa: Memory home: ${p}`));
	const notices = [...home, ...views.map((v) => overBudgetNotice(v, budgetOf(v.layer, budgets))).filter(Boolean), ...unreadable];
	const rules = views.reduce((n, v) => n + v.rules.length, 0);
	const lines = views.reduce((n, v) => n + v.index.length, 0);
	const stored = views.reduce((n, v) => n + v.stored.length, 0);
	const context = blocks.length ? [memoryHeader(env), ...blocks].join('\n\n') : undefined;
	return {
		context,
		// The line that counts the Stored records is too short to give way.
		gives: context && rules + lines ? [givingEnd('memory', context, 'the Standing memory', 'kalfa memory list')] : [],
		summary: blocks.length ? `memory: ${rules ? `${plural(rules, 'rule')}, ` : ''}${plural(lines, 'index line')}${stored ? `, ${stored} Stored` : ''}` : undefined,
		notice: notices.length ? notices.join('\n') : undefined,
	};
}

export const standingPart = (context: ReportContext): FillingPart => ({ at: 'memory', fill: (room) => standingMemory(context, room) });
