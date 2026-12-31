// The keys of the settings files that kalfa reads and does not write yet, since
// the newest release refuses them (docs/releases.md, "The way back to a release").
// scripts/release-reads.ts holds this list against that release.
export const ONLY_READ = {
	'config.yaml': ['payments'],
	'kalfa.yaml': ['payments'],
	'module.yaml': [
		'events/*/in-role',
		'events/*=file.before',
		'events/*=tool.before',
		'events/*=question.before',
		'needs/[]/capability=file-block',
		'needs/[]/capability=tool-block',
		'needs/[]/capability=question-block',
	],
} as const satisfies Record<string, readonly string[]>;

export type SettingsFile = keyof typeof ONLY_READ;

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
