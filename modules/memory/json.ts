// The JSON of the Memory records (src/cli/json.ts says how these shapes change).
import { type Layer, recordPath } from '../../src/core/memory/home.ts';
import type { MemoryRecord, RecordStatus, RecordType } from '../../src/core/memory/record.ts';

/** `kalfa memory list --json`: `{ schema, records: RecordJson[] }`, the ones confirmed last first. */
export interface RecordJson {
	id: string;
	/** `personal`, or the key of its project. */
	layer: string;
	type: RecordType;
	status: RecordStatus;
	summary: string;
	/** The day it was written, and the last one that someone checked it on. */
	created: string;
	confirmed: string;
	/** Markdown; empty when the summary says it all. */
	body: string;
	/** The one machine it holds on. */
	machine?: string;
	/** The absolute path of its file. */
	path: string;
}

export const recordJson = (layer: Layer, { id, header: { type, status, summary, created, confirmed, machine }, body }: MemoryRecord): RecordJson => ({ id, layer: layer.label, type, status, summary, created, confirmed, body, machine, path: recordPath(layer, id) });
