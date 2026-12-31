// Every key that the settings files can hold, and every value where only listed
// ones count: `/` leads to a key below, `*` is a key of any name, `[]` an item of
// a list, `/**` anything at all, and `=` one of the listed values. Run it to write
// the snapshot that a release takes along for scripts/release-reads.ts.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadModuleSource, moduleFolders, moduleManifestFormat } from '../src/core/module-source.ts';
import type { SettingsFile } from '../src/core/only-read-keys.ts';
import { projectFileFormat } from '../src/core/project.ts';
import { settingsFormat } from '../src/core/settings.ts';

export const KEYS_FILE = 'test/fixtures/settings-keys.json';

export type SettingsKeys = Record<SettingsFile, string[]>;

export interface JsonSchema {
	type?: string | string[];
	const?: unknown;
	enum?: unknown[];
	anyOf?: JsonSchema[];
	oneOf?: JsonSchema[];
	allOf?: JsonSchema[];
	properties?: Record<string, JsonSchema>;
	propertyNames?: JsonSchema;
	additionalProperties?: JsonSchema | boolean;
	items?: JsonSchema;
}

const below = (path: string, step: string): string => (path ? `${path}/${step}` : step);

function* keysOf(schema: JsonSchema, path = ''): Generator<string> {
	const { type, properties = {}, propertyNames, additionalProperties: others = {}, items = {} } = schema;
	const parts = [schema.anyOf, schema.oneOf, schema.allOf].flatMap((each) => each ?? []);
	const values = [...(schema.enum ?? []), ...('const' in schema ? [schema.const] : [])];
	if (type === undefined && !parts.length && !values.length) yield below(path, '**');
	for (const part of parts) yield* keysOf(part, path);
	for (const value of values) yield `${path}=${value}`;
	const types = [type].flat();
	if (types.includes('array')) yield* keyAndBelow(items, below(path, '[]'));
	if (!types.includes('object')) return;
	for (const [key, value] of Object.entries(properties)) yield* keyAndBelow(value, below(path, key));
	if (others === false) return;
	yield* keyAndBelow(others === true ? {} : others, below(path, '*'));
	for (const name of propertyNames?.enum ?? []) yield `${below(path, '*')}=${name}`;
}

function* keyAndBelow(schema: JsonSchema, path: string): Generator<string> {
	yield path;
	yield* keysOf(schema, path);
}

export const keysIn = (schema: JsonSchema): string[] => [...new Set(keysOf(schema))].sort();

export function settingsKeys(root: string): SettingsKeys {
	const schemaOf = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' }) as JsonSchema;
	const modules = join(root, 'modules');
	const ofModules: JsonSchema = {
		type: 'object',
		properties: Object.fromEntries(moduleFolders([modules]).map((name) => [name, { type: 'object', properties: loadModuleSource([modules], name).manifest.settings as Record<string, JsonSchema>, additionalProperties: false }])),
	};
	const withModules = (schema: JsonSchema): JsonSchema => ({ ...schema, properties: { ...schema.properties, settings: ofModules } });
	return {
		'config.yaml': keysIn(withModules(schemaOf(settingsFormat.schema))),
		'kalfa.yaml': keysIn(withModules(schemaOf(projectFileFormat.schema))),
		'module.yaml': keysIn(schemaOf(moduleManifestFormat.schema)),
	};
}

if (import.meta.main) {
	const root = fileURLToPath(new URL('..', import.meta.url));
	writeFileSync(join(root, KEYS_FILE), `${JSON.stringify(settingsKeys(root), undefined, '\t')}\n`);
	console.log(`${KEYS_FILE} has the keys of this kalfa`);
}
