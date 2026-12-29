// Every file kalfa owns carries a schema number, so a newer file is named as
// such instead of failing on a field it does not know, and an older one is read
// as what it means in the form of today. Only a command that changes a file
// writes it in the new form.
import { readFileSync } from 'node:fs';
import { type Document, parse } from 'yaml';
import { z } from 'zod';
import { KalfaError } from './errors.ts';

export interface VersionedFormat<T> {
	/** How messages name the file, e.g. `kalfa.yaml`. */
	name: string;
	current: number;
	schema: z.ZodType<T>;
	/** What the data of an older number means in the next one, by the older number. A number without an entry is refused. */
	older?: Readonly<Record<number, (data: Data) => Data>>;
}

type Data = Record<string, unknown>;

/** `data` in the form of today, from any number that the format still reads. */
function upgraded<T>(data: Data, { current, older }: VersionedFormat<T>): Data {
	const version = data.schema as number;
	const next = version < current ? older?.[version] : undefined;
	return next ? upgraded({ ...next(data), schema: version + 1 }, { current, older } as VersionedFormat<T>) : data;
}

export function parseVersioned<T>(text: string, path: string, format: VersionedFormat<T>): T {
	let data: unknown;
	try {
		data = parse(text);
	} catch (error) {
		throw new KalfaError(`${path}: not valid YAML: ${(error as Error).message}`);
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) {
		throw new KalfaError(`${path}: ${format.name} must be a mapping`);
	}
	if (!Number.isInteger((data as Data).schema)) {
		throw new KalfaError(`${path}: ${format.name} needs \`schema: ${format.current}\``);
	}
	const version = (data as Data).schema as number;
	if (version > format.current) {
		throw new KalfaError(`${path}: ${format.name} schema ${version} is newer than this kalfa reads (${format.current}); upgrade kalfa`);
	}
	const today = upgraded(data as Data, format);
	if ((today.schema as number) < format.current) {
		throw new KalfaError(`${path}: ${format.name} schema ${version} is older than this kalfa reads (${format.current})`);
	}
	const result = format.schema.safeParse(today);
	if (!result.success) {
		throw new KalfaError(`${path}: ${format.name} is not valid:\n${z.prettifyError(result.error)}`);
	}
	return result.data;
}

/** The text of a YAML file after a change, in the form that its text `before` has: no line is folded, and a list on one line keeps its blanks. */
export const yamlText = (document: Document, before: string): string => document.toString({ lineWidth: 0, flowCollectionPadding: !/[[{][^\s\]}]/.test(before) });

/** Reads and checks a versioned file; `undefined` when it does not exist. */
export function readVersioned<T>(path: string, format: VersionedFormat<T>): T | undefined {
	let text: string;
	try {
		text = readFileSync(path, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw error;
	}
	return parseVersioned(text, path, format);
}
