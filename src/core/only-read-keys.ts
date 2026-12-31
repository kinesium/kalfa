// The keys of the settings files that kalfa reads and does not write yet, since
// the newest release refuses them (docs/releases.md, "The way back to a release"),
// each with the number of that release. scripts/release-reads.ts holds this list
// against the newest release.
import { parse } from 'yaml';

export const ONLY_READ = {
	'config.yaml': { payments: '0.4.0' },
	'kalfa.yaml': { payments: '0.4.0' },
	'module.yaml': {
		'events/*/in-role': '0.4.0',
		'events/*=file.before': '0.4.0',
		'events/*=tool.before': '0.4.0',
		'events/*=question.before': '0.4.0',
		'needs/[]/capability=file-block': '0.4.0',
		'needs/[]/capability=tool-block': '0.4.0',
		'needs/[]/capability=question-block': '0.4.0',
	},
} as const satisfies Record<string, Readonly<Record<string, string>>>;

export type SettingsFile = keyof typeof ONLY_READ;
export type OnlyRead = Readonly<Record<SettingsFile, Readonly<Record<string, string>>>>;

export const onlyReadKeys = (file: SettingsFile): string[] => Object.keys(ONLY_READ[file]);

function holds(data: unknown, [step, ...rest]: readonly string[], value: string | undefined): boolean {
	if (step === undefined) return value === undefined || String(data) === value;
	if (typeof data !== 'object' || data === null) return false;
	const isAnyKey = step === '*' || step === '[]';
	return Object.entries(data).some(([key, each]) => (isAnyKey || key === step) && (holds(each, rest, value) || (step === '*' && rest.length === 0 && key === value)));
}

export function keysHeld(data: unknown, keys: readonly string[]): string[] {
	return keys.filter((key) => {
		const [path, value] = key.split('=') as [string, string?];
		return holds(data, path.split('/'), value);
	});
}

function dataOf(text: string): unknown {
	try {
		return parse(text);
	} catch {
		return undefined;
	}
}

/** The keys in the text of a settings file that the release `version` refuses. A later release has read them, also while the list still names them. */
export function keysRefusedBy(version: string, onlyRead: OnlyRead[SettingsFile], text: string): string[] {
	const refused = Object.entries(onlyRead).flatMap(([key, release]) => (release === version ? [key] : []));
	return keysHeld(dataOf(text), refused);
}
