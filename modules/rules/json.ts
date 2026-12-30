// The JSON of the rules (src/cli/json.ts says how these shapes change).
import type { Layer } from '../../src/core/memory/home.ts';
import { packPath, type PackRule, type RuleForm } from '../../src/core/rules/pack.ts';

/** `kalfa rules list --json`: `{ schema, rules: RuleJson[] }`. */
export interface RuleJson {
	id: string;
	/** `personal`, or the key of its project. */
	layer: string;
	form: RuleForm;
	/** The rule in its first line, its reasons after it; a skill's procedure. */
	text: string;
	/** The globs of a rule that loads with the files they match. */
	paths?: string[];
	/** The work a skill applies to. */
	description?: string;
	/** The one machine it holds on. */
	machine?: string;
	/** The absolute path of its file. */
	path: string;
}

export const ruleJson = (layer: Layer, { id, form, text, paths, description, machine }: PackRule): RuleJson => ({ id, layer: layer.label, form, text, paths, description, machine, path: packPath(layer, id, form) });
