// The settings of the memory Module (`module.yaml` says what each is). The
// budgets of the standing memory are not here; they are the machine's
// (src/core/settings.ts).
import type { GateContext } from '../../src/core/modules.ts';
import { ownSettings } from '../../src/core/own-settings.ts';
import type { RecordType } from '../../src/core/memory/record.ts';

export interface MemorySettings {
	'recall-on-prompt': boolean;
	'shadow-log': boolean;
	'recall-hits': number;
	/** In days; `null` is no limit. */
	'age-limits': Record<RecordType, number | null>;
	'window-days': number;
	'idle-task-days': number;
	archives: string[];
}

/** The settings here, for a command. */
export const memorySettings = (context: GateContext, env: NodeJS.ProcessEnv): MemorySettings => ownSettings('memory', context, env);
